use std::{
    env,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex as StdMutex, PoisonError,
    },
    time::{Duration, Instant},
};

use longbridge::{
    httpclient::{HttpClient, HttpClientConfig, HttpClientError},
    quote::{
        AdjustType, Candlestick, Period, PushEvent, PushEventDetail, QuoteContext, TradeSession,
        TradeSessions,
    },
    Config, Language, PushCandlestickMode, QuoteTransport, ScreenerContext,
};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle, Emitter, State};
use time::{Date, Month, OffsetDateTime, PrimitiveDateTime, Time};
use time_tz::{timezones::db, OffsetDateTimeExt, Tz};
use tokio::{
    sync::{mpsc, oneshot, Mutex, Notify},
    time::timeout,
};

use crate::market_region::MarketRegion;

#[path = "market_routing.rs"]
pub(super) mod routing;
#[path = "market_auth.rs"]
mod auth;
#[path = "market_cache.rs"]
mod cache;
#[path = "market_calendar.rs"]
pub(super) mod calendar;
#[path = "market_chart_events.rs"]
pub(super) mod chart_events;
#[path = "market_company_events.rs"]
pub(super) mod company_events;
#[path = "market_status.rs"]
pub(super) mod exchange_status;
#[path = "market_forward.rs"]
pub(super) mod forward;
#[path = "market_chart_history.rs"]
mod chart_history;
#[path = "market_history.rs"]
pub(super) mod historical;
#[path = "market_hours.rs"]
pub(super) mod hours;
#[path = "market_live_quotes.rs"]
pub(super) mod live_quotes;
#[path = "market_microstructure.rs"]
pub(super) mod microstructure;
#[path = "market_news.rs"]
pub(super) mod news;
#[path = "market_pine_screener.rs"]
pub(super) mod pine_screener;
#[path = "market_prepare_history.rs"]
pub(super) mod prepare_history;
#[path = "market_delta.rs"]
mod delta;
#[path = "market_pull.rs"]
mod pull;
#[path = "market_profile.rs"]
pub(super) mod profile;
#[path = "market_screener.rs"]
pub(super) mod screener;
#[path = "market_script_alerts.rs"]
pub(super) mod script_alerts;
#[path = "market_secondary.rs"]
pub(super) mod secondary;
#[path = "market_symbols.rs"]
pub(super) mod symbols;
use auth::{local_client, oauth_builder, NEED_AUTH};
use cache::{Cache, StoredCandle};

const MAX_LIMIT: usize = 1_000;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(9);
const ALERT_CONNECT_INTERVAL: Duration = Duration::from_secs(60);
const SUBSCRIPTION_TIMEOUT: Duration = Duration::from_secs(5);
const NO_MARKET_DATA: &str = "长桥没有返回该标的和时段的行情";

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChartTradeSessions {
    #[default]
    Intraday,
    All,
}

impl ChartTradeSessions {
    fn sdk(self) -> TradeSessions {
        match self {
            Self::Intraday => TradeSessions::Intraday,
            Self::All => TradeSessions::All,
        }
    }

