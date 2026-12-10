import { MismatchDirection, type IChartApi, type IRange, type ISeriesApi, type Logical } from 'lightweight-charts';
import type { Dataset } from './data';

export interface MultiChartFocusViewportView {
  chart: IChartApi;
  priceSeries: ISeriesApi<'Candlestick'>;
  readDataset: () => Dataset | undefined;
}

interface Anchor {
  time: Dataset['candles'][number]['time'];
  offset: number;
}

interface ViewportSnapshot {
  identity: string;
  start: Anchor;
  end: Anchor;
}

interface PendingRestore {
  snapshot: ViewportSnapshot;
  controller: AbortController;
}

function datasetIdentity(data: Dataset | undefined) {
  return data?.candles.length ? JSON.stringify([
    data.name, data.interval, data.pineTimeframe, data.marketTradeSessions ?? 'intraday', Boolean(data.demo),
    data.priceBasis, data.priceBasisSnapshot,
  ]) : undefined;
}

function visible(element: HTMLElement) {
  return element.isConnected && element.offsetWidth > 0 && element.offsetHeight > 0;
}

function anchorAt(view: MultiChartFocusViewportView, position: Logical, edge: 'start' | 'end'): Anchor | undefined {
  const start = edge === 'start';
  const index = start ? Math.floor(position) : Math.ceil(position);
  const bar = view.priceSeries.dataByIndex(index, start ? MismatchDirection.NearestRight : MismatchDirection.NearestLeft)
    ?? view.priceSeries.dataByIndex(index, start ? MismatchDirection.NearestLeft : MismatchDirection.NearestRight);
  if (!bar || typeof bar.time !== 'number') return;
  const actualIndex = view.chart.timeScale().timeToIndex(bar.time);
  if (actualIndex !== null) return { time: bar.time, offset: position - actualIndex };
}

function capture(view: MultiChartFocusViewportView, identity: string): ViewportSnapshot | undefined {
  const range = view.chart.timeScale().getVisibleLogicalRange();
  if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || range.from >= range.to) return;
  const start = anchorAt(view, range.from, 'start');
  const end = anchorAt(view, range.to, 'end');
  if (start && end) return { identity, start, end };
}

function resolveRange(view: MultiChartFocusViewportView, snapshot: ViewportSnapshot): IRange<Logical> | undefined {
  if (datasetIdentity(view.readDataset()) !== snapshot.identity) return;
  const scale = view.chart.timeScale();
  const start = scale.timeToIndex(snapshot.start.time);
  const end = scale.timeToIndex(snapshot.end.time);
  if (start === null || end === null) return;
  // An overlay can still hold the timestamp after the primary candle is removed.
  if (view.priceSeries.dataByIndex(start)?.time !== snapshot.start.time
    || view.priceSeries.dataByIndex(end)?.time !== snapshot.end.time) return;
  const from = (start + snapshot.start.offset) as Logical;
  const to = (end + snapshot.end.offset) as Logical;
  if (from < to) return { from, to };
}

function sameRange(a: IRange<Logical> | null | undefined, b: IRange<Logical>) {
  return a && Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6;
}

function nextFrame(owner: Window, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const frame = owner.requestAnimationFrame(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    });
    const stop = () => {
      owner.cancelAnimationFrame(frame);
      resolve();
    };
    signal.addEventListener('abort', stop, { once: true });
  });
}

export function createMultiChartFocusViewport() {
  let saved = new WeakMap<IChartApi, ViewportSnapshot>();
  const pending = new Map<IChartApi, PendingRestore>();

  function stopPending() {
    for (const { controller } of pending.values()) controller.abort();
    pending.clear();
  }

  function cancel(chart?: IChartApi) {
    if (chart) {
      pending.get(chart)?.controller.abort();
      pending.delete(chart);
      saved.delete(chart);
    } else {
      stopPending();
      saved = new WeakMap();
    }
  }

  async function restore(view: MultiChartFocusViewportView, snapshot: ViewportSnapshot) {
    const { chart } = view;
    const element = chart.chartElement();
    const target = element.parentElement ?? element;
    const owner = element.ownerDocument.defaultView;
    if (!owner || !visible(target)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const attempt = { snapshot, controller };
    pending.set(chart, attempt);

    const userIntent = () => cancel(chart);
    const listeners = { signal, capture: true, passive: true };
    target.addEventListener('wheel', userIntent, listeners);
    target.addEventListener('pointerdown', userIntent, listeners);
    target.addEventListener('pointermove', (event) => { if (event.buttons) userIntent(); }, listeners);
    target.addEventListener('keydown', userIntent, listeners);

    try {
      // Let autoSize consume the new shell dimensions before restoring logical bars.
      await nextFrame(owner, signal);
      await nextFrame(owner, signal);
      if (signal.aborted || !visible(element)) return;
      const scale = chart.timeScale();
      const range = resolveRange(view, snapshot);
      if (!range || sameRange(scale.getVisibleLogicalRange(), range)) return;
      scale.setVisibleLogicalRange(range);
      await nextFrame(owner, signal);
      await nextFrame(owner, signal);
      if (signal.aborted || !visible(element)) return;
      const shifted = resolveRange(view, snapshot);
      if (shifted && !sameRange(range, shifted)) {
        scale.setVisibleLogicalRange(shifted);
        await nextFrame(owner, signal);
      }
    } finally {
      if (pending.get(chart) === attempt) pending.delete(chart);
      controller.abort();
    }
  }

  return {
    async transition(views: readonly MultiChartFocusViewportView[], change: () => void) {
      for (const view of views) {
        const { chart } = view;
        if (!visible(chart.chartElement())) continue;
        const identity = datasetIdentity(view.readDataset());
        const prior = pending.get(chart)?.snapshot;
        const snapshot = identity && (prior?.identity === identity ? prior : capture(view, identity));
        if (snapshot) saved.set(chart, snapshot);
        else saved.delete(chart);
      }
      stopPending();
      change();
      await Promise.all(views.map((view) => {
        const snapshot = saved.get(view.chart);
        return snapshot ? restore(view, snapshot) : undefined;
      }));
    },
    cancel,
  };
}
