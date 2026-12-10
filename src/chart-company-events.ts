import { marketSessionWindow } from './aggregate-market-period';
import type { Candle, Dataset } from './data';
import { chartLocalTime, chartTimeValue, marketClock } from './exchange-time';
import type { Locale } from './i18n';
import { replayBarClose } from './multi-chart-replay-time';

export const chartCompanyEventKinds = ['dividend', 'split', 'earnings'] as const;
export type ChartCompanyEventKind = typeof chartCompanyEventKinds[number];

export interface ChartCompanyEvent {
  id: string;
  kind: ChartCompanyEventKind;
  date: string;
  description?: string;
  expected?: boolean;
}

export interface ChartCompanyEventSnapshot {
  symbol: string;
  events: ChartCompanyEvent[];
  status: 'available' | 'partial' | 'unavailable';
  stale: boolean;
  warning?: string;
}

const day = 86_400;
const maximumCachedSymbols = 40;
const availableLifetime = 15 * 60_000;
const retryLifetime = 60_000;

function readEventDate(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const timestamp = new Date(`${value}T00:00:00Z`);
  if (Number.isFinite(timestamp.getTime()) && timestamp.toISOString().slice(0, 10) === value) return timestamp.getTime() / 1000;
}

function normalizeSnapshot(symbol: string, result: ChartCompanyEventSnapshot): ChartCompanyEventSnapshot {
  if (result?.symbol !== symbol || !Array.isArray(result.events) || !['available', 'partial', 'unavailable'].includes(result.status)) {
    throw new Error('Company event response is invalid');
  }
  const events: ChartCompanyEvent[] = [];
  const seen = new Set<string>();
  for (const event of result.events) {
    if (!event || !chartCompanyEventKinds.includes(event.kind) || readEventDate(event.date) === undefined
      || typeof event.id !== 'string' || !event.id.trim() || event.id.length > 160) continue;
    const id = JSON.stringify([event.kind, event.date, event.id]);
    if (seen.has(id)) continue;
    seen.add(id);
    events.push({ id, kind: event.kind, date: event.date,
      description: typeof event.description === 'string' ? event.description.trim().slice(0, 500) : undefined,
      expected: event.expected === true,
    });
  }
  return { symbol, events, status: result.status, stale: result.stale === true,
    warning: typeof result.warning === 'string' ? result.warning.slice(0, 500) : undefined };
}

export function createChartCompanyEventSource(fetch: (symbol: string, locale: Locale) => Promise<ChartCompanyEventSnapshot>) {
  const cache = new Map<string, { snapshot: ChartCompanyEventSnapshot; expires: number }>();
  const requests = new Map<string, Promise<ChartCompanyEventSnapshot>>();
  return {
    load(symbol: string, locale: Locale): Promise<ChartCompanyEventSnapshot> {
      const key = JSON.stringify([symbol, locale]);
      const saved = cache.get(key);
      if (saved && Date.now() < saved.expires) return Promise.resolve(saved.snapshot);
      const pending = requests.get(key);
      if (pending) return pending;
      const request = fetch(symbol, locale).then((result) => normalizeSnapshot(symbol, result))
        .catch((): ChartCompanyEventSnapshot => saved && saved.snapshot.events.length
          ? { ...saved.snapshot, stale: true }
          : { symbol, events: [], status: 'unavailable', stale: false })
        .then((snapshot) => {
          const lifetime = snapshot.status === 'available' && !snapshot.stale ? availableLifetime : retryLifetime;
          cache.delete(key);
          cache.set(key, { snapshot, expires: Date.now() + lifetime });
          if (cache.size > maximumCachedSymbols) cache.delete(cache.keys().next().value!);
          return snapshot;
        }).finally(() => requests.delete(key));
      requests.set(key, request);
      return request;
    },
  };
}

export type ChartCompanyEventSource = ReturnType<typeof createChartCompanyEventSource>;

export type ChartCompanyEventPreferences = Readonly<Record<ChartCompanyEventKind, boolean>>;

export interface ChartCompanyEventMark {
  time: Candle['time'];
  event: ChartCompanyEvent;
}

function lowerBound(candles: readonly Candle[], time: number) {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (candles[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function eventCandle(dataset: Dataset, date: string, dateUtc: number) {
  const { candles, interval, name } = dataset;
  const index = lowerBound(candles, dateUtc);
  if (interval === day) return candles[index]?.time === dateUtc ? candles[index] : undefined;
  const clock = marketClock(name);
  const localMidnight = chartLocalTime(`${date}T00:00`, clock);
  if (localMidnight === undefined) return;
  if (interval > day) {
    const candle = candles[candles[index]?.time === dateUtc ? index : index - 1];
    if (!candle) return;
    const close = replayBarClose(dataset, candle);
    return close !== undefined && localMidnight < close ? candle : undefined;
  }
  const nextDate = new Date((dateUtc + day) * 1000).toISOString().slice(0, 10);
  const nextMidnight = chartLocalTime(`${nextDate}T00:00`, clock);
  if (nextMidnight === undefined) return;
  for (let cursor = lowerBound(candles, localMidnight); cursor < candles.length; cursor++) {
    const candle = candles[cursor];
    if (candle.time >= nextMidnight) break;
    if (candle.tradeSession === 'regular'
      || (!candle.tradeSession && (dataset.marketTradeSessions === 'intraday' || marketSessionWindow(name, candle)?.phase === 'regular'))) {
      return candle;
    }
  }
}

export function chartCompanyEventMarks(dataset: Dataset, snapshot: ChartCompanyEventSnapshot,
  preferences: ChartCompanyEventPreferences, now = Date.now()) {
  if (dataset.demo || (!dataset.pineTimeframe && !dataset.marketTradeSessions)
    || dataset.name !== snapshot.symbol || !dataset.candles.length) return [];
  const marks: ChartCompanyEventMark[] = [];
  const clock = marketClock(dataset.name);
  // Do not put a future date inside an already displayed but unfinished calendar candle.
  const today = chartTimeValue(now / 1000, clock).slice(0, 10);
  for (const event of snapshot.events) {
    if (!preferences[event.kind] || event.date > today) continue;
    const date = readEventDate(event.date);
    if (date === undefined) continue;
    const candle = eventCandle(dataset, event.date, date);
    if (candle) marks.push({ time: candle.time, event });
  }
  return marks.sort((a, b) => a.time - b.time || a.event.date.localeCompare(b.event.date) || a.event.kind.localeCompare(b.event.kind));
}
