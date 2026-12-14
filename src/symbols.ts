import { compileDirectory, listingBundle } from './listing-directory';
import { workspaceStorage } from './workspace-storage';
import { marketSelection } from './market-feed';
import { isSymbolAssetKind, listedExchange, type ListedExchange, type SymbolAssetKind } from './symbol-search-facets';
import { isWatchlistQuoteColumn, type WatchlistQuoteColumn } from './watchlist-columns';

export { listedExchange } from './symbol-search-facets';

export interface SymbolItem {
  symbol: string;
  name: string;
  aliases?: readonly string[];
  exchange?: string;
  board?: string;
  assetKind?: SymbolAssetKind;
}

export type SymbolMarket = 'all' | 'US' | 'HK' | 'CN' | 'SG';

const watchlistKey = 'local-indicator-workbench.watchlist.v1';
export const watchlistsKey = 'local-indicator-workbench.watchlists.v2';
const recentSymbolsKey = 'local-indicator-workbench.recent-symbols.v1';
const recentSymbolsLimit = 36;

const exchangeSuffixes = {
  NASDAQ: 'US', NYSE: 'US', AMEX: 'US', NYSEARCA: 'US', BATS: 'US',
  HKEX: 'HK', SSE: 'SH', SZSE: 'SZ', SGX: 'SG', TSE: 'JP', KRX: 'KR',
} as const;
type SearchMarket = Exclude<SymbolMarket, 'all'> | 'JP' | 'KR';
interface SymbolSearchQuery {
  term: string;
  market?: SearchMarket;
  exact?: string;
  exchange?: ListedExchange;
  issue?: 'exchange' | 'ticker';
}

export type WatchlistSortKey = 'symbol' | WatchlistQuoteColumn;
export interface WatchlistSort { key: WatchlistSortKey; descending: boolean }
export interface WatchlistItem extends SymbolItem { sectionId?: string }
export interface WatchlistSection { id: string; name: string; collapsed: boolean }
export interface WatchlistGroup {
  id: string;
  name: string;
  items: WatchlistItem[];
  sections?: WatchlistSection[];
  sort?: WatchlistSort;
}
export interface Watchlists {
  activeId: string;
  groups: WatchlistGroup[];
}

export const defaultWatchlist: readonly SymbolItem[] = [
  { symbol: 'HSI.HK', assetKind: 'index', name: '恒生指数', aliases: ['恒指', 'Hang Seng Index'] },
  { symbol: 'HSTECH.HK', assetKind: 'index', name: '恒生科技指数', aliases: ['恒科', 'Hang Seng TECH Index'] },
  { symbol: '.SPX.US', assetKind: 'index', name: '标普 500', aliases: ['标普', 'S&P 500', 'SPX'] },
  { symbol: '.DJI.US', assetKind: 'index', name: '道琼斯工业平均指数', aliases: ['道指', '道琼斯', 'Dow Jones', 'DJI'] },
  { symbol: '.IXIC.US', assetKind: 'index', name: '纳斯达克综合指数', aliases: ['纳指', '纳综', 'Nasdaq Composite', 'IXIC'] },
  { symbol: '000001.SH', assetKind: 'index', name: '上证综指', aliases: ['上证指数', '上证', 'Shanghai Composite'] },
  { symbol: '399001.SZ', assetKind: 'index', name: '深证成指', aliases: ['深证指数', 'Shenzhen Component'] },
  { symbol: '000300.SH', assetKind: 'index', name: '沪深 300', aliases: ['CSI 300', 'HS300'] },
  { symbol: '399006.SZ', assetKind: 'index', name: '创业板指', aliases: ['创业板', 'ChiNext Index'] },
  { symbol: '9988.HK', assetKind: 'stock', name: '阿里巴巴', aliases: ['阿里', 'Alibaba', 'BABA'] },
  { symbol: '700.HK', assetKind: 'stock', name: '腾讯控股', aliases: ['腾讯', '騰訊', 'Tencent'] },
  { symbol: 'NVDA.US', assetKind: 'stock', name: '英伟达', aliases: ['辉达', 'NVIDIA'] },
  { symbol: 'GOOGL.US', assetKind: 'stock', name: 'Alphabet A 类', aliases: ['谷歌', 'Google', 'Alphabet Class A'] },
  { symbol: 'AAPL.US', assetKind: 'stock', name: '苹果', exchange: 'NASDAQ', aliases: ['蘋果', 'Apple', '苹果公司'] },
  { symbol: 'META.US', assetKind: 'stock', name: 'Meta Platforms', aliases: ['脸书', 'Facebook'] },
  { symbol: 'YINN.US', assetKind: 'fund', name: '富时中国三倍做多 ETF', aliases: ['富时中国 50', 'Direxion Daily FTSE China Bull 3X',
    '三倍中国做多', '三倍做多中国', '中国三倍做多', '做多中国三倍', '三倍做多富时中国', '三倍富时中国做多'] },
];

