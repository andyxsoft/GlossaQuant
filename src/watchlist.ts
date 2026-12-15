import { marketDataSourceState, onMarketDataSourceChange, supportsMarketData } from './market-data-gateway';
import { hasWorkbenchHost as desktop, workbenchHost as desktopBridge } from './workbench-host';
import { refreshMarketSymbolNames, searchMarketSymbols, verifyMarketSymbols, type MarketPeriod } from './market-feed';
import { chartTimeLabel, marketClock } from './exchange-time';
import { tradeSessionLabels } from './chart-sessions';
import type { DisplayQuote } from './quote-book';
import { chartSearchKey } from './chart-search-keyboard';
import {
  exactSymbol, listedExchange, mergeSymbols, rankSymbolResults, readRecentSymbols, resolveSymbolQuery, saveRecentSymbols, searchSymbols,
  symbolMarket, symbolSearchExactMatch, type SymbolItem, type SymbolMarket, type WatchlistItem, type WatchlistSort, type WatchlistSortKey, type Watchlists,
} from './symbols';
import { browseCandidates, type BrowseMarket, type CandidateGroup } from './symbol-candidates';
import { matchesSymbolSearchFacets, symbolAssetKind, symbolAssetLabel, symbolVenue, symbolVenueLabel, symbolVenueOptions } from './symbol-search-facets';
import { createSymbolSearchFilters } from './symbol-search-filters';
import { createWatchlistGroups, watchlistGroupName, type WatchlistTool } from './watchlist-groups';
import { bindWatchlistDrag, moveWatchlistItem, type WatchlistDrop } from './watchlist-order';
import { applyWatchlistColumnLayout, createWatchlistColumnPicker, formatWatchlistQuoteCell, readWatchlistColumns,
  saveWatchlistColumns, watchlistQuoteColumns, watchlistQuoteValue, type WatchlistQuoteColumn } from './watchlist-columns';
import { formatWatchlistTransfer, parseWatchlistTransfer, watchlistVerificationSymbols } from './watchlist-transfer';
import { createWatchlistTransferView } from './watchlist-transfer-view';
import type { WatchlistAlertTarget } from './watchlist-alerts';
import { createMicrostructureFeed, type MarketMicrostructureSnapshot } from './market-microstructure';
import { createMarketMicrostructureView } from './market-microstructure-view';
import { marketBoardName } from './symbol-profile-view';
import { createSymbolDetails } from './symbol-details';
import { onProviderSymbolNamesChange, symbolDisplayName } from './symbol-display-name';
import { createWatchlistQuotes, type WatchlistQuoteStatus } from './watchlist-quotes';
import { readWatchlistFlags, saveWatchlistFlags, watchlistFlagColors, type WatchlistFlag } from './watchlist-flags';
import { createWatchlistFlagView, watchlistFlagFilterLabel, type WatchlistFlagFilter } from './watchlist-flag-view';
import type { ScreenerScopeOption } from './stock-screener-model';
import type { PineScreenerScope } from './pine-screener-model';
import { getLocale, onLocaleChange, t } from './i18n';

const marketNames: Record<SymbolMarket, string> = { all: '', US: '美股', HK: '港股', CN: 'A 股', SG: '新加坡' };
const visibleResults = 45;
const visibleRecentSymbols = 5;
const searchSessionLimit = 20;
const searchSessionLifetime = 60_000;

function directoryMarket(market: BrowseMarket): market is 'KR' | 'JP' | 'SG' {
  return market === 'KR' || market === 'JP' || market === 'SG';
}

function providerMarket(market: BrowseMarket): market is SymbolMarket {
  return market !== 'KR' && market !== 'JP';
}

type SearchMode = { kind: 'open' } | { kind: 'add'; sectionId?: string }
  | { kind: 'compare'; onPick: (item: SymbolItem) => void; unavailableReason?: (item: SymbolItem) => string | undefined; context?: string }
  | { kind: 'alert'; result: (symbol?: string) => void; symbol?: string }
  | { kind: 'chart'; slot: number; onPick: (item: SymbolItem) => void };

