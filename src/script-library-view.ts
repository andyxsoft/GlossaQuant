import { examples, matchesScriptTerms, presetKeywords } from './examples';
import { workspaceStorage } from './workspace-storage';
import { onLocaleChange, t } from './i18n';
import { parseTradingViewScriptUrl, pineScriptKind } from './script-import';
import type { LibraryEntry } from './script-library';

export interface LibraryActions {
  attach(entry: LibraryEntry): void;
  edit(entry: LibraryEntry): void;
  favorite?(entry: LibraryEntry): HTMLElement;
}

type LibraryAttachment = 'visible' | 'hidden';

const disclosureKey = 'local-indicator-workbench.script-sidebar-disclosures.v1';
const scopeKey = 'local-indicator-workbench.script-sidebar-scope.v1';
const scopes = { all: '全部脚本', indicator: '指标', strategy: '策略' } as const;
type ScriptScope = keyof typeof scopes;
type ClassifiedScript = Exclude<ScriptScope, 'all'>;
type ScriptKind = ClassifiedScript | 'pending';

const libraryLists = { indicator: 'library-indicators', strategy: 'library-strategies', pending: 'library-pending' } as const;
const favoriteLists = { indicator: 'favorite-indicators', strategy: 'favorite-strategies' } as const;

function libraryKind(entry: LibraryEntry): ScriptKind {
  return (entry.source.trim() ? pineScriptKind(entry.source) : undefined) ?? entry.kind ?? 'pending';
}

function groupKind(group: HTMLDetailsElement): ScriptKind {
  if (group.id === 'library-pending-section') return 'pending';
  return group.classList.contains('script-strategies') ? 'strategy' : 'indicator';
}

function isExposed(element: HTMLElement) {
  const ancestor = element.tagName === 'SUMMARY' ? element.parentElement?.parentElement : element;
  return !element.closest('[hidden], [inert]') && !ancestor?.closest('details:not([open])') && element.getClientRects().length > 0;
}

function restoreLibraryFocus(focus: HTMLElement | null, panel: HTMLElement, lists: readonly HTMLElement[]) {
  if (!focus || !lists.some((list) => list.contains(focus))) return;
  const oldRow = focus.closest<HTMLElement>('[data-library-entry]');
  const id = oldRow?.dataset.libraryEntry;
  const action = focus.dataset.libraryAction;
  const oldList = oldRow?.parentElement;
  if (!id || !action || !oldList) return;
  queueMicrotask(() => {
    if (document.activeElement !== document.body || document.querySelector('dialog[open]')) return;
    const eligibleLists = [oldList, ...lists.filter((list) => list !== oldList)];
    const row = eligibleLists.flatMap((list) => [...list.querySelectorAll<HTMLElement>('[data-library-entry]')])
      .find((item) => item.dataset.libraryEntry === id && isExposed(item));
    const actions = row ? [...row.querySelectorAll<HTMLElement>('[data-library-action]:not([hidden]):not(:disabled)')]
      .filter(isExposed) : [];
    const summary = action === 'favorite' && !row ? oldList.parentElement?.querySelector<HTMLElement>(':scope > summary') : undefined;
    const target = actions.find((control) => control.dataset.libraryAction === action) ?? actions[0]
      ?? (summary && isExposed(summary) ? summary : panel.querySelector<HTMLInputElement>('#preset-search'));
    if (target && isExposed(target)) target.focus({ preventScroll: true });
  });
}

const normalized = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim();

