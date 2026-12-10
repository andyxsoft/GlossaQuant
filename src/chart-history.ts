import { maxBars, type Candle, type Dataset } from './data';
import { loadMarketHistoryWindow, marketError, marketPeriodSeconds, type MarketSelection } from './market-feed';

export function retainEarlierHistory(previous: Candle[], recent: Candle[]) {
  if (!recent.length) return recent;
  const boundary = previous.findIndex((bar) => bar.time === recent[0].time);
  const count = Math.min(boundary, maxBars - recent.length);
  return count > 0 ? [...previous.slice(boundary - count, boundary), ...recent] : recent;
}

export function anchorBar(candles: readonly Candle[], time: number) {
  if (!candles.length) return undefined;
  let from = 0;
  let to = candles.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (candles[middle].time < time) from = middle + 1;
    else to = middle;
  }
  const index = Math.min(from, candles.length - 1);
  const boundary = time < candles[0].time ? 'before' : from === candles.length ? 'after' : undefined;
  return { bar: candles[index], index, boundary } as const;
}

function covers(dataset: Dataset, time: number) {
  const first = dataset.candles[0];
  const last = dataset.candles.at(-1);
  return first && last && time >= first.time && time <= last.time;
}

export async function findHistoricalBar(
  time: number,
  current: Dataset,
  live: Dataset,
  selection: MarketSelection | undefined,
  signal: AbortSignal,
) {
  const inMemory = covers(current, time) ? current
    : current.marketTradeSessions === live.marketTradeSessions && covers(live, time) ? live : undefined;
  const find = (source: Dataset, warning?: string) => {
    const target = anchorBar(source.candles, time);
    if (!target) throw new Error('当前图表没有可定位的已确认 K 线。');
    return { source, target, warning };
  };
  if (inMemory) return find(inMemory);
  if (!selection || current.demo || current.name !== selection.symbol
      || (current.marketTradeSessions ?? 'intraday') !== (selection.tradeSessions ?? 'intraday')
      || current.interval !== marketPeriodSeconds(selection.period) || time > Date.now() / 1000) {
    return find(current);
  }
  signal.throwIfAborted();
  let result;
  try {
    result = await loadMarketHistoryWindow(selection, time, 600, 420);
  } catch (error) {
    if (signal.aborted) signal.throwIfAborted();
    throw new Error(marketError(error));
  }
  signal.throwIfAborted();
  return find({ ...live, candles: result.candles }, result.warning);
}
