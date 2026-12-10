import {
  createChart, LineSeries, LineStyle, type IPaneApi, type ISeriesApi, type LineData, type Time, type UTCTimestamp,
  type AutoscaleInfo, type WhitespaceData,
} from 'lightweight-charts';
import { performanceReturn, type BacktestPerformance } from './backtest-performance';
import type { BacktestPeriod } from './backtest-periods';
import { createBacktestPeriodsView } from './backtest-periods-view';
import { createChartLegends, type PaneLegendSpec, type PaneLegendValue } from './chart-legends';
import type { Dataset } from './data';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import { chartAppearance, chartPalette, onAppearanceChange } from './theme';
import './backtest-performance-view.css';
import './backtest-periods-view.css';

type PerformanceOptions = { interval: number; currency?: string; dataset?: Dataset };
type DisplayUnit = 'amount' | 'return';

const copy = {
  chart: ['策略绩效图', 'Strategy performance chart'],
  units: ['单位', 'Units'],
  amount: ['金额', 'Amount'],
  percent: ['收益率', 'Return (%)'],
  equity: ['账户净值', 'Account equity'],
  returns: ['累计收益率', 'Cumulative return'],
  strategy: ['策略', 'Strategy'],
  strategyDetail: ['策略净值计入持仓浮动盈亏。', 'Strategy equity includes unrealized profit and loss.'],
  benchmark: ['买入持有', 'Buy and hold'],
  benchmarkUnavailable: ['此样本暂无买入持有基准。', 'Buy-and-hold benchmark unavailable for this sample.'],
  drawdown: ['收盘净值回撤', 'Closing equity drawdown'],
  drawdownValue: ['回撤', 'Drawdown'],
  drawdownUnavailable: ['此样本暂无收盘净值回撤。', 'Closing equity drawdown unavailable for this sample.'],
  method: ['计算口径', 'Calculation details'],
  benchmarkMethod: [
    '买入持有以样本首根已确认 K 线的收盘价建仓，沿用样本价格口径。基准按价格变化估值，交易费用、额外现金分红和汇率调整均设为零。',
    'Buy and hold starts at the first confirmed close and uses the sample’s price basis. This price-only benchmark excludes FX conversion, trading costs, and additional cash dividends.',
  ],
  drawdownMethod: [
    '收盘净值回撤按每根 K 线收盘净值相对累计净值高点的百分比计算，初始资金作为起始高点。',
    'Closing equity drawdown measures each closing equity’s percentage decline from its high-water mark, starting at initial capital.',
  ],
} as const;

function label(key: keyof typeof copy) {
  return translateLabel(copy[key]);
}

function pointData(points: BacktestPerformance['equity'], capital?: number): (LineData<Time> | WhitespaceData<Time>)[] {
  return points.map(({ time, value }) => {
    const stamp = time as UTCTimestamp;
    const result = capital === undefined ? value : performanceReturn(value, capital);
    return result === undefined ? { time: stamp } : { time: stamp, value: result };
  });
}

