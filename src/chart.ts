import { chartStyleOptions, type ChartStyle } from './chart-styles';
import {
  AreaSeries, BarSeries, BaselineSeries, CandlestickSeries, CrosshairMode, HistogramSeries, LineSeries, LineStyle, LineType,
  createChartEx, createSeriesMarkers, type IChartApiBase, type IPaneApi, type IPriceLine, type ISeriesApi, type ISeriesPrimitive, type LineWidth,
  type SeriesMarker, type SeriesType, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, Dataset } from './data';
import type { DisplayQuote } from './quote-book';
import { createLiveIndicators, type LivePreview } from './live-indicators';
import { canFocusBacktestTrade, createBacktestTradeFocus, type BacktestTradeTarget } from './backtest-trade-focus';
import { createBarCloseCountdown } from './chart-bar-close-countdown';
import { createChartCompanyEventLayer } from './chart-company-event-layer';
import type { ChartCompanyEventSource } from './chart-company-events';
import { chartPriceSourceLabel, readChartDisplayPreferences, type ChartDisplayPreferences } from './chart-display-preferences';
import { anchorBar } from './chart-history';
import { createChartLegends, type PaneLegendControls, type PaneLegendSpec, type PaneLegendValue } from './chart-legends';
import { createChartPriceScale } from './chart-price-scale';
import { createBaselineHeightControl, createHlcPriceArea, createPriceColumns, hollowCandlePoint } from './chart-price-variants';
import { createVolumeCandles } from './chart-volume-candles';
import { chartPriceValue, heikinAshiCandle, heikinAshiHistory } from './chart-prices';
import type { ChartScriptPlotStyles, ChartScriptStyleField } from './chart-script-style';
import { createChartViewportNavigation } from './chart-viewport-navigation';
import { getLocale, onLocaleChange, t } from './i18n';
import { tradeSessionLabels, WorkspaceTimeScaleBehavior, workspaceTimeAxis, workspaceTimeAxisHeight } from './chart-sessions';
import { chartClocks, chartTimeLabel, type ChartClock, type ChartTimeAxes } from './exchange-time';
import type { MarketExchangeStatusSource } from './market-exchange-status';
import { createIndicatorPaneLayout, type IndicatorPanePreferences } from './indicator-pane-layout';
import { legendPlotLabels, legendScriptLabel } from './legend-labels';
import type { PineResult, Placement, Plot, StrategyResult } from './pine';
import { brokenLinePrimitive, drawingPrice, drawingPrimitive, isDrawingPlot, signalDrawings, snapshotDrawings, type Drawing } from './pine-drawings';
import { backgroundPrimitive, candlePoints, snapshotTables, tablePrimitive } from './pine-visuals';
import { chartAppearance, chartPalette, onAppearanceChange, pineColor } from './theme';

type NumericSeries = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>;
type DrawingSeries = NumericSeries | ISeriesApi<'Candlestick'>;
type VisibleScript = LivePreview & { source?: string; id: string; name: string; presetId?: string; result: PineResult; placement: Placement; plotStyles?: ChartScriptPlotStyles };
type ScriptReading = Pick<PaneLegendValue, 'series' | 'color'> & { key: string; fallback: '收盘价' | '数值' };
type ScriptPaneLegend = { pane: IPaneApi<Time>; script: VisibleScript; readings: ScriptReading[] };

interface ScriptLayer {
  result: PineResult;
  settings: string;
  series: DrawingSeries[];
  overlays: DrawingSeries[];
  drawings: ISeriesPrimitive<Time>[];
  candles?: Candle[];
  pane?: IPaneApi<Time>;
  legends: ScriptPaneLegend[];
  warnings: string[];
  barColors: Map<number, string>;
  projectionEnd: number;
  liveTime?: number;
}

interface FillGradient {
  top_value?: number;
  bottom_value?: number;
  top_color?: string;
  bottom_color?: string;
}

const widths: LineWidth[] = [1, 2, 3, 4];
const stroke: Record<string, LineStyle> = { dashed: LineStyle.Dashed, dotted: LineStyle.Dotted, solid: LineStyle.Solid };
const historyGestureTailMs = 250;
const seconds = (time: number) => Math.floor(time / 1000) as UTCTimestamp;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const fillColor = (value: unknown) => pineColor(value, 'transparent');
const volumeFormatter = () => new Intl.NumberFormat(getLocale(), { notation: 'compact', maximumFractionDigits: 2 });
const excludeFromAutoScale = () => null;

function sameBarColors(previous: Map<number, string>, next: Map<number, string>) {
  if (previous.size !== next.size) return false;
  for (const [time, color] of next) if (previous.get(time) !== color) return false;
  return true;
}
export { chartStyleOptions, readChartStyle, type ChartStyle } from './chart-styles';

function isLineStyle(style: ChartStyle) {
  return style === 'line' || style === 'line-markers' || style === 'step-line';
}

function usesPriceSource(style: ChartStyle) {
  return isLineStyle(style) || style === 'area' || style === 'baseline' || style === 'columns';
}

function usesTraceLine(style: ChartStyle) {
  return isLineStyle(style) || style === 'hlc-area' || style === 'columns';
}

interface WorkspaceChartControls {
  onCloseIndicator?: (scriptId: string) => void;
  onAddIndicator?: () => void;
  onConfigureScript?: (scriptId: string, opener: HTMLElement) => void;
  canConfigureScript?: () => boolean;
  onIndicatorPanePreferencesChange?: (preferences: IndicatorPanePreferences) => void;
  canNavigate?: () => boolean;
  onNavigateStart?: () => void;
  onNavigate?: () => void;
  companyEventSource?: ChartCompanyEventSource;
  countdownMarket?: MarketExchangeStatusSource;
}

function editablePlotStyle(plot: Plot): { defaultWidth?: LineWidth } | undefined {
  const { style = 'style_line', offset, display, linewidth } = plot.options;
  if (!['style_line', 'style_linebr', 'hline', 'style_histogram', 'style_columns'].includes(style)
    || !plot.data.length || offset || display === 'none' || display === 0 || display === 'data_window'
    || ('editable' in plot.options && plot.options.editable === false)
    || plot.data.some(({ options }) => options && (options.offset || ('editable' in options && options.editable === false)))) return;
  return style === 'style_line' || style === 'hline' ? { defaultWidth: widths[(linewidth ?? 1) - 1] ?? 1 } : {};
}

export function chartScriptStyleFields(result: PineResult, presetId?: string): ChartScriptStyleField[] {
  const labels = legendPlotLabels(result.plots, presetId);
  return Object.entries(result.plots).flatMap(([key, plot]) => {
    const style = editablePlotStyle(plot);
    return style ? [{ key, label: labels.get(key) ?? t('数值'), ...style }] : [];
  });
}

function band(chart: IChartApiBase<Time>, series: DrawingSeries, first: Plot, second: Plot, fill: Plot): ISeriesPrimitive<Time> {
  const other = new Map(second.data.map((point) => [point.time, point.value]));
  const styles = new Map(fill.data.map((point) => [point.time, point.options as (Plot['options'] & FillGradient) | undefined]));
  const gradient = (fill.options as Plot['options'] & { gradient?: boolean }).gradient;
  const points = first.data.map((point) => {
    const style = styles.get(point.time);
    return { time: seconds(point.time), upper: point.value, lower: other.get(point.time),
      color: fillColor(style?.color), style: gradient ? style : undefined };
  });

  return {
    paneViews: () => [{
      zOrder: () => 'bottom',
      renderer: () => ({
        draw(target) {
          const scale = chart.timeScale();
          const visible = scale.getVisibleRange();
          if (!visible) return;

          target.useMediaCoordinateSpace(({ context }) => {
            let previous: { x: number; top: number; bottom: number } | undefined;
            const firstVisible = points.findIndex((point) => point.time >= Number(visible.from));
            const lastVisible = Number(visible.to);
            if (firstVisible < 0) return;
            for (let index = Math.max(0, firstVisible - 1); index < points.length; index++) {
              if (index > 0 && points[index - 1].time > lastVisible) break;
              const point = points[index];
              if (!finite(point.upper) || !finite(point.lower)) {
                previous = undefined;
                continue;
              }
              const x = scale.timeToCoordinate(point.time);
              const top = series.priceToCoordinate(point.upper);
              const bottom = series.priceToCoordinate(point.lower);
              if (x === null || top === null || bottom === null) {
                previous = undefined;
                continue;
              }

              if (previous) {
                let paint: string | CanvasGradient = point.color;
                if (point.style) {
                  const { top_value, bottom_value, top_color, bottom_color } = point.style;
                  const topColor = fillColor(top_color);
                  const bottomColor = fillColor(bottom_color);
                  const topY = finite(top_value) ? series.priceToCoordinate(top_value) ?? top : top;
                  const bottomY = finite(bottom_value) ? series.priceToCoordinate(bottom_value) ?? bottom : bottom;
                  if (topY !== bottomY && topColor !== bottomColor) {
                    paint = context.createLinearGradient(0, topY, 0, bottomY);
                    paint.addColorStop(0, topColor);
                    paint.addColorStop(1, bottomColor);
                  } else paint = topColor;
                }
                context.fillStyle = paint;
                context.beginPath();
                context.moveTo(previous.x, previous.top);
                context.lineTo(x, top);
                context.lineTo(x, bottom);
                context.lineTo(previous.x, previous.bottom);
                context.closePath();
                context.fill();
              }
              previous = { x, top, bottom };
            }
          });
        },
      }),
    }],
  };
}

