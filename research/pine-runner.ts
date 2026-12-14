import { Buffer } from 'node:buffer';
import { Console } from 'node:console';
import process from 'node:process';
import { maxBars, type Candle, type Dataset } from '../src/data';
import { executePine, inspectPineStrategy, requirePineStrategy } from '../src/pine-engine';
import { parsePineTradeProperties } from '../src/pine-trade-properties';
import type { EntryGate, PineInputValue, PineRequest } from '../src/pine';

const maxRequestBytes = 20 * 1024 * 1024;
const maxResponseBytes = 32 * 1024 * 1024;

// This process has one request. Keep PineTS diagnostic output off its JSON stream.
globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseDataset(value: unknown): Dataset {
  if (!isRecord(value)) throw new Error('缺少回测行情数据集');
  const { candles, name, source, interval, hasVolume, pineTimeframe, cadenceLabel, demo, marketTradeSessions, priceBasis } = value;
  if (typeof name !== 'string' || !isFiniteNumber(interval) || !Number.isSafeInteger(interval) || interval < 1
    || typeof hasVolume !== 'boolean'
    || (source !== undefined && source !== 'csv')
    || (pineTimeframe !== undefined && typeof pineTimeframe !== 'string')
    || (cadenceLabel !== undefined && typeof cadenceLabel !== 'string')
    || (marketTradeSessions !== undefined && marketTradeSessions !== 'intraday' && marketTradeSessions !== 'all')
    || (priceBasis !== undefined && priceBasis !== 'forward')
    || (demo !== undefined && typeof demo !== 'boolean')) {
    throw new Error('回测行情的名称、周期或元数据无效');
  }
  if (!Array.isArray(candles) || candles.length < 2 || candles.length > maxBars) {
    throw new Error('回测需要 2 至 ' + maxBars + ' 根已收盘 K 线');
  }

  let previousTime = -Infinity;
  const bars = candles.map((item: unknown, index): Candle => {
    const invalid = '回测行情第 ' + (index + 1) + ' 根 K 线的时间或价量无效';
    if (!isRecord(item)) throw new Error(invalid);
    const { time, open, high, low, close, tradeSession, periodEnd } = item;
    // JSON has no NaN. Restore the worker's missing-volume value for supported scripts.
    const volume = hasVolume ? item.volume : NaN;
    if (!isFiniteNumber(time) || !Number.isSafeInteger(time) || time <= previousTime
      || (periodEnd !== undefined && (!isFiniteNumber(periodEnd) || !Number.isSafeInteger(periodEnd) || periodEnd <= time))
      || (tradeSession !== undefined && tradeSession !== 'regular' && tradeSession !== 'pre'
        && tradeSession !== 'post' && tradeSession !== 'overnight')
      || !isFiniteNumber(open) || !isFiniteNumber(high) || !isFiniteNumber(low) || !isFiniteNumber(close)
      || high < Math.max(open, close) || low > Math.min(open, close)
      || typeof volume !== 'number' || (hasVolume && (!Number.isFinite(volume) || volume < 0))) {
      throw new Error(invalid);
    }
    previousTime = time;
    return { time: time as Candle['time'], open, high, low, close, volume, tradeSession, periodEnd: periodEnd as Candle['periodEnd'] };
  });
  return { name, source, candles: bars, interval, hasVolume, pineTimeframe, cadenceLabel, demo, marketTradeSessions, priceBasis };
}

function parseInputs(value: unknown): PineRequest['inputs'] {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error('策略参数必须是 JSON 对象');
  return Object.fromEntries(Object.entries(value).map(([name, input]): [string, PineInputValue] => {
    if (typeof input !== 'boolean' && typeof input !== 'string' && !isFiniteNumber(input)) {
      throw new Error('策略参数值必须是字符串、布尔值或有限数字');
    }
    return [name, input];
  }));
}

async function readPayload(): Promise<Record<string, unknown> & { source: string }> {
  let input = '';
  let bytes = 0;
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > maxRequestBytes) throw new Error('回测请求超过 20 MiB 上限');
    input += chunk;
  }
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error('回测请求必须是一份有效的 JSON');
  }
  if (!isRecord(value) || typeof value.source !== 'string') throw new Error('缺少 Pine 策略源码');
  return { ...value, source: value.source };
}

function readGate(value: unknown,dataset: Dataset,warmup=0):EntryGate|undefined {
  if(value===undefined)return;
  if (!isRecord(value) || typeof value.mode !== 'string' || !['off','inside','outside'].includes(value.mode) ||
    !Array.isArray(value.bars)||value.bars.length!==dataset.candles.length||
    value.bars.some((b,i)=>!isRecord(b)||b.time!==dataset.candles[i].time||
      (typeof b.inside!=='boolean'&&!(i<warmup&&b.inside===null))))throw new Error('事件输入与回测行情不一致。');
  return value as unknown as EntryGate;
}

function parseRequest(value: Record<string, unknown> & { source: string }): PineRequest {
  if (value.scriptAlert !== true) requirePineStrategy(value.source);
  const { tickSize, warmupBars } = value;
  const dataset = parseDataset(value.dataset);
  if (warmupBars !== undefined && (typeof warmupBars !== 'number' || !Number.isSafeInteger(warmupBars)
    || warmupBars < 0 || warmupBars > dataset.candles.length - 2)) throw new Error('预热根数无效。');
  if (tickSize !== undefined && (!isFiniteNumber(tickSize) || tickSize <= 0)) throw new Error('模拟最小变动价位须为正数。');
  return { source: value.source, dataset, inputs: parseInputs(value.inputs), tickSize, warmupBars,
    entryGate: readGate(value.entryGate,dataset,warmupBars),
    confirmedBars: value.scriptAlert === true && value.realtimeAlert !== true,
    realtimeAlert: value.scriptAlert === true && value.realtimeAlert === true,
    tradeProperties: parsePineTradeProperties(value.tradeProperties) };
}

async function main() {
  let output: string;
  try {
    const value = await readPayload();
    const response = value.inspect === true
      ? { inspection: inspectPineStrategy(value.source) }
      : { result: await executePine(parseRequest(value)) };
    output = JSON.stringify(response);
    if (Buffer.byteLength(output) > maxResponseBytes) throw new Error('回测输出超过 32 MiB，请缩短样本区间');
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 520);
    output = JSON.stringify({ error: message || '本地回测失败' });
    process.exitCode = 1;
  }
  process.stdout.write(output + '\n');
}

await main();
