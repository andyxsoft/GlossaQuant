import { prepareLivePlot } from './live-plot';
import type { Candle, Dataset } from './data';
import type { MarketSelection } from './market-feed';
import type { PineInputValue, PineResult } from './pine';
import {
  alertDataset, observePlotUpdate, observeScriptAlert, type ScriptAlertCommit, type ScriptAlertEvent,
  type ScriptAlertMonitorState, type ScriptAlertObservation, type ScriptAlertRule,
} from './script-alerts';

interface CandleUpdate extends MarketSelection {
  candle: Candle;
  confirmed: boolean;
}

interface LiveMonitorOptions {
  list(): Promise<{ rules: ScriptAlertRule[] }>;
  subscribe(markets: MarketSelection[]): Promise<(MarketSelection & { subscribed: boolean })[]>;
  sample(market: MarketSelection, limit: number): Promise<Candle[]>;
  commit(input: ScriptAlertCommit): Promise<{ rule: ScriptAlertRule | null; events: ScriptAlertEvent[] }>;
  run(dataset: Dataset, source: string, inputs: Record<string, PineInputValue>, confirmed: boolean): Promise<PineResult>;
  onStatus(state: ScriptAlertMonitorState): void;
  onChange(): void;
}

interface WatchedRule {
  rule: ScriptAlertRule;
  previous?: ScriptAlertObservation;
  firedAt?: number;
  tail?: { prefix: Candle[]; plot: ReturnType<typeof prepareLivePlot> };
}

interface Feed {
  market: MarketSelection;
  rules: Map<number, WatchedRule>;
  history: Promise<Candle[] | undefined>;
  last?: CandleUpdate;
  failed: boolean;
}

const marketKey = ({ symbol, period, tradeSessions }: MarketSelection) =>
  JSON.stringify([symbol, period, tradeSessions ?? 'intraday']);
const warmupBars = 720;
const maximumBufferedUpdates = 128;

