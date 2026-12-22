import { browserScreen } from './browser-screen';
import { examples } from './examples';
import { nativeWorkbenchHost, workbenchHost as desktopBridge } from './workbench-host';
import { maxScriptSize } from './pine';
import { parseTradingViewScriptUrl, pineScriptKind } from './script-import';
import { readWorkspaceScripts, type WorkspaceScript } from './script-configuration';

export interface LibraryEntry {
  id: string;
  name: string;
  source: string;
  kind?: WorkspaceScript['kind'];
  sourceUrl?: string;
  author?: string;
  license?: string;
  builtin?: boolean;
  sourceAccess?: 'unavailable';
}

interface ScriptLibraryState {
  workspace: WorkspaceScript[];
  entries: LibraryEntry[];
  favoriteIds: string[];
}

export const workspaceScriptsKey = 'local-indicator-workbench.scripts.v1';
const libraryKey = 'local-indicator-workbench.script-library.v1';
const favoritesKey = 'local-indicator-workbench.script-favorites.v1';

export const presetEntries: readonly LibraryEntry[] = examples.map(({ id, name, source, kind, sourceUrl, author, license }) => ({
  id: `preset:${id}`, name, source, kind, author, license, builtin: true,
  sourceUrl: sourceUrl ? parseTradingViewScriptUrl(sourceUrl)?.url : undefined,
}));

function declaredKind<T extends Pick<LibraryEntry, 'source' | 'kind'>>(entry: T): T {
  const kind = pineScriptKind(entry.source);
  return kind && kind !== entry.kind ? { ...entry, kind } : entry;
}

function localEntry(script: WorkspaceScript): LibraryEntry {
  return { id: script.originId ?? `local:${script.id}`, name: script.name, source: script.source, kind: script.kind };
}

function readStoredEntries(): LibraryEntry[] | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(libraryKey) ?? '[]') as unknown;
    if (!Array.isArray(value)) return;
    return value.flatMap((entry: Partial<Record<keyof LibraryEntry, unknown>> | null) => {
      if (!entry || !shortText(entry.id, 120) || entry.id.trim() !== entry.id || entry.id.startsWith('preset:')
        || entry.builtin || !shortText(entry.name, 240) || typeof entry.source !== 'string'
        || entry.source.length > maxScriptSize || entry.source.includes('\0')) return [];
      const publication = typeof entry.sourceUrl === 'string' ? parseTradingViewScriptUrl(entry.sourceUrl) : undefined;
      const hasSource = Boolean(entry.source.trim());
      const storedKind = entry.kind === 'indicator' || entry.kind === 'strategy' ? entry.kind : undefined;
      const kind = hasSource ? pineScriptKind(entry.source) ?? storedKind : storedKind;
      if (hasSource ? !kind : !publication) return [];
      return [{ id: entry.id, name: entry.name, source: hasSource ? entry.source : '', kind,
        sourceUrl: publication?.url, author: shortText(entry.author, 240) ? entry.author : undefined,
        license: shortText(entry.license, 240) ? entry.license : undefined,
        sourceAccess: !hasSource && entry.sourceAccess === 'unavailable' ? 'unavailable' as const : undefined }];
    });
  } catch { return; }
}

function shortText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && Boolean(value.trim()) && !/\p{Cc}/u.test(value);
}

function favoriteIds(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => shortText(id, 120) && id.trim() === id))] : [];
}

function browserFavorites() {
  try { return favoriteIds(JSON.parse(localStorage.getItem(favoritesKey) ?? '[]')); }
  catch { return []; }
}

function mergeEntries(current: readonly LibraryEntry[], next: readonly LibraryEntry[]) {
  const merged = new Map(current.map((entry) => [entry.id, entry]));
  for (const entry of next) {
    const previous = merged.get(entry.id);
    if (!entry.source && (previous?.source || (previous?.sourceAccess && !entry.sourceAccess))) continue;
    merged.set(entry.id, entry);
  }
  return [...merged.values()];
}

