use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};

use tokio::{
    sync::{Mutex, Semaphore, SemaphorePermit},
    time::sleep,
};

// Reserve capacity for the SDK's single subscription socket and other reads.
// Shared by all views, including requests made just before a reconnect.
const PARALLEL_PULLS: usize = 3;
const PULLS_PER_SECOND: usize = 8;
const HISTORY_PER_WINDOW: usize = 60;
const HISTORY_WINDOW: Duration = Duration::from_secs(30);
static SLOTS: Semaphore = Semaphore::const_new(PARALLEL_PULLS);
static STARTS: Mutex<Starts> = Mutex::const_new(Starts {
    recent: VecDeque::new(),
    history: VecDeque::new(),
});

#[derive(Default)]
struct Starts {
    recent: VecDeque<Instant>,
    history: VecDeque<Instant>,
}

#[derive(Clone, Copy)]
pub(super) enum Pull {
    History,
    Quotes,
}

impl Starts {
    fn reserve(&mut self, kind: Pull, now: Instant) -> Option<Duration> {
        let second = Duration::from_secs(1);
        while self.recent.front().is_some_and(|at| now - *at >= second) {
            self.recent.pop_front();
        }
        while self
            .history
            .front()
            .is_some_and(|at| now - *at >= HISTORY_WINDOW)
        {
            self.history.pop_front();
        }
        if matches!(kind, Pull::History) && self.history.len() >= HISTORY_PER_WINDOW {
            return Some(HISTORY_WINDOW - (now - self.history[0]));
        }
        if self.recent.len() >= PULLS_PER_SECOND {
            return Some(second - (now - self.recent[0]));
        }
        self.recent.push_back(now);
        if matches!(kind, Pull::History) {
            self.history.push_back(now);
        }
        None
    }
}

pub(super) async fn acquire(kind: Pull) -> SemaphorePermit<'static> {
    loop {
        let slot = SLOTS
            .acquire()
            .await
            .expect("pull semaphore is never closed");
        let delay = STARTS.lock().await.reserve(kind, Instant::now());
        let Some(delay) = delay else { return slot };
        drop(slot);
        sleep(delay).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_and_quotes_share_short_budget_but_only_history_uses_the_long_one() {
        let mut starts = Starts::default();
        let now = Instant::now();
        for _ in 0..PULLS_PER_SECOND {
            assert_eq!(starts.reserve(Pull::Quotes, now), None);
        }
        assert_eq!(
            starts.reserve(Pull::History, now),
            Some(Duration::from_secs(1))
        );
        for i in 0..60 {
            let at = now + Duration::from_secs(1 + i / 5);
            assert_eq!(starts.reserve(Pull::History, at), None);
        }
        let later = now + Duration::from_secs(15);
        assert_eq!(
            starts.reserve(Pull::History, later),
            Some(Duration::from_secs(16))
        );
        assert_eq!(starts.reserve(Pull::Quotes, later), None);
        assert_eq!(
            starts.reserve(Pull::History, now + Duration::from_secs(31)),
            None
        );
    }
}
