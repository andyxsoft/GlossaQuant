import { renderBacktestAudit } from './backtest-audit-view';
import { CandlestickSeries, createChart, type ISeriesApi } from 'lightweight-charts';
import type { BacktestCsvProvenance } from './backtest-csv';
import { supertrendBacktestLabels } from './backtest-preset-labels';
import { createBacktestReportReplay, riskEventLabel } from './backtest-report-replay';
import { backtestBenchmarkMetrics, buildBacktestPerformance, type BacktestPerformance } from './backtest-performance';
import { createBacktestPerformanceView } from './backtest-performance-view';
import { canFocusBacktestTrade, createBacktestTradeFocus, type BacktestTradeTarget } from './backtest-trade-focus';
import { createBacktestTradeTable } from './backtest-trade-table';
import type { Candle } from './data';
import type { BacktestRiskEvent } from './pine';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import { stockPriceBasisLabel, stockSourceLabel } from './stock-history';
import type { StoredRun } from './research-workspace';
import { chartAppearance, chartPalette, onAppearanceChange } from './theme';
import './backtest-trade-table.css';
import './backtest-workspace-report.css';

type Archive = StoredRun & { csv?: BacktestCsvProvenance; source?: string; period?: string; time_basis?: string;
  csv_dataset_id?: string; warnings?: string[]; trade_properties?: Record<string, string | number>; rerun_of?: string };

const copy = {
  report: ['回测报告', 'Backtest report'], empty: ['运行策略或从历史打开报告。', 'Run a strategy or open a saved backtest.'],
  performance: ['绩效', 'Performance'], trades: ['成交与价格', 'Trades and prices'], details: ['运行详情', 'Run details'],
  replay: ['从头回放', 'Replay from start'], risks: ['风险事件', 'Risk events'],
  marginLong: ['多头保证金', 'Long margin'], marginShort: ['空头保证金', 'Short margin'],
  stopLoss: ['持仓止损', 'Position stop loss'], takeProfit: ['持仓止盈', 'Position take profit'],
  haltDrawdown: ['收盘净值回撤停机', 'Closing drawdown halt'], marginWarning: ['距强平价预警', 'Liquidation distance warning'],
  frozen: ['冻结行情', 'Frozen price data'], fit: ['显示全部', 'Fit all'], time: ['时间', 'Time'],
  open: ['开盘', 'Open'], high: ['最高', 'High'], low: ['最低', 'Low'], close: ['收盘', 'Close'],
  entry: ['入场', 'Entry'], exit: ['出场', 'Exit'], range: ['交易区间', 'Trade range'],
  initial: ['初始资金', 'Initial capital'], final: ['期末净值', 'Final equity'], returns: ['总收益率', 'Total return'],
  profit: ['已实现净盈亏', 'Realized net P&L'], float: ['持仓净盈亏', 'Open net P&L'], drawdown: ['引擎最大回撤', 'Engine max drawdown'],
  intrabar: ['柱内最大回撤', 'Max intrabar drawdown'], closeDrawdown: ['收盘净值最大回撤', 'Max closing equity drawdown'],
  win: ['平仓胜率', 'Win rate'], fees: ['模拟手续费合计', 'Total simulated commission'],
  closed: ['平仓', 'Closed'], positions: ['持仓', 'Open'],
  timeBasis: ['文件时间口径', 'File timestamp convention'], symbol: ['标的', 'Symbol'], period: ['周期', 'Interval'],
  file: ['来源文件', 'Source file'], source: ['行情来源', 'Data source'], zone: ['无偏移时间的时区', 'Time zone for timestamps without an offset'],
  adjustment: ['复权口径', 'Price adjustment'], snapshot: ['行情快照', 'Snapshot'], run: ['运行 ID', 'Run ID'],
  original: ['复跑来源', 'Original run'], excluded: ['排除未收盘', 'Unclosed excluded'], bars: ['K 线数', 'Bar count'],
  sample: ['样本范围', 'Sample range'], scored: ['实际计分范围', 'Actual scoring window'],
  warmup: ['实际预热范围', 'Actual warm-up window'], training: ['声明的训练范围（不含终点）', 'Declared training window (exclusive end)'],
  fingerprint: ['文件 SHA-256', 'File SHA-256'],
  dataset: ['CSV 数据集', 'CSV dataset'], engine: ['回测引擎', 'Engine'], draft: ['草稿修订', 'Draft revision'],
  settings: ['生效设置', 'Effective settings'], commission: ['手续费', 'Commission'],
  onClose: ['允许收盘成交', 'Fills may occur at close'], nextBar: ['市价单从下一根 K 线起成交', 'Market orders fill from the next bar'],
  recalculate: ['成交后重算', 'Recalculate after fill'], tickSize: ['最小变动价位', 'Tick size'],
  slippage: ['滑点', 'Slippage'], quantity: ['默认下单规模', 'Default order size'], order: ['单', 'order'],
  unit: ['单位', 'unit'], equityPortion: ['净值', 'equity'], overrides: ['本次覆盖', 'This run’s overrides'],
  booking: ['撮合', 'Execution'], parameters: ['策略参数', 'Strategy inputs'],
  preview: ['图表预览', 'Chart preview'],
  imported: ['本地 CSV', 'Local CSV'], cache: ['长桥本地缓存', 'Longbridge cache'], current: ['图表样本', 'Chart sample'],
  simulated: ['演示行情', 'Demo data'], tradingDate: ['交易日期', 'Trading date'], openTime: ['开盘时间', 'Bar-open time'],
  closeTime: ['收盘时间', 'Bar-close time'], raw: ['未复权', 'Unadjusted'], forward: ['前复权', 'Forward adjusted'],
  backward: ['后复权', 'Backward adjusted'], unknown: ['未知', 'Unknown'], warnings: ['报告提示', 'Report notes'],
} as const;

