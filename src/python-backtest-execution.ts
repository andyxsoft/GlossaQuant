import { pineQuantityTypes } from './pine-trade-properties';

export type PythonQuantityType = typeof pineQuantityTypes[number];
export const pythonQuantityLimits = {
  fixed: { min: 1, max: 100_000, step: 1 },
  cash: { min: 0.01, max: 10_000_000_000, step: 'any' },
  percent_of_equity: { min: 0.01, max: 100, step: 'any' },
} as const;

export const pythonRiskFields = {
  stop_loss_pct: { max: 100, label: ['持仓止损 (%)', 'Position stop loss (%)'] },
  take_profit_pct: { max: 10_000, label: ['持仓止盈 (%)', 'Position take profit (%)'] },
  max_drawdown_pct: { max: 100, label: ['账户回撤停机 (%)', 'Account drawdown halt (%)'] },
} as const;
export type PythonRiskField = keyof typeof pythonRiskFields;
export const pythonRiskKeys = Object.keys(pythonRiskFields) as PythonRiskField[];

export const pythonQuantityLabels = {
  fixed: ['每笔股数', 'Shares per order'],
  cash: ['每笔固定金额', 'Cash amount per order'],
  percent_of_equity: ['每笔净值比例 (%)', 'Equity per order (%)'],
} as const;

export function isPythonQuantityType(value: unknown): value is PythonQuantityType {
  return pineQuantityTypes.some(type => type === value);
}

export function isPythonQuantity(value: unknown, type: PythonQuantityType): value is number {
  const { min, max } = pythonQuantityLimits[type];
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    && (type !== 'fixed' || Number.isSafeInteger(value));
}

export function isPythonRiskValue(key: PythonRiskField, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= pythonRiskFields[key].max;
}
