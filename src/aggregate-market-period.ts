import type { Candle, TradeSession } from './data';
import { chartTimeValue, marketClock } from './exchange-time';
import { marketPeriodSeconds, sourceMarketPeriod, type MarketPeriod } from './market-periods';

type Phase = readonly [number, number, TradeSession];
const daySeconds = 86_400;
const sessions: Record<string, readonly Phase[]> = {
  US: [[-240, 240, 'overnight'], [240, 570, 'pre'], [570, 960, 'regular'], [960, 1200, 'post'], [1200, 1680, 'overnight']],
  HK: [[570, 720, 'regular'], [780, 970, 'regular']],
  SH: [[570, 690, 'regular'], [780, 900, 'regular']],
  SZ: [[570, 690, 'regular'], [780, 900, 'regular']],
  SG: [[540, 720, 'regular'], [780, 1020, 'regular']],
};

interface Bucket {
  start: Candle['time'];
  end: Candle['time'];
  phase: TradeSession;
}

interface InputBar { candle: Candle; confirmed: boolean }
interface BucketBars {
  bounds: Bucket;
  bars: Map<number, InputBar>;
  startKnown: boolean;
  published: boolean;
}

export function regularMarketSessions(symbol: string) {
  return (sessions[symbol.slice(-2)] ?? []).filter(([, , phase]) => phase === 'regular');
}

export function marketSessionWindow(symbol: string, bar: Pick<Candle, 'time' | 'tradeSession'>): Bucket | undefined {
  const phases = sessions[symbol.slice(-2)] ?? [];
  if (!phases.length) return;
  const local = Date.parse(`${chartTimeValue(bar.time, marketClock(symbol))}Z`) / 1000;
  const seconds = local - Math.floor(local / daySeconds) * daySeconds;
  const phase = phases.find(([start, end, trade]) => seconds >= start * 60 && seconds < end * 60
    && (!bar.tradeSession || bar.tradeSession === trade));
  if (!phase) return;
  const [from, to, trade] = phase;
  return {
    start: (bar.time + from * 60 - seconds) as Candle['time'],
    end: (bar.time + to * 60 - seconds) as Candle['time'],
    phase: trade,
  };
}

export function aggregateMarketPeriod(symbol: string, period: MarketPeriod) {
  const source = marketPeriodSeconds(sourceMarketPeriod(period));
  const step = marketPeriodSeconds(period);

  function bucket(bar: Candle): Bucket {
    const session = marketSessionWindow(symbol, bar);
    if (!session) return { start: bar.time, end: (bar.time + source) as Candle['time'], phase: bar.tradeSession ?? 'regular' };
    const elapsed = bar.time - session.start;
    const start = bar.time - elapsed % step;
    const end = Math.min(start + step, session.end);
    return { start: start as Candle['time'], end: end as Candle['time'], phase: session.phase };
  }

  function build(bounds: Bucket, bars: readonly InputBar[]): Candle {
    const first = bars[0].candle;
    let { high, low } = first;
    let volume = 0;
    for (const { candle } of bars) {
      high = Math.max(high, candle.high);
      low = Math.min(low, candle.low);
      volume += candle.volume;
    }
    return { time: bounds.start, open: first.open, high, low, close: bars.at(-1)!.candle.close, volume,
      tradeSession: bounds.phase, periodEnd: bounds.end };
  }

  function reachedClose(bounds: Bucket, bars: readonly InputBar[], nextTime = -Infinity) {
    const last = bars.at(-1)!;
    return bars.every(({ confirmed }) => confirmed)
      && (nextTime >= bounds.end || last.candle.time + source >= bounds.end);
  }

  function group(candles: readonly Candle[], current?: Candle) {
    const buckets = new Map<number, BucketBars>();
    function push(candle: Candle, confirmed: boolean) {
      const bounds = bucket(candle);
      let item = buckets.get(bounds.start);
      if (!item) {
        item = { bounds, bars: new Map(), startKnown: false, published: false };
        buckets.set(bounds.start, item);
      }
      const prior = item.bars.get(candle.time);
      if (!prior?.confirmed || confirmed) item.bars.set(candle.time, { candle, confirmed });
    }
    for (const candle of candles) push(candle, true);
    if (current) push(current, false);
    const ordered = [...buckets.values()].sort((a, b) => a.bounds.start - b.bounds.start);
    for (const [index, item] of ordered.entries()) item.startKnown = index > 0 || item.bars.has(item.bounds.start);
    return ordered;
  }

  function snapshot(candles: readonly Candle[], current?: Candle, knownEnd?: number) {
    const buckets = group(candles, current);
    const closed: Candle[] = [];
    let latest: Candle | undefined;
    for (const [index, item] of buckets.entries()) {
      const bars = [...item.bars.values()];
      if (!item.startKnown) continue;
      const candle = build(item.bounds, bars);
      if (reachedClose(item.bounds, bars, buckets[index + 1]?.bounds.start ?? knownEnd)) closed.push(candle);
      else if (index === buckets.length - 1) latest = candle;
    }
    return { candles: closed, current: latest };
  }

  let recent: BucketBars[] = [];

  function seed(candles: readonly Candle[], current: Candle | undefined, published: readonly Candle[]) {
    const sent = new Set(published.map((candle) => candle.time));
    recent = group(candles, current).slice(-2);
    for (const item of recent) item.published = sent.has(item.bounds.start) || item.bounds.start < (published.at(-1)?.time ?? -Infinity);
  }

  function ingest(candle: Candle, confirmed: boolean) {
    const bounds = bucket(candle);
    const latest = recent.at(-1);
    let item = recent.find((entry) => entry.bounds.start === bounds.start);
    if (!item) {
      if (latest && bounds.start < latest.bounds.start) return [];
      item = { bounds, bars: new Map(), startKnown: Boolean(latest), published: false };
      recent.push(item);
    }
    const prior = item.bars.get(candle.time);
    if (prior?.confirmed && !confirmed) return [];
    item.bars.set(candle.time, { candle, confirmed });
    if (candle.time === bounds.start) item.startKnown = true;
    const changes: InputBar[] = [];
    for (const [index, entry] of recent.entries()) {
      if (!entry.startKnown || entry.published && entry !== item) continue;
      const bars = [...entry.bars.values()].sort((a, b) => a.candle.time - b.candle.time);
      const done = reachedClose(entry.bounds, bars, recent[index + 1]?.bounds.start);
      if (done || entry === recent.at(-1)) {
        entry.published = done;
        changes.push({ candle: build(entry.bounds, bars), confirmed: done });
      }
    }
    recent = recent.slice(-2);
    return changes;
  }

  return { snapshot, seed, ingest, bucketStart: (bar: Candle) => bucket(bar).start };
}