export function createWorkspaceChart(element: HTMLElement, {
  onCloseIndicator, onAddIndicator, onConfigureScript, canConfigureScript,
  onIndicatorPanePreferencesChange, canNavigate, onNavigateStart, onNavigate, companyEventSource, countdownMarket,
}: WorkspaceChartControls = {}) {
  let colors = chartPalette();
  const appearance = chartAppearance(colors);
  const timeBehavior = new WorkspaceTimeScaleBehavior();
  const chart = createChartEx<Time, WorkspaceTimeScaleBehavior>(element, timeBehavior, {
    ...appearance,
    autoSize: true,
    layout: { ...appearance.layout, fontSize: 11, attributionLogo: false },
    crosshair: { ...appearance.crosshair, mode: CrosshairMode.Normal },
    rightPriceScale: { ...appearance.rightPriceScale, minimumWidth: 60 },
    localization: { locale: getLocale(), dateFormat: "dd MMM 'yy" },
    timeScale: { ...appearance.timeScale, timeVisible: true, secondsVisible: false, rightOffset: 3, lockVisibleTimeRangeOnResize: true },
  });
  const scale = chart.timeScale();
  const companyEvents = companyEventSource && createChartCompanyEventLayer(element, chart, companyEventSource);
  const price = chart.addSeries(CandlestickSeries, {
    upColor: colors.rising, downColor: colors.falling, wickUpColor: colors.rising, wickDownColor: colors.falling, borderVisible: false,
  });
  const inactiveStyle = { visible: false, priceLineVisible: false, lastValueVisible: false };
  const traceLine = chart.addSeries(LineSeries, { color: colors.line, lineWidth: 2, ...inactiveStyle });
  const traceArea = chart.addSeries(AreaSeries, {
    lineColor: colors.line, topColor: `${colors.line}54`, bottomColor: `${colors.line}08`, lineWidth: 2, ...inactiveStyle,
  });
  const ohlc = chart.addSeries(BarSeries, { upColor: colors.rising, downColor: colors.falling, ...inactiveStyle });
  const highLow = chart.addSeries(CandlestickSeries, {
    upColor: colors.line, downColor: colors.line, wickVisible: false, borderVisible: false, ...inactiveStyle,
  });
  const baseline = chart.addSeries(BaselineSeries, { ...inactiveStyle, lineWidth: 2 });
  const volume = chart.addSeries(HistogramSeries, {
    priceScaleId: 'volume-overlay', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false,
  });
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.79, bottom: 0 } });
  const markers = createSeriesMarkers(price, []);
  let renderedScripts: VisibleScript[] = [];
  const liveIndicators = createLiveIndicators<VisibleScript>(scripts => render(scripts));
  let renderedStrategy: StrategyResult | undefined;
  let tradeMarkersVisible = false;
  let renderedLegends: ScriptPaneLegend[] = [];
  let volumeLabel = volumeFormatter();
  const scriptLayers = new Map<string, ScriptLayer>();
  let layersInvalid = false;
  let priceOverlaySeries: DrawingSeries[] = [];
  const scriptPanes = new Map<string, IPaneApi<Time>>();
  let priceDrawings: ISeriesPrimitive<Time>[] = [];
  let dataset: Dataset | undefined;
  let historyPanning = false;
  let stopHistoryEdge: (() => void) | undefined;
  let resetHistoryGesture: (() => void) | undefined;
  let requestHistoryEdge: (() => void) | undefined;
  let candleTimes = new Set<number>();
  let paintedBarColors = new Map<number, string>();
  let priceStyle: ChartStyle = 'candles';
  let display = readChartDisplayPreferences(undefined);
  const priceAxis = createChartPriceScale(chart, price, (bar) => displayedPrice(bar), (priceFormat) => {
    for (const series of [traceLine, traceArea, ohlc, baseline]) series.applyOptions({ priceFormat });
  });
  const hlcArea = createHlcPriceArea(chart, traceLine, () => colors);
  const baselineHeight = createBaselineHeightControl(chart, baseline);
  const priceColumns = createPriceColumns(chart, traceLine);
  const volumeCandles = createVolumeCandles(chart, price, () => colors);
  const countdown = countdownMarket && createBarCloseCountdown({
    host: element, chart, series: price, market: countdownMarket,
    readCoordinate(bar) {
      if (dataset?.candles.at(-1)?.time !== bar.time) return;
      const x = scale.timeToCoordinate(bar.time);
      if (x === null || x < 0 || x > scale.width()) return;
      return activePriceSeries().priceToCoordinate(displayedPrice(bar)) ?? undefined;
    },
    readColors: () => ({ foreground: '#fff', background: colors.crosshairLabel }),
    showsPriceLabel: () => display.lastPriceLabel,
  });

  function displayedPrice(bar: Pick<Candle, 'open' | 'high' | 'low' | 'close'>) {
    return usesPriceSource(priceStyle) ? chartPriceValue(bar, display.priceSource) : bar.close;
  }

  function activePriceSeries() {
    if (usesTraceLine(priceStyle)) return traceLine;
    if (priceStyle === 'area') return traceArea;
    if (priceStyle === 'bars') return ohlc;
    if (priceStyle === 'baseline') return baseline;
    return price;
  }
  const tradeFocus = createBacktestTradeFocus(chart, activePriceSeries,
    () => ({ entry: colors.line, exit: colors.closing, line: colors.text, background: colors.background }));
  const fillLabels = () => ({ entry: t('入场'), exit: t('出场') });
  let replayPicking = false;
  const navigation = createChartViewportNavigation(element, chart, {
    bounds() {
      const firstBar = dataset?.candles[0];
      const lastBar = dataset?.candles.at(-1);
      if (!firstBar || !lastBar) return;
      const first = scale.timeToIndex(firstBar.time, false);
      const last = scale.timeToIndex(lastBar.time, false);
      if (first !== null && last !== null) return { first, last };
    },
    isAvailable: () => Boolean(dataset?.candles.length) && !replayPicking && (canNavigate?.() ?? true),
    canLoadEarlier: () => historyPanning && Boolean(requestHistoryEdge),
    loadEarlier: () => requestHistoryEdge?.(),
    beforeNavigate() {
      resetHistoryGesture?.();
      onNavigateStart?.();
    },
    afterNavigate: onNavigate,
  });
  let averagedBars: Candle[] = [];
  let marketPriceLine: IPriceLine | undefined;
  let liveQuote: DisplayQuote | undefined;
  let instrumentLabel = '';
  let rightOffset = 3;
  let timeAxes: ChartTimeAxes = { local: true, beijing: false };
  let clocks: readonly ChartClock[] = [];
  const paneLegends = createChartLegends(element, chart, {
    collapseDetails: true,
    formatTime(time) {
      if (!dataset || typeof time !== 'number') return;
      const interval = dataset.interval;
      if (interval >= 86400) return new Date(time * 1000).toISOString().slice(0, 10);
      return clocks.map((clock) => chartTimeLabel(time, clock, interval < 60)).join(' / ');
    },
  });
  const sessionAxis = workspaceTimeAxis(chart, timeBehavior, () => dataset, () => clocks, () => colors);
  price.attachPrimitive(sessionAxis);
  // Include gaps outside the candle range only when the latest bar is in view.
  price.attachPrimitive({
    autoscaleInfo(from, to) {
      if (!liveQuote || (!display.lastPriceLabel && !display.lastPriceLine)) return null;
      const tail = dataset?.candles.at(-1);
      const index = tail && scale.timeToIndex(tail.time);
      if (index == null || index < from || index > to) return null;
      return { priceRange: { minValue: liveQuote.last, maxValue: liveQuote.last } };
    },
  });
  chart.panes()[0].setStretchFactor(4);
  const indicatorPaneLayout = createIndicatorPaneLayout(chart, element, (preferencesChanged) => {
    showScriptLegends();
    if (preferencesChanged) onIndicatorPanePreferencesChange?.(indicatorPaneLayout.snapshot());
  });

  function paneControlKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if (indicatorPaneLayout.restoreFocus()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  element.addEventListener('keydown', paneControlKey);

  function showMarketLegends() {
    const pane = chart.panes()[0];
    if (!dataset || !pane) {
      paneLegends.clear('market');
      return;
    }
    const instrument = instrumentLabel && instrumentLabel !== dataset.name ? `${instrumentLabel} ${dataset.name}` : dataset.name;
    const averaged = priceStyle === 'heikin-ashi';
    const missingVolume = priceStyle === 'volume-candles' && !dataset.hasVolume;
    const title = [dataset.demo ? t(instrument) : instrument, dataset.cadenceLabel && t(dataset.cadenceLabel),
      averaged && t('平均 K 线'), missingVolume && t('缺少成交量')].filter(Boolean).join(' · ');
    const series = activePriceSeries();
    const priceLabel = usesPriceSource(priceStyle) && display.priceSource !== 'close'
      ? chartPriceSourceLabel(display.priceSource, getLocale()) : t('收');
    const values: PaneLegendValue[] = averaged ? [
      { label: t('实际收盘'), series: price, color: colors.line, read({ time, latest }) {
        const bars = dataset?.candles;
        if (!bars) return;
        if (latest) return bars.at(-1)?.close;
        if (typeof time !== 'number') return;
        const bar = anchorBar(bars, time)?.bar;
        return bar?.time === time ? bar.close : undefined;
      } },
      { label: t('平均收盘'), series: price, color: colors.text },
    ] : [{ label: priceLabel, series, color: colors.text }];
    values[0].compactLatest = () => liveQuote
      ? `${t(tradeSessionLabels[liveQuote.session])} ${liveQuote.last.toLocaleString(getLocale(), { maximumFractionDigits: 4 })}`
      : undefined;
    if (priceStyle === 'hlc-area' || priceStyle === 'high-low') {
      for (const key of ['high', 'low'] as const) {
        values.push({ label: t(key === 'high' ? '最高' : '最低'), series: price, color: colors.text,
          read: ({ data }) => data && 'open' in data ? data[key] : undefined });
      }
    }
    const detail = averaged ? '平均 K 线 · 合成开高低收'
      : missingVolume ? '缺少成交量，按常规宽度显示'
      : priceStyle === 'candles' || priceStyle === 'bars' ? 'K 线 · 开高低收'
      : chartStyleOptions.find(({ value }) => value === priceStyle)?.label ?? '收盘价走势';
    const specs: PaneLegendSpec[] = [{
      pane, title, disclosureId: 'price', detail: t(detail),
      ...(onAddIndicator ? {
        action: { glyph: '+', label: getLocale() === 'en' ? 'Add indicator' : '添加指标', run: onAddIndicator },
      } : {}),
      values,
    }];
    if (dataset.hasVolume && display.volume) {
      specs.push({
        pane, title: t('成交量'), detail: t('每根 K 线对应的成交量'),
        values: [{ label: t('量'), series: volume, color: colors.rising, format: (value) => volumeLabel.format(value) }],
      });
    }
    paneLegends.set('market', specs);
  }

  function paneControls(id: string, pane: IPaneApi<Time>): PaneLegendControls | undefined {
    if (scriptPanes.get(id) !== pane) return;
    return {
      id, ...indicatorPaneLayout.state(id),
      run(action) {
        switch (action) {
          case 'moveUp': indicatorPaneLayout.move(id, -1); break;
          case 'moveDown': indicatorPaneLayout.move(id, 1); break;
          case 'toggleCollapsed': indicatorPaneLayout.toggleCollapsed(id); break;
          case 'toggleFocused': indicatorPaneLayout.toggleFocused(id); break;
        }
      },
    };
  }

  function showScriptLegends() {
    const namesByScript = new Map<VisibleScript, Map<string, string>>();
    const allowed = () => canConfigureScript?.() ?? true;
    const editable = allowed();
    paneLegends.set('scripts', renderedLegends.map(({ pane, script, readings }) => {
      let names = namesByScript.get(script);
      if (!names) {
        names = legendPlotLabels(script.result.plots, script.presetId);
        namesByScript.set(script, names);
      }
      const label = legendScriptLabel(script.name, script.presetId);
      const main = pane === chart.panes()[0];
      return {
        pane,
        title: script.preview ? `${label.name} · ${t('未收盘')}` : label.name,
        detail: label.description,
        disclosureId: `indicator:${script.id}`,
        paneControls: paneControls(script.id, pane),
        ...(onConfigureScript && editable ? {
          scriptSettings: { id: script.id, open(opener: HTMLElement) {
            if (allowed()) onConfigureScript(script.id, opener);
          } },
        } : {}),
        ...(onCloseIndicator && editable ? {
          action: {
            glyph: '×' as const,
            label: getLocale() === 'en' ? `${main ? 'Hide script' : 'Close indicator pane'}: ${label.name}`
              : `${main ? '隐藏脚本' : '关闭指标副图'} ${label.name}`,
            run: () => { if (allowed()) onCloseIndicator(script.id); },
          },
        } : {}),
        values: readings.map(({ key, fallback, series, color }) => ({ label: names.get(key) ?? t(fallback), series, color })),
      };
    }));
  }

  function showSessionDescription() {
    if (!dataset || clocks.length === 0) {
      element.removeAttribute('aria-description');
      return;
    }
    const labels = clocks.map((clock) => t(clock.label));
    if (dataset.marketTradeSessions === 'all') labels.push(...['夜盘', '盘前', '盘中', '盘后'].map((label) => t(label)));
    if (dataset.marketTradeSessions === 'intraday') labels.push(t('仅盘中'));
    element.setAttribute('aria-description', labels.join(' · '));
  }

  function volumePoint(bar: Candle) {
    return {
      time: bar.time,
      value: bar.volume,
      color: `${bar.close >= bar.open ? colors.rising : colors.falling}48`,
    };
  }

  function coloredBar(bar: Candle, barColors: Map<number, string>) {
    const color = priceStyle === 'candles' || priceStyle === 'bars' ? barColors.get(bar.time) : undefined;
    return color ? { ...bar, color, wickColor: color, borderColor: color } : bar;
  }

  const tracePoint = (bar: Candle) => ({ time: bar.time, value: displayedPrice(bar) });
  const rangePoint = (bar: Candle) => ({ time: bar.time, open: bar.low, high: bar.high, low: bar.low, close: bar.high });

  function columnPoint(bar: Candle, previous?: Candle) {
    const point = tracePoint(bar);
    const rising = display.columnsColorByPreviousClose && previous ? point.value >= displayedPrice(previous) : bar.close >= bar.open;
    return { ...point, color: paintedBarColors.get(bar.time) ?? (rising ? colors.rising : colors.falling) };
  }

  function setColumnData(bars: readonly Candle[]) {
    const points = bars.map((bar, index) => columnPoint(bar, bars[index - 1]));
    traceLine.setData(points);
    priceColumns.setData(points);
  }

  function rawCandlePoint(bar: Candle, prior?: Candle) {
    if (priceStyle === 'hollow-candles') return hollowCandlePoint(bar, prior?.close, colors, paintedBarColors.get(bar.time));
    return priceStyle === 'candles' ? coloredBar(bar, paintedBarColors) : bar;
  }

  function paintRawCandles(bars: Candle[]) {
    price.setData(bars.map((bar, index) => rawCandlePoint(bar, bars[index - 1])));
  }

  function showLineMarkers() {
    const available = scale.getVisibleLogicalRange();
    return priceStyle === 'line-markers' && (!available || scale.width() >= (available.to - available.from) * 6);
  }

  function updateLineMarkers() {
    if (priceStyle !== 'line-markers') return;
    const visible = showLineMarkers();
    if (traceLine.options().pointMarkersVisible !== visible) traceLine.applyOptions({ pointMarkersVisible: visible });
  }
  scale.subscribeVisibleLogicalRangeChange(updateLineMarkers);
  scale.subscribeSizeChange(updateLineMarkers);

  function setLiveQuote(quote?: DisplayQuote) {
    const last = dataset?.candles.at(-1);
    if (!last || dataset?.name !== quote?.symbol || dataset?.demo || dataset?.priceBasis || dataset?.stockData
      || dataset?.source === 'csv' || (quote && quote.timestamp < last.time)) quote = undefined;
    const previous = liveQuote;
    liveQuote = quote;
    if (previous?.last === quote?.last && previous?.session === quote?.session && previous?.change === quote?.change) return;
    if (Boolean(previous) !== Boolean(quote)) {
      priceAxis.setLivePricing(Boolean(quote));
      if (priceStyle !== 'heikin-ashi' && priceStyle !== 'volume-candles') activePriceSeries().applyOptions(latestPriceOptions());
    }
    paintMarketPrice();
    paneLegends.refreshValues();
  }

  function paintMarketPrice(last = dataset?.candles.at(-1)) {
    const averaged = priceStyle === 'heikin-ashi';
    if ((!liveQuote && !averaged && priceStyle !== 'volume-candles') || !last) {
      if (marketPriceLine) price.removePriceLine(marketPriceLine);
      marketPriceLine = undefined;
      return;
    }
    const previousClose = display.volumeCandlesColorByPreviousClose ? dataset?.candles.at(-2)?.close : undefined;
    const direction = last.close >= (previousClose ?? last.open) ? colors.rising : colors.falling;
    const color = liveQuote ? !liveQuote.change ? colors.line : liveQuote.change > 0 ? colors.rising : colors.falling
      : averaged ? colors.line : paintedBarColors.get(last.time) ?? direction;
    const title = liveQuote ? t(tradeSessionLabels[liveQuote.session]) : averaged ? t('实际收盘') : '';
    const options = { price: liveQuote?.last ?? last.close, title, color, lineWidth: 1, lineStyle: LineStyle.Dotted,
      lineVisible: display.lastPriceLine, axisLabelVisible: display.lastPriceLabel } as const;
    if (marketPriceLine) marketPriceLine.applyOptions(options);
    else marketPriceLine = price.createPriceLine(options);
  }

  function latestPriceOptions(active = true) {
    return { priceLineVisible: active && !liveQuote && display.lastPriceLine, lastValueVisible: active && !liveQuote && display.lastPriceLabel };
  }

  function applyPriceStyle() {
    const hollow = priceStyle === 'hollow-candles';
    const candles = priceStyle === 'candles' || priceStyle === 'heikin-ashi' || hollow;
    const line = usesTraceLine(priceStyle);
    const columns = priceStyle === 'columns';
    price.applyOptions({
      upColor: candles ? colors.rising : 'transparent', downColor: candles ? colors.falling : 'transparent',
      wickUpColor: colors.rising, wickDownColor: colors.falling, wickVisible: candles,
      borderVisible: hollow,
      ...latestPriceOptions(priceStyle === 'candles' || hollow || priceStyle === 'high-low'),
    });
    traceLine.applyOptions({
      color: colors.line, visible: line, lineType: priceStyle === 'step-line' ? LineType.WithSteps : LineType.Simple,
      lineVisible: !columns, crosshairMarkerVisible: !columns,
      pointMarkersVisible: showLineMarkers(), pointMarkersRadius: 3, ...latestPriceOptions(line),
    });
    traceArea.applyOptions({ lineColor: colors.line, topColor: `${colors.line}54`, bottomColor: `${colors.line}08`,
      visible: priceStyle === 'area', ...latestPriceOptions(priceStyle === 'area') });
    ohlc.applyOptions({ upColor: colors.rising, downColor: colors.falling, visible: priceStyle === 'bars', ...latestPriceOptions(priceStyle === 'bars') });
    highLow.applyOptions({ upColor: colors.line, downColor: colors.line, visible: priceStyle === 'high-low' });
    baseline.applyOptions({
      visible: priceStyle === 'baseline', topLineColor: colors.rising, bottomLineColor: colors.falling,
      topFillColor1: `${colors.rising}55`, topFillColor2: `${colors.rising}12`,
      bottomFillColor1: `${colors.falling}12`, bottomFillColor2: `${colors.falling}55`,
      ...latestPriceOptions(priceStyle === 'baseline'),
    });
    baselineHeight.setActive(priceStyle === 'baseline');
    hlcArea.setActive(priceStyle === 'hlc-area');
    priceColumns.setActive(columns);
    volumeCandles.setActive(priceStyle === 'volume-candles');
    hlcArea.refresh();
    tradeFocus.refresh();
  }

  function crosshairDisplay() {
    const horizontal = display.crosshair === 'both' || display.crosshair === 'horizontal';
    const vertical = replayPicking || display.crosshair === 'both' || display.crosshair === 'vertical';
    return {
      horzLine: { visible: horizontal, labelVisible: horizontal, color: colors.crosshair, labelBackgroundColor: colors.crosshairLabel },
      vertLine: { visible: vertical, labelVisible: vertical, color: replayPicking ? colors.line : colors.crosshair,
        labelBackgroundColor: colors.crosshairLabel },
    };
  }

  function setReplayPicking(picking: boolean) {
    if (replayPicking === picking) return;
    replayPicking = picking;
    if (picking) countdown?.setCandidate();
    chart.applyOptions({ crosshair: { vertLine: crosshairDisplay().vertLine } });
    if (picking) navigation.cancel();
    navigation.refresh();
  }

  function setDisplayPreferences(preferences: ChartDisplayPreferences) {
    const next = readChartDisplayPreferences(preferences);
    const gridChanged = next.grid !== display.grid;
    const crosshairChanged = next.crosshair !== display.crosshair;
    const volumeChanged = next.volume !== display.volume;
    const labelChanged = next.lastPriceLabel !== display.lastPriceLabel;
    const latestChanged = labelChanged || next.lastPriceLine !== display.lastPriceLine;
    const sourceChanged = next.priceSource !== display.priceSource;
    const autoScaleChanged = next.priceOnlyAutoScale !== display.priceOnlyAutoScale;
    const baselineChanged = next.baselineLevel !== display.baselineLevel;
    const columnColorsChanged = next.columnsColorByPreviousClose !== display.columnsColorByPreviousClose;
    const candleColorsChanged = next.volumeCandlesColorByPreviousClose !== display.volumeCandlesColorByPreviousClose;
    const countdownChanged = next.barCloseCountdown !== display.barCloseCountdown;
    const eventsChanged = next.dividendEvents !== display.dividendEvents || next.splitEvents !== display.splitEvents
      || next.earningsEvents !== display.earningsEvents;
    if (!gridChanged && !crosshairChanged && !volumeChanged && !latestChanged && !sourceChanged && !baselineChanged && !eventsChanged
      && !columnColorsChanged && !candleColorsChanged && !countdownChanged && !autoScaleChanged) return;
    display = next;
    if (countdownChanged) countdown?.setEnabled(display.barCloseCountdown);
    if (eventsChanged) companyEvents?.setPreferences({ dividend: next.dividendEvents, split: next.splitEvents, earnings: next.earningsEvents });
    const update = () => {
      if (gridChanged || crosshairChanged) chart.applyOptions({
        ...(gridChanged ? { grid: {
          horzLines: { visible: display.grid === 'both' || display.grid === 'horizontal' },
          vertLines: { visible: display.grid === 'both' || display.grid === 'vertical' },
        } } : {}),
        ...(crosshairChanged ? { crosshair: crosshairDisplay() } : {}),
      });
      if (latestChanged) {
        if (liveQuote || priceStyle === 'heikin-ashi' || priceStyle === 'volume-candles') paintMarketPrice();
        else activePriceSeries().applyOptions(latestPriceOptions());
      }
      if (volumeChanged) volume.applyOptions({ visible: display.volume });
      if (autoScaleChanged) {
        const autoscaleInfoProvider = display.priceOnlyAutoScale ? excludeFromAutoScale : null;
        for (const series of priceOverlaySeries) series.applyOptions({ autoscaleInfoProvider });
        if (priceDrawings.length) price.applyOptions({});
      }
      if (baselineChanged) baselineHeight.setLevel(display.baselineLevel);
      if (candleColorsChanged) {
        volumeCandles.setColorsByPreviousClose(display.volumeCandlesColorByPreviousClose);
        if (priceStyle === 'volume-candles' && !latestChanged) paintMarketPrice();
      }
      if (sourceChanged && usesPriceSource(priceStyle) && dataset) {
        setAlternatePriceData(dataset.candles);
        updatePriceBases(dataset.candles);
        priceAxis.updateReference();
      } else if (columnColorsChanged && priceStyle === 'columns' && dataset) setColumnData(dataset.candles);
    };
    if (sourceChanged && usesPriceSource(priceStyle)) preserveTimeViewport(update);
    else if (crosshairChanged || labelChanged || autoScaleChanged) priceAxis.retainViewport(update);
    else update();
    if (volumeChanged || sourceChanged) showMarketLegends();
  }

  function setAlternatePriceData(bars: Candle[]) {
    hlcArea.setData(priceStyle === 'hlc-area' ? bars : []);
    if (priceStyle === 'columns') setColumnData(bars);
    else {
      priceColumns.setData([]);
      traceLine.setData(usesTraceLine(priceStyle) ? bars.map(tracePoint) : []);
    }
    traceArea.setData(priceStyle === 'area' ? bars.map(tracePoint) : []);
    ohlc.setData(priceStyle === 'bars' ? bars.map((bar) => coloredBar(bar, paintedBarColors)) : []);
    highLow.setData(priceStyle === 'high-low' ? bars.map(rangePoint) : []);
    baseline.setData(priceStyle === 'baseline' ? bars.map(tracePoint) : []);
    baselineHeight.refresh();
  }

  function updatePriceBases(bars: readonly Candle[]) {
    priceAxis.setNormalizationAvailable(bars.every((bar) => {
      const value = displayedPrice(bar);
      return finite(value) && value > 0;
    }));
  }

  function paintPrices(bars: Candle[]) {
    averagedBars = priceStyle === 'heikin-ashi' ? heikinAshiHistory(bars) : [];
    updatePriceBases(priceStyle === 'heikin-ashi' ? averagedBars : bars);
    if (priceStyle === 'heikin-ashi') price.setData(averagedBars);
    else paintRawCandles(bars);
    volumeCandles.setData(priceStyle === 'volume-candles' ? bars : [], dataset?.hasVolume ?? false);
    if (priceStyle === 'volume-candles') volumeCandles.setBarColors(paintedBarColors);
    setAlternatePriceData(bars);
    priceAxis.updateReference();
    paintMarketPrice();
  }

  function setPriceStyle(style: ChartStyle) {
    if (style === priceStyle) return;
    preserveTimeViewport(() => {
      priceStyle = style;
      applyPriceStyle();
      paintPrices(dataset?.candles ?? []);
    });
    showMarketLegends();
  }

  function paintVolume() {
    volume.setData(dataset?.hasVolume ? dataset.candles.map(volumePoint) : []);
  }

  function applyTimeAxes(data: Dataset) {
    const intraday = data.interval < 86400;
    const showSeconds = data.interval < 60;
    clocks = intraday ? chartClocks(data, timeAxes) : [];
    const primary = clocks[0];
    timeBehavior.customClockRows = intraday;
    chart.applyOptions({
      localization: {
        timeFormatter: primary ? (time: Time) => typeof time === 'number' ? chartTimeLabel(time, primary, showSeconds) : String(time) : null,
      },
      timeScale: {
        timeVisible: intraday,
        secondsVisible: showSeconds,
        fixLeftEdge: historyPanning || data.marketTradeSessions !== undefined,
        minimumHeight: intraday ? workspaceTimeAxisHeight(clocks.length, data.marketTradeSessions === 'all') : 0,
        tickMarkMaxCharacterLength: intraday ? showSeconds ? 14 : 11 : 8,
      },
    });
    showSessionDescription();
  }

  function setTimeAxes(axes: ChartTimeAxes) {
    if (axes.local === timeAxes.local && axes.beijing === timeAxes.beijing) return;
    timeAxes = { ...axes };
    if (dataset) applyTimeAxes(dataset);
    paneLegends.refresh();
  }

  function resetPriceBoundsFor(data: Dataset) {
    if (dataset && (dataset.name !== data.name || dataset.interval !== data.interval
      || dataset.pineTimeframe !== data.pineTimeframe || Boolean(dataset.demo) !== Boolean(data.demo)
      || dataset.priceBasis !== data.priceBasis || dataset.priceBasisSnapshot !== data.priceBasisSnapshot
      || (dataset.marketTradeSessions ?? 'intraday') !== (data.marketTradeSessions ?? 'intraday'))) {
      priceAxis.resetPriceScale(false);
    }
  }

  function setData(data: Dataset, { loadHistory = false } = {}) {
    liveIndicators.reset();
    const changedContext = !data.candles.length || dataset?.name !== data.name || dataset?.interval !== data.interval
      || dataset.marketTradeSessions !== data.marketTradeSessions || dataset.priceBasis !== data.priceBasis
      || dataset.priceBasisSnapshot !== data.priceBasisSnapshot;
    if (!loadHistory || changedContext) resetHistoryGesture?.();
    if (changedContext) countdown?.setCandidate();
    if (changedContext || loadHistory !== historyPanning) navigation.cancel();
    if (dataset?.name !== data.name) instrumentLabel = '';
    resetPriceBoundsFor(data);
    dataset = data;
    if (liveQuote) setLiveQuote(liveQuote);
    historyPanning = loadHistory;
    paneLegends.setTime();
    candleTimes = new Set(data.candles.map((bar) => bar.time));
    renderedStrategy = undefined;
    markers.setMarkers([]);
    layersInvalid = true;
    paintedBarColors.clear();
    paintPrices(data.candles);
    tradeFocus.refresh(candleTimes);
    paintVolume();
    showMarketLegends();
    applyTimeAxes(data);
    navigation.refresh();
    companyEvents?.setDataset(data);
  }

  function preserveTimeViewport(update: () => void) {
    const range = scale.getVisibleLogicalRange();
    // Other plotted series can also contribute time-axis points.
    const anchor = (range && price.barsInLogicalRange(range)?.from) ?? dataset?.candles[0]?.time;
    const before = anchor === undefined ? null : scale.timeToIndex(anchor);
    update();
    if (!range || before === null || anchor === undefined) return;
    const after = scale.timeToIndex(anchor);
    if (after === null) return;
    const shift = after - before;
    scale.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
  }

  function subscribeHistoryEdge(onApproach: (barsBefore: number) => void, threshold = 48) {
    stopHistoryEdge?.();
    const host = chart.chartElement();
    const targetWindow = host.ownerDocument.defaultView;
    const controller = new AbortController();
    const listener = { signal: controller.signal, capture: true, passive: true };
    let pointer: { id: number; x: number; y: number } | undefined;
    let earlierGesture = -Infinity;
    let previousFrom = Infinity;
    let frame: number | undefined;

    const resetGesture = () => {
      pointer = undefined;
      earlierGesture = -Infinity;
      previousFrom = Infinity;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    };
    resetHistoryGesture = resetGesture;

    function requestAtEdge() {
      if (!historyPanning || host.hasAttribute('data-drawing-drag')) return;
      const range = scale.getVisibleLogicalRange();
      const bars = range && price.barsInLogicalRange(range);
      if (bars && bars.barsBefore <= threshold) onApproach(bars.barsBefore);
    }

    requestHistoryEdge = requestAtEdge;
    navigation.refresh();

    function checkEdge() {
      frame = undefined;
      if (performance.now() - earlierGesture <= historyGestureTailMs) requestAtEdge();
    }

    function approach() {
      earlierGesture = performance.now();
      frame ??= requestAnimationFrame(checkEdge);
    }

    function rangeChanged(range: { from: number } | null) {
      // Keep tracking touch momentum after the pointer has been released.
      const from = range?.from ?? Infinity;
      if (from < previousFrom && performance.now() - earlierGesture < historyGestureTailMs) approach();
      previousFrom = from;
    }

    host.addEventListener('pointerdown', (event) => {
      if (!historyPanning || event.button !== 0 || !(event.target instanceof HTMLCanvasElement)) return;
      if (event.defaultPrevented || host.hasAttribute('data-drawing-drag')) {
        resetGesture();
        return;
      }
      const bounds = host.getBoundingClientRect();
      const left = bounds.left + chart.priceScale('left', 0).width();
      if (event.clientX < left || event.clientX >= left + scale.width() || event.clientY >= bounds.bottom - scale.height()) return;
      pointer = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
      earlierGesture = -Infinity;
    }, listener);
    targetWindow?.addEventListener('pointermove', (event) => {
      if (pointer?.id !== event.pointerId) return;
      if (host.hasAttribute('data-drawing-drag')) {
        resetGesture();
        return;
      }
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      if (dx >= Math.abs(dy)) approach();
      else if (dx < 0) earlierGesture = -Infinity;
    }, listener);
    const release = (event: PointerEvent) => {
      if (pointer?.id === event.pointerId) pointer = undefined;
    };
    targetWindow?.addEventListener('pointerup', release, listener);
    targetWindow?.addEventListener('pointercancel', release, listener);
    targetWindow?.addEventListener('blur', resetGesture, { signal: controller.signal });
    host.addEventListener('wheel', (event) => {
      if (!historyPanning) return;
      if (event.deltaX < 0) approach();
      else if (event.deltaX > 0) earlierGesture = -Infinity;
    }, listener);
    scale.subscribeVisibleLogicalRangeChange(rangeChanged);
    stopHistoryEdge = () => {
      controller.abort();
      scale.unsubscribeVisibleLogicalRangeChange(rangeChanged);
      resetGesture();
      if (resetHistoryGesture === resetGesture) resetHistoryGesture = undefined;
      if (requestHistoryEdge === requestAtEdge) requestHistoryEdge = undefined;
    };
    return stopHistoryEdge;
  }

  function updateCandle(data: Dataset, bar: Candle, forceRepaint = false) {
    const previous = dataset;
    const latest = data.candles.at(-1);
    // Some callers pass the confirmed dataset and the current candle separately.
    // Keep the presented raw candle available to crosshairs, without mutating
    // the caller's dataset or substituting synthetic prices into it.
    const bars = !latest || bar.time > latest.time ? [...data.candles, bar]
      : latest.time === bar.time && latest !== bar ? [...data.candles.slice(0, -1), bar] : data.candles;
    resetPriceBoundsFor(data);
    dataset = bars === data.candles ? data : { ...data, candles: bars };
    if (liveQuote) setLiveQuote(liveQuote);
    if (!previous || forceRepaint || previous.name !== dataset.name || previous.interval !== dataset.interval
      || previous.marketTradeSessions !== dataset.marketTradeSessions || previous.candles.length !== bars.length
      || previous.candles[0]?.time !== bars[0]?.time || previous.candles.at(-1)?.time !== bars.at(-1)?.time
      || previous.candles.at(-1)?.tradeSession !== bars.at(-1)?.tradeSession) companyEvents?.setDataset(dataset);
    if (forceRepaint || !previous || previous.name !== data.name || previous.interval !== data.interval
      || previous.marketTradeSessions !== data.marketTradeSessions || previous.hasVolume !== data.hasVolume
      || previous.candles[0]?.time !== bars[0]?.time || bars.at(-1)?.time !== bar.time
      || bars.length !== previous.candles.length + Number(previous.candles.at(-1)?.time !== bar.time)) {
      layersInvalid = true;
      candleTimes = new Set(bars.map((candle) => candle.time));
      paintPrices(bars);
      tradeFocus.refresh(candleTimes);
      paintVolume();
      if (previous?.hasVolume !== data.hasVolume) showMarketLegends();
      paneLegends.refresh();
      return;
    }
    candleTimes.add(bar.time);
    if (priceStyle === 'heikin-ashi') {
      const index = bars.length - 1;
      const average = heikinAshiCandle(bar, averagedBars[index - 1]);
      averagedBars[index] = average;
      updatePriceBases(averagedBars);
      price.update(average);
      paintMarketPrice(bar);
    } else {
      updatePriceBases(bars);
      const prior = bars.at(-2);
      price.update(rawCandlePoint(bar, prior));
      if (priceStyle === 'volume-candles') {
        volumeCandles.update(bar);
        paintMarketPrice(bar);
      }
      if (priceStyle === 'hlc-area') hlcArea.update(bar);
      if (priceStyle === 'columns') {
        const point = columnPoint(bar, prior);
        traceLine.update(point);
        priceColumns.update(point);
      } else if (usesTraceLine(priceStyle)) traceLine.update(tracePoint(bar));
      if (priceStyle === 'area') traceArea.update(tracePoint(bar));
      if (priceStyle === 'bars') ohlc.update(coloredBar(bar, paintedBarColors));
      if (priceStyle === 'high-low') highLow.update(rangePoint(bar));
      if (priceStyle === 'baseline') {
        baseline.update(tracePoint(bar));
        baselineHeight.refresh();
      }
    }
    if (data.hasVolume) volume.update(volumePoint(bar));
    priceAxis.updateReference();
    paneLegends.refresh();
  }

  function setStrategyTrades(strategy?: StrategyResult) {
    renderedStrategy = strategy;
    if (!tradeMarkersVisible) {
      markers.setMarkers([]);
      return;
    }
    const trades: SeriesMarker<Time>[] = [];
    const seen = new Set<string>();
    function add(time: number, fillPrice: number, order: string, long: boolean, exit: boolean) {
      const key = JSON.stringify([time, fillPrice, order, long, exit]);
      if (!candleTimes.has(time) || !Number.isFinite(fillPrice) || seen.has(key)) return;
      seen.add(key);
      trades.push({ time: time as UTCTimestamp, price: fillPrice, position: exit ? 'atPriceMiddle' : long ? 'atPriceBottom' : 'atPriceTop',
        shape: exit ? 'circle' : long ? 'arrowUp' : 'arrowDown', color: exit ? colors.closing : long ? colors.rising : colors.falling,
        text: t(exit ? (long ? '平多' : '平空') : (long ? '开多' : '开空')) });
    }
    if (strategy) {
      for (const trade of strategy.closedTrades) {
        add(trade.entryTime, trade.entryPrice, trade.entryId, trade.size > 0, false);
        add(trade.exitTime, trade.exitPrice, trade.exitId, trade.size > 0, true);
      }
      for (const trade of strategy.openTrades) add(trade.entryTime, trade.entryPrice, trade.entryId, trade.size > 0, false);
    }
    markers.setMarkers(trades.sort((a, b) => Number(a.time) - Number(b.time)));
  }

  function buildLayer(script: VisibleScript, layer: ScriptLayer) {
    const ignored = new Set<string>();
    const plotSeries = new Map<string, NumericSeries>();
    const mainDrawings: Drawing[] = [];
    const paneDrawings: Drawing[] = [];
    const mainLabels: ScriptReading[] = [];
    const subLabels: ScriptReading[] = [];
    const decorations: { main: boolean; primitive: ISeriesPrimitive<Time> }[] = [];
    let ownPane: number | undefined;
    let ownSeries: DrawingSeries | undefined;
    let count = 0;
    let hasMainLayer = Boolean(script.result.strategy);
    const onMain = (plot: Plot) => script.placement === 'main'
      || (script.placement === 'auto' && (plot.options.overlay || script.result.overlay));
    const rememberLegend = (main: boolean, key: string, fallback: ScriptReading['fallback'], series: DrawingSeries, color: string) => {
      (main ? mainLabels : subLabels).push({ key, fallback, series, color });
      hasMainLayer ||= main;
    };
    const addPaneAnchor = (value: number) => {
      if (!dataset) return;
      layer.candles = dataset.candles;
      const pane = ownPane ??= chart.addPane(false).paneIndex();
      const anchor = chart.addSeries(LineSeries, { lineVisible: false, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerVisible: false }, pane);
      layer.series.push(anchor);
      anchor.setData(dataset.candles.map((bar) => ({ time: bar.time, value })));
      return anchor;
    };

    for (const [name, plot] of Object.entries(script.result.plots)) {
      const { style = 'style_line', offset, display: plotDisplay, color, linewidth, linestyle, histbase } = plot.options;
      if (!plot.data.length || plotDisplay === 'none' || plotDisplay === 0 || plotDisplay === 'data_window') continue;
      if (name.startsWith('__') && plot.data.every((point) => Array.isArray(point.value) && !point.value.length)) continue;
      const main = onMain(plot);
      if (style === 'table') {
        const tables = snapshotTables(plot);
        if (tables.length) {
          decorations.push({ main, primitive: tablePrimitive(tables, script.presetId) });
          count++;
        }
        continue;
      }
      if (style === 'background') {
        decorations.push({ main, primitive: backgroundPrimitive(chart, plot) });
        count++;
        continue;
      }
      if (style === 'barcolor') {
        hasMainLayer = true;
        for (const point of plot.data) {
          const color = point.options ? point.options.color : plot.options.color;
          if (point.value && typeof color === 'string' && color) layer.barColors.set(seconds(point.time), pineColor(color, 'transparent'));
        }
        count++;
        continue;
      }
      const isObject = isDrawingPlot(style);
      if (dataset && (isObject || style === 'shape' || style === 'char' || style === 'style_circles')) {
        layer.candles = dataset.candles;
        const drawings = isObject ? snapshotDrawings(plot, dataset, main) : signalDrawings(plot, dataset, main, colors);
        (main ? mainDrawings : paneDrawings).push(...drawings);
        if (drawings.length || !isObject) count++;
        if (style === 'drawing_polyline') {
          for (const drawing of drawings) {
            if (drawing.kind !== 'polyline') continue;
            for (const point of drawing.points) layer.projectionEnd = Math.max(layer.projectionEnd, point.x);
          }
        }
        continue;
      }
      if (offset || plot.data.some((point) => point.options?.offset)) {
        ignored.add(`${name}（偏移）`);
        continue;
      }
      if (style === 'fill') continue;
      const autoscaleInfoProvider = main && display.priceOnlyAutoScale ? excludeFromAutoScale : null;
      if (style === 'candle') {
        const pane = main ? 0 : (ownPane ??= chart.addPane(false).paneIndex());
        const series = chart.addSeries(CandlestickSeries, { priceLineVisible: false, lastValueVisible: false, autoscaleInfoProvider }, pane);
        layer.series.push(series);
        const data = candlePoints(plot);
        series.setData(data);
        rememberLegend(main, name, '收盘价', series, pineColor(color, colors.line));
        if (!main && !ownSeries && data.some((point) => 'close' in point)) ownSeries = series;
        if (main) layer.overlays.push(series);
        count++;
        continue;
      }
      const histogram = style === 'style_histogram' || style === 'style_columns';
      const broken = style === 'style_linebr';
      if (!histogram && !broken && !['style_line', 'hline'].includes(style)) {
        ignored.add(name);
        continue;
      }
      const pane = main ? 0 : (ownPane ??= chart.addPane(false).paneIndex());
      const preference = script.plotStyles && Object.hasOwn(script.plotStyles, name) ? script.plotStyles[name] : undefined;
      const editable = preference && editablePlotStyle(plot);
      const visible = !editable || preference?.visible !== false;
      const adjustedWidth = editable?.defaultWidth && preference?.width;
      const options = { color: pineColor(color, colors.line), priceLineVisible: false, lastValueVisible: false, visible, autoscaleInfoProvider };
      const series = histogram
        ? chart.addSeries(HistogramSeries, { ...options, base: histbase ?? 0 }, pane)
        : chart.addSeries(LineSeries, {
          ...options, lineWidth: adjustedWidth ?? widths[(linewidth ?? 1) - 1] ?? 1,
          lineStyle: stroke[linestyle ?? 'solid'] ?? LineStyle.Solid, lineVisible: !broken,
          crosshairMarkerVisible: style !== 'hline',
        }, pane);
      layer.series.push(series);
      const data = plot.data.map((point) => {
        const time = seconds(point.time);
        const value = point.value;
        if (!finite(value)) return { time };
        return { time, value, color: point.options ? pineColor(point.options.color, 'transparent') : options.color };
      });
      series.setData(data);
      if (visible && style !== 'hline') rememberLegend(main, name, '数值', series, options.color);
      hasMainLayer ||= main;
      if (visible) {
        if (!main && !ownSeries && data.some((point) => point.value !== undefined)) ownSeries = series;
        if (broken) series.attachPrimitive(brokenLinePrimitive(chart, series, plot));
        plotSeries.set(name, series);
      }
      if (main) layer.overlays.push(series);
      count++;
    }
    for (const [name, plot] of Object.entries(script.result.plots)) {
      const { style, plot1, plot2, display } = plot.options;
      if (style !== 'fill' || !plot.data.length || display === 'none' || display === 0) continue;
      const first = script.result.plots[plot1 ?? ''];
      const second = script.result.plots[plot2 ?? ''];
      if (!first || !second || onMain(first) !== onMain(second)) {
        ignored.add(`${name}（填充边界缺失或分属不同图层）`);
        continue;
      }
      const main = onMain(first);
      const value = first.data.find((point) => finite(point.value))?.value;
      const series = plotSeries.get(plot1 ?? '') ?? plotSeries.get(plot2 ?? '')
        ?? (main ? price : (ownSeries ??= addPaneAnchor(finite(value) ? value : 0)));
      if (!series) continue;
      const primitive = band(chart, series, first, second, plot);
      if (series === price) layer.drawings.push(primitive);
      else series.attachPrimitive(primitive);
      hasMainLayer ||= main;
      count++;
    }
    if (dataset && mainDrawings.length) {
      hasMainLayer = true;
      const primitive = drawingPrimitive(chart, price, dataset, mainDrawings);
      const autoscaleInfo = primitive.autoscaleInfo;
      primitive.autoscaleInfo = (from, to) => display.priceOnlyAutoScale ? null : autoscaleInfo?.(from, to) ?? null;
      layer.drawings.push(primitive);
    }
    if (dataset && paneDrawings.length) {
      if (!ownSeries) {
        ownSeries = addPaneAnchor(drawingPrice(paneDrawings[0]));
      }
      ownSeries?.attachPrimitive(drawingPrimitive(chart, ownSeries, dataset, paneDrawings));
    }
    for (const { main, primitive } of decorations) {
      if (main) {
        hasMainLayer = true;
        layer.drawings.push(primitive);
      } else (ownSeries ??= addPaneAnchor(0))?.attachPrimitive(primitive);
    }
    const { warnings } = layer;
    if (!count && !script.result.strategy) warnings.push('没有可绘制的输出');
    if (ignored.size) warnings.push(`未绘制 ${[...ignored].slice(0, 6).join('、')}${ignored.size > 6 ? ' 等' : ''}`);
    if (hasMainLayer) layer.legends.push({ pane: chart.panes()[0], script, readings: mainLabels });
    const pane = ownPane === undefined ? undefined : chart.panes()[ownPane];
    if (pane) {
      layer.pane = pane;
      pane.setStretchFactor(1.35);
      layer.legends.push({ pane, script, readings: subLabels });
    }
  }

  // Workers may finish in any order. Keep non-script series (e.g. comparisons)
  // in their slots and move existing overlays without rewriting their data.
  function orderOverlays() {
    if (priceOverlaySeries.length < 2) return;
    const overlays = new Set<ISeriesApi<SeriesType>>(priceOverlaySeries);
    const current = chart.panes()[0].getSeries();
    let index = 0;
    const ordered = current.map(series => overlays.has(series) ? priceOverlaySeries[index++] : series);
    if (ordered.every((series, i) => series === current[i])) return;
    ordered.forEach((series, i) => {
      if (series.seriesOrder() !== i) series.setSeriesOrder(i);
    });
  }

  // The price series only supports appending primitives. Keep the longest
  // prefix already in order, detaching removed or displaced primitives only.
  function syncDrawings(next: ISeriesPrimitive<Time>[]) {
    let retained = 0;
    for (const primitive of priceDrawings) {
      if (primitive === next[retained]) retained++;
      else price.detachPrimitive(primitive);
    }
    for (let i = retained; i < next.length; i++) price.attachPrimitive(next[i]);
    priceDrawings = next;
  }

  function render(scripts: VisibleScript[], { pendingIndicators = false } = {}) {
    renderedScripts = scripts;
    const scale = chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    const last = (dataset?.candles.length ?? 1) - 1;
    let projectionEnd = last;
    const notes = new Map<string, string[]>();
    const scriptLegends: ScriptPaneLegend[] = [];
    const drawings: ISeriesPrimitive<Time>[] = [];
    const barColors = new Map<number, string>();
    indicatorPaneLayout.beforeRender();
    scriptPanes.clear();
    priceOverlaySeries = [];

    // Worker results are immutable. Snapshot the small editable settings, not
    // the plots, because a style change can happen without a new calculation.
    const wanted = new Map(scripts.map(s => [s.id, {
      result: s.result, liveTime: s.livePoint?.time, settings: JSON.stringify([s.name, s.presetId, s.placement, s.plotStyles]),
    }]));
    for (const [id, layer] of scriptLayers) {
      const next = wanted.get(id);
      // Live ticks between batches only affect shapes and pane anchors
      // positioned against the presented candles, not ordinary Pine lines.
      if (!layersInvalid && next && layer.result === next.result && layer.settings === next.settings
        && (layer.liveTime === undefined || layer.liveTime === next.liveTime)
        && (!layer.candles || layer.candles === dataset?.candles)) continue;
      for (const series of layer.series) chart.removeSeries(series);
      scriptLayers.delete(id);
    }
    // A draw error must not leave a half-built layer eligible for reuse.
    layersInvalid = true;
    for (const script of scripts) {
      let layer = scriptLayers.get(script.id);
      if (!layer) {
        layer = {
          ...wanted.get(script.id)!, series: [], overlays: [], drawings: [],
          legends: [], warnings: [], barColors: new Map(), projectionEnd: 0,
        };
        scriptLayers.set(script.id, layer);
        buildLayer(script, layer);
      }
      priceOverlaySeries.push(...layer.overlays);
      drawings.push(...layer.drawings);
      if (layer.pane) scriptPanes.set(script.id, layer.pane);
      const point = script.livePoint;
      if (point) {
        const line = layer.legends.flatMap(legend => legend.readings).find(reading => reading.key === point.name);
        if (line) (line.series as NumericSeries).update({ time: point.time as UTCTimestamp, value: point.value, color: line.color });
        layer.liveTime = point.time;
      }
      for (const legend of layer.legends) scriptLegends.push(legend.script === script ? legend : { ...legend, script });
      notes.set(script.id, layer.warnings);
      for (const [time, color] of layer.barColors) barColors.set(time, color);
      projectionEnd = Math.max(projectionEnd, layer.projectionEnd);
    }
    orderOverlays();
    syncDrawings(drawings);
    layersInvalid = false;

    if (dataset && !sameBarColors(paintedBarColors, barColors)) {
      paintedBarColors = barColors;
      if (priceStyle === 'candles' || priceStyle === 'hollow-candles') paintRawCandles(dataset.candles);
      if (priceStyle === 'bars') ohlc.setData(dataset.candles.map((bar) => coloredBar(bar, barColors)));
      if (priceStyle === 'columns') setColumnData(dataset.candles);
      if (priceStyle === 'volume-candles') {
        volumeCandles.setBarColors(barColors);
        paintMarketPrice();
      }
    }
    const nextOffset = 3 + Math.min(500, Math.ceil(projectionEnd - last));
    const difference = nextOffset - rightOffset;
    if (difference) scale.applyOptions({ rightOffset: nextOffset });
    if (range) {
      const nearEnd = range.to >= last - 1 && range.to <= last + rightOffset + 2;
      const halfSpan = (range.to - range.from) / 2;
      const shift = nearEnd ? Math.max(-halfSpan, Math.min(halfSpan, difference)) : 0;
      scale.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
    }
    rightOffset = nextOffset;
    renderedLegends = scriptLegends;
    indicatorPaneLayout.setPanes(scriptPanes, pendingIndicators);
    showScriptLegends();
    return notes;
  }

  const stopAppearance = onAppearanceChange((palette) => {
    colors = palette;
    chart.applyOptions({ ...chartAppearance(colors), crosshair: crosshairDisplay() });
    applyPriceStyle();
    if (priceStyle === 'hollow-candles' && dataset) paintRawCandles(dataset.candles);
    if (priceStyle === 'columns' && dataset) setColumnData(dataset.candles);
    volumeCandles.refresh();
    paintMarketPrice();
    paintVolume();
    showMarketLegends();
    layersInvalid = true;
    render(renderedScripts);
    setStrategyTrades(renderedStrategy);
  });

  const stopLocale = onLocaleChange((locale) => {
    volumeLabel = volumeFormatter();
    chart.applyOptions({ localization: { locale } });
    priceAxis.updateReference();
    paintMarketPrice();
    showSessionDescription();
    showMarketLegends();
    showScriptLegends();
    setStrategyTrades(renderedStrategy);
    tradeFocus.refresh(undefined, fillLabels());
  });

  function anchorMarketCursor(bar: Candle) {
    const averaged = priceStyle === 'heikin-ashi' ? anchorBar(averagedBars, bar.time)?.bar : undefined;
    const value = averaged?.time === bar.time ? averaged.close : displayedPrice(bar);
    chart.setCrosshairPosition(value, bar.time, activePriceSeries());
  }

  function selectedPriceReading(bar: Candle) {
    if (!usesPriceSource(priceStyle) || display.priceSource === 'close') return;
    const value = displayedPrice(bar);
    return { label: chartPriceSourceLabel(display.priceSource, getLocale()),
      value: finite(value) ? value.toLocaleString(getLocale(), { maximumSignificantDigits: 10 }) : '—' };
  }

  return {
    chart, paneLegends, setData, updateCandle, setLiveQuote, setStrategyTrades, setPriceStyle, setTimeAxes, setDisplayPreferences,
    render(scripts: VisibleScript[], { pendingIndicators = false, confirmed }: { pendingIndicators?: boolean; confirmed?: Dataset } = {}) {
      liveIndicators.bind(pendingIndicators ? undefined : confirmed, scripts);
      return render(scripts, { pendingIndicators });
    },
    previewCandle: liveIndicators.update,
    canFocusBacktestTrade: (target: BacktestTradeTarget) => canFocusBacktestTrade(target, candleTimes),
    focusBacktestTrade(target: BacktestTradeTarget) {
      if (!canFocusBacktestTrade(target, candleTimes)) return false;
      indicatorPaneLayout.restoreFocus();
      return tradeFocus.show(target, candleTimes, fillLabels());
    },
    clearBacktestTradeFocus: tradeFocus.clear,
    setReplayPicking, priceSeries: price,
    setBarCloseCountdownBar(bar?: Candle) {
      const latest = dataset?.candles.at(-1);
      countdown?.setCandidate(dataset, !replayPicking && latest?.time === bar?.time ? bar : undefined);
    },
    subscribeHistoryEdge, preserveTimeViewport,
    navigate: navigation.run, refreshNavigation: navigation.refresh, cancelChartNavigation: navigation.cancel,
    setCompanyEventSymbol: (symbol?: string) => companyEvents?.setSymbol(symbol),
    dismissCompanyEvent: () => companyEvents?.dismiss(),
    agentPanes: { list: indicatorPaneLayout.list, focus: indicatorPaneLayout.toggleFocused,
      collapse: indicatorPaneLayout.toggleCollapsed, restore: indicatorPaneLayout.restoreFocus },
    restoreIndicatorPanePreferences(preferences: IndicatorPanePreferences) {
      indicatorPaneLayout.restore(preferences);
      showScriptLegends();
    },
    setPriceScale: priceAxis.setPriceScale,
    getPriceScale: priceAxis.getPriceScale,
    isPriceScaleModeAvailable: priceAxis.isPriceScaleModeAvailable,
    isPriceAutoScale: priceAxis.isPriceAutoScale,
    setPriceAutoScale: priceAxis.setPriceAutoScale,
    resetPriceScale: priceAxis.resetPriceScale,
    resetHistoryGesture: () => resetHistoryGesture?.(),
    anchorMarketCursor,
    tableColumns() {
      const columns = paneLegends.tableColumns();
      if (!usesPriceSource(priceStyle) || !['hl2', 'hlc3', 'ohlc4'].includes(display.priceSource)) return columns;
      return [{
        label: chartPriceSourceLabel(display.priceSource, getLocale()),
        read(time: number) {
          const bar = dataset && anchorBar(dataset.candles, time)?.bar;
          return bar?.time === time ? selectedPriceReading(bar)?.value : undefined;
        },
      }, ...columns];
    },
    tableSnapshot() {
      const averaged = priceStyle === 'heikin-ashi';
      const bars = averaged && dataset ? { ...dataset, candles: averagedBars } : dataset;
      return { dataset: bars, averaged };
    },
    focusTableBar(time: number) {
      if (!dataset || !candleTimes.has(time)) return false;
      const timestamp = time as UTCTimestamp;
      const index = scale.timeToIndex(timestamp, false);
      const sampleIndex = anchorBar(dataset.candles, timestamp)?.index;
      const bar = sampleIndex === undefined ? undefined : dataset.candles[sampleIndex];
      if (index === null || bar?.time !== timestamp) return false;
      indicatorPaneLayout.restoreFocus();
      resetHistoryGesture?.();
      const range = scale.getVisibleLogicalRange();
      if (!range || index < range.from || index > range.to) {
        const half = range ? Math.max(1, (range.to - range.from) / 2) : 30;
        scale.setVisibleLogicalRange({ from: index - half, to: index + half });
      }
      anchorMarketCursor(bar);
      paneLegends.setTime(timestamp);
      return true;
    },
    inspect(time?: number) {
      if (!dataset) return;
      const { interval } = dataset;
      const index = time === undefined ? dataset.candles.length - 1 : anchorBar(dataset.candles, time)?.index ?? -1;
      const candidate = dataset.candles[index];
      const candle = candidate && (time === undefined || candidate.time === time) ? candidate : undefined;
      const symbol = instrumentLabel && instrumentLabel !== dataset.name ? `${instrumentLabel} · ${dataset.name}`
        : dataset.demo ? t(dataset.name) : dataset.name;
      const timestamp = candle && (interval >= 86400 ? new Date(candle.time * 1000).toISOString().slice(0, 10)
        : clocks.map((clock) => chartTimeLabel(candle.time, clock, interval < 60)).join(' / '));
      const selectedReading = candle && selectedPriceReading(candle);
      return {
        identity: JSON.stringify([dataset.name, dataset.interval, dataset.marketTradeSessions, dataset.priceBasis, dataset.priceBasisSnapshot]),
        symbol, priceBasis: dataset.priceBasis,
        cadence: dataset.cadenceLabel && t(dataset.cadenceLabel), candle, timestamp, hasVolume: dataset.hasVolume, style: priceStyle,
        previousClose: candle ? dataset.candles[index - 1]?.close : undefined,
        readings: candle ? [
          ...(selectedReading ? [{ title: t('价格序列'), values: [selectedReading] }] : []),
          ...paneLegends.readingsAt(candle.time),
        ] : [],
      };
    },
    destroy() {
      liveIndicators.reset();
      tradeFocus.clear();
      baselineHeight.destroy();
      hlcArea.destroy();
      priceColumns.destroy();
      volumeCandles.destroy();
      countdown?.destroy();
      scale.unsubscribeVisibleLogicalRangeChange(updateLineMarkers);
      scale.unsubscribeSizeChange(updateLineMarkers);
      stopHistoryEdge?.();
      navigation.destroy();
      companyEvents?.destroy();
      stopAppearance();
      stopLocale();
      element.removeEventListener('keydown', paneControlKey);
      indicatorPaneLayout.destroy();
      priceAxis.destroy();
      paneLegends.destroy();
      chart.remove();
    },
    setInstrumentLabel(label?: string) {
      if (instrumentLabel === (label ?? '')) return;
      instrumentLabel = label ?? '';
      showMarketLegends();
    },
    setTradeMarkersVisible(visible: boolean) {
      if (tradeMarkersVisible === visible) return;
      tradeMarkersVisible = visible;
      setStrategyTrades(renderedStrategy);
    },
    priceAt(y: number) {
      const raw = price.coordinateToPrice(y);
      return finite(raw) ? raw : null;
    },
    showLatestBars(count: number) {
      const bars = dataset?.candles;
      if (!bars?.length) return;
      const first = scale.timeToIndex(bars[Math.max(0, bars.length - count)].time);
      const last = scale.timeToIndex(bars[bars.length - 1].time);
      // The time scale rounds the visible range outwards to whole bar indices.
      if (first !== null && last !== null) scale.setVisibleLogicalRange({ from: first + 0.25, to: last + 2 });
    },
    resetView() {
      navigation.cancel();
      priceAxis.resetPriceScale(false);
      const left = chart.priceScale('left', 0);
      if (left.options().visible) left.setAutoScale(true);
      chart.timeScale().fitContent();
    },
  };
}
