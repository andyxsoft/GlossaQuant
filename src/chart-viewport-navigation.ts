import type { IChartApi } from 'lightweight-charts';
import { createChartNavigationControls, type ChartNavigationAction } from './chart-navigation-controls';
import { fitChartNavigationRange, navigateChartRange, type ChartLogicalRange, type ChartNavigationBounds } from './chart-navigation-range';

interface ViewportNavigationOptions {
  bounds: () => ChartNavigationBounds | undefined;
  isAvailable: () => boolean;
  canLoadEarlier: () => boolean;
  loadEarlier: () => void;
  beforeNavigate: () => void;
  afterNavigate?: () => void;
}

const pointerThreshold = 8;
const rangeTolerance = 0.001;
const different = (before: ChartLogicalRange, after: ChartLogicalRange) =>
  Math.abs(before.from - after.from) > rangeTolerance || Math.abs(before.to - after.to) > rangeTolerance;

export function createChartViewportNavigation(host: HTMLElement, chart: IChartApi, options: ViewportNavigationOptions) {
  const scale = chart.timeScale();
  const plot = chart.chartElement();
  const listeners = new AbortController();
  const { signal } = listeners;
  const selection = document.createElement('div');
  selection.className = 'chart-navigation-selection';
  selection.setAttribute('aria-hidden', 'true');
  selection.hidden = true;
  host.append(selection);

  let areaActive = false;
  let drag: {
    pointer: number;
    start: number;
    left: number;
    width: number;
    top: number;
    height: number;
    originLeft: number;
    originTop: number;
    previousRange: ChartLogicalRange;
  } | undefined;

  const isAvailable = () => host.isConnected && !host.inert && host.getClientRects().length > 0
    && options.isAvailable() && !document.querySelector('dialog[open]');
  const controls = createChartNavigationControls(host, { run, isAvailable });

  function targetRange(action: Exclude<ChartNavigationAction, 'area'>, range: ChartLogicalRange, bounds: ChartNavigationBounds, singleBar = false) {
    return navigateChartRange(range, bounds, action === 'earlier' ? 'pan-left' : action === 'later' ? 'pan-right' : action,
      singleBar ? { panStep: 1 } : undefined);
  }

  function refresh() {
    const range = scale.getVisibleLogicalRange();
    const bounds = options.bounds();
    const canApply = (action: Exclude<ChartNavigationAction, 'area'>) => {
      if (!range || !bounds) return false;
      const next = targetRange(action, range, bounds);
      return Boolean(next && different(range, next));
    };
    const available = Boolean(range && bounds && isAvailable());
    if (areaActive && !available) { setArea(false); return; }
    controls.refresh({
      canEarlier: available && (canApply('earlier') || options.canLoadEarlier()),
      canLater: available && canApply('later'),
      canZoomIn: available && canApply('zoom-in'),
      canZoomOut: available && canApply('zoom-out'),
      canArea: areaActive || (available && canApply('zoom-in')),
      areaActive,
      timeAxisHeight: scale.height(),
    });
  }

  function setArea(active: boolean) {
    areaActive = active;
    if (active) host.setAttribute('data-chart-area-zoom', 'true');
    else {
      host.removeAttribute('data-chart-area-zoom');
      const pointer = drag?.pointer;
      drag = undefined;
      if (pointer !== undefined && host.hasPointerCapture(pointer)) host.releasePointerCapture(pointer);
      selection.hidden = true;
    }
    refresh();
  }

  function run(action: ChartNavigationAction, singleBar = false) {
    const range = scale.getVisibleLogicalRange();
    const bounds = options.bounds();
    if (!range || !bounds || !isAvailable()) return false;
    if (action === 'area') {
      if (!areaActive) {
        const next = targetRange('zoom-in', range, bounds);
        if (!next || next.to - next.from >= range.to - range.from - rangeTolerance) return false;
        options.beforeNavigate();
      }
      setArea(!areaActive);
      if (areaActive) host.focus({ preventScroll: true });
      return true;
    }

    const next = targetRange(action, range, bounds, singleBar);
    const moved = Boolean(next && different(range, next));
    const load = action === 'earlier' && options.canLoadEarlier();
    if (!moved && !load) return false;
    if (areaActive) setArea(false);
    options.beforeNavigate();
    if (next && moved) {
      scale.setVisibleLogicalRange(next);
      options.afterNavigate?.();
    }
    if (load) options.loadEarlier();
    return true;
  }

  function plotBounds() {
    const rect = plot.getBoundingClientRect();
    const left = rect.left + chart.priceScale('left', 0).width();
    const width = scale.width();
    const height = rect.height - scale.height();
    if (width <= 0 || height <= 0) return;
    return { left, width, top: rect.top, height };
  }

  host.addEventListener('pointerdown', (event) => {
    if (!areaActive || drag || !event.isPrimary || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey
      || !(event.target instanceof HTMLCanvasElement)) return;
    if (!isAvailable()) { setArea(false); return; }
    const bounds = plotBounds();
    const previousRange = scale.getVisibleLogicalRange();
    if (!bounds || !previousRange || event.clientX < bounds.left || event.clientX >= bounds.left + bounds.width
      || event.clientY < bounds.top || event.clientY >= bounds.top + bounds.height) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const origin = host.getBoundingClientRect();
    drag = { ...bounds, previousRange, pointer: event.pointerId, start: event.clientX - bounds.left,
      originLeft: origin.left, originTop: origin.top };
    host.setPointerCapture(event.pointerId);
  }, { capture: true, signal });

  host.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const endpoint = Math.max(0, Math.min(drag.width - 1, event.clientX - drag.left));
    const width = Math.abs(endpoint - drag.start);
    selection.hidden = width < pointerThreshold;
    if (selection.hidden) return;
    selection.style.left = `${drag.left - drag.originLeft + Math.min(drag.start, endpoint)}px`;
    selection.style.top = `${drag.top - drag.originTop}px`;
    selection.style.width = `${width}px`;
    selection.style.height = `${drag.height}px`;
  }, { signal });

  host.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    event.preventDefault();
    const { start, left, width, previousRange } = drag;
    const endpoint = Math.max(0, Math.min(width - 1, event.clientX - left));
    const available = isAvailable();
    const bounds = options.bounds();
    const display = scale.getVisibleLogicalRange();
    const from = scale.coordinateToLogical(start);
    const to = scale.coordinateToLogical(endpoint);
    setArea(false);
    if (!available || !bounds || !display || different(previousRange, display) || from === null || to === null
      || Math.abs(endpoint - start) < pointerThreshold) return;
    const next = fitChartNavigationRange({ from, to }, bounds, display);
    if (!next || next.to - next.from >= display.to - display.from - rangeTolerance) return;
    options.beforeNavigate();
    scale.setVisibleLogicalRange(next);
    options.afterNavigate?.();
  }, { signal });

  for (const event of ['lostpointercapture', 'pointercancel'] as const) {
    host.addEventListener(event, (pointer) => {
      if (drag?.pointer === pointer.pointerId) setArea(false);
    }, { signal });
  }
  host.addEventListener('wheel', () => { if (areaActive) setArea(false); }, { passive: true, signal });
  host.addEventListener('focusout', ({ relatedTarget }) => {
    if (areaActive && relatedTarget instanceof Node && !host.contains(relatedTarget)) setArea(false);
  }, { signal });
  document.addEventListener('pointerdown', (event) => {
    if (areaActive && event.target instanceof Node && !host.contains(event.target)) setArea(false);
  }, { capture: true, signal });
  window.addEventListener('blur', () => { if (areaActive) setArea(false); }, { signal });

  host.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if (areaActive && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setArea(false);
      return;
    }
    if (event.target !== host || event.altKey || event.shiftKey) return;
    const largeStep = event.ctrlKey || event.metaKey;
    const action = event.key === 'ArrowLeft' ? 'earlier' : event.key === 'ArrowRight' ? 'later'
      : largeStep && event.key === 'ArrowUp' ? 'zoom-in' : largeStep && event.key === 'ArrowDown' ? 'zoom-out' : undefined;
    if (action && run(action, !largeStep)) event.preventDefault();
  }, { capture: true, signal });

  function onRangeChange() {
    if (drag) setArea(false);
    else refresh();
  }
  scale.subscribeVisibleLogicalRangeChange(onRangeChange);
  scale.subscribeSizeChange(onRangeChange);
  host.addEventListener('focusin', refresh, { signal });
  host.addEventListener('pointerenter', refresh, { signal });

  return {
    run, refresh,
    cancel() { if (areaActive) setArea(false); },
    destroy() {
      setArea(false);
      listeners.abort();
      controls.destroy();
      selection.remove();
      scale.unsubscribeVisibleLogicalRangeChange(onRangeChange);
      scale.unsubscribeSizeChange(onRangeChange);
    },
  };
}