function renderLibraryLists(entries: readonly LibraryEntry[], actions: LibraryActions, ids: Partial<Record<ScriptKind, string>>) {
  const panel = document.getElementById('indicator-panel')!;
  const active = document.activeElement;
  const lists = Object.values(ids).map((id) => document.getElementById(id)!);
  restoreLibraryFocus(active instanceof HTMLElement ? active : null, panel, lists);
  for (const list of lists) list.replaceChildren();
  for (const entry of entries) {
    const kind = libraryKind(entry);
    const listId = ids[kind];
    if (!listId) continue;
    const row = document.createElement('li');
    row.className = 'script-library-row';
    row.dataset.libraryEntry = entry.id;
    row.dataset.scriptMatchId = entry.id;
    row.dataset.search = [entry.name, entry.author, entry.sourceUrl].filter(Boolean).join(' ');
    const sourceReady = Boolean(entry.source.trim());
    const attachable = sourceReady && kind !== 'pending';
    row.dataset.sourceReady = String(sourceReady);
    const identity = document.createElement('div');
    const name = document.createElement('strong');
    if (entry.builtin) row.dataset.builtinName = entry.name;
    name.textContent = entry.builtin ? t(entry.name) : entry.name;
    name.className = 'indicator-name';
    const label = document.createElement('div');
    label.className = 'script-library-label';
    const badge = document.createElement('span');
    badge.className = 'script-library-attachment';
    const unavailable = !sourceReady && entry.sourceAccess === 'unavailable';
    const bookmark = !sourceReady && (kind !== 'pending' || unavailable);
    badge.hidden = !bookmark;
    if (bookmark) {
      badge.dataset.state = 'pending';
      badge.dataset.i18n = '';
      badge.textContent = unavailable ? '发布页源码不可用' : '待补充源码';
    }
    label.append(name, badge);
    const favorite = actions.favorite?.(entry);
    if (favorite) {
      favorite.dataset.libraryAction = 'favorite';
      label.append(favorite);
    }
    identity.append(label);
    const attribution = [entry.author, entry.license].filter(Boolean).join(' · ');
    if (attribution) {
      const credit = document.createElement('small');
      credit.textContent = attribution;
      identity.append(credit);
    }
    const controls = document.createElement('div');
    controls.className = 'script-library-actions';
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'button subtle';
    apply.dataset.libraryApply = '';
    apply.dataset.libraryAction = attachable ? 'attach' : 'edit';
    apply.textContent = attachable ? '添加到图表' : sourceReady ? '打开源码' : '补充源码';
    apply.onclick = () => attachable ? actions.attach(entry) : actions.edit(entry);
    controls.append(apply);
    if (attachable) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'button subtle';
      edit.dataset.libraryApply = '';
      edit.dataset.libraryAction = 'edit';
      edit.textContent = '打开源码';
      edit.onclick = () => actions.edit(entry);
      controls.append(edit);
    }
    if (entry.sourceUrl) {
      const link = document.createElement('a');
      link.className = 'button subtle';
      link.dataset.libraryAction = 'publication';
      link.href = entry.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '↗';
      link.setAttribute('aria-label', '查看原始发布页');
      controls.append(link);
    }
    row.append(identity, controls);
    document.getElementById(listId)!.append(row);
  }
}

export function showLibraryEntries(entries: readonly LibraryEntry[], actions: LibraryActions) {
  const ordered = entries.filter((entry) => !entry.builtin)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  renderLibraryLists(ordered, actions, libraryLists);
}

export function showScriptFavorites(entries: readonly LibraryEntry[], actions: LibraryActions) {
  const favorites = [...new Map(entries.map((entry) => [entry.id, entry])).values()];
  renderLibraryLists(favorites, actions, favoriteLists);
}

