import type { BacktestTradeTarget } from './backtest-trade-focus';
import type { ChartStyle, createWorkspaceChart } from './chart';
import type { ChartContextAction } from './chart-context-menu';
import type { ChartDisplayPreferences } from './chart-display-preferences';
import type { ChartDisplaySettingsTarget } from './chart-display-settings';
import type { ChartCompanyEventSource } from './chart-company-events';
import type { ChartPriceScaleSettings } from './chart-price-scale';
import { readChartScriptOverride, type ChartScriptOverride, type ChartScriptOverrideMap } from './chart-script-overrides';
import type { createChartTools } from './chart-tools';
import type { ChartTextDraft } from './chart-text-prompt';
import type { createComparison } from './comparison';
import { makeDemo, type Candle, type Dataset } from './data';
import type { IndicatorPanePreferences } from './indicator-pane-layout';
import { onLocaleChange, t } from './i18n';
import type { MarketExchangeStatusSource } from './market-exchange-status';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { lastMarketSelection, marketError, marketPeriodLabel, marketSelection, sameMarketSelection,
  type MarketSelection } from './market-feed';
import { createMultiChart, type MultiChartOptions, type MultiChartPeer, type PeerComparisonSnapshot } from './multi-chart';
import { loadMultiChartData, withSecondarySessionDefault } from './multi-chart-data';
import { createMultiChartFocusViewport } from './multi-chart-focus-viewport';
import { loadMultiChartReplayData } from './multi-chart-replay-data';
import { replayBarClose, replayPrefix } from './multi-chart-replay-time';
import { createMultiChartStream } from './multi-chart-stream';
import { createChartIndicatorChooser, type ChartIndicatorOption } from './multi-chart-indicators';
import { chartLinkBadge, createChartLinkMenu } from './multi-chart-link-menu';
import {
  changeLinkedSelection, resolveChartLinks, selectionWithChartLinks, type ChartLinkGroup, type ChartLinkKind, type ChartLinkSlot,
} from './multi-chart-links';
import {
  chartSlots, createMultiChartLayoutMenu, loadMultiChartLayout, readMultiChartLayout, saveMultiChartLayout,
  type ChartLayoutMode, type ChartSlot, type MultiChartLayout,
} from './multi-chart-layout';
import { createMultiChartSync } from './multi-chart-sync';
import { createMultiChartResize } from './multi-chart-resize';
import type { PeriodCatalog } from './period-selector';

type WorkspaceChart = ReturnType<typeof createWorkspaceChart>;
type FocusSlot = ChartLinkSlot;
type IndicatorContext = { slot: ChartSlot; view: WorkspaceChart; dataset: Dataset; signal: AbortSignal; task?: AbortController };
type ReplaySample = { slot: ChartSlot; dataset?: Dataset; warning?: string };
type ReplaySession = {
  source: Dataset;
  from: number;
  controller: AbortController;
  samples: Promise<ReplaySample[]>;
  lastShown: Map<ChartSlot, number>;
};

export interface SecondaryScriptSettingsTarget {
  slot: ChartSlot;
  scriptId: string;
  view: WorkspaceChart;
  dataset: Dataset;
  readOverride: () => ChartScriptOverride | undefined;
  writeOverride: (next?: ChartScriptOverride) => boolean;
  available: () => boolean;
}

interface MultiChartWorkspaceOptions {
  bindChartQuote?: MultiChartOptions['bindChartQuote'];
  primary: WorkspaceChart;
  companyEventSource?: ChartCompanyEventSource;
  marketExchangeStatus?: MarketExchangeStatusSource;
  openComparisonSearch?: Parameters<typeof createComparison>[2];
  primaryFocusButton?: HTMLButtonElement;
  primaryLinkButton?: HTMLButtonElement;
  canChangeLinks?: () => boolean;
  canFocusChart?: () => boolean;
  onChartFocusChange?: () => void;
  isPrimaryDrawing?: () => boolean;
  readPrimary: () => { dataset: Dataset; selection?: MarketSelection };
  openPrimary: (selection: MarketSelection) => void;
  pickSymbol: MultiChartOptions['pickSymbol'];
  canUseChartSearch?: () => boolean;
  labelFor: (symbol: string) => string | undefined;
  onCursor: (bar?: Candle) => void;
  indicators: () => readonly ChartIndicatorOption[];
  sharedIndicatorIds: () => string[];
  scriptFavorite: (id: string) => HTMLElement;
  isScriptFavorite: (id: string) => boolean;
  onScriptFavoritesChange: (listener: () => void) => () => void;
  scriptIssue: (view: WorkspaceChart, dataset: Dataset, id: string) => string | undefined;
  openPrimaryLibrary: () => void;
  openTradingViewImport?: (slot: ChartSlot, opener?: HTMLElement) => void;
  applyIndicators: (view: WorkspaceChart, dataset: Dataset, ids: string[], signal: AbortSignal,
    overrides: Readonly<ChartScriptOverrideMap>) => Promise<void>;
  onScriptSettings?: (target: SecondaryScriptSettingsTarget, opener: HTMLElement) => boolean;
  priceAlertAction: (symbol: string, price: number) => ChartContextAction | undefined;
  periodCatalog: PeriodCatalog;
  onChartsChange?: (peers: readonly MultiChartPeer[]) => void;
  onBacktestSourceChange?: () => void;
  onBacktestRangeChange?: (slot: ChartSlot) => void;
  onOpenBacktest?: (slot: ChartSlot, scriptId?: string) => void;
  onInspect?: (slot: ChartSlot) => void;
  onSymbolProfile?: (symbol: string, opener?: HTMLElement) => void;
  symbolNewsAction?: (symbol: string, opener: HTMLElement) => ChartContextAction | undefined;
  symbolNotesAction?: (symbol: string, opener: HTMLElement) => ChartContextAction | undefined;
  onDrawings?: (slot: ChartSlot, tools: ReturnType<typeof createChartTools>, opener?: HTMLElement) => void;
  onDrawingProperties?: (slot: ChartSlot, tools: ReturnType<typeof createChartTools>, drawingId: string, opener?: HTMLElement) => boolean;
  requestDrawingText?: (draft: ChartTextDraft, opener?: HTMLElement) => boolean;
  onDisplaySettings?: (target: ChartDisplaySettingsTarget, opener?: HTMLElement) => boolean;
  onOpenDate?: MultiChartOptions['onOpenDate'];
}

