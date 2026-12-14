use std::{collections::HashSet, path::PathBuf, sync::Arc, time::Duration};

use longbridge::{
    fundamental::{CorpActionItem, DividendItem},
    FundamentalContext, Language,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle, State};
use time::{Date, OffsetDateTime};
use time_tz::OffsetDateTimeExt;
use tokio::time::timeout;

use super::{
    cached_config,
    company_events::{event_warning, provider_date, provider_text},
    data_directory,
    symbols::market_symbol,
    MarketKey, MarketState, REQUEST_TIMEOUT,
};

const FRESH_MILLIS: i64 = 30 * 60 * 1_000;
const FEEDS: [&str; 2] = ["actions", "dividends"];
const UNREADABLE: &str = "暂时无法读取长桥公司事件，请稍后重试。";

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum EventKind {
    Earnings,
    Dividend,
    Split,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
struct ChartCompanyEvent {
    id: String,
    kind: EventKind,
    date: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    expected: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum ChartEventStatus {
    Available,
    Partial,
    Unavailable,
}

#[derive(Serialize)]
pub struct ChartCompanyEvents {
    symbol: String,
    events: Vec<ChartCompanyEvent>,
    status: ChartEventStatus,
    stale: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

#[derive(Clone)]
struct CachedEvents {
    fetched_at: i64,
    events: Vec<ChartCompanyEvent>,
}

impl CachedEvents {
    fn fresh(&self, now: i64) -> bool {
        let elapsed = now.saturating_sub(self.fetched_at);
        (0..FRESH_MILLIS).contains(&elapsed)
    }
}

#[derive(Clone)]
struct EventCache {
    file: PathBuf,
    symbol: String,
    locale: &'static str,
}

impl EventCache {
    fn read(&self) -> [Option<CachedEvents>; 2] {
        let Ok(db) = Connection::open_with_flags(&self.file, OpenFlags::SQLITE_OPEN_READ_ONLY)
        else {
            return [None, None];
        };
        let _ = db.busy_timeout(Duration::from_secs(2));
        FEEDS.map(|feed| {
            let (fetched_at, rows): (i64, String) = db.query_row(
                "SELECT fetched_at, events FROM company_event_feed WHERE symbol = ?1 AND locale = ?2 AND feed = ?3",
                params![self.symbol, self.locale, feed],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).optional().ok().flatten()?;
            Some(CachedEvents { fetched_at, events: serde_json::from_str(&rows).ok()? })
        })
    }

    fn write(&self, updates: &[(usize, CachedEvents)]) -> Result<(), Box<dyn std::error::Error>> {
        if let Some(directory) = self.file.parent() {
            std::fs::create_dir_all(directory)?;
        }
        let mut db = Connection::open(&self.file)?;
        db.busy_timeout(Duration::from_secs(2))?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS company_event_feed (
            symbol TEXT NOT NULL,
            locale TEXT NOT NULL,
            feed TEXT NOT NULL CHECK(feed IN ('actions', 'dividends')),
            fetched_at INTEGER NOT NULL,
            events TEXT NOT NULL,
            PRIMARY KEY(symbol, locale, feed)
        )",
        )?;
        for (index, snapshot) in updates {
            let events = serde_json::to_string(&snapshot.events)?;
            tx.execute("INSERT INTO company_event_feed (symbol, locale, feed, fetched_at, events)
                VALUES (?1, ?2, ?3, ?4, ?5)
                ON CONFLICT(symbol, locale, feed) DO UPDATE SET fetched_at = excluded.fetched_at, events = excluded.events
                WHERE excluded.fetched_at >= company_event_feed.fetched_at",
                params![self.symbol, self.locale, FEEDS[*index], snapshot.fetched_at, events])?;
        }
        tx.commit()?;
        Ok(())
    }
}

fn canonical_date(value: Option<String>) -> Result<Option<Date>, String> {
    value
        .map(|value| {
            provider_date(&value)
                .filter(|date| date.to_string() == value)
                .ok_or_else(|| "公司事件日期须为 YYYY-MM-DD".into())
        })
        .transpose()
}

fn contains_ex_date_label(value: &str) -> bool {
    matches!(
        value.trim(),
        "除权日" | "除息日" | "除权除息日" | "除權日" | "除權除息日" | "除净日" | "除淨日"
    )
}

fn chart_event(
    source: &str,
    id: &str,
    kind: EventKind,
    date: Date,
    description: Option<String>,
    expected: bool,
) -> ChartCompanyEvent {
    let date = date.to_string();
    let token = id.trim();
    let token = if token.is_empty() || token.len() > 96 || token.chars().any(char::is_control) {
        // Some dividend details have no record ID. Different distributions can share an ex-date.
        let description = description.as_deref().unwrap_or_default();
        let key = description
            .split_whitespace()
            .flat_map(|word| word.bytes().chain(std::iter::once(0)))
            .fold(0xcbf29ce484222325u64, |hash, byte| {
                (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
            });
        format!("anonymous-{key:016x}")
    } else {
        token.to_string()
    };
    let kind_key = match kind {
        EventKind::Earnings => "earnings",
        EventKind::Dividend => "dividend",
        EventKind::Split => "split",
    };
    ChartCompanyEvent {
        id: format!("{source}:{kind_key}:{date}:{token}"),
        kind,
        date,
        description,
        expected: expected.then_some(true),
    }
}

fn same_description(left: Option<&str>, right: Option<&str>) -> bool {
    left.zip(right)
        .is_some_and(|(left, right)| left.split_whitespace().eq(right.split_whitespace()))
}

fn actions_for_chart(
    items: &[CorpActionItem],
    today: Date,
    include_description: bool,
) -> Vec<ChartCompanyEvent> {
    items
        .iter()
        .filter_map(|item| {
            let date = provider_date(&item.date)?;
            let kind = match item.action.as_str() {
                "FinancialReport" if date <= today => EventKind::Earnings,
                "ReportDate" if date >= today && !item.is_delay => EventKind::Earnings,
                "DividendExDate" if contains_ex_date_label(&item.date_type) => EventKind::Dividend,
                "StockSplit" | "ReverseStockSplit" if contains_ex_date_label(&item.date_type) => {
                    EventKind::Split
                }
                _ => return None,
            };
            let description = include_description
                .then(|| provider_text(&item.act_desc))
                .flatten();
            Some(chart_event(
                "action",
                &item.id,
                kind,
                date,
                description,
                date > today || item.action == "ReportDate",
            ))
        })
        .collect()
}

fn dividends_for_chart(
    items: &[DividendItem],
    symbol: &str,
    today: Date,
) -> Vec<ChartCompanyEvent> {
    items
        .iter()
        .filter_map(|item| {
            if !item.symbol.trim().is_empty()
                && market_symbol(&item.symbol).as_deref() != Ok(symbol)
            {
                return None;
            }
            let date = provider_date(&item.ex_date)?;
            Some(chart_event(
                "detail",
                &item.id,
                EventKind::Dividend,
                date,
                provider_text(&item.desc),
                date > today,
            ))
        })
        .collect()
}

fn combined_events(
    feeds: &[Option<CachedEvents>; 2],
    today: Date,
    from: Option<Date>,
    through: Option<Date>,
) -> Vec<ChartCompanyEvent> {
    let mut events: Vec<ChartCompanyEvent> = Vec::new();
    let dates = [
        from.map(|date| date.to_string()),
        through.map(|date| date.to_string()),
    ];
    let today = today.to_string();
    let rows = feeds.iter().flatten().flat_map(|feed| &feed.events);
    let confirmed_earnings: HashSet<_> = rows
        .clone()
        .filter(|item| item.kind == EventKind::Earnings && item.expected != Some(true))
        .map(|item| item.date.as_str())
        .collect();
    let mut ids = HashSet::new();
    let mut paired_dividends = HashSet::new();
    for item in rows {
        if dates[0]
            .as_ref()
            .is_some_and(|from| item.date.as_str() < from.as_str())
            || dates[1]
                .as_ref()
                .is_some_and(|through| item.date.as_str() > through.as_str())
            || (item.kind == EventKind::Earnings
                && item.expected == Some(true)
                && (item.date < today || confirmed_earnings.contains(item.date.as_str())))
            || !ids.insert(&item.id)
        {
            continue;
        }
        if item.kind == EventKind::Dividend && item.id.starts_with("detail:") {
            let detail_id = item.id.splitn(4, ':').last();
            let partner = events
                .iter()
                .enumerate()
                .filter(|(index, event)| {
                    event.kind == EventKind::Dividend
                        && event.date == item.date
                        && event.id.starts_with("action:")
                        && !paired_dividends.contains(index)
                })
                .min_by_key(|(_, event)| {
                    if event.id.splitn(4, ':').last() == detail_id {
                        0
                    } else if same_description(
                        event.description.as_deref(),
                        item.description.as_deref(),
                    ) {
                        1
                    } else {
                        2
                    }
                })
                .map(|(index, _)| index);
            if let Some(index) = partner {
                paired_dividends.insert(index);
                let action = &mut events[index];
                if let Some(detail) = item.description.as_deref() {
                    if let Some(description) = &mut action.description {
                        if !same_description(Some(description), Some(detail)) {
                            description.push('\n');
                            description.push_str(detail);
                        }
                    } else {
                        action.description = Some(detail.into());
                    }
                }
                action.expected = action.expected.filter(|_| item.expected == Some(true));
                continue;
            }
        }
        events.push(item.clone());
    }
    events.sort_unstable_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
    events
}

#[tauri::command]
pub async fn read_chart_company_events(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    locale: Option<String>,
    from: Option<String>,
    through: Option<String>,
) -> Result<ChartCompanyEvents, String> {
    let symbol = market_symbol(&symbol)?;
    let market = MarketKey::parse(&symbol, "1D")?;
    let from = canonical_date(from)?;
    let through = canonical_date(through)?;
    if from.zip(through).is_some_and(|(first, last)| first > last) {
        return Err("公司事件日期范围无效".into());
    }
    let now = OffsetDateTime::now_utc();
    let millis = (now.unix_timestamp_nanos() / 1_000_000) as i64;
    let today = now.to_timezone(market.timezone()).date();
    let english = locale.as_deref() == Some("en");
    let directory = data_directory(&app)?;
    let cache = EventCache {
        file: directory.join("chart-company-events.sqlite3"),
        symbol: symbol.clone(),
        locale: if english { "en" } else { "zh-CN" },
    };
    let saved = cache.clone();
    let mut feeds = async_runtime::spawn_blocking(move || saved.read())
        .await
        .unwrap_or([None, None]);
    let needs_fetch = feeds
        .each_ref()
        .map(|feed| feed.as_ref().is_none_or(|snapshot| !snapshot.fresh(millis)));
    let mut warning = None;
    if needs_fetch.contains(&true) {
        match cached_config(&directory, state.routes.active()).await {
            Ok(config) => {
                // The date type is a localized display field, not a code. Use the verified
                // Chinese value for ex-date classification independent of the UI language.
                let action_context = FundamentalContext::new(Arc::new(
                    config.quote.clone().language(Language::ZH_CN),
                ));
                let dividend_context = if english {
                    FundamentalContext::new(Arc::new(config.quote.language(Language::EN)))
                } else {
                    action_context.clone()
                };
                let actions = async {
                    if !needs_fetch[0] {
                        return None;
                    }
                    Some(
                        match timeout(REQUEST_TIMEOUT, action_context.corp_action(symbol.as_str()))
                            .await
                        {
                            Ok(Ok(response)) => {
                                Ok(actions_for_chart(&response.items, today, !english))
                            }
                            Ok(Err(error)) => Err(event_warning(error)),
                            Err(_) => Err(UNREADABLE),
                        },
                    )
                };
                let dividends = async {
                    if !needs_fetch[1] {
                        return None;
                    }
                    Some(
                        match timeout(
                            REQUEST_TIMEOUT,
                            dividend_context.dividend_detail(symbol.as_str()),
                        )
                        .await
                        {
                            Ok(Ok(response)) => {
                                Ok(dividends_for_chart(&response.list, &symbol, today))
                            }
                            Ok(Err(error)) => Err(event_warning(error)),
                            Err(_) => Err(UNREADABLE),
                        },
                    )
                };
                let (actions, dividends) = tokio::join!(actions, dividends);
                let mut updates = Vec::new();
                for (index, result) in [actions, dividends].into_iter().enumerate() {
                    match result {
                        Some(Ok(events)) => {
                            let snapshot = CachedEvents {
                                fetched_at: millis,
                                events,
                            };
                            feeds[index] = Some(snapshot.clone());
                            updates.push((index, snapshot));
                        }
                        Some(Err(message)) => {
                            warning.get_or_insert_with(|| message.to_string());
                        }
                        None => {}
                    }
                }
                if !updates.is_empty() {
                    let _ =
                        async_runtime::spawn_blocking(move || cache.write(&updates).is_ok()).await;
                }
            }
            Err(message) => warning = Some(message),
        }
    }
    let status = match feeds.iter().flatten().count() {
        2 => ChartEventStatus::Available,
        1 => ChartEventStatus::Partial,
        _ => ChartEventStatus::Unavailable,
    };
    let stale = feeds.iter().flatten().any(|feed| !feed.fresh(millis));
    Ok(ChartCompanyEvents {
        symbol,
        events: combined_events(&feeds, today, from, through),
        status,
        stale,
        warning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(value: &str) -> Date {
        provider_date(value).unwrap()
    }

    fn action(id: &str, code: &str, day: &str, date_type: &str) -> CorpActionItem {
        CorpActionItem {
            id: id.into(),
            action: code.into(),
            date: day.into(),
            date_type: date_type.into(),
            act_desc: "provider description".into(),
            date_str: String::new(),
            date_zone: String::new(),
            act_type: String::new(),
            recent: false,
            is_delay: false,
            delay_content: String::new(),
            live: None,
            security: None,
        }
    }

    fn dividend(symbol: &str, ex: &str, payment: &str, description: &str) -> DividendItem {
        DividendItem {
            id: String::new(),
            symbol: symbol.into(),
            desc: description.into(),
            ex_date: ex.into(),
            payment_date: payment.into(),
            record_date: payment.into(),
        }
    }

    #[test]
    fn uses_provider_action_codes_and_exact_ex_dates_for_historical_marks() {
        let now = date("2026-12-09");
        let mut delayed = action("late", "ReportDate", "20270130", "财报发布日");
        delayed.is_delay = true;
        let result = actions_for_chart(
            &[
                action("1", "FinancialReport", "20261102", ""),
                action("2", "ReportDate", "20191114", "财报发布日"),
                action("3", "ReportDate", "20270128", "财报发布日"),
                action("4", "StockSplit", "20240610", "除权日"),
                action("4", "StockSplit", "20240301", "公告日"),
                action("5", "ReverseStockSplit", "20220531", "除权日"),
                action("6", "DividendExDate", "20261112", "登记日"),
                action("6", "DividendExDate", "20261116", "派息日"),
                action("6", "DividendExDate", "20261112", "除权日"),
                action("7", "OtherStockSplit", "20261205", "除权日"),
                action("8", "FinancialReport", "20261301", ""),
                delayed,
            ],
            now,
            true,
        );
        assert_eq!(
            result
                .iter()
                .map(|event| (event.kind, event.date.as_str(), event.expected))
                .collect::<Vec<_>>(),
            [
                (EventKind::Earnings, "2026-11-02", None),
                (EventKind::Earnings, "2027-01-28", Some(true)),
                (EventKind::Split, "2024-06-10", None),
                (EventKind::Split, "2022-05-31", None),
                (EventKind::Dividend, "2026-11-12", None),
            ]
        );
        assert!(result
            .iter()
            .all(|event| event.description.as_deref() == Some("provider description")));
        let wire = serde_json::to_value(&result[0]).unwrap();
        assert_eq!(wire["kind"], "earnings");
        assert!(wire.get("expected").is_none());
    }

    #[test]
    fn merge_reconciles_sources_without_guessing_a_missing_ex_date_or_scope() {
        let now = date("2026-12-09");
        let actions = actions_for_chart(
            &[
                action("1", "DividendExDate", "20261112", "除权日"),
                action("1", "DividendExDate", "20261112", "除权日"),
                action("2", "FinancialReport", "20261209", ""),
                action("3", "ReportDate", "20261209", "财报发布日"),
                action("4", "ReportDate", "20270128", "财报发布日"),
            ],
            now,
            false,
        );
        let details = dividends_for_chart(
            &[
                dividend("00700.HK", "2026.11.12", "2026-11-16", "Cash amount 1"),
                dividend("700.HK", "", "2026-12-01", "No ex date"),
                dividend("ORCL.US", "2026-12-02", "2026-12-08", "Other instrument"),
                dividend("", "2026-12-02", "2026-12-08", "Cash amount 2"),
            ],
            "700.HK",
            now,
        );
        assert_eq!(details.len(), 2);
        let feeds = [
            Some(CachedEvents {
                fetched_at: 0,
                events: actions,
            }),
            Some(CachedEvents {
                fetched_at: 0,
                events: details,
            }),
        ];
        let visible = combined_events(&feeds, now, Some(date("2026-11-12")), Some(now));
        assert_eq!(
            visible
                .iter()
                .map(|item| item.date.as_str())
                .collect::<Vec<_>>(),
            ["2026-11-12", "2026-12-02", "2026-12-09"]
        );
        assert_eq!(visible[0].id, "action:dividend:2026-11-12:1");
        assert_eq!(visible[0].description.as_deref(), Some("Cash amount 1"));
        assert!(visible[2].expected.is_none());
        assert_eq!(
            combined_events(&feeds, date("2027-01-29"), Some(date("2027-01-01")), None).len(),
            0
        );
        assert!(canonical_date(Some("20261209".into())).is_err());
    }

    #[test]
    fn sqlite_retains_per_symbol_locale_and_provider_snapshots_across_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let cache = EventCache {
            file: directory.path().join("events.sqlite3"),
            symbol: "AAPL.US".into(),
            locale: "en",
        };
        assert!(cache.read().iter().all(Option::is_none));
        let rows = vec![chart_event(
            "action",
            "1",
            EventKind::Split,
            date("2020-08-31"),
            None,
            false,
        )];
        cache
            .write(&[(
                0,
                CachedEvents {
                    fetched_at: 50,
                    events: rows.clone(),
                },
            )])
            .unwrap();
        cache
            .write(&[(
                1,
                CachedEvents {
                    fetched_at: 60,
                    events: Vec::new(),
                },
            )])
            .unwrap();
        cache
            .write(&[(
                0,
                CachedEvents {
                    fetched_at: 40,
                    events: Vec::new(),
                },
            )])
            .unwrap();
        let reopened = cache.read();
        let actions = reopened[0].as_ref().unwrap();
        assert_eq!(actions.events, rows);
        assert_eq!(actions.fetched_at, 50);
        assert!(actions.fresh(51));
        assert!(!actions.fresh(50 + FRESH_MILLIS));
        assert!(!actions.fresh(49));
        assert!(reopened[1].as_ref().unwrap().events.is_empty());
        for other in [
            EventCache {
                locale: "zh-CN",
                ..cache.clone()
            },
            EventCache {
                symbol: "MSFT.US".into(),
                ..cache.clone()
            },
        ] {
            assert!(other.read().iter().all(Option::is_none));
        }
    }

    #[test]
    fn multiple_same_day_distribution_details_do_not_disappear_on_merge() {
        let today = date("2026-12-09");
        let actions = actions_for_chart(
            &[action("1", "DividendExDate", "20261112", "除权日")],
            today,
            true,
        );
        let details = dividends_for_chart(
            &[
                dividend("700.HK", "2026-11-12", "2026-11-16", "0.35 HKD regular"),
                dividend("700.HK", "2026-11-12", "2026-11-16", "0.60 HKD special"),
                dividend("700.HK", "2026-11-12", "2026-11-16", "0.60  HKD special"),
            ],
            "700.HK",
            today,
        );
        assert_eq!(details[1].id, details[2].id);
        assert_ne!(details[0].id, details[1].id);
        let result = combined_events(
            &[
                Some(CachedEvents {
                    fetched_at: 0,
                    events: actions,
                }),
                Some(CachedEvents {
                    fetched_at: 0,
                    events: details,
                }),
            ],
            today,
            None,
            None,
        );
        assert_eq!(result.len(), 2);
        assert_eq!(
            result[0].description.as_deref(),
            Some("provider description\n0.35 HKD regular")
        );
        assert_eq!(result[1].description.as_deref(), Some("0.60 HKD special"));
    }
}
