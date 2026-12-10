import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle } from './data';

export type ComparisonPoint = { time: UTCTimestamp; value?: number };
export type ComparisonStatus = 'ready' | 'single-overlap' | 'no-overlap';

export interface ComparisonInput {
  symbol: string;
  candles: readonly Candle[];
}

export interface ComparisonOptions {
  dailyOrHigher?: boolean;
  visible?: { from: number; to: number };
}

export interface ComparisonResult {
  status: ComparisonStatus | 'empty';
  anchor?: UTCTimestamp;
  overlap: number;
  primary: ComparisonPoint[];
  comparisons: { symbol: string; status: ComparisonStatus; overlap: number; points: ComparisonPoint[] }[];
}

const finite = (close: number | undefined): close is number => close !== undefined && Number.isFinite(close);
const canAnchor = (close: number | undefined): close is number => finite(close) && close !== 0;

function joinKey(dailyOrHigher: boolean) {
  // MarketKey has already converted daily and higher timestamps to the exchange's trading date at UTC midnight.
  return dailyOrHigher ? (time: number) => Math.floor(time / 86400) : (time: number) => time;
}

function closeLookup(candles: readonly Candle[], keyAt: (time: number) => number) {
  const closes = new Map<number, number>();
  for (const { time, close } of candles) if (finite(close)) closes.set(keyAt(time), close);
  return closes;
}

export function alignComparisonCloses(
  primary: readonly Candle[],
  secondary: readonly Candle[],
  dailyOrHigher: boolean,
): ComparisonPoint[] {
  const keyAt = joinKey(dailyOrHigher);
  const closes = closeLookup(secondary, keyAt);
  return primary.map(({ time }) => {
    const value = closes.get(keyAt(time));
    return value === undefined ? { time } : { time, value };
  });
}

function point(time: UTCTimestamp, close: number | undefined, base: number): ComparisonPoint {
  if (!finite(close)) return { time };
  const value = (close / base - 1) * 100;
  return Number.isFinite(value) ? { time, value } : { time };
}

function overlapStatus(overlap: number): ComparisonStatus {
  return overlap > 1 ? 'ready' : overlap === 1 ? 'single-overlap' : 'no-overlap';
}

export function buildComparisonSeries(
  primary: readonly Candle[],
  comparisons: readonly ComparisonInput[],
  { dailyOrHigher = false, visible }: ComparisonOptions = {},
): ComparisonResult {
  const keyAt = joinKey(dailyOrHigher);
  const primaryBars = primary.map(({ time, close }) => ({ time, close, key: keyAt(time) }));
  const visibleBars = primaryBars.filter(({ time, close }) =>
    finite(close) && (!visible || (time >= visible.from && time <= visible.to)));

  const tracks = comparisons.map(({ symbol, candles }) => {
    const closes = closeLookup(candles, keyAt);
    let overlap = 0;
    let hasAnchor = false;
    for (const { key, close } of visibleBars) {
      const other = closes.get(key);
      if (!finite(other)) continue;
      overlap++;
      hasAnchor ||= canAnchor(close) && canAnchor(other);
    }
    return { symbol, closes, overlap, hasAnchor };
  });
  // An unavailable symbol should not hide comparisons that do share a valid baseline.
  const participants = tracks.filter(({ hasAnchor }) => hasAnchor);
  const common = participants.length
    ? visibleBars.filter(({ key }) => participants.every(({ closes }) => closes.has(key)))
    : [];
  const anchor = common.find(({ key, close }) =>
    canAnchor(close) && participants.every(({ closes }) => canAnchor(closes.get(key))));
  const whitespace = () => primaryBars.map(({ time }) => ({ time }));

  if (!anchor) {
    return {
      status: visibleBars.length && tracks.length ? 'no-overlap' : 'empty',
      overlap: common.length,
      primary: whitespace(),
      comparisons: tracks.map(({ symbol, overlap }) => ({ symbol, status: 'no-overlap', overlap, points: whitespace() })),
    };
  }

  return {
    status: overlapStatus(common.length),
    anchor: anchor.time,
    overlap: common.length,
    primary: primaryBars.map(({ time, close }) => point(time, close, anchor.close)),
    comparisons: tracks.map(({ symbol, closes, overlap, hasAnchor }) => {
      const base = hasAnchor ? closes.get(anchor.key) : undefined;
      return {
        symbol,
        status: canAnchor(base) ? overlapStatus(overlap) : 'no-overlap',
        overlap,
        points: canAnchor(base) ? primaryBars.map(({ time, key }) => point(time, closes.get(key), base)) : whitespace(),
      };
    }),
  };
}
