import './watchlist-transfer-view.css';
import { getLocale, onLocaleChange } from './i18n';
import { WATCHLIST_TRANSFER_MAX_BYTES, type parseWatchlistTransfer } from './watchlist-transfer';

export interface WatchlistTransferTarget {
  id: string;
  name: string;
  sections?: readonly { id: string; name: string }[];
}

export interface WatchlistImportResult {
  added: number;
  skipped: number;
}

type Preview = ReturnType<typeof parseWatchlistTransfer>;
type Mode = 'import' | 'export';
type Job = 'file' | 'verify' | 'add' | 'copy' | 'save';

interface TransferOptions {
  preview(text: string, listId: string): Preview;
  add(text: string, listId: string, sectionId?: string): WatchlistImportResult | Promise<WatchlistImportResult>;
  verify?(text: string, listId: string): Promise<void>;
  exportText(listId: string): string;
  copyText?(text: string): Promise<void>;
  downloadText?(text: string, filename: string): string | Promise<string>;
}

const copy = {
  import: ['导入标的', 'Import symbols'],
  export: ['导出自选列表', 'Export watchlist'],
  close: ['关闭', 'Close'],
  watchlist: ['自选列表', 'Watchlist'],
  source: ['标的代码', 'Symbol codes'],
  example: ['支持长桥代码和 TradingView 交易所前缀。可用逗号或换行分隔。', 'Accepts Longbridge codes and TradingView exchange prefixes, separated by commas or new lines.'],
  exampleInput: ['例如 AAPL.US 或 HKEX:700', 'Example AAPL.US or HKEX:700'],
  file: ['选择 TXT 文件', 'Choose TXT file'],
  section: ['导入到分组', 'Destination section'],
  ungrouped: ['未分组', 'Ungrouped'],
  preserve: ['保留原有分组', 'Keep imported sections'],
  preview: ['预览导入', 'Preview import'],
  verify: ['用长桥核验', 'Verify with Longbridge'],
  addSummary: ['可添加 {count}', '{count} to add'],
  duplicateSummary: ['重复 {count}', '{count} duplicates'],
  skipSummary: ['无法导入 {count}', '{count} unavailable'],
  confirm: ['添加 {count} 个标的', 'Add symbols ({count})'],
  confirmed: ['已添加 {added} 个标的，跳过 {skipped} 项。', 'Added {added} symbols. Skipped {skipped} items.'],
  more: ['另有 {count} 项未展开，已计入上方数量。', '{count} more items are included in the counts.'],
  ready: ['可添加', 'Ready to add'],
  invalid: ['代码格式无法识别', 'Unrecognized code'],
  ambiguous: ['请补充交易所前缀或市场后缀', 'Add an exchange prefix or market suffix'],
  unsupportedExchange: ['不支持此交易所', 'Unsupported exchange'],
  unsupportedMarket: ['不支持此行情市场', 'Unsupported market'],
  exchangeUnverified: ['尚未核对交易所，可改用长桥代码', 'Exchange unverified. Use a Longbridge code.'],
  exchangeMismatch: ['代码与交易所不匹配', 'Code and exchange do not match'],
  duplicate: ['列表中或本次导入有重复', 'Duplicate in watchlist or import'],
  limit: ['超出可导入数量', 'Import limit exceeded'],
  emptySource: ['请输入标的代码，或选择 TXT 文件。', 'Enter symbol codes or choose a TXT file.'],
  noSymbols: ['文本中没有可预览的标的代码。', 'The text contains no symbol codes to preview.'],
  tooLarge: ['TXT 文本超出 {size} KB 限制。请拆分后重试。', 'The text exceeds {size} KB. Split it and try again.'],
  badFile: ['请选择 UTF-8 编码的 TXT 文件。', 'Choose a UTF-8 TXT file.'],
  fileFailed: ['无法读取此文件。请检查编码或直接粘贴代码。', 'Could not read this file. Check its encoding or paste symbols directly.'],
  previewFailed: ['无法预览此列表。可关闭后重新打开导入。', 'Could not preview this watchlist. Close and reopen the import to try again.'],
  addFailed: ['无法添加标的。请检查自选列表和分组后重试。', 'Could not add the symbols. Check the watchlist and destination, then try again.'],
  verified: ['已更新核验结果。', 'Verification results updated.'],
  verifyFailed: ['暂时无法通过长桥核验。可检查连接，或使用长桥代码。', 'Could not verify with Longbridge. Check the connection or use Longbridge codes.'],
  verifyLimit: ['本次待核验的代码过多，请分批核验。', 'Too many symbols to verify at once. Verify smaller batches.'],
  targetChanged: ['列表或目标分组已变更，请重新打开导入。', 'The watchlist or destination changed. Reopen import to review it.'],
  changedPreview: ['预览结果已更新，请核对后再添加。', 'The preview has changed. Review it before adding symbols.'],
  reading: ['正在读取 TXT 文件…', 'Reading TXT file…'],
  verifying: ['正在核对交易所…', 'Checking exchanges…'],
  adding: ['正在添加标的…', 'Adding symbols…'],
  exportSource: ['导出内容', 'Export text'],
  exportFormat: ['UTF-8 TXT。每行一个长桥代码，分组以 ### 开头。', 'UTF-8 TXT with one Longbridge code per line. Sections start with ###.'],
  emptyExport: ['当前列表没有可导出的标的。', 'This watchlist has no symbols to export.'],
  exportFailed: ['无法读取此列表的导出内容。', 'Could not get export text for this watchlist.'],
  copy: ['复制文本', 'Copy text'],
  save: ['保存 TXT', 'Save TXT'],
  copied: ['已复制导出文本。', 'Export text copied.'],
  copyFailed: ['无法访问剪贴板。已选中文本，可手动复制。', 'Could not access the clipboard. The text is selected for manual copying.'],
  saved: ['已保存 {filename}。', 'Saved {filename}.'],
  saveFailed: ['无法保存 TXT。可重试或复制文本。', 'Could not save the TXT. Try again or copy the text.'],
} as const;

