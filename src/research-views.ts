import { createBacktestReplayDialog } from './backtest-report-replay';
import { renderBacktestAudit } from './backtest-audit-view';
import { workspaceStorage } from './workspace-storage';
import { backtestDefaults, bindPythonDefaultFields, onBacktestDefaultsChange } from './backtest-defaults';
import { backtestSampleDates, fillBacktestRangeOptions, isBacktestSampleRange, visibleBacktestRange } from './backtest-sample-range';
import { backtestBenchmarkMetrics, buildBacktestPerformance, type BacktestPerformance } from './backtest-performance';
import { createBacktestPerformanceView } from './backtest-performance-view';
import { canFocusBacktestTrade, type BacktestTradeTarget } from './backtest-trade-focus';
import { createBacktestTradeTable } from './backtest-trade-table';
import { pythonQuantityLabels, pythonRiskFields, pythonRiskKeys, isPythonQuantityType } from './python-backtest-execution';
import { sameStockData, type Dataset } from './data';
import { getLocale, onLocaleChange, t, translateChrome, translateLabel } from './i18n';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { invokeResearch } from './research-client';
import { marketPeriodLabel, marketPeriodSeconds, marketPeriods, sameMarketSelection, type MarketPeriod,
  type MarketSelection } from './market-feed';
import type { PineInputValue, PineResult, StrategyResult } from './pine';
import { createResearchCoverageView } from './research-coverage-view';
import { freezeResearchSample, prepareResearchHistory, readPreparedResearchSample, readResearchCoverage, refreshResearchCalendar,
  researchMarketArgs, researchRangeKey, type ResearchCoverageQuery, type ResearchFreezeSample, type ResearchHistoryPreparation } from './research-coverage';
import { chartResearchSample, loadResearchSample, observedResearchDates, observedResearchRange, researchCoverageQuery, researchSampleMarket, sampleBounds, sampleDate, type ChartObservation, type ResearchSample } from './research-sample';
import type { StoredRun } from './research-workspace';
import { readStockHistory, stockPriceBasisLabel, stockSourceLabel } from './stock-history';
import './research-views.css';

type Tab = 'pine' | 'verification' | 'python';
interface Verification {
  verification_id?: string;
  run_id?: string;
  snapshot_id?: string;
  engine: string;
  status: 'matched' | 'difference' | 'unsupported' | 'unavailable' | 'not_covered';
  coverage?: string[];
  notes?: string[];
  reason?: string;
  comparisons?: { field: string; status: string; checked?: number;
    first_difference?: { index?: number; key?: string; time?: number; primary?: unknown; secondary?: unknown } }[];
  result?: PineResult;
  dataset?: Dataset;
}
interface EngineAvailability { engine?: string; version?: string; available: boolean; reason?: string }
export interface ResearchChartSource {
  id: string;
  label: string;
  choices: readonly { id: string; label: string }[];
  select(id: string): void;
}

export interface ResearchContext {
  visibleRange?: ChartObservation;
  dataset: Dataset;
  csvDatasetId?: string;
  market?: MarketSelection;
  run?: StoredRun;
  preview?: { name: string; result: StrategyResult };
  pine?: { id: string; name: string; revision?: string; prepare?(sample: Dataset): ResearchPineRequest };
  pineIdentity?: { id: string; revision?: string };
  chartSource?: ResearchChartSource;
  locked: boolean;
}

interface ResearchPineRequest {
  name: string;
  source: string;
  parameters: Record<string, PineInputValue>;
}

export interface ResearchTradeFocusScope {
  runId: string;
  snapshotId: string;
  engine: string;
}

interface ResearchTradeFocus {
  navigate: (scope: ResearchTradeFocusScope, target: BacktestTradeTarget) => boolean;
  clear?: (scope: ResearchTradeFocusScope) => void;
  leavePine?: () => void;
}

interface ResearchTradeTableContext {
  scope?: ResearchTradeFocusScope;
  identity: string;
}

function sameTradeScope(a?: ResearchTradeFocusScope, b?: ResearchTradeFocusScope) {
  return a === b || Boolean(a && b && a.runId === b.runId && a.snapshotId === b.snapshotId && a.engine === b.engine);
}

function sameFrozenCandles(a: Dataset, b: Dataset) {
  return a === b || (a.name === b.name && a.interval === b.interval && a.pineTimeframe === b.pineTimeframe
    && sameStockData(a.stockData, b.stockData) && a.marketTradeSessions === b.marketTradeSessions && a.hasVolume === b.hasVolume && a.demo === b.demo
    && a.priceBasis === b.priceBasis && a.priceBasisAsOf === b.priceBasisAsOf && a.priceBasisSnapshot === b.priceBasisSnapshot
    && a.candles.length === b.candles.length && a.candles.every((bar, index) => {
      const other = b.candles[index];
      return bar.time === other.time && bar.open === other.open && bar.high === other.high
        && bar.low === other.low && bar.close === other.close && bar.volume === other.volume
        && bar.tradeSession === other.tradeSession && bar.periodEnd === other.periodEnd;
    }));
}

const tabs: Tab[] = ['pine', 'verification', 'python'];
const researchTabKey = 'local-indicator-workbench.research-tab.v1';
const statusText: Record<Verification['status'], string> = {
  matched: '已复验一致', difference: '检测到差异', unsupported: '脚本超出当前复验范围',
  unavailable: '复验引擎未就绪', not_covered: '当前样本未覆盖复验条件',
};
const comparisonLabels: Record<string, string> = {
  closed_trades: '已平仓记录', open_trades: '持仓记录', equity: '逐根净值', position_size: '期末仓位',
  entryTime: '入场时间', exitTime: '退出时间', entryPrice: '入场价', exitPrice: '退出价',
  size: '数量', commission: '手续费', profit: '已实现盈亏', value: '数值', count: '记录数量',
  positionSize: '仓位大小', time: '时间',
};
const comparisonStatus: Record<string, string> = { matched: '一致', difference: '有差异' };
const pythonRun = (run?: StoredRun) => run?.strategy_kind
  ? run.strategy_kind === 'python' : Boolean(run?.engine.toLowerCase().includes('ml4t'));
const failureMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

function createSummary(host: HTMLElement, focus: ResearchTradeFocus & {
  canNavigate: (scope: ResearchTradeFocusScope) => boolean;
}) {
  host.innerHTML = `<p class="meta" data-sample></p><dl class="backtest-metrics"></dl>
    <div data-summary-audit></div>
    <div class="research-equity"></div>
    <details class="backtest-trades" open><summary></summary><div data-trade-table></div></details>`;
  const performanceView = createBacktestPerformanceView(host.querySelector<HTMLElement>('.research-equity')!);
  const summary = host.querySelector('summary')!;
  let performance: BacktestPerformance | undefined;
  let displayed: ({ dataset: Dataset; result: StrategyResult } & ResearchTradeTableContext) | undefined;
  let barTimes = new Set<number>();
  const formatNumber = (value: number) => Number.isFinite(value) ? new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 3 }).format(value) : '—';
  const formatTime = (time: number) => new Intl.DateTimeFormat(getLocale(), {
    timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short', hour12: false,
  }).format(time * 1000);
  const canNavigate = (target: BacktestTradeTarget) => {
    return Boolean(displayed?.scope && focus.canNavigate(displayed.scope)
      && canFocusBacktestTrade(target, barTimes));
  };
  const tradeTable = createBacktestTradeTable(host.querySelector<HTMLElement>('[data-trade-table]')!, {
    canNavigate,
    navigate: (target) => Boolean(displayed?.scope && canNavigate(target) && focus.navigate(displayed.scope, target)),
    clear: () => { if (displayed?.scope) focus.clear?.(displayed.scope); },
    pageSize: 15,
  });

  function labels() {
    if (!displayed) return;
    const { dataset, result } = displayed;
    const first = dataset.candles[0]?.time;
    const last = dataset.candles.at(-1)?.time;
    host.querySelector('[data-sample]')!.textContent = [dataset.demo ? t(dataset.name) : dataset.name, t(dataset.cadenceLabel ?? dataset.pineTimeframe ?? ''),
      first === undefined || last === undefined ? '' : `${formatTime(first)} → ${formatTime(last)} UTC`,
      t('{count} 根已收盘 K 线', { count: dataset.candles.length })].filter(Boolean).join(' · ');
    const amount = (value: number) => `${formatNumber(value)} ${result.currency}`.trim();
    const percent = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
    const metrics = [
      ['初始资金', amount(result.initialCapital)], ['期末净值', amount(result.finalEquity)],
      ['已实现净盈亏', amount(result.netProfit)], ['持仓净盈亏', amount(result.openProfit)],
      [result.pineVersion || result.marginLong !== undefined ? '柱内最大回撤' : '引擎最大回撤', `${formatNumber(Math.abs(result.maxDrawdownPercent))}%`],
      ['收盘净值最大回撤', performance?.maxCloseDrawdown === undefined ? '—' : `${formatNumber(performance.maxCloseDrawdown)}%`],
      ...backtestBenchmarkMetrics(performance).map(({ label, value, unit }) => [label,
        unit === 'points' ? t('{value} 个百分点', { value: percent.format(value) }) : `${percent.format(value)}%`,
        value > 0 ? 'profit' : value < 0 ? 'loss' : '']),
    ];
    host.querySelector('dl')!.replaceChildren(...metrics.map(([label, value, tone]) => {
      const item = document.createElement('div');
      item.append(document.createElement('dt'), document.createElement('dd'));
      item.children[0].textContent = t(label);
      item.children[1].textContent = value;
      if (tone) item.children[1].className = tone;
      return item;
    }));
    if (performance) renderBacktestAudit(host.querySelector('[data-summary-audit]')!, result, performance, dataset.interval, getLocale(), translateLabel);
    summary.textContent = t('模拟成交');
  }

  onLocaleChange((locale) => { tradeTable.setLocale(locale); labels(); });
  tradeTable.setLocale(getLocale());

  function set(dataset?: Dataset, result?: StrategyResult, tableContext?: ResearchTradeTableContext) {
    host.hidden = !dataset || !result;
    if (!dataset || !result || !tableContext) {
      tradeTable.clearSelection();
      displayed = undefined;
      performance = undefined;
      performanceView.set();
      barTimes.clear();
      tradeTable.set();
      return;
    }
    const changed = displayed?.result !== result || displayed.dataset !== dataset;
    if (displayed && (displayed.identity !== tableContext.identity || !sameTradeScope(displayed.scope, tableContext.scope))) {
      tradeTable.clearSelection();
    }
    if (displayed?.dataset !== dataset) barTimes = new Set(dataset.candles.map(({ time }) => time));
    displayed = { dataset, result, ...tableContext };
    if (changed) {
      performance = buildBacktestPerformance(dataset, result);
      performanceView.set(performance, { interval: dataset.interval, currency: result.currency, dataset });
    }
    tradeTable.set({ result, interval: dataset.interval, identity: tableContext.identity });
    labels();
  }

  return { set, clearSelection: tradeTable.clearSelection };
}

