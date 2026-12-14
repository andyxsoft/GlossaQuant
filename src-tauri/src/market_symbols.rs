use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use longbridge::{
    quote::{
        PrePostQuote, QuoteContext, Security, SecurityBoard, SecurityQuote, SecurityStaticInfo,
    },
    screener::ScreenerCondition,
    Decimal, Market, ScreenerContext,
};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle, State};
use time::OffsetDateTime;
use tokio::{
    sync::Mutex,
    time::{sleep, timeout},
};

use super::{
    data_directory, existing_quote_context, market_error, quote_context, MarketKey, MarketState,
    REQUEST_TIMEOUT,
};

#[path = "market_symbol_cache.rs"]
mod disk;

const CATALOG_LIFETIME: Duration = Duration::from_secs(30 * 60);
const CATALOG_RETRY: Duration = Duration::from_secs(30);
const METADATA_LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_METADATA_RESULTS: usize = 40;
const MAX_SEARCH_RESULTS: usize = 50;
pub(crate) const MAX_QUOTE_SYMBOLS: usize = 200;
const SCREENER_PAGE_SIZE: u32 = 100;
const SCREENER_PAGES: u32 = 2;
const SCREENER_INTERVAL: Duration = Duration::from_millis(650);
const OAUTH_SCOPE_NOT_GRANTED: i64 = 403308;
type Catalog = Result<CatalogRows, String>;

#[derive(Clone)]
struct CatalogRows {
    entries: Arc<[SearchEntry]>,
    complete: bool,
}

#[derive(Default)]
pub(super) struct SymbolCatalogs {
    hydrated: bool,
    catalogs: HashMap<Market, CachedCatalog>,
    exact: HashMap<String, CachedExact>,
    exact_retry: HashMap<String, ExactAttempt>,
    request_queue: Arc<Mutex<Option<Instant>>>,
}

impl SymbolCatalogs {
    async fn hydrate(&mut self, path: Option<&Path>) {
        if self.hydrated {
            return;
        }
        self.hydrated = true;
        let Some(path) = path.map(Path::to_path_buf) else {
            return;
        };
        let Ok(stored) = async_runtime::spawn_blocking(move || disk::read(&path)).await else {
            return;
        };
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let started = Instant::now();
        for row in stored.catalogs {
            let fresh_until = started + fresh_for(row.fetched_at, now, CATALOG_LIFETIME);
            self.catalogs.insert(
                row.market,
                CachedCatalog {
                    expires: fresh_until,
                    fresh_until,
                    entries: Ok(CatalogRows {
                        entries: row.items.into_iter().map(SearchEntry::from_item).collect(),
                        complete: row.complete,
                    }),
                },
            );
        }
        for (item, fetched_at) in stored.exact {
            self.exact.insert(
                item.symbol.clone(),
                CachedExact {
                    entry: SearchEntry::from_item(item),
                    expires: started + fresh_for(fetched_at, now, METADATA_LIFETIME),
                },
            );
        }
    }

    fn needs_catalog(&self, market: Market) -> bool {
        self.catalogs
            .get(&market)
            .is_none_or(|row| row.expires <= Instant::now())
    }

    fn needs_exact(&self, symbol: &str) -> bool {
        let now = Instant::now();
        self.exact.get(symbol).is_none_or(|row| row.expires <= now)
            && self
                .exact_retry
                .get(symbol)
                .is_none_or(|attempt| attempt.retry_after <= now)
    }

    fn covers(&self, markets: &[Market]) -> bool {
        markets.iter().any(|market| {
            self.catalogs
                .get(market)
                .is_some_and(|row| row.entries.is_ok())
        })
    }

    fn can_report_empty(&self, markets: &[Market], exact_symbol: Option<&str>) -> bool {
        let now = Instant::now();
        if let Some(symbol) = exact_symbol {
            return self
                .exact_retry
                .get(symbol)
                .is_some_and(|attempt| attempt.answered && attempt.retry_after > now);
        }
        markets.iter().all(|market| {
            self.catalogs.get(market).is_some_and(|entry| {
                entry.fresh_until > now && entry.entries.as_ref().is_ok_and(|rows| rows.complete)
            })
        })
    }

    fn matches(
        &self,
        query: &str,
        markets: &[Market],
        exact_symbol: Option<&str>,
    ) -> Vec<(u8, &MarketSymbol)> {
        let name = query.to_lowercase();
        let code = query.to_ascii_uppercase();
        let mut matched = HashMap::new();
        let mut add = |entry: &SearchEntry| {
            let rank = if let Some(symbol) = exact_symbol {
                (entry.item.symbol == symbol).then_some(0)
            } else {
                entry.rank(&name, &code)
            };
            if let Some(rank) = rank {
                matched
                    .entry(entry.item.symbol.clone())
                    .and_modify(|existing: &mut u8| *existing = (*existing).min(rank))
                    .or_insert(rank);
            }
        };
        let catalog_entries = markets
            .iter()
            .filter_map(|market| self.catalogs.get(market)?.entries.as_ref().ok())
            .flat_map(|rows| rows.entries.iter());
        for entry in catalog_entries.clone() {
            add(entry);
        }
        for row in self.exact.values().filter(|row| {
            symbol_market(&row.entry.item.symbol).is_some_and(|market| markets.contains(&market))
        }) {
            add(&row.entry);
        }
        let mut ranked = Vec::with_capacity(matched.len());
        for entry in catalog_entries.chain(self.exact.values().map(|row| &row.entry)) {
            if let Some(rank) = matched.remove(&entry.item.symbol) {
                ranked.push((rank, &entry.item));
            }
        }
        ranked.sort_unstable_by(|(ar, a), (br, b)| ar.cmp(br).then(a.symbol.cmp(&b.symbol)));
        ranked
    }

