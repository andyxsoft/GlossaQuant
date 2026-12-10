use std::{future::Future, ops::Range, time::Duration};

use serde::Serialize;
use tauri::{AppHandle, State};
use time::{OffsetDateTime, PrimitiveDateTime};
use time_tz::OffsetDateTimeExt;
use tokio::{
    sync::Mutex,
    time::{timeout_at, Instant},
};

use super::{
    cache::StoredCandle, data_directory, existing_quote_context, historical::provider_anchor,
    history_page_at, script_alerts::keep_confirmed, Cache, ChartTradeSessions, MarketKey,
    MarketState, MAX_LIMIT,
};

const MAX_REQUESTS: usize = 16;
const REQUEST_BUDGET: Duration = Duration::from_secs(25);
const EDGE_WITNESS_COUNT: usize = 3;
const DAY_SECONDS: i64 = 86_400;
static PREPARING: Mutex<()> = Mutex::const_new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PreparationStatus {
    Complete,
    Partial,
    Unavailable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PreparationReason {
    Offline,
    ProviderError,
    ProviderEmpty,
    Unconfirmed,
    Limit,
}

impl PreparationReason {
    fn warning(self) -> &'static str {
        match self {
            Self::Offline => "长桥行情尚未连接，当前只使用本地缓存。",
            Self::ProviderError => "长桥未能完成历史行情请求，已保存成功返回的历史行情。",
            Self::ProviderEmpty => "长桥没有返回足以确认剩余区间的历史行情。",
            Self::Unconfirmed => "剩余区间尚未有已确认收盘的 K 线。",
            Self::Limit => "已达到本次补齐上限，可再次补齐剩余区间。",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketHistoryPreparation {
    symbol: String,
    period: &'static str,
    trade_sessions: ChartTradeSessions,
    from: i64,
    to: i64,
    status: PreparationStatus,
    cached: usize,
    fetched: usize,
    requests: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<PreparationReason>,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<&'static str>,
}

#[derive(Default)]
struct Progress {
    cached: usize,
    fetched: usize,
    requests: usize,
    reason: Option<PreparationReason>,
}

impl Progress {
    fn finish(
        self,
        key: &MarketKey,
        range: Range<i64>,
        gaps: &[Range<i64>],
    ) -> MarketHistoryPreparation {
        let status = if gaps.is_empty() {
            PreparationStatus::Complete
        } else if self.cached + self.fetched > 0 || gaps != std::slice::from_ref(&range) {
            PreparationStatus::Partial
        } else {
            PreparationStatus::Unavailable
        };
        let reason = self
            .reason
            .filter(|_| status != PreparationStatus::Complete);
        MarketHistoryPreparation {
            symbol: key.symbol.clone(),
            period: key.period.id,
            trade_sessions: key.trade_sessions,
            from: range.start,
            to: range.end,
            status,
            cached: self.cached,
            fetched: self.fetched,
            requests: self.requests,
            reason,
            warning: reason.map(PreparationReason::warning),
        }
    }
}

struct Provider<F> {
    fetch: F,
    requests: usize,
    deadline: Instant,
}

impl<F, Fut> Provider<F>
where
    F: FnMut(bool, PrimitiveDateTime, usize) -> Fut,
    Fut: Future<Output = Result<Vec<StoredCandle>, String>>,
{
    async fn pull(
        &mut self,
        forward: bool,
        offset: PrimitiveDateTime,
        count: usize,
    ) -> Result<Vec<StoredCandle>, PreparationReason> {
        if self.requests == MAX_REQUESTS || Instant::now() >= self.deadline {
            return Err(PreparationReason::Limit);
        }
        self.requests += 1;
        match timeout_at(self.deadline, (self.fetch)(forward, offset, count)).await {
            Ok(Ok(rows)) => ordered_page(rows),
            Ok(Err(_)) => Err(PreparationReason::ProviderError),
            Err(_) => Err(PreparationReason::Limit),
        }
    }
}

fn ordered_page(mut rows: Vec<StoredCandle>) -> Result<Vec<StoredCandle>, PreparationReason> {
    rows.sort_by_key(|row| row.candle.time);
    for pair in rows.windows(2) {
        let first = pair[0];
        let second = pair[1];
        let a = first.candle;
        let b = second.candle;
        if a.time == b.time
            && (
                first.source_time,
                a.open,
                a.high,
                a.low,
                a.close,
                a.volume,
                a.trade_session,
            ) != (
                second.source_time,
                b.open,
                b.high,
                b.low,
                b.close,
                b.volume,
                b.trade_session,
            )
        {
            return Err(PreparationReason::ProviderError);
        }
    }
    rows.dedup_by_key(|row| row.candle.time);
    Ok(rows)
}

fn can_contain_candle(key: &MarketKey, range: &Range<i64>) -> bool {
    if range.start >= range.end {
        return false;
    }
    if key.period.minutes > 0 || range.start.rem_euclid(DAY_SECONDS) == 0 {
        return true;
    }
    // Calendar candles always have midnight UTC chart labels, irrespective of timezone.
    (range.start.div_euclid(DAY_SECONDS) + 1) * DAY_SECONDS < range.end
}

fn history_gaps(
    cache: &Cache,
    key: &MarketKey,
    range: &Range<i64>,
) -> Result<Vec<Range<i64>>, String> {
    let mut gaps = cache.history_gaps(key, range)?;
    gaps.retain(|gap| can_contain_candle(key, gap));
    Ok(gaps)
}

fn page_limit(key: &MarketKey, from: i64, to: i64) -> usize {
    let slot = if key.period.minutes > 0 {
        60
    } else {
        DAY_SECONDS
    };
    let slots = (to - 1).div_euclid(slot) - from.div_euclid(slot) + 1;
    // The offset can add two preceding rows. Leave another slot for the right witness.
    (slots + EDGE_WITNESS_COUNT as i64).min(MAX_LIMIT as i64) as usize
}

fn is_future(key: &MarketKey, time: i64, now: OffsetDateTime) -> bool {
    if key.period.minutes > 0 {
        return time > now.unix_timestamp();
    }
    OffsetDateTime::from_unix_timestamp(time)
        .is_ok_and(|chart| chart.date() > now.to_timezone(key.timezone()).date())
}

async fn fill_gap<F, Fut>(
    cache: &mut Cache,
    key: &MarketKey,
    gap: Range<i64>,
    now: OffsetDateTime,
    provider: &mut Provider<F>,
    fetched: &mut usize,
) -> Result<Option<PreparationReason>, String>
where
    F: FnMut(bool, PrimitiveDateTime, usize) -> Fut,
    Fut: Future<Output = Result<Vec<StoredCandle>, String>>,
{
    if is_future(key, gap.start, now) {
        return Ok(Some(PreparationReason::Unconfirmed));
    }

    let mut next = gap.start;
    let mut prior_source = None;
    let mut leading_gap = None;
    loop {
        let offset = match prior_source {
            Some(source) => key.offset_time(source)?,
            None => provider_anchor(key, next, true)?,
        };
        let count = page_limit(key, next, gap.end);
        let rows = match provider.pull(true, offset, count).await {
            Ok(rows) => rows,
            Err(reason) => return Ok(Some(reason)),
        };
        let first = rows.partition_point(|row| row.candle.time < next);
        let end = rows.partition_point(|row| row.candle.time < gap.end);
        let right = rows
            .get(end)
            .filter(|row| row.source_time <= now.unix_timestamp());
        let mut page = rows[first..end].to_vec();
        // A returned row before the lower bound establishes that we did not
        // start before the available history. Check once when an offset after a
        // session break only returned later rows.
        let mut verified_start = next;
        if let Some(first_forward) = rows
            .first()
            .filter(|row| prior_source.is_none() && first == 0 && row.candle.time > next)
        {
            let offset = provider_anchor(key, next, false)?;
            leading_gap = match provider.pull(false, offset, EDGE_WITNESS_COUNT).await {
                Ok(witness) => {
                    let reached_start = witness.iter().any(|row| {
                        row.candle.time <= next && row.source_time <= now.unix_timestamp()
                    });
                    // The backward offset can also return an in-range row omitted
                    // by the forward page. Keep it before certifying that interval.
                    page.splice(
                        0..0,
                        witness.into_iter().filter(|row| {
                            row.candle.time >= next
                                && row.candle.time < first_forward.candle.time.min(gap.end)
                        }),
                    );
                    (!reached_start).then_some(PreparationReason::ProviderEmpty)
                }
                Err(reason) => Some(reason),
            };
            if leading_gap.is_some() {
                let Some(first) = page.first() else {
                    return Ok(leading_gap);
                };
                verified_start = first.candle.time;
            }
        }
        let page_count = page.len();
        keep_confirmed(key, &mut page, now, right.map(|row| row.source_time));
        let trimmed = page.len() < page_count;

        if right.is_some() && !trimmed {
            *fetched += cache.save_window(key, &page, (verified_start, gap.end - 1))?;
            return Ok(leading_gap);
        }
        let Some(last) = page.last() else {
            let reason = if trimmed || is_future(key, gap.end - 1, now) {
                PreparationReason::Unconfirmed
            } else {
                PreparationReason::ProviderEmpty
            };
            return Ok(Some(reason));
        };
        *fetched += cache.save_window(key, &page, (verified_start, last.candle.time))?;
        if trimmed {
            return Ok(Some(PreparationReason::Unconfirmed));
        }
        next = last.candle.time + 1;
        if !can_contain_candle(key, &(next..gap.end)) {
            return Ok(leading_gap);
        }
        if rows.len() < count {
            // A short page does not prove a gap has no bars. Keep the prefix
            // without immediately re-polling the same unverified provider tail.
            return Ok(Some(leading_gap.unwrap_or_else(|| {
                if is_future(key, gap.end - 1, now) {
                    PreparationReason::Unconfirmed
                } else {
                    PreparationReason::ProviderEmpty
                }
            })));
        }
        prior_source = Some(last.source_time);
    }
}

async fn prepare<F, Fut>(
    cache: &mut Cache,
    key: &MarketKey,
    range: Range<i64>,
    now: OffsetDateTime,
    mut progress: Progress,
    fetch: F,
) -> Result<MarketHistoryPreparation, String>
where
    F: FnMut(bool, PrimitiveDateTime, usize) -> Fut,
    Fut: Future<Output = Result<Vec<StoredCandle>, String>>,
{
    let mut provider = Provider {
        fetch,
        requests: 0,
        deadline: Instant::now() + REQUEST_BUDGET,
    };
    for gap in history_gaps(cache, key, &range)? {
        if let Some(reason) =
            fill_gap(cache, key, gap, now, &mut provider, &mut progress.fetched).await?
        {
            progress.reason = Some(reason);
            if matches!(
                reason,
                PreparationReason::ProviderError | PreparationReason::Limit
            ) {
                break;
            }
        }
    }
    progress.requests = provider.requests;
    Ok(progress.finish(key, range.clone(), &history_gaps(cache, key, &range)?))
}

#[tauri::command]
pub async fn prepare_market_history(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    trade_sessions: Option<ChartTradeSessions>,
    from: i64,
    to: i64,
) -> Result<MarketHistoryPreparation, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    if from >= to
        || OffsetDateTime::from_unix_timestamp(from).is_err()
        || OffsetDateTime::from_unix_timestamp(to).is_err()
    {
        return Err("请选择有效的历史行情起止时间".into());
    }
    let _guard = PREPARING.lock().await;
    let range = from..to;
    let now = OffsetDateTime::now_utc();
    let mut cache = Cache::open(&data_directory(&app)?.join("market.sqlite3"))?;
    let gaps = history_gaps(&cache, &key, &range)?;
    let mut progress = Progress {
        cached: cache.history_count(&key, &range)?,
        ..Progress::default()
    };
    if gaps.is_empty() {
        return Ok(progress.finish(&key, range, &gaps));
    }
    if is_future(&key, from, now) {
        progress.reason = Some(PreparationReason::Unconfirmed);
        return Ok(progress.finish(&key, range, &gaps));
    }
    let Some(quotes) = existing_quote_context(&state).await else {
        progress.reason = Some(PreparationReason::Offline);
        return Ok(progress.finish(&key, range, &gaps));
    };
    let key = &key;
    let quotes = &quotes;
    prepare(
        &mut cache,
        key,
        range,
        now,
        progress,
        |forward, offset, count| async move {
            let bars = history_page_at(quotes, key, forward, Some(offset), count).await?;
            bars.into_iter()
                .map(|bar| {
                    key.candle(bar)
                        .ok_or_else(|| "长桥历史行情返回了无效 K 线".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use std::{collections::VecDeque, future::ready};

    use time::macros::{date, datetime, time};

    use super::*;
    use crate::market::{Candle, CandleTradeSession};

    fn row(time: i64) -> StoredCandle {
        StoredCandle {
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
        }
    }

    #[tokio::test]
    async fn lower_witness_supplies_an_in_range_row_before_a_sparse_forward_page() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("AAPL.US", "1m").unwrap();
        let base = datetime!(2026-07-01 13:30 UTC).unix_timestamp();
        let range = base + 1..base + 180;
        let now = datetime!(2026-07-01 16:00 UTC);
        let mut pages = VecDeque::from([
            (
                true,
                time!(09:29),
                6,
                vec![row(base + 120), row(base + 180)],
            ),
            (false, time!(09:31), 3, vec![row(base), row(base + 60)]),
        ]);
        let report = prepare(
            &mut cache,
            &key,
            range.clone(),
            now,
            Progress::default(),
            |forward, offset, count| {
                let (is_forward, expected_time, expected_count, rows) = pages.pop_front().unwrap();
                assert_eq!(
                    (forward, offset.time(), count),
                    (is_forward, expected_time, expected_count)
                );
                ready(Ok(rows))
            },
        )
        .await
        .unwrap();
        assert_eq!(report.status, PreparationStatus::Complete);
        assert_eq!(report.fetched, 2);
        assert_eq!(report.requests, 2);
        let rows = cache
            .read_verified_history(&key, base + 120, Some(range.start), 10)
            .unwrap()
            .0;
        assert_eq!(
            rows.iter().map(|row| row.candle.time).collect::<Vec<_>>(),
            [base + 60, base + 120]
        );
    }

    #[tokio::test]
    async fn calendar_labels_do_not_force_a_redundant_probe_after_the_last_daily_bar() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("700.HK", "1D").unwrap();
        let label = datetime!(2026-12-01 00:00 UTC).unix_timestamp();
        let range = label..label + DAY_SECONDS;
        let now = datetime!(2026-12-02 00:00 UTC);
        let mut candle = row(label);
        candle.source_time = label - 8 * 3600;
        let report = prepare(
            &mut cache,
            &key,
            range.clone(),
            now,
            Progress::default(),
            |forward, offset, count| {
                assert!(forward);
                assert_eq!(offset.date(), date!(2026 - 11 - 30));
                assert_eq!(count, 4);
                ready(Ok(vec![candle]))
            },
        )
        .await
        .unwrap();
        assert_eq!(report.status, PreparationStatus::Complete);
        assert_eq!(report.requests, 1);
        assert_eq!(report.fetched, 1);

        let cached = cache.history_count(&key, &range).unwrap();
        let report = prepare(&mut cache, &key, range, now, Progress { cached, ..Progress::default() }, |_, _, _| {
            panic!("a verified daily bar with no possible trailing labels needs no provider request");
            #[allow(unreachable_code)]
            ready(Ok(Vec::new()))
        }).await.unwrap();
        assert_eq!(report.status, PreparationStatus::Complete);
        assert_eq!(report.cached, 1);
        assert_eq!(report.requests, 0);
    }

    #[tokio::test]
    async fn short_tail_keeps_the_confirmed_prefix_and_leaves_the_remainder_unproved() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("AAPL.US", "1m").unwrap();
        let base = datetime!(2026-07-01 13:30 UTC).unix_timestamp();
        let now = datetime!(2026-07-01 15:15 UTC);
        let range = base..now.unix_timestamp() + 60;
        let report = prepare(
            &mut cache,
            &key,
            range.clone(),
            now,
            Progress::default(),
            |forward, _, _| {
                assert!(forward);
                ready(Ok(vec![row(base), row(base + 60)]))
            },
        )
        .await
        .unwrap();
        assert_eq!(report.status, PreparationStatus::Partial);
        assert_eq!(report.reason, Some(PreparationReason::Unconfirmed));
        assert_eq!(report.requests, 1);
        assert_eq!(report.fetched, 2);
        assert_eq!(
            history_gaps(&cache, &key, &range).unwrap(),
            [base + 61..range.end]
        );
    }

    #[tokio::test]
    async fn a_real_successor_can_confirm_its_predecessor_but_not_the_open_bar() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("AAPL.US", "1m").unwrap();
        let base = datetime!(2026-07-01 13:30 UTC).unix_timestamp();
        let now = datetime!(2026-07-01 13:32 UTC);
        let fetch = |_, _, _| ready(Ok(vec![row(base), row(base + 60), row(base + 120)]));
        let range = base..base + 120;
        let report = prepare(
            &mut cache,
            &key,
            range.clone(),
            now,
            Progress::default(),
            fetch,
        )
        .await
        .unwrap();
        assert_eq!(report.status, PreparationStatus::Complete);
        assert_eq!(report.fetched, 2);
        assert!(history_gaps(&cache, &key, &range).unwrap().is_empty());

        let extended = base..base + 180;
        let report = prepare(
            &mut cache,
            &key,
            extended.clone(),
            now,
            Progress {
                cached: 2,
                ..Progress::default()
            },
            fetch,
        )
        .await
        .unwrap();
        assert_eq!(report.status, PreparationStatus::Partial);
        assert_eq!(report.reason, Some(PreparationReason::Unconfirmed));
        assert_eq!(report.fetched, 0);
        assert_eq!(
            history_gaps(&cache, &key, &extended).unwrap(),
            [base + 120..base + 180]
        );
    }

    #[test]
    fn provider_duplicates_must_agree_before_a_page_can_prove_coverage() {
        let first = row(30);
        assert_eq!(ordered_page(vec![first, row(20), first]).unwrap().len(), 2);
        let mut conflict = first;
        conflict.candle.close = 5.75;
        assert_eq!(
            ordered_page(vec![first, conflict]).err(),
            Some(PreparationReason::ProviderError)
        );
    }
}