export function createResearchViews(
  context: () => ResearchContext,
  pineRequest: (sample: Dataset) => ResearchPineRequest | undefined,
  openRun: (run: StoredRun) => void,
  editPine: () => void,
  exclusively: (action: () => Promise<void>) => Promise<void>,
  periodChoices: () => readonly MarketPeriod[] = () => [],
  tradeFocus?: ResearchTradeFocus,
) {
  const root = document.querySelector<HTMLElement>('#research-controls')!;
  const pinePanel = document.querySelector<HTMLElement>('#pine-results-view')!;
  const body = root.parentElement!;
  const parent = root.closest<HTMLElement>('#backtest-panel')!;
  const toolbar = document.querySelector<HTMLElement>('#research-toolbar')!;
  toolbar.insertAdjacentHTML('afterbegin', `
    <div class="research-tabs" role="tablist" aria-label="回测引擎">
      <button id="research-tab-pine" class="button" role="tab" aria-controls="pine-results-view" type="button">PineTS 回测</button>
      <button id="research-tab-verification" class="button" role="tab" aria-controls="verification-results-view" type="button">独立复验</button>
      <button id="research-tab-python" class="button" role="tab" aria-controls="python-results-view" type="button">Python 回测</button>
    </div>
    <label class="research-chart-source" hidden>回测图表<select id="backtest-chart-select"></select></label>`);
  root.innerHTML = `<details class="research-config" id="research-sample"><summary>样本设置</summary>
    <div class="research-config-fields backtest-form">
    <label id="research-period-field">周期<select id="research-period"><option value="" data-i18n-ignore>随所选图表</option></select></label>
    <p id="research-fixed-period" class="meta" data-i18n-ignore hidden></p>
    <label>回测区间<select id="research-range" data-i18n-ignore></select></label>
    <label>起始日期<input type="date" id="research-from" /></label>
    <label>结束日期<input type="date" id="research-through" /></label>
    <label id="research-tick-label">模拟最小变动价位<input type="number" step="any" id="research-tick-size" placeholder="可留空" /></label>
    <button id="research-use-visible" type="button" class="button subtle">跟随当前图表</button>
    </div><p class="meta" data-i18n>日期按 UTC 计算，结束日期包含当天。留空时使用所选周期最近的已收盘 K 线。</p></details>
    <div class="research-pine-tools" id="research-pine-tools"><button class="button subtle" id="open-research-pine-inputs" type="button">Pine 输入参数</button></div>
    <p id="research-context-status" class="meta" role="status"></p>
    <details id="research-archive-parameters" class="research-config" hidden><summary>运行参数</summary><dl class="verification-comparisons"></dl></details>
    <details id="research-archive-coverage" class="research-config" hidden><summary>冻结样本覆盖</summary></details>`;
  const verificationPanel = document.createElement('section');
  verificationPanel.id = 'verification-results-view';
  verificationPanel.innerHTML = `<div class="research-actions"><button class="button" type="button">运行独立复验</button>
    <p class="meta" data-i18n>OpenPineScript 使用同一份 Pine 脚本、行情快照与参数。</p></div>
    <p class="meta research-status" role="status"></p><dl class="verification-comparisons"></dl>
    <div class="research-result-summary" hidden></div>`;
  const pythonPanel = document.createElement('section');
  pythonPanel.id = 'python-results-view';
  pythonPanel.innerHTML = `<form class="research-config-fields backtest-form" id="python-settings">
    <label>策略模板<select name="template"><option value="sma-cross">SMA 双均线交叉</option><option value="ema-cross">EMA 双均线交叉</option></select></label>
    <label>快线周期<input name="fast" type="number" min="2" max="499" step="1" value="12" required /></label>
    <label>慢线周期<input name="slow" type="number" min="3" max="500" step="1" value="26" required /></label>
    <label>下单方式<select name="quantity_type"><option value="fixed">固定股数</option><option value="cash">固定金额</option><option value="percent_of_equity">权益百分比</option></select></label>
    <label><span data-python-quantity-label data-i18n-ignore></span><input name="quantity" type="number" required /></label>
    <label>初始资金<input name="initial_capital" type="number" required /></label>
    <label>佣金 (%)<input name="commission_percent" type="number" required /></label>
    ${pythonRiskKeys.map(name => `<label><span data-python-risk-label="${name}" data-i18n-ignore></span><input name="${name}" type="number" required /></label>`).join('')}
    <button class="button" type="submit">运行 Python 回测</button></form>
    <p class="meta research-status" role="status"></p><div class="research-result-summary" hidden></div>`;
  for (const panel of [verificationPanel, pythonPanel]) {
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', panel.id.replace('-results-view', '').replace(/^/, 'research-tab-'));
    body.append(panel);
  }
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const panel = { pine: pinePanel, verification: verificationPanel, python: pythonPanel };
  const buttons = Object.fromEntries(tabs.map((tab) => [tab, byId<HTMLButtonElement>(`research-tab-${tab}`)])) as Record<Tab, HTMLButtonElement>;
  const replayButton = byId<HTMLButtonElement>('replay-backtest');
  const autoReplay = byId<HTMLInputElement>('auto-replay-backtest');
  const openReplay = createBacktestReplayDialog();
  const configs = byId<HTMLDetailsElement>('research-sample');
  const chartSelect = byId<HTMLSelectElement>('backtest-chart-select');
  const chartChoice = chartSelect.closest('label')!;
  const period = byId<HTMLSelectElement>('research-period');
  const range = byId<HTMLSelectElement>('research-range');
  fillBacktestRangeOptions(range, true, true);
  const from = byId<HTMLInputElement>('research-from');
  const through = byId<HTMLInputElement>('research-through');
  const tick = byId<HTMLInputElement>('research-tick-size');
  const current = byId<HTMLButtonElement>('research-use-visible');
  const inputs = byId<HTMLButtonElement>('open-research-pine-inputs');
  const sampleStatus = byId('research-context-status');
  const archiveParams = byId<HTMLDetailsElement>('research-archive-parameters');
  const archiveCoverage = byId<HTMLDetailsElement>('research-archive-coverage');
  const preparedRanges = new Set<string>();
  let pendingHistory: { key: string; result: Promise<ResearchHistoryPreparation> } | undefined;
  const preflight = createResearchCoverageView({ read: readResearchCoverage, refreshCalendar: refreshResearchCalendar,
    prepareHistory, onPrepared: refreshCoverage });
  const frozenCoverage = createResearchCoverageView();
  configs.append(preflight.element);
  archiveCoverage.append(frozenCoverage.element);
  const verifyButton = verificationPanel.querySelector('button')!;
  const verifyStatus = verificationPanel.querySelector<HTMLElement>('.research-status')!;
  const checkRows = verificationPanel.querySelector<HTMLElement>('dl')!;
  const summaryFocus = {
    navigate: (scope: ResearchTradeFocusScope, target: BacktestTradeTarget) => tradeFocus?.navigate(scope, target) ?? false,
    clear: (scope: ResearchTradeFocusScope) => tradeFocus?.clear?.(scope),
    canNavigate: (scope: ResearchTradeFocusScope) => {
      const { dataset, run, locked } = context();
      return !locked && dataset === run?.dataset && run.id === scope.runId && run.snapshot_id === scope.snapshotId
        && sameTradeScope(activeTradeScope, scope);
    },
  };
  const verifySummary = createSummary(verificationPanel.querySelector('.research-result-summary')!, summaryFocus);
  const pythonSummary = createSummary(pythonPanel.querySelector('.research-result-summary')!, summaryFocus);
  const pythonForm = byId<HTMLFormElement>('python-settings');
  const python = bindPythonDefaultFields(pythonForm);
  const editedPythonInputs = new Set<HTMLElement>();
  for (const input of [python.quantityType, ...python.inputs.map(({ input }) => input)]) {
    input.addEventListener('input', () => { editedPythonInputs.add(input); });
  }
  function applyPythonDefaults(values = backtestDefaults()) {
    if (!editedPythonInputs.has(python.quantityType)) python.quantityType.value = values.python.quantity_type;
    python.localize();
    for (const { name, input } of python.inputs) {
      if (!editedPythonInputs.has(input)) input.value = String(values.python[name]);
    }
  }
  applyPythonDefaults();
  const pyStatus = pythonPanel.querySelector<HTMLElement>('.research-status')!;
  let tab: Tab = 'pine';
  let task: Tab | undefined;
  let availability: { openpinescript?: EngineAvailability; ml4t?: EngineAvailability } | undefined;
  let lastRun: string | undefined;
  let verification: { id: string; verdict: Verification } | undefined;
  let verificationMessage = '';
  let pythonMessage = '';
  const sampleDrafts = new Map<string, Omit<ResearchSample, 'period'> & { periodOverride?: string; rangeOverride?: string; tick: string }>();
  let activeSampleKey: string | undefined;
  let periodOverride: string | undefined;
  let rangeOverride: string | undefined;
  let verificationDidOpen = false;
  let chartOptionsKey = '';
  let periodOptionsKey = '';
  let activeTradeScope: ResearchTradeFocusScope | undefined;
  let activeTradeTab: Tab | undefined;
  let lastFrozenCheck: { chart: Dataset; verification: Dataset; matches: boolean } | undefined;

  try {
    const saved = workspaceStorage.getItem(researchTabKey);
    if (saved === 'verification' || saved === 'python') tab = saved;
  } catch { /* Current session can choose a research tab. */ }

  function sampleControls(): ResearchSample {
    return { period: period.value, from: from.value, through: through.value };
  }

  function sampleScope({ chartSource, dataset, market }: ResearchContext) {
    return JSON.stringify([chartSource?.id ?? '', market ? 'market' : dataset.demo ? 'demo' : 'offline',
      market?.symbol ?? dataset.name, dataset.priceBasis ?? '', dataset.stockData?.source]);
  }

  function setSampleScope(owner: ResearchContext) {
    if (owner.run) return;
    const key = sampleScope(owner);
    if (key !== activeSampleKey) {
      if (activeSampleKey !== undefined) {
        const current = { from: from.value, through: through.value, tick: tick.value, periodOverride, rangeOverride };
        if (periodOverride !== undefined || rangeOverride !== undefined || current.tick) sampleDrafts.set(activeSampleKey, current);
        else sampleDrafts.delete(activeSampleKey);
        verificationMessage = '';
        pythonMessage = '';
      }
      activeSampleKey = key;
      const saved = sampleDrafts.get(key);
      periodOverride = saved?.periodOverride;
      rangeOverride = saved?.rangeOverride;
      from.value = saved?.from ?? '';
      through.value = saved?.through ?? '';
      tick.value = saved?.tick ?? '';
    }
    const selectedRange = rangeOverride ?? visibleBacktestRange;
    range.value = selectedRange;
    if (selectedRange === visibleBacktestRange) {
      const dates = observedResearchDates(observedResearchRange(owner.dataset, owner.visibleRange));
      from.value = dates.from;
      through.value = dates.through;
    } else if (isBacktestSampleRange(selectedRange)) {
      const { candles } = owner.dataset;
      const first = candles[0];
      const last = candles.at(-1);
      const dates = backtestSampleDates(selectedRange, first && sampleDate(first.time), last && sampleDate(last.time));
      from.value = dates.from;
      through.value = dates.through;
    }
    const selected = owner.market && owner.dataset.priceBasis !== 'forward' ? periodOverride ?? '' : '';
    refreshPeriods(owner.market?.period, selected);
  }

  function sample(owner: ResearchContext): ResearchSample {
    const values = sampleControls();
    if (owner.dataset.priceBasis === 'forward') values.period = '';
    if (range.value === visibleBacktestRange && (!values.period || values.period === owner.market?.period)) {
      values.observed = observedResearchRange(owner.dataset, owner.visibleRange);
    }
    return values;
  }

  function refreshCoverage() {
    const owner = context();
    const { dataset, market, run } = owner;
    setSampleScope(owner);
    const query = desktop && configs.open && !parent.hidden && !run ? researchCoverageQuery(dataset, market, sample(owner)) : undefined;
    preflight.update(query && !query.observed && preparedRanges.has(researchRangeKey(query)) ? { ...query, barTimes: undefined } : query);
  }

  function prepareHistory(query: ResearchCoverageQuery) {
    const key = researchRangeKey(query);
    const request = prepareResearchHistory(query).then((result) => {
      if (result.status === 'complete' || result.cached > 0 || result.fetched > 0 || query.barTimes === undefined) {
        preparedRanges.add(key);
      }
      return result;
    });
    pendingHistory = { key, result: request };
    return request.finally(() => {
      if (pendingHistory?.result === request) pendingHistory = undefined;
    });
  }

  function refreshPeriods(active?: MarketPeriod, selected = period.value) {
    const choices = new Set<MarketPeriod>(Object.keys(marketPeriods) as MarketPeriod[]);
    for (const choice of periodChoices()) choices.add(choice);
    if (active) choices.add(active);
    if (selected) choices.add(selected as MarketPeriod);
    const ordered = [...choices].sort((a, b) => marketPeriodSeconds(a) - marketPeriodSeconds(b));
    const key = `${getLocale()}:${ordered.join(',')}`;
    if (periodOptionsKey !== key) {
      periodOptionsKey = key;
      const options = ordered.map((value) => new Option(t(marketPeriodLabel(value)), value));
      while (period.options.length > 1) period.remove(period.options.length - 1);
      period.append(...options);
    }
    period.options[0].textContent = [t('随所选图表'), active && t(marketPeriodLabel(active))].filter(Boolean).join(' · ');
    period.value = selected;
  }

  function refreshChartChoice({ chartSource, run, locked }: ResearchContext) {
    chartChoice.hidden = Boolean(run) || !chartSource || chartSource.choices.length <= 1;
    chartSelect.disabled = chartChoice.hidden || locked || Boolean(task);
    const choices = chartSource?.choices ?? [];
    const key = JSON.stringify(choices);
    if (chartOptionsKey !== key) {
      chartOptionsKey = key;
      chartSelect.replaceChildren(...choices.map(({ id, label }) => {
        const option = new Option(label, id);
        option.dataset.i18nIgnore = '';
        return option;
      }));
    }
    chartSelect.value = chartSource?.id ?? '';
  }

  function row(label: string, value: string) {
    const group = document.createElement('div');
    const field = document.createElement('dt');
    const details = document.createElement('dd');
    field.textContent = label;
    details.textContent = value;
    group.append(field, details);
    return group;
  }

  function archiveSettings(run?: StoredRun) {
    archiveParams.hidden = !run;
    if (!run) return;
    const strategy = run.result.strategy;
    const stock = run.dataset.stockData;
    const py = run.parameters;
    const qtyType = isPythonQuantityType(py?.quantity_type) ? py.quantity_type : 'fixed';
    const config = pythonRun(run) ? [
      [t('策略模板'), t(py?.template === 'ema-cross' ? 'EMA 双均线交叉' : 'SMA 双均线交叉')],
      [t('快线周期'), py?.fast], [t('慢线周期'), py?.slow], [translateLabel(pythonQuantityLabels[qtyType]), py?.quantity],
      ...pythonRiskKeys.map(name => [translateLabel(pythonRiskFields[name].label), py?.[name]]),
    ] : run.result.inputs.map((input) => [input.title, input.value]);
    archiveParams.querySelector('dl')!.replaceChildren(...[
      [t('初始资金'), `${strategy.initialCapital} ${strategy.currency}`.trim()],
      [t('手续费'), `${strategy.commissionValue}${strategy.commissionType === 'percent' ? '%' : ` (${strategy.commissionType})`}`],
      [t('撮合规则'), t(strategy.processOrdersOnClose ? '收盘成交' : '下一根开盘成交')],
      ...(strategy.tickSize === undefined ? [] : [[t('模拟最小变动价位'), strategy.tickSize]]),
      ...(run.dataset.priceBasis === 'forward' ? [[t('价格口径'), t('长桥前复权')]] : []),
      ...(stock ? [[t('行情来源'), stockSourceLabel(stock.source)], [t('价格口径'), stockPriceBasisLabel(stock.priceBasis)]] : []),
      ...config,
    ].filter(([, value]) => value !== undefined).map(([label, value]) => row(String(label), String(value))));
  }

  function verifyTradeScope(run: StoredRun | undefined, verdict?: Verification) {
    if (!tradeFocus || !run || !verdict?.dataset || !verdict?.result?.strategy || !run.snapshot_id
      || verdict.run_id !== run.id || verdict.snapshot_id !== run.snapshot_id) return undefined;
    if (lastFrozenCheck?.chart !== run.dataset || lastFrozenCheck.verification !== verdict.dataset) {
      lastFrozenCheck = { chart: run.dataset, verification: verdict.dataset,
        matches: sameFrozenCandles(run.dataset, verdict.dataset) };
    }
    if (lastFrozenCheck.matches) return { runId: run.id, snapshotId: run.snapshot_id, engine: verdict.engine };
  }

  function replaySource({ run, preview, dataset, chartSource, locked }: ResearchContext) {
    if (locked || task) return;
    if (tab === 'verification') {
      const verdict = verification?.id === run?.id ? verification?.verdict : undefined;
      if (run && verdict?.dataset && verdict.result?.strategy && verifyTradeScope(run, verdict)) {
        return { dataset: verdict.dataset, strategy: verdict.result.strategy, name: run.name, origin: verdict.engine };
      }
      return;
    }
    if (run && (tab === 'python') === pythonRun(run)) {
      return { dataset: run.dataset, strategy: run.result.strategy, name: run.name, origin: run.engine };
    }
    if (tab === 'pine' && preview) {
      return { dataset, strategy: preview.result, name: preview.name, origin: chartSource?.label };
    }
  }

  function showReplay(source: ReturnType<typeof replaySource>, autoplay = false) {
    if (!source) return;
    const { dataset, strategy, name, origin } = source;
    const description = [origin, dataset.demo ? t(dataset.name) : dataset.name,
      t(dataset.cadenceLabel ?? dataset.pineTimeframe ?? ''), name].filter(Boolean).join(' · ');
    openReplay(dataset, strategy, description, autoplay);
  }
  replayButton.onclick = () => showReplay(replaySource(context()));

  function openCompletedRun(saved: StoredRun) {
    openRun(saved);
    if (autoReplay.checked && !document.querySelector('dialog[open]')) {
      showReplay({ dataset: saved.dataset, strategy: saved.result.strategy, name: saved.name, origin: saved.engine }, true);
    }
  }

  function refresh() {
    const owner = context();
    const { dataset, market, chartSource, run, pine, locked } = owner;
    const archivedPython = pythonRun(run);
    const newRun = run?.id !== lastRun;
    if (newRun && run) tab = archivedPython ? 'python' : verificationDidOpen ? 'verification' : 'pine';
    if (newRun && !run) { verificationMessage = ''; pythonMessage = ''; }
    lastRun = run?.id;
    if (newRun && run && !archivedPython && !verificationDidOpen && verification?.id !== run.id) {
      void invokeResearch<Verification | null>('get_verification', { run_id: run.id }).then((verdict) => {
        if (!verdict || lastRun !== run.id || task === 'verification') return;
        verification = { id: run.id, verdict };
        refresh();
      }).catch(() => { /* The original report remains available if there is no saved verification. */ });
    }
    root.dataset.tab = tab;
    for (const id of tabs) {
      panel[id].hidden = tab !== id;
      buttons[id].setAttribute('aria-selected', String(tab === id));
      buttons[id].tabIndex = tab === id ? 0 : -1;
    }
    refreshChartChoice(owner);
    configs.hidden = Boolean(run) || !desktop;
    archiveSettings(run);
    const savedCoverage = run?.coverage?.calendar_status ? run.coverage : undefined;
    archiveCoverage.hidden = !savedCoverage;
    frozenCoverage.showSaved(savedCoverage);
    const configuring = !locked && !task;
    const fixed = !market || dataset.priceBasis === 'forward';
    byId('research-period-field').hidden = fixed;
    const fixedPeriod = byId('research-fixed-period');
    fixedPeriod.hidden = !fixed;
    fixedPeriod.textContent = fixed ? [t('周期'), t(dataset.cadenceLabel ?? dataset.pineTimeframe ?? '随所选图表')].join(' · ') : '';
    period.disabled = !configuring;
    from.disabled = through.disabled = range.disabled = current.disabled = !configuring;
    byId('research-tick-label').hidden = tab === 'python' || !pine;
    tick.disabled = !configuring;
    byId('research-pine-tools').hidden = tab !== 'pine' || !pine || Boolean(run);
    inputs.disabled = locked;
    refreshCoverage();
    const first = dataset.candles[0]?.time;
    const last = dataset.candles.at(-1)?.time;
    const hasBars = first !== undefined && last !== undefined;
    sampleStatus.hidden = Boolean(run) || (!chartSource && (tab !== 'pine' || !hasBars));
    sampleStatus.textContent = [t('图表样本'), chartSource?.label, dataset.demo ? t(dataset.name) : dataset.name,
      t(dataset.cadenceLabel ?? dataset.pineTimeframe ?? ''),
      dataset.stockData && stockSourceLabel(dataset.stockData.source),
      hasBars ? `${sampleDate(first)} → ${sampleDate(last)} UTC` : t('当前图表暂无已收盘 K 线。'),
      dataset.priceBasis === 'forward' ? t('长桥前复权') : undefined].filter(Boolean).join(' · ');
    verifyButton.disabled = !desktop || Boolean(task) || archivedPython || (!run && (locked || !pine));
    pythonForm.hidden = Boolean(run);
    for (const control of pythonForm.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) {
      control.disabled = !desktop || Boolean(task) || locked || (control instanceof HTMLButtonElement && dataset.candles.length < 2);
    }
    const loadedVerdict = verification?.id === run?.id ? verification?.verdict : undefined;
    const verdict = loadedVerdict && (loadedVerdict.run_id === undefined || loadedVerdict.run_id === run?.id)
      && (loadedVerdict.snapshot_id === undefined || loadedVerdict.snapshot_id === run?.snapshot_id) ? loadedVerdict : undefined;
    const verifyScope = verifyTradeScope(run, verdict);
    replayButton.disabled = !replaySource(owner)?.dataset.candles.length;
    autoReplay.closest('label')!.hidden = !desktop || Boolean(run) || tab === 'verification';
    autoReplay.disabled = locked || Boolean(task) || (tab === 'pine' && !pine);
    const pythonScope = tradeFocus && run?.snapshot_id && archivedPython
      ? { runId: run.id, snapshotId: run.snapshot_id, engine: run.engine } : undefined;
    const nextScope = tab === 'verification' ? verifyScope : tab === 'python' ? pythonScope : undefined;
    if (activeTradeTab !== tab || !sameTradeScope(activeTradeScope, nextScope)) {
      if (activeTradeTab === 'verification') verifySummary.clearSelection();
      else if (activeTradeTab === 'python') pythonSummary.clearSelection();
      else if (activeTradeTab === 'pine' && tab !== 'pine') tradeFocus?.leavePine?.();
      activeTradeTab = tab;
      activeTradeScope = nextScope;
    }
    const desktopNote = t('请在桌面 App 使用独立回测引擎。');
    const verifyHint = !desktop ? desktopNote : archivedPython ? t('请选择一份 Pine 回测进行独立复验。')
      : !run && !pine ? t('请先启用并选择一份 Pine 策略。') : availability?.openpinescript?.reason ?? '';
    verifyStatus.textContent = verdict ? [verdict.engine, t(statusText[verdict.status]), verdict.reason && t(verdict.reason),
      ...(verdict.notes ?? []).map((note) => t(note))].filter(Boolean).join(' · ') : verificationMessage || t(verifyHint);
    pyStatus.textContent = archivedPython ? run!.engine : !desktop ? desktopNote
      : run ? t('返回工作图可配置并运行 Python 回测。') : pythonMessage || t(availability?.ml4t?.reason ?? '')
        || t('现金账户，只做多。金额和比例按信号收盘价换算股数，下一根开盘撮合。风控阈值设为 0 时关闭。');
    checkRows.replaceChildren(...(verdict?.comparisons ?? []).map((comparison) => {
      const difference = comparison.first_difference;
      const detail = difference && [difference.time ? `${new Date(difference.time * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '',
        difference.key && t(comparisonLabels[difference.key] ?? difference.key),
        `PineTS ${difference.primary ?? '—'} / OpenPineScript ${difference.secondary ?? '—'}`]
        .filter(Boolean).join(' · ');
      const label = comparison.field.startsWith('plot:') ? comparison.field.slice(5) : t(comparisonLabels[comparison.field] ?? comparison.field);
      return row(label, [t(comparisonStatus[comparison.status] ?? comparison.status), comparison.checked, detail]
        .filter((value) => value !== undefined).join(' · '));
    }));
    if (tab === 'verification') verifySummary.set(verdict?.dataset, verdict?.result?.strategy,
      run && verdict ? { scope: verifyScope, identity: `${run.id}:${verdict.verification_id ?? verdict.engine}` } : undefined);
    if (tab === 'python') pythonSummary.set(archivedPython ? run?.dataset : undefined, archivedPython ? run?.result.strategy : undefined,
      archivedPython && run ? { scope: pythonScope, identity: run.id } : undefined);
  }

  function select(next: Tab) {
    tab = next;
    try { workspaceStorage.setItem(researchTabKey, tab); } catch { /* The visible selection is sufficient. */ }
    refresh();
    if (desktop && tab !== 'pine' && !availability) {
      void invokeResearch<NonNullable<typeof availability>>('get_research_engines', {}).then((result) => {
        availability = result;
        refresh();
      }).catch(() => { /* Execution will show any connection or installation error. */ });
    }
  }

  async function run(id: 'verification' | 'python', action: () => Promise<void>) {
    if (task) return;
    task = id;
    const pending = t('正在冻结行情并运行回测…');
    if (id === 'verification') { verificationMessage = pending; verification = undefined; }
    else pythonMessage = pending;
    refresh();
    try { await exclusively(action); }
    catch (failure) {
      if (id === 'verification') verificationMessage = t(failureMessage(failure));
      else pythonMessage = t(failureMessage(failure));
    } finally { task = undefined; refresh(); }
  }

  function assertResearchScope(owner: ResearchContext, checkStrategy = false) {
    const latest = context();
    const { dataset } = owner;
    const current = latest.dataset;
    if (owner.chartSource?.id !== latest.chartSource?.id || owner.run?.id !== latest.run?.id
      || owner.run?.snapshot_id !== latest.run?.snapshot_id || !sameMarketSelection(owner.market, latest.market)
      || dataset.name !== current.name || dataset.interval !== current.interval || dataset.demo !== current.demo
      || !sameStockData(dataset.stockData, current.stockData)
      || dataset.pineTimeframe !== current.pineTimeframe || dataset.priceBasis !== current.priceBasis
      || dataset.priceBasisAsOf !== current.priceBasisAsOf || dataset.priceBasisSnapshot !== current.priceBasisSnapshot) {
      throw new Error(t('回测图表已变更，请重新运行。'));
    }
    if (checkStrategy) {
      const strategy = owner.pineIdentity ?? owner.pine;
      const current = latest.pineIdentity ?? latest.pine;
      if (strategy?.id !== current?.id || strategy?.revision !== current?.revision) {
        throw new Error(t('回测策略已变更，请重新运行。'));
      }
    }
  }

  async function loadSample({ dataset, market, csvDatasetId }: ResearchContext, inputs: ResearchSample): Promise<ResearchFreezeSample> {
    if (inputs.observed !== undefined) return chartResearchSample(dataset, market, csvDatasetId, inputs.observed);
    if (csvDatasetId) {
      return (await readStockHistory({ source: 'csv', datasetId: csvDatasetId, ...inputs })).sample;
    }
    if (dataset.priceBasis === 'forward') {
      if (!market || market.symbol !== dataset.name || marketPeriodSeconds(market.period) !== dataset.interval
        || (market.tradeSessions ?? 'intraday') !== (dataset.marketTradeSessions ?? 'intraday')) {
        throw new Error(t('当前图表与前复权样本不一致，请重新打开。'));
      }
      return { dataset: await loadResearchSample(dataset, undefined, inputs), ...sampleBounds(inputs),
        market: researchMarketArgs(market), origin: 'forward' };
    }
    const selected = researchSampleMarket(dataset, market, inputs);
    if (market && !selected) throw new Error(t('当前图表与所选行情不一致，请刷新后重试。'));
    if (selected && inputs.from && inputs.through) {
      const query = { selection: selected, from: inputs.from, through: inputs.through };
      const key = researchRangeKey(query);
      if (pendingHistory?.key === key) await pendingHistory.result;
      if (preparedRanges.has(key)) return readPreparedResearchSample(query);
    }
    return { dataset: await loadResearchSample(dataset, selected ? market : undefined, inputs), ...sampleBounds(inputs),
      market: selected ? researchMarketArgs(selected) : undefined };
  }

  async function makeSample(owner = context()): Promise<ResearchFreezeSample> {
    assertResearchScope(owner);
    setSampleScope(owner);
    const prepared = await loadSample(owner, sample(owner));
    assertResearchScope(owner);
    return prepared;
  }

  async function makePineRequest(owner = context()) {
    const pine = owner.pine;
    if (!pine || owner.run) return;
    setSampleScope(owner);
    const assertScope = () => assertResearchScope(owner, true);
    const tickSize = tick.value ? tick.valueAsNumber : undefined;
    if (tick.validity.badInput || (tickSize !== undefined && (!Number.isFinite(tickSize) || tickSize <= 0))) {
      throw new Error(t('模拟最小变动价位须为正数。'));
    }
    const sample = await makeSample(owner);
    assertScope();
    const strategy = pine.prepare ? pine.prepare(sample.dataset) : pineRequest(sample.dataset);
    return strategy && { sample, ...strategy, assertScope, ...(tickSize !== undefined ? { tick_size: tickSize } : {}) };
  }

  async function loadRun(id: string) {
    return invokeResearch<StoredRun>('get_stored_run', { run_id: id });
  }

  verifyButton.onclick = () => {
    if (verifyButton.disabled) return;
    const owner = context();
    const check = () => assertResearchScope(owner, !owner.run);
    void run('verification', async () => {
      check();
      let baseline = owner.run;
      if (!baseline) {
        const request = await makePineRequest(owner);
        if (!request) throw new Error(t('请先启用并选择一份 Pine 策略。'));
        const { sample, assertScope, ...strategy } = request;
        assertScope();
        const snapshot = await freezeResearchSample(sample);
        assertScope();
        const primary = await invokeResearch<{ run_id: string }>('run_backtest', { snapshot_id: snapshot.snapshot_id, ...strategy });
        baseline = await loadRun(primary.run_id);
      }
      check();
      const verdict = await invokeResearch<Verification>('run_verification', { run_id: baseline.id });
      check();
      if (!owner.run) {
        verificationDidOpen = true;
        try { openRun(baseline); } finally { verificationDidOpen = false; }
      }
      verification = { id: baseline.id, verdict };
    });
  };

  pythonForm.onsubmit = (event) => {
    event.preventDefault();
    const owner = context();
    if (!desktop || task || owner.locked || owner.run) return;
    const fields = new FormData(pythonForm);
    const fast = Number(fields.get('fast'));
    const slow = Number(fields.get('slow'));
    if (fast >= slow) { pythonMessage = t('快线周期必须小于慢线周期。'); refresh(); return; }
    void run('python', async () => {
      const sample = await makeSample(owner);
      if (sample.dataset.candles.length <= slow) throw new Error(t('样本需要比慢线周期更多的已收盘 K 线。'));
      const snapshot = await freezeResearchSample(sample);
      assertResearchScope(owner);
      const result = await invokeResearch<{ run_id: string }>('run_python_backtest', {
        snapshot_id: snapshot.snapshot_id, template: fields.get('template'), fast, slow, quantity: Number(fields.get('quantity')),
        quantity_type: fields.get('quantity_type'),
        initial_capital: Number(fields.get('initial_capital')), commission_percent: Number(fields.get('commission_percent')),
        ...Object.fromEntries(pythonRiskKeys.map(name => [name, Number(fields.get(name))])),
      });
      const saved = await loadRun(result.run_id);
      assertResearchScope(owner);
      openCompletedRun(saved);
    });
  };

  current.onclick = () => {
    const owner = context();
    setSampleScope(owner);
    periodOverride = undefined;
    rangeOverride = undefined;
    refreshCoverage();
  };
  chartSelect.onchange = () => {
    const { chartSource, run, locked } = context();
    const next = chartSelect.value;
    if (!run && !task && !locked && chartSource && chartSource.id !== next && chartSource.choices.some(({ id }) => id === next)) {
      chartSource.select(next);
    }
    refresh();
  };
  configs.addEventListener('toggle', refreshCoverage);
  period.addEventListener('change', () => {
    periodOverride = period.value;
    refreshCoverage();
  });
  range.addEventListener('change', () => {
    rangeOverride = range.value;
    refreshCoverage();
  });
  for (const control of [from, through]) control.addEventListener('input', () => {
    rangeOverride = '';
    refreshCoverage();
  });
  new MutationObserver(refreshCoverage).observe(parent, { attributeFilter: ['hidden'] });
  inputs.onclick = editPine;
  for (const [index, id] of tabs.entries()) {
    buttons[id].onclick = () => select(id);
    buttons[id].onkeydown = (event) => {
      const target = event.key === 'ArrowRight' ? (index + 1) % 3 : event.key === 'ArrowLeft' ? (index + 2) % 3
        : event.key === 'Home' ? 0 : event.key === 'End' ? 2 : -1;
      if (target < 0) return;
      event.preventDefault();
      select(tabs[target]);
      buttons[tabs[target]].focus();
    };
  }
  onBacktestDefaultsChange((values) => {
    applyPythonDefaults(values);
    refreshCoverage();
  });
  onLocaleChange(() => {
    fillBacktestRangeOptions(range, true, true);
    python.localize();
    refresh();
  });
  translateChrome(parent);
  select(tab);
  return { refresh, openCompletedRun, refreshSample: refreshCoverage, makeSample, makePineRequest, workspaceConfiguration(owner = context()) {
    setSampleScope(owner);
    const python = tab === 'python' && !owner.run ? Object.fromEntries(
      Array.from(pythonForm.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[name], select[name]'),
        ({ name, value }) => [name, value]),
    ) : undefined;
    return { sample: sample(owner), followsRange: range.value === visibleBacktestRange,
      tickSize: tick.value ? tick.valueAsNumber : undefined, python };
  } };
}
