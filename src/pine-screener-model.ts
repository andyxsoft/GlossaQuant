import type { Dataset } from './data';
import { marketSelection } from './market-feed';
import { marketPeriodSeconds, marketPeriodTimeframe, type NativeMarketPeriod } from './market-periods';
import { pineScriptKind } from './pine-script-kind';
import type { PineInput, PineInputValue, PineResult, Plot } from './pine';
import type { SymbolItem } from './symbols';

export interface PineScreenerScript {
  id: string;
  name: string;
  source: string;
  inputs?: Record<string, PineInputValue>;
  minBars?: number;
  requiresVolume?: boolean;
}

export interface PineScreenerScope {
  id: string;
  name: string;
  symbols: SymbolItem[];
}

export interface PineScreenerScanRequest {
  symbols: readonly SymbolItem[];
  script: PineScreenerScript;
  period: NativeMarketPeriod;
  refresh: boolean;
}

export interface PineScreenerColumn {
  id: string;
  label: string;
  kind: 'number' | 'boolean' | 'alert';
}

type CellValue = number | boolean | null;
type SampleSource = 'cache' | 'longbridge';

export interface PineScreenerRow {
  symbol: SymbolItem;
  status: 'noData' | 'warmup' | 'error' | 'ok';
  barTime?: number;
  bars: number;
  source?: SampleSource;
  values: Record<string, CellValue>;
  warnings: string[];
  error?: string;
}

export interface PineScreenerScan {
  rows: PineScreenerRow[];
  columns: PineScreenerColumn[];
  inputs: PineInput[];
}

interface Sample {
  dataset: Dataset;
  source: SampleSource;
  warning?: string;
}

interface ScanDependencies {
  load(symbol: string, period: NativeMarketPeriod, refresh: boolean, signal: AbortSignal): Promise<Sample>;
  calculate(dataset: Dataset, script: PineScreenerScript, signal: AbortSignal): Promise<PineResult>;
}

interface Reading {
  column: PineScreenerColumn;
  value: CellValue;
  observedKind: boolean;
}

interface CompletedRow {
  row: PineScreenerRow;
  readings?: Reading[];
  inputs?: PineInput[];
}

export const pineScreenerPeriods = ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '1D', '1W', '1M'] as const;
const allowedPeriods: readonly NativeMarketPeriod[] = pineScreenerPeriods;
const maximumBars = 500;
const parallelism = 3;
const plotStyles = new Set(['style_line', 'style_linebr', 'style_stepline', 'style_stepline_diamond', 'style_steplinebr',
  'style_area', 'style_areabr', 'style_histogram', 'style_columns', 'style_circles', 'style_cross', 'hline', 'shape', 'char']);

function cleanText(value: unknown, max = 350) {
  return typeof value === 'string' ? value.replace(/\p{Cc}+/gu, ' ').trim().slice(0, max) : '';
}

function cellValue(value: unknown): CellValue {
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ? value : null;
}

function numericPlot(key: string, plot: Plot, time: number): Reading | undefined {
  if (!key || key.length > 350 || key.startsWith('__') || !plotStyles.has(plot.options.style ?? 'style_line')) return;
  let exact: unknown;
  let matched = false;
  let observed: CellValue = null;
  for (let i = plot.data.length - 1; i >= 0; i--) {
    const point = plot.data[i];
    if (point.time > time) continue;
    if (point.time === time && !matched) {
      exact = point.value;
      matched = true;
    }
    if (observed === null) observed = cellValue(point.value);
    if (matched && observed !== null) break;
  }
  const { style, location } = plot.options;
  const boolDefault = (style === 'shape' || style === 'char') && location?.toLowerCase() !== 'absolute';
  const kind = observed === null ? (boolDefault ? 'boolean' : 'number') : typeof observed === 'boolean' ? 'boolean' : 'number';
  const generated = /^#(\d+)$/.exec(key);
  const label = generated ? `Plot ${Number(generated[1]) + 1}` : cleanText(key, 160);
  if (!label) return;
  return { column: { id: `plot:${key}`, label, kind }, value: cellValue(exact), observedKind: observed !== null };
}

function readOutputs(result: PineResult, barTime: number) {
  const readings = Object.entries(result.plots).flatMap(([key, plot]) => numericPlot(key, plot, barTime * 1000) ?? []);
  const triggered = new Set((result.alertEvents ?? []).flatMap((event) =>
    event.type === 'alertcondition' && event.time === barTime && event.conditionId ? [event.conditionId] : []));
  const seen = new Set<string>();
  for (const { id, title } of result.alertConditions ?? []) {
    const label = cleanText(title, 160);
    if (!id || id.length > 160 || !label || seen.has(id)) continue;
    seen.add(id);
    readings.push({ column: { id: `alert:${id}`, label, kind: 'alert' }, value: triggered.has(id), observedKind: true });
  }
  return readings;
}

function sampleIsValid(dataset: Dataset, symbol: string, period: NativeMarketPeriod) {
  if (dataset.demo || dataset.priceBasis || dataset.name !== symbol || dataset.interval !== marketPeriodSeconds(period)
    || (dataset.marketTradeSessions !== undefined && dataset.marketTradeSessions !== 'intraday')
    || (dataset.pineTimeframe !== undefined && dataset.pineTimeframe !== marketPeriodTimeframe(period))
    || !Array.isArray(dataset.candles) || dataset.candles.length > maximumBars) return false;
  let previous = -Infinity;
  for (const { time, open, high, low, close, tradeSession } of dataset.candles) {
    if (!Number.isSafeInteger(time) || !Number.isFinite(new Date(time * 1000).getTime()) || time <= previous
      || (tradeSession !== undefined && tradeSession !== 'regular') || ![open, high, low, close].every(Number.isFinite)
      || high < Math.max(open, close) || low > Math.min(open, close)) return false;
    previous = time;
  }
  return true;
}

