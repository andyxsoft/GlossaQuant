import { chartRangeBounds, type ChartRangePreset } from './chart-range';
import { maxBars, type Candle, type Dataset } from './data';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { marketError, loadMarketHistoryBefore, marketPeriodSeconds, type MarketSelection } from './market-feed';

const pageBars = 720;
const maxPages = 4;
const incomplete = '图表时间范围超出当前样本。';
const empty = '当前周期没有可用的 K 线。';
const unavailable = '行情暂时无法加载，请重试。';
const requests = new Map<string, ReturnType<typeof loadMarketHistoryBefore>>();

interface ChartRangeHistory {
  earlier: Candle[];
  warning?: string;
  retry?: boolean;
}

export function readChartHistoryPage(selection: MarketSelection, anchor: number, limit: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const key = JSON.stringify([selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', anchor, limit]);
  let request = requests.get(key);
  if (!request) {
    request = loadMarketHistoryBefore(selection, anchor, limit).finally(() => requests.delete(key));
    requests.set(key, request);
  }
  const pending = request;
  return new Promise<Awaited<typeof pending>>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    pending.then((page) => {
      signal.removeEventListener('abort', abort);
      resolve(page);
    }, (error: unknown) => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}

export interface HistoryPageState {
  pending?: AbortController;
  exhausted?: boolean;
  retryAt?: number;
  status?: string;
  warning?: string;
}

interface HistoryTarget {
  state: HistoryPageState;
  selection: MarketSelection;
  current(): Dataset | undefined;
  beforeApply?(signal: AbortSignal): Promise<void>;
  prepend(latest: Dataset, earlier: Candle[]): void | Promise<void>;
  refresh(state: HistoryPageState): void;
}

// Each chart owns its cancellation and viewport. The page boundary, capacity and
// retry policy must be identical even when a live candle arrives during the read.
export async function loadEarlierPage(target: HistoryTarget, read = readChartHistoryPage) {
  const { state, selection } = target;
  if (state.pending || state.exhausted || performance.now() < (state.retryAt ?? 0)) return;
  const data = target.current();
  const anchor = data?.candles[0]?.time;
  if (!data || anchor === undefined) return;
  const limit = Math.min(pageBars, maxBars - data.candles.length);
  const full = '已达到图表 K 线数量上限';
  const retry = '历史行情加载失败，可继续拖动重试';
  state.warning = undefined;
  if (limit <= 0) {
    state.status = full;
    target.refresh(state);
    return;
  }

  const pending = new AbortController();
  const { signal } = pending;
  state.pending = pending;
  state.status = '正在加载更早的 K 线…';
  target.refresh(state);
  let status: string | undefined;
  let warning: string | undefined;
  try {
    const result = await read(selection, anchor, limit, signal);
    if (target.beforeApply) await target.beforeApply(signal);
    const latest = target.current();
    if (signal.aborted || !latest || latest.candles[0]?.time !== anchor) return;
    const capacity = maxBars - latest.candles.length;
    const candidates = result.candles.filter(bar => bar.time < anchor);
    const earlier = capacity > 0 ? candidates.slice(-Math.min(limit, capacity)) : [];
    const exhausted = result.exhausted && earlier.length === candidates.length;
    warning = result.warning;
    if (exhausted) status = '已到最早可用的 K 线';
    else if (earlier.length >= capacity) status = full;
    else if (warning || !earlier.length) status = retry;
    if (earlier.length) await target.prepend(latest, earlier);
    if (!signal.aborted && state.pending === pending) state.exhausted = exhausted;
  } catch (error) {
    status = retry;
    warning = marketError(error);
  } finally {
    if (!signal.aborted && state.pending === pending) {
      state.pending = undefined;
      state.retryAt = status === retry ? performance.now() + 1500 : undefined;
      state.status = status;
      state.warning = warning;
      target.refresh(state);
    }
  }
}

export async function loadChartRangeHistory(
  preset: ChartRangePreset,
  dataset: Dataset,
  selection: MarketSelection | undefined,
  signal: AbortSignal,
  provisional?: Candle,
): Promise<ChartRangeHistory> {
  signal.throwIfAborted();
  const boundsFor = (source: Dataset) => chartRangeBounds(preset, provisional && Number.isSafeInteger(provisional.time)
    && provisional.time > (source.candles.at(-1)?.time ?? 0)
    ? { ...source, candles: [...source.candles, provisional] } : source);
  const bounds = boundsFor(dataset);
  if (!bounds) return { earlier: [], warning: empty };
  if (bounds.covered || preset === 'all') return { earlier: [] };
  if (!dataset.candles.length || !desktop || !selection || dataset.demo || dataset.name !== selection.symbol
    || dataset.interval !== marketPeriodSeconds(selection.period)
    || (dataset.marketTradeSessions ?? 'intraday') !== (selection.tradeSessions ?? 'intraday')) {
    return { earlier: [], warning: incomplete };
  }

  let current = dataset;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const anchor = current.candles[0].time;
    const requestedFrom = boundsFor(current)?.requestedFrom;
    const needed = requestedFrom === undefined ? pageBars : Math.max(1, Math.ceil((anchor - requestedFrom) / current.interval) + 1);
    const limit = Math.min(pageBars, needed, maxBars - current.candles.length);
    if (limit <= 0) break;
    let page;
    try {
      page = await readChartHistoryPage(selection, anchor, limit, signal);
    } catch {
      signal.throwIfAborted();
      return { earlier: current.candles.slice(0, current.candles.length - dataset.candles.length), warning: unavailable, retry: true };
    }
    signal.throwIfAborted();

    const unique = new Map<number, Candle>();
    for (const bar of page.candles) {
      if (Number.isSafeInteger(bar.time) && bar.time > 0 && bar.time < anchor) unique.set(bar.time, bar);
    }
    const bars = [...unique.values()].sort((first, next) => first.time - next.time).slice(-limit);
    current = { ...current, candles: [...bars, ...current.candles] };
    const earlier = current.candles.slice(0, current.candles.length - dataset.candles.length);
    if (boundsFor(current)?.covered) return { earlier };
    if (page.warning) return { earlier, warning: page.warning, retry: true };
    if (page.exhausted || !bars.length) break;
  }
  return { earlier: current.candles.slice(0, current.candles.length - dataset.candles.length), warning: incomplete };
}