export const symbolCatalog: readonly SymbolItem[] = [
  ...defaultWatchlist,
  ...['NIO.US','9866.HK','NIO.SG'].map(symbol=>({symbol, name:'蔚来', aliases:['蔚來','NIO Inc.'], assetKind:'stock' as const})),
  { symbol: 'YANG.US', assetKind: 'fund', name: '富时中国三倍做空 ETF', aliases: ['富时中国 50', 'Direxion Daily FTSE China Bear 3X',
    '三倍中国做空', '三倍做空中国', '中国三倍做空', '做空中国三倍', '三倍做空富时中国', '三倍富时中国做空'] },
  { symbol: 'MSFT.US', assetKind: 'stock', name: '微软', aliases: ['微軟', 'Microsoft'] },
  { symbol: 'TSLA.US', assetKind: 'stock', name: '特斯拉', aliases: ['Tesla'] },
  { symbol: 'AMZN.US', assetKind: 'stock', name: '亚马逊', aliases: ['Amazon'] },
  { symbol: 'GOOG.US', assetKind: 'stock', name: 'Alphabet C 类', aliases: ['谷歌', 'Google', 'Alphabet Class C'] },
  { symbol: 'BABA.US', assetKind: 'stock', name: '阿里巴巴', aliases: ['阿里', 'Alibaba'] },
  { symbol: 'AMD.US', assetKind: 'stock', name: '超威半导体', aliases: ['超微半导体', 'Advanced Micro Devices'] },
  { symbol: 'NFLX.US', assetKind: 'stock', name: '奈飞', aliases: ['网飞', 'Netflix'] },
  { symbol: 'SPY.US', assetKind: 'fund', name: '标普 500 ETF', aliases: ['SPDR S&P 500', 'SPDR'] },
  { symbol: 'QQQ.US', assetKind: 'fund', name: '纳斯达克 100 ETF', exchange: 'NASDAQ', aliases: ['纳指 ETF', 'Invesco QQQ', 'Nasdaq 100 ETF'] },
  { symbol: '3690.HK', assetKind: 'stock', name: '美团', aliases: ['美團', 'Meituan'] },
  { symbol: '1810.HK', assetKind: 'stock', name: '小米集团', aliases: ['小米', 'Xiaomi'] },
  { symbol: 'JD.US', assetKind: 'stock', name: '京东集团', aliases: ['京东', 'JD.com'] },
  { symbol: '9618.HK', assetKind: 'stock', name: '京东集团', aliases: ['京东', 'JD.com'] },
  { symbol: '1211.HK', assetKind: 'stock', name: '比亚迪股份', aliases: ['比亚迪', 'BYD'] },
  { symbol: '388.HK', assetKind: 'stock', name: '香港交易所', aliases: ['港交所', 'HKEX'] },
  { symbol: '000905.SH', assetKind: 'index', name: '中证 500', aliases: ['CSI 500'] },
  { symbol: '000001.SZ', assetKind: 'stock', name: '平安银行', aliases: ['Ping An Bank'] },
  { symbol: '002594.SZ', assetKind: 'stock', name: '比亚迪', aliases: ['BYD'] },
  { symbol: '600519.SH', assetKind: 'stock', name: '贵州茅台', aliases: ['茅台', 'Kweichow Moutai'] },
  { symbol: '300750.SZ', assetKind: 'stock', name: '宁德时代', aliases: ['CATL'] },
  { symbol: '510300.SH', assetKind: 'fund', name: '华泰柏瑞沪深 300 ETF', aliases: ['沪深300ETF', 'CSI 300 ETF'] },
  { symbol: '159915.SZ', assetKind: 'fund', name: '易方达创业板 ETF', aliases: ['创业板ETF', 'ChiNext ETF'] },
];

