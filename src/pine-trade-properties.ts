export const pineQuantityTypes = ['fixed', 'cash', 'percent_of_equity'] as const;
export const pineCommissionTypes = ['percent', 'cash_per_order', 'cash_per_contract'] as const;

export interface PineTradeProperties {
  initial_capital?: number;
  default_qty_type?: typeof pineQuantityTypes[number];
  default_qty_value?: number;
  commission_type?: typeof pineCommissionTypes[number];
  commission_value?: number;
  slippage?: number;
}

const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const nonnegative = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const checks: Record<keyof PineTradeProperties, (value: unknown) => boolean> = {
  initial_capital: positive,
  default_qty_type: (value) => pineQuantityTypes.some((type) => type === value),
  default_qty_value: positive,
  commission_type: (value) => pineCommissionTypes.some((type) => type === value),
  commission_value: nonnegative,
  slippage: (value) => nonnegative(value) && Number.isSafeInteger(value),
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
    const value = values[name];
    return valid(value) ? [[name, value]] : [];
  }));
}
