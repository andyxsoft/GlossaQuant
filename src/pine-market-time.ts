import type { Candle, Dataset, TradeSession } from './data';
import { chartLocalTime, chartTimeValue, marketClock, type ChartClock } from './exchange-time';
import { marketPeriods } from './market-periods';

export type PineMarketCalendar = (date: string) => 'full' | 'half' | 'closed' | undefined;

export interface PineMarketTimeOptions {
  source?: 'longbridge';
  calendar?: PineMarketCalendar;
}

export interface PineMarketBarBounds {
  /** Absolute UTC epoch seconds. On calendar bars this is the exchange-local bucket boundary. */
  open: number;
  /** Exclusive UTC epoch seconds. An inexact close is a conservative upper bound. */
  close: number;
  exact: boolean;
}

export interface PineMarketSessionBounds extends PineMarketBarBounds {
  phase: TradeSession;
}

type MarketDataset = Pick<Dataset, 'name' | 'source' | 'interval' | 'pineTimeframe' | 'marketTradeSessions' | 'demo'>;
type MarketBar = Pick<Candle, 'time' | 'tradeSession' | 'periodEnd'>;
type Region = 'US' | 'HK' | 'SH' | 'SZ' | 'SG';
type Session = readonly [from: number, through: number, phase: TradeSession, auctionThrough?: number];

const minute = 60;
const day = marketPeriods['1D'];
const americanOvernight: readonly Session[] = [[0, 240, 'overnight'], [1200, 1440, 'overnight']];
const regularCN: readonly Session[] = [[570, 690, 'regular'], [780, 900, 'regular']];

// Session grids follow longbridge-candlesticks. Auction executions may be
// stamped with the end of continuous trading, so their candle cannot be
// assumed complete before the latest permitted auction execution time.
const schedules: Record<Region, { full: readonly Session[]; half: readonly Session[] }> = {
  US: { full: [...americanOvernight, [240, 570, 'pre'], [570, 960, 'regular'], [960, 1200, 'post']],
    half: [...americanOvernight, [240, 570, 'pre'], [570, 780, 'regular'], [780, 1020, 'post']] },
  HK: { full: [[570, 720, 'regular'], [780, 960, 'regular', 970]], half: [[570, 720, 'regular', 730]] },
  SH: { full: regularCN, half: [] },
  SZ: { full: regularCN, half: [] },
  SG: { full: [[540, 720, 'regular'], [780, 1035, 'regular', 1040]], half: [[540, 735, 'regular', 740]] },
};

const calendarPeriods = new Map<number, { timeframe: string; days: number; months: number }>([
  [day, { timeframe: 'D', days: 1, months: 0 }],
  [marketPeriods['1W'], { timeframe: 'W', days: 7, months: 0 }],
  [marketPeriods['1M'], { timeframe: 'M', days: 0, months: 1 }],
  [marketPeriods['1Q'], { timeframe: '3M', days: 0, months: 3 }],
  [marketPeriods['1Y'], { timeframe: '12M', days: 0, months: 12 }],
]);
const nativeIntervals = new Set<number>(Object.values(marketPeriods).filter((interval) => interval < day));

function market(dataset: MarketDataset, options?: PineMarketTimeOptions) {
  if (dataset.source === 'csv' || dataset.demo || (options?.source !== 'longbridge'
    && dataset.marketTradeSessions !== 'intraday' && dataset.marketTradeSessions !== 'all')) return;
  const name = dataset.name.toUpperCase();
  const region = /\.(US|HK|SH|SZ|SG)$/.exec(name)?.[1] as Region | undefined;
  if (!region || (dataset.marketTradeSessions === 'all' && region !== 'US')) return;
  // The standard U.S. cash-equity schedule does not describe VIX or U.S. options.
  if (region === 'US' && (/^\.?VIX\.US$/.test(name) || /\d{6}[CP]\d{1,8}\.US$/.test(name))) return;
  return { ...schedules[region], clock: marketClock(name) };
}

function validTime(value: number) {
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value * 1000).getTime());
}

function civilDate(time: number) {
  return new Date(time * 1000).toISOString().slice(0, 10);
}

function wallBoundary(date: string, minutes: number, clock: ChartClock) {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  const time = new Date(wall);
  if (Number.isFinite(time.getTime())) return chartLocalTime(time.toISOString().slice(0, 16), clock);
}

function intradayMarket(dataset: MarketDataset, bar: MarketBar, options?: PineMarketTimeOptions) {
  const scope = market(dataset, options);
  const interval = dataset.interval;
  if (!scope || !validTime(bar.time) || !Number.isSafeInteger(interval) || interval < minute
    || interval > marketPeriods['4h'] || interval % minute !== 0
    || (dataset.pineTimeframe !== undefined && dataset.pineTimeframe !== String(interval / minute))) return;
  const phase = bar.tradeSession ?? (dataset.marketTradeSessions === 'all' ? undefined : 'regular');
  if (!phase || (phase !== 'regular' && dataset.marketTradeSessions !== 'all')) return;
  const local = chartTimeValue(bar.time, scope.clock);
  if (local.slice(17) !== '00') return;
  const date = local.slice(0, 10);
  const localMinute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
  const status = options?.calendar?.(date);
  const sessions = status === 'closed' ? [] : status === 'full' ? scope.full : status === 'half' ? scope.half
    : [...scope.full, ...scope.half];
  return { phase, date, localMinute, clock: scope.clock, step: interval / minute,
    sessions: sessions.filter(([from, through, session, auctionThrough]) => phase === session && from <= localMinute
      && (localMinute < through || (localMinute === through && auctionThrough !== undefined))) };
}

