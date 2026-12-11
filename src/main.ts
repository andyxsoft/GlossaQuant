import { chartPineCacheKey, createChartPineCache } from './chart-pine-cache';
import { browserScreen } from './browser-screen';
import { exactSymbol } from './symbols';
import { marketDataSourceState, onMarketDataSourceChange, requireMarketData, selectMarketDataSource, supportsMarketData, type MarketDataSource } from './market-data-gateway';
import { workspaceStorage } from './workspace-storage';
import './styles.css';
import './workspace-layout.css';
import './watchlist.css';
import './chart-tools.css';
import './replay.css';
import './history-view.css';
import './chart-legends.css';
import './script-sidebar.css';
import { connectDesktopAlerts } from './alerts-desktop';
import { AgentOperationError, agentPage, connectAgentWorkspace, type AgentChartSlot, type AgentRequest } from './agent-workspace';
import { createAppSettings } from './app-settings';
import { defaultChartAxes, lastDemoInterval, rememberDemoInterval, workbenchPreferences } from './workbench-preferences';
import { createBacktestReport, type BacktestReportEntry } from './backtest';
import { createIndependentBacktest, type CsvWorkspaceDataset } from './backtest-workspace';
import { installBacktestCsvGuide } from './backtest-csv-guide';
import { startExternalCsvSource, type ExternalCsvChanges, type ExternalCsvUpdate } from './external-csv-source';
import type { BacktestTradeTarget } from './backtest-trade-focus';
import { chartScriptStyleFields, chartStyleOptions, createWorkspaceChart } from './chart';
import { createChartCompanyEventSource, type ChartCompanyEventSnapshot } from './chart-company-events';
import { createChartContextMenu, type ChartContextAction } from './chart-context-menu';
import { createChartDataWindow } from './chart-data-window';
import { chartCustomRangeDefaults, loadChartCustomRange } from './chart-custom-range';
import { createChartDateDialog, type ChartDateRangeRequest, type ChartDateRequest } from './chart-date';
import { createChartDisplaySettings } from './chart-display-settings';
import { createChartDrawingMenu } from './chart-drawing-menu';
import { createChartExport } from './chart-export';
import { findHistoricalBar } from './chart-history';
import { captureChartIntervalPosition, loadChartIntervalHistory, restoreChartIntervalPosition, type ChartIntervalPosition } from './chart-interval-position';
import { createChartPriceScaleControl } from './chart-price-scale-control';
import { chartRangeBounds, chartRangePeriods, type ChartRangePreset } from './chart-range';
import { createChartRangeControl, type ChartRangeControlState } from './chart-range-control';
import { loadChartRangeHistory, readChartHistoryPage } from './chart-range-history';
import { createChartScriptSettings, type ChartScriptSettingsDraft } from './chart-script-settings';
import { bindChartStyleControl } from './chart-style-control';
import { createChartTableView } from './chart-table-view';
import { chartScriptSourceIdentity, resolveChartScriptOverride, type ChartScriptOverride, type ChartScriptOverrideMap } from './chart-script-overrides';
import { readChartScriptPlotStyles, type ChartScriptPlotStyles } from './chart-script-style';
import { tradeSessionLabels } from './chart-sessions';
import { chartDrawingChoices, createChartTools } from './chart-tools';
import { createChartTextPrompt } from './chart-text-prompt';
import { createChartObjects } from './chart-objects';
import { createComparison } from './comparison';
import { createChartComparisonControls } from './comparison-controls';
import { makeDemo, maxBars, type Candle, type Dataset } from './data';
import { chartClocks, chartTimeLabel, chartTradingDate, exchangeClock, type ChartTimeAxes } from './exchange-time';
import { examples, type Preset } from './examples';
import { forwardHistoryViewState, loadForwardHistory, type ForwardHistoryWindow } from './forward-history';
import { createForwardHistoryView } from './forward-history-view';
import { getLocale, initializeLocale, onLocaleChange, t } from './i18n';
import { createIndicatorTemplates } from './indicator-templates';
import { createLiveWorkspace } from './live-workspace';
import { bindStockHistoryDialog } from './stock-history-dialog';
import { readRecentStockHistory, stockPriceBasisLabel, stockSourceCapabilities, stockSourceLabel, type OnlineStockSource } from './stock-history';
import { bindMarketExchangeStatus, createMarketExchangeStatusSource } from './market-exchange-status';
import { englishMessages } from './locales/en';
import { desktop, desktopBridge, invokeResearch, isCustomMarketPeriod, lastMarketSelection, marketError, marketPeriodLabel, marketPeriodSeconds, marketPeriodTimeframe,
  marketSelection as makeMarketSelection, normalizeMarketPeriod, sameMarketSelection, saveNativeChartExport, setNativeLocale,
  type MarketPeriod, type MarketSelection, type MarketUpdate } from './market-feed';
import { createMarketProfileCache, type MarketProfileData } from './market-profile';
import type { MarketMicrostructureSnapshot } from './market-microstructure';
import { createMultiChartWorkspace, type SecondaryScriptSettingsTarget } from './multi-chart-workspace';
import type { ChartIndicatorOption } from './multi-chart-indicators';
import type { ChartSlot } from './multi-chart-layout';
import { createParameterControls } from './parameters';
import { createQuickSearch, type QuickSearchCommand } from './quick-search';
import { maxScriptSize, runPine, type PineResult, type Placement } from './pine';
import { createPineEditor } from './pine-editor';
import { pineSourceBlocker } from './pine-runtime-source';
import { createPineScreenerScanner, type PineScreenerScript } from './pine-screener-model';
import { createPineScreenerView } from './pine-screener-view';
import { createResearchWorkspace, type StoredRun } from './research-workspace';
import { createResearchDraftsView } from './research-drafts-view';
import { createResearchComparisonDialog } from './research-comparison-dialog';
import { createResearchObservationView, type DraftObservationPreview } from './research-observation-view';
import { createResearchViews, type ResearchTradeFocusScope } from './research-views';
import { createReplayPanel, type ReplayFrameMeta } from './replay';
import { readWorkspaceScripts, type WorkspaceScript as Script } from './script-configuration';
import { createScriptImport, maxTradingViewScriptUrlLength, parseTradingViewScriptUrl, pineScriptKind, type PublishedScript } from './script-import';
import { alertPlots, type ScriptAlertMonitorState, type ScriptAlertCandidate, type ScriptAlertEvent,
  type ScriptAlertRule, type ScriptAlertSnapshot } from './script-alerts';
import { createScriptAlertsView } from './script-alerts-view';
import { loadScriptLibrary, presetEntries, saveLibraryEntry, saveScriptFavorite, saveScriptWorkspace, workspaceScriptsKey, type LibraryEntry } from './script-library';
import { createScriptSidebar, showLibraryEntries, showScriptFavorites, type LibraryActions } from './script-library-view';
import { createStockScreener, type ScreenerScanProgress } from './stock-screener';
import { connectWatchlistAlerts } from './watchlist-alerts';
import type { ScreenerPage } from './stock-screener-model';
import { createCompanyEventsPanel, type MarketCompanyEvents } from './symbol-company-events';
import { createSymbolProfileView } from './symbol-profile-view';
import { createSymbolNewsCache, type SymbolNewsKind, type SymbolNewsSnapshot } from './symbol-news';
import { createSymbolNewsDialog } from './symbol-news-dialog';
import { createSymbolNewsView } from './symbol-news-view';
import { createSymbolNotesStore } from './symbol-notes';
import { createSymbolNotesView } from './symbol-notes-view';
import { onProviderSymbolNamesChange } from './symbol-display-name';
import { createWorkspaceLayout } from './workspace-layout';
import { quickCommand, runQuickButton, workbenchToolbarActions } from './workbench-quick-actions';
import { createWorkspaceProfiles, readChartPresentation, type ChartPresentation, type WorkspaceSnapshot } from './workspace-profiles';
import { createWatchlist } from './watchlist';

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
initializeLocale();
function syncNativeLanguage(locale = getLocale()) {
  void setNativeLocale(locale)?.catch((error) => console.warn('Unable to set workbench menu language', error));
}
onLocaleChange(syncNativeLanguage);
syncNativeLanguage();
const list = find<HTMLUListElement>('indicators');
const strategies = find<HTMLUListElement>('strategies');
const scriptName = find<HTMLInputElement>('script-name');
let defaultEditorName: string | undefined;
scriptName.addEventListener('input', () => { defaultEditorName = undefined; });
const position = find<HTMLSelectElement>('placement');
const runButton = find<HTMLButtonElement>('run-script');
const source = createPineEditor(find('pine-source-editor'), {
  onEdit: refreshParameters,
  onRun: () => { if (!runButton.disabled) applyScript(); },
});
const examplePicker = find<HTMLSelectElement>('example');
const scriptStatus = find<HTMLParagraphElement>('script-status');
const pineInput = find<HTMLInputElement>('pine-file');
const dataError = find<HTMLParagraphElement>('data-error');
const resetButton = find<HTMLButtonElement>('reset-data');
const pickAnchor = find<HTMLButtonElement>('pick-anchor');
const priceStrip = find<HTMLDivElement>('price-strip');
const historyStatus = find('chart-history-status');
const reportPicker = find<HTMLSelectElement>('backtest-select');
const timeAxisLocal = find<HTMLInputElement>('chart-time-local');
const timeAxisBeijing = find<HTMLInputElement>('chart-time-beijing');
const priceStyle = find<HTMLSelectElement>('chart-style');
bindChartStyleControl(priceStyle, (style) => {
  applyChartPresentation(readChartPresentation({ ...presentation, style }, timeAxes));
  if (!storedRun && !study && provisional) view.updateCandle(dataset, provisional);
  showPrices(displayedPrices().candles.at(-1));
});
const candleDetails = find<HTMLButtonElement>('candle-details-display');
const tradeMarkers = find<HTMLButtonElement>('trade-markers-display');
const layout = createWorkspaceLayout();
const chartScriptSettings = createChartScriptSettings();
const profileBridge = desktopBridge;
const marketExchangeStatus = profileBridge && createMarketExchangeStatusSource(
  () => profileBridge.core.invoke('read_market_exchange_statuses', {}),
  (symbol) => profileBridge.core.invoke('read_market_exchange_hours', { symbol }),
);
const chartEventBridge = desktopBridge;
const chartCompanyEventSource = chartEventBridge && createChartCompanyEventSource(
  (symbol, locale) => chartEventBridge.core.invoke<ChartCompanyEventSnapshot>('read_chart_company_events', { symbol, locale }),
);
const view = createWorkspaceChart(find('chart'), {
  onAddIndicator: showIndicatorLibrary,
  onCloseIndicator: hideChartIndicator,
  onConfigureScript: openPrimaryScriptSettings,
  canConfigureScript: canConfigureWorkingScript,
  canNavigate: () => !busy && !pickingAnchor && !chartTools.isInteracting(),
  onNavigateStart: cancelPrimaryRange,
  onNavigate: () => multiChart.syncPrimaryRange(),
  companyEventSource: chartCompanyEventSource,
  countdownMarket: marketExchangeStatus,
  onIndicatorPanePreferencesChange(indicatorPanes) {
    if (storedRun) return;
    presentation = { ...presentation, indicatorPanes };
    rememberChartPresentation();
  },
});
const chartTextPrompt = createChartTextPrompt();
const chartTools = createChartTools(find('chart-tools'), view.chart, view.priceSeries, () => {
  if (!pickingAnchor) return;
  pickingAnchor = false;
  refreshParameters();
  message('');
}, { requestText: chartTextPrompt.open });
const report = createBacktestReport((result) => backtestView()?.setStrategyTrades(result), {
  navigate: (target) => focusBacktestTrade(target, 'pine'),
  canNavigate: (target) => backtestView()?.canFocusBacktestTrade(target) ?? false,
  clear: () => clearBacktestTrade('pine'),
});
const updateParameters = createParameterControls((inputs) => applyScript(inputs));
const timeAxesKey = 'local-indicator-workbench.time-axes.v1';
const presentationKey = 'local-indicator-workbench.chart-presentation.v1';
let presentation = loadChartPresentation();
let timeAxes = presentation.timeAxes;
const presets = new Map(examples.map((preset) => [preset.id, preset]));
const presetLibrary = new Map(presetEntries.map((entry) => [entry.id, entry]));
const presetChecks = new Map<string, HTMLInputElement>();
const cached = new Map<string, PineResult>();
const livePineCache = createChartPineCache();
const failed = new Map<string, string>();
interface SecondaryScriptResult { dataset: Dataset; script: Script; result: PineResult }
const secondaryResults = new WeakMap<typeof view, Map<string, SecondaryScriptResult>>();
const secondaryScriptIssues = new WeakMap<typeof view, { dataset: Dataset; messages: Map<string, string> }>();
let notes = new Map<string, string[]>();
const previousDemo = workbenchPreferences().startup === 'last' ? lastDemoInterval() : undefined;
let demoInterval: 300 | 3600 = previousDemo ?? (workbenchPreferences().chartPeriod === '5m' ? 300 : 3600);
let pendingDemoInterval: 300 | 3600 | undefined;
let dataset = makeDemo(demoInterval);
let marketSelection: MarketSelection | undefined;
let currentCsvDatasetId: string | undefined;
let releaseExternalChart = () => {};
let historyPage: { pending?: AbortController; exhausted?: boolean; retryAt?: number } = {};
let intervalPosition: { selection: MarketSelection; anchor: ChartIntervalPosition; abort: AbortController; cached?: Dataset } | undefined;
let rangeRequest: { preset: ChartRangePreset; selection: MarketSelection; abort: AbortController } | undefined;
let rangeFeedback: Pick<ChartRangeControlState, 'selected' | 'warning' | 'retry'> = {};
type ChartStudy = { mode: 'history' | 'replay'; dataset: Dataset } | ({ mode: 'forward' } & ForwardHistoryWindow);
let study: (ChartStudy & { candles: Map<number, Candle> }) | undefined;
let forwardReturnRange: { from: number; to: number } | undefined;
let replaySource: Dataset | undefined;
let pickReplayDate: ((source: Dataset, barTime: number) => boolean) | undefined;
let provisional: Candle | undefined;
let provisionalFromStream = false;
let marketTimer: number | undefined;
let marketCalculation: AbortController | undefined;
let candlesByTime = new Map<number, Candle>();
let archivedCandles = new Map<number, Candle>();
let storedRun: StoredRun | undefined;
type BacktestSlot = 0 | 1 | 2 | 3;
let backtestSlot: BacktestSlot = 0;
const backtestStrategies = new Map<BacktestSlot, string>();
const lastReportedStrategy = new Map<BacktestSlot, string>();
let backtestSampleTimer: number | undefined;
let backtestRefreshQueued = false;
let focusedTrade: { scope: 'pine' | ResearchTradeFocusScope; view: typeof view } | undefined;
let returnView: { range: { from: number; to: number } | null; reportSlot: BacktestSlot; reportId: string; dirty: boolean } | undefined;
let scripts = loadScripts();
let libraryEntries: LibraryEntry[] = [];
let scriptFavoriteIds = new Set<string>();
let scriptFavoritesReady = false;
const pendingScriptFavorites = new Set<string>();
const scriptFavoriteListeners = new Set<() => void>();
let editingLibrarySource: LibraryEntry | undefined;
let selected = scripts[0]?.id ?? '';
let sharedChartScripts = scripts.map((script) => ({ script, visible: script.visible }));
let busy = false;
const workspaceEvents = new EventTarget();
const sourcePanel = document.createElement('div');
sourcePanel.className = 'market-source-capabilities';
sourcePanel.hidden = true;
const sourceStatus = document.createElement('span');
sourceStatus.setAttribute('role', 'status');
sourceStatus.dataset.i18nIgnore = '';
const switchToLongbridge = document.createElement('button');
switchToLongbridge.type = 'button';
switchToLongbridge.className = 'button subtle';
switchToLongbridge.textContent = '切换到长桥';
sourcePanel.append(sourceStatus, switchToLongbridge);
find('data-error').before(sourcePanel);
switchToLongbridge.onclick = () => {
  if (busy || storedRun || study || replay.isActive() || replay.isPicking()) return;
  const symbol = exactSymbol(dataset.name) ?? lastMarketSelection().symbol;
  void openStockChart('longbridge', makeMarketSelection(symbol, '1D'))
    .catch(error => setDataError(marketError(error)));
};
function updateMarketSourceCapabilities() {
  const { source, label, unavailable } = marketDataSourceState();
  sourcePanel.hidden = !desktop || Boolean(storedRun) || source === 'longbridge';
  if (sourcePanel.hidden) return;
  sourceStatus.textContent = unavailable.length
    ? t('{source} 暂未提供{feature}。', { source: t(label), feature: unavailable.map(value => t(value)).join(' · ') })
    : t('{source} 当前仅提供已载入的历史 K 线。', { source: t(label) });
}
onMarketDataSourceChange(updateMarketSourceCapabilities);
onLocaleChange(updateMarketSourceCapabilities);

let pickingAnchor = false;
const primaryExchangeStatus = marketExchangeStatus && bindMarketExchangeStatus(find('primary-market-exchange-status'), marketExchangeStatus);
if (profileBridge && marketExchangeStatus) {
  void profileBridge.event.listen('market-authorization-changed', marketExchangeStatus.invalidate).catch(() => undefined);
}
const marketProfiles = profileBridge && createMarketProfileCache(
  (symbol) => profileBridge.core.invoke<MarketProfileData>('read_market_profile', { symbol }),
);
const companyEvents = profileBridge && createCompanyEventsPanel(
  (symbol, locale) => profileBridge.core.invoke<MarketCompanyEvents>('read_market_company_events', { symbol, locale }),
);
const newsOptions = profileBridge && {
  load: createSymbolNewsCache((symbol, request) =>
    profileBridge.core.invoke<SymbolNewsSnapshot>('read_market_symbol_news', { symbol, ...request })),
  openArticle: (url: string, kind: SymbolNewsKind) => profileBridge.core.invoke<void>('open_market_news_article', { url, kind }),
};
const symbolNewsDialog = newsOptions && createSymbolNewsDialog(newsOptions);
const watchlistNews = newsOptions && createSymbolNewsView({ ...newsOptions, compact: true, onOpenFull: openSymbolNews });
const profileNews = newsOptions && createSymbolNewsView({ ...newsOptions, onOpenFull: openSymbolNews });
const watchlistAlerts = connectWatchlistAlerts(find('open-watchlist-alerts'), ({ symbol }) => {
  if (storedRun) leaveStoredRun();
  live.open(symbol);
});
const notesStore = createSymbolNotesStore();
const watchlist = createWatchlist((symbol, period) => {
  if (dataset.stockData) {
    void openStockChart(dataset.stockData.source, makeMarketSelection(symbol, '1D'))
      .catch(error => setDataError(t(marketError(error))));
  } else if (period) live.openSelection(makeMarketSelection(symbol, period, 'intraday'));
  else live.open(symbol);
}, marketProfiles ? {
  open: (symbol, opener) => openSymbolProfile(symbol, opener, true),
  currency: (symbol) => marketProfiles.get(symbol)?.reference?.currency ?? undefined,
} : undefined, profileBridge ? {
  read: (symbol) => profileBridge.core.invoke<MarketMicrostructureSnapshot>('read_market_microstructure', { symbol }),
  canRead: () => !storedRun && !study && !replay.isActive() && !replay.isPicking(),
} : undefined, watchlistAlerts, watchlistNews && { ...watchlistNews, canRead: canReadSymbolNews }, {
  open: openSymbolNotes,
  isOpen: () => symbolNotes.isOpen(),
}, {
  available: () => canUseChartSearch() && !chartTools.isInteracting(),
  openIndicators: showIndicatorLibrary,
});
const symbolNotes = createSymbolNotesView({
  store: notesStore,
  labelFor: (symbol) => watchlist.labelFor(symbol) ?? symbol,
  onChanged: refreshNoteSymbols,
});
let noteSymbolRequest = 0;
async function refreshNoteSymbols() {
  const request = ++noteSymbolRequest;
  try {
    const symbols = await notesStore.symbols();
    if (request === noteSymbolRequest) watchlist.setNoteSymbols(symbols);
  } catch { /* The notes dialog provides a retry when storage is unavailable. */ }
}
window.addEventListener('focus', refreshNoteSymbols);
void refreshNoteSymbols();
const symbolProfile = marketProfiles && createSymbolProfileView({
  async load(symbol, request) {
    const profile = await marketProfiles.load(symbol, request);
    watchlist.refreshInstrument();
    return profile;
  },
  openChart: (symbol, name) => watchlist.openChart({ symbol, name: name ?? symbol }),
  isWatched: watchlist.inWatchlist,
  addToWatchlist: watchlist.addToWatchlist,
  events: companyEvents,
  news: profileNews && { ...profileNews, canRead: canReadSymbolNews },
});
if (profileBridge && newsOptions) {
  void profileBridge.event.listen('market-authorization-changed', () => {
    newsOptions.load.invalidate();
    watchlistNews?.update();
    profileNews?.update();
    symbolNewsDialog?.close();
    watchlist.refreshMarketDetails();
    symbolProfile?.refreshNews();
  }).catch(() => undefined);
}
const profileLauncher = find<HTMLButtonElement>('open-symbol-profile');
profileLauncher.addEventListener('click', () => {
  const symbol = currentProfileSymbol();
  if (symbol) openSymbolProfile(symbol, profileLauncher, true);
});

function currentProfileSymbol() {
  const current = displayedDataset();
  return symbolProfile && !storedRun && !current.demo
    && (current.stockData || current.name === marketSelection?.symbol) ? current.name : undefined;
}

function showMarketFeature(command: 'read_market_profile' | 'read_market_symbol_news') {
  try { requireMarketData(command); return true; }
  catch (error) { setDataError(marketError(error)); return false; }
}

function openSymbolProfile(symbol: string, opener?: HTMLElement, follow = false) {
  if (showMarketFeature('read_market_profile')) symbolProfile?.open(symbol, opener, { follow, name: watchlist.rawNameFor(symbol) });
}

function canReadLiveNews() {
  return !storedRun && !study && !replay.isActive() && !replay.isPicking();
}

function canReadSymbolNews() {
  return canReadLiveNews() && supportsMarketData('read_market_symbol_news');
}

function openSymbolNews(symbol: string, opener?: HTMLElement, kind?: SymbolNewsKind) {
  return canReadLiveNews() && showMarketFeature('read_market_symbol_news') && (symbolNewsDialog?.open(symbol, watchlist.labelFor(symbol), opener, kind) ?? false);
}

function symbolNewsAction(symbol?: string, opener?: HTMLElement) {
  if (!symbol || !symbolNewsDialog || !canReadLiveNews()) return;
  return { label: t('标的资讯'), run: () => openSymbolNews(symbol, opener) };
}

function currentNotesSymbol() {
  const current = displayedDataset();
  if (!storedRun && !current.demo && current.name === marketSelection?.symbol) return current.name;
}

function openSymbolNotes(symbol?: string, opener?: HTMLElement): boolean {
  return !replay.isPicking() && symbolNotes.open(symbol, opener);
}

function symbolNotesAction(symbol?: string, opener?: HTMLElement): ChartContextAction | undefined {
  if (!symbol || replay.isPicking()) return;
  return { label: t('标的笔记'), run: () => openSymbolNotes(symbol, opener) };
}

