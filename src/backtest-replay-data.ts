import type { Dataset } from './data';
import type { BacktestRiskEvent, StrategyResult } from './pine';

export type TradeFill = { kind: 'entry' | 'exit'; time: number; price: number; size: number };

export function strategyFills(strategy: StrategyResult) {
  const fills: TradeFill[] = [];
  for (const trade of [...strategy.closedTrades, ...strategy.openTrades]) {
    fills.push({ kind: 'entry', time: trade.entryTime, price: trade.entryPrice, size: trade.size });
  }
  for (const trade of strategy.closedTrades) {
    fills.push({ kind: 'exit', time: trade.exitTime, price: trade.exitPrice, size: -trade.size });
  }
  return fills.filter(fill => Number.isFinite(fill.price) && Number.isFinite(fill.size) && fill.size !== 0);
}

export function replayModel(dataset: Dataset, strategy: StrategyResult) {
  const end = strategy.scoringWindow?.through ?? Infinity;
  const candles = dataset.candles.filter(({ time }) => time <= end);
  const fills = new Map<number, TradeFill[]>();
  for (const fill of strategyFills(strategy)) {
    const group = fills.get(fill.time);
    if (group) group.push(fill);
    else fills.set(fill.time, [fill]);
  }

  const risks = new Map<number, BacktestRiskEvent[]>();
  for (const event of strategy.riskEvents ?? []) {
    const group = risks.get(event.time);
    if (group) group.push(event);
    else risks.set(event.time, [event]);
  }

  const equity = new Map(strategy.equity.map(({ time, value }) => [time, value]));
  let position = 0;
  let peak = strategy.initialCapital;
  return { name: dataset.name, interval: dataset.interval, hasVolume: dataset.hasVolume, currency: strategy.currency, frames: candles.map(candle => {
    const moves = fills.get(candle.time) ?? [];
    for (const { size } of moves) position += size;
    const warmup = candle.time < (strategy.scoringWindow?.from ?? -Infinity);
    const value = warmup ? strategy.initialCapital : equity.get(candle.time);
    const profit = value === undefined ? undefined : value - strategy.initialCapital;
    if (value !== undefined) peak = Math.max(peak, value);
    const drawdown = value === undefined || peak <= 0 ? undefined : 1 - value / peak;
    return { candle: { ...candle }, warmup, position, equity: value, profit, drawdown, fills: moves, risks: risks.get(candle.time) ?? [] };
  }) };
}
