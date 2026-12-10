import { workspaceStorage } from './workspace-storage';
import { getLocale, translateLabel } from './i18n';
import { watchlistFlagColors, type WatchlistFlag } from './watchlist-flags';

type Copy = readonly [string, string];

interface FieldDefinition {
  label: Copy;
  unit?: string;
  signals?: readonly { value: string; label: Copy }[];
}

export const screenerMarkets = {
  US: { label: ['美股', 'US'], currency: 'USD' },
  HK: { label: ['港股', 'Hong Kong'], currency: 'HKD' },
  CN: { label: ['A 股', 'China A-shares'], currency: 'CNY' },
} as const;

const numericFields = {
  prevclose: { label: ['价格', 'Price'], unit: 'currency' },
  prevchg: { label: ['涨跌幅', 'Change'], unit: '%' },
  marketcap: { label: ['市值', 'Market cap'], unit: '100M' },
  balance: { label: ['成交额', 'Turnover'], unit: '10K' },
  pettm: { label: ['市盈率 (TTM)', 'P/E (TTM)'] },
  pbmrq: { label: ['市净率 (MRQ)', 'P/B (MRQ)'] },
  roe: { label: ['净资产收益率 (TTM)', 'ROE (TTM)'], unit: '%' },
  divyld: { label: ['股息率 (TTM)', 'Dividend yield (TTM)'], unit: '%' },
  turnover_rate: { label: ['换手率', 'Turnover rate'], unit: '%' },
} as const satisfies Record<string, FieldDefinition>;

const signalFields = {
  rsi_day: { label: ['RSI 日线', 'RSI daily'], signals: [
    { value: 'goldenfork', label: ['低位金叉', 'Low-range bullish crossover'] },
    { value: 'deadcross', label: ['高位死叉', 'High-range bearish crossover'] },
  ] },
  macd_day: { label: ['MACD 日线', 'MACD daily'], signals: [
    { value: 'goldenfork', label: ['零轴上金叉', 'Bullish crossover above zero'] },
    { value: 'deadcross', label: ['零轴下死叉', 'Bearish crossover below zero'] },
  ] },
} as const satisfies Record<string, FieldDefinition>;

export type ScreenerMarket = keyof typeof screenerMarkets;
export type ScreenerNumericKey = keyof typeof numericFields;
export type ScreenerKey = ScreenerNumericKey | keyof typeof signalFields;

export const screenerFields: Record<ScreenerKey, FieldDefinition> = { ...numericFields, ...signalFields };
export const screenerColumns: readonly ScreenerNumericKey[] = ['prevclose', 'prevchg', 'marketcap', 'balance', 'pettm', 'divyld'];

export interface ScreenerFilter {
  key: ScreenerKey;
  min?: number;
  max?: number;
  signal?: string;
}

export interface ScreenerRequest {
  market: ScreenerMarket;
  filters: ScreenerFilter[];
  sort: { key: ScreenerNumericKey; direction: 'asc' | 'desc' };
  page: number;
}

export type ScreenerScope = 'market' | 'flagged' | `flag:${WatchlistFlag}` | `watchlist:${string}`;

export interface ScreenerScopeOption {
  id: Exclude<ScreenerScope, 'market'>;
  name: string;
  symbols: string[];
}

export interface ScreenerSearchRequest extends ScreenerRequest {
  symbols?: string[];
}

export interface ScreenerPage {
  total: number;
  rows: { symbol: string; name: string; values: Record<string, string | null> }[];
  pageSize: number;
  sortScope: 'global' | 'page' | 'complete';
  currency?: string;
  units?: Record<string, string>;
}

export interface ScreenerProfile {
  id: string;
  name: string;
  request: ScreenerRequest;
  scope?: ScreenerScope;
}

interface ScreenerPreset {
  id: string;
  label: Copy;
  filters: readonly ScreenerFilter[];
  sort: ScreenerRequest['sort'];
}

export const screenerPresets: readonly ScreenerPreset[] = [
  { id: 'capitalization', label: ['市值 ≥ 100 亿', 'Market cap ≥ 10B'], filters: [{ key: 'marketcap', min: 100 }],
    sort: { key: 'marketcap', direction: 'desc' } },
  { id: 'turnover', label: ['成交额 ≥ 1,000 万', 'Turnover ≥ 10M'], filters: [{ key: 'balance', min: 1000 }],
    sort: { key: 'balance', direction: 'desc' } },
  { id: 'yield', label: ['股息率 ≥ 3%', 'Dividend yield ≥ 3%'], filters: [{ key: 'divyld', min: 3 }],
    sort: { key: 'divyld', direction: 'desc' } },
];

