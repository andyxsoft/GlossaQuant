import { browserScreen } from './browser-screen';
import { marketDataSourceState, requireMarketData, type MarketDataSource } from './market-data-gateway';
import { workspaceStorage } from './workspace-storage';
import { aggregateMarketPeriod } from './aggregate-market-period';
import { retainEarlierHistory } from './chart-history';
import { syncChartFrames } from './chart-market-sync';
import { preloadCandidates } from './chart-preload';
import { sameCandles, type Candle, type Dataset } from './data';
import { getLocale, onLocaleChange, t } from './i18n';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { authorizeMarket, cachedMarket, demoPeriodGroups, isCustomMarketPeriod, lastMarketSelection, listenMarket,
  listenMarketCache, listenMarketReconnect, marketError, monitorMarketNetwork, marketPeriodGroups,
  marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, marketSelection, normalizeMarketPeriod,
  rememberMarket, sameMarketSelection, sourceMarketSelection, stopMarket, supportsFullMarketSession, syncMarket,
  type MarketPeriod, type MarketSelection, type MarketSnapshot, type MarketUpdate } from './market-feed';
import { createPeriodCatalog, createPeriodSelector } from './period-selector';
import { lastRegularSessionPreference, regularSessionKey, takeStartupMarket } from './market-selection';

const marketSetupKey = 'local-indicator-workbench.market-setup-seen.v1';

