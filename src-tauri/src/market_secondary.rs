use std::sync::{Arc, PoisonError, RwLock};

use longbridge::quote::{PushCandlestick, SubFlags};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use time::OffsetDateTime;
use tokio::time::timeout;

use super::{
    market_error, market_session, Candle, ChartTradeSessions, MarketKey, MarketPeriod,
    MarketSession, MarketState, StoredCandle, SUBSCRIPTION_TIMEOUT,
};

const MAX_SECONDARY_CHARTS: usize = 8;
const MAX_UNSETTLED_FEEDS: usize = MAX_SECONDARY_CHARTS * 2;

#[derive(Default)]
pub(super) struct ChartRequests {
    pub(super) primary: Option<MarketKey>,
    secondaries: Vec<MarketKey>,
}

impl ChartRequests {
    pub(super) fn sources(&self) -> Vec<MarketKey> {
        let mut keys: Vec<MarketKey> = Vec::new();
        for key in self.primary.iter().chain(&self.secondaries) {
            // Longbridge permits one quote socket and the SDK stores periods
            // by symbol, without the requested trading sessions in its key.
            if !keys.iter().any(|candidate| same_source(key, candidate)) {
                keys.push(key.clone());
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
    next_token: u64,
    feeds: Vec<Feed>,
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
        Some(feed.token)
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

async fn prepare_scope(
    app: &AppHandle,
    state: &MarketState,
    scope: &[MarketKey],
) -> Vec<(MarketKey, ChartOutcome)> {
    let guard = match market_session(app, state).await {
        Ok(guard) => guard,
        Err(error) => {
            return scope
                .iter()
                .map(|key| (key.clone(), Err(error.clone())))
                .collect()
        }
    };
    let session = guard.as_ref().expect("quote connection initialized");
    prune_feeds(session, scope).await;
    let mut outcomes = Vec::new();
    for key in scope {
        outcomes.push((key.clone(), ensure_feed(session, key).await));
    }
    outcomes
}

pub(super) async fn prune_existing(state: &MarketState, scope: &[MarketKey]) {
    let mut guard = state.session().await;
    if scope.is_empty() && !state.quote_watch.wants_quotes() {
        guard.take();
    } else if let Some(session) = guard.as_ref() {
        prune_feeds(session, scope).await;
    }
}

#[tauri::command]
pub async fn set_secondary_chart_subscriptions(
    app: AppHandle,
    state: State<'_, MarketState>,
    selections: Vec<SecondarySelection>,
) -> Result<Vec<SecondarySubscription>, String> {
    if selections.len() > MAX_SECONDARY_CHARTS {
        return Err(format!("最多可同时订阅 {MAX_SECONDARY_CHARTS} 个独立图表"));
    }
    let parsed: Vec<_> = selections
        .iter()
        .map(|request| {
            MarketKey::parse_chart(&request.symbol, &request.period, request.trade_sessions)
        })
        .collect();
    let mut requests = state.chart_requests.lock().await;
    requests.secondaries = parsed
        .iter()
        .filter_map(|result| result.as_ref().ok().cloned())
        .collect();
    let scope = requests.sources();
    let outcomes = if requests.secondaries.is_empty() {
        prune_existing(&state, &scope).await;
        Vec::new()
    } else {
        prepare_scope(&app, &state, &scope).await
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
                        .unwrap_or_else(|| {
                            Err("同一标的和周期已使用另一交易时段，当前显示查询行情。".into())
                        });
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
            primary: Some(main.clone()),
            secondaries: vec![
                conflict.clone(),
                main.clone(),
                parallel.clone(),
                other.clone(),
                key("700.HK", "5m", ChartTradeSessions::Intraday),
            ],
        };
        let first = requests.sources();
        assert_eq!(first.len(), 3);
        assert!(first == vec![main, parallel.clone(), other.clone()]);
        requests.primary = Some(conflict.clone());
        assert!(requests.sources() == vec![conflict, parallel, other]);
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
