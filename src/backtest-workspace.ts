import { canSplitReport, createBacktestSplit } from './backtest-split';
import type { Dataset } from './data';
import { backtestDefaults, setPythonQuantityLimits } from './backtest-defaults';
import { backtestSampleDates, fillBacktestRangeOptions, isBacktestSampleRange, visibleBacktestRange } from './backtest-sample-range';
import type { EvaluationRequest } from './backtest-performance';
import { supertrendBacktestLabels } from './backtest-preset-labels';
import { createBacktestCsvImport } from './backtest-csv-import';
import { createBacktestExperiments } from './backtest-experiments';
import { createBacktestWorkspaceReport } from './backtest-workspace-report';
import { workbenchHost as desktopBridge } from './workbench-host';
import { invokeResearch } from './research-client';
import { marketPeriodLabel, marketPeriods, marketSelection } from './market-feed';
import type { MarketSelection } from './market-feed';
import { freezeResearchSample, researchMarketArgs } from './research-coverage';
import { fillStockSourceOptions, freezeStockHistory, isOnlineStockSource, showStockSourceCoverage, stockSourceCapabilities, stockSourceLabel } from './stock-history';
import { chartResearchSample, loadResearchSample, observedResearchDates, observedResearchRange, sampleBounds, sampleDate } from './research-sample';
import type { ChartObservation, ResearchSample } from './research-sample';
import { createSavedHistoryPicker } from './saved-history-picker';
import type { StoredRun } from './research-workspace';
import { createHistoryFilters, historyRunMetadata, type HistoryRun } from './research-history';
import { createPineEditor } from './pine-editor';
import { createParameterField } from './parameters';
import { maxScriptSize, newStrategySource } from './pine';
import { inspectPineStrategy } from './pine-worker-client';
import type { PineInputValue } from './pine';
import { parsePineTradeProperties, type PineTradeProperties } from './pine-trade-properties';
import { pythonRiskFields, pythonRiskKeys, type PythonRiskField } from './python-backtest-execution';
import { getLocale, onLocaleChange, t, translateChrome, translateLabel } from './i18n';
import './backtest-workspace.css';

const riskFields = [
  { name: 'margin_long', label: ['多头保证金 (%)', 'Long margin (%)'] },
  { name: 'margin_short', label: ['空头保证金 (%)', 'Short margin (%)'] },
  { name: 'margin_warning_pct', label: ['距强平价预警 (%)', 'Liquidation distance warning (%)'], max: 100 },
  { name: 'stop_loss_pct', label: ['持仓止损 (%)', 'Position stop loss (%)'], max: 100 },
  { name: 'take_profit_pct', label: ['持仓止盈 (%)', 'Position take profit (%)'] },
  { name: 'max_drawdown_pct', label: ['收盘净值回撤停机 (%)', 'Closing drawdown halt (%)'], max: 100 },
] as const;

const evaluationLabels = {
  window: ['计分与预热', 'Scoring and warm-up'],
  scoreFrom: ['计分起点（UTC）', 'Scoring start (UTC)'],
  scoreTo: ['计分终点，不含（UTC）', 'Scoring end, exclusive (UTC)'],
  warmup: ['计分前预热 K 线数', 'Warm-up bars before scoring'],
  trainingFrom: ['训练起点（UTC）', 'Training start (UTC)'],
  trainingTo: ['训练终点，不含（UTC）', 'Training end, exclusive (UTC)'],
  note: ['样本范围须包含预热 K 线。把选参用过的日期记为训练范围，并选一段独立的区间计分。', 'Include the warm-up bars in the sample. Record the dates used for parameter selection and score on a separate period.'],
} as const;
const evaluationCopy = (key: keyof typeof evaluationLabels) =>
  `<span data-evaluation-copy="${key}" data-i18n-ignore>${translateLabel(evaluationLabels[key])}</span>`;

const starter = `${newStrategySource('我的策略', 10_000, true)}

fast = ta.sma(close, input.int(3, "快线周期", minval = 2))
slow = ta.sma(close, input.int(7, "慢线周期", minval = 3))
direction = input.string("仅做多", "交易方向", options = ["仅做多", "仅做空", "双向"])
crossUp = ta.crossover(fast, slow)
crossDown = ta.crossunder(fast, slow)

if barstate.isconfirmed
    if crossUp
        if direction == "仅做空"
            strategy.close("Short")
        else
            strategy.entry("Long", strategy.long)
    if crossDown
        if direction == "仅做多"
            strategy.close("Long")
        else
            strategy.entry("Short", strategy.short)
`;

type Inputs = Record<string, PineInputValue>;
export interface WorkspaceStrategy { id: string; name: string; source: string; parameters?: Inputs; builtin?: boolean }
export interface WorkspaceChartContext {
  id: string;
  label: string;
  dataset: Dataset;
  market?: MarketSelection;
  csvId?: string;
  strategy?: WorkspaceStrategy;
  preview?: StoredRun;
  sample?: ResearchSample;
  followsRange?: boolean;
  visibleRange?: ChartObservation;
  tickSize?: number;
  python?: Record<string, string>;
}

interface DraftSummary { draft_id: string; revision: number; name: string }
interface DraftRevision extends DraftSummary {
  base_run_id?: string;
  source: string;
  parameters: Inputs;
  execution?: { tick_size?: number; trade_properties?: PineTradeProperties; evaluation?: EvaluationRequest };
}
export interface CsvWorkspaceDataset {
  dataset_id: string;
  label: string;
  symbol?: string | null;
  period: string;
  bars: number;
  first_bar: string;
  last_bar: string;
  csv?: { file_name?: string; tick_size?: number };
}

