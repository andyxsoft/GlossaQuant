use std::{cmp::Reverse, collections::HashSet, sync::Arc};

use longbridge::{
    fundamental::{CorpActionItem, DividendItem},
    FundamentalContext, Language,
};
use serde::Serialize;
use tauri::{AppHandle, State};
use time::{Date, Month, OffsetDateTime};
use time_tz::OffsetDateTimeExt;
use tokio::time::timeout;

use super::{cached_config, data_directory, MarketKey, MarketState, REQUEST_TIMEOUT};

const DIVIDEND_LIMIT: usize = 6;

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum SectionStatus {
    Available,
    Empty,
    Unavailable,
}

#[derive(Serialize)]
struct EventSection<T> {
    status: SectionStatus,
    data: Option<T>,
    warning: Option<String>,
}

impl<T> EventSection<T> {
    fn from_data(data: Option<T>) -> Self {
        Self {
            status: if data.is_some() {
                SectionStatus::Available
            } else {
                SectionStatus::Empty
            },
            data,
            warning: None,
        }
    }

    fn unavailable(warning: impl Into<String>) -> Self {
        Self {
            status: SectionStatus::Unavailable,
            data: None,
            warning: Some(warning.into()),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EarningsEvent {
    date: String,
    estimated: bool,
    delayed: bool,
    provider_label: Option<String>,
    date_zone: Option<String>,
    delay_notice: Option<String>,
}

#[derive(Clone, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct DividendEvent {
    ex_date: Option<String>,
    record_date: Option<String>,
    payment_date: Option<String>,
    description: Option<String>,
}

#[derive(Serialize)]
pub struct CompanyEvents {
    symbol: String,
    earnings: EventSection<EarningsEvent>,
    dividends: EventSection<Vec<DividendEvent>>,
}

pub(super) fn provider_date(value: &str) -> Option<Date> {
    let value = value.trim();
    let (year, month, day) = match value.as_bytes() {
        [_, _, _, _, _, _, _, _] => (value.get(..4)?, value.get(4..6)?, value.get(6..)?),
        [_, _, _, _, separator @ (b'-' | b'.'), _, _, second, _, _] if separator == second => {
            (value.get(..4)?, value.get(5..7)?, value.get(8..)?)
        }
        _ => return None,
    };
    let parse = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());
    if !parse(year) || !parse(month) || !parse(day) {
        return None;
    }
    let year = year.parse().ok()?;
    let month = Month::try_from(month.parse::<u8>().ok()?).ok()?;
    let day = day.parse().ok()?;
    Date::from_calendar_date(year, month, day).ok()
}

pub(super) fn provider_text(value: &str) -> Option<String> {
    let value = value.trim();
    if matches!(value, "" | "-" | "--" | "—" | "N/A") {
        return None;
    }
    Some(value.chars().take(320).collect())
}

fn upcoming_earnings(items: &[CorpActionItem], today: Date) -> Option<EarningsEvent> {
    let (date, event) = items
        .iter()
        .filter(|event| event.action == "ReportDate")
        .filter_map(|event| provider_date(&event.date).map(|date| (date, event)))
        .filter(|(date, _)| *date >= today)
        .min_by_key(|(date, event)| (*date, !event.is_delay))?;

    Some(EarningsEvent {
        date: date.to_string(),
        estimated: true,
        delayed: event.is_delay,
        provider_label: provider_text(&event.act_type),
        date_zone: provider_text(&event.date_zone),
        delay_notice: event
            .is_delay
            .then(|| provider_text(&event.delay_content))
            .flatten(),
    })
}

fn recent_dividends(items: &[DividendItem], symbol: &str) -> Vec<DividendEvent> {
    let mut events = items
        .iter()
        .filter(|event| {
            event.symbol.trim().is_empty() || event.symbol.trim().eq_ignore_ascii_case(symbol)
        })
        .filter_map(|event| {
            let ex_date = provider_date(&event.ex_date);
            let record_date = provider_date(&event.record_date);
            let payment_date = provider_date(&event.payment_date);
            let date = ex_date.or(payment_date).or(record_date)?;
            Some((
                date,
                DividendEvent {
                    ex_date: ex_date.map(|date| date.to_string()),
                    record_date: record_date.map(|date| date.to_string()),
                    payment_date: payment_date.map(|date| date.to_string()),
                    description: provider_text(&event.desc),
                },
            ))
        })
        .collect::<Vec<_>>();
    events.sort_by_key(|(date, _)| Reverse(*date));
    let mut unique = HashSet::new();
    events
        .into_iter()
        .map(|(_, event)| event)
        .filter(|event| unique.insert(event.clone()))
        .take(DIVIDEND_LIMIT)
        .collect()
}

pub(super) fn event_warning(error: longbridge::Error) -> &'static str {
    match error.openapi_error_code() {
        Some(301604) => "长桥账户没有该市场的公司事件权限。",
        Some(301606 | 301607 | 429002) => "长桥请求达到限制，稍后再试。",
        _ => "暂时无法读取长桥公司事件，请稍后重试。",
    }
}

