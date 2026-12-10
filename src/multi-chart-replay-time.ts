import { marketSessionWindow } from './aggregate-market-period';
import type { Candle, Dataset } from './data';
import { chartLocalTime, chartTimeValue, exchangeClock, utcClock, type ChartClock } from './exchange-time';
import { marketPeriods } from './market-periods';

const day = marketPeriods['1D'];
const calendarSteps = new Map<number, { timeframe: string; days: number; months: number }>([
  [day, { timeframe: 'D', days: 1, months: 0 }],
  [marketPeriods['1W'], { timeframe: 'W', days: 7, months: 0 }],
  [marketPeriods['1M'], { timeframe: 'M', days: 0, months: 1 }],
  [marketPeriods['1Q'], { timeframe: '3M', days: 0, months: 3 }],
  [marketPeriods['1Y'], { timeframe: '12M', days: 0, months: 12 }],
]);

function validTime(seconds: number) {
  return Number.isFinite(new Date(seconds * 1000).getTime());
}

function readWallTime(seconds: number, clock: ChartClock) {
  const label = chartTimeValue(seconds, utcClock).slice(0, 16);
  return chartLocalTime(label, clock);
}

function calendarClose(dataset: Dataset, time: number, clock: ChartClock) {
  const step = calendarSteps.get(dataset.interval);
  const { pineTimeframe } = dataset;
  if (!step || time % day !== 0 || (pineTimeframe !== undefined
    && (typeof pineTimeframe !== 'string' || pineTimeframe.replace(/^1([DWM])$/, '$1') !== step.timeframe))) return;

  // Native calendar bars carry a UTC date label. Their exchange date is not
  // obtained by applying a time zone conversion to the label itself.
  const next = new Date((time + step.days * day) * 1000);
  if (step.months) {
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + step.months);
  }
  return readWallTime(next.getTime() / 1000, clock);
}

function sessionClose(dataset: Dataset, bar: Candle, clock: ChartClock) {
  const tradeSession = bar.tradeSession ?? (dataset.marketTradeSessions === 'all' ? undefined : 'regular');
  const session = marketSessionWindow(dataset.name.toUpperCase(), { time: bar.time, tradeSession });
  if (!session) return;

  // The session window uses the anchor's offset. Resolve the wall-clock end
  // against its own offset in case an overnight window crosses a DST change.
  const anchorWallTime = Date.parse(`${chartTimeValue(bar.time, clock)}Z`) / 1000;
  return readWallTime(anchorWallTime + session.end - bar.time, clock);
}

export function replayBarClose(dataset: Dataset, bar: Candle): number | undefined {
  if (!bar) return;
  const { time, periodEnd } = bar;
  if (!Number.isSafeInteger(time) || !validTime(time)) return;
  if (periodEnd !== undefined) {
    return Number.isSafeInteger(periodEnd) && periodEnd > time && validTime(periodEnd) ? periodEnd : undefined;
  }

  const { interval } = dataset;
  if (!Number.isSafeInteger(interval) || interval <= 0 || typeof dataset.name !== 'string') return;
  const clock = exchangeClock(dataset);
  if (clock.zone !== 'UTC' && interval >= day) {
    const end = calendarClose(dataset, time, clock);
    return end !== undefined && end > time ? end : undefined;
  }

  const nominalEnd = time + interval;
  if (!validTime(nominalEnd)) return;
  if (clock.zone === 'UTC') return nominalEnd;
  const end = sessionClose(dataset, bar, clock);
  return end !== undefined && end > time ? Math.min(nominalEnd, end) : nominalEnd;
}

// Each pane reuses its frozen source across frames and replaces it on a new replay.
const closeIndexes = new WeakMap<Dataset, { candles: Dataset['candles']; count: number; closes: number[] }>();

function closeIndex(dataset: Dataset) {
  const cached = closeIndexes.get(dataset);
  if (cached?.candles === dataset.candles && cached.count === dataset.candles.length) return cached.closes;

  const closes: number[] = [];
  let lastTime = -Infinity;
  let lastClose = -Infinity;
  for (const bar of dataset.candles) {
    if (!bar || bar.time <= lastTime) break;
    const close = replayBarClose(dataset, bar);
    if (close === undefined) break;
    lastTime = bar.time;
    lastClose = Math.max(lastClose, close);
    closes.push(lastClose);
  }
  closeIndexes.set(dataset, { candles: dataset.candles, count: dataset.candles.length, closes });
  return closes;
}

export function replayPrefix(dataset: Dataset, cutoff: number): Dataset {
  if (!Array.isArray(dataset.candles) || !Number.isFinite(cutoff) || !validTime(cutoff)) {
    return { ...dataset, candles: [] };
  }
  const closes = closeIndex(dataset);
  let firstOpen = 0;
  let end = closes.length;
  while (firstOpen < end) {
    const middle = (firstOpen + end) >>> 1;
    if (closes[middle] <= cutoff) firstOpen = middle + 1;
    else end = middle;
  }
  return { ...dataset, candles: dataset.candles.slice(0, firstOpen) };
}
