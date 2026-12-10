use longbridge::{
    quote::{CalcIndex, SecurityBoard, SecurityCalcIndex, SecurityStaticInfo},
    Decimal,
};
use serde::Serialize;
use tauri::{AppHandle, State};
use tokio::time::{error::Elapsed, timeout};

use super::{quote_context, symbols::market_symbol, MarketState, REQUEST_TIMEOUT};

const METRICS: [CalcIndex; 5] = [
    CalcIndex::TotalMarketValue,
    CalcIndex::PeTtmRatio,
    CalcIndex::PbRatio,
    CalcIndex::DividendRatioTtm,
    CalcIndex::YtdChangeRate,
];

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum ProfileStatus {
    Available,
    Unavailable,
    Error,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketReference {
    name_cn: Option<String>,
    name_en: Option<String>,
    name_hk: Option<String>,
    exchange: Option<String>,
    currency: Option<String>,
    board: Option<String>,
    lot_size: Option<i32>,
    total_shares: Option<i64>,
    circulating_shares: Option<i64>,
    hk_shares: Option<i64>,
    eps_ttm: Option<f64>,
    book_value_per_share: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketMetrics {
    market_cap: Option<f64>,
    pe_ttm: Option<f64>,
    price_to_book: Option<f64>,
    dividend_yield_percent: Option<f64>,
    ytd_change_percent: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketProfile {
    symbol: String,
    reference: Option<MarketReference>,
    reference_status: ProfileStatus,
    metrics: Option<MarketMetrics>,
    metrics_status: ProfileStatus,
}

fn printed_text(value: &str) -> Option<String> {
    let value = value.trim();
    (!matches!(value, "" | "-" | "--" | "N/A")).then(|| value.to_owned())
}

fn signed_number(value: Decimal) -> Option<f64> {
    value
        .to_string()
        .parse::<f64>()
        .ok()
        .filter(|value| value.is_finite())
}

fn nonzero_number(value: Decimal) -> Option<f64> {
    signed_number(value).filter(|value| *value != 0.0)
}

fn shares(value: i64) -> Option<i64> {
    // Share counts must survive the JSON bridge as exact JavaScript numbers.
    (value > 0 && value <= 9_007_199_254_740_991).then_some(value)
}

fn same_ticker(value: &str, requested: &str) -> bool {
    market_symbol(value).is_ok_and(|symbol| symbol == requested)
}

fn market_reference(rows: Vec<SecurityStaticInfo>, requested: &str) -> Option<MarketReference> {
    let row = rows
        .into_iter()
        .find(|row| same_ticker(&row.symbol, requested))?;
    Some(MarketReference {
        name_cn: printed_text(&row.name_cn),
        name_en: printed_text(&row.name_en),
        name_hk: printed_text(&row.name_hk),
        exchange: printed_text(&row.exchange),
        currency: printed_text(&row.currency),
        board: (row.board != SecurityBoard::Unknown).then(|| row.board.to_string()),
        lot_size: (row.lot_size > 0).then_some(row.lot_size),
        total_shares: shares(row.total_shares),
        circulating_shares: shares(row.circulating_shares),
        hk_shares: shares(row.hk_shares),
        // StaticInfo maps an empty decimal to zero in SDK 5.7.0. Keep
        // reported signed values and leave ambiguous zeros unavailable.
        eps_ttm: nonzero_number(row.eps_ttm),
        book_value_per_share: nonzero_number(row.bps),
    })
}

fn market_metrics(rows: Vec<SecurityCalcIndex>, requested: &str) -> Option<MarketMetrics> {
    let row = rows
        .into_iter()
        .find(|row| same_ticker(&row.symbol, requested))?;
    let metrics = MarketMetrics {
        market_cap: row
            .total_market_value
            .and_then(super::symbols::positive_quote_value),
        pe_ttm: row.pe_ttm_ratio.and_then(nonzero_number),
        price_to_book: row.pb_ratio.and_then(nonzero_number),
        // The calc index endpoint reports values in percentage points.
        // StaticInfo.dividend_yield is a cash amount per share in this SDK.
        dividend_yield_percent: row
            .dividend_ratio_ttm
            .and_then(signed_number)
            .filter(|value| *value >= 0.0),
        ytd_change_percent: row.ytd_change_rate.and_then(signed_number),
    };
    [
        metrics.market_cap,
        metrics.pe_ttm,
        metrics.price_to_book,
        metrics.dividend_yield_percent,
        metrics.ytd_change_percent,
    ]
    .iter()
    .any(Option::is_some)
    .then_some(metrics)
}

fn profile_section<T, U>(
    result: Result<longbridge::Result<Vec<T>>, Elapsed>,
    convert: impl FnOnce(Vec<T>) -> Option<U>,
) -> (Option<U>, ProfileStatus) {
    match result {
        Ok(Ok(rows)) => match convert(rows) {
            Some(value) => (Some(value), ProfileStatus::Available),
            None => (None, ProfileStatus::Unavailable),
        },
        _ => (None, ProfileStatus::Error),
    }
}

#[tauri::command]
pub async fn read_market_profile(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
) -> Result<MarketProfile, String> {
    let symbol = market_symbol(&symbol)?;
    let (quotes, _) = quote_context(&app, &state).await?;
    let (reference, metrics) = tokio::join!(
        timeout(REQUEST_TIMEOUT, quotes.static_info([symbol.as_str()])),
        timeout(
            REQUEST_TIMEOUT,
            quotes.calc_indexes([symbol.as_str()], METRICS)
        ),
    );
    let (reference, reference_status) =
        profile_section(reference, |rows| market_reference(rows, &symbol));
    let (metrics, metrics_status) = profile_section(metrics, |rows| market_metrics(rows, &symbol));
    Ok(MarketProfile {
        symbol,
        reference,
        reference_status,
        metrics,
        metrics_status,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use longbridge::quote::DerivativeType;
    use serde_json::json;

    fn reference(symbol: &str) -> SecurityStaticInfo {
        SecurityStaticInfo {
            symbol: symbol.into(),
            name_cn: " 示例公司 ".into(),
            name_en: "Example Company".into(),
            name_hk: String::new(),
            exchange: "SEHK".into(),
            currency: "HKD".into(),
            lot_size: 100,
            total_shares: 9_612_464_038,
            circulating_shares: 0,
            hk_shares: 9_007_199_254_740_992,
            eps: Decimal::new(123, 2),
            eps_ttm: Decimal::new(-215, 2),
            bps: Decimal::new(-29, 1),
            dividend_yield: Decimal::new(590, 2),
            stock_derivatives: DerivativeType::empty(),
            board: SecurityBoard::HKEquity,
        }
    }

    #[test]
    fn reference_uses_exact_canonical_ticker_and_preserves_signed_per_share_values() {
        let wrong_symbol = reference("000700.SH");
        let exact = reference("00700.HK");
        let selected = market_reference(vec![wrong_symbol, exact], "700.HK").unwrap();
        let wire = serde_json::to_value(selected).unwrap();
        assert_eq!(wire["nameCn"], "示例公司");
        assert_eq!(wire["nameEn"], "Example Company");
        assert_eq!(wire["board"], "HKEquity");
        assert_eq!(wire["lotSize"], 100);
        assert_eq!(wire["totalShares"], 9_612_464_038_i64);
        assert_eq!(wire["epsTtm"], -2.15);
        assert_eq!(wire["bookValuePerShare"], -2.9);
        for field in ["nameHk", "circulatingShares", "hkShares"] {
            assert!(wire[field].is_null());
        }
        assert!(wire.get("dividendYieldPercent").is_none());
        assert!(market_reference(vec![reference("00700.HK")], "700.SH").is_none());
    }

    #[test]
    fn calculated_metrics_keep_provider_percentage_points_and_leave_unquoted_multiples_empty() {
        let quoted: SecurityCalcIndex = serde_json::from_value(json!({
            "symbol": "00700.HK",
            "ytd_change_rate": "-9.74",
            "dividend_ratio_ttm": "0.64",
            "total_market_value": "2134501670280.00",
            "pe_ttm_ratio": "0",
            "pb_ratio": "-2.18",
        }))
        .unwrap();
        let metrics = market_metrics(vec![quoted], "700.HK").unwrap();
        let wire = serde_json::to_value(metrics).unwrap();
        assert_eq!(wire["ytdChangePercent"], -9.74);
        assert_eq!(wire["dividendYieldPercent"], 0.64);
        assert_eq!(wire["marketCap"], 2_134_501_670_280.0);
        assert_eq!(wire["priceToBook"], -2.18);
        assert!(wire["peTtm"].is_null());

        let zero: SecurityCalcIndex = serde_json::from_value(json!({
            "symbol": "700.HK",
            "dividend_ratio_ttm": "0",
            "ytd_change_rate": "0",
        }))
        .unwrap();
        let zero = market_metrics(vec![zero], "700.HK").unwrap();
        assert_eq!(zero.dividend_yield_percent, Some(0.0));
        assert_eq!(zero.ytd_change_percent, Some(0.0));
    }

    #[test]
    fn independent_sections_distinguish_provider_failure_and_missing_data() {
        let mut zero_fields = reference("700.HK");
        zero_fields.eps_ttm = Decimal::ZERO;
        zero_fields.bps = Decimal::ZERO;
        let (reference, reference_status) = profile_section(Ok(Ok(vec![zero_fields])), |rows| {
            market_reference(rows, "700.HK")
        });
        let (metrics, metrics_status) = profile_section(
            Ok(Err(longbridge::Error::InvalidSecuritySymbol {
                symbol: "fixture".into(),
            })),
            |rows| market_metrics(rows, "700.HK"),
        );
        let partial = serde_json::to_value(MarketProfile {
            symbol: "700.HK".into(),
            reference,
            reference_status,
            metrics,
            metrics_status,
        })
        .unwrap();
        assert_eq!(partial["referenceStatus"], "available");
        assert_eq!(partial["metricsStatus"], "error");
        assert!(partial["reference"]["epsTtm"].is_null());
        assert!(partial["reference"]["bookValuePerShare"].is_null());
        assert!(partial["metrics"].is_null());

        let missing: SecurityCalcIndex =
            serde_json::from_value(json!({ "symbol": "700.HK" })).unwrap();
        let (metrics, status) =
            profile_section(Ok(Ok(vec![missing])), |rows| market_metrics(rows, "700.HK"));
        assert!(metrics.is_none());
        assert_eq!(serde_json::to_value(status).unwrap(), "unavailable");
    }
}
