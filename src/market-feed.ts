import { browserScreen } from './browser-screen';
import { marketDataSourceState, MarketDataUnavailable } from './market-data-gateway';
import { workspaceStorage } from './workspace-storage';
import type { Candle, MarketTradeSessions } from './data';
import { aggregateMarketPeriod } from './aggregate-market-period';
import { getLocale, t } from './i18n';
import { isCustomMarketPeriod, marketPeriodSeconds, normalizeMarketPeriod, sourceMarketPeriod, type MarketPeriod } from './market-periods';
import { hasProviderSymbolName, rememberProviderSymbolNames } from './symbol-display-name';
import type { SymbolItem, SymbolMarket } from './symbols';
import { workbenchPreferences } from './workbench-preferences';
import { marketReconnectEvent, nativeWorkbenchHost, workbenchHost } from './workbench-host';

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
export { native as desktopBridge };
const selectionKey = 'local-indicator-workbench.market.v1';
const historyLimit = 720;

export const desktop = Boolean(native);

export function setNativeLocale(locale: string) {
  return nativeWorkbenchHost?.core.invoke<void>('set_workbench_locale', { locale });
}

export async function saveNativeChartExport(file: Blob, name: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return native!.core.invoke<string>('save_chart_export', { name, bytes: Array.from(bytes) });
}

export function invokeResearch<T>(method: string, args: Record<string, unknown>) {
  if (!native) return Promise.reject(new Error('请在桌面 App 使用本地回测存档。'));
  return native.core.invoke<T>('research_call', { method, args });
}

export function supportsFullMarketSession({ symbol, period }: MarketSelection): boolean {
  return symbol.endsWith('.US') && marketPeriodSeconds(period) < 86_400;
}

export function sameMarketSelection(first?: MarketSelection, second?: MarketSelection): boolean {
  return first?.symbol === second?.symbol && first?.period === second?.period
    && (first?.tradeSessions ?? 'intraday') === (second?.tradeSessions ?? 'intraday');
}

export function marketSelection(symbol: string, period: string, tradeSessions?: MarketTradeSessions): MarketSelection {
  const normalized = symbol.trim().toUpperCase().replace(/^0+(?=[1-9]\d*\.HK$)/, '');
  if (!/^\.?[A-Z0-9][A-Z0-9.-]{0,22}\.(US|HK|SH|SZ|SG)$/.test(normalized)) {
    throw new Error('请输入带市场后缀的长桥标的，例如 AAPL.US、700.HK 或 600519.SH。');
  }
  const timeframe = normalizeMarketPeriod(period);
  if (!timeframe) throw new Error('请选择有效的 K 线周期。');
  const selection = { symbol: normalized, period: timeframe };
  return tradeSessions && supportsFullMarketSession(selection) ? { ...selection, tradeSessions } : selection;
}

export function lastMarketSelection(): MarketSelection {
  try {
    const value = JSON.parse(workspaceStorage.getItem(selectionKey) ?? 'null');
    if (typeof value?.symbol === 'string' && typeof value?.period === 'string') return marketSelection(value.symbol, value.period);
  } catch { /* A stale preference can be replaced by the default. */ }
  const { symbol, chartPeriod } = workbenchPreferences();
  return { symbol, period: chartPeriod || '5m' };
}

export function rememberMarket({ symbol, period }: MarketSelection) {
  try { workspaceStorage.setItem(selectionKey, JSON.stringify({ symbol, period })); } catch { /* The current session can still use the selection. */ }
}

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

function requestMarketSnapshot(command: string, selection: MarketSelection, limit: number) {
  const args = { ...selection, limit };
  if (command === 'sync_market') {
    return native!.core.invoke<MarketSnapshot>(command, { ...args, selectionRevision: nextSelectionRevision() });
  }
  const key = [marketDataSourceState().source, command, selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', limit].join(':');
  const pending = snapshotRequests.get(key);
  if (pending) return pending;
  const request = native!.core.invoke<MarketSnapshot>(command, args).finally(() => snapshotRequests.delete(key));
  snapshotRequests.set(key, request);
  return request;
}

async function marketSnapshot(command: string, selection: MarketSelection, preserveSource = false): Promise<MarketSnapshot> {
  if (!isCustomMarketPeriod(selection.period)) return requestMarketSnapshot(command, selection, historyLimit);
  const raw = await requestMarketSnapshot(command, sourceMarketSelection(selection), 1000);
  const { candles, current } = aggregateMarketPeriod(selection.symbol, selection.period).snapshot(raw.candles, raw.current);
  return { ...raw, candles: candles.slice(-historyLimit), current,
    source: preserveSource ? { candles: raw.candles, current: raw.current } : undefined };
}

export function cachedMarket(selection: MarketSelection, preserveSource = false) {
  return marketSnapshot('read_market_cache', selection, preserveSource);
}

export function syncMarket(selection: MarketSelection) {
  return marketSnapshot('sync_market', selection, true);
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
  return browserScreen ? native?.event.listen(marketReconnectEvent, reload) : undefined;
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
