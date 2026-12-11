import './multi-chart.css';
import { workbenchPreferences } from './workbench-preferences';
import { canFocusBacktestTrade, type BacktestTradeTarget } from './backtest-trade-focus';
import { createWorkspaceChart, readChartStyle, type ChartStyle } from './chart';
import { createChartContextMenu, type ChartContextAction } from './chart-context-menu';
import { chartCustomRangeDefaults, loadChartCustomRange } from './chart-custom-range';
import type { ChartDateOptions } from './chart-date';
import {
  captureChartIntervalPosition, loadChartIntervalHistory, restoreChartIntervalPosition, type ChartIntervalPosition,
} from './chart-interval-position';
import { readChartDisplayPreferences, sameChartDisplayPreferences, type ChartDisplayPreferences } from './chart-display-preferences';
import type { ChartDisplaySettingsTarget } from './chart-display-settings';
import type { ChartCompanyEventSource } from './chart-company-events';
import { createChartDrawingMenu } from './chart-drawing-menu';
import { readChartPriceScale, type ChartPriceScaleMode, type ChartPriceScaleSettings } from './chart-price-scale';
import { createChartPriceScaleControl } from './chart-price-scale-control';
import { chartSearchKey } from './chart-search-keyboard';
import { chartRangeBounds, chartRangePeriods, type ChartRangePreset } from './chart-range';
import { createChartRangeControl } from './chart-range-control';
import { loadChartRangeHistory, readChartHistoryPage } from './chart-range-history';
import { tradeSessionLabels } from './chart-sessions';
import { bindChartStyleControl } from './chart-style-control';
import { createChartTableView } from './chart-table-view';
import { createChartTools, type ChartDrawingTool } from './chart-tools';
import type { ChartTextDraft } from './chart-text-prompt';
import { findHistoricalBar, retainEarlierHistory } from './chart-history';
import { createComparison, type ComparisonSettings } from './comparison';
import { createChartComparisonControls } from './comparison-controls';
import { maxBars, sameCandle, sameCandles, type Candle, type Dataset } from './data';
import { chartClocks, chartTradingDate, exchangeClock } from './exchange-time';
import { forwardHistoryViewState, loadForwardHistory, type ForwardHistoryWindow } from './forward-history';
import { createForwardHistoryView, type ForwardHistoryInput } from './forward-history-view';
import { getLocale, onLocaleChange, t } from './i18n';
import { readIndicatorPanePreferences, type IndicatorPanePreferences } from './indicator-pane-layout';
import { bindMarketExchangeStatus, type MarketExchangeStatusSource } from './market-exchange-status';
import { withSecondarySessionDefault } from './multi-chart-data';
import { createPeriodCatalog, createPeriodSelector, type PeriodCatalog } from './period-selector';
import { onProviderSymbolNamesChange } from './symbol-display-name';
import {
  demoPeriodGroups, desktop, isCustomMarketPeriod, marketError, marketPeriodGroups, marketPeriodLabel,
  marketPeriodSeconds, marketPeriodTimeframe, marketSelection, normalizeMarketPeriod, sameMarketSelection,
  refreshMarketSymbolNames, supportsFullMarketSession, type MarketPeriod, type MarketSelection,
  type MarketUpdate,
} from './market-feed';

type WorkspaceView = ReturnType<typeof createWorkspaceChart>;
type DrawingTools = ReturnType<typeof createChartTools>;
export type SlotNumber = 1 | 2 | 3;
export interface ChartLinkControlState { label: string; title?: string; disabled?: boolean; global?: boolean }
export type SecondaryChartAction = 'table' | 'settings' | 'data-window' | 'indicators' | 'backtest' | 'fit' | 'latest' | 'area' | 'refresh' | 'objects' | 'forward-history' | 'comparison' | 'date' | 'date-range';
type SecondaryChartSelectionAction = 'period' | 'symbol' | 'style';
type SlotLayout = 0 | 1 | 2 | 3 | readonly SlotNumber[];
type LoadPhase = 'loading' | 'ready' | 'empty' | 'error';

export interface PeerComparisonSnapshot {
  slot: SlotNumber;
  symbol: string;
  settings: ComparisonSettings;
}

export interface MultiChartPeer {
  id: SlotNumber;
  chart: WorkspaceView['chart'];
  priceSeries: WorkspaceView['priceSeries'];
  anchorMarketCursor: WorkspaceView['anchorMarketCursor'];
  paneLegends: WorkspaceView['paneLegends'];
  inspect: WorkspaceView['inspect'];
  getDataset: () => Dataset | undefined;
  isDrawingInteraction: () => boolean;
}

export interface SecondaryCandleStream extends MarketSelection {
  subscribed: boolean;
  current?: Candle;
  warning?: string;
}

export interface SecondaryReplaySource {
  slot: SlotNumber;
  selection: MarketSelection;
  dataset?: Dataset;
}

export interface SecondaryBacktestSource {
  view: WorkspaceView;
  dataset: Dataset;
  selection?: MarketSelection;
}

type ReplayFrameOptions = { pending?: boolean; warning?: string };
type Viewport = { from: number; to: number; anchor?: Candle['time'] };
type RangeRequest = { preset: ChartRangePreset; selection: MarketSelection; controller: AbortController };
type SlotDateWindow = { dataset: Dataset; first: Candle; last?: Candle; boundary?: 'before' | 'after'; warning?: string };
type IntervalPositionRequest = {
  selection: MarketSelection;
  position: ChartIntervalPosition;
  controller: AbortController;
  covered?: Dataset;
};

interface SecondaryReplay extends ReplayFrameOptions {
  dataset?: Dataset;
  liveViewport?: Viewport;
  drawingBarOpen: boolean;
  resumeLoad: boolean;
}

interface SecondaryForward extends ForwardHistoryWindow {
  rawViewport?: Viewport;
  suspendedViewport?: Viewport;
  drawingBarOpen: boolean;
}

export interface MultiChartOptions {
  companyEventSource?: ChartCompanyEventSource;
  marketExchangeStatus?: MarketExchangeStatusSource;
  openComparisonSearch?: Parameters<typeof createComparison>[2];
  load: (market: MarketSelection, signal: AbortSignal, onCache: (cached: Dataset) => void) => Promise<{ dataset: Dataset; warning?: string }>;
  pickSymbol: (slot: SlotNumber, select: (symbol: string) => void, initialQuery?: string) => boolean;
  canUseChartSearch?: () => boolean;
  promote: (slot: SlotNumber, market: MarketSelection) => void;
  onClose?: (slot: SlotNumber) => void;
  onToggleFocus?: (slot: SlotNumber) => void;
  onIndicators?: (slot: SlotNumber, opener?: HTMLElement) => boolean;
  onOpenBacktest?: (slot: SlotNumber, scriptId?: string) => void;
  onBacktestSourceChange?: () => void;
  onBacktestRangeChange?: (slot: SlotNumber) => void;
  onCloseIndicator?: (slot: SlotNumber, scriptId: string) => void;
  onConfigureScript?: (slot: SlotNumber, scriptId: string, opener: HTMLElement, available: () => boolean) => boolean;
  priceAlertAction?: (symbol: string, price: number) => ChartContextAction | undefined;
  onInspect?: (slot: SlotNumber) => void;
  onSymbolProfile?: (symbol: string, opener?: HTMLElement) => void;
  symbolNewsAction?: (symbol: string, opener: HTMLElement) => ChartContextAction | undefined;
  symbolNotesAction?: (symbol: string, opener: HTMLElement) => ChartContextAction | undefined;
  onDrawings?: (slot: SlotNumber, tools: DrawingTools, opener?: HTMLElement) => void;
  onDrawingProperties?: (slot: SlotNumber, tools: DrawingTools, drawingId: string, opener?: HTMLElement) => boolean;
  requestDrawingText?: (draft: ChartTextDraft, opener?: HTMLElement) => boolean;
  onDisplaySettings?: (target: ChartDisplaySettingsTarget, opener?: HTMLElement) => boolean;
  onOpenDate?: (options: ChartDateOptions) => boolean;
  onLinkGroups?: (slot: SlotNumber, opener: HTMLElement) => boolean;
  onStyleChange?: (slot: SlotNumber, style: ChartStyle) => void;
  onPriceScaleChange?: (slot: SlotNumber, scale: ChartPriceScaleSettings) => void;
  onDisplayPreferencesChange?: (slot: SlotNumber, preferences: ChartDisplayPreferences) => void;
  onIndicatorPanePreferencesChange?: (slot: SlotNumber, preferences: IndicatorPanePreferences) => void;
  labelFor?: (symbol: string) => string | undefined;
  onChartsChange?: (charts: readonly MultiChartPeer[]) => void;
  onSelectionChange?: (slot: SlotNumber, selection: MarketSelection) => void;
  onRangeIntent?: (chart: WorkspaceView['chart']) => void;
  onDataset?: (slot: SlotNumber, view: WorkspaceView, dataset: Dataset, signal: AbortSignal) => void | Promise<void>;
  allowDemo?: boolean;
  periodCatalog?: PeriodCatalog;
}

interface SecondarySlot {
  number: SlotNumber;
  panel: HTMLElement;
  picker: HTMLButtonElement;
  demoLabel: HTMLElement;
  periodSelector: ReturnType<typeof createPeriodSelector>;
  style: HTMLSelectElement;
  stopStyleControl: () => void;
  priceStyle: ChartStyle;
  priceScale: ChartPriceScaleSettings;
  displayPreferences: ChartDisplayPreferences;
  countdownBarTime?: Candle['time'];
  displaySettings?: HTMLButtonElement;
  forwardHistory: ReturnType<typeof createForwardHistoryView>;
  forward?: SecondaryForward;
  forwardRequest?: AbortController;
  linkControl?: HTMLButtonElement;
  rangeControl: ReturnType<typeof createChartRangeControl>;
  rangeRequest?: RangeRequest;
  rangeFeedback?: Parameters<SecondarySlot['rangeControl']['update']>[0];
  panePreferences: IndicatorPanePreferences;
  scaleTrigger: HTMLButtonElement;
  scaleControl?: ReturnType<typeof createChartPriceScaleControl>;
  drawingToggle: HTMLButtonElement;
  drawingBar: HTMLElement;
  toolsHost: HTMLElement;
  drawings: HTMLButtonElement;
  tools?: DrawingTools;
  fit: HTMLButtonElement;
  date?: HTMLButtonElement;
  dateRequest?: AbortController;
  dateFeedback?: string;
  promote: HTMLButtonElement;
  close?: HTMLButtonElement;
  focus?: HTMLButtonElement;
  refresh: HTMLButtonElement;
  overlay: HTMLElement;
  spinner: HTMLElement;
  overlayText: HTMLElement;
  status: HTMLElement;
  details: HTMLElement;
  sessionStrip: HTMLElement;
  sessionOption: HTMLLabelElement;
  sessionInput: HTMLInputElement;
  sessionLabel: HTMLElement;
  sessionKey: HTMLUListElement;
  exchangeStatus?: ReturnType<typeof bindMarketExchangeStatus>;
  comparison?: ReturnType<typeof createComparison>;
  comparisonControls?: ReturnType<typeof createChartComparisonControls>;
  plot: HTMLElement;
  view: WorkspaceView;
  contextMenu: ReturnType<typeof createChartContextMenu>;
  table: ReturnType<typeof createChartTableView>;
  stopTableUpdates: () => void;
  dataset?: Dataset;
  intervalHistory?: Dataset;
  intervalPosition?: IntervalPositionRequest;
  intervalWarning?: string;
  replay?: SecondaryReplay;
  provisional?: Candle;
  stream?: SecondaryCandleStream;
  receiving: boolean;
  liveConfirmed: Map<number, Candle>;
  peer: MultiChartPeer;
  presented?: MarketSelection;
  load?: AbortController;
  history: { pending?: AbortController; exhausted?: boolean; retryAt?: number; status?: string; warning?: string };
  indicators?: AbortController;
  phase: LoadPhase;
  warning?: string;
  pickVersion: number;
  viewportIntent: number;
}

const slotNumbers = [1, 2, 3] as const;
const defaultSymbols = ['NVDA.US', 'SPY.US', 'QQQ.US'];
const defaultPriceScale = readChartPriceScale(undefined);
const defaultDisplayPreferences = readChartDisplayPreferences(undefined);
const defaultPanePreferences = readIndicatorPanePreferences(undefined);

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function button(className: string, activate: () => void) {
  const control = node('button', `button ${className}`);
  control.type = 'button';
  control.addEventListener('click', activate);
  return control;
}

function labelControl(element: HTMLElement, label: string) {
  element.setAttribute('aria-label', label);
  element.title = label;
}

function sameDataset(previous: Dataset | undefined, next: Dataset) {
  return previous?.name === next.name && previous.interval === next.interval
    && previous.marketTradeSessions === next.marketTradeSessions
    && sameCandles(previous.candles, next.candles);
}

function emptyDataset(market: MarketSelection): Dataset {
  return {
    name: market.symbol === 'DEMO' ? '演示行情' : market.symbol,
    demo: market.symbol === 'DEMO',
    interval: marketPeriodSeconds(market.period),
    pineTimeframe: marketPeriodTimeframe(market.period),
    cadenceLabel: marketPeriodLabel(market.period),
    marketTradeSessions: market.tradeSessions,
    hasVolume: true,
    candles: [],
  };
}

function matchesSelection(data: Dataset, selection: MarketSelection) {
  return data.interval === marketPeriodSeconds(selection.period)
    && (selection.symbol === 'DEMO' ? data.demo === true : !data.demo && data.name === selection.symbol
      && (data.marketTradeSessions ?? 'intraday') === (selection.tradeSessions ?? 'intraday'));
}

