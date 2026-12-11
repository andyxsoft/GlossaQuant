import { translateLabel } from './i18n';

const ranges = {
  '1M': { months: 1, label: ['近 1 个月', 'Last month'] },
  '3M': { months: 3, label: ['近 3 个月', 'Last 3 months'] },
  '6M': { months: 6, label: ['近 6 个月', 'Last 6 months'] },
  '1Y': { months: 12, label: ['近 1 年', 'Last year'] },
  '3Y': { months: 36, label: ['近 3 年', 'Last 3 years'] },
  all: { months: 0, label: ['全部可用数据', 'All available data'] },
} as const;

export type BacktestSampleRange = keyof typeof ranges;
export const defaultBacktestSampleRange: BacktestSampleRange = '1Y';

export function isBacktestSampleRange(value: unknown): value is BacktestSampleRange {
  return typeof value === 'string' && Object.hasOwn(ranges, value);
}

export const visibleBacktestRange = 'visible';

export function fillBacktestRangeOptions(select: HTMLSelectElement, custom = false, visible = false) {
  const selected = select.value;
  select.replaceChildren(
    ...(visible ? [new Option(translateLabel(['当前图表可见区间', 'Visible chart range']), visibleBacktestRange)] : []),
    ...(custom ? [new Option(translateLabel(['自定义日期', 'Custom dates']), '')] : []),
    ...Object.entries(ranges).map(([value, { label }]) => new Option(translateLabel(label), value)),
  );
  if (isBacktestSampleRange(selected) || (custom && selected === '') || (visible && selected === visibleBacktestRange)) select.value = selected;
}

export function backtestSampleDates(range: BacktestSampleRange, first?: string, last?: string) {
  const through = last?.slice(0, 10) ?? '';
  const earliest = first?.slice(0, 10) ?? '';
  if (!through || range === 'all') return { from: earliest, through };
  const start = new Date(through + 'T00:00:00Z');
  if (!Number.isFinite(start.getTime())) return { from: earliest, through: '' };
  const day = start.getUTCDate();
  start.setUTCMonth(start.getUTCMonth() - ranges[range].months, 1);
  const monthEnd = new Date(start);
  monthEnd.setUTCMonth(start.getUTCMonth() + 1, 0);
  start.setUTCDate(Math.min(day, monthEnd.getUTCDate()));
  const from = start.toISOString().slice(0, 10);
  return { from: from < earliest ? earliest : from, through };
}
