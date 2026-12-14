import { workspaceStorage } from './workspace-storage';
import { marketPeriods, type NativeMarketPeriod } from './market-periods';
import { readChartStyle, type ChartStyle } from './chart-styles';

export const workbenchPreferencesKey = 'local-indicator-workbench.preferences.v1';
export const chartVisibleBarOptions = [60, 120, 240, 480] as const;
const defaultVisibleBars = 120;
const lastDemoKey = 'local-indicator-workbench.last-demo.v1';

export interface WorkbenchPreferences {
  startup: 'last' | 'layout' | 'symbol';
  profileId: string;
  symbol: string;
  chartPeriod: NativeMarketPeriod | '';
  chartVisibleBars: typeof chartVisibleBarOptions[number];
  chartSession: 'remember' | 'intraday' | 'all';
  chartClock: 'exchange' | 'beijing' | 'both';
  chartStyle: ChartStyle;
  density: 'comfortable' | 'compact';
  textSize: 'normal' | 'large';
  priceColors: 'green-up' | 'red-up';
}

export function parseWorkbenchPreferences(value: unknown): WorkbenchPreferences {
  const saved = (value && typeof value === 'object' ? value : {}) as Partial<WorkbenchPreferences>;
  const visibleBars = typeof saved.chartVisibleBars === 'string' || typeof saved.chartVisibleBars === 'number'
    ? Number(saved.chartVisibleBars) : undefined;
  return {
    startup: saved.startup === 'layout' || saved.startup === 'symbol' ? saved.startup : 'last',
    profileId: typeof saved.profileId === 'string' ? saved.profileId.slice(0, 100) : '',
    symbol: typeof saved.symbol === 'string' && /^[A-Z0-9.\-]{1,22}\.(US|HK|SH|SZ|SG)$/.test(saved.symbol) ? saved.symbol : 'AAPL.US',
    chartPeriod: saved.chartPeriod && Object.hasOwn(marketPeriods, saved.chartPeriod) ? saved.chartPeriod : '',
    chartVisibleBars: chartVisibleBarOptions.find(count => count === visibleBars) ?? defaultVisibleBars,
    chartSession: saved.chartSession === 'all' || saved.chartSession === 'intraday' ? saved.chartSession : 'remember',
    chartClock: saved.chartClock === 'beijing' || saved.chartClock === 'both' ? saved.chartClock : 'exchange',
    chartStyle: readChartStyle(saved.chartStyle),
    density: saved.density === 'compact' ? 'compact' : 'comfortable',
    textSize: saved.textSize === 'large' ? 'large' : 'normal',
    priceColors: saved.priceColors === 'red-up' ? 'red-up' : 'green-up',
  };
}

function loadPreferences() {
  try { return parseWorkbenchPreferences(JSON.parse(workspaceStorage.getItem(workbenchPreferencesKey) ?? 'null')); }
  catch { return parseWorkbenchPreferences(null); }
}

let preferences = loadPreferences();

// The browser host restores SQLite preferences asynchronously after module evaluation.
export function restoreWorkbenchPreferences() {
  preferences = loadPreferences();
}
const listeners = new Set<() => void>();

export function workbenchPreferences() {
  return preferences;
}

export function updateWorkbenchPreferences(patch: Partial<WorkbenchPreferences>) {
  const next = parseWorkbenchPreferences({ ...preferences, ...patch });
  try { workspaceStorage.setItem(workbenchPreferencesKey, JSON.stringify(next)); }
  catch { return false; }
  preferences = next;
  for (const listener of listeners) listener();
  return true;
}

export function onWorkbenchPreferencesChange(listener: () => void) {
  listeners.add(listener);
}

export function defaultChartAxes() {
  const { chartClock } = preferences;
  return { local: chartClock !== 'beijing', beijing: chartClock !== 'exchange' };
}

export function lastDemoInterval(): 300 | 3600 | undefined {
  try {
    const value = workspaceStorage.getItem(lastDemoKey);
    return value === '300' ? 300 : value === '3600' ? 3600 : undefined;
  } catch { return undefined; }
}

export function rememberDemoInterval(interval?: number) {
  try {
    if (interval === 300 || interval === 3600) workspaceStorage.setItem(lastDemoKey, String(interval));
    else workspaceStorage.removeItem(lastDemoKey);
  } catch { /* Starting preferences remain valid without the most recent demo state. */ }
}
