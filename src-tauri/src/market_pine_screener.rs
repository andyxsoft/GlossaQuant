use std::{future::Future, path::PathBuf};

use serde::Serialize;
use tauri::{async_runtime, AppHandle, State};
use time::OffsetDateTime;

use super::{
    data_directory, existing_quote_context, history, script_alerts::keep_confirmed, Cache, Candle,
    CandleTradeSession, MarketKey, MarketState, StoredCandle, NO_MARKET_DATA,
};

const LIMIT: usize = 500;
const MIN_BARS: usize = 2;
const FETCH_LIMIT: usize = LIMIT + 20;
const CACHE_INTERRUPTED: &str = "Pine 选股的行情缓存任务已中断。";
const NO_CONNECTION: &str = "长桥行情尚未连接，无法补齐 Pine 选股样本。";
const NO_CONFIRMED: &str = "长桥未返回已确认的 K 线，已使用本地样本。";
const PROVIDER_BEHIND: &str = "长桥返回的 K 线早于本地已确认行情，已使用本地样本。";

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum SampleSource {
    Cache,
    Longbridge,
}

#[derive(Serialize)]
pub struct PineScreenerSample {
    candles: Vec<Candle>,
    source: SampleSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

fn sample_key(symbol: &str, period: &str) -> Result<MarketKey, String> {
    let key = MarketKey::parse(symbol, period)?;
    if !matches!(
        key.period.id,
        "1m" | "5m" | "15m" | "30m" | "1h" | "2h" | "4h" | "1D" | "1W" | "1M"
    ) {
        return Err("Pine 选股不支持该 K 线周期。".into());
    }
    Ok(key)
}

fn regular(row: &StoredCandle) -> bool {
    row.candle.trade_session == CandleTradeSession::Regular
}

fn cached_rows(cache: &Cache, key: &MarketKey) -> Result<Vec<StoredCandle>, String> {
    let mut rows = cache.read(key, LIMIT)?;
    rows.retain(regular);
    Ok(rows)
}

fn response(
    rows: Vec<StoredCandle>,
    source: SampleSource,
    warning: Option<String>,
) -> PineScreenerSample {
    PineScreenerSample {
        candles: rows.into_iter().map(|row| row.candle).collect(),
        source,
        warning,
    }
}

fn latest(rows: &[StoredCandle]) -> Option<i64> {
    rows.last().map(|row| row.candle.time)
}

async fn load_sample<F>(
    path: PathBuf,
    key: MarketKey,
    refresh: bool,
    now: OffsetDateTime,
    fetch: impl FnOnce(usize) -> F,
) -> Result<PineScreenerSample, String>
where
    F: Future<Output = Result<Vec<StoredCandle>, String>>,
{
    let cache_path = path.clone();
    let cache_key = key.clone();
    let cached =
        async_runtime::spawn_blocking(move || cached_rows(&Cache::open(&cache_path)?, &cache_key))
            .await
            .map_err(|_| CACHE_INTERRUPTED)??;
    if !refresh && cached.len() >= MIN_BARS {
        return Ok(response(cached, SampleSource::Cache, None));
    }

    let mut rows = match fetch(FETCH_LIMIT).await {
        Ok(rows) => rows,
        Err(error) if error == NO_MARKET_DATA => Vec::new(),
        Err(error) if cached.is_empty() => return Err(error),
        Err(error) => return Ok(response(cached, SampleSource::Cache, Some(error))),
    };
    rows.retain(regular);
    keep_confirmed(&key, &mut rows, now, None);
    if rows.is_empty() {
        return Ok(if cached.is_empty() {
            response(rows, SampleSource::Longbridge, None)
        } else {
            response(cached, SampleSource::Cache, Some(NO_CONFIRMED.into()))
        });
    }
    rows.drain(..rows.len().saturating_sub(LIMIT));

    async_runtime::spawn_blocking(move || {
        let mut cache = Cache::open(&path)?;
        let current = cached_rows(&cache, &key)?;
        if latest(&current) > latest(&rows) {
            return Ok(response(
                current,
                SampleSource::Cache,
                Some(PROVIDER_BEHIND.into()),
            ));
        }
        cache.save(&key, &rows)?;
        Ok(response(rows, SampleSource::Longbridge, None))
    })
    .await
    .map_err(|_| CACHE_INTERRUPTED)?
}

#[tauri::command]
pub async fn read_pine_screener_sample(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    refresh: Option<bool>,
) -> Result<PineScreenerSample, String> {
    let key = sample_key(&symbol, &period)?;
    let provider_key = key.clone();
    let path = data_directory(&app)?.join("market.sqlite3");
    load_sample(
        path,
        key,
        refresh.unwrap_or_default(),
        OffsetDateTime::now_utc(),
        |limit| async move {
            let quotes = existing_quote_context(&state).await.ok_or(NO_CONNECTION)?;
            history(&quotes, &provider_key, false, None, limit).await
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use std::future::ready;

    use serde_json::json;
    use time::macros::datetime;

    use super::*;
    use crate::market::ChartTradeSessions;

    const NOW: OffsetDateTime = datetime!(2026-12-07 19:00 UTC);

    fn row(minutes_before_now: i64) -> StoredCandle {
        let time = NOW.unix_timestamp() - minutes_before_now * 60;
        StoredCandle {
            source_time: time,
            candle: Candle {
                time,
                open: 5.0,
                high: 6.0,
                low: 4.0,
                close: 5.5,
                volume: 10,
                trade_session: CandleTradeSession::Regular,
            },
        }
    }

    #[tokio::test]
    async fn reuses_latest_normal_confirmed_cache_without_opening_a_provider_connection() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("market.sqlite3");
        let key = sample_key(" aapl.us ", "1m").unwrap();
        let mut cache = Cache::open(&path).unwrap();
        let regular: Vec<_> = (40..=540).rev().map(row).collect();
        cache.save(&key, &regular).unwrap();
        let mut all = key.clone();
        all.trade_sessions = ChartTradeSessions::All;
        let mut extended = row(30);
        extended.candle.trade_session = CandleTradeSession::Post;
        cache.save(&all, &[extended]).unwrap();
        let detached = row(31);
        cache
            .save_window(
                &key,
                &[detached],
                (detached.candle.time, detached.candle.time),
            )
            .unwrap();
        drop(cache);

        let sample = load_sample(path, key, false, NOW, |_| async {
            panic!("a warm sample must not ask Longbridge");
        })
        .await
        .unwrap();
        assert!(matches!(sample.source, SampleSource::Cache));
        assert!(sample.warning.is_none());
        assert_eq!(sample.candles.len(), LIMIT);
        assert_eq!(sample.candles.first().unwrap().time, row(539).candle.time);
        assert_eq!(sample.candles.last().unwrap().time, row(40).candle.time);
    }

    #[tokio::test]
    async fn backfill_fetches_once_and_persists_only_the_latest_confirmed_regular_rows() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("market.sqlite3");
        let key = sample_key("700.HK", "1m").unwrap();
        let sample = load_sample(path.clone(), key.clone(), false, NOW, |limit| {
            assert_eq!(limit, FETCH_LIMIT);
            let mut rows: Vec<_> = (0..FETCH_LIMIT as i64).rev().map(row).collect();
            rows[0].candle.trade_session = CandleTradeSession::Post;
            ready(Ok(rows))
        })
        .await
        .unwrap();
        assert!(matches!(sample.source, SampleSource::Longbridge));
        assert_eq!(sample.candles.len(), LIMIT);
        assert_eq!(sample.candles.first().unwrap().time, row(500).candle.time);
        assert_eq!(sample.candles.last().unwrap().time, row(1).candle.time);
        let cache = Cache::open(&path).unwrap();
        let saved = cache.read(&key, FETCH_LIMIT).unwrap();
        assert_eq!(saved.len(), LIMIT);
        assert!(saved.iter().all(regular));
        assert_eq!(latest(&saved), Some(row(1).candle.time));
        assert!(cache.last_sync(&key).unwrap().is_none());
    }

    #[tokio::test]
    async fn forced_refresh_keeps_newer_or_available_cache_with_a_warning() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("market.sqlite3");
        let key = sample_key("AAPL.US", "1m").unwrap();
        Cache::open(&path)
            .unwrap()
            .save(&key, &[row(41), row(40)])
            .unwrap();

        let refreshed = load_sample(path.clone(), key.clone(), true, NOW, |_| {
            // A confirmation reached SQLite while the provider request was in flight.
            Cache::open(&path).unwrap().save(&key, &[row(39)]).unwrap();
            let mut stale_overlap = row(41);
            stale_overlap.candle.close = 4.5;
            ready(Ok(vec![row(50), stale_overlap]))
        })
        .await
        .unwrap();
        assert!(matches!(refreshed.source, SampleSource::Cache));
        assert_eq!(refreshed.warning.as_deref(), Some(PROVIDER_BEHIND));
        assert_eq!(refreshed.candles.last().unwrap().time, row(39).candle.time);
        let persisted = Cache::open(&path).unwrap().read(&key, LIMIT).unwrap();
        assert_eq!(persisted.len(), 3);
        assert_eq!(persisted[0].candle.time, row(41).candle.time);
        assert_eq!(persisted[0].candle.close, row(41).candle.close);

        let offline = load_sample(path.clone(), key.clone(), true, NOW, |_| {
            ready(Err(NO_CONNECTION.into()))
        })
        .await
        .unwrap();
        assert!(matches!(offline.source, SampleSource::Cache));
        assert_eq!(offline.warning.as_deref(), Some(NO_CONNECTION));
        let absent = load_sample(path, key, true, NOW, |_| ready(Err(NO_MARKET_DATA.into())))
            .await
            .unwrap();
        assert!(matches!(absent.source, SampleSource::Cache));
        assert_eq!(absent.warning.as_deref(), Some(NO_CONFIRMED));
    }

