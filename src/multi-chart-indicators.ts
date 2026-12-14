import { workspaceStorage } from './workspace-storage';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type { ChartSlot } from './multi-chart-layout';
import { matchesScriptTerms, presetKeywords, type Preset } from './examples';
import { presetSummary } from './preset-guide';
import { previewButton } from './preset-preview';

export interface ChartIndicatorOption {
  id: string;
  name: string;
  visible: boolean;
  kind?: 'indicator' | 'strategy';
  author?: string;
  preset?: Preset;
  aliases?: readonly string[];
  favoriteId?: string;
}

interface IndicatorChooserOptions {
  list: () => readonly ChartIndicatorOption[];
  read: (slot: ChartSlot) => string[];
  set: (slot: ChartSlot, ids: string[] | null) => void;
  openPrimaryLibrary: () => void;
  openBacktest?: (slot: ChartSlot) => void;
  openTradingViewImport?: (slot: ChartSlot, opener?: HTMLElement) => void;
  favorite?: (id: string) => HTMLElement;
  isFavorite?: (id: string) => boolean;
  subscribeFavorites?: (listener: () => void) => () => void;
  issue?: (slot: ChartSlot, id: string) => string | undefined;
}

const copy = {
  title: ['副图 {slot} 的指标与策略', 'Indicators and strategies for secondary chart {slot}'],
  close: ['关闭', 'Close'],
  search: ['搜名称、用途或作者', 'Name, use or author'],
  preview: ['点模拟图看说明，勾选添加到图表', 'Preview a sample or check to add'],
  filter: ['脚本筛选', 'Filter scripts'],
  all: ['全部', 'All'],
  favorites: ['收藏', 'Favorites'],
  indicator: ['指标', 'Indicators'],
  strategy: ['策略', 'Strategies'],
  follow: ['恢复跟随共享指标', 'Follow shared indicators again'],
  library: ['打开主图脚本库', 'Open main chart script library'],
  report: ['查看回测', 'View backtest'],
  tradingViewImport: ['添加 TradingView 链接', 'Add TradingView link'],
  noScripts: ['没有可选脚本。', 'No scripts available.'],
  noResults: ['没有匹配的脚本。', 'No matching scripts.'],
  noFavorites: ['还没有收藏的脚本。', 'No favorite scripts yet.'],
} as const;

type ScriptKind = 'indicator' | 'strategy';

const disclosureKey = 'workbench.secondary-chart-script-folds.v1';

function loadCollapsedKinds(): Set<ScriptKind> {
  try {
    const saved: unknown = JSON.parse(workspaceStorage.getItem(disclosureKey) ?? 'null');
    if (Array.isArray(saved)) return new Set(saved.filter((kind) => kind === 'indicator' || kind === 'strategy'));
  } catch { /* The dialog still works when storage is unavailable. */ }
  return new Set();
}

function text(key: keyof typeof copy, slot?: ChartSlot) {
  return translateLabel(copy[key], undefined, slot === undefined ? undefined : { slot });
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', value = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  return node;
}

function fold(value: string) { return value.normalize('NFKC').toLocaleLowerCase(getLocale()); }

