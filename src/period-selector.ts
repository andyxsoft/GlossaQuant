import { workspaceStorage } from './workspace-storage';
import './period-selector.css';
import { onLocaleChange, t, translateLabel } from './i18n';
import type { MarketPeriod } from './market-feed';

export interface PeriodGroup {
  label: string;
  periods: readonly MarketPeriod[];
}

interface PeriodSelectorOptions {
  groups: () => readonly PeriodGroup[];
  normalize: (value: string) => MarketPeriod | undefined;
  label: (period: MarketPeriod, short?: boolean) => string;
  onSelect: (period: MarketPeriod) => void;
  keyboardHost?: HTMLElement;
  catalog?: PeriodCatalog;
  compact?: boolean;
  context?: () => string;
  allowCustom?: () => boolean;
  available?: () => boolean;
}

interface PeriodPreferences {
  favorites: MarketPeriod[];
  custom: MarketPeriod[];
}

export interface PeriodCatalog {
  choices(): readonly MarketPeriod[];
  favorites(): readonly MarketPeriod[];
  custom(): readonly MarketPeriod[];
  rememberCustom(period: MarketPeriod): void;
  toggleFavorite(period: MarketPeriod): void;
  removeCustom(period: MarketPeriod): void;
  subscribe(listener: () => void): () => void;
}

const storageKey = 'local-indicator-workbench.market-period-options.v1';
const defaultFavorites: readonly MarketPeriod[] = ['1m', '5m', '15m', '1h', '1D', '1W'];
const keyboardControl = 'button, a, input, select, textarea, summary, [contenteditable], [role=button]';
let selectorId = 0;
const copy = {
  title: ['K 线周期', 'Chart interval'],
  close: ['关闭', 'Close'],
  favorites: ['常用周期', 'Favorite intervals'],
  custom: ['自定义周期', 'Custom intervals'],
  entry: ['输入周期', 'Enter an interval'],
  example: ['例如 7、20m 或 3h', 'For example, 7, 20m, or 3h'],
  shortcut: ['图表获得焦点后，按逗号键打开周期菜单。', 'Press comma while the chart is focused to open the interval menu.'],
  use: ['切换', 'Apply'],
  invalid: ['请输入支持的周期，自定义周期可用 2 至 240 分钟。', 'Enter a supported interval. Custom intervals can be 2 to 240 minutes.'],
  invalidFixed: ['请选择列表中的周期。', 'Choose an interval from the list.'],
  addFavorite: ['收藏{period}', 'Favorite {period}'],
  removeFavorite: ['取消收藏{period}', 'Unfavorite {period}'],
  removeCustom: ['移除自定义周期{period}', 'Remove custom interval {period}'],
  removeCurrent: ['切换周期后可移除当前周期', 'Select another interval before removing this one'],
} as const;

type Message = keyof typeof copy;

function label(key: Message, period = '') {
  return translateLabel(copy[key], undefined, { period });
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(className: string, text: string, activate: () => void) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', activate);
  return node;
}

function loadPreferences(normalize: PeriodSelectorOptions['normalize'], native: ReadonlySet<MarketPeriod>): PeriodPreferences {
  function readPeriods(value: unknown) {
    if (!Array.isArray(value)) return;
    return [...new Set(value.flatMap((value) => {
      const period = typeof value === 'string' ? normalize(value) : undefined;
      return period ? [period] : [];
    }))];
  }

  try {
    const saved = JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null') as Partial<PeriodPreferences> | null;
    const custom = (readPeriods(saved?.custom) ?? []).filter((period) => !native.has(period));
    const favorites = (readPeriods(saved?.favorites) ?? [...defaultFavorites])
      .filter((period) => native.has(period) || custom.includes(period));
    return { favorites, custom };
  } catch {
    return { favorites: defaultFavorites.filter((period) => native.has(period)), custom: [] };
  }
}

