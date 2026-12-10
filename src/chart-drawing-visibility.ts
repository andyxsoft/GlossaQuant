import { marketPeriods } from './market-periods';

export const drawingPeriodBands = ['seconds', 'minutes', 'hours', 'days', 'weeks', 'months', 'quarters', 'years'] as const;
export type DrawingPeriodBand = typeof drawingPeriodBands[number];

export interface DrawingVisibility {
  from?: number;
  through?: number;
  bands?: readonly DrawingPeriodBand[];
}

const bandStart: Record<DrawingPeriodBand, number> = {
  seconds: 1,
  minutes: marketPeriods['1m'],
  hours: marketPeriods['1h'],
  days: marketPeriods['1D'],
  weeks: marketPeriods['1W'],
  months: marketPeriods['1M'],
  quarters: marketPeriods['1Q'],
  years: marketPeriods['1Y'],
};

const units: readonly { band: DrawingPeriodBand; label: string; aliases: readonly string[] }[] = [
  { band: 'years', label: 'Y', aliases: ['y', 'yr', 'year', 'years', '年'] },
  { band: 'months', label: 'M', aliases: ['mo', 'month', 'months', '月', '个月', '個月'] },
  { band: 'quarters', label: 'Q', aliases: ['q', 'quarter', 'quarters', '季', '季度'] },
  { band: 'weeks', label: 'W', aliases: ['w', 'wk', 'week', 'weeks', '周', '週'] },
  { band: 'days', label: 'D', aliases: ['d', 'day', 'days', '天', '日'] },
  { band: 'hours', label: 'h', aliases: ['H', 'hr', 'hour', 'hours', '时', '時', '小时', '小時'] },
  { band: 'minutes', label: 'm', aliases: ['min', 'minute', 'minutes', '分', '分钟', '分鐘'] },
  { band: 'seconds', label: 's', aliases: ['S', 'sec', 'second', 'seconds', '秒'] },
];

const secondsBySuffix = new Map<string, number>([['', 1]]);
for (const { band, label, aliases } of units) {
  for (const suffix of [label, ...aliases]) secondsBySuffix.set(suffix, bandStart[band]);
}

function validDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseDrawingPeriod(value: unknown): number | undefined {
  if (validDuration(value)) return value;
  if (typeof value !== 'string') return;
  const match = /^(\d+)\s*([a-zA-Z\u3400-\u9fff]*)$/.exec(value.normalize('NFKC').trim());
  if (!match) return;
  const [, amount, suffix] = match;
  const scale = secondsBySuffix.get(suffix) ?? secondsBySuffix.get(suffix.toLowerCase());
  if (scale === undefined) return;
  const seconds = Number(amount) * scale;
  return validDuration(seconds) ? seconds : undefined;
}

export function formatDrawingPeriod(seconds?: number): string {
  if (!validDuration(seconds)) return '';
  for (const { band, label } of units) {
    const size = bandStart[band];
    if (seconds % size === 0) return `${seconds / size}${label}`;
  }
  return '';
}

export function drawingVisibilityHasIntervals({ from = 1, through = Number.MAX_SAFE_INTEGER, bands }: DrawingVisibility): boolean {
  if (!bands) return from <= through;
  return drawingPeriodBands.some((band, index) => {
    const next = drawingPeriodBands[index + 1];
    const bandEnd = next ? bandStart[next] - 1 : Number.MAX_SAFE_INTEGER;
    return bands.includes(band) && Math.max(from, bandStart[band]) <= Math.min(through, bandEnd);
  });
}

export function readDrawingVisibility(value: unknown): DrawingVisibility | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
  const { from, through, bands } = value as { from?: unknown; through?: unknown; bands?: unknown };
  if (from !== undefined && !validDuration(from)) return;
  if (through !== undefined && !validDuration(through)) return;
  if (from !== undefined && through !== undefined && from > through) return;

  const visibility: DrawingVisibility = {};
  if (from !== undefined && from > 1) visibility.from = from;
  if (through !== undefined && through < Number.MAX_SAFE_INTEGER) visibility.through = through;
  if (bands !== undefined) {
    if (!Array.isArray(bands) || !bands.length) return;
    const unique = new Set(bands as unknown[]);
    const canonical = drawingPeriodBands.filter((band) => unique.has(band));
    if (unique.size !== canonical.length) return;
    if (canonical.length !== drawingPeriodBands.length) visibility.bands = canonical;
  }
  return Object.keys(visibility).length && drawingVisibilityHasIntervals(visibility) ? visibility : undefined;
}

export function sameDrawingVisibility(a?: DrawingVisibility, b?: DrawingVisibility): boolean {
  if (a === b) return true;
  const first = readDrawingVisibility(a);
  const second = readDrawingVisibility(b);
  return first?.from === second?.from && first?.through === second?.through
    && first?.bands?.join(',') === second?.bands?.join(',');
}

export function drawingVisibleAt(rule?: DrawingVisibility, interval?: number): boolean {
  if (!rule || !validDuration(interval)) return true;
  if (interval < (rule.from ?? 1) || interval > (rule.through ?? Number.MAX_SAFE_INTEGER)) return false;
  if (!rule.bands) return true;
  for (let index = drawingPeriodBands.length - 1; index >= 0; index--) {
    const band = drawingPeriodBands[index];
    if (interval >= bandStart[band]) return rule.bands.includes(band);
  }
  return true;
}
