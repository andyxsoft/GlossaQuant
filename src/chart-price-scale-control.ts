import type { IChartApi } from 'lightweight-charts';
import type { ChartPriceScaleSettings } from './chart-price-scale';
import './chart-price-scale-control.css';
import { onLocaleChange, translateLabel } from './i18n';

type Mode = ChartPriceScaleSettings['mode'];

export interface ChartPriceScaleControlOptions {
  chart: IChartApi;
  read(): ChartPriceScaleSettings;
  apply(patch: Partial<ChartPriceScaleSettings>): void;
  isAuto(): boolean;
  setAuto(enabled: boolean): void;
  reset(): void;
  modeAvailable?(mode: Mode): boolean;
  disabled?(): boolean;
  priceOnlyAutoScale?: {
    read(): boolean;
    apply(enabled: boolean): void;
  };
  barCloseCountdown?: {
    read(): boolean;
    apply(enabled: boolean): void;
    available?(): boolean;
  };
}

const modes: readonly Mode[] = ['regular', 'logarithmic', 'percentage', 'indexed'];
const copy = {
  title: ['价格轴', 'Price scale'],
  caption: ['刻度', 'Scale'],
  mode: ['刻度类型', 'Scale mode'],
  regular: ['常规', 'Regular'],
  logarithmic: ['对数', 'Logarithmic'],
  percentage: ['百分比', 'Percentage'],
  indexed: ['基准 100', 'Indexed to 100'],
  auto: ['自动缩放', 'Auto scale'],
  priceOnlyAutoScale: ['仅按主图价格自动缩放', 'Scale price chart only'],
  inverted: ['反转刻度', 'Invert scale'],
  barCloseCountdown: ['K 线收盘倒计时', 'Bar close countdown'],
  reset: ['重置价格轴', 'Reset price scale'],
  positiveRequired: ['行情价格必须大于零。', 'Market prices must be greater than zero.'],
} as const;

type CopyKey = keyof typeof copy;
type Point = { x: number; y: number };
const label = (key: CopyKey) => translateLabel(copy[key]);
const nativeTarget = 'a[href], button, input, select, textarea, [contenteditable], [role="button"], [role="link"]';
const modeShortcuts = new Map<string, Mode>([['KeyL', 'logarithmic'], ['KeyP', 'percentage']]);
let nextMenuId = 0;

function coordinates(anchor: number, size: number, viewport: number, before = anchor) {
  const inset = 8;
  const position = anchor + size > viewport - inset ? Math.min(before - size, viewport - size - inset) : anchor;
  return Math.max(inset, position);
}

