import Papa from 'papaparse';
import type { UTCTimestamp } from 'lightweight-charts';

export type TradeSession = 'regular' | 'pre' | 'post' | 'overnight';
export type MarketTradeSessions = 'intraday' | 'all';

export interface Candle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tradeSession?: TradeSession;
  periodEnd?: UTCTimestamp;
}

export function sameCandle(first: Candle | undefined, second: Candle) {
  return first?.time === second.time && first.open === second.open && first.high === second.high
    && first.low === second.low && first.close === second.close && first.volume === second.volume
    && first.tradeSession === second.tradeSession && first.periodEnd === second.periodEnd;
}

export function sameCandles(first: readonly Candle[], second: readonly Candle[]) {
  return first.length === second.length && first.every((bar, index) => sameCandle(bar, second[index]));
}

export interface StockDataProvenance {
  source: 'tencent' | 'yahoo';
  ticker: string;
  currency: string;
  priceBasis: 'unadjusted' | 'splitAdjusted';
  batchId?: string;
}

export function sameStockData(a?: StockDataProvenance, b?: StockDataProvenance) {
  return a?.source === b?.source && a?.ticker === b?.ticker
    && a?.currency === b?.currency && a?.priceBasis === b?.priceBasis && a?.batchId === b?.batchId;
}

export interface Dataset {
  name: string;
  source?: 'csv';
  stockData?: StockDataProvenance;
  candles: Candle[];
  interval: number;
  hasVolume: boolean;
  demo?: boolean;
  pineTimeframe?: string;
  cadenceLabel?: string;
  marketTradeSessions?: MarketTradeSessions;
  priceBasis?: 'forward';
  priceBasisAsOf?: number;
  priceBasisSnapshot?: string;
}

export const maxBars = 30_000;

export function makeDemo(interval: 300 | 3600 = 3600): Dataset {
  const start = Date.UTC(2026, 10, 20) / 1000;
  const times: number[] = [];
  if (interval === 3600) {
    for (let index = 0; index < 336; index++) times.push(start + index * interval);
  } else {
    const firstDay = Date.UTC(2026, 7, 31) / 1000;
    for (let day = 0; day < 91; day++) {
      if (day % 7 >= 5) continue;
      const sessionOpen = firstDay + day * 86400 + 14.5 * 3600;
      for (let index = 0; index < 78; index++) times.push(sessionOpen + index * interval);
    }
  }
  let seed = 315;
  let price = 102;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rangeScale = interval === 3600 ? 1 : 0.3;

  const candles = times.map((time, index) => {
    const open = price;
    const phase = index * 336 / times.length;
    const drift = phase < 74 ? 0.17 : phase < 153 ? -0.1 : phase < 258 ? 0.23 : -0.035;
    const close = open + (drift + Math.cos(index / 7) * 0.44 + (random() - 0.5) * 1.8) * rangeScale;
    const high = Math.max(open, close) + random() * 0.9 * rangeScale;
    const low = Math.min(open, close) - random() * 0.9 * rangeScale;
    const volume = Math.round(1000 + random() * 2500 + Math.abs(close - open) * 2200);
    price = close;
    return { time: time as UTCTimestamp, open, high, low, close, volume };
  });

  return { name: interval === 3600 ? '模拟行情' : '模拟行情（5 分钟）', candles, interval, hasVolume: true, demo: true };
}

function parseTime(value: string): UTCTimestamp {
  const date = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value);
  let seconds = Number.NaN;
  if (/^\d{10}(?:\.\d+)?$/.test(value)) seconds = Number(value);
  if (/^\d{13}$/.test(value)) seconds = Number(value) / 1000;
  if (date) {
    const day = new Date(`${date[1]}T00:00:00Z`);
    if (Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date[1]) {
      const iso = value.replace(' ', 'T');
      const withZone = iso.length === 10 || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`;
      seconds = Date.parse(withZone) / 1000;
    }
  }
  if (!Number.isFinite(seconds)) throw new Error('时间须使用 Unix 秒／毫秒或 ISO 日期时间');
  return Math.floor(seconds) as UTCTimestamp;
}

function numberField(row: Record<string, string>, name: string) {
  const raw = row[name]?.trim();
  const value = raw ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value)) throw new Error(`${name} 须为数字`);
  return value;
}

export function readDataset(csv: string, fileName: string): Dataset {
  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.trim().toLowerCase(),
  });
  if (parsed.errors.length) {
    const row = parsed.errors[0].row;
    throw new Error(row === undefined ? 'CSV 格式有误' : `CSV 格式有误（第 ${row + 2} 行附近）`);
  }

  const fields = parsed.meta.fields ?? [];
  const timeField = ['time', 'timestamp', 'date'].find((name) => fields.includes(name));
  const hasVolume = fields.includes('volume');
  if (!timeField || !['open', 'high', 'low', 'close'].every((name) => fields.includes(name))) {
    throw new Error('CSV 需要 time（或 timestamp / date）、open、high、low、close 列，volume 可选');
  }
  if (parsed.data.length < 2 || parsed.data.length > maxBars) throw new Error(`请导入 2 至 ${maxBars.toLocaleString()} 根 K 线`);

  const candles = parsed.data.map((row, index) => {
    try {
      const time = parseTime(row[timeField]?.trim() ?? '');
      const open = numberField(row, 'open');
      const high = numberField(row, 'high');
      const low = numberField(row, 'low');
      const close = numberField(row, 'close');
      const volume = hasVolume ? numberField(row, 'volume') : NaN;
      if (high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) {
        throw new Error('最高价、最低价或成交量超出合法范围');
      }
      return { time, open, high, low, close, volume };
    } catch (error) {
      throw new Error(`第 ${index + 2} 行 · ${(error as Error).message}`);
    }
  }).sort((a, b) => a.time - b.time);

  const intervals = new Map<number, number>();
  for (let index = 1; index < candles.length; index++) {
    const delta = candles[index].time - candles[index - 1].time;
    if (!delta) throw new Error('CSV 包含重复的 K 线时间');
    intervals.set(delta, (intervals.get(delta) ?? 0) + 1);
  }
  const [[interval]] = [...intervals].sort(([a, countA], [b, countB]) => countB - countA || a - b);
  return { name: fileName.replace(/\.csv$/i, ''), candles, interval, hasVolume };
}