const label = (key: keyof typeof copy) => translateLabel(copy[key]);
type Panel = 'performance' | 'trades' | 'replay' | 'details';
type Metric = { title: string; value: string; tone?: number };
type Line = [label: string, value?: string];

function rowList(list: HTMLDListElement, pairs: Line[]) {
  list.replaceChildren(...pairs.flatMap(([title, value]) => {
    if (!value) return [];
    const titleNode = document.createElement('dt');
    const valueNode = document.createElement('dd');
    titleNode.textContent = title;
    valueNode.textContent = value;
    return [titleNode, valueNode];
  }));
}

function writeMetrics(list: HTMLDListElement, values: Metric[]) {
  list.replaceChildren(...values.map(({ title, value, tone }) => {
    const metric = document.createElement('div');
    const name = document.createElement('dt');
    const number = document.createElement('dd');
    name.textContent = title;
    number.textContent = value;
    if (tone) number.dataset.tone = tone > 0 ? 'positive' : 'negative';
    metric.append(name, number);
    return metric;
  }));
}

function time(time: number, interval: number) {
  return new Date(time * 1000).toISOString().slice(0, interval >= 86400 ? 10 : interval < 60 ? 19 : 16).replace('T', ' ');
}

function candlePrecision(tick: number | undefined, candles: readonly Candle[]) {
  if (tick && Number.isFinite(tick) && tick > 0) {
    const [coefficient, exponent] = tick.toExponential().split('e');
    const fraction = coefficient.split('.')[1]?.length ?? 0;
    return Math.min(14, Math.max(0, fraction - Number(exponent)));
  }
  return candles.some(({ close }) => Math.abs(close) > 0 && Math.abs(close) < 0.1) ? 6 : 3;
}

