use std::{
    collections::BTreeMap,
    sync::{Arc, PoisonError, RwLock},
    time::{Duration, Instant},
};

use longbridge::quote::{PushCandlestick, SubFlags};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use time::OffsetDateTime;
use tokio::{sync::oneshot, time::timeout};

use super::{
    market_error, market_session, Candle, ChartTradeSessions, MarketKey, MarketPeriod,
    MarketSession, MarketState, StoredCandle, SUBSCRIPTION_TIMEOUT,
};

const MAX_SECONDARY_CHARTS: usize = 8;
pub(super) const SCRIPT_ALERT_OWNER: &str = "script-alert-monitor";
// Allow four complete layouts and leave room for releases awaiting SDK confirmation.
const MAX_UNSETTLED_FEEDS: usize = 64;
const RETRY_DELAY: Duration = Duration::from_secs(3);

#[derive(Default)]
struct ChartView {
    primary: Option<MarketKey>,
    primary_revision: Option<u64>,
    primary_cancel: Option<oneshot::Sender<()>>,
    secondaries: Vec<MarketKey>,
}

#[derive(Default)]
pub(super) struct ChartRequests {
    desktop: ChartView,
    browsers: BTreeMap<String, ChartView>,
}

impl ChartRequests {
    fn change(&mut self, owner: Option<&str>, update: impl FnOnce(&mut ChartView)) {
        let Some(owner) = owner else {
            update(&mut self.desktop);
            return;
        };
        let view = self.browsers.entry(owner.to_owned()).or_default();
        update(view);
        if view.primary.is_none() && view.primary_revision.is_none() && view.secondaries.is_empty()
        {
            self.browsers.remove(owner);
        }
    }

    pub(super) fn begin_primary(
        &mut self,
        owner: Option<&str>,
        key: Option<MarketKey>,
        revision: Option<u64>,
    ) -> Option<oneshot::Receiver<()>> {
        let mut cancel = None;
        self.change(owner, |view| {
            if matches!((revision, view.primary_revision), (Some(next), Some(current)) if next <= current) {
                return;
            }
            let (sender, receiver) = oneshot::channel();
            view.primary = key;
            if revision.is_some() {
                view.primary_revision = revision;
            }
            view.primary_cancel = Some(sender);
            cancel = Some(receiver);
        });
        cancel
    }

    #[cfg(test)]
    fn set_primary(&mut self, owner: Option<&str>, key: Option<MarketKey>) {
        let _ = self.begin_primary(owner, key, None);
    }

    pub(super) fn remove_browser(&mut self, owner: &str) {
        self.browsers.remove(owner);
    }

    pub(super) fn sources(&self, feeds: &CandleFeeds) -> Vec<MarketKey> {
        let mut keys = Vec::<MarketKey>::new();
        for view in std::iter::once(&self.desktop).chain(self.browsers.values()) {
            let mut selected = Vec::<&MarketKey>::new();
            for key in view.primary.iter().chain(&view.secondaries) {
                if selected.iter().any(|previous| same_source(previous, key)) {
                    continue;
                }
                selected.push(key);
                // The SDK binds one session policy per symbol and period.
                // Keep an existing feed when separate views disagree on that policy.
                if let Some(current) = keys.iter_mut().find(|current| same_source(current, key)) {
                    if current != key && feeds.bound_source(key).as_ref() == Some(key) {
                        *current = key.clone();
                    }
                } else {
                    keys.push(key.clone());
                }
            }
        }
        keys
    }
}

fn same_source(first: &MarketKey, second: &MarketKey) -> bool {
    first.symbol == second.symbol && first.period == second.period
}

#[derive(Clone, Default)]
pub(super) struct CandleFeeds(Arc<RwLock<FeedStore>>);

#[derive(Default)]
struct FeedStore {
    check_history: bool,
    next_token: u64,
    feeds: Vec<Feed>,
    failures: Vec<(MarketKey, Instant, String)>,
}

struct Feed {
    key: MarketKey,
    token: u64,
    interested: bool,
    subscribed: bool,
    last_confirmed: Option<i64>,
    current: Option<StoredCandle>,
}

impl CandleFeeds {
    fn set_scope(&self, keys: &[MarketKey]) -> Vec<MarketKey> {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        store
            .failures
            .retain(|(key, at, _)| keys.contains(key) && at.elapsed() < RETRY_DELAY);
        for feed in &mut store.feeds {
            if !keys.contains(&feed.key) {
                feed.interested = false;
            }
        }
        store
            .feeds
            .iter()
            .filter(|feed| !feed.interested)
            .map(|feed| feed.key.clone())
            .collect()
    }

