import { workspaceStorage } from './workspace-storage';
import { marketPeriods, type NativeMarketPeriod } from './market-periods';

const storageKey = 'local-indicator-workbench.backtest-defaults.v1';
const pythonFields = {
  initial_capital: { initial: 10_000, min: 0.01, max: 10_000_000_000, step: 0.01 },
  quantity: { initial: 1, min: 1, max: 100_000, step: 1 },
  commission_percent: { initial: 0.1, min: 0, max: 10, step: 0.01 },
} as const;

type PythonField = keyof typeof pythonFields;
type PythonDefaults = Record<PythonField, number>;
export type BacktestDefaults = {
  samplePeriod: NativeMarketPeriod | '';
  python: PythonDefaults;
};

const keys = Object.keys(pythonFields) as PythonField[];
const listeners = new Set<(defaults: BacktestDefaults) => void>();

export function readBacktestDefaults(value: unknown): BacktestDefaults {
  const saved = value && typeof value === 'object' ? value as Partial<BacktestDefaults> : {};
  const samplePeriod = saved.samplePeriod && Object.hasOwn(marketPeriods, saved.samplePeriod) ? saved.samplePeriod : '';
  const python = Object.fromEntries(keys.map((key) => {
    const range = pythonFields[key];
    const amount = saved.python?.[key];
    const steps = typeof amount === 'number' ? (amount - range.min) / range.step : NaN;
    const validStep = Math.abs(steps - Math.round(steps)) <= Math.max(1e-7, Math.abs(steps) * Number.EPSILON * 2);
    return [key, typeof amount === 'number' && amount >= range.min && amount <= range.max && validStep ? amount : range.initial];
  })) as PythonDefaults;
  return { samplePeriod, python };
}

function loadBacktestDefaults() {
  try { return readBacktestDefaults(JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null')); }
  catch { return readBacktestDefaults(null); }
}

let defaults = loadBacktestDefaults();

export function backtestDefaults() {
  return defaults;
}

export function saveBacktestDefaults(values: BacktestDefaults) {
  try { workspaceStorage.setItem(storageKey, JSON.stringify(values)); }
  catch { return false; }
  defaults = values;
  for (const listener of listeners) listener(values);
  return true;
}

export function onBacktestDefaultsChange(listener: (values: BacktestDefaults) => void) {
  listeners.add(listener);
}

export function bindPythonDefaultFields(form: HTMLFormElement) {
  const fields = keys.map((name) => {
    const input = form.elements.namedItem(name) as HTMLInputElement;
    const { min, max, step } = pythonFields[name];
    Object.assign(input, { min: String(min), max: String(max), step: String(step) });
    return { name, input };
  });
  return fields;
}
