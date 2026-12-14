import type { Candle, Dataset } from './data';
import { getLocale } from './i18n';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { cachedMarket, marketError, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, marketSelection,
  supportsFullMarketSession, syncComparisonMarket, type MarketSelection, type MarketSourceSnapshot } from './market-feed';

type Snapshot = Awaited<ReturnType<typeof cachedMarket>>;
const cacheRequests = new Map<string, Promise<Snapshot>>();
const refreshRequests = new Map<string, Promise<Snapshot>>();

export function withSecondarySessionDefault(selection: MarketSelection): MarketSelection {
  return !selection.tradeSessions && supportsFullMarketSession(selection)
    ? { ...selection, tradeSessions: 'all' }
    : selection;
}

function coalesce(
  requests: Map<string, Promise<Snapshot>>,
  key: string,
  read: () => Promise<Snapshot>,
) {
  const existing = requests.get(key);
  if (existing) return existing;
  const request = Promise.resolve().then(read).finally(() => requests.delete(key));
  requests.set(key, request);
  return request;
}

function waitFor<T>(request: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    request.then((value) => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    }, (error: unknown) => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

function datasetFor(market: MarketSelection, candles: readonly Candle[]): Dataset {
  return {
    name: market.symbol,
    candles: [...candles],
    interval: marketPeriodSeconds(market.period),
    hasVolume: true,
    pineTimeframe: marketPeriodTimeframe(market.period),
    cadenceLabel: marketPeriodLabel(market.period),
    marketTradeSessions: market.tradeSessions,
  };
}

export async function loadMultiChartData(
  requested: MarketSelection,
  signal: AbortSignal,
  onCache: (dataset: Dataset) => void,
  onSource?: (source: MarketSourceSnapshot, published: readonly Candle[]) => void,
): Promise<{ dataset: Dataset; warning?: string }> {
  signal.throwIfAborted();
  if (!desktop) {
    throw new Error(getLocale() === 'en'
      ? 'Open the desktop app to get Longbridge chart data.'
      : '请在桌面 App 查看长桥行情。');
  }
  const market = withSecondarySessionDefault(marketSelection(requested.symbol, requested.period, requested.tradeSessions));
  const key = [market.symbol, market.period, market.tradeSessions ?? 'intraday'].join(':');
  let cached: Dataset | undefined;

  let first: Snapshot | undefined;
  try {
    first = await waitFor(coalesce(cacheRequests, key, () => cachedMarket(market, true)), signal);
  } catch {
    // The refresh has its own cache read and can still report the latest state.
    signal.throwIfAborted();
  }
  signal.throwIfAborted();
  if (first?.candles.length) {
    cached = datasetFor(market, first.candles);
    onCache(cached);
  }
  if (first?.source) onSource?.(first.source, first.candles);

  signal.throwIfAborted();
  try {
    const refreshed = await waitFor(coalesce(refreshRequests, key, () => syncComparisonMarket(market, true)), signal);
    signal.throwIfAborted();
    if (refreshed.source) onSource?.(refreshed.source, refreshed.candles);
    if (refreshed.candles.length) {
      return { dataset: datasetFor(market, refreshed.candles), warning: refreshed.warning };
    }
    throw new Error(refreshed.warning ?? (getLocale() === 'en'
      ? 'Longbridge has not returned confirmed candles for this chart.'
      : '长桥没有返回该副图的已确认 K 线。'));
  } catch (error) {
    signal.throwIfAborted();
    const warning = marketError(error);
    if (cached) return { dataset: cached, warning };
    throw new Error(warning);
  }
}