const comparisonControls = createChartComparisonControls();
find('primary-comparison-toggle').replaceWith(comparisonControls.toggle);
find('primary-comparison-bar').replaceWith(comparisonControls.bar);
const comparison = createComparison(view.chart, view.paneLegends, watchlist.openComparisonSearch, { elements: comparisonControls });
const primaryRange = createChartRangeControl(find('primary-chart-range'), (preset) => { void applyPrimaryRange(preset); });
const chartDate = createChartDateDialog(goToChartDate, (text) => {
  find('chart-navigation-status').textContent = text;
});
const replay = createReplayPanel(find('replay-controls'), {
  launcher: find<HTMLButtonElement>('show-bar-replay'),
  readSource: () => replaySource ?? (study?.mode === 'history' ? study.dataset : dataset),
  readClock: (source) => chartClocks(source, timeAxes)[0],
  canStart: () => !busy && !storedRun && study?.mode !== 'forward' && Boolean(workingDataset().candles.length),
  onFrame: showReplayFrame,
  onExit: leaveStudy,
  onCancelFrame: () => multiChart.cancelReplayLoad(),
  onModeChange: (mode) => {
    view.setReplayPicking(mode === 'picking');
    updateStudyControls();
    watchlist.refreshMarketDetails();
    if (mode === 'picking') {
      cancelPrimaryRange();
      resetHistoryPagination();
      pickingAnchor = false;
      chartTools.selectCursor();
    }
    if (mode === 'replaying') {
      chartObjects.close();
      dataWindow.hide();
    }
    if (mode !== 'picking' && !busy) workspaceEvents.dispatchEvent(new Event('idle'));
    refreshParameters();
  },
  openDatePicker: (onSelect) => {
    pickReplayDate = onSelect;
    openChartDate('replay');
  },
});
const live = createLiveWorkspace(
  () => dataset, showDataset, applyMarketUpdate, applyLiveMarketFrame,
  () => !busy && !storedRun && study?.mode !== 'replay' && !replay.isActive() && !replay.isPicking(),
  (selection, preserveIntervalPosition, provider) => {
    if (selection && provider) {
      const changedSource = marketDataSourceState().source !== provider;
      selectMarketDataSource(provider);
      if (changedSource) { symbolProfile?.close(); symbolNewsDialog?.close(); }
      releaseExternalChart();
      currentCsvDatasetId = undefined;
    }
    provisionalFromStream = false;
    beginPrimaryIntervalPosition(selection, preserveIntervalPosition);
    if (!selection || (rangeRequest && !sameMarketSelection(rangeRequest.selection, selection))) cancelPrimaryRange();
    resetHistoryPagination();
    chartDate.close();
    find('chart-navigation-status').textContent = '';
    const leavingForward = study?.mode === 'forward' && !sameMarketSelection(marketSelection, selection);
    marketSelection = selection;
    refreshPrimaryExchangeStatus();
    view.setCompanyEventSymbol(primaryCompanyEventSymbol());
    const wasHistorical = study?.mode === 'history' || leavingForward;
    if (wasHistorical) {
      study = undefined;
      forwardReturnRange = undefined;
    }
    watchlist.setActive(selection?.symbol);
    comparison.setMarket(selection);
    multiChart.update();
    return wasHistorical;
  },
  async (selectionChanged, signal) => {
    refreshPrimaryBarClose();
    void watchlist.refreshQuotes();
    void comparison.refresh();
    if (!selectionChanged) multiChart.refresh();
    await completePrimaryIntervalPosition(signal);
  },
  () => {
    marketCalculation?.abort();
    window.clearTimeout(marketTimer);
    marketTimer = undefined;
    view.setBarCloseCountdownBar();
    cancelPrimaryIntervalPosition();
    cancelPrimaryRange();
    resetHistoryPagination();
    if (replay.isActive()) void replay.exit().then(live.flush);
  },
  (period) => requestDemoInterval(period === '5m' ? 300 : 3600),
);
const alerts = connectDesktopAlerts(find('open-alerts'), {
  readMarket() {
    if (!marketSelection || study?.mode === 'forward' || dataset.demo || dataset.name !== marketSelection.symbol) return {};
    return { symbol: marketSelection.symbol, price: (provisional ?? dataset.candles.at(-1))?.close };
  },
  pickSymbol: watchlist.pickAlertSymbol,
  openChart(symbol) {
    if (storedRun) leaveStoredRun();
    live.open(symbol);
  },
});
const scriptAlertLauncher = find<HTMLButtonElement>('open-script-alerts');
const createScriptAlert = find<HTMLButtonElement>('create-script-alert');
const scriptAlerts = desktopBridge && connectScriptAlerts(desktopBridge);
if (scriptAlerts) {
  scriptAlertLauncher.hidden = false;
  createScriptAlert.hidden = false;
  createScriptAlert.addEventListener('click', () => scriptAlerts.view.open({ scriptId: selected, opener: createScriptAlert }));
}

function scriptAlertCandidate(id: string): ScriptAlertCandidate | undefined {
  if (busy || storedRun || study || replay.isPicking() || replay.isActive() || !marketSelection
    || dataset.demo || dataset.name !== marketSelection.symbol || dataset.candles.length < 2) return;
  const script = scripts.find((item) => item.id === id);
  const result = cached.get(id);
  if (!script?.visible || !result) return;
  const plots = alertPlots(result);
  const alertConditions = result.strategy ? undefined : result.alertConditions;
  const { hasAlertCalls } = result;
  if (result.strategy || plots.length || alertConditions?.length || hasAlertCalls) {
    return { id, name: script.name, kind: result.strategy ? 'strategy' : 'indicator', selection: marketSelection,
      plots, alertConditions, hasAlertCalls };
  }
}

function connectScriptAlerts(bridge: NonNullable<typeof desktopBridge>) {
  const invoke = <T>(command: string, args: Record<string, unknown> = {}) => bridge.core.invoke<T>(command, args);
  const list = () => invoke<ScriptAlertSnapshot>('list_script_alerts');
  const view = createScriptAlertsView(scriptAlertLauncher, {
    list,
    async create(draft) {
      const current = scriptAlertCandidate(draft.scriptId);
      const script = scripts.find(({ id }) => id === draft.scriptId);
      const result = cached.get(draft.scriptId);
      if (!current || !script || !result || !sameMarketSelection(current.selection, draft.selection)) {
        throw new Error(t('当前图表或脚本已变更，请重新选取。'));
      }
      const { frequency, expiresAt, realtime } = draft;
      let { condition } = draft;
      const missingCondition = () => new Error(t('当前脚本没有此提醒条件。'));
      switch (condition.kind) {
        case 'plot':
          if (!current.plots.includes(condition.plot)) throw missingCondition();
          break;
        case 'fills':
          if (current.kind !== 'strategy') throw missingCondition();
          break;
        case 'alertcondition': {
          const id = condition.conditionId;
          const definition = current.alertConditions?.find((item) => item.id === id);
          if (!definition) throw missingCondition();
          condition = { ...condition, title: definition.title };
          break;
        }
        case 'alertCalls':
          if (!current.hasAlertCalls || (condition.includeFills && current.kind !== 'strategy')) throw missingCondition();
          break;
      }
      const rule = await invoke<ScriptAlertRule>('create_script_alert', { input: {
        market: current.selection, scriptName: script.name, source: script.source,
        inputs: Object.fromEntries(result.inputs.map(({ id, value }) => [id, value])), condition, frequency, expiresAt, realtime,
      } });
      monitor.refresh();
      return rule;
    },
    async pause(id, paused) {
      await invoke('set_script_alert_paused', { id, paused });
      monitor.refresh();
    },
    async remove(id) {
      await invoke('delete_script_alert', { id });
      monitor.refresh();
    },
    chartScripts: () => scripts.flatMap(({ id }) => scriptAlertCandidate(id) ?? []),
    notificationsEnabled: () => invoke<boolean>('get_alert_notifications_enabled'),
    requestNotifications: (enabled) => invoke<boolean>('set_alert_notifications_enabled', { enabled }),
    openChart(selection) {
      if (storedRun) leaveStoredRun();
      live.openSelection(selection);
    },
  });
  const monitor = {
    refresh: () => {
      void invoke<ScriptAlertMonitorState>('get_script_alert_monitor_status')
        .then(state => view.setMonitor(state), () => view.setMonitor('unavailable'));
      view.receive();
    },
  };
  void bridge.event.listen<ScriptAlertMonitorState>('script-alert-monitor-status', ({ payload }) => view.setMonitor(payload))
    .catch(() => console.warn('Unable to initialize script alert status'));
  void bridge.event.listen('script-alert-monitor-changed', () => view.receive())
    .catch(() => console.warn('Unable to initialize script alert history events'));
  void bridge.event.listen<ScriptAlertEvent>('script-alert-triggered', ({ payload }) => view.receive(payload))
    .catch(() => console.warn('Unable to initialize script alert events'));
  return { view, monitor };
}
const screenerLauncher = find<HTMLButtonElement>('open-stock-screener');
const pineScreenerLauncher = find<HTMLButtonElement>('open-pine-screener');
let stockScreener: ReturnType<typeof createStockScreener> | undefined;
let pineScreener: ReturnType<typeof createPineScreenerView> | undefined;
if (desktopBridge) {
  const bridge = desktopBridge;
  screenerLauncher.hidden = false;
  stockScreener = createStockScreener(screenerLauncher, {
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
  pineScreener = createPineScreenerView(pineScreenerLauncher, { scopes: watchlist.pineScreenerScopes, scripts: pineScreenerScripts,
    scan, openChart: watchlist.openChart });
  pineScreenerLauncher.hidden = false;
}

function priceAlertAction(symbol: string, price: number): ChartContextAction | undefined {
  if (!alerts || price <= 0) return;
  const target = Number(price.toPrecision(10));
  const formatted = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 }).format(target);
  return { label: t('在 {price} 创建价格提醒', { price: formatted }), run: () => alerts.open({ symbol, price: target }) };
}

const drawingsLauncher = find<HTMLButtonElement>('open-chart-objects');
const dataWindowLauncher = find<HTMLButtonElement>('toggle-chart-data-window');
const chartObjects = createChartObjects(drawingsLauncher, chartTools);
const dataWindow = createChartDataWindow(dataWindowLauncher, find('workspace-charts'), { id: 0, ...view });
drawingsLauncher.addEventListener('click', () => dataWindow.hide());
dataWindowLauncher.addEventListener('click', () => chartObjects.close());
function inspectChart(id: number) {
  chartObjects.close();
  dataWindow.show(id);
}

const chartDisplaySettings = createChartDisplaySettings();
const primaryDisplayLauncher = find<HTMLButtonElement>('open-chart-display-settings');
const forwardHistoryLauncher = find<HTMLButtonElement>('forward-history');
const forwardHistory = createForwardHistoryView(forwardHistoryLauncher, {
  read() {
    const selection = forwardHistorySelection();
    if (!selection) return;
    const active = study?.mode === 'forward' ? study : undefined;
    const label = [watchlist.labelFor(selection.symbol) ?? selection.symbol, t(marketPeriodLabel(selection.period))].join(' · ');
    return forwardHistoryViewState(selection, workingDataset(), label, active);
  },
  apply: openForwardHistory,
  exit() { if (!busy && study?.mode === 'forward') void leaveStudy(); },
});

function forwardHistorySelection() {
  if (storedRun || replay.isPicking() || replay.isActive() || pickingAnchor) return;
  const selection = historyMarket(dataset);
  if (selection && !isCustomMarketPeriod(selection.period)) return selection;
}

async function openForwardHistory(input: { through?: string; refresh: boolean }) {
  const selection = forwardHistorySelection();
  if (!selection || busy) throw new Error(t('当前图表暂不能读取前复权历史。'));
  await exclusively(async () => {
    const sample = await loadForwardHistory(selection, input);
    if (!sameMarketSelection(selection, forwardHistorySelection())) throw new Error(t('标的或周期已切换，请重新打开价格口径。'));
    if (study?.mode !== 'forward') {
      const range = view.chart.timeScale().getVisibleRange();
      if (typeof range?.from === 'number' && typeof range.to === 'number') forwardReturnRange = { from: range.from, to: range.to };
    }
    chartObjects.close();
    dataWindow.hide();
    chartTable.close(false);
    view.cancelChartNavigation();
    pickingAnchor = false;
    changeStudy({ mode: 'forward', ...sample });
    await renderWorkingChart(true);
  });
  return true;
}

function primaryCompanyEventSymbol() {
  return !storedRun && study?.mode !== 'replay' && !replay.isPicking() && !replay.isActive() ? marketSelection?.symbol : undefined;
}

function openPrimaryChartDisplay(opener: HTMLElement = primaryDisplayLauncher) {
  return chartDisplaySettings.open({
    get label() { return [t('主图'), find('dataset-title').textContent].filter(Boolean).join(' · '); },
    style: () => presentation.style,
    companyEventsAvailable: () => Boolean(chartCompanyEventSource && primaryCompanyEventSymbol() === displayedDataset().name),
    read: () => presentation.displayPreferences,
    apply(displayPreferences) {
      view.setDisplayPreferences(displayPreferences);
      presentation = { ...presentation, displayPreferences };
      rememberChartPresentation();
    },
    available: () => (find('workspace-charts').dataset.focusedChart ?? '0') === '0',
  }, opener);
}

primaryDisplayLauncher.addEventListener('click', () => openPrimaryChartDisplay());

const multiChart = createMultiChartWorkspace(find('workspace-charts'), document.querySelector<HTMLElement>('.top-actions')!, {
  primary: view,
  companyEventSource: chartCompanyEventSource,
  marketExchangeStatus,
  openComparisonSearch: desktop ? watchlist.openComparisonSearch : undefined,
  primaryFocusButton: find<HTMLButtonElement>('toggle-primary-chart-focus'),
  primaryLinkButton: find<HTMLButtonElement>('open-primary-chart-links'),
  canChangeLinks: () => !busy && !storedRun && !replay.isActive() && !replay.isPicking() && !pickingAnchor,
  canFocusChart: () => !replay.isPicking() && !pickingAnchor,
  readPrimary: () => ({ dataset: displayedDataset(), selection: marketSelection }),
  openPrimary: (selection) => {
    if (selection.symbol !== 'DEMO') live.openSelection(selection);
    else requestDemoInterval(selection.period === '5m' ? 300 : 3600);
  },
  labelFor: watchlist.labelFor,
  pickSymbol: (slot, onPick, initialQuery) => watchlist.openChartSlotSearch(slot, (item) => onPick(item.symbol), initialQuery),
  onOpenDate: (options) => chartDate.open(options),
  canUseChartSearch,
  onCursor: (bar) => showPrices(bar ?? displayedPrices().candles.at(-1)),
  indicators: secondaryScriptOptions,
  sharedIndicatorIds: () => scripts.filter(({ visible }) => visible).map(({ id }) => id),
  scriptFavorite: createScriptFavoriteButton,
  isScriptFavorite: (id) => scriptFavoriteIds.has(id),
  onScriptFavoritesChange(listener) {
    scriptFavoriteListeners.add(listener);
    return () => { scriptFavoriteListeners.delete(listener); };
  },
  scriptIssue(chart, dataset, id) {
    const result = secondaryScriptIssues.get(chart);
    return result?.dataset === dataset ? result.messages.get(id) : undefined;
  },
  openPrimaryLibrary: showIndicatorLibrary,
  openTradingViewImport: openSecondaryTradingViewImport,
  applyIndicators: renderSharedIndicators,
  onScriptSettings: openSecondaryScriptSettings,
  onBacktestSourceChange: scheduleBacktestRefresh,
  onBacktestRangeChange: scheduleBacktestSampleRange,
  onOpenBacktest: openBacktestForChart,
  periodCatalog: live.periodCatalog,
  isPrimaryDrawing: chartTools.isInteracting,
  priceAlertAction,
  onChartFocusChange() {
    refreshPrimaryExchangeStatus();
    refreshPrimaryComparison();
    chartObjects.close();
    dataWindow.hide();
    primaryPriceScale.close();
    primaryChartMenu.close();
  },
  onChartsChange(charts) {
    if (!replay.isReplaying()) replay.setHasPeers(charts.length > 0);
    dataWindow.setCharts(charts);
    const slot = chartObjects.activeSlot();
    if (slot !== undefined && !charts.some(({ id }) => id === slot)) chartObjects.close();
  },
  onInspect: inspectChart,
  onDisplaySettings: (target, opener) => chartDisplaySettings.open(target, opener),
  onSymbolProfile: symbolProfile ? openSymbolProfile : undefined,
  symbolNewsAction,
  symbolNotesAction,
  onDrawings(slot, tools, opener) {
    dataWindow.hide();
    chartObjects.open(tools, { slot, opener });
  },
  requestDrawingText: chartTextPrompt.open,
  onDrawingProperties(slot, tools, drawingId, opener) {
    const opened = chartObjects.openProperties(drawingId, tools, { slot, opener });
    if (opened) dataWindow.hide();
    return opened;
  },
});
const chartTableButton = find<HTMLButtonElement>('toggle-chart-table');
const chartTablePlot = find('chart');
const chartTable = createChartTableView(find('primary-chart-table'), {
  columns: view.tableColumns,
  onOpenChange(open) {
    chartTablePlot.inert = open;
    if (open) {
      view.cancelChartNavigation();
      view.dismissCompanyEvent();
    }
    view.refreshNavigation();
    find('chart-tools').inert = open || replay.isPicking() || study?.mode === 'forward';
    chartTableButton.setAttribute('aria-pressed', String(open));
    refreshPrimaryBarClose();
  },
  onNavigate(time) {
    if (!view.focusTableBar(time)) return false;
    cancelPrimaryRange();
    const bar = (storedRun ? archivedCandles : study?.candles ?? candlesByTime).get(time);
    showPrices(bar);
    queueMicrotask(() => chartTablePlot.focus({ preventScroll: true }));
    return true;
  },
});

function refreshChartTable() {
  const { dataset: data, averaged } = view.tableSnapshot();
  const range = view.chart.timeScale().getVisibleRange();
  const source = storedRun?.id ?? study?.mode ?? 'working';
  chartTable.setData(data, {
    averaged,
    timeAxes,
    identity: data && JSON.stringify([source, data.name, data.interval, data.marketTradeSessions, data.priceBasisSnapshot]),
    symbolLabel: data && !storedRun ? watchlist.labelFor(data.name) : undefined,
    provisionalTime: !storedRun && !study ? provisional?.time : undefined,
    range: typeof range?.from === 'number' && typeof range.to === 'number' ? { from: range.from, to: range.to } : undefined,
    contextLabel: [storedRun ? t('冻结快照') : study?.mode === 'replay' ? t('历史回放')
      : study?.mode === 'history' ? t('历史窗口') : undefined, data?.priceBasis === 'forward' ? t('长桥前复权') : undefined]
      .filter(Boolean).join(' · ') || undefined,
  });
}

function openPrimaryChartTable(opener: HTMLElement) {
  if (replay.isPicking() || pickingAnchor || chartTools.isInteracting()) return;
  multiChart.revealPrimary();
  dataWindow.hide();
  refreshChartTable();
  chartTable.open(opener);
}

chartTableButton.addEventListener('click', () => {
  if (chartTable.isOpen()) chartTable.close();
  else openPrimaryChartTable(chartTableButton);
});
view.paneLegends.onTableChange(() => {
  if (chartTable.isOpen()) refreshChartTable();
});
view.chart.timeScale().subscribeVisibleTimeRangeChange(() => {
  if (chartTable.isOpen()) refreshChartTable();
});

