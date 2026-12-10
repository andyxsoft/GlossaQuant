import './symbol-profile-view.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type { MarketProfile } from './market-profile';
import { rememberProviderSymbolNames, symbolDisplayName } from './symbol-display-name';
import { exactSymbol } from './symbols';

const copy = {
  title: ['标的资料', 'Symbol profile'],
  linked: ['跟随主图', 'Following main chart'],
  refresh: ['刷新', 'Refresh'],
  close: ['关闭标的资料', 'Close symbol profile'],
  openChart: ['打开图表', 'Open chart'],
  add: ['添加自选', 'Add to watchlist'],
  watched: ['已在自选', 'In watchlist'],
  addFailed: ['添加自选失败。', 'Could not add to the watchlist.'],
  loading: ['正在读取长桥资料…', 'Loading Longbridge profile…'],
  refreshing: ['正在刷新长桥资料…', 'Refreshing Longbridge profile…'],
  failed: ['长桥资料读取失败，可检查连接或刷新重试。', 'Could not load the Longbridge profile. Check the connection or try refreshing.'],
  refreshFailed: ['刷新失败，仍显示上次读到的资料。', 'Refresh failed. Previously loaded data is still shown.'],
  noSelection: ['当前主图没有可查看资料的标的。', 'The main chart has no symbol profile to show.'],
  metrics: ['估值与表现', 'Valuation and performance'],
  reference: ['证券资料', 'Security information'],
  missingMetrics: ['长桥暂无这只标的的估值及表现数据。', 'Longbridge has no valuation or performance figures for this symbol.'],
  missingReference: ['长桥暂无这只标的的证券资料。', 'Longbridge has no security information for this symbol.'],
  metricsError: ['暂时无法读取估值及表现数据。', 'Valuation and performance data could not be loaded.'],
  referenceError: ['暂时无法读取证券资料。', 'Security information could not be loaded.'],
  index: ['指数', 'Index'],
  indexNote: ['指数不适用公司每股数据及个股估值指标。', 'Company per-share figures and stock valuation metrics do not apply to an index.'],
  snapshot: ['长桥 · 读取时间', 'Longbridge · Retrieved'],
  source: ['来源 · 长桥', 'Source · Longbridge'],
  exchange: ['交易所', 'Exchange'],
  currency: ['交易币种', 'Trading currency'],
  board: ['板块', 'Board'],
  lotSize: ['每手股数', 'Lot size'],
  totalShares: ['总股本', 'Shares outstanding'],
  circulatingShares: ['流通股本', 'Circulating shares'],
  hkShares: ['港股股本', 'Hong Kong shares'],
  marketCap: ['总市值', 'Market capitalization'],
  pe: ['市盈率（TTM）', 'P/E (TTM)'],
  pb: ['市净率', 'Price to book'],
  yield: ['股息率（TTM）', 'Dividend yield (TTM)'],
  ytd: ['年初至今涨跌幅', 'YTD price change'],
  eps: ['每股收益（TTM）', 'Earnings per share (TTM)'],
  bps: ['每股净资产', 'Book value per share'],
  shares: ['股', 'shares'],
  currencyMissing: ['币种未提供', 'Currency not reported'],
  missing: ['暂无数据', 'Data unavailable'],
} as const;

type Message = keyof typeof copy;
const label = (key: Message) => translateLabel(copy[key]);

const boardNames: Readonly<Record<string, readonly [string, string]>> = {
  USMain: ['美国主板', 'US main board'],
  USPink: ['美国粉单市场', 'US pink market'],
  USOption: ['美股期权', 'US options'],
  USOptionS: ['美股特殊期权', 'US special options'],
  HKEquity: ['港股权益证券', 'Hong Kong equity securities'],
  HKPreIPO: ['港股上市前交易', 'Hong Kong pre-IPO'],
  HKWarrant: ['港股权证', 'Hong Kong warrants'],
  SHMainConnect: ['上交所主板（沪股通）', 'Shanghai main board (Stock Connect)'],
  SHMainNonConnect: ['上交所主板', 'Shanghai main board'],
  SHSTAR: ['科创板', 'STAR Market'],
  SZMainConnect: ['深交所主板（深股通）', 'Shenzhen main board (Stock Connect)'],
  SZMainNonConnect: ['深交所主板', 'Shenzhen main board'],
  SZGEMConnect: ['创业板（深股通）', 'ChiNext (Stock Connect)'],
  SZGEMNonConnect: ['创业板', 'ChiNext'],
  SGMain: ['新加坡主板', 'Singapore main board'],
};

