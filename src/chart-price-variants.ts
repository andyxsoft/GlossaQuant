import type { CandlestickData, IChartApiBase, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive,
  Logical, LogicalRange, Time, UTCTimestamp } from 'lightweight-charts';
import type { Candle } from './data';
import { chartPriceTimeBound } from './chart-prices';

interface DirectionColors {
  rising: string;
  falling: string;
}

export function hollowCandlePoint(bar: Candle, previousClose: number | undefined, colors: DirectionColors,
  override?: string): CandlestickData<Time> {
  const { time, open, high, low, close } = bar;
  const reference = typeof previousClose === 'number' && Number.isFinite(previousClose) ? previousClose : open;
  const direction = override ?? (close >= reference ? colors.rising : colors.falling);
  return { time, open, high, low, close, color: close > open ? 'transparent' : direction, borderColor: direction, wickColor: direction };
}

type HlcCoordinate = { x: number; high: number; close: number; low: number };
type HlcEdge = 'high' | 'close' | 'low';

function validHlc(bar: Candle) {
  return Number.isFinite(bar.low) && Number.isFinite(bar.close) && Number.isFinite(bar.high)
    && bar.low <= bar.close && bar.close <= bar.high;
}

export interface PriceColumnPoint { time: UTCTimestamp; value: number; color: string }

export function createPriceColumns(chart: IChartApiBase<Time>, series: ISeriesApi<'Line', Time>) {
  const scale = chart.timeScale();
  let points: PriceColumnPoint[] = [];
  let active = false;
  let redraw: (() => void) | undefined;
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const visible = scale.getVisibleRange();
      const start = scale.logicalToCoordinate(0 as Logical);
      const next = scale.logicalToCoordinate(1 as Logical);
      if (!visible || start === null || next === null) return;
      const first = chartPriceTimeBound(points, Number(visible.from));
      const end = chartPriceTimeBound(points, Number(visible.to), true);
      const spacing = Math.abs(next - start);
      target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
        const width = Math.max(1, Math.floor(spacing * horizontalPixelRatio * 0.82));
        for (let index = first; index < end; index++) {
          const point = points[index];
          const x = scale.timeToCoordinate(point.time);
          const y = series.priceToCoordinate(point.value);
          if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
          const top = Math.max(0, Math.round(y * verticalPixelRatio));
          if (top >= bitmapSize.height) continue;
          context.fillStyle = point.color;
          context.fillRect(Math.round(x * horizontalPixelRatio) - Math.floor(width / 2), top, width, bitmapSize.height - top);
        }
      });
    },
  };
  const views: IPrimitivePaneView[] = [{ zOrder: () => 'bottom', renderer: () => renderer }];
  const primitive: ISeriesPrimitive<Time> = {
    attached: ({ requestUpdate }) => { redraw = requestUpdate; },
    detached: () => { redraw = undefined; },
    paneViews: () => views,
  };
  function setActive(next: boolean) {
    if (active === next) return;
    active = next;
    if (active) series.attachPrimitive(primitive);
    else series.detachPrimitive(primitive);
  }
  return {
    setActive,
    setData(next: PriceColumnPoint[]) { points = next; redraw?.(); },
    update(point: PriceColumnPoint) {
      const last = points.at(-1);
      if (last && last.time > point.time) return;
      if (last?.time === point.time) points[points.length - 1] = point;
      else points.push(point);
      redraw?.();
    },
    destroy: () => setActive(false),
  };
}

function fillHlcBand(ctx: CanvasRenderingContext2D, points: readonly HlcCoordinate[], first: HlcEdge, second: HlcEdge,
  color: string, opacity: number) {
  if (points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0][first]);
  for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index][first]);
  for (let index = points.length - 1; index >= 0; index--) ctx.lineTo(points[index].x, points[index][second]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity;
  ctx.fill();
}

function strokeHlcEdge(ctx: CanvasRenderingContext2D, points: readonly HlcCoordinate[], edge: HlcEdge, color: string) {
  const first = points[0];
  ctx.beginPath();
  if (points.length === 1) {
    ctx.moveTo(first.x - 0.5, first[edge]);
    ctx.lineTo(first.x + 0.5, first[edge]);
  } else {
    ctx.moveTo(first.x, first[edge]);
    for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index][edge]);
  }
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.85;
  ctx.stroke();
}

