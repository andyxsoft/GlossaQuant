import { marketSessionWindow } from './aggregate-market-period';
import type { ChartDateRangeRequest } from './chart-date';
import { startOfTradingDate } from './chart-range';
import { maxBars, type Candle, type Dataset } from './data';
import { chartLocalTime, chartTradingDate, exchangeClock, type ChartClock } from './exchange-time';
import { workbenchHost as desktopBridge } from './workbench-host';
import { invokeResearch } from './research-client';
import { marketError, sourceMarketSelection, type MarketSelection } from './market-feed';
import { isCustomMarketPeriod, marketPeriodSeconds } from './market-periods';
import { replayBarClose } from './multi-chart-replay-time';
import type { ResearchHistoryPreparation } from './research-coverage';

const day = 86_400;
const invalidDates = '所选日期无效。';
const noBars = '所选日期范围内没有已确认的 K 线。';
const tooManyBars = '所选日期范围超过图表的 K 线上限，请缩短日期范围或选择更长周期。';
const localOnly = '仅显示已加载的 K 线。';
const partial = '所选日期范围的行情未补齐，已显示可用 K 线。';
const mismatched = '日期范围行情与当前图表不一致。';

interface DateRange {
  from: number;
  through: number;
}

interface Sample {
  dataset: Dataset;
  selected: Candle[];
  covered: boolean;
}

interface DetachedCoverage {
  dates: DateRange;
  complete: boolean;
  warning?: string;
}

const detachedCoverage = new WeakMap<Dataset, DetachedCoverage>();

export interface LoadedChartCustomRange {
  dataset: Dataset;
  first: Candle;
  last: Candle;
  warning?: string;
}

function dateString(dayLabel: number) {
  return new Date(dayLabel * 1000).toISOString().slice(0, 10);
}

function parseDateLabel(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(invalidDates);
  const time = Date.parse(`${value}T00:00:00Z`) / 1000;
  if (!Number.isFinite(time) || dateString(time) !== value) throw new Error(invalidDates);
  return time;
}

function localBoundary(dayLabel: number, time: '00:00' | '20:00', clock: ChartClock) {
  return chartLocalTime(`${dateString(dayLabel)}T${time}`, clock);
}

export function chartCustomRangeDefaults(dataset: Dataset, visible?: { from: number; to: number }) {
  const clock = exchangeClock(dataset);
  const { candles } = dataset;
  const inView = visible ? candles.filter((bar) => bar.time >= visible.from && bar.time <= visible.to) : undefined;
  const date = (bar?: Candle) => bar ? chartTradingDate(dataset, bar, clock) : undefined;
  return { from: date(inView?.[0] ?? candles[0]), through: date(inView?.at(-1) ?? candles.at(-1)) };
}

function sameMarket(dataset: Dataset, { symbol, period, tradeSessions }: MarketSelection) {
  return !dataset.demo && !dataset.priceBasis && dataset.name === symbol && dataset.interval === marketPeriodSeconds(period)
    && (dataset.marketTradeSessions ?? 'intraday') === (tradeSessions ?? 'intraday');
}

function spansDate(dataset: Dataset, bar: Candle, date: number, clock: ChartClock) {
  const label = chartTradingDate(dataset, bar, clock);
  if (label === date) return true;
  if (label > date || dataset.interval <= day) return false;
  const at = localBoundary(date, '00:00', clock);
  const end = replayBarClose(dataset, bar);
  return at !== undefined && end !== undefined && end > at;
}

function mayHaveTradingDay(from: number, until: number) {
  for (let date = from; date < Math.min(until, from + 7 * day); date += day) {
    const weekday = new Date(date * 1000).getUTCDay();
    if (weekday > 0 && weekday < 6) return true;
  }
  return false;
}

function sampleGap(dataset: Dataset, bars: readonly Candle[], dates: DateRange, clock: ChartClock) {
  if (dataset.interval > day || clock.zone === 'UTC') return false;
  const tradingDate = (bar: Candle) => chartTradingDate(dataset, bar, clock);
  let lastDate = tradingDate(bars[0]);
  if (mayHaveTradingDay(dates.from, lastDate)) return true;
  for (const [index, bar] of bars.entries()) {
    const preceding = bars[index - 1];
    if (!preceding) continue;
    const date = tradingDate(bar);
    if (mayHaveTradingDay(lastDate + day, date)) return true;
    lastDate = date;
    if (dataset.interval === day || (preceding.periodEnd ?? preceding.time + dataset.interval) >= bar.time) continue;
    const prior = marketSessionWindow(dataset.name, preceding);
    const next = marketSessionWindow(dataset.name, bar);
    if (prior && next && prior.start === next.start && prior.phase === next.phase) return true;
  }
  return mayHaveTradingDay(lastDate + day, dates.through + day);
}

