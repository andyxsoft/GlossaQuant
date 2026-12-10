import { chartTimeValue, marketClock } from './exchange-time';
import type { MarketQuote, MarketQuoteUpdate, MarketSessionQuote } from './market-feed';

const extendedSessions = ['pre', 'post', 'overnight'] as const;
const sessions = ['regular', ...extendedSessions] as const;
const metrics = ['last', 'open', 'high', 'low', 'volume', 'turnover', 'tradeStatus'] as const;
type Session = typeof sessions[number];
type Metric = typeof metrics[number];
type LiveQuote = {
  timestamp: number;
  sequence?: string;
  fields: Partial<Record<Metric, { value: number; timestamp: number }>>;
};
type SessionUpdates = Partial<Record<Session, LiveQuote>>;
type QuoteEntry = { snapshot?: MarketQuote; updates: SessionUpdates };

function sessionDate(symbol: string, session: Session, timestamp: number) {
  const local = chartTimeValue(timestamp, marketClock(symbol));
  const date = local.slice(0, 10);
  if (!date || session !== 'overnight' || local.slice(11, 13) < '20') return date;
  // The US overnight session uses the same reference close on both sides of midnight.
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function sameSession(symbol: string, session: Session, first: number, second: number) {
  return sessionDate(symbol, session, first) === sessionDate(symbol, session, second);
}

function changeAt(last: number, previousClose?: number | null) {
  if (previousClose == null || previousClose <= 0) return { change: null, changePercent: null };
  const change = last - previousClose;
  return { change, changePercent: change / previousClose * 100 };
}

function freshUpdate<T extends { timestamp: number; last: number }>(symbol: string, session: Session,
  baseline?: T, live?: LiveQuote) {
  if (!live || (baseline && live.timestamp < baseline.timestamp)) return;
  const prior = baseline && sameSession(symbol, session, baseline.timestamp, live.timestamp) ? baseline : undefined;
  const available = (key: Metric) => {
    const record = live.fields[key];
    return record && (!prior || record.timestamp >= prior.timestamp) ? record : undefined;
  };
  const recent = available('last');
  const price = recent ? { last: recent.value, timestamp: recent.timestamp } : prior;
  if (!price) return;
  return { field: (key: Metric) => available(key)?.value, prior, last: price.last, timestamp: price.timestamp };
}

function sessionQuote(symbol: string, session: MarketSessionQuote['session'],
  baseline?: MarketSessionQuote, update?: LiveQuote): MarketSessionQuote | undefined {
  const fresh = freshUpdate(symbol, session, baseline, update);
  if (!fresh) return baseline;
  const { field, prior, last, timestamp } = fresh;
  const previousClose = prior?.previousClose ?? null;
  return { session, last, timestamp, previousClose, ...changeAt(last, previousClose),
    volume: field('volume') ?? prior?.volume ?? null, turnover: field('turnover') ?? prior?.turnover ?? null };
}

function regularQuote(symbol: string, baseline?: MarketQuote, update?: LiveQuote): MarketQuote | undefined {
  const fresh = freshUpdate(symbol, 'regular', baseline, update);
  if (!fresh) return baseline;
  const { field, prior, last, timestamp } = fresh;
  const previousClose = prior?.previousClose ?? null;
  return {
    symbol, last, timestamp, previousClose, ...changeAt(last, previousClose),
    open: field('open') ?? prior?.open, high: field('high') ?? prior?.high, low: field('low') ?? prior?.low,
    volume: field('volume') ?? prior?.volume, turnover: field('turnover') ?? prior?.turnover,
    tradeStatus: field('tradeStatus') ?? prior?.tradeStatus,
  };
}

function mergeSnapshots(prior: MarketQuote | undefined, next: MarketQuote): MarketQuote {
  if (!prior) return next;
  const regular = next.timestamp >= prior.timestamp ? next : prior;
  const sessions = extendedSessions.flatMap((session) => {
    const previous = prior.sessions?.find((entry) => entry.session === session);
    const latest = next.sessions?.find((entry) => entry.session === session);
    if (!latest) return previous ?? [];
    return !previous || latest.timestamp >= previous.timestamp ? latest : previous;
  });
  return { ...regular, sessions };
}

export function createQuoteBook() {
  const entries = new Map<string, QuoteEntry>();
  const values = new Map<string, MarketQuote>();

  function get(symbol: string) {
    let entry = entries.get(symbol);
    if (!entry) {
      entry = { updates: {} };
      entries.set(symbol, entry);
    }
    return entry;
  }

  function publish(symbol: string, { snapshot, updates }: QuoteEntry) {
    const regular = regularQuote(symbol, snapshot, updates.regular);
    if (!regular) return false;
    const liveSessions = extendedSessions.flatMap((session) =>
      sessionQuote(symbol, session, snapshot?.sessions?.find((part) => part.session === session), updates[session]) ?? []);
    values.set(symbol, { ...regular, sessions: liveSessions });
    return true;
  }

  return {
    values,
    push(update: MarketQuoteUpdate) {
      const { symbol, session, timestamp, sequence } = update;
      if (!sessions.includes(session) || !Number.isFinite(timestamp) || timestamp <= 0) return false;
      const entry = get(symbol);
      const prior = entry.updates[session];
      if (prior && timestamp < prior.timestamp) return false;
      const priorSequence = prior?.sequence;
      if (timestamp === prior?.timestamp && sequence && priorSequence &&
        (sequence.length < priorSequence.length || sequence.length === priorSequence.length && sequence <= priorSequence)) return false;
      const fields = prior && sameSession(symbol, session, prior.timestamp, timestamp) ? { ...prior.fields } : {};
      for (const key of metrics) {
        const value = update[key];
        if (typeof value === 'number' && Number.isFinite(value)) fields[key] = { value, timestamp };
      }
      entry.updates[session] = { timestamp, sequence, fields };
      return publish(symbol, entry);
    },
    snapshot(snapshot: MarketQuote) {
      const entry = get(snapshot.symbol);
      entry.snapshot = mergeSnapshots(entry.snapshot, snapshot);
      return publish(snapshot.symbol, entry);
    },
    repairKey(symbol: string) {
      const entry = entries.get(symbol);
      if (!entry) return '';
      return sessions.flatMap((session) => {
        const update = entry.updates[session];
        if (!update) return [];
        const known = session === 'regular' ? entry.snapshot : entry.snapshot?.sessions?.find((part) => part.session === session);
        return !known || !sameSession(symbol, session, known.timestamp, update.timestamp) && update.timestamp > known.timestamp
          ? [`${session}:${sessionDate(symbol, session, update.timestamp)}`] : [];
      }).join(',');
    },
    retain(symbols: ReadonlySet<string>) {
      for (const symbol of entries.keys()) {
        if (symbols.has(symbol)) continue;
        entries.delete(symbol);
        values.delete(symbol);
      }
    },
  };
}