function currencyFor(symbol: string) {
  switch (symbolMarket(symbol)) {
    case 'US': return 'USD';
    case 'HK': return 'HKD';
    case 'CN': return 'CNY';
    case 'SG': return 'SGD';
    default: return '';
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function identity(item: SymbolItem, className: string) {
  const name = element('span', className);
  const display = symbolDisplayName(item.symbol, item.name);
  name.append(element('strong', '', display));
  if (display !== item.symbol) name.append(element('small', '', item.symbol));
  return name;
}

interface WatchlistProfileOptions {
  open: (symbol: string, opener: HTMLElement) => void;
  currency: (symbol: string) => string | undefined;
}

interface WatchlistMicrostructureOptions {
  read: (symbol: string) => Promise<MarketMicrostructureSnapshot>;
  canRead: () => boolean;
}

interface WatchlistNewsOptions {
  element: HTMLElement;
  update(symbol?: string): void;
  canRead(): boolean;
}

interface WatchlistNotesOptions {
  open(symbol: string, opener: HTMLElement): boolean;
  isOpen(): boolean;
}

interface WatchlistChartKeyboard {
  available(): boolean;
  openIndicators(): void;
}

interface WatchlistAlertOptions {
  syncTargets(targets: WatchlistAlertTarget[]): void;
  open(options: { target: WatchlistAlertTarget; opener: HTMLElement }): unknown;
}

function watchlistAlertTargets({ groups }: Pick<Watchlists, 'groups'>): WatchlistAlertTarget[] {
  return groups.flatMap((group) => {
    const bySection = new Map((group.sections ?? []).map((section) => [section.id, {
      listId: group.id, sectionId: section.id, name: `${group.name} · ${section.name}`, symbols: [] as string[],
    }]));
    const symbols: string[] = [];
    for (const item of group.items) {
      symbols.push(item.symbol);
      if (item.sectionId) bySection.get(item.sectionId)?.symbols.push(item.symbol);
    }
    return [{ listId: group.id, name: group.name, symbols }, ...bySection.values()];
  });
}

export function createWatchlist(openChart: (symbol: string, period?: MarketPeriod) => void, profile?: WatchlistProfileOptions,
  microstructure?: WatchlistMicrostructureOptions, watchlistAlerts?: WatchlistAlertOptions, news?: WatchlistNewsOptions,
  notes?: WatchlistNotesOptions, chartKeyboard?: WatchlistChartKeyboard) {
  const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const list = find<HTMLUListElement>('watchlist-items');
  const watchlistMarkets = find('watchlist-markets').querySelectorAll<HTMLButtonElement>('button');
  const empty = find('watchlist-empty');
  const status = find('watchlist-status');
  const picker = find<HTMLButtonElement>('open-symbol-search');
  const currentSave = find<HTMLButtonElement>('toggle-current-symbol');
  const currentSymbol = find('current-market-symbol');
  const addLauncher = find<HTMLButtonElement>('add-watchlist-symbol');
  const dialog = find<HTMLDialogElement>('symbol-dialog');
  const title = find('symbol-dialog-title');
  const query = find<HTMLInputElement>('symbol-query');
  query.placeholder = '名称或代码，如 英伟达、700.HK、NASDAQ:AAPL';
  const markets = find('symbol-markets').querySelectorAll<HTMLButtonElement>('button');
  const results = find('symbol-results');
  const searchStatus = find('symbol-search-status');
  const filters = createSymbolSearchFilters({ onChange: changeFacets });
  find('symbol-markets').after(filters.element);
  const retrySearch = element('button', 'button subtle symbol-search-retry', '重试搜索');
  retrySearch.type = 'button';
  retrySearch.hidden = true;
  searchStatus.after(retrySearch);
  const close = find<HTMLButtonElement>('close-symbol-dialog');
  const workspace = find('workspace');
  const panel = find('watchlist-panel');
  const header = panel.querySelector<HTMLElement>('.watchlist-header')!;
  const table = panel.querySelector<HTMLElement>('.watchlist-table')!;
  const headings = table.querySelector<HTMLElement>('.watchlist-columns')!;
  const instrument = find('instrument-quote');
  const instrumentLast = find('instrument-last');
  const instrumentCurrency = find('instrument-currency');
  const instrumentChange = find('instrument-change');
  const instrumentSession = find('instrument-session');
  const charts = new Map<(quote?: DisplayQuote) => void, string>();
  const shown = () => workspace.dataset.watchlist !== 'hidden' && workspace.dataset.archive !== 'true';
  const selectedNames = new Map<string, string>();
  const rows = new Map<string, { open: HTMLButtonElement; note?: HTMLButtonElement; metrics: Map<WatchlistQuoteColumn, HTMLElement> }>();
  let notedSymbols = new Set<string>();
  const verifiedSymbols = new Map<string, SymbolItem>();
  const groups = createWatchlistGroups(header, changeGroup, openTool,
    watchlistAlerts && ((lists) => watchlistAlerts.syncTargets(watchlistAlertTargets(lists))));
  const groupChooser = header.querySelector<HTMLSelectElement>('.watchlist-group-select')!;
  const groupManage = header.querySelector<HTMLButtonElement>('.watchlist-group-manage')!;
  const flagView = createWatchlistFlagView({ onFilter: changeFlagFilter, onFlag: changeFlag });
  groupManage.before(flagView.trigger);
  panel.dataset.watchlistFlagFilter = 'list';
  let flags = readWatchlistFlags();
  let flagFilter: WatchlistFlagFilter = 'list';
  let flagSort: WatchlistSort | undefined;
  let recentFlagColor: WatchlistFlag = 'red';
  let currentFlag: { button: HTMLButtonElement; name: string; symbol: string; color?: WatchlistFlag } | undefined;
  let columns = readWatchlistColumns();
  let { items, sort } = groups.active();
  let watchlistMarket: SymbolMarket = 'all';
  let visibleGroupId = groups.active().id;
  let recentSymbols = readRecentSymbols();
  let requestedSymbol: SymbolItem | undefined;
  let active: string | undefined;
  let returnFocus: HTMLElement | null = null;
  let symbolMarketFilter: BrowseMarket = 'all';
  let searchMode: SearchMode = { kind: 'open' };
  let queryVersion = 0;
  let queryTimer: number | undefined;
  let remoteItems: SymbolItem[] = [];
  let remoteState: 'idle' | 'loading' | 'done' | 'unavailable' = 'idle';
  let queryComposing = false;
  let submitResult: (() => void) | undefined;
  let submitNotice = '';
  const searchSession = new Map<string, { items: SymbolItem[]; metadata: boolean; at: number }>();
  const ongoingSearches = new Map<string, Promise<SymbolItem[]>>();
  let pressed: { container: HTMLElement; pointerId: number } | undefined;
  let deferredPaint: (() => void) | undefined;
  let previousQuoteStatus = '';
  const microstructureView = microstructure && createMarketMicrostructureView({
    onVisibilityChange: refreshMarketDetails,
    onRefresh: () => microstructureFeed?.refresh(),
  });
  const microstructureFeed = microstructure && microstructureView
    && createMicrostructureFeed(microstructure.read, microstructureView.update);
  const symbolDetails = createSymbolDetails(status, refreshQuotes, { onProfile: profile?.open, onNotes: notes?.open },
    microstructureView?.element, news?.element);
  const quotes = desktop ? createWatchlistQuotes({
    symbols: quoteSymbols,
    retainedSymbols: () => new Set([...(active ? [active] : []), ...charts.values(), ...items.map(({ symbol }) => symbol), ...flags.keys()]),
    needsStatistics: (symbol) => shown() && ((symbolDetails.isOpen() && active === symbol)
      || rows.has(symbol) && (columns.includes('volume') || columns.includes('turnover'))),
    onPrices: renderLiveQuotes,
    onStatus: showQuoteStatus,
  }) : undefined;
  const quoteFor = (symbol: string) => supportsMarketData('read_market_quotes') ? quotes?.current.get(symbol) : undefined;

  function bindChartQuote(paint: (quote?: DisplayQuote) => void, symbol?: string) {
    // The same symbol can return from a historical or temporarily empty frame.
    paint(symbol ? quoteFor(symbol) : undefined);
    if (charts.get(paint) === symbol) return;
    if (symbol) charts.set(paint, symbol);
    else charts.delete(paint);
    quotes?.refresh();
  }

  let quoteSource = marketDataSourceState().source;
  onMarketDataSourceChange(() => {
    const { source } = marketDataSourceState();
    if (source === quoteSource) return;
    quoteSource = source;
    previousQuoteStatus = '';
    setStatus(status, '');
    updateQuoteCells();
    quotes?.recover();
    refreshMarketDetails();
  });
  const columnPicker = createWatchlistColumnPicker({ read: () => columns, apply(next) {
    columns = next;
    saveWatchlistColumns(columns);
    ensureVisibleSort();
    renderColumnHeadings();
    renderList();
  } });
  const bridge = desktopBridge;
  const transfer = createWatchlistTransferView({
    preview: previewTransfer,
    add: importTransfer,
    exportText(listId) {
      const group = transferTarget(listId);
      return formatWatchlistTransfer(group.items, group.sections);
    },
    ...(bridge && {
      async verify(text: string, listId: string) {
        const pending = previewTransfer(text, listId).issues.filter(({ reason }) => reason === 'exchangeUnverified');
        const symbols = watchlistVerificationSymbols(pending.map(({ token }) => token).join('\n'));
        if (!symbols.length) return;
        const matches = await verifyMarketSymbols(symbols);
        transferTarget(listId);
        const requested = new Set(symbols);
        for (const item of matches) if (requested.has(item.symbol)) verifiedSymbols.set(item.symbol, item);
      },
      downloadText: (text: string) => bridge.core.invoke<string>('save_watchlist_export', { text }),
    }),
  });

  function openTool(tool: WatchlistTool, opener: HTMLElement, sectionId?: string) {
    if (workspace.dataset.archive === 'true') return;
    if (tool === 'columns') { columnPicker.open(opener); return; }
    const activeGroup = groups.active();
    if (tool === 'alerts') {
      const target = watchlistAlertTargets({ groups: [activeGroup] })
        .find((candidate) => candidate.sectionId === sectionId);
      if (target) watchlistAlerts?.open({ target, opener });
      return;
    }
    const { id, name, sections } = activeGroup;
    transfer.open(tool, { id, name, sections: sections ?? [] }, opener);
  }

  function transferTarget(listId: string) {
    const group = groups.active();
    if (group.id !== listId || workspace.dataset.archive === 'true') throw new Error('watchlistTargetChanged');
    return group;
  }

  function previewTransfer(text: string, listId: string) {
    const group = transferTarget(listId);
    return parseWatchlistTransfer(text, { existing: group.items, known: [...groups.knownItems(), ...verifiedSymbols.values()] });
  }

  function importTransfer(text: string, listId: string, sectionId?: string) {
    const group = transferTarget(listId);
    const preview = previewTransfer(text, listId);
    const sections = [...(group.sections ?? [])];
    if (sectionId && !sections.some((section) => section.id === sectionId)) throw new Error('watchlistTargetChanged');
    if (!preview.entries.length) return { added: 0, skipped: preview.issues.length };

    const groupsByName = new Map(sections.map((section) => [sectionKey(section.name), section.id]));
    function targetSection(name?: string) {
      if (sectionId !== undefined || !name) return sectionId || undefined;
      const key = sectionKey(name);
      let id = groupsByName.get(key);
      if (!id) {
        id = crypto.randomUUID();
        groupsByName.set(key, id);
        sections.push({ id, name, collapsed: false });
      }
      return id;
    }
    const imported = preview.entries.map(({ item, section }) => ({ ...item, sectionId: targetSection(section) }));
    groups.setContents([...group.items, ...imported], sections);
    changeGroup(t('已批量添加 {count} 个自选标的', { count: imported.length }));
    return { added: imported.length, skipped: preview.issues.length };
  }

  function sectionKey(name: string) {
    return name.normalize('NFKC').toLowerCase();
  }

  for (const container of [list, results]) {
    container.addEventListener('pointerdown', (event) => {
      if (event.isPrimary && event.button === 0) pressed = { container, pointerId: event.pointerId };
    });
  }
  function releasePointer(event: PointerEvent) {
    if (!pressed || event.pointerId !== pressed.pointerId) return;
    const releasing = pressed;
    window.setTimeout(() => {
      if (pressed !== releasing) return;
      pressed = undefined;
      const paint = deferredPaint;
      deferredPaint = undefined;
      paint?.();
    }, 0);
  }
  window.addEventListener('pointerup', releasePointer, true);
  window.addEventListener('pointercancel', releasePointer, true);

  function setStatus(node: HTMLElement, text: string) {
    if (node.textContent !== text) node.textContent = text;
  }

  function quoteTitle(quote: DisplayQuote) {
    return [t('长桥行情'), t(tradeSessionLabels[quote.session]), chartTimeLabel(quote.timestamp, marketClock(quote.symbol), true)].join(' · ');
  }

  function paintInstrument() {
    const quote = active ? quoteFor(active) : undefined;
    symbolDetails.update(active, active ? labelFor(active) : undefined, quote && quotes?.values.get(quote.symbol));
    instrument.hidden = !quote;
    if (!quote) return;
    instrumentSession.textContent = t(tradeSessionLabels[quote.session]);
    instrumentLast.textContent = formatWatchlistQuoteCell(quote, 'last').text;
    instrumentCurrency.textContent = profile?.currency(quote.symbol) ?? currencyFor(quote.symbol);
    const change = formatWatchlistQuoteCell(quote, 'changePercent');
    instrumentChange.textContent = change.text;
    instrumentChange.dataset.direction = change.direction;
    instrument.title = quoteTitle(quote);
  }

  function updateQuoteCells(changed?: ReadonlySet<string>) {
    for (const [paint, symbol] of charts) {
      if (!changed || changed.has(symbol)) paint(quoteFor(symbol));
    }
    const locale = getLocale();
    for (const [symbol, cells] of rows) {
      if (changed && !changed.has(symbol)) continue;
      const quote = quoteFor(symbol);
      const description = quote ? quoteTitle(quote) : t('暂无报价');
      for (const [key, cell] of cells.metrics) {
        const { text, direction, title } = formatWatchlistQuoteCell(quote, key, locale);
        cell.textContent = text;
        cell.dataset.direction = direction;
        const currency = key === 'turnover' ? profile?.currency(symbol) : undefined;
        if (title) cell.title = [currency ? `${title} ${currency}` : title, description].join(' · ');
        else cell.removeAttribute('title');
      }
      const price = cells.metrics.get('last') ?? cells.metrics.values().next().value;
      if (price) {
        if (quote) price.dataset.session = t(tradeSessionLabels[quote.session]);
        else delete price.dataset.session;
      }
      cells.open.title = description;
    }
    if (!changed || active && changed.has(active)) paintInstrument();
  }

  function setActive(symbol?: string, reveal = true) {
    const changed = symbol !== active;
    active = symbol;
    currentSymbol.textContent = symbol ?? '搜索标的';
    const saved = Boolean(symbol && items.some((item) => item.symbol === symbol));
    currentSave.hidden = !symbol;
    currentSave.textContent = saved ? '★' : '☆';
    currentSave.setAttribute('aria-pressed', String(saved));
    currentSave.setAttribute('aria-label', saved ? '从自选移除当前标的' : '添加当前标的到自选');
    if (saved) currentSave.removeAttribute('aria-keyshortcuts');
    else currentSave.setAttribute('aria-keyshortcuts', 'Alt+W');
    currentSave.title = currentSave.getAttribute('aria-label')!;
    renderCurrentFlag(symbol);
    for (const [code, { open }] of rows) {
      open.setAttribute('aria-current', String(code === active));
      open.parentElement!.dataset.active = String(code === active);
    }
    const selectedRow = reveal && symbol ? rows.get(symbol)?.open.parentElement : undefined;
    if (selectedRow && shown()) {
      const rowRect = selectedRow.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top;
      else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom;
    }
    paintInstrument();
    if (changed) refreshQuotes();
  }

  function openSymbol(item: SymbolItem, period?: MarketPeriod) {
    if (!desktop) {
      setStatus(dialog.open ? searchStatus : status, '在桌面 App 打开长桥图表。浏览器可搜索和管理自选。');
      return;
    }
    if (workspace.dataset.archive === 'true') return;
    const { symbol, name } = item;
    requestedSymbol = item;
    if (name && name !== symbol) selectedNames.set(symbol, name);
    if (dialog.open) dialog.close();
    openChart(symbol, period);
  }

  function rawNameFor(symbol: string) {
    return selectedNames.get(symbol) ?? searchSymbols(symbol, 'all', [...groups.knownItems(), ...recentSymbols])
      .find((item) => item.symbol === symbol)?.name ?? flags.get(symbol)?.item.name;
  }

  function labelFor(symbol: string) {
    return exactSymbol(symbol) ? symbolDisplayName(symbol, rawNameFor(symbol)) : undefined;
  }

  function rememberOpened(value: string) {
    const symbol = exactSymbol(value);
    if (!symbol || directoryMarket(symbolMarket(symbol))) return;
    const name = rawNameFor(symbol) ?? symbol;
    const selected = requestedSymbol?.symbol === symbol ? [requestedSymbol] : [];
    if (selected.length) requestedSymbol = undefined;
    if (!selected.length && recentSymbols[0]?.symbol === symbol && recentSymbols[0].name === name) return;
    const details = searchSymbols(symbol, 'all', [...groups.knownItems(), ...recentSymbols, ...selected])
      .find((item) => item.symbol === symbol);
    recentSymbols = saveRecentSymbols([{ ...details, symbol, name }, ...recentSymbols.filter((item) => item.symbol !== symbol)]);
  }

  function removeItem(symbol: string) {
    items = items.filter((item) => item.symbol !== symbol);
    groups.setItems(items);
    renderList();
    void refreshQuotes();
    setStatus(status, `已移除 ${symbol} · ${items.length} 个自选`);
  }

  const sectionToggles = new Map<string, HTMLButtonElement>();
  const canMove = () => flagFilter === 'list' && !sort && workspace.dataset.archive !== 'true';

  function flaggedItems() {
    return [...flags.values()].flatMap(({ item, color }) => flagFilter === 'flagged' || color === flagFilter ? [item] : []);
  }

  function renderCurrentFlag(value?: string) {
    const symbol = value && exactSymbol(value);
    if (!symbol) {
      currentFlag?.button.remove();
      currentFlag = undefined;
      return;
    }
    const name = labelFor(symbol) ?? symbol;
    const color = flags.get(symbol)?.color;
    if (currentFlag?.symbol === symbol && currentFlag.name === name && currentFlag.color === color) return;
    const button = flagView.makeButton(symbol, name, color);
    button.id = 'current-symbol-flag';
    button.setAttribute('aria-keyshortcuts', 'Alt+Enter');
    button.addEventListener('keydown', (event) => toggleFlagByKey(event, symbol));
    const restoreFocus = document.activeElement === currentFlag?.button;
    if (currentFlag) currentFlag.button.replaceWith(button);
    else currentSave.after(button);
    currentFlag = { button, name, symbol, color };
    if (restoreFocus) button.focus({ preventScroll: true });
  }

  function changeFlagFilter(next: WatchlistFlagFilter) {
    if (next === flagFilter || workspace.dataset.archive === 'true') return;
    flagFilter = next;
    panel.dataset.watchlistFlagFilter = next;
    groupChooser.hidden = groupManage.hidden = addLauncher.hidden = next !== 'list';
    flagView.refreshFilter(next);
    renderSortButtons();
    renderList();
    list.scrollTop = 0;
    setStatus(status, next === 'list' ? t('{count} 个自选', { count: items.length })
      : t('{count} 个已标记标的', { count: flaggedItems().length }));
    refreshQuotes();
  }

  function changeFlag(value: string, color?: WatchlistFlag, supplied?: SymbolItem) {
    const symbol = exactSymbol(value);
    if (!symbol || workspace.dataset.archive === 'true') return false;
    const previous = flags.get(symbol);
    if (previous?.color === color) return false;
    const next = new Map(flags);
    if (color) {
      const selected = requestedSymbol?.symbol === symbol ? requestedSymbol : undefined;
      const known = selected ?? groups.knownItems().find((entry) => entry.symbol === symbol)
        ?? recentSymbols.find((entry) => entry.symbol === symbol) ?? previous?.item ?? supplied;
      const { name, aliases, exchange, board, assetKind } = known ?? { name: rawNameFor(symbol) ?? symbol };
      next.set(symbol, { item: { symbol, name, aliases, exchange, board, assetKind }, color });
    } else next.delete(symbol);
    if (!saveWatchlistFlags(next)) {
      setStatus(status, t('标记保存失败，请重试。'));
      return false;
    }
    flags = next;
    if (color) recentFlagColor = color;
    renderList();
    refreshQuotes();
    setStatus(status, t(color ? '已标记 {symbol}' : '已清除 {symbol} 的标记', { symbol }));
    return true;
  }

  function screenerScopes(): ScreenerScopeOption[] {
    return listedScopes().map(({ id, name, symbols }) => ({ id, name,
      symbols: symbols.flatMap(({ symbol, assetKind }) => assetKind === 'index' || assetKind === 'fund' ? [] : [symbol]) }));
  }

  function listedScopes(): { id: ScreenerScopeOption['id']; name: string; symbols: SymbolItem[] }[] {
    const values = [...flags.values()];
    return [
      ...groups.lists().map((group) => ({ id: `watchlist:${group.id}` as const, name: watchlistGroupName(group), symbols: group.items.slice() })),
      { id: 'flagged', name: watchlistFlagFilterLabel('flagged'), symbols: values.map(({ item }) => item) },
      ...watchlistFlagColors.map((color) => ({ id: `flag:${color}` as const, name: watchlistFlagFilterLabel(color),
        symbols: values.filter((entry) => entry.color === color).map(({ item }) => item) })),
    ];
  }

  function pineScreenerScopes(): PineScreenerScope[] {
    const active = flagFilter === 'list' ? `watchlist:${groups.active().id}`
      : flagFilter === 'flagged' ? 'flagged' : `flag:${flagFilter}`;
    const scopes = listedScopes();
    scopes.sort((left, right) => Number(right.id === active) - Number(left.id === active));
    return scopes.map(({ id, name, symbols }) => ({ id, name, symbols: symbols.filter(({ symbol }) => exactSymbol(symbol) === symbol) }));
  }

  function screenerFlagButton(item: SymbolItem, onSaved: (saved?: boolean) => void) {
    const symbol = exactSymbol(item.symbol);
    if (!symbol) return;
    return flagView.makeButton(symbol, symbolDisplayName(symbol, item.name), flags.get(symbol)?.color, (color) => {
      if (flags.get(symbol)?.color !== color) onSaved(changeFlag(symbol, color, item));
    });
  }

  function toggleFlagByKey(event: KeyboardEvent, symbol: string) {
    if (event.key !== 'Enter' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return false;
    event.preventDefault();
    if (!event.repeat) changeFlag(symbol, flags.has(symbol) ? undefined : recentFlagColor);
    return true;
  }

  function moveItem(symbol: string, target: WatchlistDrop, showMoved = false) {
    if (!canMove()) return;
    const destination = groups.active().sections?.find((section) => section.id === target.sectionId);
    if (target.sectionId && !destination) return;
    const reordered = moveWatchlistItem(items, symbol, target);
    if (!reordered) return;
    items = reordered;
    groups.setItems(items);
    if (showMoved && destination?.collapsed) groups.setSectionCollapsed(destination.id, false);
    renderList();
    (rows.get(symbol)?.open ?? (target.sectionId ? sectionToggles.get(target.sectionId) : undefined))?.focus();
    setStatus(status, t('已移动 {symbol} 到「{name}」', { symbol, name: destination?.name ?? t('未分组') }));
    void refreshQuotes();
  }

  bindWatchlistDrag(list, canMove, moveItem);

  function moveByKey(event: KeyboardEvent, item: WatchlistItem) {
    if (flagFilter !== 'list' || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey
      || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return false;
    event.preventDefault();
    if (!canMove()) {
      setStatus(status, t('恢复手动排序后可移动标的。'));
      return true;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const siblings = items.filter((candidate) => candidate.sectionId === item.sectionId && matchesWatchlistMarket(candidate.symbol));
      const down = event.key === 'ArrowDown';
      const anchor = siblings[siblings.indexOf(item) + (down ? 1 : -1)];
      if (anchor) moveItem(item.symbol, { sectionId: item.sectionId, anchor: anchor.symbol, edge: down ? 'after' : 'before' }, true);
    } else {
      const sections = [undefined, ...(groups.active().sections ?? []).map((section) => section.id)];
      const index = sections.indexOf(item.sectionId) + (event.key === 'ArrowRight' ? 1 : -1);
      if (index >= 0 && index < sections.length) moveItem(item.symbol, { sectionId: sections[index] }, true);
    }
    return true;
  }

  function labelNoteButton(button: HTMLButtonElement, symbol: string) {
    const exists = notedSymbols.has(symbol);
    button.dataset.hasNote = String(exists);
    const label = t(exists ? '查看 {symbol} 的笔记' : '为 {symbol} 写笔记', { symbol });
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function setNoteSymbols(symbols: readonly string[]) {
    notedSymbols = new Set(symbols);
    for (const [symbol, { note }] of rows) if (note) labelNoteButton(note, symbol);
  }

  function matchesWatchlistMarket(symbol: string) {
    return watchlistMarket === 'all' || symbolMarket(symbol) === watchlistMarket;
  }

  function renderList() {
    const scrollTop = list.scrollTop;
    const focused = document.activeElement;
    const focusedRow = focused instanceof HTMLButtonElement && list.contains(focused)
      ? focused.closest<HTMLElement>('[data-watchlist-symbol]') : undefined;
    const focusedSymbol = focusedRow?.dataset.watchlistSymbol;
    const focusedFlag = focused?.classList.contains('watchlist-flag-button');
    const focusedNote = focused?.classList.contains('watchlist-note-button');
    if (focusedSymbol && focusedFlag) flagView.close(false);
    rows.clear();
    sectionToggles.clear();
    list.replaceChildren();
    const manual = flagFilter === 'list';
    const sections = manual ? groups.active().sections ?? [] : [];
    const filtered = watchlistMarket !== 'all';
    const entries: WatchlistItem[] = (manual ? items : flaggedItems()).filter(({ symbol }) => matchesWatchlistMarket(symbol));
    const emptyMessage = manual ? '还没有标的。点「添加」搜索。' : '这里还没有标记的标的。';
    empty.textContent = t(filtered ? '当前筛选下没有标的。' : emptyMessage);
    empty.hidden = entries.length !== 0 || (!filtered && sections.length > 0);
    const allSections = [{ id: undefined, name: t('未分组'), collapsed: false }, ...sections];
    const buckets = new Map(allSections.map(({ id }) => [id, [] as WatchlistItem[]]));
    for (const item of entries) (buckets.get(item.sectionId) ?? buckets.get(undefined)!).push(item);
    const ordering = manual ? sort : flagSort;
    if (ordering) {
      const { key, descending } = ordering;
      const direction = descending ? -1 : 1;
      for (const bucket of buckets.values()) bucket.sort((first, second) => {
        if (key === 'symbol') return direction * first.symbol.localeCompare(second.symbol, 'en', { numeric: true });
        const left = watchlistQuoteValue(quoteFor(first.symbol), key);
        const right = watchlistQuoteValue(quoteFor(second.symbol), key);
        if (left == null || right == null) return Number(left == null) - Number(right == null);
        return direction * (left - right);
      });
    }
    const display = allSections.flatMap((section) => section.collapsed ? [] : buckets.get(section.id)!);

    function appendRow(target: HTMLUListElement, item: WatchlistItem) {
      const row = element('li', 'watchlist-row');
      row.dataset.watchlistSymbol = item.symbol;
      row.dataset.watchlistSection = item.sectionId ?? '';
      const open = element('button', 'watchlist-open');
      const remove = element('button', 'watchlist-remove', '×');
      const displayName = symbolDisplayName(item.symbol, item.name);
      const flag = flagView.makeButton(item.symbol, displayName, flags.get(item.symbol)?.color);
      const actions = element('div', 'watchlist-row-actions');
      const note = notes && element('button', 'watchlist-note-button');
      if (note) {
        note.type = 'button';
        note.setAttribute('aria-haspopup', 'dialog');
        note.setAttribute('aria-controls', 'symbol-notes-dialog');
        labelNoteButton(note, item.symbol);
        note.addEventListener('click', () => notes?.open(item.symbol, note));
        actions.append(note);
      }
      actions.append(remove);
      open.type = remove.type = 'button';
      open.draggable = canMove();
      const shortcuts = ['ArrowUp', 'ArrowDown', 'Alt+Enter'];
      if (desktop) shortcuts.push('Space', 'Shift+Space');
      if (open.draggable) {
        shortcuts.push('Alt+ArrowUp', 'Alt+ArrowDown', 'Alt+ArrowLeft', 'Alt+ArrowRight');
        open.setAttribute('aria-description', t('拖动或按住 Alt 与方向键移动标的。'));
      }
      open.setAttribute('aria-keyshortcuts', shortcuts.join(' '));
      const name = displayName === item.symbol ? item.symbol : `${displayName} ${item.symbol}`;
      open.setAttribute('aria-label', t('打开 {name}', { name }));
      remove.setAttribute('aria-label', manual ? t('移除 {name}', { name }) : t('清除 {symbol} 的标记', { symbol: item.symbol }));
      const metrics = new Map<WatchlistQuoteColumn, HTMLElement>();
      open.append(identity(item, 'watchlist-identity'));
      for (const key of columns) {
        const cell = element('span', 'watchlist-quote');
        cell.dataset.watchlistMetric = key;
        metrics.set(key, cell);
        open.append(cell);
      }
      open.addEventListener('click', () => openSymbol(item));
      open.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
        if (toggleFlagByKey(event, item.symbol) || moveByKey(event, item) || event.altKey || event.ctrlKey || event.metaKey) return;
        const space = desktop && event.key === ' ';
        const arrow = !event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp');
        if (!space && !arrow) return;
        event.preventDefault();
        const down = space ? !event.shiftKey : event.key === 'ArrowDown';
        const next = display[display.indexOf(item) + (down ? 1 : -1)];
        if (!next) return;
        rows.get(next.symbol)?.open.focus();
        if (desktop) openSymbol(next);
      });
      remove.addEventListener('click', () => {
        if (manual) removeItem(item.symbol);
        else changeFlag(item.symbol);
        if (rows.get(item.symbol)?.open.parentElement === row) return;
        const index = display.indexOf(item);
        const next = display[index + 1] ?? display[index - 1];
        ((next && rows.get(next.symbol)?.open) || (manual ? addLauncher : flagView.trigger)).focus();
      });
      row.append(flag, open, actions);
      target.append(row);
      rows.set(item.symbol, { open, note, metrics });
    }

    for (const [index, section] of allSections.entries()) {
      const bucket = buckets.get(section.id)!;
      if (filtered && bucket.length === 0) continue;
      if (!sections.length) {
        for (const item of bucket) appendRow(list, item);
        continue;
      }
      const wrapper = element('li', 'watchlist-section');
      const header = element('div', 'watchlist-section-header');
      header.dataset.watchlistSection = section.id ?? '';
      const content = element('ul', 'watchlist-section-items');
      content.id = `watchlist-section-${index}-items`;
      const label = element(section.id ? 'button' : 'span', 'watchlist-section-label');
      const sectionName = element('span', 'watchlist-section-name', section.name);
      sectionName.dataset.i18nIgnore = '';
      label.append(sectionName, element('span', 'watchlist-section-count', String(bucket.length)));
      header.append(label);
      if (section.id && label instanceof HTMLButtonElement) {
        const id = section.id;
        label.type = 'button';
        label.setAttribute('aria-controls', content.id);
        label.setAttribute('aria-expanded', String(!section.collapsed));
        sectionToggles.set(id, label);
        label.addEventListener('click', () => {
          groups.setSectionCollapsed(id, !section.collapsed);
          renderList();
          sectionToggles.get(id)?.focus();
          void refreshQuotes();
        });
        const addSymbol = element('button', 'watchlist-section-action watchlist-section-add', '+');
        addSymbol.type = 'button';
        addSymbol.setAttribute('aria-label', t('添加标的到「{name}」', { name: section.name }));
        addSymbol.setAttribute('aria-haspopup', 'dialog');
        addSymbol.addEventListener('click', () => openSearch({ kind: 'add', sectionId: id }));
        const manageSection = element('button', 'watchlist-section-action watchlist-section-manage', '⋯');
        manageSection.type = 'button';
        manageSection.setAttribute('aria-label', t('管理分组「{name}」', { name: section.name }));
        manageSection.setAttribute('aria-haspopup', 'dialog');
        manageSection.addEventListener('click', () => groups.manageSection(id, manageSection));
        header.append(addSymbol, manageSection);
      }
      content.hidden = section.collapsed;
      if (!section.collapsed) for (const item of bucket) appendRow(content, item);
      wrapper.append(header, content);
      list.append(wrapper);
    }
    setActive(active, false);
    updateQuoteCells();
    list.scrollTop = scrollTop;
    if (focusedSymbol && (focusedFlag || focusedNote || focused?.classList.contains('watchlist-open'))) {
      const row = rows.get(focusedSymbol);
      const button = focusedFlag ? row?.open.parentElement?.querySelector<HTMLButtonElement>('.watchlist-flag-button')
        : focusedNote ? row?.note : row?.open;
      (button ?? flagView.trigger).focus({ preventScroll: true });
    }
  }

  function ensureVisibleSort() {
    if (flagSort && flagSort.key !== 'symbol' && !columns.includes(flagSort.key)) flagSort = undefined;
    if (!sort || sort.key === 'symbol' || columns.includes(sort.key)) return;
    sort = undefined;
    groups.setSort(undefined);
  }

  function renderColumnHeadings() {
    applyWatchlistColumnLayout(table, columns);
    const symbol = headings.querySelector<HTMLButtonElement>('[data-watchlist-sort="symbol"]')!;
    headings.replaceChildren(symbol, ...columns.map((key) => {
      const button = element('button', '', t(watchlistQuoteColumns[key].label));
      button.type = 'button';
      button.dataset.watchlistSort = key;
      return button;
    }));
    renderSortButtons();
  }

  function renderSortButtons() {
    const ordering = flagFilter === 'list' ? sort : flagSort;
    for (const choice of headings.querySelectorAll<HTMLButtonElement>('[data-watchlist-sort]')) {
      const selected = ordering?.key === choice.dataset.watchlistSort;
      choice.setAttribute('aria-pressed', String(selected));
      choice.dataset.order = selected ? ordering!.descending ? 'desc' : 'asc' : '';
    }
  }

  function changeGroup(message: string) {
    const next = groups.active();
    ({ items, sort } = next);
    ensureVisibleSort();
    renderSortButtons();
    renderList();
    if (next.id !== visibleGroupId) list.scrollTop = 0;
    visibleGroupId = next.id;
    setStatus(status, message);
    void refreshQuotes();
  }

  function add(item: SymbolItem, sectionId?: string) {
    const symbol = exactSymbol(item.symbol);
    if (!symbol || workspace.dataset.archive === 'true' || items.some((item) => item.symbol === symbol)) return false;
    const section = groups.active().sections?.find((candidate) => candidate.id === sectionId);
    items = [...items, { ...item, symbol, sectionId: section?.id }];
    groups.setItems(items);
    renderList();
    if (dialog.open) renderResults(`已添加 ${symbol}`);
    setStatus(status, `已添加 ${symbol} · ${items.length} 个自选`);
    void refreshQuotes();
    return true;
  }

  function quoteSymbols() {
    if (!supportsMarketData('read_market_quotes') || workspace.dataset.archive === 'true' || document.hidden) return [];
    const watched = active ? [active] : [];
    watched.push(...charts.values());
    if (!shown()) return watched;
    if (flagFilter !== 'list') return [...watched, ...flaggedItems().map(({ symbol }) => symbol)];
    const collapsed = new Set(groups.active().sections?.filter((section) => section.collapsed).map(({ id }) => id));
    for (const { symbol, sectionId } of items) {
      if (!sectionId || !collapsed.has(sectionId)) watched.push(symbol);
    }
    return watched;
  }

  function refreshQuotes() {
    quotes?.refresh();
    refreshMarketDetails();
  }

  function refreshMarketDetails() {
    const open = shown() && symbolDetails.isOpen();
    news?.update(open && active && news.canRead() ? active : undefined);
    if (!microstructureFeed || !microstructureView) return;
    const symbol = active && microstructure?.canRead() ? active : undefined;
    microstructureFeed.update(symbol, open && !document.hidden && microstructureView.isOpen());
  }

  function renderLiveQuotes(changed: ReadonlySet<string>) {
    const reorder = () => {
      const ordering = flagFilter === 'list' ? sort : flagSort;
      if (ordering && ordering.key !== 'symbol' && !flagView.isOpen() && !notes?.isOpen() && !list.contains(document.activeElement) &&
        [...changed].some((symbol) => rows.has(symbol))) renderList();
      else updateQuoteCells(changed);
    };
    if (pressed?.container === list) { updateQuoteCells(changed); deferredPaint = reorder; }
    else reorder();
  }

  function showQuoteStatus({ total, subscribed, hasQuotes, hasRecentPush, snapshotFailed }: WatchlistQuoteStatus) {
    if (!total) return;
    if (hasQuotes || subscribed) refreshMarketSymbolNames(quoteSymbols());
    const text = snapshotFailed && !hasRecentPush
      ? hasQuotes ? '报价刷新失败 · 显示上次快照' : '长桥报价暂不可用'
      : subscribed === total ? '长桥实时订阅已连接'
      : subscribed ? '部分标的已订阅，其余使用长桥快照'
      : hasQuotes ? '使用长桥行情快照' : '当前暂无可用的长桥报价';
    if (text === previousQuoteStatus) return;
    previousQuoteStatus = text;
    setStatus(status, text);
  }

  function renderResults(announcement?: string) {
    const focused = results.contains(document.activeElement) ? document.activeElement as HTMLButtonElement : undefined;
    const focusedIndex = focused?.matches('.symbol-result-open')
      ? [...results.querySelectorAll('.symbol-result-open')].indexOf(focused) : -1;
    const { term, exact, exchange, issue, market: queryMarket } = resolveSymbolQuery(query.value);
    const wrongMarket = queryMarket && symbolMarketFilter !== 'all' && symbolMarketFilter !== queryMarket;
    const market = queryMarket ?? symbolMarketFilter;
    const browse = browseCandidates(market, term);
    const facets = filters.read();
    const filtered = facets.kind !== 'all' || Boolean(facets.exchange);
    const matchesFacets = (item: Parameters<typeof matchesSymbolSearchFacets>[0], scope?: BrowseMarket) =>
      matchesSymbolSearchFacets(item, facets, scope);
    filters.update(symbolVenueOptions(market, [...remoteItems, ...browse.flatMap(({ items }) => items)], getLocale()));
    retrySearch.hidden = remoteState !== 'unavailable' || !term || Boolean(issue || wrongMarket);
    const grouped = !term || !providerMarket(market);
    const added = new Set(items.map(({ symbol }) => symbol));
    const children = document.createDocumentFragment();
    submitResult = undefined;
    submitNotice = '';
    let firstResult: (() => void) | undefined;
    const exactTickers = new Map<string, (() => void) | undefined>();
    const exactNames = new Map<string, (() => void) | undefined>();
    let filteredTicker = false;
    let filteredName = false;
    let nextFocus: HTMLButtonElement | undefined;
    let matches = 0;
    let usedExactCode = false;
    let foundDifferentExchange: string | undefined;

    function appendResult(target: ParentNode, item: SymbolItem, exactFallback = false) {
      const row = element('li', 'symbol-result');
      const open = element('button', 'symbol-result-open');
      const alreadyAdded = added.has(item.symbol);
      const adding = searchMode.kind === 'add' && !exactFallback;
      const reason = searchMode.kind === 'compare' ? searchMode.unavailableReason?.(item)
        : adding && alreadyAdded ? t('已添加') : undefined;
      const primary = () => {
        if (searchMode.kind === 'compare' || searchMode.kind === 'chart') {
          if (searchMode.kind === 'compare') {
            const blocked = searchMode.unavailableReason?.(item);
            if (blocked) { renderResults(blocked); return; }
          }
          const onPick = searchMode.onPick;
          if (item.name && item.name !== item.symbol) selectedNames.set(item.symbol, item.name);
          dialog.close();
          onPick(item);
        } else if (searchMode.kind === 'alert') {
          searchMode.symbol = item.symbol;
          dialog.close();
        } else if (searchMode.kind === 'add' && !exactFallback) {
          add(item, searchMode.sectionId);
        } else {
          openSymbol(item);
        }
      };
      open.type = 'button';
      open.dataset.result = item.symbol;
      open.disabled = Boolean(reason);
      if (reason) row.dataset.resultUnavailable = '';
      const action = searchMode.kind === 'compare' ? '对比' : searchMode.kind === 'alert' || searchMode.kind === 'chart' ? '选择'
        : adding ? '添加' : '打开';
      const display = symbolDisplayName(item.symbol, item.name);
      const name = display === item.symbol ? item.symbol : `${display} ${item.symbol}`;
      const actionLabel = adding ? t('添加 {symbol} 到自选', { symbol: name }) : t(`${action} {name}`, { name });
      const context = element('span', 'symbol-result-context');
      const type = symbolAssetKind(item);
      const typeLabel = type && symbolAssetLabel(type, getLocale());
      const venue = symbolVenue(item);
      const instrumentMarket = [t(marketNames[symbolMarket(item.symbol)]), venue && symbolVenueLabel(venue, getLocale())].filter(Boolean).join(' · ');
      open.setAttribute('aria-label', [reason ? name : actionLabel, typeLabel, instrumentMarket, reason].filter(Boolean).join(' · '));
      const metadata = element('span', 'symbol-result-metadata');
      if (typeLabel) metadata.append(element('span', 'symbol-result-kind', typeLabel));
      const marketLabel = element('span', 'symbol-result-market', instrumentMarket);
      const board = marketBoardName(item.board);
      if (board) marketLabel.title = board;
      metadata.append(marketLabel);
      context.append(metadata);
      if (reason || action !== '打开') context.append(element('span', 'symbol-result-action', reason ?? t(action)));
      open.append(identity(item, 'symbol-result-identity'), context);
      open.addEventListener('click', primary);
      if (!reason) firstResult ??= primary;
      const match = symbolSearchExactMatch(item, term);
      if (match) (match === 'ticker' ? exactTickers : exactNames).set(item.symbol, reason ? undefined : primary);
      row.append(open);
      if (focused?.dataset.result === item.symbol) nextFocus = open;
      if (!exactFallback && searchMode.kind === 'open') {
        const addButton = element('button', 'button symbol-result-add', t(alreadyAdded ? '已添加' : '+ 添加'));
        addButton.type = 'button';
        addButton.dataset.add = item.symbol;
        addButton.setAttribute('aria-label', alreadyAdded ? `${item.symbol} · ${t('已添加')}` : t('添加 {symbol} 到自选', { symbol: item.symbol }));
        addButton.disabled = alreadyAdded;
        addButton.addEventListener('click', () => add(item));
        if (focused?.dataset.add === item.symbol) nextFocus = alreadyAdded ? open : addButton;
        row.append(addButton);
      }
      target.append(row);
      matches += 1;
    }

    function appendGroup(group: CandidateGroup, compact = false, skip = new Set<string>()) {
      const available = group.items.filter((item) => !skip.has(item.symbol) && matchesFacets(item));
      const localEntries = group.directory?.filter((item) => matchesFacets(item, group.market)) ?? [];
      if (!available.length && !localEntries.length) return;
      const section = element('li', 'symbol-candidate-group');
      section.dataset.candidateMarket = group.market;
      const heading = element('h3', '', group.title);
      heading.dataset.i18n = '';
      const header = element('div', 'symbol-candidate-header');
      header.append(heading);
      if (compact) {
        const showMarket = element('button', 'button subtle symbol-candidate-all', '更多代表标的');
        showMarket.type = 'button';
        showMarket.dataset.browseMarket = group.market;
        showMarket.addEventListener('click', () => changeMarket(group.market));
        if (focused?.dataset.browseMarket === group.market) nextFocus = showMarket;
        header.append(showMarket);
      }
      section.append(header);
      if (localEntries.length) {
        const directory = element('ul', 'symbol-candidate-list');
        directory.setAttribute('aria-label', '当地上市标的');
        for (const item of localEntries.slice(0, compact ? 2 : undefined)) {
          const row = element('li', 'symbol-directory-row');
          const name = identity({ symbol: item.code, name: item.name }, 'symbol-result-identity');
          const note = element('span', 'symbol-directory-note', '仅证券资料');
          note.dataset.i18n = '';
          const metadata = element('span', 'symbol-result-metadata');
          const type = symbolAssetKind(item);
          if (type) metadata.append(element('span', 'symbol-result-kind', symbolAssetLabel(type, getLocale())));
          const venue = symbolVenue(item, group.market);
          if (venue) metadata.append(element('span', 'symbol-result-market', symbolVenueLabel(venue, getLocale())));
          metadata.append(note);
          row.append(name, metadata);
          directory.append(row);
          matches += 1;
        }
        section.append(directory);
      }
      if (available.length) {
        const symbols = element('ul', 'symbol-candidate-list');
        if (group.market === 'JP' || group.market === 'KR') {
          const related = element('h4', 'symbol-candidate-related', '相关美股与 ETF');
          related.dataset.i18n = '';
          section.append(related);
          symbols.setAttribute('aria-label', '相关美股与 ETF');
        }
        for (const item of available.slice(0, compact ? 3 : undefined)) appendResult(symbols, item);
        section.append(symbols);
      }
      children.append(section);
    }

    if (issue || wrongMarket) {
      results.replaceChildren();
      if (focused) query.focus();
      setStatus(searchStatus, issue === 'exchange' ? '此交易所不在当前证券目录中。'
        : issue === 'ticker' ? '请在交易所前缀后输入有效的证券代码。' : '该证券代码属于其他市场。');
      return;
    }
    if (grouped) {
      const recent = term ? [] : recentSymbols.filter((item) => (market === 'all' || symbolMarket(item.symbol) === market) && matchesFacets(item))
        .slice(0, visibleRecentSymbols);
      if (recent.length) {
        const section = element('li', 'symbol-candidate-group symbol-recent-group');
        const heading = element('h3', 'symbol-recent-heading', '最近打开');
        heading.dataset.i18n = '';
        const list = element('ul', 'symbol-candidate-list');
        for (const item of recent) appendResult(list, item);
        section.append(heading, list);
        children.append(section);
      }
      for (const group of browse) {
        const skip = new Set(recent.filter(({ symbol }) => symbolMarket(symbol) === group.market).map(({ symbol }) => symbol));
        appendGroup(group, market === 'all', skip);
      }
    } else {
      const regional = browse.filter(({ market }) => directoryMarket(market));
      const related = new Set(regional.flatMap(({ items }) => items.map(({ symbol }) => symbol)));
      const local = searchSymbols(term, market, [
        ...groups.knownItems(),
        ...recentSymbols,
        ...browse.filter(({ market }) => !directoryMarket(market)).flatMap(({ items }) => items),
      ]);
      const merged = rankSymbolResults(term, mergeSymbols(local, remoteItems));
      const available = merged.filter((item) => {
        if (symbolMarket(item.symbol) === 'SG' || related.has(item.symbol)) return false;
        if (!matchesFacets(item)) {
          const match = symbolSearchExactMatch(item, term);
          filteredTicker ||= match === 'ticker';
          filteredName ||= match === 'name';
          return false;
        }
        if (!exchange) return true;
        if (item.symbol !== exact) return false;
        const actual = listedExchange(item.exchange);
        if (actual === exchange) return true;
        foundDifferentExchange = actual ?? item.exchange;
        return false;
      });
      if (desktop && exact && !filtered && !exchange && !directoryMarket(market) && !available.length && !related.has(exact) && remoteState !== 'loading'
        && searchMode.kind !== 'add' && searchMode.kind !== 'alert') {
        usedExactCode = true;
        appendResult(children, { symbol: exact, name: exact }, true);
      }
      for (const item of available.slice(0, visibleResults)) appendResult(children, item);
      for (const group of regional) {
        if (group.market !== 'SG') appendGroup(group);
      }
      const singapore = regional.find(({ market }) => market === 'SG')?.directory ?? [];
      const knownCodes = new Set(singapore.map(({ code }) => code.replace(/\.SG$/i, '')));
      const extra = merged.filter(({ symbol }) => symbolMarket(symbol) === 'SG' && !knownCodes.has(symbol.slice(0, -3)));
      if (singapore.length || extra.length) appendGroup({
        market: 'SG', title: marketNames.SG, items: [],
        directory: [...singapore, ...extra.map((item) => ({ ...item, code: item.symbol, assetKind: symbolAssetKind(item) }))],
      });
    }
    results.replaceChildren(children);
    if (nextFocus?.disabled && focusedIndex >= 0) {
      const choices = [...results.querySelectorAll<HTMLButtonElement>('.symbol-result-open')];
      nextFocus = choices.slice(focusedIndex).find((button) => !button.disabled)
        ?? choices.slice(0, focusedIndex).reverse().find((button) => !button.disabled);
    }
    if (focused) (nextFocus ?? query).focus();
    const exactCandidates = exactTickers.size ? exactTickers : exactNames;
    if (!term) submitResult = () => results.querySelector<HTMLButtonElement>('.symbol-result-open:not(:disabled)')?.focus();
    else if (remoteState === 'loading') submitNotice = '正在核对标的。可用方向键选择已显示的结果。';
    else if (!exactTickers.size && filteredTicker) submitNotice = '匹配的标的被筛选隐藏，请检查筛选条件。';
    else if (exactCandidates.size > 1) submitNotice = '有多个同代码或同名标的，请选中要打开的一项。';
    else if (exactCandidates.size === 1) {
      submitResult = exactCandidates.values().next().value;
      if (!submitResult) submitNotice = '该标的当前不可选。';
    } else if (filteredName) submitNotice = '匹配的标的被筛选隐藏，请检查筛选条件。';
    else if (remoteState === 'unavailable' && firstResult) submitNotice = '在线核对暂不可用，请从已显示的结果中选择。';
    else submitResult = firstResult;
    if (announcement) setStatus(searchStatus, announcement);
    else if (remoteState === 'loading') setStatus(searchStatus, '正在搜索长桥证券目录…');
    else if (exchange && !matches) setStatus(searchStatus, foundDifferentExchange
      ? t('证券资料显示 {symbol} 的交易所为 {exchange}。', { symbol: exact ?? '', exchange: foundDifferentExchange })
      : t('无法确认所填交易所。可用长桥代码 {symbol} 搜索。', { symbol: exact ?? '' }));
    else if (usedExactCode) setStatus(searchStatus, searchMode.kind === 'compare'
      ? '未找到证券资料。可按完整代码尝试加载对比行情。' : '未找到证券资料。可按完整代码尝试打开图表。');
    else if (!matches && remoteState === 'unavailable') setStatus(searchStatus, '长桥证券目录暂不可用。可重试或按完整代码搜索。');
    else if (!matches && filtered) setStatus(searchStatus, '未找到符合筛选的标的。可清除筛选查看其他结果。');
    else if (!matches) setStatus(searchStatus, '没有匹配的标的。试试其他名称或完整代码。');
    else if (market === 'JP' || market === 'KR') {
      setStatus(searchStatus, '当地上市标的仅供查找。相关美股与 ETF 可查看长桥行情。');
    } else if (market === 'SG') setStatus(searchStatus, '新加坡上市标的仅供查找。');
    else if (!term) setStatus(searchStatus, '浏览代表标的，也可按名称或代码搜索更多标的。');
    else if (remoteState === 'unavailable' || !desktop) setStatus(searchStatus, '显示本机证券目录。');
    else setStatus(searchStatus, `${matches} 个匹配标的`);
  }

  function hasSearchFacets() {
    const { kind, exchange } = filters.read();
    return kind !== 'all' || Boolean(exchange);
  }

  function requestSymbolMatches(key: string, term: string, market: SymbolMarket, metadata: boolean) {
    const requestKey = JSON.stringify([key, metadata]);
    let request = ongoingSearches.get(requestKey);
    if (!request) {
      request = searchMarketSymbols(term, market, metadata).finally(() => ongoingSearches.delete(requestKey));
      ongoingSearches.set(requestKey, request);
    }
    return request;
  }

  function rememberSymbolMatches(key: string, matches: SymbolItem[], metadata: boolean) {
    const previous = searchSession.get(key);
    if (previous?.metadata && !metadata && Date.now() - previous.at < searchSessionLifetime) return;
    searchSession.delete(key);
    searchSession.set(key, { items: matches, metadata, at: Date.now() });
    const first = searchSession.keys().next().value;
    if (first !== undefined && searchSession.size > searchSessionLimit) searchSession.delete(first);
  }

  function search(preferQueryMarket = false, retry = false) {
    window.clearTimeout(queryTimer);
    const version = ++queryVersion;
    const { term, issue, exchange, exact, market: queryMarket } = resolveSymbolQuery(query.value);
    if (preferQueryMarket && queryMarket && symbolMarketFilter !== 'all') selectMarket(queryMarket);
    const market = queryMarket ?? symbolMarketFilter;
    if (preferQueryMarket && queryMarket) clearIncompatibleExchange(queryMarket, exchange);
    const wrongMarket = queryMarket && symbolMarketFilter !== 'all' && symbolMarketFilter !== queryMarket;
    const eligible = desktop && Boolean(term) && !issue && !wrongMarket && providerMarket(market);
    const key = JSON.stringify([market, term]);
    const metadata = Boolean(exact) || hasSearchFacets();
    const cached = eligible ? searchSession.get(key) : undefined;
    const fresh = cached && Date.now() - cached.at < searchSessionLifetime;
    remoteItems = cached?.items ?? [];
    remoteState = !eligible ? 'idle' : !retry && fresh && (!metadata || cached.metadata) ? 'done' : 'loading';
    renderResults();
    results.scrollTop = 0;
    if (remoteState !== 'loading' || !providerMarket(market)) return;
    queryTimer = window.setTimeout(async () => {
      try {
        const matches = await requestSymbolMatches(key, term, market, metadata && !exact);
        rememberSymbolMatches(key, matches, metadata);
        if (!dialog.open || version !== queryVersion) return;
        remoteItems = matches;
        remoteState = 'done';
      } catch {
        if (!dialog.open || version !== queryVersion) return;
        remoteState = 'unavailable';
      }
      const render = () => {
        if (!dialog.open || version !== queryVersion) return;
        if (remoteState === 'done' && !metadata && hasSearchFacets()) search();
        else renderResults();
      };
      if (pressed?.container === results) deferredPaint = render;
      else render();
    }, 220);
  }

  function changeFacets() {
    if (hasSearchFacets() && remoteState === 'done') search();
    else renderResults();
  }

  function clearIncompatibleExchange(market: BrowseMarket, required?: string) {
    const { exchange } = filters.read();
    if (!exchange || (market === 'all' && !required)) return;
    const currentMarketItems = remoteItems.filter((item) => symbolMarket(item.symbol) === market);
    if (required ? exchange !== required : !symbolVenueOptions(market, currentMarketItems).some(({ value }) => value === exchange)) {
      filters.clearExchange();
    }
  }

  function selectMarket(market: BrowseMarket) {
    symbolMarketFilter = market;
    clearIncompatibleExchange(market);
    for (const choice of markets) choice.setAttribute('aria-pressed', String(choice.dataset.symbolMarket === market));
  }

  function changeMarket(market: BrowseMarket) {
    selectMarket(market);
    search();
  }

  function openSearch(mode: SearchMode, initialQuery = '') {
    if (dialog.open || (workspace.dataset.archive === 'true' && mode.kind !== 'alert') || document.querySelector('dialog[open]')) return false;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : picker;
    finishSearch(false);
    searchMode = mode;
    returnFocus = opener;
    const section = mode.kind === 'add' && groups.active().sections?.find((item) => item.id === mode.sectionId);
    title.textContent = mode.kind === 'chart' ? t('选择图表 {number} 的标的', { number: mode.slot + 1 })
      : mode.kind === 'compare' ? (mode.context ? t('为 {chart} 添加对比标的', { chart: mode.context }) : '添加图表对比标的')
        : mode.kind === 'alert' ? t('选择价格提醒的标的')
        : section ? t('添加标的到「{name}」', { name: section.name }) : mode.kind === 'add' ? '添加自选标的' : '标的搜索';
    query.value = initialQuery;
    queryComposing = false;
    filters.reset();
    selectMarket(mode.kind === 'add' && !initialQuery ? watchlistMarket : 'all');
    dialog.showModal();
    query.focus();
    search();
    return true;
  }

  function finishSearch(restoreFocus = true) {
    if (!returnFocus) return;
    window.clearTimeout(queryTimer);
    queryVersion += 1;
    const closed = searchMode;
    const opener = returnFocus;
    searchMode = { kind: 'open' };
    returnFocus = null;
    if (restoreFocus) {
      const sectionAdd = closed.kind === 'add' && closed.sectionId
        ? sectionToggles.get(closed.sectionId)?.parentElement?.querySelector<HTMLButtonElement>('.watchlist-section-add')
        : undefined;
      (opener.isConnected ? opener : sectionAdd ?? addLauncher).focus();
    }
    if (closed.kind === 'alert') closed.result(closed.symbol);
  }

  picker.addEventListener('click', () => openSearch({ kind: 'open' }));
  const primaryChart = find('chart');
  const replayControls = find('replay-controls');
  primaryChart.addEventListener('pointerdown', (event) => {
    if (event.button === 0 && event.target instanceof HTMLCanvasElement && document.activeElement !== primaryChart) {
      primaryChart.focus({ preventScroll: true });
    }
  });
  function searchFromChart(event: KeyboardEvent) {
    const inTable = event.currentTarget !== primaryChart;
    const ignore = inTable ? 'input, select, textarea, summary, [contenteditable]'
      : 'button, a, input, select, textarea, summary, [contenteditable], [role=button]';
    if (event.defaultPrevented || event.isComposing || !replayControls.hidden
      || (event.target instanceof Element && event.target.closest(ignore))) return;
    if (active && workspace.dataset.archive !== 'true' && toggleFlagByKey(event, active)) return;
    const key = chartSearchKey(event);
    if (!key || chartKeyboard?.available() === false) return;
    if (key === '/') {
      if (!inTable && chartKeyboard) {
        chartKeyboard.openIndicators();
        event.preventDefault();
      }
    } else if (openSearch({ kind: 'open' }, key)) event.preventDefault();
  }
  primaryChart.addEventListener('keydown', searchFromChart);
  document.getElementById('primary-chart-table')?.addEventListener('keydown', searchFromChart);
  function addActiveSymbol() {
    if (!active || workspace.dataset.archive === 'true') return;
    if (items.some(({ symbol }) => symbol === active)) {
      setStatus(status, t('{symbol} 已在自选', { symbol: active }));
      return;
    }
    const selected = requestedSymbol?.symbol === active ? requestedSymbol : recentSymbols.find((item) => item.symbol === active);
    add({ ...selected, symbol: active, name: rawNameFor(active) ?? active });
  }

  currentSave.addEventListener('click', () => {
    if (!active || workspace.dataset.archive === 'true') return;
    if (items.some((item) => item.symbol === active)) removeItem(active);
    else addActiveSymbol();
  });
  addLauncher.addEventListener('click', () => openSearch({ kind: 'add' }));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) finishSearch();
  });
  query.addEventListener('input', (event) => {
    if (!(event instanceof InputEvent && event.isComposing)) search(true);
  });
  query.addEventListener('compositionstart', () => { queryComposing = true; });
  query.addEventListener('compositionend', () => { queryComposing = false; search(true); });
  function chooseSearchResult() {
    if (queryComposing) return;
    if (submitNotice) setStatus(searchStatus, submitNotice);
    else submitResult?.();
  }
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && !queryComposing) {
      event.preventDefault();
      chooseSearchResult();
      return;
    }
    if (event.key === 'ArrowDown' && !event.isComposing && !event.altKey && !event.metaKey
      && !event.ctrlKey && !event.shiftKey) {
      const first = results.querySelector<HTMLButtonElement>('.symbol-result-open:not(:disabled)');
      if (!first) return;
      event.preventDefault();
      first.focus();
    }
  });
  results.addEventListener('keydown', (event) => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey
      || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const button = event.target as HTMLElement;
    const row = button.closest('.symbol-result');
    if (!row) return;
    const resultRows = [...results.querySelectorAll('.symbol-result')]
      .filter((candidate) => candidate.querySelector('.symbol-result-open:not(:disabled)'));
    const index = resultRows.indexOf(row);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? resultRows.length - 1
      : index + (event.key === 'ArrowDown' ? 1 : -1);
    event.preventDefault();
    if (next < 0) {
      query.focus();
      return;
    }
    const nextRow = resultRows[next];
    if (!nextRow) return;
    const matchingAdd = button.matches('.symbol-result-add') && nextRow.querySelector<HTMLButtonElement>('.symbol-result-add:not(:disabled)');
    (matchingAdd || nextRow.querySelector<HTMLButtonElement>('.symbol-result-open'))?.focus();
  });
  find('symbol-search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    chooseSearchResult();
  });
  retrySearch.addEventListener('click', () => { query.focus(); search(false, true); });
  for (const market of markets) {
    market.addEventListener('click', () => {
      changeMarket(market.dataset.symbolMarket as BrowseMarket);
    });
  }
  for (const choice of watchlistMarkets) {
    choice.addEventListener('click', () => {
      const market = choice.dataset.watchlistMarket as SymbolMarket;
      if (market === watchlistMarket) return;
      watchlistMarket = market;
      for (const button of watchlistMarkets) button.setAttribute('aria-pressed', String(button === choice));
      renderList();
      list.scrollTop = 0;
    });
  }
  headings.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-watchlist-sort]') : null;
    if (!button) return;
    const key = button.dataset.watchlistSort as WatchlistSortKey;
    const descendingFirst = key !== 'symbol';
    const ordering = flagFilter === 'list' ? sort : flagSort;
    const next = ordering?.key !== key ? { key, descending: descendingFirst }
      : ordering.descending === descendingFirst ? { key, descending: !descendingFirst } : undefined;
    if (flagFilter === 'list') {
      sort = next;
      groups.setSort(next);
    } else flagSort = next;
    renderSortButtons();
    renderList();
  });
  document.addEventListener('keydown', (event) => {
    if (event.code === 'KeyW' && event.altKey && !(event.ctrlKey || event.metaKey || event.shiftKey)
      && !event.defaultPrevented && !event.isComposing && !currentSave.hidden && !document.querySelector('dialog[open]')
      && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) {
      event.preventDefault();
      if (!event.repeat) addActiveSymbol();
    }
  });
  if (desktop) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) quotes?.refresh();
      else quotes?.recover();
      refreshMarketDetails();
    });
    new MutationObserver(refreshQuotes).observe(workspace, { attributeFilter: ['data-watchlist', 'data-archive'] });
  }
  ensureVisibleSort();
  renderColumnHeadings();
  renderList();
  onLocaleChange(() => {
    renderColumnHeadings();
    renderList();
    filters.refreshLocale();
    retrySearch.textContent = t('重试搜索');
    if (dialog.open) renderResults();
    refreshMarketSymbolNames(quoteSymbols());
  });
  onProviderSymbolNamesChange((changed) => {
    if (getLocale() !== 'en') return;
    const repaint = () => {
      if ([...changed].some((symbol) => rows.has(symbol))) renderList();
      else if (active && changed.has(active)) paintInstrument();
      if (dialog.open) renderResults();
    };
    if (pressed) {
      const prior = deferredPaint;
      deferredPaint = () => { prior?.(); repaint(); };
    } else repaint();
  });
  setStatus(status, t(desktop ? '{count} 个自选' : '浏览器 · 本机自选', { count: items.length }));
  refreshQuotes();
  return {
    setActive,
    bindChartQuote,
    rememberOpened,
    refreshQuotes,
    refreshMarketDetails,
    setNoteSymbols,
    refreshInstrument: paintInstrument,
    quoteTime: (symbol: string) => quoteFor(symbol)?.timestamp,
    addToWatchlist: add,
    screenerScopes,
    pineScreenerScopes,
    agentState:groups.agentState, agentReplace:groups.agentReplace,
    researchScopes() {
      groups.agentState();
      const active = flagFilter === 'list' ? `watchlist:${groups.active().id}` : flagFilter === 'flagged' ? 'flagged' : `flag:${flagFilter}`;
      return { active, scopes: listedScopes() };
    },
    screenerFlagButton,
    inWatchlist: (symbol: string) => items.some((item) => item.symbol === symbol),
    openChart: openSymbol,
    openSymbolSearch: (initialQuery?: string) => openSearch({ kind: 'open' }, initialQuery),
    openComparisonSearch: (onPick: (item: SymbolItem) => void, unavailableReason?: (item: SymbolItem) => string | undefined, context?: string) =>
      openSearch({ kind: 'compare', onPick, unavailableReason, context }),
    pickAlertSymbol: () => new Promise<string | undefined>((result) => {
      if (!openSearch({ kind: 'alert', result })) result(undefined);
    }),
    openChartSlotSearch: (slot: number, onPick: (item: SymbolItem) => void, initialQuery?: string) =>
      openSearch({ kind: 'chart', slot, onPick }, initialQuery),
    labelFor,
    rawNameFor,
  };
}
