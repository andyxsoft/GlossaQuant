import Papa from 'papaparse';
import type { UTCTimestamp } from 'lightweight-charts';
import { maxBars, type Candle, type Dataset } from './data';
import { chartTimeValue, utcClock, type ChartClock } from './exchange-time';
import { translateLabel } from './i18n';
import { marketPeriodLabel, marketPeriods, marketPeriodSeconds, marketPeriodTimeframe, normalizeMarketPeriod, type MarketPeriod } from './market-periods';

export const backtestCsvMaxFileSize = 20_000_000;
export const backtestCsvTimeZones = ['UTC', 'America/New_York', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Singapore'] as const;
export type BacktestCsvTimeZone = typeof backtestCsvTimeZones[number];
export type BacktestCsvTimeBasis = 'bar_open' | 'bar_close' | 'trading_date';
export type BacktestCsvPriceBasis = 'unadjusted' | 'forward' | 'backward' | 'split_adjusted' | 'unknown';

export interface BacktestCsvProvenance {
  file_name: string;
  sha256: string;
  period: MarketPeriod;
  time_basis: BacktestCsvTimeBasis;
  excluded_rows: number;
  symbol?: string;
  time_zone?: string;
  price_basis?: BacktestCsvPriceBasis;
  data_source?: string;
  currency?: string;
  tick_size?: number;
}

export interface BacktestCsvSample { dataset: Dataset; provenance: BacktestCsvProvenance }
export interface BacktestCsvIssue { group?: string; message: string }

const aliases = {
  time: ['time', 'timestamp', 'datetime', 'date', '时间', '日期'],
  open: ['open', '开盘', '开盘价'], high: ['high', '最高', '最高价'],
  low: ['low', '最低', '最低价'], close: ['close', '收盘', '收盘价'],
  volume: ['volume', '成交量'], symbol: ['symbol', 'ticker', '标的', '代码'],
  period: ['timeframe', 'period', '周期'], interval: ['interval_seconds'], status: ['bar_status', 'k线状态'],
  timeBasis: ['time_basis'], timeZone: ['time_zone', 'timezone'], priceBasis: ['price_basis'],
  currency: ['currency'], tickSize: ['tick_size'], dataSource: ['data_source'],
} as const;
export type BacktestCsvColumn = keyof typeof aliases;
export type BacktestCsvMapping = Partial<Record<BacktestCsvColumn, number>>;

interface CsvRow { values: string[]; line: number }
export interface BacktestCsvFile {
  name: string;
  sha256: string;
  columns: string[];
  mapping: BacktestCsvMapping;
  inferredPeriod?: MarketPeriod;
  inferredSymbol?: string;
  rows: CsvRow[];
}

export interface BacktestCsvOptions {
  mapping?: BacktestCsvMapping;
  symbol?: string;
  period?: MarketPeriod;
  timeBasis?: BacktestCsvTimeBasis;
  intradayTimeBasis?: Exclude<BacktestCsvTimeBasis, 'trading_date'>;
  timeZone?: BacktestCsvTimeZone;
  priceBasis?: BacktestCsvPriceBasis;
  currency?: string;
  tickSize?: number;
  requireSymbol?: boolean;
  minimumBars?: 1 | 2;
}

const requiredColumns = ['time', 'open', 'high', 'low', 'close'] as const;
const daySeconds = 86_400;
const knownPeriods = new Map(Object.entries(marketPeriods).map(([period, seconds]) => [seconds as number, period as MarketPeriod]));
const statuses = new Set(['', 'confirmed', 'closed', 'final', '已收盘', '已确认']);
const unclosed = new Set(['provisional', 'unconfirmed', 'open', '未收盘', '未确认']);
const timePattern = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();

export const backtestCsvTemplate = [
  'symbol,timeframe,time,open,high,low,close,volume,bar_status,time_basis,currency,price_basis,tick_size',
  'AAPL.US,1D,2026-11-02,201,204,200,203,120000,confirmed,trading_date,USD,unadjusted,0.01',
  'AAPL.US,1D,2026-11-03,203,207,201,206,140000,confirmed,trading_date,USD,unadjusted,0.01',
  'MSFT.US,1D,2026-11-02,411,415,410,414,90000,confirmed,trading_date,USD,unadjusted,0.01',
  'MSFT.US,1D,2026-11-03,414,419,412,418,105000,confirmed,trading_date,USD,unadjusted,0.01',
].join('\r\n') + '\r\n';

function issue(message: string, english: string): never { throw new Error(translateLabel([message, english])); }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
function atLine(line: number, error: unknown) { return `${translateLabel([`第 ${line} 行`, `Row ${line}`])} · ${errorMessage(error)}`; }

function periodForSeconds(seconds: number) {
  return knownPeriods.get(seconds) ?? (seconds % 60 === 0 ? normalizeMarketPeriod(`${seconds / 60}m`) : undefined);
}

function csvPeriod(value: string) {
  const text = value.trim();
  return ({ D: '1D', W: '1W', M: '1M', '3M': '1Q', '12M': '1Y' } as const)[text as 'D' | 'W' | 'M' | '3M' | '12M']
    ?? normalizeMarketPeriod(text);
}

function dateOnly(date: string) {
  const time = Date.parse(`${date}T00:00:00Z`) / 1000;
  if (!Number.isFinite(time) || new Date(time * 1000).toISOString().slice(0, 10) !== date) {
    issue('日期无效，请使用 YYYY-MM-DD。', 'Invalid date. Use YYYY-MM-DD.');
  }
  return time;
}

function timeParts(text: string) {
  if (/^(\d{10}|\d{13})$/.test(text)) {
    const time = Number(text) / (text.length === 13 ? 1000 : 1);
    if (!Number.isSafeInteger(time)) issue('K 线时间应对齐到整秒。', 'Bar timestamps must fall on whole seconds.');
    return { time, offset: 0 };
  }
  const matched = timePattern.exec(text);
  if (!matched) issue('时间应为 ISO、交易日期或 Unix 秒/毫秒。', 'Use an ISO timestamp, trading date, or Unix seconds/milliseconds.');
  const [, date, hour, minute, second, fraction, explicit] = matched;
  const calendar = dateOnly(date);
  if (!hour) return { calendar, time: calendar, dayOnly: true };
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) issue('K 线时间无效。', 'Invalid bar time.');
  if (Number(fraction ?? 0) !== 0) issue('K 线时间应对齐到整秒。', 'Bar timestamps must fall on whole seconds.');
  const time = calendar + Number(hour) * 3600 + Number(minute) * 60 + Number(second ?? 0);
  if (!explicit) return { calendar, time };
  if (explicit.toUpperCase() === 'Z') return { calendar, time, offset: 0 };
  const zone = explicit.replace(':', '');
  const hours = Number(zone.slice(1, 3));
  const minutes = Number(zone.slice(3, 5));
  if (hours > 23 || minutes > 59) issue('UTC 偏移无效。', 'Invalid UTC offset.');
  return { calendar, time, offset: (hours * 3600 + minutes * 60) * (zone.startsWith('-') ? -1 : 1) };
}