const primaryPriceScale = createChartPriceScaleControl(find<HTMLButtonElement>('price-scale-settings'), {
  chart: view.chart,
  read: view.getPriceScale,
  apply: (patch) => applyChartPresentation({ ...presentation, priceScale: { ...presentation.priceScale, ...patch } }),
  isAuto: view.isPriceAutoScale,
  setAuto: view.setPriceAutoScale,
  reset: view.resetPriceScale,
  modeAvailable: view.isPriceScaleModeAvailable,
  disabled: () => replay.isPicking() || chartTools.isInteracting(),
  priceOnlyAutoScale: {
    read: () => presentation.displayPreferences.priceOnlyAutoScale,
    apply: (priceOnlyAutoScale) => applyChartPresentation({ ...presentation,
      displayPreferences: { ...presentation.displayPreferences, priceOnlyAutoScale } }),
  },
  barCloseCountdown: {
    read: () => presentation.displayPreferences.barCloseCountdown,
    apply: (enabled) => applyChartPresentation({ ...presentation,
      displayPreferences: { ...presentation.displayPreferences, barCloseCountdown: enabled } }),
  },
});
const primaryChartMenu = createChartContextMenu(find('chart'), {
  chart: view.chart,
  priceAt: view.priceAt,
  ...createChartDrawingMenu(() => chartTools, (tools, id) => {
    const opened = chartObjects.openProperties(id, tools, { opener: find('chart') });
    if (opened) dataWindow.hide();
    return opened;
  }, () => !storedRun && !replay.isPicking() && study?.mode !== 'replay' && !pickingAnchor
    && (find('workspace-charts').dataset.focusedChart ?? '0') === '0'
    && view.chart.chartElement().dataset.indicatorPaneFocus !== 'true'),
  actions(price, time) {
    const displayed = displayedDataset();
    if (!displayed.candles.length || replay.isPicking()) return [];
    const actions: ChartContextAction[] = [];
    if (price !== undefined) {
      if (marketSelection && displayed.name === marketSelection.symbol && !study && !storedRun) {
        const alert = priceAlertAction(marketSelection.symbol, price);
        if (alert) actions.push(alert);
      }
      if (chartTools.canAddHorizontal()) actions.push({ label: t('在此价位画水平线'), run: () => chartTools.addHorizontal(price) });
    }
    if (time !== undefined && chartTools.canAddVertical(time)) {
      actions.push({ label: t('在此时点画垂直线'), run: () => chartTools.addVerticalAt(time) });
    }
    actions.push({ label: t('重置图表视图'), run: resetPrimaryView });
    actions.push({ label: t('回到最新 K 线'), run: () => find('latest-chart').click() });
    if (!busy && !pickingAnchor && !chartTools.isInteracting()) {
      actions.push({ label: t('框选缩放'), run: () => view.navigate('area') });
    }
    actions.push({ label: t('图表设置'), run: () => openPrimaryChartDisplay(find('chart')) });
    actions.push({ label: t('数据窗口'), run: () => inspectChart(0) });
    const news = symbolNewsAction(currentProfileSymbol(), find('chart'));
    if (news) actions.push(news);
    const notes = symbolNotesAction(currentNotesSymbol(), find('chart'));
    if (notes) actions.push(notes);
    if (comparison.available()) actions.push({ label: t('添加对比标的'), run: () => comparison.open() });
    actions.push({ label: t('K 线表格'), run: () => openPrimaryChartTable(find('chart')) });
    if (multiChart.canOpenLinkGroups(0)) {
      actions.push({ label: t('标的与周期联动'), run: () => multiChart.openLinkGroups(0, find('chart')) });
    }
    if (!storedRun && study?.mode !== 'replay' && study?.mode !== 'forward') {
      actions.push({ label: t('画线对象'), run: () => { dataWindow.hide(); chartObjects.open(); } });
    }
    if (!busy && forwardHistorySelection()) actions.push({ label: t('价格口径'), run: () => { forwardHistory.open(find('chart')); } });
    if (scriptAlerts && scriptAlertCandidate(selected)) {
      actions.push({ label: t('为此脚本创建提醒'), run: () => scriptAlerts.view.open({ scriptId: selected }) });
    }
    const date = find<HTMLButtonElement>('go-to-chart-date');
    if (!date.disabled) actions.push({ label: t('跳到日期'), run: () => date.click() });
    return actions;
  },
});
const researchViews = createResearchViews(
  researchBacktestContext,
  (sample) => prepareResearchRun(sample), openStoredRun,
  () => {
    const script = activePineStrategy();
    if (!script) return;
    if (backtestSlot) {
      multiChart.openBacktestScriptSettings(backtestSlot, script.id, find('open-research-pine-inputs'));
      return;
    }
    selectScript(script);
    layout.open('pine');
    find('pine-panel').querySelector<HTMLInputElement>('#pine-input-fields input:not([disabled])')?.focus();
  }, exclusively, live.periodChoices, {
    navigate: (scope, target) => focusBacktestTrade(target, scope),
    clear: clearBacktestTrade,
    leavePine: report.clearTradeSelection,
  },
);
view.chart.timeScale().subscribeVisibleTimeRangeChange(() => scheduleBacktestSampleRange(0));
live.onPeriodChoicesChange(() => {
  researchViews.refresh();
});
const research = createResearchWorkspace(researchViews.makePineRequest, openStoredRun, leaveStoredRun, exclusively);
const independentBacktest = createIndependentBacktest({
  chart: find('workspace'),
  compare: run => researchComparison.open(run),
  capture() {
    const { dataset: sample, selection, view: chartView } = backtestSource();
    const owner = researchBacktestContext();
    const details = researchViews.workspaceConfiguration(owner);
    const script = storedRun || details.python ? undefined : activePineStrategy() ?? selectedBacktestScript();
    const result = script && (backtestSlot && chartView ? secondaryResults.get(chartView)?.get(script.id)?.result : cached.get(script.id));
    const preset = script?.presetId ? presets.get(script.presetId) : undefined;
    const strategy = script ? {
      id: `chart:${backtestSlot}:${script.id}`, name: script.name, source: script.source,
      parameters: result?.strategy ? prepareScript(script, sample).inputs : script.inputs ?? {},
      builtin: preset?.name === script.name && preset?.source === script.source,
    } : storedRun?.pine_source ? {
      id: `archive:${storedRun.id}`, name: storedRun.name, source: storedRun.pine_source, parameters: storedRun.parameters,
    } : undefined;
    return {
      id: JSON.stringify([backtestSlot, sample.name, sample.interval, selection?.tradeSessions, owner.csvDatasetId,
        sample.priceBasisSnapshot, script?.id, script && strategyRevision(script), storedRun?.id, details.sample.period, details.followsRange, details.python,
        ...(!details.followsRange ? [details.sample.from, details.sample.through] : [])]),
      visibleRange: owner.visibleRange,
      label: `${backtestSlotName(backtestSlot)} · ${sample.name}`, dataset: sample, market: selection,
      csvId: !storedRun && !backtestSlot && sample.source === 'csv' ? currentCsvDatasetId : undefined,
      strategy, ...details,
      preview: storedRun ?? (script && result?.strategy ? {
        id: `preview:${backtestSlot}:${script.id}`, name: script.name, snapshot_id: '', created_at: '',
        engine: 'PineTS', dataset: sample, result: { ...result, strategy: result.strategy }, parameters: strategy?.parameters,
        pine_source: strategy?.builtin ? strategy.source : undefined,
      } : undefined),
    };
  },
  strategies: () => [...presetEntries, ...libraryEntries]
    .filter((entry) => entry.kind === 'strategy' && entry.source && entry.sourceAccess !== 'unavailable'),
});
const backtestLauncher = find<HTMLButtonElement>('open-backtest-workspace');
const maximizeBacktest = find<HTMLButtonElement>('maximize-backtest-workspace');
const backtestFunding = find<HTMLButtonElement>('open-backtest-funding');
backtestLauncher.hidden = maximizeBacktest.hidden = backtestFunding.hidden = !desktop;
backtestLauncher.onclick = () => independentBacktest.open(backtestLauncher);
maximizeBacktest.onclick = () => independentBacktest.maximize(maximizeBacktest);
backtestFunding.onclick = () => independentBacktest.openFunding(backtestFunding);
installBacktestCsvGuide();

let externalChartUpdate: { update: ExternalCsvUpdate; dataset: Dataset; datasetId: string } | undefined;
let externalCatalogRefresh: number | undefined;
function flushExternalChartUpdate() {
  if (busy || storedRun || study || replay.isActive() || replay.isPicking() || !externalChartUpdate) return;
  const pending = externalChartUpdate;
  externalChartUpdate = undefined;
  if (!pending.update.isCurrent()) return;
  void doWork(async () => {
    if (!pending.update.isCurrent()) return;
    const reset = pending.update.resetChart || marketSelection !== undefined || currentCsvDatasetId !== pending.datasetId;
    if (reset) live.pause();
    currentCsvDatasetId = pending.datasetId;
    await showDataset(pending.dataset, reset);
    find('market-setup-notice').hidden = true;
    find('market-state').textContent = t('外部 CSV 行情');
  });
}
workspaceEvents.addEventListener('idle', () => queueMicrotask(flushExternalChartUpdate));
const externalCsv = startExternalCsvSource({
  async onData(update) {
    const summary = await invokeResearch<CsvWorkspaceDataset & { changes: ExternalCsvChanges }>('sync_external_csv_dataset', {
      ...update.sample, source_id: update.sourceId,
    });
    if (update.displayOnChart && update.isCurrent()) {
      const stored = await invokeResearch<{ dataset: Dataset }>('read_csv_dataset', { dataset_id: summary.dataset_id });
      if (update.isCurrent()) {
        externalChartUpdate = { update, dataset: stored.dataset, datasetId: summary.dataset_id };
        flushExternalChartUpdate();
      }
    }
    if (independentBacktest.isOpen() && (summary.changes?.inserted || summary.changes?.updated)) {
      window.clearTimeout(externalCatalogRefresh);
      externalCatalogRefresh = window.setTimeout(() => {
        externalCatalogRefresh = undefined;
        if (independentBacktest.isOpen()) void independentBacktest.refreshCsv().catch(() => { /* Reload on next open. */ });
      }, 500);
    }
    return summary.changes;
  },
});
releaseExternalChart = () => { externalChartUpdate = undefined; externalCsv.releaseChart(); };
const stockHistoryOpener = find<HTMLButtonElement>('open-stock-history');
stockHistoryOpener.hidden = !desktop;
if (desktop) {
  bindStockHistoryDialog({
    opener: stockHistoryOpener,
    current() {
      return {
        symbol: marketSelection?.symbol ?? (dataset.demo ? lastMarketSelection().symbol : dataset.name),
        source: dataset.stockData?.source ?? 'longbridge',
      };
    },
    openSource: openStockChart,
  });
}

async function openStockChart(source: OnlineStockSource, selection: MarketSelection) {
  if (stockSourceCapabilities(source).chartFeed === 'live') {
    live.openSelection(selection, source);
    return;
  }
  await exclusively(async () => {
    if (storedRun || study || replay.isActive() || replay.isPicking()) {
      throw new Error(t('请先返回工作图。'));
    }
    let coverageNotice = '';
    const next = await readRecentStockHistory(source, selection, notice => { coverageNotice = notice; });
    releaseExternalChart();
    currentCsvDatasetId = undefined;
    live.pause();
    await showDataset(next);
    watchlist.setActive(next.name);
    find('market-state').textContent = coverageNotice;
    find('market-setup-notice').hidden = true;
    setDataError();
  });
}
const researchDrafts = createResearchDraftsView({ currentRun: () => storedRun, openRun: openStoredRun, exclusively,
  locked: () => busy || Boolean(study) || replay.isPicking() || replay.isActive() });
const researchComparison = createResearchComparisonDialog({ currentRun: () => storedRun,
  locked: () => busy || Boolean(study) || replay.isPicking() || replay.isActive() });
const researchObservationBridge = desktopBridge;
const researchObservation = researchObservationBridge && scriptAlerts && createResearchObservationView({
  launcher: find<HTMLButtonElement>('open-draft-observation'),
  currentRun: () => storedRun,
  locked: () => busy || Boolean(study) || replay.isPicking() || replay.isActive(),
  prepare: (runId) => researchObservationBridge.core.invoke<DraftObservationPreview>('get_draft_observation_preview', { runId }),
  async enable({ runId, draftId, draftRevision }) {
    await researchObservationBridge.core.invoke<ScriptAlertRule>('create_draft_observation', { runId, draftId, draftRevision });
    scriptAlerts.monitor.refresh();
    scriptAlerts.view.receive();
  },
  openRules: () => scriptAlerts.view.open({ opener: find<HTMLButtonElement>('open-draft-observation') }),
});

const profiles = createWorkspaceProfiles(find('manage-chart-layouts'), {
  capture: captureWorkspace, apply: restoreWorkspace, locked: workspaceLocked,
});
const appSettings = createAppSettings(layout, {
  profiles: profiles.choices,
  market() {
    const state = live.diagnostics();
    return { ...state, lastBar: state.selection?.symbol === dataset.name ? dataset.candles.at(-1)?.time : undefined,
      quoteTime: state.selection ? watchlist.quoteTime(state.selection.symbol) : undefined };
  },
});
const templates = createIndicatorTemplates(find('indicator-template-controls'), {
  capture: () => ({ scripts, selectedId: selected }),
  apply: ({ scripts, selectedId }) => exclusively(async () => {
    restoreScripts(scripts, selectedId);
    cached.clear();
    failed.clear();
    await recalculateVisible();
    paint();
    const warning = await saveScripts();
    if (warning) message(warning, 'error');
  }),
  canApply: () => !workspaceLocked(),
});
createChartExport(find('open-chart-export'), {
  chart: view.chart, readDataset: displayedDataset,
  readProvisional: () => !storedRun && !study ? provisional : undefined,
  ...(desktop ? { save: saveNativeChartExport } : {}),
});

function loadScripts(): Script[] {
  try {
    const saved = readWorkspaceScripts(JSON.parse(workspaceStorage.getItem(workspaceScriptsKey) ?? 'null'));
    if (saved) return saved;
  } catch (error) {
    console.warn('本地脚本读取失败', error);
  }
  return examples.slice(0, 2).map(({ id, name, source }) => ({
    id, name, source, presetId: id, placement: 'auto', visible: true,
  }));
}

function workspaceLocked() {
  return busy || Boolean(storedRun || study) || replay.isActive();
}

function requestDemoInterval(interval: 300 | 3600) {
  pendingDemoInterval = interval;
  queueMicrotask(flushDemoInterval);
}

function flushDemoInterval() {
  if (workspaceLocked() || pendingDemoInterval === undefined) return;
  const next = pendingDemoInterval;
  pendingDemoInterval = undefined;
  if (!dataset.demo || next === demoInterval) return;
  void doWork(async () => {
    demoInterval = next;
    await showDataset(makeDemo(next));
  });
}

function captureWorkspace(): WorkspaceSnapshot | undefined {
  const feed = marketSelection ? { kind: 'market', selection: { ...marketSelection } } as const
    : dataset.demo ? { kind: 'demo', interval: demoInterval } as const : undefined;
  if (!feed) return;
  return { feed, chart: readChartPresentation(presentation, timeAxes), panels: layout.snapshot(), comparison: comparison.snapshot(),
    comparisonSymbol: marketSelection?.symbol,
    multiChart: multiChart.snapshot(), peerComparisons: multiChart.comparisonSnapshots(),
    scripts: readWorkspaceScripts(scripts) ?? [], selectedId: selected };
}

function restoreScripts(next: readonly Script[], selectedId?: string) {
  const original = scripts.find((script) => script.id === selected);
  const draft = { source: editorSource(original?.source), name: readEditorName(), placement: position.value };
  const hasDraft = draft.source !== (original?.source ?? '') || draft.name !== (original?.name ?? '')
    || draft.placement !== (original?.placement ?? 'auto');
  scripts = readWorkspaceScripts(next) ?? [];
  selectScript(hasDraft ? undefined : scripts.find((script) => script.id === selectedId) ?? scripts[0]);
  if (!hasDraft) return;
  source.load(draft.source);
  setEditorName(draft.name, original?.presetId);
  position.value = draft.placement;
  refreshParameters();
}

async function restoreWorkspace(snapshot: WorkspaceSnapshot) {
  if (workspaceLocked()) throw new Error(t('请完成当前图表操作后重试。'));
  const { feed } = snapshot;
  if (!desktop && feed.kind === 'market') throw new Error(t('请在桌面 App 打开长桥图表布局。'));
  await exclusively(async () => {
    restoreScripts(snapshot.scripts, snapshot.selectedId);
    const warning = await saveScripts();
    view.resetPriceScale(false);
    view.restoreIndicatorPanePreferences(snapshot.chart.indicatorPanes);
    applyChartPresentation(snapshot.chart);
    layout.restore(snapshot.panels);
    await multiChart.restore(snapshot.multiChart, async () => {
      if (feed.kind === 'market' && (!sameMarketSelection(feed.selection, marketSelection) || !dataset.candles.length)) {
        await live.restore(feed.selection);
      } else if (feed.kind === 'demo' && (!dataset.demo || demoInterval !== feed.interval)) {
        live.pause();
        demoInterval = feed.interval;
        await showDataset(makeDemo(demoInterval));
      } else await renderWorkingChart(false);
    }, snapshot.peerComparisons);
    if (snapshot.comparisonSymbol && marketSelection?.symbol === snapshot.comparisonSymbol) comparison.restore(snapshot.comparison);
    if (feed.kind === 'demo') rememberDemoInterval(feed.interval);
    void comparison.refresh();
    if (warning) message(warning, 'error');
  });
}

function loadTimeAxes(): ChartTimeAxes {
  try {
    const value = JSON.parse(workspaceStorage.getItem(timeAxesKey) ?? 'null');
    if (typeof value?.local === 'boolean' && typeof value?.beijing === 'boolean' && (value.local || value.beijing)) return value;
  } catch { /* Use the exchange clock if saved display preferences are unavailable. */ }
  return defaultChartAxes();
}

function loadChartPresentation(): ChartPresentation {
  const preferences = workbenchPreferences();
  const initial = { style: preferences.chartStyle };
  if (preferences.startup === 'symbol') return readChartPresentation(initial, defaultChartAxes());
  const fallback = loadTimeAxes();
  try { return readChartPresentation(JSON.parse(workspaceStorage.getItem(presentationKey) ?? 'null') ?? initial, fallback); }
  catch { return readChartPresentation(initial, fallback); }
}

function rememberChartPresentation() {
  try { workspaceStorage.setItem(presentationKey, JSON.stringify(presentation)); }
  catch { /* The chart keeps the current display settings for this session. */ }
}

function applyChartPresentation(next: ChartPresentation, remember = true) {
  presentation = next;
  timeAxes = next.timeAxes;
  priceStyle.value = next.style;
  view.setPriceStyle(next.style);
  view.setPriceScale(next.priceScale);
  view.setDisplayPreferences(next.displayPreferences);
  primaryPriceScale.refresh();
  candleDetails.setAttribute('aria-pressed', String(next.candleDetails));
  priceStrip.hidden = !next.candleDetails;
  tradeMarkers.setAttribute('aria-pressed', String(next.tradeMarkers));
  view.setTradeMarkersVisible(next.tradeMarkers);
  multiChart.setTradeMarkersVisible(next.tradeMarkers);
  view.setTimeAxes(next.timeAxes);
  multiChart.setTimeAxes(next.timeAxes);
  if (chartTable.isOpen()) refreshChartTable();
  if (remember) rememberChartPresentation();
}

function syncTimeAxisOptions(dataset: Dataset) {
  find('chart-time-axes').hidden = dataset.interval >= 86400;
  find('chart-time-local-label').textContent = exchangeClock(dataset).zone === 'UTC' ? '数据原始时间' : '交易所当地时间';
  timeAxisLocal.checked = timeAxes.local;
  timeAxisBeijing.checked = timeAxes.beijing;
  timeAxisLocal.disabled = !timeAxes.beijing;
  timeAxisBeijing.disabled = !timeAxes.local;
}

function changeTimeAxes() {
  const next = { local: timeAxisLocal.checked, beijing: timeAxisBeijing.checked };
  if (!next.local && !next.beijing) {
    syncTimeAxisOptions(displayedDataset());
    return;
  }
  applyChartPresentation({ ...presentation, timeAxes: next });
  datasetInfo();
}

view.restoreIndicatorPanePreferences(presentation.indicatorPanes);
applyChartPresentation(presentation, false);
timeAxisLocal.addEventListener('change', changeTimeAxes);
timeAxisBeijing.addEventListener('change', changeTimeAxes);

async function saveScripts(entries: readonly LibraryEntry[] = []) {
  try {
    await saveScriptWorkspace(scripts, entries);
    return '';
  } catch {
    return t('脚本保存失败，本次改动保留在当前会话。');
  }
}

function ensureIndicatorLibraryVisible() {
  if (storedRun) return;
  if (find('indicator-panel').hidden) layout.toggleSidebar();
}

function showIndicatorLibrary() {
  if (storedRun) return;
  ensureIndicatorLibraryVisible();
  const search = find<HTMLInputElement>('preset-search');
  search.scrollIntoView({ block: 'nearest' });
  search.focus();
}

function canUseChartSearch() {
  return !storedRun && !replay.isPicking() && !replay.isActive() && !pickingAnchor;
}

function hideChartIndicator(id: string) {
  if (busy || !canConfigureWorkingScript()) return;
  const script = scripts.find((item) => item.id === id);
  if (!script?.visible) return;
  script.visible = false;
  paint();
  void saveScripts().then((warning) => { if (warning) message(warning, 'error'); });
}

function canConfigureWorkingScript() {
  return !storedRun && !replay.isPicking() && !replay.isActive();
}

function sameScriptRecord<T>(first?: Record<string, T>, second?: Record<string, T>, equal: (a: T, b: T) => boolean = Object.is) {
  return Object.keys(first ?? {}).length === Object.keys(second ?? {}).length
    && Object.entries(first ?? {}).every(([key, value]) => second && Object.hasOwn(second, key) && equal(value, second[key]));
}

function samePlotStyles(first?: ChartScriptPlotStyles, second?: ChartScriptPlotStyles) {
  return sameScriptRecord(first, second, (a, b) => a.visible === b.visible && a.width === b.width);
}

function scriptSettingsSnapshot(script: Script, result?: PineResult) {
  return { placement: script.placement, inputs: script.inputs ?? {}, inputFields: result?.inputs ?? [],
    plotStyles: script.plotStyles, styleFields: result ? chartScriptStyleFields(result, script.presetId) : [] };
}

function scriptSettingsKind(script: Script, result?: PineResult) {
  return result?.strategy ? 'strategy' : script.kind ?? pineScriptKind(script.source) ?? 'indicator';
}

function scriptSettingsName(script: Script) {
  return isDefaultPresetName(script.name, script.presetId) ? t(script.name) : script.name;
}

function isDefaultPresetName(name: string, presetId?: string) {
  return presetId !== undefined && presets.get(presetId)?.name === name;
}

function setEditorName(name: string, presetId?: string) {
  defaultEditorName = isDefaultPresetName(name, presetId) ? name : undefined;
  scriptName.value = defaultEditorName === undefined ? name : t(defaultEditorName);
}

function readEditorName() {
  return defaultEditorName ?? scriptName.value;
}

function chartSettingsFocus(root: HTMLElement, scriptId: string) {
  return [...root.querySelectorAll<HTMLElement>(`[data-script-settings="${CSS.escape(scriptId)}"]`)]
    .find((button) => button.getClientRects().length) ?? root.closest<HTMLElement>('.multi-chart-plot') ?? root;
}

function openPrimaryScriptSettings(id: string, opener: HTMLElement) {
  if (busy || !canConfigureWorkingScript()) return false;
  const script = scripts.find((item) => item.id === id);
  if (!script) return false;
  const result = cached.get(id);
  const dataset = workingDataset();
  const fromStudy = Boolean(study);
  const available = () => {
    const current = workingDataset();
    return canConfigureWorkingScript() && Boolean(study) === fromStudy && scripts.find((item) => item.id === id) === script
      && dataset.name === current.name && dataset.interval === current.interval && dataset.marketTradeSessions === current.marketTradeSessions;
  };
  const snapshot = scriptSettingsSnapshot(script, result);
  return chartScriptSettings.open({
    name: scriptSettingsName(script), kind: scriptSettingsKind(script, result),
    context: [t('主图'), watchlist.labelFor(dataset.name) || dataset.name].join(' · '),
    read: () => snapshot,
    available,
    returnFocus: () => opener.hasAttribute('data-workspace-script-settings')
      ? find('indicator-panel').querySelector<HTMLElement>(`[data-script-id="${CSS.escape(id)}"] [data-workspace-script-settings]`)
        ?? find('preset-search')
      : chartSettingsFocus(find('chart'), id),
    apply: (draft) => exclusively(async () => {
      if (!available()) throw new Error(t('图表或脚本已切换，请重新打开设置。'));
      const plotStyles = readChartScriptPlotStyles(draft.plotStyles ?? script.plotStyles);
      const inputsChanged = !sameScriptRecord(script.inputs, draft.inputs);
      if (!inputsChanged && script.placement === draft.placement && samePlotStyles(script.plotStyles, plotStyles)) return;
      const updated = { ...script, placement: draft.placement, inputs: draft.inputs, plotStyles };
      const calculated = inputsChanged ? await executeScript(updated) : undefined;
      const next = scripts.map((item) => item === script ? updated : item);
      try { await saveScriptWorkspace(next); }
      catch { throw new Error(t('无法保存脚本设置，请重试。')); }
      scripts = next;
      if (calculated) {
        cached.set(id, calculated);
        failed.delete(id);
      }
      if (selected === id && position.value === script.placement) position.value = updated.placement;
      paint();
    }),
  }, opener);
}

function message(text: string, tone = '') {
  scriptStatus.textContent = text;
  scriptStatus.title = text;
  scriptStatus.className = `script-status ${tone}`;
}

function editorSource(original?: string) {
  return source.read(original);
}

function selectScript(script?: Script, keepEditorHistory = false) {
  pickingAnchor = false;
  editingLibrarySource = undefined;
  selected = script?.id ?? '';
  source.load(script?.source ?? '', keepEditorHistory);
  setEditorName(script?.name ?? '', script?.presetId);
  position.value = script?.placement ?? 'auto';
  examplePicker.value = '';
  const error = failed.get(selected);
  message(error ?? notes.get(selected)?.join('\n') ?? '', error ? 'error' : '');
  if (!backtestSlot && script?.visible && cached.get(script.id)?.strategy) {
    backtestStrategies.set(0, script.id);
    report.select(script.id);
  }
  refreshControls();
}

