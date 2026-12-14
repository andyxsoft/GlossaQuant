import './stock-screener.css';
import {scanTicket,type ScanTicket,type ScanRequest} from './agent-scan';
import { getLocale, onLocaleChange } from './i18n';
import {
  defaultScreenerRequest, formatScreenerValue, loadScreenerProfiles, readScreenerRequest, saveScreenerProfiles,
  screenerColumns, screenerFields, screenerLabel, screenerMarkets, screenerPresets,
  type ScreenerFilter, type ScreenerKey, type ScreenerMarket, type ScreenerNumericKey, type ScreenerPage,
  type ScreenerProfile, type ScreenerRequest, type ScreenerScope, type ScreenerScopeOption, type ScreenerSearchRequest,
} from './stock-screener-model';
import { symbolMarket, type SymbolItem } from './symbols';
import { symbolDisplayName } from './symbol-display-name';

export interface ScreenerScanProgress { checked: number; total?: number }

interface ScreenerOptions {
  search(request: ScreenerSearchRequest, signal: AbortSignal, onProgress: (progress: ScreenerScanProgress) => void): Promise<ScreenerPage>;
  scopes?(): ScreenerScopeOption[];
  openChart(item: SymbolItem): void;
  addToWatchlist(item: SymbolItem): boolean;
  inWatchlist(symbol: string): boolean;
  flagButton?(item: SymbolItem, onSaved: (saved?: boolean) => void): HTMLButtonElement | undefined;
}

interface FilterFields {
  key: ScreenerKey;
  min?: HTMLInputElement;
  max?: HTMLInputElement;
  signal?: HTMLSelectElement;
  remove: HTMLButtonElement;
  row: HTMLElement;
}

const copy = {
  title: ['股票筛选', 'Stock screener'], close: ['关闭', 'Close'], market: ['市场', 'Market'],
  scope: ['筛选范围', 'Screening universe'], allStocks: ['全部股票', 'All stocks'],
  flagFailed: ['未能保存 {symbol} 的颜色标记。', 'Could not save the color flag for {symbol}.'],
  watchlists: ['自选列表', 'Watchlists'], flaggedLists: ['颜色标记', 'Color flags'],
  missingList: ['该自选列表已删除', 'This watchlist was deleted'],
  chooseList: ['该自选列表已删除，请选择新的筛选范围。', 'This watchlist was deleted. Choose another screening universe.'],
  emptyList: ['这个范围内没有符合当前市场的股票。', 'This list has no stocks in the selected market.'],
  scanning: ['正在将长桥筛选结果与名单逐页核对…', 'Checking the list against Longbridge results…'],
  checked: ['已核对长桥结果 {checked} 条', 'Checked {checked} Longbridge results'],
  checkedTotal: ['已核对长桥结果 {checked} / {total} 条', 'Checked {checked} of {total} Longbridge results'],
  cancelScan: ['取消筛选', 'Cancel screening'], cancelled: ['已取消本次筛选。', 'Screening cancelled.'],
  scanTimeout: ['长桥范围选股超时，请增加筛选条件后重试。', 'Longbridge screening timed out. Add a filter and retry.'],
  scanIncomplete: ['长桥未返回完整的选股范围，请增加筛选条件后重试。', 'Longbridge did not return a complete result. Add a filter and retry.'],
  invalidScope: ['选股标的范围无效。', 'The selected stock universe is invalid.'],
  scanUnavailable: ['长桥范围选股暂不可用，请重试。', 'Scoped Longbridge screening is temporarily unavailable. Try again.'],
  add: ['添加条件', 'Add filter'], remove: ['移除 {name}', 'Remove {name}'], apply: ['筛选', 'Screen'],
  reset: ['清除条件', 'Clear filters'], min: ['最小值', 'Min'], max: ['最大值', 'Max'],
  minimum: ['{name}最小值', '{name} minimum'], maximum: ['{name}最大值', '{name} maximum'],
  signal: ['选择信号', 'Select a signal'], signalName: ['{name}信号', '{name} signal'],
  presets: ['常用筛选', 'Presets'], choosePreset: ['选择预设', 'Select preset'],
  saved: ['已保存的筛选', 'Saved screens'], profiles: ['选择已保存筛选', 'Select a saved screen'],
  load: ['载入', 'Load'], replace: ['更新所选', 'Update selected'], removeProfile: ['删除所选', 'Delete selected'],
  profileName: ['筛选名称', 'Screen name'], save: ['保存条件', 'Save screen'],
  confirmDelete: ['删除「{name}」？', 'Delete “{name}”?'], confirm: ['确认删除', 'Delete screen'], cancel: ['取消', 'Cancel'],
  stored: ['已保存「{name}」', 'Saved “{name}”'], deleted: ['已删除「{name}」', 'Deleted “{name}”'],
  nameRequired: ['请输入筛选名称', 'Enter a screen name'], nameInUse: ['已有同名筛选，可选择它再更新', 'Select the existing screen to update it'],
  saveFailed: ['筛选条件保存失败', 'Could not save screens'],
  invalidNumber: ['请输入有效的数字', 'Enter a valid number'], missingRange: ['请填写至少一个边界', 'Enter at least one bound'],
  badRange: ['最小值不能大于最大值', 'Minimum must not exceed maximum'], invalidRequest: ['请检查筛选条件', 'Check the filter conditions'],
  dirty: ['条件已修改，点击「筛选」应用', 'Select Screen to apply filter changes'],
  source: ['长桥 · 市场币种 {currency}', 'Longbridge · Market currency {currency}'],
  listingCurrency: ['证券币种', 'Listing currency'], loading: ['正在查询长桥…', 'Loading from Longbridge…'],
  failed: ['长桥筛选失败', 'Could not screen stocks with Longbridge'], retry: ['重试', 'Retry'],
  noResults: ['没有匹配的股票', 'No stocks match these filters'], noPage: ['这一页没有返回股票', 'No stocks were returned for this page'],
  matches: ['{count} 个匹配', '{count} matches'], results: ['筛选结果', 'Screening results'], pageSort: ['按当前页排序', 'Sorted within the current page'],
  symbol: ['标的', 'Symbol'], watchlist: ['自选', 'Watchlist'], open: ['打开 {symbol} 图表', 'Open {symbol} chart'],
  watch: ['＋自选', '+ Watchlist'], addWatch: ['将 {symbol} 加入自选', 'Add {symbol} to watchlist'],
  added: ['已添加', 'Added'], inWatch: ['{symbol} 已在自选', '{symbol} is in your watchlist'],
  watchFailed: ['未能添加 {symbol} 到自选', 'Could not add {symbol} to the watchlist'],
  flagSaved: ['已更新 {symbol} 的颜色标记', 'Updated the color flag for {symbol}'],
  prev: ['上一页', 'Previous'], next: ['下一页', 'Next'], page: ['第 {page} / {pages} 页', 'Page {page} of {pages}'],
  sortAsc: ['按{name}升序', 'Sort {name} ascending'], sortDesc: ['按{name}降序', 'Sort {name} descending'],
} as const;

