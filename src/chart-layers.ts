import { runChartScripts } from './pine-worker-client';

const slowSources = new Set<string>();

export function expensivePreview(source: string) {
  return /\brequest\s*\.\s*security\s*\(/.test(source) || slowSources.has(source);
}

export function recordPreviewTime(source: string, duration: number) {
  if (duration < 140 || slowSources.has(source)) return;
  if (slowSources.size >= 16) slowSources.delete(slowSources.values().next().value!);
  slowSources.add(source);
}

// Coalesce shared legend and layout updates. The caller does the final
// paint, including sidebar, report and control updates.
export async function runChartLayers<T extends { source: string }>(
  scripts: readonly T[], signal: AbortSignal, calculate: (script: T, signal: AbortSignal) => Promise<void>,
  draw: () => void,
) {
  const queue = [...scripts].sort((a, b) => Number(expensivePreview(a.source)) - Number(expensivePreview(b.source)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let remaining = queue.length;
  let delay = 32;
  const firstFrame = performance.now() + 16;
  try {
    await runChartScripts(queue, signal, async (script, frame) => {
      const wait = firstFrame - performance.now();
      if (wait > 0 && expensivePreview(script.source)) {
        await new Promise(resolve => setTimeout(resolve, wait));
        if (frame.aborted) return;
      }
      await calculate(script, frame);
      remaining--;
      if (!remaining || frame.aborted || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        delay = 160;
        if (remaining && !signal.aborted) draw();
      }, delay);
    });
  } finally {
    clearTimeout(timer);
  }
}
