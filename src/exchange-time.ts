import type { Candle, Dataset } from './data';

export interface ChartClock {
  readonly zone: 'UTC' | 'America/New_York' | 'Asia/Hong_Kong' | 'Asia/Shanghai' | 'Asia/Singapore';
  readonly label: string;
  readonly short: string;
}

export interface ChartTimeAxes {
  local: boolean;
  beijing: boolean;
}

export const utcClock: ChartClock = { zone: 'UTC', label: 'UTC+00:00', short: 'UTC' };
export const beijingClock: ChartClock = { zone: 'Asia/Shanghai', label: '北京时间', short: 'UTC+8' };
const newYorkClock: ChartClock = { zone: 'America/New_York', label: '美东时间', short: 'ET' };
const marketClocks: Record<string, ChartClock> = {
  US: newYorkClock,
  HK: { zone: 'Asia/Hong_Kong', label: '香港时间', short: 'HKT' },
  SH: beijingClock,
  SZ: beijingClock,
  SG: { zone: 'Asia/Singapore', label: '新加坡时间', short: 'SGT' },
};

export function exchangeClock({ name, source, demo, pineTimeframe, marketTradeSessions }: Dataset): ChartClock {
  // Offline files and synthetic data use their source timestamps, even if a file is named after a ticker.
  if (source === 'csv' || demo || (!pineTimeframe && !marketTradeSessions)) return utcClock;
  return marketClock(name);
}

export function marketClock(symbol: string): ChartClock {
  const market = /\.(US|HK|SH|SZ|SG)$/i.exec(symbol)?.[1];
  return market ? marketClocks[market.toUpperCase()] : utcClock;
}

export function chartClocks(dataset: Dataset, axes: ChartTimeAxes): readonly ChartClock[] {
  const local = exchangeClock(dataset);
  if (!axes.beijing) return [local];
  if (!axes.local) return [beijingClock];
  return local.zone === beijingClock.zone ? [local] : [local, beijingClock];
}

const formatters = new Map<ChartClock['zone'], Intl.DateTimeFormat>();

export function chartTimeValue(time: number, clock: ChartClock): string {
  const date = new Date(time * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  if (clock.zone === 'UTC') return date.toISOString().slice(0, 19);
  let format = formatters.get(clock.zone);
  if (!format) {
    format = new Intl.DateTimeFormat('sv-SE', {
      timeZone: clock.zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatters.set(clock.zone, format);
  }
  return format.format(date).replace(' ', 'T');
}

export function chartTimeLabel(time: number, clock: ChartClock, showSeconds = false): string {
  const value = chartTimeValue(time, clock);
  return value ? `${value.slice(0, showSeconds ? 19 : 16).replace('T', ' ')} ${clock.short}` : '';
}

export function chartTradingDate(dataset: Pick<Dataset, 'interval' | 'marketTradeSessions'>,
  bar: Pick<Candle, 'time' | 'tradeSession'>, clock: ChartClock) {
  const day = 86_400;
  if (dataset.interval >= day || clock.zone === 'UTC') return Math.floor(bar.time / day) * day;
  const local = chartTimeValue(bar.time, clock);
  const date = Date.parse(`${local.slice(0, 10)}T00:00:00Z`) / 1000;
  const overnight = bar.tradeSession === 'overnight' || (bar.tradeSession === undefined && dataset.marketTradeSessions === 'all');
  return clock.zone === 'America/New_York' && overnight && local.slice(11, 16) >= '20:00' ? date + day : date;
}

export function chartLocalTime(value: string, clock: ChartClock): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return;
  const wallTime = Date.parse(`${value}:00Z`) / 1000;
  if (chartTimeValue(wallTime, utcClock).slice(0, 16) !== value) return;
  if (clock.zone === 'UTC') return wallTime;
  // Try offsets on both sides of a possible DST transition. Skipped wall times have no match.
  for (const sample of [wallTime - 86400, wallTime + 86400]) {
    const offset = Date.parse(`${chartTimeValue(sample, clock)}Z`) / 1000 - sample;
    const instant = wallTime - offset;
    if (chartTimeValue(instant, clock).slice(0, 16) === value) return instant;
  }
}

