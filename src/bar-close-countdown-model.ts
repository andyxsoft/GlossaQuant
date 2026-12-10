import type { Candle, Dataset, TradeSession } from './data';
import { chartTimeValue, marketClock, utcClock } from './exchange-time';
import type { MarketExchangePhase, MarketExchangeStatusState } from './market-exchange-status-view';
import { marketPeriods } from './market-periods';

type CountdownDataset = Pick<Dataset, 'name' | 'interval' | 'pineTimeframe' | 'marketTradeSessions' | 'demo' | 'priceBasis'>;
type CountdownCandle = Pick<Candle, 'time' | 'periodEnd' | 'tradeSession'>;
type CountdownExchange = Pick<MarketExchangeStatusState, 'symbol' | 'phase' | 'checkedAt' | 'freshness' | 'schedule'>;

export interface BarCloseCountdownInput {
  dataset?: CountdownDataset;
  provisional?: CountdownCandle;
  exchange?: CountdownExchange;
  /** Unix seconds, including fractions from the local clock. */
  now: number;
}

const freshnessSeconds = 90;
const minute = marketPeriods['1m'];
const day = marketPeriods['1D'];
const timedPhases: Partial<Record<TradeSession, MarketExchangePhase>> = {
  pre: 'pre-market', regular: 'regular', post: 'post-market',
};

function currentReading(at: number | undefined, now: number): boolean {
  return typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= now && now - at < freshnessSeconds;
}

export function barCloseCountdownEnd({ dataset, provisional, exchange, now }: BarCloseCountdownInput): number | undefined {
  if (!dataset || !provisional || !exchange || dataset.demo || dataset.priceBasis || !Number.isFinite(now) || now <= 0) return;
  if (exchange.symbol !== dataset.name || exchange.freshness !== 'live' || !currentReading(exchange.checkedAt, now)) return;

  const { interval } = dataset;
  const { time, periodEnd, tradeSession } = provisional;
  if (!Number.isSafeInteger(time) || time <= 0 || time > now) return;
  if (interval !== day && (!Number.isSafeInteger(interval) || interval < minute || interval > marketPeriods['4h']
    || interval % minute !== 0)) return;
  const timeframe = dataset.pineTimeframe;
  if (timeframe !== undefined && (interval === day ? timeframe !== 'D' && timeframe !== '1D' : timeframe !== String(interval / minute))) return;
  const clock = marketClock(dataset.name);
  if (clock.zone === 'UTC') return;
  const today = chartTimeValue(now, clock).slice(0, 10);
  const schedule = exchange.schedule;
  if (!today || schedule?.day !== today || (schedule.kind !== 'full' && schedule.kind !== 'half') || !Array.isArray(schedule.sessions)) return;
  const sessions = schedule.sessions.filter((session) => session && ['regular', 'pre-market', 'post-market'].includes(session.phase));
  if (sessions.some(({ start, end }) => !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end <= start
    || chartTimeValue(start, clock).slice(0, 10) !== today || chartTimeValue(end - 1, clock).slice(0, 10) !== today)) return;
  sessions.sort((left, right) => left.start - right.start);
  if (sessions.some((session, index) => index > 0 && sessions[index - 1].end > session.start)) return;
  const regular = sessions.filter(({ phase }) => phase === 'regular');
  const tail = regular.at(-1);
  const auctionStart = tail?.end;
  // The published mainland session ends at continuous trading. Longbridge's
  // candle calendar includes the 14:57–15:00 closing call on normal days.
  const includesClosingCall = auctionStart !== undefined && /\.(SH|SZ)$/.test(dataset.name) && schedule.kind === 'full'
    && chartTimeValue(auctionStart, clock).slice(11, 19) === '14:57:00'
    && !sessions.some(({ start }) => auctionStart <= start && start < auctionStart + 3 * minute);
  if (tail && includesClosingCall) {
    const extended = { ...tail, end: tail.end + 3 * minute };
    sessions[sessions.indexOf(tail)] = extended;
    regular[regular.length - 1] = extended;
  }
  const inClosingCall = includesClosingCall && auctionStart !== undefined && exchange.phase === 'auction'
    && auctionStart <= now && now < auctionStart + 3 * minute;

  if (interval === day) {
    if ((tradeSession && tradeSession !== 'regular') || time % day !== 0 || chartTimeValue(time, utcClock).slice(0, 10) !== today) return;
    if (!regular.length) return;
    const close = Math.max(...regular.map(({ end }) => end));
    const active = regular.some(({ start, end }) => start <= now && now < end);
    const breakBetweenSessions = !active && regular.some(({ end }) => end <= now) && regular.some(({ start }) => start > now);
    if (((exchange.phase === 'regular' || inClosingCall) && active) || (exchange.phase === 'midday' && breakBetweenSessions)) {
      if (periodEnd === undefined || periodEnd === close) return close;
    }
    return;
  }

  const sourcePhase = tradeSession ?? (dataset.marketTradeSessions === 'all' ? undefined : 'regular');
  const phase = sourcePhase && timedPhases[sourcePhase];
  if (!phase || (phase !== exchange.phase && !(phase === 'regular' && inClosingCall))
    || (sourcePhase !== 'regular' && dataset.marketTradeSessions !== 'all')) return;
  const span = sessions.find((session) => session.phase === phase && session.start <= time && time < session.end);
  if (!span) return;
  const nominalEnd = time + interval;
  if (periodEnd !== undefined && (!Number.isSafeInteger(periodEnd) || periodEnd <= time || periodEnd > nominalEnd)) return;
  // Custom candles already carry a bucket end. Never count past the confirmed exchange session boundary.
  const end = Math.min(periodEnd ?? nominalEnd, span.end);
  return end > now ? end : undefined;
}