function paint(pendingIndicators = false) {
  if (storedRun) return;
  if (scripts.length !== sharedChartScripts.length || scripts.some((script, index) => {
    const prior = sharedChartScripts[index];
    return script !== prior.script || script.visible !== prior.visible;
  })) {
    sharedChartScripts = scripts.map((script) => ({ script, visible: script.visible }));
    multiChart.refreshIndicators();
  }
  const active = scripts.flatMap((script) => {
    const result = cached.get(script.id);
    return script.visible && result ? [{
      id: script.id, name: script.name, presetId: script.presetId, placement: script.placement, plotStyles: script.plotStyles, result,
    }] : [];
  });
  notes = view.render(active, { pendingIndicators });
  for (const { id, result } of active) {
    if (result.warnings?.length) notes.set(id, [...result.warnings, ...(notes.get(id) ?? [])]);
  }
  refreshBacktestReport();
  refreshControls();
}

function refreshControls() {
  const locked = busy || Boolean(storedRun);
  renderList();
  scriptSidebar.filter();
  const visiblePresets = new Set(scripts.filter((script) => script.visible).map((script) => script.presetId));
  for (const [id, checkbox] of presetChecks) {
    if (!locked) checkbox.checked = visiblePresets.has(id);
    checkbox.disabled = locked;
  }
  find<HTMLButtonElement>('import-tradingview-script').disabled = locked;
  find<HTMLButtonElement>('add-indicator').disabled = locked || !canConfigureWorkingScript();
  find<HTMLButtonElement>('add-strategy').disabled = locked || !canConfigureWorkingScript();
  find<HTMLButtonElement>('paste-script-link').disabled = locked;
  importFallback.disabled = locked;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-library-apply]')) button.disabled = locked;
  refreshParameters();
  refreshBacktestControls();
  researchDrafts.refresh();
  researchComparison.refresh();
  researchObservation?.refresh();
  profiles.refresh();
  templates.refresh();
}

function refreshParameters() {
  const script = scripts.find((item) => item.id === selected);
  const inputs = script?.source === editorSource(script?.source) ? cached.get(selected)?.inputs : undefined;
  updateParameters(inputs, busy);
  pickAnchor.hidden = !inputs?.length || !activeAnchor();
  if (pickAnchor.hidden) pickingAnchor = false;
  pickAnchor.textContent = pickingAnchor ? '取消选锚点' : '在图上选锚点';
  pickAnchor.disabled = busy || replay.isPicking() || study?.mode === 'forward';
  multiChart.refreshFocusControls();
  if (scriptAlerts) createScriptAlert.disabled = !scriptAlertCandidate(selected);
}

function renderList() {
  list.replaceChildren();
  strategies.replaceChildren();
  const entries = new Map(libraryEntries.map((entry) => [entry.id, entry]));
  for (const script of scripts) {
    const row = document.createElement('li');
    const toggle = document.createElement('input');
    const label = document.createElement('button');
    const settings = document.createElement('button');
    const remove = document.createElement('button');
    const warnings = notes.get(script.id) ?? [];
    const error = failed.get(script.id);
    const result = cached.get(script.id);
    const preset = script.presetId ? presets.get(script.presetId) : undefined;
    const origin = script.originId ? entries.get(script.originId) : undefined;
    const kind = (result?.strategy ? 'strategy' : undefined) ?? script.kind ?? preset?.kind ?? pineScriptKind(script.source);
    row.dataset.scriptId = script.id;
    row.dataset.scriptMatchId = catalogIdentity(script) ?? `chart:${script.id}`;
    row.dataset.search = [script.name, t(script.name), origin?.author ?? preset?.author, origin?.sourceUrl ?? preset?.sourceUrl]
      .filter(Boolean).join(' ');
    const overlay = script.placement === 'main' || (script.placement === 'auto' && result?.overlay);
    row.classList.toggle('selected', selected === script.id);
    toggle.className = 'visibility';
    toggle.type = 'checkbox';
    toggle.checked = script.visible;
    toggle.disabled = busy;
    toggle.setAttribute('aria-label', `显示 ${script.name}`);
    toggle.addEventListener('change', () => {
      script.visible = toggle.checked;
      void doWork(async () => {
        if (script.visible && !cached.has(script.id)) await calculate(script);
        paint();
        const status = await saveScripts();
        if (status) message(status);
        else if (script.id === selected) message(failed.get(script.id) ?? notes.get(script.id)?.join('\n') ?? '', failed.has(script.id) ? 'error' : '');
      });
    });
    label.className = 'indicator-name';
    label.type = 'button';
    label.dataset.i18nIgnore = '';
    label.textContent = label.title = scriptSettingsName(script);
    label.disabled = busy;
    label.addEventListener('click', () => { selectScript(script); layout.open('pine'); });
    const canOpenBacktest = script.visible && result?.strategy && !error;
    const tag = document.createElement(canOpenBacktest ? 'button' : 'span');
    if (tag instanceof HTMLButtonElement) {
      const backtestLabel = t('查看 {name} 的回测', { name: script.name });
      tag.type = 'button';
      tag.className = 'button subtle script-row-backtest';
      tag.textContent = t('回测');
      tag.title = [backtestLabel, ...warnings].join('\n');
      tag.setAttribute('aria-label', backtestLabel);
      tag.disabled = busy || Boolean(storedRun);
      tag.addEventListener('click', () => openBacktestForChart(0, script.id));
    } else {
      tag.className = `indicator-tag${error ? ' failed' : ''}`;
      tag.textContent = error ? '运行失败' : !script.visible ? '已隐藏' : warnings.length ? '查看提示'
        : kind === 'strategy' ? '回测' : overlay ? '主图' : '副图';
      tag.title = error ?? warnings.join('\n');
    }
    settings.className = 'button subtle script-row-settings';
    settings.type = 'button';
    settings.textContent = '⚙';
    settings.dataset.workspaceScriptSettings = '';
    settings.setAttribute('aria-haspopup', 'dialog');
    settings.title = t('打开 {name} 的设置', { name: scriptSettingsName(script) });
    settings.setAttribute('aria-label', settings.title);
    settings.disabled = busy || !canConfigureWorkingScript();
    settings.addEventListener('click', () => openPrimaryScriptSettings(script.id, settings));
    remove.className = 'remove';
    remove.type = 'button';
    remove.textContent = '×';
    remove.disabled = busy;
    remove.setAttribute('aria-label', `移除 ${script.name}`);
    remove.addEventListener('click', () => {
      scripts = scripts.filter((item) => item.id !== script.id);
      cached.delete(script.id);
      failed.delete(script.id);
      paint();
      if (selected === script.id) selectScript(scripts[0]);
      void saveScripts().then((status) => { if (status) message(status, 'error'); });
    });
    row.append(toggle, label, tag, settings, remove);
    (kind === 'strategy' ? strategies : list).append(row);
  }
}

async function calculate(script: Script, signal?: AbortSignal) {
  try {
    const result = await executeScript(script, workingDataset(), signal, signal !== undefined);
    if (signal?.aborted) return;
    cached.set(script.id, result);
    failed.delete(script.id);
  } catch (error) {
    if (signal?.aborted) return;
    cached.delete(script.id);
    failed.set(script.id, (error as Error).message);
  }
}

function activeAnchor() {
  const script = scripts.find((item) => item.id === selected);
  const anchor = presets.get(script?.presetId ?? '')?.anchor;
  return script && anchor && script.visible && script.source === editorSource(script.source) ? { script, anchor } : undefined;
}

function prepareScript(script: Script, dataset = workingDataset()) {
  if (dataset.candles.length < 2) throw new Error('至少需要两根已收盘 K 线才能计算。');
  const preset = script.presetId ? presets.get(script.presetId) : undefined;
  if (preset?.volume && !dataset.hasVolume) throw new Error(`${script.name} 需要行情中的 volume 列`);
  const inputs = { ...script.inputs };
  const warnings: string[] = [];
  if (preset?.minBars && dataset.candles.length < preset.minBars) {
    warnings.push(`默认参数约需 ${preset.minBars} 根 K 线，当前有 ${dataset.candles.length} 根。可用更长的行情或缩短参数周期。`);
  }
  if (preset?.anchor) {
    const { time, price } = preset.anchor;
    if (!inputs[time]) {
      const bars = dataset.candles;
      const candle = bars[Math.min(bars.length - 1, Math.max(14, bars.length - 32))];
      inputs[time] = candle.time * 1000;
      inputs[price] ??= candle.low < candle.close ? candle.low : candle.close - Math.max(Math.abs(candle.close) * 0.001, 0.01);
    } else if (!dataset.candles.some((bar) => bar.time === Number(inputs[time]) / 1000)) {
      warnings.push('当前行情没有保存的锚点 K 线，可以用「在图上选锚点」重新定位。');
    }
  }
  if (preset?.id === 'opening-range' && dataset.demo && dataset.interval === 3600 && !inputs.in_1) {
    inputs.in_1 = '60';
    warnings.push('小时演示使用 60 分钟开盘区间。切换到 5 分钟演示可以看原设的 30 分钟区间。');
  }
  return { inputs, warnings };
}

async function executeScript(script: Script, dataset = workingDataset(), signal?: AbortSignal, livePreview = false) {
  const { inputs, warnings } = prepareScript(script, dataset);
  const key = livePreview ? chartPineCacheKey(dataset, script.source, inputs, warnings) : undefined;
  const previous = key !== undefined ? livePineCache.read(key, dataset) : undefined;
  if (previous) return previous;
  const result = await runPine(dataset, script.source, inputs, signal, { reuseWorker: livePreview });
  if (warnings.length) {
    result.warnings = [...warnings, ...(result.warnings ?? [])];
    if (result.strategy) result.strategy.warnings = [...warnings, ...result.strategy.warnings];
  }
  if (key !== undefined && !signal?.aborted) livePineCache.remember(key, dataset, result);
  return result;
}

function effectiveSecondaryScript(base: Script, override?: ChartScriptOverride): Script {
  if (!override) return base;
  return { ...base, placement: override.placement ?? base.placement, inputs: override.inputs ?? base.inputs,
    plotStyles: override.plotStyles ?? base.plotStyles };
}

function scriptCatalogEntry(id: string) {
  return presetLibrary.get(id) ?? libraryEntries.find((entry) => entry.id === id);
}

function catalogIdentity(script: Script) {
  const id = script.originId ?? (script.presetId ? `preset:${script.presetId}` : undefined);
  if (id && scriptCatalogEntry(id)?.source === script.source) return id;
}

function secondaryScript(id: string): Script | undefined {
  const active = scripts.find((script) => script.id === id);
  if (active) return active;
  const entry = scriptCatalogEntry(id);
  if (!entry?.source.trim() || !entry.kind) return;
  return { id, name: entry.name, source: entry.source, kind: entry.kind, presetId: libraryPresetId(entry),
    originId: id, placement: 'auto', visible: false };
}

function secondaryScriptOptions(): ChartIndicatorOption[] {
  const aliases = new Map<string, string[]>();
  const standalone: ChartIndicatorOption[] = [];
  for (const script of scripts) {
    const catalogId = catalogIdentity(script);
    if (catalogId) {
      const ids = aliases.get(catalogId) ?? [];
      ids.push(script.id);
      aliases.set(catalogId, ids);
    } else {
      standalone.push({ id: script.id, name: scriptSettingsName(script), kind: scriptSettingsKind(script), visible: script.visible });
    }
  }
  return [...presetEntries, ...libraryEntries.filter(({ builtin }) => !builtin)].flatMap((entry): ChartIndicatorOption[] => {
    if (!entry.kind || !entry.source.trim()) return [];
    return [{ id: entry.id, name: entry.builtin ? t(entry.name) : entry.name, kind: entry.kind, author: entry.author,
      aliases: aliases.get(entry.id), favoriteId: entry.id, visible: false }];
  }).concat(standalone);
}

function pineScreenerScripts(): PineScreenerScript[] {
  const applied = scripts.flatMap((script): PineScreenerScript[] => {
    if (pineScriptKind(script.source) !== 'indicator') return [];
    const configured = Object.keys(script.inputs ?? {}).length > 0;
    if (!configured && catalogIdentity(script)) return [];
    const preset = script.presetId ? presets.get(script.presetId) : undefined;
    return [{ id: `chart:${script.id}`, name: t('{name} · 图表参数', { name: scriptSettingsName(script) }),
      source: script.source, inputs: script.inputs, minBars: preset?.minBars, requiresVolume: preset?.volume }];
  });
  const catalog = [...presetEntries, ...libraryEntries.filter(({ builtin }) => !builtin)].flatMap((entry): PineScreenerScript[] => {
    if (pineScriptKind(entry.source) !== 'indicator') return [];
    const preset = presets.get(libraryPresetId(entry) ?? '');
    return [{ id: entry.id, name: entry.builtin ? t(entry.name) : entry.name, source: entry.source,
      minBars: preset?.minBars, requiresVolume: preset?.volume }];
  });
  return [...applied, ...catalog];
}

function readSecondaryResult(chart: typeof view, dataset: Dataset, script: Script) {
  const previous = secondaryResults.get(chart)?.get(script.id);
  if (previous?.dataset === dataset && previous.script.source === script.source && previous.script.presetId === script.presetId
    && sameScriptRecord(previous.script.inputs, script.inputs)) return previous.result;
}

function openSecondaryScriptSettings(target: SecondaryScriptSettingsTarget, opener: HTMLElement) {
  const { scriptId: id, view: chart, slot } = target;
  if (busy || !canConfigureWorkingScript() || !target.available()) return false;
  const base = secondaryScript(id);
  if (!base) return false;
  const original = target.readOverride();
  const override = resolveChartScriptOverride(original, base.source);
  const script = effectiveSecondaryScript(base, override);
  const result = secondaryResults.get(chart)?.get(id)?.result;
  const snapshot = scriptSettingsSnapshot(script, result);
  const available = () => {
    const latest = secondaryScript(id);
    return canConfigureWorkingScript() && target.available() && latest?.source === base.source && latest.presetId === base.presetId
      && latest.placement === base.placement && sameScriptRecord(latest.inputs, base.inputs)
      && samePlotStyles(latest.plotStyles, base.plotStyles) && target.readOverride() === original;
  };
  const stale = () => new Error(t('图表或脚本已切换，请重新打开设置。'));

  async function saveOverride(next?: ChartScriptOverride) {
    if (!available()) throw stale();
    const candidate = effectiveSecondaryScript(base!, next);
    const data = target.dataset;
    const calculated = readSecondaryResult(chart, data, candidate) ?? await executeScript(candidate, data);
    if (!available()) throw stale();
    const results = secondaryResults.get(chart) ?? new Map<string, SecondaryScriptResult>();
    const previous = results.get(id);
    results.set(id, { dataset: data, script: candidate, result: calculated });
    secondaryResults.set(chart, results);
    if (!target.writeOverride(next)) {
      if (previous) results.set(id, previous);
      else results.delete(id);
      throw new Error(t('无法保存脚本设置，请重试。'));
    }
  }

  async function apply(draft: ChartScriptSettingsDraft) {
    const next: ChartScriptOverride = { ...override, sourceIdentity: chartScriptSourceIdentity(script.source) };
    if (draft.placement !== script.placement) next.placement = draft.placement;
    if (!sameScriptRecord(draft.inputs, script.inputs)) next.inputs = draft.inputs;
    if (draft.plotStyles && !samePlotStyles(draft.plotStyles, script.plotStyles)) {
      next.plotStyles = readChartScriptPlotStyles(draft.plotStyles);
    }
    if (next.placement === override?.placement && next.inputs === override?.inputs && next.plotStyles === override?.plotStyles) return;
    await saveOverride(next);
  }

  return chartScriptSettings.open({
    name: scriptSettingsName(script), kind: scriptSettingsKind(script, result),
    context: [t('副图 {slot}', { slot }), watchlist.labelFor(target.dataset.name) || target.dataset.name].join(' · '),
    read: () => snapshot,
    apply,
    available,
    resetToShared: override ? () => saveOverride() : undefined,
    returnFocus: () => chartSettingsFocus(chart.chart.chartElement(), id),
  }, opener);
}

async function renderSharedIndicators(chart: typeof view, dataset: Dataset, ids: string[], signal: AbortSignal,
  overrides?: Readonly<ChartScriptOverrideMap>) {
  const overlays = [];
  const results = new Map<string, SecondaryScriptResult>();
  const issues = new Map<string, string>();
  const seen = new Set<string>();
  for (const selectedId of ids) {
    const base = secondaryScript(selectedId);
    if (!base) continue;
    const { id, name, presetId } = base;
    const identity = catalogIdentity(base) ?? id;
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (signal.aborted) return;
    const script = effectiveSecondaryScript(base, resolveChartScriptOverride(overrides?.[id], base.source));
    try {
      const result = readSecondaryResult(chart, dataset, script) ?? await executeScript(script, dataset, signal);
      results.set(id, { dataset, script, result });
      overlays.push({ id, name, presetId, placement: script.placement, plotStyles: script.plotStyles, result });
    } catch (error) {
      issues.set(id, error instanceof Error ? error.message : String(error));
    }
  }
  if (signal.aborted) return;
  secondaryResults.set(chart, results);
  secondaryScriptIssues.set(chart, { dataset, messages: issues });
  chart.render(overlays);
  chart.setStrategyTrades(overlays.find(({ result }) => result.strategy)?.result.strategy);
}

function setBusy(active: boolean) {
  busy = active;
  const locked = active || Boolean(storedRun);
  runButton.disabled = locked;
  runButton.textContent = active ? '计算中…' : '运行并应用';
  for (const id of ['reset-data', 'load-pine', 'save-pine-to-library', 'example', 'placement']) {
    find<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>(id).disabled = locked;
  }
  source.setReadOnly(locked);
  scriptName.readOnly = locked;
  const archive = Boolean(storedRun);
  screenerLauncher.disabled = archive;
  pineScreenerLauncher.disabled = archive;
  find('workspace').dataset.archive = String(archive);
  find('indicator-panel').inert = archive;
  find('watchlist-panel').inert = archive;
  find('pine-panel').inert = archive;
  for (const id of ['tab-pine', 'toggle-indicators', 'toggle-watchlist', 'open-symbol-search']) {
    find<HTMLButtonElement>(id).disabled = archive;
  }
  if (!locked) queueMicrotask(live.flush);
  if (!active) workspaceEvents.dispatchEvent(new Event('idle'));
  replay.refresh();
  view.refreshNavigation();
  updateStudyControls();
  refreshControls();
}

async function exclusively<T>(work: () => Promise<T>) {
  if (busy) throw new Error('请等待当前计算完成后重试。');
  setBusy(true);
  try {
    return await work();
  } finally {
    setBusy(false);
  }
}

async function doWork(work: () => Promise<void>) {
  if (busy || storedRun) return;
  try {
    await exclusively(work);
  } catch (error) {
    message(error instanceof Error ? error.message : String(error), 'error');
  }
}

function activePineStrategy() {
  if (storedRun || isResearchStudyLocked() || replay.isActive() || replay.isPicking()) return;
  const id = reportPicker.value;
  if (backtestSlot) {
    const source = multiChart.readBacktestSource(backtestSlot);
    if (!source || source.dataset.candles.length < 2) return;
    const record = secondaryResults.get(source.view)?.get(id);
    return record?.dataset === source.dataset && record.result.strategy ? record.script : undefined;
  }
  if (workingDataset().candles.length < 2) return;
  if (cached.get(id)?.strategy) return scripts.find((script) => script.id === id && script.visible);
}

function isResearchStudyLocked() {
  return study !== undefined && study.mode !== 'forward';
}

function researchScript() {
  return desktop ? activePineStrategy() : undefined;
}

function prepareResearchRun(sample: Dataset) {
  const script = researchScript();
  if (!script) return;
  return researchRequest(script, sample);
}

function researchRequest(script: Script, sample: Dataset) {
  return { source: script.source, name: script.name, parameters: prepareScript(script, sample).inputs };
}

function strategyRevision(script: Script) {
  return JSON.stringify([chartScriptSourceIdentity(script.source), script.inputs]);
}

function selectedBacktestScript() {
  const id = reportPicker.value || lastReportedStrategy.get(backtestSlot);
  if (!id) return;
  if (!backtestSlot) {
    const script = scripts.find((item) => item.visible && item.id === id);
    return script && scriptSettingsKind(script) === 'strategy' ? script : undefined;
  }
  const config = multiChart.readBacktestScriptConfig(backtestSlot, id);
  if (!config) return;
  const base = secondaryScript(id);
  if (!base || scriptSettingsKind(base) !== 'strategy') return;
  return effectiveSecondaryScript(base, resolveChartScriptOverride(config.override, base.source));
}

function backtestStrategyIdentity() {
  const script = selectedBacktestScript();
  return script && { id: script.id, revision: strategyRevision(script) };
}

function backtestView() {
  return !backtestSlot || storedRun ? view : multiChart.readBacktestSource(backtestSlot)?.view;
}

function backtestSlotName(slot: BacktestSlot) {
  return slot ? t('副图 {slot}', { slot }) : t('主图');
}

function backtestSource(): { dataset: Dataset; selection?: MarketSelection; view?: typeof view } {
  if (!backtestSlot || storedRun) return { dataset: displayedDataset(), selection: storedRun ? undefined : marketSelection };
  const source = multiChart.readBacktestSource(backtestSlot);
  if (source) return source;
  const choice = multiChart.backtestCharts().find(({ slot }) => slot === backtestSlot);
  const dataset: Dataset = { name: choice?.selection.symbol ?? backtestSlotName(backtestSlot), candles: [],
    interval: choice ? marketPeriodSeconds(choice.selection.period) : 0, hasVolume: false, demo: choice?.selection.symbol === 'DEMO' };
  return { dataset };
}

function researchBacktestContext() {
  const source = backtestSource();
  const strategy = activePineStrategy();
  const main = [backtestSlotName(0), workingDataset().demo ? t('演示行情') : workingDataset().name].join(' · ');
  const choices = [{ id: '0', label: main }, ...multiChart.backtestCharts().map(({ slot, selection }) => ({
    id: String(slot), label: [backtestSlotName(slot), selection.symbol === 'DEMO' ? t('演示行情') : selection.symbol,
      t(marketPeriodLabel(selection.period))].join(' · '),
  }))];
  const chart = backtestSlot && !storedRun ? source.view : view;
  const range = chart?.chart.timeScale().getVisibleRange();
  const visibleRange = typeof range?.from === 'number' && typeof range.to === 'number' ? { from: range.from, to: range.to } : undefined;
  return { dataset: source.dataset, market: source.selection, run: storedRun, visibleRange,
    csvDatasetId: !storedRun && !backtestSlot && source.dataset.source === 'csv' ? currentCsvDatasetId : undefined,
    pine: strategy && { id: strategy.id, name: strategy.name,
      revision: strategyRevision(strategy), prepare: (sample: Dataset) => researchRequest(strategy, sample) },
    pineIdentity: storedRun ? undefined : backtestStrategyIdentity(),
    locked: busy || isResearchStudyLocked() || replay.isActive() || replay.isPicking(),
    chartSource: { id: String(backtestSlot), label: backtestSlotName(backtestSlot), choices,
      select: (id: string) => {
        if (busy || storedRun || replay.isPicking()) return;
        const next = choices.find((choice) => choice.id === id);
        if (next) openBacktestForChart(Number(next.id) as BacktestSlot);
      } },
  };
}

