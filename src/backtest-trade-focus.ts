import type {
  IChartApiBase, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp,
} from 'lightweight-charts';

type Fill = { time: number; price: number };
type PriceSeries = Pick<ISeriesApi<'Candlestick'>, 'attachPrimitive' | 'detachPrimitive' | 'priceToCoordinate'>;
type FillLabels = { entry: string; exit: string };
type FocusColors = FillLabels & { line: string; background?: string };

export interface BacktestTradeTarget {
  kind: 'range' | 'entry' | 'exit';
  tradeNumber: number;
  tradeId: string;
  from: number;
  through: number;
  entry: Fill;
  exit?: Fill;
}

function hasFill(fill: Fill | undefined, bars: ReadonlySet<number>): fill is Fill {
  return Boolean(fill && Number.isSafeInteger(fill.time) && Number.isFinite(fill.price) && bars.has(fill.time));
}

export function canFocusBacktestTrade(target: BacktestTradeTarget, bars: ReadonlySet<number>): boolean {
  const { kind, from, through, entry, exit } = target;
  if (kind === 'entry') return hasFill(entry, bars) && from === entry.time && through === entry.time;
  if (kind === 'exit') return hasFill(exit, bars) && from === exit.time && through === exit.time;
  return hasFill(entry, bars) && from === entry.time && through === (exit?.time ?? from)
    && from <= through && (!exit || hasFill(exit, bars));
}

export function createBacktestTradeFocus(
  chart: IChartApiBase<Time>,
  readPriceSeries: () => PriceSeries | undefined,
  colors: () => FocusColors,
) {
  const scale = chart.timeScale();
  let selection: { target: BacktestTradeTarget; bars: ReadonlySet<number>; labels: FillLabels } | undefined;
  let series: PriceSeries | undefined;
  let update: (() => void) | undefined;

  function visibleFills() {
    if (!selection) return [];
    const { target, bars } = selection;
    const fills: { leg: keyof FillLabels; fill: Fill }[] = [];
    if (hasFill(target.entry, bars)) fills.push({ leg: 'entry', fill: target.entry });
    if (hasFill(target.exit, bars)) fills.push({ leg: 'exit', fill: target.exit });
    return fills;
  }

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      if (!selection || !series) return;
      const active = series;
      const { target: trade, labels } = selection;
      const palette = colors();
      const points = visibleFills().flatMap(({ leg, fill }) => {
        const x = scale.timeToCoordinate(fill.time as UTCTimestamp);
        const y = active.priceToCoordinate(fill.price);
        return x === null || y === null ? [] : [{ leg, x, y }];
      });
      const [entry, exit] = points;
      const both = points.length === 2;
      const overlap = both && Math.hypot(entry.x - exit.x, entry.y - exit.y) < 10;
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        ctx.save();
        if (both && !overlap) {
          ctx.beginPath();
          ctx.moveTo(entry.x, entry.y);
          ctx.lineTo(exit.x, exit.y);
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = palette.line;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        for (const { leg, x, y } of points) {
          const selected = trade.kind === 'range' || trade.kind === leg;
          if (overlap && leg !== (trade.kind === 'exit' ? 'exit' : 'entry')) continue;
          if (x < 0 || x > mediaSize.width || y < 0 || y > mediaSize.height) continue;
          const radius = selected ? 6 : 4;
          ctx.beginPath();
          if (leg === 'entry') ctx.arc(x, y, radius, 0, Math.PI * 2);
          else {
            ctx.moveTo(x, y - radius);
            ctx.lineTo(x + radius, y);
            ctx.lineTo(x, y + radius);
            ctx.lineTo(x - radius, y);
            ctx.closePath();
          }
          ctx.fillStyle = palette.background ?? '#ffffff';
          ctx.fill();
          ctx.strokeStyle = palette[leg];
          ctx.lineWidth = selected ? 2.5 : 1.5;
          ctx.stroke();
          if (!selected || mediaSize.width < 90 || mediaSize.height < 48) continue;
          const label = overlap && trade.kind === 'range'
            ? `#${trade.tradeNumber} ${labels.entry} / ${labels.exit}`
            : `#${trade.tradeNumber} ${labels[leg]}`;
          ctx.font = '600 11px system-ui, sans-serif';
          const width = ctx.measureText(label).width + 10;
          if (width + 4 > mediaSize.width) continue;
          const left = Math.max(2, Math.min(mediaSize.width - width - 2, x - width / 2));
          const above = leg === 'entry' ? y >= 27 : y + 26 > mediaSize.height;
          const top = above ? y - 26 : y + 8;
          ctx.fillStyle = palette.background ?? '#ffffff';
          ctx.fillRect(left, top, width, 18);
          ctx.strokeStyle = palette[leg];
          ctx.lineWidth = 1;
          ctx.strokeRect(left, top, width, 18);
          ctx.fillStyle = palette[leg];
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, left + width / 2, top + 9);
        }
        ctx.restore();
      });
    },
  };
  const views: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => selection ? renderer : null }];
  const primitive: ISeriesPrimitive = {
    paneViews: () => views,
    attached: ({ requestUpdate }) => { update = requestUpdate; },
    detached: () => { update = undefined; },
    autoscaleInfo(from, through) {
      const prices = visibleFills().flatMap(({ fill }) => {
        const index = scale.timeToIndex(fill.time as UTCTimestamp);
        return index !== null && index >= from && index <= through ? [fill.price] : [];
      });
      return prices.length ? { priceRange: { minValue: Math.min(...prices), maxValue: Math.max(...prices) } } : null;
    },
  };

  function refresh(bars?: ReadonlySet<number>, labels?: FillLabels) {
    if (selection && bars) {
      if (canFocusBacktestTrade(selection.target, bars)) selection.bars = bars;
      else selection = undefined;
    }
    if (selection && labels) selection.labels = labels;
    const next = selection ? readPriceSeries() : undefined;
    if (next !== series) {
      series?.detachPrimitive(primitive);
      series = next;
      series?.attachPrimitive(primitive);
    }
    update?.();
  }

  return {
    show(target: BacktestTradeTarget, bars: ReadonlySet<number>, labels: FillLabels, navigate = true) {
      if (!readPriceSeries() || !canFocusBacktestTrade(target, bars)) return false;
      const from = scale.timeToIndex(target.from as UTCTimestamp);
      const through = scale.timeToIndex(target.through as UTCTimestamp);
      if (from === null || through === null) return false;
      selection = { target, bars, labels };
      refresh();
      if (navigate) {
        const margin = from === through ? 17 : Math.max(4, Math.min(24, (through - from) * 0.16));
        scale.setVisibleLogicalRange({ from: from - margin, to: through + margin });
      }
      return true;
    },
    clear() {
      if (!selection) return;
      selection = undefined;
      refresh();
    },
    refresh,
  };
}
