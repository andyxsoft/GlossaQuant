import type { Candle, Dataset } from './data';

export interface ChartTimeMeasurement {
  elapsedSeconds: number;
  bars: number;
  volume?: number;
}

function barIndex(candles: readonly Candle[], time: number) {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const index = (low + high) >>> 1;
    if (candles[index].time < time) low = index + 1;
    else high = index;
  }
  return candles[low]?.time === time ? low : -1;
}

export function measureChartTimeRange(
  { candles, hasVolume }: Pick<Dataset, 'candles' | 'hasVolume'>,
  startBarTime: number,
  endBarTime: number,
): ChartTimeMeasurement | undefined {
  if (!Number.isFinite(startBarTime) || !Number.isFinite(endBarTime)) return;
  const first = barIndex(candles, Math.min(startBarTime, endBarTime));
  const last = barIndex(candles, Math.max(startBarTime, endBarTime));
  if (first < 0 || last < 0) return;

  // Anchor spacing includes calendar gaps. Volume covers the selected whole candles.
  const measurement = { elapsedSeconds: candles[last].time - candles[first].time, bars: last - first };
  if (!hasVolume) return measurement;

  let volume = 0;
  for (let index = first; index <= last; index++) {
    const value = candles[index].volume;
    if (!Number.isFinite(value) || value < 0) return measurement;
    volume += value;
  }
  return Number.isFinite(volume) ? { ...measurement, volume } : measurement;
}