export function createHlcPriceArea(chart: IChartApiBase<Time>, series: ISeriesApi<'Line', Time>, readColors: () => DirectionColors) {
  const scale = chart.timeScale();
  let bars: Candle[] = [];
  let active = false;
  let redraw: (() => void) | undefined;
  let boundsCache: { from: number; to: number; minValue: number; maxValue: number } | undefined;

  function span(logical: LogicalRange) {
    const range = series.barsInLogicalRange(logical);
    if (typeof range?.from !== 'number' || typeof range.to !== 'number') return undefined;
    const first = chartPriceTimeBound(bars, range.from);
    const end = chartPriceTimeBound(bars, range.to, true);
    return first < end ? { first, end } : undefined;
  }

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const logical = scale.getVisibleLogicalRange();
      const visible = logical && span(logical);
      if (!visible) return;
      const colors = readColors();
      target.useMediaCoordinateSpace(({ context: ctx }) => {
        ctx.save();
        ctx.lineWidth = 1;
        ctx.lineJoin = 'round';
        let points: HlcCoordinate[] = [];
        function paint() {
          if (!points.length) return;
          fillHlcBand(ctx, points, 'high', 'close', colors.rising, 0.2);
          fillHlcBand(ctx, points, 'close', 'low', colors.falling, 0.16);
          strokeHlcEdge(ctx, points, 'high', colors.rising);
          strokeHlcEdge(ctx, points, 'low', colors.falling);
          points = [];
        }
        // Include one real neighbor per edge so a partially visible connection reaches the crop.
        const end = Math.min(bars.length, visible.end + 1);
        for (let index = Math.max(0, visible.first - 1); index < end; index++) {
          const bar = bars[index];
          if (!validHlc(bar)) { paint(); continue; }
          const x = scale.timeToCoordinate(bar.time);
          const high = series.priceToCoordinate(bar.high);
          const close = series.priceToCoordinate(bar.close);
          const low = series.priceToCoordinate(bar.low);
          if (x === null || high === null || close === null || low === null
            || !Number.isFinite(x) || !Number.isFinite(high) || !Number.isFinite(close) || !Number.isFinite(low)) {
            paint();
            continue;
          }
          points.push({ x, high, close, low });
        }
        paint();
        ctx.restore();
      });
    },
  };
  const views: readonly IPrimitivePaneView[] = [{ zOrder: () => 'bottom', renderer: () => renderer }];
  const primitive: ISeriesPrimitive<Time> = {
    attached: ({ requestUpdate }) => { redraw = requestUpdate; },
    detached: () => { redraw = undefined; },
    paneViews: () => views,
    autoscaleInfo(from, to) {
      const range = span({ from, to });
      if (!range) return null;
      if (!boundsCache || boundsCache.from !== range.first || boundsCache.to !== range.end) {
        let minValue = Infinity;
        let maxValue = -Infinity;
        for (let index = range.first; index < range.end; index++) {
          const bar = bars[index];
          if (!validHlc(bar)) continue;
          minValue = Math.min(minValue, bar.low);
          maxValue = Math.max(maxValue, bar.high);
        }
        boundsCache = { from: range.first, to: range.end, minValue, maxValue };
      }
      const { minValue, maxValue } = boundsCache;
      return minValue <= maxValue ? { priceRange: { minValue, maxValue } } : null;
    },
  };

  function refresh() { redraw?.(); }

  function setActive(next: boolean) {
    if (active === next) return;
    active = next;
    if (active) series.attachPrimitive(primitive);
    else series.detachPrimitive(primitive);
  }

  return {
    setData(next: readonly Candle[]) {
      bars = [...next];
      boundsCache = undefined;
      refresh();
    },
    update(bar: Candle) {
      const last = bars.at(-1);
      if (last && last.time > bar.time) return false;
      if (last?.time === bar.time) bars[bars.length - 1] = bar;
      else bars.push(bar);
      boundsCache = undefined;
      refresh();
      return true;
    },
    setActive, refresh,
    destroy() { setActive(false); bars = []; boundsCache = undefined; },
  };
}

export function createBaselineHeightControl(chart: IChartApiBase<Time>, series: ISeriesApi<'Baseline', Time>) {
  const scale = chart.timeScale();
  const owner = chart.chartElement().ownerDocument.defaultView;
  let frame: number | undefined;
  let active = false;
  let level = 50;

  function refresh() {
    if (!active || !owner || frame !== undefined) return;
    frame = owner.requestAnimationFrame(() => {
      frame = undefined;
      if (!active) return;
      const height = series.getPane().getHeight();
      if (height <= 1) return;
      const y = (1 - level / 100) * (height - 1);
      const existing = series.priceToCoordinate(series.options().baseValue.price);
      if (existing !== null && Math.abs(existing - y) < 0.05) return;
      const price = series.coordinateToPrice(y);
      if (price !== null && Number.isFinite(price)) series.applyOptions({ baseValue: { type: 'price', price } });
    });
  }

  // Series invalidation also covers a manual price-axis drag and pane resize, which do not move the time scale.
  const observer: ISeriesPrimitive<Time> = { updateAllViews: refresh };

  function setActive(next: boolean) {
    if (active === next) return;
    active = next;
    if (active) {
      series.attachPrimitive(observer);
      scale.subscribeVisibleLogicalRangeChange(refresh);
      scale.subscribeSizeChange(refresh);
      refresh();
    } else {
      series.detachPrimitive(observer);
      scale.unsubscribeVisibleLogicalRangeChange(refresh);
      scale.unsubscribeSizeChange(refresh);
      if (frame !== undefined) owner?.cancelAnimationFrame(frame);
      frame = undefined;
    }
  }

  return {
    setLevel(percent: number) {
      if (!Number.isFinite(percent)) return;
      const next = Math.max(0, Math.min(100, percent));
      if (level === next) return;
      level = next;
      refresh();
    },
    setActive, refresh,
    destroy() { setActive(false); },
  };
}
