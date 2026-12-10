import {
  LineSeries, LineStyle, PriceScaleMode, type IChartApi, type IPaneApi, type ISeriesApi, type ISeriesPrimitive, type Time,
} from 'lightweight-charts';
import type { createChartLegends, PaneLegendSpec, PaneLegendValue } from './chart-legends';
import type { ComparisonPoint } from './comparison-series';
import { getLocale, onLocaleChange, t } from './i18n';
import { chartPalette } from './theme';

export type ComparisonMode = 'relative' | 'price' | 'pane';

export interface ComparisonLine {
  key: string;
  label: string;
  name?: string;
  color: string;
  points: readonly ComparisonPoint[];
}

const formatPercent = (value: number) => `${value.toFixed(2)}%`;
const priceFormatter = () => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 3 });

export function createComparisonChart(
  chart: IChartApi,
  legends: ReturnType<typeof createChartLegends>,
  remove: (symbol: string) => void,
) {
  const series = new Map<string, { line: ISeriesApi<'Line'>; plot: ComparisonLine; pane?: IPaneApi<Time> }>();
  let displayedMode: ComparisonMode | undefined;
  let displayedKeys: string[] = [];
  let priceFormat = priceFormatter();
  let leftActive = false;

  function showLeftScale(visible: boolean) {
    if (leftActive === visible) return;
    leftActive = visible;
    chart.applyOptions({ leftPriceScale: { visible, minimumWidth: visible ? 54 : 0 } });
    if (visible) chart.priceScale('left', 0).applyOptions({ autoScale: true, mode: PriceScaleMode.Normal });
  }

  function create(plot: ComparisonLine, mode: ComparisonMode) {
    const pane = mode === 'pane' ? chart.addPane(false) : undefined;
    const line = chart.addSeries(LineSeries, {
      color: plot.color,
      title: mode === 'relative' ? '' : plot.label,
      lineVisible: false,
      crosshairMarkerRadius: 3,
      priceLineVisible: false,
      lastValueVisible: mode !== 'relative',
      priceScaleId: pane ? 'right' : 'left',
      priceFormat: mode === 'relative' ? { type: 'custom', minMove: .01, formatter: formatPercent } : { type: 'price', precision: 3, minMove: .001 },
    }, pane?.paneIndex() ?? 0);
    const track = { line, plot, pane };
    if (plot.key === 'main' && mode === 'relative') {
      line.createPriceLine({
        price: 0, color: chartPalette().border, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false,
      });
    }
    // The line renderer normally bridges whitespace. Draw the observed runs
    // ourselves while leaving formatting, scaling and the crosshair to the series.
    const primitive: ISeriesPrimitive<Time> = {
      paneViews: () => [{
        zOrder: () => 'normal',
        renderer: () => ({
          draw(target) {
            const timeScale = chart.timeScale();
            const range = timeScale.getVisibleRange();
            if (!range || !track.plot.points.length) return;
            target.useMediaCoordinateSpace(({ context }) => {
              const points = track.plot.points;
              const first = points.findIndex((point) => Number(point.time) >= Number(range.from));
              if (first < 0) return;
              context.save();
              context.strokeStyle = context.fillStyle = track.plot.color;
              context.lineWidth = 1.8;
              context.beginPath();
              let prior: { x: number; y: number; alone: boolean } | undefined;
              const isolated: { x: number; y: number }[] = [];
              for (let index = Math.max(0, first - 1); index < points.length; index++) {
                if (index > 0 && Number(points[index - 1].time) > Number(range.to)) break;
                const point = points[index];
                const x = timeScale.timeToCoordinate(point.time);
                const y = point.value === undefined ? null : line.priceToCoordinate(point.value);
                if (x === null || y === null) {
                  if (prior?.alone) isolated.push(prior);
                  prior = undefined;
                } else if (prior) {
                  context.lineTo(x, y);
                  prior = { x, y, alone: false };
                } else {
                  context.moveTo(x, y);
                  prior = { x, y, alone: true };
                }
              }
              if (prior?.alone) isolated.push(prior);
              context.stroke();
              for (const point of isolated) {
                context.beginPath();
                context.arc(point.x, point.y, 2.5, 0, Math.PI * 2);
                context.fill();
              }
              context.restore();
            });
          },
        }),
      }],
    };
    line.attachPrimitive(primitive);
    pane?.setStretchFactor(1.45);
    return track;
  }

  function showLegends() {
    const paneLegends: PaneLegendSpec[] = [];
    const overlayValues: PaneLegendValue[] = [];
    for (const key of displayedKeys) {
      const track = series.get(key);
      if (!track) continue;
      const { plot, line, pane } = track;
      if (pane) {
        paneLegends.push({
          pane, title: plot.name || plot.label,
          values: [{ label: t('对比收盘价'), series: line, color: plot.color, format: priceFormat.format }],
          action: { glyph: '×', label: t('移除对比 {symbol}', { symbol: plot.label }), run: () => remove(key) },
        });
      } else {
        overlayValues.push({
          label: key === 'main' ? t('主标的 {symbol}', { symbol: plot.label }) : plot.label,
          series: line,
          color: plot.color,
          format: displayedMode === 'relative' ? formatPercent : priceFormat.format,
        });
      }
    }
    if (overlayValues.length) {
      paneLegends.push({
        pane: chart.panes()[0],
        title: t(displayedMode === 'relative' ? '对比涨跌幅' : '对比收盘价'),
        values: overlayValues,
      });
    }
    legends.set('comparison', paneLegends);
  }

  function setLines(plots: readonly ComparisonLine[], mode: ComparisonMode) {
    const wanted = new Set(plots.map(({ key }) => key));
    if (displayedMode !== mode) wanted.clear();
    for (const [key, track] of series) {
      if (!wanted.has(key)) {
        chart.removeSeries(track.line);
        series.delete(key);
      }
    }
    displayedMode = mode;
    displayedKeys = plots.map(({ key }) => key);
    for (const plot of plots) {
      const prior = series.get(plot.key);
      const track = prior ?? create(plot, mode);
      const colorChanged = track.plot.color !== plot.color;
      track.plot = plot;
      if (colorChanged) track.line.applyOptions({ color: plot.color });
      track.line.setData([...plot.points]);
      if (!prior) series.set(plot.key, track);
    }
    showLeftScale(mode !== 'pane' && plots.length > 0);
    showLegends();
  }

  const unsubscribeLocale = onLocaleChange(() => {
    priceFormat = priceFormatter();
    showLegends();
  });

  return {
    setLines,
    destroy() {
      unsubscribeLocale();
      setLines([], displayedMode ?? 'relative');
    },
  };
}