export function marketBoardName(board?: string | null) {
  const name = board && boardNames[board];
  return name ? translateLabel(name) : board || undefined;
}

const indexBoards = new Set(['USDJI', 'USNSDQ', 'HKHS', 'CNIX', 'STI', 'SPXIndex', 'VIXIndex', 'USSector', 'HKSector', 'CNSector', 'SGSector']);
const knownIndexes = new Set(['HSI.HK', 'HSTECH.HK', '000001.SH', '000300.SH', '000905.SH', '399001.SZ', '399006.SZ']);

interface SymbolProfileOptions {
  load(symbol: string, request: { refresh: boolean; signal: AbortSignal }): Promise<MarketProfile>;
  openChart?(symbol: string, name?: string): void;
  isWatched?(symbol: string): boolean;
  addToWatchlist?(item: { symbol: string; name: string }): boolean;
  events?: { element: HTMLElement; update(symbol?: string): void };
  news?: { element: HTMLElement; update(symbol?: string): void; canRead(): boolean };
}

interface Target { symbol: string; name?: string }
interface OpenOptions { follow?: boolean; name?: string }
type Cell = string | { value: string; title?: string; direction?: 'rise' | 'fall' } | null | undefined;

function textNode<K extends keyof HTMLElementTagNameMap>(name: K, className = '', content = '') {
  const element = document.createElement(name);
  if (className) element.className = className;
  element.textContent = content;
  return element;
}

function rawNameFor(target: Target, profile?: MarketProfile) {
  const source = profile?.reference;
  return source?.nameCn || source?.nameHk || source?.nameEn || target.name || target.symbol;
}

function isIndex(symbol: string, board?: string | null) {
  return Boolean(board && indexBoards.has(board)) || symbol.startsWith('.') || knownIndexes.has(symbol);
}

function formatFigures(currency?: string | null) {
  const locale = getLocale();
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 });
  const shareCount = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const percent = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const signedPercent = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const number = (value: number | null | undefined, render: (number: number) => Cell): Cell =>
    value != null && Number.isFinite(value) ? render(value) : undefined;
  return {
    amount: (value?: number | null) => number(value, (n) => ({
      value: [compact.format(n), currency].filter(Boolean).join(' '),
      title: `${decimal.format(n)} · ${currency || label('currencyMissing')}`,
    })),
    shares: (value?: number | null, abbreviated = true) => number(value, (n) => ({
      value: `${(abbreviated ? compact : shareCount).format(n)} ${label('shares')}`,
      title: `${shareCount.format(n)} ${label('shares')}`,
    })),
    decimal: (value?: number | null) => number(value, (n) => decimal.format(n)),
    ratio: (value?: number | null) => number(value, (n) => `${decimal.format(n)}×`),
    percent: (value?: number | null, signed = false) => number(value, (n) => ({
      value: `${(signed ? signedPercent : percent).format(n)}%`,
      direction: signed && n ? n > 0 ? 'rise' : 'fall' : undefined,
    })),
  };
}

function block(heading: Message, empty?: Message) {
  const section = textNode('section', 'symbol-profile-block');
  section.append(textNode('h3', '', label(heading)));
  if (empty) section.append(textNode('p', 'symbol-profile-note', label(empty)));
  return section;
}

function facts(rows: ReadonlyArray<readonly [Message, Cell]>) {
  const list = textNode('dl', 'symbol-profile-facts');
  for (const [key, cell] of rows) {
    const row = textNode('div', 'symbol-profile-fact');
    const formatted = cell && typeof cell !== 'string' ? cell : undefined;
    const value = textNode('dd', '', typeof cell === 'string' ? cell : formatted?.value ?? '—');
    if (!cell) value.setAttribute('aria-label', label('missing'));
    if (formatted?.title) value.title = formatted.title;
    if (formatted?.direction) value.dataset.direction = formatted.direction;
    row.append(textNode('dt', '', label(key)), value);
    list.append(row);
  }
  return list;
}

