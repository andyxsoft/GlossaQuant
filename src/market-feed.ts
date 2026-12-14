import { routeEnvironment } from './market-environment';
import { browserScreen } from './browser-screen';
import { marketDataSourceState, MarketDataUnavailable } from './market-data-gateway';
import type { Candle, MarketTradeSessions } from './data';
import { aggregateMarketPeriod } from './aggregate-market-period';
import { getLocale, t } from './i18n';
import { isCustomMarketPeriod, marketPeriodSeconds, sourceMarketPeriod, type MarketPeriod } from './market-periods';
import { hasProviderSymbolName, rememberProviderSymbolNames } from './symbol-display-name';
import type { SymbolItem, SymbolMarket } from './symbols';
import { marketReconnectEvent, workbenchHost } from './workbench-host';

export type { MarketTradeSessions } from './data';
export {
  demoPeriodGroups, isCustomMarketPeriod, marketPeriodGroups, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, marketPeriods,
  normalizeMarketPeriod, sourceMarketPeriod, type MarketPeriod, type NativeMarketPeriod,
} from './market-periods';

export interface MarketSelection {
  symbol: string;
  period: MarketPeriod;
  tradeSessions?: MarketTradeSessions;
}

export interface MarketSourceSnapshot {
  candles: Candle[];
  current?: Candle;
}

export interface MarketSnapshot {
  // Identifies the confirmed raw window, before custom-period aggregation.
  version?: string;
  candles: Candle[];
  current?: Candle;
  cached: number;
  fetched: number;
  subscribed: boolean;
  warning?: string;
  source?: MarketSourceSnapshot;
}

export interface MarketHistoryWindow {
  candles: Candle[];
  cached: number;
  fetched: number;
  warning?: string;
}

interface MarketHistoryPage {
  candles: Candle[];
  exhausted: boolean;
  warning?: string;
}

export interface MarketUpdate extends MarketSelection {
  candle: Candle;
  confirmed: boolean;
  sequence?: string;
}

export interface MarketCandleSubscription extends MarketSelection {
  subscribed: boolean;
  current?: Candle;
  warning?: string;
}

export interface MarketQuote {
  symbol: string;
  last: number;
  change: number | null;
  changePercent: number | null;
  timestamp: number;
  previousClose?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume?: number | null;
  turnover?: number | null;
  tradeStatus?: number;
  sessions?: readonly MarketSessionQuote[];
}

export interface MarketSessionQuote {
  session: 'pre' | 'post' | 'overnight';
  last: number;
  timestamp: number;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  volume: number | null;
  turnover: number | null;
}

export interface MarketQuoteUpdate {
  symbol: string;
  session: 'regular' | MarketSessionQuote['session'];
  timestamp: number;
  sequence?: string;
  last?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
  turnover?: number;
  tradeStatus?: number;
}

export interface MarketQuoteSubscription {
  generation?: number;
  subscribed: string[];
  unavailable: string[];
}

const native = workbenchHost;
const historyLimit = 720;

export { lastMarketSelection, marketSelection, rememberMarket, sameMarketSelection, supportsFullMarketSession } from './market-selection';

export function sourceMarketSelection(selection: MarketSelection) {
  return { ...selection, period: sourceMarketPeriod(selection.period) };
}

function sourceLimit(selection: MarketSelection, count: number, ceiling: number) {
  const base = sourceMarketPeriod(selection.period);
  const ratio = marketPeriodSeconds(selection.period) / marketPeriodSeconds(base);
  return Math.min(ceiling, Math.ceil((count + 1) * ratio));
}

const snapshotRequests = new Map<string, Promise<MarketSnapshot>>();
let selectionRevision = 0;

function nextSelectionRevision() {
  selectionRevision = Math.max(selectionRevision + 1, Math.floor((performance.timeOrigin + performance.now()) * 1000));
  return selectionRevision;
}

type WindowReply = MarketSnapshot & { reused?: number };
type HistoryReady = number | { revision: number; snapshot: WindowReply };

function restoreWindow({ reused, ...snapshot }: WindowReply, limit: number, base?: MarketSnapshot): MarketSnapshot {
  if (reused === undefined) return snapshot;
  const prior = base?.source?.candles ?? base?.candles;
  if (!prior || !base?.version || !Number.isInteger(reused) || reused <= 0 || reused > prior.length
    || reused + snapshot.candles.length > limit || !snapshot.version
    || (snapshot.candles.length > 0 && prior.at(-1)!.time >= snapshot.candles[0].time)) {
    throw new Error('行情窗口不匹配，请重新同步。');
  }
  const candles = reused === prior.length && !snapshot.candles.length
    ? prior : prior.slice(-reused).concat(snapshot.candles);
  return { ...snapshot, candles };
}