export function createScriptSidebar(attachmentState?: (entryId: string) => LibraryAttachment | undefined, openPublication?: (url: string) => void) {
  const panel = document.getElementById('indicator-panel')!;
  const search = panel.querySelector<HTMLInputElement>('#preset-search')!;
  const clear = panel.querySelector<HTMLButtonElement>('#clear-script-search')!;
  const empty = panel.querySelector<HTMLElement>('#preset-empty')!;
  const searchAll = panel.querySelector<HTMLButtonElement>('#search-all-script-types')!;
  const pasteLink = document.createElement('button');
  pasteLink.type = 'button';
  pasteLink.id = 'paste-script-link';
  pasteLink.className = 'button subtle';
  pasteLink.setAttribute('aria-haspopup', 'dialog');
  pasteLink.hidden = true;
  searchAll.after(pasteLink);
  const groups: { group: HTMLDetailsElement; counts: { display: HTMLSpanElement; label: HTMLSpanElement }; kind: ScriptKind }[] = [];
  const kinds = new Map<HTMLDetailsElement, ScriptKind>();
  const automaticOpen = new WeakMap<HTMLDetailsElement, boolean>();
  const scopeControls = new Map<ScriptScope, { input: HTMLInputElement; text: HTMLSpanElement }>();
  let scope: ScriptScope = 'all';
  let composing = false;
  let previousSearch = '';
  let openBeforeSearch: Set<HTMLDetailsElement> | undefined;
  let revealedId = '';
  let preferences: Record<string, boolean> = {};

  try {
    const saved: unknown = JSON.parse(workspaceStorage.getItem(disclosureKey) ?? 'null');
    if (saved && typeof saved === 'object') preferences = Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'boolean'));
    const savedScope = workspaceStorage.getItem(scopeKey);
    if (savedScope && Object.hasOwn(scopes, savedScope)) scope = savedScope as ScriptScope;
  } catch { /* Disclosures can use their default state when storage is unavailable. */ }

  const scopeBar = document.createElement('fieldset');
  scopeBar.className = 'script-scope';
  scopeBar.dataset.i18nIgnore = '';
  const legend = document.createElement('legend');
  legend.className = 'sr-only';
  scopeBar.append(legend);
  for (const type of Object.keys(scopes) as ScriptScope[]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    const text = document.createElement('span');
    input.type = 'radio';
    input.name = 'script-scope';
    input.value = type;
    input.className = 'sr-only';
    input.addEventListener('change', () => {
      if (input.checked) navigateScope(type);
    });
    input.addEventListener('click', () => {
      if (input.checked && scope === type) navigateScope(type);
    });
    scopeControls.set(type, { input, text });
    label.append(input, text);
    scopeBar.append(label);
  }
  search.parentElement!.before(scopeBar);
  const categories = document.createElement('div');
  categories.className = 'script-categories';
  categories.dataset.i18nIgnore = '';
  const categoriesByKind = (kind: ScriptKind) => new Set(examples.flatMap(p =>
    p.kind === kind && p.category ? [p.category] : []));
  const indicatorCategories = categoriesByKind('indicator');
  const strategyCategories = categoriesByKind('strategy');
  const filters = [...new Set([...indicatorCategories, ...strategyCategories])].map(category => {
    const button = document.createElement('button');
    button.type = 'button';
    button.onclick = () => {
      search.value = search.value === t(category) ? '' : t(category);
      filter();
      panel.scrollTop = 0;
    };
    categories.append(button);
    return { category, button };
  });
  search.parentElement!.after(categories);
  const previewHint = document.createElement('p');
  previewHint.className = 'script-preview-hint';
  previewHint.dataset.i18nIgnore = '';
  categories.after(previewHint);
  const searchLabel = panel.querySelector<HTMLLabelElement>('[for="preset-search"]');

  function localize() {
    legend.textContent = t('按脚本类型筛选');
    for (const [type, { text }] of scopeControls) {
      const count = examples.filter(p => type === 'all' || p.kind === type).length;
      text.textContent = type === 'all' ? t(scopes[type]) : `${t(scopes[type])} ${count}`;
      if (type !== 'all') text.title = t('随附预设 {count} 项', { count });
    }
    for (const { category, button } of filters) button.textContent = t(category);
    if (searchLabel) searchLabel.textContent = t('搜索指标与策略');
    search.placeholder = t(openPublication ? '搜名称、用途、作者或粘贴链接' : '搜名称、用途或作者');
    previewHint.textContent = t('点模拟图看说明，勾选添加到图表');
    clear.setAttribute('aria-label', t('清除脚本搜索'));
    searchAll.textContent = t('搜索全部脚本');
    pasteLink.textContent = t('导入此链接');
    filter();
  }

  function setScope(type: ScriptScope) {
    scope = type;
    try { workspaceStorage.setItem(scopeKey, scope); }
    catch { /* Keep the selected filter for this session. */ }
    filter();
  }

  function navigateScope(type: ScriptScope) {
    if (scope !== type) setScope(type);
    const branch = groups.find(({ kind, group }) => kind === type && group.dataset.scriptGroup === 'type');
    if (branch && !branch.group.hidden) {
      openBranch(branch.group);
      const builtin = branch.group.querySelector<HTMLDetailsElement>('#builtin-' + type + '-section');
      if (!search.value && builtin) openBranch(builtin);
    }
    panel.scrollTop = 0;
  }

  function remember(group: HTMLDetailsElement) {
    if (preferences[group.id] === group.open) return;
    preferences[group.id] = group.open;
    try { workspaceStorage.setItem(disclosureKey, JSON.stringify(preferences)); }
    catch { /* Keep the changed state for this session. */ }
  }

  function openGroup(group: HTMLDetailsElement, open: boolean) {
    if (group.open === open) return;
    automaticOpen.set(group, open);
    group.open = open;
  }

  for (const group of panel.querySelectorAll<HTMLDetailsElement>('[data-script-group]')) {
    const summary = group.querySelector('summary')!;
    const display = document.createElement('span');
    display.className = 'script-group-count';
    display.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'sr-only';
    label.dataset.i18nIgnore = '';
    if (group.id === 'library-pending-section') {
      const caption = document.createElement('span');
      caption.dataset.i18nIgnore = '';
      summary.replaceChildren(caption);
    }
    summary.append(display, label);
    if (Object.hasOwn(preferences, group.id)) openGroup(group, preferences[group.id]);
    group.addEventListener('toggle', () => {
      const automatic = automaticOpen.get(group) === group.open;
      automaticOpen.delete(group);
      if (!automatic && !openBeforeSearch) remember(group);
    });
    const kind = groupKind(group);
    kinds.set(group, kind);
    groups.push({ group, counts: { display, label }, kind });
  }

  const allows = (kind: ScriptKind) => scope === 'all' || kind === scope;
  const pastedPublication = () => openPublication ? parseTradingViewScriptUrl(search.value) : undefined;

  function importPastedLink() {
    if (composing || pasteLink.disabled) return false;
    const publication = pastedPublication();
    if (!publication || !openPublication) return false;
    openPublication(publication.url);
    return true;
  }

  function drawAttachment(row: HTMLElement, id: string) {
    const button = row.querySelector<HTMLButtonElement>('[data-library-action="attach"]');
    if (!button) return;
    const state = attachmentState?.(id);
    const badge = row.querySelector<HTMLElement>('.script-library-attachment')!;
    const title = t(state === 'hidden' ? '显示在图表' : '添加到图表');
    badge.hidden = !state;
    badge.dataset.state = state ?? '';
    const badgeText = state ? t(state === 'visible' ? '图表中' : '图表上已隐藏') : '';
    if (badge.textContent !== badgeText) badge.textContent = badgeText;
    if (button.textContent !== title) button.textContent = title;
    if (state === 'visible' && document.activeElement === button) {
      row.querySelector<HTMLButtonElement>('[data-library-action="edit"]')?.focus({ preventScroll: true });
    }
    button.hidden = state === 'visible';
  }

  function filter() {
    if (composing) return;
    const link = pastedPublication();
    pasteLink.hidden = !link;
    const query = link ? '' : normalized(search.value);
    const terms = query ? query.split(/\s+/g) : [];
    const signature = `${scope}:${query}`;
    panel.toggleAttribute('data-filtered', Boolean(query));
    scopeControls.get(scope)!.input.checked = true;
    clear.hidden = !search.value;
    for (const { category, button } of filters) {
      button.hidden = scope === 'strategy' ? !strategyCategories.has(category) : !indicatorCategories.has(category);
      button.setAttribute('aria-pressed', String(query === normalized(t(category))));
    }
    if (query && !openBeforeSearch) {
      openBeforeSearch = new Set();
      for (const { group } of groups) {
        if (!group.hasAttribute('data-script-open-with-items') || Object.hasOwn(preferences, group.id)) remember(group);
        if (group.open) openBeforeSearch.add(group);
      }
    }

    let matches = false;
    const outsideScope = new Set<string | HTMLElement>();
    for (const item of panel.querySelectorAll<HTMLElement>('[data-search]')) {
      const group = item.closest<HTMLDetailsElement>('[data-script-group]');
      const kind = group && kinds.get(group);
      const builtinName = item.dataset.builtinName && t(item.dataset.builtinName);
      if (builtinName) {
        const name = item.querySelector<HTMLElement>('.indicator-name')!;
        if (name.textContent !== builtinName) name.textContent = builtinName;
      }
      const keywords = terms.length ? presetKeywords(item.dataset.scriptMatchId ?? '') : [];
      const content = terms.length ? normalized([item.dataset.search, builtinName, ...keywords, ...keywords.map(k => t(k))].join(' ')) : '';
      const inScope = !kind || allows(kind);
      const matchesQuery = matchesScriptTerms(content, terms);
      item.hidden = !inScope || !matchesQuery;
      if (item.dataset.libraryEntry) drawAttachment(item, item.dataset.libraryEntry);
      if (item.dataset.libraryEntry === revealedId && !item.parentElement?.id.startsWith('favorite-')) item.dataset.libraryRevealed = '';
      else item.removeAttribute('data-library-revealed');
      if (!item.hidden) matches = true;
      else if (!inScope && matchesQuery) outsideScope.add(item.dataset.scriptMatchId ?? item);
    }
    for (const { group, counts, kind } of groups) {
      const rows = group.querySelectorAll<HTMLElement>('[data-search]:not([hidden])');
      const visible = rows.length;
      const showChartCount = !query && group.dataset.scriptGroup === 'type';
      let count = visible;
      if (showChartCount) count = group.querySelectorAll('[data-script-group="active"] [data-search]:not([hidden])').length;
      else if (query && group.dataset.scriptGroup === 'type') count = new Set([...rows].map((row) => row.dataset.scriptMatchId ?? row)).size;
      const display = showChartCount ? t('图表 {count}', { count }) : String(count);
      const countText = t(showChartCount ? '图表脚本数 {count}' : '脚本数 {count}', { count });
      if (counts.display.textContent !== display) counts.display.textContent = display;
      if (counts.label.textContent !== countText) counts.label.textContent = countText;
      if (query && visible && (signature !== previousSearch || group.hidden)) openGroup(group, true);
      if (!query && openBeforeSearch) openGroup(group, openBeforeSearch.has(group));
      else if (!query && group.hasAttribute('data-script-open-with-items') && !Object.hasOwn(preferences, group.id)) openGroup(group, visible > 0);
      group.hidden = !allows(kind) || (!visible && (Boolean(query) || kind === 'pending'));
      if (kind === 'pending') {
        const label = group.querySelector('summary span')!;
        const caption = t(group.querySelector('[data-source-ready="true"]') ? '待分类或补充源码' : '待补充源码');
        if (label.textContent !== caption) label.textContent = caption;
      }
    }

    if (!query) openBeforeSearch = undefined;
    if (signature !== previousSearch) panel.scrollTop = 0;
    previousSearch = signature;
    empty.hidden = !query || matches;
    searchAll.hidden = empty.hidden || outsideScope.size === 0;
    if (!empty.hidden) {
      const message = outsideScope.size > 0 ? t('其他类型中有 {count} 个匹配项。', { count: outsideScope.size }) : t('没有匹配的脚本。');
      if (empty.textContent !== message) empty.textContent = message;
    }
  }

  function openBranch(group: HTMLDetailsElement) {
    let current: HTMLDetailsElement | null = group;
    while (current) {
      openGroup(current, true);
      openBeforeSearch?.add(current);
      remember(current);
      current = current.parentElement?.closest<HTMLDetailsElement>('details[data-script-group]') ?? null;
    }
  }

  function revealActive(kind: ClassifiedScript, scriptId?: string) {
    if (!allows(kind)) setScope(kind);
    const group = panel.querySelector<HTMLDetailsElement>(`#active-${kind}-section`)!;
    const row = scriptId && Array.from(group.querySelectorAll<HTMLElement>('[data-script-id]'))
      .find((item) => item.dataset.scriptId === scriptId);
    if (search.value && (group.hidden || (row && row.hidden))) {
      search.value = '';
      filter();
    }
    openBranch(group);
  }

  function revealLibraryEntry(entry: LibraryEntry) {
    const list = document.getElementById(libraryLists[libraryKind(entry)])!;
    const group = list.closest('details')!;
    const kind = kinds.get(group)!;
    if (!allows(kind)) setScope(kind === 'pending' ? 'all' : kind);
    const row = [...list.querySelectorAll<HTMLElement>('[data-library-entry]')]
      .find((item) => item.dataset.libraryEntry === entry.id);
    if (row?.hidden) search.value = '';
    revealedId = entry.id;
    filter();
    openBranch(group);
    if (row) showSearchResult(row);
    return row;
  }

  function showSearchResult(row: HTMLElement) {
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const header = panel.querySelector<HTMLElement>('.inspector-header')!;
    if (getComputedStyle(header).position !== 'sticky') return;
    const cutoff = header.getBoundingClientRect().bottom + 4;
    const rowTop = row.getBoundingClientRect().top;
    if (rowTop < cutoff) panel.scrollTop += rowTop - cutoff;
  }

  function focusFirstSearchResult() {
    if (pastedPublication() && !pasteLink.disabled) {
      pasteLink.focus({ preventScroll: true });
      return true;
    }
    if (!normalized(search.value)) return false;
    for (const row of panel.querySelectorAll<HTMLElement>('[data-search]:not([hidden])')) {
      if (!isExposed(row)) continue;
      const target = [...row.querySelectorAll<HTMLElement>(
        '[data-library-action="attach"], [data-library-action="edit"], button.indicator-name, input[type="checkbox"]',
      )].find((control) => !control.matches(':disabled') && isExposed(control));
      if (target) {
        showSearchResult(row);
        target.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
  }

  function clearSearch() {
    composing = false;
    search.value = '';
    filter();
    search.focus();
  }

  search.addEventListener('compositionstart', () => { composing = true; });
  search.addEventListener('input', (event) => {
    if (!(event instanceof InputEvent && event.isComposing)) filter();
  });
  search.addEventListener('compositionend', () => {
    composing = false;
    filter();
  });
  search.addEventListener('keydown', (event) => {
    if (composing || event.isComposing) return;
    if (event.key === 'Enter' && importPastedLink()) event.preventDefault();
    else if (event.key === 'ArrowDown' && focusFirstSearchResult()) event.preventDefault();
    else if (event.key === 'Escape' && search.value) {
      event.preventDefault();
      clearSearch();
    }
  });
  clear.addEventListener('click', clearSearch);
  pasteLink.addEventListener('click', importPastedLink);
  searchAll.addEventListener('click', () => {
    setScope('all');
    panel.scrollTop = 0;
    search.focus({ preventScroll: true });
  });
  onLocaleChange(localize);
  localize();

  return { filter, revealActive, revealLibraryEntry };
}