export function exactSymbol(input: string): string | undefined {
  const text = input.normalize('NFKC').trim().toUpperCase();
  if (!text.includes('.')) return undefined;
  try {
    return marketSelection(text, '1D').symbol;
  } catch {
    return undefined;
  }
}

export function symbolMarket(symbol: string): SymbolMarket {
  const region = symbol.slice(-3).toUpperCase();
  if (region === '.SH' || region === '.SZ') return 'CN';
  if (region === '.US' || region === '.HK' || region === '.SG') return region.slice(1) as SymbolMarket;
  return 'all';
}

function directoryCode(input: string) {
  if (/^\d[A-Z0-9]{3}\.JP$/.test(input)) return 'JP';
  if (/^\d{6}\.KR$/.test(input)) return 'KR';
}

export function resolveSymbolQuery(input: string): SymbolSearchQuery {
  const term = input.normalize('NFKC').trim();
  const uppercase = term.toUpperCase();
  const qualified = /^([A-Z0-9_]+)\s*:\s*(.*)$/.exec(uppercase);
  if (qualified) {
    const [, exchange, code] = qualified;
    if (!Object.hasOwn(exchangeSuffixes, exchange)) return { term, issue: 'exchange' };
    const suffix = exchangeSuffixes[exchange as keyof typeof exchangeSuffixes];
    const typedSuffix = /\.(US|HK|SH|SZ|SG|JP|KR)$/.exec(code)?.[1];
    if (!code || (typedSuffix && typedSuffix !== suffix)) return { term, issue: 'ticker' };
    const candidate = typedSuffix ? code : `${code}.${suffix}`;
    const directory = directoryCode(candidate);
    if (directory) return { term: candidate, market: directory };
    const exact = exactSymbol(candidate);
    if (!exact) return { term, issue: 'ticker' };
    return { term: exact, market: symbolMarket(exact) as SearchMarket, exact, exchange: listedExchange(exchange) };
  }
  const directory = directoryCode(uppercase);
  if (directory) return { term: uppercase, market: directory };
  const exact = exactSymbol(term);
  return exact ? { term: exact, market: symbolMarket(exact) as SearchMarket, exact } : { term };
}

const knownSymbols = new Map(symbolCatalog.map((item) => [item.symbol, item]));

export const listingDirectory = compileDirectory(listingBundle,symbolCatalog);
export function relatedListings(symbol:string, market:SymbolMarket):SymbolItem[] {
  return market==='all' ? [] : listingDirectory.peers(symbol,market).flatMap(code=>knownSymbols.get(code) ?? []);
}

export function mergeSymbols(...groups: ReadonlyArray<readonly SymbolItem[]>): SymbolItem[] {
  const bySymbol = new Map<string, SymbolItem>();
  for (const group of groups) {
    for (const item of group) {
      const symbol = exactSymbol(item.symbol);
      if (!symbol) continue;
      const previous = bySymbol.get(symbol);
      const name = previous?.name && previous.name !== symbol ? previous.name : item.name || symbol;
      const aliases = new Set([...(previous?.aliases ?? []), ...(item.aliases ?? []), item.name]);
      aliases.delete('');
      aliases.delete(name);
      const exchange = item.exchange ?? previous?.exchange;
      const board = item.board ?? previous?.board;
      const assetKind = item.assetKind ?? previous?.assetKind;
      const result: SymbolItem = { symbol, name, ...(aliases.size ? { aliases: [...aliases] } : {}),
        ...(exchange ? { exchange } : {}), ...(board ? { board } : {}), ...(assetKind ? { assetKind } : {}) };
      bySymbol.set(symbol, result);
    }
  }
  return [...bySymbol.values()];
}

function searchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/3倍/g, '三倍');
}

function normalizedSearchTerm(value: string) {
  return searchText(exactSymbol(value) ?? value);
}

