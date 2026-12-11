mod history_store;
mod tencent;
mod yahoo;

use reqwest::{redirect::Policy, Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, path::PathBuf, sync::OnceLock, time::Duration};
use tauri::AppHandle;
use time::{
    format_description::BorrowedFormatItem, macros::format_description, Date, OffsetDateTime,
};
use time_tz::{timezones::db, OffsetDateTimeExt, Tz};

const DATE_FORMAT: &[BorrowedFormatItem<'_>] = format_description!("[year]-[month]-[day]");
const MAX_RESPONSE: usize = 4 * 1024 * 1024;
const MAX_RANGE_DAYS: i64 = 3660;
static HTTP: OnceLock<Client> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Source {
    Tencent,
    Yahoo,
}

#[derive(Clone, Copy)]
enum Market {
    Us,
    Hk,
    Shanghai,
    Shenzhen,
}

impl Market {
    fn timezone(self) -> &'static Tz {
        match self {
            Self::Us => db::america::NEW_YORK,
            Self::Hk => db::asia::HONG_KONG,
            Self::Shanghai | Self::Shenzhen => db::asia::SHANGHAI,
        }
    }
}

struct Stock<'a> {
    code: &'a str,
    market: Market,
}

impl<'a> Stock<'a> {
    fn parse(symbol: &'a str) -> Result<Self, String> {
        let (code, suffix) = symbol
            .rsplit_once('.')
            .ok_or("请输入带市场后缀的股票代码。")?;
        let numeric = || code.bytes().all(|byte| byte.is_ascii_digit());
        let market = match suffix {
            "US" if !code.is_empty()
                && code.len() <= 12
                && code.as_bytes()[0].is_ascii_alphabetic()
                && code.bytes().all(|byte| {
                    byte.is_ascii_uppercase()
                        || byte.is_ascii_digit()
                        || matches!(byte, b'.' | b'-')
                }) =>
            {
                Market::Us
            }
            "HK" if !code.is_empty()
                && code.len() <= 5
                && numeric()
                && code
                    .parse::<u16>()
                    .is_ok_and(|value| (1..=9999).contains(&value)) =>
            {
                Market::Hk
            }
            "SH" if code.len() == 6
                && numeric()
                && ["600", "601", "603", "605", "688", "689"]
                    .iter()
                    .any(|prefix| code.starts_with(prefix)) =>
            {
                Market::Shanghai
            }
            "SZ" if code.len() == 6
                && numeric()
                && ["000", "001", "002", "003", "300", "301"]
                    .iter()
                    .any(|prefix| code.starts_with(prefix)) =>
            {
                Market::Shenzhen
            }
            _ => return Err("该股票代码或市场不在此行情源的支持范围内。".into()),
        };
        Ok(Self { code, market })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StockHistoryRequest {
    source: Source,
    symbol: String,
    from: String,
    through: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct DailyBar {
    day: Date,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: Option<f64>,
}

struct ProviderHistory {
    ticker: String,
    currency: String,
    price_basis: &'static str,
    bars: Vec<DailyBar>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Provenance {
    source: Source,
    ticker: String,
    currency: String,
    price_basis: String,
    batch_id: String,
}

#[derive(Debug, Serialize)]
struct Candle {
    time: i64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockHistory {
    candles: Vec<Candle>,
    has_volume: bool,
    provenance: Provenance,
    query_through: String,
    storage: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

fn parse_day(value: &str) -> Result<Date, String> {
    Date::parse(value, DATE_FORMAT).map_err(|_| "行情日期须为 YYYY-MM-DD。".into())
}

async fn request_json(url: Url) -> Result<Value, String> {
    let client = match HTTP.get() {
        Some(client) => client,
        None => {
            let client = Client::builder()
                .timeout(Duration::from_secs(12))
                .redirect(Policy::none())
                .user_agent("Mozilla/5.0")
                .build()
                .map_err(|_| "无法初始化历史行情连接。")?;
            HTTP.get_or_init(|| client)
        }
    };
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "历史行情请求失败，请检查网络后重试。")?;
    if !response.status().is_success() {
        return Err(format!(
            "行情源暂不可用（HTTP {}）。",
            response.status().as_u16()
        ));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "历史行情响应读取失败。")?
    {
        if body.len() + chunk.len() > MAX_RESPONSE {
            return Err("历史行情响应过大，请缩短日期范围。".into());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "行情源返回的格式无法识别。".into())
}

fn normalize(
    source: Source,
    history: ProviderHistory,
    from: Date,
    through: Date,
) -> Result<StockHistory, String> {
    let mut rows = BTreeMap::new();
    for bar in history
        .bars
        .into_iter()
        .filter(|bar| (from..=through).contains(&bar.day))
    {
        if ![bar.open, bar.high, bar.low, bar.close]
            .into_iter()
            .all(|price| price.is_finite() && price > 0.0)
            || bar.high < bar.open.max(bar.close)
            || bar.low > bar.open.min(bar.close)
            || bar
                .volume
                .is_some_and(|volume| !volume.is_finite() || volume < 0.0)
        {
            return Err(format!("行情源返回的 {} 价量无效。", bar.day));
        }
        if rows
            .insert(bar.day, bar)
            .is_some_and(|previous| previous != bar)
        {
            return Err(format!("行情源返回的 {} 日线互相冲突。", bar.day));
        }
    }
    if rows.len() < 2 {
        return Err("日期范围内不足两根已结束的日线。".into());
    }
    let has_volume = rows.values().all(|bar| bar.volume.is_some());
    let candles = rows
        .into_values()
        .map(|bar| Candle {
            time: day_time(bar.day),
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: if has_volume {
                bar.volume.unwrap_or_default()
            } else {
                0.0
            },
        })
        .collect();
    Ok(StockHistory {
        candles,
        has_volume,
        query_through: through.to_string(),
        storage: "download",
        warning: None,
        provenance: Provenance {
            source,
            ticker: history.ticker,
            currency: history.currency,
            price_basis: history.price_basis.into(),
            batch_id: String::new(),
        },
    })
}

fn day_time(day: Date) -> i64 {
    day.midnight().assume_utc().unix_timestamp()
}

async fn read_stored(
    root: PathBuf,
    source: Source,
    symbol: String,
    from: Date,
    through: Date,
    fresh_at: Option<i64>,
) -> Result<Option<StockHistory>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        history_store::HistoryStore::open(&root, source)?.read(&symbol, from, through, fresh_at)
    })
    .await
    .map_err(|_| "无法读取本机历史行情。")?
}

#[tauri::command]
pub async fn read_stock_daily_history(
    app: AppHandle,
    request: StockHistoryRequest,
) -> Result<StockHistory, String> {
    let root = crate::platform::app_directory(&app).map_err(|_| "无法定位本机历史行情目录。")?;
    sync_stock_daily_history(root, request).await
}

async fn sync_stock_daily_history(
    root: PathBuf,
    request: StockHistoryRequest,
) -> Result<StockHistory, String> {
    let stock = Stock::parse(&request.symbol)?;
    let symbol = if matches!(stock.market, Market::Hk) {
        format!("{}.HK", stock.code.trim_start_matches('0'))
    } else {
        request.symbol.clone()
    };
    let from = parse_day(&request.from)?;
    let requested_end = parse_day(&request.through)?;
    if from.year() < 1900
        || requested_end < from
        || (requested_end - from).whole_days() > MAX_RANGE_DAYS
    {
        return Err("请选择有效的起止日期，范围最多十年。".into());
    }
    let clock = OffsetDateTime::now_utc();
    let now = (clock.unix_timestamp_nanos() / 1_000_000) as i64;
    let today = clock.to_timezone(stock.market.timezone()).date();
    let through = requested_end.min(
        today
            .previous_day()
            .expect("current date has a previous day"),
    );
    if through < from {
        return Err("日期范围内没有已结束的交易日。".into());
    }

    let source = request.source;
    if let Some(cached) = read_stored(
        root.clone(),
        source,
        symbol.clone(),
        from,
        through,
        Some(now),
    )
    .await?
    {
        return Ok(cached);
    }
    let downloaded = tokio::time::timeout(Duration::from_secs(35), async {
        match source {
            Source::Tencent => tencent::read(&stock, from, through).await,
            Source::Yahoo => yahoo::read(&stock, from, through).await,
        }
    })
    .await
    .map_err(|_| "历史行情请求超时。".to_owned())
    .and_then(|result| result)
    .and_then(|history| normalize(source, history, from, through));
    let mut history = match downloaded {
        Ok(history) => history,
        Err(error) => {
            let cached = read_stored(root, source, symbol.clone(), from, through, None).await?;
            let Some(mut cached) = cached else {
                return Err(error);
            };
            cached.warning = Some(error);
            return Ok(cached);
        }
    };
    let captured_at = (OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64;
    tauri::async_runtime::spawn_blocking(move || {
        history_store::HistoryStore::open(&root, source)?.put(
            &symbol,
            from,
            captured_at,
            &mut history,
        )?;
        Ok(history)
    })
    .await
    .map_err(|_| "无法保存本机历史行情。")?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(day: &str, volume: Option<f64>) -> DailyBar {
        DailyBar {
            day: parse_day(day).unwrap(),
            open: 10.0,
            high: 12.0,
            low: 9.0,
            close: 11.0,
            volume,
        }
    }

    fn history(bars: Vec<DailyBar>) -> ProviderHistory {
        ProviderHistory {
            ticker: "AAPL".into(),
            currency: "USD".into(),
            price_basis: "splitAdjusted",
            bars,
        }
    }

    #[test]
    fn sorts_by_trading_date_and_rejects_conflicts() {
        let first = bar("2026-03-06", Some(100.0));
        let second = bar("2026-03-09", None);
        let result = normalize(
            Source::Yahoo,
            history(vec![second, first, first]),
            first.day,
            second.day,
        )
        .unwrap();
        assert_eq!(result.candles.len(), 2);
        assert_eq!(
            result.candles[0].time,
            first.day.midnight().assume_utc().unix_timestamp()
        );
        assert_eq!(result.candles[1].time - result.candles[0].time, 3 * 86400);
        assert!(!result.has_volume);
        let conflict = DailyBar {
            volume: Some(101.0),
            ..first
        };
        assert!(normalize(
            Source::Yahoo,
            history(vec![first, conflict, second]),
            first.day,
            second.day
        )
        .is_err());
    }

    #[test]
    fn rejects_index_and_ambiguous_market_codes() {
        for symbol in [".SPX.US", "000001.SH", "000001", "80700.HK", "AAPL/ABC.US"] {
            assert!(Stock::parse(symbol).is_err(), "{symbol}");
        }
        for symbol in ["AAPL.US", "BRK.B.US", "0700.HK", "600519.SH", "000001.SZ"] {
            assert!(Stock::parse(symbol).is_ok(), "{symbol}");
        }
    }

    #[test]
    fn persists_each_source_and_historical_revision_separately() {
        let dir = tempfile::tempdir().unwrap();
        let from = parse_day("2026-01-05").unwrap();
        let through = parse_day("2026-01-07").unwrap();
        let earlier = bar("2026-01-05", Some(100.0));
        let later = bar("2026-01-06", Some(100.0));
        let mut yahoo =
            normalize(Source::Yahoo, history(vec![earlier, later]), from, through).unwrap();
        let mut tencent = normalize(
            Source::Tencent,
            ProviderHistory {
                ticker: "hk00700".into(),
                currency: "HKD".into(),
                price_basis: "unadjusted",
                bars: vec![
                    DailyBar {
                        close: 10.0,
                        ..earlier
                    },
                    later,
                ],
            },
            from,
            through,
        )
        .unwrap();
        let mut store = history_store::HistoryStore::open(dir.path(), Source::Yahoo).unwrap();
        assert!(store.put("700.HK", from, 1_000, &mut tencent).is_err());
        store.put("700.HK", from, 1_000, &mut yahoo).unwrap();
        let original = yahoo.provenance.batch_id.clone();
        store.put("700.HK", from, 2_000, &mut yahoo).unwrap();
        assert_eq!(yahoo.provenance.batch_id, original);
        yahoo.candles[0].close = 12.0;
        store.put("700.HK", from, 3_000, &mut yahoo).unwrap();
        assert_ne!(yahoo.provenance.batch_id, original);
        drop(store);

        let mut other = history_store::HistoryStore::open(dir.path(), Source::Tencent).unwrap();
        assert!(other.read("700.HK", from, through, None).unwrap().is_none());
        other.put("700.HK", from, 3_000, &mut tencent).unwrap();
        drop(other);
        let read = |source| {
            history_store::HistoryStore::open(dir.path(), source)
                .unwrap()
                .read("700.HK", from, through, None)
                .unwrap()
                .unwrap()
        };
        assert_eq!(read(Source::Yahoo).candles[0].close, 12.0);
        assert_eq!(read(Source::Tencent).candles[0].close, 10.0);
        assert_ne!(
            read(Source::Tencent).provenance.batch_id,
            yahoo.provenance.batch_id
        );
        let local =
            rusqlite::Connection::open(dir.path().join(Source::YAHOO_HISTORY_FILE)).unwrap();
        let batches: i64 = local
            .query_row("SELECT count(*) FROM history_batch", [], |row| row.get(0))
            .unwrap();
        assert_eq!(batches, 2);
        assert!(history_store::HistoryStore::open(dir.path(), Source::Yahoo)
            .unwrap()
            .read("700.HK", from, through, Some(1_000_000))
            .unwrap()
            .is_none());
    }

    #[test]
    fn concurrent_imports_publish_one_complete_batch() {
        let dir = tempfile::tempdir().unwrap();
        let from = parse_day("2026-01-05").unwrap();
        let through = parse_day("2026-01-06").unwrap();
        let barrier = std::sync::Barrier::new(2);
        let import = || {
            let mut sample = normalize(
                Source::Yahoo,
                history(vec![
                    bar("2026-01-05", Some(100.0)),
                    bar("2026-01-06", Some(200.0)),
                ]),
                from,
                through,
            )
            .unwrap();
            barrier.wait();
            let mut store = history_store::HistoryStore::open(dir.path(), Source::Yahoo).unwrap();
            store.put("AAPL.US", from, 1_000, &mut sample).unwrap();
            sample.provenance.batch_id
        };
        let batch_id = std::thread::scope(|threads| {
            let first = threads.spawn(import);
            let second = threads.spawn(import);
            let batch_id = first.join().unwrap();
            assert_eq!(batch_id, second.join().unwrap());
            batch_id
        });

        let local =
            rusqlite::Connection::open(dir.path().join(Source::YAHOO_HISTORY_FILE)).unwrap();
        let (id, batches, rows): (String, i64, i64) = local
            .query_row(
                "SELECT id, (SELECT count(*) FROM history_batch),
                        (SELECT count(*) FROM history_bar WHERE batch_id = id) FROM history_batch",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!((id, batches, rows), (batch_id, 1, 2));
    }

    #[test]
    #[ignore = "requires network access to public market data endpoints"]
    fn public_daily_sources() {
        tauri::async_runtime::block_on(async {
            for (source, symbol) in [
                (Source::Tencent, "600519.SH"),
                (Source::Tencent, "700.HK"),
                (Source::Yahoo, "AAPL.US"),
                (Source::Yahoo, "700.HK"),
            ] {
                let directory = tempfile::tempdir().unwrap();
                let result = sync_stock_daily_history(
                    directory.path().to_owned(),
                    StockHistoryRequest {
                        source,
                        symbol: symbol.into(),
                        from: "2026-11-30".into(),
                        through: "2026-12-04".into(),
                    },
                )
                .await
                .unwrap_or_else(|error| panic!("{source:?} {symbol}: {error}"));
                assert_eq!(result.candles.len(), 5, "{source:?} {symbol}");
                assert!(result.has_volume);
                println!("{source:?} {symbol}: {} bars", result.candles.len());
            }
        });
    }
}
