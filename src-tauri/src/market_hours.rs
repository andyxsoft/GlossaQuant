use std::{path::Path, time::Duration};

use longbridge::{
    quote::{MarketTradingDays, MarketTradingSession, TradeSession},
    Market,
};
use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use tauri::{async_runtime, AppHandle, State};
use time::{Date, OffsetDateTime, Time};
use time_tz::{OffsetDateTimeExt, PrimitiveDateTimeExt, Tz};
use tokio::{
    sync::Mutex,
    time::{timeout_at, Instant},
};

use super::{
    data_directory, pull, symbols::symbol_market, MarketKey, MarketState,
    REQUEST_TIMEOUT,
};

const HOURS_TTL: Duration = Duration::from_secs(5 * 60);
const UNKNOWN_TTL: Duration = Duration::from_secs(15);
const CALENDAR_MAX_AGE_SECONDS: i64 = 12 * 60 * 60;
static HOURS: [Mutex<Option<CachedHours>>; 4] = [const { Mutex::const_new(None) }; 4];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum DayKind {
    Full,
    Half,
    Closed,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SessionPhase {
    Pre,
    Regular,
    Post,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct ExchangeSession {
    phase: SessionPhase,
    start: i64,
    end: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketExchangeHours {
    day: String,
    kind: DayKind,
    sessions: Vec<ExchangeSession>,
    #[serde(skip_serializing_if = "Option::is_none")]
    verified_at: Option<i64>,
}

impl MarketExchangeHours {
    fn without_sessions(day: Date, kind: DayKind, verified_at: Option<i64>) -> Self {
        Self {
            day: day.to_string(),
            kind,
            sessions: Vec::new(),
            verified_at,
        }
    }

    fn unknown(day: Date) -> Self {
        Self::without_sessions(day, DayKind::Unknown, None)
    }
}

struct CachedHours {
    day: Date,
    until: Instant,
    hours: MarketExchangeHours,
}

fn market_index(market: Market) -> Option<usize> {
    match market {
        Market::US => Some(0),
        Market::HK => Some(1),
        Market::CN => Some(2),
        Market::SG => Some(3),
        _ => None,
    }
}

fn cached_calendar_day(path: &Path, market: Market, day: Date, now: i64) -> Option<(DayKind, i64)> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    db.busy_timeout(Duration::from_millis(250)).ok()?;
    let (status, fetched_at) = db
        .query_row(
            "SELECT status, fetched_at FROM market_calendar_day WHERE market = ?1 AND day = ?2",
            params![market.to_string(), day.to_string()],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
        )
        .ok()?;
    if !(0..=CALENDAR_MAX_AGE_SECONDS).contains(&now.saturating_sub(fetched_at)) {
        return None;
    }
    let kind = match status.as_str() {
        "full" => DayKind::Full,
        "half" => DayKind::Half,
        "closed" => DayKind::Closed,
        _ => return None,
    };
    Some((kind, fetched_at))
}

fn calendar_day(day: Date, response: &MarketTradingDays) -> Option<DayKind> {
    if response
        .trading_days
        .iter()
        .chain(&response.half_trading_days)
        .any(|&observed| observed != day)
    {
        return None;
    }
    if response.half_trading_days.contains(&day) {
        Some(DayKind::Half)
    } else if response.trading_days.contains(&day) {
        Some(DayKind::Full)
    } else {
        Some(DayKind::Closed)
    }
}

fn session_epoch(day: Date, time: Time, zone: &Tz) -> Option<i64> {
    Some(
        day.with_time(time)
            .assume_timezone(zone)
            .take()?
            .unix_timestamp(),
    )
}

fn same_day_sessions(
    day: Date,
    zone: &Tz,
    market: Market,
    response: &[MarketTradingSession],
) -> Option<Vec<ExchangeSession>> {
    let mut schedules = response.iter().filter(|schedule| schedule.market == market);
    let schedule = schedules.next()?;
    if schedules.next().is_some() {
        return None;
    }
    let mut sessions = Vec::with_capacity(schedule.trade_sessions.len());
    for session in &schedule.trade_sessions {
        let phase = match session.trade_session {
            TradeSession::Intraday => SessionPhase::Regular,
            TradeSession::Pre => SessionPhase::Pre,
            TradeSession::Post => SessionPhase::Post,
            // The schedule only contains clock times. It cannot establish the
            // evening date or whether overnight trading applies to a symbol.
            TradeSession::Overnight => continue,
        };
        let start = session_epoch(day, session.begin_time, zone)?;
        let end = session_epoch(day, session.end_time, zone)?;
        if start >= end {
            return None;
        }
        sessions.push(ExchangeSession { phase, start, end });
    }
    sessions.sort_unstable_by_key(|session| session.start);
    if !sessions
        .iter()
        .any(|session| session.phase == SessionPhase::Regular)
        || sessions.windows(2).any(|pair| pair[0].end > pair[1].start)
    {
        return None;
    }
    Some(sessions)
}

async fn read_exchange_hours(
    app: &AppHandle,
    state: &MarketState,
    day: Date,
    zone: &Tz,
    market: Market,
) -> MarketExchangeHours {
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    let cached = if let Ok(directory) = data_directory(app) {
        let now = OffsetDateTime::now_utc().unix_timestamp();
        timeout_at(
            deadline,
            async_runtime::spawn_blocking(move || {
                cached_calendar_day(&directory.join("market.sqlite3"), market, day, now)
            }),
        )
        .await
        .ok()
        .and_then(Result::ok)
        .flatten()
    } else {
        None
    };
    if let Some((kind @ (DayKind::Half | DayKind::Closed), checked_at)) = cached {
        return MarketExchangeHours::without_sessions(day, kind, Some(checked_at));
    }
    let quotes = async { state.session().await.as_ref().map(|session| session.pulls.clone()) };
    let Ok(Some(quote)) = timeout_at(deadline, quotes).await else {
        return MarketExchangeHours::unknown(day);
    };
    if cached.is_none() {
        let Ok(Ok(days)) = timeout_at(deadline, async {
            let _slot = pull::acquire(pull::Pull::Quotes).await;
            quote.trading_days(market, day, day).await
        }).await else {
            return MarketExchangeHours::unknown(day);
        };
        match calendar_day(day, &days) {
            Some(DayKind::Full) => {}
            Some(kind) => {
                return MarketExchangeHours::without_sessions(
                    day,
                    kind,
                    Some(OffsetDateTime::now_utc().unix_timestamp()),
                )
            }
            None => return MarketExchangeHours::unknown(day),
        }
    }
    let Ok(Ok(response)) = timeout_at(deadline, async {
        let _slot = pull::acquire(pull::Pull::Quotes).await;
        quote.trading_session().await
    }).await else {
        return MarketExchangeHours::unknown(day);
    };
    let Some(sessions) = same_day_sessions(day, zone, market, &response) else {
        return MarketExchangeHours::unknown(day);
    };
    MarketExchangeHours {
        day: day.to_string(),
        kind: DayKind::Full,
        sessions,
        verified_at: Some(OffsetDateTime::now_utc().unix_timestamp()),
    }
}

#[tauri::command]
pub async fn read_market_exchange_hours(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
) -> Result<MarketExchangeHours, String> {
    let key = MarketKey::parse(&symbol, "1D")?;
    let market = symbol_market(&key.symbol).ok_or("此市场没有交易日程")?;
    let index = market_index(market).ok_or("此市场没有交易日程")?;
    let mut cache = HOURS[index].lock().await;
    let zone = key.timezone();
    let day = OffsetDateTime::now_utc().to_timezone(zone).date();
    if let Some(entry) = cache
        .as_ref()
        .filter(|entry| entry.day == day && entry.until > Instant::now())
    {
        return Ok(entry.hours.clone());
    }
    let hours = read_exchange_hours(&app, &state, day, zone, market).await;
    let current_day = OffsetDateTime::now_utc().to_timezone(zone).date();
    if current_day != day {
        return Ok(MarketExchangeHours::unknown(current_day));
    }
    let ttl = if hours.kind == DayKind::Unknown {
        UNKNOWN_TTL
    } else {
        HOURS_TTL
    };
    *cache = Some(CachedHours {
        day,
        until: Instant::now() + ttl,
        hours: hours.clone(),
    });
    Ok(hours)
}

#[cfg(test)]
mod tests {
    use longbridge::quote::TradingSessionInfo;
    use time::macros::{date, datetime, time};
    use time_tz::timezones::db;

    use super::*;

    fn session(kind: TradeSession, begin: Time, end: Time) -> TradingSessionInfo {
        TradingSessionInfo {
            trade_session: kind,
            begin_time: begin,
            end_time: end,
        }
    }

    fn full_us() -> MarketTradingSession {
        MarketTradingSession {
            market: Market::US,
            trade_sessions: vec![
                session(TradeSession::Intraday, time!(9:30), time!(16:00)),
                session(TradeSession::Pre, time!(4:00), time!(9:30)),
                session(TradeSession::Overnight, time!(20:00), time!(4:00)),
                session(TradeSession::Post, time!(16:00), time!(20:00)),
            ],
        }
    }

    #[test]
    fn provider_hours_use_exact_exchange_offsets_and_do_not_infer_overnight() {
        let provider = [full_us()];
        let zone = db::america::NEW_YORK;
        let winter = same_day_sessions(date!(2026 - 03 - 06), zone, Market::US, &provider).unwrap();
        let summer = same_day_sessions(date!(2026 - 03 - 09), zone, Market::US, &provider).unwrap();
        assert_eq!(
            winter
                .iter()
                .map(|session| session.phase)
                .collect::<Vec<_>>(),
            [SessionPhase::Pre, SessionPhase::Regular, SessionPhase::Post]
        );
        assert_eq!(
            winter[1].start,
            datetime!(2026-03-06 14:30 UTC).unix_timestamp()
        );
        assert_eq!(
            summer[1].start,
            datetime!(2026-03-09 13:30 UTC).unix_timestamp()
        );
        assert_eq!(
            summer[1].end,
            datetime!(2026-03-09 20:00 UTC).unix_timestamp()
        );
        assert_eq!(summer[1].end, summer[2].start);
        assert!(session_epoch(date!(2026 - 03 - 08), time!(2:30), zone).is_none());
        assert!(session_epoch(date!(2026 - 11 - 01), time!(1:30), zone).is_none());
    }

    #[test]
    fn provider_lunch_break_is_preserved_without_an_inferred_session() {
        let response = [MarketTradingSession {
            market: Market::HK,
            trade_sessions: vec![
                session(TradeSession::Intraday, time!(13:00), time!(16:00)),
                session(TradeSession::Intraday, time!(9:30), time!(12:00)),
            ],
        }];
        let sessions = same_day_sessions(
            date!(2026 - 04 - 09),
            db::asia::HONG_KONG,
            Market::HK,
            &response,
        )
        .unwrap();
        assert_eq!(sessions.len(), 2);
        assert_eq!(
            sessions[0].start,
            datetime!(2026-04-09 1:30 UTC).unix_timestamp()
        );
        assert_eq!(sessions[1].start - sessions[0].end, 3600);
    }

    #[test]
    fn invalid_provider_windows_fail_without_estimating_full_hours() {
        let day = date!(2026 - 04 - 09);
        let zone = db::america::NEW_YORK;
        let mut missing = full_us();
        missing.trade_sessions.remove(0);
        let mut overlap = full_us();
        overlap.trade_sessions[0].begin_time = time!(9:00);
        let mut backwards = full_us();
        backwards.trade_sessions[0].end_time = time!(8:00);
        for provider in [
            vec![],
            vec![missing],
            vec![overlap],
            vec![backwards],
            vec![full_us(), full_us()],
        ] {
            assert!(same_day_sessions(day, zone, Market::US, &provider).is_none());
        }
        assert!(same_day_sessions(day, zone, Market::HK, &[full_us()]).is_none());
    }

    #[test]
    fn exact_calendar_response_is_required_and_half_takes_priority() {
        let today = date!(2026 - 11 - 27);
        let days = |full, half| MarketTradingDays {
            trading_days: full,
            half_trading_days: half,
        };
        assert_eq!(
            calendar_day(today, &days(vec![today], vec![])),
            Some(DayKind::Full)
        );
        assert_eq!(
            calendar_day(today, &days(vec![today], vec![today])),
            Some(DayKind::Half)
        );
        assert_eq!(
            calendar_day(today, &days(vec![], vec![])),
            Some(DayKind::Closed)
        );
        assert_eq!(
            calendar_day(today, &days(vec![today], vec![date!(2026 - 11 - 28)])),
            None
        );
    }

    #[test]
    fn calendar_reuse_requires_fresh_evidence_on_exact_day_and_market() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("market.sqlite3");
        let connection = Connection::open(&path).unwrap();
        connection.execute_batch("CREATE TABLE market_calendar_day (market TEXT, day TEXT, status TEXT, fetched_at INTEGER);
            INSERT INTO market_calendar_day VALUES ('US', '2026-11-27', 'half', 10), ('HK', '2026-11-27', 'full', 20);").unwrap();
        let day = date!(2026 - 11 - 27);
        assert_eq!(
            cached_calendar_day(&path, Market::US, day, 40),
            Some((DayKind::Half, 10))
        );
        assert_eq!(
            cached_calendar_day(&path, Market::HK, day, 40),
            Some((DayKind::Full, 20))
        );
        assert_eq!(cached_calendar_day(&path, Market::US, day, 5), None);
        assert_eq!(
            cached_calendar_day(&path, Market::US, day, 10 + CALENDAR_MAX_AGE_SECONDS + 1),
            None
        );
        assert_eq!(
            cached_calendar_day(&path, Market::US, day.next_day().unwrap(), 40),
            None
        );
        assert_eq!(cached_calendar_day(&path, Market::CN, day, 40), None);
    }
}
