export const pineQuantityTypes = ['fixed', 'cash', 'percent_of_equity'] as const;
export const pineCommissionTypes = ['percent', 'cash_per_order', 'cash_per_contract'] as const;

export interface PineTradeProperties {
  initial_capital?: number;
  default_qty_type?: typeof pineQuantityTypes[number];
  default_qty_value?: number;
  commission_type?: typeof pineCommissionTypes[number];
  commission_value?: number;
  slippage?: number;
  margin_long?: number;
  margin_short?: number;
  stop_loss_pct?: number;
  take_profit_pct?: number;
  max_drawdown_pct?: number;
  margin_warning_pct?: number;
}

export const pineRiskFields = ['stop_loss_pct', 'take_profit_pct', 'max_drawdown_pct', 'margin_warning_pct'] as const;
export type PineRiskField = typeof pineRiskFields[number];

const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const nonnegative = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const percentage = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 100;
const checks: Record<keyof PineTradeProperties, (value: unknown) => boolean> = {
  initial_capital: positive,
  default_qty_type: (value) => pineQuantityTypes.some((type) => type === value),
  default_qty_value: positive,
  commission_type: (value) => pineCommissionTypes.some((type) => type === value),
  commission_value: nonnegative,
  slippage: (value) => nonnegative(value) && Number.isSafeInteger(value),
  margin_long: nonnegative,
  margin_short: nonnegative,
  stop_loss_pct: percentage,
  take_profit_pct: nonnegative,
  max_drawdown_pct: percentage,
  margin_warning_pct: percentage,
};

export function parsePineTradeProperties(value: unknown): PineTradeProperties | undefined {
  if (value === undefined) return;
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw new Error('交易参数须为 JSON 对象。');
  const entries = Object.entries(value);
  for (const [name, setting] of entries) {
    if (!Object.hasOwn(checks, name)) throw new Error(`交易参数不支持 ${name}。`);
    if (!checks[name as keyof PineTradeProperties](setting)) throw new Error(`交易参数 ${name} 的值无效。`);
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function readPineTradeProperties(values: Record<string, unknown>): PineTradeProperties {
  return Object.fromEntries(Object.entries(checks).flatMap(([name, valid]) => {
    if (pineRiskFields.some((field) => field === name)) return [];
    const value = values[name];
    return valid(value) ? [[name, value]] : [];
  }));
}
