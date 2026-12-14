import { workspaceStorage } from './workspace-storage';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import './quick-search.css';

export interface QuickSearchCommand {
  id: string;
  label: string;
  keywords?: readonly string[];
  group: string;
  detail?: string;
  thumbnail?: string;
  preview?: (activate: () => void) => void;
  matchesTerms?: (content: string, terms: readonly string[]) => boolean;
  shortcut?: string;
  disabled?: boolean;
  fallback?: boolean;
  run: () => void | boolean;
}

interface QuickSearchOptions {
  commands: (query: string) => readonly QuickSearchCommand[];
  maxQueryLength?: number;
}

interface History {
  pinned: string[];
  recent: string[];
}

interface CommandGroup {
  id: string;
  title: string;
  commands: QuickSearchCommand[];
}

const storageKey = 'local-indicator-workbench.quick-search.v1';
const pinLimit = 20;
const recentLimit = 12;
const resultLimit = 60;

const copy = {
  title: ['快捷搜索', 'Quick search'],
  search: ['搜索命令、标的，或粘贴脚本链接', 'Search commands, symbols, or paste a script link'],
  close: ['关闭快捷搜索', 'Close quick search'],
  pinned: ['已固定', 'Pinned'],
  recent: ['最近使用', 'Recent'],
  empty: ['没有匹配的命令。', 'No matching commands.'],
  resultsLabel: ['快捷命令', 'Quick commands'],
  pin: ['固定命令', 'Pin command'],
  unpin: ['取消固定', 'Unpin command'],
  pinLimit: ['已达到固定命令数量上限。', 'The maximum number of pinned commands has been reached.'],
  choose: ['选择', 'Select'],
  confirm: ['执行', 'Run'],
} as const;
const label = (key: keyof typeof copy) => translateLabel(copy[key]);

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(className: string, text?: string) {
  const element = node('button', className, text);
  element.type = 'button';
  return element;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\s\p{Cc}]/u.test(value);
}

function cachedIds(value: unknown, limit: number) {
  return Array.isArray(value) ? [...new Set(value.filter(validId))].slice(0, limit) : [];
}

function readHistory(): History {
  try {
    const value = JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null') as Partial<History> | null;
    return { pinned: cachedIds(value?.pinned, pinLimit), recent: cachedIds(value?.recent, recentLimit) };
  } catch {
    return { pinned: [], recent: [] };
  }
}