    fn decorate(&self, item: &MarketSymbol) -> MarketSymbol {
        let Some(exact) = self.exact.get(&item.symbol) else {
            return item.clone();
        };
        let mut verified = exact.entry.item.clone();
        merge_names(&mut verified, item);
        verified
    }
}

fn fresh_for(fetched_at: i64, now: i64, lifetime: Duration) -> Duration {
    match u64::try_from(now.saturating_sub(fetched_at)) {
        Ok(age) => lifetime.saturating_sub(Duration::from_secs(age)),
        Err(_) => Duration::ZERO,
    }
}

struct CachedCatalog {
    expires: Instant,
    fresh_until: Instant,
    entries: Catalog,
}

struct CachedExact {
    expires: Instant,
    entry: SearchEntry,
}

struct ExactAttempt {
    retry_after: Instant,
    answered: bool,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct MarketSymbol {
    symbol: String,
    name: String,
    #[serde(default, rename = "nameEn", skip_serializing_if = "Option::is_none")]
    name_en: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    aliases: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exchange: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    board: Option<String>,
}

struct SearchEntry {
    item: MarketSymbol,
    names: Vec<String>,
}

impl SearchEntry {
    fn from_security(security: Security) -> Option<Self> {
        let symbol = market_symbol(&security.symbol).ok()?;
        let names = [security.name_cn, security.name_hk, security.name_en];
        Some(Self::with_names(symbol, names))
    }

    fn with_names(symbol: String, names: [String; 3]) -> Self {
        Self::from_item(named_symbol(symbol, &names))
    }

    fn from_item(item: MarketSymbol) -> Self {
        let names = std::iter::once(&item.name)
            .chain(&item.aliases)
            .map(|name| name.trim().to_lowercase())
            .collect();
        Self { item, names }
    }

