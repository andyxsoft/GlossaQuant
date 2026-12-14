import { aggregateCandles, type IProvider, type ISymbolInfo, type Kline } from 'pinets';
import type { Dataset } from './data';
import { exchangeClock } from './exchange-time';
import { aggregatePineMarket } from './pine-market-aggregation';
import { pineMarketBarBounds } from './pine-market-time';

const symbol = '__WORKBENCH_CSV__';
export const localTicker = `LOCAL:${symbol}`;

const daySeconds = 86_400;
const units = { S: 1, D: daySeconds, W: daySeconds * 7, M: 2_628_003 } as const;

export function parsePineMarketPeriod(value: string) {
  const match = /^(\d+)?([SDWM]?)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const count = Number(match[1] ?? 1);
  const unit = match[2] as keyof typeof units | '';
  if (!Number.isSafeInteger(count) || count < 1 || (!match[1] && unit === 'S')) return;
  return { key: unit && unit !== 'S' && count === 1 ? unit : `${count}${unit}`,
    unit, seconds: count * (unit ? units[unit] : 60) };
}

export function localTimeframe(interval: number) {
  if (interval === daySeconds * 7) return 'W';
  if (interval % daySeconds === 0) return interval === daySeconds ? 'D' : `${interval / daySeconds}D`;
  return interval % 60 === 0 ? `${interval / 60}` : `${interval}S`;
}

export function isLongbridgePineDataset(dataset: Dataset) {
  return !dataset.demo && Boolean(dataset.pineTimeframe) && exchangeClock(dataset).zone !== 'UTC';
}

export function candleData(dataset: Dataset): Kline[] {
  const monthTimeframe = /^(\d{0,2})M$/.exec(dataset.pineTimeframe ?? '');
  const months = monthTimeframe ? Number(monthTimeframe[1] || 1) : 0;
  const useIntradaySchedule = isLongbridgePineDataset(dataset) && dataset.interval < daySeconds;
  return dataset.candles.map(({ time, periodEnd, ...bar }) => {
    const openTime = time * 1000;
    const start = months ? new Date(openTime) : undefined;
    const bounds = useIntradaySchedule ? pineMarketBarBounds(dataset, { time, periodEnd, tradeSession: bar.tradeSession }, { source: 'longbridge' }) : undefined;
    const closeTime = bounds ? bounds.close * 1000 : periodEnd !== undefined ? periodEnd * 1000 - 1
      : start ? Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1) - 1 : (time + dataset.interval) * 1000 - 1;
    return { ...bar, openTime, closeTime, quoteAssetVolume: NaN, numberOfTrades: NaN,
      takerBuyBaseAssetVolume: NaN, takerBuyQuoteAssetVolume: NaN, ignore: 0 };
  });
}

export class LocalPineMarket implements IProvider {
  readonly warnings = new Set<string>();
  readonly longbridge: boolean;
  private readonly candles: Kline[];
  private readonly periods = new Map<string, Kline[]>();

  constructor(private readonly dataset: Dataset, private readonly timeframe: string, private readonly tickSize?: number,
    private readonly forming = false) {
    this.candles = candleData(dataset);
    this.longbridge = isLongbridgePineDataset(dataset);
  }

  configure() { /* All data comes from the selected sample. */ }

  get lastCloseTime() { return this.candles.at(-1)?.closeTime; }

  async getSymbolInfo(): Promise<ISymbolInfo> {
    const clock = this.longbridge ? exchangeClock(this.dataset) : undefined;
    const name = this.longbridge || this.dataset.source === 'csv' ? this.dataset.name : symbol;
    return { tickerid: localTicker, main_tickerid: localTicker, ticker: name, prefix: 'LOCAL',
      root: name, description: this.dataset.name, timezone: clock?.zone ?? 'UTC', mintick: this.tickSize } as ISymbolInfo;
  }

  cacheSymbol(requested: unknown) {
    if (requested === '' || requested === localTicker || requested === symbol) return symbol;
    if (this.longbridge && requested === this.dataset.name) return this.dataset.name;
  }

