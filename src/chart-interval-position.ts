import { MismatchDirection, type IChartApi, type ISeriesApi } from 'lightweight-charts';
import { anchorBar } from './chart-history';
import type { Candle, Dataset } from './data';
import { chartLocalTime, chartTimeValue, exchangeClock } from './exchange-time';
import { loadMarketHistoryWindow, marketError, marketPeriodSeconds, type MarketSelection } from './market-feed';
import { replayBarClose } from './multi-chart-replay-time';

interface IntervalChart {
  chart: IChartApi;
  priceSeries: ISeriesApi<'Candlestick'>;
}

export interface ChartIntervalPosition {
  symbol: string;
  time: number;
  tradingDate: string;
  calendar: boolean;
  span: number;
  offset: number;
}

const day = 86_400;
const missingPosition = '切换周期后未找到原历史位置。';
const historyRequests = new Map<string, ReturnType<typeof loadMarketHistoryWindow>>();

function tradingDate(dataset: Dataset, bar: Candle) {
  if (dataset.interval >= day) return new Date(bar.time * 1000).toISOString().slice(0, 10);
  const clock = exchangeClock(dataset);
  const local = chartTimeValue(bar.time, clock);
  const date = local.slice(0, 10);
  if (clock.zone === 'America/New_York' && local.slice(11, 16) >= '20:00'
    && (bar.tradeSession === 'overnight' || (!bar.tradeSession && dataset.marketTradeSessions === 'all'))) {
    return new Date(Date.parse(`${date}T00:00:00Z`) + day * 1000).toISOString().slice(0, 10);
  }
  return date;
}

export function captureChartIntervalPosition(view: IntervalChart, dataset: Dataset, includeRightEdge = false): ChartIntervalPosition | undefined {
  if (dataset.priceBasis) return;
  const scale = view.chart.timeScale();
  const range = scale.getVisibleLogicalRange();
  const tail = dataset.candles.at(-1);
  if (!range || !tail || !Number.isFinite(range.from) || !Number.isFinite(range.to) || range.from >= range.to) return;
  const lastIndex = scale.timeToIndex(tail.time, false);
  if (lastIndex === null || (!includeRightEdge && range.to >= lastIndex - 0.5)) return;
  const anchor = view.priceSeries.dataByIndex(Math.ceil(range.from), MismatchDirection.NearestRight);
  if (!anchor || typeof anchor.time !== 'number') return;
  const sample = anchorBar(dataset.candles, anchor.time)?.bar;
  const anchorIndex = scale.timeToIndex(anchor.time as Candle['time'], false);
  if (anchorIndex === null || anchorIndex > range.to || sample?.time !== anchor.time) return;
  return { symbol: dataset.name, time: anchor.time, tradingDate: tradingDate(dataset, sample),
    calendar: dataset.interval >= day, span: range.to - range.from, offset: Math.min(1, anchorIndex - range.from) };
}

function targetTime(dataset: Dataset, position: ChartIntervalPosition) {
  if (dataset.interval >= day) return Date.parse(`${position.tradingDate}T00:00:00Z`) / 1000;
  if (!position.calendar) return position.time;
  const clock = exchangeClock(dataset);
  if (clock.zone === 'America/New_York' && dataset.marketTradeSessions === 'all') {
    const prior = new Date(Date.parse(`${position.tradingDate}T00:00:00Z`) - day * 1000).toISOString().slice(0, 10);
    return chartLocalTime(`${prior}T20:00`, clock);
  }
  return chartLocalTime(`${position.tradingDate}T00:00`, clock);
}

function candleEnd(dataset: Dataset, bar: Candle) {
  if (dataset.interval <= day * 7) return dataset.interval < day ? replayBarClose(dataset, bar) : bar.time + dataset.interval;
  const next = new Date(bar.time * 1000);
  const months = dataset.interval === marketPeriodSeconds('1Y') ? 12 : dataset.interval === marketPeriodSeconds('1Q') ? 3 : 1;
  next.setUTCDate(1);
  return next.setUTCMonth(next.getUTCMonth() + months) / 1000;
}

function targetBar(dataset: Dataset, position: ChartIntervalPosition, time = targetTime(dataset, position)) {
  if (dataset.name !== position.symbol || dataset.priceBasis || time === undefined || !Number.isFinite(time)) return;
  const target = anchorBar(dataset.candles, time);
  if (!target) return;
  if (target.bar.time === time) return target.bar;
  const previous = target.boundary === 'after' ? target.bar : dataset.candles[target.index - 1];
  if (previous && time < (candleEnd(dataset, previous) ?? previous.time)) return previous;
  // A finer interval can start after the anchor, for example after a session break.
  // Require the same trading date so a gap in the cache cannot jump to a later session.
  if ((!target.boundary || (target.boundary === 'before' && position.calendar)) && dataset.interval < day
    && tradingDate(dataset, target.bar) === position.tradingDate) return target.bar;
}

export function restoreChartIntervalPosition(view: IntervalChart, dataset: Dataset, position: ChartIntervalPosition) {
  const target = targetBar(dataset, position);
  const tail = dataset.candles.at(-1);
  if (!target || !tail) return false;
  const scale = view.chart.timeScale();
  const index = scale.timeToIndex(target.time, false);
  const lastIndex = scale.timeToIndex(tail.time, false);
  if (index === null || lastIndex === null || view.priceSeries.dataByIndex(index)?.time !== target.time) return false;
  const from = index - position.offset;
  const to = Math.min(from + position.span, lastIndex + 3);
  if (to <= from) return false;
  view.chart.timeScale().setVisibleLogicalRange({ from, to });
  return true;
}

export async function loadChartIntervalHistory(dataset: Dataset, selection: MarketSelection, position: ChartIntervalPosition, signal: AbortSignal) {
  signal.throwIfAborted();
  const anchor = targetTime(dataset, position);
  if (!anchor || !Number.isSafeInteger(anchor) || anchor < 0 || dataset.demo || dataset.priceBasis
    || dataset.name !== position.symbol || dataset.name !== selection.symbol || dataset.interval !== marketPeriodSeconds(selection.period)
    || (dataset.marketTradeSessions ?? 'intraday') !== (selection.tradeSessions ?? 'intraday')) {
    return { warning: missingPosition };
  }
  const before = 600;
  const after = Math.min(900, Math.max(120, Math.ceil(position.span) + 20));
  const key = JSON.stringify([selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', anchor, before, after]);
  let pending = historyRequests.get(key);
  if (!pending) {
    pending = loadMarketHistoryWindow(selection, anchor, before, after).finally(() => historyRequests.delete(key));
    historyRequests.set(key, pending);
  }
  try {
    const result = await new Promise<Awaited<typeof pending>>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
    signal.throwIfAborted();
    const historical = { ...dataset, candles: result.candles };
    if (targetBar(historical, position, anchor)) return { dataset: historical, warning: result.warning };
    return { warning: result.warning ?? missingPosition };
  } catch (error) {
    signal.throwIfAborted();
    return { warning: marketError(error) || missingPosition };
  }
}
