import { browserScreen } from './browser-screen';
import keys from './workspace-preference-keys.json';
import { nativeWorkbenchHost, workbenchHost, type WorkbenchHost } from './workbench-host';

type Updates = Record<string, string | null>;
const fixedKeys = new Set(keys.fixed);
const screenKeys = new Set(keys.screen);
let screenPrefix: string | undefined;
const screenMarker = 'initialized';

function scope(key: string) {
  if (!screenPrefix) return key;
  return screenKeys.has(key) ? screenPrefix + key : key;
}
const settings = new Map<string, string>();
const pending = new Map<string, string | null>();
const changesDuringWrite = new Map<string, string | null>();
let activeHost: WorkbenchHost | undefined;
let writing: { batch: Map<string, string | null>; completion: Promise<void> } | undefined;
let retry: number | undefined;

function shared(key: string): boolean {
  return key.length <= 180 && /^[\w.:-]+$/.test(key)
    && (fixedKeys.has(key) || keys.prefixes.some(prefix => key.startsWith(prefix) && key.length > prefix.length)
      || /^screen:[2-4]:/.test(key) && (key.slice(9) === screenMarker || screenKeys.has(key.slice(9))));
}

function updateLocal(key: string, value: string | null) {
  if (value === null) settings.delete(key);
  else settings.set(key, value);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* SQLite remains the workspace store. */ }
}

function writeSettings(
  host: WorkbenchHost,
  batch: Map<string, string | null>,
  { pendingOnFailure = batch, applyLocally = false } = {},
) {
  let delay = 0;
  const completion = Promise.resolve()
    .then(() => host.core.invoke('save_workspace_preferences', { updates: Object.fromEntries(batch) }))
    .then(() => {
      if (applyLocally) {
        for (const [key, value] of batch) {
          if (!pending.has(key)) updateLocal(key, value);
        }
      }
    }, error => {
      for (const [key, value] of pendingOnFailure) {
        if (!pending.has(key)) pending.set(key, value);
      }
      delay = 1200;
      throw error;
    })
    .finally(() => {
      for (const [key, value] of changesDuringWrite) {
        if (!pending.has(key)) updateLocal(key, value);
      }
      writing = undefined;
      changesDuringWrite.clear();
      if (pending.size) scheduleWrite(delay);
    });
  writing = { batch, completion };
  return completion;
}

function flushSettings() {
  if (writing || !activeHost || !pending.size) return;
  const batch = new Map(pending);
  pending.clear();
  return writeSettings(activeHost, batch);
}

export async function saveSharedWorkspaceSettings(updates: Record<string, string>) {
  if (!workbenchHost) return false;
  const host = activeHost;
  if (!host) throw new Error('无法访问本机工作区设置。');
  while (writing) await writing.completion;
  const previouslyQueued = new Map(pending);
  const batch = new Map([...pending, ...Object.entries(updates).map(([key, value]) => [scope(key), value] as const)]);
  pending.clear();
  await writeSettings(host, batch, { pendingOnFailure: previouslyQueued, applyLocally: true });
  return true;
}

function scheduleWrite(delay = 0) {
  if (retry !== undefined) return;
  retry = window.setTimeout(() => {
    retry = undefined;
    void flushSettings()?.catch(() => { /* The next scheduled write retries unsaved settings. */ });
  }, delay);
}

function changeSetting(key: string, value: string | null) {
  if (!activeHost || !shared(key)) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return;
  }
  updateLocal(key, value);
  pending.set(key, value);
  scheduleWrite();
}

function existingSettings(): Record<string, string> {
  try {
    return Object.fromEntries(Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .flatMap(key => {
        if (!key || !shared(key)) return [];
        const value = localStorage.getItem(key);
        return value === null ? [] : [[key, value]];
      }));
  } catch { return {}; }
}

export async function connectWorkspaceStorage() {
  if (!workbenchHost) return;
  screenPrefix = browserScreen && browserScreen > 1 ? `screen:${browserScreen}:` : undefined;
  try {
    const saved = await workbenchHost.core.invoke<Record<string, string>>('load_workspace_preferences', {
      legacy: nativeWorkbenchHost ? existingSettings() : null,
    });
    for (const [key, value] of Object.entries(saved)) updateLocal(key, value);
    activeHost = workbenchHost;
    if (screenPrefix && !settings.has(screenPrefix + screenMarker)) {
      const initial: Record<string, string> = { [screenPrefix + screenMarker]: '1' };
      for (const key of screenKeys) {
        const value = settings.get(key);
        if (value !== undefined) initial[screenPrefix + key] = value;
      }
      await saveSharedWorkspaceSettings(initial);
    }
    await workbenchHost.event.listen<Updates>('workspace-preferences-changed', ({ payload }) => {
      for (const [key, value] of Object.entries(payload)) {
        if (!shared(key) || pending.has(key)) continue;
        if (writing?.batch.has(key)) changesDuringWrite.set(key, value);
        else updateLocal(key, value);
      }
    });
  } catch {
    // A standalone demo or an unavailable service can use the browser's existing preferences.
  }
}

export const workspaceStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
  getItem: key => {
    const storageKey = scope(key);
    return activeHost && shared(storageKey) ? settings.get(storageKey) ?? null : localStorage.getItem(storageKey);
  },
  setItem: (key, value) => changeSetting(scope(key), value),
  removeItem: key => changeSetting(scope(key), null),
};

export async function compareWatchlists(key:string, expected:string|null, value:string) {
  if (!activeHost) throw new Error('无法确认工作区自选已持久化。');
  while (writing || pending.size) await (writing?.completion ?? flushSettings());
  if (workspaceStorage.getItem(key)!==expected) return false;
  const changed=await activeHost.core.invoke<boolean>('compare_watchlists',{expected,value});
  if (!changed) return false;
  if (!pending.has(key) && workspaceStorage.getItem(key)===expected) updateLocal(key,value);
  return workspaceStorage.getItem(key)===value;
}