function matchRank(item: SymbolItem, term: string): number {
  const fullCode = searchText(item.symbol);
  const code = fullCode.slice(0, -3);
  const ticker = term.startsWith('.') ? code : code.replace(/^\./, '');
  const tickerTerm = fullCode.endsWith('.hk') && /^\d{1,5}$/.test(term) ? term.replace(/^0+(?=\d)/, '') : term;
  const names = [item.name, ...(item.aliases ?? [])].map(searchText);
  if (fullCode === term) return 0;
  if (ticker === tickerTerm) return 1;
  if (names.includes(term)) return 2;
  if (fullCode.startsWith(term) || ticker.startsWith(tickerTerm)) return 3;
  if (names.some((name) => name.startsWith(term))) return 4;
  if (ticker.includes(term)) return 5;
  if (names.some((name) => name.includes(term))) return 6;
  return Infinity;
}

export function symbolSearchExactMatch(item: SymbolItem, query: string): 'ticker' | 'name' | undefined {
  const term = normalizedSearchTerm(query);
  if (!term) return;
  const rank = matchRank(item, term);
  if (rank === 0 || rank === 1) return 'ticker';
  if (rank === 2) return 'name';
}

export function searchSymbols(
  query: string,
  market: SymbolMarket = 'all',
  additional: readonly SymbolItem[] = [],
): SymbolItem[] {
  const term = normalizedSearchTerm(query);
  const marketItems = mergeSymbols(symbolCatalog, additional).filter(
    (item) => market === 'all' || symbolMarket(item.symbol) === market,
  );
  if (!term) return marketItems;
  return marketItems
    .map((item) => ({ item, rank: matchRank(item, term) }))
    .filter(({ rank }) => Number.isFinite(rank))
    .sort((first, second) => first.rank - second.rank)
    .map(({ item }) => item);
}

export function rankSymbolResults(query: string, items: SymbolItem[]): SymbolItem[] {
  const term = normalizedSearchTerm(query);
  return items
    .map((item) => ({ item, rank: Math.min(7, matchRank(item, term)) }))
    .sort((first, second) => first.rank - second.rank)
    .map(({ item }) => item);
}

function storedSymbol(value: unknown): SymbolItem | undefined {
  const entry = typeof value === 'string' ? { symbol: value } : value;
  if (!entry || typeof entry !== 'object' || !('symbol' in entry) || typeof entry.symbol !== 'string') return;
  const symbol = exactSymbol(entry.symbol);
  if (!symbol) return;
  const name = 'name' in entry && typeof entry.name === 'string' ? entry.name.trim().slice(0, 120) : '';
  const aliases = 'aliases' in entry && Array.isArray(entry.aliases)
    ? entry.aliases.filter((alias): alias is string => typeof alias === 'string').slice(0, 12)
    : [];
  const exchange = 'exchange' in entry ? storedSymbolMetadata(entry.exchange) : undefined;
  const board = 'board' in entry ? storedSymbolMetadata(entry.board) : undefined;
  const known = knownSymbols.get(symbol);
  const assetKind = 'assetKind' in entry && isSymbolAssetKind(entry.assetKind) ? entry.assetKind : known?.assetKind;
  return { symbol, name: name || known?.name || symbol, aliases, exchange, board, assetKind };
}

function storedSymbolMetadata(value: unknown) {
  return typeof value === 'string' && !/\p{Cc}/u.test(value) ? value.trim().slice(0, 60) || undefined : undefined;
}

function storedItems(values: unknown[]): SymbolItem[] {
  return mergeSymbols(values.map(storedSymbol).filter((item): item is SymbolItem => item !== undefined));
}

export function readRecentSymbols(): SymbolItem[] {
  try {
    const saved: unknown = JSON.parse(workspaceStorage.getItem(recentSymbolsKey) ?? 'null');
    if (Array.isArray(saved)) return storedItems(saved.slice(0, recentSymbolsLimit)).filter(({ symbol }) => symbolMarket(symbol) !== 'SG');
  } catch { /* History starts empty if storage is unavailable. */ }
  return [];
}

