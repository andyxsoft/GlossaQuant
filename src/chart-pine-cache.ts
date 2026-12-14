import { sameCandles, type Dataset } from './data';
import { exchangeClock } from './exchange-time';
import type { PineInputValue, PineResult } from './pine';

const maxEntries = 32;
const maxCandles = 1200;
const lifetime = 30_000;

interface CachedResult {
  dataset: Dataset;
  result: PineResult;
  expires: number;
}

// This path receives confirmed workbench bars only. LocalPineMarket derives
// higher periods entirely from these bars. Do not generalize this exception
// to other providers, symbols, live bar state, strategies or alert runs.
function localSeriesOnly(dataset: Dataset, source: string) {
  if (!dataset.pineTimeframe || exchangeClock(dataset).zone === 'UTC'
    || !/^\s*indicator\s*\(/m.test(source) || /\bstrategy\b/.test(source)) return false;
  const remaining = source
    .replace(/\bbarstate\s*\.\s*islast\b/g, '')
    .replace(/\brequest\s*\.\s*security\s*\(\s*syminfo\s*\.\s*tickerid\s*,/g, '');
  return !/\b(?:barstate|request)\b/.test(remaining);
}

export function chartPineCacheKey(dataset: Dataset, source: string, inputs: Record<string, PineInputValue>, warnings: readonly string[]) {
  if (dataset.demo || dataset.source || dataset.stockData || dataset.priceBasis || dataset.candles.length > maxCandles
    || /\b(?:timenow|random)\b/.test(source)) return;
  if (/\b(?:barstate|request)\b/.test(source) && !localSeriesOnly(dataset, source)) return;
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