#[tauri::command]
pub async fn read_market_company_events(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    locale: Option<String>,
) -> Result<CompanyEvents, String> {
    let market = MarketKey::parse(&symbol, "1D")?;
    let today = OffsetDateTime::now_utc()
        .to_timezone(market.timezone())
        .date();
    let symbol = market.symbol;
    let config = match cached_config(&data_directory(&app)?, state.routes.active()).await {
        Ok(config) => config,
        Err(warning) => {
            return Ok(CompanyEvents {
                symbol,
                earnings: EventSection::unavailable(warning.clone()),
                dividends: EventSection::unavailable(warning),
            })
        }
    };
    let language = if locale.as_deref() == Some("en") {
        Language::EN
    } else {
        Language::ZH_CN
    };
    // The SDK's fundamentals context is HTTP-only and requires no quote connection.
    let context = FundamentalContext::new(Arc::new(config.quote.language(language)));
    let (actions, dividends) = tokio::join!(
        timeout(REQUEST_TIMEOUT, context.corp_action(symbol.as_str())),
        timeout(REQUEST_TIMEOUT, context.dividend_detail(symbol.as_str())),
    );
    let earnings = match actions {
        Ok(Ok(actions)) => EventSection::from_data(upcoming_earnings(&actions.items, today)),
        Ok(Err(error)) => EventSection::unavailable(event_warning(error)),
        Err(_) => EventSection::unavailable("读取长桥财报日程超时。"),
    };
    let dividends = match dividends {
        Ok(Ok(dividends)) => {
            let events = recent_dividends(&dividends.list, &symbol);
            EventSection::from_data((!events.is_empty()).then_some(events))
        }
        Ok(Err(error)) => EventSection::unavailable(event_warning(error)),
        Err(_) => EventSection::unavailable("读取长桥分红记录超时。"),
    };
    Ok(CompanyEvents {
        symbol,
        earnings,
        dividends,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn action(code: &str, date: &str, delayed: bool) -> CorpActionItem {
        CorpActionItem {
            id: String::new(),
            date: date.into(),
            date_str: String::new(),
            date_type: "财报发布日".into(),
            date_zone: "美国东部时间".into(),
            act_type: "预计财报发布".into(),
            act_desc: String::new(),
            action: code.into(),
            recent: false,
            is_delay: delayed,
            delay_content: "日期有变动".into(),
            live: None,
            security: None,
        }
    }

    fn dividend(symbol: &str, ex_date: &str, payment_date: &str, desc: &str) -> DividendItem {
        DividendItem {
            symbol: symbol.into(),
            id: String::new(),
            desc: desc.into(),
            ex_date: ex_date.into(),
            record_date: String::new(),
            payment_date: payment_date.into(),
        }
    }

    #[test]
    fn chooses_earliest_valid_expected_earnings_using_market_day() {
        let market = MarketKey::parse("AAPL.US", "1D").unwrap();
        let utc_next_day = OffsetDateTime::from_unix_timestamp(1_796_774_400).unwrap();
        let today = utc_next_day.to_timezone(market.timezone()).date();
        assert_eq!(today.to_string(), "2026-12-08");
        let rows = [
            action("ReportDate", "20270128", false),
            action("FinancialReport", "20261208", false),
            action("ReportDate", "20261207", false),
            action("ReportDate", "20260230", false),
            action("ReportDate", "2026.12.08", false),
            action("ReportDate", "2026-12-08", true),
        ];
        let event = upcoming_earnings(&rows, today).unwrap();
        assert_eq!(event.date, "2026-12-08");
        assert!(event.estimated && event.delayed);
        assert_eq!(event.delay_notice.as_deref(), Some("日期有变动"));
        assert_eq!(event.date_zone.as_deref(), Some("美国东部时间"));
        assert!(upcoming_earnings(&rows, provider_date("20270129").unwrap()).is_none());
    }

    #[test]
    fn dividends_are_sorted_deduped_and_preserve_missing_fields() {
        let mut rows = vec![
            dividend("", "2026-11-12", "2026-11-16", "Cash dividend 0.27 USD"),
            dividend("", "2026.11.12", "20261116", "Cash dividend 0.27 USD"),
            dividend("AAPL.US", "", "2026-12-01", "--"),
            dividend("ORCL.US", "2026-12-15", "", "wrong instrument"),
            dividend("", "yesterday", "2026-02-30", "no valid date"),
        ];
        for year in 2018..2026 {
            rows.push(dividend("", &format!("{year}1023"), "", ""));
        }
        let events = recent_dividends(&rows, "AAPL.US");
        assert_eq!(events.len(), DIVIDEND_LIMIT);
        assert_eq!(events[0].payment_date.as_deref(), Some("2026-12-01"));
        assert!(events[0].ex_date.is_none() && events[0].description.is_none());
        assert_eq!(events[1].ex_date.as_deref(), Some("2026-11-12"));
        assert_eq!(
            events[1].description.as_deref(),
            Some("Cash dividend 0.27 USD")
        );
        assert_eq!(events[2].ex_date.as_deref(), Some("2025-10-23"));
    }

    #[test]
    fn independent_sections_serialize_empty_values_and_failures() {
        let events = CompanyEvents {
            symbol: "700.HK".into(),
            earnings: EventSection::from_data(None),
            dividends: EventSection::unavailable("restricted"),
        };
        let value = serde_json::to_value(events).unwrap();
        assert_eq!(
            value["earnings"],
            serde_json::json!({ "status": "empty", "data": null, "warning": null })
        );
        assert_eq!(
            value["dividends"],
            serde_json::json!({ "status": "unavailable", "data": null, "warning": "restricted" })
        );
    }
}