function normalize(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

function matches(command: QuickSearchCommand, query: string) {
  const label = normalize(command.label);
  if (label === query) return 0;
  if (label.startsWith(query)) return 1;
  const aliases = (command.keywords ?? []).map(normalize);
  if (aliases.includes(query)) return 2;
  const searchable = [label, ...aliases, normalize(command.group), normalize(command.detail ?? ''), normalize(command.id)];
  const terms = query.split(' ');
  const match = command.matchesTerms ? command.matchesTerms(searchable.join(' '), terms)
    : terms.every(token => searchable.some(part => part.includes(token)));
  return match ? (label.includes(query) ? 3 : 4) : undefined;
}

function groupCommands(source: readonly QuickSearchCommand[], query: string, history: History): CommandGroup[] {
  const groups: CommandGroup[] = [];
  const unique = new Map<string, QuickSearchCommand>();
  for (const command of source) {
    if (validId(command.id) && !unique.has(command.id)) unique.set(command.id, command);
  }
  const included = new Set<string>();
  function addHistory(id: string, title: string, ids: readonly string[]) {
    const commands = ids.flatMap((key) => {
      const command = unique.get(key);
      if (!command || command.disabled || command.fallback || included.has(key)) return [];
      included.add(key);
      return [command];
    });
    if (commands.length) groups.push({ id, title, commands });
  }
  if (!query) {
    addHistory('pinned', label('pinned'), history.pinned);
    addHistory('recent', label('recent'), history.recent);
  }
  const fallback: QuickSearchCommand[] = [];
  const ranked: { command: QuickSearchCommand; rank: number }[] = [];
  const search = normalize(query);
  for (const command of unique.values()) {
    if (included.has(command.id)) continue;
    if (command.fallback) fallback.push(command);
    else {
      const rank = search ? matches(command, search) : 0;
      if (rank !== undefined) ranked.push({ command, rank });
    }
  }
  ranked.sort((left, right) => left.rank - right.rank);
  function addSections(items: readonly QuickSearchCommand[], type: 'section' | 'fallback') {
    const sections = new Map<string, CommandGroup>();
    for (const command of items) {
      let group = sections.get(command.group);
      if (!group) {
        group = { id: `${type}:${command.group}`, title: command.group, commands: [] };
        sections.set(group.title, group);
      }
      group.commands.push(command);
    }
    groups.push(...sections.values());
  }
  addSections(ranked.slice(0, Math.max(0, resultLimit - included.size)).map(({ command }) => command), 'section');
  addSections(fallback, 'fallback');
  return groups;
}

export function createQuickSearch(options: QuickSearchOptions) {
  const dialog = node('dialog', 'quick-search');
  dialog.id = 'quick-search-dialog';
  dialog.dataset.i18nIgnore = '';
  const title = node('h2');
  title.id = 'quick-search-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const header = node('header', 'quick-search-header');
  const closeButton = button('button subtle quick-search-close', '×');
  closeButton.dataset.quickSearchClose = '';
  header.append(title, closeButton);
  const search = node('div', 'quick-search-field');
  const input = node('input');
  input.id = 'quick-search-query';
  input.type = 'text';
  input.maxLength = options.maxQueryLength ?? 120;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'quick-search-results');
  input.setAttribute('aria-expanded', 'false');
  search.append(input);
  const scroll = node('div', 'quick-search-scroll');
  const results = node('div', 'quick-search-results');
  results.id = 'quick-search-results';
  results.setAttribute('role', 'listbox');
  const empty = node('p', 'quick-search-empty');
  scroll.append(empty, results);
  const status = node('span', 'sr-only');
  status.setAttribute('aria-live', 'polite');
  const footer = node('footer', 'quick-search-footer');
  const keys = node('span', 'quick-search-keys');
  keys.setAttribute('aria-hidden', 'true');
  const arrows = node('kbd', '', '↑ ↓');
  const choose = node('span');
  const enter = node('kbd', '', '↵');
  const confirm = node('span');
  keys.append(arrows, choose, enter, confirm);
  const pin = button('button subtle');
  pin.dataset.quickSearchPin = '';
  const preview = button('button subtle quick-search-preview');
  preview.setAttribute('aria-haspopup', 'dialog');
  preview.onclick = () => previewCommand(activeId);
  footer.append(keys, preview, pin);
  dialog.append(header, search, scroll, footer, status);
  document.body.append(dialog);

  const history = readHistory();
  let opener: HTMLElement | undefined;
  let activeId: string | undefined;
  let composing = false;
  let commands = new Map<string, { command: QuickSearchCommand; row: HTMLElement }>();
  let hoverTimer: number | undefined;

  const query = () => input.value.trim().replace(/^[>＞]\s*/, '');

  function persist() {
    try { workspaceStorage.setItem(storageKey, JSON.stringify(history)); } catch { /* Keep preferences for this session. */ }
  }

  function setActive(id?: string, ensureVisible = false) {
    window.clearTimeout(hoverTimer);
    const match = id === undefined ? undefined : commands.get(id);
    if (match?.command.disabled) return;
    if (activeId !== undefined) commands.get(activeId)?.row.setAttribute('aria-selected', 'false');
    activeId = match?.command.id;
    if (match) {
      match.row.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', match.row.id);
      if (ensureVisible) match.row.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
    const pinned = Boolean(activeId && history.pinned.includes(activeId));
    preview.hidden = !match?.command.preview;
    pin.hidden = !match || Boolean(match.command.fallback);
    pin.disabled = !pinned && history.pinned.length >= pinLimit;
    pin.setAttribute('aria-pressed', String(pinned));
    pin.textContent = label(pinned ? 'unpin' : 'pin');
    pin.title = pin.disabled ? label('pinLimit') : '';
  }

  function render(keepSelection = true) {
    title.textContent = label('title');
    closeButton.title = label('close');
    closeButton.setAttribute('aria-label', label('close'));
    input.placeholder = label('search');
    input.setAttribute('aria-label', label('search'));
    results.setAttribute('aria-label', label('resultsLabel'));
    choose.textContent = label('choose');
    confirm.textContent = label('confirm');
    preview.textContent = t('看说明');
    const requested = query();
    const groups = groupCommands(options.commands(requested), requested, history);
    const previous = keepSelection ? activeId : undefined;
    activeId = undefined;
    commands = new Map();
    let first: string | undefined;
    results.replaceChildren(...groups.map((group, index) => {
      const section = node('section', 'quick-search-group');
      section.dataset.quickSearchGroup = group.id;
      section.setAttribute('role', 'group');
      const heading = node('h3', '', group.title);
      heading.id = `quick-search-group-${index}`;
      section.setAttribute('aria-labelledby', heading.id);
      section.append(heading);
      for (const command of group.commands) {
        const row = node('div', 'quick-search-command');
        row.id = `quick-search-option-${commands.size}`;
        row.dataset.quickSearchCommand = command.id;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        if (command.disabled) row.setAttribute('aria-disabled', 'true');
        else first ??= command.id;
        const labels = node('span', 'quick-search-command-labels');
        if (command.thumbnail) {
          const image = node('img');
          image.alt = '';
          image.loading = 'lazy';
          image.src = command.thumbnail;
          image.title = command.preview ? t('看说明') : t('模拟行情');
          image.onerror = () => image.remove();
          labels.append(image);
        }
        labels.append(node('strong', '', command.label));
        if (command.detail) {
          const detail = node('span', 'quick-search-command-detail', command.detail);
          if (command.preview) detail.title = t('看说明');
          labels.append(detail);
        }
        row.append(labels);
        if (history.pinned.includes(command.id)) {
          const badge = node('span', 'quick-search-pin-indicator', '★');
          badge.title = label('pinned');
          badge.setAttribute('aria-hidden', 'true');
          row.append(badge);
        }
        if (command.shortcut) row.append(node('kbd', 'quick-search-shortcut', command.shortcut));
        commands.set(command.id, { command, row });
        section.append(row);
      }
      return section;
    }));
    const ordinary = [...commands.values()].some(({ command }) => !command.fallback);
    empty.hidden = ordinary || commands.size > 0 && !requested;
    empty.textContent = label('empty');
    if (!keepSelection) scroll.scrollTop = 0;
    setActive(previous && commands.has(previous) && !commands.get(previous)?.command.disabled ? previous : first, keepSelection);
    status.textContent = commands.size ? t('{count} 条命令', { count: commands.size.toLocaleString(getLocale()) }) : label('empty');
  }

  function restoreOpener() {
    const previous = opener;
    opener = undefined;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }

  function close() {
    if (!dialog.open) return;
    composing = false;
    dialog.close();
    input.setAttribute('aria-expanded', 'false');
    restoreOpener();
  }

  function activate(id?: string) {
    if (id === undefined || !dialog.open || composing) return;
    const displayed = commands.get(id)?.command;
    if (!displayed || displayed.disabled) return;
    const command = options.commands(query()).find((item) => item.id === id);
    if (!command || command.disabled) return;
    close();
    if (command.run() !== false && !command.fallback) {
      history.recent = [id, ...history.recent.filter((item) => item !== id)].slice(0, recentLimit);
      persist();
    }
  }

  function move(delta: number) {
    const enabled = [...commands.values()].filter(({ command }) => !command.disabled);
    if (!enabled.length) return;
    const focused = enabled.findIndex(({ command }) => command.id === activeId);
    const next = focused < 0 ? (delta > 0 ? 0 : enabled.length - 1)
      : (focused + delta + enabled.length) % enabled.length;
    setActive(enabled[next].command.id, true);
  }

  input.addEventListener('input', (event) => {
    if (!composing && !(event instanceof InputEvent && event.isComposing)) render(false);
  });
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; render(false); });
  input.addEventListener('keydown', (event) => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      activate(activeId);
    }
  });

  function pointedOption(event: Event) {
    return event.target instanceof Element ? event.target.closest<HTMLElement>('[data-quick-search-command]') : undefined;
  }
  // Crossing other results on the way to the footer must not switch the preview.
  results.addEventListener('pointerover', event => {
    const row = pointedOption(event);
    if (event.relatedTarget instanceof Node && row?.contains(event.relatedTarget)) return;
    window.clearTimeout(hoverTimer);
    const id = row?.dataset.quickSearchCommand;
    if (!id || id === activeId || event.pointerType === 'touch') return;
    if (preview.hidden) setActive(id);
    else hoverTimer = window.setTimeout(() => setActive(id), 160);
  });
  results.addEventListener('pointerleave', () => window.clearTimeout(hoverTimer));
  function previewCommand(id?: string) {
    if (!id || composing || !dialog.open) return;
    const command = commands.get(id)?.command;
    if (!command?.preview || command.disabled) return;
    setActive(id);
    input.focus({ preventScroll: true });
    command.preview(() => activate(id));
  }
  results.addEventListener('click', event => {
    const id = pointedOption(event)?.dataset.quickSearchCommand;
    if (id && commands.get(id)?.command.preview && event.target instanceof Element
      && event.target.matches('img, .quick-search-command-detail')) previewCommand(id);
    else activate(id);
  });
  pin.addEventListener('click', () => {
    const command = activeId && commands.get(activeId)?.command;
    if (!command || command.disabled || command.fallback || pin.disabled) return;
    const id = command.id;
    history.pinned = history.pinned.includes(id) ? history.pinned.filter((item) => item !== id) : [id, ...history.pinned];
    persist();
    render();
  });
  closeButton.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!composing) close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  });

  function open(trigger?: HTMLElement) {
    if (dialog.open) return true;
    if (!dialog.isConnected || document.querySelector('dialog:modal')) return false;
    opener = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    composing = false;
    input.value = '';
    dialog.showModal();
    input.setAttribute('aria-expanded', 'true');
    render(false);
    input.focus({ preventScroll: true });
    return true;
  }

  function refresh() {
    if (dialog.open && !composing) render();
  }

  const stopLocale = onLocaleChange(refresh);
  return {
    open, close, refresh, isOpen: () => dialog.open,
    destroy() { close(); stopLocale(); dialog.remove(); },
  };
}