    fn cache_policy(self) -> &'static str {
        match self {
            Self::Intraday => "longport/intraday/no-adjust/v1",
            Self::All => "longport/all-sessions/no-adjust/v1",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum CandleTradeSession {
    Regular,
    Pre,
    Post,
    Overnight,
}

impl From<TradeSession> for CandleTradeSession {
    fn from(session: TradeSession) -> Self {
        match session {
            TradeSession::Intraday => Self::Regular,
            TradeSession::Pre => Self::Pre,
            TradeSession::Post => Self::Post,
            TradeSession::Overnight => Self::Overnight,
        }
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
pub struct Candle {
    time: i64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: i64,
    #[serde(rename = "tradeSession")]
    trade_session: CandleTradeSession,
}

#[derive(Serialize)]
pub struct MarketSnapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reused: Option<usize>,
    candles: Vec<Candle>,
    cached: usize,
    fetched: usize,
    subscribed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    current: Option<Candle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

#[derive(Clone, Serialize)]
struct MarketEvent {
    symbol: String,
    period: &'static str,
    #[serde(rename = "tradeSessions")]
    trade_sessions: ChartTradeSessions,
    candle: Candle,
    confirmed: bool,
    sequence: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct MarketPeriod {
    id: &'static str,
    sdk: Period,
    minutes: i64,
}

impl MarketPeriod {
    fn parse(period: &str) -> Result<Self, String> {
        let (id, sdk, minutes) = match period {
            "1m" => ("1m", Period::OneMinute, 1),
            "2m" => ("2m", Period::TwoMinute, 2),
            "3m" => ("3m", Period::ThreeMinute, 3),
            "5m" => ("5m", Period::FiveMinute, 5),
            "10m" => ("10m", Period::TenMinute, 10),
            "15m" => ("15m", Period::FifteenMinute, 15),
            "20m" => ("20m", Period::TwentyMinute, 20),
            "30m" => ("30m", Period::ThirtyMinute, 30),
            "45m" => ("45m", Period::FortyFiveMinute, 45),
            "1h" | "60m" => ("1h", Period::SixtyMinute, 60),
            "2h" => ("2h", Period::TwoHour, 120),
            "3h" | "180m" => ("3h", Period::ThreeHour, 180),
            "4h" => ("4h", Period::FourHour, 240),
            "1D" | "1d" => ("1D", Period::Day, 0),
            "1W" | "1w" => ("1W", Period::Week, 0),
            "1M" => ("1M", Period::Month, 0),
            "1Q" | "1q" => ("1Q", Period::Quarter, 0),
            "1Y" | "1y" => ("1Y", Period::Year, 0),
            _ => return Err("不支持该 K 线周期".into()),
        };
        Ok(Self { id, sdk, minutes })
    }

    fn from_sdk(period: Period) -> Option<Self> {
        [
            "1m", "2m", "3m", "5m", "10m", "15m", "20m", "30m", "45m", "1h", "2h", "3h", "4h",
            "1D", "1W", "1M", "1Q", "1Y",
        ]
        .into_iter()
        .filter_map(|id| Self::parse(id).ok())
        .find(|candidate| candidate.sdk == period)
    }
}

#[derive(Clone, PartialEq, Eq)]
struct MarketKey {
    symbol: String,
    period: MarketPeriod,
    trade_sessions: ChartTradeSessions,
}

impl MarketKey {
    fn parse(symbol: &str, period: &str) -> Result<Self, String> {
        Self::parse_chart(symbol, period, ChartTradeSessions::Intraday)
    }

    fn parse_chart(
        symbol: &str,
        period: &str,
        trade_sessions: ChartTradeSessions,
    ) -> Result<Self, String> {
        let symbol = symbol.trim().to_ascii_uppercase();
        let Some((name, region)) = symbol.rsplit_once('.') else {
            return Err("请输入带市场后缀的证券代码，例如 AAPL.US 或 700.HK".into());
        };
        if name.is_empty()
            || name.len() > 24
            || !name.bytes().any(|b| b.is_ascii_alphanumeric())
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
            || !matches!(region, "US" | "HK" | "SH" | "SZ" | "SG")
        {
            return Err("证券代码无效。支持 US、HK、SH、SZ、SG 市场。".into());
        }
        let period = MarketPeriod::parse(period)?;
        if trade_sessions == ChartTradeSessions::All && (region != "US" || period.minutes == 0) {
            return Err("全时段行情仅适用于美股分钟和小时周期。".into());
        }
        let symbol = if region == "HK" {
            let code = name.trim_start_matches('0');
            if !code.is_empty() && code != name {
                format!("{code}.HK")
            } else {
                symbol
            }
        } else {
            symbol
        };
        Ok(Self {
            symbol,
            period,
            trade_sessions,
        })
    }

    fn timezone(&self) -> &'static Tz {
        match self.symbol.rsplit_once('.').map(|(_, region)| region) {
            Some("US") => db::america::NEW_YORK,
            Some("HK") => db::asia::HONG_KONG,
            Some("SG") => db::asia::SINGAPORE,
            _ => db::asia::SHANGHAI,
        }
    }

    fn offset_time(&self, epoch: i64) -> Result<PrimitiveDateTime, String> {
        let timestamp = OffsetDateTime::from_unix_timestamp(epoch)
            .map_err(|_| "行情时间超出可用范围")?
            .to_timezone(self.timezone());
        Ok(PrimitiveDateTime::new(timestamp.date(), timestamp.time()))
    }

    fn candle(&self, value: Candlestick) -> Option<StoredCandle> {
        let trade_session = CandleTradeSession::from(value.trade_session);
        if self.trade_sessions == ChartTradeSessions::Intraday
            && trade_session != CandleTradeSession::Regular
        {
            return None;
        }
        let open = value.open.to_string().parse::<f64>().ok()?;
        let high = value.high.to_string().parse::<f64>().ok()?;
        let low = value.low.to_string().parse::<f64>().ok()?;
        let close = value.close.to_string().parse::<f64>().ok()?;
        if ![open, high, low, close].into_iter().all(f64::is_finite)
            || high < open.max(close)
            || low > open.min(close)
            || value.volume < 0
        {
            return None;
        }
        let source_time = value.timestamp.unix_timestamp();
        let time = if self.period.minutes > 0 {
            source_time
        } else {
            // Keep the trading date on the chart even when the exchange midnight is the previous UTC date.
            value
                .timestamp
                .to_timezone(self.timezone())
                .date()
                .with_time(Time::MIDNIGHT)
                .assume_utc()
                .unix_timestamp()
        };
        Some(StoredCandle {
            candle: Candle {
                time,
                open,
                high,
                low,
                close,
                volume: value.volume,
                trade_session,
            },
            source_time,
        })
    }

    fn past_period_end(&self, source: i64, now: OffsetDateTime) -> bool {
        if self.period.minutes > 0 {
            // A historical response provides no close flag for its newest bar; allow for delayed quotes.
            return source + self.period.minutes * 60 + 20 * 60 <= now.unix_timestamp();
        }
        let Ok(start) = self.offset_time(source) else {
            return false;
        };
        let today = now.to_timezone(self.timezone()).date();
        let next = match self.period.id {
            "1D" => start.date().next_day(),
            "1W" => start.date().checked_add(time::Duration::days(7)),
            "1M" => month_after(start.date(), 1),
            "1Q" => month_after(start.date(), 3),
            "1Y" => month_after(start.date(), 12),
            _ => None,
        };
        next.is_some_and(|date| date <= today)
    }
}

fn month_after(date: Date, months: u8) -> Option<Date> {
    let month = date.month() as u8 - 1 + months;
    Date::from_calendar_date(
        date.year() + i32::from(month / 12),
        Month::try_from(month % 12 + 1).ok()?,
        1,
    )
    .ok()
}

#[derive(Default)]
pub struct MarketState {
    pub(crate) routes: routing::Routes,
    socket_slot: Arc<Mutex<()>>,
    session: Mutex<Option<MarketSession>>,
    alert_connect_attempt: Mutex<Option<Instant>>,
    chart_requests: Mutex<secondary::ChartRequests>,
    candle_sequence: Arc<StdMutex<u64>>,
    authorization: Mutex<()>,
    exchange_status: exchange_status::StatusCache,
    news: news::NewsCache,
    symbol_catalogs: Mutex<symbols::SymbolCatalogs>,
    quote_watch: Arc<live_quotes::QuoteWatch>,
}

impl MarketState {
    pub(crate) fn new(mode: crate::market_region::RouteMode) -> Self {
        Self { routes: routing::Routes::new(mode), ..Self::default() }
    }

    async fn session(&self) -> tokio::sync::MutexGuard<'_, Option<MarketSession>> {
        let mut session = self.session.lock().await;
        if session
            .as_ref()
            .is_some_and(|active| !active.push_is_open.load(Ordering::Relaxed))
        {
            *session = None;
        }
        session
    }
}

struct MarketSession {
    quotes: QuoteContext,
    pulls: QuoteContext,
    screener: ScreenerContext,
    screener_http: Option<HttpClient>,
    push_is_open: Arc<AtomicBool>,
    quote_subscriptions: live_quotes::QuoteSubscriptionSession,
    candle_feeds: secondary::CandleFeeds,
    chart_history: chart_history::ChartHistory,
    quote_snapshots: Arc<symbols::QuoteSnapshots>,
    candle_fence: mpsc::UnboundedSender<oneshot::Sender<()>>,
}

impl MarketSession {
    async fn flush_queued_pushes(&self) -> bool {
        let (sender, finished) = oneshot::channel();
        self.candle_fence.send(sender).is_ok()
            && matches!(timeout(SUBSCRIPTION_TIMEOUT, finished).await, Ok(Ok(())))
    }
}

impl Drop for MarketSession {
    fn drop(&mut self) {
        self.push_is_open.store(false, Ordering::Relaxed);
    }
}

fn data_directory(app: &AppHandle) -> Result<PathBuf, String> {
    crate::platform::app_directory(&app)
        .map_err(|_| "无法定位本地行情目录".into())
}

fn snapshot(
    rows: Vec<StoredCandle>,
    cached: usize,
    fetched: usize,
    subscribed: bool,
    current: Option<Candle>,
    warning: Option<String>,
) -> MarketSnapshot {
    MarketSnapshot {
        version: None,
        reused: None,
        candles: rows.into_iter().map(|row| row.candle).collect(),
        cached,
        fetched,
        subscribed,
        current,
        warning,
    }
}

struct MarketConfig {
    quote: Config,
    screener_http: Option<HttpClient>,
}

fn configure(config: Config, http_config: Option<HttpClientConfig>, region: MarketRegion) -> MarketConfig {
    let http = env::var("LONGPORT_HTTP_URL")
        .or_else(|_| env::var("LONGBRIDGE_HTTP_URL"))
        .unwrap_or_else(|_| region.api_url().into());
    let ws = env::var("LONGPORT_QUOTE_WS_URL")
        .or_else(|_| env::var("LONGBRIDGE_QUOTE_WS_URL"))
        .unwrap_or_else(|_| region.quote_url().into());
    let screener_http = http_config.map(|http_config| {
        let mut client =
            HttpClient::new(http_config.http_url(http.clone())).header("accept-language", "zh-CN");
        if env::var("LONGBRIDGE_PAPERTRADING")
            .or_else(|_| env::var("LONGPORT_PAPERTRADING"))
            .as_deref()
            == Ok("true")
        {
            client = client.header("x-papertrading", "true");
        }
        client
    });
    let quote = config
        .http_url(http)
        .quote_ws_url(ws)
        .enable_overnight()
        .push_candlestick_mode(PushCandlestickMode::Realtime)
        .dont_print_quote_packages();
    MarketConfig {
        quote,
        screener_http,
    }
}

async fn cached_config(directory: &Path, region: MarketRegion) -> Result<MarketConfig, String> {
    if let Ok(config) = Config::from_apikey_env() {
        return Ok(configure(config, HttpClientConfig::from_apikey_env().ok(), region));
    }
    let client = local_client(directory).ok_or(NEED_AUTH)?;
    let needs_browser = Notify::new();
    // Keep the registered callback port available for interactive authorization.
    let authorization = oauth_builder(&client)?
        .callback_port(0)
        .build(|_| needs_browser.notify_one());
    let oauth = tokio::select! {
        _ = needs_browser.notified() => return Err(NEED_AUTH.into()),
        result = timeout(REQUEST_TIMEOUT, authorization) => result.map_err(|_| "长桥授权检查超时")?
            .map_err(|_| NEED_AUTH)?,
    };
    let http = HttpClientConfig::from_oauth(oauth.clone());
    Ok(configure(Config::from_oauth(oauth), Some(http), region))
}

fn make_session(
    app: &AppHandle,
    path: PathBuf,
    config: MarketConfig,
    state: &MarketState,
    socket_slot: tokio::sync::OwnedMutexGuard<()>,
) -> MarketSession {
    let screener = ScreenerContext::new(Arc::new(config.quote.clone().language(Language::ZH_CN)));
    let (quotes, receiver) = QuoteContext::new(Arc::new(config.quote.clone()));
    // SDK 5.7 processes socket commands serially. Only use the HTTP-only
    // context for REST-backed history and quote reads, never for subscriptions.
    let pulls = if env::var_os("LONGBRIDGE_QUOTE_TRANSPORT").is_some()
        || env::var_os("LONGPORT_QUOTE_TRANSPORT").is_some()
    {
        quotes.clone()
    } else {
        QuoteContext::new(Arc::new(config.quote.quote_transport(QuoteTransport::Http))).0
    };
    let push_is_open = Arc::new(AtomicBool::new(true));
    let quote_subscriptions =
        live_quotes::QuoteSubscriptionSession::new(quotes.clone(), push_is_open.clone());
    let candle_feeds = secondary::CandleFeeds::default();
    let (candle_fence, fences) = mpsc::unbounded_channel();
    async_runtime::spawn(drain_pushes(
        app.clone(),
        path,
        receiver,
        socket_slot,
        fences,
        push_is_open.clone(),
        PushRouting {
            routes: state.routes.clone(),
            quote_watch: state.quote_watch.clone(),
            candle_feeds: candle_feeds.clone(),
            sequence: state.candle_sequence.clone(),
        },
    ));
    live_quotes::restore_quote_watch(app, state.quote_watch.clone(), quote_subscriptions.clone());
    MarketSession {
        chart_history: chart_history::ChartHistory::new(pulls.clone()),
        pulls,
        quote_snapshots: Arc::default(),
        quotes,
        screener,
        screener_http: config.screener_http,
        push_is_open,
        quote_subscriptions,
        candle_feeds,
        candle_fence,
    }
}

async fn market_session<'a>(
    app: &AppHandle,
    state: &'a MarketState,
) -> Result<tokio::sync::MutexGuard<'a, Option<MarketSession>>, String> {
    let mut guard = state.session().await;
    if guard.is_none() {
        let directory = data_directory(app)?;
        state.routes.start().await;
        let config = cached_config(&directory, state.routes.active()).await?;
        let slot = timeout(Duration::from_millis(500), state.socket_slot.clone().lock_owned())
            .await.map_err(|_| "上一次长桥行情连接正在释放，稍后会重试。")?;
        *guard = Some(make_session(
            app,
            directory.join("market.sqlite3"),
            config,
            state,
            slot,
        ));
        state.routes.monitor(app);
    }
    Ok(guard)
}

async fn quote_context(
    app: &AppHandle,
    state: &MarketState,
) -> Result<(QuoteContext, ScreenerContext), String> {
    let guard = market_session(app, state).await?;
    let session = guard.as_ref().expect("market session initialized");
    Ok((session.quotes.clone(), session.screener.clone()))
}

async fn screener_context(
    app: &AppHandle,
    state: &MarketState,
) -> Result<(ScreenerContext, Option<HttpClient>), String> {
    let guard = market_session(app, state).await?;
    let session = guard.as_ref().expect("market session initialized");
    Ok((session.screener.clone(), session.screener_http.clone()))
}

async fn existing_quote_context(state: &MarketState) -> Option<QuoteContext> {
    existing_quote_session(state)
        .await
        .map(|(quotes, _)| quotes)
}

async fn existing_chart_history(state: &MarketState) -> Option<chart_history::ChartHistory> {
    state
        .session()
        .await
        .as_ref()
        .map(|session| session.chart_history.clone())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteEntitlements {
    connected: bool,
    level: Option<String>,
    packages: Option<Vec<QuoteEntitlement>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct QuoteEntitlement {
    name: String,
    starts_at: i64,
    ends_at: i64,
}

#[tauri::command]
pub async fn read_quote_entitlements(state: State<'_, MarketState>) -> Result<QuoteEntitlements, String> {
    let Some((quotes, open)) = existing_quote_session(&state).await else {
        return Ok(QuoteEntitlements { connected: false, level: None, packages: None });
    };
    let (level, packages) = tokio::join!(
        timeout(REQUEST_TIMEOUT, quotes.quote_level()),
        timeout(REQUEST_TIMEOUT, quotes.quote_package_details()),
    );
    Ok(QuoteEntitlements {
        connected: open.load(Ordering::Relaxed),
        level: level.ok().and_then(Result::ok).filter(|value| !value.trim().is_empty()),
        packages: packages.ok().and_then(Result::ok).map(|packages| packages.into_iter().map(|package| QuoteEntitlement {
            name: package.name,
            starts_at: package.start_at.unix_timestamp(),
            ends_at: package.end_at.unix_timestamp(),
        }).collect()),
    })
}

pub(crate) async fn existing_quote_session(
    state: &MarketState,
) -> Option<(QuoteContext, Arc<AtomicBool>)> {
    state
        .session()
        .await
        .as_ref()
        .map(|session| (session.quotes.clone(), session.push_is_open.clone()))
}

pub(crate) async fn alert_quote_session(
    app: &AppHandle,
    state: &MarketState,
) -> Option<(QuoteContext, Arc<AtomicBool>)> {
    if let Some(session) = existing_quote_session(state).await {
        return Some(session);
    }
    let mut last_attempt = state.alert_connect_attempt.try_lock().ok()?;
    if last_attempt.is_some_and(|when| when.elapsed() < ALERT_CONNECT_INTERVAL) {
        return None;
    }
    *last_attempt = Some(Instant::now());
    let session = market_session(app, state).await.ok()?;
    session
        .as_ref()
        .map(|session| (session.quotes.clone(), session.push_is_open.clone()))
}

struct PushRouting {
    routes: routing::Routes,
    quote_watch: Arc<live_quotes::QuoteWatch>,
    candle_feeds: secondary::CandleFeeds,
    sequence: Arc<StdMutex<u64>>,
}

async fn drain_pushes(
    app: AppHandle,
    path: PathBuf,
    mut receiver: mpsc::UnboundedReceiver<PushEvent>,
    _socket_slot: tokio::sync::OwnedMutexGuard<()>,
    mut fences: mpsc::UnboundedReceiver<oneshot::Sender<()>>,
    open: Arc<AtomicBool>,
    routing: PushRouting,
) {
    let mut quote_filter = live_quotes::QuotePushFilter::default();
    loop {
        if !open.load(Ordering::Relaxed) {
            break;
        }
        let event = tokio::select! {
            // A policy rebind waits until the receiver processes events the
            // SDK queued before acknowledging the previous unsubscribe.
            biased;
            event = receiver.recv() => match event {
                Some(event) => event,
                None => break,
            },
            fence = fences.recv() => match fence {
                Some(fence) => {
                    let _ = fence.send(());
                    continue;
                }
                None => break,
            },
        };
        if !open.load(Ordering::Relaxed) {
            break;
        }
        routing.routes.received();
        let push = match event.detail {
            PushEventDetail::Candlestick(push) => push,
            PushEventDetail::Quote(quote) => {
                quote_filter.emit(&app, &routing.quote_watch, &open, &event.symbol, &quote);
                continue;
            }
            _ => continue,
        };
        let Some((key, row, token)) = routing.candle_feeds.route(&event.symbol, push) else {
            continue;
        };
        if push.is_confirmed {
            let path = path.clone();
            let stored_key = key.clone();
            let result = async_runtime::spawn_blocking(move || {
                Cache::open(&path)?.save(&stored_key, &[row])
            })
            .await;
            if !matches!(result, Ok(Ok(_))) {
                let _ = app.emit("market-cache-error", "已确认行情写入本地缓存失败");
            }
        }
        if !open.load(Ordering::Relaxed) {
            break;
        }
        let mut sequence = routing
            .sequence
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if !routing.candle_feeds.is_current(&key, token) || !open.load(Ordering::Relaxed) {
            continue;
        }
        *sequence = sequence.wrapping_add(1);
        let _ = app.emit(
            "market-candle",
            MarketEvent {
                symbol: key.symbol,
                period: key.period.id,
                trade_sessions: key.trade_sessions,
                candle: row.candle,
                confirmed: push.is_confirmed,
                sequence: sequence.to_string(),
            },
        );
    }
    open.store(false, Ordering::Relaxed);
    // The last SDK clone can belong to an in-flight query or monitor.
    // Keep the exclusive slot until the SDK core drops its push sender.
    await_socket_shutdown(receiver, _socket_slot).await;
}

async fn await_socket_shutdown(
    mut receiver: mpsc::UnboundedReceiver<PushEvent>,
    _slot: tokio::sync::OwnedMutexGuard<()>,
) {
    while receiver.recv().await.is_some() {}
}

fn market_error(error: longbridge::Error) -> String {
    match error.openapi_error_code() {
        Some(301603) => NO_MARKET_DATA.into(),
        Some(301604) => "长桥账户没有该市场的 OpenAPI 行情权限".into(),
        Some(301606 | 301607 | 429002) => "长桥请求达到限制，稍后再试".into(),
        _ => "长桥行情请求失败，请检查授权、证券代码和网络。".into(),
    }
}

// HTTP history can finish before the socket's first handshake. The SDK
// caches this profile after connecting, so warm switches make no extra call.
async fn ensure_quote_socket(quotes: &QuoteContext) -> Result<(), String> {
    match timeout(REQUEST_TIMEOUT, quotes.quote_level()).await {
        Err(_) => Err(routing::SOCKET_FAILURE.into()),
        Ok(Err(error)) if routing::network_error(&error) => Err(routing::SOCKET_FAILURE.into()),
        Ok(result) => result.map(|_| ()).map_err(market_error),
    }
}

async fn history(
    quotes: &QuoteContext,
    key: &MarketKey,
    forward: bool,
    anchor: Option<i64>,
    count: usize,
) -> Result<Vec<StoredCandle>, String> {
    let anchor = anchor.map(|value| key.offset_time(value)).transpose()?;
    let bars = history_page_at(quotes, key, forward, anchor, count).await?;
    Ok(sorted_history_rows(key, bars))
}

fn sorted_history_rows(key: &MarketKey, bars: Vec<Candlestick>) -> Vec<StoredCandle> {
    let mut rows: Vec<_> = bars.into_iter().filter_map(|bar| key.candle(bar)).collect();
    rows.sort_unstable_by_key(|row| row.source_time);
    rows.dedup_by_key(|row| row.candle.time);
    rows
}

async fn history_page_at(
    quotes: &QuoteContext,
    key: &MarketKey,
    forward: bool,
    anchor: Option<PrimitiveDateTime>,
    count: usize,
) -> Result<Vec<Candlestick>, String> {
    request_history_page(quotes, key, forward, anchor, count, AdjustType::NoAdjust).await
}

async fn request_history_page(
    quotes: &QuoteContext,
    key: &MarketKey,
    forward: bool,
    anchor: Option<PrimitiveDateTime>,
    count: usize,
    adjustment: AdjustType,
) -> Result<Vec<Candlestick>, String> {
    read_history_with_retry(|| async {
        let _slot = pull::acquire(pull::Pull::History).await;
        quotes
            .history_candlesticks_by_offset(
                &key.symbol,
                key.period.sdk,
                adjustment,
                forward,
                anchor,
                count.min(MAX_LIMIT),
                key.trade_sessions.sdk(),
            )
            .await
    })
    .await
}

// History pages are idempotent. Retry transient transport errors only, inside
// the original deadline. Each attempt reserves its own process-wide quota.
fn transient_history_error(error: &longbridge::Error) -> bool {
    let longbridge::Error::HttpClient(error) = error else {
        return false;
    };
    match error {
        HttpClientError::RequestTimeout => true,
        HttpClientError::Http(error) => error.0.is_timeout() || error.0.is_connect(),
        HttpClientError::BadStatus(status)
        | HttpClientError::UnexpectedHttpResponse { status, .. } => status.is_server_error(),
        _ => false,
    }
}

async fn read_history_with_retry<T, F>(
    mut read: impl FnMut() -> F,
) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, longbridge::Error>>,
{
    let start = Instant::now();
    timeout(REQUEST_TIMEOUT, async {
        match read().await {
            Err(error) if transient_history_error(&error) => {
                chart_timing("history_retry", start);
                tokio::time::sleep(Duration::from_millis(100)).await;
                read().await
            }
            result => result,
        }
    })
    .await
    .map_err(|_| routing::HISTORY_FAILURE)?
    .map_err(|error| {
        if transient_history_error(&error) { routing::HISTORY_FAILURE.into() } else { market_error(error) }
    })
}

fn save_history(
    cache: &mut Cache,
    key: &MarketKey,
    mut rows: Vec<StoredCandle>,
    now: OffsetDateTime,
    current: &mut Option<Candle>,
) -> Result<usize, String> {
    if let Some(last) = rows
        .last()
        .filter(|row| !key.past_period_end(row.source_time, now))
    {
        *current = Some(last.candle);
        rows.pop();
    }
    cache.save(key, &rows)
}

fn history_page(cursor: Option<i64>, limit: usize) -> (bool, Option<i64>, usize) {
    match cursor {
        Some(last) => (true, Some(last + 60), MAX_LIMIT),
        None => (false, None, limit.saturating_add(1).min(MAX_LIMIT)),
    }
}

async fn fill_missing(
    rows: &[StoredCandle],
    history: &chart_history::ChartHistory,
    cache: &mut Cache,
    key: &MarketKey,
    limit: usize,
) -> Result<(usize, Option<Candle>, Option<String>), String> {
    let now = OffsetDateTime::now_utc();
    if !rows.is_empty() && recently_checked(cache, key, limit, now)? {
        return Ok((0, None, None));
    }

    let mut fetched = 0;
    let mut current = None;
    let mut warning = None;
    if let Some(last) = rows.last() {
        let mut cursor = last.source_time;
        // Forward pages cover a stale cache without fetching the same historical prefix again.
        for page in 0..4 {
            let (forward, anchor, count) = history_page(Some(cursor), limit);
            let next = history.rows_from_offset(key, forward, anchor, count).await?;
            let next: Vec<_> = next
                .into_iter()
                .filter(|row| row.source_time > cursor)
                .collect();
            let Some(tail) = next.last() else { break };
            cursor = tail.source_time;
            let has_more = next.len() == MAX_LIMIT;
            fetched += save_history(cache, key, next, now, &mut current)?;
            if !has_more {
                break;
            }
            if page == 3 {
                warning = Some("本地缓存正在补齐较长的行情缺口。再次刷新可继续补齐。".into());
            }
        }
    } else {
        let (forward, anchor, count) = history_page(None, limit);
        let latest = history.rows_from_offset(key, forward, anchor, count).await?;
        fetched += save_history(cache, key, latest, now, &mut current)?;
    }

    if rows.len() + fetched < limit {
        let rows = cache.read(key, limit)?;
        if let Some(first) = rows.first().filter(|_| rows.len() < limit) {
            let earlier = history
                .rows_from_offset(key, false, Some(first.source_time - 60), limit - rows.len())
                .await?;
            let earlier: Vec<_> = earlier
                .into_iter()
                .filter(|row| row.source_time < first.source_time)
                .collect();
            fetched += cache.save(key, &earlier)?;
        }
    }
    if warning.is_none() {
        cache.mark_sync(key, now.unix_timestamp(), limit)?;
    }
    Ok((fetched, current, warning))
}

fn recently_checked(
    cache: &Cache,
    key: &MarketKey,
    limit: usize,
    now: OffsetDateTime,
) -> Result<bool, String> {
    Ok(cache
        .last_sync(key)?
        .is_some_and(|(checked, depth)| now.unix_timestamp() - checked < 30 && depth >= limit))
}

#[tauri::command]
pub async fn read_market_cache(
    app: AppHandle,
    symbol: String,
    period: String,
    limit: usize,
    trade_sessions: Option<ChartTradeSessions>,
) -> Result<MarketSnapshot, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    let path = data_directory(&app)?.join("market.sqlite3");
    async_runtime::spawn_blocking(move || {
        let rows = Cache::open(&path)?.read(&key, limit.clamp(1, MAX_LIMIT))?;
        let cached = rows.len();
        Ok(snapshot(rows, cached, 0, false, None, None).for_chart(&key, None, &[]))
    })
    .await
    .map_err(|_| "行情缓存读取任务已中断")?
}

fn comparison_snapshot(
    rows: Vec<StoredCandle>,
    original: &[StoredCandle],
    synchronization: Result<(usize, Option<String>), String>,
) -> Result<MarketSnapshot, String> {
    let (fetched, warning) = match synchronization {
        Ok(result) if !rows.is_empty() => result,
        Ok(_) => return Err("长桥没有返回该标的和周期的已确认对比行情".into()),
        Err(error) if rows.is_empty() => return Err(error),
        Err(error) => {
            let fetched = rows
                .iter()
                .filter(|row| {
                    original
                        .binary_search_by_key(&row.candle.time, |old| old.candle.time)
                        .is_err()
                })
                .count();
            (fetched, Some(error))
        }
    };
    Ok(snapshot(
        rows,
        original.len(),
        fetched,
        false,
        None,
        warning,
    ))
}

#[tauri::command]
pub async fn sync_comparison_market(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    limit: usize,
    trade_sessions: Option<ChartTradeSessions>,
) -> Result<MarketSnapshot, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    let limit = limit.clamp(1, MAX_LIMIT);
    let mut cache = Cache::open(&data_directory(&app)?.join("market.sqlite3"))?;
    let original = cache.read(&key, limit)?;
    if !original.is_empty() && recently_checked(&cache, &key, limit, OffsetDateTime::now_utc())? {
        let cached = original.len();
        return Ok(snapshot(original, cached, 0, false, None, None));
    }

    // Comparison reads share the enabled chart session and have no subscription or authorization lifecycle.
    let history = existing_chart_history(&state).await;
    let synchronization = match history {
        Some(history) => fill_missing(&original, &history, &mut cache, &key, limit)
            .await
            .map(|(fetched, _, warning)| (fetched, warning)),
        None => Err("长桥行情尚未连接。连接后可继续补齐对比行情。".into()),
    };
    comparison_snapshot(cache.read(&key, limit)?, &original, synchronization)
}

const CHART_SELECTION_CHANGED: &str = "主图标的或周期已切换。";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupChart {
    symbol: String,
    period: String,
    limit: usize,
    trade_sessions: Option<ChartTradeSessions>,
}

fn chart_timing(stage: &'static str, started: Instant) {
    if env::var_os("WORKBENCH_MARKET_TIMINGS").is_some() {
        eprintln!("chart_timing {stage} {}", started.elapsed().as_millis());
    }
}

// Prime the very same first page as fill_missing. Never advance a cache
// cursor, request another page or own a subscription on behalf of a preview.
async fn prime_chart_page(
    path: PathBuf,
    history: chart_history::ChartHistory,
    chart: StartupChart,
) -> Result<(), String> {
    let key = MarketKey::parse_chart(
        &chart.symbol,
        &chart.period,
        chart.trade_sessions.unwrap_or_default(),
    )?;
    let limit = chart.limit.clamp(1, MAX_LIMIT);
    let (forward, anchor, count) = {
        let cache = Cache::open(&path)?;
        let last = cache.latest_stored(&key)?;
        if last.is_some() && recently_checked(&cache, &key, limit, OffsetDateTime::now_utc())? {
            return Ok(());
        }
        history_page(last.map(|row| row.source_time), limit)
    };
    history.rows_from_offset(&key, forward, anchor, count).await?;
    Ok(())
}

#[tauri::command]
pub async fn warm_market_stream(
    app: AppHandle,
    state: State<'_, MarketState>,
    chart: Option<StartupChart>,
    environment: Option<routing::Environment>,
) -> Result<(), String> {
    state.routes.set_environment(environment);
    let start = Instant::now();
    let (binding, history) = {
        let guard = market_session(&app, &state).await?;
        let session = guard.as_ref().expect("market session initialized");
        (session.quote_subscriptions.clone(), session.chart_history.clone())
    };
    chart_timing("session", start);
    if let Some(chart) = chart {
        let path = data_directory(&app)?.join("market.sqlite3");
        async_runtime::spawn(async move {
            let result = prime_chart_page(path, history, chart).await;
            chart_timing(if result.is_ok() { "first_page" } else { "page_error" }, start);
        });
    }
    // Don't occupy a loopback HTTP connection for the whole handshake.
    // Chart and watchlist requests await the same initialization and own
    // the user-visible connection status.
    async_runtime::spawn(async move {
        let result = binding.connect().await;
        chart_timing(if result.is_ok() { "socket" } else { "socket_error" }, start);
    });
    Ok(())
}

async fn prepare_chart_socket(
    state: &MarketState,
    binding: &live_quotes::QuoteSubscriptionSession,
    retire_previous: bool,
) -> Result<(), String> {
    let started = Instant::now();
    let result = binding.connect().await;
    chart_timing(if result.is_ok() { "wait_socket" } else { "wait_error" }, started);
    result?;
    if retire_previous {
        // Only release obsolete feeds here. Starting a new feed before its
        // history is filled could move the cache cursor past a gap.
        let requests = state.chart_requests.lock().await;
        let guard = state.session().await;
        if let Some(session) = guard.as_ref() {
            let scope = requests.sources(&session.candle_feeds);
            secondary::prune_feeds(session, &scope).await;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn sync_market(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    limit: usize,
    trade_sessions: Option<ChartTradeSessions>,
    selection_revision: Option<u64>,
    base_version: Option<String>,
    view: Option<String>,
) -> Result<MarketSnapshot, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    let path = data_directory(&app)?.join("market.sqlite3");
    let limit = limit.clamp(1, MAX_LIMIT);
    let mut cache = Cache::open(&path)?;
    let original = cache.read(&key, limit)?;
    let cached = original.len();
    let (history, binding, mut cancelled, priority) = {
        let mut requests = state.chart_requests.lock().await;
        let cancelled = requests
            .begin_primary(view.as_deref(), Some(key.clone()), selection_revision)
            .ok_or(CHART_SELECTION_CHANGED)?;
        match market_session(&app, &state).await {
            Ok(guard) => {
                let session = guard.as_ref().expect("market session initialized");
                (
                    session.chart_history.clone(),
                    session.quote_subscriptions.clone(),
                    cancelled,
                    session.quote_subscriptions.prioritize_chart(),
                )
            }
            Err(error) if cached > 0 => {
                return Ok(snapshot(original, cached, 0, false, None, Some(error))
                    .for_chart(&key, base_version.as_deref(), &[]));
            }
            Err(error) => return Err(error),
        }
    };
    let pull_history = async {
        let started = Instant::now();
        let result = fill_missing(&original, &history, &mut cache, &key, limit).await;
        chart_timing(if result.is_ok() { "fill" } else { "fill_error" }, started);
        // A client with a verified window can paint the committed suffix
        // directly. Older clients and non-overlapping windows re-read locally.
        if let (Some(revision), Ok((fetched @ 1.., _, _))) = (selection_revision, &result) {
            const READY: &str = "market-history-ready";
            let delta = base_version.as_deref()
                .filter(|_| *fetched < limit)
                .and_then(|base| {
                    let rows = cache.read(&key, limit).ok()?;
                    let count = rows.len();
                    let update = snapshot(rows, count, 0, false, None, None)
                        .for_chart(&key, Some(base), &original);
                    update.reused.map(|_| update)
                });
            let payload = match delta {
                Some(update) => serde_json::json!({ "revision": revision, "snapshot": update }),
                None => serde_json::Value::from(revision),
            };
            if let Some(owner) = view {
                crate::browser_service::emit_session_event(&app, owner, READY, payload);
            } else {
                let _ = app.emit(READY, payload);
            }
        }
        result
    };
    let (filled, connected) = tokio::select! {
        biased;
        _ = &mut cancelled => return Err(CHART_SELECTION_CHANGED.into()),
        result = async {
            tokio::join!(pull_history, prepare_chart_socket(&state, &binding, cached > 0))
        } => result,
    };
    let (fetched, current, mut warning) = match filled {
        Ok(result) => result,
        Err(error) if !cache.read(&key, limit)?.is_empty() => (0, None, Some(error)),
        Err(error) => return Err(error),
    };
    let subscription = Instant::now();
    let requested = if let Err(error) = connected {
        Err(error)
    } else {
        let requests = state.chart_requests.lock().await;
        if cancelled.try_recv() != Err(tokio::sync::oneshot::error::TryRecvError::Empty) {
            return Err(CHART_SELECTION_CHANGED.into());
        }
        let session = state.session().await;
        if let Some(session) = session.as_ref() {
            secondary::apply_scope(session, &requests)
                .await
                .into_iter()
                .find_map(|(candidate, outcome)| (candidate == key).then_some(outcome))
                .unwrap_or_else(|| Err(secondary::CONFLICTING_SESSIONS.into()))
        } else {
            Err("长桥行情连接已关闭，请重新同步。".into())
        }
    };
    chart_timing(if requested.is_ok() { "subscribe" } else { "subscribe_error" }, subscription);
    drop(priority);
    let (subscribed, current) = match requested {
        Ok(streaming) => (
            true,
            current
                .into_iter()
                .chain(streaming)
                .max_by_key(|candle| candle.time),
        ),
        Err(error) => {
            warning.get_or_insert(error);
            (false, current)
        }
    };
    let rows = cache.read(&key, limit)?;
    if rows.is_empty() && current.is_none() {
        return Err("长桥没有返回该标的和周期的有效 K 线".into());
    }
    Ok(snapshot(
        rows, cached, fetched, subscribed, current, warning,
    ).for_chart(&key, base_version.as_deref(), &original))
}

#[tauri::command]
pub async fn stop_market(
    state: State<'_, MarketState>,
    selection_revision: Option<u64>,
    view: Option<String>,
) -> Result<(), String> {
    let mut requests = state.chart_requests.lock().await;
    if requests
        .begin_primary(view.as_deref(), None, selection_revision)
        .is_some()
    {
        secondary::reconcile_existing(&state, &requests).await;
    }
    Ok(())
}

pub(crate) async fn release_browser_view(
    app: &AppHandle,
    state: &MarketState,
    owner: &str,
    disconnected: impl FnOnce() -> bool,
) {
    let mut requests = state.chart_requests.lock().await;
    if !disconnected() {
        return;
    }
    requests.remove_browser(owner);
    state.quote_watch.replace(Some(owner), Vec::new());
    secondary::reconcile_existing(state, &requests).await;
    drop(requests);
    let _ = live_quotes::reconcile_quote_watch(app, state).await;
}

#[tauri::command]
pub async fn authorize_market(
    app: AppHandle,
    state: State<'_, MarketState>,
    client_id: String,
    reuse_saved: Option<bool>,
) -> Result<(), String> {
    let _authorization = state
        .authorization
        .try_lock()
        .map_err(|_| "已有长桥浏览器授权正在进行")?;
    let reused = if reuse_saved == Some(true) && client_id.trim().is_empty() {
        let directory = data_directory(&app)?;
        let _session = state.session.lock().await;
        match cached_config(&directory, state.routes.active()).await {
            Ok(_) => true,
            Err(error) if error == NEED_AUTH => false,
            Err(error) => return Err(error),
        }
    } else {
        false
    };
    if !reused {
        auth::authorize(client_id, state.routes.mode.initial()).await?;
    }
    let _requests = state.chart_requests.lock().await;
    let mut session = state.session.lock().await;
    session.take();
    state.exchange_status.invalidate();
    state.news.invalidate();
    drop(session);
    *state.alert_connect_attempt.lock().await = None;
    let _ = app.emit("market-authorization-changed", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[tokio::test]
    async fn history_retries_transport_once_but_never_retries_authorization_or_quota() {
        for recover in [true, false] {
            let mut attempts = 0;
            let result = read_history_with_retry(|| {
                attempts += 1;
                std::future::ready(if recover && attempts == 2 {
                    Ok(42)
                } else {
                    Err(HttpClientError::RequestTimeout.into())
                })
            })
            .await;
            assert_eq!(attempts, 2);
            assert_eq!(result.ok(), recover.then_some(42));
        }
        for error in [
            HttpClientError::InvalidAccessToken,
            HttpClientError::OpenApi { code: 429002, message: String::new(), trace_id: String::new() },
            HttpClientError::OpenApi { code: 301604, message: String::new(), trace_id: String::new() },
        ] {
            let mut once = Some(error);
            let result = read_history_with_retry(|| {
                std::future::ready(Err::<(), _>(once.take().unwrap().into()))
            })
            .await;
            assert!(result.is_err());
        }
    }

    #[test]
    fn startup_and_regular_sync_share_a_bounded_first_page() {
        assert_eq!(history_page(None, 720), (false, None, 721));
        assert_eq!(history_page(None, MAX_LIMIT), (false, None, MAX_LIMIT));
        assert_eq!(history_page(Some(3600), 720), (true, Some(3660), MAX_LIMIT));
        let database = tempfile::tempdir().unwrap();
        let cache = Cache::open(&database.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("700.HK", "1h").unwrap();
        let now = OffsetDateTime::now_utc();
        cache.mark_sync(&key, now.unix_timestamp(), 720).unwrap();
        assert!(recently_checked(&cache, &key, 720, now).unwrap());
        assert!(!recently_checked(&cache, &key, 721, now).unwrap());
        assert!(!recently_checked(&cache, &key, 720, now + time::Duration::seconds(30)).unwrap());
    }

    #[test]
    fn extra_native_periods_round_trip_through_sdk_codes() {
        let periods = [
            ("2m", Period::TwoMinute, 2),
            ("3m", Period::ThreeMinute, 3),
            ("20m", Period::TwentyMinute, 20),
            ("3h", Period::ThreeHour, 180),
            ("1Y", Period::Year, 0),
        ];
        for (id, sdk, minutes) in periods {
            let parsed = MarketPeriod::parse(id).unwrap();
            assert_eq!(parsed.id, id);
            assert_eq!(parsed.sdk, sdk);
            assert_eq!(parsed.minutes, minutes);
            assert!(MarketPeriod::from_sdk(sdk) == Some(parsed));
        }
        assert_eq!(MarketPeriod::parse("180m").unwrap().id, "3h");
        assert_eq!(MarketPeriod::parse("1y").unwrap().id, "1Y");
        assert!(MarketPeriod::parse("7m").is_err());
        assert!(MarketPeriod::from_sdk(Period::UnknownPeriod).is_none());
    }

    #[test]
    fn yearly_bar_finishes_at_start_of_following_market_year() {
        let key = MarketKey::parse("AAPL.US", "1Y").unwrap();
        let source = time::macros::datetime!(2024-01-01 05:00 UTC).unix_timestamp();
        assert!(!key.past_period_end(source, time::macros::datetime!(2025-01-01 04:59 UTC)));
        assert!(key.past_period_end(source, time::macros::datetime!(2025-01-01 05:00 UTC)));
        assert!(MarketKey::parse_chart("AAPL.US", "1Y", ChartTradeSessions::All).is_err());
    }

    #[test]
    fn confirmed_cache_is_sorted_and_deduplicated() {
        let database = env::temp_dir().join(format!(
            "trading-market-test-{}.sqlite3",
            std::process::id()
        ));
        let key = MarketKey::parse("700.HK", "1D").unwrap();
        let row = |time| StoredCandle {
            candle: Candle {
                time,
                open: 5.0,
                high: 6.0,
                low: 4.0,
                close: 5.5,
                volume: 11,
                trade_session: CandleTradeSession::Regular,
            },
            source_time: time,
        };
        {
            let mut cache = Cache::open(&database).unwrap();
            assert_eq!(
                cache.save(&key, &[row(200), row(100), row(200)]).unwrap(),
                2
            );
        }
        {
            let cache = Cache::open(&database).unwrap();
            let times: Vec<_> = cache
                .read(&key, 10)
                .unwrap()
                .iter()
                .map(|row| row.candle.time)
                .collect();
            assert_eq!(times, [100, 200]);
            assert!(cache
                .read(&MarketKey::parse("700.HK", "1m").unwrap(), 5)
                .unwrap()
                .is_empty());
        }
        fs::remove_file(database).unwrap();
    }

    #[test]
    fn full_session_cache_preserves_trade_sessions_and_isolates_legacy_data() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("market.sqlite3");
        rusqlite::Connection::open(&database)
            .unwrap()
            .execute_batch(
                "CREATE TABLE candle (
                    policy TEXT, symbol TEXT, period TEXT, time INTEGER, source_time INTEGER,
                    open REAL, high REAL, low REAL, close REAL, volume INTEGER,
                    PRIMARY KEY (policy, symbol, period, time)
                ) WITHOUT ROWID;
                INSERT INTO candle VALUES
                    ('longport/intraday/no-adjust/v1', 'AAPL.US', '1m', 120, 120, 5, 5, 5, 5, 1);",
            )
            .unwrap();

        let regular = MarketKey::parse("AAPL.US", "1m").unwrap();
        let all = MarketKey::parse_chart("AAPL.US", "1m", ChartTradeSessions::All).unwrap();
        let mut cache = Cache::open(&database).unwrap();
        let legacy = cache.read(&regular, 10).unwrap()[0];
        assert_eq!(legacy.candle.trade_session, CandleTradeSession::Regular);
        assert!(cache.read(&all, 10).unwrap().is_empty());

        let mut overnight = legacy;
        overnight.candle.trade_session = CandleTradeSession::Overnight;
        cache.save_window(&all, &[overnight], (120, 180)).unwrap();
        cache.mark_sync(&all, 180, 10).unwrap();
        let all_window = cache.read_window(&all, 120, 3, 3).unwrap();
        assert_eq!(all_window.after.len(), 1);
        assert_eq!(all_window.end, 180);
        assert_eq!(
            serde_json::to_value(all_window.after[0].candle).unwrap()["tradeSession"],
            "overnight"
        );
        assert_eq!(cache.read_window(&regular, 120, 3, 3).unwrap().end, 120);
        assert!(cache.last_sync(&regular).unwrap().is_none());
        assert!(cache.read(&all, 10).unwrap().is_empty());
        cache.save(&all, &[overnight]).unwrap();
        assert_eq!(
            cache.read(&all, 10).unwrap()[0].candle.trade_session,
            CandleTradeSession::Overnight
        );
        assert_eq!(
            cache.read(&regular, 10).unwrap()[0].candle.trade_session,
            CandleTradeSession::Regular
        );
    }

    #[test]
    fn overnight_daily_bar_waits_for_exchange_date() {
        let key = MarketKey::parse("AAPL.US", "1D").unwrap();
        let source = time::macros::datetime!(2026-12-08 05:00 UTC).unix_timestamp();
        assert!(!key.past_period_end(source, time::macros::datetime!(2026-12-09 04:00 UTC)));
        assert!(key.past_period_end(source, time::macros::datetime!(2026-12-09 05:00 UTC)));
    }

    #[test]
    fn comparison_keeps_confirmed_history_after_a_partial_sync_failure() {
        let row = |time| StoredCandle {
            candle: Candle {
                time,
                open: 5.0,
                high: 5.0,
                low: 5.0,
                close: 5.0,
                volume: 0,
                trade_session: CandleTradeSession::Regular,
            },
            source_time: time,
        };
        let original = [row(100), row(200)];
        let snapshot = comparison_snapshot(
            vec![row(200), row(300)],
            &original,
            Err("行情连接暂时中断".into()),
        )
        .unwrap();

        assert_eq!(snapshot.cached, 2);
        assert_eq!(snapshot.fetched, 1);
        assert_eq!(snapshot.candles.len(), 2);
        assert_eq!(snapshot.candles[1].time, 300);
        assert_eq!(snapshot.warning.as_deref(), Some("行情连接暂时中断"));
        assert!(!snapshot.subscribed);
        assert!(snapshot.current.is_none());
        assert!(comparison_snapshot(Vec::new(), &[], Err("行情连接暂时中断".into())).is_err());
    }

    #[tokio::test]
    #[ignore = "uses the locally authorized Longbridge SDK account and network"]
    async fn live_longbridge_history_cache_and_subscription() {
        let config = cached_config(&env::temp_dir(), MarketRegion::Global).await.unwrap();
        let (quotes, _receiver) = QuoteContext::new(Arc::new(config.quote));
        let database = env::temp_dir().join(format!(
            "trading-longbridge-live-{}.sqlite3",
            std::process::id()
        ));
        let key = MarketKey::parse("AAPL.US", "1D").unwrap();
        {
            let mut cache = Cache::open(&database).unwrap();
            let (fetched, _, _) = fill_missing(&cache.read(&key, 8).unwrap(), &chart_history::ChartHistory::new(quotes.clone()), &mut cache, &key, 8).await.unwrap();
            let saved = cache.read(&key, 8).unwrap();
            assert_eq!(saved.len(), 8);
            assert!(fetched >= saved.len());
            assert!(saved
                .windows(2)
                .all(|pair| pair[0].source_time < pair[1].source_time));
            assert_eq!(
                fill_missing(&cache.read(&key, 8).unwrap(), &chart_history::ChartHistory::new(quotes.clone()), &mut cache, &key, 8).await.unwrap().0,
                0
            );
            cache.mark_sync(&key, 0, 8).unwrap();
            assert_eq!(
                fill_missing(&cache.read(&key, 8).unwrap(), &chart_history::ChartHistory::new(quotes.clone()), &mut cache, &key, 8).await.unwrap().0,
                0
            );
            let subscribed = timeout(
                SUBSCRIPTION_TIMEOUT,
                quotes.subscribe_candlesticks(&key.symbol, key.period.sdk, TradeSessions::Intraday),
            )
            .await
            .unwrap()
            .unwrap();
            assert!(!subscribed.is_empty());
            quotes
                .unsubscribe_candlesticks(&key.symbol, key.period.sdk)
                .await
                .unwrap();
            println!("AAPL.US native history {fetched} SQLite rows, no duplicate download on immediate or forward refresh, subscription snapshot {} rows", subscribed.len());
        }
        fs::remove_file(database).unwrap();
    }

    #[tokio::test]
    #[ignore = "uses the locally authorized Longbridge SDK account and network"]
    async fn live_longbridge_us_sessions() {
        let config = cached_config(&env::temp_dir(), MarketRegion::Global).await.unwrap();
        let (quotes, _receiver) = QuoteContext::new(Arc::new(config.quote));
        let full = MarketKey::parse_chart("AAPL.US", "5m", ChartTradeSessions::All).unwrap();
        let bars = history(&quotes, &full, false, None, 720).await.unwrap();
        for expected in [
            CandleTradeSession::Overnight,
            CandleTradeSession::Pre,
            CandleTradeSession::Regular,
            CandleTradeSession::Post,
        ] {
            let count = bars
                .iter()
                .filter(|bar| bar.candle.trade_session == expected)
                .count();
            assert!(count > 0, "missing {expected:?}");
            println!("AAPL.US 5m {expected:?}: {count} bars");
        }

        let regular = MarketKey::parse("AAPL.US", "5m").unwrap();
        let regular_bars = history(&quotes, &regular, false, None, 100).await.unwrap();
        assert!(!regular_bars.is_empty());
        assert!(regular_bars
            .iter()
            .all(|bar| bar.candle.trade_session == CandleTradeSession::Regular));

        let initial = timeout(
            SUBSCRIPTION_TIMEOUT,
            quotes.subscribe_candlesticks(&full.symbol, full.period.sdk, full.trade_sessions.sdk()),
        )
        .await
        .unwrap()
        .map_err(market_error)
        .unwrap();
        assert!(!initial.is_empty());
        println!("AAPL.US 5m subscription snapshot: {} bars", initial.len());
    }
}
