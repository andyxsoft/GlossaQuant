import { workspaceStorage } from './workspace-storage';
import { aggregateMarketPeriod } from './aggregate-market-period';
import { retainEarlierHistory } from './chart-history';
import { sameCandles, type Candle, type Dataset } from './data';
import { getLocale, onLocaleChange, t } from './i18n';
import {
  authorizeMarket, cachedMarket, demoPeriodGroups, desktop, isCustomMarketPeriod, lastMarketSelection, listenMarket, listenMarketCache, marketError,
  marketPeriodGroups, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe, marketSelection, normalizeMarketPeriod,
  rememberMarket, sameMarketSelection, sourceMarketSelection, stopMarket, supportsFullMarketSession, syncMarket,
  type MarketPeriod, type MarketSelection, type MarketUpdate,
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
  showDataset: (dataset: Dataset) => Promise<void>,
  applyUpdate: (update: MarketUpdate) => void,
  work: (work: () => Promise<void>) => Promise<void>,
  canLoad: () => boolean,
  onSelection: (selection?: MarketSelection, preserveIntervalPosition?: boolean) => boolean,
  onSync: (selectionChanged: boolean) => void | Promise<void>,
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
  let synchronizing = false;
  let subscribed = false;
  let periodEnabled = true;
  let periodContext = '';
  let setupSeen = false;
  let statusMessage: (() => string) | undefined;
  try { setupSeen = workspaceStorage.getItem(marketSetupKey) === 'true'; }
  catch { /* Track the welcome prompt for the current session. */ }
  const updates = new Map<number, MarketUpdate>();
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
    } else if (aggregation) {
      for (const bar of aggregation.ingest(update.candle, update.confirmed)) applyUpdate({ ...active, ...bar, sequence: update.sequence });
    } else applyUpdate(update);
  }

  async function load(selection: MarketSelection, preserveIntervalPosition = false) {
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
    const resetDisplay = onSelection(selection, preserveIntervalPosition);
    error();
    updates.clear();
    designate('正在读取本地行情');
    const interval = marketPeriodSeconds(selection.period);
    const pineTimeframe = marketPeriodTimeframe(selection.period);
    const cadenceLabel = marketPeriodLabel(selection.period);
    const marketTradeSessions = selection.tradeSessions;
    let current: Candle | undefined;

    async function publish(candles: Candle[], force = false) {
      if (active !== selection) return;
      const current = readDataset();
      const matching = current.name === selection.symbol && current.interval === interval
        && current.marketTradeSessions === marketTradeSessions;
      if (matching && !switching) candles = retainEarlierHistory(current.candles, candles);
      if (force || !matching || !sameCandles(current.candles, candles)) {
        await showDataset({ name: selection.symbol, candles, interval, hasVolume: true, pineTimeframe, cadenceLabel, marketTradeSessions });
      }
    }

    try {
      if (switching) await publish([], resetDisplay);
      else if (resetDisplay) await publish(readDataset().candles, true);
      if (active !== selection) return;
      const saved = await cachedMarket(selection, Boolean(aggregate));
      if (active !== selection) return;
      if (saved.source) aggregate?.seed(saved.source.candles, saved.source.current, saved.candles);
      if (saved.candles.length) await publish(saved.candles);
      if (active !== selection) return;
      const localCount = saved.candles.length;
      designate(localCount ? () => [
        t('本地 {count} 根', { count: localCount.toLocaleString(getLocale()) }), t('正在同步'),
      ].join(' · ') : '正在获取长桥行情');
      const result = await syncMarket(selection);
      if (active !== selection) return;
      if (result.source) aggregate?.seed(result.source.candles, result.source.current, result.candles);
      current = result.current;
      await publish(result.candles);
      if (active !== selection) return;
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
      if (active === selection) {
        designate(readDataset().candles.length ? '本地缓存 · 等待连接' : '长桥行情未连接', 'stale');
        showConnectionStatus(marketError(failure));
      }
    } finally {
      if (active === selection) {
        synchronizing = false;
        if (current) applyUpdate({ ...selection, candle: current, confirmed: false });
        for (const update of [...updates.values()].sort((first, second) => first.candle.time - second.candle.time)) receive(update);
        updates.clear();
        await onSync(switching);
      }
    }
  }

  function flush() {
    if (!pending || !canLoad()) return;
    const next = pending;
    pending = undefined;
    void work(() => load(next, true));
  }

  function openSelection(selection: MarketSelection) {
    pending = selection;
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

  authorize.addEventListener('click', () => openAuthorization());
  find('market-manual-connect').addEventListener('click', () => openAuthorization(true));
  find('connect-market-first-run').addEventListener('click', () => {
    setupNotice.hidden = true;
    openAuthorization();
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
      syncForm();
    }, (failure: unknown) => { authStatus.textContent = marketError(failure); })
      .finally(() => {
        clientId.disabled = false;
        submitAuth.disabled = false;
      });
  });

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
      await load(selection);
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
      if (loadLastSelection) open(requested.symbol);
    },
    pause() {
      const wasLive = active !== undefined;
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
