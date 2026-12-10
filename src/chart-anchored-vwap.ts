import { drawingBarAt, usesMarketCalendar } from './chart-drawing-time';
import { chartPriceTimeBound, chartPriceValue } from './chart-prices';
import { startOfTradingDate } from './chart-range';
import type { Candle, Dataset } from './data';
import { exchangeClock } from './exchange-time';
import { marketPeriods } from './market-periods';

interface VwapAnchor { time: number; calendar?: true }

export interface AnchoredVwapValues {
  /** Dataset index of the first bar with a usable positive-volume contribution. */
  first: number;
  /** One entry per subsequent dataset bar. NaN marks an unusable observation. */
  values: Float64Array;
}

function startsTradingDate(dataset: Dataset, date: number, bar: Candle): boolean {
  const clock = exchangeClock(dataset);
  if (clock.zone === 'UTC') return true;
  const overnight = clock.zone === 'America/New_York' && dataset.marketTradeSessions === 'all';
  const phase = overnight ? 'overnight' : 'regular';
  if (bar.tradeSession && bar.tradeSession !== phase) return false;
  return startOfTradingDate(dataset, date, clock, overnight) === bar.time;
}

export function vwapAnchorBar(dataset: Dataset, anchor: VwapAnchor): Candle | undefined {
  const represented = drawingBarAt(dataset, anchor.time, anchor.calendar);
  if (!represented) return;
  // At a clipped left edge, a calendar-to-intraday lookup only proves that
  // the date exists. Starting mid-session would discard its earlier volume.
  if (anchor.calendar && dataset.interval < marketPeriods['1D'] && represented === dataset.candles[0]
    && !startsTradingDate(dataset, anchor.time, represented)) return;
  if (represented.time >= anchor.time || (anchor.calendar && !usesMarketCalendar(dataset))) return represented;

  // A coarser candle containing the saved anchor can include earlier trading.
  // Use only the next fully qualifying candle in the loaded sample.
  return dataset.candles[chartPriceTimeBound(dataset.candles, anchor.time)];
}

export function anchoredVwap(dataset: Dataset, anchor: VwapAnchor): AnchoredVwapValues | undefined {
  if (!dataset.hasVolume) return;
  const start = vwapAnchorBar(dataset, anchor);
  if (!start) return;

  const { candles } = dataset;
  let result: AnchoredVwapValues | undefined;
  let average = 0;
  let scale = 0;
  let sumWeight = 0;
  for (let index = chartPriceTimeBound(candles, start.time); index < candles.length; index++) {
    const bar = candles[index];
    if (bar.volume === 0) {
      if (result) result.values[index - result.first] = average;
      continue;
    }
    const price = Math.max(bar.low, Math.min(bar.high, chartPriceValue(bar, 'hlc3')));
    if (!Number.isFinite(bar.volume) || bar.volume < 0 || !Number.isFinite(price) || bar.low > bar.close || bar.close > bar.high) {
      if (result) result.values[index - result.first] = NaN;
      continue;
    }
    if (!result) {
      result = { first: index, values: new Float64Array(candles.length - index) };
      average = price;
    }

    // Scaling by the largest observed volume keeps the accumulated weights
    // finite without multiplying raw prices by raw volume or reading ahead.
    if (bar.volume > scale) {
      sumWeight *= scale / bar.volume;
      scale = bar.volume;
    }
    const weight = bar.volume / scale;
    sumWeight += weight;
    const share = weight / sumWeight;
    average = (average < 0) === (price < 0) ? average + (price - average) * share
      : average * (1 - share) + price * share;
    result.values[index - result.first] = average;
  }
  return result;
}
