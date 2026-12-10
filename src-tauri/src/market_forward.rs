use std::{path::Path, time::Duration};

use longbridge::quote::{AdjustType, QuoteContext};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use tauri::{async_runtime, AppHandle, State};
use time::{Date, OffsetDateTime, PrimitiveDateTime, Time};
use time_tz::{OffsetDateTimeExt, OffsetResult, PrimitiveDateTimeExt};
use tokio::time::timeout;

use super::{
    company_events::provider_date, data_directory, existing_quote_context, market_error,
    script_alerts::keep_confirmed, Candle, ChartTradeSessions, MarketKey, MarketState,
    StoredCandle, MAX_LIMIT, REQUEST_TIMEOUT,
};

const DEFAULT_LIMIT: usize = 720;
const FRESH_MILLIS: i64 = 30 * 60 * 1_000;
const NO_CONNECTION: &str = "请先连接长桥，再读取前复权行情。";
const NO_CONFIRMED: &str = "长桥未返回该范围的已确认前复权 K 线。";
const SAVE_FAILED: &str = "无法保存本地前复权行情快照。";
const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS forward_history_snapshot (
        snapshot_id TEXT PRIMARY KEY NOT NULL,
        symbol TEXT NOT NULL,
        period TEXT NOT NULL,
        trade_sessions TEXT NOT NULL CHECK(trade_sessions IN ('intraday', 'all')),
        through TEXT,
        requested_limit INTEGER NOT NULL CHECK(requested_limit BETWEEN 1 AND 1000),
        as_of INTEGER NOT NULL,
        candles TEXT NOT NULL,
        source_times TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS forward_history_scope ON forward_history_snapshot
      (symbol, period, trade_sessions, through, requested_limit, as_of DESC, snapshot_id DESC);";

#[derive(Clone)]
struct ForwardScope {
    key: MarketKey,
    through: Option<Date>,
    limit: usize,
}

impl ForwardScope {
    fn sessions(&self) -> &'static str {
        match self.key.trade_sessions {
            ChartTradeSessions::Intraday => "intraday",
            ChartTradeSessions::All => "all",
        }
    }

    fn boundary(
        &self,
        requested_at: OffsetDateTime,
    ) -> Result<(Option<PrimitiveDateTime>, OffsetDateTime), String> {
        let Some(through) = self.through else {
            return Ok((None, requested_at));
        };
        let zone = self.key.timezone();
        if through >= requested_at.to_timezone(zone).date() {
            return Ok((None, requested_at));
        }
        // The next local midnight lets an inclusive or exclusive server cursor include the chosen day.
        let local_cutoff = through
            .next_day()
            .ok_or("前复权截止日期超出可用范围")?
            .with_time(Time::MIDNIGHT);
        let cutoff = match local_cutoff.assume_timezone(zone) {
            OffsetResult::Some(value) => value,
            OffsetResult::Ambiguous(first, second) => first.min(second),
            OffsetResult::None => return Err("前复权截止日期超出可用范围".into()),
        };
        Ok((Some(local_cutoff), cutoff.min(requested_at)))
    }
}

struct ProviderWindow {
    as_of: i64,
    candles: Vec<Candle>,
    source_times: Vec<i64>,
}

