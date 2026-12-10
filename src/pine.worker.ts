import { executePine, inspectPineStrategy } from './pine-engine';
import type { PineWorkerRequest } from './pine';

self.onmessage = async ({ data }: MessageEvent<PineWorkerRequest>) => {
  try {
    const result = data.kind === 'inspect' ? inspectPineStrategy(data.source) : await executePine(data.request);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: (error instanceof Error ? error.message : String(error)).slice(0, 520) });
  }
};