    fn recent_failure(&self, key: &MarketKey) -> Option<String> {
        self.0
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .failures
            .iter()
            .find(|(failed, time, _)| failed == key && time.elapsed() < RETRY_DELAY)
            .map(|(_, _, error)| error.clone())
    }

    fn record_failure(&self, key: &MarketKey, error: &str) {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        store
            .failures
            .retain(|(failed, at, _)| failed != key && at.elapsed() < RETRY_DELAY);
        store
            .failures
            .push((key.clone(), Instant::now(), error.to_owned()));
    }

    fn reserve(&self, key: &MarketKey) -> bool {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        if store.feeds.len() >= MAX_UNSETTLED_FEEDS {
            return false;
        }
        store.next_token = store.next_token.wrapping_add(1);
        let token = store.next_token;
        store.feeds.push(Feed {
            key: key.clone(),
            token,
            interested: true,
            subscribed: false,
            last_confirmed: None,
            current: None,
        });
        true
    }

    fn bound_source(&self, key: &MarketKey) -> Option<MarketKey> {
        self.0
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .feeds
            .iter()
            .find(|feed| same_source(&feed.key, key))
            .map(|feed| feed.key.clone())
    }

    fn source(&self, symbol: &str, period: MarketPeriod) -> Option<MarketKey> {
        self.0
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .feeds
            .iter()
            .find(|feed| {
                feed.interested
                    && feed.key.symbol.eq_ignore_ascii_case(symbol)
                    && feed.key.period == period
            })
            .map(|feed| feed.key.clone())
    }

    pub(super) fn route(
        &self,
        symbol: &str,
        push: PushCandlestick,
    ) -> Option<(MarketKey, StoredCandle, u64)> {
        let period = MarketPeriod::from_sdk(push.period)?;
        let key = self.source(symbol, period)?;
        let row = key.candle(push.candlestick)?;
        let token = self.accept(&key, row, push.is_confirmed)?;
        Some((key, row, token))
    }

    fn abandon(&self, key: &MarketKey) {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        if let Some(feed) = store.feeds.iter_mut().find(|feed| &feed.key == key) {
            feed.interested = false;
        }
    }

    fn forget(&self, key: &MarketKey) {
        self.0
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .feeds
            .retain(|feed| &feed.key != key);
    }

    fn finish(&self, key: &MarketKey, current: Option<StoredCandle>, last_confirmed: Option<i64>) {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        let Some(feed) = store
            .feeds
            .iter_mut()
            .find(|feed| &feed.key == key && feed.interested)
        else {
            return;
        };
        feed.subscribed = true;
        feed.last_confirmed = feed.last_confirmed.max(last_confirmed);
        if feed
            .current
            .is_some_and(|current| Some(current.source_time) <= feed.last_confirmed)
        {
            feed.current = None;
        }
        if let Some(current) = current {
            if Some(current.source_time) > feed.last_confirmed
                && feed
                    .current
                    .is_none_or(|live| current.source_time > live.source_time)
            {
                feed.current = Some(current);
            }
        }
    }

    fn snapshot(&self, key: &MarketKey) -> Option<Option<Candle>> {
        let store = self.0.read().unwrap_or_else(PoisonError::into_inner);
        let feed = store
            .feeds
            .iter()
            .find(|feed| &feed.key == key && feed.interested && feed.subscribed)?;
        Some(
            feed.current
                .filter(|current| {
                    !key.past_period_end(current.source_time, OffsetDateTime::now_utc())
                })
                .map(|row| row.candle),
        )
    }

    fn accept(&self, key: &MarketKey, row: StoredCandle, confirmed: bool) -> Option<u64> {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        let feed = store
            .feeds
            .iter_mut()
            .find(|feed| &feed.key == key && feed.interested)?;
        // The SDK can reconnect between health checks. A time jump requests
        // a provider comparison, never synthetic bars over market breaks.
        let previous = feed.current.map(|bar| bar.source_time).or(feed.last_confirmed);
        let jumped = key.period.minutes > 0
            && previous.is_some_and(|start| row.source_time > start + key.period.minutes * 60);
        if confirmed {
            feed.last_confirmed = feed.last_confirmed.max(Some(row.source_time));
            if feed
                .current
                .is_some_and(|current| current.source_time <= row.source_time)
            {
                feed.current = None;
            }
        } else {
            if Some(row.source_time) <= feed.last_confirmed
                || feed
                    .current
                    .is_some_and(|current| current.source_time > row.source_time)
            {
                return None;
            }
            feed.current = Some(row);
        }
        let token = feed.token;
        store.check_history |= jumped;
        Some(token)
    }

