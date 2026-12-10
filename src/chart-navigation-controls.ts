import './chart-navigation-controls.css';
import { getLocale, onLocaleChange } from './i18n';

export type ChartNavigationAction = 'earlier' | 'later' | 'zoom-in' | 'zoom-out' | 'area';

export interface ChartNavigationState {
  canEarlier: boolean;
  canLater: boolean;
  canZoomIn: boolean;
  canZoomOut: boolean;
  canArea: boolean;
  areaActive: boolean;
  timeAxisHeight?: number;
}

interface NavigationOptions {
  run(action: ChartNavigationAction): void | boolean;
  isAvailable?(): boolean;
}

const actions = [
  { name: 'earlier', flag: 'canEarlier', glyph: '‹', label: ['向左平移图表', 'Scroll chart left'] },
  { name: 'later', flag: 'canLater', glyph: '›', label: ['向右平移图表', 'Scroll chart right'] },
  { name: 'zoom-out', flag: 'canZoomOut', glyph: '−', label: ['缩小图表', 'Zoom out'] },
  { name: 'zoom-in', flag: 'canZoomIn', glyph: '+', label: ['放大图表范围', 'Zoom in'] },
  { name: 'area', flag: 'canArea', glyph: '', label: ['框选缩放', 'Zoom to area'] },
] as const;

export function createChartNavigationControls(host: HTMLElement, options: NavigationOptions) {
  const element = document.createElement('div');
  element.className = 'chart-navigation-controls';
  element.dataset.i18nIgnore = '';
  element.hidden = true;
  element.setAttribute('role', 'group');
  const listeners = new AbortController();
  const { signal } = listeners;
  let state: ChartNavigationState | undefined;

  const controls = actions.map((action) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chart-navigation-button';
    button.dataset.chartNavigation = action.name;
    const glyph = document.createElement('span');
    glyph.className = action.name === 'area' ? 'chart-navigation-area-glyph' : 'chart-navigation-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = action.glyph;
    button.append(glyph);
    button.addEventListener('click', () => {
      if (!signal.aborted && state?.[action.flag] && options.isAvailable?.() !== false) options.run(action.name);
    }, { signal });
    element.append(button);
    return { action, button };
  });

  const stopPropagation = (event: Event) => { event.stopPropagation(); };
  for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel']) {
    element.addEventListener(name, stopPropagation, { signal });
  }
  host.classList.add('chart-navigation-host');
  host.append(element);

  function localize() {
    const english = getLocale() === 'en';
    element.setAttribute('aria-label', english ? 'Chart navigation' : '图表导航');
    for (const { action, button } of controls) {
      const label = action.label[english ? 1 : 0];
      button.setAttribute('aria-label', label);
      button.title = action.name === 'area' && state?.areaActive
        ? (english ? 'Cancel area zoom' : '取消框选缩放') : label;
    }
  }

  function refresh(next: ChartNavigationState) {
    if (signal.aborted) return;
    const previous = state;
    state = { ...next };
    const available = options.isAvailable?.() !== false;
    const focused = element.contains(document.activeElement);
    element.hidden = !available;
    if (!available && focused) host.focus({ preventScroll: true });
    for (const { button, action } of controls) {
      const disabled = String(!next[action.flag]);
      if (button.getAttribute('aria-disabled') !== disabled) button.setAttribute('aria-disabled', disabled);
    }
    if (previous?.areaActive !== next.areaActive) {
      element.toggleAttribute('data-area-active', next.areaActive);
      controls.find(({ action }) => action.name === 'area')?.button.setAttribute('aria-pressed', String(next.areaActive));
      localize();
    }
    if (previous?.timeAxisHeight !== next.timeAxisHeight) {
      const height = typeof next.timeAxisHeight === 'number' && Number.isFinite(next.timeAxisHeight) ? Math.max(0, next.timeAxisHeight) : 0;
      element.style.setProperty('--chart-navigation-axis-height', `${height}px`);
    }
  }

  const stopLocale = onLocaleChange(localize);
  localize();
  return {
    refresh,
    destroy() {
      if (signal.aborted) return;
      listeners.abort();
      stopLocale();
      element.remove();
      host.classList.remove('chart-navigation-host');
    },
  };
}
