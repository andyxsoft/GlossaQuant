//! Only authenticated pages and their requests keep the browser workbench busy.
//! The alert worker uses a separate, internal event stream for the life of the process.
use super::{BrowserService, TICKET_LIFETIME};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const RECONNECT_GRACE: Duration = Duration::from_secs(60);
const RECHECK: Duration = Duration::from_secs(10);

struct State {
    users: usize,
    deadline: Instant,
    stopping: bool,
}

impl State {
    fn idle(&self, now: Instant) -> bool {
        !self.stopping && self.users == 0 && now >= self.deadline
    }
}

pub(super) struct Lifetime(Mutex<State>);

impl Default for Lifetime {
    fn default() -> Self {
        Self(Mutex::new(State {
            users: 0,
            deadline: Instant::now() + TICKET_LIFETIME,
            stopping: false,
        }))
    }
}

pub(super) struct Activity {
    lifetime: Arc<Lifetime>,
    grace: Duration,
}

impl Drop for Activity {
    fn drop(&mut self) {
        let mut state = self.lifetime.0.lock().expect("browser lifetime");
        state.users -= 1;
        if state.users == 0 {
            state.deadline = Instant::now() + self.grace;
        }
    }
}

impl Lifetime {
    pub(super) fn enter(self: &Arc<Self>) -> poem::Result<Activity> {
        self.hold(RECONNECT_GRACE)
    }

    pub(super) fn opening(self: &Arc<Self>) -> poem::Result<Activity> {
        self.hold(TICKET_LIFETIME)
    }

    fn hold(self: &Arc<Self>, grace: Duration) -> poem::Result<Activity> {
        let mut state = self.0.lock().expect("browser lifetime");
        if state.stopping {
            return Err(poem::Error::from_status(
                poem::http::StatusCode::SERVICE_UNAVAILABLE,
            ));
        }
        state.users += 1;
        Ok(Activity {
            lifetime: self.clone(),
            grace,
        })
    }

    // Recheck after async storage reads. Even a request that already finished
    // during those reads has moved the deadline and must cancel this exit.
    fn begin_exit(&self, now: Instant) -> bool {
        let mut state = self.0.lock().expect("browser lifetime");
        if !state.idle(now) {
            return false;
        }
        state.stopping = true;
        true
    }
}

async fn background_alerts(app: &AppHandle) -> Result<bool, String> {
    if crate::alerts::with_store(app.clone(), |store, now| {
        store.active_symbols(now).map(|symbols| !symbols.is_empty())
    })
    .await?
    {
        return Ok(true);
    }
    if crate::watchlist_alerts::memberships_ready()
        && crate::watchlist_alerts::with_store(app.clone(), |store, now| {
            store.active_symbols(now).map(|symbols| !symbols.is_empty())
        })
        .await?
    {
        return Ok(true);
    }
    crate::script_alerts::has_active_rules(app.clone()).await
}

pub(super) async fn watch(service: Arc<BrowserService>) {
    let app = &service.app;
    let lifetime = &service.lifetime;
    loop {
        let delay = {
            let state = lifetime.0.lock().expect("browser lifetime");
            if state.users > 0 || !service.browser_active.active() {
                RECONNECT_GRACE
            } else {
                state.deadline.saturating_duration_since(Instant::now())
            }
        };
        if !delay.is_zero() {
            tokio::time::sleep(delay.min(RECONNECT_GRACE)).await;
            continue;
        }
        // A transient store failure must not silently stop a live alert.
        if matches!(background_alerts(app).await, Ok(false))
            && !app
                .state::<crate::software_update::SoftwareUpdate>()
                .installing()
            && !app
                .get_webview_window("main")
                .is_some_and(|w| w.is_visible().unwrap_or(true))
            && lifetime.begin_exit(Instant::now())
        {
            app.exit(0);
            return;
        }
        tokio::time::sleep(RECHECK).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multiple_tabs_in_flight_work_and_reconnect_prevent_early_exit() {
        let life = Arc::new(Lifetime::default());
        let far = Instant::now() + Duration::from_secs(600);
        let first = life.enter().unwrap();
        let second = life.enter().unwrap();
        let request = life.enter().unwrap();
        drop(first);
        assert!(!life.begin_exit(far));
        drop(second);
        assert!(!life.begin_exit(far));
        drop(request);
        let deadline = life.0.lock().unwrap().deadline;
        assert!(!life.begin_exit(deadline - Duration::from_millis(1)));
        let reopened = life.enter().unwrap();
        assert!(!life.begin_exit(deadline));
        drop(reopened);
        assert!(!life.begin_exit(Instant::now()));
        assert!(life.begin_exit(far));
        assert!(life.enter().is_err());
    }

    #[test]
    fn ticket_grace_and_recheck_after_storage_access() {
        let life = Arc::new(Lifetime::default());
        let now = Instant::now();
        drop(life.opening().unwrap());
        assert!(!life.begin_exit(now + RECONNECT_GRACE));
        life.0.lock().unwrap().deadline = now;
        assert!(life.0.lock().unwrap().idle(now));
        drop(life.enter().unwrap());
        assert!(!life.begin_exit(Instant::now()));
    }
}