export async function loadScriptLibrary(legacy: WorkspaceScript[]): Promise<ScriptLibraryState> {
  const migrated = legacy.filter((script) => script.source.trim()).map(declaredKind)
    .map((script) => script.presetId || script.originId ? script : { ...script, originId: `local:${script.id}` });
  const attached = migrated.filter((script) => !script.presetId && script.originId?.startsWith('local:'))
    .map(localEntry).filter((entry) => entry.kind);
  const stored = readStoredEntries();
  const entries = mergeEntries(attached, stored ?? []);
  if (desktopBridge) {
    const restored = await desktopBridge.core.invoke<ScriptLibraryState>('load_script_library', {
      presets: presetEntries, screen: browserScreen,
      ...(nativeWorkbenchHost ? { legacy: migrated, ...(stored ? { legacyEntries: entries } : {}) } : {}),
    });
    const workspace = readWorkspaceScripts(restored.workspace);
    if (!workspace || workspace.length !== restored.workspace.length || !Array.isArray(restored.entries)) {
      throw new Error('Invalid script library data');
    }
    desktopLibraryLoaded = true;
    return { workspace: workspace.map(declaredKind), entries: restored.entries.map(declaredKind), favoriteIds: favoriteIds(restored.favoriteIds) };
  }
  try { if (stored && entries.length) localStorage.setItem(libraryKey, JSON.stringify(entries)); }
  catch { /* The browser can continue with the in-memory library. */ }
  return { workspace: migrated, entries, favoriteIds: browserFavorites() };
}

let operation: Promise<unknown> = Promise.resolve();
let desktopLibraryLoaded = false;
const libraryChanges = browserScreen && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('quant-workbench-library') : undefined;

// Share committed library changes, never another screen's chart instances or editor buffer.
export function onScriptLibraryChange(update: (library: Omit<ScriptLibraryState, 'workspace'>) => void) {
  if (!libraryChanges || !desktopBridge) return;
  const host = desktopBridge;
  libraryChanges.onmessage = () => {
    void persist(async () => {
      const snapshot = await host.core.invoke<ScriptLibraryState>('load_script_library', { presets: [], screen: browserScreen });
      update({ entries: snapshot.entries.map(declaredKind), favoriteIds: favoriteIds(snapshot.favoriteIds) });
    }).catch(() => { /* Keep the current catalog until the next update or reload. */ });
  };
}

function persist<T>(write: () => T | Promise<T>) {
  const next = operation.then(write);
  operation = next.catch(() => undefined);
  return next;
}

export function saveScriptWorkspace(scripts: readonly WorkspaceScript[], entries: readonly LibraryEntry[] = []) {
  const snapshot = readWorkspaceScripts(scripts)?.map(declaredKind);
  if (!snapshot || snapshot.length !== scripts.length) return Promise.reject(new Error('Invalid workspace scripts'));
  const library = entries.map(declaredKind);
  return persist(() => {
    if (desktopBridge) {
      if (!desktopLibraryLoaded) throw new Error('Script library did not initialize');
      return desktopBridge.core.invoke<void>('save_script_workspace', { scripts: snapshot, entries: library, screen: browserScreen })
        .then(() => { if (library.length) libraryChanges?.postMessage('changed'); });
    }
    if (library.length) saveStoredEntries(library);
    localStorage.setItem(workspaceScriptsKey, JSON.stringify(snapshot));
  });
}

export function saveLibraryEntry(entry: LibraryEntry) {
  entry = declaredKind(entry);
  return persist(() => {
    if (desktopBridge) {
      if (!desktopLibraryLoaded) throw new Error('Script library did not initialize');
      return desktopBridge.core.invoke<LibraryEntry>('save_library_script', { entry })
        .then(saved => { libraryChanges?.postMessage('changed'); return saved; });
    }
    return saveStoredEntries([entry]).find((saved) => saved.id === entry.id) ?? entry;
  });
}

export function saveScriptFavorite(id: string, favorite: boolean) {
  return persist(() => {
    if (desktopBridge) {
      if (!desktopLibraryLoaded) throw new Error('Script library did not initialize');
      return desktopBridge.core.invoke<void>('set_script_favorite', { id, favorite })
        .then(() => libraryChanges?.postMessage('changed'));
    }
    const saved = new Set(browserFavorites());
    if (favorite) saved.add(id);
    else saved.delete(id);
    localStorage.setItem(favoritesKey, JSON.stringify([...saved]));
  });
}

function saveStoredEntries(entries: readonly LibraryEntry[]) {
  const stored = readStoredEntries();
  if (!stored) throw new Error('Browser script library could not be read');
  const merged = mergeEntries(stored, entries);
  localStorage.setItem(libraryKey, JSON.stringify(merged));
  return merged;
}