function requestMarketSnapshot(command: string, selection: MarketSelection, limit: number, revision?: number, base?: MarketSnapshot) {
  const args = { ...selection, limit };
  if (command === 'sync_market') {
    return native!.core.invoke<WindowReply>(command, { ...args, selectionRevision: revision, baseVersion: base?.version })
      .then(reply => restoreWindow(reply, limit, base));
  }
  const key = [marketDataSourceState().source, command, selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', limit].join(':');
  const pending = snapshotRequests.get(key);
  if (pending) return pending;
  const request = native!.core.invoke<MarketSnapshot>(command, args).finally(() => snapshotRequests.delete(key));
  snapshotRequests.set(key, request);
  return request;
}

async function marketSnapshot(command: string, selection: MarketSelection, preserveSource = false, revision?: number, base?: MarketSnapshot): Promise<MarketSnapshot> {
  if (!isCustomMarketPeriod(selection.period)) return requestMarketSnapshot(command, selection, historyLimit, revision, base);
  const raw = await requestMarketSnapshot(command, sourceMarketSelection(selection), 1000, revision, base?.source ? base : undefined);
  return aggregateSnapshot(selection, raw, preserveSource);
}

function aggregateSnapshot(selection: MarketSelection, raw: MarketSnapshot, preserveSource: boolean) {
  const { candles, current } = aggregateMarketPeriod(selection.symbol, selection.period).snapshot(raw.candles, raw.current);
  return { ...raw, candles: candles.slice(-historyLimit), current,
    source: preserveSource ? { candles: raw.candles, current: raw.current } : undefined };
}

export function cachedMarket(selection: MarketSelection, preserveSource = false) {
  return marketSnapshot('read_market_cache', selection, preserveSource);
}

export function syncMarket(selection: MarketSelection, onHistoryReady?: (update?: MarketSnapshot) => void, base?: MarketSnapshot) {
  const revision = nextSelectionRevision();
  const listening = onHistoryReady && native!.event.listen<HistoryReady>('market-history-ready', ({ payload }) => {
    if ((typeof payload === 'number' ? payload : payload?.revision) !== revision || revision !== selectionRevision) return;
    // Both updates refer to the immutable window captured at invocation.
    // Losing or receiving this event twice cannot affect the final merge.
    let preview: MarketSnapshot | undefined;
    if (typeof payload !== 'number') {
      try {
        const custom = isCustomMarketPeriod(selection.period);
        const raw = restoreWindow(payload.snapshot, custom ? 1000 : historyLimit, base);
        preview = custom ? aggregateSnapshot(selection, raw, true) : raw;
      } catch { /* Fall back to a cache read. */ }
    }
    onHistoryReady(preview);
  }).catch(() => undefined);
  return marketSnapshot('sync_market', selection, true, revision, base).finally(() => {
    void listening?.then(stop => stop?.());
  });
}

export function syncComparisonMarket(selection: MarketSelection, preserveSource = false) {
  return marketSnapshot('sync_comparison_market', selection, preserveSource);
}

export function setSecondaryChartSubscriptions(selections: MarketSelection[]) {
  return native!.core.invoke<MarketCandleSubscription[]>('set_secondary_chart_subscriptions', { selections });
}

export async function loadMarketHistoryWindow(selection: MarketSelection, anchor: number, before: number, after: number) {
  if (!isCustomMarketPeriod(selection.period)) {
    return native!.core.invoke<MarketHistoryWindow>('load_market_history_window', { ...selection, anchor, before, after });
  }
  const raw = await native!.core.invoke<MarketHistoryWindow>('load_market_history_window', {
    ...sourceMarketSelection(selection), anchor,
    before: before ? sourceLimit(selection, before, 998) : 0,
    after: after ? sourceLimit(selection, after, 998) : 0,
  });
  const { candles } = aggregateMarketPeriod(selection.symbol, selection.period).snapshot(raw.candles);
  const earlier = candles.filter((bar) => bar.time < anchor);
  const later = candles.filter((bar) => bar.time >= anchor);
  return { ...raw, candles: [...(before ? earlier.slice(-before) : []), ...later.slice(0, after)] };
}

export async function loadMarketHistoryBefore(selection: MarketSelection, anchor: number, limit: number) {
  if (!isCustomMarketPeriod(selection.period)) {
    return native!.core.invoke<MarketHistoryPage>('load_market_history_before', { ...selection, anchor, limit });
  }
  const raw = await native!.core.invoke<MarketHistoryPage>('load_market_history_before', {
    ...sourceMarketSelection(selection), anchor, limit: sourceLimit(selection, Math.max(1, limit), 998),
  });
  const { candles } = aggregateMarketPeriod(selection.symbol, selection.period).snapshot(raw.candles, undefined, anchor);
  const earlier = candles.filter((bar) => (bar.periodEnd ?? bar.time) <= anchor);
  return { ...raw, candles: earlier.slice(-limit), exhausted: raw.exhausted && earlier.length <= limit };
}

type ProviderSymbol = SymbolItem & { nameEn?: string };

function recordMarketSymbols(items: ProviderSymbol[]): SymbolItem[] {
  rememberProviderSymbolNames(items);
  return items.map(({ nameEn, ...item }) => item);
}

export async function searchMarketSymbols(query: string, market: SymbolMarket, includeMetadata = false) {
  return recordMarketSymbols(await native!.core.invoke<ProviderSymbol[]>('search_market_symbols', {
    query, market: market === 'all' ? null : market, limit: 40,
    ...(includeMetadata ? { includeMetadata: true } : {}),
  }));
}

export async function verifyMarketSymbols(symbols: string[]) {
  return recordMarketSymbols(await native!.core.invoke<ProviderSymbol[]>('verify_watchlist_symbols', { symbols }));
}

const symbolNameRequests = new Map<string, number>();
const symbolNameQueue = new Set<string>();
const symbolNameRetry = 15_000;
const symbolNameBatchLimit = 200;

export function refreshMarketSymbolNames(symbols: readonly string[]) {
  if (!native || getLocale() !== 'en') return;
  const now = Date.now();
  const scheduled = symbolNameQueue.size > 0;
  for (const symbol of symbols) {
    if (symbolNameQueue.size === symbolNameBatchLimit) break;
    if (!hasProviderSymbolName(symbol) && (symbolNameRequests.get(symbol) ?? 0) <= now) symbolNameQueue.add(symbol);
  }
  if (scheduled || !symbolNameQueue.size) return;
  queueMicrotask(() => {
    const requested = [...symbolNameQueue];
    symbolNameQueue.clear();
    if (getLocale() !== 'en') return;
    for (const symbol of requested) symbolNameRequests.set(symbol, Infinity);
    void verifyMarketSymbols(requested).catch(() => {
      const retryAt = Date.now() + symbolNameRetry;
      for (const symbol of requested) symbolNameRequests.set(symbol, retryAt);
    });
  });
}

export function readMarketQuotes(symbols: string[]) {
  return native!.core.invoke<MarketQuote[]>('read_market_quotes', { symbols });
}

export function setMarketQuoteSymbols(symbols: string[]) {
  return native!.core.invoke<MarketQuoteSubscription>('set_market_quote_symbols', { symbols });
}

export function listenMarketQuotes(onQuote: (update: MarketQuoteUpdate) => void) {
  return native!.event.listen<MarketQuoteUpdate>('market-quote', ({ payload }) => onQuote(payload));
}

export function listenMarketQuoteSubscription(onSubscription: (status: MarketQuoteSubscription) => void) {
  return native!.event.listen<MarketQuoteSubscription>('market-quote-subscription', ({ payload }) => onSubscription(payload));
}

export function authorizeMarket(clientId: string, reuseSaved: boolean) {
  return native!.core.invoke<void>('authorize_market', { clientId, reuseSaved });
}

export function listenMarket(onCandle: (update: MarketUpdate) => void) {
  return native!.event.listen<MarketUpdate>('market-candle', ({ payload }) => onCandle(payload));
}

export function listenMarketReconnect(reload: () => void) {
  if (!native) return;
  const listeners = [native.event.listen('market-stream-recovered', reload)];
  if (browserScreen) listeners.push(native.event.listen(marketReconnectEvent, reload));
  return Promise.all(listeners).then(stops => () => stops.forEach(stop => stop()));
}

export function monitorMarketNetwork(interrupted: () => void) {
  if (!native) return;
  const check = (recover: boolean) => {
    if (marketDataSourceState().source !== 'longbridge') return;
    void native!.core.invoke('market_health', {
      environment: routeEnvironment(), refresh: navigator.onLine, recover,
    }).catch(() => { /* The native worker continues even if the view disconnects. */ });
  };
  let timer: number | undefined;
  const changed = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => check(navigator.onLine), 500);
  };
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  window.addEventListener('languagechange', () => check(false));
  (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener('change', changed);
  if (browserScreen) void native.event.listen(marketReconnectEvent, () => check(true)).catch(() => {});
  void native.event.listen('market-stream-interrupted', interrupted).catch(() => {});
}

export function listenMarketCache(onError: (message: string) => void) {
  return native!.event.listen<string>('market-cache-error', ({ payload }) => onError(payload));
}

export function stopMarket() {
  return native!.core.invoke<void>('stop_market', { selectionRevision: nextSelectionRevision() });
}

export function marketError(error: unknown): string {
  if (error instanceof MarketDataUnavailable) return t('{source} 暂未提供{feature}。可切换到长桥重试。', {
    source: t(error.label), feature: t(error.feature),
  });
  return error instanceof Error ? error.message : typeof error === 'string' ? error : '无法连接长桥行情';
}
