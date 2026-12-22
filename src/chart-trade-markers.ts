import type { IChartApiBase, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp } from 'lightweight-charts';
import type { TradeFill } from './backtest-replay-data';
import { getLocale, t } from './i18n';


type PriceSeries = Pick<ISeriesApi<'Candlestick'>, 'priceToCoordinate' | 'attachPrimitive' | 'detachPrimitive'>;
type Rect = { x: number; y: number; width: number; height: number };

// An exit carries the signed change in position, the opposite of the position it closes.
export function fillLabel(fill: TradeFill) {
  return t(fill.kind === 'entry' ? (fill.size > 0 ? '开多' : '开空') : (fill.size < 0 ? '平多' : '平空'));
}

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width + 3 && b.x < a.x + a.width + 3 && a.y < b.y + b.height + 3 && b.y < a.y + a.height + 3;
}

export function createTradeMarkers(chart: IChartApiBase<Time>, readSeries: () => PriceSeries) {
  const scale = chart.timeScale();
  let series: PriceSeries | undefined;
  let update: (() => void) | undefined;
  let hover: Time | undefined;
  let items: TradeFill[] = [];
  let numbers = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 7 });

  function visible() {
    const range = scale.getVisibleRange();
    if (!range || typeof range.from !== 'number' || typeof range.to !== 'number') return [];
    const result: TradeFill[] = [];
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item.time < range.from) break;
      if (item.time <= range.to) result.push(item);
    }
    return result;
  }

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      if (!series) return;
      const active = series;
      const points = visible().flatMap(fill => {
        const x = scale.timeToCoordinate(fill.time as UTCTimestamp);
        const y = active.priceToCoordinate(fill.price);
        if (x === null || y === null) return [];
        const entry = fill.kind === 'entry';
        const long = entry === (fill.size > 0);
        const color = long ? '#007561' : '#bc334e';
        return [{ fill, x, y, long, entry, color }];
      });
      if (!points.length) return;
      points.sort((a,b) => Number(b.fill.time === hover) - Number(a.fill.time === hover) || b.fill.time - a.fill.time || Number(b.entry) - Number(a.entry));
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width, height } }) => {
        ctx.save();
        ctx.font = '600 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const occupied: Rect[] = [];
        const maxLabels = Math.max(2, Math.floor(width * height / 18000));
        const projections = new Set<string>();
        for (const { fill, x, y, long, entry, color } of points) {
          if (occupied.length >= maxLabels) break;
          if (x < 0 || x > width || y < 0 || y > height) continue;
          const key = [fill.time, fill.kind, fill.price, long].join('/');
          if (projections.has(key)) continue;
          projections.add(key);
          const text = (entry ? (long ? '▲ ' : '▼ ') : '◆ ') + fillLabel(fill) + ' ' + numbers.format(fill.price);
          const w = Math.ceil(ctx.measureText(text).width) + 16;
          if (w + 4 > width) continue;
          const left = Math.max(2, Math.min(width - w - 2, x - w / 2));
          const side = long ? 1 : -1;
          // Stack collisions away from the candle. Only draw the point when the area is full.
          for (const offset of [42, 69, -42, -69, 96, -96, 20, -20]) {
            const top = y + offset * side - (offset * side < 0 ? 22 : 0);
            const rect = { x: left, y: top, width: w, height: 22 };
            if (top < 2 || top + 24 > height || occupied.some(other => overlaps(rect, other))) continue;
            occupied.push(rect);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(Math.max(left + 6, Math.min(left + w - 6, x)), top + (top < y ? 22 : 0));
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = color;
            ctx.stroke();
            ctx.beginPath();
            ctx.roundRect(left, top, w, 22, 5);
            ctx.fillStyle = entry ? color : '#fff';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = entry ? '#fff' : color;
            ctx.stroke();
            ctx.fillStyle = entry ? '#fff' : color;
            ctx.fillText(text, left + w / 2, top + 11);
            break;
          }
        }
        for (const { x, y, entry, long, color } of points.reverse()) {
          ctx.beginPath();
          if (entry) {
            const d = long ? 1 : -1;
            ctx.moveTo(x, y);
            ctx.lineTo(x + 6, y + 10 * d);
            ctx.lineTo(x - 6, y + 10 * d);
          } else {
            ctx.moveTo(x, y - 5);
            ctx.lineTo(x + 5, y);
            ctx.lineTo(x, y + 5);
            ctx.lineTo(x - 5, y);
          }
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = '#fff';
          ctx.stroke();
        }
        ctx.restore();
      });
    },
  };
  const views = [{ zOrder: () => 'top' as const, renderer: () => renderer }];
  const primitive: ISeriesPrimitive = {
    paneViews: () => views,
    attached: ({ requestUpdate }) => { update = requestUpdate; },
    detached: () => { update = undefined; },
  };
  function refresh() {
    const next = items.length ? readSeries() : undefined;
    if (next !== series) {
      series?.detachPrimitive(primitive);
      series = next;
      series?.attachPrimitive(primitive);
    }
    update?.();
  }
  chart.subscribeCrosshairMove(({ time }) => {
    if (hover === time) return;
    hover = time;
    update?.();
  });
  return {
    refresh,
    set(fills: TradeFill[]) {
      items = fills;
      numbers = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 7 });
      refresh();
    },
  };
}