function hasCapital(value?: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function createBacktestPerformanceView(host: HTMLElement, options: { showDrawdown?: boolean } = {}) {
  host.classList.add('backtest-performance');
  host.setAttribute('role', 'group');
  host.dataset.i18nIgnore = '';
  host.hidden = true;
  host.innerHTML = `<div class="backtest-performance-controls">
    <label><span data-performance-label="units"></span><select data-performance-unit>
      <option value="amount" data-performance-label="amount"></option>
      <option value="return" data-performance-label="percent"></option>
    </select></label>
    <button class="button subtle" type="button" data-performance-benchmark data-performance-label="benchmark"></button>
    <button class="button subtle" type="button" data-performance-drawdown data-performance-label="drawdownValue"></button>
  </div>
  <div class="backtest-performance-plot" role="group"></div>
  <details class="backtest-performance-method">
    <summary data-performance-label="method"></summary>
    <p data-performance-label="benchmarkMethod"></p>
    <p data-performance-label="drawdownMethod"></p>
  </details><div data-backtest-periods-host></div>`;
  const unitControl = host.querySelector<HTMLSelectElement>('[data-performance-unit]')!;
  const percentOption = unitControl.querySelector<HTMLOptionElement>('[value="return"]')!;
  const benchmarkControl = host.querySelector<HTMLButtonElement>('[data-performance-benchmark]')!;
  const drawdownControl = host.querySelector<HTMLButtonElement>('[data-performance-drawdown]')!;
  const plot = host.querySelector<HTMLElement>('.backtest-performance-plot')!;
  const methods = host.querySelector('details')!;
  const benchmarkMethod = methods.querySelector<HTMLElement>('[data-performance-label="benchmarkMethod"]')!;
  const drawdownMethod = methods.querySelector<HTMLElement>('[data-performance-label="drawdownMethod"]')!;
  const periods = createBacktestPeriodsView(host.querySelector<HTMLElement>('[data-backtest-periods-host]')!, {
    locale: getLocale, navigate: focusPeriod,
  });

  let model: BacktestPerformance | undefined;
  let chartOptions: PerformanceOptions | undefined;
  let displayUnit: DisplayUnit = 'amount';
  let showBenchmark = true;
  let showDrawdown = options.showDrawdown ?? false;
  let destroyed = false;
  let chart: ReturnType<typeof createChart> | undefined;
  let legends: ReturnType<typeof createChartLegends> | undefined;
  let strategy: ISeriesApi<'Line'> | undefined;
  let benchmark: ISeriesApi<'Line'> | undefined;
  let drawdown: { pane: IPaneApi<Time>; series: ISeriesApi<'Line'> } | undefined;
  let amountFormat = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
  let percentFormat = new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2 });
  const formatAmount = (value: number) => [amountFormat.format(value), chartOptions?.currency].filter(Boolean).join(' ');
  const formatPercent = (value: number) => percentFormat.format(value / 100);
  const formatAxisAmount = (value: number) => amountFormat.format(value);

  function syncControls() {
    const validCapital = hasCapital(model?.initialCapital);
    const availableBenchmark = Boolean(model?.benchmark.length);
    const availableDrawdown = Boolean(model?.drawdown.length);
    percentOption.disabled = !validCapital;
    unitControl.disabled = !validCapital;
    unitControl.value = validCapital ? displayUnit : 'amount';
    benchmarkControl.disabled = !availableBenchmark;
    benchmarkControl.setAttribute('aria-pressed', String(availableBenchmark && showBenchmark));
    benchmarkControl.title = label(availableBenchmark ? 'benchmark' : 'benchmarkUnavailable');
    drawdownControl.disabled = !availableDrawdown;
    drawdownControl.setAttribute('aria-pressed', String(availableDrawdown && showDrawdown));
    drawdownControl.title = label(availableDrawdown ? 'drawdown' : 'drawdownUnavailable');
    plot.dataset.showDrawdown = String(availableDrawdown && showDrawdown);
    methods.hidden = !availableBenchmark && !availableDrawdown;
    benchmarkMethod.hidden = !availableBenchmark;
    drawdownMethod.hidden = !availableDrawdown;
    plot.setAttribute('aria-label', label(unitControl.value === 'return' ? 'returns' : 'equity'));
  }

  function syncLegends() {
    if (!chart || !legends || !strategy || !model?.equity.length) return;
    const percent = unitControl.value === 'return';
    const format = percent ? formatPercent : formatAmount;
    const values: PaneLegendValue[] = [{
      label: label('strategy'), series: strategy, color: strategy.options().color, format,
    }];
    if (benchmark && showBenchmark) values.push({
      label: label('benchmark'), series: benchmark, color: benchmark.options().color, format,
    });
    const specs: PaneLegendSpec[] = [{
      pane: chart.panes()[0], title: label(percent ? 'returns' : 'equity'), detail: label('strategyDetail'), values,
    }];
    if (drawdown) {
      const { pane, series } = drawdown;
      specs.push({ pane, title: label('drawdown'), values: [{
        label: label('drawdownValue'), series, color: series.options().color, format: formatPercent,
      }] });
    }
    legends.set('performance', specs);
  }

  function removeDrawdown() {
    if (!drawdown || !chart) return;
    chart.removePane(drawdown.pane.paneIndex());
    drawdown = undefined;
  }

  function initializeChart() {
    if (chart) return;
    const colors = chartPalette();
    const appearance = chartAppearance(colors);
    chart = createChart(plot, { ...appearance, autoSize: true, localization: { locale: getLocale() },
      layout: { ...appearance.layout, fontSize: 10, attributionLogo: false },
      rightPriceScale: { ...appearance.rightPriceScale, scaleMargins: { top: 0.22, bottom: 0.12 } },
    });
    strategy = chart.addSeries(LineSeries, { color: colors.line, lineWidth: 2, priceLineVisible: false });
    legends = createChartLegends(plot, chart);
  }

  function paint(fit = false) {
    if (destroyed) return;
    host.hidden = !model?.equity.length;
    syncControls();
    if (!model?.equity.length) {
      strategy?.setData([]);
      benchmark?.setData([]);
      removeDrawdown();
      legends?.clear('performance');
      return;
    }
    initializeChart();
    if (!chart || !strategy) return;
    const colors = chartPalette();
    const capital = unitControl.value === 'return' ? model.initialCapital : undefined;
    const priceFormat = { type: 'custom', minMove: .01, formatter: capital === undefined ? formatAxisAmount : formatPercent } as const;
    const interval = chartOptions?.interval ?? 86_400;
    const scale = chart.timeScale();
    const visible = fit ? null : scale.getVisibleLogicalRange();
    scale.applyOptions({ timeVisible: interval < 86_400, secondsVisible: interval < 60 });
    strategy.applyOptions({ priceFormat });
    strategy.setData(pointData(model.equity, capital));

    if (model.benchmark.length) {
      benchmark ??= chart.addSeries(LineSeries, {
        color: colors.text, lineWidth: 2, lineStyle: LineStyle.Dashed, priceLineVisible: false,
      });
      benchmark.applyOptions({ priceFormat, visible: showBenchmark });
      benchmark.setData(pointData(model.benchmark, capital));
    } else if (benchmark) {
      chart.removeSeries(benchmark);
      benchmark = undefined;
    }

    if (showDrawdown && model.drawdown.length) {
      if (!drawdown) {
        const pane = chart.addPane(false);
        pane.setStretchFactor(0.6);
        drawdown = { pane, series: chart.addSeries(LineSeries, {
          color: colors.falling, lineWidth: 2, priceLineVisible: false,
          priceFormat: { type: 'custom', minMove: .01, formatter: formatPercent },
          autoscaleInfoProvider(original: () => AutoscaleInfo | null) {
            const range = original();
            return range?.priceRange ? { ...range, priceRange: { ...range.priceRange, maxValue: Math.max(0, range.priceRange.maxValue) } } : range;
          },
        }, pane.paneIndex()) };
      }
      drawdown.series.setData(pointData(model.drawdown));
    } else removeDrawdown();

    syncLegends();
    if (fit || !visible) scale.fitContent();
    else if (visible.from !== visible.to) scale.setVisibleLogicalRange(visible);
  }

  function focusPeriod({ from, through }: BacktestPeriod) {
    if (!chart || !model?.equity.length) return false;
    let first: number | undefined;
    let last: number | undefined;
    for (const { time } of model.equity) {
      if (time < from) continue;
      if (time > through) break;
      first ??= time;
      last = time;
    }
    if (first === undefined || last === undefined) return false;
    const scale = chart.timeScale();
    const start = scale.timeToIndex(first as UTCTimestamp, false);
    const end = scale.timeToIndex(last as UTCTimestamp, false);
    if (start === null || end === null) return false;
    const padding = start === end ? 1 : 0.65;
    scale.setVisibleLogicalRange({ from: start - padding, to: end + padding });
    plot.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function localize() {
    for (const node of host.querySelectorAll<HTMLElement>('[data-performance-label]')) {
      node.textContent = label(node.dataset.performanceLabel as keyof typeof copy);
    }
    host.setAttribute('aria-label', label('chart'));
    amountFormat = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
    percentFormat = new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2 });
    chart?.applyOptions({ localization: { locale: getLocale() } });
    syncControls();
    syncLegends();
    periods.refresh();
  }

  unitControl.addEventListener('change', () => {
    displayUnit = unitControl.value === 'return' ? 'return' : 'amount';
    paint();
  });
  benchmarkControl.addEventListener('click', () => {
    if (!model?.benchmark.length) return;
    showBenchmark = !showBenchmark;
    benchmark?.applyOptions({ visible: showBenchmark });
    syncControls();
    syncLegends();
  });
  drawdownControl.addEventListener('click', () => {
    if (!model?.drawdown.length) return;
    showDrawdown = !showDrawdown;
    paint();
  });
  const stopAppearance = onAppearanceChange((colors) => {
    chart?.applyOptions(chartAppearance(colors));
    strategy?.applyOptions({ color: colors.line });
    benchmark?.applyOptions({ color: colors.text });
    drawdown?.series.applyOptions({ color: colors.falling });
    syncLegends();
  });
  const stopLocale = onLocaleChange(localize);
  localize();

  return {
    set(performance?: BacktestPerformance, options?: PerformanceOptions) {
      if (destroyed || (performance === model && options?.interval === chartOptions?.interval
        && options?.currency === chartOptions?.currency && options?.dataset === chartOptions?.dataset)) return;
      const prior = model?.equity;
      const next = performance?.equity;
      const fit = !prior?.length || !next?.length || prior[0].time !== next[0].time || prior.at(-1)?.time !== next.at(-1)?.time;
      model = performance;
      chartOptions = options;
      paint(fit);
      periods.set(options?.dataset, performance);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopAppearance();
      stopLocale();
      legends?.destroy();
      chart?.remove();
      host.hidden = true;
      host.replaceChildren();
    },
  };
}
