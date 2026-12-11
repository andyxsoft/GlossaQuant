use std::future::Future;

use tauri::{AppHandle, State};
use time::OffsetDateTime;

use super::{
    alert_quote_session, cache::StoredCandle, data_directory, history, Cache, Candle,
    ChartTradeSessions, MarketKey, MarketState, MAX_LIMIT,
};

const TAIL_LIMIT: usize = 32;
const MAX_ANCHORED_CANDLES: usize = 10_000;
const MAX_BACKFILL_PAGES: usize = MAX_ANCHORED_CANDLES / (MAX_LIMIT - 1) + 1;
const MISSING_ORIGIN: &str = "找不到脚本提醒的起始 K 线，无法继续计算。";
const WINDOW_TOO_LONG: &str = "脚本提醒的样本已超过 10,000 根 K 线。";

pub(crate) fn supports_realtime(period: &str) -> bool {
    super::MarketPeriod::parse(period).is_ok_and(|period| period.minutes > 0)
}

pub(crate) async fn configure_script_alert_stream(
    app: AppHandle,
    state: State<'_, MarketState>,
    selections: Vec<super::secondary::SecondarySelection>,
) -> Result<Vec<super::secondary::SecondarySubscription>, String> {
    super::secondary::set_secondary_chart_subscriptions(
        app,
        state,
        selections,
        Some(super::secondary::SCRIPT_ALERT_OWNER.into()),
    )
    .await
}

#[tauri::command]
pub async fn read_script_alert_sample(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    trade_sessions: Option<ChartTradeSessions>,
    limit: Option<usize>,
    from: Option<i64>,
) -> Result<Vec<Candle>, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    if let Some(from) = from {
        let now = OffsetDateTime::now_utc();
        let time = OffsetDateTime::from_unix_timestamp(from).map_err(|_| MISSING_ORIGIN)?;
        if time > now {
            return Err(MISSING_ORIGIN.into());
        }
    }
    let (quotes, _) = alert_quote_session(&app, &state)
        .await
        .ok_or("长桥行情尚未连接，无法更新脚本提醒。")?;
    let mut cache = Cache::open(&data_directory(&app)?.join("market.sqlite3"))?;
    sample(
        &mut cache,
        &key,
        limit.unwrap_or(MAX_LIMIT).clamp(1, MAX_LIMIT),
        from,
        OffsetDateTime::now_utc(),
        |anchor, count| history(&quotes, &key, false, anchor, count),
    )
    .await
    .map_err(|error| match error.as_str() {
        MISSING_ORIGIN => "scriptAlertHistoryOriginMissing".into(),
        WINDOW_TOO_LONG => "scriptAlertHistoryLimit".into(),
        _ => error,
    })
}

async fn sample<F>(
    cache: &mut Cache,
    key: &MarketKey,
    limit: usize,
    from: Option<i64>,
    now: OffsetDateTime,
    mut fetch: impl FnMut(Option<i64>, usize) -> F,
) -> Result<Vec<Candle>, String>
where
    F: Future<Output = Result<Vec<StoredCandle>, String>>,
{
    let cached = cache.latest_stored(key)?;
    let head_count = if from.is_none() && cached.is_none() {
        (limit + TAIL_LIMIT).min(MAX_LIMIT)
    } else {
        TAIL_LIMIT
    };
    let mut tail = fetch(None, head_count).await?;
    keep_confirmed(key, &mut tail, now, None);
    let (Some(oldest), Some(newest)) = (tail.first(), tail.last()) else {
        return Err("长桥没有返回已确认的脚本提醒行情。".into());
    };
    let head = newest.candle.time;
    if cached.is_some_and(|row| row.candle.time > head && key.past_period_end(row.source_time, now))
    {
        return Err("长桥返回的脚本提醒行情落后于本地已确认行情。".into());
    }
    cache.save_window(key, &tail, (oldest.candle.time, head))?;

    let read_limit = from.map_or(limit, |_| MAX_ANCHORED_CANDLES + 1);
    for page in 0..=MAX_BACKFILL_PAGES {
        let (rows, covered_start) = cache.read_verified_history(key, head, from, read_limit)?;
        if from.is_some() && rows.len() >= read_limit {
            return Err(WINDOW_TOO_LONG.into());
        }
        let Some(first) = rows.first() else {
            return Err(MISSING_ORIGIN.into());
        };
        match from {
            Some(origin) if first.candle.time == origin => return Ok(candles(rows)),
            Some(origin) if origin >= covered_start => return Err(MISSING_ORIGIN.into()),
            None if rows.len() >= read_limit => return Ok(candles(rows)),
            _ => {}
        }
        if page == MAX_BACKFILL_PAGES {
            break;
        }

        // Query at the boundary, then exclude it. Either offset interpretation starts
        // at the immediately preceding candle, allowing proof of a continuous range.
        let count = from.map_or_else(|| (limit - rows.len() + 1).min(MAX_LIMIT), |_| MAX_LIMIT);
        let mut earlier = fetch(Some(first.source_time), count).await?;
        earlier.retain(|row| row.candle.time < first.candle.time);
        let page_count = earlier.len();
        keep_confirmed(key, &mut earlier, now, Some(first.source_time));
        if earlier.len() != page_count {
            return Err("脚本提醒的历史 K 线尚未全部确认。".into());
        }
        let Some(oldest) = earlier.first() else {
            return if from.is_some() {
                Err(MISSING_ORIGIN.into())
            } else {
                Ok(candles(rows))
            };
        };
        cache.save_window(key, &earlier, (oldest.candle.time, first.candle.time))?;
    }
    Err("尚未补齐脚本提醒样本所需的长桥历史行情。".into())
}

