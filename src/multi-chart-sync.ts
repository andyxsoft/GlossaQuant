import type { IChartApi, ISeriesApi, MouseEventParams, Time } from 'lightweight-charts';
import type { Candle, Dataset } from './data';
import { chartTimeValue, exchangeClock } from './exchange-time';

interface SyncOptions { crosshair: boolean; range: boolean }
interface Times { from: number; to: number }

interface SyncView {
  chart: IChartApi;
  priceSeries: ISeriesApi<'Candlestick'>;
  paneLegends?: { setTime(time?: Time): void };
  anchorMarketCursor?: (bar: Candle) => void;
  onCursor?: (bar?: Candle) => void;
  isDrawingInteraction?: () => boolean;
}

const day = 86_400;
const gestureQuietMs = 450;
const gestureLimitMs = 3200;

function timeValue(time: Time | undefined): number | undefined {
  if (typeof time === 'number') return Number.isFinite(time) ? time : undefined;
  if (time === undefined) return;
  const date = typeof time === 'string' ? time : `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
  const timestamp = Date.parse(`${date}T00:00:00Z`) / 1000;
  if (Number.isFinite(timestamp)) return timestamp;
}

function numericRange(range: { from: Time; to: Time } | null): Times | undefined {
  if (!range) return;
  const from = timeValue(range.from);
  const to = timeValue(range.to);
  if (from !== undefined && to !== undefined && from <= to) return { from, to };
}

function lowerBound(size: number, keyAt: (index: number) => number, value: number): number {
  let low = 0;
  let high = size;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (keyAt(middle) < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function dateKey(dataset: Dataset, time: number): number {
  if (dataset.interval >= day) return Math.floor(time / day) * day;
  const date = chartTimeValue(time, exchangeClock(dataset)).slice(0, 10);
  return Date.parse(`${date}T00:00:00Z`) / 1000;
}

function periodEnd(dataset: Dataset, start: number, calendar: boolean): number {
  if (!calendar) return start + dataset.interval;
  if (dataset.interval < day) return start + day;
  const monthly = /^(\d+)?M$/.exec(dataset.pineTimeframe ?? '');
  if (!monthly) return start + dataset.interval;
  const date = new Date(start * 1000);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + Number(monthly[1] ?? 1), 1) / 1000;
}

function keyAt(dataset: Dataset, calendar: boolean) {
  return (index: number) => {
    const time = dataset.candles[index].time;
    return calendar ? dateKey(dataset, time) : time;
  };
}

function containingIndex(dataset: Dataset, keys: (index: number) => number, time: number, calendar: boolean) {
  const index = lowerBound(dataset.candles.length, keys, time + 1) - 1;
  if (index < 0) return;
  const start = keys(index);
  if (time < periodEnd(dataset, start, calendar)) return index;
}

function confirmedBar(dataset: Dataset, time: number) {
  const index = lowerBound(dataset.candles.length, keyAt(dataset, false), time);
  const bar = dataset.candles[index];
  return bar?.time === time ? bar : undefined;
}

export function findSyncedBar(source: Dataset, time: number, target: Dataset): Candle | undefined {
  if (!Number.isFinite(time) || !confirmedBar(source, time) || !target.candles.length) return;
  const calendar = source.interval >= day || target.interval >= day;
  const wanted = calendar ? dateKey(source, time) : time;
  const keys = keyAt(target, calendar);
  if (!Number.isFinite(wanted)) return;

  // A calendar bar labels a trading period, not an instant at UTC midnight.
  // Prefer a containing target period, otherwise the first confirmed bar inside it.
  if (calendar && source.interval >= day) {
    if (target.interval >= day) {
      const containing = containingIndex(target, keys, wanted, true);
      if (containing !== undefined) return target.candles[containing];
    }
    const start = lowerBound(target.candles.length, keys, wanted);
    if (start < target.candles.length && keys(start) < periodEnd(source, wanted, true)) return target.candles[start];
    return;
  }
  const index = containingIndex(target, keys, wanted, calendar);
  return index === undefined ? undefined : target.candles[index];
}

export function findSyncedRange(source: Dataset, range: Times, target: Dataset): Times | undefined {
  if (![range.from, range.to].every(Number.isFinite) || range.from > range.to || !target.candles.length) return;
  const sourceKeys = keyAt(source, false);
  const sourceStart = lowerBound(source.candles.length, sourceKeys, range.from);
  const sourceEnd = lowerBound(source.candles.length, sourceKeys, range.to + 1) - 1;
  if (sourceStart > sourceEnd) return;
  const calendar = source.interval >= day || target.interval >= day;
  const domain = keyAt(source, calendar);
  const from = domain(sourceStart);
  const to = calendar ? periodEnd(source, domain(sourceEnd), true) : domain(sourceEnd) + 1;
  const targetKeys = keyAt(target, calendar);
  const first = containingIndex(target, targetKeys, from, calendar);
  // In a date-domain lookup many intraday bars share one key. Start at the first one.
  const lower = first !== undefined && targetKeys(first) < from ? first : lowerBound(target.candles.length, targetKeys, from);
  const upper = lowerBound(target.candles.length, targetKeys, to) - 1;
  if (lower > upper) return;
  return { from: target.candles[lower].time, to: target.candles[upper].time };
}

interface Peer {
  view: SyncView;
  readDataset(): Dataset | undefined;
  pointers: Set<number>;
  linked: boolean;
  echo?: { range: Times; until: number };
  dispose(): void;
}

function datasetKey(data: Dataset): string {
  return JSON.stringify([data.name, data.interval, data.pineTimeframe, data.marketTradeSessions,
    data.priceBasis, data.priceBasisSnapshot, data.candles[0]?.time]);
}

function sameRange(first: Times, other?: Times) {
  return first.from === other?.from && first.to === other.to;
}

export function createMultiChartSync() {
  const peers = new Map<IChartApi, Peer>();
  let options: SyncOptions = { crosshair: false, range: false };
  let cursorOwner: Peer | undefined;
  let gesture: { peer: Peer; dataset: string; quietUntil: number; deadline: number } | undefined;
  let queued: { peer: Peer; dataset: string } | undefined;
  let animation: number | undefined;
  let projectingRange = false;

  function clearCursor(peer: Peer) {
    if (!peer.linked) return;
    peer.linked = false;
    peer.view.chart.clearCrosshairPosition();
    peer.view.paneLegends?.setTime();
    peer.view.onCursor?.();
  }

  function clearFollowers() {
    for (const peer of peers.values()) clearCursor(peer);
  }

  function showCursor(peer: Peer, bar?: Candle) {
    const scale = peer.view.chart.timeScale();
    const visible = numericRange(scale.getVisibleRange());
    if (!bar || !Number.isFinite(bar.close) || !visible || bar.time < visible.from || bar.time > visible.to
      || scale.timeToCoordinate(bar.time) === null) {
      clearCursor(peer);
      return;
    }
    // The bar belongs to the follower, even when its instrument or price scale differs.
    if (peer.view.anchorMarketCursor) peer.view.anchorMarketCursor(bar);
    else peer.view.chart.setCrosshairPosition(bar.close, bar.time, peer.view.priceSeries);
    peer.linked = true;
    peer.view.paneLegends?.setTime(bar.time);
    peer.view.onCursor?.(bar);
  }

  function moveCursor(peer: Peer, event: MouseEventParams<Time>) {
    if (!options.crosshair || !event.sourceEvent) return;
    if (peer.view.isDrawingInteraction?.()) {
      cursorOwner = undefined;
      clearFollowers();
      return;
    }
    // A real interaction takes over the peer's own crosshair and legend.
    peer.linked = false;
    cursorOwner = peer;
    const source = peer.readDataset();
    const value = timeValue(event.time);
    if (!source || value === undefined) { clearFollowers(); return; }
    for (const other of peers.values()) {
      if (other === peer) continue;
      const target = other.view.isDrawingInteraction?.() ? undefined : other.readDataset();
      showCursor(other, target ? findSyncedBar(source, value, target) : undefined);
    }
  }

  function claimRange(peer: Peer) {
    if (!options.range || peer.view.isDrawingInteraction?.()) return;
    const data = peer.readDataset();
    if (!data?.candles.length) return;
    const now = performance.now();
    gesture = { peer, dataset: datasetKey(data), quietUntil: now + gestureQuietMs, deadline: now + gestureLimitMs };
  }

  function applyRange() {
    animation = undefined;
    const pending = queued;
    queued = undefined;
    if (!pending || !options.range || gesture?.peer !== pending.peer || !peers.has(pending.peer.view.chart)
      || pending.peer.view.isDrawingInteraction?.()) return;
    const source = pending.peer.readDataset();
    const range = numericRange(pending.peer.view.chart.timeScale().getVisibleRange());
    if (!source || datasetKey(source) !== pending.dataset || !range) return;
    projectingRange = true;
    try {
      for (const target of peers.values()) {
        if (target === pending.peer || target.view.isDrawingInteraction?.()) continue;
        const data = target.readDataset();
        const mapped = data && findSyncedRange(source, range, data);
        const scale = target.view.chart.timeScale();
        if (!mapped || sameRange(mapped, numericRange(scale.getVisibleRange()))
          || scale.timeToIndex(mapped.from as Candle['time']) === null || scale.timeToIndex(mapped.to as Candle['time']) === null) continue;
        target.echo = { range: mapped, until: performance.now() + gestureQuietMs };
        clearCursor(target);
        scale.setVisibleRange({ from: mapped.from as Candle['time'], to: mapped.to as Candle['time'] });
      }
    } finally {
      projectingRange = false;
    }
  }

  function queueRange(peer: Peer, dataset: string) {
    queued = { peer, dataset };
    if (animation === undefined) animation = requestAnimationFrame(applyRange);
  }

  function rangeChanged(peer: Peer, visible: { from: Time; to: Time } | null) {
    if (!options.range || peer.view.isDrawingInteraction?.()) return;
    const now = performance.now();
    const numeric = numericRange(visible);
    if (peer.echo) {
      const echo = now <= peer.echo.until && sameRange(peer.echo.range, numeric);
      if (echo || now > peer.echo.until) peer.echo = undefined;
      if (echo) return;
    }
    if (!numeric || projectingRange || gesture?.peer !== peer
      || (!peer.pointers.size && (now > gesture.quietUntil || now > gesture.deadline))) return;
    gesture.quietUntil = Math.min(now + gestureQuietMs, gesture.deadline);
    queueRange(peer, gesture.dataset);
  }

  function register(view: SyncView, readDataset: () => Dataset | undefined) {
    peers.get(view.chart)?.dispose();
    const element = view.chart.chartElement();
    const controller = new AbortController();
    const listeners = { signal: controller.signal, capture: true, passive: true };
    const peer: Peer = {
      view, readDataset, pointers: new Set(), linked: false,
      dispose() {
        if (peers.get(view.chart) !== peer) return;
        controller.abort();
        view.chart.unsubscribeCrosshairMove(cursor);
        view.chart.timeScale().unsubscribeVisibleTimeRangeChange(range);
        clearCursor(peer);
        peers.delete(view.chart);
        if (cursorOwner === peer) { cursorOwner = undefined; clearFollowers(); }
        if (gesture?.peer === peer) gesture = undefined;
      },
    };
    const cursor = (event: MouseEventParams<Time>) => moveCursor(peer, event);
    const range = (visible: { from: Time; to: Time } | null) => rangeChanged(peer, visible);
    peers.set(view.chart, peer);
    view.chart.subscribeCrosshairMove(cursor);
    view.chart.timeScale().subscribeVisibleTimeRangeChange(range);

    element.addEventListener('wheel', (event) => {
      if (event.deltaX || event.deltaY) claimRange(peer);
    }, listeners);
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (peer.view.isDrawingInteraction?.()) {
        if (gesture?.peer === peer) gesture = undefined;
        if (queued?.peer === peer) queued = undefined;
        return;
      }
      peer.pointers.add(event.pointerId);
      claimRange(peer);
    }, listeners);
    const window = element.ownerDocument.defaultView;
    window?.addEventListener('pointermove', (event) => {
      if (peer.pointers.has(event.pointerId)) claimRange(peer);
    }, listeners);
    const release = (event: PointerEvent) => {
      if (peer.pointers.delete(event.pointerId) && gesture?.peer === peer) claimRange(peer);
    };
    window?.addEventListener('pointerup', release, listeners);
    window?.addEventListener('pointercancel', release, listeners);
    window?.addEventListener('blur', () => peer.pointers.clear(), listeners);
    element.addEventListener('pointerleave', () => {
      if (cursorOwner === peer) { cursorOwner = undefined; clearFollowers(); }
    }, { signal: controller.signal, passive: true });
    return peer.dispose;
  }

  return {
    register,
    setOptions(next: SyncOptions) {
      options = next;
      if (!options.crosshair) { cursorOwner = undefined; clearFollowers(); }
      if (!options.range) {
        gesture = queued = undefined;
        if (animation !== undefined) cancelAnimationFrame(animation);
        animation = undefined;
      }
    },
    syncRangeFrom(chart: IChartApi) {
      const peer = peers.get(chart);
      if (!peer) return;
      claimRange(peer);
      if (options.range && gesture?.peer === peer) queueRange(peer, gesture.dataset);
    },
  };
}