    pub(super) fn take_history_check(&self) -> bool {
        let mut store = self.0.write().unwrap_or_else(PoisonError::into_inner);
        std::mem::take(&mut store.check_history)
    }

    pub(super) fn is_current(&self, key: &MarketKey, token: u64) -> bool {
        self.0
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .feeds
            .iter()
            .any(|feed| &feed.key == key && feed.interested && feed.token == token)
    }
}

async fn remove_feed(session: &MarketSession, key: &MarketKey) -> bool {
    // Serialize against explicit quote-watch changes while cleaning implicit
    // chart subscriptions. The SDK otherwise leaves TRADE behind when
    // the last candle period is released but its explicit QUOTE remains.
    let subscriptions = session.quote_subscriptions.subscriptions.lock().await;
    if !matches!(
        timeout(
            SUBSCRIPTION_TIMEOUT,
            session
                .quotes
                .unsubscribe_candlesticks(&key.symbol, key.period.sdk)
        )
        .await,
        Ok(Ok(()))
    ) {
        return false;
    }
    if subscriptions.has_quote(&key.symbol) {
        let Ok(Ok(remaining)) = timeout(SUBSCRIPTION_TIMEOUT, session.quotes.subscriptions()).await
        else {
            return false;
        };
        let remaining_periods = remaining
            .iter()
            .any(|entry| entry.symbol == key.symbol && !entry.candlesticks.is_empty());
        if !remaining_periods
            && !matches!(
                timeout(
                    SUBSCRIPTION_TIMEOUT,
                    session.quotes.unsubscribe([&key.symbol], SubFlags::TRADE)
                )
                .await,
                Ok(Ok(()))
            )
        {
            return false;
        }
    }
    if session.flush_queued_pushes().await {
        session.candle_feeds.forget(key);
        true
    } else {
        false
    }
}

pub(super) async fn prune_feeds(session: &MarketSession, keys: &[MarketKey]) {
    for key in session.candle_feeds.set_scope(keys) {
        let _ = remove_feed(session, &key).await;
    }
}

