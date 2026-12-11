import { sameCandles, type Dataset } from './data';
import type { PineInputValue, PineResult } from './pine';

const maxEntries = 16;
const maxCandles = 1200;
const lifetime = 30_000;

interface CachedResult {
  dataset: Dataset;
  result: PineResult;
  expires: number;
}

export function chartPineCacheKey(dataset: Dataset, source: string, inputs: Record<string, PineInputValue>, warnings: readonly string[]) {
  // These scripts can consult the clock, use random values, or derive bars at execution time.
  if (dataset.demo || dataset.source || dataset.stockData || dataset.priceBasis || dataset.candles.length > maxCandles
    || /\b(?:timenow|barstate|random)\b|\brequest\s*\./.test(source)) return;
  return JSON.stringify([dataset.name, dataset.interval, dataset.pineTimeframe, dataset.marketTradeSessions,
    dataset.hasVolume, source, warnings, Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b))]);
}

export function createChartPineCache(now = () => performance.now()) {
  const entries = new Map<string, CachedResult>();

  return {
    read(key: string, dataset: Dataset) {
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      if (entry.expires < now() || (entry.dataset !== dataset && !sameCandles(entry.dataset.candles, dataset.candles))) return;
      entries.set(key, entry);
      return entry.result;
    },
    remember(key: string, dataset: Dataset, result: PineResult) {
      if (Object.keys(result.plots).length > 24) return;
      entries.delete(key);
      entries.set(key, { dataset, result, expires: now() + lifetime });
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    },
  };
}