export function createPeriodCatalog(groups: readonly PeriodGroup[], normalize: PeriodSelectorOptions['normalize']): PeriodCatalog {
  const native = new Set(groups.flatMap(({ periods }) => periods));
  let preferences = loadPreferences(normalize, native);
  const listeners = new Set<() => void>();

  function update(next: PeriodPreferences) {
    preferences = next;
    try { workspaceStorage.setItem(storageKey, JSON.stringify(preferences)); }
    catch { /* All charts still share the session-local preferences. */ }
    for (const notify of listeners) notify();
  }

  return {
    choices: () => [...native, ...preferences.custom],
    favorites: () => preferences.favorites,
    custom: () => preferences.custom,
    rememberCustom(period) {
      if (native.has(period) || preferences.custom.includes(period) || normalize(period) !== period) return;
      update({ ...preferences, custom: [...preferences.custom, period] });
    },
    toggleFavorite(period) {
      if (preferences.favorites.includes(period)) {
        update({ ...preferences, favorites: preferences.favorites.filter((value) => value !== period) });
      } else if (normalize(period) === period) {
        const custom = native.has(period) || preferences.custom.includes(period) ? preferences.custom : [...preferences.custom, period];
        update({ favorites: [...preferences.favorites, period], custom });
      }
    },
    removeCustom(period) {
      if (!preferences.custom.includes(period)) return;
      update({
        favorites: preferences.favorites.filter((value) => value !== period),
        custom: preferences.custom.filter((value) => value !== period),
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function createPeriodSelector(host: HTMLElement, options: PeriodSelectorOptions) {
  const preferences = options.catalog ?? createPeriodCatalog(options.groups(), options.normalize);
  const listeners = new Set<() => void>();
  const lifetime = new AbortController();
  let current: MarketPeriod | undefined;
  let enabled = false;
  let returnFocus: HTMLElement | undefined;
  let invalid = false;
  let choiceKey = '';
  host.classList.add('period-selector');
  host.classList.toggle('period-selector-compact', options.compact === true);
  host.dataset.i18nIgnore = '';
  host.hidden = !options.compact;

  const dialog = element('dialog', 'period-selector-dialog');
  dialog.id = `${host.id || `chart-${++selectorId}`}-period-dialog`;
  dialog.dataset.i18nIgnore = '';
  const title = element('h2', '');
  title.id = `${dialog.id}-title`;
  dialog.setAttribute('aria-labelledby', title.id);
  const contextLabel = element('p', 'period-selector-context');
  contextLabel.id = `${dialog.id}-context`;
  const heading = element('div', 'period-selector-heading');
  heading.append(title, contextLabel);
  const closeButton = button('button subtle', label('close'), () => close());
  const header = element('header', 'period-selector-header');
  header.append(heading, closeButton);
  const form = element('form', 'period-selector-entry');
  const input = element('input', '');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 16;
  const submit = element('button', 'button primary');
  submit.type = 'submit';
  const feedback = element('p', 'period-selector-feedback');
  feedback.id = `${dialog.id}-feedback`;
  feedback.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', feedback.id);
  form.append(input, submit, feedback);
  const catalog = element('div', 'period-selector-catalog');
  dialog.append(header, form, catalog);
  document.body.append(dialog);

  const launcher = button('button period-selector-open', '', () => open());
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', dialog.id);
  launcher.setAttribute('aria-expanded', 'false');
  const favorites = element('div', 'period-selector-favorites');
  favorites.setAttribute('role', 'group');
  host.replaceChildren(launcher, favorites);

  function isNative(period: MarketPeriod) {
    return options.groups().some(({ periods }) => periods.includes(period));
  }

  function customAvailable() {
    return options.allowCustom?.() !== false;
  }

  function supports(period: MarketPeriod) {
    return isNative(period) || (customAvailable() && options.normalize(period) === period);
  }

  function customChoices() {
    if (!customAvailable()) return [];
    const custom = preferences.custom().filter((period) => !isNative(period) && supports(period));
    if (current && !isNative(current) && supports(current) && !custom.includes(current)) custom.push(current);
    return custom;
  }

  function choices(): readonly MarketPeriod[] {
    return [...new Set([...options.groups().flatMap(({ periods }) => periods), ...customChoices()])];
  }

  function available() {
    return enabled && !lifetime.signal.aborted && options.available?.() !== false;
  }

  function select(period: MarketPeriod) {
    if (!available() || !supports(period)) return false;
    close();
    if (period !== current) options.onSelect(period);
    return true;
  }

  function rememberCustom(period: MarketPeriod) {
    if (!lifetime.signal.aborted && !isNative(period) && supports(period)) preferences.rememberCustom(period);
  }

  function setPressed(control: HTMLButtonElement, selected: boolean) {
    control.setAttribute('aria-pressed', String(selected));
  }

  function renderGroup(groupLabel: string, periods: readonly MarketPeriod[], custom = false) {
    const group = element('section', 'period-selector-group');
    const heading = element('h3', '', groupLabel);
    const list = element('ul', 'period-selector-list');
    for (const period of periods) {
      const periodLabel = options.label(period);
      const selected = period === current;
      const saved = preferences.favorites().includes(period);
      const row = element('li', 'period-selector-row');
      const choice = button('button period-selector-choice', periodLabel, () => select(period));
      choice.dataset.period = period;
      choice.dataset.action = 'select';
      setPressed(choice, selected);
      const star = button('button subtle period-selector-star', saved ? '★' : '☆', () => preferences.toggleFavorite(period));
      star.dataset.period = period;
      star.dataset.action = 'favorite';
      star.setAttribute('aria-label', label(saved ? 'removeFavorite' : 'addFavorite', periodLabel));
      star.title = star.getAttribute('aria-label')!;
      setPressed(star, saved);
      row.append(choice, star);
      if (custom && preferences.custom().includes(period)) {
        const remove = button('button subtle period-selector-remove', '×', () => {
          if (period !== current) preferences.removeCustom(period);
        });
        remove.dataset.period = period;
        remove.dataset.action = 'remove';
        remove.setAttribute('aria-label', label('removeCustom', periodLabel));
        remove.title = label(selected ? 'removeCurrent' : 'removeCustom', periodLabel);
        remove.disabled = selected;
        row.append(remove);
      }
      list.append(row);
    }
    group.append(heading, list);
    return group;
  }

  function render() {
    const context = options.context?.() ?? '';
    const currentLabel = current && options.label(current);
    launcher.textContent = current ? options.label(current, true) : label('title');
    launcher.setAttribute('aria-label', [context, label('title'), currentLabel].filter(Boolean).join(' · '));
    launcher.title = options.keyboardHost ? label('shortcut') : label('title');
    launcher.disabled = !enabled;
    favorites.setAttribute('aria-label', label('favorites'));
    const previous = document.activeElement;
    const favoriteFocus = previous instanceof HTMLButtonElement && favorites.contains(previous) ? previous.dataset.marketPeriod : undefined;
    const shortcuts = preferences.favorites().filter(supports).map((period) => {
      const node = button('button period-selector-shortcut', options.label(period, true), () => select(period));
      node.dataset.marketPeriod = period;
      node.setAttribute('aria-label', options.label(period));
      node.title = options.label(period);
      node.disabled = !enabled;
      setPressed(node, period === current);
      return node;
    });
    favorites.replaceChildren(...shortcuts);
    if (enabled && favoriteFocus) {
      (shortcuts.find((node) => node.dataset.marketPeriod === favoriteFocus) ?? launcher).focus({ preventScroll: true });
    }
    favorites.hidden = shortcuts.length === 0;
    title.textContent = label('title');
    contextLabel.textContent = context;
    contextLabel.hidden = !context;
    if (context) dialog.setAttribute('aria-describedby', contextLabel.id);
    else dialog.removeAttribute('aria-describedby');
    closeButton.textContent = label('close');
    input.setAttribute('aria-label', label('entry'));
    input.placeholder = customAvailable() ? label('example') : choices().slice(0, 2).join(' / ');
    submit.textContent = label('use');
    input.setAttribute('aria-invalid', String(invalid));
    feedback.textContent = invalid ? label(customAvailable() ? 'invalid' : 'invalidFixed') : '';
    feedback.hidden = !invalid;
    if (!dialog.open) return;
    const focused = previous instanceof HTMLButtonElement && catalog.contains(previous)
      ? { period: previous.dataset.period, action: previous.dataset.action } : undefined;
    const offset = catalog.scrollTop;
    const groups = options.groups().filter(({ periods }) => periods.length)
      .map(({ label, periods }) => renderGroup(t(label), periods));
    const custom = customChoices();
    if (custom.length) groups.push(renderGroup(label('custom'), custom, true));
    catalog.replaceChildren(...groups);
    catalog.scrollTop = offset;
    if (focused) {
      const next = [...catalog.querySelectorAll<HTMLButtonElement>('button')].find((control) =>
        control.dataset.period === focused.period && control.dataset.action === focused.action && !control.disabled);
      (next ?? input).focus({ preventScroll: true });
    }
  }

  function refresh() {
    if (lifetime.signal.aborted) return;
    const next = choices().join(',');
    const changed = next !== choiceKey;
    choiceKey = next;
    render();
    if (changed) for (const notify of listeners) notify();
  }

  function finish(restoreFocus = true) {
    launcher.setAttribute('aria-expanded', 'false');
    const previous = returnFocus;
    returnFocus = undefined;
    if (restoreFocus && previous?.isConnected && !previous.closest('[hidden], [inert]')) {
      previous.focus({ preventScroll: true });
    }
  }

  function close(restoreFocus = true) {
    if (!dialog.open) return;
    dialog.close();
    finish(restoreFocus);
  }

  function open(initialOrOpener: string | HTMLElement = '', opener?: HTMLElement) {
    if (!available() || dialog.open || document.querySelector('dialog[open]')) return false;
    const initial = typeof initialOrOpener === 'string' ? initialOrOpener : '';
    returnFocus = (typeof initialOrOpener === 'string' ? opener : initialOrOpener)
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : launcher);
    invalid = false;
    input.value = initial;
    dialog.showModal();
    launcher.setAttribute('aria-expanded', 'true');
    render();
    catalog.scrollTop = 0;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    return true;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const period = options.normalize(input.value);
    if (!period || !supports(period)) {
      invalid = true;
      render();
      input.focus();
      return;
    }
    if (available()) {
      rememberCustom(period);
      select(period);
    }
  });

  input.addEventListener('input', () => {
    if (!invalid) return;
    invalid = false;
    render();
  });

  dialog.addEventListener('close', () => {
    if (!dialog.open) finish();
  });

  const keyboardHost = options.keyboardHost;
  keyboardHost?.addEventListener('pointerdown', (event) => {
    if (enabled && event.button === 0 && event.target instanceof HTMLCanvasElement) keyboardHost.focus({ preventScroll: true });
  }, { signal: lifetime.signal });
  keyboardHost?.addEventListener('keydown', (event) => {
    if (!enabled || event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey
      || !/^[\d,]$/.test(event.key) || (event.target instanceof Element && event.target.closest(keyboardControl))) return;
    if (open(event.key === ',' ? '' : event.key, keyboardHost)) event.preventDefault();
  }, { signal: lifetime.signal });

  const stopLocale = onLocaleChange(render);
  const stopPreferences = preferences.subscribe(refresh);
  refresh();

  return {
    choices,
    rememberCustom,
    choose(period: MarketPeriod) {
      if (!available() || !supports(period)) return false;
      rememberCustom(period);
      return select(period);
    },
    onChoicesChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setPeriod(period: MarketPeriod) {
      if (current === period) return;
      current = period;
      refresh();
    },
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      host.hidden = !enabled && !options.compact;
      if (!enabled) close(false);
      refresh();
    },
    open,
    close,
    refresh,
    destroy() {
      close(false);
      lifetime.abort();
      stopLocale();
      stopPreferences();
      listeners.clear();
      dialog.remove();
      host.replaceChildren();
      host.hidden = true;
    },
  };
}
