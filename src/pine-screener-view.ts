import { workspaceStorage } from './workspace-storage';
import './pine-screener-view.css';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import type { NativeMarketPeriod } from './market-periods';
import type { PineInput, PineInputValue } from './pine';
import {scanTicket,scanRow,type ScanTicket,type ScanRequest} from './agent-scan';
import { pineScreenerPeriods, type PineScreenerScan, type PineScreenerScanRequest, type PineScreenerScope, type PineScreenerScript } from './pine-screener-model';
import type { SymbolItem } from './symbols';
import { symbolDisplayName } from './symbol-display-name';

const periodNames: Record<typeof pineScreenerPeriods[number], readonly [string, string]> = {
  '1m': ['1 分钟', '1 minute'], '5m': ['5 分钟', '5 minutes'], '15m': ['15 分钟', '15 minutes'],
  '30m': ['30 分钟', '30 minutes'], '1h': ['1 小时', '1 hour'], '2h': ['2 小时', '2 hours'],
  '4h': ['4 小时', '4 hours'], '1D': ['日线', 'Daily'], '1W': ['周线', 'Weekly'], '1M': ['月线', 'Monthly'],
};
const selectionKey = 'local-indicator-workbench.pine-screener-selection.v1';

const copy = {
  title: ['Pine 选股器', 'Pine Screener'], close: ['关闭', 'Close'],
  scope: ['筛选范围', 'Screening universe'], watchlists: ['自选列表', 'Watchlists'], flags: ['颜色标记', 'Color flags'],
  indicator: ['指标', 'Indicator'], period: ['周期', 'Interval'], params: ['指标参数', 'Indicator inputs'],
  chooseIndicator: ['选择指标', 'Select an indicator'], chooseScope: ['选择一个名单', 'Select a list'],
  refresh: ['刷新长桥行情', 'Refresh Longbridge data'],
  reuse: ['优先读取缓存，缺少时查询长桥。', 'Read from the cache first and query Longbridge when data is missing.'],
  fetch: ['重新向长桥查询当前范围的行情。', 'Request new market data from Longbridge for this list.'],
  scan: ['开始筛选', 'Scan'], cancel: ['取消筛选', 'Cancel scan'], cancelled: ['筛选已取消。', 'Scan cancelled.'],
  readiness: ['{count} 个标的', '{count} symbols'], loading: ['已计算 {checked} / {total} 个标的', 'Calculated {checked} of {total} symbols'],
  emptyScope: ['所选名单为空。', 'The selected list is empty.'],
  emptyScripts: ['脚本库中没有可用指标。', 'Add an indicator to the library to start scanning.'],
  choose: ['选择筛选范围和指标。', 'Choose a list and an indicator.'],
  ready: ['每个标的最多使用 500 根已收盘 K 线，展示最后一根的指标值。', 'Each symbol uses up to 500 confirmed bars and shows the last bar’s result.'],
  badInput: ['请检查指标参数。', 'Check the indicator inputs.'],
  edited: ['设置已修改。开始筛选后更新结果。', 'Settings changed. Scan to update the results.'],
  failedScan: ['筛选失败', 'Scan failed'], completed: ['已筛选 {count} 个标的', 'Scanned {count} symbols'],
  results: ['筛选结果', 'Scan results'], output: ['按输出筛选', 'Filter by output'],
  noOutput: ['不筛选', 'No filter'], comparison: ['比较方式', 'Comparison'], threshold: ['阈值', 'Threshold'],
  greater: ['大于', 'Greater than'], minimum: ['大于等于', 'At least'], less: ['小于', 'Less than'],
  maximum: ['小于等于', 'At most'], equal: ['等于', 'Equal to'],
  true: ['成立', 'True'], false: ['不成立', 'False'], triggered: ['已触发', 'Triggered'], untriggered: ['未触发', 'Not triggered'],
  invalidThreshold: ['输入有效的阈值后可查看匹配结果。', 'Enter a valid threshold to see matching rows.'],
  condition: ['匹配条件', 'Match condition'], all: ['全部 {count}', 'All {count}'],
  matched: ['匹配 {count}', 'Matched {count}'], failed: ['未完成 {count}', 'Incomplete {count}'],
  noMatches: ['没有符合条件的标的。', 'No symbols match this filter.'],
  noFailures: ['本次筛选全部完成。', 'All symbols completed successfully.'],
  symbol: ['标的', 'Symbol'], barTime: ['K 线时间 · UTC', 'Bar time · UTC'], status: ['状态', 'Status'],
  ok: ['已计算', 'Calculated'], noData: ['暂无行情', 'No data'], warmup: ['暂无可用读数', 'No available reading'],
  error: ['计算失败', 'Failed'], cache: ['缓存', 'Cache'], longbridge: ['长桥', 'Longbridge'],
  bars: ['{count} 根', '{count} bars'], open: ['打开 {symbol} 图表', 'Open chart for {symbol}'],
} as const;

