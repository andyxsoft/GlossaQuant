import './watchlist-flag-view.css';
import { getLocale, onLocaleChange } from './i18n';
import { watchlistFlagColors, type WatchlistFlag } from './watchlist-flags';

export type WatchlistFlagFilter = 'list' | 'flagged' | WatchlistFlag;

interface FlagViewOptions {
  onFilter(filter: WatchlistFlagFilter): void;
  onFlag(symbol: string, color?: WatchlistFlag): void;
}

interface FlagTarget {
  symbol: string;
  name: string;
  color?: WatchlistFlag;
  onChoose?: (color?: WatchlistFlag) => void;
}

type FlagChoice = WatchlistFlagFilter | 'clear';
type MenuContext = { kind: 'filter' } | { kind: 'symbol'; target: FlagTarget };

const colorNames = {
  red: ['红色', 'Red'], orange: ['橙色', 'Orange'], green: ['绿色', 'Green'], cyan: ['青色', 'Cyan'],
  blue: ['蓝色', 'Blue'], purple: ['紫色', 'Purple'], pink: ['粉色', 'Pink'],
} satisfies Record<WatchlistFlag, readonly [string, string]>;

const copy = {
  filter: ['按颜色标记查看', 'View by flag color'],
  list: ['当前自选列表', 'Current watchlist'],
  flagged: ['全部已标记', 'All flagged'],
  edit: ['设置颜色标记', 'Set color flag'],
  unmarked: ['无标记', 'Unflagged'],
  clear: ['清除标记', 'Clear flag'],
} as const;

const text = (pair: readonly [string, string]) => pair[getLocale() === 'en' ? 1 : 0];
const filters: readonly WatchlistFlagFilter[] = ['list', 'flagged', ...watchlistFlagColors];
const colors: readonly (WatchlistFlag | 'clear')[] = [...watchlistFlagColors, 'clear'];
let menuCount = 0;

export function watchlistFlagFilterLabel(filter: WatchlistFlagFilter): string {
  if (filter === 'list' || filter === 'flagged') return text(copy[filter]);
  const name = text(colorNames[filter]);
  return getLocale() === 'en' ? `${name} flags` : `${name}标记`;
}

