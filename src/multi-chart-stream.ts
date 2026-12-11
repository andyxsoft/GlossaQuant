import { aggregateMarketPeriod } from './aggregate-market-period';
import type { Candle } from './data';
import {
  isCustomMarketPeriod, listenMarket, listenMarketReconnect, marketError, setSecondaryChartSubscriptions, sourceMarketSelection,
  type MarketCandleSubscription, type MarketSelection, type MarketSourceSnapshot, type MarketUpdate,
} from './market-feed';

const fallbackInterval = 30_000;
const quietInterval = 65_000;
const reconciliationInterval = 120_000;
const journalLimit = 500;

interface Source {
  selection: MarketSelection;
  journal: Map<number, MarketUpdate>;
  subscribed?: boolean;
  warning?: string;
  lastPushAt?: number;
}

interface Target {
  selection: MarketSelection;
  source: Source;
  lastHistoryAt?: number;
  aggregate?: ReturnType<typeof aggregateMarketPeriod>;
  seed?: MarketSourceSnapshot;
  current?: Candle;
}

interface StreamOptions {
  onState: (status: readonly MarketCandleSubscription[]) => void;
  onUpdate: (update: MarketUpdate) => void;
}

function key(selection: MarketSelection) {
  return `${selection.symbol}:${selection.period}:${selection.tradeSessions ?? 'intraday'}`;
}

function olderSequence(next: string | undefined, previous: string | undefined) {
  return next !== undefined && previous !== undefined
    && (next.length < previous.length || next.length === previous.length && next <= previous);
}

