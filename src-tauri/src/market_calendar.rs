use std::{collections::BTreeMap, fs, path::Path, time::Duration};

use longbridge::{quote::MarketTradingDays, Market};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Serialize, Serializer};
use tauri::{AppHandle, State};
use time::{
    format_description::BorrowedFormatItem, macros::format_description, Date, OffsetDateTime,
};
use time_tz::OffsetDateTimeExt;
use tokio::{
    sync::Mutex,
    time::{timeout_at, Instant},
};

use super::{
    data_directory, existing_quote_context, month_after, symbols::symbol_market, MarketKey,
    MarketState, REQUEST_TIMEOUT,
};

const DATE_FORMAT: &[BorrowedFormatItem<'_>] = format_description!("[year]-[month]-[day]");
const REFRESH_BUDGET: Duration = Duration::from_secs(24);
static REFRESH: Mutex<()> = Mutex::const_new(());

fn parse_date(value: &str) -> Option<Date> {
    let date = Date::parse(value, DATE_FORMAT).ok()?;
    (value.len() == 10 && value == date.to_string() && date.year() > 0).then_some(date)
}

fn serialize_date<S: Serializer>(date: &Date, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.collect_str(date)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
struct CalendarRange {
    #[serde(serialize_with = "serialize_date")]
    from: Date,
    #[serde(serialize_with = "serialize_date")]
    to: Date,
}

impl CalendarRange {
    fn parse(from: &str, to: &str) -> Result<Self, String> {
        let from = parse_date(from).ok_or("起始日期须使用 YYYY-MM-DD 格式")?;
        let to = parse_date(to).ok_or("结束日期须使用 YYYY-MM-DD 格式")?;
        if from > to {
            return Err("交易日历的结束日期须不早于起始日期".into());
        }
        Ok(Self { from, to })
    }

    fn contains(self, day: Date) -> bool {
        (self.from..=self.to).contains(&day)
    }

    fn dates(self) -> impl Iterator<Item = Date> {
        std::iter::successors(Some(self.from), move |day| {
            day.next_day().filter(|next| *next <= self.to)
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum CalendarDayStatus {
    Full,
    Half,
    Closed,
}

impl CalendarDayStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Half => "half",
            Self::Closed => "closed",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "full" => Some(Self::Full),
            "half" => Some(Self::Half),
            "closed" => Some(Self::Closed),
            _ => None,
        }
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct CalendarDay {
    #[serde(serialize_with = "serialize_date")]
    day: Date,
    status: CalendarDayStatus,
    fetched_at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum CalendarStatus {
    Available,
    Partial,
    Unavailable,
    Error,
}

#[derive(Debug, Serialize)]
pub struct MarketCalendar {
    market: Market,
    #[serde(flatten)]
    range: CalendarRange,
    status: CalendarStatus,
    days: Vec<CalendarDay>,
    unverified: Vec<CalendarRange>,
}

impl MarketCalendar {
    fn new(market: Market, range: CalendarRange, days: Vec<CalendarDay>, failed: bool) -> Self {
        let unverified = missing_dates(range, &days);
        let status = if unverified.is_empty() {
            CalendarStatus::Available
        } else if !days.is_empty() {
            CalendarStatus::Partial
        } else if failed {
            CalendarStatus::Error
        } else {
            CalendarStatus::Unavailable
        };
        Self {
            market,
            range,
            status,
            days,
            unverified,
        }
    }
}

fn missing_dates(range: CalendarRange, days: &[CalendarDay]) -> Vec<CalendarRange> {
    let mut gaps = Vec::new();
    let mut next = range.from;
    for row in days.iter().filter(|row| range.contains(row.day)) {
        if next < row.day {
            gaps.push(CalendarRange {
                from: next,
                to: row.day.previous_day().expect("date follows start of gap"),
            });
        }
        if row.day == range.to {
            return gaps;
        }
        next = row.day.next_day().expect("date precedes end of request");
    }
    gaps.push(CalendarRange {
        from: next,
        to: range.to,
    });
    gaps
}

fn request_windows(range: CalendarRange, today: Date, days: &[CalendarDay]) -> Vec<CalendarRange> {
    let recent = CalendarRange {
        from: range.from.max(today - time::Duration::days(365)),
        to: range.to.min(today),
    };
    if recent.from > recent.to {
        return Vec::new();
    }
    let mut windows: Vec<CalendarRange> = Vec::new();
    for gap in missing_dates(recent, days) {
        let mut from = gap.from;
        loop {
            let to = month_after(from, 1)
                .and_then(Date::previous_day)
                .unwrap_or(gap.to)
                .min(gap.to);
            if let Some(window) = windows.last_mut().filter(|window| {
                window.from.year() == from.year() && window.from.month() == from.month()
            }) {
                window.to = to;
            } else {
                windows.push(CalendarRange { from, to });
            }
            if to == gap.to {
                break;
            }
            from = to.next_day().expect("end of month precedes next date");
        }
    }
    windows
}

fn confirmed_days(
    range: CalendarRange,
    response: MarketTradingDays,
    fetched_at: i64,
) -> Option<Vec<CalendarDay>> {
    let mut opens = BTreeMap::new();
    for (days, status) in [
        (response.trading_days, CalendarDayStatus::Full),
        (response.half_trading_days, CalendarDayStatus::Half),
    ] {
        for day in days {
            if !range.contains(day) {
                return None;
            }
            opens.insert(day, status);
        }
    }
    Some(
        range
            .dates()
            .map(|day| CalendarDay {
                day,
                status: opens
                    .get(&day)
                    .copied()
                    .unwrap_or(CalendarDayStatus::Closed),
                fetched_at,
            })
            .collect(),
    )
}

struct CalendarCache(Connection);

fn cache_error(_: rusqlite::Error) -> String {
    "无法读取或保存本地交易日历".into()
}

impl CalendarCache {
    fn open(path: &Path) -> Result<Self, String> {
        let directory = path.parent().ok_or("无法定位本地交易日历目录")?;
        fs::create_dir_all(directory).map_err(|_| "无法创建本地交易日历目录")?;
        let db = Connection::open(path).map_err(cache_error)?;
        db.busy_timeout(Duration::from_secs(3))
            .map_err(cache_error)?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS market_calendar_day (
                 market TEXT NOT NULL CHECK (market IN ('US', 'HK', 'CN', 'SG')),
                 day TEXT NOT NULL,
                 status TEXT NOT NULL CHECK (status IN ('full', 'half', 'closed')),
                 fetched_at INTEGER NOT NULL,
                 PRIMARY KEY (market, day)
             ) WITHOUT ROWID;",
        )
        .map_err(cache_error)?;
        Ok(Self(db))
    }

    fn read(&self, market: Market, range: CalendarRange) -> Result<Vec<CalendarDay>, String> {
        let mut statement = self
            .0
            .prepare(
                "SELECT day, status, fetched_at FROM market_calendar_day
             WHERE market = ?1 AND day BETWEEN ?2 AND ?3 ORDER BY day",
            )
            .map_err(cache_error)?;
        let mut rows = statement
            .query(params![
                market.to_string(),
                range.from.to_string(),
                range.to.to_string()
            ])
            .map_err(cache_error)?;
        let mut days = Vec::new();
        while let Some(row) = rows.next().map_err(cache_error)? {
            let day = row.get::<_, String>(0).map_err(cache_error)?;
            let status = row.get::<_, String>(1).map_err(cache_error)?;
            if let (Some(day), Some(status)) = (parse_date(&day), CalendarDayStatus::parse(&status))
            {
                days.push(CalendarDay {
                    day,
                    status,
                    fetched_at: row.get(2).map_err(cache_error)?,
                });
            }
        }
        Ok(days)
    }

    fn save(&mut self, market: Market, days: &[CalendarDay]) -> Result<(), String> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(cache_error)?;
        {
            let mut statement = tx
                .prepare(
                    "INSERT INTO market_calendar_day (market, day, status, fetched_at)
                 VALUES (?1, ?2, ?3, ?4) ON CONFLICT(market, day) DO NOTHING",
                )
                .map_err(cache_error)?;
            let market = market.to_string();
            for row in days {
                statement
                    .execute(params![
                        market,
                        row.day.to_string(),
                        row.status.as_str(),
                        row.fetched_at
                    ])
                    .map_err(cache_error)?;
            }
        }
        tx.commit().map_err(cache_error)
    }
}

#[tauri::command]
pub async fn refresh_market_calendar(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    from: String,
    to: String,
) -> Result<MarketCalendar, String> {
    let key = MarketKey::parse(&symbol, "1D")?;
    let market = symbol_market(&key.symbol).ok_or("此市场没有交易日历")?;
    let range = CalendarRange::parse(&from, &to)?;
    let path = data_directory(&app)?.join("market.sqlite3");

    // Check the cache after taking the lock so identical refreshes share a single set of pulls.
    let _guard = REFRESH.lock().await;
    let mut cache = CalendarCache::open(&path)?;
    let days = cache.read(market, range)?;
    let today = OffsetDateTime::now_utc().to_timezone(key.timezone()).date();
    let windows = request_windows(range, today, &days);
    if windows.is_empty() {
        return Ok(MarketCalendar::new(market, range, days, false));
    }
    let Some(quotes) = existing_quote_context(&state).await else {
        return Ok(MarketCalendar::new(market, range, days, false));
    };

    let finish = Instant::now() + REFRESH_BUDGET;
    let mut failed = false;
    for window in windows.into_iter().rev() {
        let deadline = finish.min(Instant::now() + REQUEST_TIMEOUT);
        if deadline <= Instant::now() {
            failed = true;
            break;
        }
        let result = timeout_at(
            deadline,
            quotes.trading_days(market, window.from, window.to),
        )
        .await;
        let Ok(Ok(response)) = result else {
            failed = true;
            break;
        };
        let Some(confirmed) =
            confirmed_days(window, response, OffsetDateTime::now_utc().unix_timestamp())
        else {
            failed = true;
            break;
        };
        cache.save(market, &confirmed)?;
    }
    Ok(MarketCalendar::new(
        market,
        range,
        cache.read(market, range)?,
        failed,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use time::macros::{date, datetime};

    fn range(from: Date, to: Date) -> CalendarRange {
        CalendarRange { from, to }
    }

    fn cached_day(day: Date) -> CalendarDay {
        CalendarDay {
            day,
            status: CalendarDayStatus::Full,
            fetched_at: 100,
        }
    }

    #[test]
    fn exact_symbol_exchange_timezone_and_iso_boundaries() {
        for (symbol, expected) in [
            ("aapl.us", Market::US),
            ("00700.HK", Market::HK),
            ("600519.SH", Market::CN),
            ("000001.SZ", Market::CN),
            ("D05.SG", Market::SG),
        ] {
            let key = MarketKey::parse(symbol, "1D").unwrap();
            assert_eq!(symbol_market(&key.symbol), Some(expected));
            let now = datetime!(2026-11-27 00:30 UTC);
            assert_eq!(
                now.to_timezone(key.timezone()).date(),
                if expected == Market::US {
                    date!(2026 - 11 - 26)
                } else {
                    date!(2026 - 11 - 27)
                },
            );
        }
        assert!(CalendarRange::parse("2026-02-29", "2026-03-01").is_err());
        assert!(CalendarRange::parse("2026-3-01", "2026-03-01").is_err());
        assert!(CalendarRange::parse("2026-03-02", "2026-03-01").is_err());
        assert_eq!(
            CalendarRange::parse("2024-02-29", "2024-02-29").unwrap(),
            range(date!(2024 - 02 - 29), date!(2024 - 02 - 29)),
        );
    }

    #[test]
    fn refresh_windows_cover_missing_supported_dates_with_at_most_one_call_per_month() {
        let requested = range(date!(2024 - 01 - 01), date!(2026 - 06 - 09));
        let today = date!(2026 - 06 - 06);
        let covered_month = range(date!(2025 - 07 - 01), date!(2025 - 07 - 31));
        let mut cached: Vec<_> = covered_month.dates().map(cached_day).collect();
        cached.extend([
            cached_day(date!(2026 - 06 - 02)),
            cached_day(date!(2026 - 06 - 04)),
        ]);
        let windows = request_windows(requested, today, &cached);
        assert_eq!(windows.len(), 12);
        assert_eq!(
            windows.first(),
            Some(&range(date!(2025 - 06 - 06), date!(2025 - 06 - 30)))
        );
        assert_eq!(
            windows.last(),
            Some(&range(date!(2026 - 06 - 01), date!(2026 - 06 - 06)))
        );
        assert!(windows.iter().all(|window| {
            window.from.month() == window.to.month()
                && (window.from.year(), window.from.month())
                    != (covered_month.from.year(), covered_month.from.month())
        }));
        let day = range(date!(2026 - 06 - 04), date!(2026 - 06 - 04));
        assert!(request_windows(day, today, &cached).is_empty());
        assert!(request_windows(
            range(date!(2026 - 06 - 07), date!(2026 - 07 - 01)),
            today,
            &cached
        )
        .is_empty());
    }

    #[test]
    fn successful_chunks_persist_full_half_and_closed_without_recording_unverified_days() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("market.sqlite3");
        let _candles = super::super::Cache::open(&path).unwrap();
        let mut cache = CalendarCache::open(&path).unwrap();
        let market = Market::US;
        let requested = range(date!(2026 - 11 - 24), date!(2026 - 11 - 30));
        let verified = range(date!(2026 - 11 - 25), date!(2026 - 11 - 28));
        let response = MarketTradingDays {
            trading_days: vec![date!(2026 - 11 - 25), date!(2026 - 11 - 27)],
            half_trading_days: vec![date!(2026 - 11 - 27)],
        };
        let first = confirmed_days(verified, response.clone(), 125).unwrap();
        cache.save(market, &first).unwrap();
        let unexpected = MarketTradingDays {
            trading_days: vec![date!(2026 - 11 - 30)],
            ..response
        };
        assert!(confirmed_days(verified, unexpected, 126).is_none());
        cache
            .save(market, &[cached_day(date!(2026 - 11 - 27))])
            .unwrap();
        drop(cache);

        let reopened = CalendarCache::open(&path).unwrap();
        let cached = reopened.read(market, requested).unwrap();
        assert_eq!(cached, first);
        assert!(reopened.read(Market::HK, requested).unwrap().is_empty());
        assert_eq!(
            serde_json::to_value(MarketCalendar::new(market, requested, cached, true)).unwrap(),
            json!({
                "market": "US",
                "from": "2026-11-24",
                "to": "2026-11-30",
                "status": "partial",
                "days": [
                    {"day": "2026-11-25", "status": "full", "fetchedAt": 125},
                    {"day": "2026-11-26", "status": "closed", "fetchedAt": 125},
                    {"day": "2026-11-27", "status": "half", "fetchedAt": 125},
                    {"day": "2026-11-28", "status": "closed", "fetchedAt": 125},
                ],
                "unverified": [
                    {"from": "2026-11-24", "to": "2026-11-24"},
                    {"from": "2026-11-29", "to": "2026-11-30"},
                ],
            }),
        );
        let available = MarketCalendar::new(
            market,
            verified,
            reopened.read(market, verified).unwrap(),
            false,
        );
        assert_eq!(available.status, CalendarStatus::Available);
        assert_eq!(
            MarketCalendar::new(market, verified, vec![], false).status,
            CalendarStatus::Unavailable
        );
        assert_eq!(
            MarketCalendar::new(market, verified, vec![], true).status,
            CalendarStatus::Error
        );
    }
}