function flagIcon() {
  const icon = document.createElement('span');
  icon.className = 'watchlist-flag-icon';
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

function setColor(element: HTMLElement, color?: WatchlistFlag) {
  if (color) element.dataset.flagColor = color;
  else delete element.dataset.flagColor;
}

function targetName({ symbol, name }: FlagTarget) {
  return name && name !== symbol ? `${name} · ${symbol}` : symbol;
}

export function createWatchlistFlagView({ onFilter, onFlag }: FlagViewOptions) {
  const menuId = `watchlist-flag-menu-${++menuCount}`;
  const menu = document.createElement('div');
  menu.id = menuId;
  menu.className = 'watchlist-flag-menu';
  menu.dataset.i18nIgnore = '';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-labelledby', `${menuId}-title`);
  const title = document.createElement('div');
  title.id = `${menuId}-title`;
  title.className = 'watchlist-flag-menu-title';
  const choices = document.createElement('div');
  choices.setAttribute('role', 'group');
  menu.append(title, choices);
  document.body.append(menu);

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'button subtle watchlist-flag-filter';
  trigger.dataset.i18nIgnore = '';
  const filterText = document.createElement('span');
  filterText.className = 'watchlist-flag-filter-label';
  const caret = document.createElement('span');
  caret.className = 'watchlist-flag-caret';
  caret.setAttribute('aria-hidden', 'true');
  trigger.append(flagIcon(), filterText, caret);

  const targets = new WeakMap<HTMLButtonElement, FlagTarget>();
  let activeFilter: WatchlistFlagFilter = 'list';
  let opener: HTMLButtonElement | undefined;
  let context: MenuContext | undefined;
  let opened: AbortController | undefined;
  let removalObserver: MutationObserver | undefined;
  let viewportObserver: IntersectionObserver | undefined;

  function close(restoreFocus = true) {
    if (!opener) return;
    const previous = opener;
    opener = context = undefined;
    menu.hidden = true;
    previous.setAttribute('aria-expanded', 'false');
    opened?.abort();
    opened = undefined;
    removalObserver?.disconnect();
    viewportObserver?.disconnect();
    if (menu.parentElement !== document.body) document.body.append(menu);
    if (restoreFocus && previous.isConnected && !previous.closest('[hidden], [inert]')) {
      previous.focus({ preventScroll: true });
    }
  }

  function position() {
    if (!opener?.isConnected) { close(false); return; }
    const anchor = opener.getBoundingClientRect();
    if (!anchor.width || !anchor.height || anchor.bottom <= 0 || anchor.top >= innerHeight) { close(false); return; }
    const inset = 8;
    const gap = 4;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const below = anchor.bottom + gap;
    const above = anchor.top - gap - height;
    const top = below + height <= innerHeight - inset || above < inset ? below : above;
    menu.style.left = `${Math.max(inset, Math.min(anchor.left, innerWidth - width - inset))}px`;
    menu.style.top = `${Math.max(inset, Math.min(top, innerHeight - height - inset))}px`;
  }

  function focusItem(item?: HTMLButtonElement | null) {
    if (!item) return;
    item.focus({ preventScroll: true });
    const menuBox = menu.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    if (row.top < menuBox.top) menu.scrollTop += row.top - menuBox.top;
    if (row.bottom > menuBox.bottom) menu.scrollTop += row.bottom - menuBox.bottom;
  }

  function select(choice: FlagChoice) {
    const selection = context;
    close();
    if (selection?.kind === 'filter' && choice !== 'clear') onFilter(choice);
    else if (selection?.kind === 'symbol' && choice !== 'list' && choice !== 'flagged') {
      const color = choice === 'clear' ? undefined : choice;
      if (selection.target.onChoose) selection.target.onChoose(color);
      else onFlag(selection.target.symbol, color);
    }
  }

  function renderMenu(focusChoice?: string) {
    const current = context;
    if (!current) return;
    const isFilter = current.kind === 'filter';
    const selected = isFilter ? activeFilter : current.target.color ?? 'clear';
    menu.dataset.flagMenu = current.kind;
    title.textContent = isFilter ? text(copy.filter) : targetName(current.target);
    choices.replaceChildren();
    for (const choice of isFilter ? filters : colors) {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.dataset.flagChoice = choice;
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(choice === selected));
      const color = choice === 'clear' || choice === 'list' || choice === 'flagged' ? undefined : choice;
      setColor(button, color);
      const label = document.createElement('span');
      label.textContent = choice === 'clear' ? text(copy.clear) : isFilter ? watchlistFlagFilterLabel(choice)
        : color ? text(colorNames[color]) : '';
      button.append(flagIcon(), label);
      button.addEventListener('click', () => select(choice));
      choices.append(button);
    }
    position();
    if (focusChoice && opener) focusItem([...items()].find((item) => item.dataset.flagChoice === focusChoice));
  }

  function items() { return choices.querySelectorAll<HTMLButtonElement>('button'); }

  function menuKeydown(event: KeyboardEvent) {
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const options = [...items()];
    const current = options.findIndex((item) => item === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : (current + options.length + (event.key === 'ArrowDown' ? 1 : -1)) % options.length;
    focusItem(options[next]);
  }

  function open(button: HTMLButtonElement, next: MenuContext, edge?: 'first' | 'last') {
    if (opener === button) { close(); return; }
    close(false);
    opener = button;
    context = next;
    const dialog = button.closest<HTMLDialogElement>('dialog[open]');
    if (dialog) dialog.append(menu);
    menu.hidden = false;
    menu.scrollTop = 0;
    button.setAttribute('aria-expanded', 'true');
    renderMenu();
    if (!opener) return;
    const options = items();
    focusItem(edge === 'first' ? options[0] : edge === 'last' ? options[options.length - 1]
      : choices.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? options[0]);
    opened = new AbortController();
    const { signal } = opened;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !opener?.contains(event.target) && !menu.contains(event.target)) close(false);
    };
    document.addEventListener('pointerdown', outside, { capture: true, signal });
    document.addEventListener('focusin', outside, { signal });
    document.addEventListener('scroll', position, { capture: true, passive: true, signal });
    window.addEventListener('resize', position, { signal });
    dialog?.addEventListener('close', () => close(false), { signal });
    removalObserver = new MutationObserver(() => { if (!opener?.isConnected) close(false); });
    removalObserver.observe(document.body, { childList: true, subtree: true });
    viewportObserver = new IntersectionObserver(([entry]) => { if (entry && entry.target === opener && !entry.isIntersecting) close(false); });
    viewportObserver.observe(button);
  }

  function connect(button: HTMLButtonElement, next: MenuContext) {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-controls', menuId);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => open(button, next));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      event.stopPropagation();
      open(button, next, event.key === 'ArrowDown' ? 'first' : 'last');
    });
  }

  function localizeFlagButton(button: HTMLButtonElement, target: FlagTarget) {
    const state = target.color ? text(colorNames[target.color]) : text(copy.unmarked);
    const label = `${text(copy.edit)} · ${targetName(target)} · ${state}`;
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function localizeFilter() {
    const label = watchlistFlagFilterLabel(activeFilter);
    trigger.title = `${text(copy.filter)} · ${label}`;
    trigger.setAttribute('aria-label', trigger.title);
    trigger.dataset.flagFilter = activeFilter;
    filterText.hidden = activeFilter === 'list';
    filterText.textContent = label;
    setColor(trigger, activeFilter === 'list' || activeFilter === 'flagged' ? undefined : activeFilter);
  }

  const unsubscribe = onLocaleChange(() => {
    localizeFilter();
    for (const button of document.querySelectorAll<HTMLButtonElement>(`[data-flag-owner="${menuId}"]`)) {
      const target = targets.get(button);
      if (target) localizeFlagButton(button, target);
    }
    const focused = document.activeElement instanceof HTMLButtonElement && menu.contains(document.activeElement)
      ? document.activeElement.dataset.flagChoice : undefined;
    if (context) renderMenu(focused);
  });

  connect(trigger, { kind: 'filter' });
  menu.addEventListener('keydown', menuKeydown);
  localizeFilter();

  return {
    trigger,
    refreshFilter(filter: WatchlistFlagFilter) {
      if (filter === activeFilter) return;
      activeFilter = filter;
      localizeFilter();
      if (context?.kind === 'filter') renderMenu(filter);
    },
    makeButton(symbol: string, name: string, color?: WatchlistFlag, onChoose?: (color?: WatchlistFlag) => void) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button subtle watchlist-flag-button';
      button.dataset.i18nIgnore = '';
      button.dataset.flagSymbol = symbol;
      button.dataset.flagOwner = menuId;
      button.append(flagIcon());
      setColor(button, color);
      const target = { symbol, name, color, onChoose };
      targets.set(button, target);
      localizeFlagButton(button, target);
      connect(button, { kind: 'symbol', target });
      return button;
    },
    close,
    isOpen: () => opener !== undefined,
    destroy() {
      close(false);
      unsubscribe();
      trigger.remove();
      menu.remove();
    },
  };
}
