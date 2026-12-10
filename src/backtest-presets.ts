import { workspaceStorage } from './workspace-storage';
import { readBacktestDefaults, type BacktestDefaults } from './backtest-defaults';

const storageKey = 'local-indicator-workbench.backtest-presets.v1';
const presetLimit = 30;
export interface BacktestPreset { name: string; values: BacktestDefaults }

export function readBacktestPresets(): BacktestPreset[] {
  try {
    const entries: unknown = JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null');
    if (!Array.isArray(entries)) return [];
    const presets = new Map<string, BacktestPreset>();
    for (const item of entries.slice(0, presetLimit)) {
      const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 40) : '';
      if (name && !presets.has(name)) presets.set(name, { name, values: readBacktestDefaults(item.values) });
    }
    return [...presets.values()];
  } catch { return []; }
}

export function saveBacktestPresets(presets: readonly BacktestPreset[]) {
  if (presets.length > presetLimit) return false;
  try { workspaceStorage.setItem(storageKey, JSON.stringify(presets)); }
  catch { return false; }
  return true;
}
