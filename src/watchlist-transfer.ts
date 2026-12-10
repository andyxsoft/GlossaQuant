import {
  exactSymbol, listedExchange, mergeSymbols, resolveSymbolQuery, symbolCatalog,
  type SymbolItem, type WatchlistItem, type WatchlistSection,
} from './symbols';

export const WATCHLIST_TRANSFER_MAX_BYTES = 64 * 1024;
export const WATCHLIST_TRANSFER_MAX_ITEMS = 200;

const maxTokenLength = 160;
const maxSectionLength = 40;
const controlCharacters = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const directoryMarket = /\.(?:SG|JP|KR)$/i;
const bareTicker = /^\.?[a-z0-9][a-z0-9.-]*$/i;
const separators = /[，,]/u;

type TransferIssueReason = 'invalid' | 'ambiguous' | 'unsupportedExchange' | 'unsupportedMarket'
  | 'exchangeUnverified' | 'exchangeMismatch' | 'duplicate' | 'limit';

type Token = { token: string; line: number };
type ListingExchange = NonNullable<ReturnType<typeof listedExchange>>;
type ResolvedToken = { symbol: string; exchange?: ListingExchange } | { reason: TransferIssueReason };

export interface WatchlistTransferIssue extends Token {
  reason: TransferIssueReason;
  expectedExchange?: string;
  actualExchange?: string;
}

export interface WatchlistTransferEntry extends Token {
  item: SymbolItem;
  section?: string;
}

export interface WatchlistTransferResult {
  entries: WatchlistTransferEntry[];
  sections: string[];
  issues: WatchlistTransferIssue[];
  tooLarge: boolean;
}

interface WatchlistTransferOptions {
  existing?: readonly WatchlistItem[];
  known?: readonly SymbolItem[];
  limit?: number;
}

function exceedsInputLimit(text: string) {
  return text.length > WATCHLIST_TRANSFER_MAX_BYTES
    || new TextEncoder().encode(text).byteLength > WATCHLIST_TRANSFER_MAX_BYTES;
}

function* transferTokens(text: string): Generator<Token> {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  for (const [index, row] of lines.entries()) {
    // Native exports quote a section only when its name contains a separator or quote.
    const trimmed = row.trim();
    const terms = /^###\s*"/u.test(trimmed) ? [trimmed] : row.split(separators);
    for (const term of terms) {
      const token = term.trim();
      if (token) yield { token, line: index + 1 };
    }
  }
}

function checkedSectionName(value: unknown) {
  if (typeof value !== 'string') return;
  const name = value.trim();
  if (name && name.length <= maxSectionLength && !controlCharacters.test(name)) return name;
}

function readSection(token: string) {
  const name = token.slice(3).trim();
  if (!name.startsWith('"')) return checkedSectionName(name);
  try { return checkedSectionName(JSON.parse(name)); }
  catch { return undefined; }
}

function resolveTransferToken(token: string): ResolvedToken {
  if (token.length > maxTokenLength || controlCharacters.test(token)) return { reason: 'invalid' };
  const result = resolveSymbolQuery(token);
  if (result.issue) return { reason: result.issue === 'exchange' ? 'unsupportedExchange' : 'invalid' };
  if (result.market === 'SG' || result.market === 'JP' || result.market === 'KR'
    || directoryMarket.test(result.term)) return { reason: 'unsupportedMarket' };
  if (result.exact) return { symbol: result.exact, exchange: result.exchange };
  if (/\.[a-z]{2}$/iu.test(result.term) && !/\.CN$/iu.test(result.term)) return { reason: 'unsupportedMarket' };
  return { reason: bareTicker.test(result.term) ? 'ambiguous' : 'invalid' };
}

export function watchlistVerificationSymbols(text: string) {
  if (exceedsInputLimit(text)) return [];
  const symbols = new Set<string>();
  for (const { token } of transferTokens(text)) {
    if (token.startsWith('###')) continue;
    const resolved = resolveTransferToken(token);
    if ('symbol' in resolved && resolved.exchange) symbols.add(resolved.symbol);
    if (symbols.size === WATCHLIST_TRANSFER_MAX_ITEMS) break;
  }
  return [...symbols];
}

export function parseWatchlistTransfer(
  text: string,
  { existing = [], known = [], limit = WATCHLIST_TRANSFER_MAX_ITEMS }: WatchlistTransferOptions = {},
): WatchlistTransferResult {
  const tooLarge = exceedsInputLimit(text);
  const result: WatchlistTransferResult = { entries: [], sections: [], issues: [], tooLarge };
  if (tooLarge) return result;
  const available = new Map(mergeSymbols(symbolCatalog, existing, known).map(item => [item.symbol, item]));
  const seen = new Set(existing.map(({ symbol }) => exactSymbol(symbol)));
  const capacity = Number.isInteger(limit) ? Math.max(0, Math.min(limit, WATCHLIST_TRANSFER_MAX_ITEMS)) : WATCHLIST_TRANSFER_MAX_ITEMS;
  const sections = new Map<string, string>();
  let section: string | undefined;
  for (const { token, line } of transferTokens(text)) {
    const row = { token: token.slice(0, maxTokenLength), line };
    if (token.startsWith('###')) {
      const name = readSection(token);
      if (!name) {
        section = undefined;
        result.issues.push({ ...row, reason: 'invalid' });
        continue;
      }
      const key = name.normalize('NFKC').toLowerCase();
      section = sections.get(key) ?? name;
      if (!sections.has(key)) sections.set(key, name);
      continue;
    }
    const resolved = resolveTransferToken(token);
    if ('reason' in resolved) {
      result.issues.push({ ...row, reason: resolved.reason });
      continue;
    }
    const { symbol, exchange } = resolved;
    const item = available.get(symbol);
    if (exchange) {
      const actual = listedExchange(item?.exchange);
      if (actual !== exchange) {
        result.issues.push({
          ...row, reason: actual ? 'exchangeMismatch' : 'exchangeUnverified', expectedExchange: exchange,
          ...(actual ? { actualExchange: actual } : {}),
        });
        continue;
      }
    }
    if (seen.has(symbol)) {
      result.issues.push({ ...row, reason: 'duplicate' });
      continue;
    }
    seen.add(symbol);
    if (result.entries.length >= capacity) {
      result.issues.push({ ...row, reason: 'limit' });
      continue;
    }
    result.entries.push({ ...row, item: item ?? { symbol, name: symbol }, ...(section ? { section } : {}) });
  }
  result.sections = [...sections.values()];
  return result;
}

export function formatWatchlistTransfer(
  items: readonly WatchlistItem[],
  sections: readonly WatchlistSection[] = [],
): string {
  const grouped = new Map(sections.flatMap(({ id, name }) => {
    const title = checkedSectionName(name);
    return title ? [[id, { name: title, codes: [] as string[] }] as const] : [];
  }));
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const symbol = exactSymbol(item.symbol);
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    const group = item.sectionId && grouped.get(item.sectionId);
    if (group) group.codes.push(symbol);
    else lines.push(symbol);
  }
  for (const { name, codes } of grouped.values()) {
    const label = separators.test(name) || name.includes('"') ? JSON.stringify(name) : name;
    lines.push(`###${label}`, ...codes);
  }
  return lines.join('\n');
}