function demoSelection(period: string): MarketSelection {
  return { symbol: 'DEMO', period: period === '5m' ? '5m' : '1h' };
}

function defaultSlot(primary: MarketSelection, index: number): MarketSelection {
  if (primary.symbol === 'DEMO') return demoSelection(index === 0 && primary.period === '5m' ? '1h' : '5m');
  const periods = (['1h', '1D', '1W', '5m'] as const).filter((period) => period !== primary.period);
  return marketSelection(primary.symbol, periods[index], primary.tradeSessions);
}

export function createMultiChartWorkspace(host: HTMLElement, settingsHost: HTMLElement, options: MultiChartWorkspaceOptions) {
  const secondaryHost = host.querySelector<HTMLElement>('#multi-chart')!;
  let settings = loadMultiChartLayout();
  let suspended = false;
  let replaying = false;
  let replaySession: ReplaySession | undefined;
  let applied = '';
  let showTrades = false;
  let focusedChart: FocusSlot | undefined;
  let activeChart: FocusSlot = 0;
  let gridScrollTop = 0;
  let focusSequence = 0;
  let focusResizing = false;
  let restoringLayout = false;
  let chartPeers: readonly MultiChartPeer[] = [];
  let backtestNotificationPending = false;
  let linkTarget: ChartLinkSlot | undefined;
  const links = createChartLinkMenu({
    read: () => linkTarget === undefined ? undefined : linkState(linkTarget),
    apply: (kind, group) => linkTarget !== undefined && changeChartLink(linkTarget, kind, group),
  });
  const focusViewport = createMultiChartFocusViewport();
  const sync = createMultiChartSync();
  sync.register({ ...options.primary, onCursor: options.onCursor, isDrawingInteraction: options.isPrimaryDrawing },
    () => options.readPrimary().dataset);
  const registered = new Map<number, { chart: MultiChartPeer['chart']; unregister: () => void }>();
  const contexts = new Map<number, IndicatorContext>();

  function notifyBacktestSourceChange() {
    if (!options.onBacktestSourceChange || backtestNotificationPending) return;
    backtestNotificationPending = true;
    queueMicrotask(() => {
      backtestNotificationPending = false;
      options.onBacktestSourceChange?.();
    });
  }

  function primarySelection() {
    const current = options.readPrimary();
    if (current.selection) return current.selection;
    if (!desktop || current.dataset.demo) return demoSelection(current.dataset.interval === 300 ? '5m' : '1h');
    return lastMarketSelection();
  }

  function linkedSelections(primary = primarySelection()) {
    const secondary = settings.slots.map((candidate, index) => {
      const compatible = candidate && (candidate.symbol === 'DEMO') === (primary.symbol === 'DEMO');
      return compatible ? candidate : defaultSlot(primary, index);
    });
    return resolveChartLinks([primary, ...secondary], [0, ...settings.activeSlots], settings.linkGroups, settings.sync)
      .map((selection, slot) => slot === 0 ? selection : withSecondarySessionDefault(selection));
  }

  function selections() {
    return linkedSelections().slice(1);
  }

  function linkState(slot: ChartLinkSlot) {
    if (suspended || replaying || !settings.activeSlots.length || (slot !== 0 && !settings.activeSlots.includes(slot))
      || (focusedChart !== undefined && focusedChart !== slot)) return;
    return {
      targetLabel: slot === 0 ? t('主图') : t('副图 {slot}', { slot }),
      groups: { symbol: settings.linkGroups.symbol[slot] ?? null, period: settings.linkGroups.period[slot] ?? null },
      global: { symbol: settings.sync.symbol, period: settings.sync.period },
    };
  }

  function linkControl(slot: ChartLinkSlot) {
    const state = linkState(slot);
    if (!state) return;
    const badge = chartLinkBadge(state);
    return { label: badge.text, title: badge.description, disabled: options.canChangeLinks?.() === false,
      global: state.global.symbol || state.global.period };
  }

  function refreshLinkControls() {
    const button = options.primaryLinkButton;
    if (button) {
      const state = linkControl(0);
      button.hidden = !state;
      button.disabled = state?.disabled === true;
      if (state) {
        if (button.textContent !== state.label) button.textContent = state.label;
        button.title = state.title;
        button.setAttribute('aria-label', state.title);
      }
    }
    controller.refreshLinkControls(linkControl);
    links.refresh();
  }

  function openLinkGroups(slot: ChartLinkSlot, opener: HTMLElement) {
    if (!linkState(slot) || options.canChangeLinks?.() === false || links.isOpen()) return false;
    linkTarget = slot;
    return links.open(opener);
  }

  function commitSelections(next: readonly MarketSelection[]) {
    settings.slots = next.slice(1);
    if (!sameMarketSelection(next[0], primarySelection())) {
      saveMultiChartLayout(settings);
      options.openPrimary(next[0]);
    } else save();
  }

  function changeChartLink(slot: ChartLinkSlot, kind: ChartLinkKind, group: ChartLinkGroup | null) {
    if (!linkState(slot) || options.canChangeLinks?.() === false) return false;
    if (!settings.sync[kind] && settings.linkGroups[kind][slot] === group) return true;
    const current = linkedSelections();
    const visible: ChartLinkSlot[] = [0, ...settings.activeSlots];
    const donor = group && visible
      .find((peer) => peer !== slot && settings.linkGroups[kind][peer] === group);
    settings.sync[kind] = false;
    settings.linkGroups[kind][slot] = group;
    const source = typeof donor === 'number' ? current[donor] : undefined;
    current[slot] = selectionWithChartLinks(current[slot], kind === 'symbol' ? source : undefined,
      kind === 'period' ? source : undefined);
    commitSelections(current);
    return true;
  }

  function connectPeers(peers: readonly MultiChartPeer[]) {
    chartPeers = peers;
    for (const [id, entry] of registered) {
      if (peers.some((peer) => peer.id === id && peer.chart === entry.chart)) continue;
      entry.unregister();
      registered.delete(id);
      contexts.get(id)?.task?.abort();
      contexts.delete(id);
    }
    for (const peer of peers) {
      if (registered.has(peer.id)) continue;
      registered.set(peer.id, { chart: peer.chart, unregister: sync.register(peer, peer.getDataset) });
    }
    options.onChartsChange?.(peers);
    notifyBacktestSourceChange();
  }

  function indicatorIds(slot: ChartSlot) {
    return settings.indicatorIds[slot - 1]?.slice() ?? (settings.sync.indicators
      ? options.sharedIndicatorIds() : []);
  }

  function setIndicatorIds(slot: ChartSlot, ids: string[] | null) {
    settings.indicatorIds[slot - 1] = ids;
    const persisted = saveMultiChartLayout(settings);
    const context = contexts.get(slot);
    const rendering = context && renderIndicators(context);
    void rendering?.catch(() => { /* Script rendering reports its own failures. */ });
    notifyBacktestSourceChange();
    return { persisted, context, rendering };
  }

  async function attachLibraryScript(slot: ChartSlot, id: string, undoOnFailure = false) {
    if (suspended || replaying || restoringLayout || !settings.activeSlots.includes(slot)) return;
    const item = options.indicators().find((candidate) => candidate.id === id);
    if (!item) return;
    const ids = indicatorIds(slot);
    const original = settings.indicatorIds[slot - 1];
    // Preserve the settings of an already attached chart instance that aliases this library entry.
    const existing = ids.find((candidate) => candidate === id || item.aliases?.includes(candidate));
    const scriptId = existing ?? id;
    const { persisted, context, rendering } = setIndicatorIds(slot, existing ? ids : [...ids, id]);
    await rendering;
    const issue = context && !context.signal.aborted && options.scriptIssue(context.view, context.dataset, scriptId);
    if (issue && undoOnFailure && !existing) await setIndicatorIds(slot, original).rendering;
    return { persisted, scriptId, issue: issue || undefined };
  }

  const indicatorChooser = createChartIndicatorChooser({ list: options.indicators, read: indicatorIds,
    set(slot, ids) {
      const previous = indicatorIds(slot);
      setIndicatorIds(slot, ids);
      if (!ids || !options.onOpenBacktest || suspended || replaying || restoringLayout
        || !settings.activeSlots.includes(slot)) return;
      const strategy = options.indicators().find(({ id, kind, aliases }) => kind === 'strategy'
        && ids.includes(id) && ![id, ...(aliases ?? [])].some((candidate) => previous.includes(candidate)));
      if (strategy) options.onOpenBacktest(slot, strategy.id);
    },
    openPrimaryLibrary: options.openPrimaryLibrary,
    openTradingViewImport: options.openTradingViewImport,
    openBacktest: options.onOpenBacktest,
    favorite: options.scriptFavorite, isFavorite: options.isScriptFavorite,
    subscribeFavorites: options.onScriptFavoritesChange,
    issue(slot, id) {
      const context = contexts.get(slot);
      if (context && !context.signal.aborted) return options.scriptIssue(context.view, context.dataset, id);
    } });

  function renderIndicators(context: IndicatorContext) {
    context.task?.abort();
    if (context.signal.aborted) return;
    notifyBacktestSourceChange();
    const ids = indicatorIds(context.slot);
    if (!ids.length) {
      context.view.render([]);
      context.view.setStrategyTrades(undefined);
      indicatorChooser.refresh();
      return;
    }
    const task = new AbortController();
    context.task = task;
    const signal = AbortSignal.any([context.signal, task.signal]);
    return options.applyIndicators(context.view, context.dataset, ids, signal, settings.scriptOverrides[context.slot - 1])
      .finally(() => {
        if (signal.aborted) return;
        indicatorChooser.refresh();
        notifyBacktestSourceChange();
      });
  }

  function openScriptSettings(slot: ChartSlot, scriptId: string, opener: HTMLElement, availableInChart: () => boolean) {
    const context = contexts.get(slot);
    if (!context || !options.onScriptSettings) return false;
    const { view, dataset } = context;
    const available = () => {
      const current = contexts.get(slot);
      return !suspended && !replaying && availableInChart() && current?.view === view && !current.signal.aborted
        && current.dataset.name === dataset.name && current.dataset.interval === dataset.interval
        && Boolean(current.dataset.demo) === Boolean(dataset.demo)
        && current.dataset.priceBasisSnapshot === dataset.priceBasisSnapshot
        && (current.dataset.marketTradeSessions ?? 'intraday') === (dataset.marketTradeSessions ?? 'intraday')
        && indicatorIds(slot).includes(scriptId) && options.indicators().some(({ id, aliases }) => id === scriptId || aliases?.includes(scriptId));
    };
    if (!available()) return false;
    return options.onScriptSettings({
      slot, scriptId, view, available,
      get dataset() { return contexts.get(slot)?.dataset ?? dataset; },
      readOverride: () => settings.scriptOverrides[slot - 1][scriptId],
      writeOverride(next) {
        if (!available()) return false;
        const override = readChartScriptOverride(next);
        if (next !== undefined && !override?.sourceIdentity) return false;
        const current = settings.scriptOverrides[slot - 1];
        if (JSON.stringify(current[scriptId]) === JSON.stringify(override)) return true;
        const updated: ChartScriptOverrideMap = Object.assign(Object.create(null), current);
        if (override) updated[scriptId] = override;
        else delete updated[scriptId];
        const scriptOverrides = settings.scriptOverrides.map((value, index) => index === slot - 1 ? updated : value);
        const layout = { ...settings, scriptOverrides };
        if (!saveMultiChartLayout(layout)) return false;
        settings = layout;
        const latest = contexts.get(slot);
        if (latest) void renderIndicators(latest)?.catch(() => { /* The slot's existing rendering remains available. */ });
        return true;
      },
    }, opener);
  }

  const controller = createMultiChart(secondaryHost, {
    bindChartQuote: options.bindChartQuote,
    marketExchangeStatus: options.marketExchangeStatus,
    openComparisonSearch: options.openComparisonSearch,
    allowDemo: true,
    companyEventSource: options.companyEventSource,
    periodCatalog: options.periodCatalog,
    load(selection, signal, onCache) {
      if (selection.symbol === 'DEMO') return Promise.resolve({
        dataset: { ...makeDemo(selection.period === '5m' ? 300 : 3600), cadenceLabel: marketPeriodLabel(selection.period) },
      });
      return loadMultiChartData(selection, signal, onCache, (source, published) => stream?.seed(selection, source, published))
        .finally(() => {
          if (!signal.aborted) stream?.noteHistory(selection);
        });
    },
    pickSymbol: options.pickSymbol,
    canUseChartSearch: options.canUseChartSearch,
    labelFor: options.labelFor,
    onChartsChange: connectPeers,
    onRangeIntent: syncRangeFrom,
    onSelectionChange: selectSlot,
    onClose: closeSlot,
    onToggleFocus: toggleChartFocus,
    onLinkGroups: openLinkGroups,
    onIndicators: indicatorChooser.open,
    onOpenBacktest: options.onOpenBacktest,
    onBacktestSourceChange: notifyBacktestSourceChange,
    onBacktestRangeChange: options.onBacktestRangeChange,
    onConfigureScript: options.onScriptSettings ? openScriptSettings : undefined,
    priceAlertAction: options.priceAlertAction,
    onInspect: options.onInspect,
    onSymbolProfile: options.onSymbolProfile,
    symbolNewsAction: options.symbolNewsAction,
    symbolNotesAction: options.symbolNotesAction,
    onDrawings: options.onDrawings,
    onDrawingProperties: options.onDrawingProperties,
    requestDrawingText: options.requestDrawingText,
    onDisplaySettings: options.onDisplaySettings,
    onOpenDate: options.onOpenDate && ((date) => !suspended && !replaying && !restoringLayout && (options.onOpenDate?.(date) ?? false)),
    onStyleChange(slot, style: ChartStyle) {
      if (suspended || replaying) return;
      settings.styles[slot - 1] = style;
      save();
    },
    onPriceScaleChange(slot, scale: ChartPriceScaleSettings) {
      settings.priceScales[slot - 1] = scale;
      saveMultiChartLayout(settings);
    },
    onDisplayPreferencesChange(slot, preferences: ChartDisplayPreferences) {
      settings.displayPreferences[slot - 1] = preferences;
      saveMultiChartLayout(settings);
    },
    onIndicatorPanePreferencesChange(slot, preferences: IndicatorPanePreferences) {
      settings.indicatorPanes[slot - 1] = preferences;
      saveMultiChartLayout(settings);
    },
    onCloseIndicator(slot, scriptId) {
      setIndicatorIds(slot, indicatorIds(slot).filter((id) => id !== scriptId));
    },
    promote(slot, selection) {
      if (suspended || replaying || selection.symbol === 'DEMO') return;
      setChartFocus(undefined);
      const current = linkedSelections();
      const swapped = changeLinkedSelection(current, slot, current[0], settings.linkGroups, settings.sync);
      commitSelections(changeLinkedSelection(swapped, 0, selection, settings.linkGroups, settings.sync));
    },
    onDataset(slot, view, dataset, signal) {
      contexts.get(slot)?.task?.abort();
      const context = { slot, view, dataset, signal };
      contexts.set(slot, context);
      view.setTradeMarkersVisible(showTrades);
      return renderIndicators(context);
    },
  });
  const stream = desktop ? createMultiChartStream({
    onState: controller.setStreamingState,
    onUpdate: controller.receiveMarketUpdate,
  }) : undefined;

  function setSync(key: keyof MultiChartLayout['sync'], enabled: boolean) {
    if (key === 'symbol' || key === 'period') {
      if (options.canChangeLinks?.() === false) { menu.render(settings, suspended || replaying); return; }
      settings.slots = selections();
    }
    settings.sync[key] = enabled;
    save();
    if (key === 'indicators') refreshIndicators();
  }
  const menu = createMultiChartLayoutMenu(settingsHost, chooseMode, setSync, addSlot);
  const resize = createMultiChartResize(host, {
    read: () => settings.ratios,
    change(axis, ratio, commit) {
      settings.ratios[axis] = ratio;
      applyRatios();
      if (commit) saveMultiChartLayout(settings);
    },
  });

  function syncRangeFrom(chart: WorkspaceChart['chart']) {
    focusViewport.cancel(chart);
    sync.syncRangeFrom(chart);
  }

  function applySync() {
    const linked = !suspended && settings.activeSlots.length > 0 && focusedChart === undefined && !focusResizing;
    sync.setOptions({ crosshair: linked && settings.sync.crosshair, range: linked && !replaying && settings.sync.range });
  }

  function showFocusControls() {
    const available = !suspended && settings.activeSlots.length > 0;
    const canStart = options.canFocusChart?.() !== false;
    const button = options.primaryFocusButton;
    if (button) {
      const active = focusedChart === 0;
      button.hidden = !available;
      button.disabled = !active && !canStart;
      const label = t(active ? '恢复布局' : '放大图表');
      if (button.textContent !== label) button.textContent = label;
      button.title = t(active ? '恢复布局' : '放大主图');
      button.setAttribute('aria-pressed', String(active));
    }
    controller.setFocusedSlot(focusedChart, available && canStart);
    refreshLinkControls();
  }

  function setChartFocus(next: FocusSlot | undefined) {
    if (focusedChart === next) return;
    const sequence = ++focusSequence;
    if (focusedChart === undefined) gridScrollTop = host.scrollTop;
    focusResizing = true;
    applySync();
    const views = [{ ...options.primary, readDataset: () => options.readPrimary().dataset },
      ...chartPeers.map((peer) => ({ ...peer, readDataset: peer.getDataset }))];
    void focusViewport.transition(views, () => {
      focusedChart = next;
      if (next === undefined) delete host.dataset.focusedChart;
      else host.dataset.focusedChart = String(next);
      showFocusControls();
      resize.refresh(next === undefined && !suspended ? settings.mode : 'single');
      host.scrollTop = next === undefined ? gridScrollTop : 0;
      options.onChartFocusChange?.();
    }).then(() => {
      if (sequence !== focusSequence) return;
      focusResizing = false;
      applySync();
    });
  }

  function revealBacktestChart(slot: ChartSlot) {
    if (focusedChart !== undefined && focusedChart !== slot) setChartFocus(undefined);
  }

  function backtestCharts() {
    return suspended || restoringLayout ? [] : controller.backtestCharts();
  }

  function readBacktestSource(slot: ChartSlot) {
    return suspended || restoringLayout ? undefined : controller.readBacktestSource(slot);
  }

  function readBacktestScriptConfig(slot: ChartSlot, id: string): { override?: ChartScriptOverride } | undefined {
    if (!readBacktestSource(slot) || !indicatorIds(slot).includes(id)) return;
    return { override: settings.scriptOverrides[slot - 1][id] };
  }

  function focusBacktestTrade(slot: ChartSlot, target: BacktestTradeTarget) {
    if (suspended || restoringLayout) return false;
    const focused = controller.focusBacktestTrade(slot, target, (view) => {
      revealBacktestChart(slot);
      focusViewport.cancel(view.chart);
    });
    if (focused) activeChart = slot;
    return focused;
  }

  function openBacktestScriptSettings(slot: ChartSlot, scriptId: string, opener: HTMLElement) {
    if (replaying || !options.onScriptSettings || !indicatorIds(slot).includes(scriptId)) return false;
    const source = readBacktestSource(slot);
    const context = contexts.get(slot);
    if (!source || context?.dataset !== source.dataset || context.signal.aborted) return false;
    revealBacktestChart(slot);
    return controller.openBacktestScriptSettings(slot, scriptId, opener);
  }

  function toggleChartFocus(slot: FocusSlot) {
    if (focusedChart === slot) {
      setChartFocus(undefined);
      return true;
    }
    if (suspended || !settings.activeSlots.length || options.canFocusChart?.() === false
      || (slot !== 0 && !chartPeers.some((peer) => peer.id === slot))) return false;
    activeChart = slot;
    setChartFocus(slot);
    return true;
  }

  function slotAt(target: EventTarget | null): FocusSlot | undefined {
    if (!(target instanceof Element) || !host.contains(target)) return;
    const slot = Number(target.closest<HTMLElement>('.multi-chart-panel')?.dataset.slot);
    if (slot === 1 || slot === 2 || slot === 3) return slot;
    if (target.closest('.chart-body')) return 0;
  }

  function rememberActiveChart(event: Event) {
    const slot = slotAt(event.target);
    if (slot !== undefined) activeChart = slot;
  }

  host.addEventListener('pointerdown', rememberActiveChart, { capture: true });
  host.addEventListener('focusin', rememberActiveChart, { capture: true });
  host.addEventListener('click', (event) => {
    if (event.defaultPrevented || !event.altKey || event.shiftKey || event.metaKey || event.ctrlKey || event.button !== 0
      || !(event.target instanceof Element) || !event.target.closest('#chart, .multi-chart-plot')
      || event.target.closest('button, a, input, select, textarea, [contenteditable], [role="menu"]')) return;
    const slot = slotAt(event.target);
    if (slot === undefined || (slot === 0 ? options.isPrimaryDrawing?.()
      : chartPeers.find((peer) => peer.id === slot)?.isDrawingInteraction()) || !toggleChartFocus(slot)) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey
      || document.querySelector('dialog[open]') || (event.target instanceof Element
        && event.target.closest('input, select, textarea, [contenteditable], [role="menu"]'))) return;
    if (event.key === 'Escape' && !event.altKey && focusedChart !== undefined) {
      event.preventDefault();
      setChartFocus(undefined);
    } else if (event.key === 'Enter' && event.altKey) {
      const slot = slotAt(event.target) ?? focusedChart ?? activeChart;
      if (toggleChartFocus(slot === 0 || settings.activeSlots.includes(slot) ? slot : 0)) event.preventDefault();
    }
  });
  options.primaryFocusButton?.addEventListener('click', () => toggleChartFocus(0));
  const primaryLinkButton = options.primaryLinkButton;
  primaryLinkButton?.addEventListener('click', () => openLinkGroups(0, primaryLinkButton));
  onLocaleChange(showFocusControls);

  function applyRatios() {
    for (const axis of ['columns', 'rows'] as const) {
      const ratio = settings.ratios[axis];
      host.style.setProperty(`--chart-grid-${axis}-start`, `${ratio}fr`);
      host.style.setProperty(`--chart-grid-${axis}-end`, `${1 - ratio}fr`);
    }
  }

  function update(comparisons?: readonly PeerComparisonSnapshot[]) {
    if (restoringLayout) return;
    const mode = suspended ? 'single' : settings.mode;
    const visible = mode === 'single' ? [] : settings.activeSlots;
    host.dataset.chartView = mode;
    host.dataset.chartSlots = String(visible.length);
    applyRatios();
    resize.refresh(focusedChart === undefined ? mode : 'single');
    showFocusControls();
    menu.render(settings, suspended || replaying);
    applySync();
    if (replaying) return;
    controller.setPresentation(settings.styles, settings.sync.drawings, settings.priceScales, settings.indicatorPanes,
      settings.displayPreferences);
    const desired = visible.length ? selections() : [];
    const key = JSON.stringify(visible.map((slot) => [slot, desired[slot - 1]]));
    if (applied === key && !comparisons?.length) return;
    applied = key;
    controller.setLayout(visible, desired, comparisons);
    stream?.setSelections(document.hidden ? [] : visible.map((slot) => desired[slot - 1]));
    notifyBacktestSourceChange();
  }

  function save() {
    saveMultiChartLayout(settings);
    update();
  }

  function chooseMode(mode: ChartLayoutMode) {
    if (replaying) return;
    setChartFocus(undefined);
    const previous = settings.activeSlots;
    settings.slots = selections();
    settings.mode = mode;
    settings.activeSlots = mode === 'single' ? [] : mode === 'grid' ? [...chartSlots] : [settings.activeSlots[0] ?? 1];
    for (const slot of previous) {
      if (!settings.activeSlots.includes(slot)) controller.clearForwardHistory(slot);
    }
    save();
  }

  function closeSlot(slot: ChartSlot) {
    if (replaying) return;
    setChartFocus(undefined);
    settings.slots = selections();
    settings.activeSlots = settings.activeSlots.filter((id) => id !== slot);
    controller.clearForwardHistory(slot);
    settings.mode = settings.activeSlots.length === 0 ? 'single'
      : settings.activeSlots.length === 1 && settings.mode === 'grid' ? 'columns' : settings.mode;
    save();
    menu.focusAdd();
  }

  function addSlot() {
    const slot = chartSlots.find((id) => !settings.activeSlots.includes(id));
    if (!slot || suspended || replaying) return;
    const base = selections()[slot - 1];
    const defaults = workbenchPreferences();
    const add = (selection: MarketSelection) => {
      if (settings.activeSlots.includes(slot) || suspended || replaying) return;
      setChartFocus(undefined);
      settings.slots = selections();
      settings.styles[slot - 1] = defaults.chartStyle;
      settings.activeSlots = [...settings.activeSlots, slot].sort();
      settings.mode = settings.activeSlots.length > 1 ? 'grid' : 'columns';
      selectSlot(slot, selection);
    };
    if (base.symbol === 'DEMO') add(demoSelection(defaults.chartPeriod === '5m' || defaults.chartPeriod === '1h' ? defaults.chartPeriod : base.period));
    else options.pickSymbol(slot, (symbol) => add(marketSelection(symbol, defaults.chartPeriod || base.period,
      defaults.chartSession === 'remember' ? base.tradeSessions : defaults.chartSession)));
  }

  function selectSlot(slot: ChartSlot, selection: MarketSelection) {
    if (suspended || replaying || !settings.activeSlots.includes(slot)) return;
    commitSelections(changeLinkedSelection(linkedSelections(), slot, selection, settings.linkGroups, settings.sync));
  }

  function refreshIndicators() {
    for (const context of contexts.values()) renderIndicators(context);
  }

  function cancelReplayLoad() {
    replaySession?.controller.abort();
    replaySession = undefined;
  }

  function setReplayMode(next: boolean) {
    if (replaying === next) return;
    replaying = next;
    if (!next) {
      cancelReplayLoad();
      applied = '';
    }
    controller.setReplayMode(next);
    if (next) stream?.setSelections([]);
    update();
    if (!next && desktop && !suspended && !document.hidden) controller.refresh();
  }

  async function showReplayFrame(frame: Dataset, source: Dataset) {
    if (!replaying) return;
    const bar = frame.candles.at(-1);
    const last = source.candles.at(-1);
    const cutoff = bar && replayBarClose(frame, bar);
    if (cutoff === undefined) {
      cancelReplayLoad();
      for (const { slot } of controller.readReplaySources()) {
        controller.setReplayFrame(slot, undefined, { warning: '无法核对当前回放时点的 K 线收盘时间。' });
      }
      return;
    }

    if (!replaySession || replaySession.source !== source || cutoff < replaySession.from) {
      const prior = replaySession;
      const previous = prior?.source === source ? await prior.samples : [];
      if (!replaying || replaySession !== prior) return;
      cancelReplayLoad();
      const request = new AbortController();
      const range = { from: cutoff, to: Math.max(cutoff, (last && replayBarClose(source, last)) ?? cutoff) };
      const samples = Promise.all(controller.readReplaySources().map(async ({ slot, selection, dataset }): Promise<ReplaySample> => {
        controller.setReplayFrame(slot, undefined, { pending: true });
        const known = previous.find((sample) => sample.slot === slot)?.dataset ?? dataset;
        try {
          return { slot, ...await loadMultiChartReplayData(selection, range, known, request.signal) };
        } catch (error) {
          return { slot, warning: request.signal.aborted ? undefined : marketError(error) };
        }
      }));
      replaySession = { source, from: cutoff, controller: request, samples, lastShown: new Map() };
    }

    const session = replaySession;
    const samples = await session.samples;
    if (!replaying || replaySession !== session || session.controller.signal.aborted) return;
    await Promise.all(samples.map(({ slot, dataset, warning }) => {
      const prefix = dataset && replayPrefix(dataset, cutoff);
      const count = prefix?.candles.length ?? 0;
      if (session.lastShown.get(slot) === count) return;
      session.lastShown.set(slot, count);
      return controller.setReplayFrame(slot, prefix, { warning });
    }));
  }

  update();
  if (desktop) {
    window.setInterval(() => {
      if (restoringLayout || suspended || replaying || document.hidden || settings.mode === 'single') return;
      stream?.refresh();
      controller.refresh(stream?.needsHistory);
    }, 30_000);
    const visibilityChanged = () => {
      if (restoringLayout) return;
      const visible = !suspended && !replaying && !document.hidden && settings.mode !== 'single';
      const desired = visible ? selections() : [];
      stream?.setSelections(visible ? settings.activeSlots.map((slot) => desired[slot - 1]) : []);
      if (visible) controller.refresh();
    };
    document.addEventListener('visibilitychange', visibilityChanged);
  }
  return {
    update,
    backtestCharts, readBacktestSource, readBacktestScriptConfig, focusBacktestTrade, openBacktestScriptSettings,
    activeSlot(): FocusSlot {
      if (focusedChart === undefined) activeChart = slotAt(host.ownerDocument.activeElement) ?? activeChart;
      const slot = focusedChart ?? activeChart;
      return !suspended && slot !== 0 && chartPeers.some(({ id }) => id === slot) ? slot : 0;
    },
    viewState() {
      return { mode: settings.mode, slots: [0 as const, ...settings.activeSlots], sync: { ...settings.sync },
        link_groups: structuredClone(settings.linkGroups), ratios: { ...settings.ratios }, focused: focusedChart ?? null,
        suspended, locked: restoringLayout || replaying || focusResizing || chartPeers.some(peer => peer.isDrawingInteraction()) };
    },
    chartForSlot(slot: FocusSlot) {
      return slot === 0 ? options.primary : settings.activeSlots.includes(slot) ? readBacktestSource(slot)?.view : undefined;
    },
    focusSlot(slot: FocusSlot | null) {
      if (slot === null) { setChartFocus(undefined); return true; }
      return focusedChart === slot || toggleChartFocus(slot);
    },
    agentLayout: chooseMode,
    agentLink(key: 'symbol' | 'period' | 'range' | 'crosshair', enabled: boolean) {
      if (options.canChangeLinks?.() === false || replaying || suspended) return false;
      // Explicitly unlinking all charts must also remove A-D membership for this axis.
      if ((key === 'symbol' || key === 'period') && !enabled) {
        settings.slots = selections();
        settings.linkGroups[key] = [null, null, null, null];
      }
      setSync(key, enabled);
      return true;
    },
    agentCharts() {
      const current = linkedSelections();
      return [0 as const, ...settings.activeSlots].map((slot) => ({ slot, selection: current[slot],
        scriptIds: slot === 0 ? options.sharedIndicatorIds() : indicatorIds(slot) }));
    },
    setChartMarket(slot: FocusSlot, selection: MarketSelection) {
      if (suspended || replaying || restoringLayout || (slot !== 0 && !settings.activeSlots.includes(slot))) return;
      const before = linkedSelections();
      const next = changeLinkedSelection(before, slot, selection, settings.linkGroups, settings.sync);
      commitSelections(next);
      return [0 as const, ...settings.activeSlots].flatMap((target) =>
        target === slot || !sameMarketSelection(before[target], next[target]) ? [{ slot: target, selection: next[target] }] : []);
    },
    async hideChartScript(slot: ChartSlot, id: string) {
      if (suspended || replaying || restoringLayout || !settings.activeSlots.includes(slot)) return;
      const ids = indicatorIds(slot);
      if (!ids.includes(id)) return;
      const { persisted, rendering } = setIndicatorIds(slot, ids.filter((candidate) => candidate !== id));
      await rendering;
      return { persisted };
    },
    quickActions: controller.quickActions,
    openLinkGroups,
    canOpenLinkGroups: (slot: ChartLinkSlot) => Boolean(linkState(slot)) && options.canChangeLinks?.() !== false,
    refresh() {
      if (replaying || restoringLayout) return;
      stream?.refresh();
      controller.refresh();
    },
    refreshIndicators, attachLibraryScript,
    setTimeAxes: controller.setTimeAxes,
    setTradeMarkersVisible(visible: boolean) {
      showTrades = visible;
      for (const { view } of contexts.values()) view.setTradeMarkersVisible(visible);
    },
    syncPrimaryRange: () => syncRangeFrom(options.primary.chart),
    revealPrimary() {
      if (focusedChart !== undefined && focusedChart !== 0) setChartFocus(undefined);
      focusViewport.cancel(options.primary.chart);
    },
    refreshFocusControls: showFocusControls,
    setReplayMode,
    setBarCloseCountdownSuspended: controller.setBarCloseCountdownSuspended,
    cancelReplayLoad,
    showReplayFrame,
    suspend(next: boolean) {
      if (suspended === next) return;
      if (next) setChartFocus(undefined);
      suspended = next;
      update();
      notifyBacktestSourceChange();
    },
    snapshot() { return readMultiChartLayout({ ...settings, slots: selections() }); },
    comparisonSnapshots: controller.comparisonSnapshots,
    async restore(snapshot: MultiChartLayout | undefined, restorePrimary: () => Promise<void>, comparisons?: readonly PeerComparisonSnapshot[]) {
      setChartFocus(undefined);
      restoringLayout = true;
      notifyBacktestSourceChange();
      let restored = false;
      try {
        await restorePrimary();
        for (const slot of chartSlots) controller.clearForwardHistory(slot);
        settings = readMultiChartLayout(snapshot);
        controller.resetPriceScales();
        saveMultiChartLayout(settings);
        restored = true;
      } finally {
        restoringLayout = false;
        update(restored ? comparisons : undefined);
        notifyBacktestSourceChange();
      }
      refreshIndicators();
    },
  };
}
import { workbenchPreferences } from './workbench-preferences';
