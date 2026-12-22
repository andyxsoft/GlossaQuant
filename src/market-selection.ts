import { routeEnvironment } from './market-environment';
import { browserScreen } from './browser-screen';
import type { MarketTradeSessions } from './data';
import type { MarketSelection, MarketSnapshot } from './market-feed';
import { isCustomMarketPeriod, marketPeriodSeconds, normalizeMarketPeriod } from './market-periods';
import { resumeBrowserPage, workbenchHost } from './workbench-host';
import { lastDemoInterval, workbenchPreferences } from './workbench-preferences';
import { workspaceStorage } from './workspace-storage';

const selectionKey = 'local-indicator-workbench.market.v1';
export const regularSessionKey = 'local-indicator-workbench.market-regular-only.v1';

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

export function lastRegularSessionPreference(): boolean {
  try {
    const saved = workspaceStorage.getItem(regularSessionKey);
    if (saved !== null) return saved === 'true';
  }
  catch { /* A new chart can still use the configured default. */ }
  return workbenchPreferences().chartSession === 'intraday';
}

export function startupMode() {
  return resumeBrowserPage || (browserScreen && browserScreen > 1) ? 'last' : workbenchPreferences().startup;
}

export function startupSelection() {
  const prefs = workbenchPreferences();
  const mode = startupMode();
  if (mode === 'layout' || (mode === 'last' && lastDemoInterval())) return;
  const { symbol, period } = mode === 'last' ? lastMarketSelection()
    : { symbol: prefs.symbol, period: prefs.chartPeriod || '5m' };
  const regular = lastRegularSessionPreference() ? 'intraday' : 'all';
  try {
    return marketSelection(symbol, period, mode === 'symbol' && prefs.chartSession !== 'remember' ? prefs.chartSession : regular);
  } catch { /* Let normal selection validation handle an obsolete saved symbol. */ }
}

let startup: { selection: MarketSelection; snapshot: MarketSnapshot } | undefined;
let pendingCache: Promise<void> | undefined;
let claimed = false;

// Only prefetch a resolved primary chart. Custom intervals need the normal
// source-window aggregation. Nothing here changes a subscription or a chart.
export function warmStartupMarket() {
  if (!workbenchHost) return;
  const selection = startupSelection();
  if (!selection) return;
  const chart = isCustomMarketPeriod(selection.period) ? undefined : { ...selection, limit: 720 };
  if (chart) pendingCache = workbenchHost.core.invoke<MarketSnapshot>('read_market_cache', chart).then(snapshot => {
    if (!claimed && snapshot.candles.length) startup = { selection, snapshot };
  }).catch(() => { /* The normal chart load retries through the gateway. */ });
  void workbenchHost.core.invoke('warm_market_stream', { chart, environment: routeEnvironment() }).catch(() => {});
}

// A preloaded entry can evaluate before the browser services the SQLite
// response. Give it a turn, without blocking startup on an unavailable host.
export async function startupMarket() {
  if (pendingCache && !startup) {
    await Promise.race([pendingCache, new Promise(resolve => setTimeout(resolve, 24))]);
  }
  return resolvedStartupMarket();
}

function resolvedStartupMarket() {
  return startup && sameMarketSelection(startup.selection, startupSelection()) ? startup : undefined;
}

export function takeStartupMarket() {
  claimed = true;
  const valid = resolvedStartupMarket();
  pendingCache = undefined;
  startup = undefined;
  return valid;
}