function canonicalScope(items: readonly SymbolItem[], period: NativeMarketPeriod) {
  const scope = new Map<string, { item: SymbolItem; valid: boolean }>();
  for (const item of items) {
    try {
      const { symbol } = marketSelection(item.symbol, period);
      if (!scope.has(symbol)) scope.set(symbol, { item: { ...item, symbol }, valid: true });
    } catch {
      const key = `invalid:${item.symbol}`;
      if (!scope.has(key)) scope.set(key, { item, valid: false });
    }
  }
  return [...scope.values()];
}

function waitForScan<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function createPineScreenerScanner({ load, calculate }: ScanDependencies) {
  let pending = Promise.resolve();
  return async (request: PineScreenerScanRequest, signal: AbortSignal, onProgress?: (count: number, total: number, row:PineScreenerRow) => void): Promise<PineScreenerScan> => {
    signal.throwIfAborted();
    if (!allowedPeriods.includes(request.period)) throw new Error('Pine 选股不支持该 K 线周期。');
    if (pineScriptKind(request.script.source) !== 'indicator') throw new Error('Pine 选股只运行 indicator() 指标。');
    const { period, refresh } = request;
    const script = { ...request.script, inputs: request.script.inputs ? { ...request.script.inputs } : undefined };
    const scope = canonicalScope(request.symbols, period);
    const completed: CompletedRow[] = new Array(scope.length);
    let checked = 0;
    let next = 0;

    async function scanOne({ item, valid }: typeof scope[number]): Promise<CompletedRow> {
      const row: PineScreenerRow = { symbol: item, status: 'noData', bars: 0, values: {}, warnings: [] };
      try {
        if (!valid) throw new Error('标的没有有效的长桥行情代码。');
        const { dataset, source, warning } = await load(item.symbol, period, refresh, signal);
        signal.throwIfAborted();
        if ((source !== 'cache' && source !== 'longbridge') || !sampleIsValid(dataset, item.symbol, period)) {
          throw new Error('行情样本与扫描标的、周期或常规交易时段不一致。');
        }
        row.source = source;
        row.bars = dataset.candles.length;
        const last = dataset.candles.at(-1);
        const sampleWarning = cleanText(warning);
        if (sampleWarning) row.warnings.push(sampleWarning);
        if (!last) return { row };
        row.barTime = last.time;
        if (script.requiresVolume && (!dataset.hasVolume || !dataset.candles.some(({ volume }) => Number.isFinite(volume) && volume > 0))) {
          row.warnings.push('样本没有可供该指标计算的成交量。');
          return { row };
        }
        if (row.bars < 2) {
          row.status = 'warmup';
          row.warnings.push('至少需要两根已收盘 K 线才能计算。');
          return { row };
        }

        const result = await calculate(dataset, script, signal);
        signal.throwIfAborted();
        if (result.strategy) throw new Error('Pine 选股只运行 indicator() 指标。');
        for (const warning of result.warnings ?? []) {
          const message = cleanText(warning);
          if (message && !row.warnings.includes(message)) row.warnings.push(message);
        }
        const readings = readOutputs(result, last.time);
        if (!readings.length) throw new Error('该指标没有用于扫描的数值、布尔图形或 alertcondition()。');
        row.status = readings.some(({ value }) => value !== null) ? 'ok' : 'warmup';
        if (row.status === 'warmup' && script.minBars && row.bars < script.minBars) {
          row.warnings.push(`预设默认参数建议至少 ${script.minBars} 根 K 线。`);
        }
        return { row, readings, inputs: result.inputs };
      } catch (error) {
        signal.throwIfAborted();
        row.status = 'error';
        row.error = cleanText(error instanceof Error ? error.message : error) || '无法完成该标的的扫描。';
        return { row };
      }
    }

    async function worker() {
      while (next < scope.length) {
        signal.throwIfAborted();
        const index = next++;
        const result = await scanOne(scope[index]);
        signal.throwIfAborted();
        completed[index] = result;
        const {row,readings}=result;
        onProgress?.(++checked, scope.length,{...row,values:Object.fromEntries((readings??[]).map(r=>[r.column.id,r.value]))});
      }
    }

    const task = pending.then(async () => {
      signal.throwIfAborted();
      // A native invocation may finish after cancellation. Wait for every worker
      // before starting a replacement scan so the request limit still applies.
      const workers = await Promise.allSettled(Array.from({ length: Math.min(parallelism, scope.length) }, worker));
      signal.throwIfAborted();
      for (const outcome of workers) if (outcome.status === 'rejected') throw outcome.reason;

      const definitions = new Map<string, Reading>();
      for (const { readings } of completed) for (const reading of readings ?? []) {
        const prior = definitions.get(reading.column.id);
        if (!prior || (reading.observedKind && !prior.observedKind)) definitions.set(reading.column.id, reading);
      }
      for (const { row, readings } of completed) {
        if (!readings) continue;
        for (const { column, value } of readings) {
          const kind = definitions.get(column.id)?.column.kind;
          row.values[column.id] = typeof value === (kind === 'alert' ? 'boolean' : kind) ? value : null;
        }
        if (row.status === 'ok' && !Object.values(row.values).some((value) => value !== null)) row.status = 'warmup';
      }
      const inputs = completed.find(({ row, inputs }) => row.status === 'ok' && inputs?.length)?.inputs
        ?? completed.find(({ inputs }) => inputs?.length)?.inputs ?? [];
      return { rows: completed.map(({ row }) => row), columns: [...definitions.values()].map(({ column }) => column), inputs };
    });
    pending = task.then(() => undefined, () => undefined);
    return waitForScan(task, signal);
  };
}
