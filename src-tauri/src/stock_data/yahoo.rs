use super::{request_json, DailyBar, Market, ProviderHistory, Stock};
use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;
use time::{Date, Duration, OffsetDateTime};
use time_tz::{OffsetDateTimeExt, Tz};

const ENDPOINT: &str = "https://query1.finance.yahoo.com/v8/finance/chart/";

#[derive(Deserialize)]
struct Quote {
    open: Vec<Option<f64>>,
    high: Vec<Option<f64>>,
    low: Vec<Option<f64>>,
    close: Vec<Option<f64>>,
    volume: Option<Vec<Option<f64>>>,
}

fn rows(payload: Value, ticker: &str, timezone: &'static Tz) -> Result<ProviderHistory, String> {
    let data = &payload["chart"]["result"][0];
    let meta = &data["meta"];
    if meta["symbol"] != ticker
        || !matches!(meta["instrumentType"].as_str(), Some("EQUITY" | "ETF"))
    {
        return Err("Yahoo Finance 未找到该股票。".into());
    }
    let currency = meta["currency"]
        .as_str()
        .filter(|value| value.len() == 3 && value.bytes().all(|byte| byte.is_ascii_uppercase()))
        .ok_or("Yahoo Finance 未提供报价币种。")?;
    let timestamps = data["timestamp"]
        .as_array()
        .ok_or("Yahoo Finance 未返回该区间的日线。")?;
    let quote: Quote = serde_json::from_value(data["indicators"]["quote"][0].clone())
        .map_err(|_| "Yahoo Finance 的日线字段无效。")?;
    if [&quote.open, &quote.high, &quote.low, &quote.close]
        .into_iter()
        .any(|values| values.len() != timestamps.len())
        || quote
            .volume
            .as_ref()
            .is_some_and(|values| values.len() != timestamps.len())
    {
        return Err("Yahoo Finance 的日线时间与价格数量不一致。".into());
    }
    let mut bars = Vec::new();
    for (index, stamp) in timestamps.iter().enumerate() {
        let day = stamp
            .as_i64()
            .and_then(|seconds| OffsetDateTime::from_unix_timestamp(seconds).ok())
            .ok_or("Yahoo Finance 的日线时间无效。")?
            .to_timezone(timezone)
            .date();
        if let (Some(open), Some(high), Some(low), Some(close)) = (
            quote.open[index],
            quote.high[index],
            quote.low[index],
            quote.close[index],
        ) {
            let volume = quote.volume.as_ref().and_then(|values| values[index]);
            bars.push(DailyBar {
                day,
                open,
                high,
                low,
                close,
                volume,
            });
        }
    }
    Ok(ProviderHistory {
        ticker: ticker.into(),
        currency: currency.into(),
        price_basis: "splitAdjusted",
        bars,
    })
}

pub(super) async fn read(
    stock: &Stock<'_>,
    from: Date,
    through: Date,
) -> Result<ProviderHistory, String> {
    let ticker = match stock.market {
        Market::Us => stock.code.replace('.', "-"),
        Market::Hk => format!("{:0>4}.HK", stock.code.trim_start_matches('0')),
        Market::Shanghai => format!("{}.SS", stock.code),
        Market::Shenzhen => format!("{}.SZ", stock.code),
    };
    // Include the UTC offsets on both sides of the exchange-date range.
    let start = (from - Duration::days(1))
        .midnight()
        .assume_utc()
        .unix_timestamp();
    let end = (through + Duration::days(2))
        .midnight()
        .assume_utc()
        .unix_timestamp();
    let mut url = Url::parse(ENDPOINT).expect("valid Yahoo Finance endpoint");
    url.path_segments_mut()
        .expect("hierarchical HTTPS URL")
        .pop_if_empty()
        .push(&ticker);
    url.query_pairs_mut()
        .append_pair("interval", "1d")
        .append_pair("period1", &start.to_string())
        .append_pair("period2", &end.to_string());
    rows(request_json(url).await?, &ticker, stock.market.timezone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use time::macros::datetime;

    #[test]
    fn uses_exchange_date_across_dst_and_keeps_split_adjusted_quote() {
        let payload = json!({"chart": {"result": [{
            "meta": {"symbol": "AAPL", "instrumentType": "EQUITY", "currency": "USD"},
            "timestamp": [datetime!(2026-03-06 14:30 UTC).unix_timestamp(), datetime!(2026-03-09 13:30 UTC).unix_timestamp()],
            "indicators": {"quote": [{"open": [10, 12], "high": [12, 13], "low": [9, 11], "close": [11, 12], "volume": [100, null]}],
                           "adjclose": [{"adjclose": [9, 10]}]}
        }]}});
        let result = rows(payload, "AAPL", Market::Us.timezone()).unwrap();
        assert_eq!(result.bars[0].day.to_string(), "2026-03-06");
        assert_eq!(result.bars[1].day.to_string(), "2026-03-09");
        assert_eq!(result.bars[0].close, 11.0);
        assert_eq!(result.bars[1].volume, None);
        assert_eq!(result.price_basis, "splitAdjusted");
    }
}
