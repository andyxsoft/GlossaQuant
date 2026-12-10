use std::{
    cmp::Ordering,
    collections::{BTreeMap, HashSet, VecDeque},
    sync::Mutex,
    time::Duration,
};

use longbridge::{
    httpclient::{HttpClient, Json, Method},
    screener::ScreenerCondition,
    ScreenerContext,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use tokio::{
    sync::oneshot,
    time::{sleep_until, timeout, Instant},
};

use super::{market_error, screener_context, symbols::market_symbol, MarketState, REQUEST_TIMEOUT};

const PAGE_SIZE: u32 = 30;
const MAX_PAGE: u32 = 1_000;
const MAX_NUMERIC_BOUND: f64 = 1e15;
const SCAN_PAGE_SIZE: u32 = 100;
const SCAN_MAX_PAGES: u32 = 120;
const SCAN_TIMEOUT: Duration = Duration::from_secs(95);
const SCAN_INTERVAL: Duration = Duration::from_millis(650);
const MAX_SCOPE_SYMBOLS: usize = 12_000;
const MAX_CANCELED_IDS: usize = 64;
const INVALID_SCOPE: &str = "选股标的范围无效。";
const SCAN_CANCELED: &str = "长桥范围选股已取消。";
const SCAN_TIMED_OUT: &str = "长桥范围选股超时，请增加筛选条件后重试。";
const SCAN_INCOMPLETE: &str = "长桥未返回完整的选股范围，请增加筛选条件后重试。";
const SCAN_BUSY: &str = "长桥范围选股暂不可用，请重试。";

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum ScreenMarket {
    Us,
    Hk,
    Cn,
}

impl ScreenMarket {
    fn code(self) -> &'static str {
        match self {
            Self::Us => "US",
            Self::Hk => "HK",
            Self::Cn => "CN",
        }
    }

    fn currency(self) -> &'static str {
        match self {
            Self::Us => "USD",
            Self::Hk => "HKD",
            Self::Cn => "CNY",
        }
    }

    fn contains(self, symbol: &str) -> bool {
        match self {
            Self::Us => symbol.ends_with(".US"),
            Self::Hk => symbol.ends_with(".HK"),
            Self::Cn => symbol.ends_with(".SH") || symbol.ends_with(".SZ"),
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
enum ScreenKey {
    Prevclose,
    Prevchg,
    Marketcap,
    Pettm,
    Pbmrq,
    Roe,
    Divyld,
    Balance,
    #[serde(rename = "turnover_rate")]
    TurnoverRate,
    #[serde(rename = "rsi_day")]
    RsiDay,
    #[serde(rename = "macd_day")]
    MacdDay,
}

const NUMERIC_KEYS: [ScreenKey; 9] = [
    ScreenKey::Prevclose,
    ScreenKey::Prevchg,
    ScreenKey::Marketcap,
    ScreenKey::Pettm,
    ScreenKey::Pbmrq,
    ScreenKey::Roe,
    ScreenKey::Divyld,
    ScreenKey::Balance,
    ScreenKey::TurnoverRate,
];

impl ScreenKey {
    fn code(self) -> &'static str {
        match self {
            Self::Prevclose => "prevclose",
            Self::Prevchg => "prevchg",
            Self::Marketcap => "marketcap",
            Self::Pettm => "pettm",
            Self::Pbmrq => "pbmrq",
            Self::Roe => "roe",
            Self::Divyld => "divyld",
            Self::Balance => "balance",
            Self::TurnoverRate => "turnover_rate",
            Self::RsiDay => "rsi_day",
            Self::MacdDay => "macd_day",
        }
    }

    fn is_technical(self) -> bool {
        matches!(self, Self::RsiDay | Self::MacdDay)
    }

    fn requires_nonnegative_bound(self) -> bool {
        matches!(
            self,
            Self::Prevclose | Self::Marketcap | Self::Balance | Self::TurnoverRate | Self::Divyld
        )
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ScreenSignal {
    Goldenfork,
    Deadcross,
}

impl ScreenSignal {
    fn code(self) -> &'static str {
        match self {
            Self::Goldenfork => "goldenfork",
            Self::Deadcross => "deadcross",
        }
    }
}

#[derive(Debug, Deserialize)]
struct ScreenFilter {
    key: ScreenKey,
    min: Option<f64>,
    max: Option<f64>,
    signal: Option<ScreenSignal>,
}

impl ScreenFilter {
    fn condition(&self) -> Result<ScreenerCondition, String> {
        let tech_values = if self.key.is_technical() {
            let signal = self
                .signal
                .filter(|_| self.min.is_none() && self.max.is_none())
                .ok_or("RSI 和 MACD 筛选需要选择信号。")?;
            json!({ "period": "day", "category": signal.code() })
        } else {
            if self.signal.is_some() || (self.min.is_none() && self.max.is_none()) {
                return Err("数值筛选需要至少一个有效边界。".into());
            }
            for bound in [self.min, self.max].into_iter().flatten() {
                if !bound.is_finite() || bound.abs() > MAX_NUMERIC_BOUND {
                    return Err("数值筛选边界超出可用范围。".into());
                }
                if self.key.requires_nonnegative_bound() && bound < 0.0 {
                    return Err("该指标的筛选边界不能为负。".into());
                }
            }
            if self.min.zip(self.max).is_some_and(|(min, max)| min > max) {
                return Err("筛选条件的最小值不能大于最大值。".into());
            }
            json!({})
        };
        Ok(ScreenerCondition {
            key: self.key.code().into(),
            min: self.min.map(|bound| bound.to_string()).unwrap_or_default(),
            max: self.max.map(|bound| bound.to_string()).unwrap_or_default(),
            tech_values,
        })
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum SortDirection {
    Asc,
    Desc,
}

#[derive(Clone, Copy, Debug, Deserialize)]
struct PageSort {
    key: ScreenKey,
    direction: SortDirection,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRequest {
    market: ScreenMarket,
    filters: Vec<ScreenFilter>,
    sort: PageSort,
    page: u32,
    #[serde(default, deserialize_with = "deserialize_symbols")]
    symbols: Option<Vec<String>>,
    request_id: Option<String>,
}

fn deserialize_symbols<'de, D>(deserializer: D) -> Result<Option<Vec<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Vec::<String>::deserialize(deserializer).map(Some)
}

impl ScreenRequest {
    fn conditions(&self) -> Result<Vec<ScreenerCondition>, String> {
        if self.page > MAX_PAGE || self.sort.key.is_technical() {
            return Err("选股分页或排序条件无效。".into());
        }
        let mut keys = HashSet::new();
        self.filters
            .iter()
            .map(|filter| {
                if !keys.insert(filter.key) {
                    return Err("请为每个指标保留一个筛选条件。".into());
                }
                filter.condition()
            })
            .collect()
    }

    fn columns(&self) -> Vec<&'static str> {
        NUMERIC_KEYS
            .into_iter()
            .chain(
                self.filters
                    .iter()
                    .filter_map(|filter| filter.key.is_technical().then_some(filter.key)),
            )
            .map(ScreenKey::code)
            .collect()
    }

    fn scope(&self) -> Result<Option<HashSet<String>>, String> {
        let Some(input) = &self.symbols else {
            return Ok(None);
        };
        if input.len() > MAX_SCOPE_SYMBOLS
            || self
                .request_id
                .as_deref()
                .is_some_and(|id| !valid_request_id(id))
        {
            return Err(INVALID_SCOPE.into());
        }
        let mut symbols = HashSet::new();
        for candidate in input {
            let symbol = market_symbol(candidate).map_err(|_| INVALID_SCOPE)?;
            if self.market.contains(&symbol) {
                symbols.insert(symbol);
            }
        }
        Ok(Some(symbols))
    }

    fn sortable_body(
        &self,
        mut filters: Vec<ScreenerCondition>,
        columns: &[&str],
        query: ProviderPage,
    ) -> Value {
        for filter in &mut filters {
            filter.key.insert_str(0, "filter_");
        }
        // The native SDK method lacks sorting. The official CLI uses the
        // column's zero-based position in the return fields on the same endpoint.
        let sort_by = columns
            .iter()
            .position(|key| *key == query.sort.key.code())
            .expect("validated sort key included in return columns");
        json!({
            "market": self.market.code(),
            "filters": filters,
            "returns": columns.iter().map(|key| format!("filter_{key}")).collect::<Vec<_>>(),
            "industries": [],
            "sort_by": sort_by,
            "sort_order": match query.sort.direction { SortDirection::Asc => 0, SortDirection::Desc => 1 },
            "page": query.number,
            "size": query.size,
        })
    }

    fn provider_page(&self) -> ProviderPage {
        ProviderPage {
            number: self.page,
            size: PAGE_SIZE,
            sort: self.sort,
        }
    }
}

#[derive(Clone, Copy)]
struct ProviderPage {
    number: u32,
    size: u32,
    sort: PageSort,
}

#[derive(Debug, Serialize)]
struct ScreenRow {
    symbol: String,
    name: String,
    values: BTreeMap<String, Option<String>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenPage {
    total: u64,
    rows: Vec<ScreenRow>,
    page_size: u32,
    sort_scope: &'static str,
    currency: &'static str,
    units: BTreeMap<String, String>,
}

fn key_without_prefix(key: &str) -> &str {
    key.strip_prefix("filter_").unwrap_or(key)
}

fn indicator_value(value: &Value) -> Option<String> {
    match value {
        Value::Number(value) => Some(value.to_string()),
        Value::String(value) => {
            let value = value.trim();
            (!value.is_empty() && !matches!(value, "-" | "--" | "N/A" | "—"))
                .then(|| value.to_owned())
        }
        _ => None,
    }
}

fn provider_count(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

fn sort_page(rows: &mut [ScreenRow], sort: PageSort) {
    let number = |row: &ScreenRow| {
        row.values
            .get(sort.key.code())
            .and_then(|value| value.as_deref())
            .and_then(|value| value.parse::<f64>().ok())
            .filter(|value| value.is_finite())
    };
    rows.sort_by(|left, right| match (number(left), number(right)) {
        (Some(left), Some(right)) => match sort.direction {
            SortDirection::Asc => left.total_cmp(&right),
            SortDirection::Desc => right.total_cmp(&left),
        },
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    });
}

fn parse_page(
    data: &Value,
    request: &ScreenRequest,
    columns: &[&str],
    sort_scope: &'static str,
) -> Result<ScreenPage, String> {
    let total = provider_count(&data["total"]).ok_or("长桥未返回选股结果数量。")?;
    let items = match &data["items"] {
        Value::Array(items) => items.as_slice(),
        value if value.is_null() && total == 0 => &[],
        _ => return Err("长桥未返回有效的选股结果。".into()),
    };
    let mut units = BTreeMap::new();
    let mut rows = Vec::with_capacity(items.len());
    let mut symbols = HashSet::new();
    if let Some(legend) = data["legend"].as_object() {
        for (key, definition) in legend {
            let key = key_without_prefix(key);
            if columns.contains(&key) {
                if let Some(unit) = definition["unit"].as_str().filter(|unit| !unit.is_empty()) {
                    units.insert(key.to_owned(), unit.to_owned());
                }
            }
        }
    }
    for item in items {
        let Some(symbol) = item["symbol"]
            .as_str()
            .and_then(|symbol| market_symbol(symbol).ok())
        else {
            continue;
        };
        if !request.market.contains(&symbol) || !symbols.insert(symbol.clone()) {
            continue;
        }
        let name = item["name"]
            .as_str()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(&symbol)
            .to_owned();
        // The SDK exposes indicator arrays; also accept the documented flat result form.
        let mut values: BTreeMap<_, _> = columns
            .iter()
            .map(|key| {
                (
                    (*key).to_owned(),
                    indicator_value(&item[key])
                        .or_else(|| indicator_value(&item[format!("filter_{key}")])),
                )
            })
            .collect();
        if let Some(indicators) = item["indicators"].as_array() {
            for indicator in indicators {
                let Some(key) = indicator["key"].as_str().map(key_without_prefix) else {
                    continue;
                };
                let Some(value) = values.get_mut(key) else {
                    continue;
                };
                *value = indicator_value(&indicator["value"]);
                if let Some(unit) = indicator["unit"].as_str().filter(|unit| !unit.is_empty()) {
                    units
                        .entry(key.to_owned())
                        .or_insert_with(|| unit.to_owned());
                }
            }
        }
        rows.push(ScreenRow {
            symbol,
            name,
            values,
        });
    }
    if rows.is_empty() && !items.is_empty() {
        return Err("长桥未返回可识别的证券代码。".into());
    }
    if sort_scope == "page" {
        sort_page(&mut rows, request.sort);
    }
    Ok(ScreenPage {
        total,
        rows,
        page_size: PAGE_SIZE,
        sort_scope,
        currency: request.market.currency(),
        units,
    })
}

async fn fetch_provider_page(
    screener: &ScreenerContext,
    http: Option<&HttpClient>,
    request: &ScreenRequest,
    conditions: Vec<ScreenerCondition>,
    columns: &[&str],
    query: ProviderPage,
) -> Result<(Value, &'static str), String> {
    timeout(REQUEST_TIMEOUT, async {
        if let Some(http) = http {
            let response = http
                .request(Method::POST, "/v1/quote/ai/screener/search")
                .body(Json(request.sortable_body(conditions, columns, query)))
                .response::<Json<Value>>()
                .send()
                .await
                .map_err(longbridge::Error::from)?;
            Ok((response.0, "global"))
        } else {
            let response = screener
                .screener_search(
                    request.market.code(),
                    None,
                    conditions,
                    columns.iter().map(|key| (*key).to_owned()).collect(),
                    query.number,
                    query.size,
                )
                .await?;
            Ok((response.data, "page"))
        }
    })
    .await
    .map_err(|_| "长桥选股请求超时。")?
    .map_err(|error: longbridge::Error| {
        if error.openapi_error_code() == Some(403308) {
            "当前长桥授权未开放选股接口。".into()
        } else {
            market_error(error)
        }
    })
}

struct ScopedResults {
    remaining: HashSet<String>,
    observed: HashSet<String>,
    provider_total: Option<u64>,
    matches: Vec<ScreenRow>,
    units: BTreeMap<String, String>,
}

impl ScopedResults {
    fn new(symbols: HashSet<String>) -> Self {
        Self {
            remaining: symbols,
            observed: HashSet::new(),
            provider_total: None,
            matches: Vec::new(),
            units: BTreeMap::new(),
        }
    }

    fn accept(
        &mut self,
        data: &Value,
        request: &ScreenRequest,
        columns: &[&str],
        query: ProviderPage,
    ) -> Result<bool, String> {
        let offset = u64::from(query.number) * u64::from(query.size);
        if self.observed.len() as u64 != offset
            || data
                .get("page")
                .filter(|page| !page.is_null())
                .is_some_and(|page| provider_count(page) != Some(u64::from(query.number)))
        {
            return Err(SCAN_INCOMPLETE.into());
        }
        let page = parse_page(data, request, columns, "global")?;
        let expected = page.total.saturating_sub(offset).min(u64::from(query.size));
        let raw_count = data["items"].as_array().map_or(0, Vec::len);
        if self.provider_total.is_some_and(|total| total != page.total)
            || raw_count as u64 != expected
            || raw_count != page.rows.len()
        {
            return Err(SCAN_INCOMPLETE.into());
        }
        self.provider_total = Some(page.total);
        for (key, unit) in page.units {
            if self.units.get(&key).is_some_and(|known| known != &unit) {
                return Err(SCAN_INCOMPLETE.into());
            }
            self.units.insert(key, unit);
        }
        for row in page.rows {
            if !self.observed.insert(row.symbol.clone()) {
                return Err(SCAN_INCOMPLETE.into());
            }
            if self.remaining.remove(&row.symbol) {
                self.matches.push(row);
            }
        }
        Ok(self.remaining.is_empty() || self.observed.len() as u64 == page.total)
    }

    fn complete(self, market: ScreenMarket) -> ScreenPage {
        ScreenPage {
            total: self.matches.len() as u64,
            rows: self.matches,
            page_size: PAGE_SIZE,
            sort_scope: "complete",
            currency: market.currency(),
            units: self.units,
        }
    }
}

struct ActiveScan {
    number: u64,
    id: Option<String>,
    cancel: oneshot::Sender<()>,
}

struct ScanRegistry {
    next_number: u64,
    active: Option<ActiveScan>,
    canceled: VecDeque<String>,
    next_page_at: Option<Instant>,
}

static SCANS: Mutex<ScanRegistry> = Mutex::new(ScanRegistry {
    next_number: 0,
    active: None,
    canceled: VecDeque::new(),
    next_page_at: None,
});

fn valid_request_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

impl ScanRegistry {
    fn start(&mut self, id: Option<String>) -> Result<(u64, oneshot::Receiver<()>), String> {
        if let Some(id) = id.as_ref() {
            if self.canceled.contains(id)
                || self.active.as_ref().and_then(|scan| scan.id.as_ref()) == Some(id)
            {
                return Err(SCAN_CANCELED.into());
            }
        }
        self.next_number = self.next_number.wrapping_add(1);
        let number = self.next_number;
        let (cancel, receiver) = oneshot::channel();
        if let Some(previous) = self.active.replace(ActiveScan { number, id, cancel }) {
            let _ = previous.cancel.send(());
        }
        Ok((number, receiver))
    }

    fn cancel(&mut self, id: String) {
        if let Some(scan) = self
            .active
            .take_if(|scan| scan.id.as_deref() == Some(id.as_str()))
        {
            let _ = scan.cancel.send(());
        }
        // A cancel may reach the native dispatcher before its async scan is polled.
        if !self.canceled.contains(&id) {
            if self.canceled.len() == MAX_CANCELED_IDS {
                self.canceled.pop_front();
            }
            self.canceled.push_back(id);
        }
    }
}

struct ScanLease(u64);

impl Drop for ScanLease {
    fn drop(&mut self) {
        if let Ok(mut scans) = SCANS.lock() {
            if scans
                .active
                .as_ref()
                .is_some_and(|scan| scan.number == self.0)
            {
                scans.active = None;
            }
        }
    }
}

async fn wait_to_scan() -> Result<(), String> {
    loop {
        let next = {
            let mut scans = SCANS.lock().map_err(|_| SCAN_BUSY)?;
            let now = Instant::now();
            match scans.next_page_at {
                Some(next) if next > now => next,
                _ => {
                    scans.next_page_at = Some(now + SCAN_INTERVAL);
                    return Ok(());
                }
            }
        };
        sleep_until(next).await;
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanProgress<'a> {
    request_id: &'a str,
    checked: usize,
    total: u64,
}

async fn scan_symbols(
    app: &AppHandle,
    state: &MarketState,
    request: &ScreenRequest,
    conditions: &[ScreenerCondition],
    columns: &[&str],
    mut results: ScopedResults,
) -> Result<ScreenPage, String> {
    if results.remaining.is_empty() {
        return Ok(results.complete(request.market));
    }
    let (screener, http) = screener_context(app, state).await?;
    for number in 0..SCAN_MAX_PAGES {
        wait_to_scan().await?;
        // Market-cap ordering varies less than intraday gain. A complete scope
        // still requires consistent pagination unless every target was observed.
        let query = ProviderPage {
            number,
            size: SCAN_PAGE_SIZE,
            sort: PageSort {
                key: ScreenKey::Marketcap,
                direction: SortDirection::Desc,
            },
        };
        let (data, _) = fetch_provider_page(
            &screener,
            http.as_ref(),
            request,
            conditions.to_vec(),
            columns,
            query,
        )
        .await?;
        let complete = results.accept(&data, request, columns, query)?;
        if let (Some(request_id), Some(total)) =
            (request.request_id.as_deref(), results.provider_total)
        {
            let _ = app.emit(
                "stock-screener-scan-progress",
                ScanProgress {
                    request_id,
                    checked: results.observed.len(),
                    total,
                },
            );
        }
        if complete {
            return Ok(results.complete(request.market));
        }
    }
    Err(SCAN_INCOMPLETE.into())
}

#[tauri::command]
pub fn cancel_market_screen_request(request_id: String) -> Result<(), String> {
    if !valid_request_id(&request_id) {
        return Err(INVALID_SCOPE.into());
    }
    SCANS.lock().map_err(|_| SCAN_BUSY)?.cancel(request_id);
    Ok(())
}

#[tauri::command]
pub async fn screen_market_stocks(
    app: AppHandle,
    state: State<'_, MarketState>,
    request: ScreenRequest,
) -> Result<ScreenPage, String> {
    let conditions = request.conditions()?;
    let columns = request.columns();
    if let Some(symbols) = request.scope()? {
        let (number, cancellation) = SCANS
            .lock()
            .map_err(|_| SCAN_BUSY)?
            .start(request.request_id.clone())?;
        let _lease = ScanLease(number);
        let scan = scan_symbols(
            &app,
            &state,
            &request,
            &conditions,
            &columns,
            ScopedResults::new(symbols),
        );
        return tokio::select! {
            biased;
            _ = cancellation => Err(SCAN_CANCELED.into()),
            result = timeout(SCAN_TIMEOUT, scan) => result.map_err(|_| SCAN_TIMED_OUT)?,
        };
    }

    let (screener, http) = screener_context(&app, &state).await?;
    let (data, sort_scope) = fetch_provider_page(
        &screener,
        http.as_ref(),
        &request,
        conditions,
        &columns,
        request.provider_page(),
    )
    .await?;
    parse_page(&data, &request, &columns, sort_scope)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(market: &str, filters: Value, sort: &str) -> ScreenRequest {
        serde_json::from_value(json!({
            "market": market,
            "filters": filters,
            "sort": { "key": "prevchg", "direction": sort },
            "page": 1,
        }))
        .unwrap()
    }

    #[test]
    fn converts_numeric_bounds_and_technical_signals_to_sdk_conditions() {
        let request = request(
            "US",
            json!([
                { "key": "prevchg", "min": -2.5, "max": 0 },
                { "key": "marketcap", "min": 100 },
                { "key": "macd_day", "signal": "goldenfork" },
                { "key": "rsi_day", "signal": "deadcross" },
            ]),
            "asc",
        );
        let conditions = request.conditions().unwrap();
        assert_eq!(conditions[0].key, "prevchg");
        assert_eq!(conditions[0].min, "-2.5");
        assert_eq!(conditions[0].max, "0");
        assert_eq!(conditions[0].tech_values, json!({}));
        assert_eq!(conditions[1].max, "");
        assert_eq!(
            conditions[2].tech_values,
            json!({ "period": "day", "category": "goldenfork" })
        );
        assert_eq!(
            conditions[3].tech_values,
            json!({ "period": "day", "category": "deadcross" })
        );
        assert!(request.columns().contains(&"rsi_day"));
    }

    #[test]
    fn global_sort_uses_prefixed_returns_and_their_zero_based_column_index() {
        let mut request = request(
            "US",
            json!([
                { "key": "marketcap", "min": 100 },
                { "key": "macd_day", "signal": "deadcross" },
            ]),
            "asc",
        );
        request.sort.key = ScreenKey::Balance;
        let columns = request.columns();
        let body = request.sortable_body(
            request.conditions().unwrap(),
            &columns,
            request.provider_page(),
        );
        assert_eq!(body["market"], "US");
        assert_eq!(body["page"], 1);
        assert_eq!(body["size"], 30);
        assert_eq!(body["industries"], json!([]));
        assert_eq!(body["sort_by"], 7);
        assert_eq!(body["sort_order"], 0);
        assert_eq!(body["returns"][7], "filter_balance");
        assert_eq!(body["filters"][0]["key"], "filter_marketcap");
        assert_eq!(
            body["filters"][1]["tech_values"],
            json!({ "period": "day", "category": "deadcross" })
        );
        request.sort.direction = SortDirection::Desc;
        let body = request.sortable_body(
            request.conditions().unwrap(),
            &columns,
            request.provider_page(),
        );
        assert_eq!(body["sort_order"], 1);
    }

    #[test]
    fn rejects_conflicting_incomplete_and_unsupported_filters() {
        for filters in [
            json!([{ "key": "roe", "min": 10, "max": 1 }]),
            json!([{ "key": "divyld" }]),
            json!([{ "key": "rsi_day", "min": 30 }]),
            json!([{ "key": "macd_day", "max": 30, "signal": "goldenfork" }]),
            json!([{ "key": "prevchg", "min": 1, "signal": "deadcross" }]),
            json!([{ "key": "pbmrq", "min": 0 }, { "key": "pbmrq", "max": 2 }]),
            json!([{ "key": "balance", "min": -1 }]),
            json!([{ "key": "prevchg", "min": 1e16 }]),
        ] {
            assert!(request("US", filters, "desc").conditions().is_err());
        }
        assert!(serde_json::from_value::<ScreenRequest>(json!({
            "market": "JP", "filters": [], "sort": { "key": "prevchg", "direction": "asc" }, "page": 0,
        })).is_err());
        assert!(serde_json::from_value::<ScreenRequest>(json!({
            "market": "US", "filters": [{ "key": "unsupported", "min": 1 }],
            "sort": { "key": "prevchg", "direction": "asc" }, "page": 0,
        }))
        .is_err());
        let mut request = request("US", json!([]), "desc");
        request.sort.key = ScreenKey::MacdDay;
        assert!(request.conditions().is_err());
        request.sort.key = ScreenKey::Prevchg;
        request.page = MAX_PAGE + 1;
        assert!(request.conditions().is_err());
    }

    #[test]
    fn sorts_market_page_and_handles_flat_nested_and_missing_values() {
        let request = request("HK", json!([]), "desc");
        let page = parse_page(&json!({
            "total": 84,
            "legend": { "filter_marketcap": { "unit": "亿" } },
            "items": [
                { "symbol": "00700.HK", "name": "腾讯控股", "prevchg": "-5.50" },
                { "symbol": "00941.HK", "name": "中国移动", "indicators": [{ "key": "filter_prevchg", "value": 7.3, "unit": "%" }] },
                { "symbol": "9988.HK", "indicators": [{ "key": "prevchg", "value": null }] },
                { "symbol": "AAPL.US", "prevchg": 100 },
                { "symbol": "700.HK", "prevchg": 90 },
            ],
        }), &request, &request.columns(), "page").unwrap();
        assert_eq!(
            page.rows
                .iter()
                .map(|row| row.symbol.as_str())
                .collect::<Vec<_>>(),
            ["941.HK", "700.HK", "9988.HK"]
        );
        assert_eq!(page.total, 84);
        assert_eq!(page.page_size, 30);
        assert_eq!(page.sort_scope, "page");
        assert_eq!(page.currency, "HKD");
        assert_eq!(page.units["marketcap"], "亿");
        assert_eq!(page.units["prevchg"], "%");
        assert_eq!(page.rows[0].values["prevchg"].as_deref(), Some("7.3"));
        assert_eq!(page.rows[1].values["prevchg"].as_deref(), Some("-5.50"));
        assert_eq!(page.rows[2].values["prevchg"], None);
        assert_eq!(page.rows[2].name, "9988.HK");
    }

    #[test]
    fn keeps_server_order_when_the_provider_sorted_the_whole_result() {
        let request = request("HK", json!([]), "desc");
        let page = parse_page(
            &json!({ "total": 33, "items": [
            { "symbol": "700.HK", "prevchg": "1.8" },
            { "symbol": "941.HK", "prevchg": null },
            { "symbol": "9988.HK", "prevchg": "1.5" },
        ] }),
            &request,
            &request.columns(),
            "global",
        )
        .unwrap();
        assert_eq!(page.sort_scope, "global");
        assert_eq!(page.rows[1].symbol, "941.HK");
    }

    #[test]
    fn distinguishes_empty_results_from_incomplete_provider_responses() {
        let request = request("CN", json!([]), "asc");
        let columns = request.columns();
        assert!(parse_page(
            &json!({ "total": 0, "items": null }),
            &request,
            &columns,
            "global"
        )
        .unwrap()
        .rows
        .is_empty());
        assert!(parse_page(&json!({ "total": 12 }), &request, &columns, "global").is_err());
        assert!(parse_page(&json!({ "items": [] }), &request, &columns, "global").is_err());
    }

    #[test]
    fn canonicalizes_scope_without_treating_an_empty_scope_as_market_wide() {
        assert!(serde_json::from_value::<ScreenRequest>(json!({
            "market": "HK", "filters": [], "sort": { "key": "prevchg", "direction": "asc" },
            "page": 0, "symbols": null,
        }))
        .is_err());
        let mut request = request("HK", json!([]), "asc");
        assert!(request.scope().unwrap().is_none());
        request.symbols = Some(vec![]);
        assert_eq!(request.scope().unwrap(), Some(HashSet::new()));
        request.symbols = Some(vec!["00700.hk".into(), "700.HK".into(), "AAPL.US".into()]);
        assert_eq!(
            request.scope().unwrap(),
            Some(HashSet::from(["700.HK".into()]))
        );
        request.symbols.as_mut().unwrap().push("bad ticker".into());
        assert_eq!(request.scope().unwrap_err(), INVALID_SCOPE);
    }

    fn scoped_page(request: &ScreenRequest, number: u32) -> ProviderPage {
        ProviderPage {
            number,
            size: 2,
            sort: request.sort,
        }
    }

    #[test]
    fn returns_complete_intersection_and_exact_scoped_count_after_all_pages() {
        let request = request("HK", json!([]), "desc");
        let columns = request.columns();
        let mut results = ScopedResults::new(HashSet::from([
            "700.HK".into(),
            "941.HK".into(),
            "9988.HK".into(),
        ]));
        assert!(!results
            .accept(
                &json!({
                    "total": 3,
                    "page": 0,
                    "items": [
                        {"symbol": "00700.HK", "prevchg": "2.1"},
                        {"symbol": "1398.HK", "prevchg": 99}
                    ]
                }),
                &request,
                &columns,
                scoped_page(&request, 0)
            )
            .unwrap());
        assert!(results.accept(&json!({
            "total": "3",
            "page": "1",
            "items": [{"symbol": "941.HK", "indicators": [{"key": "filter_prevchg", "value": "0", "unit": "%"}]}]
        }), &request, &columns, scoped_page(&request, 1)).unwrap());
        let screen = results.complete(request.market);
        assert_eq!(screen.total, 2);
        assert_eq!(screen.sort_scope, "complete");
        assert_eq!(screen.page_size, 30);
        assert_eq!(screen.currency, "HKD");
        assert_eq!(screen.units["prevchg"], "%");
        assert_eq!(
            screen
                .rows
                .iter()
                .map(|row| row.symbol.as_str())
                .collect::<Vec<_>>(),
            ["700.HK", "941.HK"]
        );
        assert_eq!(screen.rows[1].values["prevchg"].as_deref(), Some("0"));
    }

    #[test]
    fn stops_when_every_scope_member_is_observed_without_scanning_later_pages() {
        let request = request("US", json!([]), "asc");
        let mut results = ScopedResults::new(HashSet::from(["MSFT.US".into()]));
        assert!(results
            .accept(
                &json!({
                    "total": 1200,
                    "items": [{"symbol": "AAPL.US"}, {"symbol": "MSFT.US"}]
                }),
                &request,
                &request.columns(),
                scoped_page(&request, 0)
            )
            .unwrap());
        let screen = results.complete(request.market);
        assert_eq!(screen.total, 1);
        assert_eq!(screen.rows[0].symbol, "MSFT.US");
    }

    #[test]
    fn does_not_claim_an_incomplete_or_inconsistent_pagination_is_complete() {
        let request = request("US", json!([]), "asc");
        let columns = request.columns();
        let missing = HashSet::from(["NVDA.US".into()]);
        for second in [
            json!({"total": 5, "items": [{"symbol": "INTC.US"}, {"symbol": "META.US"}]}),
            json!({"total": 4, "items": [{"symbol": "INTC.US"}]}),
            json!({"total": 4, "items": [{"symbol": "AAPL.US"}, {"symbol": "INTC.US"}]}),
            json!({"total": 4, "items": [{"symbol": "UNKNOWN"}, {"symbol": "INTC.US"}]}),
            json!({"total": 4, "page": 0, "items": [{"symbol": "INTC.US"}, {"symbol": "META.US"}]}),
        ] {
            let mut results = ScopedResults::new(missing.clone());
            assert!(!results
                .accept(
                    &json!({
                        "total": 4,
                        "items": [{"symbol": "AAPL.US"}, {"symbol": "MSFT.US"}]
                    }),
                    &request,
                    &columns,
                    scoped_page(&request, 0)
                )
                .unwrap());
            assert_eq!(
                results
                    .accept(&second, &request, &columns, scoped_page(&request, 1))
                    .unwrap_err(),
                SCAN_INCOMPLETE
            );
        }
    }

    #[test]
    fn scoped_cancellation_matches_request_identity_and_rejects_late_starts() {
        let mut registry = ScanRegistry {
            next_number: 0,
            active: None,
            canceled: VecDeque::new(),
            next_page_at: None,
        };
        let (_, mut first) = registry.start(Some("first".into())).unwrap();
        registry.cancel("another".into());
        assert!(matches!(
            first.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        assert_eq!(
            registry.start(Some("another".into())).unwrap_err(),
            SCAN_CANCELED
        );
        let (_, mut second) = registry.start(Some("second".into())).unwrap();
        assert_eq!(first.try_recv(), Ok(()));
        registry.cancel("first".into());
        assert!(matches!(
            second.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        registry.cancel("second".into());
        assert_eq!(second.try_recv(), Ok(()));
    }
}