struct StoredWindow {
    snapshot_id: String,
    window: ProviderWindow,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardHistorySnapshot {
    symbol: String,
    period: &'static str,
    trade_sessions: ChartTradeSessions,
    #[serde(skip_serializing_if = "Option::is_none")]
    through: Option<String>,
    price_basis: &'static str,
    price_basis_as_of: i64,
    price_basis_snapshot: String,
    candles: Vec<Candle>,
    source_times: Vec<i64>,
    cached: usize,
    fetched: usize,
    stale: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

fn wire(
    scope: ForwardScope,
    stored: StoredWindow,
    from_cache: bool,
    warning: Option<String>,
) -> ForwardHistorySnapshot {
    let count = stored.window.candles.len();
    ForwardHistorySnapshot {
        symbol: scope.key.symbol,
        period: scope.key.period.id,
        trade_sessions: scope.key.trade_sessions,
        through: scope.through.map(|date| date.to_string()),
        price_basis: "forward",
        price_basis_as_of: stored.window.as_of,
        price_basis_snapshot: stored.snapshot_id,
        candles: stored.window.candles,
        source_times: stored.window.source_times,
        cached: if from_cache { count } else { 0 },
        fetched: if from_cache { 0 } else { count },
        stale: warning.is_some(),
        warning,
    }
}

fn millis(time: OffsetDateTime) -> i64 {
    (time.unix_timestamp_nanos() / 1_000_000) as i64
}

fn read_latest(file: &Path, scope: &ForwardScope) -> Option<StoredWindow> {
    let db = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    db.busy_timeout(Duration::from_secs(3)).ok()?;
    let through = scope.through.map(|date| date.to_string());
    let (snapshot_id, as_of, candles, times): (String, i64, String, String) = db.query_row(
        "SELECT snapshot_id, as_of, candles, source_times FROM forward_history_snapshot
         WHERE symbol = ?1 AND period = ?2 AND trade_sessions = ?3 AND through IS ?4 AND requested_limit = ?5
         ORDER BY as_of DESC, snapshot_id DESC LIMIT 1",
        params![scope.key.symbol, scope.key.period.id, scope.sessions(), through, scope.limit],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    ).optional().ok().flatten()?;
    let candles: Vec<Candle> = serde_json::from_str(&candles).ok()?;
    let source_times: Vec<i64> = serde_json::from_str(&times).ok()?;
    if snapshot_id.len() != 32
        || !snapshot_id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'))
        || as_of <= 0
        || candles.is_empty()
        || candles.len() > scope.limit
        || candles.len() != source_times.len()
    {
        return None;
    }
    Some(StoredWindow {
        snapshot_id,
        window: ProviderWindow {
            as_of,
            candles,
            source_times,
        },
    })
}

fn save_window(
    file: &Path,
    scope: &ForwardScope,
    window: ProviderWindow,
) -> Result<StoredWindow, String> {
    let save_error = |_| SAVE_FAILED.to_owned();
    if let Some(directory) = file.parent() {
        std::fs::create_dir_all(directory).map_err(|_| SAVE_FAILED)?;
    }
    let mut db = Connection::open(file).map_err(save_error)?;
    db.busy_timeout(Duration::from_secs(3))
        .map_err(save_error)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(save_error)?;
    tx.execute_batch(SCHEMA).map_err(save_error)?;
    let candles = serde_json::to_string(&window.candles).map_err(|_| SAVE_FAILED)?;
    let source_times = serde_json::to_string(&window.source_times).map_err(|_| SAVE_FAILED)?;
    let through = scope.through.map(|date| date.to_string());
    let snapshot_id = tx.query_row(
        "INSERT INTO forward_history_snapshot (snapshot_id, symbol, period, trade_sessions, through, requested_limit, as_of, candles, source_times)
         VALUES (lower(hex(randomblob(16))), ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING snapshot_id",
        params![scope.key.symbol, scope.key.period.id, scope.sessions(), through, scope.limit, window.as_of, candles, source_times],
        |row| row.get(0),
    ).map_err(save_error)?;
    tx.commit().map_err(save_error)?;
    Ok(StoredWindow {
        snapshot_id,
        window,
    })
}

fn confirmed_window(
    scope: &ForwardScope,
    mut rows: Vec<StoredCandle>,
    requested_at: OffsetDateTime,
    cutoff: OffsetDateTime,
) -> Result<ProviderWindow, String> {
    rows.sort_unstable_by_key(|row| row.source_time);
    rows.dedup_by_key(|row| row.candle.time);
    keep_confirmed(&scope.key, &mut rows, requested_at, None);
    if cutoff < requested_at {
        // The provider's publication delay applies at request time. A historical cutoff
        // checks the actual period boundary so it does not discard a bar ending exactly there.
        let minutes = scope.key.period.minutes;
        rows.retain(|row| {
            if minutes > 0 {
                row.source_time
                    .checked_add(minutes * 60)
                    .is_some_and(|end| end <= cutoff.unix_timestamp())
            } else {
                scope.key.past_period_end(row.source_time, cutoff)
            }
        });
    }
    if rows.is_empty() {
        return Err(NO_CONFIRMED.into());
    }
    let start = rows.len().saturating_sub(scope.limit);
    let (candles, source_times) = rows
        .into_iter()
        .skip(start)
        .map(|row| (row.candle, row.source_time))
        .unzip();
    Ok(ProviderWindow {
        as_of: millis(requested_at),
        candles,
        source_times,
    })
}

async fn fetch_window(
    quotes: &QuoteContext,
    scope: &ForwardScope,
) -> Result<ProviderWindow, String> {
    let requested_at = OffsetDateTime::now_utc();
    let (anchor, cutoff) = scope.boundary(requested_at)?;
    // One response is a single adjustment basis. Do not append older cached adjusted rows.
    let candles = timeout(
        REQUEST_TIMEOUT,
        quotes.history_candlesticks_by_offset(
            &scope.key.symbol,
            scope.key.period.sdk,
            AdjustType::ForwardAdjust,
            false,
            anchor,
            (scope.limit + 4).min(MAX_LIMIT),
            scope.key.trade_sessions.sdk(),
        ),
    )
    .await
    .map_err(|_| "长桥前复权行情连接超时。")?
    .map_err(market_error)?;
    let rows = candles
        .into_iter()
        .filter_map(|bar| scope.key.candle(bar))
        .collect();
    confirmed_window(scope, rows, requested_at, cutoff)
}

#[tauri::command]
pub async fn load_forward_history(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    trade_sessions: Option<ChartTradeSessions>,
    through: Option<String>,
    limit: Option<usize>,
    refresh: Option<bool>,
) -> Result<ForwardHistorySnapshot, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    let through = through
        .map(|value| {
            provider_date(&value)
                .filter(|date| date.to_string() == value)
                .ok_or_else(|| "前复权截止日期须为 YYYY-MM-DD".to_owned())
        })
        .transpose()?;
    let scope = ForwardScope {
        key,
        through,
        limit: limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT),
    };
    let path = data_directory(&app)?.join("market-forward.sqlite3");
    let read_path = path.clone();
    let read_scope = scope.clone();
    let cached = async_runtime::spawn_blocking(move || read_latest(&read_path, &read_scope))
        .await
        .ok()
        .flatten();
    let fresh = cached.as_ref().is_some_and(|saved| {
        (0..FRESH_MILLIS)
            .contains(&millis(OffsetDateTime::now_utc()).saturating_sub(saved.window.as_of))
    });
    if fresh && refresh != Some(true) {
        if let Some(saved) = cached {
            return Ok(wire(scope, saved, true, None));
        }
    }

    let fetched = match existing_quote_context(&state).await {
        Some(quotes) => match fetch_window(&quotes, &scope).await {
            Ok(window) => {
                let write_scope = scope.clone();
                async_runtime::spawn_blocking(move || save_window(&path, &write_scope, window))
                    .await
                    .map_err(|_| SAVE_FAILED.to_owned())
                    .and_then(|result| result)
            }
            Err(error) => Err(error),
        },
        None => Err(NO_CONNECTION.into()),
    };
    match (fetched, cached) {
        (Ok(window), _) => Ok(wire(scope, window, false, None)),
        (Err(warning), Some(window)) => Ok(wire(scope, window, true, Some(warning))),
        (Err(error), None) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::CandleTradeSession;
    use time::macros::datetime;

    fn scope(period: &str, through: Option<&str>) -> ForwardScope {
        ForwardScope {
            key: MarketKey::parse_chart("NVDA.US", period, ChartTradeSessions::Intraday).unwrap(),
            through: through.map(|value| provider_date(value).unwrap()),
            limit: DEFAULT_LIMIT,
        }
    }

    fn row(source: OffsetDateTime, label: OffsetDateTime, close: f64) -> StoredCandle {
        StoredCandle {
            source_time: source.unix_timestamp(),
            candle: Candle {
                time: label.unix_timestamp(),
                open: close,
                high: close + 1.0,
                low: close - 1.0,
                close,
                volume: 10,
                trade_session: CandleTradeSession::Regular,
            },
        }
    }

    #[test]
    fn through_date_includes_local_daily_period_but_excludes_incomplete_week_and_month() {
        let today = datetime!(2024-07-10 22:00 UTC);
        let daily = scope("1D", Some("2024-06-07"));
        let (anchor, cutoff) = daily.boundary(today).unwrap();
        assert_eq!(anchor, Some(datetime!(2024-06-08 0:00)));
        assert_eq!(cutoff, datetime!(2024-06-08 04:00 UTC));
        let week_ends = [
            row(
                datetime!(2024-06-07 04:00 UTC),
                datetime!(2024-06-07 0:00 UTC),
                120.404,
            ),
            row(
                datetime!(2024-06-10 04:00 UTC),
                datetime!(2024-06-10 0:00 UTC),
                121.254,
            ),
        ];
        let window = confirmed_window(&daily, week_ends.to_vec(), today, cutoff).unwrap();
        assert_eq!(window.candles.len(), 1);
        assert_eq!(window.candles[0].close, 120.404);
        assert_eq!(
            window.source_times,
            [datetime!(2024-06-07 04:00 UTC).unix_timestamp()]
        );

        let weekly = scope("1W", Some("2024-06-05"));
        let weeks = [
            row(
                datetime!(2024-05-20 04:00 UTC),
                datetime!(2024-05-20 0:00 UTC),
                98.0,
            ),
            row(
                datetime!(2024-06-03 04:00 UTC),
                datetime!(2024-06-03 0:00 UTC),
                115.0,
            ),
        ];
        let week = confirmed_window(
            &weekly,
            weeks.to_vec(),
            today,
            weekly.boundary(today).unwrap().1,
        )
        .unwrap();
        assert_eq!(week.candles.len(), 1);
        assert_eq!(week.candles[0].close, 98.0);

        let monthly = scope("1M", Some("2024-06-14"));
        let months = [
            row(
                datetime!(2024-05-01 04:00 UTC),
                datetime!(2024-05-01 0:00 UTC),
                95.0,
            ),
            row(
                datetime!(2024-06-03 04:00 UTC),
                datetime!(2024-06-03 0:00 UTC),
                113.0,
            ),
        ];
        let month = confirmed_window(
            &monthly,
            months.to_vec(),
            today,
            monthly.boundary(today).unwrap().1,
        )
        .unwrap();
        assert_eq!(month.candles.len(), 1);
        let end_of_month = scope("1M", Some("2024-06-30"));
        let full = confirmed_window(
            &end_of_month,
            months.to_vec(),
            today,
            end_of_month.boundary(today).unwrap().1,
        )
        .unwrap();
        assert_eq!(full.candles.len(), 2);
    }

    #[test]
    fn confirmed_intraday_never_reuses_the_current_bar_or_splices_windows() {
        let now = datetime!(2024-06-07 14:06 UTC);
        let mut scope = scope("5m", None);
        scope.limit = 1;
        let before = row(
            datetime!(2024-06-07 13:55 UTC),
            datetime!(2024-06-07 13:55 UTC),
            116.0,
        );
        let confirmed = row(
            datetime!(2024-06-07 14:00 UTC),
            datetime!(2024-06-07 14:00 UTC),
            117.0,
        );
        let provisional = row(
            datetime!(2024-06-07 14:05 UTC),
            datetime!(2024-06-07 14:05 UTC),
            118.0,
        );
        let result = confirmed_window(
            &scope,
            vec![provisional, before, confirmed, confirmed],
            now,
            now,
        )
        .unwrap();
        assert_eq!(result.candles.len(), 1);
        assert_eq!(result.source_times, [confirmed.source_time]);
        assert_eq!(result.candles[0].close, 117.0);
        assert!(confirmed_window(&scope, vec![provisional], now, now).is_err());
    }

    #[test]
    fn historical_overnight_bar_ending_at_local_midnight_remains_eligible() {
        let now = datetime!(2024-06-11 20:00 UTC);
        let mut scope = scope("5m", Some("2024-06-07"));
        scope.key.trade_sessions = ChartTradeSessions::All;
        let (_, cutoff) = scope.boundary(now).unwrap();
        assert_eq!(cutoff, datetime!(2024-06-08 04:00 UTC));
        let prior = row(
            datetime!(2024-06-08 03:55 UTC),
            datetime!(2024-06-08 03:55 UTC),
            117.0,
        );
        let after = row(
            datetime!(2024-06-08 04:00 UTC),
            datetime!(2024-06-08 04:00 UTC),
            118.0,
        );
        let result = confirmed_window(&scope, vec![prior, after], now, cutoff).unwrap();
        assert_eq!(result.candles.len(), 1);
        assert_eq!(result.source_times, [prior.source_time]);
    }

    #[test]
    fn committed_forward_windows_are_immutable_and_scope_exact_across_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("market-forward.sqlite3");
        let raw = temp.path().join("market.sqlite3");
        assert!(read_latest(&file, &scope("1D", None)).is_none());
        assert!(!file.exists());
        let key = scope("1D", None);
        let when = datetime!(2024-06-11 22:00 UTC);
        let recent = |close, requested_at| {
            let sample = row(
                datetime!(2024-06-10 04:00 UTC),
                datetime!(2024-06-10 0:00 UTC),
                close,
            );
            confirmed_window(&key, vec![sample], requested_at, requested_at).unwrap()
        };
        let older = save_window(&file, &key, recent(121.254, when)).unwrap();
        let after = when + time::Duration::hours(2);
        let newer = save_window(&file, &key, recent(120.5, after)).unwrap();
        save_window(
            &file,
            &key,
            recent(200.0, when - time::Duration::minutes(2)),
        )
        .unwrap();
        assert_ne!(older.snapshot_id, newer.snapshot_id);
        assert_eq!(older.snapshot_id.len(), 32);
        assert!(!raw.exists());
        let latest = read_latest(&file, &key).unwrap();
        let returned =
            serde_json::to_value(wire(key.clone(), latest, true, Some(NO_CONNECTION.into())))
                .unwrap();
        assert_eq!(returned["priceBasis"], "forward");
        assert_eq!(returned["priceBasisSnapshot"], newer.snapshot_id);
        assert_eq!(returned["priceBasisAsOf"], millis(after));
        assert_eq!(
            returned["sourceTimes"],
            serde_json::json!([datetime!(2024-06-10 04:00 UTC).unix_timestamp()])
        );
        assert_eq!(returned["candles"][0]["tradeSession"], "regular");
        assert_eq!(returned["candles"][0]["close"], 120.5);
        assert_eq!(returned["stale"], true);
        assert!(read_latest(&file, &scope("1D", Some("2024-06-10"))).is_none());
        assert!(read_latest(&file, &scope("1M", None)).is_none());
        assert!(read_latest(&file, &ForwardScope { limit: 719, ..key }).is_none());
        let database = Connection::open(file).unwrap();
        let contents: String = database
            .query_row(
                "SELECT candles FROM forward_history_snapshot WHERE snapshot_id = ?1",
                [&older.snapshot_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Vec<Candle>>(&contents).unwrap()[0].close,
            121.254
        );
    }
}