type Message = keyof typeof copy;
type Values = Record<string, string>;

function label(key: Message, values: Values = {}) {
  return screenerLabel(copy[key]).replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = text;
  return result;
}

function action(text: string, handler: () => void, className = 'button subtle') {
  const button = node('button', className, text);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function field(key: ScreenerKey): {
  label: readonly [string, string]; unit?: string; signals?: readonly { value: string; label: readonly [string, string] }[];
} {
  return screenerFields[key];
}

const fieldKeys = Object.keys(screenerFields) as ScreenerKey[];
const numericColumns = [...new Set([...screenerColumns, ...fieldKeys.filter((key) => !field(key).signals?.length)])];

function sortableValue(value?: string | null) {
  if (value == null || !value.trim()) return undefined;
  const number = Number(value.replace(/,/g, ''));
  return Number.isFinite(number) ? number : undefined;
}

function matchingName(value: string) {
  return value.trim().normalize('NFKC').toLocaleLowerCase('en');
}

export function createStockScreener(launcher: HTMLButtonElement, options: ScreenerOptions) {
  const dialog = node('dialog', 'stock-screener');
  dialog.id = 'stock-screener';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'stock-screener-title');
  dialog.innerHTML = `
    <header class="screen-header">
      <h2 id="stock-screener-title" data-screen-label="title"></h2>
      <button type="button" class="button subtle" data-screen-label="close"></button>
    </header>
    <form class="screen-form" novalidate>
      <div class="screen-universe">
        <div class="screen-market" role="group"></div>
        <label class="screen-scope"><span data-screen-label="scope"></span><select></select></label>
      </div>
      <div class="screen-filters"></div>
      <div class="screen-filter-tools">
        <select class="screen-field-picker"></select>
        <select class="screen-presets"></select>
        <button type="button" class="button subtle screen-reset" data-screen-label="reset"></button>
        <button type="submit" class="button primary" data-screen-label="apply"></button>
      </div>
      <p class="screen-feedback screen-form-status" role="status"></p>
    </form>
    <details class="screen-profiles">
      <summary data-screen-label="saved"></summary>
      <div class="screen-profile-controls">
        <select class="screen-profile-picker"></select>
        <button type="button" class="button subtle screen-load-profile" data-screen-label="load"></button>
        <button type="button" class="button subtle screen-replace-profile" data-screen-label="replace"></button>
        <button type="button" class="button subtle screen-remove-profile" data-screen-label="removeProfile"></button>
      </div>
      <form class="screen-profile-save">
        <input type="text" class="screen-profile-name" maxlength="40" autocomplete="off">
        <button type="submit" class="button" data-screen-label="save"></button>
      </form>
      <div class="screen-profile-controls screen-delete-confirmation" hidden>
        <p class="screen-feedback"></p>
        <button type="button" class="button screen-remove" data-screen-label="confirm"></button>
        <button type="button" class="button subtle" data-screen-label="cancel"></button>
      </div>
      <p class="screen-feedback screen-profile-status" role="status"></p>
    </details>
    <section class="screen-results" aria-labelledby="stock-screener-results">
      <div class="screen-result-heading">
        <strong id="stock-screener-results" data-screen-label="results"></strong>
        <span class="screen-status screen-source"></span>
        <span class="screen-status screen-sort-scope" data-screen-label="pageSort" hidden></span>
      </div>
      <p class="screen-status screen-result-status" role="status"></p>
      <button type="button" class="button subtle screen-cancel-scan" data-screen-label="cancelScan" hidden></button>
      <p class="screen-feedback screen-watch-status" role="status"></p>
      <div class="screen-retry" hidden><button type="button" class="button subtle" data-screen-label="retry"></button></div>
      <div class="screen-table-wrapper" tabindex="0" role="region" aria-labelledby="stock-screener-results" hidden>
        <table aria-labelledby="stock-screener-results"><thead><tr></tr></thead><tbody></tbody></table>
      </div>
    </section>
    <footer class="screen-paging" hidden>
      <button type="button" class="button subtle" data-screen-label="prev"></button>
      <span></span>
      <button type="button" class="button subtle" data-screen-label="next"></button>
    </footer>`;
  const flagStatus = node('p', 'screen-flag-status sr-only');
  flagStatus.setAttribute('role', 'status');
  dialog.append(flagStatus);
  document.body.append(dialog);
  const get = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const markets = get('.screen-market');
  const scopePicker = get<HTMLSelectElement>('.screen-scope select');
  const cancelScan = get<HTMLButtonElement>('.screen-cancel-scan');
  scopePicker.closest('label')!.hidden = !options.scopes;
  const form = get<HTMLFormElement>('.screen-form');
  const filters = get('.screen-filters');
  const filterPicker = get<HTMLSelectElement>('.screen-field-picker');
  const presets = get<HTMLSelectElement>('.screen-presets');
  const formStatus = get('.screen-form-status');
  const profilePicker = get<HTMLSelectElement>('.screen-profile-picker');
  const profileName = get<HTMLInputElement>('.screen-profile-name');
  const profileStatus = get('.screen-profile-status');
  const confirmation = get('.screen-delete-confirmation');
  const loadProfile = get<HTMLButtonElement>('.screen-load-profile');
  const replaceProfile = get<HTMLButtonElement>('.screen-replace-profile');
  const removeProfile = get<HTMLButtonElement>('.screen-remove-profile');
  const resultStatus = get('.screen-result-status');
  const resultSection = get('.screen-results');
  const watchStatus = get('.screen-watch-status');
  const sortScope = get('.screen-sort-scope');
  const source = get('.screen-source');
  const retry = get('.screen-retry');
  const table = get('.screen-table-wrapper');
  const tableHead = get('thead tr');
  const tableBody = get('tbody');
  const paging = get('.screen-paging');
  const previousPage = get<HTMLButtonElement>('[data-screen-label="prev"]');
  const nextPage = get<HTMLButtonElement>('[data-screen-label="next"]');
  const pageLabel = get('.screen-paging span');
  const marketButtons = new Map<ScreenerMarket, HTMLButtonElement>();
  let draftMarket = defaultScreenerRequest().market;
  let activeScope: ScreenerScope = 'market';
  let scopeOptions = new Map<ScreenerScope, ScreenerScopeOption>();
  let activeRequest = defaultScreenerRequest(draftMarket);
  let activePage: ScreenerPage | undefined;
  let lastCompleted: { id: string; completed_at: string; scope_id: ScreenerScope; scope_name: string | null;
    request: ScreenerRequest; page: ScreenerPage } | undefined;
  let screenAbort: AbortController | undefined;
  let progress: ScreenerScanProgress | undefined;
  let emptyScope = false;
  let fields: FilterFields[] = [];
  let profiles: ScreenerProfile[] = [];
  let version = 0;
  let busy = false;
  let failure: string | undefined;
  let dirty = false;

  function feedback(element: HTMLElement, text = '', error = false) {
    element.textContent = text;
    element.dataset.error = String(error);
  }

  function renderScopePicker() {
    scopeOptions = new Map((options.scopes?.() ?? []).map((scope) => [scope.id, scope]));
    const watchlists = node('optgroup');
    watchlists.label = label('watchlists');
    const flags = node('optgroup');
    flags.label = label('flaggedLists');
    for (const scope of scopeOptions.values()) {
      const group = scope.id.startsWith('watchlist:') ? watchlists : flags;
      group.append(new Option(scope.name, scope.id));
    }
    scopePicker.replaceChildren(new Option(label('allStocks'), 'market'));
    if (watchlists.childElementCount) scopePicker.append(watchlists);
    if (flags.childElementCount) scopePicker.append(flags);
    if (activeScope !== 'market' && !scopeOptions.has(activeScope)) {
      const missing = new Option(label('missingList'), activeScope);
      missing.disabled = true;
      scopePicker.append(missing);
    }
    scopePicker.value = activeScope;
  }

  function scopedSymbols(scope: ScreenerScope, market: ScreenerMarket) {
    return scopeOptions.get(scope)?.symbols.filter((symbol) => symbolMarket(symbol) === market);
  }

  function markDirty(next: boolean) {
    dirty = next;
    for (const filter of fields) {
      for (const control of [filter.min, filter.max, filter.signal]) control?.removeAttribute('aria-invalid');
    }
    feedback(formStatus, next ? label('dirty') : '');
  }

  function numberInput() {
    const input = node('input');
    input.type = 'number';
    input.step = 'any';
    input.addEventListener('input', () => markDirty(true));
    return input;
  }

  function removeFilter(filter: FilterFields) {
    const index = fields.indexOf(filter);
    fields.splice(index, 1);
    filter.row.remove();
    updateFilterPicker();
    markDirty(true);
    (fields[index]?.remove ?? fields[index - 1]?.remove ?? filterPicker).focus();
  }

  function addFilter({ key, min, max, signal }: ScreenerFilter, focus = false) {
    const row = node('div', 'screen-filter');
    row.dataset.filterKey = key;
    const title = node('strong', 'screen-filter-title');
    row.append(title);
    const remove = action('×', () => removeFilter(filter), 'button subtle screen-filter-remove');
    const filter: FilterFields = { key, row, remove };
    if (field(key).signals?.length) {
      const select = node('select');
      filter.signal = select;
      select.addEventListener('change', () => markDirty(true));
      row.append(select);
    } else {
      filter.min = numberInput();
      filter.max = numberInput();
      filter.min.value = min === undefined ? '' : String(min);
      filter.max.value = max === undefined ? '' : String(max);
      row.append(filter.min, filter.max);
    }
    row.append(remove);
    filters.append(row);
    fields.push(filter);
    updateFilterLabels(filter);
    if (filter.signal && signal) filter.signal.value = signal;
    if (focus) (filter.signal ?? filter.min)?.focus();
  }

  function updateFilterLabels(filter: FilterFields) {
    const definition = field(filter.key);
    const name = screenerLabel(definition.label);
    const unit = labelUnit(filter.key, draftMarket);
    filter.row.querySelector('.screen-filter-title')!.textContent = unit ? `${name} · ${unit}` : name;
    filter.remove.setAttribute('aria-label', label('remove', { name }));
    if (filter.signal) {
      const value = filter.signal.value;
      filter.signal.setAttribute('aria-label', label('signalName', { name }));
      filter.signal.replaceChildren(new Option(label('signal'), ''), ...(definition.signals ?? [])
        .map((option) => new Option(screenerLabel(option.label), option.value)));
      filter.signal.value = value;
      return;
    }
    filter.min?.setAttribute('aria-label', label('minimum', { name }));
    filter.max?.setAttribute('aria-label', label('maximum', { name }));
    if (filter.min) filter.min.placeholder = label('min');
    if (filter.max) filter.max.placeholder = label('max');
  }

  function updateFilterPicker() {
    filterPicker.setAttribute('aria-label', label('add'));
    const available = fieldKeys.filter((key) => !fields.some((filter) => filter.key === key));
    filterPicker.replaceChildren(new Option(label('add'), ''), ...available.map((key) => new Option(screenerLabel(field(key).label), key)));
    filterPicker.disabled = !available.length;
  }

  function labelUnit(key: ScreenerKey, market: ScreenerMarket, provided?: string) {
    const currency = screenerMarkets[market].currency;
    const unit = field(key).unit ?? provided;
    switch (unit) {
      case 'currency': return market === 'HK' ? label('listingCurrency') : currency;
      case '亿':
      case '100M': return screenerLabel(['亿', '100M']);
      case '万':
      case '10K': return screenerLabel(['万', '10K']);
      default: return unit || '';
    }
  }

  function replaceDraft(request: ScreenerRequest) {
    draftMarket = request.market;
    filters.replaceChildren();
    fields = [];
    for (const filter of request.filters) addFilter(filter);
    setMarketButtons();
    updateFilterPicker();
    markDirty(false);
  }

  function setMarketButtons() {
    markets.setAttribute('aria-label', label('market'));
    for (const [key, button] of marketButtons) {
      button.textContent = screenerLabel(screenerMarkets[key].label);
      button.setAttribute('aria-pressed', String(draftMarket === key));
    }
  }

  function invalid(message: Message, input?: HTMLInputElement | HTMLSelectElement): undefined {
    feedback(formStatus, label(message), true);
    input?.setAttribute('aria-invalid', 'true');
    input?.focus();
    return undefined;
  }

  function collectRequest() {
    const values: ScreenerFilter[] = [];
    for (const { min, max, signal, key } of fields) {
      if (signal) {
        if (!signal.value) return invalid('signal', signal);
        values.push({ key, signal: signal.value });
        continue;
      }
      if (!min || !max) continue;
      if (min.validity.badInput || max.validity.badInput) return invalid('invalidNumber', min.validity.badInput ? min : max);
      const lower = min.value === '' ? undefined : min.valueAsNumber;
      const upper = max.value === '' ? undefined : max.valueAsNumber;
      if (lower === undefined && upper === undefined) return invalid('missingRange', min);
      if (lower !== undefined && upper !== undefined && lower > upper) return invalid('badRange', max);
      values.push({ key, min: lower, max: upper });
    }
    return readScreenerRequest({ market: draftMarket, filters: values, sort: activeRequest.sort, page: 0 }) ?? invalid('invalidRequest');
  }

  function setSort(key: ScreenerNumericKey) {
    const direction = activeRequest.sort.key === key && activeRequest.sort.direction === 'desc' ? 'asc' : 'desc';
    if (activePage?.sortScope === 'global') {
      void search({ ...activeRequest, sort: { key, direction }, page: 0 }, key);
      return;
    }
    activeRequest = { ...activeRequest, sort: { key, direction }, page: activePage?.sortScope === 'complete' ? 0 : activeRequest.page };
    renderResults(key);
    if (activePage?.sortScope === 'complete') table.scrollTop = 0;
  }

  function renderTable(focusSort?: ScreenerNumericKey) {
    if (!activePage) return;
    const columns = [...numericColumns, ...activeRequest.filters.map(({ key }) => key).filter((key) => field(key).signals?.length)];
    const first = node('th', '', label('symbol'));
    first.scope = 'col';
    const heading = [first];
    let newFocus: HTMLButtonElement | undefined;
    for (const key of columns) {
      const name = screenerLabel(field(key).label);
      const unit = labelUnit(key, activeRequest.market, activePage.units?.[key]);
      const text = unit ? `${name} (${unit})` : name;
      const column = node('th');
      column.scope = 'col';
      if (field(key).signals?.length) column.textContent = text;
      else {
        const numericKey = key as ScreenerNumericKey;
        const sorted = activeRequest.sort.key === key;
        const ascending = activeRequest.sort.direction === 'asc';
        if (sorted) column.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
        const button = action(text, () => setSort(numericKey), 'screen-sort');
        button.dataset.sort = key;
        button.setAttribute('aria-label', label(sorted && !ascending ? 'sortAsc' : 'sortDesc', { name: text }));
        if (sorted) {
          const arrow = node('span', '', ascending ? '↑' : '↓');
          arrow.setAttribute('aria-hidden', 'true');
          button.append(arrow);
        }
        if (focusSort === key) newFocus = button;
        column.append(button);
      }
      heading.push(column);
    }
    const watch = node('th', '', label('watchlist'));
    watch.scope = 'col';
    tableHead.replaceChildren(...heading, watch);

    const { key, direction } = activeRequest.sort;
    const complete = activePage.sortScope === 'complete';
    const all = activePage.sortScope === 'global' ? activePage.rows : [...activePage.rows].sort((first, second) => {
      const a = sortableValue(first.values[key]);
      const b = sortableValue(second.values[key]);
      const order = a === undefined || b === undefined ? Number(a === undefined) - Number(b === undefined)
        : direction === 'asc' ? a - b : b - a;
      return order || (complete ? first.symbol.localeCompare(second.symbol, 'en') : 0);
    });
    const offset = activeRequest.page * activePage.pageSize;
    const rows = complete ? all.slice(offset, offset + activePage.pageSize) : all;
    tableBody.replaceChildren(...rows.map(({ symbol, name, values }) => {
      const row = node('tr');
      row.dataset.symbol = symbol;
      const item = { symbol, name };
      const open = action('', () => {
        dialog.close();
        options.openChart(item);
      }, 'screen-symbol');
      open.setAttribute('aria-label', label('open', { symbol }));
      open.append(node('strong', '', symbol));
      const displayName = symbolDisplayName(symbol, name);
      if (displayName !== symbol) open.append(node('small', '', displayName));
      const symbolCell = node('td');
      const identity = node('div', 'screen-symbol-identity');
      let flag = options.flagButton?.(item, refreshFlag);
      if (flag) identity.append(flag);
      identity.append(open);
      symbolCell.append(identity);
      function refreshFlag(saved = true) {
        if (!dialog.open || !row.isConnected) return;
        if (!saved) { flagStatus.textContent = label('flagFailed', { symbol }); return; }
        const previous = flag;
        const restoreFocus = document.activeElement === previous;
        flag = options.flagButton?.(item, refreshFlag);
        if (flag && previous) previous.replaceWith(flag);
        else if (flag) identity.prepend(flag);
        else previous?.remove();
        if (restoreFocus) (flag ?? open).focus({ preventScroll: true });
        flagStatus.textContent = label('flagSaved', { symbol });
        pruneFlagScope();
      }
      const watchCell = node('td');
      const add = action('', () => {
        if (options.inWatchlist(symbol)) return;
        const added = options.addToWatchlist(item) || options.inWatchlist(symbol);
        updateWatch(added);
        feedback(watchStatus, label(added ? 'inWatch' : 'watchFailed', { symbol }), !added);
      }, 'button subtle screen-watch');
      function updateWatch(added: boolean) {
        add.textContent = label(added ? 'added' : 'watch');
        add.setAttribute('aria-label', label(added ? 'inWatch' : 'addWatch', { symbol }));
        add.setAttribute('aria-disabled', String(added));
        add.setAttribute('aria-pressed', String(added));
      }
      updateWatch(options.inWatchlist(symbol));
      watchCell.append(add);
      row.append(symbolCell, ...columns.map((column) => node('td', 'screen-cell', formatScreenerValue(column, values[column] ?? null))), watchCell);
      return row;
    }));
    newFocus?.focus({ preventScroll: true });
  }

  function renderResults(focusSort?: ScreenerNumericKey) {
    const currency = activePage?.currency ?? screenerMarkets[activeRequest.market].currency;
    source.textContent = [scopeOptions.get(activeScope)?.name, label('source', { currency })].filter(Boolean).join(' · ');
    const format = new Intl.NumberFormat(getLocale());
    const hasRows = Boolean(activePage?.rows.length);
    const total = activePage?.total ?? 0;
    const pages = activePage ? Math.max(1, Math.ceil(total / activePage.pageSize)) : 0;
    const waiting = busy || failure !== undefined;
    table.hidden = waiting || !hasRows;
    sortScope.hidden = table.hidden || activePage?.sortScope !== 'page';
    retry.hidden = failure === undefined || (activeScope !== 'market' && !scopeOptions.has(activeScope));
    cancelScan.hidden = !busy || activeScope === 'market';
    resultSection.setAttribute('aria-busy', String(busy));
    if (busy) renderProgress();
    else feedback(resultStatus, failure !== undefined ? failure || label('failed') : emptyScope ? label('emptyList')
      : total === 0 ? label('noResults') : hasRows ? label('matches', { count: format.format(total) }) : label('noPage'), failure !== undefined);
    if (!table.hidden) renderTable(focusSort);
    else {
      tableHead.replaceChildren();
      tableBody.replaceChildren();
    }
    paging.hidden = waiting || pages <= 1;
    previousPage.disabled = waiting || activeRequest.page <= 0;
    nextPage.disabled = waiting || activeRequest.page >= pages - 1;
    pageLabel.textContent = label('page', { page: format.format(activeRequest.page + 1), pages: format.format(pages) });
  }

  function renderProgress() {
    if (!progress) {
      feedback(resultStatus, label(activeScope === 'market' ? 'loading' : 'scanning'));
      return;
    }
    const format = new Intl.NumberFormat(getLocale());
    feedback(resultStatus, label(progress.total === undefined ? 'checked' : 'checkedTotal', {
      checked: format.format(progress.checked), total: progress.total === undefined ? '' : format.format(progress.total),
    }));
  }

  function pruneFlagScope() {
    if (activePage?.sortScope !== 'complete' || (activeScope !== 'flagged' && !activeScope.startsWith('flag:'))) return;
    renderScopePicker();
    const symbols = new Set(scopedSymbols(activeScope, activeRequest.market));
    const rows = activePage.rows.filter(({ symbol }) => symbols.has(symbol));
    if (rows.length === activePage.rows.length) return;
    const restoreFocus = tableBody.contains(document.activeElement);
    activePage = { ...activePage, rows, total: rows.length };
    activeRequest = { ...activeRequest, page: Math.min(activeRequest.page, Math.max(0, Math.ceil(rows.length / activePage.pageSize) - 1)) };
    emptyScope = !symbols.size;
    renderResults();
    if (restoreFocus) (tableBody.querySelector<HTMLButtonElement>('.screen-symbol') ?? scopePicker).focus({ preventScroll: true });
  }

  let agentScan: ScanTicket|undefined;
  function stopScreen() {
    if(agentScan?.status==='running') agentScan.status='cancelled';
    agentScan=undefined;
    version += 1;
    screenAbort?.abort();
    screenAbort = undefined;
    busy = false;
  }

  async function search(request: ScreenerRequest, focusSort?: ScreenerNumericKey, scope = activeScope, record?:ScanTicket) {
    if (busy && scope === activeScope && JSON.stringify(request) === JSON.stringify(activeRequest)) return;
    stopScreen();
    const ticket = version;
    agentScan=record;
    if(record) record.cancel=()=>{if(agentScan===record && busy){stopScreen();renderResults();}};
    activeScope = scope;
    renderScopePicker();
    const symbols = scopedSymbols(scope, request.market);
    activeRequest = request;
    activePage = undefined;
    emptyScope = symbols?.length === 0;
    progress = undefined;
    failure = scope !== 'market' && !symbols ? label('chooseList') : undefined;
    feedback(watchStatus);
    flagStatus.textContent = '';
    if (failure || emptyScope) { renderResults(); return; }
    const controller = new AbortController();
    screenAbort = controller;
    busy = true;
    renderResults();
    try {
      const page = await options.search(symbols ? { ...request, page: 0, symbols } : request, controller.signal, (update) => {
        if (ticket !== version || !dialog.open || !Number.isSafeInteger(update.checked) || update.checked < 0) return;
        progress = update;
        if(record) record.progress=update;
        renderProgress();
      });
      if (ticket !== version || !dialog.open) return;
      if (symbols && JSON.stringify(symbols)!==JSON.stringify(options.scopes?.().find(s=>s.id===scope)?.symbols
          .filter(code=>symbolMarket(code)===request.market))) throw new Error(label('chooseList'));
      activePage = page;
      lastCompleted = { id: record?.id ?? crypto.randomUUID(), completed_at: new Date().toISOString(), scope_id: scope,
        scope_name: scope === 'market' ? null : scopeOptions.get(scope)?.name ?? null,
        request: { ...request, page: symbols ? 0 : request.page }, page };
      if(record){
        record.status='completed';
        record.rows=page.rows;
        record.completed_at=lastCompleted.completed_at;
        const {rows,...provider}=page;
        record.details={request,provider};
      }
      if (page.sortScope === 'complete') {
        const last = Math.max(0, Math.ceil(page.total / page.pageSize) - 1);
        if (activeRequest.page > last) activeRequest = { ...activeRequest, page: last };
      }
    } catch (error) {
      if (ticket !== version || !dialog.open) return;
      const detail = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
      const message = (['scanTimeout', 'scanIncomplete', 'scanUnavailable', 'invalidScope'] as const).find((key) => copy[key][0] === detail);
      failure = message ? label(message) : detail;
      if(record){record.status='failed';record.error=failure;}
    } finally {
      if (ticket === version && dialog.open) {
        busy = false;
        screenAbort = undefined;
        renderResults(document.activeElement === document.body || resultSection.contains(document.activeElement) ? focusSort : undefined);
      }
    }
  }

  function switchMarket(market: ScreenerMarket) {
    if (market === draftMarket) return;
    draftMarket = market;
    setMarketButtons();
    fields.forEach(updateFilterLabels);
    void search({ ...activeRequest, market, page: 0 });
  }

  function renderProfiles(selected = profilePicker.value) {
    profilePicker.replaceChildren(new Option(label('profiles'), ''), ...profiles.map(({ id, name }) => new Option(name, id)));
    profilePicker.value = selected;
    const available = !profiles.some(({ id }) => id === selected);
    for (const button of [loadProfile, replaceProfile, removeProfile]) button.disabled = available;
  }

  function saveProfiles(next: ScreenerProfile[], message: Message, name: string, selected?: string) {
    try {
      saveScreenerProfiles(next);
      profiles = next;
      renderProfiles(selected);
      feedback(profileStatus, label(message, { name }));
      return true;
    } catch {
      feedback(profileStatus, label('saveFailed'), true);
      return false;
    }
  }

  function selectedProfile() {
    return profiles.find(({ id }) => id === profilePicker.value);
  }

  function cancelDelete() {
    confirmation.hidden = true;
  }

  function localize() {
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-screen-label]')) {
      element.textContent = label(element.dataset.screenLabel as Message);
    }
    setMarketButtons();
    fields.forEach(updateFilterLabels);
    updateFilterPicker();
    presets.setAttribute('aria-label', label('presets'));
    presets.replaceChildren(new Option(label('choosePreset'), ''), ...screenerPresets.map((preset) => new Option(screenerLabel(preset.label), preset.id)));
    profilePicker.setAttribute('aria-label', label('profiles'));
    profileName.setAttribute('aria-label', label('profileName'));
    profileName.placeholder = label('profileName');
    renderProfiles();
    if (!confirmation.hidden) confirmation.querySelector('p')!.textContent = label('confirmDelete', { name: selectedProfile()?.name ?? '' });
    feedback(formStatus, dirty ? label('dirty') : '');
    feedback(profileStatus);
    feedback(watchStatus);
    renderResults();
  }

  for (const key of Object.keys(screenerMarkets) as ScreenerMarket[]) {
    const button = action('', () => switchMarket(key), 'button');
    button.dataset.market = key;
    markets.append(button);
    marketButtons.set(key, button);
  }
  scopePicker.addEventListener('change', () => {
    const next = scopePicker.value as ScreenerScope;
    if (next !== activeScope && (next === 'market' || scopeOptions.has(next))) void search({ ...activeRequest, page: 0 }, undefined, next);
  });
  cancelScan.addEventListener('click', () => {
    if (!busy) return;
    stopScreen();
    failure = label('cancelled');
    renderResults();
    retry.querySelector('button')?.focus();
  });
  filterPicker.addEventListener('change', () => {
    const key = filterPicker.value as ScreenerKey;
    if (!Object.hasOwn(screenerFields, key) || fields.some((filter) => filter.key === key)) return;
    addFilter({ key }, true);
    updateFilterPicker();
    markDirty(true);
  });
  presets.addEventListener('change', () => {
    const preset = screenerPresets.find(({ id }) => id === presets.value);
    presets.value = '';
    if (!preset) return;
    const request = { market: draftMarket, filters: [...preset.filters], sort: preset.sort, page: 0 };
    replaceDraft(request);
    void search(request);
  });
  get('.screen-reset').addEventListener('click', () => {
    const request = defaultScreenerRequest(draftMarket);
    replaceDraft(request);
    void search(request);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const request = collectRequest();
    if (!request) return;
    markDirty(false);
    void search(request);
  });
  profilePicker.addEventListener('change', () => { cancelDelete(); renderProfiles(); });
  loadProfile.addEventListener('click', () => {
    const selected = selectedProfile();
    if (!selected) return;
    cancelDelete();
    const request = { ...selected.request, page: 0 };
    replaceDraft(request);
    void search(request, undefined, selected.scope ?? 'market');
  });
  get('.screen-profile-save').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = profileName.value.trim();
    if (!name) {
      feedback(profileStatus, label('nameRequired'), true);
      profileName.focus();
      return;
    }
    if (profiles.some((existing) => matchingName(existing.name) === matchingName(name))) {
      feedback(profileStatus, label('nameInUse'), true);
      return;
    }
    const request = collectRequest();
    if (!request) return;
    const profile: ScreenerProfile = { id: crypto.randomUUID(), name, request, scope: activeScope };
    cancelDelete();
    if (saveProfiles([...profiles, profile], 'stored', name, profile.id)) profileName.value = '';
  });
  replaceProfile.addEventListener('click', () => {
    const selected = selectedProfile();
    const request = selected && collectRequest();
    if (!selected || !request) return;
    cancelDelete();
    saveProfiles(profiles.map((profile) => profile.id === selected.id ? { ...profile, request, scope: activeScope } : profile), 'stored', selected.name);
  });
  removeProfile.addEventListener('click', () => {
    const selected = selectedProfile();
    if (!selected) return;
    confirmation.querySelector('p')!.textContent = label('confirmDelete', { name: selected.name });
    confirmation.hidden = false;
    get<HTMLButtonElement>('[data-screen-label="cancel"]').focus();
  });
  get('[data-screen-label="confirm"]').addEventListener('click', () => {
    const selected = selectedProfile();
    if (!selected) return;
    if (saveProfiles(profiles.filter(({ id }) => id !== selected.id), 'deleted', selected.name, '')) {
      cancelDelete();
      profilePicker.focus();
    }
  });
  get('[data-screen-label="cancel"]').addEventListener('click', () => { cancelDelete(); removeProfile.focus(); });
  get('[data-screen-label="retry"]').addEventListener('click', () => void search(activeRequest));

  function changePage(page: number) {
    const request = { ...activeRequest, page };
    if (activePage?.sortScope !== 'complete') { void search(request); return; }
    activeRequest = request;
    renderResults();
    table.scrollTop = 0;
  }

  previousPage.addEventListener('click', () => changePage(activeRequest.page - 1));
  nextPage.addEventListener('click', () => changePage(activeRequest.page + 1));

  function open() {
    if (dialog.open || launcher.disabled || document.querySelector('dialog[open]')) return;
    busy = false;
    profiles = loadScreenerProfiles();
    renderProfiles();
    cancelDelete();
    feedback(profileStatus);
    dialog.showModal();
    marketButtons.get(draftMarket)?.focus();
    void search(activeRequest);
  }

  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', dialog.id);
  launcher.addEventListener('click', open);
  get('[data-screen-label="close"]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    stopScreen();
    launcher.focus({ preventScroll: true });
  });
  onLocaleChange(localize);
  localize();
  function agentStart(scan:ScanRequest){
    if (busy || launcher.disabled || (dialog.open && dirty) || [...document.querySelectorAll('dialog[open]')].some(open=>open!==dialog))
      throw Error('当前选股器有未提交条件或正在执行。');
    const prior=scan.previous_id && scan.previous_id===lastCompleted?.id ? lastCompleted : undefined;
    const scope=(prior?.scope_id ?? scan.scope_id) as ScreenerScope;
    const request=prior?.request ?? (scan.market && readScreenerRequest({...defaultScreenerRequest(scan.market),filters:scan.filters}));
    renderScopePicker();
    if (!request || !scope || (scope!=='market' && !scopedSymbols(scope,request.market)?.length))
      throw Error('原筛选条件或市场范围不可用，请核对。');
    const record=scanTicket('stock',scope,{request});
    record.resultDialog=()=>dialog.open && !busy && !dirty && activePage && agentScan===record
      && record.status==='completed' ? dialog : undefined;
    if(!dialog.open) { profiles=loadScreenerProfiles();renderProfiles();cancelDelete();dialog.showModal(); }
    replaceDraft(request);
    void search(request,undefined,scope,record);
    return record;
  }
  return { open, agentStart, researchResult: () => ({ result: lastCompleted, view_status: busy ? 'running'
    : dirty ? 'edited' : failure ? 'error' : emptyScope ? 'empty_scope' : lastCompleted ? 'completed' : 'empty' }) };
}
