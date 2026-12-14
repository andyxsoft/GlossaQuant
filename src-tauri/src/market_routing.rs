//! Only anonymous HTTPS probes race. The SDK owns the single authenticated stream.
use super::*;
use crate::market_region::RouteMode;
use tauri::Manager;
use tokio::sync::OnceCell;

const PROBE_LIMIT: Duration = Duration::from_secs(3);
const NEAR_TIE_MS: u64 = 80;
const COOLDOWN: Duration = Duration::from_secs(90);
const CHECK_INTERVAL: Duration = Duration::from_secs(10);
pub(super) const HISTORY_FAILURE: &str = "长桥历史行情连接超时";
pub(super) const SOCKET_FAILURE: &str = "长桥行情连接超时或中断。";

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Environment {
    // Coarse hints only. No IP lookup, exact time zone, or language list.
    region: Option<MarketRegion>,
    language: Option<MarketRegion>,
    online: Option<bool>,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Probe {
    api_ms: Option<u64>,
    quote_ms: Option<u64>,
}

impl Probe {
    fn latency(self) -> Option<u64> {
        Some(self.api_ms?.max(self.quote_ms?))
    }
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Measurements {
    global: Option<Probe>,
    mainland: Option<Probe>,
}

impl Measurements {
    fn get(self, region: MarketRegion) -> Option<u64> {
        match region {
            MarketRegion::Global => self.global,
            MarketRegion::Mainland => self.mainland,
        }
        .and_then(Probe::latency)
    }

    fn recommend(self, environment: Environment) -> (Option<MarketRegion>, &'static str) {
        use MarketRegion::*;
        match (self.get(Global), self.get(Mainland)) {
            (None, None) => (None, "unavailable"),
            (Some(_), None) => (Some(Global), "available"),
            (None, Some(_)) => (Some(Mainland), "available"),
            (Some(g), Some(m)) if g.abs_diff(m) <= NEAR_TIE_MS && environment.region.is_some() => {
                (environment.region, "region")
            }
            (Some(g), Some(m))
                if g.abs_diff(m) <= NEAR_TIE_MS && environment.language.is_some() =>
            {
                (environment.language, "language")
            }
            (Some(g), Some(m)) => (Some(if m < g { Mainland } else { Global }), "latency"),
        }
    }
}

fn alternate(region: MarketRegion) -> MarketRegion {
    match region {
        MarketRegion::Global => MarketRegion::Mainland,
        MarketRegion::Mainland => MarketRegion::Global,
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum Fault {
    Handshake,
    Stream,
    History,
    Probe,
}

#[derive(Default)]
struct Status {
    active: MarketRegion,
    environment: Environment,
    measurements: Measurements,
    measured: Option<Instant>,
    reevaluate: bool,
    faster_rounds: u8,
    last_push: Option<Instant>,
    last_switch: Option<Instant>,
    failures: u32,
    last_fault: Option<(Instant, MarketRegion, Fault)>,
    recovering: bool,
    checked: Option<Instant>,
    repaired: usize,
    last_repair: Option<Instant>,
    checked_sources: usize,
    pending: usize,
}

impl Status {
    fn record(&mut self, measurements: Measurements) {
        self.measurements = measurements;
        self.measured = Some(Instant::now());
        if !self.reevaluate {
            return;
        }
        // After an explicit network change, prefer a stable stream unless
        // two independent samples show a substantial improvement.
        let current = measurements.get(self.active);
        let other = measurements.get(alternate(self.active));
        if matches!((current, other), (Some(a), Some(b)) if a >= b * 2 && a >= b + 250) {
            self.faster_rounds = self.faster_rounds.saturating_add(1);
        } else {
            self.reevaluate = false;
            self.faster_rounds = 0;
        }
    }

    fn recommendation(&self) -> (Option<MarketRegion>, &'static str) {
        let other = alternate(self.active);
        if self.failures >= 2 && self.measurements.get(other).is_some() {
            (Some(other), "failure")
        } else {
            self.measurements.recommend(self.environment)
        }
    }

    fn failover(&mut self, mode: RouteMode, failed: bool) -> Option<MarketRegion> {
        self.failures = if failed {
            self.failures.saturating_add(1)
        } else {
            0
        };
        let other = alternate(self.active);
        (mode == RouteMode::Auto
            && (self.failures >= 2 || self.faster_rounds >= 2)
            && self.measurements.get(other).is_some()
            && self.last_switch.is_none_or(|at| at.elapsed() >= COOLDOWN))
        .then_some(other)
    }
}

#[derive(Clone)]
pub(crate) struct Routes {
    pub(super) mode: RouteMode,
    custom: bool,
    status: Arc<StdMutex<Status>>,
    initialized: Arc<OnceCell<()>>,
    monitoring: Arc<AtomicBool>,
    probing: Arc<Mutex<()>>,
    wake: Arc<Notify>,
    repair: Arc<AtomicBool>,
}

impl Default for Routes {
    fn default() -> Self {
        Self::new(RouteMode::Auto)
    }
}

impl Routes {
    pub(super) fn new(mode: RouteMode) -> Self {
        let custom = ["LONGPORT", "LONGBRIDGE"].iter().any(|prefix| {
            ["HTTP_URL", "QUOTE_WS_URL", "QUOTE_TRANSPORT"]
                .iter()
                .any(|suffix| env::var_os(format!("{prefix}_{suffix}")).is_some())
        });
        Self {
            mode,
            custom,
            status: Arc::new(StdMutex::new(Status {
                active: mode.initial(),
                ..Status::default()
            })),
            initialized: Arc::default(),
            monitoring: Arc::default(),
            probing: Arc::default(),
            wake: Arc::default(),
            repair: Arc::default(),
        }
    }

    fn status(&self) -> std::sync::MutexGuard<'_, Status> {
        self.status.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn active(&self) -> MarketRegion {
        self.status().active
    }

    pub(super) fn set_environment(&self, environment: Option<Environment>) {
        if let Some(hints) = environment {
            self.status().environment = hints;
        }
    }

    pub(super) fn received(&self) {
        self.status().last_push = Some(Instant::now());
    }

    pub(super) fn monitor(&self, app: &AppHandle) {
        if !self.custom && !self.monitoring.swap(true, Ordering::AcqRel) {
            async_runtime::spawn(monitor(app.clone()));
        }
    }

    pub(super) async fn start(&self) {
        if self.custom {
            return;
        }
        self.initialized
            .get_or_init(|| async {
                let routes = self.clone();
                let (send, ready) = oneshot::channel();
                async_runtime::spawn(async move {
                    routes.probe(Some(send)).await;
                });
                if self.mode == RouteMode::Auto {
                    // A slow backup must not hold up a working primary.
                    let _ = ready.await;
                    let mut status = self.status();
                    if let (Some(best), _) = status.measurements.recommend(status.environment) {
                        status.active = best;
                    }
                }
            })
            .await;
    }

    async fn probe(&self, mut ready: Option<oneshot::Sender<()>>) {
        if self.custom {
            return;
        }
        let _lock = self.probing.lock().await;
        if self
            .status()
            .measured
            .is_some_and(|at| at.elapsed() < Duration::from_secs(4))
        {
            return;
        }
        let Ok(client) = reqwest::Client::builder()
            .timeout(PROBE_LIMIT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
        else {
            return;
        };
        let mut measured = Measurements::default();
        let mut global = std::pin::pin!(probe_region(&client, MarketRegion::Global));
        let mut mainland = std::pin::pin!(probe_region(&client, MarketRegion::Mainland));
        tokio::select! {
            p = &mut global => measured.global = Some(p),
            p = &mut mainland => measured.mainland = Some(p),
        }
        let has_global = measured.global.is_some();
        let remaining = async move {
            if has_global {
                mainland.await
            } else {
                global.await
            }
        };
        tokio::pin!(remaining);
        let second = if ready.is_some() && measured.recommend(Environment::default()).0.is_some() {
            match timeout(Duration::from_millis(NEAR_TIE_MS), &mut remaining).await {
                Ok(p) => p,
                Err(_) => {
                    self.status().measurements = measured;
                    drop(ready.take());
                    remaining.await
                }
            }
        } else {
            remaining.await
        };
        if measured.global.is_some() {
            measured.mainland = Some(second);
        } else {
            measured.global = Some(second);
        }
        self.status().record(measured);
    }
}

async fn probe_region(client: &reqwest::Client, region: MarketRegion) -> Probe {
    async fn elapsed(client: &reqwest::Client, url: &str) -> Option<u64> {
        let start = Instant::now();
        timeout(PROBE_LIMIT, async {
            for attempt in 0..2 {
                match client.get(url).send().await {
                    // The two bare roots normally return 404 (API) and 400 (no WS upgrade).
                    Ok(response)
                        if matches!(response.status().as_u16(), 200 | 400 | 404 | 405 | 426) =>
                    {
                        return Some(start.elapsed().as_millis() as u64)
                    }
                    Ok(response) if !response.status().is_server_error() => break,
                    _ if attempt == 0 => tokio::time::sleep(Duration::from_millis(80)).await,
                    _ => break,
                }
            }
            None
        })
        .await
        .ok()
        .flatten()
    }
    let gateway = region
        .quote_url()
        .trim_end_matches("/v2")
        .replace("wss://", "https://");
    let (api_ms, quote_ms) =
        tokio::join!(elapsed(client, region.api_url()), elapsed(client, &gateway));
    Probe { api_ms, quote_ms }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Health {
    mode: RouteMode,
    active: MarketRegion,
    custom: bool,
    environment: Environment,
    measurements: Measurements,
    recommended: Option<MarketRegion>,
    reason: &'static str,
    probe_age: Option<u64>,
    push_age: Option<u64>,
    switch_age: Option<u64>,
    failures: u32,
    last_fault: Option<(u64, MarketRegion, Fault)>,
    recovering: bool,
    check_age: Option<u64>,
    repair_age: Option<u64>,
    checked_sources: usize,
    repaired: usize,
    pending: usize,
}

#[tauri::command]
pub(crate) async fn market_health(
    state: State<'_, MarketState>,
    environment: Option<Environment>,
    refresh: Option<bool>,
    recover: Option<bool>,
) -> Result<Health, String> {
    let routes = &state.routes;
    routes.set_environment(environment);
    if refresh == Some(true) {
        if routes.mode == RouteMode::Auto && recover == Some(true) && !routes.custom {
            routes.status().reevaluate = true;
        }
        routes.probe(None).await;
    }
    if recover == Some(true) {
        routes.repair.store(true, Ordering::Release);
        routes.wake.notify_one();
    }
    let s = routes.status();
    let (recommended, reason) = s.recommendation();
    let age = |at: Instant| at.elapsed().as_secs();
    Ok(Health {
        mode: routes.mode,
        active: s.active,
        custom: routes.custom,
        environment: s.environment,
        measurements: s.measurements,
        recommended,
        reason,
        probe_age: s.measured.map(age),
        push_age: s.last_push.map(age),
        switch_age: s.last_switch.map(age),
        failures: s.failures,
        last_fault: s
            .last_fault
            .map(|(at, route, cause)| (age(at), route, cause)),
        recovering: s.recovering,
        check_age: s.checked.map(age),
        repair_age: s.last_repair.map(age),
        checked_sources: s.checked_sources,
        repaired: s.repaired,
        pending: s.pending,
    })
}

pub(super) fn network_error(error: &longbridge::Error) -> bool {
    use longbridge::wsclient::WsClientError::*;
    transient_history_error(error)
        || matches!(
            error,
            longbridge::Error::WsClient(
                ConnectTimeout
                    | RequestTimeout
                    | ClientClosed
                    | ConnectionClosed { .. }
                    | Websocket(_)
            )
        )
}

// One worker per native service. Never count simultaneous chart/watchlist
// errors or browser refreshes as multiple independent failures.
async fn monitor(app: AppHandle) {
    let state = app.state::<MarketState>();
    let routes = &state.routes;
    let mut last_round = None::<Instant>;
    let mut last_audit = None::<Instant>;
    let mut last_keys = Vec::new();
    let audit_slot = Arc::new(Mutex::new(()));
    loop {
        tokio::select! {
            _ = tokio::time::sleep(CHECK_INTERVAL) => {}
            _ = routes.wake.notified() => {}
        }
        if let Some(at) = last_round {
            tokio::time::sleep(Duration::from_secs(5).saturating_sub(at.elapsed())).await;
        }
        last_round = Some(Instant::now());
        let (keys, binding, open, quotes, history) = {
            let requests = state.chart_requests.lock().await;
            let keys = {
                let guard = state.session().await;
                let feeds = guard
                    .as_ref()
                    .map(|s| s.candle_feeds.clone())
                    .unwrap_or_default();
                requests.sources(&feeds)
            };
            if keys.is_empty() && !state.quote_watch.wants_quotes() {
                let mut s = routes.status();
                s.failures = 0;
                s.recovering = false;
                last_audit = None;
                continue;
            }
            let Ok(guard) = market_session(&app, &state).await else {
                continue;
            };
            let session = guard.as_ref().expect("session initialized");
            if session.candle_feeds.take_history_check() {
                routes.repair.store(true, Ordering::Release);
            }
            (
                keys,
                session.quote_subscriptions.clone(),
                session.push_is_open.clone(),
                session.quotes.clone(),
                session.chart_history.clone(),
            )
        };
        // The SDK caches quote_level. The subscription list is a local core
        // command that stalls while the SDK is in its reconnect loop.
        let connected = binding.connected();
        let (transport_failed, available) = if connected {
            let ok = matches!(
                timeout(Duration::from_secs(4), quotes.subscriptions()).await,
                Ok(Ok(_))
            );
            (!ok, ok)
        } else {
            let result = binding.connect().await;
            (
                result.as_ref().err().is_some_and(|e| e == SOCKET_FAILURE),
                result.is_ok(),
            )
        };
        drop(quotes);
        drop(binding);
        let history_failed = history.take_network_failure();
        if transport_failed || history_failed {
            routes.repair.store(true, Ordering::Release);
        }
        let needs_probe = {
            let s = routes.status();
            transport_failed
                || history_failed
                || s.failures > 0
                || s.reevaluate
                || s.measured.is_none_or(|at| at.elapsed() >= COOLDOWN)
                || s.measurements.get(s.active).is_none()
        };
        if needs_probe {
            routes.probe(None).await;
        }
        if !open.load(Ordering::Relaxed) {
            routes.repair.store(true, Ordering::Release);
            continue;
        }
        let (switch, recover) = {
            let mut s = routes.status();
            let fault = if transport_failed {
                Some(if connected {
                    Fault::Stream
                } else {
                    Fault::Handshake
                })
            } else if history_failed {
                Some(Fault::History)
            } else if s.measured.is_some() && s.measurements.get(s.active).is_none() {
                Some(Fault::Probe)
            } else {
                None
            };
            if let Some(cause) = fault {
                s.last_fault = Some((Instant::now(), s.active, cause));
            }
            let switch = s.failover(routes.mode, fault.is_some());
            let recover = s.recovering || !connected;
            s.recovering = !available || switch.is_some();
            (switch, recover)
        };
        if (!available || switch.is_some()) && !recover {
            let _ = app.emit("market-stream-interrupted", ());
        }
        if let Some(next) = switch {
            drop(history);
            let _requests = state.chart_requests.lock().await;
            let mut session = state.session.lock().await;
            if !session
                .as_ref()
                .is_some_and(|s| Arc::ptr_eq(&open, &s.push_is_open))
            {
                continue;
            }
            session.take();
            state.exchange_status.invalidate();
            state.news.invalidate();
            let mut s = routes.status();
            s.active = next;
            s.last_push = None;
            s.last_switch = Some(Instant::now());
            s.reevaluate = false;
            s.faster_rounds = 0;
            s.failures = 0;
            routes.repair.store(true, Ordering::Release);
            routes.wake.notify_one();
            continue;
        }
        if !available {
            continue;
        }
        if recover {
            let requests = state.chart_requests.lock().await;
            let guard = state.session().await;
            let Some(session) = guard
                .as_ref()
                .filter(|s| Arc::ptr_eq(&open, &s.push_is_open))
            else {
                continue;
            };
            secondary::apply_scope(session, &requests).await;
            live_quotes::restore_quote_watch(
                &app,
                state.quote_watch.clone(),
                session.quote_subscriptions.clone(),
            );
        }
        let requested = routes.repair.swap(false, Ordering::AcqRel);
        let due = keys != last_keys
            || last_audit.is_none_or(|at| at.elapsed() >= Duration::from_secs(300));
        if !(requested || recover || due) {
            continue;
        }
        if recover {
            let _ = app.emit("market-stream-recovered", ());
        }
        let Ok(slot) = audit_slot.clone().try_lock_owned() else {
            routes.repair.store(true, Ordering::Release);
            continue;
        };
        last_audit = Some(Instant::now());
        last_keys = keys.clone();
        // Keep checking the socket even if several historical requests time out.
        let app = app.clone();
        let routes = routes.clone();
        async_runtime::spawn(async move {
            let _slot = slot;
            audit(&app, &routes, keys, open, history).await;
        });
    }
}

async fn audit(
    app: &AppHandle,
    routes: &Routes,
    keys: Vec<MarketKey>,
    open: Arc<AtomicBool>,
    history: chart_history::ChartHistory,
) {
    let Ok(directory) = data_directory(app) else {
        return;
    };
    let path = directory.join("market.sqlite3");
    let mut added = 0;
    let mut failed = 0;
    routes.status().pending = keys.len();
    for key in &keys {
        if !open.load(Ordering::Relaxed) {
            break;
        }
        let rows = history.rows_from_offset(key, false, None, MAX_LIMIT).await;
        if !open.load(Ordering::Relaxed) {
            break;
        }
        let path = path.clone();
        let key = key.clone();
        let result = async_runtime::spawn_blocking(move || {
            repair_rows(&path, &key, rows?, OffsetDateTime::now_utc())
        })
        .await;
        match result {
            Ok(Ok(count)) => added += count,
            _ => failed += 1,
        }
    }
    if !open.load(Ordering::Relaxed) {
        routes.repair.store(true, Ordering::Release);
        return;
    }
    {
        let mut s = routes.status();
        s.pending = failed;
        s.checked_sources = keys.len() - failed;
        s.checked = (s.checked_sources > 0).then(Instant::now);
        if added > 0 {
            s.repaired = added;
            s.last_repair = Some(Instant::now());
        }
    }
    if failed > 0 {
        routes.repair.store(true, Ordering::Release);
    }
    if added > 0 {
        let _ = app.emit("market-stream-recovered", ());
    }
}

// Only provider timestamps establish that a bar exists. Cache::save uses
// INSERT OR IGNORE in a transaction and promotes any archive-only rows.
fn repair_rows(
    path: &Path,
    key: &MarketKey,
    mut rows: Vec<StoredCandle>,
    now: OffsetDateTime,
) -> Result<usize, String> {
    if rows.is_empty() {
        return Err("没有可核对的长桥历史行情".into());
    }
    let mut cache = Cache::open(path)?;
    let local = cache.read(key, MAX_LIMIT)?;
    if let Some(first) = local.first() {
        rows.retain(|row| row.candle.time >= first.candle.time);
    }
    if rows
        .last()
        .is_some_and(|row| !key.past_period_end(row.source_time, now))
    {
        rows.pop();
    }
    if rows.is_empty() {
        return Err("长桥行情尚未覆盖本地时间范围".into());
    }
    rows.retain(|row| {
        local
            .binary_search_by_key(&row.candle.time, |bar| bar.candle.time)
            .is_err()
    });
    if rows.is_empty() {
        return Ok(0);
    }
    cache.save(key, &rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use MarketRegion::{Global, Mainland};

    fn measurements(global: Option<u64>, mainland: Option<u64>) -> Measurements {
        let p = |ms| {
            Some(Probe {
                api_ms: Some(20),
                quote_ms: ms,
            })
        };
        Measurements {
            global: p(global),
            mainland: p(mainland),
        }
    }

    #[test]
    fn network_precedes_region_then_language_and_an_unreachable_gateway_is_never_picked() {
        let mut hints = Environment {
            region: Some(Mainland),
            language: Some(Global),
            online: Some(true),
        };
        assert_eq!(
            measurements(Some(90), Some(500)).recommend(hints),
            (Some(Global), "latency")
        );
        assert_eq!(
            measurements(Some(100), Some(145)).recommend(hints),
            (Some(Mainland), "region")
        );
        assert_eq!(
            measurements(Some(100), None).recommend(hints),
            (Some(Global), "available")
        );
        assert_eq!(
            measurements(None, None).recommend(hints),
            (None, "unavailable")
        );
        hints.region = None;
        assert_eq!(
            measurements(Some(100), Some(85)).recommend(hints),
            (Some(Global), "language")
        );
        let mut slow_api = measurements(Some(100), Some(85));
        slow_api.global.as_mut().unwrap().api_ms = Some(900);
        assert_eq!(slow_api.recommend(hints).0, Some(Mainland));
    }

    #[test]
    fn failover_requires_consecutive_rounds_reachable_backup_auto_mode_and_cooldown() {
        let mut s = Status {
            measurements: measurements(None, Some(130)),
            ..Default::default()
        };
        for failed in [true, false, true] {
            assert_eq!(s.failover(RouteMode::Auto, failed), None);
        }
        assert_eq!(s.failover(RouteMode::Global, true), None);
        s.measurements = measurements(Some(80), Some(340));
        assert_eq!(s.recommendation(), (Some(Mainland), "failure"));
        assert_eq!(s.failover(RouteMode::Auto, true), Some(Mainland));
        s.last_switch = Some(Instant::now());
        s.active = Mainland;
        s.measurements = measurements(Some(150), None);
        assert_eq!(s.failover(RouteMode::Auto, true), None);
        s.last_switch = Some(Instant::now() - COOLDOWN);
        assert_eq!(s.failover(RouteMode::Auto, true), Some(Global));
        s.measurements = measurements(None, None);
        assert_eq!(s.failover(RouteMode::Auto, true), None);
    }

    #[test]
    fn network_change_requires_two_fresh_large_improvements() {
        let mut s = Status::default();
        let faster = measurements(Some(720), Some(160));
        s.record(faster);
        s.record(faster);
        assert_eq!(s.failover(RouteMode::Auto, false), None);
        s.reevaluate = true;
        s.record(faster);
        assert_eq!(s.failover(RouteMode::Auto, false), None);
        s.record(faster);
        assert_eq!(s.failover(RouteMode::Global, false), None);
        assert_eq!(s.failover(RouteMode::Auto, false), Some(Mainland));
        s.record(measurements(Some(210), Some(170)));
        assert_eq!(s.failover(RouteMode::Auto, false), None);
    }

    #[test]
    fn permissions_throttling_and_auth_are_not_routing_failures() {
        for error in [
            HttpClientError::InvalidAccessToken,
            HttpClientError::OpenApi {
                code: 429002,
                message: String::new(),
                trace_id: String::new(),
            },
            HttpClientError::OpenApi {
                code: 301604,
                message: String::new(),
                trace_id: String::new(),
            },
        ] {
            assert!(!network_error(&error.into()));
        }
        assert!(network_error(&HttpClientError::RequestTimeout.into()));
        assert!(network_error(
            &longbridge::wsclient::WsClientError::ConnectTimeout.into()
        ));
    }

    #[tokio::test]
    async fn exclusive_slot_waits_for_real_sdk_receiver_eof_even_after_owner_drops() {
        let slot = Arc::new(Mutex::new(()));
        let config = Config::from_apikey("fixture", "fixture", "fixture")
            .quote_ws_url("ws://127.0.0.1:1")
            .http_url("http://127.0.0.1:1");
        let (quotes, receiver) = QuoteContext::new(Arc::new(config));
        let in_flight = quotes.clone();
        let guard = slot.clone().lock_owned().await;
        let task = tokio::spawn(await_socket_shutdown(receiver, guard));
        drop(quotes);
        tokio::task::yield_now().await;
        assert!(slot.try_lock().is_err());
        drop(in_flight);
        timeout(Duration::from_secs(2), task)
            .await
            .unwrap()
            .unwrap();
        assert!(slot.try_lock().is_ok());
    }

    #[test]
    fn repair_fills_internal_gaps_without_overwriting_pushes_or_inventing_session_bars() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("market.sqlite3");
        let key = MarketKey::parse("700.HK", "1m").unwrap();
        let now = OffsetDateTime::now_utc();
        let row = |minutes: i64, close| {
            let time = now.unix_timestamp() - minutes * 60;
            StoredCandle {
                source_time: time,
                candle: Candle {
                    time,
                    open: close,
                    high: close,
                    low: close,
                    close,
                    volume: 2,
                    trade_session: CandleTradeSession::Regular,
                },
            }
        };
        let mut cache = Cache::open(&path).unwrap();
        cache.save(&key, &[row(90, 2.), row(28, 8.)]).unwrap();
        let incoming = || {
            vec![
                row(100, 1.),
                row(90, 3.),
                row(89, 4.),
                row(28, 5.),
                row(0, 6.),
            ]
        };
        assert!(repair_rows(&path, &key, vec![], now).is_err());
        assert_eq!(repair_rows(&path, &key, incoming(), now).unwrap(), 1);
        assert_eq!(repair_rows(&path, &key, incoming(), now).unwrap(), 0);
        let bars = cache.read(&key, 1000).unwrap();
        assert_eq!(
            bars.iter().map(|bar| bar.candle.close).collect::<Vec<_>>(),
            [2., 4., 8.]
        );
    }
}
