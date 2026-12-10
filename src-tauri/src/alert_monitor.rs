use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, PoisonError,
    },
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{async_runtime, AppHandle, Emitter, Manager, State};
use time::OffsetDateTime;
use tokio::time::{interval, MissedTickBehavior};

use crate::{
    alert_notifications,
    alerts::{with_store as with_price_store, AlertQuote},
    market::{
        alert_quote_session,
        symbols::{request_market_quotes, MAX_QUOTE_SYMBOLS},
        MarketState,
    },
    watchlist_alerts::{self, WatchlistAlertQuote},
};

const POLL_INTERVAL: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
enum MonitorStage {
    #[default]
    Idle,
    Unconnected,
    Watching,
    Unavailable,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertMonitorStatus {
    state: MonitorStage,
    active_symbols: usize,
    priced_symbols: usize,
    last_poll_at: Option<i64>,
    latest_source_timestamp: Option<i64>,
}

#[derive(Default)]
pub struct AlertMonitorState(Mutex<AlertMonitorStatus>);

#[tauri::command]
pub fn get_alert_monitor_status(state: State<'_, AlertMonitorState>) -> AlertMonitorStatus {
    *state.0.lock().unwrap_or_else(PoisonError::into_inner)
}

struct QuoteContinuity {
    session: Arc<AtomicBool>,
    checked_at: Instant,
    price_since: Option<i64>,
    watchlist_since: Option<i64>,
}

impl QuoteContinuity {
    fn covers(&self, session: &Arc<AtomicBool>, checked_at: Instant, incomplete: bool) -> bool {
        !incomplete
            && Arc::ptr_eq(session, &self.session)
            && checked_at.saturating_duration_since(self.checked_at) <= POLL_INTERVAL * 2
    }
}

pub(crate) fn start(app: AppHandle) {
    if !app.manage(AlertMonitorState::default()) {
        return;
    }
    async_runtime::spawn(async move {
        let mut timer = interval(POLL_INTERVAL);
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut continuity = None;
        loop {
            timer.tick().await;
            let status = poll(&app, &mut continuity).await;
            let state = app.state::<AlertMonitorState>();
            *state.0.lock().unwrap_or_else(PoisonError::into_inner) = status;
            let _ = app.emit("alert-monitor-status", status);
        }
    });
}

async fn poll(app: &AppHandle, continuity: &mut Option<QuoteContinuity>) -> AlertMonitorStatus {
    let prior = continuity.take();
    let mut status = AlertMonitorStatus::default();
    let price_symbols = with_price_store(app.clone(), |store, now| store.active_symbols(now)).await;
    let watchlist_symbols = if watchlist_alerts::memberships_ready() {
        watchlist_alerts::with_store(app.clone(), |store, now| store.active_symbols(now)).await
    } else {
        Ok(Vec::new())
    };
    let store_failed = price_symbols.is_err() || watchlist_symbols.is_err();
    let price_symbols: HashSet<_> = price_symbols.unwrap_or_default().into_iter().collect();
    let watchlist_symbols: HashSet<_> = watchlist_symbols.unwrap_or_default().into_iter().collect();
    let mut symbols: Vec<_> = price_symbols.union(&watchlist_symbols).cloned().collect();
    symbols.sort_unstable();
    status.active_symbols = symbols.len();
    if symbols.is_empty() {
        if store_failed {
            status.state = MonitorStage::Unavailable;
        }
        return status;
    }
    let state = app.state::<MarketState>();
    let Some((quotes, session)) = alert_quote_session(app, &state).await else {
        status.state = MonitorStage::Unconnected;
        return status;
    };

    let checked_at = Instant::now();
    let poll_at = OffsetDateTime::now_utc().unix_timestamp();
    let mut received = Vec::new();
    let mut incomplete = false;
    for batch in symbols.chunks(MAX_QUOTE_SYMBOLS) {
        match request_market_quotes(&quotes, batch.iter().cloned().collect()).await {
            Ok(quotes) => received.extend(quotes),
            Err(_) => incomplete = true,
        }
    }
    let poll_finished_at = OffsetDateTime::now_utc().unix_timestamp();
    status.last_poll_at = Some(poll_finished_at);
    if !session.load(Ordering::Relaxed) {
        status.state = MonitorStage::Unconnected;
        return status;
    }

    let watchlists_ready = watchlist_alerts::memberships_ready();
    let mut priced_symbols = HashSet::new();
    let mut price_samples = Vec::new();
    let mut watchlist_samples = Vec::new();
    for quote in received {
        let source_timestamp = quote.timestamp;
        if source_timestamp <= 0 || source_timestamp > poll_finished_at {
            continue;
        }
        let price = price_symbols.contains(&quote.symbol);
        let change_percent = if watchlists_ready && watchlist_symbols.contains(&quote.symbol) {
            quote.change_percent.filter(|value| value.is_finite())
        } else {
            None
        };
        if !price && change_percent.is_none() {
            continue;
        }
        status.latest_source_timestamp = status.latest_source_timestamp.max(Some(source_timestamp));
        priced_symbols.insert(quote.symbol.clone());
        if let Some(change_percent) = change_percent {
            watchlist_samples.push(WatchlistAlertQuote {
                symbol: quote.symbol.clone(),
                change_percent,
                source_timestamp,
            });
        }
        if price {
            price_samples.push(AlertQuote {
                symbol: quote.symbol,
                price: quote.last,
                source_timestamp,
            });
        }
    }
    status.priced_symbols = priced_symbols.len();
    status.state = if incomplete || store_failed || priced_symbols.is_empty() {
        MonitorStage::Unavailable
    } else {
        MonitorStage::Watching
    };
    if priced_symbols.is_empty() {
        return status;
    }

    // First snapshots after a gap establish baselines. A failing store does not
    // reset the other store's continuous observation of the same connection.
    let previous = prior.filter(|state| state.covers(&session, checked_at, incomplete));
    let price_since = previous.as_ref().and_then(|state| state.price_since);
    let watchlist_since = previous.as_ref().and_then(|state| state.watchlist_since);
    let price_events = if price_samples.is_empty() {
        Ok(None)
    } else {
        let active_session = Arc::clone(&session);
        with_price_store(app.clone(), move |store, now| {
            if !active_session.load(Ordering::Relaxed) {
                return Ok(None);
            }
            store
                .evaluate_quotes(&price_samples, now, price_since.unwrap_or(now))
                .map(Some)
        })
        .await
    };
    let watchlist_events = if watchlist_samples.is_empty() || !watchlist_alerts::memberships_ready()
    {
        Ok(None)
    } else {
        let active_session = Arc::clone(&session);
        watchlist_alerts::with_store(app.clone(), move |store, now| {
            if !active_session.load(Ordering::Relaxed) || !watchlist_alerts::memberships_ready() {
                return Ok(None);
            }
            store
                .evaluate_quotes(&watchlist_samples, now, watchlist_since.unwrap_or(now))
                .map(Some)
        })
        .await
    };

    let price_evaluated = matches!(price_events, Ok(Some(_)));
    let watchlist_evaluated = matches!(watchlist_events, Ok(Some(_)));
    if price_events.is_err() || watchlist_events.is_err() {
        status.state = MonitorStage::Unavailable;
    }
    if let Ok(Some(events)) = price_events {
        for event in events {
            let _ = app.emit("alert-triggered", &event);
            alert_notifications::deliver(app, &event).await;
        }
    }
    if let Ok(Some(events)) = watchlist_events {
        for event in events {
            let _ = app.emit("watchlist-alert-triggered", &event);
            alert_notifications::deliver_watchlist(app, &event).await;
        }
    }
    if !incomplete && session.load(Ordering::Relaxed) {
        *continuity = Some(QuoteContinuity {
            session,
            checked_at,
            price_since: price_evaluated.then_some(price_since.unwrap_or(poll_at)),
            watchlist_since: (watchlist_evaluated && watchlist_alerts::memberships_ready())
                .then_some(watchlist_since.unwrap_or(poll_at)),
        });
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_batch_and_session_gaps_require_a_new_baseline() {
        let connected = Arc::new(AtomicBool::new(true));
        let checked_at = Instant::now();
        let prior = QuoteContinuity {
            session: Arc::clone(&connected),
            checked_at,
            price_since: Some(1_000),
            watchlist_since: Some(1_015),
        };
        assert!(prior.covers(&connected, checked_at + POLL_INTERVAL, false));
        assert!(!prior.covers(&connected, checked_at + POLL_INTERVAL, true));
        assert!(!prior.covers(&connected, checked_at + POLL_INTERVAL * 3, false));
        assert!(!prior.covers(
            &Arc::new(AtomicBool::new(true)),
            checked_at + POLL_INTERVAL,
            false
        ));
    }
}
