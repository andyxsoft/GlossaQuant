import './external-csv-source.css';
import { backtestCsvSamples, backtestCsvTimeZones, readBacktestCsvFile, type BacktestCsvSample,
  type BacktestCsvTimeBasis, type BacktestCsvTimeZone } from './backtest-csv';
import { completeExternalCsvRecords } from './external-csv-records';
import { onLocaleChange, translateLabel } from './i18n';
import { workbenchHost as desktopBridge } from './workbench-host';

type CsvCopy = readonly [chinese: string, english: string];
type IntradayBasis = Exclude<BacktestCsvTimeBasis, 'trading_date'>;

interface ExternalCsvSettings {
  directory: string;
  refreshSeconds: number;
  timeZone: BacktestCsvTimeZone;
  intradayTimeBasis: IntradayBasis;
}

interface ExternalCsvFile {
  fileName: string;
  symbol: string;
  revision: string;
}

interface ExternalCsvListing { files: ExternalCsvFile[]; conflicts: string[] }

export interface ExternalCsvUpdate {
  sample: BacktestCsvSample;
  sourceId: string;
  displayOnChart: boolean;
  resetChart: boolean;
  /** Recheck before showing a chart after async SQLite operations. */
  isCurrent(): boolean;
}

export interface ExternalCsvCallbacks {
  onData(update: ExternalCsvUpdate): ExternalCsvChanges | void | Promise<ExternalCsvChanges | void>;
  onStatus?(message: string): void;
}

export interface ExternalCsvChanges {
  inserted: number;
  updated: number;
  unchanged: number;
  first_changed_bar: string | null;
  last_changed_bar: string | null;
  examples: { time: string; type: 'inserted' | 'updated';
    fields: { name: string; before: number | null; after: number | null }[] }[];
}

const copy = {
  heading: ['外部 CSV 行情', 'External CSV Feed'],
  directory: ['CSV 目录', 'CSV folder'],
  refresh: ['加载间隔（秒）', 'Refresh interval (seconds)'],
  zone: ['日内时间的缺省时区', 'Default intraday time zone'],
  basis: ['日内时间的缺省含义', 'Default intraday timestamp'],
  bar_open: ['K 线开盘时间', 'Bar open'],
  bar_close: ['K 线收盘时间', 'Bar close'],
  hint: ['例如 AAPL.US.csv。日线使用交易日期。每条记录以换行结束，留空目录可停止加载。',
    'Use a name like AAPL.US.csv. Daily bars use trading dates. End every record with a newline. Clear the folder to stop loading.'],
  save: ['保存目录设置', 'Save folder settings'],
  guide: ['CSV 格式说明', 'CSV format guide'],
  symbol: ['选择外部标的', 'External ticker'],
  view: ['打开图表', 'Open chart'],
  scan: ['立即扫描', 'Scan now'],
  details: ['文件状态', 'File status'],
  updates: ['最近同步变更', 'Recent changes'],
  waiting: ['正在读取目录设置。', 'Loading folder settings.'],
  disabled: ['尚未配置外部 CSV 目录。', 'No external CSV folder is configured.'],
  empty: ['目录中没有可识别的股票代码 CSV。', 'No ticker CSV files were found.'],
  saving: ['正在保存目录设置。', 'Saving folder settings.'],
  partial: ['最后一行尚未写完，保留已确认的 K 线。', 'The last row is unfinished. Confirmed bars are retained.'],
  conflict: ['有多个同名标的文件，暂未同步。', 'More than one file has this ticker. Sync skipped.'],
  mismatch: ['CSV 中的标的须与文件名一致。', 'Ticker values in the CSV must match the file name.'],
} satisfies Record<string, CsvCopy>;

const fieldLabels: Record<string, CsvCopy> = {
  open: ['开盘', 'Open'], high: ['最高', 'High'], low: ['最低', 'Low'], close: ['收盘', 'Close'],
  volume: ['成交量', 'Volume'], periodEnd: ['结束时间', 'Bar end'],
};

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