function createCsvClock() {
  const offsets = new Map<string, readonly number[]>();
  return (wallTime: number, zone: BacktestCsvTimeZone) => {
    if (zone === 'UTC') return wallTime;
    const clock: ChartClock = { zone, label: zone, short: zone };
    const day = Math.floor(wallTime / daySeconds) * daySeconds;
    const key = `${zone}:${day}`;
    let candidates = offsets.get(key);
    if (!candidates) {
      candidates = [...new Set([day - daySeconds, day + 2 * daySeconds].map((sample) =>
        Date.parse(`${chartTimeValue(sample, clock)}Z`) / 1000 - sample))];
      offsets.set(key, candidates);
    }
    const target = chartTimeValue(wallTime, utcClock);
    const matches = candidates.map((offset) => wallTime - offset).filter((candidate) => chartTimeValue(candidate, clock) === target);
    if (matches.length !== 1) issue('夏令时切换使时间重复或不存在，请在该行时间中写明 UTC 偏移。',
      'This time falls in a daylight saving gap or overlap. Include its UTC offset.');
    return matches[0];
  };
}

function inferredPeriod(rows: CsvRow[], column: number | undefined, fileName: string) {
  const inName = fileName.replace(/\.csv$/i, '').split(/[_ ]+/).map(csvPeriod).find(Boolean);
  if (inName || column === undefined) return inName;
  const timestamps = rows.slice(0, 300).flatMap(({ values }) => {
    try { const p = timeParts((values[column] ?? '').trim()); return [p.time - (p.offset ?? 0)]; } catch { return []; }
  }).sort((a, b) => a - b);
  const counts = new Map<number, number>();
  for (let index = 1; index < timestamps.length; index++) {
    const delta = timestamps[index] - timestamps[index - 1];
    if (periodForSeconds(delta)) counts.set(delta, (counts.get(delta) ?? 0) + 1);
  }
  const common = [...counts].sort(([a, x], [b, y]) => y - x || a - b)[0];
  return common ? periodForSeconds(common[0]) : undefined;
}

