import { marketSessionWindow } from './aggregate-market-period';
import type { Candle, Dataset } from './data';
import { chartLocalTime, chartTimeValue, chartTradingDate, exchangeClock, utcClock, type ChartClock } from './exchange-time';
import type { NativeMarketPeriod } from './market-periods';
import { replayBarClose } from './multi-chart-replay-time';

export type ChartRangePreset = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'all';

export const chartRangePeriods = {
  '1D': '1m', '5D': '5m', '1M': '30m', '3M': '1h', '6M': '2h', YTD: '1D', '1Y': '1W', '5Y': '1W', all: '1M',
} as const satisfies Record<ChartRangePreset, NativeMarketPeriod>;

export interface ChartRangeBounds {
  first: Candle;
  last: Candle;
  covered: boolean;
  requestedFrom?: number;
}

const day = 86_400;
const monthsBack = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12, '5Y': 60 } as const;

function localTime(date: number, time: string, clock: ChartClock) {
  return chartLocalTime(`${chartTimeValue(date, utcClock).slice(0, 10)}T${time}`, clock);
}

export function startOfTradingDate(dataset: Dataset, date: number, clock: ChartClock, fullUs: boolean) {
  if (dataset.interval >= day || clock.zone === 'UTC') return date;
  if (fullUs) return localTime(date - day, '20:00', clock);
  // The supported exchanges are in their first regular session at 10:00 local time.
  const morning = localTime(date, '10:00', clock);
  return morning === undefined ? undefined : marketSessionWindow(dataset.name.toUpperCase(), {
    time: morning as Candle['time'], tradeSession: 'regular',
  })?.start;
}

function dateBack(date: number, preset: keyof typeof monthsBack | 'YTD') {
  const target = new Date(date * 1000);
  if (preset === 'YTD') return target.setUTCMonth(0, 1) / 1000;
  const dateOfMonth = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() - monthsBack[preset]);
  const finalDay = new Date(target);
  finalDay.setUTCMonth(finalDay.getUTCMonth() + 1, 0);
  return target.setUTCDate(Math.min(dateOfMonth, finalDay.getUTCDate())) / 1000;
}

function sessionsInRange(dataset: Dataset, last: Candle, lastDate: number, count: number, clock: ChartClock) {
  if (dataset.interval > day) return { first: last, last, covered: false };
  const { candles } = dataset;
  let index = candles.length - 1;
  let oldest = lastDate;
  let dates = 1;
  while (index > 0) {
    const date = chartTradingDate(dataset, candles[index - 1], clock);
    if (!Number.isFinite(date)) break;
    if (date !== oldest) {
      if (dates >= count) break;
      dates++;
      oldest = date;
    }
    index--;
  }
  const first = candles[index];
  if (dates < count) return { first, last, covered: false };
  const fullUs = clock.zone === 'America/New_York'
    && (dataset.marketTradeSessions === 'all' || first.tradeSession === 'overnight');
  const requestedFrom = startOfTradingDate(dataset, oldest, clock, fullUs);
  const covered = dataset.interval === day || index > 0 || (requestedFrom !== undefined && first.time <= requestedFrom);
  return { first, last, covered, requestedFrom };
}

function firstAtOrAfter(candles: readonly Candle[], time: number) {
  let from = 0;
  let to = candles.length;
  while (from < to) {
    const index = (from + to) >>> 1;
    if (candles[index].time < time) from = index + 1;
    else to = index;
  }
  return from;
}

export function chartRangeBounds(preset: ChartRangePreset, dataset: Dataset): ChartRangeBounds | undefined {
  const { candles, interval } = dataset;
  const oldest = candles[0];
  const last = candles.at(-1);
  if (!oldest || !last || !Number.isSafeInteger(last.time) || !Number.isSafeInteger(oldest.time)) return;
  if (preset === 'all') return { first: oldest, last, covered: true };
  if (!Number.isFinite(interval) || interval <= 0) return;
  const clock = exchangeClock(dataset);
  const date = chartTradingDate(dataset, last, clock);
  if (!Number.isFinite(date)) return;
  if (preset === '1D' || preset === '5D') return sessionsInRange(dataset, last, date, preset === '1D' ? 1 : 5, clock);

  const firstDate = dateBack(date, preset);
  const fullUs = clock.zone === 'America/New_York' && dataset.marketTradeSessions === 'all';
  const requestedFrom = interval >= day || clock.zone === 'UTC' ? firstDate
    : fullUs ? localTime(firstDate - day, '20:00', clock) : localTime(firstDate, '00:00', clock);
  if (requestedFrom === undefined || !Number.isFinite(requestedFrom)) return;
  let index = firstAtOrAfter(candles, requestedFrom);
  // A coarse candle can contain the requested first date even when its own label is earlier.
  if (interval > day && index > 0 && candles[index]?.time !== requestedFrom) {
    const absoluteStart = localTime(firstDate, '00:00', clock);
    const previousClose = replayBarClose(dataset, candles[index - 1]);
    if (absoluteStart !== undefined && previousClose !== undefined && previousClose > absoluteStart) index--;
  }
  const opening = startOfTradingDate(dataset, firstDate, clock, fullUs) ?? requestedFrom;
  const covered = interval >= day ? chartTradingDate(dataset, oldest, clock) <= firstDate : oldest.time <= opening;
  return { first: candles[Math.min(index, candles.length - 1)], last, covered, requestedFrom };
}