function refreshBacktestReport() {
  if (storedRun) return;
  if (backtestSlot && !multiChart.backtestCharts().some(({ slot }) => slot === backtestSlot)) backtestSlot = 0;
  const source = backtestSource();
  const reports: BacktestReportEntry[] = [];
  if (backtestSlot && source.view) {
    for (const { dataset, script, result } of secondaryResults.get(source.view)?.values() ?? []) {
      if (dataset === source.dataset && result.strategy) reports.push({ id: script.id, name: scriptSettingsName(script), result: result.strategy });
    }
  } else if (!backtestSlot) {
    for (const script of scripts) {
      const strategy = cached.get(script.id)?.strategy;
      if (script.visible && strategy) reports.push({ id: script.id, name: scriptSettingsName(script), result: strategy });
    }
  }
  report.update(reports, source.dataset, String(backtestSlot), backtestStrategies.get(backtestSlot));
  if (reportPicker.value) lastReportedStrategy.set(backtestSlot, reportPicker.value);
  layout.syncBacktest();
}

function refreshBacktestControls() {
  reportPicker.disabled = busy || Boolean(storedRun);
  research.update(busy || isResearchStudyLocked() || replay.isPicking(), storedRun, Boolean(researchScript()));
  researchViews.refresh();
}

function scheduleBacktestSampleRange(slot: BacktestSlot) {
  if (slot !== backtestSlot || find('backtest-panel').hidden || storedRun) return;
  window.clearTimeout(backtestSampleTimer);
  backtestSampleTimer = window.setTimeout(() => {
    if (slot === backtestSlot && !find('backtest-panel').hidden && !storedRun) researchViews.refreshSample();
  }, 120);
}

function scheduleBacktestRefresh() {
  if (backtestRefreshQueued) return;
  backtestRefreshQueued = true;
  queueMicrotask(() => {
    backtestRefreshQueued = false;
    refreshBacktestReport();
    refreshBacktestControls();
  });
}

function openBacktestForChart(slot: BacktestSlot, scriptId?: string) {
  if (storedRun || (slot && !multiChart.backtestCharts().some((chart) => chart.slot === slot))) return false;
  backtestSlot = slot;
  if (scriptId) backtestStrategies.set(slot, scriptId);
  refreshBacktestReport();
  refreshBacktestControls();
  layout.open('backtest');
  return true;
}

function workingDataset() {
  return study?.dataset ?? dataset;
}

function displayedDataset() {
  return storedRun?.dataset ?? workingDataset();
}

function displayedPrices() {
  const current = displayedDataset();
  return !study && !storedRun && provisional ? { ...current, candles: [...current.candles, provisional] } : current;
}

function focusBacktestTrade(target: BacktestTradeTarget, scope: 'pine' | ResearchTradeFocusScope) {
  const owner = backtestView();
  if ((busy && !storedRun) || (scope !== 'pine' && (storedRun?.id !== scope.runId || storedRun.snapshot_id !== scope.snapshotId))
    || !owner?.canFocusBacktestTrade(target)) return false;
  if (backtestSlot && !storedRun) {
    if (!multiChart.focusBacktestTrade(backtestSlot, target)) return false;
  } else {
    cancelPrimaryRange();
    chartTable.close(false);
    multiChart.revealPrimary();
    if (!view.focusBacktestTrade(target)) return false;
    find('chart').scrollIntoView({ block: 'nearest' });
  }
  if (focusedTrade && focusedTrade.view !== owner) focusedTrade.view.clearBacktestTradeFocus();
  focusedTrade = { scope, view: owner };
  return true;
}

function clearBacktestTrade(scope?: 'pine' | ResearchTradeFocusScope) {
  if (!focusedTrade) return;
  const { scope: active, view: owner } = focusedTrade;
  if (scope && scope !== active && (scope === 'pine' || active === 'pine' || scope.runId !== active.runId
    || scope.snapshotId !== active.snapshotId || scope.engine !== active.engine)) return;
  focusedTrade = undefined;
  owner.clearBacktestTradeFocus();
}

function updateStudyControls() {
  const archived = Boolean(storedRun);
  const picking = replay.isPicking();
  if (picking) chartTable.close(false);
  const replaying = replay.isReplaying() || study?.mode === 'replay';
  find<HTMLButtonElement>('open-stock-history').disabled = busy || archived || Boolean(study) || picking || replaying;
  switchToLongbridge.disabled = busy || archived || Boolean(study) || picking || replaying;
  updateMarketSourceCapabilities();
  if (!canReadLiveNews()) symbolNewsDialog?.close();
  symbolProfile?.refreshNews();
  const adjusted = study?.mode === 'forward';
  refreshPrimaryExchangeStatus();
  refreshPrimaryComparison();
  view.setCompanyEventSymbol(primaryCompanyEventSymbol());
  primaryPriceScale.refresh();
  const allCharts = replaying && replay.scope() === 'all';
  live.setPeriodEnabled(!archived && !picking && !replaying);
  multiChart.setBarCloseCountdownSuspended(archived || picking || replaying);
  multiChart.setReplayMode(allCharts);
  multiChart.suspend(archived || (replaying && !allCharts));
  const workspace = find('workspace');
  workspace.dataset.study = study?.mode ?? '';
  workspace.dataset.pickingReplay = String(picking);
  const badge = find('study-chart-badge');
  badge.textContent = adjusted ? '前复权历史' : study?.mode === 'replay' ? '历史回放' : '历史窗口';
  badge.hidden = !study || archived;
  find('market-form').inert = archived;
  find('watchlist-panel').inert = archived;
  find('chart-tools').inert = adjusted || picking || chartTable.isOpen();
  chartTableButton.disabled = picking;
  find<HTMLInputElement>('market-extended-sessions').disabled = archived;
  const goto = find<HTMLButtonElement>('go-to-chart-date');
  goto.disabled = archived || picking || (!replaying && !workingDataset().candles.length);
  goto.title = replaying ? '选择新的回放起点' : '跳到日期';
  const leave = find<HTMLButtonElement>('leave-chart-history');
  leave.hidden = archived || (!adjusted && study?.mode !== 'history') || picking;
  leave.disabled = busy;
  refreshPrimaryRange();
  forwardHistory.refresh();
}

function refreshPrimaryExchangeStatus() {
  primaryExchangeStatus?.setSymbol(!storedRun && !study && !replay.isActive() && !replay.isPicking()
    && (find('workspace-charts').dataset.focusedChart ?? '0') === '0'
    && !dataset.demo && dataset.name === marketSelection?.symbol ? dataset.name : undefined);
  refreshPrimaryBarClose();
}

function refreshPrimaryBarClose() {
  const candidate = !storedRun && !study && !replay.isActive() && !replay.isPicking() && !chartTable.isOpen() && live.isStreaming()
    && provisionalFromStream && !dataset.demo && dataset.name === marketSelection?.symbol;
  view.setBarCloseCountdownBar(candidate ? provisional : undefined);
}

function refreshPrimaryComparison() {
  const focused = find('workspace-charts').dataset.focusedChart;
  comparison.setDataset(displayedDataset(), Boolean(storedRun || study || replay.isPicking() || (focused && focused !== '0')));
}

function changeStudy(next?: ChartStudy) {
  if (study?.mode !== next?.mode || next?.mode !== 'replay') cancelPrimaryRange();
  report.clearTradeSelection();
  resetHistoryPagination();
  window.clearTimeout(marketTimer);
  marketTimer = undefined;
  study = next ? { ...next, candles: new Map(next.dataset.candles.map((bar) => [bar.time, bar])) } : undefined;
  watchlist.refreshMarketDetails();
  view.chart.clearCrosshairPosition();
  view.paneLegends.setTime();
  updateStudyControls();
}

function placeChartAt(bar: Candle, center: boolean) {
  const bars = displayedDataset().candles;
  const index = bars.findIndex(({ time }) => time === bar.time);
  if (index < 0) return;
  if (center) {
    const first = bars[Math.max(index - 45, 0)];
    const last = bars[Math.min(index + 35, bars.length - 1)];
    if (first.time !== last.time) view.chart.timeScale().setVisibleRange({ from: first.time, to: last.time });
  }
  view.anchorMarketCursor(bar);
  view.paneLegends.setTime(bar.time);
  showPrices(bar);
}

function openChartDate(mode: 'goto' | 'replay', rangeFirst = false) {
  if (storedRun || (mode === 'replay' && study?.mode === 'forward')) return false;
  const current = displayedDataset();
  const range = view.chart.timeScale().getVisibleLogicalRange();
  const middle = range && Math.round((range.from + range.to) / 2);
  const index = mode === 'replay' && study?.mode !== 'replay' && middle !== null
    ? Math.max(0, Math.min(current.candles.length - 1, middle)) : current.candles.length - 1;
  const time = current.candles[index]?.time;
  if (time === undefined) return false;
  const viewport = view.chart.timeScale().getVisibleRange();
  const visible = typeof viewport?.from === 'number' && typeof viewport.to === 'number' ? { from: viewport.from, to: viewport.to } : undefined;
  const opened = chartDate.open({ mode, time, intraday: current.interval < 86400, symbol: current.name,
    clock: chartClocks(current, timeAxes)[0],
    range: mode === 'goto' ? {
      ...chartCustomRangeDefaults(current, visible), clock: exchangeClock(current), initial: rangeFirst, resolve: goToPrimaryCustomRange,
    } : undefined,
  });
  if (opened) {
    cancelPrimaryRange();
    cancelPrimaryIntervalPosition();
    find('chart-navigation-status').textContent = '';
  }
  return opened;
}

async function goToChartDate(request: ChartDateRequest) {
  const expected = marketSelection;
  const raw = dataset;
  const current = request.mode === 'replay' ? (replaySource ?? workingDataset()) : workingDataset();
  const live = current.priceBasis ? current : raw;
  const { source, target, warning } = await findHistoricalBar(request.time, current, live, historyMarket(current), request.signal);
  while (busy && !request.signal.aborted) {
    await waitForWorkspaceIdle(request.signal);
  }
  request.signal.throwIfAborted();
  if (storedRun || marketSelection !== expected) throw new Error('当前标的或周期已切换。请重新选择日期。');
  if (request.mode === 'replay') {
    if (!pickReplayDate?.(source, target.bar.time)) throw new Error('暂时无法开始回放。请在当前计算结束后重试。');
    replaySource = source;
  } else {
    const liveBar = source === raw ? dataset.candles.find(({ time }) => time === target.bar.time) : undefined;
    const bar = liveBar ?? target.bar;
    if (source === displayedDataset() || (!study && liveBar)) placeChartAt(bar, true);
    else await exclusively(async () => {
      changeStudy(liveBar ? undefined : { mode: 'history', dataset: source });
      await renderWorkingChart(false);
      placeChartAt(bar, true);
    });
  }
  return { time: target.bar.time, boundary: target.boundary, warning };
}

async function goToPrimaryCustomRange(request: ChartDateRangeRequest) {
  const expected = marketSelection;
  const current = workingDataset();
  const live = current.priceBasis ? current : dataset;
  const { dataset: sample, first, last, warning } = await loadChartCustomRange(request, current, live, historyMarket(current));
  while (busy && !request.signal.aborted) await waitForWorkspaceIdle(request.signal);
  request.signal.throwIfAborted();
  if (storedRun || replay.isActive() || replay.isPicking() || marketSelection !== expected) {
    throw new Error('当前标的或周期已切换。请重新选择日期。');
  }

  const scale = view.chart.timeScale();
  const fit = () => {
    if (first.time !== last.time) scale.setVisibleRange({ from: first.time, to: last.time });
    else {
      const index = scale.timeToIndex(first.time);
      if (index !== null) scale.setVisibleLogicalRange({ from: index - 1, to: index + 1 });
    }
    multiChart.syncPrimaryRange();
  };
  const working = workingDataset();
  const keepsBounds = !study && sample === live && working.candles.some(({ time }) => time === first.time)
    && working.candles.some(({ time }) => time === last.time);
  if (sample === working || keepsBounds) fit();
  else await exclusively(async () => {
    request.signal.throwIfAborted();
    const previous = study;
    const viewport = scale.getVisibleLogicalRange();
    changeStudy(sample === dataset ? undefined : { mode: 'history', dataset: sample });
    try {
      await renderWorkingChart(false);
      request.signal.throwIfAborted();
      fit();
    } catch (error) {
      changeStudy(previous);
      await renderWorkingChart(false);
      if (viewport) scale.setVisibleLogicalRange(viewport);
      throw error;
    }
  });

  const clock = exchangeClock(sample);
  return { from: chartTradingDate(sample, first, clock), through: chartTradingDate(sample, last, clock),
    coarse: sample.interval > 86400, warning };
}

async function showReplayFrame(frame: Dataset, { source }: ReplayFrameMeta) {
  await exclusively(async () => {
    const scale = view.chart.timeScale();
    const from = scale.getVisibleLogicalRange();
    const width = from ? Math.min(180, Math.max(20, from.to - from.from)) : 78;
    changeStudy({ mode: 'replay', dataset: frame });
    await Promise.all([renderWorkingChart(false), multiChart.showReplayFrame(frame, source)]);
    const end = frame.candles.length - 1;
    if (end >= 0) scale.setVisibleLogicalRange({ from: Math.max(0, end + 3 - width), to: end + 3 });
  });
}

async function leaveStudy() {
  replaySource = undefined;
  pickReplayDate = undefined;
  if (!study) return;
  await exclusively(async () => {
    const resume = study?.mode === 'forward' ? forwardReturnRange : undefined;
    forwardReturnRange = undefined;
    changeStudy();
    find('chart-navigation-status').textContent = '';
    await renderWorkingChart(true);
    const start = dataset.candles[0]?.time;
    const end = dataset.candles.at(-1)?.time;
    if (resume && start !== undefined && end !== undefined && resume.to > start && resume.from < end) {
      view.chart.timeScale().setVisibleRange({
        from: Math.max(start, resume.from) as Candle['time'], to: Math.min(end, resume.to) as Candle['time'],
      });
    }
    showPrices(provisional ?? dataset.candles.at(-1));
  });
}

function openStoredRun(run: StoredRun) {
  if (isResearchStudyLocked() || replay.isPicking() || replay.isActive()) throw new Error('请先返回工作图，再打开历史回测。');
  cancelPrimaryRange();
  clearBacktestTrade();
  resetHistoryPagination();
  if (!storedRun) {
    returnView = { range: view.chart.timeScale().getVisibleLogicalRange(), reportSlot: backtestSlot,
      reportId: reportPicker.value, dirty: marketTimer !== undefined };
    window.clearTimeout(marketTimer);
    marketTimer = undefined;
  }
  storedRun = run;
  view.setCompanyEventSymbol(undefined);
  pickingAnchor = false;
  archivedCandles = new Map(run.dataset.candles.map((candle) => [candle.time, candle]));
  layout.enterArchive();
  view.restoreIndicatorPanePreferences({ order: [], collapsed: [] });
  view.setData(run.dataset);
  view.render([{ id: run.id, name: run.name, placement: 'auto', result: run.result }]);
  report.update([{ id: run.id, name: run.name, result: run.result.strategy }], run.dataset, 'archive');
  layout.syncBacktest();
  datasetInfo();
  view.chart.timeScale().fitContent();
}

function leaveStoredRun() {
  if (!storedRun) return;
  cancelPrimaryRange();
  clearBacktestTrade();
  const previous = returnView;
  storedRun = returnView = undefined;
  backtestSlot = 0;
  archivedCandles.clear();
  view.restoreIndicatorPanePreferences(presentation.indicatorPanes);
  setWorkingChartData();
  if (previous?.dirty) { cached.clear(); failed.clear(); }
  paint();
  if (previous?.range) view.chart.timeScale().setVisibleLogicalRange(previous.range);
  else view.chart.timeScale().fitContent();
  layout.leaveArchive();
  datasetInfo();
  if (previous) {
    backtestSlot = previous.reportSlot;
    if (previous.reportId) backtestStrategies.set(backtestSlot, previous.reportId);
    refreshBacktestReport();
  }
  showPrices(provisional ?? dataset.candles.at(-1));
  setBusy(false);
  if (previous?.dirty) {
    void doWork(async () => {
      await recalculateVisible();
      paint();
      refreshControls();
    });
  }
}

reportPicker.addEventListener('change', () => {
  if (!storedRun && !busy && reportPicker.value) {
    backtestStrategies.set(backtestSlot, reportPicker.value);
    lastReportedStrategy.set(backtestSlot, reportPicker.value);
  }
  refreshBacktestControls();
});
onLocaleChange(scheduleBacktestRefresh);

function showPrices(bar: Candle | undefined) {
  const dataset = displayedDataset();
  const phase = dataset.marketTradeSessions && bar?.tradeSession ? tradeSessionLabels[bar.tradeSession] : undefined;
  const phaseLabel = find('market-session-candle');
  phaseLabel.hidden = !phase;
  if (phase) {
    const text = t('所选 K 线：{session}', { session: t(phase) });
    if (phaseLabel.textContent !== text) phaseLabel.textContent = text;
  }
  priceStrip.replaceChildren();
  if (!bar) return;
  const time = dataset.interval >= 86400 ? new Date(bar.time * 1000).toISOString().slice(0, 10)
    : chartClocks(dataset, timeAxes).map((clock) => chartTimeLabel(bar.time, clock, dataset.interval < 60)).join(' / ');
  const stamp = phase ? `${time} · ${t(phase)}` : time;
  const format = (value: number) => value.toLocaleString(getLocale(), { maximumSignificantDigits: 10 });
  const values = [stamp, `${t('开')} ${format(bar.open)}`, `${t('高')} ${format(bar.high)}`,
    `${t('低')} ${format(bar.low)}`, `${t('收')} ${format(bar.close)}`];
  if (presentation.style === 'heikin-ashi') values.unshift(t('实际 K 线'));
  if (dataset.hasVolume) values.push(`${t('量')} ${format(bar.volume)}`);
  if (bar === provisional) values.push(t('未收盘'));
  for (const value of values) {
    const item = document.createElement('span');
    item.textContent = value;
    priceStrip.append(item);
  }
}

function updateChartInstrumentName(dataset: Dataset) {
  const instrument = !storedRun && watchlist.labelFor(dataset.name);
  view.setInstrumentLabel(instrument || undefined);
  find('dataset-title').textContent = instrument || (dataset.demo ? t(dataset.name) : dataset.name);
  find('chart-symbol-code').hidden = !instrument || instrument === dataset.name;
  find('chart-symbol-code').textContent = dataset.name;
}

function datasetInfo() {
  const dataset = displayedDataset();
  if (!storedRun && !study && !dataset.demo && dataset.candles.length && dataset.name === marketSelection?.symbol) {
    watchlist.rememberOpened(dataset.name);
  }
  multiChart.update();
  chartTools.setDataset(dataset.priceBasis === 'forward' ? undefined : dataset, { archived: Boolean(storedRun || study?.mode === 'replay') });
  updateChartInstrumentName(dataset);
  const profile = currentProfileSymbol();
  profileLauncher.hidden = !profile;
  symbolProfile?.follow(profile, profile ? watchlist.rawNameFor(profile) : undefined);
  find('sample-badge').hidden = !dataset.demo;
  resetButton.hidden = Boolean(storedRun || dataset.demo);
  find('refresh-market').hidden = !desktop || Boolean(dataset.stockData);
  find('market-session-strip').hidden = !dataset.marketTradeSessions;
  find('market-session-key').hidden = dataset.marketTradeSessions !== 'all';
  syncTimeAxisOptions(dataset);
  const { interval, candles } = dataset;
  const cadence = interval % 86400 === 0 ? `${interval / 86400} 日` : interval % 3600 === 0 ? `${interval / 3600} 小时`
    : interval % 60 === 0 ? `${interval / 60} 分钟` : `${interval} 秒`;
  const details = [t('{count} 根 K 线', { count: candles.length.toLocaleString(getLocale()) }),
    t(dataset.cadenceLabel ?? (dataset.demo ? cadence : `常见间隔 ${cadence}`))];
  if (dataset.marketTradeSessions) details.push(dataset.marketTradeSessions === 'all' ? '全时段' : '仅盘中');
  if (dataset.stockData) details.push(stockSourceLabel(dataset.stockData.source), stockPriceBasisLabel(dataset.stockData.priceBasis));
  if (dataset.priceBasis === 'forward') details.push('长桥前复权');
  else if (!storedRun && historyMarket(dataset)) details.push('不复权');
  if (interval < 86400) details.push(...chartClocks(dataset, timeAxes).map((clock) => clock.label));
  if (!dataset.hasVolume) details.push('无成交量');
  find('dataset-details').textContent = details.map((part) => t(part)).join(' · ');
  replay.refresh();
  updateStudyControls();
  researchViews.refresh();
  showPrices(candles.at(-1));
}

async function showDataset(next: Dataset, fit = true, signal?: AbortSignal) {
  if (signal?.aborted) return;
  pickingAnchor = false;
  provisional = undefined;
  provisionalFromStream = false;
  window.clearTimeout(marketTimer);
  marketTimer = undefined;
  dataset = next;
  const selectedSource: MarketDataSource = next.stockData?.source
    ?? (next.source === 'csv' ? 'csv' : marketSelection ? marketDataSourceState().source : 'longbridge');
  if (marketDataSourceState().source !== selectedSource) {
    selectMarketDataSource(selectedSource);
    symbolProfile?.close();
    symbolNewsDialog?.close();
  }
  if (next.demo) rememberDemoInterval(next.interval);
  else if (marketSelection) rememberDemoInterval();
  candlesByTime = new Map(dataset.candles.map((candle) => [candle.time, candle]));
  if (returnView) {
    returnView.range = null;
    returnView.dirty = true;
    return;
  }
  if (study) return;
  await renderWorkingChart(fit, !fit, signal);
  if (!signal?.aborted && intervalPosition && sameMarketSelection(intervalPosition.selection, marketSelection)) {
    if (restoreChartIntervalPosition(view, next, intervalPosition.anchor)) intervalPosition.cached = next;
  }
}

function historyMarket(data: Dataset) {
  if (desktop && marketSelection && data.source !== 'csv' && !data.demo && !data.priceBasis && data.name === marketSelection.symbol
    && data.interval === marketPeriodSeconds(marketSelection.period)
    && (data.marketTradeSessions ?? 'intraday') === (marketSelection.tradeSessions ?? 'intraday')) {
    return marketSelection;
  }
}

function cancelPrimaryIntervalPosition() {
  if (!intervalPosition) return;
  intervalPosition.abort.abort();
  intervalPosition = undefined;
  find('chart-navigation-status').textContent = '';
}

function beginPrimaryIntervalPosition(selection?: MarketSelection, enabled = false) {
  cancelPrimaryIntervalPosition();
  if (!enabled || !selection || !presentation.displayPreferences.keepHistoricalPosition || storedRun
    || (study && study.mode !== 'history') || replay.isActive() || replay.isPicking()) return;
  const data = workingDataset();
  const previous = historyMarket(data);
  if (!previous || previous.symbol !== selection.symbol || previous.period === selection.period) return;
  if (data.interval < 86400 && marketPeriodSeconds(selection.period) < 86400
    && (previous.tradeSessions ?? 'intraday') !== (selection.tradeSessions ?? 'intraday')) return;
  const anchor = captureChartIntervalPosition(view, displayedPrices(), study?.mode === 'history');
  if (anchor) intervalPosition = { selection, anchor, abort: new AbortController() };
}