function safestBounds(open: number, candidates: readonly { close: number; exact: boolean }[]): PineMarketBarBounds | undefined {
  if (!candidates.length) return;
  const close = Math.max(...candidates.map((candidate) => candidate.close));
  return close > open ? { open, close, exact: candidates.every((candidate) => candidate.exact && candidate.close === close) } : undefined;
}

export function pineMarketSessionBounds(dataset: MarketDataset, bar: MarketBar,
  options?: PineMarketTimeOptions): PineMarketSessionBounds | undefined {
  const scope = intradayMarket(dataset, bar, options);
  if (!scope?.sessions.length) return;
  const [session] = scope.sessions;
  if (scope.sessions.some(([from]) => from !== session[0])) return;
  const open = wallBoundary(scope.date, session[0], scope.clock);
  if (open === undefined || open > bar.time) return;
  const candidates = scope.sessions.flatMap(([, through, , auctionThrough]) => {
    const close = wallBoundary(scope.date, auctionThrough ?? through, scope.clock);
    return close === undefined ? [] : [{ close, exact: auctionThrough === undefined }];
  });
  const bounds = safestBounds(open, candidates);
  if (bounds && bounds.close > bar.time) return { ...bounds, phase: scope.phase };
}

function calendarBounds(dataset: MarketDataset, bar: MarketBar, options?: PineMarketTimeOptions): PineMarketBarBounds | undefined {
  const scope = market(dataset, options);
  const period = calendarPeriods.get(dataset.interval);
  if (!scope || !period || !validTime(bar.time) || bar.time % day !== 0 || dataset.marketTradeSessions === 'all'
    || (bar.tradeSession && bar.tradeSession !== 'regular')
    || (dataset.pineTimeframe !== undefined && dataset.pineTimeframe.replace(/^1([DWM])$/, '$1') !== period.timeframe)) return;
  const start = new Date(bar.time * 1000);
  if ((period.days === 7 && start.getUTCDay() !== 1)
    || (period.months && (start.getUTCDate() !== 1 || start.getUTCMonth() % period.months !== 0))) return;
  const end = new Date(start);
  if (period.months) end.setUTCMonth(end.getUTCMonth() + period.months);
  else end.setUTCDate(end.getUTCDate() + period.days);
  if (!validTime(end.getTime() / 1000)) return;
  const open = wallBoundary(civilDate(bar.time), 0, scope.clock);
  const limit = wallBoundary(civilDate(end.getTime() / 1000), 0, scope.clock);
  if (open === undefined || limit === undefined || limit <= open) return;
  if (bar.periodEnd !== undefined) {
    return validTime(bar.periodEnd) && open < bar.periodEnd && bar.periodEnd <= limit
      ? { open, close: bar.periodEnd, exact: true } : undefined;
  }
  for (let last = end.getTime() / 1000 - day; last >= bar.time; last -= day) {
    const date = civilDate(last);
    const status = options?.calendar?.(date);
    if (!status) return { open, close: limit, exact: false };
    if (status === 'closed') continue;
    const session = scope[status].filter(([, , phase]) => phase === 'regular').at(-1);
    if (!session) return;
    const close = wallBoundary(date, session[3] ?? session[1], scope.clock);
    if (close !== undefined && open < close && close <= limit) return { open, close, exact: session[3] === undefined };
    return;
  }
}

export function pineMarketBarBounds(dataset: MarketDataset, bar: MarketBar, options?: PineMarketTimeOptions): PineMarketBarBounds | undefined {
  if (dataset.interval >= day) return calendarBounds(dataset, bar, options);
  const scope = intradayMarket(dataset, bar, options);
  if (!scope?.sessions.length) return;
  const end = bar.periodEnd;
  if (end !== undefined) {
    if (!validTime(end) || end <= bar.time || end > bar.time + dataset.interval) return;
    const candidates = scope.sessions.flatMap(([, through, , auctionThrough]) => {
      if (scope.localMinute + (end - bar.time) / minute <= through) return [{ close: end, exact: true }];
      // A local aggregation can include a source candle stamped at the start
      // of the auction. Its nominal end does not prove the auction print was known.
      if (auctionThrough === undefined) return [{ close: end, exact: false }];
      const auctionEnd = wallBoundary(scope.date, auctionThrough, scope.clock);
      return auctionEnd === undefined ? [] : [{ close: Math.max(end, auctionEnd), exact: false }];
    });
    return safestBounds(bar.time, candidates);
  }
  if (!nativeIntervals.has(dataset.interval)) return;
  const candidates = scope.sessions.flatMap(([from, through, , auctionThrough]) => {
    const { localMinute, step } = scope;
    if ((localMinute - from) % step !== 0) return [];
    const auctionBucket = from + Math.floor((through - from) / step) * step;
    const auction = auctionThrough !== undefined && localMinute === auctionBucket;
    const nominal = localMinute + step;
    if (!auction && scope.phase !== 'overnight' && nominal <= through) {
      return [{ close: bar.time + dataset.interval, exact: true }];
    }
    const close = wallBoundary(scope.date, auction ? auctionThrough : Math.min(nominal, through), scope.clock);
    return close === undefined ? [] : [{ close, exact: !auction }];
  });
  return safestBounds(bar.time, candidates);
}