export function createBacktestWorkspaceReport(host: HTMLElement) {
  host.classList.add('backtest-workspace-result');
  host.dataset.i18nIgnore = '';
  host.innerHTML = `<p class="backtest-workspace-empty" data-bwr-empty data-bwr-label="empty"></p>
    <div data-bwr-run hidden>
      <header class="backtest-workspace-run-title"><h2 data-bwr-title></h2><p class="meta" data-bwr-subtitle></p></header>
      <dl class="backtest-workspace-metrics" data-bwr-metrics></dl>
      <div data-bwr-audit></div>
      <nav class="backtest-workspace-report-nav" aria-label="Backtest report">
        <button class="button" type="button" data-bwr-tab="performance" data-bwr-label="performance"></button>
        <button class="button" type="button" data-bwr-tab="trades" data-bwr-label="trades"></button>
        <button class="button" type="button" data-bwr-tab="replay" data-bwr-label="replay"></button>
        <button class="button" type="button" data-bwr-tab="details" data-bwr-label="details"></button>
      </nav>
      <section data-bwr-panel="performance"><div data-bwr-equity></div></section>
      <section data-bwr-panel="trades" hidden>
        <div class="backtest-workspace-price-head"><h3 data-bwr-label="frozen"></h3>
          <button class="button subtle" type="button" data-bwr-fit data-bwr-label="fit"></button></div>
        <p class="meta" data-bwr-selected role="status"></p>
        <div class="backtest-workspace-price-plot" data-bwr-price role="group"></div>
        <p class="meta" data-bwr-price-values></p>
        <div class="backtest-workspace-trade-list" data-bwr-trades></div>
      </section>
      <section data-bwr-panel="replay" hidden></section>
      <section data-bwr-panel="details" hidden>
        <dl class="backtest-workspace-report-details" data-bwr-data></dl>
        <h3 data-bwr-label="settings"></h3>
        <dl class="backtest-workspace-report-details" data-bwr-settings></dl>
        <section data-bwr-risk-section hidden><h3 data-bwr-label="risks"></h3><dl class="backtest-workspace-report-details" data-bwr-risks></dl></section>
        <section data-bwr-input-section hidden><h3 data-bwr-label="parameters"></h3><dl class="backtest-workspace-report-details" data-bwr-inputs></dl></section>
        <aside class="backtest-workspace-report-notes" data-bwr-notes hidden><h3 data-bwr-label="warnings"></h3><ul></ul></aside>
      </section>
    </div>`;

  const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const panes = [...host.querySelectorAll<HTMLElement>('[data-bwr-panel]')];
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('[data-bwr-tab]')];
  const pricePlot = find<HTMLElement>('[data-bwr-price]');
  const priceValues = find<HTMLElement>('[data-bwr-price-values]');
  const selected = find<HTMLElement>('[data-bwr-selected]');
  const warnings = find<HTMLElement>('[data-bwr-notes]');
  const equity = createBacktestPerformanceView(find('[data-bwr-equity]'), { showDrawdown: true });
  const replay = createBacktestReportReplay(find('[data-bwr-panel="replay"]'));
  let tab: Panel = 'performance';
  let active: Archive | undefined;
  let performance: BacktestPerformance | undefined;
  let frozenBars = new Set<number>();
  let candlesByTime = new Map<number, Candle>();
  let priceChart: ReturnType<typeof createChart> | undefined;
  let priceSeries: ISeriesApi<'Candlestick'> | undefined;
  let focus: ReturnType<typeof createBacktestTradeFocus> | undefined;
  let mountedRun: string | undefined;
  let tradeTarget: BacktestTradeTarget | undefined;

  function showSelection() {
    showPriceValues(tradeTarget?.from);
    if (!active || !tradeTarget) { selected.textContent = ''; return; }
    const { kind, tradeNumber, from, through } = tradeTarget;
    const interval = active.dataset.interval;
    const range = from === through ? time(from, interval) : `${time(from, interval)} – ${time(through, interval)}`;
    selected.textContent = `#${tradeNumber} · ${label(kind)} · ${range} UTC`;
  }

  function showPriceValues(stamp?: number) {
    const candle = stamp === undefined ? undefined : candlesByTime.get(stamp);
    if (!active || !candle) { priceValues.textContent = ''; return; }
    const number = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 });
    priceValues.textContent = [time(candle.time, active.dataset.interval), ...(['open', 'high', 'low', 'close'] as const)
      .map((key) => `${label(key)} ${number.format(candle[key])}`)].join(' · ');
  }

  function priceColors() {
    const { rising, falling } = chartPalette();
    return { upColor: rising, downColor: falling, borderVisible: false, wickUpColor: rising, wickDownColor: falling };
  }

  function paintPrice() {
    if (!active || tab !== 'trades') return;
    if (!priceChart) {
      priceChart = createChart(pricePlot, { ...chartAppearance(chartPalette()), autoSize: true });
      priceSeries = priceChart.addSeries(CandlestickSeries, { ...priceColors(), lastValueVisible: false, priceLineVisible: false });
      focus = createBacktestTradeFocus(priceChart, () => priceSeries, () => {
        const color = chartPalette();
        return { entry: color.rising, exit: color.falling, line: color.line, background: color.background };
      });
      priceChart.subscribeCrosshairMove((event) => {
        showPriceValues(event.point && typeof event.time === 'number' ? event.time : tradeTarget?.from);
      });
    }
    if (mountedRun === active.id) return;
    mountedRun = active.id;
    const { candles, interval } = active.dataset;
    const tick = active.result.strategy.tickSize ?? active.csv?.tick_size;
    const precision = candlePrecision(tick, candles);
    priceSeries!.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });
    priceSeries!.setData(candles.map(({ time, open, high, low, close }: Candle) => ({ time, open, high, low, close })));
    priceChart.timeScale().applyOptions({ timeVisible: interval < 86400, secondsVisible: interval < 60, lockVisibleTimeRangeOnResize: true });
    priceChart.timeScale().fitContent();
  }

  function choosePane(next: Panel) {
    tab = next;
    for (const node of panes) node.hidden = node.dataset.bwrPanel !== tab;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.bwrTab === tab));
    find('[data-bwr-metrics]').hidden = find('[data-bwr-audit]').hidden = next === 'replay';
    replay.show(tab === 'replay');
    paintPrice();
  }

  function clearTrade() {
    tradeTarget = undefined;
    focus?.clear();
    showSelection();
  }

  const trades = createBacktestTradeTable(find('[data-bwr-trades]'), {
    canNavigate: (target) => canFocusBacktestTrade(target, frozenBars),
    navigate: (target) => {
      choosePane('trades');
      if (!focus?.show(target, frozenBars, { entry: label('entry'), exit: label('exit') })) return false;
      tradeTarget = target;
      showSelection();
      pricePlot.scrollIntoView({ block: 'nearest' });
      return true;
    },
    clear: clearTrade,
  });

  function paintText() {
    if (!active) return;
    const run = active;
    const { dataset, csv } = run;
    const strategy = run.result.strategy;
    const amount = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
    const number = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 });
    const percent = new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2 });
    const m = (value: number) => [amount.format(value), strategy.currency].filter(Boolean).join(' ');
    const pct = (value: number) => percent.format(value / 100);
    const stock = dataset.stockData;
    const source = run.id.startsWith('preview:') ? label('preview') : stock ? stockSourceLabel(stock.source)
      : label(csv ? 'imported' : run.source === 'cache' ? 'cache' : dataset.demo ? 'simulated' : 'current');
    const range = dataset.candles.length ? `${time(dataset.candles[0].time, dataset.interval)} – ${time(dataset.candles.at(-1)!.time, dataset.interval)} UTC` : '—';
    const { scoring, warmup, requested } = run.evaluation ?? {};
    const window = (scope: { from: number; through: number; bars: number }) =>
      `${time(scope.from, dataset.interval)} – ${time(scope.through, dataset.interval)} UTC · ${label('bars')} ${amount.format(scope.bars)}`;
    const scored = scoring && window(scoring);
    const preset = run.draft_id ? undefined : supertrendBacktestLabels(run.name, run.pine_source);
    find('[data-bwr-title]').textContent = preset?.name ?? (run.id.startsWith('preview:') && run.pine_source ? t(run.name) : run.name);
    find('[data-bwr-subtitle]').textContent = [dataset.name, run.period ?? (dataset.cadenceLabel && t(dataset.cadenceLabel)), source,
      scored ? `${label('scored')} · ${scored}` : range].filter(Boolean).join(' · ');
    if (performance) renderBacktestAudit(find('[data-bwr-audit]'), strategy, performance, dataset.interval, getLocale(), translateLabel);
    const riskPercent = (value: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 5 }).format(value) + '%';
    const metrics: Metric[] = [
      { title: label('initial'), value: m(strategy.initialCapital) }, { title: label('final'), value: m(strategy.finalEquity) },
      { title: label('returns'), value: performance?.strategyReturn === undefined ? '—' : pct(performance.strategyReturn), tone: performance?.strategyReturn },
      { title: label('profit'), value: m(strategy.netProfit), tone: strategy.netProfit },
      { title: label('float'), value: m(strategy.openProfit), tone: strategy.openProfit },
      { title: label(strategy.pineVersion || strategy.marginLong !== undefined ? 'intrabar' : 'drawdown'),
        value: riskPercent(Math.abs(strategy.maxDrawdownPercent)) },
      { title: label('closeDrawdown'), value: performance?.maxCloseDrawdown === undefined ? '—' : riskPercent(performance.maxCloseDrawdown) },
      { title: label('win'), value: strategy.closedTrades.length ? percent.format(strategy.wins / strategy.closedTrades.length) : '—' },
      { title: label('fees'), value: m([...strategy.closedTrades, ...strategy.openTrades].reduce((sum, trade) => sum + (trade.commission ?? 0), 0)) },
      ...backtestBenchmarkMetrics(performance).map(({ label: key, value, unit }) => ({ title: t(key),
        value: unit === 'percent' ? pct(value) : t('{value} 个百分点', { value: amount.format(value) }), tone: value })),
    ];
    writeMetrics(find('[data-bwr-metrics]'), metrics);

    const basis = csv?.time_basis === 'bar_open' ? 'openTime' : csv?.time_basis === 'bar_close' ? 'closeTime' : 'tradingDate';
    const adjustment = csv?.price_basis === 'unadjusted' ? 'raw' : csv?.price_basis === 'forward' ? 'forward'
      : csv?.price_basis === 'backward' ? 'backward' : 'unknown';
    rowList(find('[data-bwr-data]'), [
      [label('source'), source], [label('symbol'), stock ? `${dataset.name} · ${stock.ticker} · ${stock.currency}` : dataset.name], [label('period'), run.period ?? dataset.cadenceLabel],
      [label('sample'), range], [label('bars'), amount.format(dataset.candles.length)],
      [label('scored'), scored], [label('warmup'), warmup && window(warmup)],
      [label('training'), requested?.training_from && `${requested.training_from} → ${requested.training_to}`],
      [label('file'), csv?.file_name], [t('文件声明来源'), csv?.data_source], [label('timeBasis'), csv && label(basis)], [label('zone'), csv?.time_zone],
      [label('adjustment'), stock ? stockPriceBasisLabel(stock.priceBasis) : csv?.price_basis === 'split_adjusted' ? t('拆股调整') : csv ? label(adjustment) : dataset.priceBasis === 'forward' ? label('forward') : undefined],
      [label('excluded'), csv && amount.format(csv.excluded_rows)], [label('fingerprint'), csv?.sha256],
      [label('dataset'), stock?.batchId ?? run.csv_dataset_id], [label('snapshot'), run.snapshot_id], [label('run'), run.id], [label('original'), run.rerun_of],
      [label('engine'), run.engine], [label('draft'), run.draft_revision === undefined ? undefined : `${run.draft_revision} · ${run.draft_id ?? ''}`],
    ]);

    const unit = strategy.commissionType === 'percent' ? '%' : ` ${strategy.currency}/${label(strategy.commissionType === 'cash_per_order' ? 'order' : 'unit')}`;
    const storedProperties = run.trade_properties;
    const python = run.strategy_kind === 'python' || /ML4T/i.test(run.engine);
    const risk = python ? run.parameters : storedProperties;
    const size = strategy.defaultQtyValue ?? storedProperties?.default_qty_value
      ?? (python ? run.parameters?.quantity : undefined);
    const sizeType = strategy.defaultQtyType ?? storedProperties?.default_qty_type ?? (python ? run.parameters?.quantity_type : undefined);
    const sizeUnit = sizeType === 'percent_of_equity' ? `% ${label('equityPortion')}` : ` ${sizeType === 'cash' ? strategy.currency : label('unit')}`;
    const overrideLabels: Record<string, keyof typeof copy> = {
      initial_capital: 'initial', default_qty_type: 'quantity', default_qty_value: 'quantity',
      commission_type: 'commission', commission_value: 'commission', slippage: 'slippage',
      margin_long: 'marginLong', margin_short: 'marginShort', stop_loss_pct: 'stopLoss',
      take_profit_pct: 'takeProfit', max_drawdown_pct: 'haltDrawdown', margin_warning_pct: 'marginWarning',
    };
    const savedPercent = (value: unknown) => typeof value === 'number' ? pct(value) : undefined;
    rowList(find('[data-bwr-settings]'), [
      [label('initial'), m(strategy.initialCapital)], [label('quantity'), typeof size === 'number' ? `${number.format(size)}${sizeUnit}` : undefined],
      [label('commission'), `${number.format(strategy.commissionValue)}${unit}`], [label('slippage'), `${strategy.slippage} tick`],
      [label('tickSize'), strategy.tickSize === undefined ? undefined : number.format(strategy.tickSize)],
      [label('booking'), [label(strategy.processOrdersOnClose ? 'onClose' : 'nextBar'), strategy.calcOnOrderFills ? label('recalculate') : ''].filter(Boolean).join(' · ')],
      [label('overrides'), storedProperties && [...new Set(Object.keys(storedProperties).map((key) => overrideLabels[key] ? label(overrideLabels[key]) : key))].join(' · ')],
      [label('positions'), amount.format(strategy.openTrades.length)], [label('closed'), amount.format(strategy.closedTrades.length)],
      [label('marginLong'), savedPercent(strategy.marginLong)], [label('marginShort'), savedPercent(strategy.marginShort)],
      [label('stopLoss'), savedPercent(risk?.stop_loss_pct)], [label('takeProfit'), savedPercent(risk?.take_profit_pct)],
      [label('haltDrawdown'), savedPercent(risk?.max_drawdown_pct)],
      [label('marginWarning'), savedPercent(storedProperties?.margin_warning_pct ?? (!python && strategy.riskEvents ? 10 : undefined))],
    ]);

    const riskGroups = new Map<BacktestRiskEvent['kind'], { count: number; first: number }>();
    for (const event of strategy.riskEvents ?? []) {
      const group = riskGroups.get(event.kind);
      if (group) group.count++;
      else riskGroups.set(event.kind, { count: 1, first: event.time });
    }
    find('[data-bwr-risk-section]').hidden = !riskGroups.size;
    rowList(find('[data-bwr-risks]'), [...riskGroups].map(([kind, { count, first }]) => [
      riskEventLabel(kind), `${amount.format(count)} · ${time(first, dataset.interval)} UTC`,
    ]));

    const params: Line[] = python ? [
      [t('策略模板'), t(run.parameters?.template === 'ema-cross' ? 'EMA 双均线交叉' : 'SMA 双均线交叉')],
      [t('快线周期'), typeof run.parameters?.fast === 'number' ? number.format(run.parameters.fast) : undefined],
      [t('慢线周期'), typeof run.parameters?.slow === 'number' ? number.format(run.parameters.slow) : undefined],
    ] : run.result.inputs?.length ? run.result.inputs.map(({ title, value }) => [preset?.input(title) ?? title, String(value)])
      : Object.entries(run.parameters ?? {}).map(([key, value]) => [key, String(value)]);
    find('[data-bwr-input-section]').hidden = !params.length;
    rowList(find('[data-bwr-inputs]'), params);
    const notes = [...new Set([...(run.warnings ?? []), ...(strategy.warnings ?? [])])];
    warnings.hidden = !notes.length;
    warnings.querySelector('ul')!.replaceChildren(...notes.map((message) => {
      const item = document.createElement('li');
      item.textContent = t(message);
      return item;
    }));
    showSelection();
  }

  function localize() {
    for (const element of host.querySelectorAll<HTMLElement>('[data-bwr-label]')) element.textContent = label(element.dataset.bwrLabel as keyof typeof copy);
    find('nav').setAttribute('aria-label', label('report'));
    pricePlot.setAttribute('aria-label', label('frozen'));
    focus?.refresh(undefined, { entry: label('entry'), exit: label('exit') });
    trades.setLocale(getLocale());
    paintText();
  }

  for (const button of buttons) button.addEventListener('click', () => choosePane(button.dataset.bwrTab as Panel));
  find('[data-bwr-fit]').addEventListener('click', () => { trades.clearSelection(); priceChart?.timeScale().fitContent(); });
  onAppearanceChange((colors) => { priceChart?.applyOptions(chartAppearance(colors)); priceSeries?.applyOptions(priceColors()); });
  onLocaleChange(localize);
  localize();
  choosePane(tab);

  function playReplay() {
    choosePane('replay');
    const control = find<HTMLButtonElement>('[data-replay="play"]');
    control.focus({ preventScroll: true });
    find('[data-bwr-run]').scrollIntoView({ block: 'nearest' });
    replay.play();
  }

  return { pause: replay.pause, playReplay, choosePane, tab: () => tab, set(run?: StoredRun) {
    if (run === active) return;
    const changed = run?.id !== active?.id;
    active = run;
    find('[data-bwr-empty]').hidden = Boolean(run);
    find('[data-bwr-run]').hidden = !run;
    if (changed) { mountedRun = undefined; clearTrade(); }
    if (!run) {
      replay.set();
      frozenBars = new Set();
      candlesByTime = new Map();
      trades.set();
      equity.set();
      priceSeries?.setData([]);
      return;
    }
    candlesByTime = new Map(run.dataset.candles.map((bar) => [bar.time, bar]));
    frozenBars = new Set(candlesByTime.keys());
    performance = buildBacktestPerformance(run.dataset, run.result.strategy);
    equity.set(performance, { interval: run.dataset.interval, currency: run.result.strategy.currency, dataset: run.dataset });
    replay.set(run.dataset, run.result.strategy);
    trades.set({ result: run.result.strategy, interval: run.dataset.interval, identity: run.id });
    if (changed) choosePane('performance');
    paintText();
  } };
}
