import { translateLabel, type Locale } from './i18n';
export type ChartDirectionVisibility = 'both' | 'horizontal' | 'vertical' | 'none';
export const chartPriceSources = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4'] as const;
export type ChartPriceSource = typeof chartPriceSources[number];

const priceSourceLabels: Record<ChartPriceSource, readonly [string, string]> = {
  open: ['开盘价', 'Open'], high: ['最高价', 'High'], low: ['最低价', 'Low'], close: ['收盘价', 'Close'],
  hl2: ['高低均价（HL2）', 'High–low average (HL2)'],
  hlc3: ['高低收均价（HLC3）', 'High–low–close average (HLC3)'],
  ohlc4: ['开高低收均价（OHLC4）', 'OHLC average (OHLC4)'],
};

export function chartPriceSourceLabel(source: ChartPriceSource, locale: Locale = 'zh-CN') {
  return translateLabel(priceSourceLabels[source], locale);
}

export interface ChartDisplayPreferences {
  grid: ChartDirectionVisibility;
  crosshair: ChartDirectionVisibility;
  volume: boolean;
  keepHistoricalPosition: boolean;
  lastPriceLine: boolean;
  lastPriceLabel: boolean;
  barCloseCountdown: boolean;
  priceSource: ChartPriceSource;
  priceOnlyAutoScale: boolean;
  baselineLevel: number;
  columnsColorByPreviousClose: boolean;
  volumeCandlesColorByPreviousClose: boolean;
  dividendEvents: boolean;
  splitEvents: boolean;
  earningsEvents: boolean;
}

function readDirection(value: unknown): ChartDirectionVisibility {
  return value === 'horizontal' || value === 'vertical' || value === 'none' ? value : 'both';
}

export function readChartDisplayPreferences(value: unknown): ChartDisplayPreferences {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    grid: readDirection(record.grid),
    crosshair: readDirection(record.crosshair),
    volume: record.volume !== false,
    keepHistoricalPosition: record.keepHistoricalPosition === true,
    lastPriceLine: record.lastPriceLine !== false,
    lastPriceLabel: record.lastPriceLabel !== false,
    barCloseCountdown: record.barCloseCountdown === true,
    priceSource: chartPriceSources.find((source) => source === record.priceSource) ?? 'close',
    priceOnlyAutoScale: record.priceOnlyAutoScale === true,
    baselineLevel: typeof record.baselineLevel === 'number' && Number.isFinite(record.baselineLevel)
      ? Math.max(0, Math.min(100, record.baselineLevel)) : 50,
    columnsColorByPreviousClose: record.columnsColorByPreviousClose !== false,
    volumeCandlesColorByPreviousClose: record.volumeCandlesColorByPreviousClose === true,
    dividendEvents: record.dividendEvents === true,
    splitEvents: record.splitEvents === true,
    earningsEvents: record.earningsEvents === true,
  };
}

export function sameChartDisplayPreferences(first: ChartDisplayPreferences, second: ChartDisplayPreferences) {
  return first.grid === second.grid && first.crosshair === second.crosshair && first.volume === second.volume
    && first.keepHistoricalPosition === second.keepHistoricalPosition
    && first.lastPriceLine === second.lastPriceLine && first.lastPriceLabel === second.lastPriceLabel
    && first.barCloseCountdown === second.barCloseCountdown
    && first.priceSource === second.priceSource && first.priceOnlyAutoScale === second.priceOnlyAutoScale
    && first.baselineLevel === second.baselineLevel
    && first.columnsColorByPreviousClose === second.columnsColorByPreviousClose
    && first.volumeCandlesColorByPreviousClose === second.volumeCandlesColorByPreviousClose
    && first.dividendEvents === second.dividendEvents && first.splitEvents === second.splitEvents
    && first.earningsEvents === second.earningsEvents;
}
