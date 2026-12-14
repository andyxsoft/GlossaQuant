import { backtestCsvSamples, backtestCsvTemplate, backtestCsvTimeZones, readBacktestCsvFile,
  type BacktestCsvColumn, type BacktestCsvFile, type BacktestCsvIssue, type BacktestCsvMapping,
  type BacktestCsvOptions, type BacktestCsvPriceBasis, type BacktestCsvSample, type BacktestCsvTimeBasis, type BacktestCsvTimeZone,
} from './backtest-csv';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import { hasWorkbenchHost as desktop, saveNativeChartExport } from './workbench-host';
import { marketPeriodGroups, marketPeriodLabel, normalizeMarketPeriod } from './market-periods';
import './backtest-csv-import.css';

const copy = {
  title: ['导入回测 CSV', 'Import backtest CSV'], close: ['关闭', 'Close'], files: ['选择 CSV 文件', 'Select CSV files'],
  template: ['下载模板', 'Download template'], guide: ['CSV 格式说明', 'CSV format guide'],
  templateNote: ['每个文件最多 20 MB。多个标的可放在同一文件，也可选择多个文件。模板包含两组日线，单个标的和周期最多 30,000 根。',
    'Files may contain several symbols, and you can select more than one file. The template includes two daily series. Limits are 20 MB per file and 30,000 bars per series.'],
  fallback: ['补充文件中未注明的口径', 'Fill in missing metadata'],
  symbol: ['标的（单文件）', 'Symbol (single file)'], period: ['周期', 'Interval'], clock: ['时间列含义', 'Timestamp convention'],
  timezone: ['无偏移时间的时区', 'Time zone for timestamps without an offset'], basis: ['复权口径', 'Price adjustment'],
  currency: ['币种', 'Currency'], tick: ['最小变动价位', 'Tick size'],
  autoPeriod: ['读取文件或推断', 'Read or infer from file'], fromFile: ['读取文件', 'From file'], unknown: ['未知', 'Unknown'],
  openTime: ['K 线开盘时间', 'Bar open time'], closeTime: ['K 线收盘时间', 'Bar close time'], tradeDate: ['交易日期（日线及以上）', 'Trading date (daily and higher)'],
  raw: ['未复权', 'Unadjusted'], forward: ['前复权', 'Forward adjusted'], backward: ['后复权', 'Backward adjusted'],
  mapping: ['列映射', 'Column mapping'], unused: ['未选择', 'Not selected'],
  time: ['时间', 'Time'], open: ['开盘', 'Open'], high: ['最高', 'High'], low: ['最低', 'Low'], price: ['收盘', 'Close price'],
  volume: ['成交量（可选）', 'Volume (optional)'], import: ['导入有效数据', 'Import valid data'],
  reading: ['正在读取文件', 'Reading file'], imported: ['已导入序列', 'Imported series'], rejected: ['未导入项目', 'Skipped items'],
  fileCount: ['所选文件', 'Files selected'], error: ['读取失败', 'Read failed'],
  pendingBatch: ['按标的与周期分别校验，失败组会列出原因。', 'Series are validated separately by symbol and interval. Errors are listed for skipped groups.'],
  start: ['起点', 'First bar'], end: ['终点', 'Last bar'], candles: ['K 线', 'Bars'], excluded: ['排除未收盘', 'Unclosed excluded'],
  templateSaved: ['模板已保存到「下载」。', 'Template saved to Downloads.'],
} as const;
const label = (key: keyof typeof copy) => translateLabel(copy[key]);
const manualColumns: [BacktestCsvColumn, keyof typeof copy][] = [['time', 'time'], ['open', 'open'], ['high', 'high'],
  ['low', 'low'], ['close', 'price'], ['volume', 'volume']];

function failure(error: unknown) { return error instanceof Error ? error.message : String(error); }