async function completePrimaryIntervalPosition(chartSignal: AbortSignal) {
  const request = intervalPosition;
  if (!request) return;
  const { abort: { signal }, selection, anchor } = request;
  const current = () => intervalPosition === request && !signal.aborted && !chartSignal.aborted && !storedRun
    && sameMarketSelection(historyMarket(dataset), selection);
  const status = find('chart-navigation-status');
  try {
    if (!current() || restoreChartIntervalPosition(view, displayedPrices(), anchor)) return;
    status.textContent = t('正在读取原位置的历史行情…');
    const result: { dataset?: Dataset; warning?: string } = request.cached ? { dataset: request.cached }
      : await loadChartIntervalHistory(dataset, selection, anchor, signal);
    if (!current()) return;
    if (result.dataset) {
      changeStudy({ mode: 'history', dataset: result.dataset });
      await renderWorkingChart(false, false, chartSignal);
      if (!current()) return;
      if (!restoreChartIntervalPosition(view, workingDataset(), anchor)) {
        changeStudy();
        await renderWorkingChart(true, false, chartSignal);
        if (!current()) return;
        status.textContent = t('切换周期后未找到原历史位置。');
        return;
      }
    }
    status.textContent = result.warning ? t(result.warning) : '';
  } catch (error) {
    if (current()) status.textContent = t(marketError(error));
  } finally {
    if (intervalPosition === request) intervalPosition = undefined;
  }
}

function refreshPrimaryRange() {
  primaryRange.update({ ...rangeFeedback, pending: rangeRequest?.preset,
    disabled: busy || replay.isPicking() || (!displayedDataset().candles.length && !marketSelection) });
}

function cancelPrimaryRange() {
  rangeRequest?.abort.abort();
  rangeRequest = undefined;
  rangeFeedback = {};
  refreshPrimaryRange();
}

function fitPrimaryRange(preset: ChartRangePreset) {
  const bounds = chartRangeBounds(preset, displayedPrices());
  if (!bounds) return;
  const { first, last } = bounds;
  const scale = view.chart.timeScale();
  if (first.time !== last.time) scale.setVisibleRange({ from: first.time, to: last.time });
  else {
    const index = scale.timeToIndex(last.time);
    if (index !== null) scale.setVisibleLogicalRange({ from: index - 1, to: index + 1 });
  }
  multiChart.syncPrimaryRange();
  return bounds;
}

async function applyPrimaryRange(preset: ChartRangePreset) {
  if (busy || replay.isPicking()) return;
  const liveSelection = !storedRun && !study && !replay.isActive() ? historyMarket(dataset) : undefined;
  if (!liveSelection) {
    const bounds = fitPrimaryRange(preset);
    rangeFeedback = bounds?.covered ? { selected: preset } : { warning: '图表时间范围超出当前样本。' };
    refreshPrimaryRange();
    return;
  }

  const selection = live.selectionForPeriod(liveSelection.symbol, chartRangePeriods[preset]);
  const switching = !sameMarketSelection(liveSelection, selection);
  if (!switching && chartRangeBounds(preset, displayedPrices())?.covered) {
    fitPrimaryRange(preset);
    rangeFeedback = { selected: preset };
    refreshPrimaryRange();
    return;
  }

  resetHistoryPagination();
  const request = { preset, selection, abort: new AbortController() };
  const { signal } = request.abort;
  rangeRequest = request;
  rangeFeedback = {};
  refreshPrimaryRange();
  try {
    await exclusively(async () => {
      if (switching || !dataset.candles.length) await live.restore(selection);
      if (signal.aborted || !sameMarketSelection(historyMarket(dataset), selection)) return;
      const anchor = dataset.candles[0]?.time;
      if (anchor === undefined) {
        rangeFeedback = { warning: '当前周期没有可用的 K 线。', retry: preset };
        return;
      }
      // Use the provisional bar for the right edge while fetching only confirmed history.
      const result = await loadChartRangeHistory(preset, dataset, selection, signal, provisional);
      if (signal.aborted) return;
      const capacity = maxBars - dataset.candles.length;
      if (result.earlier.length && capacity > 0 && dataset.candles[0]?.time === anchor) {
        await prependWorkingHistory(dataset, result.earlier.slice(-capacity));
      }
      if (signal.aborted) return;
      const bounds = fitPrimaryRange(preset);
      rangeFeedback = bounds?.covered ? { selected: preset } : {
        warning: result.warning ?? '图表时间范围超出当前样本。', retry: result.retry ? preset : undefined,
      };
    });
  } catch (error) {
    if (!signal.aborted) {
      fitPrimaryRange(preset);
      rangeFeedback = { warning: '行情暂时无法加载，请重试。', retry: preset };
      historyStatus.title = marketError(error);
    }
  } finally {
    if (rangeRequest === request) {
      rangeRequest = undefined;
      refreshPrimaryRange();
    }
  }
}

function setWorkingChartData() {
  const data = displayedPrices();
  view.setCompanyEventSymbol(primaryCompanyEventSymbol());
  view.setData(data, { loadHistory: !storedRun && study?.mode !== 'replay' && Boolean(historyMarket(data)) });
  refreshPrimaryBarClose();
}

async function applyLiveMarketFrame(signal: AbortSignal, work: () => Promise<void>) {
  while ((busy || replay.isPicking()) && !signal.aborted) await waitForWorkspaceIdle(signal);
  if (!signal.aborted) await exclusively(work);
}

function waitForWorkspaceIdle(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      signal.removeEventListener('abort', done);
      workspaceEvents.removeEventListener('idle', done);
      resolve();
    };
    workspaceEvents.addEventListener('idle', done, { once: true });
    signal.addEventListener('abort', done, { once: true });
  });
}

function resetHistoryPagination() {
  historyPage.pending?.abort();
  view.resetHistoryGesture();
  historyPage = {};
  historyStatus.textContent = '';
  historyStatus.title = '';
}

async function prependWorkingHistory(current: Dataset, earlier: Candle[]) {
  window.clearTimeout(marketTimer);
  marketTimer = undefined;
  const extended = { ...current, candles: [...earlier, ...current.candles] };
  if (study) study.dataset = extended;
  else dataset = extended;
  const byTime = study?.candles ?? candlesByTime;
  for (const candle of earlier) byTime.set(candle.time, candle);
  view.preserveTimeViewport(setWorkingChartData);
  datasetInfo();
  await recalculateVisible();
  paint();
}

async function loadEarlierCandles() {
  const page = historyPage;
  if (storedRun || study?.mode === 'replay' || replay.isPicking() || replay.isActive()
    || rangeRequest || page.pending || page.exhausted || performance.now() < (page.retryAt ?? 0)) return;
  const current = workingDataset();
  const selection = historyMarket(current);
  const anchor = current.candles[0]?.time;
  if (!selection || anchor === undefined) return;
  const limit = Math.min(720, maxBars - current.candles.length);
  if (limit <= 0) {
    historyStatus.textContent = '已达到图表 K 线数量上限';
    return;
  }

  const pending = new AbortController();
  const { signal } = pending;
  page.pending = pending;
  historyStatus.textContent = '正在加载更早的 K 线…';
  historyStatus.title = '';
  let status = '';
  let warning = '';
  try {
    const result = await readChartHistoryPage(selection, anchor, limit, signal);
    while (busy && !signal.aborted) await waitForWorkspaceIdle(signal);
    const working = workingDataset();
    if (signal.aborted || working.candles[0]?.time !== anchor) return;
    const capacity = maxBars - working.candles.length;
    if (capacity <= 0) {
      status = '已达到图表 K 线数量上限';
      return;
    }
    const confirmed = result.candles.filter((bar) => bar.time < anchor);
    const earlier = confirmed.slice(-capacity);
    page.exhausted = result.exhausted && confirmed.length === earlier.length;
    warning = result.warning ?? '';
    if (earlier.length === capacity && !page.exhausted) status = '已达到图表 K 线数量上限';
    else if (page.exhausted) status = '已到最早可用的 K 线';
    else if (warning || earlier.length === 0) status = '历史行情加载失败，可继续拖动重试';
    if (!earlier.length) return;
    await exclusively(() => prependWorkingHistory(working, earlier));
  } catch (error) {
    status = '历史行情加载失败，可继续拖动重试';
    warning = marketError(error);
  } finally {
    if (!signal.aborted) {
      page.pending = undefined;
      page.retryAt = status && !page.exhausted ? performance.now() + 1500 : undefined;
      historyStatus.textContent = status;
      historyStatus.title = warning;
    }
  }
}

async function renderWorkingChart(fit: boolean, preserveViewport = false, signal?: AbortSignal) {
  cached.clear();
  failed.clear();
  const render = () => {
    setWorkingChartData();
    paint(true);
  };
  if (preserveViewport) view.preserveTimeViewport(render);
  else render();
  if (fit) {
    if (study) view.chart.timeScale().fitContent();
    else view.showLatestBars(workbenchPreferences().chartVisibleBars);
  }
  datasetInfo();
  await recalculateVisible(signal);
  if (signal?.aborted) return;
  paint();
  const error = failed.get(selected);
  message(error ?? notes.get(selected)?.join('\n') ?? '', error ? 'error' : '');
}

async function recalculateVisible(signal?: AbortSignal) {
  if (workingDataset().candles.length < 2) return;
  // Limit simultaneous workers on datasets with many saved scripts.
  for (const script of scripts) {
    if (signal?.aborted) return;
    if (script.visible) await calculate(script, signal);
  }
}

function scheduleMarketCalculation() {
  window.clearTimeout(marketTimer);
  marketTimer = window.setTimeout(() => {
    marketTimer = undefined;
    if (study) return;
    if (busy) {
      scheduleMarketCalculation();
      return;
    }
    const calculation = new AbortController();
    marketCalculation = calculation;
    void doWork(async () => {
      try {
        await recalculateVisible(calculation.signal);
        if (!calculation.signal.aborted) paint();
      } finally {
        if (marketCalculation === calculation) marketCalculation = undefined;
      }
    });
  }, 350);
}

function applyMarketUpdate({ candle, confirmed, sequence }: MarketUpdate) {
  const last = dataset.candles.at(-1);
  if (!Number.isFinite(candle.time) || (last && candle.time < last.time)) return;
  if (!confirmed && candle.time === last?.time) return;
  const previousProvisional = provisional;
  let removed = 0;
  if (!confirmed && previousProvisional && candle.time < previousProvisional.time) return;
  if (confirmed) {
    const candles = [...dataset.candles];
    if (last?.time === candle.time) candles[candles.length - 1] = candle;
    else candles.push(candle);
    removed = Math.max(0, candles.length - maxBars);
    for (const bar of candles.splice(0, removed)) candlesByTime.delete(bar.time);
    dataset = { ...dataset, candles };
    if (provisional && provisional.time <= candle.time) {
      provisional = undefined;
      provisionalFromStream = false;
    }
  } else {
    provisional = candle;
    provisionalFromStream = Boolean(sequence);
  }
  candlesByTime.set(candle.time, candle);
  if (study) return;
  if (returnView) {
    if (confirmed) returnView.dirty = true;
    if (returnView.range && removed) returnView.range = { from: returnView.range.from - removed, to: returnView.range.to - removed };
    return;
  }
  if (confirmed) scheduleMarketCalculation();
  const visible = provisional ? { ...dataset, candles: [...dataset.candles, provisional] } : dataset;
  if (removed || (previousProvisional && candle.time < previousProvisional.time)) {
    const range = view.chart.timeScale().getVisibleLogicalRange();
    setWorkingChartData();
    if (range) view.chart.timeScale().setVisibleLogicalRange({ from: range.from - removed, to: range.to - removed });
  } else view.updateCandle(visible, candle);
  refreshPrimaryBarClose();
  if (confirmed) datasetInfo();
  showPrices(provisional ?? dataset.candles.at(-1));
}

function setDataError(value = '') {
  dataError.textContent = value;
  dataError.hidden = !value;
}

find('load-pine').addEventListener('click', () => pineInput.click());
function resetPrimaryView() {
  cancelPrimaryIntervalPosition();
  cancelPrimaryRange();
  view.resetView();
  multiChart.syncPrimaryRange();
}
find('fit-chart').addEventListener('click', resetPrimaryView);
const gotoDate = find<HTMLButtonElement>('go-to-chart-date');
function runPrimaryDate(rangeFirst = false) {
  if (gotoDate.disabled) return false;
  if (!replay.isActive()) return openChartDate('goto', rangeFirst);
  if (rangeFirst) return false;
  void replay.openDate();
  return true;
}
gotoDate.addEventListener('click', () => runPrimaryDate());
find('leave-chart-history').addEventListener('click', () => {
  void leaveStudy().catch((error: Error) => { find('chart-navigation-status').textContent = error.message; });
});
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.code !== 'KeyG' || !event.altKey
    || event.ctrlKey || event.metaKey || event.shiftKey || document.querySelector('dialog[open]')
    || (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]'))) return;
  const slot = multiChart.activeSlot();
  const opened = slot && !replay.isActive() ? multiChart.quickActions(slot).run('date') : runPrimaryDate();
  if (opened) event.preventDefault();
});
find('latest-chart').addEventListener('click', () => {
  cancelPrimaryIntervalPosition();
  cancelPrimaryRange();
  view.cancelChartNavigation();
  view.chart.timeScale().scrollToRealTime();
  multiChart.syncPrimaryRange();
});
tradeMarkers.addEventListener('click', () => {
  applyChartPresentation({ ...presentation, tradeMarkers: !presentation.tradeMarkers });
});
candleDetails.addEventListener('click', () => {
  applyChartPresentation({ ...presentation, candleDetails: !presentation.candleDetails });
});
function openNewScript(kind?: 'indicator' | 'strategy') {
  if (busy || !canConfigureWorkingScript() || document.querySelector('dialog[open]')) return;
  selectScript();
  if (kind) {
    const name = t(kind === 'indicator' ? '未命名指标' : '未命名策略');
    setEditorName(name);
    source.load(`//@version=6\n${kind}(${JSON.stringify(name)})\nplot(close)\n`);
  }
  layout.open('pine');
  scriptName.focus();
  scriptName.select();
}

find('add-indicator').addEventListener('click', () => openNewScript('indicator'));
find('add-strategy').addEventListener('click', () => openNewScript('strategy'));
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-range]')) {
  button.addEventListener('click', () => {
    cancelPrimaryIntervalPosition();
    cancelPrimaryRange();
    view.showLatestBars(Number(button.dataset.range));
    multiChart.syncPrimaryRange();
  });
}
for (const event of ['pointerdown', 'wheel']) {
  find('chart').addEventListener(event, () => {
    cancelPrimaryIntervalPosition();
    if (rangeRequest || rangeFeedback.selected) cancelPrimaryRange();
  }, { passive: true });
}
find('chart').addEventListener('keydown', (event) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) cancelPrimaryIntervalPosition();
});
resetButton.addEventListener('click', () => {
  setDataError();
  releaseExternalChart();
  currentCsvDatasetId = undefined;
  live.pause();
  void doWork(() => showDataset(makeDemo(demoInterval)));
});
workspaceEvents.addEventListener('idle', () => queueMicrotask(flushDemoInterval));

pickAnchor.addEventListener('click', () => {
  pickingAnchor = !pickingAnchor && Boolean(activeAnchor());
  if (pickingAnchor) {
    chartTable.close(false);
    chartTools.selectCursor();
  }
  refreshParameters();
  message(pickingAnchor ? '在主图点击起始 K 线和价格。收盘价下方选择做多止损，上方选择做空止损。' : '');
  if (pickingAnchor) find('chart').scrollIntoView({ block: 'center' });
});

pineInput.addEventListener('change', () => {
  const file = pineInput.files?.[0];
  pineInput.value = '';
  if (!file) return;
  void doWork(async () => {
    if (file.size > maxScriptSize * 4) throw new Error('脚本超过当前版本的长度上限');
    const text = await file.text();
    selectScript();
    layout.open('pine');
    setEditorName(file.name.replace(/\.(pine|txt)$/i, '').slice(0, scriptName.maxLength));
    source.load(text);
    message('已打开源码。点击运行以画到图上。');
  });
});

async function commitScript(script: Script, provenance?: LibraryEntry, keepEditorHistory = false, check?: () => Promise<void>) {
  message('正在本地计算…');
  const result = await executeScript(script);
  if (check) await check();
  const kind = result.strategy ? 'strategy' : script.kind ?? pineScriptKind(script.source) ?? 'indicator';
  const previous = scripts.find((item) => item.id === script.id);
  const previousKind = previous?.kind ?? (previous && pineScriptKind(previous.source));
  provenance ??= libraryEntries.find((entry) => entry.id === script.originId);
  const local = !script.presetId && (!script.originId || script.originId.startsWith('local:'));
  const entry: LibraryEntry | undefined = local ? {
    id: script.originId ?? `local:${script.id}`, name: script.name, source: script.source, kind,
    sourceUrl: provenance?.sourceUrl, author: provenance?.author, license: provenance?.license,
  } : undefined;
  script = { ...script, kind, originId: entry?.id ?? script.originId };
  cached.set(script.id, result);
  failed.delete(script.id);
  scripts = previous
    ? scripts.map((item) => item.id === script.id ? script : item) : [...scripts, script];
  selected = script.id;
  paint();
  selectScript(script, keepEditorHistory);
  if (!previous?.visible || previousKind !== kind) scriptSidebar.revealActive(kind, script.id);
  if (result.strategy) openBacktestForChart(0, script.id);
  if (entry) rememberLibraryEntry(entry);
  const warning = await saveScripts(entry ? [entry] : []);
  const detail = [...(notes.get(script.id) ?? []), warning].filter(Boolean).join('\n');
  message(detail || (result.strategy ? '回测完成。成交与净值已更新。' : '脚本已应用'), warning ? 'error' : detail ? '' : 'success');
  return warning;
}

function applyScript(inputs?: Script['inputs']) {
  void doWork(async () => {
    const previous = scripts.find((script) => script.id === selected);
    const code = editorSource(editingLibrarySource?.source ?? previous?.source);
    const sameSource = previous?.source === code;
    const origin = previous?.originId ?? (previous?.presetId ? `preset:${previous.presetId}` : undefined);
    const provenance = editingLibrarySource ?? libraryEntries.find((entry) => entry.id === origin);
    const savedDraft = editingLibrarySource?.source === code ? editingLibrarySource : undefined;
    const storedOrigin = savedDraft?.id ?? previous?.originId ?? editingLibrarySource?.id;
    const script: Script = {
      id: previous?.id ?? crypto.randomUUID(),
      name: readEditorName().trim() || `本地脚本 ${scripts.length + 1}`,
      source: code,
      placement: position.value as Placement,
      visible: true,
      presetId: savedDraft ? libraryPresetId(savedDraft) : sameSource ? previous?.presetId : undefined,
      originId: sameSource || savedDraft || storedOrigin?.startsWith('local:') ? storedOrigin : undefined,
      kind: pineScriptKind(code),
      inputs: sameSource ? inputs ?? previous?.inputs : undefined,
      plotStyles: sameSource ? previous?.plotStyles : undefined,
    };
    await commitScript(script, provenance, true);
  });
}

find('save-pine-to-library').addEventListener('click', () => {
  void doWork(async () => {
    const chartScript = scripts.find((script) => script.id === selected);
    const originId = chartScript?.originId ?? (chartScript?.presetId ? `preset:${chartScript.presetId}` : undefined);
    const prior = editingLibrarySource ?? libraryEntries.find((entry) => entry.id === originId);
    const code = editorSource(editingLibrarySource?.source ?? chartScript?.source ?? prior?.source);
    if (code.length > maxScriptSize) throw new Error('脚本超过当前版本的长度上限');
    const kind = pineScriptKind(code);
    if (!kind || code.includes('\0')) throw new Error('请粘贴包含 indicator()、study() 或 strategy() 声明的完整 Pine 源码。');
    const name = readEditorName().trim() || t(kind === 'strategy' ? '未命名策略' : '未命名指标');
    if (prior?.source === code && prior.name === name) {
      if (!prior.builtin) revealSavedScript(prior);
      message('这份源码已在脚本库中。', 'success');
      return;
    }
    let entry: LibraryEntry;
    try {
      entry = await saveLibraryEntry({
        id: prior?.id.startsWith('local:') ? prior.id : `local:${crypto.randomUUID()}`,
        name, source: code, kind, sourceUrl: prior?.sourceUrl, author: prior?.author, license: prior?.license,
      });
    } catch {
      throw new Error('保存脚本失败，可以在编辑器中重试。');
    }
    editingLibrarySource = entry;
    setEditorName(entry.name, libraryPresetId(entry));
    rememberLibraryEntry(entry);
    revealSavedScript(entry);
    message(kind === 'strategy' ? '策略已保存到脚本库。' : '指标已保存到脚本库。', 'success');
  });
});

runButton.addEventListener('click', () => applyScript());

function addPreset(preset: Preset) {
  const option = new Option(t(preset.name), preset.id);
  examplePicker.add(option);
  const item = document.createElement('div');
  const label = document.createElement('label');
  const input = document.createElement('input');
  const name = document.createElement('span');
  item.className = 'preset';
  item.dataset.scriptMatchId = `preset:${preset.id}`;
  const updateLabel = () => {
    name.textContent = option.text = t(preset.name);
    item.dataset.search = `${name.textContent} ${preset.name} ${preset.author ?? ''} ${preset.id}`.toLocaleLowerCase();
  };
  updateLabel();
  onLocaleChange(updateLabel);
  input.type = 'checkbox';
  presetChecks.set(preset.id, input);
  const conditions = [preset.hint, preset.volume ? '需要成交量' : '', preset.minBars ? `默认约需 ${preset.minBars} 根 K 线` : ''].filter(Boolean);
  if (conditions.length) label.title = conditions.join(' · ');
  input.addEventListener('change', () => {
    const enable = input.checked;
    const script = scripts.find((item) => item.presetId === preset.id);
    void doWork(async () => {
      if (!enable && script) {
        script.visible = false;
        paint();
        const storageStatus = await saveScripts();
        if (storageStatus) message(storageStatus);
        return;
      }
      await attachPreset(preset, script);
    });
  });
  label.append(input, name);
  item.append(label);
  item.append(createScriptFavoriteButton(`preset:${preset.id}`));
  if (preset.sourceUrl) {
    const link = document.createElement('a');
    link.href = preset.sourceUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = '↗';
    link.setAttribute('aria-label', `${preset.name}原始发布页，作者 ${preset.author}`);
    link.title = `${preset.author} · ${preset.license ?? 'MPL 2.0'}`;
    item.append(link);
  }
  const group = preset.sourceUrl ? preset.kind === 'strategy' ? 'strategy-presets' : 'indicator-presets'
    : preset.kind === 'strategy' ? 'builtin-strategy-presets' : 'builtin-indicator-presets';
  find(group).append(item);
}
examples.forEach(addPreset);

const publishedPresets = new Map(examples.flatMap((preset) => {
  const publication = preset.sourceUrl && parseTradingViewScriptUrl(preset.sourceUrl);
  return publication ? [[publication.id, preset] as const] : [];
}));

