import type { Dataset } from './data';
import type { PineInputValue, PineRequest, PineResult, PineStrategyInspection, PineWorkerRequest } from './pine';

// Browser-only worker scheduling. Shared Pine types and constants live in pine.ts.
export function runPine(dataset: Dataset, source: string, inputs?: Record<string, PineInputValue>, signal?: AbortSignal,
  options?: Pick<PineRequest, 'confirmedBars' | 'preview'> & { reuseWorker?: boolean }): Promise<PineResult> {
  return requestPineWorker({ kind: 'run', request: { dataset, source, inputs, confirmedBars: options?.confirmedBars, preview: options?.preview } }, signal, options?.reuseWorker);
}

export function inspectPineStrategy(source: string, signal?: AbortSignal): Promise<PineStrategyInspection> {
  return requestPineWorker({ kind: 'inspect', source }, signal);
}

const chartWorkerLimit = 3;
const idleChartWorkers = new Map<Worker, number>();

function chartConcurrency() {
  return Math.min(chartWorkerLimit, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1));
}

// The same page can host four charts. Bound speculative work across them,
// leaving confirmed calculations independent of queued previews.
let previews = 0;
const waitingPreviews = new Set<() => void>();

export async function runChartPreview<T>(signal: AbortSignal, calculate: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  if (previews < chartConcurrency()) previews++;
  else await new Promise<void>((resolve, reject) => {
    const start = () => {
      signal.removeEventListener('abort', cancel);
      waitingPreviews.delete(start);
      resolve();
    };
    const cancel = () => {
      waitingPreviews.delete(start);
      reject(signal.reason);
    };
    waitingPreviews.add(start);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    signal.throwIfAborted();
    return await calculate();
  } finally {
    const next = waitingPreviews.values().next().value;
    if (next) next();
    else previews--;
  }
}

export async function runChartScripts<T>(
  scripts: readonly T[], signal: AbortSignal, calculate: (script: T, signal: AbortSignal) => Promise<void>,
) {
  let next = 0;
  const count = Math.min(scripts.length, chartConcurrency());
  await Promise.all(Array.from({ length: count }, async () => {
    while (!signal.aborted && next < scripts.length) await calculate(scripts[next++], signal);
  }));
}

function takeChartWorker() {
  const worker = idleChartWorkers.keys().next().value;
  if (!worker) return;
  window.clearTimeout(idleChartWorkers.get(worker));
  idleChartWorkers.delete(worker);
  return worker;
}

function keepChartWorker(worker: Worker) {
  if (idleChartWorkers.size >= chartWorkerLimit) takeChartWorker()?.terminate();
  const timer = window.setTimeout(() => {
    idleChartWorkers.delete(worker);
    worker.terminate();
  }, 30_000);
  idleChartWorkers.set(worker, timer);
}

function requestPineWorker<Result>(request: PineWorkerRequest, signal?: AbortSignal, reusable = false): Promise<Result> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = (reusable ? takeChartWorker() : undefined)
      ?? new Worker(new URL('./pine.worker.ts', import.meta.url), { type: 'module' });
    const timer = window.setTimeout(() => {
      finish();
      reject(new Error('脚本运行超时，请缩短数据范围或简化脚本'));
    }, 8_000);

    function finish(reuse = false) {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (reusable && reuse) keepChartWorker(worker);
      else worker.terminate();
    }

    function abort() {
      finish();
      reject(signal?.reason);
    }

    signal?.addEventListener('abort', abort, { once: true });

    worker.onmessage = ({ data }: MessageEvent<{ result: Result } | { error: string }>) => {
      if ('error' in data) {
        finish();
        reject(new Error(data.error));
      } else {
        finish(true);
        resolve(data.result);
      }
    };
    worker.onerror = () => {
      finish();
      reject(new Error('本地 Pine 运行器启动失败'));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('本地 Pine 运行器无法返回结果'));
    };
    try { worker.postMessage(request); }
    catch (error) {
      finish();
      reject(error);
    }
  });
}