pub(super) fn keep_confirmed(
    key: &MarketKey,
    rows: &mut Vec<StoredCandle>,
    now: OffsetDateTime,
    successor: Option<i64>,
) {
    let next_sources = rows.iter().skip(1).map(|row| row.source_time).map(Some);
    let first_unconfirmed = rows
        .iter()
        .zip(next_sources.chain(std::iter::once(successor)))
        .position(|(row, next)| {
            // An observed successor can prove an intraday close before the fallback delay.
            let provider_moved_on = key.period.minutes > 0
                && next.is_some_and(|next| {
                    next >= row.source_time + key.period.minutes * 60
                        && next <= now.unix_timestamp()
                });
            !provider_moved_on && !key.past_period_end(row.source_time, now)
        });
    if let Some(index) = first_unconfirmed {
        rows.truncate(index);
    }
}

fn candles(rows: Vec<StoredCandle>) -> Vec<Candle> {
    rows.into_iter().map(|row| row.candle).collect()
}

#[cfg(test)]
mod tests {
    use std::{collections::VecDeque, future::ready};

    use time::macros::datetime;

    use super::*;
    use crate::market::CandleTradeSession;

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

    fn times(candles: &[Candle]) -> Vec<i64> {
        candles.iter().map(|candle| candle.time).collect()
    }

    #[tokio::test]
    async fn cold_then_warm_sample_discards_each_bar_that_has_not_finished() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("market.sqlite3");
        let period = "1m";
        let key = MarketKey::parse_chart(" aapl.us ", period, ChartTradeSessions::All).unwrap();
        let base = datetime!(2026-11-30 16:00 UTC).unix_timestamp();
        let mut extended = row(base + 120);
        extended.candle.trade_session = CandleTradeSession::Post;
        let first_now = OffsetDateTime::from_unix_timestamp(base + 180).unwrap();
        let mut cache = Cache::open(&path).unwrap();
        let first = sample(&mut cache, &key, 2, None, first_now, |anchor, count| {
            assert_eq!((anchor, count), (None, 34));
            ready(Ok(vec![
                row(base),
                row(base + 60),
                extended,
                row(base + 180),
                row(base + 240),
            ]))
        })
        .await
        .unwrap();
        assert_eq!(times(&first), [base + 60, base + 120]);
        assert_eq!(first[1].trade_session, CandleTradeSession::Post);
        let regular = MarketKey::parse("AAPL.US", period).unwrap();
        assert!(cache.latest_stored(&regular).unwrap().is_none());
        assert_eq!(
            cache.latest_stored(&key).unwrap().unwrap().candle.time,
            base + 120
        );
        drop(cache);