function csvRows(text: string) {
  const rows: CsvRow[] = [];
  let cursor = 0;
  let line = 1;
  let failure = '';
  Papa.parse<string[]>(text, { step(record) {
    const error = record.errors[0];
    if (error) failure ||= atLine(line, error.message);
    if (record.data.some((field) => field.trim())) rows.push({ values: record.data, line });
    line += (text.slice(cursor, record.meta.cursor).match(/\r\n|\n|\r/g) ?? []).length;
    cursor = record.meta.cursor;
  } });
  if (failure) throw new Error(failure);
  return rows;
}

export async function readBacktestCsvFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<BacktestCsvFile> {
  if (!/\.csv$/i.test(file.name)) issue('请选择 .csv 文件。', 'Select a .csv file.');
  if (file.name.length > 256 || file.name.trim() !== file.name || /[/\\\u0000-\u001f\u007f]/.test(file.name)) {
    issue('请缩短文件名或移除路径分隔符及控制字符。', 'Shorten the file name or remove path separators and control characters.');
  }
  if (!file.size || file.size > backtestCsvMaxFileSize) issue('CSV 文件应为非空且不超过 20 MB。', 'The CSV must be nonempty and no larger than 20 MB.');
  const bytes = await file.arrayBuffer();
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return issue('请将 CSV 保存为 UTF-8 编码。', 'Save the CSV as UTF-8.'); }
  const [header, ...rows] = csvRows(text);
  if (!header || !rows.length) issue('CSV 缺少表头或行情记录。', 'The CSV is missing a header or price rows.');
  const columns = header.values.map((value) => value.trim());
  const keys = columns.map(normalize);
  if (keys.some((value) => !value) || new Set(keys).size !== keys.length) issue('CSV 表头含空列名或重复列名。', 'The CSV header has a blank or duplicate column.');
  const mapping: BacktestCsvMapping = {};
  for (const field of Object.keys(aliases) as BacktestCsvColumn[]) {
    const index = keys.findIndex((column) => aliases[field].some((alias) => alias === column));
    if (index !== -1) mapping[field] = index;
  }
  const inferredSymbol = /^([.A-Z0-9][A-Z0-9.-]{0,31}\.(?:US|HK|SH|SZ|SG)|[A-Z][A-Z0-9.-]{0,15})(?=$|[_ ])/.exec(file.name.replace(/\.csv$/i, ''))?.[1];
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { name: file.name, sha256, columns, mapping, rows, inferredSymbol, inferredPeriod: inferredPeriod(rows, mapping.time, file.name) };
}

function numberValue(value: string, field: string) {
  const number = Number(value);
  if (!decimal.test(value) || !Number.isFinite(number)) issue(`${field} 必须为有限数字。`, `${field} must be a finite number.`);
  return number;
}

function dataTimeBasis(value: string, period: MarketPeriod): BacktestCsvTimeBasis | undefined {
  if (value === 'bar_open' || value === 'bar_close' || value === 'trading_date') return value;
  if (value === 'exchange_trading_date_utc') return 'trading_date';
  if (value === 'chart_utc' || value === 'provider_utc') return marketPeriodSeconds(period) >= daySeconds ? 'trading_date' : undefined;
  if (value) issue('time_basis 须为 bar_open、bar_close 或 trading_date。', 'time_basis must be bar_open, bar_close, or trading_date.');
}

function checkTimeZone(text: string): BacktestCsvTimeZone | undefined {
  if (!text) return;
  const zone = backtestCsvTimeZones.find((name) => name.toLowerCase() === text.toLowerCase());
  if (!zone) issue(`暂不支持时区 ${text}，请使用带 UTC 偏移的时间戳。`, `Unsupported time zone ${text}. Include UTC offsets in the timestamps.`);
  return zone;
}

function checkPriceBasis(text: string): BacktestCsvPriceBasis | undefined {
  if (!text) return;
  if (text === 'unadjusted' || text === 'forward' || text === 'backward' || text === 'split_adjusted' || text === 'unknown') return text;
  return issue('price_basis 须为 unadjusted、forward、backward、split_adjusted 或 unknown。', 'price_basis must be unadjusted, forward, backward, split_adjusted, or unknown.');
}

