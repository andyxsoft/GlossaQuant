import { aggregateMarketPeriod } from './aggregate-market-period';
import { makeDemo, maxBars, type Candle, type Dataset } from './data';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { isCustomMarketPeriod, loadMarketHistoryWindow, marketPeriodLabel, marketPeriodSeconds,
  marketPeriodTimeframe, marketSelection, sourceMarketSelection, type MarketHistoryWindow, type MarketSelection } from './market-feed';
import { replayBarClose, replayPrefix } from './multi-chart-replay-time';

const warmupBars = 600;
const pageLimit = 998;
const maxPages = Math.ceil(maxBars / (pageLimit - 1)) + 1;
const pages = new Map<string, Promise<MarketHistoryWindow>>();

interface ReplayRange { from: number; to: number }
interface ReplayData { dataset?: Dataset; warning?: string }

function makeDataset(selection: MarketSelection, candles: Candle[] = []): Dataset {
  return {
    name: selection.symbol,
    candles,
    interval: marketPeriodSeconds(selection.period),
    hasVolume: true,
    pineTimeframe: marketPeriodTimeframe(selection.period),
    cadenceLabel: marketPeriodLabel(selection.period),
    marketTradeSessions: selection.tradeSessions,
  };
}

function matches(dataset: Dataset, selection: MarketSelection) {
  return !dataset.demo && dataset.name === selection.symbol
    && dataset.interval === marketPeriodSeconds(selection.period)
    && (dataset.marketTradeSessions ?? 'intraday') === (selection.tradeSessions ?? 'intraday');
}

function reaches(dataset: Dataset, last: Candle, cutoff: number) {
  return last.time >= cutoff || (replayBarClose(dataset, last) ?? -Infinity) >= cutoff;
}

function covers(dataset: Dataset, range: ReplayRange) {
  const first = dataset.candles[0];
  const last = dataset.candles.at(-1);
  return first && last && first.time <= range.from && reaches(dataset, last, range.to);
}

function historyPage(selection: MarketSelection, anchor: number, before: number, after: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const key = JSON.stringify([selection.symbol, selection.period, selection.tradeSessions ?? 'intraday', anchor, before, after]);
  let pending = pages.get(key);
  if (!pending) {
    pending = loadMarketHistoryWindow(selection, anchor, before, after).finally(() => pages.delete(key));
    pages.set(key, pending);
  }
  const request = pending;
  return new Promise<MarketHistoryWindow>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    request.then((page) => {
      signal.removeEventListener('abort', abort);
      resolve(page);
    }, (error: unknown) => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}

function freeze(source: Dataset | undefined, range: ReplayRange, complete: boolean): ReplayData {
  if (source) {
    const prefix = replayPrefix(source, range.to);
    const firstReplayBar = prefix.candles.findIndex((bar) => bar.time >= range.from);
    const beforeReplay = firstReplayBar === -1 ? prefix.candles.length : firstReplayBar;
    const start = Math.max(0, beforeReplay - warmupBars);
    const candles = prefix.candles.slice(start, start + maxBars).map((bar) => ({ ...bar }));
    if (candles.length) {
      const next = source.candles[prefix.candles.length];
      const omittedBeforeCutoff = next && (replayBarClose(source, next) ?? next.time) <= range.to;
      const partial = !complete || omittedBeforeCutoff || prefix.candles.length - start > maxBars;
      return { dataset: { ...prefix, candles }, warning: partial ? '该副图仅有部分已确认回放历史。' : undefined };
    }
  }
  return { warning: '该副图在所选回放区间没有已确认 K 线。' };
}

export async function loadMultiChartReplayData(
  requested: MarketSelection,
  range: ReplayRange,
  known: Dataset | undefined,
  signal: AbortSignal,
): Promise<ReplayData> {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to) || range.from <= 0 || range.to < range.from) {
    return freeze(undefined, range, false);
  }
  if (requested.symbol === 'DEMO') {
    const interval = requested.period === '5m' ? 300 : 3600;
    const source = known?.demo && known.interval === interval ? known
      : { ...makeDemo(interval), cadenceLabel: marketPeriodLabel(requested.period) };
    return freeze(source, range, true);
  }

  const selection = marketSelection(requested.symbol, requested.period, requested.tradeSessions);
  const loaded = known && matches(known, selection) ? known : undefined;
  if (loaded && covers(loaded, range)) return freeze(loaded, range, true);
  if (!desktop) return freeze(loaded, range, false);

  const raw = sourceMarketSelection(selection);
  const native = makeDataset(raw);
  const sourceRatio = marketPeriodSeconds(selection.period) / native.interval;
  const candles: Candle[] = [];
  const collected = new Set<number>();
  const initial = Math.min(range.from, Math.floor(Date.now() / 1000));
  let anchor = initial;
  let complete = false;

  for (let pageIndex = 0; pageIndex < maxPages && candles.length < maxBars; pageIndex++) {
    const overlap = pageIndex > 0 ? 1 : 0;
    const before = pageIndex === 0 ? Math.min(pageLimit, warmupBars * sourceRatio + 1) : 0;
    const after = Math.min(pageLimit, maxBars - candles.length + overlap,
      Math.max(2, Math.ceil((range.to - anchor) / native.interval) + 2));
    let page: MarketHistoryWindow;
    try {
      page = await historyPage(raw, anchor, before, after, signal);
    } catch {
      signal.throwIfAborted();
      break;
    }
    signal.throwIfAborted();
    // Continue from an overlapping confirmed row. A disconnected cache window cannot fill the gap.
    if (overlap && !page.candles.some((bar) => bar.time === anchor)) break;
    for (const bar of page.candles) {
      if (!Number.isSafeInteger(bar.time) || collected.has(bar.time) || overlap && bar.time <= anchor) continue;
      candles.push(bar);
      collected.add(bar.time);
      if (candles.length === maxBars) break;
    }
    const last = candles.at(-1);
    if (!last) break;
    if (reaches(native, last, range.to)) {
      complete = candles[0].time <= range.from;
      break;
    }
    if (last.time < initial || overlap && last.time <= anchor) break;
    anchor = last.time;
  }

  const visible = isCustomMarketPeriod(selection.period)
    ? aggregateMarketPeriod(selection.symbol, selection.period).snapshot(candles).candles
    : candles;
  if (!visible.length) return freeze(loaded, range, false);
  const prepared = freeze(makeDataset(selection, visible), range, complete);
  return prepared.dataset || !loaded ? prepared : freeze(loaded, range, false);
}