        let mut cache = Cache::open(&path).unwrap();
        let next_now = OffsetDateTime::from_unix_timestamp(base + 240).unwrap();
        let next = sample(
            &mut cache,
            &key,
            1,
            Some(first[0].time),
            next_now,
            |anchor, count| {
                assert_eq!((anchor, count), (None, TAIL_LIMIT));
                ready(Ok(vec![extended, row(base + 180), row(base + 240)]))
            },
        )
        .await
        .unwrap();
        assert_eq!(times(&next), [base + 60, base + 120, base + 180]);
    }

    #[tokio::test]
    async fn anchored_read_bridges_separate_verified_windows_before_using_old_rows() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("00700.hk", "5m").unwrap();
        let now = datetime!(2026-12-01 10:00 UTC);
        let base = datetime!(2026-12-01 05:00 UTC).unix_timestamp();
        let at = |index: i64| base + index * 300;
        let bar = |index| row(at(index));
        cache
            .save_window(&key, &[bar(0), bar(1), bar(2)], (at(0), at(2)))
            .unwrap();
        let mut responses = VecDeque::from([
            (None, TAIL_LIMIT, vec![bar(5), bar(6), bar(7)]),
            (Some(at(5)), MAX_LIMIT, vec![bar(2), bar(3), bar(4), bar(5)]),
        ]);
        let first = sample(&mut cache, &key, 1, Some(at(0)), now, |anchor, count| {
            let (expected_anchor, expected_count, page) = responses.pop_front().unwrap();
            assert_eq!((anchor, count), (expected_anchor, expected_count));
            ready(Ok(page))
        })
        .await
        .unwrap();
        assert_eq!(times(&first), (0..=7).map(at).collect::<Vec<_>>());
        assert!(responses.is_empty());

        let missing = sample(
            &mut cache,
            &key,
            1,
            Some(at(0) + 60),
            now,
            |anchor, count| {
                assert_eq!((anchor, count), (None, TAIL_LIMIT));
                ready(Ok(vec![bar(6), bar(7)]))
            },
        )
        .await;
        assert_eq!(missing.err().as_deref(), Some(MISSING_ORIGIN));
    }

    #[tokio::test]
    async fn backfill_does_not_bridge_an_unconfirmed_bar() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("TSLA.US", "1h").unwrap();
        let base = datetime!(2026-12-01 21:00 UTC).unix_timestamp();
        let now = datetime!(2026-12-01 22:10 UTC);
        let mut responses = VecDeque::from([
            vec![row(base + 600), row(base + 4200)],
            vec![row(base - 3600), row(base)],
        ]);
        let result = sample(&mut cache, &key, 2, None, now, |_, _| {
            ready(Ok(responses.pop_front().unwrap()))
        })
        .await;
        assert!(result.is_err());
        let (verified, _) = cache
            .read_verified_history(&key, base + 600, Some(base - 3600), 2)
            .unwrap();
        assert_eq!(times(&candles(verified)), [base + 600]);
    }

    #[tokio::test]
    async fn cached_rows_cannot_fulfill_a_failed_empty_or_regressed_tail() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("TSLA.US", "1h").unwrap();
        let now = datetime!(2026-12-01 22:30 UTC);
        let first = datetime!(2026-12-01 18:30 UTC).unix_timestamp();
        let last = first + 3600;
        cache
            .save_window(&key, &[row(first), row(last)], (first, last))
            .unwrap();

        for response in [
            Err("provider timeout".into()),
            Ok(vec![]),
            Ok(vec![row(first)]),
        ] {
            let mut response = Some(response);
            let result = sample(&mut cache, &key, 2, Some(first), now, |anchor, _| {
                assert_eq!(anchor, None);
                ready(response.take().unwrap())
            })
            .await;
            assert!(result.is_err());
        }
    }

    #[tokio::test]
    async fn calendar_candles_finish_at_the_exchange_boundary_not_utc_midnight() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("AAPL.US", "1d").unwrap();
        let previous = datetime!(2026-11-30 00:00 UTC).unix_timestamp();
        let today = datetime!(2026-12-01 00:00 UTC).unix_timestamp();
        let daily = |time| StoredCandle {
            source_time: time + 3600 * 5,
            ..row(time)
        };
        let early = sample(
            &mut cache,
            &key,
            1,
            None,
            datetime!(2026-12-02 04:59 UTC),
            |_, _| ready(Ok(vec![daily(previous), daily(today)])),
        )
        .await
        .unwrap();
        assert_eq!(times(&early), [previous]);
        let closed = sample(
            &mut cache,
            &key,
            1,
            Some(previous),
            datetime!(2026-12-02 05:00 UTC),
            |_, _| ready(Ok(vec![daily(previous), daily(today)])),
        )
        .await
        .unwrap();
        assert_eq!(times(&closed), [previous, today]);
    }

    #[tokio::test]
    async fn samples_past_the_anchor_capacity_fail_without_sliding_the_origin() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("market.sqlite3")).unwrap();
        let key = MarketKey::parse("TSLA.US", "1m").unwrap();
        let base = datetime!(2026-11-01 22:30 UTC).unix_timestamp();
        let now = datetime!(2026-12-01 22:30 UTC);
        let history: Vec<_> = (0..=MAX_ANCHORED_CANDLES)
            .map(|index| row(base + index as i64 * 60))
            .collect();
        let last = history.last().unwrap();
        cache
            .save_window(&key, &history, (base, last.candle.time))
            .unwrap();
        let result = sample(&mut cache, &key, 2, Some(base), now, |anchor, count| {
            assert_eq!((anchor, count), (None, TAIL_LIMIT));
            ready(Ok(vec![*last]))
        })
        .await;
        assert_eq!(result.err().as_deref(), Some(WINDOW_TOO_LONG));
    }
}
