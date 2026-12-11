use super::{parse_day, request_json, DailyBar, Market, ProviderHistory, Stock};
use reqwest::Url;
use serde_json::Value;
use time::{Date, Duration};

const ENDPOINT: &str = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get";

fn rows(payload: Value, ticker: &str, share_multiplier: f64) -> Result<Vec<DailyBar>, String> {
    if payload["code"] != 0 {
        return Err("腾讯行情返回错误。".into());
    }
    let Some(value) = payload["data"].get(ticker) else {
        return Err("腾讯行情未找到该标的。".into());
    };
    let Some(series) = value.get("day") else {
        return Ok(Vec::new());
    };
    let series = series.as_array().ok_or("腾讯日线格式无效。")?;
    series
        .iter()
        .map(|row| {
            let number = |index: usize| {
                row[index]
                    .as_str()
                    .and_then(|value| value.parse::<f64>().ok())
                    .ok_or("腾讯日线字段无效。")
            };
            Ok(DailyBar {
                day: parse_day(row[0].as_str().ok_or("腾讯日线日期缺失。")?)?,
                open: number(1)?,
                close: number(2)?,
                high: number(3)?,
                low: number(4)?,
                volume: Some(number(5)? * share_multiplier),
            })
        })
        .collect()
}

pub(super) async fn read(
    stock: &Stock<'_>,
    from: Date,
    through: Date,
) -> Result<ProviderHistory, String> {
    let (ticker, currency, share_multiplier) = match stock.market {
        Market::Hk => (format!("hk{:0>5}", stock.code), "HKD", 1.0),
        Market::Shanghai => (format!("sh{}", stock.code), "CNY", 100.0),
        Market::Shenzhen => (format!("sz{}", stock.code), "CNY", 100.0),
        Market::Us => return Err("腾讯行情支持沪深 A 股和港股日线。".into()),
    };
    let mut start = from;
    let mut bars = Vec::new();
    loop {
        let end = (start + Duration::days(365)).min(through);
        let mut url = Url::parse(ENDPOINT).expect("valid Tencent endpoint");
        url.query_pairs_mut()
            .append_pair("param", &format!("{ticker},day,{start},{end},640,"));
        bars.extend(rows(request_json(url).await?, &ticker, share_multiplier)?);
        if end == through {
            break;
        }
        start = end.next_day().expect("date inside the requested range");
    }
    Ok(ProviderHistory {
        ticker,
        currency: currency.into(),
        price_basis: "unadjusted",
        bars,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_open_close_high_low_and_converts_lots() {
        let data = json!({"code": 0, "data": {"sh600519": {"day": [["2026-12-01", "10", "11", "12", "9", "150.25"]]}}});
        let bar = rows(data, "sh600519", 100.0).unwrap()[0];
        assert_eq!(
            (bar.open, bar.high, bar.low, bar.close),
            (10.0, 12.0, 9.0, 11.0)
        );
        assert_eq!(bar.volume, Some(15025.0));
    }
}