  confirmedMarketSeries(timeframe: string) {
    const target = parsePineMarketPeriod(timeframe);
    const base = parsePineMarketPeriod(this.timeframe);
    if (!target || !base) throw new Error(`当前无法读取 ${timeframe} 周期`);
    if (target.key === base.key) return this.candles;
    const previous = this.periods.get(target.key);
    if (previous) return previous;
    if (this.dataset.priceBasis === 'forward') throw new Error('前复权图表暂时无法合成跨周期行情');
    // The forming base candle must not complete a higher timeframe early.
    const prefix = this.forming ? { ...this.dataset, candles: this.dataset.candles.slice(0, -1) } : this.dataset;
    const { bars, incomplete } = aggregatePineMarket(prefix, this.dataset.name, target.key);
    this.warnings.add('跨周期数据按当前长桥样本及交易时段合成，已收盘完整周期才参与计算。');
    if (incomplete) this.warnings.add('当前样本中的不完整高周期已略过。');
    const candles = candleData({ ...this.dataset, interval: target.seconds, pineTimeframe: target.key, candles: bars });
    this.periods.set(target.key, candles);
    return candles;
  }

  async getMarketData(tickerId: string, timeframe: string, limit?: number, start?: number, end?: number): Promise<Kline[]> {
    if (this.cacheSymbol(tickerId) === undefined) throw new Error(`当前行情样本不包含标的 ${tickerId}`);
    if (this.longbridge) {
      const candles = this.confirmedMarketSeries(timeframe);
      const target = parsePineMarketPeriod(timeframe);
      const same = target?.key === parsePineMarketPeriod(this.timeframe)?.key;
      const window = start === undefined && end === undefined ? candles : candles.filter((bar) =>
        (start === undefined || (same ? bar.openTime : bar.closeTime) >= start) && (end === undefined || bar.closeTime <= end));
      return limit ? window.slice(-limit) : window;
    }
    const target = parsePineMarketPeriod(timeframe);
    const base = parsePineMarketPeriod(this.timeframe);
    if (!target || !base) throw new Error(`当前无法读取 ${timeframe} 周期`);

    const last = this.candles.at(-1);
    const source = last && end !== undefined && end < last.closeTime
      ? this.candles.filter((bar) => bar.closeTime <= end) : this.candles;
    if (target.key === base.key) {
      const window = start === undefined ? source : source.filter((bar) => bar.openTime >= start);
      return limit ? window.slice(-limit) : window;
    }
    if (target.seconds < this.dataset.interval) throw new Error(`当前 CSV 缺少 ${timeframe} 周期的细分 K 线`);
    if (target.unit !== 'M' && target.unit !== 'W' && target.unit !== 'D' && target.seconds % this.dataset.interval !== 0) {
      throw new Error(`原始 K 线无法完整合成 ${timeframe} 周期`);
    }

    this.warnings.add('较高周期按 UTC 由当前 CSV 合成。交易时段和行情缺口可能与源平台有差异。');
    const cacheable = source === this.candles;
    let candles = cacheable ? this.periods.get(target.key) : undefined;
    if (!candles) {
      const grouped = aggregateCandles(source, target.key, base.key, { calendarGrid: true });
      candles = [];
      let sourceIndex = 0;
      for (const bar of grouped) {
        const closeTime = bar.closeTime - 1;
        while (sourceIndex < source.length && source[sourceIndex].openTime <= closeTime) {
          if (source[sourceIndex].closeTime > closeTime) throw new Error(`原始 K 线跨越 ${timeframe} 周期的 UTC 边界`);
          sourceIndex++;
        }
        candles.push({ ...bar, closeTime });
      }
      if (cacheable) this.periods.set(target.key, candles);
    }

    // PineTS returns developing HTF values on a realtime bar even with lookahead_off.
    // Keep alignment buckets for closed inputs and hide this one when the last input is still open.
    const openBar = last && last.closeTime > Date.now() ? last.openTime : undefined;
    const range = candles.filter((bar) => (start === undefined || bar.closeTime >= start)
      && (openBar === undefined || openBar < bar.openTime || openBar > bar.closeTime));
    return limit ? range.slice(-limit) : range;
  }
}