function windowSample(dataset: Dataset, dates: DateRange): Sample {
  const { from, through } = dates;
  const clock = exchangeClock(dataset);
  const fullUs = clock.zone === 'America/New_York' && dataset.marketTradeSessions === 'all';
  const { candles } = dataset;
  const selected = candles.filter((bar) => {
    const date = chartTradingDate(dataset, bar, clock);
    return date <= through && (date >= from || (dataset.interval > day && spansDate(dataset, bar, from, clock)));
  });
  const proof = detachedCoverage.get(dataset);
  if (proof) return { dataset, selected, covered: proof.complete && proof.dates.from <= from && through <= proof.dates.through };
  const first = candles[0];
  const last = candles.at(-1);
  if (!first || !last || !selected.length) return { dataset, selected, covered: false };

  const firstDate = chartTradingDate(dataset, first, clock);
  const lastDate = chartTradingDate(dataset, last, clock);
  const opening = startOfTradingDate(dataset, from, clock, fullUs);
  const lowerCovered = firstDate < from || (firstDate === from && (dataset.interval >= day
    || clock.zone === 'UTC' || (opening !== undefined && first.time <= opening)));
  const upperCovered = lastDate > through || (dataset.interval >= day && spansDate(dataset, last, through, clock));
  return { dataset, selected, covered: lowerCovered && upperCovered && !sampleGap(dataset, selected, dates, clock) };
}

function result(sample: Sample, warning?: string): LoadedChartCustomRange {
  if (!sample.selected.length) throw new Error(noBars);
  if (sample.selected.length > maxBars) throw new Error(tooManyBars);
  return { dataset: sample.dataset, first: sample.selected[0], last: sample.selected.at(-1)!, warning };
}

function coarseStart(period: MarketSelection['period'], from: number) {
  const date = new Date(from * 1000);
  if (period === '1W') return from - ((date.getUTCDay() + 6) % 7) * day;
  const months = period === '1Y' ? 12 : period === '1Q' ? 3 : period === '1M' ? 1 : 0;
  if (!months) return from;
  date.setUTCMonth(Math.floor(date.getUTCMonth() / months) * months, 1);
  return date.getTime() / 1000;
}

function nativeBounds({ from, through }: DateRange, selection: MarketSelection, clock: ChartClock) {
  if (marketPeriodSeconds(selection.period) >= day) return { start: coarseStart(selection.period, from), end: through + day };
  const all = clock.zone === 'America/New_York' && selection.tradeSessions === 'all';
  const start = localBoundary(all ? from - day : from, all ? '20:00' : '00:00', clock);
  const end = localBoundary(all ? through : through + day, all ? '20:00' : '00:00', clock);
  if (start === undefined || end === undefined || start >= end) throw new Error(invalidDates);
  return { start, end };
}

export async function loadChartCustomRange(request: ChartDateRangeRequest, current: Dataset, live: Dataset,
  selection?: MarketSelection): Promise<LoadedChartCustomRange> {
  const { signal } = request;
  signal.throwIfAborted();
  const dates = { from: parseDateLabel(request.fromDate), through: parseDateLabel(request.throughDate) };
  if (dates.from > dates.through) throw new Error(invalidDates);

  const cached = windowSample(current, dates);
  if (!selection || !desktopBridge || !sameMarket(current, selection)) {
    return result(cached, !cached.covered ? detachedCoverage.get(current)?.warning ?? localOnly : undefined);
  }
  if (cached.covered) return result(cached);
  const working = live !== current && sameMarket(live, selection) ? windowSample(live, dates) : cached;
  if (working.covered && detachedCoverage.get(current)?.complete !== false) return result(working);
  const fallback = cached.selected.length >= working.selected.length ? cached : working;
  if (fallback.selected.length > maxBars) throw new Error(tooManyBars);

  const { start, end } = nativeBounds(dates, selection, exchangeClock(current));
  const source = sourceMarketSelection(selection);
  const paddedStart = isCustomMarketPeriod(selection.period) ? start - marketPeriodSeconds(selection.period) : start;
  let preparation: ResearchHistoryPreparation | undefined;
  let dataset: Dataset;
  try {
    preparation = await desktopBridge.core.invoke<ResearchHistoryPreparation>('prepare_market_history', {
      ...source, from: paddedStart, to: end,
    });
    signal.throwIfAborted();
    if (preparation.symbol !== source.symbol || preparation.period !== source.period
      || preparation.tradeSessions !== (source.tradeSessions ?? 'intraday') || preparation.from !== paddedStart || preparation.to !== end) {
      throw new Error(mismatched);
    }
    dataset = await invokeResearch<Dataset>('read_cached_research_sample', {
      symbol: selection.symbol, period: selection.period, trade_sessions: selection.tradeSessions,
      from: new Date(start * 1000).toISOString(), to: new Date(end * 1000).toISOString(),
    });
    signal.throwIfAborted();
    if (!sameMarket(dataset, selection)) throw new Error(mismatched);
  } catch (error) {
    signal.throwIfAborted();
    if (fallback.selected.length) return result(fallback, preparation?.warning ?? marketError(error));
    throw error;
  }

  const available = windowSample(dataset, dates);
  const warning = preparation.status === 'complete' ? undefined : preparation.warning ?? partial;
  if (!available.selected.length) {
    if (fallback.selected.length) return result(fallback, warning ?? localOnly);
    throw new Error(warning ?? noBars);
  }
  // Keep fetched/cache ranges detached and confirmed. The original live sample
  // may contain another retained history window or bars outside these dates.
  const detached = { ...dataset, candles: available.selected,
    marketTradeSessions: selection.tradeSessions ?? current.marketTradeSessions };
  detachedCoverage.set(detached, { dates, complete: preparation.status === 'complete', warning });
  return result({ ...available, dataset: detached }, warning);
}