export function createLiveWorkspace(
  readDataset: () => Dataset,
  showDataset: (dataset: Dataset, fit: boolean, signal: AbortSignal) => Promise<void>,
  applyUpdate: (update: MarketUpdate) => void,
  applyFrame: (signal: AbortSignal, work: () => Promise<void>) => Promise<void>,
  canLoad: () => boolean,
  onSelection: (selection?: MarketSelection, preserveIntervalPosition?: boolean, provider?: MarketDataSource) => boolean,
  onSync: (selectionChanged: boolean, signal: AbortSignal) => void | Promise<void>,
  onIntent: () => void,
  onDemoPeriod: (period: MarketPeriod) => void,
  precompute: (dataset: Dataset, signal: AbortSignal) => Promise<void>,
) {
  const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const sessionOption = find('market-session-option');
  const extendedSessions = find<HTMLInputElement>('market-extended-sessions');
  const status = find('market-state');
  status.dataset.i18nIgnore = '';
  const trouble = find('data-error');
  const connectionStatus = find('market-connection-status');
  const setupNotice = find('market-setup-notice');
  const accountDialog = find<HTMLDialogElement>('longbridge-account-dialog');
  const accountForm = find<HTMLFormElement>('longbridge-account-form');
  const existingAccount = find<HTMLInputElement>('longbridge-account-existing');
  const newAccount = find<HTMLInputElement>('longbridge-account-new');
  const signupOffer = find('longbridge-signup-offer');
  const continueAccount = find<HTMLButtonElement>('continue-longbridge-account');
  const auth = find<HTMLDialogElement>('market-auth-dialog');
  const authorize = find<HTMLButtonElement>('authorize-market');
  const refresh = find<HTMLButtonElement>('refresh-market');
  const authForm = find<HTMLFormElement>('market-auth-form');
  const clientId = find<HTMLInputElement>('market-client-id');
  const clientIdLabel = find('market-client-id-label');
  const authStatus = find('market-auth-status');
  const submitAuth = find<HTMLButtonElement>('submit-market-auth');
  let regularOnly = lastRegularSessionPreference();
  let requested = lastMarketSelection();
  let active: MarketSelection | undefined;
  let lastSync: number | undefined;
  let source: MarketSelection | undefined;
  let aggregation: ReturnType<typeof aggregateMarketPeriod> | undefined;
  let pending: MarketSelection | undefined;
  let pendingSource: MarketDataSource = 'longbridge';
  let synchronizing = false;
  let subscribed = false;
  let recoveryTimer: number | undefined;
  let periodEnabled = true;
  let periodContext = '';
  let setupSeen = false;
  let statusMessage: (() => string) | undefined;
  try { setupSeen = workspaceStorage.getItem(marketSetupKey) === 'true'; }
  catch { /* Track the welcome prompt for the current session. */ }
  const updates = new Map<number, MarketUpdate>();
  let chartLoad: AbortController | undefined;
  let preloading: AbortController | undefined;
  const recent: MarketSelection[] = [];
  const hotSnapshots = new Map<string, { snapshot: MarketSnapshot; expires: number }>();
  const snapshotKey = (selection: MarketSelection, provider: MarketDataSource) =>
    [provider, selection.symbol, selection.period, selection.tradeSessions ?? 'intraday'].join(':');
  const snapshotLifetime = 20_000;
  const initial = takeStartupMarket();
  if (initial) rememberSnapshot(snapshotKey(initial.selection, 'longbridge'), initial.snapshot);

  function rememberSnapshot(key: string, snapshot: MarketSnapshot) {
    if (!snapshot.candles.length) return;
    hotSnapshots.delete(key);
    hotSnapshots.set(key, { snapshot, expires: performance.now() + snapshotLifetime });
    if (hotSnapshots.size > 12) hotSnapshots.delete(hotSnapshots.keys().next().value!);
  }

  function hotSnapshot(key: string) {
    const entry = hotSnapshots.get(key);
    if (!entry) return;
    if (entry.expires >= performance.now()) return entry.snapshot;
    hotSnapshots.delete(key);
  }

  function prewarm(selection: MarketSelection, provider: MarketDataSource) {
    if (provider !== 'longbridge' || preloading) return;
    const { signal } = preloading = new AbortController();
    const candidates = preloadCandidates(selection, recent, selectionForPeriod);
    const idle = () => !signal.aborted && !document.hidden && active === selection && !pending
      && canLoad() && marketDataSourceState().source === provider;
    let preview: Dataset | undefined;
    let timer: number;
    async function next() {
      if (!idle()) return;
      const candidate = candidates.shift();
      if (!candidate) {
        if (preview && navigator.hardwareConcurrency >= 4) await precompute(preview, signal);
        return;
      }
      const key = snapshotKey(candidate, provider);
      if (!hotSnapshot(key)) {
        const snapshot = await cachedMarket(candidate, true).catch(() => undefined);
        if (!idle()) return;
        if (snapshot?.candles.length) {
          rememberSnapshot(key, snapshot);
          preview ??= {
            name: candidate.symbol, candles: snapshot.candles, hasVolume: true,
            interval: marketPeriodSeconds(candidate.period), pineTimeframe: marketPeriodTimeframe(candidate.period),
            marketTradeSessions: candidate.tradeSessions,
          };
        }
      }
      timer = window.setTimeout(next, 60);
    }
    timer = window.setTimeout(next, 500);
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  }

  function stopPreload() {
    preloading?.abort();
    preloading = undefined;
  }
  const periodCatalog = createPeriodCatalog(marketPeriodGroups, normalizeMarketPeriod);
  const demoPeriod = () => !pending && !active && readDataset().demo;
  const periods = createPeriodSelector(find('market-period'), {
    catalog: periodCatalog,
    groups: () => demoPeriod() ? demoPeriodGroups : marketPeriodGroups,
    allowCustom: () => !demoPeriod(),
    normalize: normalizeMarketPeriod,
    label: (period, short) => short && getLocale() === 'en' ? period : t(marketPeriodLabel(period, short)),
    keyboardHost: find('chart'),
    context: () => t('主图'),
    onSelect: (period) => demoPeriod() ? onDemoPeriod(period) : open(pending?.symbol ?? requested.symbol, period),
  });

  function refreshPeriodSelector() {
    const demo = demoPeriod();
    const period = demo ? (readDataset().interval === 300 ? '5m' : '1h') : (pending ?? active)?.period;
    const nextContext = `${Boolean(demo)}:${period ?? ''}:${periodEnabled}`;
    if (periodContext === nextContext) return;
    periodContext = nextContext;
    if (period) periods.setPeriod(period);
    periods.setEnabled(Boolean(period && periodEnabled));
    periods.refresh();
  }

  function showSessionOption(selection?: MarketSelection) {
    sessionOption.hidden = !desktop || !selection || !supportsFullMarketSession(selection);
    extendedSessions.checked = !regularOnly;
  }

  function paintStatus() {
    if (statusMessage) status.textContent = statusMessage();
  }

  function designate(message: string | (() => string), state = '') {
    statusMessage = typeof message === 'string' ? () => t(message) : message;
    paintStatus();
    status.dataset.state = state;
  }
  onLocaleChange(paintStatus);

  function error(text = '') {
    trouble.textContent = text;
    trouble.hidden = !text;
  }

  function showConnectionStatus(warning?: string, connected = false) {
    connectionStatus.textContent = warning ?? '长桥已连接';
    const needsAuthorization = warning?.startsWith('长桥尚未授权。');
    if (!setupSeen && (needsAuthorization || connected)) {
      setupSeen = true;
      setupNotice.hidden = !needsAuthorization;
      try { workspaceStorage.setItem(marketSetupKey, 'true'); }
      catch { /* Keep tracking the prompt for the current session. */ }
    }
    if (connected) setupNotice.hidden = true;
    if (warning) error(needsAuthorization && !setupNotice.hidden ? '' : warning);
  }

  function receive(update: MarketUpdate) {
    if (!active || !sameMarketSelection(update, source)) return;
    if (synchronizing) {
      const prior = updates.get(update.candle.time);
      if (!prior?.confirmed || update.confirmed) updates.set(update.candle.time, update);
      return;
    }
    if (update.confirmed) hotSnapshots.delete(snapshotKey(active, marketDataSourceState().source));
    if (aggregation) {
      for (const bar of aggregation.ingest(update.candle, update.confirmed)) applyUpdate({ ...active, ...bar, sequence: update.sequence });
    } else applyUpdate(update);
  }

  async function load(selection: MarketSelection, preserveIntervalPosition: boolean, provider: MarketDataSource, restoring = false, recovering = false) {
    stopPreload();
    if (provider === 'longbridge') {
      recent.unshift(selection);
      recent.length = Math.min(10, recent.length);
    }
    const controller = new AbortController();
    chartLoad?.abort();
    chartLoad = restoring ? undefined : controller;
    const { signal } = controller;
    const isCurrent = () => active === selection && !signal.aborted;
    const apply = (frame: () => Promise<void>, frameSignal = signal) => restoring ? frame() : applyFrame(frameSignal, frame);
    const switching = !sameMarketSelection(selection, active);
    if (switching) lastSync = undefined;
    active = requested = selection;
    source = sourceMarketSelection(selection);
    const aggregate = isCustomMarketPeriod(selection.period) ? aggregateMarketPeriod(selection.symbol, selection.period) : undefined;
    aggregation = aggregate;
    synchronizing = true;
    subscribed = false;
    refreshPeriodSelector();
    rememberMarket(selection);
    showSessionOption(selection);
    const resetDisplay = recovering ? false : onSelection(selection, preserveIntervalPosition, provider);
    error();
    updates.clear();
    designate('正在读取本地行情');
    const interval = marketPeriodSeconds(selection.period);
    const pineTimeframe = marketPeriodTimeframe(selection.period);
    const cadenceLabel = marketPeriodLabel(selection.period);
    const marketTradeSessions = selection.tradeSessions;
    let current: Candle | undefined;

    function publish(candles: Candle[], force = false, frameSignal = signal, recalculate = false) {
      return apply(async () => {
        if (!isCurrent() || frameSignal.aborted) return;
        const current = readDataset();
        const matching = current.name === selection.symbol && current.interval === interval && current.pineTimeframe === pineTimeframe
          && current.marketTradeSessions === marketTradeSessions && !current.demo && !current.source && !current.stockData && !current.priceBasis;
        if (matching) candles = retainEarlierHistory(current.candles, candles);
        if (force || recalculate || !matching || !sameCandles(current.candles, candles)) {
          await showDataset({ name: selection.symbol, candles, interval, hasVolume: true, pineTimeframe, cadenceLabel, marketTradeSessions },
            force || !matching || !current.candles.length, frameSignal);
        }
      }, frameSignal);
    }

    try {
      const key = snapshotKey(selection, provider);
      const memory = hotSnapshot(key);
      const localRead = memory ? undefined : cachedMarket(selection, Boolean(aggregate)).catch(() => undefined);
      if (!memory && switching) await publish([], resetDisplay);
      else if (!memory && resetDisplay) await publish(readDataset().candles, true);
      if (!isCurrent()) return;
      const saved = memory ?? await localRead;
      if (!isCurrent()) return;
      if (!saved?.candles.length) {
        if (saved?.source) aggregate?.seed(saved.source.candles, saved.source.current, saved.candles);
        designate('正在获取长桥行情');
      }
      const { result, retry } = await syncChartFrames(signal, saved,
        ready => syncMarket(selection, ready, saved),
        () => cachedMarket(selection, Boolean(aggregate)),
        async (snapshot, frame) => {
          if (!isCurrent()) return;
          if (snapshot !== memory) rememberSnapshot(key, snapshot);
          if (snapshot.source) aggregate?.seed(snapshot.source.candles, snapshot.source.current, snapshot.candles);
          designate(() => [
            t('本地 {count} 根', { count: snapshot.candles.length.toLocaleString(getLocale()) }), t('正在同步'),
          ].join(' · '));
          await publish(snapshot.candles, resetDisplay && snapshot === memory, frame);
          if (isCurrent() && !frame.aborted) prewarm(selection, provider);
        });
      if (!isCurrent()) return;
      if (result.source) aggregate?.seed(result.source.candles, result.source.current, result.candles);
      current = result.current;
      rememberSnapshot(key, result);
      await publish(result.candles, false, signal, retry);
      if (!isCurrent()) return;
      const { cached, fetched, warning } = result;
      subscribed = result.subscribed;
      if (!warning) lastSync = Date.now();
      const sourcePeriod = aggregate && source?.period;
      const connection = subscribed ? '长桥已订阅' : '历史行情';
      designate(() => [sourcePeriod ? t(marketPeriodLabel(sourcePeriod)) : '',
        t('缓存命中 {count} 根', { count: cached.toLocaleString(getLocale()) }),
        fetched > 0 ? t('补齐 {count} 根', { count: fetched.toLocaleString(getLocale()) }) : '', t(connection)]
        .filter(Boolean).join(' · '), subscribed ? 'streaming' : warning ? 'stale' : '');
      showConnectionStatus(warning, subscribed || !warning);
    } catch (failure) {
      if (isCurrent()) {
        designate(readDataset().candles.length ? '本地缓存 · 等待连接' : '长桥行情未连接', 'stale');
        showConnectionStatus(marketError(failure));
      }
    } finally {
      await apply(async () => {
        if (!isCurrent()) return;
        synchronizing = false;
        if (current) applyUpdate({ ...selection, candle: current, confirmed: false });
        for (const update of [...updates.values()].sort((first, second) => first.candle.time - second.candle.time)) receive(update);
        updates.clear();
        await onSync(switching, signal);
      });
      if (isCurrent()) prewarm(selection, provider);
      if (chartLoad === controller) chartLoad = undefined;
    }
  }

  function flush() {
    if (!pending || !canLoad()) return;
    const next = pending;
    const provider = pendingSource;
    pending = undefined;
    void load(next, true, provider).catch(failure => {
      if (active === next && !pending) error(marketError(failure));
    });
  }

  function openSelection(selection: MarketSelection, provider = marketDataSourceState().source) {
    try { requireMarketData('sync_market', provider); }
    catch (failure) { error(marketError(failure)); return; }
    stopPreload();
    chartLoad?.abort();
    pending = selection;
    pendingSource = provider;
    refreshPeriodSelector();
    if (supportsFullMarketSession(selection)) {
      regularOnly = (selection.tradeSessions ?? 'intraday') === 'intraday';
      try { workspaceStorage.setItem(regularSessionKey, String(regularOnly)); }
      catch { /* The selection still applies to the current chart. */ }
    }
    showSessionOption(pending);
    onIntent();
    if (!canLoad()) designate(() => t('等待打开 {symbol}', { symbol: selection.symbol }), 'pending');
    flush();
  }

  function selectionForPeriod(symbol: string, period: MarketPeriod) {
    return marketSelection(symbol, period, regularOnly ? 'intraday' : 'all');
  }

  function open(symbol: string, period: MarketPeriod = pending?.period ?? requested.period) {
    try { openSelection(selectionForPeriod(symbol, period)); }
    catch (failure) { error(marketError(failure)); }
  }

  const syncForm = () => open(pending?.symbol ?? requested.symbol);
  extendedSessions.addEventListener('change', () => {
    regularOnly = !extendedSessions.checked;
    try { workspaceStorage.setItem(regularSessionKey, String(regularOnly)); }
    catch { /* The current session can still use the preference. */ }
    syncForm();
  });
  refresh.addEventListener('click', syncForm);
  function updateAuthButton() {
    submitAuth.textContent = t(clientId.hidden ? '重试连接' : clientId.value.trim() ? '开始授权' : '注册并授权');
  }

  function openAuthorization(manual = false) {
    if (!desktop || auth.open) return;
    if (!submitAuth.disabled) {
      authStatus.textContent = '';
      clientId.value = '';
      clientId.hidden = clientIdLabel.hidden = !manual;
      updateAuthButton();
    }
    auth.showModal();
    if (!manual && !submitAuth.disabled) authForm.requestSubmit();
  }

  function updateAccountChoice() {
    signupOffer.hidden = !newAccount.checked;
    continueAccount.hidden = newAccount.checked;
    continueAccount.disabled = !existingAccount.checked;
  }

  function chooseAccount() {
    if (!desktop || accountDialog.open || auth.open) return;
    accountForm.reset();
    updateAccountChoice();
    accountDialog.showModal();
  }

  accountForm.addEventListener('change', updateAccountChoice);
  accountForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!accountDialog.open || !existingAccount.checked) return;
    accountDialog.close();
    openAuthorization();
  });
  find('close-longbridge-account').addEventListener('click', () => accountDialog.close());
  authorize.addEventListener('click', chooseAccount);
  find('market-manual-connect').addEventListener('click', () => openAuthorization(true));
  find('connect-market-first-run').addEventListener('click', () => {
    setupNotice.hidden = true;
    chooseAccount();
  });
  find('dismiss-market-first-run').addEventListener('click', () => { setupNotice.hidden = true; });
  find('close-market-auth').addEventListener('click', () => auth.close());
  clientId.addEventListener('input', updateAuthButton);
  authForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitAuth.disabled) return;
    const automatic = clientId.hidden;
    const id = automatic ? '' : clientId.value.trim();
    submitAuth.disabled = true;
    clientId.disabled = true;
    authStatus.textContent = t('正在连接长桥。若浏览器打开授权页，请在那里完成授权。');
    void authorizeMarket(id, automatic).then(() => {
      clientId.value = '';
      setupNotice.hidden = true;
      auth.close();
      openSelection(selectionForPeriod(pending?.symbol ?? requested.symbol, pending?.period ?? requested.period), 'longbridge');
    }, (failure: unknown) => { authStatus.textContent = marketError(failure); })
      .finally(() => {
        clientId.disabled = false;
        submitAuth.disabled = false;
      });
  });

  function reconcileBrowserMarket() {
    window.clearTimeout(recoveryTimer);
    const selection = active;
    if (!selection || pending || marketDataSourceState().source !== 'longbridge') return;
    if (synchronizing || !canLoad()) {
      recoveryTimer = window.setTimeout(() => {
        if (active === selection) reconcileBrowserMarket();
      }, 1_000);
      return;
    }
    // A recovered bar can precede the last plotted candle. Re-read the
    // committed window and let the normal sync rebuild indicators and panes.
    hotSnapshots.delete(snapshotKey(selection, 'longbridge'));
    void load(selection, true, 'longbridge', false, true).catch(failure => {
      if (active === selection && !pending) error(marketError(failure));
    });
  }

  return {
    open,
    openSelection,
    selectionForPeriod,
    flush,
    periodCatalog,
    periodChoices: periodCatalog.choices,
    choosePeriod: periods.choose,
    openPeriodSelector: periods.open,
    onPeriodChoicesChange: periodCatalog.subscribe,
    isStreaming: () => subscribed && !synchronizing && !pending,
    setPeriodEnabled(enabled: boolean) { periodEnabled = enabled; refreshPeriodSelector(); },
    async restore(selection: MarketSelection) {
      pending = undefined;
      if (supportsFullMarketSession(selection)) {
        regularOnly = (selection.tradeSessions ?? 'intraday') === 'intraday';
        try { workspaceStorage.setItem(regularSessionKey, String(regularOnly)); }
        catch { /* The restored session applies to the current chart. */ }
      }
      await load(selection, false, 'longbridge', true);
    },
    diagnostics() {
      return { selection: active, lastSync, subscribed, synchronizing };
    },
    preloadLastSelection() {
      if (!desktop || marketDataSourceState().source !== 'longbridge') return;
      const selection = selectionForPeriod(requested.symbol, requested.period);
      if (hotSnapshot(snapshotKey(selection, 'longbridge'))) return;
      void cachedMarket(selection, true).then(snapshot => {
        if (!active && !pending) rememberSnapshot(snapshotKey(selection, 'longbridge'), snapshot);
      }, () => { /* Startup retries through the normal chart path. */ });
    },
    start(loadLastSelection = true) {
      if (!desktop) {
        refreshPeriodSelector();
        designate('浏览器演示');
        return;
      }
      refresh.hidden = false;
      find('data-source-settings').hidden = false;
      void listenMarket(receive).catch((failure: unknown) => error(marketError(failure)));
      void listenMarketCache(error).catch((failure: unknown) => error(marketError(failure)));
      monitorMarketNetwork(() => {
        if (!active || marketDataSourceState().source !== 'longbridge') return;
        subscribed = false;
        designate('正在恢复连接', 'stale');
      });
      void listenMarketReconnect(reconcileBrowserMarket)?.catch(() => { /* Visible charts can retry below. */ });
      if (browserScreen) {
        window.setInterval(() => {
          if (!document.hidden && !subscribed) void reconcileBrowserMarket();
        }, 30_000);
      }
      if (loadLastSelection) open(requested.symbol);
    },
    pause() {
      const wasLive = active !== undefined;
      chartLoad?.abort();
      stopPreload();
      pending = undefined;
      active = undefined;
      lastSync = undefined;
      source = undefined;
      aggregation = undefined;
      refreshPeriodSelector();
      onSelection();
      showSessionOption();
      synchronizing = false;
      subscribed = false;
      updates.clear();
      if (wasLive) void stopMarket().catch(() => { /* A closed app or data connection has no remaining updates. */ });
      designate('演示行情');
    },
  };
}
