import { translateLabel, type Locale } from './i18n';
import type { BrowseMarket } from './symbol-candidates';

export const symbolAssetKinds = ['stock', 'fund', 'index', 'other'] as const;
export type SymbolAssetKind = typeof symbolAssetKinds[number];

export interface SymbolSearchFacets {
  kind: SymbolAssetKind | 'all';
  exchange: string;
}

export interface SymbolVenueOption {
  value: string;
  label: string;
}

type ClassifiedSymbol = ({ symbol: string } | { code: string }) & {
  assetKind?: SymbolAssetKind;
  board?: string;
  exchange?: string;
};


const labels: Record<SymbolAssetKind, readonly [string, string]> = {
  stock: ['股票', 'Stocks'], fund: ['ETF / 基金', 'ETFs / Funds'],
  index: ['指数', 'Indices'], other: ['其他', 'Other'],
};

const boardKinds: Readonly<Record<string, SymbolAssetKind>> = {
  USDJI: 'index', USNSDQ: 'index', SPXIndex: 'index', VIXIndex: 'index', HKHS: 'index', CNIX: 'index', STI: 'index',
  USOption: 'other', USOptionS: 'other', HKWarrant: 'other', HKPreIPO: 'other',
};

const exchangeCodes = {
  NASDAQ: ['NASDAQ', 'NASD', 'XNAS', 'NASDAQGS', 'NASDAQGM', 'NASDAQCM', 'NASDAQSTOCKMARKET', '纳斯达克', '納斯達克'],
  NYSE: ['NYSE', 'XNYS', 'NEWYORKSTOCKEXCHANGE', '纽约证券交易所', '紐約證券交易所'],
  AMEX: ['AMEX', 'XASE', 'NYSEAMERICAN', 'NYSEMKT'],
  NYSEARCA: ['NYSEARCA', 'ARCA', 'ARCX'],
  BATS: ['BATS', 'BZX', 'CBOEBZX'],
} as const;

export type ListedExchange = keyof typeof exchangeCodes;
const usExchanges = new Map<string, ListedExchange>(Object.entries(exchangeCodes)
  .flatMap(([exchange, codes]) => codes.map((code) => [code, exchange as ListedExchange])));

const otherExchanges = {
  HKEX: ['HKEX', 'SEHK', 'XHKG', 'HONGKONGSTOCKEXCHANGE', '港交所', '香港交易所'],
  SSE: ['SSE', 'XSHG', 'SHANGHAISTOCKEXCHANGE', '上交所', '上海证券交易所'],
  SZSE: ['SZSE', 'XSHE', 'SHENZHENSTOCKEXCHANGE', '深交所', '深圳证券交易所'],
  SGX: ['SGX', 'XSES', 'SINGAPOREEXCHANGE', '新交所', '新加坡交易所'],
  TSE: ['TSE', 'XTKS', 'TOKYOSTOCKEXCHANGE'],
  KRX: ['KRX', 'XKRX', 'KOREAEXCHANGE'],
} as const;
const exchangeAliases = new Map<string, string>(Object.entries(otherExchanges)
  .flatMap(([exchange, codes]) => codes.map((code) => [code, exchange])));

const suffixVenues: Readonly<Record<string, string>> = { HK: 'HKEX', SH: 'SSE', SZ: 'SZSE', SG: 'SGX', JP: 'TSE', KR: 'KRX' };
const marketVenues: Readonly<Record<Exclude<BrowseMarket, 'all'>, readonly string[]>> = {
  US: Object.keys(exchangeCodes), HK: ['HKEX'], CN: ['SSE', 'SZSE'], SG: ['SGX'], JP: ['TSE'], KR: ['KRX'],
};
const venueLabels: Readonly<Record<string, readonly [string, string]>> = {
  AMEX: ['NYSE American', 'NYSE American'], NYSEARCA: ['NYSE Arca', 'NYSE Arca'], BATS: ['Cboe BZX', 'Cboe BZX'],
  HKEX: ['港交所', 'Hong Kong (HKEX)'], SSE: ['上交所', 'Shanghai (SSE)'], SZSE: ['深交所', 'Shenzhen (SZSE)'],
  SGX: ['新交所', 'Singapore (SGX)'], TSE: ['东京证券交易所', 'Tokyo (TSE)'], KRX: ['韩国交易所', 'Korea (KRX)'],
};
const unknownVenue = new Set(['', 'NA', 'NONE', 'UNKNOWN', '未知', 'US', 'HK', 'SH', 'SZ', 'CN', 'SG', 'JP', 'KR']);

export function isSymbolAssetKind(value: unknown): value is SymbolAssetKind {
  return symbolAssetKinds.some((kind) => kind === value);
}

export function symbolAssetKind(item: ClassifiedSymbol): SymbolAssetKind | undefined {
  // USMain and HKEquity identify listing boards, which also contain funds.
  const verified = item.board && Object.hasOwn(boardKinds, item.board) ? boardKinds[item.board] : undefined;
  return verified ?? (isSymbolAssetKind(item.assetKind) ? item.assetKind : undefined);
}

export function symbolAssetLabel(kind: SymbolAssetKind, locale: Locale = 'zh-CN') {
  return translateLabel(labels[kind], locale);
}

function exchangeToken(value: string) {
  return value.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

export function listedExchange(value?: string): ListedExchange | undefined {
  return value ? usExchanges.get(exchangeToken(value)) : undefined;
}

export function symbolVenue(item: ClassifiedSymbol, market?: BrowseMarket) {
  const raw = item.exchange?.normalize('NFKC').trim();
  if (raw && raw.length <= 60 && !/\p{Cc}/u.test(raw)) {
    const token = exchangeToken(raw);
    const known = usExchanges.get(token) ?? exchangeAliases.get(token);
    if (known) return known;
    if (!unknownVenue.has(token)) return raw.toUpperCase().replace(/\s+/g, ' ');
  }
  const code = 'symbol' in item ? item.symbol : item.code;
  const suffix = /\.(US|HK|SH|SZ|SG|JP|KR)$/i.exec(code)?.[1].toUpperCase();
  if (suffix) return Object.hasOwn(suffixVenues, suffix) ? suffixVenues[suffix] : undefined;
  return market && Object.hasOwn(suffixVenues, market) ? suffixVenues[market] : undefined;
}

export function symbolVenueLabel(venue: string, locale: Locale = 'zh-CN') {
  return Object.hasOwn(venueLabels, venue) ? translateLabel(venueLabels[venue], locale) : venue;
}

export function symbolVenueOptions(market: BrowseMarket, items: readonly ClassifiedSymbol[] = [], locale: Locale = 'zh-CN'): SymbolVenueOption[] {
  const venues = new Set<string>(market === 'all' ? Object.values(marketVenues).flat() : marketVenues[market]);
  for (const item of items) {
    const venue = symbolVenue(item, market);
    if (venue) venues.add(venue);
  }
  return [...venues].map((value) => ({ value, label: symbolVenueLabel(value, locale) }));
}

export function matchesSymbolSearchFacets(item: ClassifiedSymbol, { kind, exchange }: SymbolSearchFacets, market?: BrowseMarket) {
  return (kind === 'all' || symbolAssetKind(item) === kind) && (!exchange || symbolVenue(item, market) === exchange);
}