export function saveRecentSymbols(items: readonly SymbolItem[]): SymbolItem[] {
  const history = items.slice(0, recentSymbolsLimit);
  try { workspaceStorage.setItem(recentSymbolsKey, JSON.stringify(history)); }
  catch { /* The current session can still use the history. */ }
  return history;
}

export function readWatchlist(): SymbolItem[] {
  try {
    const saved: unknown = JSON.parse(workspaceStorage.getItem(watchlistKey) ?? 'null');
    if (Array.isArray(saved)) {
      const items = storedItems(saved);
      if (items.length || saved.length === 0) return items;
    }
  } catch { /* Invalid or unavailable storage can fall back to the initial list. */ }
  return mergeSymbols(defaultWatchlist);
}

export function saveWatchlist(items: readonly SymbolItem[]): void {
  try { workspaceStorage.setItem(watchlistKey, JSON.stringify(mergeSymbols(items))); }
  catch { /* The current session can still use the watchlist. */ }
}

function storedGroup(value: unknown): WatchlistGroup | undefined {
  if (!value || typeof value !== 'object') return;
  if (!('id' in value) || typeof value.id !== 'string' || !value.id.trim()) return;
  if (!('name' in value) || typeof value.name !== 'string' || !value.name.trim()) return;
  if (!('items' in value) || !Array.isArray(value.items)) return;
  const sections = new Map<string, WatchlistSection>();
  if ('sections' in value && Array.isArray(value.sections)) {
    for (const entry of value.sections as unknown[]) {
      if (!entry || typeof entry !== 'object' || !('id' in entry) || typeof entry.id !== 'string'
        || !entry.id.trim() || !('name' in entry) || typeof entry.name !== 'string' || !entry.name.trim()) continue;
      const id = entry.id.trim();
      if (!sections.has(id)) sections.set(id, {
        id, name: entry.name.trim().slice(0, 40), collapsed: 'collapsed' in entry && entry.collapsed === true,
      });
    }
  }
  const placements = new Map<string, string>();
  for (const entry of value.items as unknown[]) {
    if (!entry || typeof entry !== 'object' || !('symbol' in entry) || typeof entry.symbol !== 'string'
      || !('sectionId' in entry) || typeof entry.sectionId !== 'string' || !sections.has(entry.sectionId)) continue;
    const symbol = exactSymbol(entry.symbol);
    if (symbol && !placements.has(symbol)) placements.set(symbol, entry.sectionId);
  }
  const items = storedItems(value.items).map((item) => ({ ...item, sectionId: placements.get(item.symbol) }));
  const group: WatchlistGroup = {
    id: value.id.trim(), name: value.name.trim().slice(0, 40), items,
  };
  if (sections.size) group.sections = [...sections.values()];
  const sort = 'sort' in value ? value.sort : undefined;
  if (sort && typeof sort === 'object' && 'key' in sort && 'descending' in sort
    && (sort.key === 'symbol' || isWatchlistQuoteColumn(sort.key))
    && typeof sort.descending === 'boolean') {
    group.sort = { key: sort.key, descending: sort.descending };
  }
  return group;
}

export function readWatchlists(): Watchlists {
  try {
    const saved: unknown = JSON.parse(workspaceStorage.getItem(watchlistsKey) ?? 'null');
    if (saved && typeof saved === 'object' && 'groups' in saved && Array.isArray(saved.groups)) {
      const groups = new Map<string, WatchlistGroup>();
      for (const entry of saved.groups) {
        const group = storedGroup(entry);
        if (group && !groups.has(group.id)) groups.set(group.id, group);
      }
      const first = groups.keys().next().value;
      if (first) {
        const activeId = 'activeId' in saved && typeof saved.activeId === 'string' && groups.has(saved.activeId)
          ? saved.activeId : first;
        return { activeId, groups: [...groups.values()] };
      }
    }
  } catch { /* The first group can be recovered from the previous watchlist. */ }
  return { activeId: 'default', groups: [{ id: 'default', name: '我的自选', items: readWatchlist() }] };
}

export function saveWatchlists(state: Watchlists): void {
  try { workspaceStorage.setItem(watchlistsKey, JSON.stringify(state)); }
  catch { /* Group changes remain available in the current session. */ }
}
