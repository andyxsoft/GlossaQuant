import {
  listenMarketReconnect, listenMarketQuotes, listenMarketQuoteSubscription, readMarketQuotes, setMarketQuoteSymbols,
  type MarketQuoteSubscription, type MarketQuoteUpdate,
} from './market-feed';
import { createQuoteBook } from './quote-book';

const quoteBatchSize = 200;
const snapshotInterval = 30_000;
const detailSnapshotInterval = 60_000;
const pushQuietInterval = 65_000;
const renderInterval = 100;

export interface WatchlistQuoteStatus {
  total: number;
  subscribed: number;
  hasQuotes: boolean;
  hasRecentPush: boolean;
  snapshotFailed: boolean;
}

interface WatchlistQuoteOptions {
  symbols(): string[];
  retainedSymbols(): ReadonlySet<string>;
  needsStatistics(symbol: string): boolean;
  onPrices(symbols: ReadonlySet<string>): void;
  onStatus(status: WatchlistQuoteStatus): void;
}

export function createWatchlistQuotes({ symbols, retainedSymbols, needsStatistics, onPrices, onStatus }: WatchlistQuoteOptions) {
  const book = createQuoteBook();
  const lastPull = new Map<string, number>();
  const lastPush = new Map<string, number>();
  const lastRepair = new Map<string, string>();
  const changed = new Set<string>();
  let targets: string[] = [];
  let scope = new Set<string>();
  let subscribed = new Set<string>();
  let listening = false;
  let subscriptionGeneration = -1;
  let postedKey = '';
  let posting = false;
  let resubmit = false;
  let pulling = false;
  let repull = false;
  let snapshotFailed = false;
  let renderTimer: number | undefined;
  let repairTimer: number | undefined;

  function status() {
    const oldestFreshPush = Date.now() - pushQuietInterval;
    onStatus({ total: targets.length, subscribed: subscribed.size,
      hasQuotes: targets.some((symbol) => book.current.has(symbol)),
      hasRecentPush: targets.some((symbol) => (lastPush.get(symbol) ?? -Infinity) >= oldestFreshPush),
      snapshotFailed });
  }

  function render(symbol: string) {
    changed.add(symbol);
    if (renderTimer !== undefined) return;
    renderTimer = window.setTimeout(() => {
      renderTimer = undefined;
      const updates = new Set(changed);
      changed.clear();
      onPrices(updates);
      status();
    }, renderInterval);
  }

  function acceptSubscription(result: MarketQuoteSubscription) {
    if (!listening || !Array.isArray(result?.subscribed)) return;
    if (result.generation !== undefined) {
      if (result.generation < subscriptionGeneration) return;
      subscriptionGeneration = result.generation;
    }
    const requested = new Set(targets.slice(0, quoteBatchSize));
    const next = new Set(result.subscribed.filter((symbol) => requested.has(symbol)));
    for (const symbol of subscribed) {
      if (!next.has(symbol)) lastPush.delete(symbol);
    }
    subscribed = next;
    status();
    void pull();
  }

  async function reconcile(force: boolean) {
    if (!listening) return;
    const requested = targets.slice(0, quoteBatchSize);
    const key = requested.join(',');
    if (posting) {
      resubmit ||= force || postedKey !== key;
      return;
    }
    if (key === postedKey && (!force || !key)) return;
    postedKey = key;
    posting = true;
    try {
      const result = await setMarketQuoteSymbols(requested);
      if (key === targets.slice(0, quoteBatchSize).join(',')) acceptSubscription(result);
    } catch {
      if (key === targets.slice(0, quoteBatchSize).join(',')) acceptSubscription({ subscribed: [], unavailable: requested });
    } finally {
      posting = false;
      if (resubmit) {
        resubmit = false;
        void reconcile(true);
      }
    }
  }

  function requiresSnapshot(symbol: string, now: number) {
    const attempted = lastPull.get(symbol);
    if (attempted === undefined) return true;
    const repair = book.repairKey(symbol);
    if (repair && repair !== lastRepair.get(symbol)) return true;
    if (now - attempted < snapshotInterval) return false;
    // The SDK's merged US pushes cannot supply reliable per-session daily statistics.
    if (symbol.endsWith('.US') && needsStatistics(symbol) && now - attempted >= detailSnapshotInterval) return true;
    const latest = lastPush.get(symbol);
    return Boolean(repair) || !subscribed.has(symbol) || latest === undefined || now - latest >= pushQuietInterval;
  }

  async function pull() {
    if (pulling) {
      repull = true;
      return;
    }
    const required = targets.filter((symbol) => requiresSnapshot(symbol, Date.now()));
    if (!required.length) return;
    pulling = true;
    let failed = false;
    try {
      for (let offset = 0; offset < required.length; offset += quoteBatchSize) {
        const batch = required.slice(offset, offset + quoteBatchSize).filter((symbol) => scope.has(symbol));
        if (!batch.length) continue;
        const now = Date.now();
        for (const symbol of batch) {
          lastPull.set(symbol, now);
          lastRepair.set(symbol, book.repairKey(symbol));
        }
        try {
          const requested = new Set(batch);
          const quotes = await readMarketQuotes(batch);
          for (const quote of quotes) {
            if (scope.has(quote.symbol) && requested.has(quote.symbol) && book.snapshot(quote)) render(quote.symbol);
          }
        } catch {
          failed ||= batch.some((symbol) => scope.has(symbol));
        }
      }
    } finally {
      pulling = false;
      snapshotFailed = failed;
      status();
      if (repull) {
        repull = false;
        void pull();
      }
    }
  }

  function receive(update: MarketQuoteUpdate) {
    if (!scope.has(update?.symbol) || !Number.isFinite(update.timestamp) || update.timestamp <= 0) return;
    if (book.push(update)) {
      const price = book.current.get(update.symbol);
      if (price && price.session === update.session && price.timestamp === update.timestamp && price.last === update.last) {
        lastPush.set(update.symbol, Date.now());
      }
      render(update.symbol);
    }
    const repair = book.repairKey(update.symbol);
    if (repair && repair !== lastRepair.get(update.symbol) && repairTimer === undefined) {
      repairTimer = window.setTimeout(() => {
        repairTimer = undefined;
        void pull();
      }, renderInterval);
    }
  }

  function refresh(force = false) {
    targets = [...new Set(symbols())];
    scope = new Set(targets);
    subscribed = new Set([...subscribed].filter((symbol) => scope.has(symbol)));
    const retain = retainedSymbols();
    book.retain(retain);
    for (const symbol of lastPull.keys()) {
      if (retain.has(symbol)) continue;
      lastPull.delete(symbol);
      lastRepair.delete(symbol);
    }
    for (const symbol of lastPush.keys()) {
      if (!scope.has(symbol)) lastPush.delete(symbol);
    }
    status();
    void reconcile(force);
    void pull();
  }

  function recover() {
    lastPull.clear();
    lastPush.clear();
    lastRepair.clear();
    refresh(true);
  }

  void listenMarketQuotes(receive).then(() => {
    listening = true;
    void reconcile(false);
  }, () => { /* Periodic quote snapshots remain available. */ });
  void listenMarketQuoteSubscription(acceptSubscription).catch(() => { /* Commands also return subscription state. */ });
  void listenMarketReconnect(recover)?.catch(() => { /* The timer also reconciles. */ });
  window.setInterval(() => refresh(true), snapshotInterval);

  return { values: book.values, current: book.current, refresh: () => refresh(), recover };
}
