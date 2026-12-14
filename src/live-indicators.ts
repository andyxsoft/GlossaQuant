import type { Candle, Dataset } from './data';
import { prepareLivePlot } from './live-plot';
import { type PineResult } from './pine';
import { runChartPreview, runChartScripts, runPine } from './pine-worker-client';

export interface LivePreview {
  preview?: boolean;
  // A recognized line needs only a new final point. Keep its full plot immutable.
  livePoint?: { name: string; time: number; value: number };
}

interface Layer extends LivePreview {
  source?: string;
  result: PineResult;
}

// Per-chart, display-only. No provisional result goes into the script result
// map used by settings, research, strategy fills, replay or alerts.
export function createLiveIndicators<T extends Layer>(draw: (layers: T[]) => void, run = runPine) {
  let base: Dataset | undefined;
  let layers: T[] = [];
  let tasks: ReturnType<typeof prepare>[] = [];
  let current: Candle | undefined;
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown: T[] | undefined;

  function prepare(layer: T, index: number) {
    const inputs = Object.fromEntries((layer.result.inputs ?? []).map(input => [input.id, input.value]));
    const tail = base && !Object.keys(inputs).length && layer.source
      ? prepareLivePlot(base.candles, layer.source) : undefined;
    const plot = tail && layer.result.plots[tail.name];
    const aligned = plot && base && plot.data.at(-1)?.time === base.candles.at(-1)!.time * 1000;
    return { layer, index, inputs, tail: aligned ? tail : undefined };
  }

  function invalidate(restore = false) {
    controller?.abort();
    controller = undefined;
    clearTimeout(timer);
    timer = undefined;
    current = undefined;
    if (shown && restore) draw(layers);
    shown = undefined;
  }

  function reset() {
    invalidate();
    base = undefined;
    tasks = [];
    layers = [];
  }

  function bind(confirmed: Dataset | undefined, scripts: T[]) {
    const pending = base === confirmed ? current : undefined;
    reset();
    if (!confirmed?.candles.length || confirmed.demo || confirmed.stockData || confirmed.source || confirmed.priceBasis) return;
    base = confirmed;
    layers = scripts;
    tasks = layers.flatMap((layer, index) => layer.source && !layer.result.strategy
      ? [prepare(layer, index)] : []);
    if (pending) update(confirmed, pending);
  }

  function paint(changes: Map<number, T>) {
    if (!changes.size) return;
    const next = (shown ?? layers).slice();
    for (const [index, output] of changes) next[index] = output;
    changes.clear();
    shown = next;
    draw(next);
  }

  function schedule() {
    if (timer !== undefined || !current || !tasks.length) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!current || !base) return;
      const candle = current;
      const changes = new Map<number, T>();
      const pending = tasks.filter(({ layer, index, tail }) => {
        if (!tail) return true;
        const value = tail.value(candle.close);
        if (!Number.isFinite(value)) return true;
        changes.set(index, { ...layer, preview: true, livePoint: { name: tail.name, time: candle.time, value } });
        return false;
      });
      // A slow generic script must not freeze simple lines on the same chart.
      paint(changes);
      if (controller || !pending.length) return;
      const frame = controller = new AbortController();
      const sample = { ...base, candles: [...base.candles, candle] };
      void calculate(sample, pending, frame.signal).finally(() => {
        if (controller !== frame) return;
        controller = undefined;
        if (current !== candle) schedule();
      });
    }, 16);
  }

  async function calculate(sample: Dataset, pending: typeof tasks, signal: AbortSignal) {
    // Merge completed worker layers into the latest display so they cannot
    // replace a newer simple line. Retain at most one pending tick per chart.
    const changes = new Map<number, T>();
    let redraw: ReturnType<typeof setTimeout> | undefined;
    try {
      await runChartScripts(pending, signal, async ({ layer, index, inputs }) => {
        try {
          const result = await runChartPreview(signal, () =>
            run(sample, layer.source!, inputs, signal, { preview: true, reuseWorker: true }));
          if (signal.aborted || result.strategy) return;
          changes.set(index, { ...layer, preview: true, result });
        } catch {
          if (signal.aborted) return;
          changes.set(index, layer);
        }
        redraw ??= setTimeout(() => {
          redraw = undefined;
          if (!signal.aborted) paint(changes);
        }, 32);
      });
    } finally {
      clearTimeout(redraw);
    }
    if (!signal.aborted) paint(changes);
  }

  function update(confirmed?: Dataset, candle?: Candle) {
    if (!confirmed || !candle || confirmed !== base || candle.time <= confirmed.candles.at(-1)!.time) {
      invalidate(true);
      return;
    }
    if (current && current.time !== candle.time) invalidate(true);
    current = candle;
    schedule();
  }

  return { bind, update, reset };
}
