import { marketSessionWindow } from './aggregate-market-period';
import type { Candle, Dataset } from './data';
import { chartTimeValue, exchangeClock } from './exchange-time';

const day = 86_400;

export function usesMarketCalendar(dataset: Dataset) {
  return dataset.interval >= day && exchangeClock(dataset).zone !== 'UTC';
}

function firstAtOrAfter(bars: readonly Candle[], time: number, key: (bar: Candle) => number) {
  let low = 0;
  let high = bars.length;
  while (low < high) {
    const index = (low + high) >>> 1;
    if (key(bars[index]) < time) low = index + 1;
    else high = index;
  }
  return low;
}

function tradingDate(dataset: Dataset, time: number, overnight: boolean) {
  const local = chartTimeValue(time, exchangeClock(dataset));
  const date = Date.parse(`${local.slice(0, 10)}T00:00:00Z`) / 1000;
  return overnight && dataset.name.endsWith('.US') && local.slice(11, 13) >= '20' ? date + day : date;
}

function nominalEnd(dataset: Dataset, bar: Candle) {
  const monthly = /^(\d+)?M$/.exec(dataset.pineTimeframe ?? '');
  if (!monthly) return bar.time + dataset.interval;
  const start = new Date(bar.time * 1000);
  return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + Number(monthly[1] ?? 1), 1) / 1000;
}

export function drawingBarAt(dataset: Dataset, time: number, calendarAnchor = false): Candle | undefined {
  const { candles, interval, name } = dataset;
  if (!candles.length || !Number.isFinite(time)) return;
  const market = exchangeClock(dataset).zone !== 'UTC';
  if (calendarAnchor && market && interval < day) {
    // Calendar candles label trading dates. A day is represented by its first available candle.
    const key = (bar: Candle) => tradingDate(dataset, bar.time, bar.tradeSession === 'overnight');
    const bar = candles[firstAtOrAfter(candles, time, key)];
    return bar && key(bar) === time ? bar : undefined;
  }

  const key = (bar: Candle) => bar.time;
  const utcIndex = firstAtOrAfter(candles, time, key);
  if (candles[utcIndex]?.time === time) return candles[utcIndex];
  if (calendarAnchor && !market) return;
  const target = !calendarAnchor && usesMarketCalendar(dataset) ? tradingDate(dataset, time, true) : time;
  if (!Number.isFinite(target)) return;
  const index = target === time ? utcIndex : firstAtOrAfter(candles, target, key);
  const match = candles[index];
  if (match?.time === target) return match;
  const bar = candles[index - 1];
  if (!bar) return;
  let end = bar.periodEnd ?? nominalEnd(dataset, bar);
  if (bar.periodEnd === undefined && market && interval < day) {
    const sessionEnd = marketSessionWindow(name, bar)?.end;
    if (sessionEnd === undefined) return;
    end = Math.min(end, sessionEnd);
  }
  if (target < Math.min(end, match?.time ?? Infinity)) return bar;
}
