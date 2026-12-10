import type { Candle } from './data';
import type { ChartPriceSource } from './chart-display-preferences';

export function chartPriceTimeBound(points: readonly { time: number }[], time: number, after = false) {
  let first = 0;
  let end = points.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    const value = points[middle].time;
    if (value < time || (after && value === time)) first = middle + 1;
    else end = middle;
  }
  return first;
}

export function chartPriceValue(bar: Pick<Candle, 'open' | 'high' | 'low' | 'close'>, source: ChartPriceSource): number {
  if (source === 'hl2') return bar.high / 2 + bar.low / 2;
  if (source === 'hlc3') return bar.high / 3 + bar.low / 3 + bar.close / 3;
  if (source === 'ohlc4') return bar.open / 4 + bar.high / 4 + bar.low / 4 + bar.close / 4;
  return bar[source];
}

export function heikinAshiCandle(bar: Candle, previous?: Candle): Candle {
  const open = previous ? previous.open / 2 + previous.close / 2 : bar.open / 2 + bar.close / 2;
  const close = bar.open / 4 + bar.high / 4 + bar.low / 4 + bar.close / 4;
  return { ...bar, open, close, high: Math.max(bar.high, open, close), low: Math.min(bar.low, open, close) };
}

export function heikinAshiHistory(bars: readonly Candle[]): Candle[] {
  const candles: Candle[] = [];
  for (const bar of bars) candles.push(heikinAshiCandle(bar, candles.at(-1)));
  return candles;
}
