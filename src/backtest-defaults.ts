import { workspaceStorage } from './workspace-storage';
import { marketPeriods, type NativeMarketPeriod } from './market-periods';
import { defaultBacktestSampleRange, isBacktestSampleRange, type BacktestSampleRange } from './backtest-sample-range';
import { translateLabel } from './i18n';
import { isPythonQuantity, isPythonQuantityType, isPythonRiskValue, pythonQuantityLabels, pythonQuantityLimits,
  pythonRiskFields, pythonRiskKeys, type PythonQuantityType, type PythonRiskField } from './python-backtest-execution';

const storageKey = 'local-indicator-workbench.backtest-defaults.v1';
const pythonFields = {
  initial_capital: { initial: 10_000, min: 0.01, max: 10_000_000_000, step: 0.01 },
  commission_percent: { initial: 0.1, min: 0, max: 10, step: 0.01 },
} as const;

type PythonField = keyof typeof pythonFields;
type PythonDefaults = Record<PythonField | PythonRiskField | 'quantity', number> & { quantity_type: PythonQuantityType };
export type BacktestDefaults = {
  samplePeriod: NativeMarketPeriod | '';
  sampleRange: BacktestSampleRange;
  python: PythonDefaults;
};

const keys = Object.keys(pythonFields) as PythonField[];
const listeners = new Set<(defaults: BacktestDefaults) => void>();

export function readBacktestDefaults(value: unknown): BacktestDefaults {
  const saved = value && typeof value === 'object' ? value as Partial<BacktestDefaults> : {};
  const samplePeriod = saved.samplePeriod && Object.hasOwn(marketPeriods, saved.samplePeriod) ? saved.samplePeriod : '';
  const base = Object.fromEntries(keys.map((key) => {
    const range = pythonFields[key];
    const amount = saved.python?.[key];
    const steps = typeof amount === 'number' ? (amount - range.min) / range.step : NaN;
    const validStep = Math.abs(steps - Math.round(steps)) <= Math.max(1e-7, Math.abs(steps) * Number.EPSILON * 2);
    return [key, typeof amount === 'number' && amount >= range.min && amount <= range.max && validStep ? amount : range.initial];
  })) as Record<PythonField, number>;
  const quantityType = saved.python?.quantity_type;
  const quantity_type = isPythonQuantityType(quantityType) ? quantityType : 'fixed';
  const savedQuantity = saved.python?.quantity;
  const quantity = isPythonQuantity(savedQuantity, quantity_type) ? savedQuantity : 1;
  const risk = Object.fromEntries(pythonRiskKeys.map(key => {
    const value = saved.python?.[key];
    return [key, isPythonRiskValue(key, value) ? value : 0];
  })) as Record<PythonRiskField, number>;
  const python: PythonDefaults = { ...base, quantity, quantity_type, ...risk };
  const sampleRange = isBacktestSampleRange(saved.sampleRange) ? saved.sampleRange : defaultBacktestSampleRange;
  return { samplePeriod, sampleRange, python };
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

export function setPythonQuantityLimits(type: string, input: HTMLInputElement, label?: HTMLElement | null) {
  if (!isPythonQuantityType(type)) return;
  const { min, max, step } = pythonQuantityLimits[type];
  Object.assign(input, { min: String(min), max: String(max), step: String(step) });
  if (label) label.textContent = translateLabel(pythonQuantityLabels[type]);
}

export function bindPythonDefaultFields(form: HTMLFormElement) {
  const inputs = keys.map((name) => {
    const input = form.elements.namedItem(name) as HTMLInputElement;
    const { min, max, step } = pythonFields[name];
    Object.assign(input, { min: String(min), max: String(max), step: String(step) });
    return { name, input };
  });
  const quantityType = form.elements.namedItem('quantity_type') as HTMLSelectElement;
  const quantity = form.elements.namedItem('quantity') as HTMLInputElement;
  const localize = () => {
    setPythonQuantityLimits(quantityType.value, quantity, form.querySelector<HTMLElement>('[data-python-quantity-label]'));
    for (const key of pythonRiskKeys) {
      const label = form.querySelector(`[data-python-risk-label="${key}"]`);
      if (label) label.textContent = translateLabel(pythonRiskFields[key].label);
    }
  };
  const risk = pythonRiskKeys.map(name => {
    const input = form.elements.namedItem(name) as HTMLInputElement;
    Object.assign(input, { min: '0', max: String(pythonRiskFields[name].max), step: 'any' });
    return { name, input };
  });
  quantityType.addEventListener('change', localize);
  localize();
  return { quantityType, localize, inputs: [...inputs, { name: 'quantity' as const, input: quantity }, ...risk] };
}