    fn rank(&self, query: &str, code_query: &str) -> Option<u8> {
        let symbol = &self.item.symbol;
        let (code, market) = symbol.rsplit_once('.')?;
        let code = code.trim_start_matches('.');
        let ticker_query = if market == "HK"
            && code_query.len() <= 5
            && code_query.bytes().all(|byte| byte.is_ascii_digit())
        {
            code_query.trim_start_matches('0')
        } else {
            code_query
        };
        if symbol == code_query || code == ticker_query {
            return Some(0);
        }
        if self.names.iter().any(|name| name == query) {
            return Some(1);
        }
        if symbol.starts_with(code_query)
            || (!ticker_query.is_empty() && code.starts_with(ticker_query))
        {
            return Some(2);
        }
        if self.names.iter().any(|name| name.starts_with(query)) {
            return Some(3);
        }
        if symbol.contains(code_query) || self.names.iter().any(|name| name.contains(query)) {
            return Some(4);
        }
        None
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketQuote {
    pub(crate) symbol: String,
    pub(crate) last: f64,
    change: Option<f64>,
    pub(crate) change_percent: Option<f64>,
    pub(crate) timestamp: i64,
    previous_close: Option<f64>,
    open: Option<f64>,
    high: Option<f64>,
    low: Option<f64>,
    volume: Option<i64>,
    turnover: Option<f64>,
    trade_status: i32,
    sessions: Vec<MarketSessionQuote>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "lowercase")]
enum QuoteSession {
    Pre,
    Post,
    Overnight,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketSessionQuote {
    session: QuoteSession,
    last: f64,
    timestamp: i64,
    previous_close: Option<f64>,
    change: Option<f64>,
    change_percent: Option<f64>,
    volume: Option<i64>,
    turnover: Option<f64>,
}

fn named_symbol(symbol: String, names: &[String; 3]) -> MarketSymbol {
    let name_en = names[2].trim();
    let name_en = (!name_en.is_empty()).then(|| name_en.to_owned());
    let mut names = names
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty());
    let name = names.next().map_or_else(|| symbol.clone(), str::to_owned);
    let mut seen = HashSet::from([name.to_lowercase()]);
    let aliases = names
        .filter(|alias| seen.insert(alias.to_lowercase()))
        .map(str::to_owned)
        .collect();
    MarketSymbol {
        symbol,
        name,
        name_en,
        aliases,
        exchange: None,
        board: None,
    }
}

fn static_symbol(security: SecurityStaticInfo, symbols: &[String]) -> Option<MarketSymbol> {
    let actual = market_symbol(&security.symbol).ok()?;
    if !symbols.contains(&actual) {
        return None;
    }
    let mut item = named_symbol(
        actual,
        &[security.name_cn, security.name_hk, security.name_en],
    );
    let exchange = security.exchange.trim();
    item.exchange = (!exchange.is_empty()).then(|| exchange.to_owned());
    item.board = (security.board != SecurityBoard::Unknown).then(|| security.board.to_string());
    Some(item)
}

pub(crate) fn market_symbol(input: &str) -> Result<String, String> {
    let symbol = MarketKey::parse(input, "1D")?.symbol;
    if let Some((code, "HK")) = symbol.rsplit_once('.') {
        let canonical = code.trim_start_matches('0');
        if !canonical.is_empty() && canonical != code {
            return Ok(format!("{canonical}.HK"));
        }
    }
    Ok(symbol)
}

fn parse_market(market: Option<&str>) -> Result<Option<Market>, String> {
    match market
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase()
        .as_str()
    {
        "" | "ALL" => Ok(None),
        "US" => Ok(Some(Market::US)),
        "HK" => Ok(Some(Market::HK)),
        "CN" => Ok(Some(Market::CN)),
        "SG" => Ok(Some(Market::SG)),
        _ => Err("不支持该证券市场".into()),
    }
}

pub(super) fn symbol_market(symbol: &str) -> Option<Market> {
    match symbol.rsplit_once('.')?.1 {
        "US" => Some(Market::US),
        "HK" => Some(Market::HK),
        "SH" | "SZ" => Some(Market::CN),
        "SG" => Some(Market::SG),
        _ => None,
    }
}

fn catalog_symbol(symbol: &str, market: Market) -> Option<String> {
    let canonical = market_symbol(symbol).ok()?;
    (symbol_market(&canonical) == Some(market)).then_some(canonical)
}

fn looks_like_ticker(input: &str) -> bool {
    let code = input.strip_prefix('.').unwrap_or(input);
    (1..=6).contains(&code.len())
        && code.bytes().any(|byte| byte.is_ascii_alphanumeric())
        && code
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        && (code.bytes().any(|byte| byte.is_ascii_digit())
            || !code.bytes().any(|byte| byte.is_ascii_lowercase()))
}

fn ticker_candidates(input: &str, scope: Option<Market>) -> Vec<String> {
    if input.len() > 10
        || !input.as_bytes().iter().any(u8::is_ascii_alphanumeric)
        || !input
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
    {
        return Vec::new();
    }
    let code = input.to_ascii_uppercase();
    if scope == Some(Market::SG) {
        return vec![format!("{code}.SG")];
    }
    let mut candidates = Vec::new();
    let allows = |market| scope.is_none() || scope == Some(market);
    if code.bytes().all(|b| b.is_ascii_digit()) {
        if allows(Market::HK) && code.len() <= 5 {
            let code = code.trim_start_matches('0');
            if !code.is_empty() {
                candidates.push(format!("{code}.HK"));
            }
        }
        if allows(Market::CN) && code.len() == 6 {
            candidates.extend([format!("{code}.SH"), format!("{code}.SZ")]);
        }
    } else {
        if allows(Market::US) {
            candidates.push(format!("{code}.US"));
        }
        if scope == Some(Market::HK) {
            candidates.push(format!("{code}.HK"));
        }
    }
    candidates
}

async fn screener_catalog(
    screener: &ScreenerContext,
    market: Market,
    not_before: &mut Option<Instant>,
) -> Catalog {
    let mut entries = Vec::new();
    for page in 0..SCREENER_PAGES {
        if let Some(next_request) = *not_before {
            sleep(next_request.saturating_duration_since(Instant::now())).await;
        }
        *not_before = Some(Instant::now() + SCREENER_INTERVAL);
        // Focus the capped fallback on widely followed securities. The provider's
        // market-cap minimum is expressed in hundreds of millions of local currency.
        let filter = ScreenerCondition {
            key: "marketcap".into(),
            min: if market == Market::SG { "1" } else { "1000" }.into(),
            max: String::new(),
            tech_values: serde_json::json!({}),
        };
        let request = screener.screener_search(
            market.to_string(),
            None,
            vec![filter],
            Vec::new(),
            page,
            SCREENER_PAGE_SIZE,
        );
        let response = timeout(REQUEST_TIMEOUT, request)
            .await
            .map_err(|_| "长桥证券资料读取超时")?
            .map_err(market_error)?;
        let items = response.data["items"]
            .as_array()
            .ok_or("长桥没有返回证券资料")?;
        entries.extend(items.iter().filter_map(|item| {
            let symbol = catalog_symbol(item["symbol"].as_str()?, market)?;
            let name = item["name"].as_str()?.to_owned();
            Some(SearchEntry::with_names(
                symbol,
                [name, String::new(), String::new()],
            ))
        }));
        if items.len() < SCREENER_PAGE_SIZE as usize {
            break;
        }
    }
    Ok(CatalogRows {
        entries: entries.into(),
        complete: false,
    })
}

async fn provider_catalog(
    not_before: &mut Option<Instant>,
    quotes: &QuoteContext,
    screener: &ScreenerContext,
    market: Market,
) -> Catalog {
    if market == Market::SG {
        // The security-list endpoint does not document a Singapore equity directory.
        screener_catalog(screener, market, not_before).await
    } else {
        match timeout(REQUEST_TIMEOUT, quotes.security_list(market, None)).await {
            Ok(Ok(entries)) => {
                let entries: Vec<_> = entries
                    .into_iter()
                    .filter_map(SearchEntry::from_security)
                    .filter(|entry| symbol_market(&entry.item.symbol) == Some(market))
                    .collect();
                if entries.is_empty() {
                    screener_catalog(screener, market, not_before).await
                } else {
                    Ok(CatalogRows {
                        entries: entries.into(),
                        complete: true,
                    })
                }
            }
            // Listings can be unavailable for a market or require an optional scope.
            Ok(Err(error))
                if matches!(
                    error.openapi_error_code(),
                    Some(OAUTH_SCOPE_NOT_GRANTED | 310010)
                ) =>
            {
                screener_catalog(screener, market, not_before).await
            }
            Ok(Err(error)) => Err(market_error(error)),
            Err(_) => Err("长桥证券目录读取超时".into()),
        }
    }
}

async fn exact_symbols(
    quotes: &QuoteContext,
    symbols: &[String],
) -> Result<Vec<MarketSymbol>, String> {
    let entries = timeout(REQUEST_TIMEOUT, quotes.static_info(symbols))
        .await
        .map_err(|_| "长桥证券资料读取超时")?
        .map_err(market_error)?;
    Ok(entries
        .into_iter()
        .filter_map(|security| static_symbol(security, symbols))
        .collect())
}

impl SymbolCatalogs {
    async fn store_catalog(&mut self, path: Option<&Path>, market: Market, result: Catalog) {
        let previous = self.catalogs.get(&market);
        let previous_expiry = previous.map_or_else(Instant::now, |row| row.fresh_until);
        let previous = previous.and_then(|row| row.entries.as_ref().ok());
        let (entries, lifetime, fresh_until) = match result {
            Ok(rows)
                if !rows.entries.is_empty()
                    && (rows.complete || previous.is_none_or(|old| !old.complete)) =>
            {
                if let Some(path) = path.map(Path::to_path_buf) {
                    let copy = rows.clone();
                    let now = OffsetDateTime::now_utc().unix_timestamp();
                    let _ = async_runtime::spawn_blocking(move || {
                        let items: Vec<_> = copy.entries.iter().map(|entry| &entry.item).collect();
                        disk::save_catalog(&path, market, now, copy.complete, &items)
                    })
                    .await;
                }
                (
                    Ok(rows),
                    CATALOG_LIFETIME,
                    Instant::now() + CATALOG_LIFETIME,
                )
            }
            Ok(rows) => (
                Ok(previous.cloned().unwrap_or(rows)),
                CATALOG_LIFETIME,
                previous_expiry,
            ),
            Err(error) => (
                previous.cloned().ok_or(error),
                CATALOG_RETRY,
                previous_expiry,
            ),
        };
        self.catalogs.insert(
            market,
            CachedCatalog {
                entries,
                expires: Instant::now() + lifetime,
                fresh_until,
            },
        );
    }

