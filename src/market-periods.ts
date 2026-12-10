export const marketPeriods = {
  '1m': 60, '2m': 120, '3m': 180, '5m': 300, '10m': 600, '15m': 900, '20m': 1200, '30m': 1800, '45m': 2700,
  '1h': 3600, '2h': 7200, '3h': 10800, '4h': 14400, '1D': 86400, '1W': 604800, '1M': 2628000,
  '1Q': 7884000, '1Y': 31536000,
} as const;

export type NativeMarketPeriod = keyof typeof marketPeriods;
export type MarketPeriod = NativeMarketPeriod | `${number}m`;

export const marketPeriodGroups = [
  { label: '分钟', periods: ['1m', '2m', '3m', '5m', '10m', '15m', '20m', '30m', '45m'] },
  { label: '小时', periods: ['1h', '2h', '3h', '4h'] },
  { label: '长周期', periods: ['1D', '1W', '1M', '1Q', '1Y'] },
] as const;

export const demoPeriodGroups = [{ label: 'K 线周期', periods: ['5m', '1h'] }] as const;

const calendarLabels = { '1D': '日线', '1W': '周线', '1M': '月线', '1Q': '季线', '1Y': '年线' } as const;
const calendarTimeframes = { '1D': 'D', '1W': 'W', '1M': 'M', '1Q': '3M', '1Y': '12M' } as const;
const nativeBySeconds = new Map<number, NativeMarketPeriod>(
  Object.entries(marketPeriods).map(([period, interval]) => [interval, period as NativeMarketPeriod]),
);

export function isCustomMarketPeriod(period: MarketPeriod): period is `${number}m` {
  return !Object.hasOwn(marketPeriods, period);
}

export function normalizeMarketPeriod(value: string): MarketPeriod | undefined {
  const input = value.normalize('NFKC').trim();
  if (Object.hasOwn(marketPeriods, input)) return input as NativeMarketPeriod;
  if (/^1[dDwWqQyY]$/.test(input)) return input.toUpperCase() as NativeMarketPeriod;
  const match = /^(\d+)\s*(m|min|分|分钟|[hH]|小时)?$/.exec(input);
  if (!match) return;
  const minutes = Number(match[1]) * (/^(h|小时)$/i.test(match[2] ?? '') ? 60 : 1);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) return;
  return nativeBySeconds.get(minutes * 60) ?? `${minutes}m`;
}

export function marketPeriodSeconds(period: MarketPeriod): number {
  return isCustomMarketPeriod(period) ? Number(period.slice(0, -1)) * 60 : marketPeriods[period];
}

export function marketPeriodTimeframe(period: MarketPeriod): string {
  if (Object.hasOwn(calendarTimeframes, period)) return calendarTimeframes[period as keyof typeof calendarTimeframes];
  return String(marketPeriodSeconds(period) / 60);
}

export function marketPeriodLabel(period: MarketPeriod, short = false): string {
  if (short) {
    if (Object.hasOwn(calendarLabels, period)) return calendarLabels[period as keyof typeof calendarLabels].slice(0, 1);
    return `${period.slice(0, -1)} ${period.endsWith('h') ? '时' : '分'}`;
  }
  if (Object.hasOwn(calendarLabels, period)) return calendarLabels[period as keyof typeof calendarLabels];
  return `${period.slice(0, -1)} ${period.endsWith('h') ? '小时' : '分钟'}`;
}

const sourcePeriods = ['30m', '15m', '10m', '5m', '3m', '2m', '1m'] as const;

export function sourceMarketPeriod(period: MarketPeriod): NativeMarketPeriod {
  if (!isCustomMarketPeriod(period)) return period;
  return sourcePeriods.find((source) => marketPeriodSeconds(period) % marketPeriods[source] === 0) ?? '1m';
}
