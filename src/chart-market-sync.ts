import { sameCandles } from './data';
import type { MarketSnapshot } from './market-feed';

// Cache, newly committed history and the final live response can arrive
// while the previous chart is still calculating. Only one render may own
// the workspace, and a slow intermediate read must never delay the final one.
export async function syncChartFrames(
  signal: AbortSignal,
  saved: MarketSnapshot | undefined,
  sync: (ready: (snapshot?: MarketSnapshot) => void) => Promise<MarketSnapshot>,
  readHistory: () => Promise<MarketSnapshot>,
  preview: (snapshot: MarketSnapshot, signal: AbortSignal) => Promise<void>,
) {
  let settled = false;
  let latest: MarketSnapshot | undefined;
  let pending: AbortController | undefined;
  let rendering = Promise.resolve();
  let retry = false;

  function show(snapshot: MarketSnapshot) {
    if (settled || signal.aborted || !snapshot.candles.length || (latest && sameCandles(latest.candles, snapshot.candles))) return;
    latest = snapshot;
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const frame = AbortSignal.any([signal, controller.signal]);
    rendering = rendering.then(async () => {
      if (frame.aborted) return;
      try {
        await preview(snapshot, frame);
      } catch {
        // The authoritative response can retry a failed preview.
        retry = true;
      } finally {
        if (pending === controller) pending = undefined;
      }
    });
  }

  if (saved) show(saved);
  let result: MarketSnapshot | undefined;
  try {
    result = await sync(snapshot => {
      if (settled || signal.aborted) return;
      if (snapshot) show(snapshot);
      else void readHistory().then(show, () => { /* The final response still carries the bars. */ });
    });
  } finally {
    settled = true;
    if (pending && latest && result && !sameCandles(latest.candles, result.candles)) {
      pending.abort();
      retry = true;
    }
    await rendering;
  }
  return { result, retry };
}