const scriptSearch = find<HTMLInputElement>('preset-search');
const scriptSidebar = createScriptSidebar((entryId) => {
  const entry = scriptCatalogEntry(entryId);
  if (!entry?.source) return;
  const script = libraryChartScript(entry);
  if (script?.source === entry.source) return script.visible ? 'visible' : 'hidden';
}, (url) => {
  if (find<HTMLButtonElement>('import-tradingview-script').disabled) return;
  showImportResult();
  scriptImport.open({ url, opener: scriptSearch });
});
onLocaleChange(() => {
  if (defaultEditorName !== undefined) scriptName.value = t(defaultEditorName);
  renderList();
  scriptSidebar.filter();
  refreshScriptFavoriteButtons();
});

const importStatus = find('script-import-result');
const importFallback = document.createElement('button');
importFallback.type = 'button';
importFallback.className = 'button subtle script-import-fallback';
importFallback.textContent = '添加工作台适配版';
importFallback.hidden = true;
importStatus.after(importFallback);

function showImportResult(text = '', outcome = 'success', fallback?: Preset) {
  importStatus.hidden = !text;
  importStatus.textContent = text;
  importStatus.dataset.state = outcome;
  importFallback.hidden = !fallback;
  importFallback.onclick = fallback ? () => {
    void doWork(async () => {
      try {
        const warning = await attachPreset(fallback, scripts.find((item) => item.presetId === fallback.id));
        showImportResult(warning || '源码已入库，图表已添加工作台适配版。', warning ? 'error' : 'success');
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const text = [t('工作台适配版运行失败。'), t(detail)].filter(Boolean).join(' ');
        showImportResult(text, 'error', fallback);
        message(text, 'error');
      }
    });
  } : null;
}

function attachPreset(preset: Preset, current?: Script) {
  return commitScript(current ? { ...current, visible: true } : {
    id: crypto.randomUUID(), name: preset.name, source: preset.source, presetId: preset.id, kind: preset.kind,
    placement: 'auto', visible: true,
  });
}

function openSecondaryTradingViewImport(slot: ChartSlot, opener?: HTMLElement, url?: string) {
  if (busy || !canConfigureWorkingScript()) {
    message('请完成当前图表操作后重试。', 'error');
    return false;
  }
  showImportResult();
  return scriptImport.open({ slot, opener, url });
}

function openTradingViewImportForActiveChart(opener?: HTMLElement, url?: string, slot = multiChart.activeSlot()) {
  if (busy || !canConfigureWorkingScript() || document.querySelector('dialog[open]')) return false;
  if (slot) {
    if (!multiChart.quickActions(slot).canRun('indicators')) return false;
    return openSecondaryTradingViewImport(slot, opener, url);
  }
  ensureIndicatorLibraryVisible();
  showImportResult();
  return scriptImport.open({ url, opener: opener ?? find('import-tradingview-script') });
}

function revealSavedScript(entry: LibraryEntry) {
  ensureIndicatorLibraryVisible();
  scriptSidebar.revealLibraryEntry(entry);
}

find('import-tradingview-script').addEventListener('click', () => showImportResult());
const scriptImportBridge = desktopBridge;
const scriptImport = createScriptImport(find('import-tradingview-script'), {
  lookup(publicationId) {
    return libraryEntries.find((entry) => entry.id === `tv:${publicationId}`);
  },
  fetchPublished: scriptImportBridge
    ? (publicationId) => scriptImportBridge.core.invoke<PublishedScript>('fetch_tradingview_script', { publicationId })
    : undefined,
  async save({ publicationId, ...draft }, attachToChart, slot, sourceBlocker) {
    if (busy || storedRun) throw new Error(t('请完成当前图表操作后重试。'));
    await exclusively(async () => {
      let id = `tv:${publicationId}`;
      const existing = libraryEntries.find((entry) => entry.id === id);
      let code = draft.source.trim() ? draft.source : '';
      // Keep the publication's saved source when the user pastes a modified copy.
      if (existing?.source && code && existing.source !== code) {
        // Textareas normalize line endings. Reuse the matching entry's original bytes.
        const displayed = code.replace(/\r\n?/g, '\n');
        if (existing.source.replace(/\r\n?/g, '\n') === displayed) {
          code = existing.source;
        } else {
          const matching = libraryEntries.find((entry) => entry.id.startsWith('local:') && entry.sourceUrl
            && parseTradingViewScriptUrl(entry.sourceUrl)?.id === publicationId
            && entry.source.replace(/\r\n?/g, '\n') === displayed);
          id = matching?.id ?? `local:${crypto.randomUUID()}`;
          if (matching) code = matching.source;
        }
      }
      const entry = await saveLibraryEntry({ ...draft, id, source: code });
      if (parseTradingViewScriptUrl(scriptSearch.value)?.id === publicationId) scriptSearch.value = '';
      rememberLibraryEntry(entry);
      if (!slot || !code || !attachToChart) revealSavedScript(entry);
      else if (!find('indicator-panel').hidden) scriptSidebar.revealLibraryEntry(entry);
      if (!code) {
        const confirmation = entry.source ? '这条链接已收录，源码可从脚本库打开。'
          : entry.sourceAccess === 'unavailable' ? '已保存发布链接。补充有权使用的源码后可添加到图表。'
          : '已保存链接，可稍后补充源码。';
        showImportResult(confirmation);
        if (slot) message(confirmation, 'success');
        return;
      }
      if (sourceBlocker) {
        const confirmation = `${t('原始源码已入库，适配后可运行。')} ${t(sourceBlocker)}`;
        showImportResult(confirmation, 'warning', slot ? undefined : publishedPresets.get(publicationId));
        if (slot) message(confirmation);
        return;
      }
      if (!attachToChart) {
        const confirmation = entry.kind === 'strategy' ? '策略已保存到脚本库。' : '指标已保存到脚本库。';
        showImportResult(confirmation);
        if (slot) message(confirmation, 'success');
        return;
      }
      if (slot) await addLibraryEntryToSecondaryChart(entry, slot);
      else await addLibraryEntryToChart(entry);
    });
  },
});

function editLibraryEntry(entry: LibraryEntry) {
  if (!entry.source && entry.sourceUrl) {
    showImportResult();
    scriptImport.open({ url: entry.sourceUrl, focusSource: true });
    return;
  }
  const attached = libraryChartScript(entry);
  const code = attached?.source === entry.source ? attached : undefined;
  selectScript(code);
  if (!code) {
    editingLibrarySource = entry;
    setEditorName(entry.name, libraryPresetId(entry));
    source.load(entry.source);
  }
  layout.open('pine');
  source.focus();
}

function describeAgentScript(entry: LibraryEntry) {
  return { script_id: entry.id, name: entry.name, kind: entry.kind ?? null, builtin: Boolean(entry.builtin),
    source_url: entry.sourceUrl ?? null, author: entry.author ?? null, license: entry.license ?? null,
    source_access: entry.source.trim() ? 'available' : entry.sourceAccess ?? 'unknown' };
}

function agentCompatibility(entry: LibraryEntry) {
  return entry.source.trim() ? pineSourceBlocker(entry.source) ?? null : null;
}

function agentCharts() {
  return multiChart.agentCharts().map(({ slot, selection, scriptIds }) => ({ slot, symbol: selection.symbol,
    period: selection.period, trade_sessions: selection.tradeSessions ?? 'intraday',
    scripts: slot === 0 ? scripts.map((script) => ({ instance_id: script.id, script_id: catalogIdentity(script) ?? null,
      name: script.name, kind: script.kind ?? pineScriptKind(script.source), visible: script.visible }))
      : scriptIds.map((id) => {
        const script = secondaryScript(id);
        return { instance_id: id, script_id: script && catalogIdentity(script) || null, name: script?.name ?? id,
          kind: script?.kind ?? null, visible: true };
      }) }));
}

function checkAgentWorkspace(allowArchive = false) {
  if (busy || study || (!allowArchive && storedRun) || replay.isActive() || replay.isPicking() || pickingAnchor
    || chartTools.isInteracting() || document.querySelector('dialog[open]')) {
    throw new AgentOperationError('workspace_locked', '请完成当前操作并返回工作图，然后重试。');
  }
}

async function hideAgentChartScript(slot: AgentChartSlot, id: string) {
  if (slot !== 0) {
    const hidden = await multiChart.hideChartScript(slot, id);
    if (!hidden) throw new AgentOperationError('script_not_found', '目标副图没有该脚本实例。');
    return hidden.persisted;
  }
  const script = scripts.find((item) => item.id === id);
  if (!script) throw new AgentOperationError('script_not_found', '主图没有该脚本实例。');
  if (!script.visible) return true;
  script.visible = false;
  paint();
  return !await saveScripts();
}

async function showAgentChartScript(slot: AgentChartSlot, entry: LibraryEntry, check: () => Promise<void>) {
  const blocker = agentCompatibility(entry);
  if (!entry.source.trim() || blocker) {
    throw new AgentOperationError('script_unavailable', blocker ?? '这个脚本条目只有发布链接。');
  }
  if (slot !== 0) {
    if (!multiChart.readBacktestSource(slot)) throw new AgentOperationError('market_not_ready', '目标副图尚无可用行情。');
    const attached = await multiChart.attachLibraryScript(slot, entry.id, true);
    if (!attached) throw new AgentOperationError('chart_unavailable', '目标副图当前不可用。');
    if (attached.issue) throw new AgentOperationError('script_run_failed', attached.issue);
    if (entry.kind === 'strategy') openBacktestForChart(slot, attached.scriptId);
    return { instance_id: attached.scriptId, persisted: attached.persisted };
  }
  if (workingDataset().candles.length < 2) throw new AgentOperationError('market_not_ready', '主图尚无可用行情。');
  const current = libraryChartScript(entry);
  const id = current?.id ?? crypto.randomUUID();
  const warning = await commitScript({ id, source: entry.source, name: entry.name, originId: entry.id, kind: entry.kind,
    presetId: libraryPresetId(entry), visible: true, placement: current?.placement ?? 'auto',
    inputs: current?.source === entry.source ? current.inputs : undefined,
    plotStyles: current?.source === entry.source ? current.plotStyles : undefined }, entry, false, check);
  return { instance_id: id, persisted: !warning };
}

async function importAgentScript(raw: string, check: () => Promise<void>) {
  const item = parseTradingViewScriptUrl(raw);
  if (!item) throw new AgentOperationError('invalid_publication', '请输入公开的 TradingView 脚本发布链接。');
  const id = `tv:${item.id}`;
  const existing = scriptCatalogEntry(id);
  if (existing?.source || existing?.sourceAccess) {
    return { ...describeAgentScript(existing), compatibility_issue: agentCompatibility(existing), reused: true };
  }
  let published: PublishedScript;
  let fetchStatus = 'ok';
  try {
    published = await scriptImportBridge!.core.invoke<PublishedScript>('fetch_tradingview_script', { publicationId: item.id });
  } catch (error) {
    const reason = typeof error === 'string' ? error : '';
    if (!['sourceUnavailable', 'networkError', 'unexpectedResponse', 'sourceTooLarge'].includes(reason)) {
      throw new AgentOperationError('publication_error', reason || '无法获取 TradingView 发布。');
    }
    fetchStatus = reason;
    published = { name: existing?.name ?? `TradingView ${item.id}`, source: '' };
  }
  await check();
  const entry = await saveLibraryEntry({ ...published, id, sourceUrl: item.url });
  rememberLibraryEntry(entry);
  return { ...describeAgentScript(entry), compatibility_issue: agentCompatibility(entry), fetch_status: fetchStatus, reused: false };
}

async function handleAgentRequest(request: AgentRequest, check: () => Promise<void>) {
  switch (request.method) {
    case 'get_chart_workspace':
      return { mode: storedRun ? 'archive' : replay.isActive() || replay.isPicking() ? 'replay' : study ? 'study' : 'working',
        active_slot: multiChart.activeSlot(), run_id: storedRun?.id ?? null, charts: agentCharts() };
    case 'list_watchlist_scopes': {
      const { active, scopes } = watchlist.researchScopes();
      return { active_scope_id: active, ...agentPage(scopes.map(({ id, name, symbols }) =>
        ({ id, name, symbol_count: symbols.length })), request.args) };
    }
    case 'read_watchlist': {
      const { active, scopes } = watchlist.researchScopes();
      const scope = scopes.find(item => item.id === (request.args.scope_id ?? active));
      if (!scope) throw new AgentOperationError('watchlist_scope_not_found', '找不到指定的自选范围。');
      return { scope_id: scope.id, name: scope.name, ...agentPage(scope.symbols.map(({ symbol, name, assetKind }) =>
        ({ symbol, name, asset_kind: assetKind })), request.args) };
    }
    case 'read_screener_result': {
      const { kind } = request.args;
      if (kind === 'stock') {
        const snapshot = stockScreener?.researchResult();
        if (!snapshot?.result) return { kind, view_status: snapshot?.view_status ?? 'unavailable', result: null };
        const { page, ...completed } = snapshot.result;
        const { rows, ...provider } = page;
        return { kind, view_status: snapshot.view_status, result: { ...completed, provider, ...agentPage(rows, request.args) } };
      }
      const snapshot = pineScreener?.researchResult();
      if (!snapshot?.result) return { kind, view_status: snapshot?.view_status ?? 'unavailable', result: null };
      const { scan, ...completed } = snapshot.result;
      const inputs = scan.inputs.map(({ id, title, value }) => ({ id, title, value }));
      const rows = scan.rows.map(({ symbol, warnings, error, ...item }) => ({
        ...item, symbol: symbol.symbol, name: symbol.name, warnings: warnings.slice(0, 10).map(value => value.slice(0, 520)),
        ...(error && { error: error.slice(0, 520) }),
      }));
      return { kind, view_status: snapshot.view_status, result: { ...completed, inputs, columns: scan.columns, ...agentPage(rows, request.args) } };
    }
    case 'list_observations': {
      if (!desktopBridge) throw new AgentOperationError('desktop_unavailable', '本机观察服务不可用。');
      const [snapshot, monitor] = await Promise.all([
        desktopBridge.core.invoke<ScriptAlertSnapshot>('list_script_alerts', {}),
        desktopBridge.core.invoke<string>('get_script_alert_monitor_status', {}),
      ]);
      await check();
      const rules = snapshot.rules.filter(rule => rule.draftOrigin).map(rule => ({
        rule_id: rule.id, name: rule.scriptName, status: rule.status, revision: rule.revision,
        market: rule.market, origin: rule.draftOrigin, last_bar_time: rule.lastBarTime ?? null,
        created_at: rule.createdAt, updated_at: rule.updatedAt, last_triggered_at: rule.lastTriggeredAt ?? null,
      }));
      return { monitor_status: monitor, ...agentPage(rules, request.args) };
    }
    case 'list_pine_scripts': {
      const { kind, limit = 20, offset = 0 } = request.args;
      const query = request.args.query?.trim().toLowerCase();
      const entries = [...presetEntries, ...libraryEntries.filter((item) => !item.builtin)].filter((entry) =>
        (!kind || entry.kind === kind) && (!query || [entry.id, entry.name, entry.author]
          .some((field) => field?.toLowerCase().includes(query))));
      const from = offset ?? 0;
      const to = from + (limit ?? 20);
      return { scripts: entries.slice(from, to).map(describeAgentScript), total: entries.length, next_offset: to < entries.length ? to : null };
    }
    case 'get_pine_script': {
      const entry = scriptCatalogEntry(request.args.script_id);
      if (!entry) throw new AgentOperationError('script_not_found', '脚本库里找不到该 ID。');
      return { ...describeAgentScript(entry), source: entry.source || null, compatibility_issue: agentCompatibility(entry) };
    }
    case 'set_chart_market': {
      checkAgentWorkspace();
      const { slot, symbol, period, trade_sessions } = request.args;
      const selection = makeMarketSelection(symbol, period, trade_sessions ?? 'intraday');
      if (trade_sessions === 'all' && selection.tradeSessions !== 'all') {
        throw new AgentOperationError('invalid_market_session', '仅美股盘中周期支持全时段行情。');
      }
      const secondary = slot === 0 ? undefined : multiChart.quickActions(slot);
      if (secondary && !secondary.canRun('symbol')) throw new AgentOperationError('chart_unavailable', '目标副图当前不可修改。');
      if (secondary && agentCharts()[0].symbol === 'DEMO') {
        throw new AgentOperationError('market_not_ready', '请先把主图从演示行情切换到市场标的。');
      }
      const changed = multiChart.setChartMarket(slot, selection);
      if (!changed) throw new AgentOperationError('chart_unavailable', '找不到可用目标图槽。');
      return { status: 'submitted', charts: changed.map(({ slot, selection }) => ({ slot, symbol: selection.symbol,
        period: selection.period, trade_sessions: selection.tradeSessions ?? 'intraday' })) };
    }
    case 'save_pine_indicator':
      checkAgentWorkspace();
      return exclusively(async () => {
        const { name, source: code } = request.args;
        if (pineScriptKind(code) !== 'indicator') throw new AgentOperationError('invalid_indicator', '需要一份完整的 Pine 指标源码。');
        const entry = await saveLibraryEntry({ id: `local:${crypto.randomUUID()}`, name: name.trim(), source: code, kind: 'indicator' });
        rememberLibraryEntry(entry);
        return { ...describeAgentScript(entry), compatibility_issue: agentCompatibility(entry) };
      });
    case 'set_chart_script': {
      checkAgentWorkspace();
      const { slot, action, script_id, hide_instance_id } = request.args;
      if (slot !== 0 && !multiChart.quickActions(slot).canRun('indicators')) {
        throw new AgentOperationError('chart_unavailable', '目标副图当前不可修改。');
      }
      return exclusively(async () => {
        if (action === 'hide') return { slot, instance_id: script_id, visible: false, persisted: await hideAgentChartScript(slot, script_id) };
        const entry = scriptCatalogEntry(script_id);
        if (!entry) throw new AgentOperationError('script_not_found', '脚本库里找不到该 ID。');
        if (hide_instance_id && !agentCharts().find((chart) => chart.slot === slot)?.scripts.some((item) => item.instance_id === hide_instance_id)) {
          throw new AgentOperationError('script_not_found', '目标图表找不到需替换的脚本实例。');
        }
        const result = await showAgentChartScript(slot, entry, check);
        let hidden: string | null = null;
        if (hide_instance_id && result.instance_id !== hide_instance_id) {
          await check();
          result.persisted = (await hideAgentChartScript(slot, hide_instance_id)) && result.persisted;
          hidden = hide_instance_id;
        }
        return { slot, ...result, visible: true, hidden_instance_id: hidden };
      });
    }
    case 'import_tradingview_script':
      checkAgentWorkspace();
      return exclusively(() => importAgentScript(request.args.url, check));
    case 'open_run':
      checkAgentWorkspace(true);
      return exclusively(async () => {
        const run = await invokeResearch<StoredRun>('get_stored_run', { run_id: request.args.run_id });
        await check();
        openStoredRun(run);
        return { run_id: run.id, snapshot_id: run.snapshot_id };
      });
  }
}

function libraryPresetId(entry: LibraryEntry) {
  if (entry.builtin && entry.id.startsWith('preset:')) return entry.id.slice('preset:'.length);
  if (entry.id.startsWith('local:')) return;
  const publication = entry.sourceUrl && parseTradingViewScriptUrl(entry.sourceUrl);
  const verified = publication && publishedPresets.get(publication.id);
  return verified && verified.source === entry.source ? verified.id : undefined;
}

function libraryChartScript(entry: LibraryEntry) {
  const presetId = libraryPresetId(entry);
  return scripts.find((script) => script.originId === entry.id || (presetId && script.presetId === presetId));
}

async function addLibraryEntryToSecondaryChart(entry: LibraryEntry, slot: ChartSlot) {
  function report(text: string, tone = 'success') {
    showImportResult(text, tone);
    message(text, tone);
  }
  try {
    const attachment = await multiChart.attachLibraryScript(slot, entry.id);
    if (!attachment) {
      report('源码已入库。目标副图当前不可用。', 'error');
    } else if (attachment.issue) {
      report(`${t('源码已入库，图表运行失败。')} ${t(attachment.issue)}`, 'error');
    } else {
      if (entry.kind === 'strategy') openBacktestForChart(slot, attachment.scriptId);
      report(attachment.persisted ? t('脚本已入库并添加到副图 {slot}。', { slot })
        : '源码已入库，图表配置仅保留在本次会话。', attachment.persisted ? 'success' : 'error');
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    report(`${t('源码已入库，图表运行失败。')} ${t(detail)}`, 'error');
  }
}

async function addLibraryEntryToChart(entry: LibraryEntry) {
  const presetId = libraryPresetId(entry);
  const current = libraryChartScript(entry);
  try {
    const warning = await commitScript({ id: current?.id ?? crypto.randomUUID(), source: entry.source, name: entry.name,
      kind: entry.kind, originId: entry.id, presetId, visible: true, placement: current?.placement ?? 'auto',
      inputs: current?.source === entry.source ? current.inputs : undefined,
      plotStyles: current?.source === entry.source ? current.plotStyles : undefined }, entry);
    if (warning) showImportResult('源码已入库，图表配置仅保留在本次会话。', 'error');
    else showImportResult(entry.kind === 'strategy' ? '策略已入库并添加到图表。' : '指标已入库并添加到图表。');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const publication = entry.sourceUrl ? parseTradingViewScriptUrl(entry.sourceUrl) : undefined;
    const preset = publication ? publishedPresets.get(publication.id) : undefined;
    const text = [t('源码已入库，图表运行失败。'), t(detail)].filter(Boolean).join(' ');
    showImportResult(text, 'error', presetId ? undefined : preset);
    message(text, 'error');
  }
}

const libraryActions: LibraryActions = {
  attach(entry) {
    void doWork(async () => {
      const preset = entry.builtin ? presets.get(libraryPresetId(entry) ?? '') : undefined;
      if (preset) await attachPreset(preset, libraryChartScript(entry));
      else await addLibraryEntryToChart(entry);
    });
  },
  edit: editLibraryEntry,
  favorite: (entry) => createScriptFavoriteButton(entry.id),
};

function setScriptFavoriteButton(button: HTMLButtonElement, id: string) {
  const favorite = scriptFavoriteIds.has(id);
  const name = scriptCatalogEntry(id);
  const title = t(favorite ? '从收藏中移除 {name}' : '收藏 {name}', { name: name?.builtin ? t(name.name) : name?.name ?? id });
  button.textContent = favorite ? '★' : '☆';
  button.disabled = !scriptFavoritesReady || pendingScriptFavorites.has(id);
  button.setAttribute('aria-pressed', String(favorite));
  button.setAttribute('aria-label', title);
  button.title = title;
}

function createScriptFavoriteButton(id: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button subtle script-favorite';
  button.dataset.scriptFavorite = id;
  button.dataset.i18nIgnore = '';
  setScriptFavoriteButton(button, id);
  button.addEventListener('click', () => { void toggleScriptFavorite(id); });
  return button;
}

function refreshScriptFavoriteButtons() {
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-script-favorite]')) {
    setScriptFavoriteButton(button, button.dataset.scriptFavorite!);
  }
}

function renderScriptFavorites() {
  showScriptFavorites([...scriptFavoriteIds].flatMap((id) => {
    const entry = scriptCatalogEntry(id);
    return entry ? [entry] : [];
  }), libraryActions);
  scriptSidebar.filter();
}

