import type { Candle, Dataset } from './data';
import { deferredView } from './lazy-workbench';
import { marketPeriodSeconds, marketPeriodTimeframe } from './market-periods';
import type { PineScreenerScript } from './pine-screener-model';
import { runPine } from './pine-worker-client';
import type { ScreenerScanProgress } from './stock-screener';
import type { ScreenerPage } from './stock-screener-model';
import type { createWatchlist } from './watchlist';
import type { WorkbenchHost } from './workbench-host';

interface ScreenerPorts {
  bridge: WorkbenchHost;
  screenerLauncher: HTMLButtonElement;
  pineScreenerLauncher: HTMLButtonElement;
  watchlist: Pick<ReturnType<typeof createWatchlist>, 'screenerScopes' | 'screenerFlagButton' | 'openChart' |
    'addToWatchlist' | 'inWatchlist' | 'pineScreenerScopes'>;
  pineScreenerScripts(): PineScreenerScript[];
  moduleLoadFailed(): void;
}

// UI and Agent actions share the same lazy instance. A read-only request must
// not load a scanner, change its inputs, or start a scan.
export function connectScreeners({ bridge, screenerLauncher, pineScreenerLauncher, watchlist,
  pineScreenerScripts, moduleLoadFailed }: ScreenerPorts) {
  screenerLauncher.hidden = false;
  const stockView = deferredView(async () => {
    const { createStockScreener } = await import('./stock-screener');
    const stockScreener = createStockScreener(screenerLauncher, {
      async search(request, signal, onProgress) {
        if (!request.symbols) return bridge.core.invoke<ScreenerPage>('screen_market_stocks', { request });
        const requestId = crypto.randomUUID();
        const unlisten = await bridge.event.listen<ScreenerScanProgress & { requestId: string }>('stock-screener-scan-progress', ({ payload }) => {
          if (payload?.requestId === requestId) onProgress(payload);
        }).catch(() => undefined);
        const cancel = () => { void bridge.core.invoke('cancel_market_screen_request', { requestId }).catch(() => undefined); };
        try {
          if (signal.aborted) throw new DOMException('Screening cancelled', 'AbortError');
          signal.addEventListener('abort', cancel, { once: true });
          return await bridge.core.invoke<ScreenerPage>('screen_market_stocks', { request: { ...request, requestId } });
        } finally {
          signal.removeEventListener('abort', cancel);
          unlisten?.();
        }
      },
      scopes: watchlist.screenerScopes,
      flagButton: watchlist.screenerFlagButton,
      openChart: watchlist.openChart,
      addToWatchlist: watchlist.addToWatchlist,
      inWatchlist: watchlist.inWatchlist,
    });
    screenerLauncher.onclick = null; // The mounted view owns subsequent clicks.
    return stockScreener;
  }, moduleLoadFailed);
  screenerLauncher.onclick = () => stockView.use(view => view.open());
  const pineView = deferredView(async () => {
    const [{ createPineScreenerScanner }, { createPineScreenerView }] = await Promise.all([
      import('./pine-screener-model'), import('./pine-screener-view'),
    ]);
    const scan = createPineScreenerScanner({
      async load(symbol, period, refresh, signal) {
        signal.throwIfAborted();
        const sample = await bridge.core.invoke<{ candles: Candle[]; source: 'cache' | 'longbridge'; warning?: string }>(
          'read_pine_screener_sample', { symbol, period, refresh },
        );
        signal.throwIfAborted();
        const dataset: Dataset = { name: symbol, candles: sample.candles, hasVolume: true,
          interval: marketPeriodSeconds(period), pineTimeframe: marketPeriodTimeframe(period), marketTradeSessions: 'intraday' };
        return { dataset, source: sample.source, warning: sample.warning };
      },
      calculate(dataset, script, signal) {
        return runPine(dataset, script.source, script.inputs, signal, { confirmedBars: true });
      },
    });
    return createPineScreenerView(pineScreenerLauncher, { scopes: watchlist.pineScreenerScopes, scripts: pineScreenerScripts,
      scan, openChart: watchlist.openChart });
  }, moduleLoadFailed);
  pineScreenerLauncher.onclick = () => pineView.use(view => {
    if (!pineScreenerLauncher.disabled) view.open(pineScreenerLauncher);
  });
  pineScreenerLauncher.hidden = false;

  return {
    ready: (kind: 'stock' | 'pine') => kind === 'stock' ? stockView.ready() : pineView.ready(),
    stock: () => stockView.current()?.researchResult(),
    pine: () => pineView.current()?.researchResult(),
  };
}