export function createSymbolProfileView(options: SymbolProfileOptions) {
  const panel = textNode('section', 'symbol-profile-panel');
  panel.id = 'symbol-profile-panel';
  panel.hidden = true;
  panel.dataset.i18nIgnore = '';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'symbol-profile-title');
  panel.innerHTML = `
    <header class="symbol-profile-header">
      <div class="symbol-profile-identity">
        <h2 id="symbol-profile-title"></h2>
        <p class="symbol-profile-meta"></p>
      </div>
      <div class="symbol-profile-header-actions">
        <button type="button" class="button subtle" data-action="refresh"></button>
        <button type="button" class="button subtle symbol-profile-close" data-action="close">×</button>
      </div>
    </header>
    <div class="symbol-profile-scroll">
      <p class="symbol-profile-status" role="status" hidden></p>
      <div class="symbol-profile-body"></div>
    </div>
    <footer class="symbol-profile-footer" hidden>
      <div class="symbol-profile-source"></div>
      <div class="symbol-profile-actions">
        <button type="button" class="button subtle" data-action="add"></button>
        <button type="button" class="button primary" data-action="open-chart"></button>
      </div>
    </footer>`;
  document.body.append(panel);

  const find = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const title = find('h2');
  const meta = find('.symbol-profile-meta');
  const refresh = find<HTMLButtonElement>('[data-action="refresh"]');
  const closeButton = find<HTMLButtonElement>('[data-action="close"]');
  const scroll = find('.symbol-profile-scroll');
  const status = find('.symbol-profile-status');
  const body = find('.symbol-profile-body');
  const footer = find('footer');
  const source = find('.symbol-profile-source');
  const add = find<HTMLButtonElement>('[data-action="add"]');
  const openChart = find<HTMLButtonElement>('[data-action="open-chart"]');
  if (options.events) scroll.append(options.events.element);
  if (options.news) scroll.append(options.news.element);

  let target: Target | undefined;
  let profile: MarketProfile | undefined;
  let request: AbortController | undefined;
  let linked = false;
  let failed = false;
  let addFailed = false;
  let opener: HTMLElement | undefined;

  function renderData(data: MarketProfile) {
    const { reference, metrics } = data;
    const board = reference?.board;
    const boardLabel = marketBoardName(board);
    const index = isIndex(data.symbol, board);
    const format = formatFigures(reference?.currency);
    const valuations: ReadonlyArray<readonly [Message, Cell]> = metrics ? [
      ...(!index ? [
        ['marketCap', format.amount(metrics.marketCap)],
        ['pe', format.ratio(metrics.peTtm)],
        ['pb', format.ratio(metrics.priceToBook)],
        ['yield', format.percent(metrics.dividendYieldPercent)],
        ['eps', format.decimal(reference?.epsTtm)],
        ['bps', format.decimal(reference?.bookValuePerShare)],
      ] as const : []),
      ['ytd', format.percent(metrics.ytdChangePercent, true)],
    ] : [];
    const valuation = valuations.some(([, value]) => Boolean(value)) ? facts(valuations) : undefined;
    const valuationGroup = block('metrics', !valuation
      ? data.metricsStatus === 'error' ? 'metricsError'
        : index ? 'indexNote' : 'missingMetrics'
      : undefined);
    if (valuation) {
      valuationGroup.append(valuation);
    } else if (!index && reference && (reference.epsTtm != null || reference.bookValuePerShare != null)) {
      valuationGroup.append(facts([['eps', format.decimal(reference.epsTtm)], ['bps', format.decimal(reference.bookValuePerShare)]]));
    }
    if (index && (valuation || data.metricsStatus === 'error')) {
      valuationGroup.append(textNode('p', 'symbol-profile-note', label('indexNote')));
    }
    const information = block('reference', !reference
      ? data.referenceStatus === 'error' ? 'referenceError' : 'missingReference'
      : undefined);
    if (reference) {
      information.append(facts([
        ['exchange', reference.exchange],
        ['currency', reference.currency],
        ['board', boardLabel || (index ? label('index') : undefined)],
        ...(!index ? [
          ['lotSize', format.shares(reference.lotSize, false)],
          ['totalShares', format.shares(reference.totalShares)],
          ['circulatingShares', format.shares(reference.circulatingShares)],
          ...(reference.hkShares != null ? [['hkShares', format.shares(reference.hkShares)] as const] : []),
        ] as const : []),
      ]));
    }
    return [valuationGroup, information];
  }

  function render() {
    const content = target;
    const selectedName = content && symbolDisplayName(content.symbol, rawNameFor(content, profile), profile?.reference?.nameEn);
    const reference = profile?.reference;
    const index = content && isIndex(content.symbol, reference?.board);
    title.textContent = selectedName ?? label('title');
    meta.textContent = [content?.symbol === selectedName ? '' : content?.symbol, reference?.exchange, reference?.currency,
      index && label('index'), linked && label('linked')].filter(Boolean).join(' · ');
    refresh.textContent = label('refresh');
    refresh.setAttribute('aria-disabled', String(!content || Boolean(request)));
    closeButton.setAttribute('aria-label', label('close'));
    closeButton.title = label('close');
    openChart.hidden = !options.openChart;
    openChart.textContent = label('openChart');
    add.hidden = !options.addToWatchlist;
    const watched = Boolean(content && options.isWatched?.(content.symbol));
    add.textContent = label(watched ? 'watched' : 'add');
    add.setAttribute('aria-disabled', String(watched));
    footer.hidden = !content;

    const statusText = !content ? label('noSelection') : request ? label(profile ? 'refreshing' : 'loading')
      : failed ? label(profile ? 'refreshFailed' : 'failed') : addFailed ? label('addFailed') : '';
    if (status.textContent !== statusText) status.textContent = statusText;
    status.hidden = !statusText;
    status.dataset.error = String(failed || addFailed);
    body.setAttribute('aria-busy', String(Boolean(request)));
    body.replaceChildren(...(profile ? renderData(profile) : []));
    source.replaceChildren();
    const stamp = profile && profile.fetchedAt > 0 ? new Date(profile.fetchedAt) : undefined;
    if (stamp && Number.isFinite(stamp.getTime())) {
      const time = textNode('time', '', new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(stamp));
      time.dateTime = stamp.toISOString();
      source.append(`${label('snapshot')} `, time);
    } else if (profile) source.append(label('source'));
  }

  async function load(refreshData = false) {
    const selection = target;
    if (!selection) return;
    request?.abort();
    const pending = new AbortController();
    request = pending;
    failed = addFailed = false;
    render();
    try {
      const result = await options.load(selection.symbol, { refresh: refreshData, signal: pending.signal });
      if (pending.signal.aborted || request !== pending || panel.hidden || target?.symbol !== selection.symbol) return;
      if (exactSymbol(result.symbol) !== selection.symbol) throw new Error('Symbol profile does not match the request');
      if (profile && result.referenceStatus === 'error' && result.metricsStatus === 'error') failed = true;
      else profile = result;
      if (result.reference?.nameEn) rememberProviderSymbolNames([{ symbol: result.symbol, nameEn: result.reference.nameEn }]);
      if (profile && isIndex(selection.symbol, profile.reference?.board)) options.events?.update(undefined);
    } catch {
      if (!pending.signal.aborted && request === pending) failed = true;
    } finally {
      if (request === pending) {
        request = undefined;
        render();
      }
    }
  }

  function show(next: Target | undefined) {
    if (target?.symbol === next?.symbol) {
      target = next;
      render();
      return;
    }
    request?.abort();
    request = undefined;
    profile = undefined;
    failed = addFailed = false;
    target = next;
    options.events?.update(next && !isIndex(next.symbol) ? next.symbol : undefined);
    refreshNews();
    scroll.scrollTop = 0;
    if (next) void load();
    else render();
  }

  function close() {
    if (panel.hidden) return;
    const restore = panel.contains(document.activeElement);
    panel.hidden = true;
    request?.abort();
    request = undefined;
    target = profile = undefined;
    options.events?.update(undefined);
    refreshNews();
    body.replaceChildren();
    if (restore && opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
    opener = undefined;
  }

  function refreshNews() {
    options.news?.update(!panel.hidden && target && options.news.canRead() ? target.symbol : undefined);
  }

  refresh.onclick = () => { if (!request) void load(true); };
  closeButton.onclick = close;
  add.onclick = () => {
    if (!target || options.isWatched?.(target.symbol)) return;
    addFailed = !options.addToWatchlist?.({ symbol: target.symbol, name: rawNameFor(target, profile) });
    render();
  };
  openChart.onclick = () => {
    if (target) options.openChart?.(target.symbol, rawNameFor(target, profile));
  };
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  onLocaleChange(() => { if (!panel.hidden) render(); });
  render();

  return {
    open(symbol: string, from?: HTMLElement, config: OpenOptions = {}) {
      const normalized = exactSymbol(symbol);
      if (!normalized) return false;
      const active = document.activeElement;
      if (panel.hidden || !panel.contains(active)) opener = from ?? (active instanceof HTMLElement ? active : undefined);
      linked = config.follow ?? false;
      panel.hidden = false;
      show({ symbol: normalized, name: config.name });
      closeButton.focus({ preventScroll: true });
      return true;
    },
    follow(symbol?: string, name?: string) {
      if (panel.hidden || !linked) return;
      const normalized = symbol && exactSymbol(symbol);
      if (normalized === target?.symbol && name === target?.name) return;
      show(normalized ? { symbol: normalized, name } : undefined);
    },
    refreshNews,
    close,
  };
}