export function createMultiChart(host: HTMLElement, options: MultiChartOptions) {
  host.classList.add('multi-chart-slots');
  host.hidden = true;
  const periodCatalog = options.periodCatalog ?? createPeriodCatalog(marketPeriodGroups, normalizeMarketPeriod);
  const markets = new Map<SlotNumber, MarketSelection>(slotNumbers.map((slot) => [slot, withSecondarySessionDefault({
    symbol: options.allowDemo ? 'DEMO' : defaultSymbols[slot - 1],
    period: '5m',
  })]));
  const slots = new Map<SlotNumber, SecondarySlot>();
  let visible = new Set<SlotNumber>();
  let destroyed = false;
  let replaying = false;
  let focusedSlot: SlotNumber | 0 | undefined;
  let focusAvailable = false;
  let timeAxes: Parameters<WorkspaceView['setTimeAxes']>[0] | undefined;
  let styles: readonly ChartStyle[] = [];
  let priceScales: readonly ChartPriceScaleSettings[] = [];
  let displayPreferences: readonly ChartDisplayPreferences[] = [];
  let indicatorPanes: readonly IndicatorPanePreferences[] = [];
  let drawingsShared = false;
  let readLinkControl: (slot: SlotNumber) => ChartLinkControlState | undefined = () => undefined;

  const selectionFor = (number: SlotNumber) => markets.get(number)!;
  const styleFor = (number: SlotNumber) => styles[number - 1] ?? 'candles';
  const scaleFor = (number: SlotNumber) => priceScales[number - 1] ?? defaultPriceScale;
  const displayFor = (number: SlotNumber) => displayPreferences[number - 1] ?? defaultDisplayPreferences;
  const panePreferencesFor = (number: SlotNumber) => indicatorPanes[number - 1] ?? defaultPanePreferences;
  const isVisible = (number: SlotNumber) => visible.has(number) && !destroyed;
  const canUseChartRange = (number: SlotNumber) => isVisible(number) && (focusedSlot === undefined || focusedSlot === number);
  const liveFrame = (slot: SecondarySlot) => slot.forward?.dataset ?? slot.intervalHistory ?? slot.dataset;
  const isDetached = (slot: SecondarySlot) => Boolean(slot.forward || slot.intervalHistory);
  const visibleDataset = (slot: SecondarySlot) => replaying ? slot.replay?.dataset : liveFrame(slot);
  let countdownSuspended = false;

  function canConfigureCountdown(slot: SecondarySlot) {
    return desktop && Boolean(options.marketExchangeStatus) && canUseChartRange(slot.number)
      && !countdownSuspended && !replaying && !isDetached(slot) && selectionFor(slot.number).symbol !== 'DEMO';
  }

  function updateBarCloseCountdown(slot: SecondarySlot) {
    const bar = slot.provisional;
    const selection = selectionFor(slot.number);
    const live = bar && bar.time === slot.countdownBarTime && canConfigureCountdown(slot)
      && slot.displayPreferences.barCloseCountdown && slot.stream?.subscribed === true
      && !slot.stream.warning && !slot.intervalPosition && !slot.rangeRequest && !slot.dateRequest && !slot.table.isOpen()
      && sameMarketSelection(slot.presented, selection) && sameMarketSelection(slot.stream, selection)
      && slot.dataset && matchesSelection(slot.dataset, selection);
    slot.view.setBarCloseCountdownBar(live ? bar : undefined);
  }

  function linkControlState(slot: SecondarySlot) {
    return !replaying && canUseChartRange(slot.number) ? readLinkControl(slot.number) : undefined;
  }

  function openLinkGroups(slot: SecondarySlot, opener: HTMLElement) {
    const state = linkControlState(slot);
    return state && !state.disabled ? options.onLinkGroups?.(slot.number, opener) ?? false : false;
  }

  function updateLinkControl(slot: SecondarySlot) {
    const button = slot.linkControl;
    if (!button) return;
    const state = linkControlState(slot);
    button.hidden = !state;
    button.disabled = Boolean(state?.disabled);
    if (!state) return;
    if (button.textContent !== state.label) button.textContent = state.label;
    const title = state.title ?? t('标的与周期联动');
    if (button.title !== title) labelControl(button, title);
    button.toggleAttribute('data-link-global', Boolean(state.global));
  }

  function setPriceStyle(slot: SecondarySlot, style: ChartStyle) {
    slot.style.value = style;
    if (slot.priceStyle === style) return;
    slot.priceStyle = style;
    slot.tools?.selectCursor();
    slot.view.setPriceStyle(style);
    updateTable(slot);
  }

  function choosePriceStyle(slot: SecondarySlot, style: ChartStyle) {
    if (replaying || !isVisible(slot.number)) return false;
    if (options.onStyleChange) options.onStyleChange(slot.number, style);
    else {
      styles = slotNumbers.map((id) => id === slot.number ? style : styleFor(id));
      setPriceStyle(slot, style);
    }
    return true;
  }

  function updateTable(slot: SecondarySlot, opening = false) {
    if (!opening && !slot.table.isOpen()) return;
    const market = selectionFor(slot.number);
    const current = visibleDataset(slot);
    const provisional = replaying || isDetached(slot) ? undefined : slot.provisional?.time;
    const { dataset, averaged } = slot.view.tableSnapshot();
    const tail = provisional ?? current?.candles.at(-1)?.time;
    const data = dataset && tail !== undefined && matchesSelection(dataset, market)
      && dataset.priceBasisSnapshot === current?.priceBasisSnapshot
      && (!replaying || dataset.candles.length === current?.candles.length)
      && dataset.candles.at(-1)?.time === tail ? dataset : undefined;
    const visible = slot.view.chart.timeScale().getVisibleRange();
    const range = typeof visible?.from === 'number' && typeof visible.to === 'number' ? { from: visible.from, to: visible.to } : undefined;
    slot.table.setData(data, {
      identity: JSON.stringify([market.symbol, market.period, market.tradeSessions, replaying, current?.priceBasisSnapshot,
        Boolean(slot.intervalHistory)]),
      symbolLabel: market.symbol === 'DEMO' ? t('演示行情') : options.labelFor?.(market.symbol),
      contextLabel: [t('副图 {slot}', { slot: slot.number }), replaying && t('K 线回放'),
        !replaying && slot.intervalHistory && t('历史行情'),
        current?.priceBasis === 'forward' && t('长桥前复权')].filter(Boolean).join(' · '),
      timeAxes, range, provisionalTime: provisional, averaged,
    });
  }

  function setPriceScale(slot: SecondarySlot, scale: ChartPriceScaleSettings) {
    if (slot.priceScale.mode === scale.mode && slot.priceScale.inverted === scale.inverted) return false;
    slot.tools?.selectCursor();
    slot.view.setPriceScale(scale);
    slot.priceScale = scale;
    slot.scaleControl?.refresh();
    return true;
  }

  function applyPriceScale(slot: SecondarySlot, patch: Partial<ChartPriceScaleSettings>) {
    const scale = readChartPriceScale({ ...slot.priceScale, ...patch });
    if (!isVisible(slot.number) || !setPriceScale(slot, scale)) return;
    priceScales = slotNumbers.map((id) => id === slot.number ? scale : scaleFor(id));
    options.onPriceScaleChange?.(slot.number, scale);
  }

  function setDisplayPreferences(slot: SecondarySlot, next: ChartDisplayPreferences) {
    const current = slot.displayPreferences;
    slot.displayPreferences = next;
    if (next === current || sameChartDisplayPreferences(next, current)) return false;
    if (!next.keepHistoricalPosition && slot.intervalPosition) {
      cancelIntervalPosition(slot);
      updateStatus(slot);
    }
    slot.view.setDisplayPreferences(next);
    updateBarCloseCountdown(slot);
    return true;
  }

  function applyDisplayPreferences(slot: SecondarySlot, next: ChartDisplayPreferences) {
    const { number } = slot;
    if (slots.get(number) !== slot || !canUseChartRange(number) || !setDisplayPreferences(slot, next)) return;
    displayPreferences = slotNumbers.map((id) => id === number ? next : displayFor(id));
    options.onDisplayPreferencesChange?.(number, next);
    slot.scaleControl?.refresh();
  }

  function openDisplaySettings(slot: SecondarySlot, opener: HTMLElement | undefined = slot.displaySettings) {
    const { number } = slot;
    const available = () => slots.get(number) === slot && isVisible(number)
      && (focusedSlot === undefined || focusedSlot === number);
    if (!available()) return false;
    return options.onDisplaySettings?.({
      get label() { return t('副图 {slot}', { slot: number }); },
      available,
      read: () => slot.displayPreferences,
      style: () => slot.priceStyle,
      companyEventsAvailable: () => {
        const data = visibleDataset(slot);
        return Boolean(options.companyEventSource && !replaying && data && !data.demo && matchesSelection(data, selectionFor(number)));
      },
      apply(preferences) {
        if (available()) applyDisplayPreferences(slot, readChartDisplayPreferences(preferences));
      },
    }, opener) ?? false;
  }

  function fitSlot(slot: SecondarySlot) {
    slot.viewportIntent += 1;
    const cancelled = cancelIntervalPosition(slot);
    cancelChartRange(slot);
    const cancelledDate = cancelDateNavigation(slot);
    slot.tools?.selectCursor();
    slot.view.resetView();
    slot.scaleControl?.refresh();
    if (cancelled || cancelledDate) updateStatus(slot);
    options.onRangeIntent?.(slot.view.chart);
  }

  function latestSlot(slot: SecondarySlot) {
    slot.viewportIntent += 1;
    const cancelled = cancelIntervalPosition(slot);
    const cancelledDate = cancelDateNavigation(slot);
    if (slot.intervalHistory && !replaying) {
      leaveIntervalHistory(slot);
      if (!slot.dataset?.candles.length && !slot.load) void fetchSlot(slot);
    }
    cancelChartRange(slot);
    slot.view.cancelChartNavigation();
    slot.view.chart.timeScale().scrollToRealTime();
    if (cancelled || cancelledDate) updateStatus(slot);
    options.onRangeIntent?.(slot.view.chart);
  }

  function openTable(slot: SecondarySlot) {
    if (!canUseChartRange(slot.number)) return false;
    updateTable(slot, true);
    return slot.table.open(slot.plot);
  }

  function backtestCharts() {
    return slotNumbers.flatMap((slot) => slots.has(slot) && isVisible(slot)
      ? [{ slot, selection: { ...selectionFor(slot) } }] : []);
  }

  function readBacktestSource(number: SlotNumber): SecondaryBacktestSource | undefined {
    const slot = slots.get(number);
    if (!slot || !isVisible(number)) return;
    const selection = selectionFor(number);
    const dataset = visibleDataset(slot);
    if (!dataset?.candles.length || !sameMarketSelection(slot.presented, selection) || !matchesSelection(dataset, selection)) return;
    return { view: slot.view, dataset, selection: dataset.demo ? undefined : { ...selection } };
  }

  function focusBacktestTrade(number: SlotNumber, target: BacktestTradeTarget, reveal?: (view: WorkspaceView) => void) {
    const slot = slots.get(number);
    const source = readBacktestSource(number);
    if (!slot || !source || slot.tools?.isInteracting() || !slot.view.canFocusBacktestTrade(target)
      || !canFocusBacktestTrade(target, new Set(source.dataset.candles.map(({ time }) => time)))) return false;
    reveal?.(slot.view);
    if (!canUseChartRange(number) || readBacktestSource(number)?.dataset !== source.dataset) return false;
    slot.viewportIntent += 1;
    cancelChartRange(slot);
    const cancelledDate = cancelDateNavigation(slot);
    if (cancelIntervalPosition(slot) || cancelledDate) updateStatus(slot);
    slot.table.close(false);
    slot.view.cancelChartNavigation();
    slot.view.resetHistoryGesture();
    slot.contextMenu.close();
    if (!slot.view.focusBacktestTrade(target)) return false;
    slot.plot.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function canConfigureSlotScript(number: SlotNumber) {
    const slot = slots.get(number);
    return !replaying && canUseChartRange(number) && !slot?.tools?.isInteracting() && Boolean(readBacktestSource(number));
  }

  function openBacktestScriptSettings(number: SlotNumber, scriptId: string, opener: HTMLElement) {
    const available = () => canConfigureSlotScript(number);
    return available() && (options.onConfigureScript?.(number, scriptId, opener, available) ?? false);
  }

  function newsAction(slot: SecondarySlot, opener = slot.plot) {
    const selection = selectionFor(slot.number);
    if (replaying || isDetached(slot) || selection.symbol === 'DEMO' || !sameMarketSelection(slot.presented, selection)) return;
    return options.symbolNewsAction?.(selection.symbol, opener);
  }

  function notesAction(slot: SecondarySlot, opener = slot.plot) {
    const data = visibleDataset(slot);
    if (!data || data.demo || data.name !== selectionFor(slot.number).symbol) return;
    return options.symbolNotesAction?.(data.name, opener);
  }

  function canUseSlotSearch(slot: SecondarySlot) {
    return !replaying && canUseChartRange(slot.number) && !slot.tools?.isInteracting()
      && options.canUseChartSearch?.() !== false;
  }

  function openSlotSymbolSearch(slot: SecondarySlot, initialQuery?: string) {
    const { number } = slot;
    if (replaying) return false;
    const version = ++slot.pickVersion;
    return options.pickSymbol(number, (symbol) => {
      if (isVisible(number) && slot.pickVersion === version) {
        setSelection(number, { ...selectionFor(number), symbol }, true);
      }
    }, initialQuery);
  }

  function quickActions(number: SlotNumber) {
    const current = () => !destroyed && canUseChartRange(number) ? slots.get(number) : undefined;
    const canRun = (action: SecondaryChartAction | SecondaryChartSelectionAction) => {
      const slot = current();
      if (!slot || slot.tools?.isInteracting()) return false;
      const market = selectionFor(number);
      const hasBars = Boolean(visibleDataset(slot)?.candles.length);
      switch (action) {
        case 'table': return hasBars || slot.table.isOpen();
        case 'fit':
        case 'latest': return hasBars;
        case 'date':
        case 'date-range': return canUseSlotDate(slot) && !slot.dateRequest;
        case 'area': return hasBars && !slot.table.isOpen();
        case 'settings': return Boolean(options.onDisplaySettings);
        case 'data-window': return hasBars && Boolean(options.onInspect);
        case 'indicators': return !replaying && Boolean(options.onIndicators);
        case 'comparison': return slot.comparison?.available() ?? false;
        case 'backtest': return Boolean(options.onOpenBacktest);
        case 'objects': return !replaying && !slot.forward && hasBars && Boolean(slot.tools && options.onDrawings);
        case 'forward-history': return Boolean(forwardSelection(slot));
        case 'refresh': return !replaying && !isDetached(slot) && desktop && market.symbol !== 'DEMO'
          && !slot.load && !slot.history.pending && !slot.rangeRequest;
        case 'period': return canSelectPeriod(slot);
        case 'symbol': return canUseSlotSearch(slot) && market.symbol !== 'DEMO';
        case 'style': return !replaying;
      }
    };
    const canChooseDrawing = (mode: ChartDrawingTool) => {
      const slot = current();
      return !replaying && !slot?.forward && (slot?.tools?.canChooseDrawing(mode) ?? false);
    };
    const canSetPriceScaleMode = (mode: ChartPriceScaleMode) => {
      const slot = current();
      return Boolean(slot && !slot.scaleTrigger.disabled && !slot.tools?.isInteracting()
        && readChartPriceScale({ mode }).mode === mode && slot.view.isPriceScaleModeAvailable(mode));
    };
    return {
      canRun,
      newsAction(opener?: HTMLElement) {
        const slot = current();
        if (slot && !slot.tools?.isInteracting()) return newsAction(slot, opener);
      },
      notesAction(opener?: HTMLElement) {
        const slot = current();
        if (slot && !slot.tools?.isInteracting()) return notesAction(slot, opener);
      },
      selection: () => current() ? { ...selectionFor(number) } : undefined,
      style: () => current()?.priceStyle,
      priceScale: () => current()?.view.getPriceScale(),
      openPeriodSelector(opener?: HTMLElement) {
        const slot = current();
        return Boolean(slot && canRun('period') && slot.periodSelector.open(opener ?? slot.plot));
      },
      run(action: SecondaryChartAction) {
        const slot = current();
        if (!slot || !canRun(action)) return false;
        switch (action) {
          case 'table':
            if (!slot.table.isOpen()) return openTable(slot);
            slot.table.close();
            break;
          case 'settings': return openDisplaySettings(slot, slot.plot);
          case 'forward-history': return slot.forwardHistory.open(slot.plot);
          case 'data-window': options.onInspect?.(number); break;
          case 'indicators': options.onIndicators?.(number); break;
          case 'comparison': return slot.comparison?.open() ?? false;
          case 'backtest': options.onOpenBacktest?.(number); break;
          case 'objects': if (slot.tools) options.onDrawings?.(number, slot.tools, slot.plot); break;
          case 'fit': fitSlot(slot); break;
          case 'latest': latestSlot(slot); break;
          case 'date': return openSlotDate(slot);
          case 'date-range': return openSlotDate(slot, true);
          case 'area': return slot.view.navigate('area');
          case 'refresh': refresh(number); break;
        }
        return true;
      },
      setPeriod(period: MarketPeriod) {
        const slot = current();
        const normalized = normalizeSlotPeriod(number, period);
        return Boolean(slot && normalized && canRun('period') && slot.periodSelector.choose(normalized));
      },
      setSymbol(symbol: string) {
        return canRun('symbol') && setSelection(number, { ...selectionFor(number), symbol }, true);
      },
      setStyle(style: ChartStyle) {
        const slot = current();
        return Boolean(slot && canRun('style') && readChartStyle(style) === style && choosePriceStyle(slot, style));
      },
      canSetPriceScaleMode,
      setPriceScaleMode(mode: ChartPriceScaleMode) {
        const slot = current();
        if (!slot || !canSetPriceScaleMode(mode)) return false;
        applyPriceScale(slot, { mode });
        return true;
      },
      canChooseDrawing,
      chooseDrawing(mode: ChartDrawingTool) {
        const slot = current();
        if (!slot || !canChooseDrawing(mode) || !slot.tools?.chooseDrawing(mode)) return false;
        slot.table.close(false);
        showDrawingBar(slot, true);
        slot.plot.focus({ preventScroll: true });
        return true;
      },
    };
  }

  function resetPriceScale(slot: SecondarySlot) {
    slot.scaleControl?.close();
    slot.view.resetPriceScale(false);
    slot.scaleControl?.refresh();
  }

  function setIndicatorPanePreferences(slot: SecondarySlot, preferences: IndicatorPanePreferences) {
    if (slot.panePreferences === preferences) return;
    slot.panePreferences = preferences;
    slot.view.restoreIndicatorPanePreferences(preferences);
  }

  function showDrawingBar(slot: SecondarySlot, show: boolean) {
    if (!show) slot.tools?.selectCursor();
    slot.drawingBar.hidden = !show;
    slot.drawingToggle.setAttribute('aria-expanded', String(show));
  }

  function mountDrawingTools(slot: SecondarySlot) {
    if (slot.tools) return;
    const tools = createChartTools(slot.toolsHost, slot.view.chart, slot.view.priceSeries, () => slot.contextMenu.close(), {
      localId: `slot-${slot.number}`,
      requestText: options.requestDrawingText,
    });
    tools.setShared(drawingsShared);
    slot.tools = tools;
    if (!slot.forward && sameMarketSelection(slot.presented, selectionFor(slot.number))) tools.setDataset(liveFrame(slot));
  }

  function normalize(selection: MarketSelection) {
    if (options.allowDemo && selection.symbol === 'DEMO') {
      const period: MarketPeriod = selection.period === '1h' ? '1h' : '5m';
      return { symbol: 'DEMO', period };
    }
    return withSecondarySessionDefault(marketSelection(selection.symbol, selection.period, selection.tradeSessions));
  }

  function setSelection(number: number, input: MarketSelection, user = false) {
    if (destroyed || replaying || !slotNumbers.includes(number as SlotNumber)) return false;
    const id = number as SlotNumber;
    const slot = slots.get(id);
    let next: MarketSelection;
    try {
      next = normalize(input);
    } catch (error) {
      if (slot) {
        slot.warning = marketError(error);
        updateStatus(slot);
      }
      return false;
    }
    if (sameMarketSelection(selectionFor(id), next)) return true;
    markets.set(id, next);
    if (slot) {
      if (isVisible(id)) void fetchSlot(slot);
      else discardForwardHistory(slot);
    }
    if (user) options.onSelectionChange?.(id, { ...next });
    return true;
  }

  function updateFocusControl(slot: SecondarySlot) {
    if (!slot.focus) return;
    const focused = focusedSlot === slot.number;
    slot.focus.hidden = !focusAvailable && !focused;
    slot.focus.textContent = t(focused ? '恢复布局' : '放大图表');
    labelControl(slot.focus, focused ? t('恢复布局') : t('放大副图 {slot}', { slot: slot.number }));
    slot.focus.setAttribute('aria-pressed', String(focused));
  }

  function normalizeSlotPeriod(number: SlotNumber, input: string) {
    const period = normalizeMarketPeriod(input);
    if (selectionFor(number).symbol !== 'DEMO' || period === '5m' || period === '1h') return period;
  }

  function canSelectPeriod(slot: SecondarySlot) {
    return !replaying && canUseChartRange(slot.number) && !slot.tools?.isInteracting();
  }

  function updatePeriodControl(slot: SecondarySlot) {
    slot.periodSelector.setEnabled(!replaying && canUseChartRange(slot.number));
    slot.periodSelector.setPeriod(selectionFor(slot.number).period);
  }

  function canChangeSessions(slot: SecondarySlot) {
    return desktop && canSelectPeriod(slot) && !slot.forward;
  }

  function updateSessions(slot: SecondarySlot, data?: Dataset) {
    const market = selectionFor(slot.number);
    const eligible = desktop && supportsFullMarketSession(market);
    const legend = data?.marketTradeSessions === 'all' && Boolean(data.candles.length || slot.provisional);
    slot.sessionStrip.hidden = !eligible && !legend;
    slot.sessionOption.hidden = !eligible;
    slot.sessionInput.checked = market.tradeSessions === 'all';
    slot.sessionInput.disabled = !eligible || !canChangeSessions(slot);
    slot.sessionKey.hidden = !legend;
  }

  function updateControls(slot: SecondarySlot) {
    const market = selectionFor(slot.number);
    const demo = market.symbol === 'DEMO';
    if (!demo && isVisible(slot.number)) refreshMarketSymbolNames([market.symbol]);
    const name = demo ? t('演示行情') : options.labelFor?.(market.symbol);
    slot.panel.setAttribute('aria-label', t('副图 {slot}', { slot: slot.number }));
    slot.picker.textContent = market.symbol;
    labelControl(slot.picker, t('为副图 {slot} 选择标的', { slot: slot.number }));
    slot.picker.hidden = demo;
    slot.demoLabel.textContent = name ?? '';
    slot.demoLabel.hidden = !demo;
    slot.promote.hidden = demo;
    slot.refresh.hidden = demo;
    slot.promote.textContent = t('移到主图');
    labelControl(slot.promote, t('将副图 {slot} 移到主图', { slot: slot.number }));
    if (slot.close) labelControl(slot.close, t('关闭副图 {slot}', { slot: slot.number }));
    updateFocusControl(slot);
    updateLinkControl(slot);
    slot.fit.textContent = t('全览');
    labelControl(slot.fit, t('全览副图 {slot}', { slot: slot.number }));
    if (slot.date) {
      slot.date.textContent = t('日期');
      labelControl(slot.date, t('跳到日期'));
    }
    slot.refresh.textContent = t('同步');
    labelControl(slot.refresh, t('同步副图 {slot} 的行情', { slot: slot.number }));
    updatePeriodControl(slot);
    labelControl(slot.style, t('副图 {slot} 图表类型', { slot: slot.number }));
    slot.style.value = slot.priceStyle;
    if (slot.displaySettings) {
      slot.displaySettings.textContent = t('图表设置');
      labelControl(slot.displaySettings, t('图表设置'));
    }
    slot.drawingToggle.textContent = t('绘图');
    labelControl(slot.drawingToggle, t('副图 {slot} 绘图工具', { slot: slot.number }));
    slot.drawings.textContent = t('画线对象');
    labelControl(slot.drawings, t('副图 {slot} 画线对象', { slot: slot.number }));
    slot.plot.setAttribute('aria-label', t('副图 {slot} K 线', { slot: slot.number }));
    slot.sessionLabel.textContent = t('显示夜盘、盘前和盘后');
    slot.sessionKey.setAttribute('aria-label', t('时间轴交易时段'));
    for (const item of slot.sessionKey.querySelectorAll('li')) {
      const phase = item.dataset.session as keyof typeof tradeSessionLabels;
      item.textContent = t(tradeSessionLabels[phase]);
    }
    if (!demo) slot.view.setInstrumentLabel(name);
  }

  function updateStatus(slot: SecondarySlot) {
    updateExchangeStatus(slot);
    updateComparison(slot);
    const replay = slot.replay;
    const forward = !replaying ? slot.forward : undefined;
    const intervalHistory = !replaying && slot.intervalHistory;
    const data = visibleDataset(slot);
    const bars = data?.candles.length ?? 0;
    updateSessions(slot, data);
    const demo = selectionFor(slot.number).symbol === 'DEMO';
    const loading = replay ? Boolean(replay.pending) : !forward && !intervalHistory && slot.phase === 'loading';
    const historyLoading = !replay && !forward && Boolean(slot.history.pending);
    const positionLoading = Boolean(slot.intervalPosition);
    const provisional = !replay && !isDetached(slot) && slot.provisional;
    const count = bars.toLocaleString(getLocale());
    const replayLoading = t('正在加载副图回放行情…');
    const summary = replay
      ? bars ? t('副图回放 · {count} 根已确认 K 线', { count })
        : loading ? replayLoading : t('此回放时点暂无已确认的副图 K 线')
      : loading
      ? bars ? t('{count} 根 K 线 · 正在同步…', { count }) : t('正在加载副图行情…')
      : bars ? t(demo ? '{count} 根演示 K 线' : '{count} 根 K 线', { count })
        : t(provisional ? '暂无已确认 K 线' : slot.phase === 'error' ? '副图行情暂不可用' : '暂无副图行情');
    const subscribed = slot.stream?.subscribed ?? slot.receiving;
    const feed = replay ? bars && loading ? replayLoading : ''
      : forward ? [t('长桥前复权'), forward.requestedThrough].filter(Boolean).join(' · ')
        : intervalHistory ? t('历史行情')
          : demo ? '' : subscribed ? t('长桥已订阅') : bars || slot.stream ? t('历史行情 · 定时刷新') : '';
    const status = [summary, feed, provisional && t('未收盘')].filter(Boolean).join(' · ');
    if (slot.status.textContent !== status) slot.status.textContent = slot.status.title = status;
    const dateStatus = slot.dateRequest ? '正在读取历史行情…' : slot.dateFeedback;
    const warnings = replay ? [replay.warning] : forward ? [dateStatus, forward.warning] : [
      dateStatus, slot.history.status, positionLoading && '正在读取原位置的历史行情…', slot.intervalWarning,
      !intervalHistory && slot.warning, !intervalHistory && slot.stream?.warning,
    ];
    const details = [...new Set(warnings)]
      .filter((text): text is string => Boolean(text)).map((text) => t(text)).filter(Boolean).join(' · ');
    if (slot.details.textContent !== details) slot.details.textContent = details;
    slot.details.title = [details, !replay && !forward && slot.history.warning].filter(Boolean).join('\n');
    slot.details.hidden = !details;
    slot.panel.dataset.replay = String(Boolean(replay));
    if (forward) slot.panel.dataset.priceBasis = 'forward';
    else delete slot.panel.dataset.priceBasis;
    slot.panel.toggleAttribute('data-interval-history', Boolean(intervalHistory));
    slot.status.dataset.state = replay ? 'replay' : forward ? 'forward' : intervalHistory ? 'ready' : slot.phase;
    slot.overlay.hidden = bars > 0 || Boolean(provisional);
    slot.overlayText.textContent = summary;
    slot.spinner.hidden = !loading;
    slot.fit.disabled = bars === 0;
    updateDateControl(slot);
    slot.scaleTrigger.disabled = bars === 0;
    slot.refresh.disabled = Boolean(replay || forward) || (!intervalHistory && (loading || historyLoading));
    slot.refresh.textContent = t(intervalHistory ? '最新' : '同步');
    labelControl(slot.refresh, intervalHistory ? t('返回最新 K 线') : t('同步副图 {slot} 的行情', { slot: slot.number }));
    slot.drawingToggle.disabled = Boolean(replay || forward) || bars === 0 || !slot.tools;
    slot.promote.disabled = slot.drawings.disabled = Boolean(replay || forward);
    for (const control of [slot.picker, slot.style, slot.close]) {
      if (control) control.disabled = Boolean(replay);
    }
    if (slot.drawingToggle.disabled && !slot.drawingBar.hidden) showDrawingBar(slot, false);
    slot.plot.setAttribute('aria-busy', String(loading || historyLoading || positionLoading || Boolean(slot.dateRequest)));
    slot.scaleControl?.refresh();
    updateChartRange(slot);
    updateLinkControl(slot);
    slot.forwardHistory.refresh();
    updateTable(slot);
  }

  function updateExchangeStatus(slot: SecondarySlot) {
    if (!slot.exchangeStatus) return;
    const { symbol } = selectionFor(slot.number);
    slot.exchangeStatus.setSymbol(canUseChartRange(slot.number) && !replaying && !isDetached(slot)
      && !slot.dataset?.demo && slot.dataset?.name === symbol ? symbol : undefined);
  }

  function updateComparison(slot: SecondarySlot) {
    const market = selectionFor(slot.number);
    slot.comparison?.setMarket(market.symbol === 'DEMO' ? undefined : market);
    slot.comparison?.setDataset(slot.dataset, !canUseChartRange(slot.number) || replaying || isDetached(slot));
  }

  function updateChartRange(slot: SecondarySlot) {
    slot.rangeControl.update({ ...slot.rangeFeedback, pending: slot.rangeRequest?.preset,
      disabled: !isChartRangeAvailable(slot) });
    updateBarCloseCountdown(slot);
  }

  function isChartRangeAvailable(slot: SecondarySlot) {
    return canUseChartRange(slot.number) && (Boolean(visibleDataset(slot)?.candles.length)
      || (!replaying && desktop && selectionFor(slot.number).symbol !== 'DEMO'));
  }

  function cancelChartRange(slot: SecondarySlot) {
    slot.rangeRequest?.controller.abort();
    slot.rangeRequest = undefined;
    slot.rangeFeedback = undefined;
    updateChartRange(slot);
  }

  function canUseSlotDate(slot: SecondarySlot) {
    return Boolean(options.onOpenDate && !replaying && !countdownSuspended && canUseChartRange(slot.number)
      && !slot.tools?.isInteracting() && sameMarketSelection(slot.presented, selectionFor(slot.number))
      && liveFrame(slot)?.candles.length);
  }

  function updateDateControl(slot: SecondarySlot) {
    if (slot.date) slot.date.disabled = !canUseSlotDate(slot) || Boolean(slot.dateRequest);
  }

  const dateContextChanged = '当前图表已变更，请重新选择日期。';

  function cancelDateNavigation(slot: SecondarySlot) {
    const changed = Boolean(slot.dateRequest || slot.dateFeedback);
    slot.dateRequest?.abort(new Error(t(dateContextChanged)));
    slot.dateRequest = undefined;
    slot.dateFeedback = undefined;
    return changed;
  }

  function openSlotDate(slot: SecondarySlot, custom = false, opener = slot.date ?? slot.plot) {
    if (!canUseSlotDate(slot) || slot.dateRequest) return false;
    const current = liveFrame(slot)!;
    const tail = current.candles.at(-1)!;
    const market = selectionFor(slot.number);
    const forward = slot.forward?.dataset;
    const clock = chartClocks(current, timeAxes ?? { local: true, beijing: false })[0];
    const marketClock = exchangeClock(current);
    const visible = slot.view.chart.timeScale().getVisibleRange();
    const range = visible && typeof visible.from === 'number' && typeof visible.to === 'number'
      ? { from: visible.from, to: visible.to } : undefined;
    const defaults = chartCustomRangeDefaults(current, range);
    const symbol = [t('副图 {slot}', { slot: slot.number }), current.demo ? t('演示行情') : current.name].join(' · ');
    return options.onOpenDate?.({
      mode: 'goto', time: tail.time, intraday: current.interval < 86_400, clock, symbol, opener,
      async resolve(request) {
        const result = await navigateSlotDate(slot, market, forward, request.signal, async (current, live, selection, signal) => {
          const { source, target, warning } = await findHistoricalBar(request.time, current, live, selection, signal);
          return { dataset: source, first: target.bar, boundary: target.boundary, warning };
        });
        return { time: result.first.time, boundary: result.boundary, warning: result.warning };
      },
      announce(text) {
        if (canUseSlotDate(slot) && sameMarketSelection(market, selectionFor(slot.number)) && slot.forward?.dataset === forward) {
          slot.dateFeedback = text;
          updateStatus(slot);
        }
      },
      range: {
        ...defaults, clock: marketClock, initial: custom,
        async resolve(request) {
          const result = await navigateSlotDate(slot, market, forward, request.signal, (current, live, selection, signal) =>
            loadChartCustomRange({ ...request, signal }, current, live, selection));
          const clock = exchangeClock(result.dataset);
          return { from: chartTradingDate(result.dataset, result.first, clock),
            through: chartTradingDate(result.dataset, result.last ?? result.first, clock),
            coarse: result.dataset.interval > 86_400, warning: result.warning };
        },
      },
    }) ?? false;
  }

  async function navigateSlotDate(slot: SecondarySlot, market: MarketSelection, forward: Dataset | undefined, dialogSignal: AbortSignal,
    read: (current: Dataset, live: Dataset, selection: MarketSelection | undefined, signal: AbortSignal) => Promise<SlotDateWindow>) {
    const valid = () => canUseSlotDate(slot) && sameMarketSelection(market, selectionFor(slot.number)) && slot.forward?.dataset === forward;
    if (!valid()) throw new Error(t(dateContextChanged));
    dialogSignal.throwIfAborted();
    cancelDateNavigation(slot);
    cancelChartRange(slot);
    cancelIntervalPosition(slot);
    resetHistory(slot);
    slot.view.resetHistoryGesture();
    const intent = ++slot.viewportIntent;
    const current = liveFrame(slot)!;
    const initialLive = forward ?? slot.dataset ?? current;
    const selection = !desktop || current.demo || forward ? undefined : market;
    const controller = new AbortController();
    slot.dateRequest = controller;
    const close = () => {
      controller.abort(dialogSignal.reason);
      if (slot.dateRequest === controller) {
        slot.dateRequest = undefined;
        updateStatus(slot);
      }
    };
    dialogSignal.addEventListener('abort', close, { once: true });
    updateStatus(slot);
    try {
      const result = await read(current, initialLive, selection, controller.signal);
      controller.signal.throwIfAborted();
      if (!valid() || slot.dateRequest !== controller || slot.viewportIntent !== intent) throw new Error(t(dateContextChanged));
      // Confirmed pushes may advance the raw object while an in-memory lookup resolves.
      const fromLive = !forward && result.dataset === initialLive;
      const data = fromLive ? slot.dataset ?? initialLive : result.dataset;
      if (!matchesSelection(data, market) || (forward ? data !== forward : data.priceBasis)) throw new Error(t(dateContextChanged));
      const index = data.candles.findIndex(({ time }) => time === result.first.time);
      const end = result.last ? data.candles.findIndex(({ time }) => time === result.last!.time) : undefined;
      if (index < 0 || (end !== undefined && end < index)) throw new Error(t(dateContextChanged));

      const changedFrame = data !== liveFrame(slot);
      const align = () => {
        const scale = slot.view.chart.timeScale();
        const first = end === undefined ? data.candles[Math.max(0, index - 45)] : data.candles[index];
        const last = end === undefined ? data.candles[Math.min(data.candles.length - 1, index + 35)] : data.candles[end];
        const from = scale.timeToIndex(first.time);
        const to = scale.timeToIndex(last.time);
        if (from !== null && to !== null) scale.setVisibleLogicalRange(from === to ? { from: from - 0.5, to: to + 0.5 } : { from, to });
        if (end === undefined) {
          slot.view.anchorMarketCursor(data.candles[index]);
          slot.view.paneLegends.setTime(data.candles[index].time);
        }
      };
      slot.table.close(false);
      slot.view.cancelChartNavigation();
      if (changedFrame) {
        slot.intervalHistory = fromLive ? undefined : data;
        slot.intervalWarning = undefined;
        slot.tools?.setDataset(data);
        replaceFrame(slot, fromLive ? displayed(slot, data) : data, desktop && !data.demo);
        updateIndicators(slot, data, () => {
          if (slot.viewportIntent === intent && valid() && liveFrame(slot) === data) align();
        });
      }
      if (end !== undefined) {
        slot.view.chart.clearCrosshairPosition();
        slot.view.paneLegends.setTime();
      }
      align();
      options.onRangeIntent?.(slot.view.chart);
      return { ...result, dataset: data, first: data.candles[index], last: end === undefined ? undefined : data.candles[end] };
    } finally {
      dialogSignal.removeEventListener('abort', close);
      if (slot.dateRequest === controller) {
        slot.dateRequest = undefined;
        updateStatus(slot);
      }
    }
  }

  function applyChartRange(slot: SecondarySlot, preset: ChartRangePreset, warning?: string, retry = false) {
    const data = replaying || isDetached(slot) ? visibleDataset(slot) : displayed(slot);
    const bounds = data && chartRangeBounds(preset, data);
    const scale = slot.view.chart.timeScale();
    if (bounds) {
      const from = scale.timeToIndex(bounds.first.time);
      const to = scale.timeToIndex(bounds.last.time);
      if (from !== null && to !== null) {
        scale.setVisibleLogicalRange(from === to ? { from: from - 0.5, to: to + 0.5 } : { from, to });
        options.onRangeIntent?.(slot.view.chart);
      }
    }
    slot.rangeFeedback = bounds?.covered ? { selected: preset } : {
      warning: warning ?? (bounds ? '图表时间范围超出当前样本。' : '当前周期没有可用的 K 线。'),
      retry: retry ? preset : undefined,
    };
    updateChartRange(slot);
  }

  async function resolveChartRange(slot: SecondarySlot, request: RangeRequest) {
    const { preset, selection, controller } = request;
    const source = slot.dataset;
    const active = () => !replaying && !slot.forward && canUseChartRange(slot.number) && slot.rangeRequest === request
      && sameMarketSelection(selection, selectionFor(slot.number)) && !controller.signal.aborted;
    if (!active()) return;
    let warning: string | undefined;
    let retry = false;
    try {
      if (source) {
        const result = await loadChartRangeHistory(preset, source, selection, controller.signal, slot.provisional);
        if (!active()) return;
        warning = result.warning;
        retry = result.retry ?? false;
        const latest = slot.dataset;
        if (latest && latest.candles[0]?.time === source.candles[0]?.time) {
          const capacity = Math.max(0, maxBars - latest.candles.length);
          const earlier = capacity ? result.earlier.slice(-capacity) : [];
          if (earlier.length) {
            const data = { ...latest, candles: [...earlier, ...latest.candles] };
            slot.dataset = data;
            slot.view.preserveTimeViewport(() => slot.view.setData(displayed(slot, data), { loadHistory: true }));
            slot.tools?.setDataset(data);
            updateIndicators(slot, data);
          }
        }
      } else {
        warning = slot.warning;
        retry = true;
      }
    } catch {
      if (active()) {
        warning = '行情暂时无法加载，请重试。';
        retry = true;
      }
    } finally {
      if (active()) {
        slot.rangeRequest = undefined;
        applyChartRange(slot, preset, warning, retry);
        updateTable(slot);
      }
    }
  }

  function requestChartRange(slot: SecondarySlot, preset: ChartRangePreset) {
    if (!isChartRangeAvailable(slot) || slot.rangeRequest?.preset === preset) return;
    cancelChartRange(slot);
    const cancelledDate = cancelDateNavigation(slot);
    if (cancelIntervalPosition(slot) || cancelledDate) updateStatus(slot);
    const market = selectionFor(slot.number);
    if (replaying || isDetached(slot) || !desktop || market.symbol === 'DEMO') {
      applyChartRange(slot, preset);
      return;
    }
    resetHistory(slot);
    const selection = normalize({ ...market, period: chartRangePeriods[preset] });
    const request = { preset, selection, controller: new AbortController() };
    slot.rangeRequest = request;
    if (!sameMarketSelection(market, selection)) setSelection(slot.number, selection, true);
    else if (!slot.load) {
      if (slot.dataset?.candles.length) void resolveChartRange(slot, request);
      else void fetchSlot(slot);
    }
    updateChartRange(slot);
  }

  function forwardSelection(slot: SecondarySlot) {
    if (!desktop || replaying || slot.intervalHistory || slot.intervalPosition || !canUseChartRange(slot.number) || slot.tools?.isInteracting()) return;
    const selection = selectionFor(slot.number);
    if (selection.symbol !== 'DEMO' && !isCustomMarketPeriod(selection.period)
      && sameMarketSelection(slot.presented, selection)) return selection;
  }

  function cancelForwardRequest(slot: SecondarySlot) {
    slot.forwardRequest?.abort();
    slot.forwardRequest = undefined;
  }

  function discardForwardHistory(slot: SecondarySlot) {
    cancelForwardRequest(slot);
    slot.forward = undefined;
  }

  function changePriceBasis(slot: SecondarySlot, viewport?: Viewport) {
    const data = slot.forward?.dataset ?? slot.dataset;
    slot.contextMenu.close();
    slot.table.close(false);
    slot.view.cancelChartNavigation();
    cancelChartRange(slot);
    cancelDateNavigation(slot);
    cancelIntervalPosition(slot);
    resetHistory(slot);
    resetPriceScale(slot);
    const raw = !slot.forward;
    slot.tools?.setDataset(raw ? data : undefined);
    replaceFrame(slot, slot.forward?.dataset ?? displayed(slot), raw && desktop && Boolean(data && !data.demo));
    if (data?.candles.length) {
      const align = () => restoreViewport(slot, viewport);
      if (!align()) slot.view.chart.timeScale().fitContent();
      const intent = ++slot.viewportIntent;
      updateIndicators(slot, data, () => { if (intent === slot.viewportIntent) align(); });
    }
    updateStatus(slot);
  }

  async function applyForwardHistory(slot: SecondarySlot, input: ForwardHistoryInput) {
    const selection = forwardSelection(slot);
    if (!selection) return false;
    cancelForwardRequest(slot);
    const request = new AbortController();
    slot.forwardRequest = request;
    try {
      const sample = await loadForwardHistory(selection, input);
      if (request.signal.aborted || slots.get(slot.number) !== slot
        || !sameMarketSelection(selection, forwardSelection(slot))) return false;
      const previous = slot.forward;
      const sameWindow = Boolean(previous && previous.requestedThrough === sample.requestedThrough);
      if (sameWindow && sample.stale && (sample.dataset.priceBasisAsOf ?? 0) < (previous?.dataset.priceBasisAsOf ?? 0)) return false;
      if (previous && previous.dataset.priceBasisSnapshot === sample.dataset.priceBasisSnapshot) {
        slot.forward = { ...previous, ...sample, dataset: previous.dataset };
        updateStatus(slot);
        return true;
      }
      const viewport = sameWindow ? captureViewport(slot, previous?.dataset) : undefined;
      slot.forward = {
        ...sample,
        rawViewport: previous ? previous.rawViewport : captureViewport(slot, slot.dataset),
        drawingBarOpen: previous?.drawingBarOpen ?? !slot.drawingBar.hidden,
      };
      showDrawingBar(slot, false);
      changePriceBasis(slot, viewport);
      return true;
    } finally {
      if (slot.forwardRequest === request) slot.forwardRequest = undefined;
    }
  }

  function clearForwardHistory(number: SlotNumber) {
    const slot = slots.get(number);
    if (!slot || (!slot.forward && !slot.forwardRequest)) return false;
    const forward = slot.forward;
    discardForwardHistory(slot);
    if (forward && !replaying && isVisible(number) && sameMarketSelection(slot.presented, selectionFor(number))) {
      changePriceBasis(slot, forward.rawViewport);
      if (forward.drawingBarOpen && !slot.drawingToggle.disabled) showDrawingBar(slot, true);
    }
    slot.forwardHistory.refresh();
    return true;
  }

  function createSlot(number: SlotNumber) {
    const panel = node('section', 'multi-chart-panel');
    panel.dataset.slot = String(number);
    const toolbar = node('header', 'multi-chart-toolbar');
    const heading = node('div', 'multi-chart-heading');
    const comparisonControls = options.openComparisonSearch && createChartComparisonControls(number);
    const drawingBar = node('div', 'multi-chart-drawing-bar');
    drawingBar.id = `multi-chart-drawing-slot-${number}`;
    drawingBar.hidden = true;
    const toolsHost = node('div', 'multi-chart-drawing-tools');
    toolsHost.id = `multi-chart-tools-slot-${number}`;
    toolsHost.dataset.orientation = 'horizontal';
    const drawings = button('multi-chart-drawing-objects', () => {
      if (!replaying && !slot.forward && slot.tools && liveFrame(slot)?.candles.length && isVisible(number)) {
        options.onDrawings?.(number, slot.tools, drawings);
      }
    });
    drawings.hidden = !options.onDrawings;
    drawings.setAttribute('aria-controls', 'chart-objects-panel');
    drawingBar.append(toolsHost, drawings);
    const plotShell = node('div', 'multi-chart-plot-shell');
    const plot = node('div', 'multi-chart-plot');
    plot.setAttribute('role', 'group');
    const overlay = node('div', 'multi-chart-overlay');
    overlay.setAttribute('aria-hidden', 'true');
    const spinner = node('span', 'multi-chart-spinner');
    const overlayText = node('span', 'multi-chart-overlay-text');
    overlay.append(spinner, overlayText);
    const tableHost = node('div', 'chart-table-overlay');
    tableHost.dataset.chartTableSlot = String(number);
    tableHost.hidden = true;
    plotShell.append(plot, overlay, tableHost);
    const footer = node('footer', 'multi-chart-footer');
    const sessionStrip = node('div', 'market-session-strip');
    sessionStrip.hidden = true;
    const sessionOption = node('label', 'market-session-option');
    const sessionInput = node('input', 'multi-chart-extended-sessions');
    sessionInput.type = 'checkbox';
    const sessionLabel = node('span', '');
    sessionOption.append(sessionInput, sessionLabel);
    const sessionKey = node('ul', 'market-session-key');
    for (const phase of Object.keys(tradeSessionLabels)) {
      const item = node('li', '');
      item.dataset.session = phase;
      sessionKey.append(item);
    }
    sessionStrip.append(sessionOption, sessionKey);
    sessionInput.addEventListener('change', () => {
      const market = selectionFor(number);
      if (!canChangeSessions(slot) || !supportsFullMarketSession(market)
        || !setSelection(number, { ...market, tradeSessions: sessionInput.checked ? 'all' : 'intraday' }, true)) {
        updateSessions(slot, visibleDataset(slot));
      }
    });
    const status = node('span', 'multi-chart-status');
    status.setAttribute('role', 'status');
    const details = node('span', 'multi-chart-warning');
    const rangeHost = node('div', 'multi-chart-ranges');
    const rangeControl = createChartRangeControl(rangeHost, (preset) => requestChartRange(slot, preset));
    const exchangeHost = node('div', 'multi-chart-exchange-status');
    exchangeHost.hidden = true;
    const exchangeStatus = options.marketExchangeStatus && bindMarketExchangeStatus(exchangeHost, options.marketExchangeStatus, true);
    footer.append(sessionStrip, status);
    if (exchangeStatus) footer.append(exchangeHost);
    footer.append(details, rangeHost);
    const picker = button('multi-chart-symbol', () => openSlotSymbolSearch(slot));
    picker.setAttribute('aria-haspopup', 'dialog');
    plot.addEventListener('keydown', (event) => {
      if (!canUseSlotSearch(slot) || (event.target instanceof Element && event.target.closest('a, button, [role="button"]'))) return;
      const key = chartSearchKey(event);
      if (!key) return;
      const opened = key === '/' ? options.onIndicators?.(number, plot)
        : selectionFor(number).symbol !== 'DEMO' && openSlotSymbolSearch(slot, key);
      if (opened) event.preventDefault();
    });
    const demoLabel = node('strong', 'multi-chart-demo');
    const periodHost = node('div', 'multi-chart-period');
    periodHost.id = `secondary-period-${number}`;
    const style = node('select', 'multi-chart-style');
    const stopStyleControl = bindChartStyleControl(style, (next) => {
      if (!choosePriceStyle(slot, next)) style.value = slot.priceStyle;
    });
    const scaleTrigger = node('button', 'button subtle multi-chart-scale');
    scaleTrigger.type = 'button';
    scaleTrigger.disabled = true;
    const forwardLauncher = node('button', 'button subtle multi-chart-forward');
    forwardLauncher.id = `forward-history-${number}-launcher`;
    forwardLauncher.type = 'button';
    forwardLauncher.dataset.forwardHistorySlot = String(number);
    const displaySettings = options.onDisplaySettings ? button('subtle multi-chart-display-settings', () => openDisplaySettings(slot)) : undefined;
    if (displaySettings) {
      displaySettings.dataset.chartDisplaySettings = String(number);
      displaySettings.setAttribute('aria-haspopup', 'dialog');
      displaySettings.setAttribute('aria-controls', 'chart-display-settings-dialog');
    }
    const linkControl = options.onLinkGroups ? button('subtle multi-chart-links', () => openLinkGroups(slot, linkControl!)) : undefined;
    if (linkControl) {
      linkControl.dataset.openChartLinks = String(number);
      linkControl.setAttribute('aria-haspopup', 'dialog');
      linkControl.setAttribute('aria-controls', 'chart-link-menu');
      linkControl.hidden = true;
    }
    const drawingToggle = button('multi-chart-drawing-toggle', () => {
      if (replaying || slot.forward || !isVisible(number) || !slot.tools || !liveFrame(slot)?.candles.length) return;
      showDrawingBar(slot, drawingBar.hidden);
    });
    drawingToggle.setAttribute('aria-controls', drawingBar.id);
    drawingToggle.setAttribute('aria-expanded', 'false');
    const fit = button('multi-chart-fit', () => fitSlot(slot));
    const date = options.onOpenDate ? button('subtle multi-chart-go-to-date', () => openSlotDate(slot)) : undefined;
    if (date) {
      date.dataset.goToChartDate = String(number);
      date.setAttribute('aria-haspopup', 'dialog');
    }
    const refreshButton = button('multi-chart-refresh', () => {
      if (slot.intervalHistory) latestSlot(slot);
      else if (!slot.forward) refresh(number);
    });
    const promote = button('multi-chart-promote', () => {
      if (!replaying && !slot.forward && isVisible(number)) options.promote(number, { ...selectionFor(number) });
    });
    const actions = node('div', 'multi-chart-actions');
    actions.append(promote);
    const focus = options.onToggleFocus ? button('subtle multi-chart-focus', () => {
      if (isVisible(number) && (focusAvailable || focusedSlot === number)) options.onToggleFocus?.(number);
    }) : undefined;
    if (focus) {
      focus.dataset.focusChart = String(number);
      actions.append(focus);
    }
    const close = options.onClose ? button('multi-chart-close', () => {
      if (!replaying && isVisible(number)) options.onClose?.(number);
    }) : undefined;
    if (close) {
      close.textContent = '×';
      actions.append(close);
    }
    toolbar.append(picker, demoLabel);
    if (comparisonControls) toolbar.append(comparisonControls.toggle);
    toolbar.append(periodHost, style, scaleTrigger);
    if (displaySettings) toolbar.append(displaySettings);
    if (linkControl) toolbar.append(linkControl);
    toolbar.append(forwardLauncher);
    if (date) toolbar.append(date);
    toolbar.append(fit, refreshButton, drawingToggle, actions);
    heading.append(toolbar);
    if (comparisonControls) heading.append(comparisonControls.bar);
    panel.append(heading, drawingBar, plotShell, footer);
    const next = slotNumbers.find((id) => id > number && slots.has(id));
    if (next) host.insertBefore(panel, slots.get(next)!.panel);
    else host.append(panel);
    const canConfigureScript = () => {
      const current = slots.get(number);
      return current?.panel === panel && canConfigureSlotScript(number);
    };
    const view = createWorkspaceChart(plot, {
      onAddIndicator: options.onIndicators ? () => {
        if (!replaying && isVisible(number)) options.onIndicators?.(number);
      } : undefined,
      onCloseIndicator: options.onCloseIndicator ? (scriptId: string) => {
        if (!replaying && isVisible(number)) options.onCloseIndicator?.(number, scriptId);
      } : undefined,
      onConfigureScript: options.onConfigureScript ? (scriptId: string, opener: HTMLElement) => {
        if (canConfigureScript()) options.onConfigureScript?.(number, scriptId, opener, canConfigureScript);
      } : undefined,
      canConfigureScript,
      companyEventSource: options.companyEventSource,
      countdownMarket: options.marketExchangeStatus,
      canNavigate: () => isVisible(number) && (focusedSlot === undefined || focusedSlot === number)
        && !slots.get(number)?.tools?.isInteracting(),
      onNavigateStart() {
        slot.viewportIntent += 1;
        cancelChartRange(slot);
        const cancelledDate = cancelDateNavigation(slot);
        if (cancelIntervalPosition(slot) || cancelledDate) updateStatus(slot);
      },
      onNavigate: () => options.onRangeIntent?.(view.chart),
      onIndicatorPanePreferencesChange(preferences) {
        if (!isVisible(number)) return;
        slot.panePreferences = preferences;
        indicatorPanes = slotNumbers.map((id) => id === number ? preferences : panePreferencesFor(id));
        options.onIndicatorPanePreferencesChange?.(number, preferences);
      },
    });
    if (timeAxes) view.setTimeAxes(timeAxes);
    const table = createChartTableView(tableHost, {
      columns: view.tableColumns,
      onOpenChange(open) {
        plot.inert = open;
        drawingBar.inert = open;
        updateBarCloseCountdown(slot);
        if (open) {
          view.resetHistoryGesture();
          view.cancelChartNavigation();
          view.dismissCompanyEvent();
        }
        view.refreshNavigation();
      },
      onNavigate(time) {
        if (!canUseChartRange(number)) return false;
        if (!view.focusTableBar(time)) return false;
        slot.viewportIntent += 1;
        cancelChartRange(slot);
        const cancelledDate = cancelDateNavigation(slot);
        if (cancelIntervalPosition(slot) || cancelledDate) updateStatus(slot);
        options.onRangeIntent?.(view.chart);
        queueMicrotask(() => {
          if (!destroyed && canUseChartRange(number) && !table.isOpen()) plot.focus({ preventScroll: true });
        });
        return true;
      },
    });
    const contextMenu = createChartContextMenu(plot, {
      chart: view.chart,
      priceAt: view.priceAt,
      ...createChartDrawingMenu(
        () => slot.tools,
        (tools, drawingId) => options.onDrawingProperties?.(number, tools, drawingId, plot) ?? false,
        () => !replaying && !slot.forward && canUseChartRange(number)
          && Boolean(liveFrame(slot)?.candles.length),
      ),
      actions(price, time) {
        const data = visibleDataset(slot);
        const tools = slot.tools;
        if (!isVisible(number) || !data?.candles.length || tools?.isInteracting()) return [];
        const actions: ChartContextAction[] = [];
        if (!replaying && !slot.forward && price !== undefined && !data.demo) {
          const alert = options.priceAlertAction?.(data.name, price);
          if (alert) actions.push(alert);
        }
        if (!replaying && !slot.forward && price !== undefined && tools?.canAddHorizontal()) {
          actions.push({ label: t('在此价位画水平线'), run: () => tools.addHorizontal(price) });
        }
        if (!replaying && !slot.forward && time !== undefined && tools?.canAddVertical(time)) {
          actions.push({ label: t('在此时点画垂直线'), run: () => tools.addVerticalAt(time) });
        }
        actions.push({ label: t('重置图表视图'), run: () => fit.click() });
        actions.push({ label: t('回到最新 K 线'), run: () => latestSlot(slot) });
        if (canUseSlotDate(slot)) actions.push({ label: t('跳到日期'), run: () => openSlotDate(slot, false, plot) });
        actions.push({ label: t('框选缩放'), run: () => view.navigate('area') });
        if (options.onDisplaySettings) actions.push({ label: t('图表设置'), run: () => openDisplaySettings(slot, plot) });
        const linkState = options.onLinkGroups && linkControlState(slot);
        if (linkState) actions.push({ label: t('标的与周期联动'), disabled: linkState.disabled, run: () => openLinkGroups(slot, plot) });
        if (options.onInspect) actions.push({ label: t('数据窗口'), run: () => options.onInspect?.(number) });
        if (slot.comparison?.available()) actions.push({ label: t('添加对比标的'), run: () => slot.comparison?.open() });
        actions.push({ label: t('K 线表格'), run: () => openTable(slot) });
        if (options.onOpenBacktest && canUseChartRange(number)) {
          actions.push({ label: t('策略回测'), run: () => options.onOpenBacktest?.(number) });
        }
        if (forwardSelection(slot)) actions.push({ label: t('前复权历史'), run: () => slot.forwardHistory.open(plot) });
        if (!replaying && !data.demo && options.onSymbolProfile) {
          actions.push({ label: t('资料与估值'), run: () => options.onSymbolProfile?.(data.name, plot) });
        }
        const news = newsAction(slot, plot);
        if (news) actions.push(news);
        const notes = notesAction(slot, plot);
        if (notes) actions.push(notes);
        if (!replaying && !slot.forward && options.onDrawings && tools) {
          actions.push({ label: t('画线对象'), run: () => options.onDrawings?.(number, tools, plot) });
        }
        return actions;
      },
    });
    const peer: MultiChartPeer = {
      id: number, chart: view.chart, priceSeries: view.priceSeries,
      anchorMarketCursor: view.anchorMarketCursor,
      paneLegends: view.paneLegends,
      inspect: view.inspect,
      getDataset: () => visibleDataset(slot),
      isDrawingInteraction: () => slot.tools?.isInteracting() ?? false,
    };
    const scale = view.chart.timeScale();
    let tableRangePending = false;
    const tableRangeChanged = () => {
      options.onBacktestRangeChange?.(number);
      if (!table.isOpen() || tableRangePending) return;
      tableRangePending = true;
      queueMicrotask(() => {
        tableRangePending = false;
        if (!destroyed && table.isOpen()) updateTable(slot);
      });
    };
    const stopTableColumns = view.paneLegends.onTableChange(() => { if (table.isOpen()) table.refresh(); });
    const periodSelector = createPeriodSelector(periodHost, {
      catalog: periodCatalog,
      compact: true,
      keyboardHost: plot,
      groups: () => selectionFor(number).symbol === 'DEMO' ? demoPeriodGroups : marketPeriodGroups,
      normalize: (input) => normalizeSlotPeriod(number, input),
      label: (period, short) => short && getLocale() === 'en' ? period : t(marketPeriodLabel(period, short)),
      allowCustom: () => selectionFor(number).symbol !== 'DEMO',
      available: () => {
        const current = slots.get(number);
        return Boolean(current && canSelectPeriod(current));
      },
      context() {
        const { symbol } = selectionFor(number);
        const name = symbol === 'DEMO' ? t('演示行情') : symbol;
        return [t('副图 {slot}', { slot: number }), name].join(' · ');
      },
      onSelect(period) {
        setSelection(number, { ...selectionFor(number), period }, true);
      },
    });
    const forwardHistory = createForwardHistoryView(forwardLauncher, {
      id: `forward-history-${number}`,
      read() {
        const slot = slots.get(number);
        const selection = slot && forwardSelection(slot);
        if (!slot || !selection) return;
        const label = [t('副图 {slot}', { slot: number }), options.labelFor?.(selection.symbol) ?? selection.symbol,
          t(marketPeriodLabel(selection.period))].join(' · ');
        return forwardHistoryViewState(selection, visibleDataset(slot), label, slot.forward);
      },
      apply: (input) => applyForwardHistory(slot, input),
      exit: () => { clearForwardHistory(number); },
    });
    const slot: SecondarySlot = {
      number, panel, picker, demoLabel, periodSelector, style, stopStyleControl, priceStyle: 'candles', priceScale: defaultPriceScale,
      displayPreferences: defaultDisplayPreferences, displaySettings, forwardHistory, linkControl, panePreferences: defaultPanePreferences,
      rangeControl, scaleTrigger, drawingToggle, drawingBar, toolsHost, drawings,
      fit, date, refresh: refreshButton, promote, close, focus, overlay, spinner, overlayText, status, details, exchangeStatus,
      sessionStrip, sessionOption, sessionInput, sessionLabel, sessionKey,
      comparisonControls,
      comparison: comparisonControls && options.openComparisonSearch
        ? createComparison(view.chart, view.paneLegends, options.openComparisonSearch, {
          elements: comparisonControls, scope: `slot-${number}`,
          searchContext: () => `${t('副图 {slot}', { slot: number })} · ${selectionFor(number).symbol}`,
        }) : undefined,
      plot, view, contextMenu, table, peer, phase: 'loading', history: {}, pickVersion: 0, viewportIntent: 0,
      stopTableUpdates() {
        scale.unsubscribeVisibleTimeRangeChange(tableRangeChanged);
        stopTableColumns();
      },
      receiving: false, liveConfirmed: new Map(),
    };
    scale.subscribeVisibleTimeRangeChange(tableRangeChanged);
    const noteInteraction = () => {
      slot.viewportIntent += 1;
      if (slot.rangeRequest || slot.rangeFeedback) cancelChartRange(slot);
      const cancelledDate = cancelDateNavigation(slot);
      if (cancelIntervalPosition(slot) || cancelledDate) updateStatus(slot);
    };
    plot.addEventListener('pointerdown', noteInteraction, { passive: true });
    plot.addEventListener('wheel', noteInteraction, { passive: true });
    view.subscribeHistoryEdge(() => { void loadEarlierCandles(slot); });
    slots.set(number, slot);
    updateFocusControl(slot);
    setPriceStyle(slot, styleFor(number));
    setPriceScale(slot, scaleFor(number));
    setDisplayPreferences(slot, displayFor(number));
    setIndicatorPanePreferences(slot, panePreferencesFor(number));
    slot.scaleControl = createChartPriceScaleControl(scaleTrigger, {
      chart: view.chart,
      read: view.getPriceScale,
      modeAvailable: view.isPriceScaleModeAvailable,
      apply: (patch) => applyPriceScale(slot, patch),
      isAuto: view.isPriceAutoScale,
      setAuto: (enabled) => {
        slot.tools?.selectCursor();
        view.setPriceAutoScale(enabled);
      },
      reset: () => {
        slot.tools?.selectCursor();
        view.resetPriceScale();
      },
      priceOnlyAutoScale: {
        read: () => slot.displayPreferences.priceOnlyAutoScale,
        apply: (priceOnlyAutoScale) => applyDisplayPreferences(slot, { ...slot.displayPreferences, priceOnlyAutoScale }),
      },
      barCloseCountdown: {
        read: () => slot.displayPreferences.barCloseCountdown,
        available: () => canConfigureCountdown(slot),
        apply: (barCloseCountdown) => {
          if (canConfigureCountdown(slot)) applyDisplayPreferences(slot, { ...slot.displayPreferences, barCloseCountdown });
        },
      },
      disabled: () => !isVisible(number) || Boolean(slot.tools?.isInteracting()),
    });
    return slot;
  }

  function updateIndicators(slot: SecondarySlot, data: Dataset, afterRender?: () => void) {
    slot.indicators?.abort();
    const indicators = new AbortController();
    slot.indicators = indicators;
    void Promise.resolve().then(() => {
      if (!indicators.signal.aborted) return options.onDataset?.(slot.number, slot.view, data, indicators.signal);
    }).then(() => {
      if (!indicators.signal.aborted) afterRender?.();
    }).catch(() => { /* A secondary chart remains usable when its optional indicator calculation fails. */ });
  }

  function captureViewport(slot: SecondarySlot, data?: Dataset): Viewport | undefined {
    const scale = slot.view.chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    if (!range) return;
    const anchor = slot.view.priceSeries.barsInLogicalRange(range)?.from ?? data?.candles[0]?.time;
    const index = typeof anchor === 'number' ? scale.timeToIndex(anchor) : null;
    if (index === null) return { from: range.from, to: range.to };
    return { from: range.from - index, to: range.to - index, anchor: anchor as Candle['time'] };
  }

  function restoreViewport(slot: SecondarySlot, viewport?: Viewport) {
    if (!viewport) return false;
    const scale = slot.view.chart.timeScale();
    const index = viewport.anchor === undefined ? 0 : scale.timeToIndex(viewport.anchor);
    if (index === null) return false;
    scale.setVisibleLogicalRange({ from: index + viewport.from, to: index + viewport.to });
    return true;
  }

  function replaceFrame(slot: SecondarySlot, data: Dataset, loadHistory = false) {
    slot.indicators?.abort();
    slot.view.setBarCloseCountdownBar(undefined);
    slot.view.chart.clearCrosshairPosition();
    slot.view.setData(data, { loadHistory });
    slot.view.render([], { pendingIndicators: true });
    slot.view.setInstrumentLabel(data.demo ? undefined : options.labelFor?.(data.name));
    options.onBacktestSourceChange?.();
  }

  function cancelIntervalPosition(slot: SecondarySlot) {
    const request = slot.intervalPosition;
    if (!request) return false;
    slot.intervalPosition = undefined;
    request.controller.abort();
    return true;
  }

  function prepareIntervalPosition(slot: SecondarySlot, next: MarketSelection, preservePosition: boolean) {
    const previous = slot.presented;
    const data = liveFrame(slot);
    const pending = slot.intervalPosition;
    const sessionChanged = data && data.interval < 86_400 && marketPeriodSeconds(next.period) < 86_400
      && (previous?.tradeSessions ?? 'intraday') !== (next.tradeSessions ?? 'intraday');
    const eligible = preservePosition && desktop && slot.displayPreferences.keepHistoricalPosition && !slot.forward && !slot.rangeRequest
      && previous?.symbol === next.symbol && previous.period !== next.period && !sessionChanged && next.symbol !== 'DEMO';
    const position = eligible && (
      (data && captureChartIntervalPosition(slot.view, data, Boolean(slot.intervalHistory))) ?? pending?.position
    );
    cancelIntervalPosition(slot);
    slot.intervalHistory = undefined;
    slot.intervalWarning = undefined;
    if (position) slot.intervalPosition = { selection: next, position, controller: new AbortController() };
  }

  function activeIntervalPosition(slot: SecondarySlot, request: IntervalPositionRequest) {
    return !replaying && !slot.forward && isVisible(slot.number) && slot.intervalPosition === request
      && sameMarketSelection(selectionFor(slot.number), request.selection) && !request.controller.signal.aborted;
  }

  async function resolveIntervalPosition(slot: SecondarySlot, request: IntervalPositionRequest) {
    if (!activeIntervalPosition(slot, request)) return;
    const data = slot.dataset ?? emptyDataset(request.selection);
    const missed = '切换周期后未找到原历史位置。';
    try {
      if (restoreChartIntervalPosition(slot.view, data, request.position)) return;
      const historical = request.covered ? { dataset: request.covered, warning: undefined } : await loadChartIntervalHistory(
        data, request.selection, request.position, request.controller.signal,
      );
      if (!activeIntervalPosition(slot, request)) return;
      const sample = historical.dataset;
      slot.intervalWarning = historical.warning;
      if (!sample?.candles.length || sample.priceBasis || !matchesSelection(sample, request.selection)) {
        slot.intervalWarning ??= missed;
        return;
      }
      resetHistory(slot);
      slot.intervalHistory = sample;
      slot.tools?.setDataset(sample);
      replaceFrame(slot, sample, true);
      const align = () => restoreChartIntervalPosition(slot.view, sample, request.position);
      if (!align()) {
        leaveIntervalHistory(slot);
        slot.intervalWarning = historical.warning ?? missed;
        return;
      }
      const intent = slot.viewportIntent;
      updateIndicators(slot, sample, () => {
        if (slot.intervalHistory === sample && slot.viewportIntent === intent) align();
      });
    } catch (error) {
      if (activeIntervalPosition(slot, request)) slot.intervalWarning = marketError(error) || missed;
    } finally {
      if (slot.intervalPosition === request) {
        slot.intervalPosition = undefined;
        updateStatus(slot);
      }
    }
  }

  function leaveIntervalHistory(slot: SecondarySlot) {
    if (!slot.intervalHistory) return;
    slot.intervalHistory = undefined;
    slot.intervalWarning = undefined;
    resetHistory(slot);
    slot.tools?.setDataset(slot.dataset);
    replaceFrame(slot, displayed(slot), desktop);
    if (slot.dataset?.candles.length) {
      slot.view.showLatestBars(workbenchPreferences().chartVisibleBars);
      updateIndicators(slot, slot.dataset);
    }
    updateStatus(slot);
  }

  function setReplayFrame(number: SlotNumber, source?: Dataset, { pending, warning }: ReplayFrameOptions = {}) {
    const slot = slots.get(number);
    const replay = slot?.replay;
    if (!replaying || !isVisible(number) || !slot || !replay) return;
    const selection = selectionFor(number);
    const invalid = source && (source.priceBasis || !matchesSelection(source, selection));
    const data = !invalid && source?.candles.length ? source : undefined;
    replay.pending = pending;
    replay.warning = invalid ? '副图行情与所选标的或周期不一致。' : warning;
    const previous = replay.dataset;
    if (previous === data || (data && sameDataset(previous, data))) { updateStatus(slot); return; }
    cancelChartRange(slot);
    const scale = slot.view.chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    const previousTail = previous?.candles.at(-1)?.time;
    const tailIndex = previousTail === undefined ? null : scale.timeToIndex(previousTail);
    const follow = tailIndex === null || !range || range.to >= tailIndex - 1;
    const viewport = follow ? undefined : captureViewport(slot, previous);
    const width = range ? Math.max(20, range.to - range.from) : Math.min(180, Math.max(20,
      replay.liveViewport ? replay.liveViewport.to - replay.liveViewport.from : 78));
    replay.dataset = data;
    replaceFrame(slot, data ?? emptyDataset(selection));
    if (data) {
      const index = scale.timeToIndex(data.candles.at(-1)!.time);
      if (!restoreViewport(slot, viewport) && index !== null) scale.setVisibleLogicalRange({ from: index + 3 - width, to: index + 3 });
      updateIndicators(slot, data);
    }
    updateStatus(slot);
  }

  function setReplayMode(enabled: boolean) {
    if (destroyed || replaying === enabled) return;
    replaying = enabled;
    for (const slot of slots.values()) {
      if (!isVisible(slot.number)) continue;
      updatePeriodControl(slot);
      cancelChartRange(slot);
      cancelDateNavigation(slot);
      const market = selectionFor(slot.number);
      slot.contextMenu.close();
      resetPriceScale(slot);
      if (enabled) {
        cancelForwardRequest(slot);
        cancelIntervalPosition(slot);
        slot.view.setCompanyEventSymbol(undefined);
        slot.replay = {
          pending: true, liveViewport: captureViewport(slot, liveFrame(slot)), drawingBarOpen: !slot.drawingBar.hidden,
          resumeLoad: Boolean(slot.load) || !slot.dataset?.candles.length,
        };
        slot.load?.abort();
        slot.load = undefined;
        if (slot.history.pending) resetHistory(slot);
        slot.pickVersion += 1;
        slot.stream = undefined;
        slot.receiving = false;
        slot.provisional = undefined;
        slot.countdownBarTime = undefined;
        showDrawingBar(slot, false);
        slot.tools?.setDataset(undefined, { archived: true });
        replaceFrame(slot, emptyDataset(market));
        updateStatus(slot);
      } else if (slot.replay) {
        const replay = slot.replay;
        slot.replay = undefined;
        const data = liveFrame(slot);
        replaceFrame(slot, data ?? emptyDataset(market), !slot.forward && desktop && Boolean(data && !data.demo));
        slot.view.setCompanyEventSymbol(market.symbol !== 'DEMO' ? market.symbol : undefined);
        slot.tools?.setDataset(slot.forward ? undefined : data);
        if (data?.candles.length) {
          if (slot.dataset?.candles.length) slot.phase = 'ready';
          const align = () => restoreViewport(slot, replay.liveViewport);
          if (!align()) slot.view.chart.timeScale().fitContent();
          const viewportIntent = slot.viewportIntent;
          updateIndicators(slot, data, () => { if (slot.viewportIntent === viewportIntent) align(); });
          if (!slot.forward && replay.drawingBarOpen && slot.tools) showDrawingBar(slot, true);
        }
        updateStatus(slot);
        if (replay.resumeLoad) void fetchSlot(slot);
      }
    }
  }

  function readReplaySources(): SecondaryReplaySource[] {
    return visiblePeers().map(({ id }) => {
      const selection = selectionFor(id);
      const { presented, dataset, intervalHistory } = slots.get(id)!;
      return { slot: id, selection: { ...selection },
        dataset: sameMarketSelection(presented, selection) ? intervalHistory ?? dataset : undefined };
    });
  }

  function displayed(slot: SecondarySlot, data = slot.dataset ?? emptyDataset(selectionFor(slot.number))): Dataset {
    return slot.provisional ? { ...data, candles: [...data.candles, slot.provisional] } : data;
  }

  function preserveStreamViewport(slot: SecondarySlot, previousTail: Candle | undefined, render: () => void) {
    const scale = slot.view.chart.timeScale();
    const tail = slot.provisional ?? slot.dataset?.candles.at(-1);
    const range = scale.getVisibleLogicalRange();
    const visible = scale.getVisibleRange();
    const previousIndex = previousTail ? scale.timeToIndex(previousTail.time) : null;
    const follow = range && previousIndex !== null && tail && previousTail && tail.time > previousTail.time && range.to >= previousIndex;
    slot.view.preserveTimeViewport(render);
    if (follow) {
      const index = scale.timeToIndex(tail.time);
      if (index !== null) {
        const shift = index - previousIndex;
        scale.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
      }
    } else {
      const first = slot.dataset?.candles[0]?.time;
      if (range && typeof visible?.from === 'number' && first !== undefined && first > visible.from) {
        const index = scale.timeToIndex(first);
        if (index !== null) scale.setVisibleLogicalRange({ from: index, to: index + range.to - range.from });
      }
    }
  }

  function paintLive(slot: SecondarySlot, previousTail: Candle | undefined, replacement: Candle | undefined, force = false) {
    if (isDetached(slot)) return;
    const data = slot.dataset ?? emptyDataset(selectionFor(slot.number));
    const tail = slot.provisional ?? data.candles.at(-1);
    const scale = slot.view.chart.timeScale();
    if (!previousTail || !tail) {
      slot.view.setData(displayed(slot, data), { loadHistory: desktop });
      slot.view.setInstrumentLabel(options.labelFor?.(data.name));
      if (tail) slot.view.showLatestBars(workbenchPreferences().chartVisibleBars);
      return;
    }
    if (!force && replacement?.time === tail.time) {
      slot.view.updateCandle(data, tail);
      return;
    }
    preserveStreamViewport(slot, previousTail, () => slot.view.updateCandle(data, tail, true));
  }

  function receiveProvisional(slot: SecondarySlot, candle: Candle, bootstrap = false) {
    const confirmed = slot.dataset?.candles.at(-1);
    const previous = slot.provisional;
    if ((confirmed && candle.time <= confirmed.time) || (previous && (candle.time < previous.time
      || (candle.time === previous.time && (bootstrap || sameCandle(previous, candle)))))) return;
    slot.provisional = candle;
    paintLive(slot, previous ?? confirmed, candle, Boolean(previous && previous.time !== candle.time));
  }

  function discardProvisional(slot: SecondarySlot) {
    slot.countdownBarTime = undefined;
    const previous = slot.provisional;
    if (!previous) return;
    slot.provisional = undefined;
    paintLive(slot, previous, undefined, true);
  }

  function mergeSnapshot(slot: SecondarySlot, history: Candle[]) {
    const previous = slot.dataset?.candles ?? [];
    const last = history.at(-1)?.time;
    const merged = new Map<number, Candle>(retainEarlierHistory(previous, history).map((bar) => [bar.time, bar]));
    for (let index = previous.length - 1; index >= 0 && previous[index].time > (last ?? -Infinity); index--) {
      const bar = previous[index];
      merged.set(bar.time, bar);
    }
    for (const [time, bar] of slot.liveConfirmed) merged.set(time, bar);
    return [...merged.values()].sort((first, second) => first.time - second.time).slice(-maxBars);
  }

  function receiveConfirmation(slot: SecondarySlot, candle: Candle) {
    const before = slot.dataset ?? emptyDataset(selectionFor(slot.number));
    const previous = before.candles.at(-1);
    const priorTail = slot.provisional ?? previous;
    if (before.candles.length >= maxBars && candle.time < before.candles[0].time) return;
    slot.liveConfirmed.set(candle.time, candle);
    const position = candle.time >= (previous?.time ?? -Infinity)
      ? before.candles.length - Number(previous?.time === candle.time)
      : before.candles.findIndex((bar) => bar.time >= candle.time);
    if (sameCandle(before.candles[position], candle)) return;
    const candles = [...before.candles];
    candles.splice(position, Number(candles[position]?.time === candle.time), candle);
    const removed = candles.length > maxBars ? candles.shift() : undefined;
    if (removed) slot.liveConfirmed.delete(removed.time);
    const data = { ...before, candles };
    slot.dataset = data;
    if (slot.provisional && slot.provisional.time <= candles.at(-1)!.time) slot.provisional = undefined;
    if (!isDetached(slot)) {
      if (removed || (before.candles[0] && before.candles[0].time !== candles[0].time)) resetHistory(slot);
      paintLive(slot, priorTail, candle, Boolean(removed) || candle.time < (previous?.time ?? -Infinity));
      slot.tools?.setDataset(data);
      updateIndicators(slot, data);
    }
    if (slot.phase !== 'loading') slot.phase = 'ready';
  }

  function publish(slot: SecondarySlot, market: MarketSelection, data: Dataset) {
    if (data.priceBasis || !matchesSelection(data, market)) {
      throw new Error('副图行情与所选标的或周期不一致。');
    }
    if (!data.candles.length) return;
    if (!data.demo) data = { ...data, candles: mergeSnapshot(slot, data.candles) };
    if (sameDataset(slot.dataset, data)) {
      if (!isDetached(slot) && slot.indicators?.signal.aborted && slot.dataset) updateIndicators(slot, slot.dataset);
      return;
    }
    if (!isDetached(slot) && slot.dataset?.candles[0]?.time !== data.candles[0].time) resetHistory(slot);
    const previousTail = slot.provisional ?? slot.dataset?.candles.at(-1);
    slot.dataset = data;
    const first = data.candles[0].time;
    for (const time of slot.liveConfirmed.keys()) if (time < first) slot.liveConfirmed.delete(time);
    if (slot.provisional && slot.provisional.time <= data.candles.at(-1)!.time) slot.provisional = undefined;
    if (isDetached(slot)) return;
    const render = () => slot.view.setData(displayed(slot, data), { loadHistory: desktop && !data.demo });
    if (!previousTail) render();
    else preserveStreamViewport(slot, previousTail, render);
    slot.tools?.setDataset(data);
    slot.view.setInstrumentLabel(!data.demo ? options.labelFor?.(market.symbol) : undefined);
    const request = slot.intervalPosition;
    const aligned = request && activeIntervalPosition(slot, request)
      && restoreChartIntervalPosition(slot.view, data, request.position);
    if (request && aligned) request.covered = data;
    else if (!previousTail) slot.view.showLatestBars(workbenchPreferences().chartVisibleBars);
    const intent = slot.viewportIntent;
    updateIndicators(slot, data, request && aligned ? () => {
      if (!request.controller.signal.aborted && slot.viewportIntent === intent && slot.dataset === data && !isDetached(slot)
        && sameMarketSelection(selectionFor(slot.number), request.selection)) {
        restoreChartIntervalPosition(slot.view, data, request.position);
      }
    } : undefined);
  }

  function resetHistory(slot: SecondarySlot) {
    slot.history.pending?.abort();
    slot.history = {};
  }

  async function loadEarlierCandles(slot: SecondarySlot) {
    const history = slot.history;
    const detached = Boolean(slot.intervalHistory);
    const data = slot.intervalHistory ?? slot.dataset;
    const anchor = data?.candles[0]?.time;
    if (replaying || slot.forward || !desktop || !isVisible(slot.number) || slot.table.isOpen() || !data || data.demo
      || anchor === undefined || (!detached && slot.load) || slot.intervalPosition
      || slot.rangeRequest || slot.dateRequest || history.pending || history.exhausted || performance.now() < (history.retryAt ?? 0)) return;
    const limit = Math.min(720, maxBars - data.candles.length);
    if (limit <= 0) {
      history.exhausted = true;
      history.status = '已达到图表 K 线数量上限';
      updateStatus(slot);
      return;
    }

    const pending = new AbortController();
    history.pending = pending;
    history.status = '正在加载更早的 K 线…';
    history.warning = undefined;
    updateStatus(slot);
    const retry = '历史行情加载失败，可继续拖动重试';
    try {
      const result = await readChartHistoryPage(selectionFor(slot.number), anchor, limit, pending.signal);
      const latest = slot.intervalHistory ?? slot.dataset;
      if (pending.signal.aborted || slot.history !== history || !latest || latest.candles[0]?.time !== anchor) return;
      const available = Math.min(limit, maxBars - latest.candles.length);
      const earlier = available > 0 ? result.candles.filter((bar) => bar.time < anchor).slice(-available) : [];
      history.exhausted = result.exhausted;
      history.warning = result.warning;
      history.status = result.exhausted ? '已到最早可用的 K 线' : result.warning || earlier.length === 0 ? retry : undefined;
      if (earlier.length) {
        const extended = { ...latest, candles: [...earlier, ...latest.candles] };
        if (detached) slot.intervalHistory = extended;
        else slot.dataset = extended;
        slot.view.preserveTimeViewport(() => slot.view.setData(detached ? extended : displayed(slot, extended), { loadHistory: true }));
        slot.tools?.setDataset(extended);
        updateIndicators(slot, extended);
      }
    } catch (error) {
      history.status = retry;
      history.warning = marketError(error);
    } finally {
      if (!pending.signal.aborted) {
        history.pending = undefined;
        history.retryAt = history.status === retry ? performance.now() + 1500 : undefined;
        updateStatus(slot);
      }
    }
  }

  async function fetchSlot(slot: SecondarySlot, preservePosition = true) {
    if (replaying) return;
    slot.load?.abort();
    const load = new AbortController();
    slot.load = load;
    const market = selectionFor(slot.number);
    slot.view.setCompanyEventSymbol(market.symbol !== 'DEMO' ? market.symbol : undefined);
    const symbolChanged = slot.presented?.symbol !== market.symbol;
    if (!sameMarketSelection(slot.presented, market)) {
      slot.periodSelector.close(false);
      cancelDateNavigation(slot);
      prepareIntervalPosition(slot, market, preservePosition);
      discardForwardHistory(slot);
      if (!sameMarketSelection(slot.rangeRequest?.selection, market)) cancelChartRange(slot);
      resetPriceScale(slot);
      slot.presented = market;
      resetHistory(slot);
      slot.dataset = undefined;
      slot.provisional = undefined;
      slot.countdownBarTime = undefined;
      slot.stream = undefined;
      slot.receiving = false;
      slot.liveConfirmed.clear();
      slot.indicators?.abort();
      slot.tools?.setDataset(undefined);
      slot.view.render([]);
      slot.view.setData(emptyDataset(market));
      options.onBacktestSourceChange?.();
    }
    slot.phase = 'loading';
    slot.warning = undefined;
    if (!isDetached(slot)) {
      updateControls(slot);
      if (symbolChanged) slot.periodSelector.refresh();
      updateStatus(slot);
    }
    const active = () => !replaying && isVisible(slot.number) && slot.load === load && !load.signal.aborted;
    try {
      const { dataset, warning } = await options.load(market, load.signal, (cached) => {
        if (!active()) return;
        publish(slot, market, cached);
        if (!isDetached(slot)) updateStatus(slot);
      });
      if (!active()) return;
      publish(slot, market, dataset);
      slot.phase = slot.dataset?.candles.length ? 'ready' : 'empty';
      slot.warning = warning;
    } catch (error) {
      if (!active()) return;
      slot.phase = slot.dataset?.candles.length ? 'ready' : 'error';
      slot.warning = marketError(error);
    }
    if (active()) {
      slot.load = undefined;
      if (!isDetached(slot)) updateStatus(slot);
      if (slot.rangeRequest) void resolveChartRange(slot, slot.rangeRequest);
      else if (slot.intervalPosition) void resolveIntervalPosition(slot, slot.intervalPosition);
    }
  }

  function visiblePeers() {
    return slotNumbers.flatMap((number) => {
      const slot = slots.get(number);
      return slot && isVisible(number) ? [slot.peer] : [];
    });
  }

  function suspend(slot: SecondarySlot) {
    slot.view.setBarCloseCountdownBar(undefined);
    slot.exchangeStatus?.setSymbol(undefined);
    slot.comparison?.setDataset(slot.dataset, true);
    updatePeriodControl(slot);
    cancelForwardRequest(slot);
    cancelIntervalPosition(slot);
    cancelDateNavigation(slot);
    if (slot.forward) slot.forward.suspendedViewport = captureViewport(slot, slot.forward.dataset);
    slot.forwardHistory.refresh();
    slot.view.setCompanyEventSymbol(undefined);
    slot.table.close(false);
    slot.load?.abort();
    slot.load = undefined;
    resetHistory(slot);
    cancelChartRange(slot);
    slot.indicators?.abort();
    slot.pickVersion++;
    slot.receiving = false;
    slot.stream = undefined;
    discardProvisional(slot);
    resetPriceScale(slot);
    showDrawingBar(slot, false);
    slot.tools?.destroy();
    slot.tools = undefined;
  }

  function refresh(number?: SlotNumber, allowed?: (selection: MarketSelection) => boolean) {
    if (replaying) return;
    for (const id of slotNumbers) {
      const slot = slots.get(id);
      if (slot && !slot.load && !slot.history.pending && !slot.rangeRequest && isVisible(id) && (number === undefined || number === id)
        && (!allowed || allowed(selectionFor(id)))) void fetchSlot(slot);
    }
  }

  const stopLocale = onLocaleChange(() => {
    for (const slot of slots.values()) {
      updateControls(slot);
      updateStatus(slot);
    }
  });
  const stopNames = onProviderSymbolNamesChange((changed) => {
    if (getLocale() !== 'en') return;
    for (const slot of slots.values()) {
      if (isVisible(slot.number) && changed.has(selectionFor(slot.number).symbol)) updateControls(slot);
    }
  });

  return {
    quickActions, clearForwardHistory,
    backtestCharts, readBacktestSource, focusBacktestTrade, openBacktestScriptSettings,
    comparisonSnapshots(): PeerComparisonSnapshot[] {
      return slotNumbers.flatMap((slot) => {
        const comparison = slots.get(slot)?.comparison;
        const { symbol } = selectionFor(slot);
        return comparison && isVisible(slot) && symbol !== 'DEMO' ? [{ slot, symbol, settings: comparison.snapshot() }] : [];
      });
    },
    refreshLinkControls(read: (slot: SlotNumber) => ChartLinkControlState | undefined) {
      readLinkControl = read;
      for (const chart of slots.values()) updateLinkControl(chart);
    },
    setLayout(next: SlotLayout, initialSelections?: readonly MarketSelection[], comparisons?: readonly PeerComparisonSnapshot[]) {
      if (destroyed || replaying) return;
      const previous = visible;
      visible = new Set(typeof next === 'number' ? slotNumbers.slice(0, next) : slotNumbers.filter((id) => next.includes(id)));
      host.hidden = visible.size === 0;
      for (const number of slotNumbers) {
        const initial = initialSelections?.[number - 1];
        if (!initial) continue;
        try {
          const next = normalize(initial);
          const slot = slots.get(number);
          if (slot && !visible.has(number) && !sameMarketSelection(selectionFor(number), next)) discardForwardHistory(slot);
          markets.set(number, next);
        } catch { /* Invalid saved selections retain their defaults. */ }
      }
      for (const number of slotNumbers) {
        const slot = slots.get(number);
        if (isVisible(number)) {
          const visibleSlot = slot ?? createSlot(number);
          visibleSlot.panel.hidden = false;
          const selection = selectionFor(number);
          const savedComparison = comparisons?.find(({ slot, symbol }) => slot === number && symbol === selection.symbol);
          if (savedComparison && visibleSlot.comparison) {
            visibleSlot.comparison.setMarket(selection);
            visibleSlot.comparison.restore(savedComparison.settings);
          }
          updateComparison(visibleSlot);
          updatePeriodControl(visibleSlot);
          mountDrawingTools(visibleSlot);
          const selectionChanged = !sameMarketSelection(visibleSlot.presented, selectionFor(number));
          if (!previous.has(number) || selectionChanged) {
            if (!selectionChanged) {
              const forward = visibleSlot.forward;
              if (forward) {
                const viewport = forward.suspendedViewport;
                forward.suspendedViewport = undefined;
                const intent = visibleSlot.viewportIntent;
                const align = () => {
                  if (visibleSlot.forward === forward && isVisible(number) && visibleSlot.viewportIntent === intent) {
                    restoreViewport(visibleSlot, viewport);
                  }
                };
                updateIndicators(visibleSlot, forward.dataset, align);
                requestAnimationFrame(align);
                updateStatus(visibleSlot);
              } else if (visibleSlot.view.tableSnapshot().dataset?.priceBasis === 'forward') {
                changePriceBasis(visibleSlot);
              } else if (visibleSlot.intervalHistory) {
                updateIndicators(visibleSlot, visibleSlot.intervalHistory);
                updateStatus(visibleSlot);
              }
            }
            void fetchSlot(visibleSlot, previous.has(number));
          }
        } else if (slot && previous.has(number)) {
          slot.contextMenu.close();
          suspend(slot);
          slot.panel.hidden = true;
        }
      }
      if (visible.size !== previous.size || [...visible].some((id) => !previous.has(id))) options.onChartsChange?.(visiblePeers());
    },
    setSelection(number: number, selection: MarketSelection) { return setSelection(number, selection); },
    selections: () => slotNumbers.map((number) => ({ ...selectionFor(number) })),
    setFocusedSlot(slot: SlotNumber | 0 | undefined, available: boolean) {
      if (destroyed || (focusedSlot === slot && focusAvailable === available)) return;
      const changed = focusedSlot !== slot;
      focusedSlot = slot;
      focusAvailable = available;
      for (const chart of slots.values()) {
        if (changed) {
          chart.contextMenu.close();
          chart.scaleControl?.close();
          if (!canUseChartRange(chart.number)) {
            chart.table.close(false);
            if (chart.rangeRequest) cancelChartRange(chart);
            const cancelledDate = cancelDateNavigation(chart);
            if (cancelIntervalPosition(chart) || cancelledDate) updateStatus(chart);
          }
        }
        updateChartRange(chart);
        updateDateControl(chart);
        updateFocusControl(chart);
        updatePeriodControl(chart);
        updateLinkControl(chart);
        updateExchangeStatus(chart);
        updateComparison(chart);
      }
    },
    setTimeAxes(axes: NonNullable<typeof timeAxes>) {
      timeAxes = axes;
      for (const slot of slots.values()) {
        slot.view.setTimeAxes(axes);
        updateTable(slot);
      }
    },
    setPresentation(nextStyles: readonly ChartStyle[], shareDrawings: boolean, nextScales?: readonly ChartPriceScaleSettings[],
      nextIndicatorPanes?: readonly IndicatorPanePreferences[], nextDisplayPreferences?: readonly ChartDisplayPreferences[]) {
      if (replaying) return;
      styles = nextStyles;
      if (nextScales) priceScales = nextScales;
      if (nextIndicatorPanes) indicatorPanes = nextIndicatorPanes;
      if (nextDisplayPreferences) displayPreferences = nextDisplayPreferences;
      const sharingChanged = drawingsShared !== shareDrawings;
      drawingsShared = shareDrawings;
      for (const slot of slots.values()) {
        setPriceStyle(slot, styleFor(slot.number));
        setPriceScale(slot, scaleFor(slot.number));
        setDisplayPreferences(slot, displayFor(slot.number));
        setIndicatorPanePreferences(slot, panePreferencesFor(slot.number));
        if (sharingChanged) slot.tools?.setShared(drawingsShared);
      }
    },
    resetPriceScales() {
      for (const slot of slots.values()) resetPriceScale(slot);
    },
    refresh(allowed?: (selection: MarketSelection) => boolean) { refresh(undefined, allowed); },
    setReplayMode, readReplaySources, setReplayFrame,
    setBarCloseCountdownSuspended(suspended: boolean) {
      if (countdownSuspended === suspended) return;
      countdownSuspended = suspended;
      for (const slot of slots.values()) {
        if (suspended && cancelDateNavigation(slot)) updateStatus(slot);
        updateDateControl(slot);
        updateBarCloseCountdown(slot);
        slot.scaleControl?.refresh();
      }
    },
    setStreamingState(streams: readonly SecondaryCandleStream[]) {
      if (replaying) return;
      for (const slot of slots.values()) {
        if (!isVisible(slot.number) || !slot.presented || slot.presented.symbol === 'DEMO') continue;
        const stream = streams.find((entry) => sameMarketSelection(slot.presented, entry));
        slot.stream = stream;
        if (!stream?.subscribed) {
          slot.receiving = false;
          discardProvisional(slot);
        } else if (stream.current && Number.isFinite(stream.current.time)) receiveProvisional(slot, stream.current, true);
        if (!isDetached(slot)) updateStatus(slot);
      }
    },
    receiveMarketUpdate(update: MarketUpdate) {
      if (replaying || !Number.isFinite(update.candle.time)) return;
      for (const slot of slots.values()) {
        if (!isVisible(slot.number) || slot.presented?.symbol === 'DEMO' || slot.stream?.subscribed === false
          || !sameMarketSelection(slot.presented, update) || !sameMarketSelection(selectionFor(slot.number), update)) continue;
        slot.receiving = true;
        if (update.confirmed) receiveConfirmation(slot, update.candle);
        else {
          receiveProvisional(slot, update.candle);
          if (slot.provisional?.time === update.candle.time && update.sequence !== undefined) {
            slot.countdownBarTime = update.candle.time;
          }
        }
        if (!isDetached(slot)) updateStatus(slot);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopLocale();
      stopNames();
      if (visible.size) options.onChartsChange?.([]);
      for (const slot of slots.values()) {
        suspend(slot);
        slot.contextMenu.destroy();
        slot.periodSelector.destroy();
        slot.stopStyleControl();
        slot.forwardHistory.destroy();
        slot.stopTableUpdates();
        slot.table.destroy();
        slot.exchangeStatus?.destroy();
        slot.comparison?.destroy();
        slot.comparisonControls?.destroy();
        slot.rangeControl.destroy();
        slot.scaleControl?.destroy();
        slot.view.destroy();
        slot.panel.remove();
      }
      slots.clear();
      host.hidden = true;
    },
  };
}