const profileKey = 'local-indicator-workbench.stock-screener-profiles.v1';
const maxProfiles = 24;
const maxFilters = Object.keys(screenerFields).length;
const maxPage = 1_000;
const numericCeiling = 1e15;

export function screenerLabel(label: Copy) {
  return translateLabel(label);
}

export function defaultScreenerRequest(market: ScreenerMarket = 'US'): ScreenerRequest {
  return { market, filters: [], sort: { key: 'marketcap', direction: 'desc' }, page: 0 };
}

export function formatScreenerValue(key: ScreenerKey, value: string | null | undefined) {
  if (value == null || value === '') return '—';
  const { unit, signals } = screenerFields[key];
  if (signals) {
    const signal = signals.find((signal) => signal.value === value || signal.label.includes(value));
    return signal ? screenerLabel(signal.label) : value;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  const scale = unit === '100M' ? 1e8 : unit === '10K' ? 1e4 : 1;
  const format = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: unit === 'currency' ? 4 : 2, signDisplay: key === 'prevchg' ? 'exceptZero' : 'auto' });
  return `${format.format(numeric / scale)}${unit === '%' ? '%' : ''}`;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function numericBound(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= numericCeiling;
}

export function readScreenerRequest(value: unknown): ScreenerRequest | undefined {
  const request = object(value);
  const sort = object(request?.sort);
  if (!request || typeof request.market !== 'string' || !Object.hasOwn(screenerMarkets, request.market)
    || !Array.isArray(request.filters) || request.filters.length > maxFilters || !sort
    || typeof sort.key !== 'string' || !Object.hasOwn(numericFields, sort.key)
    || (sort.direction !== 'asc' && sort.direction !== 'desc')
    || typeof request.page !== 'number' || !Number.isInteger(request.page) || request.page < 0 || request.page > maxPage) return;
  const filters: ScreenerFilter[] = [];
  const seen = new Set<string>();
  for (const value of request.filters) {
    const filter = object(value);
    if (!filter || typeof filter.key !== 'string' || !Object.hasOwn(screenerFields, filter.key) || seen.has(filter.key)) return;
    const key = filter.key as ScreenerKey;
    const { signals } = screenerFields[key];
    if (signals) {
      if (typeof filter.signal !== 'string' || !signals.some(({ value }) => value === filter.signal)
        || filter.min !== undefined || filter.max !== undefined) return;
      filters.push({ key, signal: filter.signal });
    } else {
      if (filter.signal !== undefined || (filter.min === undefined && filter.max === undefined)) return;
      if (filter.min !== undefined && !numericBound(filter.min)) return;
      if (filter.max !== undefined && !numericBound(filter.max)) return;
      if (filter.min !== undefined && filter.max !== undefined && filter.min > filter.max) return;
      if (['prevclose', 'marketcap', 'balance', 'turnover_rate', 'divyld'].includes(key)
        && ((filter.min ?? 0) < 0 || (filter.max ?? 0) < 0)) return;
      filters.push({ key, min: filter.min, max: filter.max });
    }
    seen.add(key);
  }
  return { market: request.market as ScreenerMarket, filters, sort: { key: sort.key as ScreenerNumericKey, direction: sort.direction }, page: request.page };
}

function readScreenerScope(value: unknown): ScreenerScope | undefined {
  if (value === 'market' || value === 'flagged') return value;
  if (typeof value !== 'string') return;
  if (watchlistFlagColors.some((color) => value === `flag:${color}`) || /^watchlist:[^\p{Cc}]{1,120}$/u.test(value)) {
    return value as ScreenerScope;
  }
}

function readProfiles(value: unknown): ScreenerProfile[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const profiles: ScreenerProfile[] = [];
  for (const item of value) {
    const profile = object(item);
    const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
    const label = name.normalize('NFKC').toLowerCase();
    if (!profile || typeof profile.id !== 'string' || !profile.id || profile.id.length > 120 || ids.has(profile.id)
      || !name || name.length > 60 || names.has(label)) continue;
    const request = readScreenerRequest(profile.request);
    const scope = readScreenerScope(profile.scope);
    if (!request || (profile.scope !== undefined && !scope)) continue;
    profiles.push({ id: profile.id, name, request: { ...request, page: 0 }, ...(scope && { scope }) });
    ids.add(profile.id);
    names.add(label);
    if (profiles.length === maxProfiles) break;
  }
  return profiles;
}

export function loadScreenerProfiles() {
  try { return readProfiles(JSON.parse(workspaceStorage.getItem(profileKey) ?? '[]')); }
  catch { return []; }
}

export function saveScreenerProfiles(profiles: readonly ScreenerProfile[]) {
  const validated = readProfiles(profiles);
  if (validated.length !== profiles.length) throw new Error('Invalid screener profiles');
  workspaceStorage.setItem(profileKey, JSON.stringify(validated));
}
