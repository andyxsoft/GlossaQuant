import { saveSharedWorkspaceSettings, workspaceStorage } from './workspace-storage';
import keys from './portable-preference-keys.json';

export const backupByteLimit = 8 * 1024 * 1024;
type PortableKey = keyof typeof keys;
type Backup = { version: 1; values: Partial<Record<PortableKey, string>> };
const simpleValues: Partial<Record<PortableKey, readonly string[]>> = {
  appearance: ['light', 'dark', 'system'],
  language: ['system', 'zh-CN', 'zh-TW', 'ja', 'ko', 'en'],
  backtestPosition: ['bottom', 'left', 'right'],
};

function portableValue(key: PortableKey, raw: string) {
  const enums = simpleValues[key];
  if (enums) return enums.includes(raw);
  try {
    const value = JSON.parse(raw);
    if (key === 'legacyWatchlist' || key === 'watchlistColumns' || key === 'backtestPresets') return Array.isArray(value);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (key === 'watchlists') return Array.isArray(value.groups) && value.groups.length > 0;
    if (key === 'layouts') return Array.isArray(value.profiles);
    return true;
  } catch { return false; }
}

export function parseWorkspaceBackup(contents: string): Backup | undefined {
  if (new TextEncoder().encode(contents).length > backupByteLimit) return;
  try {
    const parsed = JSON.parse(contents);
    if (parsed?.version !== 1 || !parsed.values || typeof parsed.values !== 'object' || Array.isArray(parsed.values)) return;
    const entries = Object.entries(parsed.values);
    if (entries.length === 0 || entries.some(([key, value]) => !Object.hasOwn(keys, key)
      || typeof value !== 'string' || !portableValue(key as PortableKey, value))) return;
    return { version: 1, values: parsed.values };
  } catch { return; }
}

export function exportWorkspaceBackup(storage: typeof workspaceStorage = workspaceStorage) {
  const values = Object.fromEntries(Object.entries(keys).flatMap(([key, storageKey]) => {
    const value = storage.getItem(storageKey);
    return value !== null && portableValue(key as PortableKey, value) ? [[key, value]] : [];
  }));
  return JSON.stringify({ version: 1, values }, null, 2);
}

export async function restoreWorkspaceBackup(backup: Backup, storage: typeof workspaceStorage = workspaceStorage) {
  const values = Object.entries(backup.values).map(([key, value]) => [keys[key as PortableKey], value] as const);
  if (storage === workspaceStorage && await saveSharedWorkspaceSettings(Object.fromEntries(values))) return;
  const previous = values.map(([key]) => [key, storage.getItem(key)] as const);
  let written = 0;
  try {
    for (const [key, value] of values) {
      storage.setItem(key, value);
      written++;
    }
  } catch (error) {
    for (const [key, value] of previous.slice(0, written).reverse()) {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    }
    throw error;
  }
}
