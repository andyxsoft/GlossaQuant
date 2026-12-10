import { workspaceStorage } from './workspace-storage';
import { isSymbolAssetKind } from './symbol-search-facets';
import { exactSymbol, type SymbolItem } from './symbols';

export const watchlistFlagColors = ['red', 'orange', 'green', 'cyan', 'blue', 'purple', 'pink'] as const;
export type WatchlistFlag = typeof watchlistFlagColors[number];

export interface WatchlistFlagEntry { item: SymbolItem; color: WatchlistFlag }

const storageKey = 'local-indicator-workbench.watchlist-flags.v1';
const colors: ReadonlySet<string> = new Set(watchlistFlagColors);

function isFlag(value: unknown): value is WatchlistFlag {
  return typeof value === 'string' && colors.has(value);
}

function trackedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  if (/\p{Cc}/u.test(trimmed)) return;
  return trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd() || undefined;
}

function normalizeEntry(value: unknown): WatchlistFlagEntry | undefined {
  if (!value || typeof value !== 'object' || !('color' in value) || !isFlag(value.color) || !('item' in value)) return;
  if (!value.item || typeof value.item !== 'object' || !('symbol' in value.item) || typeof value.item.symbol !== 'string') return;
  const symbol = exactSymbol(value.item.symbol);
  if (!symbol) return;
  const { name, aliases, exchange, board, assetKind } = value.item as Partial<Record<keyof SymbolItem, unknown>>;
  const item: SymbolItem = { symbol, name: trackedText(name, 240) ?? symbol };
  const keptAliases = new Set<string>();
  if (Array.isArray(aliases)) {
    for (const candidate of aliases) {
      const alias = trackedText(candidate, 240);
      if (alias && alias !== item.name && alias !== symbol) keptAliases.add(alias);
      if (keptAliases.size === 12) break;
    }
  }
  if (keptAliases.size) item.aliases = [...keptAliases];
  const keptExchange = trackedText(exchange, 60);
  const keptBoard = trackedText(board, 60);
  if (keptExchange) item.exchange = keptExchange;
  if (keptBoard) item.board = keptBoard;
  if (isSymbolAssetKind(assetKind)) item.assetKind = assetKind;
  return { item, color: value.color };
}

export function readWatchlistFlags(): Map<string, WatchlistFlagEntry> {
  const flags = new Map<string, WatchlistFlagEntry>();
  try {
    const snapshot: unknown = JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null');
    if (Array.isArray(snapshot)) {
      for (const candidate of snapshot) {
        const entry = normalizeEntry(candidate);
        if (entry) flags.set(entry.item.symbol, entry);
      }
    }
  } catch { /* The current session can start without stored flags. */ }
  return flags;
}

export function saveWatchlistFlags(flags: ReadonlyMap<string, WatchlistFlagEntry>): boolean {
  const entries = new Map<string, WatchlistFlagEntry>();
  try {
    for (const [key, value] of flags) {
      const entry = normalizeEntry(value);
      if (!entry || exactSymbol(key) !== entry.item.symbol || entries.has(entry.item.symbol)) return false;
      entries.set(entry.item.symbol, entry);
    }
    workspaceStorage.setItem(storageKey, JSON.stringify([...entries.values()]));
    return true;
  } catch {
    return false;
  }
}