    #[tokio::test]
    async fn empty_provider_result_is_distinct_from_non_connected_and_single_bar_samples() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("market.sqlite3");
        let key = sample_key("AAPL.US", "1m").unwrap();
        let failure = load_sample(path.clone(), key.clone(), false, NOW, |_| {
            ready(Err(NO_CONNECTION.into()))
        })
        .await;
        assert!(matches!(failure, Err(error) if error == NO_CONNECTION));

        let empty = load_sample(path.clone(), key.clone(), false, NOW, |_| {
            ready(Ok(vec![row(0)]))
        })
        .await
        .unwrap();
        assert_eq!(
            serde_json::to_value(empty).unwrap(),
            json!({"candles":[], "source":"longbridge"})
        );
        let no_data = load_sample(path.clone(), key.clone(), false, NOW, |_| {
            ready(Err(NO_MARKET_DATA.into()))
        })
        .await
        .unwrap();
        assert_eq!(
            serde_json::to_value(no_data).unwrap(),
            json!({"candles":[], "source":"longbridge"})
        );

        let one = load_sample(path, key, false, NOW, |_| ready(Ok(vec![row(21)])))
            .await
            .unwrap();
        assert_eq!(one.candles.len(), 1);
        assert!(matches!(one.source, SampleSource::Longbridge));
        assert!(one.warning.is_none());
    }

    #[test]
    fn restricts_inputs_to_standard_screener_intervals() {
        for period in ["1m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W", "1M"] {
            let key = sample_key("700.HK", period).unwrap();
            assert_eq!(key.period.id, period);
            assert_eq!(key.trade_sessions, ChartTradeSessions::Intraday);
        }
        for period in ["3m", "7m", "45m", "3h", "1Q", "1Y"] {
            assert!(sample_key("700.HK", period).is_err());
        }
    }
}
