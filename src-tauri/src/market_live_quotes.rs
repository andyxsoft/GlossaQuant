use std::{
    collections::{BTreeMap, BTreeSet, HashMap, VecDeque},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, PoisonError, RwLock,
    },
    time::{Duration, Instant},
};

use longbridge::quote::{PushQuote, QuoteContext, SubFlags};
use serde::Serialize;
use tauri::{async_runtime, AppHandle, Emitter, State};
use tokio::{sync::Mutex, time::timeout};

use super::{
    market_session,
    symbols::{market_symbol, positive_quote_value, reported_quote_volume, MAX_QUOTE_SYMBOLS},
    CandleTradeSession, MarketState, SUBSCRIPTION_TIMEOUT,
};

const SUBSCRIPTION_RETRY: Duration = Duration::from_secs(45);
const SPLIT_BUDGET: usize = 8;

#[derive(Clone, Default)]
struct RequestedQuotes {
    generation: u64,
    symbols: BTreeSet<String>,
    unavailable: BTreeSet<String>,
}

#[derive(Default)]
pub(super) struct QuoteWatch {
    requested: RwLock<QuoteDemand>,
    sequence: AtomicU64,
}

#[derive(Default)]
struct QuoteDemand {
    desktop: BTreeSet<String>,
    browsers: BTreeMap<String, BTreeSet<String>>,
    combined: RequestedQuotes,
}

impl QuoteWatch {
    fn requested(&self) -> RequestedQuotes {
        self.requested
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .combined
            .clone()
    }

    pub(super) fn replace(&self, owner: Option<&str>, symbols: Vec<String>) {
        let symbols: BTreeSet<_> = symbols
            .iter()
            .filter_map(|symbol| market_symbol(symbol).ok())
            .collect();
        let mut demand = self
            .requested
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        match owner {
            Some(owner) if symbols.is_empty() => {
                demand.browsers.remove(owner);
            }
            Some(owner) => {
                demand.browsers.insert(owner.to_owned(), symbols);
            }
            None => demand.desktop = symbols,
        }
        let all: BTreeSet<_> = demand
            .desktop
            .iter()
            .chain(demand.browsers.values().flatten())
            .cloned()
            .collect();
        let mut desired = BTreeSet::new();
        // Keep already-requested symbols first when all views together reach the cap.
        for symbol in demand
            .combined
            .symbols
            .iter()
            .filter(|symbol| all.contains(*symbol))
            .chain(
                all.iter()
                    .filter(|symbol| !demand.combined.symbols.contains(*symbol)),
            )
            .filter(|symbol| !symbol.ends_with(".SG"))
            .take(MAX_QUOTE_SYMBOLS)
        {
            desired.insert(symbol.clone());
        }
        let unavailable = all.difference(&desired).cloned().collect();
        let requested = &mut demand.combined;
        if requested.symbols != desired || requested.unavailable != unavailable {
            requested.generation = requested.generation.wrapping_add(1);
            requested.symbols = desired;
            requested.unavailable = unavailable;
        }
    }

    pub(super) fn wants_quotes(&self) -> bool {
        !self
            .requested
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .combined
            .symbols
            .is_empty()
    }
}

#[derive(Default)]
pub(super) struct QuoteSubscriptions {
    subscribed: BTreeSet<String>,
    attempted: BTreeSet<String>,
    retry: BTreeMap<String, Instant>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketQuoteSubscription {
    generation: u64,
    subscribed: Vec<String>,
    unavailable: Vec<String>,
}

impl QuoteSubscriptions {
    fn status(&self, requested: &RequestedQuotes) -> MarketQuoteSubscription {
        MarketQuoteSubscription {
            generation: requested.generation,
            subscribed: self
                .subscribed
                .intersection(&requested.symbols)
                .cloned()
                .collect(),
            unavailable: requested
                .symbols
                .difference(&self.subscribed)
                .chain(requested.unavailable.iter())
                .cloned()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect(),
        }
    }

    pub(super) fn has_quote(&self, symbol: &str) -> bool {
        self.attempted.contains(symbol)
    }