export function createRealtimeScriptAlertMonitor(options: LiveMonitorOptions) {
  let feeds = new Map<string, Feed>();
  let streamOpen = false;
  let subscriptionFailed = false;
  let syncing = false;
  let syncRequested = false;
  let observing = false;
  // The monitor has a single stream reader. Suspend it at the high-water mark
  // instead of throwing away crossings and restarting every market's baseline.
  let backpressure: Promise<void> | undefined;
  let resumeReader: (() => void) | undefined;
  function resume() {
    resumeReader?.();
    resumeReader = undefined;
    backpressure = undefined;
  }
  let scopeRequested = false;
  const waiting: { feed: Feed; rules: Feed['rules']; update: CandleUpdate }[] = [];

  function publishStatus() {
    options.onStatus(subscriptionFailed || Array.from(feeds.values()).some(({ failed }) => failed)
      ? 'unavailable' : feeds.size ? 'watching' : 'idle');
  }

  function warmup(market: MarketSelection) {
    return options.sample(market, warmupBars).catch(() => undefined);
  }

  async function sync() {
    syncRequested = true;
    if (syncing || !streamOpen) return;
    syncing = true;
    try {
      while (syncRequested && streamOpen) {
        syncRequested = false;
        const desired = new Map<string, { market: MarketSelection; rules: ScriptAlertRule[] }>();
        const { rules } = await options.list();
        for (const rule of rules) {
          if (!rule.realtime || rule.status !== 'active') continue;
          const key = marketKey(rule.market);
          const group = desired.get(key) ?? { market: rule.market, rules: [] };
          group.rules.push(rule);
          desired.set(key, group);
        }
        const markets = Array.from(desired.values(), ({ market }) => market);
        const shouldSubscribe = markets.length > 0 || scopeRequested;
        if (markets.length) scopeRequested = true;
        const results = shouldSubscribe ? await options.subscribe(markets) : [];
        scopeRequested = markets.length > 0;
        if (!streamOpen || syncRequested) continue;
        const ready = new Set(results.filter(({ subscribed }) => subscribed).map(marketKey));
        const next = new Map<string, Feed>();
        for (const [key, { market, rules: entries }] of desired) {
          if (!ready.has(key)) continue;
          const feed = feeds.get(key) ?? { market, rules: new Map(), history: warmup(market), failed: false };
          const watched = new Map<number, WatchedRule>();
          for (const rule of entries) {
            const existing = feed.rules.get(rule.id);
            watched.set(rule.id, existing?.rule.revision === rule.revision ? existing : { rule });
          }
          feed.rules = watched;
          next.set(key, feed);
        }
        feeds = next;
        subscriptionFailed = ready.size !== desired.size;
        publishStatus();
      }
    } catch {
      subscriptionFailed = true;
      publishStatus();
    } finally {
      syncing = false;
    }
  }

  async function observe(feed: Feed, rules: Feed['rules'], update: CandleUpdate) {
    const { candle, confirmed } = update;
    if (feed.last && (candle.time < feed.last.candle.time
      || candle.time === feed.last.candle.time && feed.last.confirmed)) return;
    if (feed.last && candle.time > feed.last.candle.time && !feed.last.confirmed) {
      // A confirmation is missing; reload the historical prefix before trusting a new signal.
      feed.history = warmup(feed.market);
      for (const watched of feed.rules.values()) watched.previous = undefined;
    }
    let history = await feed.history;
    if (!history) {
      feed.history = warmup(feed.market);
      throw new Error('Missing live alert history');
    }
    if (history.length && history[history.length - 1].time >= candle.time) {
      history = history.filter(({ time }) => time < candle.time);
      feed.history = Promise.resolve(history);
    }
    if (!history.length) throw new Error('Missing live alert warmup bars');
    let dataset: Dataset | undefined;
    const runs = new Map<string, Promise<PineResult>>();
    let incomplete = false;
    // A refresh can replace just one rule while older ticks are queued.
    // Preserve the other rules' ordering without replaying history into a new revision.
    for (const watched of rules.values()) {
      if (feed.rules.get(watched.rule.id) !== watched) continue;
      if (feeds.get(marketKey(feed.market)) !== feed) return;
      const { rule, previous, firedAt } = watched;
      if (firedAt === candle.time) continue;
      try {
        const sameBar = previous?.barTime === candle.time;
        let observation: ScriptAlertObservation | undefined;
        if (sameBar && rule.condition.kind === 'plot' && !Object.keys(rule.inputs).length) {
          // Anchor the shortcut to an actual isolated Pine evaluation on this
          // bar. A mismatch, missing warm-up or changed prefix falls back.
          if (watched.tail?.prefix !== history) {
            const plot = prepareLivePlot(history, rule.source);
            const matches = plot && plot.name === rule.condition.plot && feed.last
              && plot.value(feed.last.candle.close) === previous.value;
            watched.tail = { prefix: history, plot: matches ? plot : undefined };
          }
          const plot = watched.tail.plot;
          if (plot) {
            const value = plot.value(candle.close);
            if (Number.isFinite(value)) observation = observePlotUpdate(candle.time, value, rule.condition, previous.value);
          }
        }
        if (!observation) {
          const key = JSON.stringify([rule.source, rule.inputs]);
          let running = runs.get(key);
          dataset ??= alertDataset(feed.market, [...history, candle]);
          if (!running) {
            running = options.run(dataset, rule.source, rule.inputs, confirmed);
            runs.set(key, running);
          }
          [observation] = observeScriptAlert(dataset.candles, await running, rule.condition,
            history.at(-1)?.time ?? 0, sameBar && rule.condition.kind === 'plot' ? previous : undefined);
        }
        if (feeds.get(marketKey(feed.market)) !== feed) return;
        if (!observation || feed.rules.get(rule.id) !== watched) continue;
        const baseline = !previous;
        const matched = observation.matched && (!sameBar || !previous?.matched);
        if (baseline || !sameBar || matched) {
          const result = await options.commit({
            id: rule.id, revision: rule.revision, baseline, historyFrom: history[0].time,
            observations: [{ ...observation, matched }],
          });
          if (!result.rule || result.rule.status !== 'active' || result.rule.revision !== rule.revision) {
            if (feed.rules.get(rule.id) === watched) feed.rules.delete(rule.id);
            void sync();
          }
          if (result.events.length) {
            watched.firedAt = candle.time;
            options.onChange();
          }
        }
        watched.previous = observation;
      } catch {
        watched.previous = undefined;
        incomplete = true;
      }
    }
    feed.last = update;
    if (confirmed) feed.history = Promise.resolve([...history, candle].slice(-warmupBars));
    feed.failed = incomplete;
  }

  async function drain() {
    if (observing) return;
    observing = true;
    try {
      let item = waiting.shift();
      while (item) {
        const { feed, update } = item;
        if (feeds.get(marketKey(feed.market)) === feed) {
          try { await observe(feed, item.rules, update); }
          catch { feed.failed = true; }
          publishStatus();
        }
        if (waiting.length <= maximumBufferedUpdates / 2) resume();
        item = waiting.shift();
      }
    } finally {
      observing = false;
    }
  }

  function reset(connected: boolean) {
    if (feeds.size) subscriptionFailed = true;
    waiting.length = 0;
    resume();
    feeds = new Map();
    streamOpen = connected;
    publishStatus();
    if (connected) void sync();
  }

  return {
    refresh: () => { void sync(); },
    reset,
    push(update: CandleUpdate) {
      const feed = feeds.get(marketKey(update));
      if (!feed?.rules.size) return;
      waiting.push({ feed, rules: feed.rules, update });
      void drain();
      if (waiting.length >= maximumBufferedUpdates) {
        return backpressure ??= new Promise<void>(resolve => { resumeReader = resolve; });
      }
    },
  };
}