export function createBacktestCsvImport(host: HTMLElement, onImport: (sample: BacktestCsvSample) => void | Promise<void>,
  events: { onComplete?: (imported: number) => void | Promise<void> } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'backtest-csv-import';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'backtest-csv-import-title');
  dialog.innerHTML = `<form>
    <header><h2 id="backtest-csv-import-title" data-csv-label="title"></h2><button class="button subtle" type="button" data-csv-dismiss data-csv-label="close"></button></header>
    <div class="backtest-csv-actions"><button class="button" type="button" data-csv-browse data-csv-label="files"></button>
      <button class="button subtle" type="button" data-csv-template data-csv-label="template"></button>
      <button class="button subtle" type="button" data-csv-guide data-csv-label="guide"></button>
      <input type="file" accept=".csv,text/csv" multiple hidden></div>
    <p class="meta" data-csv-label="templateNote"></p>
    <p data-csv-selection hidden></p>
    <fieldset class="backtest-csv-fields" data-csv-settings hidden>
      <legend data-csv-label="fallback"></legend>
      <label data-csv-symbol><span data-csv-label="symbol"></span><input name="symbol" maxlength="64"></label>
      <label><span data-csv-label="period"></span><select name="period"></select></label>
      <label><span data-csv-label="clock"></span><select name="basis"><option value="" data-csv-label="fromFile"></option>
        <option value="bar_open" data-csv-label="openTime"></option><option value="bar_close" data-csv-label="closeTime"></option>
        <option value="trading_date" data-csv-label="tradeDate"></option></select></label>
      <label><span data-csv-label="timezone"></span><select name="timeZone"></select></label>
      <label><span data-csv-label="basis"></span><select name="priceBasis"><option value="" data-csv-label="fromFile"></option>
        <option value="unknown" data-csv-label="unknown"></option><option value="unadjusted" data-csv-label="raw"></option>
        <option value="forward" data-csv-label="forward"></option><option value="backward" data-csv-label="backward"></option></select></label>
      <label><span data-csv-label="currency"></span><input name="currency" maxlength="3" placeholder="USD"></label>
      <label><span data-csv-label="tick"></span><input name="tickSize" type="number" min="0" step="any" placeholder="0.01"></label>
    </fieldset>
    <details data-csv-mapping hidden><summary data-csv-label="mapping"></summary><div class="backtest-csv-fields"></div></details>
    <div class="backtest-csv-preview" data-csv-preview hidden></div>
    <p class="meta backtest-csv-status" role="status" aria-live="polite"></p><ul class="backtest-csv-issues" data-csv-issues hidden></ul>
    <footer><button class="button primary" type="submit" data-csv-label="import" disabled></button></footer>
  </form>`;
  host.append(dialog);

  const find = <T extends Element>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = find<HTMLFormElement>('form');
  const control = <T extends HTMLInputElement | HTMLSelectElement>(name: string) => form.elements.namedItem(name) as T;
  const choose = find<HTMLInputElement>('input[type="file"]');
  const browse = find<HTMLButtonElement>('[data-csv-browse]');
  const template = find<HTMLButtonElement>('[data-csv-template]');
  const guide = find<HTMLButtonElement>('[data-csv-guide]');
  const close = find<HTMLButtonElement>('[data-csv-dismiss]');
  const apply = find<HTMLButtonElement>('[type="submit"]');
  const mappingFields = find<HTMLDetailsElement>('[data-csv-mapping]');
  const mappingHost = mappingFields.querySelector('div')!;
  const settings = find<HTMLFieldSetElement>('[data-csv-settings]');
  const preview = find<HTMLElement>('[data-csv-preview]');
  const status = find<HTMLElement>('[role="status"]');
  const issues = find<HTMLUListElement>('[data-csv-issues]');
  const selection = find<HTMLElement>('[data-csv-selection]');
  const period = control<HTMLSelectElement>('period');
  const zone = control<HTMLSelectElement>('timeZone');
  const symbol = control<HTMLInputElement>('symbol');
  let busy = false;
  let files: File[] = [];
  let single: BacktestCsvFile | undefined;
  let planned: ReturnType<typeof backtestCsvSamples> | undefined;

  function notice(message = '', failed = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', failed);
  }

  function sync() {
    choose.disabled = browse.disabled = close.disabled = template.disabled = guide.disabled = settings.disabled = busy;
    for (const field of mappingHost.querySelectorAll('select')) field.disabled = busy;
    apply.disabled = busy || !files.length || (files.length === 1 && !planned?.samples.length);
    settings.hidden = !files.length || (files.length === 1 && !single);
    selection.hidden = files.length === 0;
    selection.textContent = files.length === 1 ? files[0].name : `${label('fileCount')} · ${files.length.toLocaleString(getLocale())}`;
    find<HTMLElement>('[data-csv-symbol]').hidden = files.length !== 1;
  }

  function localize() {
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-csv-label]')) node.textContent = label(node.dataset.csvLabel as keyof typeof copy);
    const was = period.value;
    period.replaceChildren(new Option(label('autoPeriod'), ''), ...marketPeriodGroups.flatMap((group) => group.periods.map((value) =>
      new Option(getLocale() === 'en' ? value : `${value} · ${translateLabel([marketPeriodLabel(value), value])}`, value))));
    if (was && !Array.from(period.options).some(({value}) => value === was)) period.add(new Option(was, was));
    period.value = was;
    const priorZone = zone.value;
    zone.replaceChildren(new Option(label('fromFile'), ''), ...backtestCsvTimeZones.map((value) => new Option(value, value)));
    zone.value = priorZone;
    for (const select of mappingHost.querySelectorAll<HTMLSelectElement>('select')) select.options[0].textContent = label('unused');
    sync();
    if (planned) renderPreview();
  }

  function renderIssues(lines: string[]) {
    issues.replaceChildren(...lines.map((message) => {
      const row = document.createElement('li');
      row.textContent = message;
      return row;
    }));
    issues.hidden = !lines.length;
  }

  function reportIssue(fileName: string, { group, message }: BacktestCsvIssue) { return [fileName, group, message].filter(Boolean).join(' · '); }

  function stamp(time: number, interval: number) {
    return new Date(time * 1000).toISOString().slice(0, interval >= 86400 ? 10 : 16).replace('T', ' ');
  }

  function renderPreview() {
    preview.replaceChildren();
    preview.hidden = !planned?.samples.length && files.length <= 1;
    if (files.length > 1) {
      const explanation = document.createElement('p');
      explanation.className = 'meta';
      explanation.textContent = label('pendingBatch');
      preview.append(explanation);
      return;
    }
    if (!planned?.samples.length) return;
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const key of ['symbol', 'period', 'start', 'end', 'candles', 'excluded'] as const) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = key === 'symbol' ? translateLabel(['标的', 'Symbol']) : label(key);
      head.append(cell);
    }
    const body = table.createTBody();
    for (const { dataset, provenance } of planned.samples) {
      const row = body.insertRow();
      for (const text of [dataset.name, provenance.period, stamp(dataset.candles[0].time, dataset.interval),
        stamp(dataset.candles.at(-1)!.time, dataset.interval), dataset.candles.length, provenance.excluded_rows]) row.insertCell().textContent = String(text);
    }
    preview.append(table);
  }

  function options(): BacktestCsvOptions {
    const mapping: BacktestCsvMapping = {};
    for (const node of mappingHost.querySelectorAll<HTMLSelectElement>('select')) {
      mapping[node.name as BacktestCsvColumn] = node.value === '' ? undefined : Number(node.value);
    }
    const tick = control<HTMLInputElement>('tickSize');
    const basis = (control<HTMLSelectElement>('basis').value || undefined) as BacktestCsvTimeBasis | undefined;
    return {
      mapping, symbol: symbol.value, period: normalizeMarketPeriod(period.value), requireSymbol: files.length > 1,
      timeBasis: basis === 'trading_date' ? basis : undefined, intradayTimeBasis: basis === 'trading_date' ? undefined : basis,
      timeZone: (zone.value || undefined) as BacktestCsvTimeZone | undefined,
      priceBasis: (control<HTMLSelectElement>('priceBasis').value || undefined) as BacktestCsvPriceBasis | undefined,
      currency: control<HTMLInputElement>('currency').value.trim() || undefined, tickSize: tick.value ? tick.valueAsNumber : undefined,
    };
  }

  function updatePreview() {
    planned = undefined;
    if (single) {
      try {
        planned = backtestCsvSamples(single, options());
        renderIssues(planned.issues.map((row) => reportIssue(single!.name, row)));
      } catch (error) { renderIssues([reportIssue(single.name, { message: failure(error) })]); }
    }
    renderPreview();
    sync();
  }

  function makeMappings(file: BacktestCsvFile) {
    mappingHost.replaceChildren(...manualColumns.map(([key, title]) => {
      const labelNode = document.createElement('label');
      const caption = document.createElement('span');
      caption.dataset.csvLabel = title;
      caption.textContent = label(title);
      const list = document.createElement('select');
      list.name = key;
      list.append(new Option(label('unused'), ''), ...file.columns.map((column, index) => new Option(column, String(index))));
      list.value = String(file.mapping[key] ?? '');
      labelNode.append(caption, list);
      return labelNode;
    }));
    mappingFields.hidden = false;
  }

  async function loadFiles(selected: File[]) {
    files = selected;
    single = undefined;
    planned = undefined;
    mappingFields.hidden = true;
    mappingHost.replaceChildren();
    symbol.value = '';
    period.value = '';
    renderIssues([]);
    notice();
    busy = files.length === 1;
    sync();
    if (!busy) { updatePreview(); return; }
    notice(`${label('reading')} · ${files[0].name}`);
    try {
      single = await readBacktestCsvFile(files[0]);
      symbol.value = single.inferredSymbol ?? '';
      if (single.inferredPeriod) {
        if (!Array.from(period.options).some(({value}) => value === single!.inferredPeriod)) {
          period.add(new Option(single.inferredPeriod, single.inferredPeriod));
        }
        period.value = single.inferredPeriod;
      }
      makeMappings(single);
      notice();
    } catch (error) { notice(`${label('error')} · ${failure(error)}`, true); }
    finally { busy = false; updatePreview(); }
  }

  async function importFiles() {
    if (busy || apply.disabled) return;
    const selected = options();
    let imported = 0;
    const failures: string[] = [];
    busy = true;
    sync();
    for (const file of files) {
      notice(`${label('reading')} · ${file.name}`);
      try {
        const parsed = file === files[0] && single ? single : await readBacktestCsvFile(file);
        const batch = backtestCsvSamples(parsed, selected);
        failures.push(...batch.issues.map((row) => reportIssue(file.name, row)));
        for (const sample of batch.samples) {
          try { await onImport(sample); imported++; }
          catch (error) { failures.push(reportIssue(file.name, { group: sample.dataset.name, message: failure(error) })); }
        }
      } catch (error) { failures.push(reportIssue(file.name, { message: failure(error) })); }
    }
    try { await events.onComplete?.(imported); }
    catch (error) { failures.push(failure(error)); }
    busy = false;
    notice([`${label('imported')} · ${imported}`, ...(failures.length ? [`${label('rejected')} · ${failures.length}`] : [])].join(' · '), imported === 0);
    renderIssues(failures);
    sync();
  }

  async function downloadTemplate() {
    const file = new Blob([backtestCsvTemplate], { type: 'text/csv;charset=utf-8' });
    const name = 'workbench-chart-backtest-template.csv';
    try {
      if (desktop) { await saveNativeChartExport(file, name); notice(label('templateSaved')); return; }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = name;
      dialog.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) { notice(failure(error), true); }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); void importFiles(); });
  form.addEventListener('change', (event) => { if (!busy && event.target !== choose) updatePreview(); });
  choose.addEventListener('change', () => {
    const next = Array.from(choose.files ?? []);
    choose.value = '';
    if (next.length) void loadFiles(next);
  });
  browse.addEventListener('click', () => choose.click());
  template.addEventListener('click', () => void downloadTemplate());
  guide.addEventListener('click', () => window.dispatchEvent(new Event('workbench-csv-guide')));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  onLocaleChange(localize);
  localize();

  return { open() { if (!dialog.open) dialog.showModal(); browse.focus(); } };
}