    async fn store_exact(
        &mut self,
        path: Option<&Path>,
        symbols: &[String],
        result: Result<Vec<MarketSymbol>, String>,
    ) -> Result<(), String> {
        let now = Instant::now();
        self.exact_retry
            .retain(|_, attempt| attempt.retry_after > now);
        for symbol in symbols {
            self.exact_retry.insert(
                symbol.clone(),
                ExactAttempt {
                    retry_after: now + CATALOG_RETRY,
                    answered: result.is_ok(),
                },
            );
        }
        let mut rows = result?;
        for item in &mut rows {
            if let Some(previous) = self.exact.get(&item.symbol) {
                merge_names(item, &previous.entry.item);
            }
            self.exact.insert(
                item.symbol.clone(),
                CachedExact {
                    entry: SearchEntry::from_item(item.clone()),
                    expires: now + METADATA_LIFETIME,
                },
            );
        }
        if let Some(path) = path.map(Path::to_path_buf) {
            let fetched_at = OffsetDateTime::now_utc().unix_timestamp();
            let _ =
                async_runtime::spawn_blocking(move || disk::save_exact(&path, fetched_at, &rows))
                    .await;
        }
        Ok(())
    }
}

fn merge_names(item: &mut MarketSymbol, alternative: &MarketSymbol) {
    if item.name_en.is_none() {
        item.name_en.clone_from(&alternative.name_en);
    }
    let mut seen: HashSet<_> = std::iter::once(&item.name)
        .chain(&item.aliases)
        .map(|name| name.to_lowercase())
        .collect();
    let remaining = 6usize.saturating_sub(item.aliases.len());
    item.aliases.extend(
        std::iter::once(&alternative.name)
            .chain(&alternative.aliases)
            .filter(|name| **name != item.symbol && seen.insert(name.to_lowercase()))
            .take(remaining)
            .cloned(),
    );
}

#[tauri::command]
pub async fn verify_watchlist_symbols(
    state: State<'_, MarketState>,
    symbols: Vec<String>,
) -> Result<Vec<MarketSymbol>, String> {
    if symbols.is_empty() {
        return Ok(Vec::new());
    }
    if symbols.len() > MAX_QUOTE_SYMBOLS {
        return Err("watchlistVerificationLimit".into());
    }
    let mut unique = HashSet::new();
    let symbols = symbols
        .iter()
        .map(|symbol| market_symbol(symbol))
        .collect::<Result<Vec<_>, _>>()?;
    let requested: Vec<_> = symbols
        .into_iter()
        .filter(|symbol| unique.insert(symbol.clone()))
        .collect();
    let quotes = existing_quote_context(&state)
        .await
        .ok_or("watchlistVerificationDisconnected")?;
    exact_symbols(&quotes, &requested).await
}

#[tauri::command]
pub async fn search_market_symbols(
    app: AppHandle,
    state: State<'_, MarketState>,
    query: String,
    market: Option<String>,
    limit: Option<usize>,
    include_metadata: Option<bool>,
) -> Result<Vec<MarketSymbol>, String> {
    let query = query.trim();
    if query.is_empty() || query.len() > 240 || query.chars().any(char::is_control) {
        return Ok(Vec::new());
    }
    let market = parse_market(market.as_deref())?;
    let qualified = market_symbol(query).ok();
    if let Some(symbol) = qualified.as_deref() {
        if market.is_some() && symbol_market(symbol) != market {
            return Ok(Vec::new());
        }
    }
    let direct_market = qualified.as_deref().and_then(symbol_market).or(market);
    let markets = direct_market
        .as_ref()
        .map(std::slice::from_ref)
        .unwrap_or(&[Market::US, Market::HK, Market::CN]);
    let limit = limit.unwrap_or(25).clamp(1, MAX_SEARCH_RESULTS);
    let path: Option<PathBuf> = data_directory(&app)
        .ok()
        .map(|directory| directory.join("symbols.sqlite3"));
    let ticker_symbols = qualified
        .clone()
        .map_or_else(|| ticker_candidates(query, market), |symbol| vec![symbol]);
    let metadata_targets = |cache: &SymbolCatalogs, ranked: &[(u8, &MarketSymbol)]| {
        let mut targets = Vec::new();
        if qualified.is_some()
            || looks_like_ticker(query)
            || ranked.first().is_none_or(|(rank, _)| *rank > 1)
        {
            targets.extend(
                ticker_symbols
                    .iter()
                    .filter(|symbol| cache.needs_exact(symbol))
                    .cloned(),
            );
        }
        if include_metadata == Some(true) {
            for (_, item) in ranked.iter().take(limit.min(MAX_METADATA_RESULTS)) {
                if targets.len() == MAX_METADATA_RESULTS {
                    break;
                }
                if cache.needs_exact(&item.symbol) && !targets.contains(&item.symbol) {
                    targets.push(item.symbol.clone());
                }
            }
        }
        targets
    };
    let refresh_markets = |cache: &SymbolCatalogs| {
        markets
            .iter()
            .copied()
            .filter(|market| qualified.is_none() && cache.needs_catalog(*market))
            .collect::<Vec<_>>()
    };
    let finish =
        |cache: &SymbolCatalogs, ranked: Vec<(u8, &MarketSymbol)>, error: Option<String>| {
            if ranked.is_empty() {
                if let Some(error) = error.or_else(|| {
                    markets.iter().find_map(|market| {
                        cache.catalogs.get(market)?.entries.as_ref().err().cloned()
                    })
                }) {
                    return Err(error);
                }
                if !cache.can_report_empty(markets, qualified.as_deref()) {
                    return Err("长桥证券目录未完整同步".into());
                }
            }
            Ok(ranked
                .into_iter()
                .take(limit)
                .map(|(_, item)| cache.decorate(item))
                .collect())
        };
    let queue = {
        let mut cache = state.symbol_catalogs.lock().await;
        cache.hydrate(path.as_deref()).await;
        let ranked = cache.matches(query, markets, qualified.as_deref());
        if refresh_markets(&cache).is_empty() && metadata_targets(&cache, &ranked).is_empty() {
            return finish(&cache, ranked, None);
        }
        cache.request_queue.clone()
    };

    // Cached lookups stay available while cold or stale searches serialize provider refreshes.
    let mut screener_not_before = queue.lock().await;
    let (waiting, has_cached_data) = {
        let cache = state.symbol_catalogs.lock().await;
        let ranked = cache.matches(query, markets, qualified.as_deref());
        let waiting = refresh_markets(&cache);
        if waiting.is_empty() && metadata_targets(&cache, &ranked).is_empty() {
            return finish(&cache, ranked, None);
        }
        (waiting, !ranked.is_empty() || cache.covers(markets))
    };
    let mut error = None;
    let active = state
        .session()
        .await
        .as_ref()
        .map(|session| (session.quotes.clone(), session.screener.clone()));
    let context = match active {
        Some(context) => Some(context),
        None if has_cached_data => None,
        None => Some(quote_context(&app, &state).await?),
    };
    if let Some((quotes, screener)) = context {
        for market in waiting {
            let result =
                provider_catalog(&mut screener_not_before, &quotes, &screener, market).await;
            state
                .symbol_catalogs
                .lock()
                .await
                .store_catalog(path.as_deref(), market, result)
                .await;
        }
        let targets = {
            let cache = state.symbol_catalogs.lock().await;
            metadata_targets(&cache, &cache.matches(query, markets, qualified.as_deref()))
        };
        if !targets.is_empty() {
            let result = exact_symbols(&quotes, &targets).await;
            error = state
                .symbol_catalogs
                .lock()
                .await
                .store_exact(path.as_deref(), &targets, result)
                .await
                .err();
        }
    }
    let cache = state.symbol_catalogs.lock().await;
    finish(
        &cache,
        cache.matches(query, markets, qualified.as_deref()),
        error,
    )
}

pub(super) fn positive_quote_value(value: Decimal) -> Option<f64> {
    value
        .to_string()
        .parse::<f64>()
        .ok()
        .filter(|number| number.is_finite() && *number > 0.0)
}

pub(super) fn reported_quote_volume(value: i64) -> Option<i64> {
    // The wire format and SDK represent absent counters as zero.
    // Keep genuine reported volume when available, including for indexes.
    (value > 0).then_some(value)
}

fn quote_change(last: f64, previous_close: Option<f64>) -> (Option<f64>, Option<f64>) {
    let change = previous_close.map(|price| last - price);
    let change_percent = previous_close.map(|price| (last - price) / price * 100.0);
    (change, change_percent)
}

fn session_quote(session: QuoteSession, value: PrePostQuote) -> Option<MarketSessionQuote> {
    let last = positive_quote_value(value.last_done)?;
    let timestamp = value.timestamp.unix_timestamp();
    if timestamp <= 0 {
        return None;
    }
    let previous_close = positive_quote_value(value.prev_close);
    let (change, change_percent) = quote_change(last, previous_close);
    Some(MarketSessionQuote {
        session,
        last,
        timestamp,
        previous_close,
        change,
        change_percent,
        volume: reported_quote_volume(value.volume),
        turnover: positive_quote_value(value.turnover),
    })
}

fn market_quote(value: SecurityQuote) -> Option<MarketQuote> {
    let symbol = market_symbol(&value.symbol).ok()?;
    let last = positive_quote_value(value.last_done)?;
    let previous_close = positive_quote_value(value.prev_close);
    let (change, change_percent) = quote_change(last, previous_close);
    let sessions = if symbol.ends_with(".US") {
        [
            (QuoteSession::Pre, value.pre_market_quote),
            (QuoteSession::Post, value.post_market_quote),
            (QuoteSession::Overnight, value.overnight_quote),
        ]
        .into_iter()
        .filter_map(|(session, quote)| session_quote(session, quote?))
        .collect()
    } else {
        Vec::new()
    };
    Some(MarketQuote {
        symbol,
        last,
        change,
        change_percent,
        timestamp: value.timestamp.unix_timestamp(),
        previous_close,
        open: positive_quote_value(value.open),
        high: positive_quote_value(value.high),
        low: positive_quote_value(value.low),
        volume: reported_quote_volume(value.volume),
        turnover: positive_quote_value(value.turnover),
        trade_status: value.trade_status as i32,
        sessions,
    })
}

#[tauri::command]
pub async fn read_market_quotes(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbols: Vec<String>,
) -> Result<Vec<MarketQuote>, String> {
    if symbols.len() > MAX_QUOTE_SYMBOLS {
        return Err(format!("一次最多查询 {MAX_QUOTE_SYMBOLS} 个标的报价"));
    }
    let symbols: HashSet<_> = symbols
        .into_iter()
        .map(|item| market_symbol(&item))
        .collect::<Result<_, _>>()?;
    if symbols.is_empty() {
        return Ok(Vec::new());
    }
    let (quotes, snapshots) = {
        let guard = super::market_session(&app, &state).await?;
        let session = guard.as_ref().expect("market session initialized");
        (session.pulls.clone(), session.quote_snapshots.clone())
    };
    snapshots.read(&quotes, symbols).await
}

type QuoteResult = Result<Option<MarketQuote>, String>;

#[derive(Default)]
pub(super) struct QuoteSnapshots {
    values: tokio::sync::Mutex<HashMap<String, (std::time::Instant, QuoteResult)>>,
}

impl QuoteSnapshots {
    async fn read(
        &self,
        quotes: &QuoteContext,
        symbols: HashSet<String>,
    ) -> Result<Vec<MarketQuote>, String> {
        let mut values = self.values.lock().await;
        values.retain(|_, (at, result)| {
            let max_age = if result.is_ok() {
                Duration::from_secs(3)
            } else {
                Duration::from_millis(300)
            };
            at.elapsed() < max_age
        });
        let missing: HashSet<_> = symbols
            .iter()
            .filter(|symbol| !values.contains_key(*symbol))
            .cloned()
            .collect();
        if !missing.is_empty() {
            let quotes = request_market_quotes(quotes, missing.clone()).await;
            let now = std::time::Instant::now();
            match quotes {
                Ok(quotes) => {
                    for symbol in missing {
                        values.insert(symbol, (now, Ok(None)));
                    }
                    for quote in quotes {
                        values.insert(quote.symbol.clone(), (now, Ok(Some(quote))));
                    }
                }
                Err(error) => {
                    for symbol in missing {
                        values.insert(symbol, (now, Err(error.clone())));
                    }
                }
            }
        }
        symbols
            .iter()
            .filter_map(|symbol| values.get(symbol)?.1.clone().transpose())
            .collect()
    }
}

pub(crate) async fn request_market_quotes(
    quotes: &QuoteContext,
    symbols: HashSet<String>,
) -> Result<Vec<MarketQuote>, String> {
    let entries = timeout(REQUEST_TIMEOUT, async {
        let _slot = super::pull::acquire(super::pull::Pull::Quotes).await;
        quotes.quote(&symbols).await
    })
    .await
    .map_err(|_| "长桥报价读取超时")?
    .map_err(market_error)?;
    Ok(entries
        .into_iter()
        .filter_map(market_quote)
        .filter(|quote| symbols.contains(&quote.symbol))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use longbridge::quote::{DerivativeType, TradeStatus};
    use serde_json::json;
    use time::OffsetDateTime;

    fn entry(symbol: &str, cn: &str, hk: &str, en: &str) -> SearchEntry {
        SearchEntry::from_security(Security {
            symbol: symbol.into(),
            name_cn: cn.into(),
            name_hk: hk.into(),
            name_en: en.into(),
        })
        .unwrap()
    }

    #[test]
    fn restarts_with_names_aliases_and_verified_metadata_without_a_provider_context() {
        let temporary = tempfile::tempdir().unwrap();
        let file = temporary.path().join("symbols.sqlite3");
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let catalog = entry("00700.HK", "腾讯控股", "騰訊控股", "Tencent");
        disk::save_catalog(&file, Market::HK, now, true, &[&catalog.item]).unwrap();
        let mut verified = entry("00700.HK", "腾讯", "", "Tencent Holdings").item;
        verified.exchange = Some("HKEX".into());
        verified.board = Some("HKEquity".into());
        let mut index = entry(".IXIC.US", "纳斯达克综合指数", "", "Nasdaq Composite").item;
        index.board = Some("USNSDQ".into());
        disk::save_exact(&file, now, &[verified, index]).unwrap();

        async_runtime::block_on(async {
            let mut reopened = SymbolCatalogs::default();
            reopened.hydrate(Some(&file)).await;
            assert!(!reopened.needs_catalog(Market::HK));
            assert!(!reopened.needs_exact("700.HK"));
            let matches = reopened.matches("騰訊控股", &[Market::HK], None);
            assert_eq!(matches.len(), 1);
            assert_eq!(
                reopened.decorate(matches[0].1).exchange.as_deref(),
                Some("HKEX")
            );
            assert_eq!(
                reopened.decorate(matches[0].1).name_en.as_deref(),
                Some("Tencent Holdings")
            );
            assert!(reopened
                .decorate(matches[0].1)
                .aliases
                .contains(&"騰訊控股".into()));
            let matches = reopened.matches(".IXIC.US", &[Market::US], Some(".IXIC.US"));
            assert_eq!(matches.len(), 1);
            assert_eq!(matches[0].1.board.as_deref(), Some("USNSDQ"));
            assert!(reopened.matches("tencent", &[Market::US], None).is_empty());
            assert!(reopened.can_report_empty(&[Market::HK], None));
            assert!(!reopened.can_report_empty(&[Market::HK, Market::US], None));
        });
    }

    #[test]
    fn stale_catalog_survives_errors_and_bounded_fallback_until_a_full_refresh() {
        let temporary = tempfile::tempdir().unwrap();
        let file = temporary.path().join("symbols.sqlite3");
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let prior = entry("000001.SZ", "平安银行", "", "Ping An Bank");
        disk::save_catalog(&file, Market::CN, now - 3600, true, &[&prior.item]).unwrap();
        let rows = |complete| CatalogRows {
            entries: vec![entry("600519.SH", "贵州茅台", "", "Kweichow Moutai")].into(),
            complete,
        };

        async_runtime::block_on(async {
            let mut reopened = SymbolCatalogs::default();
            reopened.hydrate(Some(&file)).await;
            assert!(reopened.needs_catalog(Market::CN));
            assert!(reopened.covers(&[Market::CN]));
            assert!(!reopened.can_report_empty(&[Market::CN], None));
            reopened
                .store_catalog(Some(&file), Market::CN, Err("offline".into()))
                .await;
            assert!(!reopened.needs_catalog(Market::CN));
            assert!(!reopened.can_report_empty(&[Market::CN], None));
            assert_eq!(reopened.matches("Ping An", &[Market::CN], None).len(), 1);

            reopened
                .store_catalog(Some(&file), Market::CN, Ok(rows(false)))
                .await;
            assert_eq!(reopened.matches("Ping An", &[Market::CN], None).len(), 1);
            assert!(!reopened.can_report_empty(&[Market::CN], None));
            assert_eq!(disk::read(&file).catalogs[0].items[0].symbol, "000001.SZ");

            reopened
                .store_catalog(Some(&file), Market::CN, Ok(rows(true)))
                .await;
            assert!(reopened.matches("Ping An", &[Market::CN], None).is_empty());
            assert!(reopened.can_report_empty(&[Market::CN], None));
            assert_eq!(disk::read(&file).catalogs[0].items[0].symbol, "600519.SH");

            let code = "000001.SH".to_owned();
            let requested = std::slice::from_ref(&code);
            assert!(!reopened.can_report_empty(&[Market::CN], Some(&code)));
            assert!(reopened
                .store_exact(Some(&file), requested, Err("offline".into()))
                .await
                .is_err());
            assert!(!reopened.can_report_empty(&[Market::CN], Some(&code)));
            reopened
                .store_exact(Some(&file), requested, Ok(Vec::new()))
                .await
                .unwrap();
            assert!(reopened.can_report_empty(&[Market::CN], Some(&code)));
            assert!(!reopened.needs_exact(&code));
        });
    }

    #[test]
    fn finds_hk_symbols_by_padded_code_and_original_names() {
        let tencent = entry("00700.HK", "腾讯控股", "騰訊控股", "Tencent");
        assert_eq!(tencent.item.symbol, "700.HK");
        assert_eq!(tencent.item.name, "腾讯控股");
        assert_eq!(tencent.rank("00700", "00700"), Some(0));
        assert_eq!(tencent.rank("007", "007"), Some(2));
        assert_eq!(tencent.rank("騰訊控股", "騰訊控股"), Some(1));
        assert_eq!(tencent.rank("tenc", "TENC"), Some(3));
    }

    #[test]
    fn retains_mainland_leading_zeros_and_handles_index_prefixes() {
        let stock = entry("000001.SZ", "平安银行", "平安銀行", "Ping An Bank");
        let index = entry(".IXIC.US", "", "", "Nasdaq Composite");
        let hk_stock = entry("1810.HK", "小米", "小米", "Xiaomi");
        assert_eq!(stock.item.symbol, "000001.SZ");
        assert_eq!(index.item.name, "Nasdaq Composite");
        assert_eq!(index.rank("ixic", "IXIC"), Some(0));
        assert_eq!(symbol_market(&stock.item.symbol), Some(Market::CN));
        assert_eq!(stock.rank("000001", "000001"), Some(0));
        assert_eq!(hk_stock.rank("000001", "000001"), None);
        assert_eq!(hk_stock.rank("01810", "01810"), Some(0));
    }

    #[test]
    fn uses_market_suffixes_for_exact_ticker_candidates() {
        assert_eq!(ticker_candidates("MSFT", None), ["MSFT.US"]);
        assert_eq!(ticker_candidates("00700", None), ["700.HK"]);
        assert_eq!(
            ticker_candidates("000001", None),
            ["000001.SH", "000001.SZ"]
        );
        assert!(ticker_candidates("MSFT", Some(Market::CN)).is_empty());
        assert_eq!(ticker_candidates("d05", Some(Market::SG)), ["D05.SG"]);
        assert_eq!(ticker_candidates("d05", None), ["D05.US"]);
        assert!(ticker_candidates("微软", None).is_empty());
    }

    #[test]
    fn probes_only_short_ticker_shaped_input_before_the_catalog() {
        for ticker in ["F", "MSFT", "BRK.B", ".IXIC", "00700", "000001", "d05"] {
            assert!(looks_like_ticker(ticker), "{ticker}");
        }
        for name in ["Microsoft", "apple", "Ping An", "腾讯", "-", "abcdefghi"] {
            assert!(!looks_like_ticker(name), "{name}");
        }
    }

    #[test]
    fn keeps_catalogs_in_their_market_and_only_reports_verified_listing_metadata() {
        assert_eq!(
            catalog_symbol("00700.HK", Market::HK).as_deref(),
            Some("700.HK")
        );
        assert!(catalog_symbol("AAPL.US", Market::HK).is_none());
        assert_eq!(
            catalog_symbol("000001.SZ", Market::CN).as_deref(),
            Some("000001.SZ")
        );
        assert!(catalog_symbol("7203.JP", Market::SG).is_none());
        let catalog = entry("D05.SG", " 星展集团 ", " 星展集团", "DBS Group ");
        assert_eq!(
            serde_json::to_value(catalog.item).unwrap(),
            json!({
                "symbol": "D05.SG", "name": "星展集团", "nameEn": "DBS Group", "aliases": ["DBS Group"]
            })
        );
        let reference = |board, exchange: &str| SecurityStaticInfo {
            symbol: "D05.SG".into(),
            name_cn: "星展集团".into(),
            name_hk: "星展集團".into(),
            name_en: "DBS Group".into(),
            exchange: exchange.into(),
            currency: "SGD".into(),
            lot_size: 0,
            total_shares: 0,
            circulating_shares: 0,
            hk_shares: 0,
            eps: Decimal::ZERO,
            eps_ttm: Decimal::ZERO,
            bps: Decimal::ZERO,
            dividend_yield: Decimal::ZERO,
            stock_derivatives: DerivativeType::empty(),
            board,
        };
        let symbols = ["D05.SG".into()];
        let listing = static_symbol(reference(SecurityBoard::SGMain, " SGX "), &symbols).unwrap();
        assert_eq!(
            serde_json::to_value(listing).unwrap(),
            json!({
                "symbol": "D05.SG", "name": "星展集团", "nameEn": "DBS Group", "aliases": ["星展集團", "DBS Group"],
                "exchange": "SGX", "board": "SGMain"
            })
        );
        let unknown = static_symbol(reference(SecurityBoard::Unknown, " "), &symbols).unwrap();
        assert!(unknown.exchange.is_none() && unknown.board.is_none());
        assert!(
            static_symbol(reference(SecurityBoard::SGMain, "SGX"), &["AAPL.US".into()]).is_none()
        );
    }

    #[test]
    fn language_is_not_inferred_from_old_aliases_or_unqualified_names() {
        let old_item: MarketSymbol = serde_json::from_value(json!({
            "symbol": "D05.SG", "name": "星展集团", "aliases": ["DBS Group"]
        }))
        .unwrap();
        assert!(old_item.name_en.is_none());

        let unqualified = entry("D05.SG", "DBS Group", "", " ").item;
        assert!(serde_json::to_value(&unqualified)
            .unwrap()
            .get("nameEn")
            .is_none());
        let catalog = entry("D05.SG", "星展集团", "星展集團", " DBS Group ").item;
        let mut merged = old_item;
        merge_names(&mut merged, &catalog);
        assert_eq!(merged.name_en.as_deref(), Some("DBS Group"));
        assert_eq!(merged.name, "星展集团");
    }

    fn quote(symbol: &str) -> SecurityQuote {
        SecurityQuote {
            symbol: symbol.into(),
            last_done: Decimal::new(125, 1),
            prev_close: Decimal::new(100, 1),
            open: Decimal::new(126, 1),
            high: Decimal::new(130, 1),
            low: Decimal::new(122, 1),
            timestamp: OffsetDateTime::from_unix_timestamp(1_797_001_200).unwrap(),
            volume: 1_200,
            turnover: Decimal::new(15_000, 0),
            trade_status: TradeStatus::Normal,
            pre_market_quote: None,
            post_market_quote: None,
            overnight_quote: None,
        }
    }

    #[test]
    fn regular_and_extended_quotes_keep_distinct_references_and_times() {
        let mut source = quote("AAPL.US");
        let pre_market = PrePostQuote {
            last_done: Decimal::new(132, 1),
            prev_close: Decimal::new(120, 1),
            timestamp: OffsetDateTime::from_unix_timestamp(1_796_997_600).unwrap(),
            volume: 900,
            turnover: Decimal::new(11_880, 0),
            high: Decimal::new(134, 1),
            low: Decimal::new(131, 1),
        };
        source.pre_market_quote = Some(pre_market.clone());
        source.post_market_quote = Some(PrePostQuote {
            timestamp: OffsetDateTime::UNIX_EPOCH,
            ..pre_market.clone()
        });
        source.overnight_quote = Some(PrePostQuote {
            last_done: Decimal::ZERO,
            ..pre_market
        });
        let decoded = serde_json::to_value(market_quote(source).unwrap()).unwrap();
        assert_eq!(decoded["open"], 12.6);
        assert_eq!(decoded["high"], 13.0);
        assert_eq!(decoded["low"], 12.2);
        assert_eq!(decoded["previousClose"], 10.0);
        assert_eq!(decoded["changePercent"], 25.0);
        assert_eq!(decoded["volume"], 1_200);
        assert_eq!(decoded["turnover"], 15_000.0);
        let sessions = decoded["sessions"].as_array().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["session"], "pre");
        assert_eq!(sessions[0]["timestamp"], 1_796_997_600);
        assert_eq!(sessions[0]["previousClose"], 12.0);
        assert!((sessions[0]["changePercent"].as_f64().unwrap() - 10.0).abs() < 1e-9);
    }

    #[test]
    fn missing_quote_metrics_remain_distinct_from_reported_index_volume() {
        let mut index = quote(".SPX.US");
        index.turnover = Decimal::ZERO;
        let index = serde_json::to_value(market_quote(index).unwrap()).unwrap();
        assert_eq!(index["volume"], 1_200);
        assert!(index["turnover"].is_null());
        assert!(index["sessions"].as_array().unwrap().is_empty());

        let mut halted = quote("00700.HK");
        halted.open = Decimal::ZERO;
        halted.prev_close = Decimal::ZERO;
        halted.volume = 0;
        halted.trade_status = TradeStatus::Halted;
        let halted = serde_json::to_value(market_quote(halted).unwrap()).unwrap();
        assert_eq!(halted["symbol"], "700.HK");
        assert_eq!(halted["tradeStatus"], 1);
        for key in ["open", "volume", "previousClose", "change", "changePercent"] {
            assert!(halted[key].is_null(), "unexpected value for {key}");
        }
    }
}