export function createMultiChartStream({ onState, onUpdate }: StreamOptions) {
  let targets = new Map<string, Target>();
  let sources = new Map<string, Source>();
  let listening = false;
  let attaching = false;
  let posting = false;
  let wantedKey = '';
  let scopeRevision = 0;
  let postedRevision = 0;

  function publishState() {
    const status: MarketCandleSubscription[] = [];
    for (const { selection, source, current } of targets.values()) {
      if (source.subscribed === undefined) continue;
      status.push({ ...selection, subscribed: source.subscribed, warning: source.warning,
        current: source.subscribed ? current : undefined });
    }
    onState(status);
  }

  function project(target: Target, update: MarketUpdate): MarketUpdate[] {
    const { selection, aggregate, seed } = target;
    if (!aggregate) return [{ ...update, ...selection }];
    if (!seed) return [];
    return aggregate.ingest(update.candle, update.confirmed).map((bar) => ({ ...selection, ...bar, sequence: update.sequence }));
  }

  function record(source: Source, update: MarketUpdate) {
    const at = update.candle.time;
    const previous = source.journal.get(at);
    if ((previous?.confirmed && !update.confirmed) ||
      (previous?.confirmed === update.confirmed && olderSequence(update.sequence, previous?.sequence))) return false;
    source.journal.set(at, update);
    if (source.journal.size > journalLimit) source.journal.delete(Math.min(...source.journal.keys()));
    return true;
  }

  function deliver(target: Target, update: MarketUpdate, bootstrap = false) {
    for (const projected of project(target, update)) {
      const at = target.current?.time;
      if (projected.confirmed) {
        if (at !== undefined && projected.candle.time >= at) target.current = undefined;
      } else if (at === undefined || projected.candle.time >= at) {
        target.current = projected.candle;
      }
      if (!bootstrap || projected.confirmed) onUpdate(projected);
    }
  }

  function receive(update: MarketUpdate) {
    const source = sources.get(key(update));
    if (!source || source.subscribed === false || !Number.isFinite(update.candle?.time) || !record(source, update)) return;
    source.lastPushAt = Date.now();
    for (const target of targets.values()) {
      if (target.source === source) deliver(target, update);
    }
  }

  function accepted(result: readonly MarketCandleSubscription[]) {
    const bySource = new Map(result.map((record) => [key(record), record]));
    for (const [id, source] of sources) {
      const reply = bySource.get(id);
      source.subscribed = reply?.subscribed === true;
      source.warning = reply?.warning;
      if (!source.subscribed) {
        for (const target of targets.values()) {
          if (target.source === source) target.current = undefined;
        }
      }
      const candle = reply?.current;
      if (!source.subscribed || !candle || !Number.isFinite(candle.time)
        || [...source.journal.keys()].some((time) => time >= candle.time)) continue;
      const update = { ...source.selection, candle, confirmed: false };
      record(source, update);
      for (const target of targets.values()) {
        if (target.source === source) deliver(target, update, true);
      }
    }
    publishState();
  }

  function failed(error: unknown) {
    const warning = marketError(error);
    for (const source of sources.values()) {
      source.subscribed = false;
      source.warning = warning;
    }
    for (const target of targets.values()) target.current = undefined;
    publishState();
  }

  async function reconcile(force = false) {
    if (!listening || posting || (postedRevision === scopeRevision && (!force || !sources.size))) return;
    const requestedRevision = scopeRevision;
    const selections = [...sources.values()].map(({ selection }) => selection);
    postedRevision = requestedRevision;
    posting = true;
    let retrying = false;
    for (const source of sources.values()) {
      if (source.subscribed !== false) continue;
      source.subscribed = undefined;
      source.warning = undefined;
      retrying = true;
    }
    if (retrying) publishState();
    try {
      const result = await setSecondaryChartSubscriptions(selections);
      if (scopeRevision === requestedRevision) accepted(result);
    } catch (error) {
      if (scopeRevision === requestedRevision) failed(error);
    } finally {
      posting = false;
      if (scopeRevision !== requestedRevision) void reconcile();
    }
  }

  async function attach() {
    if (listening || attaching || !sources.size) return;
    attaching = true;
    try {
      await listenMarket(receive);
      listening = true;
      void reconcile();
    } catch (error) {
      failed(error);
    } finally {
      attaching = false;
    }
  }

  void listenMarketReconnect(() => {
    if (!sources.size) return;
    scopeRevision += 1;
    void reconcile();
  })?.catch(() => { /* The normal chart reconciliation can recover the subscription. */ });

  return {
    setSelections(selections: readonly MarketSelection[]) {
      const nextSources = new Map<string, Source>();
      const nextTargets = new Map<string, Target>();
      for (const selection of selections) {
        if (selection.symbol === 'DEMO') continue;
        const native = sourceMarketSelection(selection);
        const sourceKey = key(native);
        const source = nextSources.get(sourceKey) ?? sources.get(sourceKey)
          ?? { selection: native, journal: new Map() };
        nextSources.set(sourceKey, source);
        const id = key(selection);
        const target = targets.get(id) ?? {
          selection, source,
          aggregate: isCustomMarketPeriod(selection.period) ? aggregateMarketPeriod(selection.symbol, selection.period) : undefined,
        };
        nextTargets.set(id, target);
      }
      targets = nextTargets;
      sources = nextSources;
      const nextKey = [...sources.keys()].sort().join(',');
      if (nextKey !== wantedKey) {
        wantedKey = nextKey;
        scopeRevision += 1;
      }
      publishState();
      void attach();
      void reconcile();
    },
    seed(selection: MarketSelection, snapshot: MarketSourceSnapshot, published: readonly Candle[]) {
      const target = targets.get(key(selection));
      if (!target?.aggregate || target.seed === snapshot) return;
      target.seed = snapshot;
      target.aggregate.seed(snapshot.candles, snapshot.current, published);
      const last = published.at(-1);
      if (last && target.current && last.time >= target.current.time) target.current = undefined;
      for (const update of [...target.source.journal.values()].sort((a, b) => a.candle.time - b.candle.time)) {
        // Reconstruct the chart without treating stored updates as new live observations.
        deliver(target, { ...update, sequence: undefined });
      }
    },
    noteHistory(selection: MarketSelection) {
      const target = targets.get(key(selection));
      if (target) target.lastHistoryAt = Date.now();
    },
    needsHistory(selection: MarketSelection) {
      const target = targets.get(key(selection));
      if (!target) return selection.symbol !== 'DEMO';
      const { source, lastHistoryAt } = target;
      if (lastHistoryAt === undefined) return true;
      const now = Date.now();
      const quiet = !source.subscribed || source.lastPushAt === undefined || now - source.lastPushAt >= quietInterval;
      return now - lastHistoryAt >= (quiet ? fallbackInterval : reconciliationInterval);
    },
    refresh() {
      void attach();
      void reconcile(true);
    },
  };
}