export function backtestCsvSamples(file: BacktestCsvFile, options: BacktestCsvOptions = {}) {
  const mapping = { ...file.mapping, ...options.mapping };
  const mapped = requiredColumns.map((field) => mapping[field]);
  if (mapped.some((index) => index === undefined || index < 0 || index >= file.columns.length) || new Set(mapped).size !== mapped.length) {
    issue('时间、开盘、最高、最低、收盘须分别映射到 CSV 列。', 'Map time, open, high, low, and close to distinct CSV columns.');
  }
  if (mapping.volume !== undefined && mapped.includes(mapping.volume)) {
    issue('成交量须映射到独立的 CSV 列。', 'Map volume to a separate CSV column.');
  }
  const field = (row: CsvRow, key: BacktestCsvColumn) => row.values[mapping[key] ?? -1]?.trim() ?? '';
  const groups = new Map<string, { symbol?: string; period: MarketPeriod; dataSource?: string; rows: CsvRow[] }>();
  const issues: BacktestCsvIssue[] = [];
  const invalidSymbols = new Set<string | undefined>();
  const badGroupingRows = new Map<string, { group?: string; first: string; count: number }>();
  for (const row of file.rows) {
    const declaredSymbol = field(row, 'symbol');
    const symbol = mapping.symbol === undefined ? options.symbol?.trim() || file.inferredSymbol : declaredSymbol || undefined;
    const badSymbol = symbol && (symbol.length > 64 || /[\u0000-\u001f\u007f]/.test(symbol));
    try {
      if ((!symbol && (options.requireSymbol || mapping.symbol !== undefined)) || badSymbol) {
        issue('批量导入需要有效的 symbol 列或股票代码文件名。', 'Batch import needs a valid symbol column or ticker in the file name.');
      }
      const rawPeriod = field(row, 'period');
      const rawSeconds = field(row, 'interval');
      const declared = rawPeriod ? csvPeriod(rawPeriod) : undefined;
      const interval = rawSeconds ? periodForSeconds(Number(rawSeconds)) : undefined;
      if ((rawPeriod && !declared) || (rawSeconds && (!/^\d+$/.test(rawSeconds) || !interval)) || (declared && interval && declared !== interval)) {
        issue('timeframe 与 interval_seconds 无效或不一致。', 'timeframe and interval_seconds are invalid or disagree.');
      }
      const period = declared ?? interval ?? options.period ?? file.inferredPeriod;
      if (!period) issue('请指定 K 线周期。', 'Select a bar interval.');
      const dataSource = normalize(field(row, 'dataSource')) || undefined;
      if (dataSource && !/^[a-z][a-z0-9_.-]{0,31}$/.test(dataSource)) {
        issue('data_source 须为至多 32 字符的来源代码。', 'data_source must be a source identifier of at most 32 characters.');
      }
      const key = JSON.stringify([symbol, period, dataSource]);
      const group = groups.get(key) ?? { symbol, period, dataSource, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    } catch (error) {
      const group = badSymbol ? undefined : symbol;
      if (group || (!badSymbol && mapping.symbol === undefined)) invalidSymbols.add(group);
      const key = JSON.stringify([group, errorMessage(error)]);
      const rejected = badGroupingRows.get(key) ?? { group, first: atLine(row.line, error), count: 0 };
      rejected.count++;
      badGroupingRows.set(key, rejected);
    }
  }
  for (const { group, first, count } of badGroupingRows.values()) issues.push({ group, message: count === 1 ? first :
    `${first} · ${translateLabel([`共 ${count} 行存在同类错误`, `${count} rows have this error`])}` });

  const samples: BacktestCsvSample[] = [];
  const localTime = createCsvClock();
  for (const { symbol, period, dataSource, rows } of groups.values()) {
    if (invalidSymbols.has(symbol)) continue;
    const group = [symbol, period, dataSource].filter(Boolean).join(' · ');
    try {
      const interval = marketPeriodSeconds(period);
      const candles: Candle[] = [];
      const seen = new Map<number, number>();
      const hasVolume = mapping.volume !== undefined;
      let excluded_rows = 0;
      let timeBasis: BacktestCsvTimeBasis | undefined;
      let timeZone: BacktestCsvTimeZone | undefined;
      let priceBasis: BacktestCsvPriceBasis | undefined;
      let currency: string | undefined;
      let tickSize: number | undefined;
      for (const row of rows) {
        try {
          if (row.values.length !== file.columns.length) issue('列数与表头不一致。', 'Column count does not match the header.');
          const status = normalize(field(row, 'status'));
          if (unclosed.has(status)) { excluded_rows++; continue; }
          if (!statuses.has(status)) issue('bar_status 须为 confirmed 或 provisional。', 'bar_status must be confirmed or provisional.');
          const basis = dataTimeBasis(normalize(field(row, 'timeBasis')), period) ?? options.timeBasis
            ?? (interval >= daySeconds ? 'trading_date' : options.intradayTimeBasis);
          if (!basis) issue('请选择时间列表示开盘时间还是收盘时间。', 'Select whether the timestamp marks bar open or bar close.');
          if ((interval >= daySeconds) !== (basis === 'trading_date')) {
            issue('日线及以上使用交易日期，日内数据使用 K 线开盘或收盘时间。', 'Daily and higher bars use trading dates; intraday bars use bar open or close times.');
          }
          const zone = checkTimeZone(field(row, 'timeZone')) ?? options.timeZone;
          const parsed = timeParts(field(row, 'time'));
          if (basis !== 'trading_date' && (parsed.dayOnly || (parsed.offset === undefined && !zone))) {
            issue('日内时间须包含时分，且带 UTC 偏移或明确指定时区。', 'Intraday timestamps need a time and a UTC offset or chosen time zone.');
          }
          const instant = basis === 'trading_date' ? (parsed.calendar ?? Math.floor(parsed.time / daySeconds) * daySeconds)
            : parsed.offset === undefined ? localTime(parsed.time, zone!) : parsed.time - parsed.offset;
          const time = (basis === 'bar_close' ? instant - interval : instant) as UTCTimestamp;
          const adjustment = checkPriceBasis(normalize(field(row, 'priceBasis'))) ?? options.priceBasis;
          const rowCurrency = (field(row, 'currency') || options.currency || '').toUpperCase() || undefined;
          const rawTick = field(row, 'tickSize');
          const tick = rawTick ? numberValue(rawTick, 'tick_size') : options.tickSize;
          if ((rowCurrency && !/^[A-Z]{3}$/.test(rowCurrency)) || (tick !== undefined && (!Number.isFinite(tick) || tick <= 0))) {
            issue('币种须为三字母代码，最小变动价位须为正数。', 'Use a three-letter currency code and a positive tick size.');
          }
          if ((timeBasis && timeBasis !== basis) || (timeZone && zone && timeZone !== zone)
            || (priceBasis && adjustment && priceBasis !== adjustment) || (currency && rowCurrency && currency !== rowCurrency)
            || (tickSize !== undefined && tick !== undefined && tickSize !== tick)) {
            issue('同一标的和周期的时间口径、复权、币种或最小变动价位不一致。', 'Time basis, adjustment, currency, or tick size differs within this series.');
          }
          timeBasis = basis;
          timeZone ??= zone;
          priceBasis ??= adjustment;
          currency ??= rowCurrency;
          tickSize ??= tick;
          const open = numberValue(field(row, 'open'), 'open');
          const high = numberValue(field(row, 'high'), 'high');
          const low = numberValue(field(row, 'low'), 'low');
          const close = numberValue(field(row, 'close'), 'close');
          const volume = hasVolume ? numberValue(field(row, 'volume'), 'volume') : 0;
          if (high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) {
            issue('最高价、最低价或成交量超出合法范围。', 'High, low, or volume is out of range.');
          }
          if (seen.has(time)) issue('同一标的和周期含重复的 K 线时间。', 'Duplicate bar timestamp within this series.');
          seen.set(time, row.line);
          candles.push({ time, open, high, low, close, volume,
            ...(interval < daySeconds ? { periodEnd: (time + interval) as UTCTimestamp } : {}) });
          if (candles.length > maxBars) issue(`每个标的和周期最多导入 ${maxBars} 根有效 K 线。`, `Each series supports up to ${maxBars} valid bars.`);
        } catch (error) { throw new Error(atLine(row.line, error)); }
      }
      const minimumBars = options.minimumBars ?? 2;
      if (candles.length < minimumBars || !timeBasis) {
        issue(`需要至少 ${minimumBars} 根已确认 K 线。`, `At least ${minimumBars} confirmed bars are required.`);
      }
      candles.sort((a, b) => a.time - b.time);
      for (let index = 1; index < candles.length; index++) {
        const current = candles[index];
        if ((candles[index - 1].periodEnd ?? current.time) > current.time) {
          throw new Error(atLine(seen.get(current.time)!, translateLabel(['相邻 K 线区间重叠，请检查周期和时间列口径。',
            'Adjacent bars overlap. Check the interval and timestamp convention.'])));
        }
      }
      samples.push({
        dataset: { name: symbol ?? file.name.replace(/\.csv$/i, '').slice(0, 256), candles, interval,
          hasVolume, pineTimeframe: marketPeriodTimeframe(period), cadenceLabel: marketPeriodLabel(period) },
        provenance: { file_name: file.name, sha256: file.sha256, symbol, period, time_basis: timeBasis,
          time_zone: timeZone, price_basis: priceBasis, currency, tick_size: tickSize, excluded_rows,
          ...(dataSource ? { data_source: dataSource } : {}) },
      });
    } catch (error) { issues.push({ group, message: errorMessage(error) }); }
  }
  return { samples, issues };
}