async function externalSourceId(directory: string, symbol: string) {
  const bytes = new TextEncoder().encode(`${directory}\0${symbol}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function startExternalCsvSource(callbacks: ExternalCsvCallbacks) {
  const native = desktopBridge;
  const host = document.getElementById('settings-data-local');
  if (!native || !host) return { select: (_symbol: string) => false, releaseChart() {}, refresh() {} };

  const panel = document.createElement('section');
  panel.className = 'data-source-setting external-csv-settings';
  panel.setAttribute('aria-labelledby', 'external-csv-title');
  panel.innerHTML = `<h3 id="external-csv-title" data-csv-copy="heading"></h3>
    <form class="external-csv-form">
      <label><span data-csv-copy="directory"></span><input name="directory" type="text" placeholder="~/market-csv" autocomplete="off" spellcheck="false" /></label>
      <div class="settings-number-fields">
        <label><span data-csv-copy="refresh"></span><input name="refreshSeconds" type="number" min="1" max="2147483" step="1" value="10" required /></label>
        <label><span data-csv-copy="zone"></span><select name="timeZone"></select></label>
        <label><span data-csv-copy="basis"></span><select name="intradayTimeBasis"><option value="bar_open" data-csv-copy="bar_open"></option><option value="bar_close" data-csv-copy="bar_close"></option></select></label>
      </div>
      <p class="settings-description" data-csv-copy="hint"></p>
      <div class="settings-save-row"><button class="button subtle" type="button" data-csv-copy="guide"></button><button class="button primary" type="submit" data-csv-copy="save" disabled></button></div>
    </form>
    <div class="external-csv-view">
      <label><span data-csv-copy="symbol"></span><select name="externalSymbol" disabled></select></label>
      <button class="button" type="button" data-csv-copy="view" disabled></button>
      <button class="button subtle" type="button" data-csv-copy="scan" disabled></button>
    </div>
    <p class="meta" role="status" data-i18n-ignore></p>
    <details class="external-csv-issues" hidden><summary data-csv-copy="details"></summary><ul data-i18n-ignore></ul></details>
    <details class="external-csv-updates" hidden><summary data-csv-copy="updates"></summary><ul data-i18n-ignore></ul></details>`;
  host.append(panel);

  const get = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const form = get<HTMLFormElement>('form');
  const path = get<HTMLInputElement>('[name="directory"]');
  const interval = get<HTMLInputElement>('[name="refreshSeconds"]');
  const zone = get<HTMLSelectElement>('[name="timeZone"]');
  const basis = get<HTMLSelectElement>('[name="intradayTimeBasis"]');
  const save = get<HTMLButtonElement>('[data-csv-copy="save"]');
  const ticker = get<HTMLSelectElement>('[name="externalSymbol"]');
  const view = get<HTMLButtonElement>('[data-csv-copy="view"]');
  const scan = get<HTMLButtonElement>('[data-csv-copy="scan"]');
  const status = get<HTMLElement>('[role="status"]');
  const details = get<HTMLDetailsElement>('.external-csv-issues');
  const errors = get<HTMLUListElement>('.external-csv-issues ul');
  const updates = get<HTMLDetailsElement>('.external-csv-updates');
  const updateList = get<HTMLUListElement>('.external-csv-updates ul');

  zone.replaceChildren(...backtestCsvTimeZones.map((name) => new Option(name, name)));
  let settings: ExternalCsvSettings | undefined;
  let files: ExternalCsvFile[] = [];
  const imported = new Map<string, string>();
  const incomplete = new Set<string>();
  const failures = new Map<string, string>();
  const lastChanges = new Map<string, ExternalCsvChanges>();
  let configChange = 0;
  let loading = false;
  let queued = false;
  let timer = 0;
  let active: { symbol: string; period?: string; open: boolean; closeSettings: boolean } | undefined;
  let lastStatus: CsvCopy | string = copy.waiting;

  function setStatus(next: CsvCopy | string) {
    lastStatus = next;
    const text = typeof next === 'string' ? next : translateLabel(next);
    if (status.textContent === text) return;
    status.textContent = text;
    callbacks.onStatus?.(text);
  }

  function localize() {
    for (const node of panel.querySelectorAll<HTMLElement>('[data-csv-copy]')) {
      node.textContent = translateLabel(copy[node.dataset.csvCopy as keyof typeof copy]);
    }
    setStatus(lastStatus);
    showChanges();
  }
  localize();
  onLocaleChange(localize);

  function showFiles(next: ExternalCsvFile[]) {
    const selected = ticker.value;
    const changed = JSON.stringify(files.map(({ symbol }) => symbol)) !== JSON.stringify(next.map(({ symbol }) => symbol));
    files = next;
    if (changed) {
      ticker.replaceChildren(...files.map(({ symbol }) => new Option(symbol, symbol)));
      if (files.some(({ symbol }) => symbol === selected)) ticker.value = selected;
    }
    ticker.disabled = view.disabled = !files.length;
  }

  function issues(conflicts: string[]) {
    const messages = [
      ...conflicts.map((symbol) => `${symbol} · ${translateLabel(copy.conflict)}`),
      ...files.flatMap(({ symbol, fileName }) => {
        const issue = failures.get(fileName) ?? (incomplete.has(fileName) ? translateLabel(copy.partial) : undefined);
        return issue ? [`${symbol} · ${issue}`] : [];
      }),
    ];
    const old = Array.from(errors.children, (node) => node.textContent);
    if (JSON.stringify(old) !== JSON.stringify(messages)) errors.replaceChildren(...messages.map((value) => {
      const item = document.createElement('li');
      item.textContent = value;
      return item;
    }));
    details.hidden = !messages.length;
  }

  function showChanges() {
    updateList.replaceChildren(...Array.from(lastChanges, ([group, change]) => {
      const item = document.createElement('li');
      const header = document.createElement('strong');
      const range = change.first_changed_bar === change.last_changed_bar ? change.first_changed_bar
        : `${change.first_changed_bar} → ${change.last_changed_bar}`;
      const counts = translateLabel([`新增 ${change.inserted}，修正 ${change.updated}，未变 ${change.unchanged}`,
        `Added ${change.inserted}, revised ${change.updated}, unchanged ${change.unchanged}`]);
      header.textContent = [group, counts, range].filter(Boolean).join(' · ');
      item.append(header);
      const examples = document.createElement('ul');
      for (const example of change.examples) {
        const row = document.createElement('li');
        const type = translateLabel(example.type === 'inserted' ? ['新增', 'Added'] : ['修正', 'Revised']);
        const fields = example.fields.map(({ name, before, after }) => {
          const label = fieldLabels[name] ? translateLabel(fieldLabels[name]) : name;
          return `${label} ${before ?? '—'} → ${after ?? '—'}`;
        });
        row.textContent = `${example.time} · ${type}${fields.length ? ` · ${fields.join('，')}` : ''}`;
        examples.append(row);
      }
      if (examples.children.length) item.append(examples);
      return item;
    }));
    updates.hidden = !lastChanges.size;
  }

  function apply(saved: ExternalCsvSettings) {
    if (saved.directory !== settings?.directory) releaseChart();
    if (saved.directory !== settings?.directory || saved.timeZone !== settings?.timeZone
      || saved.intradayTimeBasis !== settings?.intradayTimeBasis) {
      imported.clear();
      failures.clear();
      incomplete.clear();
      lastChanges.clear();
      showChanges();
      showFiles([]);
    }
    settings = saved;
    configChange++;
    path.value = saved.directory;
    interval.value = String(saved.refreshSeconds);
    zone.value = saved.timeZone;
    basis.value = saved.intradayTimeBasis;
    scan.disabled = !saved.directory;
    if (!saved.directory) {
      setStatus(copy.disabled);
      issues([]);
    }
    refresh();
  }

  async function updateFile(file: ExternalCsvFile, saved: ExternalCsvSettings, change: number) {
    const requested = active;
    if (imported.get(file.fileName) === file.revision && (requested?.symbol !== file.symbol || !requested.open)) return;
    const raw = await native!.core.invoke<string>('read_external_csv_file', {
      expectedDirectory: saved.directory, fileName: file.fileName, revision: file.revision,
    });
    if (change !== configChange) return;
    const complete = completeExternalCsvRecords(raw);
    if (complete.incomplete) incomplete.add(file.fileName);
    else incomplete.delete(file.fileName);
    if (!complete.text) throw new Error(translateLabel(copy.partial));
    const parsed = await readBacktestCsvFile(new File([complete.text], file.fileName));
    const { samples, issues: validation } = backtestCsvSamples(parsed, {
      symbol: file.symbol, requireSymbol: true, timeZone: saved.timeZone, intradayTimeBasis: saved.intradayTimeBasis,
      minimumBars: 1,
    });
    if (validation.length) throw new Error(validation[0].message);
    if (samples.some(({ provenance }) => provenance.symbol?.toUpperCase() !== file.symbol)) {
      throw new Error(translateLabel(copy.mismatch));
    }
    if (!samples.length) return;
    const sourceId = await externalSourceId(saved.directory, file.symbol);
    for (const sample of samples) {
      if (change !== configChange) return;
      sample.dataset.name = file.symbol;
      sample.dataset.source = 'csv';
      sample.provenance.symbol = file.symbol;
      const displayOnChart = active === requested && requested?.symbol === file.symbol
        && (requested.period === undefined || requested.period === sample.provenance.period);
      const resetChart = displayOnChart && requested.open;
      const isCurrent = () => displayOnChart && change === configChange && active === requested;
      const changeSummary = await callbacks.onData({ sample, sourceId, displayOnChart, resetChart, isCurrent });
      if (change === configChange && changeSummary && (changeSummary.inserted || changeSummary.updated)) {
        lastChanges.set(`${file.symbol} · ${sample.provenance.period}`, changeSummary);
        showChanges();
      }
      if (isCurrent() && requested) {
        requested.period = sample.provenance.period;
        requested.open = false;
        const dialog = panel.closest('dialog');
        if (requested.closeSettings && dialog?.open) dialog.close();
        requested.closeSettings = false;
      }
    }
    if (change === configChange) {
      imported.set(file.fileName, file.revision);
      failures.delete(file.fileName);
    }
  }

  function refresh() {
    window.clearTimeout(timer);
    if (loading) { queued = true; return; }
    if (settings?.directory) void poll(settings, configChange);
  }

  async function poll(saved: ExternalCsvSettings, change: number) {
    loading = true;
    try {
      const listing = await native!.core.invoke<ExternalCsvListing>('list_external_csv_files', { expectedDirectory: saved.directory });
      if (change !== configChange) return;
      showFiles(listing.files);
      for (const file of listing.files) {
        if (change !== configChange) return;
        try {
          await updateFile(file, saved, change);
        } catch (error) {
          if (change === configChange) failures.set(file.fileName, message(error));
        }
        // Give chart rendering and settings input time between files in a bulk refresh.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      if (change !== configChange) return;
      issues(listing.conflicts);
      if (!files.length && !listing.conflicts.length) setStatus(copy.empty);
      else {
        const synced = files.filter(({ fileName, revision }) => imported.get(fileName) === revision && !failures.has(fileName)).length;
        const failuresCount = files.length - synced + listing.conflicts.length;
        setStatus([`已同步 ${synced} 个标的${failuresCount ? `，${failuresCount} 个待处理` : ''}。`,
          `Synced ${synced} ticker${synced === 1 ? '' : 's'}${failuresCount ? `, ${failuresCount} pending` : ''}.`]);
      }
    } catch (error) {
      if (change === configChange) setStatus(message(error));
    } finally {
      loading = false;
      if (queued) {
        queued = false;
        refresh();
      } else if (settings?.directory) {
        timer = window.setTimeout(refresh, settings.refreshSeconds * 1000);
      }
    }
  }

  function select(symbol: string, closeSettings = false) {
    const value = symbol.trim().toUpperCase();
    if (!files.some((file) => file.symbol === value)) return false;
    active = { symbol: value, open: true, closeSettings };
    ticker.value = value;
    refresh();
    return true;
  }

  function releaseChart() { active = undefined; }

  view.addEventListener('click', () => { select(ticker.value, true); });
  scan.addEventListener('click', refresh);
  get('[data-csv-copy="guide"]').addEventListener('click', () => window.dispatchEvent(new Event('workbench-csv-guide')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    setStatus(copy.saving);
    try {
      const saved = await native.core.invoke<ExternalCsvSettings>('set_external_csv_settings', { settings: {
        directory: path.value, refreshSeconds: interval.valueAsNumber, timeZone: zone.value, intradayTimeBasis: basis.value,
      } });
      apply(saved);
    } catch (error) { setStatus(message(error)); }
    finally { save.disabled = false; }
  });
  void native.core.invoke<ExternalCsvSettings>('get_external_csv_settings', {}).then(apply,
    (error) => setStatus(message(error))).finally(() => { save.disabled = false; });

  return { select, releaseChart, refresh };
}
