import { workspaceStorage } from './workspace-storage';
import type { IChartApi } from 'lightweight-charts';
import type { createChartLegends } from './chart-legends';
import { createComparisonChart, type ComparisonLine, type ComparisonMode } from './comparison-chart';
import type { ComparisonElements } from './comparison-controls';
import { alignComparisonCloses, buildComparisonSeries, type ComparisonPoint } from './comparison-series';
import type { Candle, Dataset } from './data';
import { getLocale, onLocaleChange, t } from './i18n';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { cachedMarket, marketError, marketPeriodSeconds, marketSelection, refreshMarketSymbolNames,
  sameMarketSelection, syncComparisonMarket, type MarketSelection } from './market-feed';
import { exactSymbol, type SymbolItem } from './symbols';
import { onProviderSymbolNamesChange, symbolDisplayName } from './symbol-display-name';
import { onAppearanceChange } from './theme';

const comparisonScope = 'local-indicator-workbench.comparison.v2';
const maxComparisons = 5;
const refreshInterval = 60_000;
const repeatWindow = 2_000;
const palettes = {
  light: ['#344bb5', '#be4d22', '#087a76', '#a03d85', '#54651c', '#6e43ae'],
  dark: ['#a8b6ff', '#ffad7f', '#80ded1', '#f3a5cd', '#c5d88a', '#c4a9fb'],
};

interface TrackState {
  candles: Candle[];
  updating: boolean;
  checkedAt?: number;
  warning?: string;
}

const missing = 1;
const due = 2;
const immediate = 3;
type RefreshPriority = typeof missing | typeof due | typeof immediate;
interface RefreshScope {
  queued: RefreshPriority | 0;
  running?: Promise<void>;
}

type ComparisonIssue = 'primary' | 'duplicate' | 'capacity';
const comparisonIssueLabels: Record<ComparisonIssue, string> = {
  primary: '当前主图', duplicate: '已在对比', capacity: '对比已满',
};

export interface ComparisonSettings { items: SymbolItem[]; mode: ComparisonMode }

interface ComparisonOptions {
  elements: ComparisonElements;
  scope?: string;
  searchContext?: string | (() => string);
}

export function readComparisonSettings(value: unknown): ComparisonSettings {
  const saved = value && typeof value === 'object' ? value as Partial<ComparisonSettings> : {};
  const settings: ComparisonSettings = { items: [], mode: 'relative' };
  if (saved.mode === 'pane' || saved.mode === 'price') settings.mode = saved.mode;
  if (Array.isArray(saved.items)) {
    const seen = new Set<string>();
    for (const item of saved.items) {
      const symbol = typeof item?.symbol === 'string' && exactSymbol(item.symbol);
      if (!symbol || seen.has(symbol)) continue;
      seen.add(symbol);
      settings.items.push({ symbol, name: typeof item.name === 'string' ? item.name.slice(0, 120) : symbol });
      if (settings.items.length === maxComparisons) break;
    }
  }
  return settings;
}

function loadComparisonSettings(key?: string) {
  if (!key) return readComparisonSettings(null);
  try { return readComparisonSettings(JSON.parse(workspaceStorage.getItem(key) ?? 'null')); }
  catch { return readComparisonSettings(null); }
}