type Message = keyof typeof copy;
type ResultMode = 'all' | 'matched' | 'failed';
type Compare = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
type Row = PineScreenerScan['rows'][number];
type Column = PineScreenerScan['columns'][number];

interface ScriptSettings {
  source: string;
  serializedInputs: string;
  metadata: PineInput[];
  edits: Record<string, PineInputValue>;
}

interface Options {
  scopes(): PineScreenerScope[];
  scripts(): PineScreenerScript[];
  scan(request: PineScreenerScanRequest, signal: AbortSignal, onProgress: (done: number, total: number, row:Row) => void): Promise<PineScreenerScan>;
  openChart(item: SymbolItem, period: NativeMarketPeriod): void;
}

function label(key: Message, values: Record<string, string | number> = {}) {
  return translateLabel(copy[key], undefined, values);
}

function compare(a: number, b: number, test: Compare) {
  switch (test) {
    case 'gt': return a > b;
    case 'gte': return a >= b;
    case 'lt': return a < b;
    case 'lte': return a <= b;
    case 'eq': return a === b;
  }
}

function parameterValue(input: PineInput, settings: ScriptSettings) {
  return Object.hasOwn(settings.edits, input.id) ? settings.edits[input.id] : input.value;
}

function signature(script: PineScreenerScript) {
  return JSON.stringify(Object.entries(script.inputs ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}

const comparisons = { gte: 'minimum', gt: 'greater', lte: 'maximum', lt: 'less', eq: 'equal' } as const;

export function createPineScreenerView(launcher: HTMLButtonElement, options: Options) {
  const dialog = document.createElement('dialog');
  dialog.id = 'pine-screener';
  dialog.className = 'pine-screener';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'pine-screener-title');
  dialog.innerHTML = `
    <header class="pine-screen-header">
      <h2 id="pine-screener-title" data-pine-screen-label="title"></h2>
      <button type="button" class="button subtle" data-pine-screen-label="close"></button>
    </header>
    <form class="pine-screen-form" novalidate>
      <div class="pine-screen-fields">
        <label><span data-pine-screen-label="scope"></span><select data-pine-screener-scope></select></label>
        <label><span data-pine-screen-label="indicator"></span><select data-pine-screener-script></select></label>
        <label><span data-pine-screen-label="period"></span><select data-pine-screener-period></select></label>
      </div>
      <details class="pine-screen-parameters" hidden>
        <summary data-pine-screen-label="params"></summary>
        <div class="pine-screen-inputs"></div>
      </details>
      <div class="pine-screen-actions">
        <div>
          <label class="pine-screen-refresh"><input type="checkbox" data-pine-screener-refresh><span data-pine-screen-label="refresh"></span></label>
          <p class="pine-screen-cache-copy"></p>
        </div>
        <button type="button" class="button subtle" data-pine-screener-cancel data-pine-screen-label="cancel" hidden></button>
        <button type="submit" class="button primary" data-pine-screener-scan data-pine-screen-label="scan"></button>
      </div>
      <progress class="pine-screen-progress" hidden></progress>
      <p class="pine-screen-feedback" role="status" aria-live="polite"></p>
    </form>
    <section class="pine-screen-results" aria-labelledby="pine-screen-result-title" hidden>
      <div class="pine-screen-result-heading">
        <h3 id="pine-screen-result-title" data-pine-screen-label="results"></h3>
        <div class="pine-screen-modes" role="group">
          <button type="button" class="button subtle" data-pine-screener-mode="all"></button>
          <button type="button" class="button subtle" data-pine-screener-mode="matched"></button>
          <button type="button" class="button subtle" data-pine-screener-mode="failed"></button>
        </div>
      </div>
      <div class="pine-screen-filter">
        <label><span data-pine-screen-label="output"></span><select data-pine-screener-output></select></label>
        <label hidden><span data-pine-screen-label="comparison"></span><select data-pine-screener-compare></select></label>
        <label hidden><span data-pine-screen-label="threshold"></span><input type="number" step="any" data-pine-screener-threshold></label>
        <label hidden><span data-pine-screen-label="condition"></span><select data-pine-screener-condition></select></label>
      </div>
      <p class="pine-screen-empty" role="status" hidden></p>
      <div class="pine-screen-scroll" tabindex="0">
        <table aria-labelledby="pine-screen-result-title">
          <thead><tr></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </section>`;
  document.body.append(dialog);

  const get = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const field = (name: string) => get<HTMLSelectElement>(`[data-pine-screener-${name}]`);
  const universe = field('scope');
  const indicator = field('script');
  const interval = field('period');
  const refresh = get<HTMLInputElement>('[data-pine-screener-refresh]');
  const scanButton = get<HTMLButtonElement>('[data-pine-screener-scan]');
  const cancelButton = get<HTMLButtonElement>('[data-pine-screener-cancel]');
  const parameters = get<HTMLDetailsElement>('.pine-screen-parameters');
  const inputBox = get('.pine-screen-inputs');
  const form = get<HTMLFormElement>('.pine-screen-form');
  const progress = get<HTMLProgressElement>('.pine-screen-progress');
  const feedback = get('.pine-screen-feedback');
  const resultBox = get('.pine-screen-results');
  const resultModes = get('.pine-screen-modes');
  const scroll = get('.pine-screen-scroll');
  const header = get('thead tr');
  const body = get('tbody');
  const empty = get('.pine-screen-empty');
  const output = field('output');
  const comparator = field('compare');
  const threshold = get<HTMLInputElement>('[data-pine-screener-threshold]');
  const condition = field('condition');
  const memory = new Map<string, ScriptSettings>();
  let scopes: PineScreenerScope[] = [];
  let scripts: PineScreenerScript[] = [];
  let controller: AbortController | undefined;
  let selection: { scan: PineScreenerScan; period: NativeMarketPeriod } | undefined;
  let lastCompleted: { id: string; completed_at: string; scope_id: string; scope_name: string; period: NativeMarketPeriod;
    script_id: string; script_name: string; scan: PineScreenerScan } | undefined;
  let opener: HTMLElement | undefined;
  let notice: Message | undefined;
  let errorDetail = '';
  let counts = { checked: 0, total: 0 };
  let mode: ResultMode = 'all';
  let sort = { key: '$symbol', descending: false };

  function selectedScope() { return scopes.find(({ id }) => id === universe.value); }
  function selectedScript() { return scripts.find(({ id }) => id === indicator.value); }

  function settingsFor(script: PineScreenerScript) {
    const saved = memory.get(script.id);
    const serializedInputs = signature(script);
    if (saved && saved.source === script.source && saved.serializedInputs === serializedInputs) return saved;
    const settings: ScriptSettings = { source: script.source, serializedInputs, metadata: [], edits: {} };
    memory.set(script.id, settings);
    return settings;
  }

  function syncChoices(previousUniverse = universe.value, previousIndicator = indicator.value) {
    scopes = options.scopes();
    scripts = options.scripts();
    const lists = document.createElement('optgroup');
    const flags = document.createElement('optgroup');
    lists.label = label('watchlists');
    flags.label = label('flags');
    for (const scope of scopes) {
      const group = /flag/i.test(scope.id.split(':')[0]) ? flags : lists;
      group.append(new Option(scope.name, scope.id));
    }
    universe.replaceChildren(...[lists, flags].filter((group) => group.children.length));
    if (!scopes.length) universe.add(new Option(label('chooseScope'), ''));
    else universe.value = scopes.some(({ id }) => id === previousUniverse) ? previousUniverse : scopes[0].id;
    indicator.replaceChildren(new Option(label('chooseIndicator'), ''), ...scripts.map((script) => new Option(script.name, script.id)));
    indicator.value = scripts.some(({ id }) => id === previousIndicator) ? previousIndicator : '';
  }

  function restoreChoices() {
    let saved: Partial<Record<'scope' | 'indicator' | 'period', unknown>> | undefined;
    try {
      const value: unknown = JSON.parse(workspaceStorage.getItem(selectionKey) ?? 'null');
      if (value && typeof value === 'object') saved = value;
    } catch { /* Choices are also retained during this session. */ }
    syncChoices(typeof saved?.scope === 'string' ? saved.scope : universe.value,
      typeof saved?.indicator === 'string' ? saved.indicator : indicator.value);
    interval.value = pineScreenerPeriods.find((period) => period === saved?.period) ?? (interval.value || '1D');
    refresh.checked = false;
  }

  function saveChoices() {
    try {
      workspaceStorage.setItem(selectionKey, JSON.stringify({ scope: universe.value, indicator: indicator.value, period: interval.value }));
    } catch { /* Choices are also retained during this session. */ }
  }

  function renderParameters() {
    inputBox.replaceChildren();
    const script = selectedScript();
    const settings = script && settingsFor(script);
    const editable = settings?.metadata.filter(({ type }) => ['int', 'float', 'bool', 'string'].includes(type)) ?? [];
    parameters.hidden = !editable.length;
    if (!settings || !editable.length) return;
    for (const input of editable) {
      const wrap = document.createElement('label');
      const title = document.createElement('span');
      title.textContent = input.title;
      if (input.tooltip) wrap.title = input.tooltip;
      const value = parameterValue(input, settings);
      let control: HTMLInputElement | HTMLSelectElement;
      let read: () => PineInputValue;
      if (input.options?.length) {
        const values = input.options;
        const select = document.createElement('select');
        for (const [index, option] of values.entries()) select.add(new Option(String(option), String(index)));
        select.value = String(values.indexOf(value));
        read = () => values[Number(select.value)];
        control = select;
      } else {
        const field = document.createElement('input');
        if (input.type === 'bool') {
          field.type = 'checkbox';
          field.checked = value === true;
          read = () => field.checked;
        } else if (input.type === 'int' || input.type === 'float') {
          field.type = 'number';
          field.required = true;
          field.step = input.type === 'int' ? '1' : 'any';
          if (input.min !== undefined) field.min = String(input.min);
          if (input.max !== undefined) field.max = String(input.max);
          field.value = String(value);
          read = () => field.valueAsNumber;
        } else {
          field.type = 'text';
          field.value = String(value);
          read = () => field.value;
        }
        control = field;
      }
      control.dataset.pineScreenerInput = input.id;
      control.addEventListener('input', () => {
        if (control.validity.valid) {
          control.removeAttribute('aria-invalid');
          settings.edits[input.id] = read();
        } else control.setAttribute('aria-invalid', 'true');
        markChanged();
      });
      wrap.append(title, control);
      inputBox.append(wrap);
    }
  }

  function formProblem(): Message | undefined {
    if (!scripts.length) return 'emptyScripts';
    if (!selectedScope() || !selectedScript()) return 'choose';
    if (!selectedScope()?.symbols.length) return 'emptyScope';
    if (inputBox.querySelector('[aria-invalid="true"]')) return 'badInput';
  }

  function renderStatus() {
    const waiting = Boolean(controller);
    for (const control of [universe, indicator, interval, refresh, ...inputBox.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')]) {
      control.disabled = waiting;
    }
    const problem = formProblem();
    scanButton.disabled = waiting || Boolean(problem);
    cancelButton.hidden = !waiting;
    progress.hidden = !waiting;
    progress.max = Math.max(1, counts.total);
    progress.value = Math.min(counts.checked, progress.max);
    progress.setAttribute('aria-label', label('loading', counts));
    get('.pine-screen-cache-copy').textContent = label(refresh.checked ? 'fetch' : 'reuse');
    const size = selectedScope()?.symbols.length ?? 0;
    const status = waiting ? label('loading', counts) : problem ? label(problem)
      : notice ? label(notice, { count: selection?.scan.rows.length ?? size })
        : `${label('readiness', { count: size })} · ${label('ready')}`;
    feedback.textContent = errorDetail && notice === 'failedScan' ? `${status} · ${t(errorDetail)}` : status;
    feedback.classList.toggle('error', Boolean(errorDetail && notice === 'failedScan' || problem === 'badInput'));
  }

  function selectedColumn() { return selection?.scan.columns.find(({ id }) => id === output.value); }

  function matches(row: Row) {
    if (row.status !== 'ok') return false;
    const column = selectedColumn();
    if (!column) return true;
    const value = row.values[column.id];
    if (column.kind !== 'number') return typeof value === 'boolean' && value === (condition.value === 'true');
    return typeof value === 'number' && Number.isFinite(value) && Number.isFinite(threshold.valueAsNumber)
      && compare(value, threshold.valueAsNumber, comparator.value as Compare);
  }

  function renderFilters() {
    const previous = output.value;
    const columns = selection?.scan.columns ?? [];
    output.replaceChildren(new Option(label('noOutput'), ''), ...columns.map(({ id, label }) => new Option(label, id)));
    output.value = columns.some(({ id }) => id === previous) ? previous : '';
    const operator = comparator.value;
    comparator.replaceChildren(...Object.entries(comparisons).map(([key, title]) => new Option(label(title), key)));
    comparator.value = operator in comparisons ? operator : 'gte';
    renderFilterControls();
  }

  function renderFilterControls() {
    const column = selectedColumn();
    const numeric = column?.kind === 'number';
    comparator.parentElement!.hidden = threshold.parentElement!.hidden = !numeric;
    condition.parentElement!.hidden = !column || numeric;
    const previous = condition.value;
    condition.replaceChildren(new Option(label(column?.kind === 'alert' ? 'triggered' : 'true'), 'true'),
      new Option(label(column?.kind === 'alert' ? 'untriggered' : 'false'), 'false'));
    condition.value = previous === 'false' ? 'false' : 'true';
  }

  function sortValue(row: Row, key: string) {
    if (key === '$symbol') return row.symbol.symbol;
    if (key === '$time') return row.barTime;
    return row.values[key] ?? undefined;
  }

  function renderHeaders(columns: readonly Column[]) {
    const focused = header.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.pineScreenSort : undefined;
    const titles = [['$symbol', label('symbol')], ...columns.map(({ id, label }) => [id, label]), ['$time', label('barTime')]];
    header.replaceChildren(...titles.map(([key, text]) => {
      const cell = document.createElement('th');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.pineScreenSort = key;
      button.textContent = text;
      if (sort.key === key) {
        cell.setAttribute('aria-sort', sort.descending ? 'descending' : 'ascending');
        const arrow = document.createElement('span');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = sort.descending ? '↓' : '↑';
        button.append(arrow);
      }
      button.onclick = () => {
        sort = { key, descending: sort.key === key ? !sort.descending : key !== '$symbol' };
        renderTable();
      };
      cell.scope = 'col';
      cell.append(button);
      return cell;
    }));
    if (focused) [...header.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.dataset.pineScreenSort === focused)?.focus({ preventScroll: true });
    const status = document.createElement('th');
    status.scope = 'col';
    status.textContent = label('status');
    header.append(status);
  }

  function openResult(row: Row, period: NativeMarketPeriod) {
    opener = undefined;
    close();
    options.openChart(row.symbol, period);
  }

  function renderTable() {
    const current = selection;
    resultBox.hidden = !current;
    if (!current) {
      header.replaceChildren();
      body.replaceChildren();
      return;
    }
    const { scan, period } = current;
    const matched = scan.rows.filter(matches);
    const failures = scan.rows.filter(({ status }) => status !== 'ok');
    const groups = { all: scan.rows, matched, failed: failures };
    for (const button of resultModes.querySelectorAll<HTMLButtonElement>('button')) {
      const key = button.dataset.pineScreenerMode as ResultMode;
      button.textContent = label(key, { count: groups[key].length });
      button.setAttribute('aria-pressed', String(key === mode));
    }
    const visible = [...groups[mode]];
    const names = new Intl.Collator(getLocale(), { numeric: true });
    const numbers = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 8 });
    const times = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
    visible.sort((a, b) => {
      const first = sortValue(a, sort.key);
      const second = sortValue(b, sort.key);
      if (first === undefined || second === undefined) {
        if (first !== second) return first === undefined ? 1 : -1;
      } else {
        const order = typeof first === 'string' || typeof second === 'string' ? names.compare(String(first), String(second)) : Number(first) - Number(second);
        if (order) return sort.descending ? -order : order;
      }
      return names.compare(a.symbol.symbol, b.symbol.symbol);
    });
    renderHeaders(scan.columns);
    const column = selectedColumn();
    const invalidThreshold = mode === 'matched' && column?.kind === 'number' && !Number.isFinite(threshold.valueAsNumber);
    empty.hidden = Boolean(visible.length);
    empty.textContent = label(invalidThreshold ? 'invalidThreshold' : mode === 'failed' ? 'noFailures' : 'noMatches');
    scroll.hidden = !visible.length;
    body.replaceChildren(...visible.map((row) => {
      const tr = document.createElement('tr');
      const item = row.symbol;
      tr.onclick = (event) => {
        if (event.target instanceof Element && !event.target.closest('button,details')) openResult(row, period);
      };
      const symbol = document.createElement('button');
      symbol.type = 'button';
      symbol.className = 'pine-screen-symbol';
      symbol.dataset.pineScreenerSymbol = item.symbol;
      symbol.setAttribute('aria-label', label('open', { symbol: item.symbol }));
      const name = document.createElement('strong');
      name.textContent = symbolDisplayName(item.symbol, item.name);
      symbol.append(name);
      if (name.textContent !== item.symbol) {
        const code = document.createElement('small');
        code.textContent = item.symbol;
        symbol.append(code);
      }
      symbol.onclick = () => openResult(row, period);
      const symbolCell = document.createElement('th');
      symbolCell.scope = 'row';
      symbolCell.append(symbol);
      tr.append(symbolCell);
      for (const { id, kind } of scan.columns) {
        const td = tr.insertCell();
        const value = row.values[id];
        if (typeof value === 'boolean') {
          td.dataset.pineScreenOn = String(value);
          td.textContent = label(kind === 'alert' ? value ? 'triggered' : 'untriggered' : value ? 'true' : 'false');
        } else td.textContent = typeof value === 'number' && Number.isFinite(value) ? numbers.format(value) : '—';
      }
      const when = tr.insertCell();
      const date = new Date((row.barTime ?? NaN) * 1000);
      when.textContent = Number.isFinite(date.getTime()) ? times.format(date) : '—';
      const status = tr.insertCell();
      status.dataset.pineScreenStatus = row.status;
      const info = [label(row.status), row.source && label(row.source), row.bars && label('bars', { count: row.bars })].filter(Boolean).join(' · ');
      const warnings = [...new Set([row.error, ...row.warnings].filter((value): value is string => Boolean(value)))];
      if (warnings.length) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = info;
        const warningsList = document.createElement('ul');
        warningsList.append(...warnings.map((warning) => {
          const line = document.createElement('li');
          line.textContent = t(warning);
          return line;
        }));
        details.append(summary, warningsList);
        status.append(details);
      } else status.textContent = info;
      return tr;
    }));
  }

  function resetResults(status?: Message) {
    selection = undefined;
    notice = status;
    errorDetail = '';
    mode = 'all';
    renderTable();
    renderStatus();
  }

  function markChanged() { resetResults(selection || notice ? 'edited' : undefined); }

  function clearFilter() {
    output.value = threshold.value = '';
    comparator.value = 'gte';
    condition.value = 'true';
  }

  let previousConfig:{settings:ScriptSettings;edits:string;refresh:boolean}|undefined;
  let agentScan:ScanTicket|undefined;
  async function scan(record?:ScanTicket) {
    if (controller || formProblem()) return;
    const oldScript = selectedScript();
    const oldSettings = oldScript && settingsFor(oldScript);
    syncChoices();
    const itemScope = selectedScope();
    const script = selectedScript();
    if (!itemScope?.symbols.length || !script) {
      resetResults();
      return;
    }
    const settings = settingsFor(script);
    if (oldSettings !== settings) {
      clearFilter();
      renderParameters();
    }
    if (formProblem()) return;
    const period = interval.value as NativeMarketPeriod;
    const listed = [...itemScope.symbols];
    const symbolSignature = (symbols: readonly SymbolItem[]) => symbols.map(({ symbol }) => symbol).sort().join('\n');
    const initialSymbols = symbolSignature(listed);
    const current = new AbortController();
    controller = current;
    agentScan=record;
    if(record) record.cancel=()=>{if(controller===current) cancel(true);};
    counts = { checked: 0, total: listed.length };
    resetResults();
    try {
      const scan = await options.scan({ symbols: listed, period, refresh: refresh.checked,
        script: { ...script, inputs: { ...script.inputs, ...settings.edits } } }, current.signal, (checked, total,row) => {
        if (controller !== current) return;
        if (Number.isFinite(checked) && Number.isFinite(total) && total > 0) {
          if(record){record.progress={checked,total};record.rows.push(scanRow(row));}
          counts = { checked: Math.min(Math.max(counts.checked, checked), total), total };
          renderStatus();
        }
      });
      if (controller !== current) return;
      // Library revisions and list membership can change while a scan is in flight.
      const latestScript = options.scripts().find(({ id }) => id === script.id);
      const latestScope = options.scopes().find(({ id }) => id === itemScope.id);
      if (!latestScript || settingsFor(latestScript) !== settings || !latestScope || symbolSignature(latestScope.symbols) !== initialSymbols) {
        syncChoices();
        clearFilter();
        renderParameters();
        resetResults('edited');
        if(record) record.status='invalidated';
        return;
      }
      settings.metadata = [...scan.inputs];
      selection = { scan, period };
      previousConfig={settings,edits:JSON.stringify(settings.edits),refresh:refresh.checked};
      lastCompleted = { id: record?.id ?? crypto.randomUUID(), completed_at: new Date().toISOString(), scope_id: itemScope.id,
        scope_name: itemScope.name, period, script_id: script.id, script_name: script.name, scan };
      if(record){
        record.status='completed';
        record.rows=scan.rows.map(scanRow);
        record.completed_at=lastCompleted.completed_at;
        record.details={...record.details,columns:scan.columns,inputs:scan.inputs.map(({id,title,value})=>({id,title,value}))};
      }
      notice = 'completed';
      if (sort.key !== '$symbol' && sort.key !== '$time' && !scan.columns.some(({ id }) => id === sort.key)) sort = { key: '$symbol', descending: false };
      renderParameters();
      renderFilters();
      if (selectedColumn()) mode = 'matched';
      renderTable();
    } catch (error) {
      if (controller !== current) return;
      notice = 'failedScan';
      if(record){record.status='failed';record.error=String(error).slice(0,520);}
      errorDetail = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    } finally {
      if (controller === current) {
        controller = undefined;
        const restore = document.activeElement === cancelButton;
        renderStatus();
        if (restore) scanButton.focus({ preventScroll: true });
      }
    }
  }

  function cancel(showNotice: boolean) {
    if (!controller) return;
    if(agentScan?.status==='running') agentScan.status='cancelled';
    controller.abort();
    controller = undefined;
    if (showNotice) resetResults('cancelled');
  }

  function close() {
    cancel(false);
    if (dialog.open) dialog.close();
  }

  function open(from?: HTMLElement) {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    opener = from ?? launcher;
    restoreChoices();
    renderParameters();
    resetResults();
    dialog.showModal();
    dialog.scrollTop = 0;
    (selectedScript() ? universe : indicator).focus();
    return true;
  }

  function applyFilter() {
    if (selectedColumn()) mode = 'matched';
    else if (mode === 'matched') mode = 'all';
    renderTable();
  }

  function localize() {
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-pine-screen-label]')) {
      element.textContent = label(element.dataset.pineScreenLabel as Message);
    }
    const period = interval.value || '1D';
    interval.replaceChildren(...pineScreenerPeriods.map((id) => new Option(translateLabel(periodNames[id]), id)));
    interval.value = period;
    if (dialog.open) syncChoices();
    resultModes.setAttribute('aria-label', label('results'));
    scroll.setAttribute('aria-label', label('results'));
    renderFilters();
    renderTable();
    renderStatus();
  }

  launcher.onclick = () => open(launcher);
  get<HTMLButtonElement>('[data-pine-screen-label="close"]').onclick = close;
  cancelButton.onclick = () => {
    cancel(true);
    scanButton.focus();
  };
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
    opener = undefined;
  });
  form.onsubmit = (event) => { event.preventDefault(); void scan(); };
  universe.onchange = interval.onchange = () => {
    saveChoices();
    markChanged();
  };
  refresh.onchange = markChanged;
  indicator.onchange = () => {
    saveChoices();
    clearFilter();
    renderParameters();
    markChanged();
  };
  output.onchange = () => {
    renderFilterControls();
    applyFilter();
  };
  comparator.onchange = condition.onchange = threshold.oninput = applyFilter;
  for (const button of resultModes.querySelectorAll<HTMLButtonElement>('button')) button.onclick = () => {
    mode = button.dataset.pineScreenerMode as ResultMode;
    renderTable();
  };
  onLocaleChange(localize);
  localize();

  function agentStart(request:ScanRequest){
    if (dialog.open && (notice==='edited' || [...document.querySelectorAll('dialog[open]')].some(open=>open!==dialog)))
      throw Error('当前有未提交的筛选条件或其他对话框，请先处理。');
    const prior=request.previous_id && request.previous_id===lastCompleted?.id ? lastCompleted : undefined;
    const scope=options.scopes().find(s=>s.id===(prior?.scope_id??request.scope_id));
    const script=options.scripts().find(s=>s.id===(prior?.script_id??request.script_id));
    const period=pineScreenerPeriods.find(p=>p===(prior?.period??request.period));
    if(!scope?.symbols.length || !script || !period || controller || launcher.disabled) throw Error('筛选范围、脚本或周期不可用。');
    const settings=settingsFor(script);
    if(prior && (previousConfig?.settings!==settings || previousConfig.edits!==JSON.stringify(settings.edits)))
      throw Error('原脚本或参数已改变，请核对条件。');
    if(!dialog.open && !open()) throw Error('请先结束当前操作。');
    syncChoices(scope.id,script.id);
    interval.value=period;
    refresh.checked=prior ? Boolean(previousConfig?.refresh) : Boolean(request.refresh);
    clearFilter();
    renderParameters();
    if(formProblem()) throw Error('请先核对筛选条件。');
    const record=scanTicket('pine',scope.id,{period,script_id:script.id,refresh:refresh.checked});
    record.resultDialog=()=>dialog.open && !controller && selection && notice==='completed'
      && agentScan===record && record.status==='completed' ? dialog : undefined;
    void scan(record);
    return record;
  }
  return { open, close, agentStart, researchResult: () => ({ result: lastCompleted,
    view_status: controller ? 'running' : notice === 'edited' ? 'edited' : notice === 'failedScan' ? 'error'
      : notice === 'cancelled' ? 'cancelled' : selection ? 'completed' : 'empty' }) };
}
