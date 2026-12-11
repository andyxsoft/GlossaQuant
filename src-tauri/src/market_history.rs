use serde::Serialize;
use tauri::{AppHandle, State};
use time::{OffsetDateTime, PrimitiveDateTime, Time};
use time_tz::OffsetDateTimeExt;

use super::{
    cache::{HistoryWindow, StoredCandle},
    chart_history::ChartHistory,
    data_directory, existing_chart_history, Cache, Candle, ChartTradeSessions, MarketKey,
    MarketState, MAX_LIMIT,
};

const OFFSET_PADDING: usize = 2;
const MAX_WINDOW_SIDE: usize = MAX_LIMIT - OFFSET_PADDING;

#[derive(Serialize)]
pub struct MarketHistoryWindow {
    candles: Vec<Candle>,
    cached: usize,
    fetched: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

#[derive(Serialize)]
pub struct MarketHistoryPage {
    candles: Vec<Candle>,
    exhausted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

pub(super) fn provider_anchor(
    key: &MarketKey,
    chart_epoch: i64,
    forward: bool,
) -> Result<PrimitiveDateTime, String> {
    let chart_time =
        OffsetDateTime::from_unix_timestamp(chart_epoch).map_err(|_| "行情时间超出可用范围")?;
    if key.period.minutes == 0 {
        // Calendar candles keep their market trading date as midnight UTC in the chart.
        let date = if forward {
            chart_time.date().previous_day()
        } else if chart_time.time() == Time::MIDNIGHT {
            Some(chart_time.date())
        } else {
            chart_time.date().next_day()
        };
        return date
            .map(|date| date.with_time(Time::MIDNIGHT))
            .ok_or_else(|| "行情日期超出可用范围".into());
    }
    let minute = chart_epoch.div_euclid(60) * 60;
    // The service accepts only minute precision. Leave room for either inclusive or
    // exclusive offset behavior and filter the response against the exact chart time.
    let boundary = if forward {
        minute - 60
    } else if minute < chart_epoch {
        minute + 60
    } else {
        minute
    };
    key.offset_time(boundary)
}

async fn fill_side(
    history: &ChartHistory,
    cache: &mut Cache,
    key: &MarketKey,
    forward: bool,
    boundary: i64,
    covered_edge: i64,
    count: usize,
    now: OffsetDateTime,
) -> Result<usize, String> {
    let offset = provider_anchor(key, boundary, forward)?;
    let rows = history
        .rows(key, forward, Some(offset), count + OFFSET_PADDING)
        .await?;
    store_side(
        cache,
        key,
        forward,
        boundary,
        covered_edge,
        count,
        now,
        rows,
    )
}

fn store_side(
    cache: &mut Cache,
    key: &MarketKey,
    forward: bool,
    boundary: i64,
    covered_edge: i64,
    count: usize,
    now: OffsetDateTime,
    mut rows: Vec<StoredCandle>,
) -> Result<usize, String> {
    rows.retain(|row| {
        key.past_period_end(row.source_time, now)
            && if forward {
                row.candle.time >= boundary
            } else {
                row.candle.time < boundary
            }
    });
    if rows.len() > count {
        if forward {
            rows.truncate(count);
        } else {
            rows.drain(..rows.len() - count);
        }
    }
    let bounds = if forward {
        rows.last().map(|last| (covered_edge, last.candle.time))
    } else {
        rows.first().map(|first| (first.candle.time, covered_edge))
    };
    if let Some(bounds) = bounds {
        return cache.save_window(key, &rows, bounds);
    }
    Ok(0)
}

fn response(
    window: HistoryWindow,
    before: usize,
    after: usize,
    cached: usize,
    fetched: usize,
    warning: Option<String>,
) -> Result<MarketHistoryWindow, String> {
    let warning = warning.or_else(|| {
        (window.before.len() < before || window.after.len() < after).then(|| {
            format!(
                "指定日期前后只有部分已确认行情（前 {} 根，后 {} 根）。",
                window.before.len(),
                window.after.len()
            )
        })
    });
    let candles: Vec<_> = window
        .before
        .into_iter()
        .chain(window.after)
        .map(|row| row.candle)
        .collect();
    if candles.is_empty() {
        return Err(warning.unwrap_or_else(|| "指定日期附近没有已确认行情".into()));
    }
    Ok(MarketHistoryWindow {
        candles,
        cached,
        fetched,
        warning,
    })
}

fn validate_request(
    key: &MarketKey,
    anchor: i64,
    before: usize,
    after: usize,
    now: OffsetDateTime,
) -> Result<(), String> {
    let chart_time =
        OffsetDateTime::from_unix_timestamp(anchor).map_err(|_| "请选择有效的当前或过去日期")?;
    let future = if key.period.minutes == 0 {
        chart_time.date() > now.to_timezone(key.timezone()).date()
    } else {
        chart_time > now
    };
    if future {
        return Err("请选择有效的当前或过去日期".into());
    }
    if before > MAX_WINDOW_SIDE || after > MAX_WINDOW_SIDE || before + after == 0 {
        return Err(format!(
            "指定日期前后每侧最多读取 {MAX_WINDOW_SIDE} 根 K 线"
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn load_market_history_before(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    anchor: i64,
    limit: usize,
    trade_sessions: Option<ChartTradeSessions>,
) -> Result<MarketHistoryPage, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    let now = OffsetDateTime::now_utc();
    validate_request(&key, anchor, limit, 0, now)?;

    let mut cache = Cache::open(&data_directory(&app)?.join("market.sqlite3"))?;
    let mut window = cache.read_window(&key, anchor, limit, 0)?;
    let missing = limit - window.before.len();
    let mut exhausted = false;
    let mut warning = None;
    if missing > 0 {
        if let Some(history) = existing_chart_history(&state).await {
            match fill_side(
                &history,
                &mut cache,
                &key,
                false,
                window.start,
                window.start,
                missing,
                now,
            )
            .await
            {
                Ok(_) => {
                    window = cache.read_window(&key, anchor, limit, 0)?;
                    exhausted = window.before.len() < limit;
                }
                Err(error) => warning = Some(error),
            }
        } else {
            warning = Some("长桥行情尚未连接，当前仅显示已缓存的历史 K 线。".into());
        }
    }
    Ok(MarketHistoryPage {
        candles: window.before.into_iter().map(|row| row.candle).collect(),
        exhausted,
        warning,
    })
}

#[tauri::command]
pub async fn load_market_history_window(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    period: String,
    anchor: i64,
    before: usize,
    after: usize,
    trade_sessions: Option<ChartTradeSessions>,
) -> Result<MarketHistoryWindow, String> {
    let key = MarketKey::parse_chart(&symbol, &period, trade_sessions.unwrap_or_default())?;
    let now = OffsetDateTime::now_utc();
    validate_request(&key, anchor, before, after, now)?;

    let mut cache = Cache::open(&data_directory(&app)?.join("market.sqlite3"))?;
    let original = cache.read_window(&key, anchor, before, after)?;
    let cached = original.before.len() + original.after.len();
    let missing_before = before - original.before.len();
    let missing_after = after - original.after.len();
    if missing_before == 0 && missing_after == 0 {
        return response(original, before, after, cached, 0, None);
    }
    let Some(history) = existing_chart_history(&state).await else {
        return response(
            original,
            before,
            after,
            cached,
            0,
            Some("长桥行情尚未连接，当前仅显示已缓存的指定日期附近行情。".into()),
        );
    };

    let mut fetched = 0;
    let mut warning = None;
    if missing_before > 0 {
        match fill_side(
            &history,
            &mut cache,
            &key,
            false,
            original.start,
            original.start,
            missing_before,
            now,
        )
        .await
        {
            Ok(count) => fetched += count,
            Err(error) => warning = Some(error),
        }
    }
    if missing_after > 0 {
        let (boundary, covered_edge) = if original.after.is_empty() {
            (anchor, anchor)
        } else {
            (original.end + 1, original.end)
        };
        match fill_side(
            &history,
            &mut cache,
            &key,
            true,
            boundary,
            covered_edge,
            missing_after,
            now,
        )
        .await
        {
            Ok(count) => fetched += count,
            Err(error) => {
                warning.get_or_insert(error);
            }
        }
    }
    response(
        cache.read_window(&key, anchor, before, after)?,
        before,
        after,
        cached,
        fetched,
        warning,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::CandleTradeSession;
    use time::macros::{date, datetime, time};

    fn row(time: i64) -> StoredCandle {
        StoredCandle {
            candle: Candle {
                time,
                open: 5.0,
                high: 5.0,
                low: 5.0,
                close: 5.0,
                volume: 0,
                trade_session: CandleTradeSession::Regular,
            },
            source_time: time,
        }
    }

    #[test]
    fn converts_intraday_and_calendar_offsets_in_their_own_coordinates() {
        let intraday = MarketKey::parse("AAPL.US", "1m").unwrap();
        let precise = datetime!(2026-07-01 13:30:00 UTC).unix_timestamp();
        assert_eq!(
            provider_anchor(&intraday, precise, false).unwrap().time(),
            time!(09:30)
        );
        assert_eq!(
            provider_anchor(&intraday, precise, true).unwrap().time(),
            time!(09:29)
        );
        assert_eq!(
            provider_anchor(&intraday, precise + 1, false)
                .unwrap()
                .time(),
            time!(09:31)
        );
        let winter = datetime!(2026-12-01 14:30 UTC).unix_timestamp();
        assert_eq!(
            provider_anchor(&intraday, winter, false).unwrap().time(),
            time!(09:30)
        );

        let daily = MarketKey::parse("AAPL.US", "1D").unwrap();
        let trading_label = datetime!(2026-12-01 00:00 UTC).unix_timestamp();
        assert_eq!(
            provider_anchor(&daily, trading_label, false)
                .unwrap()
                .date(),
            date!(2026 - 12 - 01)
        );
        assert_eq!(
            provider_anchor(&daily, trading_label, true).unwrap().date(),
            date!(2026 - 11 - 30)
        );
    }

    #[test]
    fn calendar_today_uses_market_date_and_future_dates_are_rejected() {
        let hk = MarketKey::parse("700.HK", "1D").unwrap();
        let us = MarketKey::parse("AAPL.US", "1D").unwrap();
        let now = datetime!(2026-12-08 17:00 UTC);
        let hk_today = datetime!(2026-12-09 00:00 UTC).unix_timestamp();
        assert!(validate_request(&hk, hk_today, 240, 400, now).is_ok());
        assert!(validate_request(&us, hk_today, 240, 400, now).is_err());
        assert!(validate_request(&hk, hk_today, 1_000, 1, now).is_err());
    }

    #[test]
    fn archived_gap_does_not_count_toward_latest_or_anchored_windows() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("fixture.sqlite3")).unwrap();
        let key = MarketKey::parse("AAPL.US", "1D").unwrap();
        cache.save(&key, &[row(1_000), row(1_100)]).unwrap();
        cache
            .save_window(&key, &[row(100), row(150)], (100, 180))
            .unwrap();

        let gap = cache.read_window(&key, 500, 3, 3).unwrap();
        assert!(gap.before.is_empty() && gap.after.is_empty());
        let archived = cache.read_window(&key, 180, 3, 3).unwrap();
        assert_eq!(archived.before.len(), 2);
        assert!(archived.after.is_empty());
        assert_eq!(cache.read(&key, 8).unwrap().len(), 2);

        cache
            .save_window(&key, &[row(220), row(300)], (180, 300))
            .unwrap();
        let holiday_window = cache.read_window(&key, 180, 3, 3).unwrap();
        let matched = response(holiday_window, 3, 3, 4, 0, None).unwrap();
        assert_eq!(
            matched
                .candles
                .iter()
                .map(|bar| bar.time)
                .collect::<Vec<_>>(),
            [100, 150, 220, 300]
        );
        assert!(matched.warning.is_some());
        let exact = cache.read_window(&key, 220, 1, 1).unwrap();
        assert_eq!(exact.before[0].candle.time, 150);
        assert_eq!(exact.after[0].candle.time, 220);
    }

    #[test]
    fn overlapping_archive_reuses_rows_when_normal_history_reaches_them() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("fixture.sqlite3")).unwrap();
        let key = MarketKey::parse("AAPL.US", "5m").unwrap();
        cache.save(&key, &[row(1_000), row(1_100)]).unwrap();
        assert_eq!(
            cache
                .save_window(&key, &[row(950), row(1_000)], (950, 1_000))
                .unwrap(),
            1
        );
        assert_eq!(cache.read(&key, 8).unwrap().len(), 2);
        assert_eq!(cache.save(&key, &[row(950)]).unwrap(), 1);
        assert_eq!(cache.save(&key, &[row(950)]).unwrap(), 0);
        assert_eq!(cache.read(&key, 8).unwrap().len(), 3);
        let boundary = cache.read_window(&key, 1_000, 8, 8).unwrap();
        assert_eq!(boundary.before.len() + boundary.after.len(), 3);
    }

    #[test]
    fn backward_pages_exclude_inclusive_cursor_and_disconnected_archive() {
        let directory = tempfile::tempdir().unwrap();
        let mut cache = Cache::open(&directory.path().join("fixture.sqlite3")).unwrap();
        let key = MarketKey::parse("HSTECH.HK", "5m").unwrap();
        let now = datetime!(2026-12-08 08:00 UTC);
        let anchor = datetime!(2026-12-08 02:30 UTC).unix_timestamp();
        let interval = 300;
        let separate = anchor - 10 * interval;
        cache
            .save(&key, &[row(anchor), row(anchor + interval)])
            .unwrap();
        cache
            .save_window(&key, &[row(separate)], (separate, separate))
            .unwrap();

        let mut cursor = anchor;
        for page in 1..=2 {
            let provider_rows = (0..=3)
                .rev()
                .map(|offset| row(cursor - offset * interval))
                .collect();
            assert_eq!(
                store_side(
                    &mut cache,
                    &key,
                    false,
                    cursor,
                    cursor,
                    2,
                    now,
                    provider_rows
                )
                .unwrap(),
                2
            );
            let window = cache.read_window(&key, cursor, 2, 0).unwrap();
            assert_eq!(window.before[0].candle.time, anchor - 2 * page * interval);
            assert_eq!(window.before[1].candle.time, cursor - interval);
            cursor = window.before[0].candle.time;
        }
        assert!(cache
            .read_window(&key, cursor, 2, 0)
            .unwrap()
            .before
            .is_empty());
        let older = cursor - interval;
        let short = vec![row(older), row(cursor)];
        assert_eq!(
            store_side(&mut cache, &key, false, cursor, cursor, 2, now, short).unwrap(),
            1
        );
        let window = cache.read_window(&key, cursor, 2, 0).unwrap();
        assert_eq!(window.before.len(), 1);
        assert_eq!(window.before[0].candle.time, older);
    }
}