    async fn reconcile(
        &mut self,
        quotes: &QuoteContext,
        requested: &BTreeSet<String>,
        open: &AtomicBool,
    ) {
        let now = Instant::now();
        let removed = self
            .attempted
            .difference(requested)
            .cloned()
            .collect::<Vec<_>>();
        self.subscribed.retain(|symbol| requested.contains(symbol));
        self.retry
            .retain(|symbol, due| requested.contains(symbol) && *due > now);
        if !removed.is_empty()
            && open.load(Ordering::Relaxed)
            && matches!(
                timeout(
                    SUBSCRIPTION_TIMEOUT,
                    quotes.unsubscribe(&removed, SubFlags::QUOTE)
                )
                .await,
                Ok(Ok(()))
            )
        {
            for symbol in removed {
                self.attempted.remove(&symbol);
            }
        }

        // Longbridge accepts mixed markets in one subscription. Only split
        // by market if an invalid or unavailable symbol rejects the batch.
        let missing: Vec<_> = requested
            .difference(&self.subscribed)
            .filter(|symbol| !self.retry.contains_key(*symbol))
            .cloned()
            .collect();
        if missing.is_empty() {
            return;
        }
        let mut batches = VecDeque::from([missing]);
        let mut remaining_splits = SPLIT_BUDGET;
        while let Some(batch) = batches.pop_front() {
            if !open.load(Ordering::Relaxed) {
                break;
            }
            // A timed-out SDK command may finish on the connection afterwards.
            // Track it until an unsubscribe succeeds.
            self.attempted.extend(batch.iter().cloned());
            match timeout(
                SUBSCRIPTION_TIMEOUT,
                quotes.subscribe(&batch, SubFlags::QUOTE),
            )
            .await
            {
                Ok(Ok(())) => self.subscribed.extend(batch),
                Ok(Err(error))
                    if matches!(error.openapi_error_code(), Some(301600 | 301603 | 301604))
                        && batch.len() > 1
                        && remaining_splits > 0 =>
                {
                    remaining_splits -= 1;
                    batches.extend(split_rejected_batch(batch));
                }
                _ => {
                    let retry_at = Instant::now() + SUBSCRIPTION_RETRY;
                    self.retry
                        .extend(batch.into_iter().map(|symbol| (symbol, retry_at)));
                }
            }
        }
    }
}

fn split_rejected_batch(mut batch: Vec<String>) -> Vec<Vec<String>> {
    let mut markets = BTreeMap::new();
    for symbol in &batch {
        let market = symbol.rsplit_once('.').map_or("", |(_, market)| market);
        markets.entry(market).or_insert_with(Vec::new).push(symbol.clone());
    }
    if markets.len() > 1 {
        return markets.into_values().collect();
    }
    let second = batch.split_off(batch.len() / 2);
    vec![batch, second]
}

#[derive(Clone)]
pub(super) struct QuoteSubscriptionSession {
    pub(super) subscriptions: Arc<Mutex<QuoteSubscriptions>>,
    chart_priority: Arc<tokio::sync::RwLock<()>>,
    connected: Arc<tokio::sync::OnceCell<()>>,
    open: Arc<AtomicBool>,
    quotes: QuoteContext,
}

impl QuoteSubscriptionSession {
    pub(super) fn new(quotes: QuoteContext, open: Arc<AtomicBool>) -> Self {
        Self {
            subscriptions: Arc::default(),
            chart_priority: Arc::default(),
            connected: Arc::default(),
            open,
            quotes,
        }
    }

    // Multiple views may load simultaneously. The guard is released on
    // cancellation and errors too. User selections never wait for a writer.
    pub(super) fn prioritize_chart(&self) -> Option<tokio::sync::OwnedRwLockReadGuard<()>> {
        self.chart_priority.clone().try_read_owned().ok()
    }

    pub(super) fn connected(&self) -> bool {
        self.connected.get().is_some()
    }

    pub(super) async fn connect(&self) -> Result<(), String> {
        self.connected
            .get_or_try_init(|| super::ensure_quote_socket(&self.quotes))
            .await
            .copied()
    }

