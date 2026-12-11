import { performanceReturn, type BacktestPerformance } from './backtest-performance';
import type { Dataset } from './data';
import { chartTradingDate, exchangeClock } from './exchange-time';
import { marketPeriods } from './market-periods';

export type BacktestPeriodSize = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface BacktestPeriod {
  key: string;
  firstDate: string;
  lastDate: string;
  from: number;
  through: number;
  barCount: number;
  strategyReturn?: number;
  benchmarkReturn?: number;
  excessReturn?: number;
}

const orderedSizes: readonly BacktestPeriodSize[] = ['day', 'week', 'month', 'quarter', 'year'];
const maxBarInterval = {
  day: marketPeriods['1D'], week: marketPeriods['1W'], month: marketPeriods['1M'],
  quarter: marketPeriods['1Q'], year: marketPeriods['1Y'],
} as const;

export function backtestPeriodSizes(interval: number) {
  return Number.isFinite(interval) && interval > 0 ? orderedSizes.filter((size) => interval <= maxBarInterval[size]) : [];
}

function periodKey(date: Date, size: BacktestPeriodSize) {
  const label = date.toISOString().split('T')[0];
  const month = date.getUTCMonth();
  switch (size) {
    case 'day': return label;
    case 'week': {
      const monday = new Date(date);
      monday.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
      return Number.isFinite(monday.getTime()) ? monday.toISOString().split('T')[0] : label;
    }
    case 'month': return `${date.getUTCFullYear()}-${String(month + 1).padStart(2, '0')}`;
    case 'quarter': return `${date.getUTCFullYear()}-Q${Math.floor(month / 3) + 1}`;
    case 'year': return String(date.getUTCFullYear());
  }
}

function returnFrom(end?: number, start?: number) {
  return end === undefined || start === undefined ? undefined : performanceReturn(end, start);
}

export function buildBacktestPeriods(dataset: Dataset, performance: BacktestPerformance, size: BacktestPeriodSize): BacktestPeriod[] {
  if (!backtestPeriodSizes(dataset.interval).includes(size) || !performance.equity.length) return [];
  const strategy = new Map(performance.equity.map(({ time, value }) => [time, value]));
  const benchmark = new Map(performance.benchmark.map(({ time, value }) => [time, value]));
  const clock = exchangeClock(dataset);
  const rows: BacktestPeriod[] = [];
  let current: BacktestPeriod | undefined;
  let previousClose: number | undefined;
  let marks = 0;
  let benchmarkMarks = 0;

  function complete() {
    if (!current) return;
    const strategyOpen = previousClose === undefined ? performance.initialCapital : strategy.get(previousClose);
    const benchmarkOpen = previousClose === undefined ? performance.initialCapital : benchmark.get(previousClose);
    const strategyReturn = marks === current.barCount ? returnFrom(strategy.get(current.through), strategyOpen) : undefined;
    const benchmarkReturn = benchmarkMarks === current.barCount ? returnFrom(benchmark.get(current.through), benchmarkOpen) : undefined;
    const excess = strategyReturn === undefined || benchmarkReturn === undefined ? undefined : strategyReturn - benchmarkReturn;
    rows.push({ ...current, strategyReturn, benchmarkReturn,
      excessReturn: excess !== undefined && Number.isFinite(excess) ? excess : undefined });
    previousClose = current.through;
  }

  let lastTime = -Infinity;
  let lastTradingDate = -Infinity;
  for (const bar of dataset.candles) {
    if (!bar || !Number.isSafeInteger(bar.time) || bar.time <= lastTime) return [];
    const score = performance.scoringWindow;
    if (score && (bar.time < score.from || bar.time > score.through)) continue;
    const date = new Date(chartTradingDate(dataset, bar, clock) * 1000);
    const tradingDate = date.getTime();
    if (!Number.isFinite(tradingDate) || tradingDate < lastTradingDate) return [];
    lastTradingDate = tradingDate;
    const key = periodKey(date, size);
    const label = date.toISOString().split('T')[0];
    if (current?.key !== key) {
      complete();
      current = { key, firstDate: label, lastDate: label, from: previousClose ?? bar.time, through: bar.time, barCount: 0 };
      marks = benchmarkMarks = 0;
    }
    current.barCount++;
    current.lastDate = label;
    current.through = lastTime = bar.time;
    if (strategy.has(bar.time)) marks++;
    if (benchmark.has(bar.time)) benchmarkMarks++;
  }
  complete();
  return rows;
}