export function createChartPriceScaleControl(trigger: HTMLElement, options: ChartPriceScaleControlOptions) {
  const { chart } = options;
  const chartElement = chart.chartElement();
  const keyboardHost = chartElement.parentElement ?? chartElement;
  const listeners = new AbortController();
  const { signal } = listeners;
  const ownedAttributes = new Map<string, string | null>();
  const initialText = trigger.textContent ?? '';
  const fullLabel = copy.title.some((value) => value === initialText.trim());
  const manageCaption = trigger.childElementCount === 0 && (!initialText.trim() || fullLabel || copy.caption.some((value) => value === initialText.trim()));
  const nativeButton = trigger instanceof HTMLButtonElement;
  const hadClass = trigger.classList.contains('chart-price-scale-trigger');
  let destroyed = false;

  const menu = document.createElement('div');
  menu.id = `chart-price-scale-menu-${++nextMenuId}`;
  menu.className = 'chart-price-scale-menu';
  menu.dataset.i18nIgnore = '';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  function setAttribute(name: string, value: string) {
    const current = trigger.getAttribute(name);
    if (!ownedAttributes.has(name)) ownedAttributes.set(name, current);
    if (current !== value) trigger.setAttribute(name, value);
  }

  function item(key: CopyKey, role: 'menuitem' | 'menuitemcheckbox' | 'menuitemradio', activate: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('role', role);
    button.dataset.copy = key;
    button.addEventListener('click', () => {
      if (menu.hidden || !available()) return;
      refresh();
      if (button.getAttribute('aria-disabled') === 'true') return;
      close(true);
      activate();
      refresh();
    }, { signal });
    return button;
  }

  function separator() {
    const divider = document.createElement('div');
    divider.className = 'chart-price-scale-separator';
    divider.setAttribute('role', 'separator');
    return divider;
  }

  const modeGroup = document.createElement('div');
  modeGroup.className = 'chart-price-scale-mode-group';
  modeGroup.setAttribute('role', 'group');
  const modeButtons = modes.map((mode) => {
    const choice = item(mode, 'menuitemradio', () => options.apply({ mode }));
    choice.dataset.priceScaleMode = mode;
    if (mode === 'logarithmic') choice.setAttribute('aria-keyshortcuts', 'Alt+L');
    if (mode === 'percentage') choice.setAttribute('aria-keyshortcuts', 'Alt+P');
    return choice;
  });
  modeGroup.append(...modeButtons);
  const hint = document.createElement('p');
  hint.id = `${menu.id}-hint`;
  hint.className = 'chart-price-scale-hint';
  const auto = item('auto', 'menuitemcheckbox', () => options.setAuto(!options.isAuto()));
  auto.dataset.priceScaleAction = 'auto';
  const priceOnly = options.priceOnlyAutoScale;
  const priceOnlyItem = priceOnly && item('priceOnlyAutoScale', 'menuitemcheckbox', () => priceOnly.apply(!priceOnly.read()));
  if (priceOnlyItem) priceOnlyItem.dataset.priceScaleAction = 'price-only-auto-scale';
  const invert = item('inverted', 'menuitemcheckbox', () => options.apply({ inverted: !options.read().inverted }));
  invert.dataset.priceScaleAction = 'invert';
  invert.setAttribute('aria-keyshortcuts', 'Alt+I');
  const countdown = options.barCloseCountdown;
  const displayItems = priceOnlyItem ? [auto, priceOnlyItem, invert] : [auto, invert];
  const countdownItem = countdown
    ? item('barCloseCountdown', 'menuitemcheckbox', () => countdown.apply(!countdown.read())) : undefined;
  if (countdownItem) {
    countdownItem.dataset.priceScaleAction = 'bar-close-countdown';
    displayItems.push(countdownItem);
  }
  const reset = item('reset', 'menuitem', () => options.reset());
  reset.dataset.priceScaleAction = 'reset';
  const menuItems = [...modeButtons, ...displayItems, reset];
  menu.append(modeGroup, hint, separator(), ...displayItems, separator(), reset);
  document.body.append(menu);

  trigger.classList.add('chart-price-scale-trigger');
  if (!nativeButton) {
    setAttribute('role', 'button');
    if (!trigger.hasAttribute('tabindex')) setAttribute('tabindex', '0');
  }
  setAttribute('aria-haspopup', 'menu');
  setAttribute('aria-controls', menu.id);
  setAttribute('aria-expanded', 'false');

  function blocked() {
    return destroyed || Boolean(trigger.closest('[hidden], [inert]'))
      || (nativeButton && trigger.disabled);
  }

  function available() { return !blocked() && !options.disabled?.() && !document.querySelector('dialog[open]'); }

  function close(restoreFocus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    setAttribute('aria-expanded', 'false');
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function refresh() {
    if (destroyed) return;
    setAttribute('aria-label', label('title'));
    setAttribute('title', label('title'));
    setAttribute('aria-disabled', String(Boolean(blocked())));
    const caption = label(fullLabel ? 'title' : 'caption');
    if (manageCaption && trigger.textContent !== caption) trigger.textContent = caption;
    if (!available()) { close(); return; }
    if (menu.hidden) return;

    const settings = options.read();
    let restricted = false;
    menu.setAttribute('aria-label', label('title'));
    modeGroup.setAttribute('aria-label', label('mode'));
    for (const button of menuItems) {
      const text = label(button.dataset.copy as CopyKey);
      if (button.textContent !== text) button.textContent = text;
    }
    for (const [index, mode] of modes.entries()) {
      const button = modeButtons[index];
      const disabled = options.modeAvailable?.(mode) === false;
      restricted ||= disabled;
      button.setAttribute('aria-checked', String(settings.mode === mode));
      button.setAttribute('aria-disabled', String(disabled));
      if (disabled) {
        button.setAttribute('aria-describedby', hint.id);
        button.title = label('positiveRequired');
      } else {
        button.removeAttribute('aria-describedby');
        button.removeAttribute('title');
      }
    }
    hint.textContent = label('positiveRequired');
    hint.hidden = !restricted;
    auto.setAttribute('aria-checked', String(options.isAuto()));
    if (priceOnly && priceOnlyItem) priceOnlyItem.setAttribute('aria-checked', String(priceOnly.read()));
    invert.setAttribute('aria-checked', String(settings.inverted));
    if (countdown && countdownItem) {
      countdownItem.setAttribute('aria-checked', String(countdown.read()));
      countdownItem.setAttribute('aria-disabled', String(countdown.available?.() === false));
    }
  }

  function open(point?: Point, direction?: 'first' | 'last') {
    if (!available()) return false;
    menu.hidden = false;
    refresh();
    setAttribute('aria-expanded', 'true');
    const viewport = document.documentElement;
    const anchor = trigger.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const x = point?.x ?? anchor.left;
    const y = point?.y ?? anchor.bottom + 4;
    menu.style.left = `${coordinates(x, width, viewport.clientWidth)}px`;
    menu.style.top = `${coordinates(y, height, viewport.clientHeight, point?.y ?? anchor.top - 4)}px`;
    const checked = menu.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]');
    const entry = direction === 'first' ? menuItems[0] : direction === 'last' ? menuItems.at(-1) : checked ?? menuItems[0];
    entry?.focus({ preventScroll: true });
    return true;
  }

  function onRightPriceAxis({ clientX, clientY }: MouseEvent) {
    const pane = chart.panes()[0];
    const element = pane?.getHTMLElement();
    if (!pane || !element) return false;
    const { left, top } = element.getBoundingClientRect();
    const { width, height } = chart.paneSize(0);
    const priceAxisWidth = pane.priceScale('right').width();
    const priceAxisStart = left + pane.priceScale('left').width() + width;
    return priceAxisWidth > 0 && width > 0 && height > 0
      && clientX >= priceAxisStart && clientX < priceAxisStart + priceAxisWidth
      && clientY >= top && clientY < top + height;
  }

  trigger.addEventListener('click', () => { if (menu.hidden) open(); else close(true); }, { signal });
  trigger.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (open(undefined, event.key === 'ArrowDown' ? 'first' : 'last')) event.preventDefault();
    } else if (!nativeButton && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      if (!event.repeat) trigger.click();
    }
  }, { signal });
  chartElement.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented || !available() || (event.target instanceof Element && event.target.closest(nativeTarget))) return;
    if (onRightPriceAxis(event) && open({ x: event.clientX, y: event.clientY })) event.preventDefault();
  }, { signal });
  keyboardHost.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.repeat || !event.altKey
      || event.ctrlKey || event.metaKey || event.shiftKey || event.getModifierState('AltGraph')) return;
    // Option can make key a symbol or a dead key on macOS.
    const code = event.code && event.code !== 'Unidentified' ? event.code : `Key${event.key.toUpperCase()}`;
    const shortcutMode = modeShortcuts.get(code);
    if (!shortcutMode && code !== 'KeyI') return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(`${nativeTarget}, [role="menu"], [role="textbox"], [hidden], [inert]`)
      || !available() || !keyboardHost.getClientRects().length) return;
    const settings = options.read();
    const mode = shortcutMode === settings.mode ? 'regular' : shortcutMode;
    if (mode && options.modeAvailable?.(mode) === false) return;
    event.preventDefault();
    event.stopPropagation();
    options.apply(mode ? { mode } : { inverted: !settings.inverted });
    refresh();
  }, { signal });
  menu.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Tab') { close(true); return; }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    event.stopPropagation();
    const current = menuItems.findIndex((button) => button === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? menuItems.length - 1
      : (current + step + menuItems.length) % menuItems.length;
    menuItems[next]?.focus();
  }, { signal });
  menu.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || (!menu.contains(next) && !trigger.contains(next))) close();
  }, { signal });
  document.addEventListener('pointerdown', ({ target }) => {
    if (!(target instanceof Node) || (!menu.contains(target) && !trigger.contains(target))) close();
  }, { signal, capture: true });
  window.addEventListener('scroll', ({ target }) => {
    if (!(target instanceof Node) || !menu.contains(target)) close();
  }, { signal, capture: true, passive: true });
  window.addEventListener('resize', () => close(), { signal });
  const stopLocale = onLocaleChange(refresh);
  refresh();

  return {
    refresh,
    close: () => close(),
    destroy() {
      if (destroyed) return;
      close();
      destroyed = true;
      listeners.abort();
      stopLocale();
      menu.remove();
      if (!hadClass) trigger.classList.remove('chart-price-scale-trigger');
      if (manageCaption) trigger.textContent = initialText;
      for (const [name, value] of ownedAttributes) {
        if (value === null) trigger.removeAttribute(name);
        else trigger.setAttribute(name, value);
      }
    },
  };
}
