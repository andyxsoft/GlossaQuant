import type { Candle, Dataset, MarketTradeSessions } from './data';
import { chartTimeValue, exchangeClock, utcClock } from './exchange-time';
import type { ForwardHistoryState } from './forward-history-view';
import { workbenchHost as desktopBridge } from './workbench-host';
import { isCustomMarketPeriod, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, type MarketSelection } from './market-feed';

interface ForwardHistoryResult {
  symbol: string;
  period: string;
  tradeSessions: MarketTradeSessions;
  priceBasis: 'forward';
  priceBasisAsOf: number;
  priceBasisSnapshot: string;
  candles: Candle[];
  sourceTimes: number[];
  cached: number;
  fetched: number;
  stale: boolean;
  warning?: string;
}

export interface ForwardHistoryWindow {
  dataset: Dataset;
  requestedThrough?: string;
  stale: boolean;
  warning?: string;
}

const forwardRequests = new Map<string, Promise<ForwardHistoryResult>>();

export function forwardHistoryViewState(selection: MarketSelection, dataset: Dataset | undefined, label: string,
  active?: ForwardHistoryWindow): ForwardHistoryState {
  const clock = !dataset || dataset.interval >= 86_400 ? utcClock : exchangeClock(dataset);
  const dateFor = (bar?: Candle) => bar && chartTimeValue(bar.time, clock).slice(0, 10);
  return {
    key: JSON.stringify([selection.symbol, selection.period, selection.tradeSessions ?? 'intraday']),
    label,
    from: dateFor(dataset?.candles[0]),
    through: dateFor(dataset?.candles.at(-1)),
    active: Boolean(active),
    requestedThrough: active?.requestedThrough,
    asOf: active?.dataset.priceBasisAsOf,
    stale: active?.stale,
    warning: active?.warning,
  };
}

export async function loadForwardHistory(selection: MarketSelection, { through, refresh }:
  { through?: string; refresh: boolean }): Promise<ForwardHistoryWindow> {
  if (!desktopBridge || isCustomMarketPeriod(selection.period)) throw new Error('请在桌面 App 选择长桥原生 K 线周期。');
  const limit = 720;
  const key = JSON.stringify([selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', through, refresh]);
  let request = forwardRequests.get(key);
  if (!request) {
    request = desktopBridge.core.invoke<ForwardHistoryResult>('load_forward_history', { ...selection, through, limit, refresh })
      .finally(() => forwardRequests.delete(key));
    forwardRequests.set(key, request);
  }
  const result = await request;
  if (result?.priceBasis !== 'forward' || result.symbol !== selection.symbol || result.period !== selection.period
    || result.tradeSessions !== (selection.tradeSessions ?? 'intraday')
    || !Number.isSafeInteger(result.priceBasisAsOf) || result.priceBasisAsOf <= 0
    || !/^[a-f0-9]{32}$/.test(result.priceBasisSnapshot)
    || !Array.isArray(result.candles) || result.candles.length > limit
    || !Array.isArray(result.sourceTimes) || result.sourceTimes.length !== result.candles.length) {
    throw new Error('前复权行情来源或样本范围与所选图表不一致。');
  }
  if (result.candles.length < 2) throw new Error('所选日期没有足够的已收盘前复权 K 线。');
  return {
    dataset: {
      name: selection.symbol,
      candles: result.candles,
      interval: marketPeriodSeconds(selection.period),
      pineTimeframe: marketPeriodTimeframe(selection.period),
      cadenceLabel: marketPeriodLabel(selection.period),
      marketTradeSessions: selection.tradeSessions,
      hasVolume: true,
      priceBasis: result.priceBasis,
      priceBasisAsOf: result.priceBasisAsOf,
      priceBasisSnapshot: result.priceBasisSnapshot,
    },
    requestedThrough: through,
    stale: result.stale === true,
    warning: typeof result.warning === 'string' ? result.warning : undefined,
  };
}
