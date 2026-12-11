import { browserScreen } from './browser-screen';
import { marketDataSourceState, requireMarketData, type MarketDataSource } from './market-data-gateway';
import { workspaceStorage } from './workspace-storage';
import { aggregateMarketPeriod } from './aggregate-market-period';
import { retainEarlierHistory } from './chart-history';
import { sameCandles, type Candle, type Dataset } from './data';
import { getLocale, onLocaleChange, t } from './i18n';
import {
  authorizeMarket, cachedMarket, demoPeriodGroups, desktop, isCustomMarketPeriod, lastMarketSelection, listenMarket, listenMarketCache, listenMarketReconnect, marketError,
  marketPeriodGroups, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, marketSelection, normalizeMarketPeriod,
  rememberMarket, sameMarketSelection, sourceMarketSelection, stopMarket, supportsFullMarketSession, syncMarket,
  type MarketPeriod, type MarketSelection, type MarketSnapshot, type MarketUpdate,
} from './market-feed';
import { createPeriodCatalog, createPeriodSelector } from './period-selector';
import { workbenchPreferences } from './workbench-preferences';

const regularSessionKey = 'local-indicator-workbench.market-regular-only.v1';
const marketSetupKey = 'local-indicator-workbench.market-setup-seen.v1';

function lastRegularSessionPreference(): boolean {
  try {
    const saved = workspaceStorage.getItem(regularSessionKey);
    if (saved !== null) return saved === 'true';
  }
  catch { /* A new chart can still use the configured default. */ }
  return workbenchPreferences().chartSession === 'intraday';
}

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
  let reconciling = false;
  let periodEnabled = true;
  let periodContext = '';
  let setupSeen = false;
  let statusMessage: (() => string) | undefined;
  try { setupSeen = workspaceStorage.getItem(marketSetupKey) === 'true'; }
  catch { /* Track the welcome prompt for the current session. */ }
  const updates = new Map<number, MarketUpdate>();
  let chartLoad: AbortController | undefined;
  let prewarmTimer: number | undefined;
  const hotSnapshots = new Map<string, { snapshot: MarketSnapshot; expires: number }>();
  const snapshotKey = (selection: MarketSelection, provider: MarketDataSource) =>
    [provider, selection.symbol, selection.period, selection.tradeSessions ?? 'intraday'].join(':');
  const snapshotLifetime = 20_000;

  function rememberSnapshot(key: string, snapshot: MarketSnapshot) {
    if (!snapshot.candles.length) return;
    hotSnapshots.delete(key);
    hotSnapshots.set(key, { snapshot, expires: performance.now() + snapshotLifetime });
    if (hotSnapshots.size > 6) hotSnapshots.delete(hotSnapshots.keys().next().value!);
  }

  function hotSnapshot(key: string) {
    const entry = hotSnapshots.get(key);
    if (!entry) return;
    if (entry.expires >= performance.now()) return entry.snapshot;
    hotSnapshots.delete(key);
  }

  function prewarm(selection: MarketSelection, provider: MarketDataSource) {
    window.clearTimeout(prewarmTimer);
    prewarmTimer = window.setTimeout(() => {
      if (document.hidden || active !== selection || pending || synchronizing || !canLoad()) return;
      const adjacent = selectionForPeriod(selection.symbol, selection.period === '1D' ? '5m' : '1D');
      const key = snapshotKey(adjacent, provider);
      if (hotSnapshot(key)) return;
      void cachedMarket(adjacent, true).then(snapshot => {
        if (active === selection && !pending && !synchronizing) rememberSnapshot(key, snapshot);
      }, () => { /* The chart will retry when this period is opened. */ });
    }, 750);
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

  async function load(selection: MarketSelection, preserveIntervalPosition: boolean, provider: MarketDataSource, restoring = false) {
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
    const resetDisplay = onSelection(selection, preserveIntervalPosition, provider);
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

    const cachedFrame = new AbortController();
    try {
      const key = snapshotKey(selection, provider);
      const memory = hotSnapshot(key);
      const localRead = memory ? undefined : cachedMarket(selection, Boolean(aggregate)).catch(() => undefined);
      if (!memory && switching) await publish([], resetDisplay);
      else if (!memory && resetDisplay) await publish(readDataset().candles, true);
      if (!isCurrent()) return;
      const saved = memory ?? await localRead;
      if (!isCurrent()) return;
      if (saved && !memory) rememberSnapshot(key, saved);
      if (saved?.source) aggregate?.seed(saved.source.candles, saved.source.current, saved.candles);
      const localCount = saved?.candles.length ?? 0;
      designate(localCount ? () => [
        t('本地 {count} 根', { count: localCount.toLocaleString(getLocale()) }), t('正在同步'),
      ].join(' · ') : '正在获取长桥行情');

      const localSignal = AbortSignal.any([signal, cachedFrame.signal]);
      let localFinished = false;
      const renderLocal = (saved?.candles.length ? publish(saved.candles, resetDisplay && Boolean(memory), localSignal) : Promise.resolve())
        .finally(() => { localFinished = true; });
      const sync = syncMarket(selection).then(result => {
        if (isCurrent() && !localFinished && saved && !sameCandles(saved.candles, result.candles)) cachedFrame.abort();
        return result;
      });
      const [remote, rendered] = await Promise.allSettled([sync, renderLocal]);
      if (!isCurrent()) return;
      if (remote.status === 'rejected') throw remote.reason;
      if (rendered.status === 'rejected' && !localSignal.aborted) throw rendered.reason;
      const result = remote.value;
      if (result.source) aggregate?.seed(result.source.candles, result.source.current, result.candles);
      current = result.current;
      rememberSnapshot(key, result);
      await publish(result.candles, false, signal, cachedFrame.signal.aborted);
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

  async function reconcileBrowserMarket() {
    const selection = active;
    if (!selection || pending || synchronizing || reconciling || marketDataSourceState().source !== 'longbridge') return;
    const current = readDataset();
    if (current.demo || current.name !== selection.symbol || !current.candles.length) return;
    reconciling = true;
    try {
      const result = await syncMarket(selection);
      if (active !== selection || pending) return;
      if (result.source) aggregation?.seed(result.source.candles, result.source.current, result.candles);
      const last = readDataset().candles.at(-1);
      for (const candle of result.candles) {
        if (!last || candle.time > last.time || (candle.time === last.time && !sameCandles([last], [candle]))) {
          applyUpdate({ ...selection, candle, confirmed: true });
        }
      }
      if (result.current) applyUpdate({ ...selection, candle: result.current, confirmed: false });
      subscribed = result.subscribed;
      if (!result.warning) lastSync = Date.now();
      designate(subscribed ? '长桥已订阅' : '历史行情', subscribed ? 'streaming' : result.warning ? 'stale' : '');
      error(result.warning);
    } catch (failure) {
      if (active === selection && !pending) {
        subscribed = false;
        designate('本地缓存 · 等待连接', 'stale');
        error(marketError(failure));
      }
    } finally {
      reconciling = false;
    }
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
      if (browserScreen) {
        void listenMarketReconnect(reconcileBrowserMarket)?.catch(() => { /* Visible charts can retry below. */ });
        window.setInterval(() => {
          if (!document.hidden && !subscribed) void reconcileBrowserMarket();
        }, 30_000);
      }
      if (loadLastSelection) open(requested.symbol);
    },
    pause() {
      const wasLive = active !== undefined;
      chartLoad?.abort();
      window.clearTimeout(prewarmTimer);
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