    async fn reconcile(&self, watch: &QuoteWatch) -> Option<MarketQuoteSubscription> {
        // Establish the shared socket immediately. Queue the batch behind
        // a pending chart without holding the implicit-feed cleanup lock.
        let connected = !watch.wants_quotes() || self.connect().await.is_ok();
        if connected && watch.wants_quotes() {
            let _ = timeout(Duration::from_secs(3), self.chart_priority.write()).await;
        }
        let mut subscriptions = self.subscriptions.lock().await;
        if !self.open.load(Ordering::Relaxed) {
            return None;
        }
        let requested = watch.requested();
        if requested.symbols.is_empty() || connected {
            subscriptions
                .reconcile(&self.quotes, &requested.symbols, &self.open)
                .await;
        }
        // Another window may have changed demand during the SDK call.
        self.open
            .load(Ordering::Relaxed)
            .then(|| subscriptions.status(&requested))
    }
}

pub(super) fn restore_quote_watch(
    app: &AppHandle,
    watch: Arc<QuoteWatch>,
    binding: QuoteSubscriptionSession,
) {
    if watch.wants_quotes() {
        let app = app.clone();
        async_runtime::spawn(async move {
            if let Some(status) = binding.reconcile(&watch).await {
                let _ = app.emit("market-quote-subscription", status);
            }
        });
    }
}

#[tauri::command]
pub async fn set_market_quote_symbols(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbols: Vec<String>,
    view: Option<String>,
) -> Result<MarketQuoteSubscription, String> {
    if symbols.len() > MAX_QUOTE_SYMBOLS {
        return Err(format!("一次最多订阅 {MAX_QUOTE_SYMBOLS} 个标的报价"));
    }
    {
        // Serialize demand changes with window removal. The subscription mutex
        // already serializes SDK updates and implicit candle-feed cleanup.
        let _requests = state.chart_requests.lock().await;
        state.quote_watch.replace(view.as_deref(), symbols);
    }
    reconcile_quote_watch(&app, &state).await
}

pub(super) async fn reconcile_quote_watch(
    app: &AppHandle,
    state: &MarketState,
) -> Result<MarketQuoteSubscription, String> {
    let binding = {
        let guard = if state.quote_watch.wants_quotes() {
            market_session(app, state).await?
        } else {
            state.session().await
        };
        guard
            .as_ref()
            .map(|session| session.quote_subscriptions.clone())
    };
    if let Some(binding) = binding {
        if let Some(status) = binding.reconcile(&state.quote_watch).await {
            let _ = app.emit("market-quote-subscription", &status);
            return Ok(status);
        }
        // A chart session switch won the race. Its new connection restores the
        // desired scope; this old connection no longer publishes live quotes.
    }
    Ok(QuoteSubscriptions::default().status(&state.quote_watch.requested()))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketQuotePush {
    symbol: String,
    session: CandleTradeSession,
    timestamp: i64,
    sequence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    last: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    open: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    high: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    low: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    volume: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turnover: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    trade_status: Option<i32>,
}

#[derive(Default)]
pub(super) struct QuotePushFilter {
    state: HashMap<String, SeenQuote>,
}

struct SeenQuote {
    timestamp: i64,
    session: CandleTradeSession,
    trusted_price: bool,
}

impl QuotePushFilter {
    fn select(
        &mut self,
        watch: &QuoteWatch,
        raw_symbol: &str,
        quote: &PushQuote,
    ) -> Option<MarketQuotePush> {
        let symbol = market_symbol(raw_symbol).ok()?;
        let timestamp = quote.timestamp.unix_timestamp();
        let session = CandleTradeSession::from(quote.trade_session);
        if timestamp <= 0 {
            return None;
        }

        let requested = watch
            .requested
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        if !requested.combined.symbols.contains(&symbol) {
            return None;
        }
        if self.state.len() > MAX_QUOTE_SYMBOLS * 2 {
            self.state
                .retain(|code, _| requested.combined.symbols.contains(code));
        }
        let seen = self.state.get(&symbol);
        if seen.is_some_and(|sample| timestamp < sample.timestamp) {
            return None;
        }

        // SDK 5.7 fills omitted values from one cache per symbol, regardless
        // of session. A US phase needs its own first trade before trusting a
        // carried price. Session-specific daily statistics come from the pull.
        let us_stock = symbol.ends_with(".US") && !symbol.starts_with('.');
        let same_phase_trade = seen.is_some_and(|sample| {
            sample.session == session
                && sample.trusted_price
                && timestamp - sample.timestamp < 30 * 60
        });
        let has_trade =
            quote.current_volume > 0 || quote.current_turnover > longbridge::Decimal::ZERO;
        let trustworthy_price =
            has_trade || same_phase_trade || (!us_stock && session == CandleTradeSession::Regular);
        let last = trustworthy_price
            .then(|| positive_quote_value(quote.last_done))
            .flatten();
        let phase_marker = seen.is_none_or(|sample| sample.session != session);
        self.state.insert(
            symbol.clone(),
            SeenQuote {
                timestamp,
                session,
                trusted_price: last.is_some(),
            },
        );
        let regular_stats = !us_stock && session == CandleTradeSession::Regular;
        let status = quote.trade_status as i32;
        if !phase_marker && last.is_none() && !regular_stats && status == 0 {
            return None;
        }
        let sequence = watch
            .sequence
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_add(1);
        Some(MarketQuotePush {
            symbol,
            session,
            timestamp,
            sequence: sequence.to_string(),
            last,
            open: regular_stats
                .then(|| positive_quote_value(quote.open))
                .flatten(),
            high: regular_stats
                .then(|| positive_quote_value(quote.high))
                .flatten(),
            low: regular_stats
                .then(|| positive_quote_value(quote.low))
                .flatten(),
            volume: regular_stats
                .then(|| reported_quote_volume(quote.volume))
                .flatten(),
            turnover: regular_stats
                .then(|| positive_quote_value(quote.turnover))
                .flatten(),
            // The SDK maps absent status to Normal (zero); the snapshot is
            // authoritative when clearing a non-normal status.
            trade_status: (status != 0).then_some(status),
        })
    }

    pub(super) fn emit(
        &mut self,
        app: &AppHandle,
        watch: &QuoteWatch,
        open: &AtomicBool,
        symbol: &str,
        quote: &PushQuote,
    ) {
        if let Some(push) = self.select(watch, symbol, quote) {
            if open.load(Ordering::Relaxed) {
                let _ = app.emit("market-quote", push);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use longbridge::{
        quote::{PushEventDetail, TradeSession},
        Decimal,
    };
    use time::OffsetDateTime;

    fn set(watch: &QuoteWatch, symbols: &[&str]) {
        watch.replace(None, symbols.iter().map(|symbol| (*symbol).to_owned()).collect());
    }

    fn quote(timestamp: i64, session: TradeSession, current_volume: i64) -> PushQuote {
        PushQuote {
            last_done: Decimal::new(2345, 1),
            open: Decimal::new(2350, 1),
            high: Decimal::new(2370, 1),
            low: Decimal::new(2300, 1),
            timestamp: OffsetDateTime::from_unix_timestamp(timestamp).unwrap(),
            volume: 1_000,
            turnover: Decimal::new(240000, 0),
            current_volume,
            trade_session: session,
            ..PushQuote::default()
        }
    }

    #[test]
    fn rejected_mixed_subscription_isolates_markets_before_individual_symbols() {
        let split = split_rejected_batch(vec!["700.HK".into(), "AAPL.US".into(), "NVDA.US".into()]);
        assert_eq!(split[0], ["700.HK"]);
        assert_eq!(split[1], ["AAPL.US", "NVDA.US"]);
        assert_eq!(split_rejected_batch(split[1].clone()), [["AAPL.US"], ["NVDA.US"]]);
    }

    #[test]
    fn desired_scope_normalizes_without_rebinding_identical_sets() {
        let watch = QuoteWatch::default();
        set(&watch, &["00700.hk", "700.HK", "AAPL.US", "D05.SG"]);
        let status = QuoteSubscriptions::default().status(&watch.requested());
        assert_eq!(status.generation, 1);
        assert!(status.subscribed.is_empty());
        assert_eq!(status.unavailable, ["700.HK", "AAPL.US", "D05.SG"]);
        set(&watch, &["AAPL.US", "700.HK", "D05.SG"]);
        assert_eq!(watch.requested().generation, 1);
        set(&watch, &["AAPL.US"]);
        assert_eq!(watch.requested().generation, 2);
    }

    #[test]
    fn quote_stream_does_not_carry_a_previous_us_phase_price_or_daily_metrics() {
        let watch = QuoteWatch::default();
        set(&watch, &["AAPL.US"]);
        let mut filter = QuotePushFilter::default();
        let pre = quote(100, TradeSession::Pre, 5);
        let received = filter.select(&watch, "AAPL.US", &pre).unwrap();
        assert_eq!(received.session, CandleTradeSession::Pre);
        assert_eq!(received.last, Some(234.5));
        assert_eq!(received.sequence, "1");
        assert!(received.volume.is_none() && received.open.is_none());

        let first_regular = quote(101, TradeSession::Intraday, 0);
        let received = filter.select(&watch, "AAPL.US", &first_regular).unwrap();
        assert_eq!(received.session, CandleTradeSession::Regular);
        assert!(received.last.is_none());
        assert!(filter.select(&watch, "AAPL.US", &first_regular).is_none());
        assert!(filter.select(&watch, "AAPL.US", &pre).is_none());
        let live = quote(101, TradeSession::Intraday, 10);
        assert_eq!(
            filter.select(&watch, "AAPL.US", &live).unwrap().last,
            Some(234.5)
        );
        set(&watch, &[]);
        assert!(filter.select(&watch, "AAPL.US", &live).is_none());
    }

    #[test]
    fn regular_hong_kong_quotes_include_reported_metrics_in_the_same_payload() {
        let watch = QuoteWatch::default();
        set(&watch, &["700.HK"]);
        let mut filter = QuotePushFilter::default();
        let received = filter
            .select(&watch, "00700.HK", &quote(100, TradeSession::Intraday, 0))
            .unwrap();
        assert_eq!(received.symbol, "700.HK");
        assert_eq!(received.open, Some(235.0));
        assert_eq!(received.last, Some(234.5));
        assert_eq!(received.volume, Some(1_000));
        assert!(received.trade_status.is_none());
    }

    #[tokio::test]
    #[ignore = "uses the locally authorized Longbridge SDK to subscribe to live quotes"]
    async fn live_longbridge_quote_scope() {
        let config = super::super::cached_config(&std::env::temp_dir(), Default::default())
            .await
            .unwrap();
        let (quotes, mut receiver) = QuoteContext::new(Arc::new(config.quote));
        let watch = QuoteWatch::default();
        set(&watch, &["AAPL.US", "700.HK"]);
        // Use the same connection and subscription deadlines as the app.
        // Report the full cold time as well as the individual SDK stages.
        let session = QuoteSubscriptionSession::new(quotes.clone(), Arc::new(AtomicBool::new(true)));
        let start = Instant::now();
        session.connect().await.unwrap();
        let handshake = start.elapsed();
        let result = session.reconcile(&watch).await.unwrap();
        println!("Quote handshake {handshake:?}, cold subscription {:?}", start.elapsed());
        assert_eq!(result.subscribed, ["700.HK", "AAPL.US"]);
        assert!(result.unavailable.is_empty());
        assert_eq!(
            quotes
                .subscriptions()
                .await
                .unwrap()
                .into_iter()
                .filter(|item| item.sub_types.contains(SubFlags::QUOTE))
                .count(),
            2
        );
        let mut filter = QuotePushFilter::default();
        let received = timeout(Duration::from_secs(15), async {
            while let Some(event) = receiver.recv().await {
                if let PushEventDetail::Quote(quote) = event.detail {
                    if let Some(push) = filter.select(&watch, &event.symbol, &quote) {
                        return Some(push);
                    }
                }
            }
            None
        })
        .await
        .expect("subscription should first push a quote snapshot")
        .expect("quote stream closed");
        assert!(["AAPL.US", "700.HK"].contains(&received.symbol.as_str()));
        assert!(received.timestamp > 0);
        println!(
            "Longbridge first quote push: {} {:?}, price present: {}",
            received.symbol,
            received.session,
            received.last.is_some()
        );

        set(&watch, &["AAPL.US"]);
        assert_eq!(session.reconcile(&watch).await.unwrap().subscribed, ["AAPL.US"]);
        assert!(!session.subscriptions.lock().await.attempted.contains("700.HK"));
        set(&watch, &[]);
        assert!(session.reconcile(&watch).await.unwrap().subscribed.is_empty());
        assert!(session.subscriptions.lock().await.attempted.is_empty());
        // The SDK also lists cached security records after unsubscription.
        assert!(quotes
            .subscriptions()
            .await
            .unwrap()
            .into_iter()
            .all(|item| item.sub_types.is_empty() && item.candlesticks.is_empty()));
    }
}