export function createChartIndicatorChooser(options: IndicatorChooserOptions) {
  const dialog = document.createElement('dialog');
  dialog.className = 'chart-indicator-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'chart-indicator-title');
  dialog.innerHTML = `<header><h2 id="chart-indicator-title"></h2><button class="button subtle" type="button" data-dismiss></button></header>
    <div class="chart-indicator-search">
      <input type="search" autocomplete="off" spellcheck="false" maxlength="120">
      <div class="chart-indicator-filter" role="group">
        <button class="button subtle" type="button" data-filter="all"></button>
        <button class="button subtle" type="button" data-filter="favorites"></button>
      </div>
    </div>
    <p class="script-preview-hint"></p>
    <div class="chart-indicator-options"></div>
    <footer><button class="button subtle" type="button" data-follow></button>
    <button class="button subtle" type="button" data-report hidden></button>
    <button class="button subtle" type="button" data-library></button>
    <button class="button" id="chart-indicator-import-tradingview" type="button" hidden></button></footer>`;
  document.body.append(dialog);
  const title = dialog.querySelector('h2')!;
  const search = dialog.querySelector('input')!;
  const filter = dialog.querySelector<HTMLElement>('.chart-indicator-filter')!;
  const all = dialog.querySelector<HTMLButtonElement>('[data-filter="all"]')!;
  const favorites = dialog.querySelector<HTMLButtonElement>('[data-filter="favorites"]')!;
  const list = dialog.querySelector<HTMLElement>('.chart-indicator-options')!;
  const report = dialog.querySelector<HTMLButtonElement>('[data-report]')!;
  const dismiss = dialog.querySelector<HTMLButtonElement>('[data-dismiss]')!;
  const follow = dialog.querySelector<HTMLButtonElement>('[data-follow]')!;
  const library = dialog.querySelector<HTMLButtonElement>('[data-library]')!;
  const tradingViewImport = dialog.querySelector<HTMLButtonElement>('#chart-indicator-import-tradingview')!;
  const collapsedKinds = loadCollapsedKinds();
  const filteredCollapsedKinds = new Set<ScriptKind>();
  let active: ChartSlot | undefined;
  let returnFocus: HTMLElement | undefined;
  let favoritesOnly = false;
  let issueId = 0;

  function applySelection(slot: ChartSlot, item: ChartIndicatorOption, checked: boolean) {
    if (!dialog.open || slot !== active) return;
    const ids = new Set([item.id, ...(item.aliases ?? [])]);
    const next = options.read(slot).filter((id) => !ids.has(id));
    if (checked) next.push(item.id);
    options.set(slot, next);
  }

  function renderRow(item: ChartIndicatorOption, slot: ChartSlot, selected: ReadonlySet<string>) {
    const row = element('li', 'chart-indicator-row');
    row.dataset.indicatorOption = item.id;
    const label = element('label', 'chart-indicator-choice');
    const checkbox = element('input');
    const identity = element('span', 'chart-indicator-identity');
    identity.append(element('strong', '', item.name));
    if (item.author) identity.append(element('small', '', item.author));
    checkbox.type = 'checkbox';
    const selectedId = [item.id, ...(item.aliases ?? [])].find((id) => selected.has(id));
    checkbox.checked = selectedId !== undefined;
    checkbox.onchange = () => applySelection(slot, item, checkbox.checked);
    label.append(checkbox, identity);
    row.append(label);
    if (item.favoriteId && options.favorite) {
      const star = options.favorite(item.favoriteId);
      star.classList.add('chart-indicator-favorite');
      row.append(star);
    }
    if (selectedId && options.issue) {
      const failure = options.issue(slot, selectedId) ?? (selectedId === item.id ? undefined : options.issue(slot, item.id));
      if (failure) {
        const issue = element('p', 'chart-indicator-issue', failure);
        issue.id = `chart-indicator-issue-${++issueId}`;
        checkbox.setAttribute('aria-describedby', issue.id);
        row.append(issue);
      }
    }
    if (item.preset) row.append(previewButton(item.preset, checkbox, 'secondary'));
    return row;
  }

  function renderGroup(kind: ScriptKind, choices: readonly ChartIndicatorOption[], slot: ChartSlot, selected: ReadonlySet<string>, filtered: boolean) {
    const group = element('details', 'chart-indicator-group');
    const collapsed = filtered ? filteredCollapsedKinds : collapsedKinds;
    group.dataset.chartScriptKind = kind;
    group.open = !collapsed.has(kind);
    const summary = element('summary', '', text(kind));
    summary.append(' ', element('span', 'chart-indicator-group-count', choices.length.toLocaleString(getLocale())));
    summary.addEventListener('click', (event) => {
      event.preventDefault();
      group.open = !group.open;
      if (!group.open) collapsed.add(kind);
      else collapsed.delete(kind);
      if (filtered) return;
      try { workspaceStorage.setItem(disclosureKey, JSON.stringify([...collapsedKinds])); }
      catch { /* Preserve the current dialog's fold state. */ }
    });
    const entries = element('ul', 'chart-indicator-entries');
    entries.append(...choices.map((item) => renderRow(item, slot, selected)));
    group.append(summary, entries);
    return group;
  }

  function render() {
    const slot = active;
    if (!slot) return;
    title.textContent = text('title', slot);
    dismiss.textContent = text('close');
    follow.textContent = text('follow');
    library.textContent = text('library');
    report.textContent = text('report');
    tradingViewImport.textContent = text('tradingViewImport');
    tradingViewImport.hidden = !options.openTradingViewImport;
    search.placeholder = text('search');
    dialog.querySelector('.script-preview-hint')!.textContent = text('preview');
    search.setAttribute('aria-label', text('search'));
    filter.hidden = !options.isFavorite;
    filter.setAttribute('aria-label', text('filter'));
    all.textContent = text('all');
    all.setAttribute('aria-pressed', String(!favoritesOnly));
    favorites.textContent = text('favorites');
    favorites.setAttribute('aria-pressed', String(favoritesOnly));

    const focus = document.activeElement?.closest<HTMLElement>('[data-indicator-option]');
    const focusedId = focus?.dataset.indicatorOption;
    const focusedFavorite = Boolean(document.activeElement?.closest('.chart-indicator-favorite'));
    const focusedKind = document.activeElement?.closest('summary')?.parentElement?.dataset.chartScriptKind;
    const previousOffset = list.scrollTop;
    const selected = new Set(options.read(slot));
    const terms = fold(search.value.trim()).split(/\s+/).filter(Boolean);
    const filtered = favoritesOnly || terms.length > 0;
    const available = options.list();
    const duplicates = new Set(available.flatMap(({ id, aliases }) => aliases?.filter((alias) => alias !== id) ?? []));
    const choices = available.filter((item) => {
      if (duplicates.has(item.id) || (favoritesOnly && (!item.favoriteId || !options.isFavorite?.(item.favoriteId)))) return false;
      if (!terms.length) return true;
      const guide = item.preset ? [item.preset.name, presetSummary(item.preset), ...presetKeywords(item.id)] : [];
      const keywords = fold([item.name, item.author, item.id, ...(item.aliases ?? []), ...guide].join(' '));
      return matchesScriptTerms(keywords, terms);
    });
    const indicators = choices.filter(({ kind }) => kind !== 'strategy');
    const strategies = choices.filter(({ kind }) => kind === 'strategy');
    report.hidden = !options.openBacktest || !available.some(({ kind, id, aliases }) =>
      kind === 'strategy' && (selected.has(id) || aliases?.some((alias) => selected.has(alias))));
    list.replaceChildren();
    if (indicators.length) list.append(renderGroup('indicator', indicators, slot, selected, filtered));
    if (strategies.length) list.append(renderGroup('strategy', strategies, slot, selected, filtered));
    if (!choices.length) {
      const empty = element('p', 'chart-indicator-empty meta',
        text(terms.length ? 'noResults' : favoritesOnly ? 'noFavorites' : 'noScripts'));
      empty.setAttribute('role', 'status');
      list.append(empty);
    }
    list.scrollTop = previousOffset;
    if (focusedId) {
      const row = [...list.querySelectorAll<HTMLElement>('[data-indicator-option]')]
        .find((candidate) => candidate.dataset.indicatorOption === focusedId);
      (row?.querySelector<HTMLElement>(focusedFavorite ? '.chart-indicator-favorite' : 'input') ?? search).focus({ preventScroll: true });
    } else if (focusedKind) {
      (list.querySelector<HTMLElement>(`[data-chart-script-kind="${focusedKind}"] summary`) ?? search).focus({ preventScroll: true });
    }
  }

  function finish(restoreFocus = true) {
    active = undefined;
    const previous = returnFocus;
    returnFocus = undefined;
    if (restoreFocus && previous?.isConnected && !previous.closest('[hidden], [inert]')) previous.focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (!dialog.open) return;
    dialog.close();
    finish(restoreFocus);
  }

  function changeFilter(next: boolean) {
    if (favoritesOnly === next) return;
    favoritesOnly = next;
    filteredCollapsedKinds.clear();
    list.scrollTop = 0;
    render();
  }

  dismiss.onclick = () => close();
  library.onclick = () => { close(false); options.openPrimaryLibrary(); };
  tradingViewImport.onclick = () => {
    const slot = active;
    if (!slot || !options.openTradingViewImport) return;
    const opener = returnFocus;
    close(false);
    options.openTradingViewImport(slot, opener);
  };
  report.onclick = () => {
    const slot = active;
    if (!slot || !options.openBacktest) return;
    close(false);
    options.openBacktest(slot);
  };
  follow.onclick = () => { if (active) { options.set(active, null); render(); } };
  all.onclick = () => changeFilter(false);
  favorites.onclick = () => changeFilter(true);
  search.addEventListener('input', () => {
    filteredCollapsedKinds.clear();
    list.scrollTop = 0;
    render();
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) finish(); });
  const renderOpen = () => { if (dialog.open) render(); };
  onLocaleChange(renderOpen);
  options.subscribeFavorites?.(renderOpen);

  return {
    refresh: renderOpen,
    open(slot: ChartSlot, opener?: HTMLElement) {
      if (document.querySelector('dialog[open]')) return false;
      active = slot;
      returnFocus = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
      search.value = '';
      favoritesOnly = false;
      filteredCollapsedKinds.clear();
      list.scrollTop = 0;
      render();
      dialog.showModal();
      search.focus({ preventScroll: true });
      return true;
    },
  };
}