type CopyKey = keyof typeof copy;
type Notice = { key: CopyKey; tone?: 'error' | 'success'; values?: Record<string, string | number> };
const message = (key: CopyKey, values: Record<string, string | number> = {}) =>
  copy[key][getLocale() === 'en' ? 1 : 0].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    return typeof value === 'number' ? new Intl.NumberFormat(getLocale()).format(value) : value ?? '';
  });

function errorNotice(error: unknown, fallback: CopyKey): Notice {
  const code = error instanceof Error ? error.message : error;
  const key = code === 'watchlistTargetChanged' ? 'targetChanged' : code === 'watchlistVerificationLimit' ? 'verifyLimit' : fallback;
  return { key, tone: 'error' };
}

function filenameForList(name: string) {
  const stem = name.replace(/[^\p{L}\p{N} _-]/gu, '_').trim().slice(0, 64);
  return `${stem || 'watchlist'}.txt`;
}

export function createWatchlistTransferView(options: TransferOptions) {
  const dialog = document.createElement('dialog');
  dialog.id = 'watchlist-transfer-dialog';
  dialog.className = 'watchlist-transfer';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'watchlist-transfer-title');
  dialog.innerHTML = `
    <header class="watchlist-transfer-header">
      <div><h2 id="watchlist-transfer-title"></h2><p><span data-copy="watchlist"></span> · <strong></strong></p></div>
      <button type="button" class="button subtle" data-action="close">×</button>
    </header>
    <div class="watchlist-transfer-body" data-pane="import">
      <div class="watchlist-transfer-source">
        <div class="watchlist-transfer-source-top">
          <label for="watchlist-transfer-source" data-copy="source"></label>
          <button type="button" class="button subtle" data-action="file" data-copy="file"></button>
          <input type="file" accept=".txt,text/plain" hidden>
        </div>
        <textarea id="watchlist-transfer-source" rows="3" autocomplete="off" spellcheck="false" aria-describedby="watchlist-transfer-example"></textarea>
        <small id="watchlist-transfer-example" data-copy="example"></small>
      </div>
      <div class="watchlist-transfer-destination">
        <label for="watchlist-transfer-section" data-copy="section"></label>
        <select id="watchlist-transfer-section"></select>
      </div>
      <section class="watchlist-transfer-preview" aria-labelledby="watchlist-transfer-preview-title" hidden>
        <h3 id="watchlist-transfer-preview-title" data-copy="preview" tabindex="-1"></h3>
        <div class="watchlist-transfer-counts" role="status" aria-live="polite" aria-atomic="true"></div>
        <ul tabindex="0" aria-labelledby="watchlist-transfer-preview-title"></ul>
        <small class="watchlist-transfer-more" hidden></small>
      </section>
    </div>
    <div class="watchlist-transfer-body" data-pane="export" hidden>
      <div class="watchlist-transfer-source">
        <label for="watchlist-transfer-export" data-copy="exportSource"></label>
        <textarea id="watchlist-transfer-export" rows="6" readonly spellcheck="false" aria-describedby="watchlist-transfer-export-format"></textarea>
        <small id="watchlist-transfer-export-format" data-copy="exportFormat"></small>
      </div>
    </div>
    <p class="watchlist-transfer-status" role="status" aria-live="polite" aria-atomic="true"></p>
    <footer class="watchlist-transfer-footer">
      <button type="button" class="button subtle" data-action="verify" data-copy="verify" hidden></button>
      <button type="button" class="button primary" data-action="preview" data-copy="preview"></button>
      <button type="button" class="button primary" data-action="add" hidden></button>
      <button type="button" class="button subtle" data-action="copy" data-copy="copy" hidden></button>
      <button type="button" class="button primary" data-action="save" data-copy="save" hidden></button>
    </footer>`;
  document.body.append(dialog);

  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (value: string) => find<HTMLButtonElement>(`[data-action="${value}"]`);
  const source = find<HTMLTextAreaElement>('#watchlist-transfer-source');
  const exportSource = find<HTMLTextAreaElement>('#watchlist-transfer-export');
  const destination = find<HTMLSelectElement>('#watchlist-transfer-section');
  const inputFile = find<HTMLInputElement>('input[type=file]');
  const counts = find('.watchlist-transfer-counts');
  const lines = find('ul');
  const more = find('.watchlist-transfer-more');
  const status = find('.watchlist-transfer-status');
  let mode: Mode = 'import';
  let target: WatchlistTransferTarget | undefined;
  let opener: HTMLElement | undefined;
  let preview: Preview | undefined;
  let previewText: string | undefined;
  let notice: Notice | undefined;
  let pending: Job | undefined;
  let generation = 0;
  let destinationTouched = false;

  function paintDestination() {
    const prior = destination.value;
    const detectsSections = preview?.entries.some((entry) => entry.section);
    const choices = [new Option(message('ungrouped'), '')];
    if (detectsSections) choices.unshift(new Option(message('preserve'), 'file'));
    for (const section of target?.sections ?? []) choices.push(new Option(section.name, `section:${section.id}`));
    const signature = JSON.stringify(choices.map((choice) => [choice.value, choice.text]));
    if (destination.dataset.signature === signature) return;
    const hadSections = Array.from(destination.options).some((option) => option.value === 'file');
    destination.dataset.signature = signature;
    destination.replaceChildren(...choices);
    if (choices.some((choice) => choice.value === prior) && (destinationTouched || hadSections || !detectsSections)) destination.value = prior;
  }

  function previewRow(token: string, description: string) {
    const row = document.createElement('li');
    const code = document.createElement('code');
    const detail = document.createElement('span');
    code.textContent = token;
    detail.textContent = description;
    row.append(code, detail);
    return row;
  }

  function paintPreview() {
    const duplicates = preview?.issues.filter((issue) => issue.reason === 'duplicate').length ?? 0;
    const addCount = preview?.entries.length ?? 0;
    const skipped = (preview?.issues.length ?? 0) - duplicates;
    const hasRows = addCount + duplicates + skipped > 0;
    find('.watchlist-transfer-preview').hidden = !hasRows;
    if (!preview || !hasRows) {
      if (counts.childElementCount) counts.replaceChildren();
      if (lines.childElementCount) lines.replaceChildren();
      delete counts.dataset.signature;
      delete lines.dataset.signature;
      more.hidden = true;
      return;
    }
    const countItems = [
      ['add', message('addSummary', { count: addCount })],
      ['duplicate', message('duplicateSummary', { count: duplicates })],
      ['unsupported', message('skipSummary', { count: skipped })],
    ];
    const countsSignature = JSON.stringify(countItems);
    if (counts.dataset.signature !== countsSignature) {
      counts.dataset.signature = countsSignature;
      counts.replaceChildren(...countItems.map(([outcome, content]) => {
        const pill = document.createElement('span');
        pill.dataset.outcome = outcome;
        pill.textContent = content;
        return pill;
      }));
    }
    const rows = [
      ...preview.entries.map(({ item, token, section, line }) => ({
        symbol: token.toUpperCase() === item.symbol ? item.symbol : `${token} → ${item.symbol}`,
        label: section ? `${message('ready')} · ${section}` : message('ready'), line,
      })),
      ...preview.issues.map(({ token, line, reason }) => ({ symbol: token, label: message(reason), line })),
    ].sort((left, right) => left.line - right.line);
    const shown = rows.slice(0, 80);
    const rowSignature = JSON.stringify(shown);
    if (lines.dataset.signature !== rowSignature) {
      lines.dataset.signature = rowSignature;
      lines.replaceChildren(...shown.map(({symbol, label}) => previewRow(symbol, label)));
    }
    more.hidden = rows.length <= shown.length;
    more.textContent = message('more', { count: rows.length - shown.length });
  }

  function paint() {
    dialog.dataset.mode = mode;
    find('h2').textContent = message(mode);
    find('header strong').textContent = target?.name ?? '';
    action('close').setAttribute('aria-label', message('close'));
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-copy]')) node.textContent = message(node.dataset.copy as CopyKey);
    source.placeholder = message('exampleInput');
    const isImport = mode === 'import';
    find('[data-pane=import]').hidden = !isImport;
    find('[data-pane=export]').hidden = isImport;
    paintDestination();
    paintPreview();
    const saving = pending === 'add';
    source.readOnly = saving;
    destination.disabled = saving;
    action('close').disabled = saving;
    const addCount = preview?.entries.length ?? 0;
    action('preview').hidden = !isImport || Boolean(addCount);
    action('preview').disabled = Boolean(pending) || !source.value.trim();
    action('verify').hidden = !isImport || !options.verify || !preview?.issues.some((issue) => issue.reason === 'exchangeUnverified');
    action('verify').disabled = Boolean(pending);
    action('add').hidden = !isImport || !addCount;
    action('add').disabled = Boolean(pending);
    action('add').textContent = message('confirm', { count: addCount });
    action('file').disabled = Boolean(pending);
    for (const button of [action('copy'), action('save')]) {
      button.hidden = isImport || (button.dataset.action === 'save' && !options.downloadText);
      button.disabled = Boolean(pending) || !exportSource.value.trim();
    }
    const progress: CopyKey | undefined = pending === 'file' ? 'reading' : pending === 'verify' ? 'verifying' : saving ? 'adding' : undefined;
    const content = progress ? message(progress) : notice ? message(notice.key, notice.values) : '';
    if (status.textContent !== content) status.textContent = content;
    status.dataset.tone = progress ? '' : notice?.tone ?? '';
  }

  function inspect(text: string, listId: string) {
    previewText = preview = undefined;
    if (!text.trim()) { notice = {key:'emptySource', tone:'error'}; return false; }
    try {
      const result = options.preview(text, listId);
      if (result.tooLarge) {
        notice = { key: 'tooLarge', tone: 'error', values: { size: WATCHLIST_TRANSFER_MAX_BYTES / 1024 } };
        return false;
      }
      preview = result;
      previewText = text;
      notice = result.entries.length || result.issues.length ? undefined : { key: 'noSymbols' };
      return Boolean(result.entries.length || result.issues.length);
    } catch (error) {
      notice = errorNotice(error, 'previewFailed');
      return false;
    }
  }

  function inspectCurrent() {
    if (!target || pending) return;
    const reviewed = inspect(source.value, target.id);
    paint();
    if (reviewed) find('#watchlist-transfer-preview-title').focus();
  }

  async function readFile() {
    const file = inputFile.files?.[0];
    inputFile.value = '';
    if (!target || !file || pending) return;
    if (!/\.txt$/i.test(file.name)) { notice = { key: 'badFile', tone: 'error' }; paint(); return; }
    if (file.size > WATCHLIST_TRANSFER_MAX_BYTES) {
      notice = { key: 'tooLarge', tone: 'error', values: { size: WATCHLIST_TRANSFER_MAX_BYTES / 1024 } };
      paint();
      return;
    }
    const request = generation;
    const original = source.value;
    pending = 'file';
    paint();
    let loaded = false;
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (generation !== request) return;
      if (source.value === original) {
        source.value = text;
        loaded = inspect(text, target.id);
      }
    } catch {
      if (generation === request) notice = { key: 'fileFailed', tone: 'error' };
    } finally {
      if (generation === request) {
        pending = undefined;
        paint();
        if (loaded) find('#watchlist-transfer-preview-title').focus();
        else if (source.value === original) source.focus();
      }
    }
  }

  async function verify() {
    if (!target || pending || !options.verify || source.value !== previewText) return;
    const request = generation;
    const text = source.value;
    pending = 'verify';
    paint();
    try {
      await options.verify(text, target.id);
      if (generation === request && source.value === text && inspect(text, target.id)) notice = { key: 'verified', tone: 'success' };
    } catch (error) {
      if (generation === request && source.value === text) notice = errorNotice(error, 'verifyFailed');
    } finally {
      if (generation === request) {
        pending = undefined;
        paint();
        if (source.value === text) find('#watchlist-transfer-preview-title').focus();
      }
    }
  }

  async function add() {
    if (!target || pending || !preview?.entries.length || previewText !== source.value) return;
    const request = generation;
    const text = source.value;
    const listId = target.id;
    const approved = preview.entries.map(({item, section}) => [item.symbol, section]);
    if (!inspect(text, listId)) { paint(); return; }
    const current = preview?.entries.map(({item, section}) => [item.symbol, section]);
    if (JSON.stringify(approved) !== JSON.stringify(current)) {
      notice = { key: 'changedPreview' };
      paint();
      find('#watchlist-transfer-preview-title').focus();
      return;
    }
    const section = destination.value === 'file' ? undefined : destination.value.replace(/^section:/, '');
    pending = 'add';
    paint();
    try {
      const { added, skipped } = await options.add(text, listId, section);
      if (generation !== request) return;
      inspect(text, listId);
      notice = { key: 'confirmed', tone: 'success', values: { added, skipped } };
    } catch (error) {
      if (generation === request) notice = errorNotice(error, 'addFailed');
    } finally {
      if (generation === request) {
        pending = undefined;
        paint();
        if (!action('add').hidden) action('add').focus();
        else action('close').focus();
      }
    }
  }

  async function exportAction(job: 'copy' | 'save') {
    if (!target || pending || !exportSource.value.trim()) return;
    const request = generation;
    const text = exportSource.value;
    pending = job;
    paint();
    try {
      if (job === 'copy') {
        await (options.copyText ? options.copyText(text) : navigator.clipboard.writeText(text));
        if (generation === request) notice = { key: 'copied', tone: 'success' };
      } else if (options.downloadText) {
        const name = await options.downloadText(text, filenameForList(target.name));
        if (generation === request) notice = { key: 'saved', tone: 'success', values: { filename: name.split(/[\\/]/).at(-1) || filenameForList(target.name) } };
      }
    } catch {
      if (generation === request) notice = { key: job === 'copy' ? 'copyFailed' : 'saveFailed', tone: 'error' };
    } finally {
      if (generation === request) {
        pending = undefined;
        paint();
        if (notice?.key === 'copyFailed') { exportSource.focus(); exportSource.select(); }
        else action(job).focus();
      }
    }
  }

  function close() { if (dialog.open && pending !== 'add') dialog.close(); }

  function open(next: Mode, list: WatchlistTransferTarget, from?: HTMLElement) {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    generation += 1;
    opener = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    target = list;
    mode = next;
    pending = notice = preview = previewText = undefined;
    destinationTouched = false;
    source.value = exportSource.value = '';
    destination.replaceChildren();
    delete destination.dataset.signature;
    if (mode === 'export') {
      try {
        exportSource.value = options.exportText(list.id);
        if (!exportSource.value.trim()) notice = { key: 'emptyExport' };
      } catch { notice = { key: 'exportFailed', tone: 'error' }; }
    }
    paint();
    dialog.showModal();
    (mode === 'import' ? source : exportSource).focus();
  }

  source.addEventListener('input', () => { previewText = preview = notice = undefined; paint(); });
  destination.addEventListener('change', () => { destinationTouched = true; });
  action('close').addEventListener('click', close);
  action('preview').addEventListener('click', inspectCurrent);
  action('file').addEventListener('click', () => inputFile.click());
  inputFile.addEventListener('change', () => void readFile());
  action('verify').addEventListener('click', () => void verify());
  action('add').addEventListener('click', () => void add());
  action('copy').addEventListener('click', () => void exportAction('copy'));
  action('save').addEventListener('click', () => void exportAction('save'));
  dialog.addEventListener('cancel', (event) => { if (pending === 'add') event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    generation += 1;
    pending = undefined;
    if (opener?.isConnected) opener.focus();
    opener = undefined;
  });
  onLocaleChange(() => { if (dialog.open) paint(); });
  return { open, close };
}
