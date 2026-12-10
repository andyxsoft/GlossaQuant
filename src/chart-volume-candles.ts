import type { IChartApiBase, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Logical, Time } from 'lightweight-charts';
import type { Candle } from './data';
import { chartPriceTimeBound } from './chart-prices';

interface DirectionColors { rising: string; falling: string }

const defaultWidth = .72;
const narrowWidth = .18;
const wideWidth = .78;

function validVolume(value: number) {
  return Number.isFinite(value) && value >= 0;
}

function barWidth(volume: number, highest: number) {
  return highest > 0 && validVolume(volume)
    ? narrowWidth + (wideWidth - narrowWidth) * Math.min(1, volume / highest)
    : defaultWidth;
}

export function createVolumeCandles(
  chart: IChartApiBase<Time>, series: ISeriesApi<'Candlestick', Time>, readColors: () => DirectionColors,
) {
  const scale = chart.timeScale();
  let bars: Candle[] = [];
  let hasVolume = false;
  let active = false;
  let previousClose = false;
  let barColors: ReadonlyMap<number, string> = new Map();
  let requestUpdate: (() => void) | undefined;

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const logical = scale.getVisibleLogicalRange();
      const range = logical && series.barsInLogicalRange(logical);
      if (typeof range?.from !== 'number' || typeof range.to !== 'number') return;
      const x0 = scale.logicalToCoordinate(0 as Logical);
      const x1 = scale.logicalToCoordinate(1 as Logical);
      if (x0 === null || x1 === null) return;
      const spacing = x1 - x0;
      if (!Number.isFinite(spacing) || spacing <= 0) return;
      const visibleFirst = chartPriceTimeBound(bars, range.from);
      const visibleEnd = chartPriceTimeBound(bars, range.to, true);
      const first = Math.max(0, visibleFirst - 1);
      const end = Math.min(bars.length, visibleEnd + 1);
      let highest = 0;
      let lowest = Infinity;
      if (hasVolume) {
        for (let index = visibleFirst; index < visibleEnd; index++) {
          const volume = bars[index].volume;
          if (!validVolume(volume)) continue;
          lowest = Math.min(lowest, volume);
          highest = Math.max(highest, volume);
        }
      }
      const volumeReference = lowest < highest ? highest : 0;
      const { rising, falling } = readColors();
      target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
        const bitmapSpacing = spacing * horizontalPixelRatio;
        const maxWidth = Math.max(1, Math.floor(bitmapSpacing) - 1);
        const wickPixels = Math.max(1, Math.round(horizontalPixelRatio));
        context.save();
        for (let index = first; index < end; index++) {
          const { time, open, high, low, close, volume } = bars[index];
          const x = scale.timeToCoordinate(time);
          const openY = series.priceToCoordinate(open);
          const closeY = series.priceToCoordinate(close);
          const highY = series.priceToCoordinate(high);
          const lowY = series.priceToCoordinate(low);
          if (x === null || openY === null || closeY === null || highY === null || lowY === null
            || !Number.isFinite(x) || !Number.isFinite(openY) || !Number.isFinite(closeY)
            || !Number.isFinite(highY) || !Number.isFinite(lowY)) continue;

          const earlier = bars[index - 1]?.close;
          const reference = previousClose && Number.isFinite(earlier) ? earlier : open;
          context.fillStyle = barColors.get(time) ?? (close >= reference ? rising : falling);
          const center = Math.round(x * horizontalPixelRatio);
          const bodyWidth = Math.max(1, Math.min(maxWidth, Math.round(bitmapSpacing * barWidth(volume, volumeReference))));
          const wickWidth = Math.min(bodyWidth, wickPixels);
          const wickX = center - Math.floor(wickWidth / 2);
          const bodyTop = Math.round(Math.min(openY, closeY) * verticalPixelRatio);
          const bodyBottom = Math.round(Math.max(openY, closeY) * verticalPixelRatio);
          const wickTop = Math.round(Math.min(highY, lowY) * verticalPixelRatio);
          const wickBottom = Math.round(Math.max(highY, lowY) * verticalPixelRatio);
          if (wickTop < bodyTop) context.fillRect(wickX, wickTop, wickWidth, bodyTop - wickTop);
          if (wickBottom > bodyBottom) context.fillRect(wickX, bodyBottom + 1, wickWidth, wickBottom - bodyBottom);
          context.fillRect(center - Math.floor(bodyWidth / 2), bodyTop, bodyWidth, bodyBottom - bodyTop + 1);
        }
        context.restore();
      });
    },
  };
  const panes: readonly IPrimitivePaneView[] = [{ renderer: () => renderer }];
  const primitive: ISeriesPrimitive<Time> = {
    attached: (parameters) => { requestUpdate = parameters.requestUpdate; },
    detached: () => { requestUpdate = undefined; },
    paneViews: () => panes,
  };

  function refresh() { requestUpdate?.(); }

  function setActive(next: boolean) {
    if (active === next) return;
    active = next;
    if (active) series.attachPrimitive(primitive);
    else series.detachPrimitive(primitive);
  }

  return {
    setActive,
    setData(next: readonly Candle[], nextHasVolume: boolean) {
      bars = [...next];
      hasVolume = nextHasVolume;
      refresh();
    },
    update(bar: Candle) {
      const latest = bars.at(-1);
      if (latest && bar.time < latest.time) return;
      if (latest?.time === bar.time) bars[bars.length - 1] = bar;
      else bars.push(bar);
      refresh();
    },
    setColorsByPreviousClose(enabled: boolean) {
      if (enabled === previousClose) return;
      previousClose = enabled;
      refresh();
    },
    setBarColors(colors: ReadonlyMap<number, string>) {
      barColors = colors;
      refresh();
    },
    refresh,
    destroy() { setActive(false); bars = []; barColors = new Map(); },
  };
}
