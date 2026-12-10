import { getLocale, onLocaleChange } from './i18n';
import type { ChartLayoutMode } from './multi-chart-layout';
import './multi-chart-resize.css';

type SplitAxis = 'columns' | 'rows';

interface MultiChartResizeOptions {
  read: () => Record<SplitAxis, number>;
  change: (axis: SplitAxis, ratio: number, commit: boolean) => void;
}

interface SplitGeometry {
  firstTrackRatio: number;
  trackSize: number;
}

const axes = ['columns', 'rows'] as const;
const minRatio = 0.32;
const maxRatio = 0.68;
const defaultRatio = 0.5;

function boundRatio(ratio: number) {
  if (!Number.isFinite(ratio)) return defaultRatio;
  return Math.round(Math.max(minRatio, Math.min(maxRatio, ratio)) * 1000) / 1000;
}

function trackSizes(value: string) {
  return value.split(' ').filter((part) => part.endsWith('px')).map(Number.parseFloat);
}

export function createMultiChartResize(host: HTMLElement, options: MultiChartResizeOptions) {
  const separators = {
    columns: createSeparator('columns', 'vertical'),
    rows: createSeparator('rows', 'horizontal'),
  };
  const geometry: Partial<Record<SplitAxis, SplitGeometry>> = {};
  let mode: ChartLayoutMode = 'single';
  let drag: {
    axis: SplitAxis;
    pointer: number;
    origin: number;
    start: SplitGeometry;
    initialRatio: number;
    ratio: number;
    listeners: AbortController;
  } | undefined;

  function createSeparator(axis: SplitAxis, orientation: 'vertical' | 'horizontal') {
    const separator = document.createElement('div');
    separator.className = `multi-chart-separator multi-chart-separator-${axis}`;
    separator.hidden = true;
    separator.tabIndex = 0;
    separator.setAttribute('role', 'separator');
    separator.setAttribute('aria-orientation', orientation);
    separator.setAttribute('aria-valuemin', String(minRatio * 100));
    separator.setAttribute('aria-valuemax', String(maxRatio * 100));
    separator.setAttribute('data-i18n-ignore', '');
    host.append(separator);
    return separator;
  }

  function labelSeparators() {
    const english = getLocale() === 'en';
    separators.columns.setAttribute('aria-label', english ? 'Chart column width' : '图表列宽');
    separators.rows.setAttribute('aria-label', english ? 'Chart row height' : '图表行高');
    const hint = english ? 'Drag or use the arrow keys. Double-click to split evenly.' : '拖动或按方向键调整，双击恢复均分';
    for (const axis of axes) separators[axis].title = hint;
  }

  function updateValue(axis: SplitAxis, ratio: number) {
    const percent = Math.round(ratio * 100);
    separators[axis].setAttribute('aria-valuenow', String(percent));
    separators[axis].setAttribute('aria-valuetext', `${percent}%`);
  }

  function redraw() {
    const styles = getComputedStyle(host);
    const columns = trackSizes(styles.gridTemplateColumns);
    const rows = trackSizes(styles.gridTemplateRows);
    const rowGap = Number.parseFloat(styles.rowGap) || 0;
    const fitsHeight = styles.overflowY === 'auto' && host.scrollHeight <= host.clientHeight + 1;

    for (const axis of axes) {
      const separator = separators[axis];
      const isColumn = axis === 'columns';
      const sizes = isColumn ? columns : rows;
      const hasSplit = mode === axis || mode === 'grid';
      const canResize = hasSplit && sizes.length === 2 && sizes.every((size) => size > 0);
      separator.hidden = !canResize || (!isColumn && !fitsHeight);
      if (separator.hidden) {
        delete geometry[axis];
        if (drag?.axis === axis) finishDrag(false);
        continue;
      }

      const padding = Number.parseFloat(isColumn ? styles.paddingLeft : styles.paddingTop) || 0;
      const gap = isColumn ? Number.parseFloat(styles.columnGap) || 0 : rowGap;
      const center = padding + sizes[0] + gap / 2;
      const trackSize = sizes[0] + sizes[1];
      geometry[axis] = { firstTrackRatio: sizes[0] / trackSize, trackSize };

      if (isColumn) {
        separator.style.left = `${center}px`;
        const chartHeight = rows.reduce((height, size) => height + size, 0) + Math.max(0, rows.length - 1) * rowGap;
        separator.style.height = `${Math.max(chartHeight, host.clientHeight)}px`;
      } else {
        separator.style.top = `${center}px`;
      }
      updateValue(axis, boundRatio(options.read()[axis]));
    }
  }

  function coordinate(event: PointerEvent, axis: SplitAxis) {
    return axis === 'columns' ? event.clientX : event.clientY;
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    event.stopPropagation();
    const position = coordinate(event, drag.axis);
    if (position === drag.origin && drag.ratio === drag.initialRatio) return;
    const ratio = boundRatio(drag.start.firstTrackRatio + (position - drag.origin) / drag.start.trackSize);
    if (drag.ratio === ratio) return;
    drag.ratio = ratio;
    updateValue(drag.axis, ratio);
    options.change(drag.axis, ratio, false);
  }

  function finishDrag(commit: boolean) {
    if (!drag) return;
    const { axis, pointer, initialRatio, ratio, listeners } = drag;
    drag = undefined;
    listeners.abort();
    const separator = separators[axis];
    separator.classList.remove('is-dragging');
    if (separator.hasPointerCapture(pointer)) separator.releasePointerCapture(pointer);
    if (ratio === initialRatio) return;
    updateValue(axis, commit ? ratio : initialRatio);
    options.change(axis, commit ? ratio : initialRatio, commit);
  }

  for (const axis of axes) {
    const separator = separators[axis];
    separator.addEventListener('pointerdown', (event) => {
      const start = geometry[axis];
      if (!start || separator.hidden || drag || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const origin = coordinate(event, axis);
      const ratio = boundRatio(options.read()[axis]);
      const listeners = new AbortController();
      drag = { axis, pointer: event.pointerId, origin, start, initialRatio: ratio, ratio, listeners };
      separator.focus({ preventScroll: true });
      separator.setPointerCapture(event.pointerId);
      separator.classList.add('is-dragging');

      const throughoutDrag = { capture: true, signal: listeners.signal };
      window.addEventListener('pointermove', move, throughoutDrag);
      window.addEventListener('pointerup', (release) => {
        if (drag?.pointer !== release.pointerId) return;
        move(release);
        finishDrag(true);
      }, throughoutDrag);
      window.addEventListener('pointercancel', (cancel) => {
        if (drag?.pointer === cancel.pointerId) finishDrag(false);
      }, throughoutDrag);
      window.addEventListener('blur', () => finishDrag(false), { signal: listeners.signal });
      separator.addEventListener('lostpointercapture', () => finishDrag(false), { signal: listeners.signal });
    });
    separator.addEventListener('dblclick', () => {
      updateValue(axis, defaultRatio);
      options.change(axis, defaultRatio, true);
    });
    separator.addEventListener('keydown', (event) => {
      if (drag?.axis === axis) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finishDrag(false);
        }
        return;
      }
      const backward = axis === 'columns' ? 'ArrowLeft' : 'ArrowUp';
      const forward = axis === 'columns' ? 'ArrowRight' : 'ArrowDown';
      const ratio = options.read()[axis];
      const step = event.shiftKey ? 0.05 : 0.02;
      const requested = {
        [backward]: ratio - step, [forward]: ratio + step, Home: minRatio, End: maxRatio, Enter: defaultRatio,
      }[event.key];
      if (typeof requested !== 'number') return;
      event.preventDefault();
      event.stopPropagation();
      const nextRatio = boundRatio(requested);
      updateValue(axis, nextRatio);
      options.change(axis, nextRatio, true);
    });
  }

  labelSeparators();
  const stopLocaleUpdates = onLocaleChange(labelSeparators);
  const observer = new ResizeObserver(redraw);
  observer.observe(host);
  const primary = host.querySelector(':scope > .chart-body');
  if (primary) observer.observe(primary);

  return {
    refresh(nextMode: ChartLayoutMode) {
      mode = nextMode;
      redraw();
    },
    destroy() {
      finishDrag(false);
      stopLocaleUpdates();
      observer.disconnect();
      for (const axis of axes) separators[axis].remove();
    },
  };
}