const pythonStrategies = [
  { id: 'sma-cross', name: 'Python · SMA 交叉' }, { id: 'ema-cross', name: 'Python · EMA 交叉' },
] as const;
const reportOrigin = (record: StoredRun) => !record.id.startsWith('preview:');
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function createIndependentBacktest(options: {
  chart: HTMLElement;
  capture(): WorkspaceChartContext;
  strategies(): WorkspaceStrategy[];
  compare(run: StoredRun): void;
}) {
  const root = document.createElement('main');
  root.className = 'independent-backtest';
  root.id = 'independent-backtest';
  root.hidden = true;
  root.innerHTML = `
    <header class="independent-backtest-header">
      <div><button type="button" class="button subtle" data-btw="return">← 返回图表</button><h1 data-i18n>策略回测</h1></div>
      <div><button type="button" class="button" data-btw="experiments">参数与成本实验</button><button type="button" class="button" data-btw="history">历史回测</button><button type="button" class="button" data-btw="new">新建回测</button>
        <label class="backtest-auto-replay"><input type="checkbox" data-btw="auto-replay">运行后回放</label>
        <button type="button" class="button primary" data-btw="run">运行回测</button></div>
    </header>
    <p class="meta" data-btw="status" role="status" hidden></p>
    <p class="meta" data-btw="stale" role="status" hidden>配置已修改 · 当前显示原报告</p>
    <div class="independent-backtest-columns">
      <form data-btw="setup" class="independent-backtest-setup backtest-form">
        <header><h2 data-i18n>实验配置</h2><button type="button" class="button subtle" data-btw="collapse">收起配置</button></header>
        <fieldset data-btw="settings">
          <label>数据来源<select data-btw="source"><option value="chart">当前图表</option><option value="market">在线历史行情</option><option value="saved">本机行情</option><option value="csv">本地 CSV</option><option value="archive" hidden>原报告的冻结快照</option></select></label>
          <p data-btw="chart-label" class="meta"></p>
          <p data-btw="archive-label" class="meta" hidden></p>
          <div class="independent-backtest-fields" data-btw="market-fields" hidden>
            <label>行情来源<select data-btw="provider" aria-describedby="backtest-stock-source-coverage"></select></label>
            <label>证券代码<input data-btw="symbol" maxlength="32" spellcheck="false"></label>
            <label data-btw="period-field">行情周期<select data-btw="period"></select></label>
            <p class="meta" data-btw="fixed-period" data-i18n-ignore hidden></p>
            <div id="backtest-stock-source-coverage" data-btw="provider-coverage" class="stock-source-coverage meta" aria-live="polite" data-i18n-ignore></div>
            <p data-btw="provider-notice" class="stock-source-notice meta" role="status" data-i18n-ignore hidden></p>
          </div>
          <div class="saved-history-picker" data-btw="saved-fields" hidden>
            <label>行情来源<select data-history-source>
              <option value="longbridge">长桥 · 不复权</option>
              <option value="longbridge-forward">长桥 · 前复权</option>
              <option value="tencent">腾讯行情</option>
              <option value="yahoo">Yahoo Finance</option>
              <option value="csv">本地 CSV</option>
            </select></label>
            <label>筛选标的<input data-history-query type="search" placeholder="AAPL.US" maxlength="64"></label>
            <label>本机数据集<select data-history-data></select></label>
            <p class="meta" data-history-summary role="status" data-i18n-ignore></p>
            <div class="independent-backtest-actions">
              <button type="button" class="button subtle" data-history-prev>上一页</button>
              <button type="button" class="button subtle" data-history-next>下一页</button>
            </div>
          </div>
          <div data-btw="csv-fields" hidden>
            <label>筛选标的<input data-btw="csv-filter" type="search" placeholder="AAPL.US"></label>
            <label>已导入的标的<select data-btw="csv"></select></label><p class="meta" data-btw="csv-summary"></p>
            <p class="meta" data-i18n>从本机文件读取。覆盖、周期和复权口径由导入文件决定。</p>
            <button type="button" class="button" data-btw="import">批量导入 CSV…</button>
            <button type="button" class="button subtle" data-btw="guide">CSV 格式说明</button>
          </div>
          <div data-btw="dates">
            <label>回测区间<select data-btw="range" data-i18n-ignore></select></label>
            <div class="independent-backtest-fields"><label>起始日期<input type="date" data-btw="from"></label><label>结束日期<input type="date" data-btw="through"></label></div>
          </div>
          <details data-btw="evaluation-fields"><summary>${evaluationCopy('window')}</summary>
            <div class="independent-backtest-fields">
              <label>${evaluationCopy('scoreFrom')}<input type="datetime-local" step="0.001" data-btw="score-from"></label>
              <label>${evaluationCopy('scoreTo')}<input type="datetime-local" step="0.001" data-btw="score-to"></label>
              <label>${evaluationCopy('warmup')}<input type="number" min="0" max="30000" step="1" value="0" data-btw="warmup"></label>
              <label>${evaluationCopy('trainingFrom')}<input type="datetime-local" step="0.001" data-btw="training-from"></label>
              <label>${evaluationCopy('trainingTo')}<input type="datetime-local" step="0.001" data-btw="training-to"></label>
            </div>
            <p class="meta">${evaluationCopy('note')}</p>
          </details>
          <hr>
          <label data-btw="strategy-picker-field">策略<select data-btw="strategy"></select></label>
          <p class="meta" data-btw="loading-inputs" role="status" hidden>正在读取策略参数…</p>
          <label data-btw="revision-field" hidden>草稿修订<select data-btw="revision"></select></label>
          <div class="independent-backtest-actions"><button type="button" class="button" data-btw="new-strategy">新建 Pine…</button><button type="button" class="button subtle" data-btw="edit-strategy">复制并编辑</button></div>
          <details open data-btw="parameter-section"><summary>策略参数</summary><div class="independent-backtest-fields" data-btw="inputs"></div><p class="meta" data-btw="input-status" role="status"></p></details>
          <details open data-btw="funding"><summary tabindex="-1">资金与仓位</summary>
            <p class="meta" data-btw="funding-loading" role="status" hidden>正在读取策略参数…</p>
            <div class="independent-backtest-funding-fields" data-btw="funding-fields">
              <label data-btw="mode-field">取值方式<select data-btw="mode"><option value="script">跟随脚本</option><option value="draft" hidden data-i18n-ignore></option><option value="override">覆盖本次回测</option></select></label>
              <div class="independent-backtest-fields" data-btw="trade-controls">
                <label>初始资金<input name="capital" type="number" min="0.01" max="10000000000" step="any"></label>
                <label>数量类型<select name="quantity-type"><option value="fixed">固定数量</option><option value="cash">固定金额</option><option value="percent_of_equity">权益百分比</option></select></label>
                <label><span data-btw="quantity-label" data-i18n-ignore></span><input name="quantity" type="number" min="0.00000001" max="10000000000" step="any"></label>
                <label>手续费类型<select name="commission-type"><option value="percent">成交金额百分比</option><option value="cash_per_order">每单固定</option><option value="cash_per_contract">每单位固定</option></select></label>
                <label><span data-btw="fee-label">手续费 (%)</span><input name="commission" type="number" min="0" step="any"></label>
                <label>滑点 (tick)<input name="slippage" type="number" min="0" step="1"></label>
                <label>模拟最小变动价位<input name="tick" type="number" min="0.000000000001" step="any"></label>
              </div><p class="meta" data-btw="trade-note"></p>
            </div>
          </details>
          <details open data-btw="risk-fields"><summary>风险控制</summary>
            <div class="independent-backtest-fields">
              ${riskFields.map(setting => `<label data-risk-setting="${setting.name}"><span data-risk-label="${setting.name}" data-i18n-ignore></span><input name="${setting.name}" type="number" min="0" ${'max' in setting ? `max="${setting.max}"` : ''} step="any"></label>`).join('')}
            </div>
            <p class="meta" data-btw="risk-note" data-i18n-ignore></p>
          </details>
        </fieldset>
      </form>
      <section class="independent-backtest-content" aria-label="回测详情">
        <div class="independent-backtest-actions"><button type="button" class="button" data-btw="expand" hidden>展开配置</button><button type="button" class="button subtle" data-btw="source-toggle" aria-expanded="false" aria-controls="backtest-source-pane">显示脚本</button><button type="button" class="button" data-btw="rerun" hidden>按原设置复跑</button><button type="button" class="button" data-btw="continue" hidden>用原快照继续研究</button><button type="button" class="button" data-btw="compare" hidden>对照回测</button><button type="button" class="button" data-btw="experiment" hidden>从此报告建立实验</button><button type="button" class="button subtle" data-btw="browser" hidden>在浏览器打开报告</button></div>
        <div class="independent-backtest-results" data-btw="results">
          <div data-btw="report"></div>
          <div role="separator" tabindex="0" data-btw="divider" aria-orientation="vertical" aria-controls="backtest-source-pane" hidden></div>
          <section class="independent-backtest-source" id="backtest-source-pane" data-btw="source-pane" aria-label="Pine" hidden>
            <p class="meta" data-btw="identity" data-i18n-ignore></p>
            <div data-btw="original">
              <header><h2 id="backtest-source-title" data-btw="source-title"></h2><span class="meta" data-btw="source-name" data-i18n-ignore></span></header>
              <div class="independent-backtest-actions">
                <button type="button" class="button primary" data-btw="resume" hidden></button>
                <button type="button" class="button" data-btw="derive" hidden></button>
              </div>
              <pre data-btw="source-code" tabindex="0" aria-labelledby="backtest-source-title" hidden></pre>
              <p class="meta" data-btw="source-note" data-i18n-ignore hidden></p>
            </div>
            <section class="independent-backtest-editor" data-btw="editor" aria-label="策略编辑器" hidden>
              <header>
                <h2 data-i18n>候选草稿</h2>
                <p class="meta" id="independent-pine-status" role="status"></p>
                <button type="button" class="button subtle" data-btw="close-editor">查看原稿</button>
              </header>
              <p class="meta" data-btw="candidate-origin" data-i18n-ignore></p>
              <label>策略名称<input data-btw="draft-name" maxlength="80"></label>
              <div class="independent-backtest-actions"><span id="independent-pine-label" data-i18n>Pine 源码</span><button type="button" class="button subtle" data-btw="open-pine">打开 .pine</button><input type="file" data-btw="pine-file" accept=".pine,.txt,text/plain" hidden></div>
              <div data-btw="editor-host" data-i18n-ignore></div>
              <div class="independent-backtest-actions"><button type="button" class="button" data-btw="save-draft">保存草稿</button><button type="button" class="button primary" data-btw="run-draft">保存并回测</button></div>
            </section>
          </section>
        </div>
      </section>
    </div>
    <dialog data-btw="replace-dialog">
      <form method="dialog">
        <p data-i18n>替换候选会丢失未保存的修改。</p>
        <div class="independent-backtest-actions">
          <button value="cancel" class="button" autofocus data-i18n>继续编辑</button>
          <button value="discard" class="button" data-i18n>放弃修改并替换</button>
        </div>
      </form>
    </dialog>
    <dialog data-btw="history-dialog" aria-labelledby="independent-history-title">
      <header><h2 id="independent-history-title" data-i18n>历史回测</h2><button type="button" class="button" data-btw="close-history">关闭</button></header>
      <form data-btw="history-form"><label>运行 ID<input data-btw="history-id" maxlength="128" required></label><button class="button primary" type="submit">打开</button></form>
      <p class="meta" data-btw="history-status" role="status"></p><ul data-btw="history-list"></ul>
      <div class="independent-backtest-actions"><button type="button" class="button" data-btw="prev-history">上一页</button><button type="button" class="button" data-btw="next-history">下一页</button></div>
    </dialog>`;
  options.chart.after(root);
  const find = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-btw="${name}"]`)!;
  const button = (name: string) => find<HTMLButtonElement>(name);
  const select = (name: string) => find<HTMLSelectElement>(name);
  const field = (name: string) => find<HTMLInputElement>(name);
  const setup = find<HTMLFormElement>('setup');
  const source = select('source');
  const sampleRange = select('range');
  const picker = select('strategy');
  const csvPicker = select('csv');
  const provider = select('provider');
  const savedHistory = createSavedHistoryPicker(find('saved-fields'), setAvailableRange);
  fillStockSourceOptions(provider);
  const draftRevision = select('revision');
  const mode = select('mode');
  const phase = find('status');
  const report = createBacktestWorkspaceReport(find('report'));
  const experiments = createBacktestExperiments(root, openRecord);
  const historyDialog = find<HTMLDialogElement>('history-dialog');
  const historyFilters = createHistoryFilters(find('history-status'), () => { historyOffset = 0; void listHistory(); });
  const editorStatus = root.querySelector<HTMLElement>('#independent-pine-status')!;
  const control = (name: string) => setup.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  const numberValue = (name: string) => (control(name) as HTMLInputElement).valueAsNumber;
  const knownStrategies = new Map<string, WorkspaceStrategy>();
  let dataSets: CsvWorkspaceDataset[] = [];
  let context: WorkspaceChartContext;
  let run: StoredRun | undefined;
  let frozenRun: StoredRun | undefined;
  let activeDraft: DraftRevision | undefined;
  let draftHead: number | undefined;
  let editorDraft: DraftRevision | undefined;
  let editorExecution: DraftRevision['execution'];
  let inputControls: ReturnType<typeof createParameterField>[] = [];
  let inspection: Awaited<ReturnType<typeof inspectPineStrategy>> | undefined;
  let inputError: unknown;
  let inspectToken = 0;
  let draftToken = 0;
  let draftListToken = 0;
  let catalogToken = 0;
  let historyToken = 0;
  let historyOffset = 0;
  let busy = false;
  let selecting = false;
  let changed = false;
  let initialized = false;
  let opener: HTMLElement | undefined;
  let chartScroll: { left: number; top: number } | undefined;
  let restoreSetupOnClose: boolean | undefined;
  let editor: ReturnType<typeof createPineEditor> | undefined;
  let loadedSource = '';
  let candidateOrigin = '';
  let candidateBase: string | undefined;
  let dirty = false;
  const layoutSplit = createBacktestSplit(find('results'), find('divider'), find('source-pane'));
  let inspectPending: Promise<void> = Promise.resolve();
  let lastImportedId = '';
  let availableDates: { first?: string; last?: string } = {};

  const importer = createBacktestCsvImport(root, async (sample) => {
    const item = await invokeResearch<CsvWorkspaceDataset>('import_csv_dataset', { ...sample });
    lastImportedId = item.dataset_id;
  }, { async onComplete(imported) {
    if (!imported) return;
    field('csv-filter').value = '';
    setSource('csv');
    await refreshCsv(lastImportedId);
    setCsvRange();
    markChanged();
  } });

  const markets = Object.keys(marketPeriods) as Array<keyof typeof marketPeriods>;
  const fillPeriods = () => {
    const current = select('period').value;
    const periods = context?.market && !markets.includes(context.market.period as keyof typeof marketPeriods)
      ? [...markets, context.market.period] : markets;
    select('period').replaceChildren(...periods.map(value => new Option(t(marketPeriodLabel(value)), value)));
    select('period').value = periods.some(value => value === current) ? current : context?.market?.period ?? '1D';
  };
  fillPeriods();

  function showMessage(message: string, error = false) {
    phase.textContent = message;
    phase.dataset.error = String(error);
    phase.hidden = !message;
  }

  function showProviderNotice(message = '') {
    const notice = find('provider-notice');
    notice.textContent = message;
    notice.hidden = !message;
  }

  function markChanged() {
    showProviderNotice();
    changed = true;
    find('stale').hidden = !run;
  }

  function updateAvailability() {
    find<HTMLFieldSetElement>('settings').disabled = busy;
    find('loading-inputs').hidden = !selecting;
    find('strategy-picker-field').hidden = selecting && !picker.options.length;
    find('funding-loading').hidden = !selecting;
    for (const section of ['parameter-section', 'funding-fields', 'risk-fields']) find(section).hidden = selecting;
    button('run').disabled = !desktopBridge || busy || selecting || !picker.value;
    field('auto-replay').disabled = busy;
    button('history').disabled = !desktopBridge || busy;
    button('experiments').disabled = button('history').disabled;
    button('new').disabled = busy;
    button('import').disabled = !desktopBridge || busy;
    button('new-strategy').disabled = !desktopBridge || busy;
    button('save-draft').disabled = button('run-draft').disabled = !desktopBridge || busy || selecting;
    button('open-pine').disabled = busy;
    field('draft-name').disabled = busy;
    editor?.setReadOnly(busy);
    button('derive').disabled = button('edit-strategy').disabled = busy || selecting || !desktopBridge;
    button('close-editor').disabled = busy;
    button('resume').disabled = busy;
    button('run').textContent = t(editing() ? '保存并回测' : dirty ? '运行已选配置' : '运行回测');
    button('rerun').hidden = !run || !reportOrigin(run) || editing();
    button('rerun').disabled = busy || !desktopBridge;
    button('browser').hidden = button('rerun').hidden;
    button('browser').disabled = busy || !desktopBridge;
    button('experiment').hidden = button('rerun').hidden || run?.strategy_kind === 'python';
    button('experiment').disabled = button('rerun').disabled;
    button('continue').hidden = button('experiment').hidden || !run?.pine_source;
    button('continue').disabled = button('rerun').disabled;
    button('compare').hidden = button('rerun').hidden;
    button('compare').disabled = button('rerun').disabled;
  }

  async function work(action: () => Promise<void>) {
    if (busy || !desktopBridge) return;
    busy = true;
    updateAvailability();
    try { await action(); }
    catch (error) { showMessage(reason(error), true); }
    finally { busy = false; updateAvailability(); }
  }

  function renderStrategySource() {
    if (!context) return;
    const configured = activeDraft ?? knownStrategies.get(picker.value) ?? context.strategy;
    const previewScript = run && !reportOrigin(run) && context.preview?.id === run.id ? context.strategy : undefined;
    const code = run ? run.pine_source ?? previewScript?.source : isPython() ? undefined : configured?.source;
    const template = run?.strategy_kind === 'python' ? run.parameters?.template
      : !run ? (picker.value ? isPython() ? picker.value : undefined : context.python?.template) : undefined;
    const python = pythonStrategies.find(item => item.id === template);
    const displayName = run?.name ?? configured?.name;
    const builtin = previewScript?.builtin || (!run && configured && 'builtin' in configured && configured.builtin);
    const localizedName = builtin && code && displayName ? supertrendBacktestLabels(displayName, code)?.name ?? t(displayName) : displayName;
    const archived = run && reportOrigin(run) ? run : undefined;
    find('identity').textContent = archived
      ? [t('当前报告'), archived.id, archived.draft_revision && 'r' + archived.draft_revision].filter(Boolean).join(' · ')
      : t(run ? '图表预览' : '配置脚本');
    find('source-title').textContent = t(archived ? '报告脚本' : run ? '图表预览' : '配置脚本');
    const origin = candidateBase && candidateBase === archived?.id ? t('源自当前报告')
      : candidateBase ? t('候选来源') + ' · ' + candidateBase : candidateOrigin;
    find('candidate-origin').textContent = [origin, t('按当前配置回测')].filter(Boolean).join(' · ');
    button('derive').hidden = !code || Boolean(python);
    button('derive').textContent = t(archived ? '派生草稿并编辑' : '复制并编辑');
    button('resume').hidden = !editor;
    button('resume').textContent = [t('继续编辑'), field('draft-name').value, dirty ? t('有未保存的编辑') : ''].filter(Boolean).join(' · ');
    find('source-name').textContent = (python && t(python.name)) ?? localizedName ?? '';
    const pre = find('source-code');
    if (pre.textContent !== (code ?? '')) {
      pre.textContent = code ?? '';
      pre.scrollTop = pre.scrollLeft = 0;
    }
    pre.hidden = !code;
    const note = find('source-note');
    note.hidden = Boolean(code);
    note.textContent = t(python ? '此回测使用 Python 模板。' : run ? '此报告未保存 Pine 源码。' : '选择一份 Pine 策略查看源码。');
  }

  function setSourcePane(open: boolean, focus = false) {
    const pane = find('source-pane');
    renderStrategySource();
    pane.hidden = !open;
    const dividerLabel = t('脚本宽度，左右键调整，回车或双击复位');
    find('divider').setAttribute('aria-label', dividerLabel);
    find('divider').title = dividerLabel;
    layoutSplit();
    updateAvailability();
    const toggle = button('source-toggle');
    toggle.textContent = t(open ? '收起脚本' : '显示脚本') + (!open && dirty ? ' · ' + t('有未保存的编辑') : '');
    toggle.setAttribute('aria-expanded', String(open));
    if (!open && focus) toggle.focus({ preventScroll: true });
    if (open && focus) {
      const code = find('source-code');
      pane.scrollIntoView({ block: 'nearest' });
      if (editing()) editor?.focus();
      else if (!code.hidden) code.focus({ preventScroll: true });
    }
  }

  function setRun(record?: StoredRun) {
    run = record;
    changed = false;
    find('stale').hidden = true;
    report.set(record);
    renderStrategySource();
    updateAvailability();
  }

  function setSource(kind: 'chart' | 'market' | 'saved' | 'csv' | 'archive') {
    source.value = kind;
    showProviderNotice();
    find('market-fields').hidden = kind !== 'market';
    find('saved-fields').hidden = kind !== 'saved';
    if (kind === 'saved') savedHistory.open(context.dataset.stockData?.source ?? (context.csvId ? 'csv' : context.market && 'longbridge'));
    else savedHistory.close();
    find('csv-fields').hidden = kind !== 'csv';
    find('chart-label').hidden = kind !== 'chart';
    find('archive-label').hidden = kind !== 'archive';
    find('dates').hidden = kind === 'archive';
    sampleRange.querySelector<HTMLOptionElement>('[value="all"]')!.hidden = kind === 'market';
    sampleRange.querySelector<HTMLOptionElement>('[value="visible"]')!.hidden = kind !== 'chart';
    if (kind !== 'chart' && sampleRange.value === visibleBacktestRange) sampleRange.value = backtestDefaults().sampleRange;
    if (kind === 'market' && sampleRange.value === 'all') sampleRange.value = '1Y';
    find('archive-label').textContent = frozenRun
      ? [frozenRun.dataset.name, frozenRun.period, frozenRun.snapshot_id].filter(Boolean).join(' · ')
      : '';
    const provenance = context?.dataset.stockData;
    find('chart-label').textContent = [context?.label, context?.dataset.cadenceLabel && t(context.dataset.cadenceLabel),
      provenance && stockSourceLabel(provenance.source)].filter(Boolean).join(' · ');
    syncProviderFields();
  }

  function syncProviderFields() {
    showStockSourceCoverage(provider.value, 'backtest', find('provider-coverage'), field('symbol'));
    const period = select('period');
    const fixedPeriod = isOnlineStockSource(provider.value) ? stockSourceCapabilities(provider.value).fixedPeriod : undefined;
    find('period-field').hidden = Boolean(fixedPeriod);
    const summary = find('fixed-period');
    summary.hidden = !fixedPeriod;
    summary.textContent = fixedPeriod ? [t('行情周期'), t(marketPeriodLabel(fixedPeriod))].join(' · ') : '';
    if (fixedPeriod) period.value = fixedPeriod;
  }

  function setRange(first?: string, last?: string) {
    field('from').value = first?.slice(0, 10) ?? '';
    field('through').value = last?.slice(0, 10) ?? '';
  }

  function setAvailableRange(first?: string, last?: string) {
    availableDates = { first, last };
    if (!isBacktestSampleRange(sampleRange.value) && sampleRange.value !== visibleBacktestRange) sampleRange.value = backtestDefaults().sampleRange;
    if (source.value === 'market' && sampleRange.value === 'all') sampleRange.value = '1Y';
    applyRange();
  }

  function applyRange() {
    const choice = sampleRange.value;
    const dates = choice === visibleBacktestRange && source.value === 'chart'
      ? observedResearchDates(observedResearchRange(context.dataset, context.visibleRange))
      : isBacktestSampleRange(choice) ? backtestSampleDates(choice, availableDates.first, availableDates.last) : undefined;
    if (!dates) return;
    setRange(dates.from, dates.through);
  }

  function setSourceRange() {
    if (source.value === 'csv') setCsvRange();
    else if (source.value === 'chart') {
      const candles = context.dataset.candles;
      setAvailableRange(candles[0] && sampleDate(candles[0].time), candles.at(-1) && sampleDate(candles.at(-1)!.time));
    } else if (source.value === 'market') setAvailableRange(undefined, sampleDate(Date.now() / 1000));
  }

  function setCsvRange() {
    const selected = dataSets.find(item => item.dataset_id === csvPicker.value);
    find('csv-summary').textContent = selected ? `${selected.first_bar.slice(0, 10)} — ${selected.last_bar.slice(0, 10)} · ${selected.bars} ${t('根 K 线')}` : '';
    if (selected) setAvailableRange(selected.first_bar, selected.last_bar);
    const tick = selected?.csv?.tick_size;
    (control('tick') as HTMLInputElement).placeholder = tick === undefined ? '' : String(tick);
  }

  function showCsvChoices(preferred: string) {
    const query = field('csv-filter').value.trim().toUpperCase();
    const records = query ? dataSets.filter(item => `${item.symbol ?? ''} ${item.label} ${item.period}`.toUpperCase().includes(query)) : dataSets;
    csvPicker.replaceChildren(new Option(t('选择本地数据'), ''), ...records.map(item => new Option(
      `${item.symbol ?? item.label} · ${item.period} · ${item.first_bar.slice(0, 10)} — ${item.last_bar.slice(0, 10)}`, item.dataset_id)));
    csvPicker.value = records.some(item => item.dataset_id === preferred) ? preferred : records[0]?.dataset_id ?? '';
    if (source.value === 'csv' && (csvPicker.value !== preferred || !find('csv-summary').textContent)) setCsvRange();
  }

  async function refreshCsv(preferred = csvPicker.value) {
    if (!desktopBridge) return;
    const token = ++catalogToken;
    const records: CsvWorkspaceDataset[] = [];
    for (let offset = 0; ;) {
      const page = await invokeResearch<{ datasets: CsvWorkspaceDataset[]; total: number }>('list_csv_datasets', { limit: 100, offset });
      if (token !== catalogToken) return;
      records.push(...page.datasets);
      offset += page.datasets.length;
      if (!page.datasets.length || offset >= page.total) break;
    }
    dataSets = records;
    showCsvChoices(preferred);
  }

  function strategyOptionGroup(title: string, entries: { id: string; name: string }[]) {
    const group = document.createElement('optgroup');
    group.label = t(title);
    for (const entry of entries) {
      const option = new Option(entry.name, entry.id);
      option.dataset.i18nIgnore = '';
      group.append(option);
    }
    return group;
  }

  function localizeStrategyOptions() {
    for (const option of picker.options) {
      const strategy = knownStrategies.get(option.value);
      if (strategy?.builtin) {
        option.textContent = supertrendBacktestLabels(strategy.name, strategy.source)?.name ?? t(strategy.name);
      }
    }
  }

  async function refreshStrategies(preferred = picker.value) {
    const token = ++draftListToken;
    const entries = options.strategies();
    if (context?.strategy) entries.unshift(context.strategy);
    let drafts: DraftSummary[] = [];
    if (desktopBridge) {
      do {
        const page = await invokeResearch<{ drafts: DraftSummary[]; total: number }>('list_drafts', { limit: 100, offset: drafts.length });
        if (token !== draftListToken) return;
        drafts.push(...page.drafts);
        if (drafts.length >= page.total || !page.drafts.length) break;
      } while (true);
    }
    knownStrategies.clear();
    for (const entry of entries) if (!knownStrategies.has(entry.id)) knownStrategies.set(entry.id, entry);
    picker.replaceChildren(
      strategyOptionGroup('内置策略', [...knownStrategies.values()].filter(item => item.builtin)),
      strategyOptionGroup('个人策略', [...knownStrategies.values()].filter(item => !item.builtin)),
      strategyOptionGroup('我的草稿', drafts.map(item => ({ id: item.draft_id, name: `${item.name} · r${item.revision}` }))),
      strategyOptionGroup('Python 模板', [...pythonStrategies]),
    );
    localizeStrategyOptions();
    if (Array.from(picker.options).some(item => item.value === preferred)) picker.value = preferred;
    else if (context?.strategy && knownStrategies.has(context.strategy.id)) picker.value = context.strategy.id;
    else picker.value = Array.from(picker.options)[0]?.value ?? '';
  }

  function showInputs(parameters: Inputs = {}, displayTitle?: (title: string) => string) {
    inputControls = (inspection?.inputs ?? []).map(input => {
      const item = createParameterField(input, true, displayTitle);
      if (Object.hasOwn(parameters, input.id)) item.write(parameters[input.id]);
      return item;
    });
    find('inputs').replaceChildren(...inputControls.map(item => item.row));
    if (isPython()) {
      for (const [name, label, value] of [['fast', '快线周期', '12'], ['slow', '慢线周期', '26']]) {
        const wrapper = document.createElement('label');
        const input = document.createElement('input');
        input.name = name; input.type = 'number'; input.min = '2'; input.max = '500'; input.step = '1'; input.value = value;
        wrapper.append(t(label), input);
        find('inputs').append(wrapper);
      }
    }
  }

  function isPython() { return pythonStrategies.some(item => item.id === picker.value); }

  function showTrading(reset: boolean) {
    const python = isPython();
    const draftMode = mode.options[1];
    draftMode.hidden = !activeDraft?.execution?.trade_properties;
    draftMode.textContent = translateLabel(['沿用草稿设置', 'Use saved draft settings']);
    const props = mode.value === 'script' ? inspection?.tradeProperties
      : { ...inspection?.tradeProperties, ...activeDraft?.execution?.trade_properties };
    find('mode-field').hidden = python;
    for (const name of ['commission-type', 'slippage', 'tick']) {
      const input = control(name);
      input.closest('label')!.hidden = input.disabled = python;
    }
    const defaults = backtestDefaults().python;
    for (const setting of riskFields) {
      const input = control(setting.name) as HTMLInputElement;
      const templateRisk = pythonRiskKeys.find(name => name === setting.name);
      const marginOnly = python && !templateRisk;
      root.querySelector<HTMLElement>(`[data-risk-setting="${setting.name}"]`)!.hidden = marginOnly;
      input.disabled = marginOnly;
      input.max = (python && templateRisk) ? String(pythonRiskFields[templateRisk].max) : 'max' in setting ? String(setting.max) : '';
      if (reset) input.value = String(python && templateRisk ? defaults[templateRisk]
        : props?.[setting.name] ?? (setting.name === 'margin_warning_pct' ? 10 : ''));
    }
    const quantityCopy: Record<string, readonly [string, string]> = {
      fixed: ['每笔股数或合约数', 'Shares or contracts per order'],
      cash: ['每笔固定金额', 'Cash amount per order'],
      percent_of_equity: ['每笔净值比例 (%)', 'Equity per order (%)'],
    };
    find('risk-note').textContent = translateLabel(python ? [
      '风控按收盘确认，下一根开盘撮合。回撤以账户净值峰值计算，触发后停止新开仓。风控阈值设为 0 时关闭。',
      'Risk checks at close and exits at the next open. Drawdown uses peak equity and halts new entries. Set a threshold to 0 to disable it.',
    ] : [
      '收盘净值回撤达到阈值后停止开仓，下一根撮合。保证金为 0 会关闭对应方向的资金检查。100% 按成交本金检查，费用仍可能触发强平。',
      'Closing drawdown halts entries and exits on the next bar. Zero margin disables funding checks on that side. At 100%, fees can still trigger liquidation.',
    ]);
    for (const setting of riskFields) {
      root.querySelector<HTMLElement>(`[data-risk-label="${setting.name}"]`)!.textContent = translateLabel(setting.label);
    }
    if (reset) {
      control('capital').value = String(python ? defaults.initial_capital : props?.initial_capital ?? '');
      control('quantity').value = String(python ? defaults.quantity : props?.default_qty_value ?? '');
      control('quantity-type').value = python ? defaults.quantity_type : props?.default_qty_type ?? 'fixed';
      control('commission-type').value = props?.commission_type ?? 'percent';
      control('commission').value = String(python ? defaults.commission_percent : props?.commission_value ?? '');
      control('slippage').value = String(props?.slippage ?? '');
    }
    const quantity = control('quantity') as HTMLInputElement;
    const quantityType = control('quantity-type').value;
    const quantityLabel = find('quantity-label');
    if (python) setPythonQuantityLimits(quantityType, quantity, quantityLabel);
    else {
      Object.assign(quantity, { min: '0.00000001', max: '10000000000', step: 'any' });
      quantityLabel.textContent = translateLabel(quantityCopy[quantityType] ?? quantityCopy.fixed);
    }
    const feeLabel = { percent: '手续费 (%)', cash_per_order: '手续费（每单）', cash_per_contract: '手续费（每单位）' };
    find('fee-label').textContent = t(feeLabel[control('commission-type').value as keyof typeof feeLabel] ?? '手续费');
    find('trade-note').textContent = python ? t('现金账户，只做多。金额和比例按信号收盘价换算股数，下一根开盘撮合。') : [
      mode.value === 'override' ? undefined : t('直接修改任一交易或风控参数，即可覆盖本次回测。'),
      inspection?.pineVersion && 'Pine v' + inspection.pineVersion,
      inspection?.currency, inspection?.processOrdersOnClose === undefined ? undefined : t(inspection.processOrdersOnClose ? '收盘撮合' : '下一根开盘撮合'),
      activeDraft?.execution?.trade_properties && mode.value === 'override'
        ? translateLabel(['留空的交易属性沿用草稿设置。脚本指定的委托数量优先。', 'Blank fields inherit the draft settings. Explicit order sizes in the script take priority.'])
        : t('脚本指定的委托数量优先。留空的交易属性沿用脚本。'),
    ].filter(Boolean).join(' · ');
  }

  async function inspect(script: WorkspaceStrategy | DraftRevision | undefined) {
    const token = ++inspectToken;
    inspection = undefined;
    inputError = undefined;
    showInputs();
    showTrading(true);
    if (!script) {
      find('input-status').textContent = isPython() ? '' : t('请选择策略或新建 Pine 草稿。');
      return;
    }
    find('input-status').textContent = t('正在读取策略参数…');
    try {
      const view = await inspectPineStrategy(script.source);
      if (token !== inspectToken) return;
      inspection = view;
      const labels = 'builtin' in script && script.builtin ? supertrendBacktestLabels(script.name, script.source) : undefined;
      showInputs(script.parameters, labels?.input);
      showTrading(true);
      find('input-status').textContent = inputControls.length ? '' : t('此脚本没有可调策略参数。');
    } catch (error) {
      if (token !== inspectToken) return;
      inputError = error;
      find('input-status').textContent = reason(error);
    }
  }

  async function chooseStrategy(revision?: number) {
    const token = ++draftToken;
    const id = picker.value;
    const previousExecution = activeDraft?.execution;
    activeDraft = undefined;
    draftHead = undefined;
    draftRevision.parentElement!.hidden = !id.startsWith('draft_');
    button('edit-strategy').hidden = isPython() || !id;
    button('edit-strategy').textContent = t(id.startsWith('draft_') ? '编辑草稿' : '复制并编辑');
    selecting = true;
    updateAvailability();
    try {
      if (id.startsWith('draft_')) {
        const draft = await invokeResearch<DraftRevision>('get_draft', { draft_id: id, ...(revision ? { revision } : {}) });
        const { revisions } = await invokeResearch<{ revisions: DraftSummary[] }>('list_draft_revisions', { draft_id: id, limit: 100 });
        if (token !== draftToken) return;
        activeDraft = draft;
        const numbers = new Set([draft.revision, ...revisions.map(item => item.revision)]);
        const sorted = [...numbers].sort((a, b) => b - a);
        draftHead = sorted[0];
        draftRevision.replaceChildren(...sorted.map(value => new Option(`r${value}`, String(value))));
        draftRevision.value = String(draft.revision);
        if (draft.revision !== draftHead) button('edit-strategy').textContent = t('复制并编辑');
      }
      if (activeDraft?.execution?.trade_properties) mode.value = 'draft';
      else if (mode.value === 'draft') mode.value = 'script';
      if (activeDraft?.execution?.evaluation || previousExecution?.evaluation) {
        setEvaluationFields(activeDraft?.execution?.evaluation);
      }
      if (activeDraft?.execution?.tick_size !== undefined || previousExecution?.tick_size !== undefined) {
        const tick = activeDraft?.execution?.tick_size ?? context.tickSize;
        control('tick').value = tick === undefined ? '' : String(tick);
      }
      inspectPending = inspect(activeDraft ?? knownStrategies.get(id));
      await inspectPending;
    } catch (error) {
      if (token === draftToken) { inputError = error; showMessage(reason(error), true); }
    } finally {
      if (token === draftToken) {
        selecting = false;
        renderStrategySource();
        updateAvailability();
      }
    }
  }

  function snapshotInputs(): Inputs {
    return Object.fromEntries(inputControls.map(item => {
      const value = item.read();
      if (value === undefined || !item.control.reportValidity()) throw new Error(`${t('策略参数无效')} · ${item.input.title}`);
      return [item.input.id, value];
    }));
  }

  async function freeze() {
    if (source.value === 'archive' && frozenRun) return { snapshot_id: frozenRun.snapshot_id };
    const dates = { from: field('from').value, through: field('through').value };
    if (source.value === 'chart') {
      if (sampleRange.value === visibleBacktestRange) return freezeResearchSample(chartResearchSample(
        context.dataset, context.market, context.csvId, observedResearchRange(context.dataset, context.visibleRange)));
      if (context.csvId) return freezeStockHistory({ source: 'csv', datasetId: context.csvId, ...dates });
    }
    if (source.value === 'saved') return savedHistory.freeze(dates);
    if (source.value === 'csv') {
      if (!csvPicker.value) throw new Error(t('请选择已导入的 CSV 数据。'));
      return freezeStockHistory({ source: 'csv', datasetId: csvPicker.value, ...dates });
    }
    const online = source.value === 'market';
    const selected = online ? provider.value : 'longbridge';
    if (!isOnlineStockSource(selected)) throw new Error(t('请选择行情来源。'));
    const symbol = field('symbol').value;
    const session = stockSourceCapabilities(selected).extendedSessions && symbol.trim().toUpperCase() === context.market?.symbol
      ? context.market.tradeSessions : undefined;
    const market = online ? marketSelection(symbol, select('period').value, session) : context.market;
    if (market && (online || !context.dataset.priceBasis)) {
      showMessage(t('正在读取历史行情…'));
      return freezeStockHistory({ source: selected, selection: market, ...dates }, showProviderNotice);
    }
    const dataset = await loadResearchSample(context.dataset, undefined, { ...dates, period: '' });
    return freezeResearchSample({
      dataset, ...sampleBounds(dates),
      ...(market && dataset.priceBasis === 'forward' ? { market: researchMarketArgs(market), origin: 'forward' as const } : {}),
    });
  }

  function tradeProperties() {
    if (mode.value !== 'override') return undefined;
    const numeric = (name: string) => {
      const input = control(name) as HTMLInputElement;
      if (!input.reportValidity()) throw new Error(t('请检查交易参数。'));
      return input.value === '' ? undefined : input.valueAsNumber;
    };
    const initialCapital = numeric('capital');
    const qty = numeric('quantity');
    const fee = numeric('commission');
    const slippage = numeric('slippage');
    const risk = Object.fromEntries(riskFields.flatMap(({ name }) => {
      const value = numeric(name);
      const inherited = activeDraft?.execution?.trade_properties?.[name] ?? inspection?.tradeProperties[name];
      return value === undefined || value === inherited ? [] : [[name, value]];
    }));
    const inherited = { ...inspection?.tradeProperties, ...activeDraft?.execution?.trade_properties };
    const quantityType = control('quantity-type').value;
    const commissionType = control('commission-type').value;
    return parsePineTradeProperties({
      ...(initialCapital !== undefined ? { initial_capital: initialCapital } : {}),
      ...(qty !== undefined ? { default_qty_value: qty } : {}),
      ...(qty !== undefined || quantityType !== (inherited.default_qty_type ?? 'fixed') ? { default_qty_type: quantityType } : {}),
      ...(fee !== undefined ? { commission_value: fee } : {}),
      ...(fee !== undefined || commissionType !== (inherited.commission_type ?? 'percent') ? { commission_type: commissionType } : {}),
      ...(slippage !== undefined ? { slippage } : {}),
      ...risk,
    });
  }

  function setEvaluationFields(config?: EvaluationRequest) {
    const datetime = (value?: string) => value ? new Date(value).toISOString().slice(0, -1) : '';
    field('score-from').value = datetime(config?.score_from);
    field('score-to').value = datetime(config?.score_to);
    field('training-from').value = datetime(config?.training_from);
    field('training-to').value = datetime(config?.training_to);
    field('warmup').value = String(config?.warmup_bars ?? 0);
  }

  function evaluationRequest(): EvaluationRequest | undefined {
    const utc = (name: string) => {
      const value = field(name).value;
      return value ? `${value}Z` : undefined;
    };
    const score_from = utc('score-from');
    const score_to = utc('score-to');
    const training_from = utc('training-from');
    const training_to = utc('training-to');
    const warmup_bars = field('warmup').value ? field('warmup').valueAsNumber : 0;
    if (!score_from && !score_to && !training_from && !training_to && !warmup_bars) return;
    if (!score_from) throw new Error(translateLabel(['请填写计分起点。', 'Enter the scoring start.']));
    return { score_from, score_to, training_from, training_to, warmup_bars };
  }

  async function openRecord(id: string) {
    const record = await invokeResearch<StoredRun>('get_stored_run', { run_id: id });
    if (!record?.dataset?.candles.length || !record?.result?.strategy) throw new Error(t('该运行缺少可打开的策略报告或行情快照。'));
    closeEditor();
    setRun(record);
    if (!canSplitReport(find('results'))) setSourcePane(false);
    showMessage('');
  }

  async function runSelected() {
    report.pause();
    await inspectPending;
    if (inputError) throw inputError;
    const selected = activeDraft ?? knownStrategies.get(picker.value);
    const python = isPython();
    if (!selected && !python) throw new Error(t('请选择策略或新建 Pine 草稿。'));
    if (!setup.reportValidity()) throw new Error(t('请检查实验配置。'));
    const parameters = snapshotInputs();
    const tick = control('tick').value === '' || python ? undefined : numberValue('tick');
    const properties = python ? undefined : tradeProperties();
    const evaluation = evaluationRequest();
    const pythonInputs = python ? {
      template: picker.value, fast: numberValue('fast'), slow: numberValue('slow'), quantity: numberValue('quantity'),
      initial_capital: numberValue('capital'), commission_percent: numberValue('commission'),
      ...Object.fromEntries(pythonRiskKeys.map((name: PythonRiskField) => [name, numberValue(name) || 0])),
    } : undefined;
    if (pythonInputs && (!Object.values(pythonInputs).slice(1).every(Number.isFinite) || pythonInputs.fast >= pythonInputs.slow)) {
      throw new Error(t('请填写有效的 Python 参数，快线周期必须小于慢线周期。'));
    }
    showProviderNotice();
    showMessage(t('正在冻结行情样本…'));
    const { snapshot_id } = await freeze();
    showMessage(t('正在运行回测并保存结果…'));
    const draft = activeDraft;
    const timing = {
      evaluation: evaluation ?? (draft?.execution?.evaluation ? null : undefined),
      ...(tick !== undefined ? { tick_size: tick } : draft?.execution?.tick_size !== undefined ? { tick_size: null } : {}),
      ...(properties ? { trade_properties: properties }
        : draft?.execution?.trade_properties && mode.value === 'script' ? { trade_properties: {} } : {}),
    };
    const task = pythonInputs ? invokeResearch<{ run_id: string }>('run_python_backtest', {
      snapshot_id, ...pythonInputs, quantity_type: control('quantity-type').value, evaluation,
    })
      : draft ? invokeResearch<{ run_id: string }>('run_workspace_draft_backtest', {
        snapshot_id, draft_id: draft.draft_id, revision: draft.revision, parameters, ...timing,
      }) : invokeResearch<{ run_id: string }>('run_backtest', { snapshot_id, name: selected!.name, source: selected!.source, parameters, ...timing });
    await showCompletedRun((await task).run_id);
  }

  async function showCompletedRun(id: string) {
    await openRecord(id);
    if (!root.hidden && field('auto-replay').checked) report.playReplay();
  }

  function editing() { return !find('source-pane').hidden && !find('editor').hidden; }

  function closeEditor() {
    find('editor').hidden = true;
    find('original').hidden = false;
    renderStrategySource();
    updateAvailability();
  }

  function resumeEditor() {
    find('editor').hidden = false;
    find('original').hidden = true;
    setSourcePane(true, true);
  }

  function replaceCandidate(action: () => void) {
    if (!dirty) return action();
    const dialog = find<HTMLDialogElement>('replace-dialog');
    dialog.returnValue = 'cancel';
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'discard') action();
      else resumeEditor();
    }, { once: true });
    dialog.showModal();
  }

  function edited() {
    dirty = true;
    editorStatus.textContent = t('有未保存的编辑');
  }

  function editStrategy(selected?: WorkspaceStrategy | DraftRevision, origin?: string) {
    if (!editor) editor = createPineEditor(find('editor-host'), {
      inputId: 'independent-pine-source', labelId: 'independent-pine-label', descriptionId: 'independent-pine-status',
      onEdit: edited, onRun: () => { void work(saveAndRun); },
    });
    const draft = selected && 'draft_id' in selected ? selected : undefined;
    editorDraft = draft && draft.revision === draftHead ? draft : undefined;
    editorExecution = draft?.execution;
    candidateBase = draft?.base_run_id;
    candidateOrigin = origin ?? selected?.name ?? t('新策略草稿');
    loadedSource = selected?.source ?? starter;
    editor.load(loadedSource);
    dirty = false;
    field('draft-name').value = selected ? (selected.name + (editorDraft ? '' : t('（副本）'))).slice(0, 80) : t('我的策略');
    editorStatus.textContent = editorDraft ? t('草稿修订') + ' · r' + editorDraft.revision : t('新策略草稿');
    resumeEditor();
  }

  async function saveDraft() {
    if (!editor || !editing()) return;
    const name = field('draft-name').value.trim();
    const nextSource = editor.read(loadedSource);
    if (!name || !nextSource.trim() || nextSource.length > maxScriptSize) throw new Error(t('请填写策略名称和有效长度的 Pine 源码。'));
    // A different source can have different input IDs. Keep saved inputs only for identical source.
    const previous = editorDraft;
    const unchanged = previous && previous.name === name && previous.source === nextSource;
    const saved = unchanged ? previous : previous ? await invokeResearch<DraftRevision>('update_draft', { draft_id: previous.draft_id,
      expected_revision: previous.revision, name, source: nextSource, ...(previous.source === nextSource ? {} : { parameters: {} }) })
      : await invokeResearch<DraftRevision>('create_draft', { name, source: nextSource, ...(editorExecution && { execution: editorExecution }) });
    editorDraft = saved;
    dirty = false;
    loadedSource = nextSource;
    editorStatus.textContent = [t('已保存草稿'), 'r' + saved.revision, !unchanged && t('尚未回测')].filter(Boolean).join(' · ');
    if (unchanged && activeDraft?.draft_id === saved.draft_id && activeDraft.revision === saved.revision) return;
    await refreshStrategies(saved.draft_id);
    await chooseStrategy(saved.revision);
    if (activeDraft?.draft_id !== saved.draft_id || activeDraft.revision !== saved.revision) {
      throw new Error(t('无法载入已保存的草稿修订。'));
    }
    markChanged();
  }

  async function saveAndRun() {
    if (!editing()) return;
    await saveDraft();
    try {
      await runSelected();
      if (editorDraft && run?.draft_id === editorDraft.draft_id && run.draft_revision === editorDraft.revision) {
        editorStatus.textContent = ['r' + editorDraft.revision, t('已回测'), run.id].join(' · ');
      }
    } catch (error) {
      if (editorDraft) editorStatus.textContent = 'r' + editorDraft.revision + ' · ' + reason(error);
      throw error;
    }
  }

  function reset(next: WorkspaceChartContext, showCapturedReport = true) {
    context = next;
    initialized = true;
    draftToken++;
    inspectToken++;
    activeDraft = undefined;
    picker.replaceChildren();
    frozenRun = next.preview && reportOrigin(next.preview) ? next.preview : undefined;
    source.querySelector<HTMLOptionElement>('[value="archive"]')!.hidden = !frozenRun;
    provider.value = next.dataset.stockData?.source ?? 'longbridge';
    sampleRange.value = visibleBacktestRange;
    setSource(frozenRun ? 'archive' : 'chart');
    fillPeriods();
    field('symbol').value = next.market?.symbol ?? (next.dataset.stockData ? next.dataset.name : '');
    select('period').value = next.market?.period || backtestDefaults().samplePeriod || '1D';
    control('tick').value = next.tickSize === undefined ? '' : String(next.tickSize);
    mode.value = 'script';
    setEvaluationFields();
    if (next.sample?.period && Array.from(select('period').options).some(option => option.value === next.sample?.period)) {
      select('period').value = next.sample.period;
    }
    if (!frozenRun && next.market && next.sample?.period && next.sample.period !== next.market.period) setSource('market');
    setSourceRange();
    if ((!next.followsRange || source.value !== 'chart') && (next.sample?.from || next.sample?.through)) {
      sampleRange.value = '';
      setRange(next.sample.from, next.sample.through);
    }
    closeEditor();
    setRun(showCapturedReport ? next.preview : undefined);
    const python = frozenRun?.strategy_kind === 'python'
      ? pythonStrategies.find(item => item.id === frozenRun?.parameters?.template) : undefined;
    loadStrategyChoices(next.python?.template ?? python?.id ?? next.strategy?.id, next.python);
  }

  function loadStrategyChoices(preferred?: string, python?: Record<string, string>) {
    selecting = true;
    updateAvailability();
    const request = refreshStrategies(preferred);
    const token = draftListToken;
    void request.then(async () => {
      if (token !== draftListToken) return;
      await chooseStrategy();
      if (token !== draftListToken || python?.template !== picker.value || !isPython()) return;
      const fields = { fast: 'fast', slow: 'slow', quantity: 'quantity', capital: 'initial_capital',
        'quantity-type': 'quantity_type', commission: 'commission_percent',
        ...Object.fromEntries(pythonRiskKeys.map(name => [name, name])) };
      for (const [controlName, inputName] of Object.entries(fields)) {
        if (python[inputName] !== undefined) control(controlName).value = python[inputName];
      }
      showTrading(false);
    }).catch(error => {
      if (token !== draftListToken) return;
      selecting = false;
      updateAvailability();
      showMessage(reason(error), true);
    });
  }

  function setSetupCollapsed(collapsed: boolean) {
    setup.toggleAttribute('data-collapsed', collapsed);
    button('expand').hidden = !collapsed;
  }

  function close() {
    if (root.hidden) return;
    report.pause();
    root.hidden = true;
    if (restoreSetupOnClose !== undefined) {
      setSetupCollapsed(restoreSetupOnClose);
      restoreSetupOnClose = undefined;
    }
    options.chart.hidden = false;
    delete document.body.dataset.backtestOpen;
    if (chartScroll) window.scrollTo({ ...chartScroll, behavior: 'instant' });
    opener?.focus({ preventScroll: true });
  }

  function open(origin?: HTMLElement, entry: 'workspace' | 'chart' | 'funding' = 'workspace') {
    if (!root.hidden) return;
    const fromChart = entry !== 'workspace';
    const next = options.capture();
    chartScroll = { left: window.scrollX, top: window.scrollY };
    opener = origin;
    root.hidden = false;
    options.chart.hidden = true;
    document.body.dataset.backtestOpen = 'true';
    const changedContext = initialized && context.id !== next.id;
    const preferred = next.python?.template ?? next.strategy?.id;
    const changedStrategy = fromChart && preferred && picker.value && picker.value !== preferred;
    if (!initialized || (!busy && ((changedContext && (fromChart || sampleRange.value === visibleBacktestRange)) || changedStrategy))) reset(next);
    else {
      if (!busy && !changedContext) {
        context = next;
        if (source.value === 'chart' && sampleRange.value === visibleBacktestRange) applyRange();
        if (entry === 'chart' && !editing() && next.preview) setRun(next.preview);
      }
      if (!picker.options.length && !busy) loadStrategyChoices(context.strategy?.id);
    }
    if (fromChart && next.csvId && csvPicker.value !== next.csvId) field('csv-filter').value = '';
    void refreshCsv(fromChart ? next.csvId : (!csvPicker.value ? context?.csvId : undefined)).catch(error => showMessage(reason(error), true));
    if (entry === 'chart') {
      closeEditor();
      restoreSetupOnClose = setup.hasAttribute('data-collapsed');
      setSetupCollapsed(true);
    }
    setSourcePane(entry === 'chart' && canSplitReport(find('results')));
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    button('return').focus({ preventScroll: true });
  }

  const maximize = (origin: HTMLElement) => open(origin, 'chart');

  function openFunding(origin: HTMLElement) {
    open(origin, 'funding');
    setSetupCollapsed(false);
    const funding = find<HTMLDetailsElement>('funding');
    funding.open = true;
    funding.querySelector('summary')?.focus({ preventScroll: true });
    funding.scrollIntoView({ block: 'start' });
  }

  function openImport(origin?: HTMLElement) {
    open(origin);
    setSource('csv');
    importer.open();
  }

  async function listHistory() {
    const token = ++historyToken;
    const status = find('history-status');
    status.textContent = t('正在读取…');
    button('prev-history').disabled = button('next-history').disabled = true;
    try {
      const criteria = historyFilters.args();
      const response = await invokeResearch<{ total: number; runs: HistoryRun[] }>(
        'list_runs', { limit: 20, offset: historyOffset, ...criteria });
      if (token !== historyToken || !historyDialog.open) return;
      const rows = response.runs.map(item => {
        const row = document.createElement('li');
        const action = document.createElement('button');
        action.type = 'button'; action.className = 'button';
        const name = document.createElement('strong');
        name.textContent = item.name;
        const meta = document.createElement('span');
        meta.textContent = historyRunMetadata(item);
        action.append(name, meta);
        action.addEventListener('click', () => openHistoryRecord(item.id));
        row.append(action);
        return row;
      });
      find('history-list').replaceChildren(...rows);
      status.textContent = rows.length ? '' : t(Object.keys(criteria).length ? '没有符合条件的回测。' : '还没有已保存的回测。');
      button('prev-history').disabled = historyOffset === 0;
      button('next-history').disabled = historyOffset + 20 >= response.total;
    } catch (error) { if (token === historyToken) status.textContent = reason(error); }
  }

  function openHistoryRecord(id: string) {
    void work(async () => {
      try { await openRecord(id); historyDialog.close(); }
      catch (error) { find('history-status').textContent = reason(error); }
    });
  }

  setup.addEventListener('submit', event => { event.preventDefault(); });
  setup.addEventListener('input', markChanged);
  setup.addEventListener('change', markChanged);
  source.addEventListener('change', () => {
    setSource(source.value as 'chart' | 'market' | 'saved' | 'csv' | 'archive');
    setSourceRange();
  });
  sampleRange.addEventListener('change', applyRange);
  for (const name of ['from', 'through']) field(name).addEventListener('input', () => {
    sampleRange.value = '';
    if (source.value === 'market' && name === 'through' && field(name).value) availableDates.last = field(name).value;
  });
  provider.addEventListener('change', syncProviderFields);
  csvPicker.addEventListener('change', setCsvRange);
  field('csv-filter').addEventListener('input', () => showCsvChoices(csvPicker.value));
  picker.addEventListener('change', () => { mode.value = 'script'; closeEditor(); void chooseStrategy(); });
  draftRevision.addEventListener('change', () => { closeEditor(); void chooseStrategy(Number(draftRevision.value)); });
  function enableTradeOverrides(event: Event) {
    if (isPython() || mode.value === 'override' || !(event.target instanceof HTMLElement)) return;
    if (!event.target.matches('input[name]:not([name="tick"]), select[name]')) return;
    mode.value = 'override';
    showTrading(false);
  }

  for (const section of ['trade-controls', 'risk-fields']) {
    find(section).addEventListener('input', enableTradeOverrides);
    find(section).addEventListener('change', enableTradeOverrides);
  }
  mode.addEventListener('change', () => showTrading(true));
  control('commission-type').addEventListener('change', () => showTrading(false));
  control('quantity-type').addEventListener('change', () => showTrading(false));
  button('return').addEventListener('click', close);
  button('source-toggle').addEventListener('click', () => setSourcePane(find('source-pane').hidden, true));
  button('new').addEventListener('click', () => {
    showMessage('');
    reset(context, false);
    setSetupCollapsed(false);
    source.focus();
  });
  button('collapse').addEventListener('click', () => { setSetupCollapsed(true); button('expand').focus(); });
  button('expand').addEventListener('click', () => { setSetupCollapsed(false); source.focus(); });
  button('import').addEventListener('click', () => importer.open());
  button('guide').addEventListener('click', () => window.dispatchEvent(new Event('workbench-csv-guide')));
  button('new-strategy').addEventListener('click', () => replaceCandidate(() => editStrategy()));
  button('edit-strategy').addEventListener('click', () => replaceCandidate(() => editStrategy(activeDraft ?? knownStrategies.get(picker.value))));
  button('resume').addEventListener('click', resumeEditor);
  button('close-editor').addEventListener('click', () => { closeEditor(); button('resume').focus(); });
  field('draft-name').addEventListener('input', edited);
  button('derive').addEventListener('click', () => replaceCandidate(() => {
    if (run && reportOrigin(run)) void work(() => forkReport(true));
    else if (run) editStrategy(context.strategy, t('图表预览'));
    else editStrategy(activeDraft ?? knownStrategies.get(picker.value));
  }));
  button('open-pine').addEventListener('click', () => field('pine-file').click());
  field('pine-file').addEventListener('change', () => {
    const input = field('pine-file');
    const file = input.files?.[0]; input.value = '';
    if (!file || file.size > maxScriptSize * 4 || busy) return;
    void file.text().then(code => {
      if (!editing() || busy || !editor) return;
      replaceCandidate(() => {
        editor!.load(code);
        field('draft-name').value = file.name.replace(/\.[^.]*$/, '').slice(0, 80);
        edited();
      });
    }).catch(error => { editorStatus.textContent = reason(error); });
  });
  button('save-draft').addEventListener('click', () => { void work(saveDraft); });
  button('run-draft').addEventListener('click', () => { void work(saveAndRun); });
  button('run').addEventListener('click', () => {
    if (editing()) void work(saveAndRun);
    else if (isPython() || mode.value === 'override' ? setup.reportValidity() : control('tick').reportValidity()) void work(runSelected);
  });
  button('history').addEventListener('click', () => {
    if (!historyDialog.open && !document.querySelector('dialog[open]')) { historyDialog.showModal(); historyOffset = 0; void listHistory(); }
  });
  button('close-history').addEventListener('click', () => historyDialog.close());
  button('experiments').addEventListener('click', () => experiments.open(button('experiments')));
  button('experiment').addEventListener('click', () => {
    if (run && reportOrigin(run)) experiments.open(button('experiment'), run);
  });
  button('compare').addEventListener('click', () => { if (run && reportOrigin(run)) options.compare(run); });
  async function forkReport(edit: boolean) {
    const baseline = run;
    if (!baseline || !reportOrigin(baseline) || baseline.strategy_kind === 'python') return;
    const draft = await invokeResearch<DraftRevision>('fork_draft', { base_run_id: baseline.id });
    await refreshStrategies(draft.draft_id);
    mode.value = 'script';
    setEvaluationFields(draft.execution?.evaluation);
    control('tick').value = draft.execution?.tick_size === undefined ? '' : String(draft.execution.tick_size);
    await chooseStrategy(draft.revision);
    if (activeDraft?.draft_id !== draft.draft_id || activeDraft.revision !== draft.revision) {
      throw new Error(t('无法载入已保存的草稿修订。'));
    }
    frozenRun = baseline;
    source.querySelector<HTMLOptionElement>('[value="archive"]')!.hidden = false;
    setSource('archive');
    if (!edit) setSetupCollapsed(false);
    markChanged();
    showMessage(edit ? '' : t('已从报告派生草稿，回测将使用原冻结快照。'));
    if (edit) editStrategy(activeDraft);
    else picker.focus();
  }
  button('continue').addEventListener('click', () => { void work(() => forkReport(false)); });
  button('prev-history').addEventListener('click', () => { historyOffset = Math.max(0, historyOffset - 20); void listHistory(); });
  button('next-history').addEventListener('click', () => { historyOffset += 20; void listHistory(); });
  find<HTMLFormElement>('history-form').addEventListener('submit', event => { event.preventDefault(); openHistoryRecord(field('history-id').value.trim()); });
  button('rerun').addEventListener('click', () => { void work(async () => {
    if (!run || !reportOrigin(run)) return;
    report.pause();
    showMessage(t('正在用原样本和设置复跑…'));
    const result = await invokeResearch<{ run_id: string }>('rerun_backtest', { run_id: run.id });
    await showCompletedRun(result.run_id);
  }); });
  button('browser').addEventListener('click', () => { void work(async () => {
    if (!run || !desktopBridge || !reportOrigin(run)) return;
    const locale = getLocale();
    const { run_id } = await invokeResearch<{ run_id: string }>('create_report_page', { run_id: run.id, locale });
    await desktopBridge.core.invoke('open_research_report', { runId: run_id, locale });
  }); });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]') && !editing()) close();
  });
  translateChrome(root);
  fillBacktestRangeOptions(sampleRange, true, true);
  onLocaleChange(() => {
    for (const node of root.querySelectorAll<HTMLElement>('[data-evaluation-copy]')) {
      node.textContent = translateLabel(evaluationLabels[node.dataset.evaluationCopy as keyof typeof evaluationLabels]);
    }
    fillPeriods();
    fillBacktestRangeOptions(sampleRange, true, true);
    sampleRange.querySelector<HTMLOptionElement>('[value="all"]')!.hidden = source.value === 'market';
    sampleRange.querySelector<HTMLOptionElement>('[value="visible"]')!.hidden = source.value !== 'chart';
    fillStockSourceOptions(provider);
    syncProviderFields();
    localizeStrategyOptions();
    inputControls.forEach(input => input.localize());
    showTrading(false);
    setSourcePane(!find('source-pane').hidden);
  });
  updateAvailability();
  return { open, maximize, openFunding, openImport, refreshCsv, isOpen: () => !root.hidden,
    close, choosePane: (tab: Parameters<typeof report.choosePane>[0]) => {
      if (!canSplitReport(find('results'))) setSourcePane(false);
      report.choosePane(tab);
    }, viewState: () => ({ run_id: run?.id ?? null, tab: report.tab(),
      open: !root.hidden, editing: editing() || dirty, busy, changed }) };
}
