use std::{
    collections::HashMap,
    sync::{atomic::{AtomicBool, Ordering}, Arc},
    time::{Duration, Instant},
};

use longbridge::quote::{AdjustType, Candlestick, QuoteContext};
use time::PrimitiveDateTime;
use tokio::sync::Mutex;

use super::{
    request_history_page, sorted_history_rows, ChartTradeSessions, MarketKey, StoredCandle,
    MAX_LIMIT,
};

const REUSE_WINDOW: Duration = Duration::from_secs(3);
const MAX_RECENT_PAGES: usize = 64;
const FAILED_PAGE_DELAY: Duration = Duration::from_millis(300);

#[derive(PartialEq, Eq, Hash)]
struct PageKey {
    symbol: String,
    period: &'static str,
    sessions: ChartTradeSessions,
    adjustment: i32,
    forward: bool,
    anchor: Option<PrimitiveDateTime>,
    count: usize,
}

type PageResult = Result<Vec<Candlestick>, String>;
type Page = Arc<Mutex<Option<(Instant, PageResult)>>>;

fn recent(at: Instant, result: &PageResult) -> bool {
    let max_age = if result.is_ok() {
        REUSE_WINDOW
    } else {
        FAILED_PAGE_DELAY
    };
    at.elapsed() < max_age
}

#[derive(Clone)]
pub(super) struct ChartHistory {
    quotes: QuoteContext,
    pages: Arc<Mutex<HashMap<PageKey, Page>>>,
    transport_failed: Arc<AtomicBool>,
}

impl ChartHistory {
    pub(super) fn new(quotes: QuoteContext) -> Self {
        Self {
            quotes,
            pages: Arc::default(),
            transport_failed: Arc::default(),
        }
    }

    pub(super) fn take_network_failure(&self) -> bool {
        self.transport_failed.swap(false, Ordering::AcqRel)
    }

    pub(super) async fn page(
        &self,
        key: &MarketKey,
        forward: bool,
        anchor: Option<PrimitiveDateTime>,
        count: usize,
        adjustment: AdjustType,
    ) -> Result<Vec<Candlestick>, String> {
        let count = count.min(MAX_LIMIT);
        let id = PageKey {
            symbol: key.symbol.clone(),
            period: key.period.id,
            sessions: key.trade_sessions,
            adjustment: adjustment as i32,
            forward,
            anchor,
            count,
        };
        let page = {
            let mut pages = self.pages.lock().await;
            // Keep in-flight pages reachable even when the completed cache is full.
            let full = pages.len() >= MAX_RECENT_PAGES && !pages.contains_key(&id);
            pages.retain(|_, page| {
                Arc::strong_count(page) > 1
                    || (!full
                        && page.try_lock().is_ok_and(|entry| {
                            entry
                                .as_ref()
                                .is_some_and(|(time, result)| recent(*time, result))
                        }))
            });
            pages.entry(id).or_default().clone()
        };
        let mut entry = page.lock().await;
        if let Some((_, result)) = entry
            .as_ref()
            .filter(|(time, result)| recent(*time, result))
        {
            return result.clone();
        }
        let result =
            request_history_page(&self.quotes, key, forward, anchor, count, adjustment).await;
        if result.as_ref().is_err_and(|error| error == super::routing::HISTORY_FAILURE) {
            self.transport_failed.store(true, Ordering::Release);
        }
        *entry = Some((Instant::now(), result.clone()));
        result
    }

    pub(super) async fn rows(
        &self,
        key: &MarketKey,
        forward: bool,
        anchor: Option<PrimitiveDateTime>,
        count: usize,
    ) -> Result<Vec<StoredCandle>, String> {
        Ok(sorted_history_rows(
            key,
            self.page(key, forward, anchor, count, AdjustType::NoAdjust)
                .await?,
        ))
    }

    pub(super) async fn rows_from_offset(
        &self,
        key: &MarketKey,
        forward: bool,
        anchor: Option<i64>,
        count: usize,
    ) -> Result<Vec<StoredCandle>, String> {
        let anchor = anchor.map(|value| key.offset_time(value)).transpose()?;
        self.rows(key, forward, anchor, count).await
    }
}
