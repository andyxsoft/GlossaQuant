import type { IChartApi } from 'lightweight-charts';
import { t, translateLabel } from './i18n';
import './chart-context-menu.css';

export interface ChartContextAction {
  label: string;
  run: () => void;
  disabled?: boolean;
}

export interface ChartPlotPoint { x: number; y: number }

export interface ChartContextGroup {
  label: string;
  actions: readonly ChartContextAction[];
}

interface ChartContextMenuOptions {
  chart: IChartApi;
  priceAt: (y: number) => number | null;
  actions: (price: number | undefined, time: number | undefined) => readonly ChartContextAction[];
  objectActions?: (point?: ChartPlotPoint) => ChartContextGroup | undefined;
  onPlotDoubleClick?: (point: ChartPlotPoint) => boolean;
}

const nativeTarget = 'a[href], button, input, select, textarea, [contenteditable], [role="button"], [role="link"]';
const viewportInset = 8;

function popupPosition(anchor: number, size: number, viewport: number) {
  const roomAfter = viewport - anchor - viewportInset;
  return Math.max(viewportInset, size <= roomAfter ? anchor : Math.min(anchor - size, viewport - size - viewportInset));
}

export function createChartContextMenu(host: HTMLElement, {
  chart, priceAt, actions, objectActions, onPlotDoubleClick,
}: ChartContextMenuOptions) {
  const menu = document.createElement('div');
  menu.className = 'chart-context-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);

  const ownedAttributes = new Map<string, string>();
  for (const [name, value] of [['tabindex', '0'], ['role', 'group'], ['aria-keyshortcuts', 'Shift+F10 ContextMenu']]) {
    if (host.hasAttribute(name)) continue;
    host.setAttribute(name, value);
    ownedAttributes.set(name, value);
  }

  const listeners = new AbortController();
  const signal = listeners.signal;
  const chartElement = chart.chartElement();
  let lastPointer: ChartPlotPoint | undefined;

  function plotBounds() {
    const pane = chart.panes()[0];
    const bounds = pane?.getHTMLElement()?.getBoundingClientRect();
    if (!bounds || !pane) return;
    const { width, height } = chart.paneSize(0);
    if (width <= 0 || height <= 0) return;
    return { left: bounds.left + pane.priceScale('left').width(), top: bounds.top, width, height };
  }

  function plotPoint(point: ChartPlotPoint, bounds: NonNullable<ReturnType<typeof plotBounds>>): ChartPlotPoint | undefined {
    const x = point.x - bounds.left;
    const y = point.y - bounds.top;
    if (x >= 0 && x < bounds.width && y >= 0 && y < bounds.height) return { x, y };
  }

  function close(restoreFocus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    if (restoreFocus && host.isConnected) host.focus({ preventScroll: true });
  }

  function open(point: ChartPlotPoint, plot: ChartPlotPoint | undefined, viaKeyboard = false) {
    if (document.querySelector('dialog[open]')) return false;
    const drawing = objectActions?.(viaKeyboard ? undefined : plot);
    const value = !drawing && plot ? priceAt(plot.y) : null;
    const time = !drawing && plot ? chart.timeScale().coordinateToTime(plot.x) : null;
    const items = drawing?.actions ?? actions(value !== null && Number.isFinite(value) ? value : undefined,
      typeof time === 'number' && Number.isFinite(time) ? time : undefined);
    if (!items.length) {
      close();
      return false;
    }

    menu.dataset.contextType = drawing ? 'drawing' : 'chart';
    menu.setAttribute('aria-label', drawing ? t('画线菜单 {name}', { name: drawing.label }) : translateLabel(['图表菜单', 'Chart menu']));
    const buttons = items.map((action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.setAttribute('role', 'menuitem');
      button.textContent = action.label;
      if (action.disabled) button.setAttribute('aria-disabled', 'true');
      button.addEventListener('click', () => {
        if (action.disabled) return;
        close(true);
        action.run();
      });
      return button;
    });
    menu.replaceChildren(...buttons);
    if (drawing) {
      const title = document.createElement('div');
      title.className = 'chart-context-menu-title';
      title.textContent = title.title = drawing.label;
      title.setAttribute('aria-hidden', 'true');
      menu.prepend(title);
    }
    menu.hidden = false;
    const { width, height } = menu.getBoundingClientRect();
    const viewport = document.documentElement;
    menu.style.left = `${popupPosition(point.x, width, viewport.clientWidth)}px`;
    menu.style.top = `${popupPosition(point.y, height, viewport.clientHeight)}px`;
    const first = menu.querySelector<HTMLButtonElement>('button:not([aria-disabled])') ?? menu.querySelector('button');
    first?.focus({ preventScroll: true });
    return true;
  }

  chartElement.addEventListener('pointermove', (event) => {
    lastPointer = { x: event.clientX, y: event.clientY };
  }, { signal, passive: true });
  chartElement.addEventListener('pointerleave', () => { lastPointer = undefined; }, { signal });
  chartElement.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest(nativeTarget))) return;
    const bounds = plotBounds();
    if (!bounds) return;
    const point = { x: event.clientX, y: event.clientY };
    const plot = plotPoint(point, bounds);
    if (plot && open(point, plot)) event.preventDefault();
  }, { signal });
  if (onPlotDoubleClick) chartElement.addEventListener('dblclick', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey
      || document.querySelector('dialog[open]') || (event.target instanceof Element && event.target.closest(nativeTarget))) return;
    const bounds = plotBounds();
    const point = bounds && plotPoint({ x: event.clientX, y: event.clientY }, bounds);
    if (point && onPlotDoubleClick(point)) {
      close();
      event.preventDefault();
      event.stopPropagation();
    }
  }, { capture: true, signal });

  host.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.target !== host || event.isComposing
      || (event.key !== 'ContextMenu' && (event.key !== 'F10' || !event.shiftKey))) return;
    const bounds = plotBounds();
    if (!bounds) return;
    const plot = lastPointer && plotPoint(lastPointer, bounds);
    const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    if (open(plot ? lastPointer ?? center : center, plot, true)) event.preventDefault();
  }, { signal });

  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      close(true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = Array.from(menu.querySelectorAll('button'));
    const current = buttons.findIndex((button) => button === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }, { signal });
  menu.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node) || !menu.contains(event.relatedTarget)) close();
  }, { signal });

  document.addEventListener('pointerdown', (event) => {
    if (!(event.target instanceof Node) || !menu.contains(event.target)) close();
  }, { signal, capture: true });
  window.addEventListener('scroll', (event) => {
    if (!(event.target instanceof Node) || !menu.contains(event.target)) close();
  }, { signal, capture: true, passive: true });
  window.addEventListener('resize', () => close(), { signal });

  return {
    close: () => close(),
    destroy() {
      listeners.abort();
      menu.remove();
      for (const [name, value] of ownedAttributes) {
        if (host.getAttribute(name) === value) host.removeAttribute(name);
      }
    },
  };
}