pub(super) async fn ensure_feed(
    session: &MarketSession,
    key: &MarketKey,
) -> Result<Option<Candle>, String> {
    if let Some(snapshot) = session.candle_feeds.snapshot(key) {
        return Ok(snapshot);
    }
    if let Some(error) = session.candle_feeds.recent_failure(key) {
        return Err(error);
    }
    if let Some(previous) = session.candle_feeds.bound_source(key) {
        if &previous != key || !remove_feed(session, &previous).await {
            return Err("上一次长桥 K 线订阅尚未释放，稍后会重试。".into());
        }
    }
    if !session.candle_feeds.reserve(key) {
        return Err("长桥 K 线订阅正在切换，稍后会重试。".into());
    }
    let result = timeout(
        SUBSCRIPTION_TIMEOUT,
        session.quotes.subscribe_candlesticks(
            &key.symbol,
            key.period.sdk,
            key.trade_sessions.sdk(),
        ),
    )
    .await
    .map_err(|_| "长桥 K 线实时订阅超时。".to_owned())
    .and_then(|result| result.map_err(market_error));
    match result {
        Ok(initial) => {
            let now = OffsetDateTime::now_utc();
            let mut current = None;
            let mut last_confirmed = None;
            for row in initial.into_iter().filter_map(|bar| key.candle(bar)) {
                if key.past_period_end(row.source_time, now) {
                    last_confirmed = last_confirmed.max(Some(row.source_time));
                } else if current.is_none_or(|bar: StoredCandle| row.source_time > bar.source_time)
                {
                    current = Some(row);
                }
            }
            session.candle_feeds.finish(key, current, last_confirmed);
            Ok(session.candle_feeds.snapshot(key).flatten())
        }
        Err(error) => {
            // The SDK can cache its baseline before subscribe fails. Release
            // that entry so a retry cannot be mistaken for a working socket.
            session.candle_feeds.abandon(key);
            let _ = remove_feed(session, key).await;
            session.candle_feeds.record_failure(key, &error);
            Err(error)
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecondarySelection {
    symbol: String,
    period: String,
    #[serde(default)]
    trade_sessions: ChartTradeSessions,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecondarySubscription {
    symbol: String,
    period: String,
    trade_sessions: ChartTradeSessions,
    subscribed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    current: Option<Candle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

type ChartOutcome = Result<Option<Candle>, String>;

pub(super) const CONFLICTING_SESSIONS: &str =
    "同一标的和周期已使用另一交易时段，当前显示查询行情。";

pub(super) async fn apply_scope(
    session: &MarketSession,
    requests: &ChartRequests,
) -> Vec<(MarketKey, ChartOutcome)> {
    let scope = requests.sources(&session.candle_feeds);
    prune_feeds(session, &scope).await;
    let mut outcomes = Vec::new();
    for key in scope {
        let result = ensure_feed(session, &key).await;
        outcomes.push((key, result));
    }
    outcomes
}

pub(super) async fn reconcile_existing(state: &MarketState, requests: &ChartRequests) {
    let mut guard = state.session().await;
    if let Some(session) = guard.as_ref() {
        if requests.sources(&session.candle_feeds).is_empty() && !state.quote_watch.wants_quotes() {
            guard.take();
        } else {
            apply_scope(session, requests).await;
        }
    }
}

#[tauri::command]
pub async fn set_secondary_chart_subscriptions(
    app: AppHandle,
    state: State<'_, MarketState>,
    selections: Vec<SecondarySelection>,
    view: Option<String>,
) -> Result<Vec<SecondarySubscription>, String> {
    let limit = if view.as_deref() == Some(SCRIPT_ALERT_OWNER) {
        MAX_UNSETTLED_FEEDS
    } else {
        MAX_SECONDARY_CHARTS
    };
    if selections.len() > limit {
        return Err(if limit == MAX_SECONDARY_CHARTS {
            format!("最多可同时订阅 {limit} 个独立图表")
        } else {
            format!("最多可同时订阅 {limit} 个行情范围")
        });
    }
    let parsed: Vec<_> = selections
        .iter()
        .map(|request| {
            MarketKey::parse_chart(&request.symbol, &request.period, request.trade_sessions)
        })
        .collect();
    let mut requests = state.chart_requests.lock().await;
    let secondaries: Vec<_> = parsed
        .iter()
        .filter_map(|result| result.as_ref().ok().cloned())
        .collect();
    let needs_session = !secondaries.is_empty();
    requests.change(view.as_deref(), |owner| owner.secondaries = secondaries);
    let outcomes = if needs_session {
        match market_session(&app, &state).await {
            Ok(guard) => {
                apply_scope(
                    guard.as_ref().expect("quote connection initialized"),
                    &requests,
                )
                .await
            }
            Err(error) => parsed
                .iter()
                .filter_map(|key| key.as_ref().ok())
                .map(|key| (key.clone(), Err(error.clone())))
                .collect(),
        }
    } else {
        reconcile_existing(&state, &requests).await;
        Vec::new()
    };
    Ok(selections
        .into_iter()
        .zip(parsed)
        .map(|(request, parsed)| {
            let (symbol, period, trade_sessions, outcome) = match parsed {
                Ok(key) => {
                    let outcome = outcomes
                        .iter()
                        .find(|(candidate, _)| candidate == &key)
                        .map(|(_, outcome)| outcome.clone())
                        .unwrap_or_else(|| Err(CONFLICTING_SESSIONS.into()));
                    (
                        key.symbol,
                        key.period.id.into(),
                        key.trade_sessions,
                        outcome,
                    )
                }
                Err(error) => (
                    request.symbol,
                    request.period,
                    request.trade_sessions,
                    Err(error),
                ),
            };
            let (subscribed, current, warning) = match outcome {
                Ok(current) => (true, current, None),
                Err(error) => (false, None, Some(error)),
            };
            SecondarySubscription {
                symbol,
                period,
                trade_sessions,
                subscribed,
                current,
                warning,
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::cache::Cache;
    use longbridge::quote::{Candlestick, Period, TradeSession};
    use serde_json::json;

    fn key(symbol: &str, period: &str, policy: ChartTradeSessions) -> MarketKey {
        MarketKey::parse_chart(symbol, period, policy).unwrap()
    }

    #[test]
    fn later_primary_intent_cancels_pending_sync_and_rejects_late_requests() {
        let first = key("AAPL.US", "5m", ChartTradeSessions::Intraday);
        let newest = key("NVDA.US", "1D", ChartTradeSessions::Intraday);
        let mut requests = ChartRequests::default();
        let mut prior = requests
            .begin_primary(Some("main"), Some(first.clone()), Some(10))
            .unwrap();
        let mut separate = requests
            .begin_primary(Some("other"), Some(first.clone()), Some(5))
            .unwrap();
        let mut current = requests
            .begin_primary(Some("main"), Some(newest.clone()), Some(12))
            .unwrap();
        let feeds = CandleFeeds::default();

        assert_eq!(prior.try_recv(), Err(oneshot::error::TryRecvError::Closed));
        assert!(requests
            .begin_primary(Some("main"), Some(first.clone()), Some(11))
            .is_none());
        assert!(requests.sources(&feeds) == vec![newest, first.clone()]);
        assert_eq!(
            separate.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        );

        assert!(requests
            .begin_primary(Some("main"), None, Some(13))
            .is_some());
        assert_eq!(
            current.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
        assert!(requests
            .begin_primary(Some("main"), Some(first.clone()), Some(12))
            .is_none());
        assert!(requests.sources(&feeds) == vec![first]);
    }

    #[test]
    fn script_alert_scope_survives_closing_the_last_chart() {
        let market = key("AAPL.US", "5m", ChartTradeSessions::Intraday);
        let mut requests = ChartRequests::default();
        requests.set_primary(Some("browser"), Some(market.clone()));
        requests.change(Some(SCRIPT_ALERT_OWNER), |owner| owner.secondaries = vec![market.clone()]);
        let feeds = CandleFeeds::default();
        requests.remove_browser("browser");
        assert!(requests.sources(&feeds) == vec![market]);
        requests.change(Some(SCRIPT_ALERT_OWNER), |owner| owner.secondaries.clear());
        assert!(requests.sources(&feeds).is_empty());
    }

    fn push(
        period: Period,
        time: OffsetDateTime,
        session: TradeSession,
        close: u8,
        confirmed: bool,
    ) -> PushCandlestick {
        let bar: Candlestick = serde_json::from_value(json!({
            "close": close.to_string(),
            "open": "10",
            "low": "5",
            "high": "30",
            "volume": 100,
            "turnover": "1000",
            "timestamp": time.format(&time::format_description::well_known::Rfc3339).unwrap(),
            "trade_session": session,
            "open_updated": true,
        }))
        .unwrap();
        PushCandlestick {
            period,
            candlestick: bar,
            is_confirmed: confirmed,
        }
    }

    #[test]
    fn requests_deduplicate_exact_sources_and_prioritize_primary_policy() {
        let main = key("AAPL.US", "5m", ChartTradeSessions::All);
        let conflict = key("AAPL.US", "5m", ChartTradeSessions::Intraday);
        let parallel = key("AAPL.US", "1m", ChartTradeSessions::Intraday);
        let other = key("00700.HK", "5m", ChartTradeSessions::Intraday);
        let mut requests = ChartRequests {
            desktop: ChartView {
                primary: Some(main.clone()),
                secondaries: vec![
                    conflict.clone(),
                    main.clone(),
                    parallel.clone(),
                    other.clone(),
                    key("700.HK", "5m", ChartTradeSessions::Intraday),
                ],
                ..ChartView::default()
            },
            ..ChartRequests::default()
        };
        let feeds = CandleFeeds::default();
        let first = requests.sources(&feeds);
        assert_eq!(first.len(), 3);
        assert!(first == vec![main, parallel.clone(), other.clone()]);
        requests.set_primary(None, Some(conflict.clone()));
        assert!(requests.sources(&feeds) == vec![conflict, parallel, other]);
    }

    #[test]
    fn four_views_share_then_switch_without_retiring_another_views_feed() {
        let common = key("AAPL.US", "5m", ChartTradeSessions::Intraday);
        let conflict = key("AAPL.US", "5m", ChartTradeSessions::All);
        let feeds = CandleFeeds::default();
        let mut requests = ChartRequests::default();
        for view in ["1", "2", "3", "4"] {
            requests.set_primary(Some(view), Some(common.clone()));
        }
        assert!(requests.sources(&feeds) == vec![common.clone()]);
        assert!(feeds.reserve(&common));
        for (view, symbol) in [("2", "MSFT.US"), ("3", "NVDA.US"), ("4", "TSLA.US")] {
            requests.set_primary(
                Some(view),
                Some(key(symbol, "5m", ChartTradeSessions::Intraday)),
            );
        }
        requests.change(Some("3"), |view| view.secondaries = vec![conflict.clone()]);
        assert_eq!(requests.sources(&feeds).len(), 4);
        assert!(requests.sources(&feeds).contains(&common));
        assert!(feeds.set_scope(&requests.sources(&feeds)).is_empty());
        requests.remove_browser("1");
        let remaining = requests.sources(&feeds);
        assert!(remaining.contains(&conflict));
        assert!(feeds.set_scope(&remaining) == vec![common]);
        assert_eq!(remaining.len(), 4);
    }

    #[test]
    fn confirmed_pushes_use_the_exact_cache_policy_during_rebind() {
        let all = key("AAPL.US", "5m", ChartTradeSessions::All);
        let regular = key("AAPL.US", "5m", ChartTradeSessions::Intraday);
        let other = key("AAPL.US", "1m", ChartTradeSessions::Intraday);
        let feeds = CandleFeeds::default();
        assert!(feeds.reserve(&all));
        assert!(feeds.reserve(&other));

        let time = time::macros::datetime!(2026-12-08 11:00:00 UTC);
        let premarket = push(Period::FiveMinute, time, TradeSession::Pre, 10, true);
        let (routed, row, token) = feeds.route("AAPL.US", premarket).unwrap();
        assert!(routed == all && feeds.is_current(&all, token));
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        cache.save(&routed, &[row]).unwrap();

        let requested = [regular.clone(), other.clone()];
        assert!(feeds.set_scope(&requested) == vec![all.clone()]);
        assert!(!feeds.is_current(&all, token));
        assert!(feeds.route("AAPL.US", premarket).is_none());
        feeds.forget(&all);
        assert!(feeds.reserve(&regular));
        // Even a pre-market message arriving after the rebind is rejected.
        assert!(feeds.route("AAPL.US", premarket).is_none());
        let regular_bar = push(
            Period::FiveMinute,
            time + time::Duration::hours(4),
            TradeSession::Intraday,
            17,
            true,
        );
        let (routed, row, rebound) = feeds.route("AAPL.US", regular_bar).unwrap();
        assert!(routed == regular && feeds.is_current(&regular, rebound));
        cache.save(&routed, &[row]).unwrap();

        assert_eq!(cache.read(&all, 10).unwrap()[0].candle.close, 10.0);
        assert_eq!(cache.read(&regular, 10).unwrap()[0].candle.close, 17.0);
        assert!(cache.read(&other, 10).unwrap().is_empty());
        assert!(feeds.source(&other.symbol, other.period) == Some(other));
    }

    #[test]
    fn skipped_buckets_request_one_provider_check_even_if_sdk_reconnects_between_polls() {
        let selected = key("AAPL.US", "1m", ChartTradeSessions::Intraday);
        let feeds = CandleFeeds::default();
        assert!(feeds.reserve(&selected));
        let time = time::macros::datetime!(2026-12-08 16:00:00 UTC);
        for minute in [0, 1, 4] {
            let next = push(Period::OneMinute, time + time::Duration::minutes(minute),
                TradeSession::Intraday, 10, true);
            assert!(feeds.route("AAPL.US", next).is_some());
            assert_eq!(feeds.take_history_check(), minute == 4);
            assert!(!feeds.take_history_check());
        }
    }

    #[test]
    fn initial_current_cannot_replace_a_newer_or_same_timestamp_push() {
        let selected = key("AAPL.US", "1m", ChartTradeSessions::Intraday);
        let feeds = CandleFeeds::default();
        assert!(feeds.reserve(&selected));
        let time = OffsetDateTime::now_utc();
        let first = push(Period::OneMinute, time, TradeSession::Intraday, 15, false);
        let older = push(Period::OneMinute, time, TradeSession::Intraday, 10, false);
        assert!(feeds.route("AAPL.US", first).is_some());
        let old_row = selected.candle(older.candlestick).unwrap();
        feeds.finish(&selected, Some(old_row), None);
        assert_eq!(feeds.snapshot(&selected).flatten().unwrap().close, 15.0);

        let confirmed = PushCandlestick {
            is_confirmed: true,
            ..first
        };
        assert!(feeds.route("AAPL.US", confirmed).is_some());
        assert!(feeds.snapshot(&selected).unwrap().is_none());
        assert!(feeds.route("AAPL.US", older).is_none());
    }
}