async function toggleScriptFavorite(id: string) {
  if (!scriptFavoritesReady || pendingScriptFavorites.has(id)) return;
  const favorite = !scriptFavoriteIds.has(id);
  const focused = document.activeElement;
  pendingScriptFavorites.add(id);
  refreshScriptFavoriteButtons();
  try {
    await saveScriptFavorite(id, favorite);
    if (favorite) scriptFavoriteIds.add(id);
    else scriptFavoriteIds.delete(id);
  } catch {
    message('无法保存脚本收藏，请重试。', 'error');
    return;
  } finally {
    pendingScriptFavorites.delete(id);
    refreshScriptFavoriteButtons();
    if (focused instanceof HTMLButtonElement && focused.isConnected && document.activeElement === document.body) {
      focused.focus({ preventScroll: true });
    }
  }
  renderScriptFavorites();
  for (const notify of scriptFavoriteListeners) notify();
}

function renderLibrary() {
  showLibraryEntries(libraryEntries, libraryActions);
  renderScriptFavorites();
  refreshScriptFavoriteButtons();
}

function rememberLibraryEntry(entry: LibraryEntry) {
  const prior = libraryEntries.find((item) => item.id === entry.id);
  libraryEntries = [...libraryEntries.filter((item) => item.id !== entry.id), entry];
  renderLibrary();
  if (entry.source !== prior?.source) multiChart.refreshIndicators();
}

examplePicker.addEventListener('change', () => {
  const example = presets.get(examplePicker.value);
  if (!example) return;
  selectScript();
  setEditorName(example.name, example.id);
  source.load(example.source);
  message('已载入示例。点击运行以画到图上。');
});

const quickSearchButton = find<HTMLButtonElement>('open-quick-search');
const quickSearch = createQuickSearch({ commands: workbenchQuickCommands, maxQueryLength: maxTradingViewScriptUrlLength });
quickSearchButton.addEventListener('click', () => quickSearch.open(quickSearchButton));

function openQuickSymbol(query = '') {
  if (workspaceLocked() || replay.isPicking()) return false;
  const slot = multiChart.activeSlot();
  if (!slot) return watchlist.openSymbolSearch(query.slice(0, 60));
  const chart = multiChart.quickActions(slot);
  if (!chart.canRun('symbol')) return false;
  return watchlist.openChartSlotSearch(slot, ({ symbol }) => chart.setSymbol(symbol), query.slice(0, 60));
}

function quickScriptActions(): QuickSearchCommand[] {
  if (busy || !canConfigureWorkingScript()) return [];
  const owner = t('主图');
  const actions = scripts.map((script) => {
    const strategy = scriptSettingsKind(script, cached.get(script.id)) === 'strategy';
    return quickCommand(`script-settings:${script.id}`, strategy ? 'research' : 'script',
      ['设置 {name}', 'Settings for {name}'], () => openPrimaryScriptSettings(script.id, quickSearchButton),
      { detail: owner, labelValues: { name: scriptSettingsName(script) } }, [script.name]);
  });
  for (const preset of examples) {
    const active = scripts.find((script) => script.presetId === preset.id);
    if (active?.visible) continue;
    const kind = preset.kind;
    const englishName = englishMessages.get(preset.name) ?? preset.name;
    const label = kind === 'strategy' ? ['添加策略 {name}', 'Add strategy {name}'] as const
      : ['添加指标 {name}', 'Add indicator {name}'] as const;
    actions.push(quickCommand(`preset:${preset.id}`, kind === 'strategy' ? 'research' : 'script', label, () => {
      if (busy || !canConfigureWorkingScript()) return false;
      multiChart.revealPrimary();
      void doWork(async () => { await attachPreset(preset, scripts.find((item) => item.presetId === preset.id)); });
      return true;
    }, { detail: owner, labelValues: { name: t(preset.name) } }, [preset.name, englishName, preset.author ?? '']));
  }
  for (const entry of libraryEntries) {
    if (entry.builtin || !entry.source || libraryChartScript(entry)?.visible) continue;
    const strategy = entry.kind === 'strategy';
    actions.push(quickCommand(`library:${entry.id}`, strategy ? 'research' : 'script',
      strategy ? ['添加策略 {name}', 'Add strategy {name}'] : ['添加指标 {name}', 'Add indicator {name}'], () => {
        if (busy || !canConfigureWorkingScript() || !libraryEntries.includes(entry)) return false;
        multiChart.revealPrimary();
        void doWork(() => addLibraryEntryToChart(entry));
        return true;
      }, { detail: owner, labelValues: { name: entry.name } }, [entry.name, entry.author ?? '']));
  }
  return actions;
}

function canChooseChartInterval() {
  return !busy && !storedRun && !replay.isActive() && !replay.isPicking() && !pickingAnchor;
}

function openChartInterval(slot = multiChart.activeSlot(), opener?: HTMLElement) {
  if (!canChooseChartInterval()) return false;
  return slot ? multiChart.quickActions(slot).openPeriodSelector(opener) : live.openPeriodSelector(opener);
}

function quickIntervals(query: string, slot: ReturnType<typeof multiChart.activeSlot>, detail: string) {
  if (!canChooseChartInterval()) return [];
  const secondary = slot ? multiChart.quickActions(slot) : undefined;
  if (secondary && !secondary.canRun('period')) return [];
  const selection = secondary ? secondary.selection() : marketSelection;
  const demo = secondary ? selection?.symbol === 'DEMO' : dataset.demo && !selection;
  const direct = normalizeMarketPeriod(query);
  const periods: readonly MarketPeriod[] = demo ? ['5m', '1h'] : selection && desktop
    ? [...new Set([...(direct ? [direct] : []), ...live.periodChoices()])] : [];
  if (!periods.length) return [];
  const active = demo && !secondary ? demoInterval === 300 ? '5m' : '1h' : selection?.period;
  const picker = quickCommand('chart-interval', 'interval', ['选择图表周期', 'Choose chart interval'],
    () => openChartInterval(slot, quickSearchButton), { detail }, ['周期菜单', '自定义周期', 'timeframe picker', 'custom interval']);
  const choices = periods.filter((period) => period !== active).map((period) => {
    const zh = marketPeriodLabel(period);
    return quickCommand(`period:${period}`, 'interval', ['切换到 {period}（{interval}）', 'Set interval to {period}'], () => {
      if (!canChooseChartInterval()) return false;
      return secondary ? secondary.setPeriod(period) : live.choosePeriod(period);
    }, { detail, labelValues: { period, interval: t(zh) } }, [period, zh, t(zh), `周期 ${period}`, `timeframe ${period}`]);
  });
  return [picker, ...choices];
}

function quickChartPresentation(slot: ReturnType<typeof multiChart.activeSlot>, detail: string): QuickSearchCommand[] {
  const secondary = slot ? multiChart.quickActions(slot) : undefined;
  const scale = secondary ? secondary.priceScale() : view.getPriceScale();
  const scales = [
    ['regular', ['切换到常规价格轴', 'Use regular price scale'], ['线性', 'linear']],
    ['logarithmic', ['切换到对数价格轴', 'Use logarithmic price scale'], ['log']],
    ['percentage', ['切换到百分比价格轴', 'Use percentage price scale'], ['百分比', 'percent']],
    ['indexed', ['切换到基准 100 价格轴', 'Use indexed price scale'], ['基准 100', 'indexed to 100']],
  ] as const;
  const actions = scales.flatMap(([mode, label, aliases]) =>
    !scale || scale.mode === mode || !(secondary ? secondary.canSetPriceScaleMode(mode) : view.isPriceScaleModeAvailable(mode)) ? [] : [
      quickCommand(`price-scale:${mode}`, 'settings', label, () => {
        if (secondary) return secondary.setPriceScaleMode(mode);
        if (!view.isPriceScaleModeAvailable(mode)) return false;
        applyChartPresentation({ ...presentation, priceScale: { ...presentation.priceScale, mode } });
      }, { detail }, aliases),
    ]);
  const style = secondary ? secondary.style() : presentation.style;
  if (!style || (secondary && !secondary.canRun('style'))) return actions;
  for (const { value, label } of chartStyleOptions) {
    if (value === style) continue;
    actions.push(quickCommand(`chart-style:${value}`, 'settings',
      [`切换图表类型为${label}`, `Use ${englishMessages.get(label) ?? value}`], () => {
        if (secondary) return secondary.setStyle(value);
        applyChartPresentation({ ...presentation, style: value });
        showPrices(displayedPrices().candles.at(-1));
      }, { detail }, [label, value, ...(value === 'line' ? ['收盘线', 'close line'] : []), '图表类型', 'chart type']));
  }
  return actions;
}

function workbenchQuickCommands(query: string): QuickSearchCommand[] {
  const slot = multiChart.activeSlot();
  const secondary = slot ? multiChart.quickActions(slot) : undefined;
  const detail = slot ? t('副图 {slot}', { slot }) : t('主图');
  const publication = parseTradingViewScriptUrl(query);
  const canImport = !busy && canConfigureWorkingScript() && (!secondary || secondary.canRun('indicators'));
  const importCommand = quickCommand('import-script', 'script', ['添加 TradingView 链接', 'Add TradingView link'],
    () => openTradingViewImportForActiveChart(quickSearchButton, publication?.url, slot),
    { detail, disabled: !canImport }, ['导入脚本', 'Pine source', ...(publication ? [query] : [])]);
  if (publication) return [importCommand];
  const actions: QuickSearchCommand[] = [];
  if (!workspaceLocked() && !replay.isPicking() && (!secondary || secondary.canRun('symbol'))) {
    actions.push(quickCommand('symbol-search', 'market', ['搜索标的', 'Symbol search'], () => openQuickSymbol(),
      { detail, shortcut: '⌘⇧K' }, ['股票', '代码', 'ticker', 'stock', 'longbridge', '长桥']));
    if (query) actions.push(quickCommand('find-symbol', 'market',
      ['搜索标的「{query}」', 'Search symbols for “{query}”'], () => openQuickSymbol(query),
      { detail, fallback: true, labelValues: { query } }));
  }
  const chartActions = [
    ['chart-table', 'table', 'toggle-chart-table', ['切换 K 线表格', 'Toggle chart table'], ['表格视图', 'OHLCV', 'table view']],
    ['open-chart-display-settings', 'settings', 'open-chart-display-settings', ['打开图表设置', 'Open chart settings'], ['网格', '十字线', 'grid']],
    ['chart-data-window', 'data-window', 'toggle-chart-data-window', ['切换数据窗口', 'Toggle data window'], ['指标值', 'indicator values']],
    ['fit-chart', 'fit', 'fit-chart', ['全览 K 线', 'Fit all bars'], ['重置视图', 'reset viewport']],
    ['latest-chart', 'latest', 'latest-chart', ['回到最新 K 线', 'Go to latest bar'], ['最新', 'realtime']],
    ['refresh-market', 'refresh', 'refresh-market', ['同步行情', 'Sync market data'], ['长桥', 'refresh quotes']],
    ['chart-objects', 'objects', 'open-chart-objects', ['打开画线对象', 'Open drawing objects'], ['管理画线', 'drawings']],
  ] as const;
  const browsing = !replay.isPicking() && !pickingAnchor;
  if (browsing) {
    const dateChart = replay.isActive() ? undefined : secondary;
    for (const [action, labels, keywords] of [
      ['date', ['跳到日期', 'Go to date'], ['日期跳转', 'jump to date']],
      ['date-range', ['自定义日期范围', 'Custom date range'], ['起止日期', '时间区间', 'date span']],
    ] as const) {
      const rangeFirst = action === 'date-range';
      if (dateChart ? !dateChart.canRun(action) : gotoDate.disabled || (rangeFirst && replay.isActive())) continue;
      actions.push(quickCommand(action === 'date' ? 'go-to-chart-date' : 'custom-chart-date-range', 'chart', labels,
        () => dateChart ? dateChart.run(action) : runPrimaryDate(rangeFirst),
        { detail: replay.isActive() ? t('主图') : detail, shortcut: rangeFirst ? undefined : '⌥G' }, keywords));
    }
  }
  const news = secondary ? secondary.newsAction(quickSearchButton) : symbolNewsAction(currentProfileSymbol(), quickSearchButton);
  if (browsing && news) actions.push(quickCommand('open-symbol-news', 'market', ['查看标的新闻', 'Open symbol news'],
    news.run, { detail }, ['资讯', '公司新闻', 'headlines', 'company news']));
  if (browsing) {
    const notes = secondary ? secondary.notesAction(quickSearchButton) : symbolNotesAction(currentNotesSymbol(), quickSearchButton);
    if (notes) actions.push(quickCommand('open-symbol-notes', 'market', ['查看标的笔记', 'Open symbol notes'],
      notes.run, { detail }, ['笔记', '研究记录', 'notes', 'research notes']));
    actions.push(quickCommand('open-all-symbol-notes', 'market', ['查看全部标的笔记', 'Open all symbol notes'],
      () => openSymbolNotes(undefined, quickSearchButton), undefined, ['全部笔记', 'all notes']));
  }
  if (browsing && (secondary ? secondary.canRun('comparison') : comparison.available())) {
    actions.push(quickCommand('add-chart-comparison', 'market', ['添加对比标的', 'Compare symbols'],
      () => secondary ? secondary.run('comparison') : comparison.open(), { detail }, ['比较', 'benchmark']));
  }
  if (browsing) for (const [id, action, button, labels, keywords] of chartActions) {
    const target = find<HTMLButtonElement>(button);
    if (secondary ? !secondary.canRun(action) : target.disabled || !target.getClientRects().length) continue;
    if (action === 'refresh' && workspaceLocked()) continue;
    actions.push(quickCommand(id, 'chart', labels, () => secondary ? secondary.run(action) : runQuickButton(button), { detail }, keywords));
  }
  if (browsing && (secondary ? secondary.canRun('area') : !busy && !chartTable.isOpen()
    && !chartTools.isInteracting() && displayedPrices().candles.length > 1)) {
    actions.push(quickCommand('chart-area-zoom', 'chart', ['框选缩放', 'Zoom to area'],
      () => secondary ? secondary.run('area') : view.navigate('area'), { detail }, ['缩放区间', '选区放大', 'zoom', 'selection']));
  }
  if (browsing && !busy && (secondary ? secondary.canRun('forward-history') : forwardHistorySelection())) {
    actions.push(quickCommand('open-forward-history', 'chart', ['查看前复权历史', 'View forward-adjusted history'],
      () => secondary ? secondary.run('forward-history') : forwardHistory.open(quickSearchButton),
      { detail }, ['价格口径', '分红', '拆股', 'price basis', 'adjusted']));
  }
  if (multiChart.canOpenLinkGroups(slot)) actions.push(quickCommand('chart-link-groups', 'chart',
    ['标的与周期联动', 'Link symbol and interval'], () => multiChart.openLinkGroups(slot, quickSearchButton),
    { detail }, ['多图同步', '分组', 'sync charts', 'link groups']));
  if (!busy && canConfigureWorkingScript()) {
    if (!secondary || secondary.canRun('backtest')) actions.push(quickCommand('open-chart-backtest', 'research',
      ['查看图表策略回测', 'View chart backtest'], () => openBacktestForChart(slot),
      { detail }, ['策略报告', 'Strategy report']));
    if (!secondary || secondary.canRun('indicators')) actions.push(quickCommand('open-indicators', 'script',
      ['打开指标与策略清单', 'Open indicators and strategies'], () => secondary ? secondary.run('indicators') : showIndicatorLibrary(),
      { detail }, ['Pine', '指标库', 'library']));
    if (canImport) actions.push(importCommand);
    if (!secondary) actions.push(...quickScriptActions());
    if (browsing) for (const { mode, title, englishTitle } of chartDrawingChoices) {
      if (!(secondary ? secondary.canChooseDrawing(mode) : chartTools.canChooseDrawing(mode))) continue;
      actions.push(quickCommand(`draw:${mode}`, 'drawing', [title, englishTitle], () => {
        if (secondary) return secondary.chooseDrawing(mode);
        chartTable.close(false);
        const chosen = chartTools.chooseDrawing(mode);
        if (chosen) find('chart').focus({ preventScroll: true });
        return chosen;
      }, { detail }, [mode]));
    }
  }
  actions.push(...quickIntervals(query, slot, detail), ...workbenchToolbarActions());
  if (browsing) actions.push(...quickChartPresentation(slot, detail));
  actions.push(
    quickCommand('open-app-settings', 'settings', ['设置', 'Settings'], () => appSettings.open()),
    quickCommand('language', 'settings', ['界面语言', 'Interface language'], () => appSettings.open('language'),
      undefined, ['语言', '中文', 'English', '日本語', '한국어', 'language']),
    quickCommand('appearance', 'settings', ['外观', 'Appearance'], () => appSettings.open('appearance'),
      undefined, ['主题', '配色', '颜色', 'theme', 'color']),
    quickCommand('chart-default-settings', 'settings', ['图表与布局', 'Charts & layout'], () => appSettings.open('charts'),
      undefined, ['默认周期', '交易时段', '图表默认值']),
    quickCommand('data-settings', 'settings', ['数据接入', 'Data Sources'], () => appSettings.open('data'),
      undefined, ['行情来源', 'data providers']),
    quickCommand('online-data-settings', 'settings', ['在线数据接入', 'Online Data Sources'],
      () => appSettings.openDataSource('online'), undefined, ['长桥', '授权', 'Longbridge']),
    quickCommand('local-data-settings', 'settings', ['本地数据接入', 'Local Data Sources'],
      () => appSettings.openDataSource('local'), undefined, ['CSV', '目录', '外部 CSV 数据']),
    quickCommand('backtest-settings', 'settings', ['回测设置', 'Backtest settings'], () => appSettings.open('backtest'),
      undefined, ['面板位置', '下方', '左侧', '右侧', '默认参数', 'panel position', 'defaults']),
    quickCommand('notification-settings', 'settings', ['通知设置', 'Notification settings'], () => appSettings.open('notifications'),
      undefined, ['免打扰', '声音', '提醒']),
    quickCommand('storage-settings', 'settings', ['存储与集成', 'Storage & integration'], () => appSettings.open('storage'),
      undefined, ['备份', '恢复', 'MCP', '数据目录']),
  );
  return actions;
}

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey
    || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
  if (!event.shiftKey && quickSearch.isOpen()) {
    event.preventDefault();
    find('quick-search-query').focus();
  } else if (!document.querySelector('dialog[open]')) {
    const open = event.shiftKey ? openQuickSymbol() : quickSearch.open();
    if (open) event.preventDefault();
  }
});

view.chart.subscribeCrosshairMove((param) => {
  const bars = storedRun ? archivedCandles : study?.candles ?? candlesByTime;
  const bar = typeof param.time === 'number' ? bars.get(param.time) : undefined;
  showPrices(bar ?? (storedRun || study ? undefined : provisional) ?? displayedDataset().candles.at(-1));
});

window.addEventListener('workbench-menu', (event) => {
  const command = (event as CustomEvent<string>).detail;
  if (command === 'quick-search') quickSearch.open();
  if (command === 'symbol-search') openQuickSymbol();
  if (command === 'chart-interval') openChartInterval();
  if (command === 'new-script') openNewScript();
  if (command === 'import-script') openTradingViewImportForActiveChart();
  if (command === 'open-pine' && !busy && !storedRun) pineInput.click();
  if (command === 'open-csv' && desktop && !document.querySelector('dialog[open]')) independentBacktest.openImport(backtestLauncher);
  if (command === 'backtest') {
    if (storedRun) layout.open('backtest');
    else openBacktestForChart(multiChart.activeSlot());
  }
  if (command === 'pine' && !storedRun) layout.open(command);
  if (command === 'indicators' && !storedRun) {
    const slot = multiChart.activeSlot();
    if (slot) multiChart.quickActions(slot).run('indicators');
    else layout.toggleSidebar();
  }
  if (command === 'fit') find('fit-chart').click();
  if (command === 'appearance' || command === 'language') appSettings.open(command);
  if (command === 'open-chart-export' || command === 'manage-chart-layouts') find(command).click();
  if (command === 'open-app-settings' || command === 'refresh-market' || command === 'open-research-runs' || command === 'open-alerts'
    || command === 'open-stock-screener' || command === 'open-pine-screener'
    || command === 'open-script-alerts' || command === 'open-watchlist-alerts') find(command).click();
});

view.chart.subscribeClick((param) => {
  if (busy || param.paneIndex !== 0 || !param.point || typeof param.time !== 'number') return;
  if (replay.isPicking()) {
    const chosen = replaySource ?? (study?.mode === 'history' ? study.dataset : dataset);
    if (replay.pick(param.time, chosen)) replaySource = chosen;
    return;
  }
  if (chartTools.isDrawing() || !pickingAnchor) return;
  const selectedAnchor = activeAnchor();
  const price = view.priceAt(param.point.y);
  if (!selectedAnchor || price === null || !(study?.candles ?? candlesByTime).has(param.time)) return;
  const { script, anchor } = selectedAnchor;
  const inputs = { ...script.inputs, [anchor.price]: price, [anchor.time]: param.time * 1000 };
  pickingAnchor = false;
  void doWork(async () => { await commitScript({ ...script, inputs }); });
});

onLocaleChange(datasetInfo);
onProviderSymbolNamesChange((changed) => {
  const current = displayedDataset();
  if (getLocale() === 'en' && !storedRun && !current.demo && changed.has(current.name)) updateChartInstrumentName(current);
});
view.subscribeHistoryEdge(() => { void loadEarlierCandles(); });

async function startWorkbench() {
  setBusy(true);
  let storageWarning = '';
  try {
    const stored = await loadScriptLibrary(scripts);
    scripts = stored.workspace;
    libraryEntries = stored.entries;
    scriptFavoriteIds = new Set(stored.favoriteIds);
    scriptFavoritesReady = true;
  } catch {
    storageWarning = t('脚本库暂不可用，已保留本机旧版脚本。');
  }
  renderLibrary();
  selectScript(scripts[0]);
  setBusy(false);
  const { startup: preferredStartup, profileId, symbol, chartPeriod, chartSession } = workbenchPreferences();
  const startup = browserScreen && browserScreen > 1 ? 'last' : preferredStartup;
  const snapshot = startup === 'layout' ? profiles.startupSnapshot(profileId) : undefined;
  const usableLayout = snapshot && (desktop || snapshot.feed.kind === 'demo');
  live.start(!usableLayout && startup !== 'symbol' && !previousDemo);
  let restored = false;
  if (usableLayout) {
    try {
      await restoreWorkspace(snapshot);
      restored = true;
    } catch {
      if (desktop) live.openSelection(lastMarketSelection());
    }
  }
  if (startup === 'layout' && !restored) message(t('无法恢复启动布局，已打开常用工作区。'));
  if (desktop && startup === 'symbol') {
    const selection = live.selectionForPeriod(symbol, chartPeriod || '5m');
    live.openSelection(chartSession === 'remember' ? selection : makeMarketSelection(symbol, selection.period, chartSession));
  }
  scriptAlerts?.monitor.refresh();
  if ((!desktop || previousDemo) && !restored) {
    if (desktop) live.pause();
    await doWork(() => showDataset(dataset));
  }
  if (storageWarning) {
    showImportResult(storageWarning, 'error');
    message(storageWarning, 'error');
  }
}

void startWorkbench().then(() => {
  if (desktopBridge) return connectAgentWorkspace(desktopBridge, handleAgentRequest);
}).catch((error) => console.warn('Unable to initialize workbench', error));
