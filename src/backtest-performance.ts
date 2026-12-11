import type { ScoringWindow, StrategyResult } from './pine';

interface PerformancePoint { time: number; value: number }
interface MarketClose { time: number; close: number }
const maxUtcSeconds = 8_640_000_000_000;

export interface EvaluationRequest {
  score_from: string;
  score_to?: string;
  training_from?: string;
  training_to?: string;
  warmup_bars?: number;
}

export interface ResearchEvaluation {
  requested: EvaluationRequest;
  scoring: ScoringWindow & { bars: number };
  warmup?: ScoringWindow & { bars: number };
}

export interface BacktestPerformance {
  scoringWindow?: ScoringWindow;
  initialCapital?: number;
  equity: readonly PerformancePoint[];
  benchmark: readonly PerformancePoint[];
  drawdown: readonly PerformancePoint[];
  strategyReturn?: number;
  benchmarkReturn?: number;
  excessReturn?: number;
  maxCloseDrawdown?: number;
}

export function performanceReturn(value: number, capital: number) {
  if (!Number.isFinite(capital) || capital <= 0) return;
  const percent = (value / capital - 1) * 100;
  return Number.isFinite(percent) ? percent : undefined;
}

function closingEquity(points: readonly PerformancePoint[]) {
  const byTime = new Map<number, PerformancePoint>();
  for (const point of points) {
    if (point && Number.isSafeInteger(point.time) && Math.abs(point.time) <= maxUtcSeconds && Number.isFinite(point.value)) {
      byTime.set(point.time, point);
    }
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function buyAndHold(candles: readonly MarketClose[], equity: readonly PerformancePoint[], capital: number) {
  const first = candles[0];
  if (!first || candles.length < 2 || candles.length !== equity.length) return [];
  const points: PerformancePoint[] = [];
  for (const [index, bar] of candles.entries()) {
    if (!bar || bar.time !== equity[index].time || !Number.isFinite(bar.close) || bar.close <= 0) return [];
    const value = capital * (bar.close / first.close);
    if (!Number.isFinite(value)) return [];
    points.push({ time: bar.time, value });
  }
  return points;
}

export function backtestBenchmarkMetrics(performance?: BacktestPerformance) {
  if (performance?.benchmarkReturn === undefined || performance.excessReturn === undefined) return [];
  return [
    { label: '买入持有收益率', value: performance.benchmarkReturn, unit: 'percent' },
    { label: '相对基准收益', value: performance.excessReturn, unit: 'points' },
  ] as const;
}

export function buildBacktestPerformance(dataset: { candles: readonly MarketClose[] },
  result: Pick<StrategyResult, 'equity' | 'initialCapital' | 'scoringWindow'>): BacktestPerformance {
  const scoringWindow = result.scoringWindow;
  const includes = ({ time }: { time: number }) => !scoringWindow || (time >= scoringWindow.from && time <= scoringWindow.through);
  const equity = closingEquity(result.equity ?? []).filter(includes);
  const capital = result.initialCapital;
  if (!Number.isFinite(capital) || capital <= 0) return { equity, benchmark: [], drawdown: [] };

  let peak = capital;
  let maxCloseDrawdown: number | undefined;
  const drawdown: PerformancePoint[] = [];
  for (const point of equity) {
    peak = Math.max(peak, point.value);
    const value = performanceReturn(point.value, peak);
    if (value === undefined) continue;
    drawdown.push({ time: point.time, value });
    maxCloseDrawdown = Math.max(maxCloseDrawdown ?? 0, -value);
  }
  const benchmark = buyAndHold(scoringWindow ? dataset.candles.filter(includes) : dataset.candles, equity, capital);
  const finalEquity = equity.at(-1)?.value;
  const finalBenchmark = benchmark.at(-1)?.value;
  const strategyReturn = finalEquity === undefined ? undefined : performanceReturn(finalEquity, capital);
  const benchmarkReturn = finalBenchmark === undefined ? undefined : performanceReturn(finalBenchmark, capital);
  const excess = strategyReturn === undefined || benchmarkReturn === undefined ? undefined : strategyReturn - benchmarkReturn;
  return { initialCapital: capital, equity, benchmark, drawdown, scoringWindow, strategyReturn, benchmarkReturn, maxCloseDrawdown,
    excessReturn: excess !== undefined && Number.isFinite(excess) ? excess : undefined };
}
