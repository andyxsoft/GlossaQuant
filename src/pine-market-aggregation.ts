import type { Candle, Dataset, TradeSession } from './data';
import { marketClock } from './exchange-time';
import { marketPeriods } from './market-periods';
import { pineMarketBarBounds, pineMarketSessionBounds, type PineMarketCalendar, type PineMarketTimeOptions } from './pine-market-time';

export interface PineMarketAggregation {
  bars: Candle[];
  /** Incomplete observed windows and gaps between observations in a single phase. */
  incomplete: number;
}

interface Window {
  time: Candle['time'];
  periodEnd: Candle['time'];
  sessionOpen: number;
  phase: TradeSession;
  coveredThrough: number;
  complete: boolean;
  candle?: Candle;
}

const nativeIntervals = new Set<number>(Object.values(marketPeriods));

function usableCandle(bar: Candle, hasVolume: boolean) {
  return [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)
    && bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close)
    && (!hasVolume || (Number.isFinite(bar.volume) && bar.volume >= 0));
}

/** Use only the confirmed, same-symbol source received by the current execution. */
export function aggregatePineMarket(dataset: Dataset, symbol: string, timeframe: string,
  calendar?: PineMarketCalendar): PineMarketAggregation {
  const interval = /^\d{1,3}$/.test(timeframe) ? Number(timeframe) * 60 : 0;
  if (!interval || interval > 240 * 60) throw new Error(`当前长桥样本仅支持按交易时段合成分钟或小时周期，无法合成 ${timeframe}`);
  if (!Number.isSafeInteger(dataset.interval) || dataset.interval <= 0 || dataset.interval >= interval
    || interval % dataset.interval !== 0) {
    throw new Error(`当前长桥 K 线无法完整合成 ${timeframe} 周期`);
  }
  if (dataset.demo || dataset.name !== symbol || marketClock(symbol).zone === 'UTC') {
    throw new Error('跨周期计算需要相同长桥标的的行情样本');
  }

  const output: PineMarketAggregation = { bars: [], incomplete: 0 };
  const target = { ...dataset, interval, pineTimeframe: String(interval / 60) };
  const native = nativeIntervals.has(interval);
  const options = { source: 'longbridge', calendar } satisfies PineMarketTimeOptions;
  let window: Window | undefined;
  let lastSourceTime = -Infinity;

  function finish() {
    if (!window) return;
    if (window.complete && window.coveredThrough === window.periodEnd && window.candle) output.bars.push(window.candle);
    else output.incomplete++;
  }

  for (const bar of dataset.candles) {
    if (!Number.isSafeInteger(bar.time) || bar.time <= lastSourceTime) throw new Error('长桥 K 线时间必须严格递增');
    lastSourceTime = bar.time;
    const session = pineMarketSessionBounds(dataset, bar, options);
    if (!session) continue;
    const time = (session.open + Math.floor((bar.time - session.open) / interval) * interval) as Candle['time'];
    if (time < session.open || bar.time < time || bar.time >= session.close) continue;
    const close = native ? pineMarketBarBounds(target, { time, tradeSession: session.phase }, options)?.close
      : Math.min(time + interval, session.close);
    if (close === undefined || bar.time >= close) continue;
    const periodEnd = close as Candle['time'];
    if (window?.time !== time || window.periodEnd !== periodEnd || window.phase !== session.phase) {
      finish();
      if (window?.sessionOpen === session.open && window.phase === session.phase) {
        // Only the gap between observations inside a single phase proves missing windows.
        output.incomplete += Math.max(0, Math.floor((time - window.time) / interval) - 1);
      }
      window = { time, periodEnd, sessionOpen: session.open, phase: session.phase, coveredThrough: time, complete: true };
    }
    const source = pineMarketBarBounds(dataset, bar, options);
    if (!source || source.open !== bar.time || source.close <= source.open || source.close > periodEnd
      || !usableCandle(bar, dataset.hasVolume)) {
      window.complete = false;
      continue;
    }
    // An upper bound is safe for delaying a read, but cannot prove coverage. In
    // particular, a final pre-13:00 hourly candle may have been clipped on a half day.
    if (!source.exact || source.open !== window.coveredThrough) window.complete = false;
    window.coveredThrough = source.close;
    if (!window.candle) {
      window.candle = { time, periodEnd, tradeSession: session.phase, open: bar.open, high: bar.high,
        low: bar.low, close: bar.close, volume: dataset.hasVolume ? bar.volume : NaN };
    } else {
      const aggregate = window.candle;
      aggregate.high = Math.max(aggregate.high, bar.high);
      aggregate.low = Math.min(aggregate.low, bar.low);
      aggregate.close = bar.close;
      if (dataset.hasVolume) aggregate.volume += bar.volume;
      if (dataset.hasVolume && !Number.isFinite(aggregate.volume)) window.complete = false;
    }
  }

  finish();
  return output;
}