function dateLabel(epoch: number, dailyOrHigher: boolean) {
  const iso = new Date(epoch * 1000).toISOString();
  return dailyOrHigher ? iso.slice(0, 10) : `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

function chartColor(index: number) {
  return palettes[document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'][index];
}

export function createComparison(
  chart: IChartApi,
  legends: ReturnType<typeof createChartLegends>,
  openSearch: (
    onPick: (item: SymbolItem) => void,
    unavailableReason?: (item: SymbolItem) => string | undefined,
    context?: string,
  ) => boolean | void,
  options: ComparisonOptions,
) {
  const { toggle, bar, display, list, status } = options.elements;
  const independentPrice = display.querySelector<HTMLOptionElement>('option[value="price"]');
  const storageKey = (symbol: string) => `${comparisonScope}:${options.scope ? `${options.scope}:` : ''}${symbol}`;
  const listeners = new AbortController();
  const renderer = createComparisonChart(chart, legends, (symbol) => {
    remove(symbol);
    toggle.focus();
  });
  const data = new Map<string, TrackState>();
  let { items, mode } = loadComparisonSettings();
  let market: MarketSelection | undefined;
  let dataset: Dataset | undefined;
  let frozen = false;
  let destroyed = false;
  let searchRevision = 0;
  let refreshScope: RefreshScope = { queued: 0 };
  let frame = 0;
  let previousRange = '';
  let drawnMode: ComparisonMode | undefined;
  let drewLines = false;

  function save() {
    if (!market) return;
    try { workspaceStorage.setItem(storageKey(market.symbol), JSON.stringify({ items, mode })); }
    catch { /* The session can continue without saved settings. */ }
  }

  const available = () => Boolean(!destroyed && desktop && !frozen && market && dataset?.candles.length && !dataset.demo
    && dataset.priceBasis !== 'forward' && dataset.name === market.symbol && dataset.interval === marketPeriodSeconds(market.period)
    && (dataset.marketTradeSessions ?? 'intraday') === (market.tradeSessions ?? 'intraday'));
  const showing = () => items.filter(({ symbol }) => symbol !== market?.symbol);
  const shownMode = () => mode === 'price' && showing().length > 1 ? 'relative' : mode;
  const chartSymbolLabel = () => t(options.scope ? '当前图表' : '当前主图');

  function syncToolbar() {
    const hasMarket = available();
    toggle.hidden = !hasMarket;
    bar.hidden = !hasMarket || !items.length;
    if (independentPrice) independentPrice.disabled = showing().length > 1;
    display.value = shownMode();
  }

  function draw(plots: readonly ComparisonLine[], next: ComparisonMode) {
    if (!plots.length && !drewLines && drawnMode === next) return;
    renderer.setLines(plots, next);
    drewLines = Boolean(plots.length);
    drawnMode = next;
  }

  function describeStatus(text: string) {
    if (status.textContent !== text) status.textContent = text;
  }

  function remove(symbol: string) {
    if (!available() || !items.some((item) => item.symbol === symbol)) return;
    items = items.filter((item) => item.symbol !== symbol);
    data.delete(symbol);
    save();
    scheduleRender();
  }

  function renderLegend(descriptions: Map<string, string>, currentMode: ComparisonMode) {
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.comparisonRemove : '';
    const saved = new Set(items.map(({ symbol }) => symbol));
    for (const chip of list.querySelectorAll<HTMLElement>('[data-comparison-track]')) {
      const key = chip.dataset.comparisonTrack!;
      if (!saved.has(key)) chip.remove();
    }
    for (const [index, { symbol, name }] of items.entries()) {
      let chip = [...list.children].find((child) => (child as HTMLElement).dataset.comparisonTrack === symbol) as HTMLElement | undefined;
      if (!chip) {
        chip = document.createElement('li');
        chip.dataset.comparisonTrack = symbol;
        const swatch = document.createElement('span');
        swatch.className = 'comparison-swatch';
        swatch.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = symbol;
        const detail = document.createElement('small');
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'comparison-remove';
        close.dataset.comparisonRemove = symbol;
        close.textContent = '×';
        chip.append(swatch, text, detail, close);
      }
      const close = chip.querySelector<HTMLButtonElement>('[data-comparison-remove]')!;
      close.setAttribute('aria-label', t('移除对比 {symbol}', { symbol }));
      if (list.children[index] !== chip) list.insertBefore(chip, list.children[index] ?? null);
      chip.style.setProperty('--comparison-color', chartColor(index + 1));
      const state = data.get(symbol);
      const detail = symbol === market?.symbol ? chartSymbolLabel()
        : descriptions.get(symbol) || (state?.updating ? t('正在同步') : '');
      chip.querySelector('small')!.textContent = detail;
      chip.title = [symbolDisplayName(symbol, name), t(currentMode === 'relative' ? '同轴涨跌幅' : '原始收盘价'), state?.warning].filter(Boolean).join(' · ');
    }
    if (focused && !list.contains(document.activeElement)) {
      const close = [...list.querySelectorAll<HTMLButtonElement>('[data-comparison-remove]')]
        .find((button) => button.dataset.comparisonRemove === focused);
      (close ?? toggle).focus({ preventScroll: true });
    }
  }

  function render() {
    frame = 0;
    syncToolbar();
    const currentMode = shownMode();
    if (!available() || !dataset || !items.length) {
      draw([], currentMode);
      describeStatus('');
      renderLegend(new Map(), currentMode);
      return;
    }
    refreshMarketSymbolNames(items.map(({ symbol }) => symbol));
    const range = chart.timeScale().getVisibleRange();
    const visible = range && typeof range.from === 'number' && typeof range.to === 'number'
      ? { from: range.from, to: range.to } : undefined;
    const dailyOrHigher = dataset.interval >= 86400;
    const ready = showing().flatMap(({ symbol }) => {
      const state = data.get(symbol);
      return state?.candles.length ? [{ symbol, candles: state.candles }] : [];
    });
    const known = new Map(items.map(({ symbol, name }, index) => [symbol, { name: symbolDisplayName(symbol, name), color: chartColor(index + 1) }]));
    const plots: ComparisonLine[] = [];
    const descriptions = new Map<string, string>();
    const warnings = showing().some(({ symbol }) => Boolean(data.get(symbol)?.warning));
    let explanation = t('长桥已确认 K 线');

    function plot(symbol: string, points: readonly ComparisonPoint[]) {
      if (!points.some((point) => point.value !== undefined)) return;
      const item = known.get(symbol);
      plots.push({ key: symbol, label: symbol, name: item?.name, color: item?.color ?? chartColor(0), points });
    }

    if (currentMode === 'relative' && ready.length) {
      const relative = buildComparisonSeries(dataset.candles, ready, { dailyOrHigher, visible });
      if (relative.anchor !== undefined) {
        plots.push({ key: 'main', label: dataset.name, color: chartColor(0), points: relative.primary });
        explanation = [dataset.name, t('左轴涨跌幅'), t(`基准 ${dateLabel(relative.anchor, dailyOrHigher)}`)].join(' · ');
        if (relative.status === 'single-overlap') explanation += ` · ${t('仅 1 根共同 K 线')}`;
      } else {
        explanation = t(dailyOrHigher ? '可见区间没有共同交易日' : '可见区间没有共同 K 线。跨市场对比可切到日线');
      }
      for (const track of relative.comparisons) {
        if (track.status === 'no-overlap') descriptions.set(track.symbol, t('无共同 K 线'));
        else plot(track.symbol, track.points);
      }
    } else {
      if (currentMode === 'price') explanation = t('对比标的使用左侧价格轴 · 原始收盘价');
      if (currentMode === 'pane') explanation = t('对比标的在独立副图 · 原始收盘价');
      for (const track of ready) {
        const points = alignComparisonCloses(dataset.candles, track.candles, dailyOrHigher);
        if (!points.some((point) => point.value !== undefined && (!visible || (point.time >= visible.from && point.time <= visible.to)))) {
          descriptions.set(track.symbol, t('可见区间无 K 线'));
        }
        plot(track.symbol, points);
      }
    }
    for (const { symbol } of showing()) {
      const state = data.get(symbol);
      if (!state?.candles.length && state?.warning) descriptions.set(symbol, t('行情不可用'));
      else if (!descriptions.has(symbol) && state?.warning) descriptions.set(symbol, t('含缓存'));
    }
    draw(plots, currentMode);
    renderLegend(descriptions, currentMode);
    describeStatus(`${explanation}${warnings ? ` · ${t('有标的未完整同步')}` : ''}`);
  }

  function scheduleRender() {
    if (!destroyed && !frame) frame = requestAnimationFrame(render);
  }

  function invalidateRequests() {
    refreshScope = { queued: 0 };
    searchRevision += 1;
    for (const state of data.values()) state.updating = false;
  }

  async function pull(symbol: string, owner: MarketSelection, scope: RefreshScope, priority: RefreshPriority) {
    const state: TrackState = data.get(symbol) ?? { candles: [], updating: false };
    const minimumAge = priority === immediate ? repeatWindow : refreshInterval;
    if (state.checkedAt !== undefined && (priority === missing || Date.now() - state.checkedAt < minimumAge)) return;
    data.set(symbol, state);
    state.updating = true;
    scheduleRender();
    let checked = false;
    const current = () => scope === refreshScope && data.get(symbol) === state && available();
    try {
      const selection = marketSelection(symbol, owner.period, owner.tradeSessions);
      if (!state.candles.length) {
        const local = await cachedMarket(selection).catch(() => undefined);
        if (local?.candles.length && current()) {
          state.candles = local.candles;
          scheduleRender();
        }
      }
      if (!current() || document.hidden) return;
      checked = true;
      const result = await syncComparisonMarket(selection);
      if (!current()) return;
      if (result.candles.length || !result.warning) state.candles = result.candles;
      state.warning = result.warning;
    } catch (error) {
      if (current()) state.warning = marketError(error);
    } finally {
      if (current()) {
        if (checked) state.checkedAt = Date.now();
        state.updating = false;
        scheduleRender();
      }
    }
  }

  function refresh(priority: RefreshPriority = immediate): Promise<void> {
    if (!available() || !market || document.hidden || !showing().length) return Promise.resolve();
    const scope = refreshScope;
    const owner = market;
    if (priority > scope.queued) scope.queued = priority;
    scope.running ??= Promise.resolve().then(async () => {
      while (scope === refreshScope && scope.queued && !document.hidden) {
        const next = scope.queued;
        scope.queued = 0;
        for (const { symbol } of showing()) {
          if (scope !== refreshScope || !available() || document.hidden) break;
          if (items.some((item) => item.symbol === symbol)) await pull(symbol, owner, scope, next);
        }
      }
    }).finally(() => {
      scope.running = undefined;
      if (scope === refreshScope && scope.queued && !document.hidden) return refresh(scope.queued);
    });
    return scope.running;
  }

  function comparisonIssue(item: SymbolItem): ComparisonIssue | undefined {
    if (item.symbol === market?.symbol) return 'primary';
    if (items.some(({ symbol }) => symbol === item.symbol)) return 'duplicate';
    if (items.length >= maxComparisons) return 'capacity';
  }

  function add(item: SymbolItem) {
    if (!available()) return;
    const [entry] = readComparisonSettings({ items: [item] }).items;
    if (!entry) return;
    const issue = comparisonIssue(entry);
    if (issue) return;
    items = [...items, entry];
    save();
    syncToolbar();
    void refresh(missing);
    scheduleRender();
  }

  function open(): boolean {
    if (!available()) return false;
    const revision = ++searchRevision;
    const context = typeof options.searchContext === 'function' ? options.searchContext() : options.searchContext;
    return openSearch((item) => {
      if (revision === searchRevision) add(item);
    }, (item) => {
      const issue = comparisonIssue(item);
      return issue === 'primary' ? chartSymbolLabel() : issue ? t(comparisonIssueLabels[issue]) : undefined;
    }, context) !== false;
  }

  toggle.addEventListener('click', open, { signal: listeners.signal });
  list.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const symbol = event.target.closest<HTMLElement>('[data-comparison-remove]')?.dataset.comparisonRemove;
    if (symbol) remove(symbol);
  }, { signal: listeners.signal });
  display.addEventListener('change', () => {
    if (!available()) return;
    mode = readComparisonSettings({ mode: display.value }).mode;
    save();
    scheduleRender();
  }, { signal: listeners.signal });
  const timeScale = chart.timeScale();
  const onRangeChange: Parameters<typeof timeScale.subscribeVisibleTimeRangeChange>[0] = (range) => {
    const key = range ? `${range.from}:${range.to}` : '';
    if (key === previousRange) return;
    previousRange = key;
    if (items.length && available()) scheduleRender();
  };
  timeScale.subscribeVisibleTimeRangeChange(onRangeChange);
  const unsubscribeAppearance = onAppearanceChange(scheduleRender);
  const unsubscribeLocale = onLocaleChange(scheduleRender);
  const unsubscribeNames = onProviderSymbolNamesChange((changed) => {
    if (getLocale() === 'en' && items.some(({ symbol }) => changed.has(symbol))) scheduleRender();
  });
  const timer = desktop ? window.setInterval(() => void refresh(due), refreshInterval) : undefined;
  if (desktop) document.addEventListener('visibilitychange', () => void refresh(due), { signal: listeners.signal });
  syncToolbar();

  return {
    available,
    open,
    refresh: () => refresh(),
    remove,
    snapshot: () => readComparisonSettings({ items, mode }),
    restore(next: unknown) {
      if (destroyed) return;
      searchRevision += 1;
      ({ items, mode } = readComparisonSettings(next));
      for (const symbol of data.keys()) {
        if (!items.some((item) => item.symbol === symbol)) data.delete(symbol);
      }
      save();
      syncToolbar();
      scheduleRender();
      void refresh(missing);
    },
    setMarket(selection?: MarketSelection) {
      if (destroyed || sameMarketSelection(market, selection)) return;
      const newSymbol = market?.symbol !== selection?.symbol;
      invalidateRequests();
      data.clear();
      if (newSymbol) ({ items, mode } = loadComparisonSettings(selection && storageKey(selection.symbol)));
      market = selection;
      draw([], shownMode());
      syncToolbar();
      scheduleRender();
      void refresh(missing);
    },
    setDataset(next?: Dataset, nextFrozen = false) {
      if (destroyed || (next === dataset && nextFrozen === frozen)) return;
      const wasAvailable = available();
      dataset = next;
      frozen = nextFrozen;
      if (wasAvailable && !available()) {
        invalidateRequests();
        draw([], shownMode());
      }
      syncToolbar();
      scheduleRender();
      if (!wasAvailable && available()) void refresh();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      invalidateRequests();
      listeners.abort();
      unsubscribeAppearance();
      unsubscribeLocale();
      unsubscribeNames();
      timeScale.unsubscribeVisibleTimeRangeChange(onRangeChange);
      window.clearInterval(timer);
      if (frame) cancelAnimationFrame(frame);
      renderer.destroy();
      data.clear();
      list.replaceChildren();
      describeStatus('');
      syncToolbar();
    },
  };
}
