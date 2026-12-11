import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { aggregateMarketPeriod } from '../src/aggregate-market-period.ts';
import { makeDemo, maxBars } from '../src/data.ts';
import { isCustomMarketPeriod, marketPeriodLabel, marketPeriods, marketPeriodSeconds, marketPeriodTimeframe,
  normalizeMarketPeriod, sourceMarketPeriod } from '../src/market-periods.ts';
import { maxScriptSize } from '../src/pine.ts';
import { pineScriptKind } from '../src/pine-script-kind.ts';
import { parsePineTradeProperties, readPineTradeProperties } from '../src/pine-trade-properties.ts';
import { isPythonQuantity, isPythonQuantityType, isPythonRiskValue, pythonRiskKeys } from '../src/python-backtest-execution.ts';
import { buildBacktestPerformance } from '../src/backtest-performance.ts';
import { backtestPeriodSizes, buildBacktestPeriods } from '../src/backtest-periods.ts';
import { createDraftStore } from './drafts.mjs';
import { createCsvDatasetStore } from './csv-dataset-store.mjs';
import { createExperimentStore } from './experiments.mjs';
import { historyIso, isOnlineHistorySource, listOnlineHistory, onlineBatchPattern, readHistoryDatabase, readOnlineHistory } from './history-library.mjs';
import { marketCoverage } from './market-coverage.mjs';
import { writeComparisonPage, writeReportPage } from './report-page.mjs';
import { compareArchivedRuns } from './run-comparison.mjs';
import { compareIndependentResults } from './verification.mjs';

const engine = 'PineTS 0.13.1';
const secondaryEngine = 'OpenPineScript 0.2.2';
const pythonEngine = 'ML4T Backtest 0.2.2';
const cachePolicy = 'longport/intraday/no-adjust/v1';
const csvPolicy = 'csv/v1';
const fullSessionPolicy = 'longport/all-sessions/no-adjust/v1';
const cacheFile = 'market.sqlite3';
const forwardCacheFile = 'market-forward.sqlite3';
const forwardSnapshotPattern = /^[0-9a-f]{32}$/;
const forwardWarning = '前复权按采集时长桥可用的公司行动重算历史价格。成交价格为复权模拟值，样本可能包含在回测日期之后才发生的公司行动。';
export const nativePeriods = Object.keys(marketPeriods);
const symbolPattern = /^\.?[A-Z0-9][A-Z0-9.-]{0,22}\.(US|HK|SH|SZ|SG)$/;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const snapshotIdPattern = new RegExp(`^snap_[0-9]{13}_${uuid}$`);
const csvDatasetIdPattern = /^csv_[0-9a-f]{64}$/;
const runIdPattern = new RegExp(`^run_[0-9]{13}_${uuid}$`);
const draftIdPattern = new RegExp(`^draft_[0-9]{13}_${uuid}$`);
const verificationIdPattern = new RegExp(`^verify_[0-9]{13}_${uuid}$`);
const experimentIdPattern = new RegExp(`^exp_[0-9]{13}_${uuid}$`);
const experimentCostFields = ['commission_type', 'commission_value', 'slippage'];
const candleFields = ['time', 'open', 'high', 'low', 'close', 'volume', 'tradeSession', 'periodEnd'];
const priceFields = ['open', 'high', 'low', 'close'];
const marketSessionModes = new Set([undefined, 'intraday', 'all']);
const candleSessions = new Set([undefined, 'regular', 'pre', 'post', 'overnight']);
const csvTimeBasis = { bar_open: 'csv_bar_open_utc', bar_close: 'csv_bar_close_utc', trading_date: 'csv_trading_date_utc' };
const csvPriceBasis = new Set(['unadjusted', 'forward', 'backward', 'split_adjusted', 'unknown']);

function record(value) {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fields(value, allowed, name = '参数') {
  if (!record(value)) throw new Error(`${name}必须是 JSON 对象。`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${name}包含不支持的字段：${key}。`);
  }
  return value;
}

function parseSymbol(value) {
  const symbol = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!symbolPattern.test(symbol)) throw new Error('请提供长桥标的代码，例如 AAPL.US、700.HK 或 .SPX.US。');
  return symbol.replace(/^0+(?=[1-9]\d*\.HK$)/, '');
}

function parseDate(value, name) {
  if (value === undefined) return null;
  const match = typeof value === 'string'
    && /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|\+00:00))?$/.exec(value);
  if (match) {
    const time = Date.parse(value);
    if (Number.isFinite(time) && new Date(time).toISOString().startsWith(match[1])) return time / 1000;
  }
  throw new Error(`${name}须使用 UTC ISO 时间或 YYYY-MM-DD。`);
}

function parsePeriod(period) {
  const value = typeof period === 'string' ? normalizeMarketPeriod(period) : undefined;
  if (!value) {
    throw new Error('请选择工作台支持的行情周期，例如 5m、1h 或 1D。');
  }
  return value;
}

function sampleBounds(args) {
  const from = parseDate(args.from, 'from');
  const to = parseDate(args.to, 'to');
  if (from !== null && to !== null && from >= to) throw new Error('from 必须早于 to。');
  return { from, to };
}

function marketRequest(args) {
  const symbol = parseSymbol(args.symbol);
  const period = parsePeriod(args.period);
  const sessions = args.trade_sessions;
  if (!marketSessionModes.has(sessions) || (sessions === 'all' && (!symbol.endsWith('.US') || marketPeriodSeconds(period) >= 86400))) {
    throw new Error('全时段仅支持美股分钟及小时线。');
  }
  return { symbol, period, sessions, policy: sessions === 'all' ? fullSessionPolicy : cachePolicy };
}

function currentPeriod({ interval, pineTimeframe }, symbol) {
  const native = nativePeriods.find((period) => marketPeriods[period] === interval
    && (pineTimeframe === undefined || pineTimeframe === marketPeriodTimeframe(period)));
  if (native) return native;
  const minutes = interval / 60;
  const custom = normalizeMarketPeriod(`${minutes}m`);
  return symbol && pineTimeframe === String(minutes) && custom && isCustomMarketPeriod(custom) ? custom : null;
}

function parseId(value, pattern, name) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`${name}无效。`);
  return value;
}

function page(args, defaultLimit) {
  const { limit = defaultLimit, offset = 0 } = args;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
    || !Number.isSafeInteger(offset) || offset < 0) throw new Error('分页 limit 须为 1–100，offset 须为非负整数。');
  return { limit, offset };
}

function parseParameters(value = {}) {
  if (!record(value) || Object.keys(value).length > 256) throw new Error('Pine 参数须为最多 256 项的 JSON 对象。');
  const parameters = Object.create(null);
  for (const [key, item] of Object.entries(value)) {
    if (!key.trim() || key.length > 128 || ['__proto__', 'constructor', 'prototype'].includes(key)
      || !(typeof item === 'boolean' || Number.isFinite(item) || (typeof item === 'string' && item.length <= maxScriptSize))) {
      throw new Error('Pine 参数名或参数值无效。参数值须为有限数字、布尔值或文本。');
    }
    parameters[key] = item;
  }
  return parameters;
}

function strategyDraftSource(source) {
  if (typeof source !== 'string' || source.length > maxScriptSize || source.includes('\0')
    || !/^\/\/@version\s*=\s*[56][ \t\r]*$/m.test(source.trim()) || pineScriptKind(source) !== 'strategy') {
    throw new Error('草稿需要带有 //@version=5 或 //@version=6 的 strategy() 源码。');
  }
  return source;
}

function strategyDraftName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error('草稿名称须为 1–80 个字符。');
  }
  return name.trim();
}

function draftRevision(revision) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('草稿修订号须为正整数。');
  return revision;
}

function draftOrigin(archive) {
  const { draft_id, draft_revision, base_run_id, execution_override_changes } = archive;
  return draft_id ? { draft_id, draft_revision, base_run_id, ...(execution_override_changes && { execution_override_changes }) } : undefined;
}

function draftExecution(value = {}) {
  const { tick_size, trade_properties, evaluation } = fields(value, ['tick_size', 'trade_properties', 'evaluation'], '草稿交易配置');
  if (tick_size !== undefined && (!Number.isFinite(tick_size) || tick_size <= 0)) throw new Error('模拟最小变动价位须为正数。');
  const properties = parsePineTradeProperties(trade_properties);
  const evaluated = evaluation === undefined ? undefined : parseEvaluationRequest(evaluation).requested;
  if (tick_size === undefined && !properties && !evaluated) return null;
  return {
    ...(tick_size === undefined ? {} : { tick_size }),
    ...(properties && { trade_properties: Object.fromEntries(Object.entries(properties).sort()) }),
    ...(evaluated && { evaluation: evaluated }),
  };
}

function draftExecutionChanges(previous, current) {
  const before = { tick_size: previous?.tick_size, ...previous?.trade_properties, evaluation: previous?.evaluation };
  const after = { tick_size: current?.tick_size, ...current?.trade_properties, evaluation: current?.evaluation };
  const equal = (field) => {
    if (field !== 'evaluation' || !before.evaluation || !after.evaluation) return before[field] === after[field];
    return before.evaluation.warmup_bars === after.evaluation.warmup_bars
      && ['score_from', 'score_to', 'training_from', 'training_to'].every(key =>
        parseDate(before.evaluation[key], key) === parseDate(after.evaluation[key], key));
  };
  const changes = Object.keys({ ...before, ...after }).flatMap((field) => equal(field)
    ? [] : [{ field, draft_value: before[field] ?? null, run_override: after[field] ?? null }]);
  return changes.length ? { execution_override_changes: changes } : {};
}

function checkedCandles(candles, hasVolume, minimum = 2) {
  if (!Array.isArray(candles) || candles.length < minimum) throw new Error(`区间内不足 ${minimum} 根可用 K 线。`);
  if (candles.length > maxBars) throw new Error(`区间内 K 线超过 ${maxBars} 根，请缩小日期区间。`);
  let previousTime = -Infinity;
  return candles.map((item) => {
    const bar = fields(item, candleFields, 'K 线');
    if (!candleSessions.has(bar.tradeSession)) throw new Error('K 线包含无效的交易时段。');
    if (!Number.isSafeInteger(bar.time) || bar.time <= previousTime || !Number.isFinite(new Date(bar.time * 1000).getTime())
      || (bar.periodEnd !== undefined && (!Number.isSafeInteger(bar.periodEnd) || bar.periodEnd <= bar.time
        || !Number.isFinite(new Date(bar.periodEnd * 1000).getTime())))
      || !priceFields.every((key) => Number.isFinite(bar[key]))
      || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close)
      || (hasVolume && (!Number.isFinite(bar.volume) || bar.volume < 0))) {
      throw new Error('K 线包含无效时间、价格或成交量，或未严格按时间递增。');
    }
    previousTime = bar.time;
    return { time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
      volume: hasVolume ? bar.volume : null,
      ...(bar.tradeSession === undefined ? {} : { tradeSession: bar.tradeSession }),
      ...(bar.periodEnd === undefined ? {} : { periodEnd: bar.periodEnd }),
    };
  });
}

function openCache(dataDir) {
  return new DatabaseSync(join(dataDir, cacheFile), { readOnly: true, timeout: 3000 });
}

function readCache(dataDir, { symbol, period, policy }, from, to) {
  let db;
  try {
    db = openCache(dataDir);
    const terms = ['policy = ?', 'symbol = ?', 'period = ?'];
    const values = [policy, symbol, period];
    if (from !== null) {
      terms.push('time >= ?');
      values.push(from);
    }
    if (to !== null) {
      terms.push('time < ?');
      values.push(to);
    }
    const hasSession = db.prepare("SELECT 1 FROM pragma_table_info('candle') WHERE name = 'trade_session'").get();
    return db.prepare(`
      SELECT time, source_time, open, high, low, close, volume, ${hasSession ? 'trade_session' : 'NULL AS trade_session'}
      FROM candle WHERE ${terms.join(' AND ')} ORDER BY time LIMIT ?
    `).all(...values, maxBars + 1);
  } catch {
    throw new Error('无法读取本机长桥行情缓存。请先在桌面 App 打开相应标的和周期同步行情。');
  } finally {
    db?.close();
  }
}

function iso(time) {
  return time == null ? null : new Date(time * 1000).toISOString();
}

function cachedSample(dataDir, market, from, to) {
  const custom = isCustomMarketPeriod(market.period);
  const sourcePeriod = sourceMarketPeriod(market.period);
  // Include the beginning of a session bucket when the requested start falls inside it.
  const readFrom = custom && from !== null ? from - marketPeriodSeconds(market.period) : from;
  const rows = readCache(dataDir, { ...market, period: sourcePeriod }, readFrom, to);
  const truncated = rows.length > maxBars;
  const bars = rows.slice(0, maxBars).map(({ source_time, trade_session, ...bar }) => ({ ...bar,
    ...((custom || market.sessions === 'all') && trade_session ? { tradeSession: trade_session } : {}),
  }));
  if (!custom) return { bars, truncated, sourceTimes: rows.slice(0, maxBars).map(({ source_time }) => source_time) };
  const candles = aggregateMarketPeriod(market.symbol, market.period).snapshot(bars).candles.filter((bar) =>
    (from === null || bar.time >= from) && (to === null || (bar.time < to && bar.periodEnd <= to)));
  return { bars: candles, truncated };
}

function cachedDataset(market, sample) {
  if (sample.truncated) throw new Error(`区间内原始 K 线超过 ${maxBars} 根，请缩小日期区间。`);
  const { symbol, period, sessions } = market;
  return { name: symbol, candles: checkedCandles(sample.bars, true), interval: marketPeriodSeconds(period),
    hasVolume: true, pineTimeframe: marketPeriodTimeframe(period), cadenceLabel: marketPeriodLabel(period),
    ...(sessions === 'all' ? { marketTradeSessions: sessions } : {}),
  };
}

function forwardPolicy(sessions) {
  return `longport/${sessions === 'all' ? 'all-sessions' : 'intraday'}/forward-adjust/v1`;
}

function forwardPriceMetadata(dataset) {
  if (dataset.priceBasis === 'forward') return {
    price_basis: dataset.priceBasis,
    price_basis_as_of: dataset.priceBasisAsOf,
    price_basis_snapshot: dataset.priceBasisSnapshot,
  };
}

function storedForwardBatch(dataDir, id) {
  const batch = readHistoryDatabase(dataDir, forwardCacheFile, db =>
    db.prepare(`SELECT symbol, period, trade_sessions, as_of, candles, source_times
      FROM forward_history_snapshot WHERE snapshot_id = ?`).get(id));
  if (!batch) throw new Error('无法读取已采集的前复权历史。请在图表重新加载前复权行情。');
  return batch;
}

function readForwardHistory(dataDir, dataset, market, from, to) {
  const { priceBasisSnapshot, priceBasisAsOf } = dataset;
  const snapshot = storedForwardBatch(dataDir, priceBasisSnapshot);
  if (snapshot.symbol !== market.symbol || snapshot.period !== market.period
    || snapshot.trade_sessions !== (market.sessions ?? 'intraday') || snapshot.as_of !== priceBasisAsOf) {
    throw new Error('前复权快照与图表的标的、周期、时段或采集时间不一致。');
  }
  const selected = forwardRange(snapshot, from, to);
  if (JSON.stringify(selected.candles) !== JSON.stringify(dataset.candles)) {
    throw new Error('提交的 K 线与本地前复权快照的所选区间不一致。');
  }
  return selected;
}

function forwardRange(snapshot, from, to) {
  let candles;
  let sourceTimes;
  try {
    candles = checkedCandles(JSON.parse(snapshot.candles), true);
    sourceTimes = JSON.parse(snapshot.source_times);
    if (!Array.isArray(sourceTimes) || sourceTimes.length !== candles.length || sourceTimes.some((value, index) =>
      !Number.isSafeInteger(value) || (index > 0 && value <= sourceTimes[index - 1]))) throw new Error();
  } catch {
    throw new Error('已采集的前复权快照无效。请在图表重新加载前复权行情。');
  }

  const selected = [];
  const times = [];
  for (const [index, candle] of candles.entries()) {
    if ((from !== null && candle.time < from) || (to !== null && (candle.time >= to
      || (candle.periodEnd !== undefined && candle.periodEnd > to)))) continue;
    selected.push(candle);
    times.push(sourceTimes[index]);
  }
  return { candles: checkedCandles(selected, true), sourceTimes: times };
}

function forwardDataset({ symbol, period, sessions }, candles, asOf, snapshotId) {
  return { name: symbol, candles, interval: marketPeriodSeconds(period), hasVolume: true,
    pineTimeframe: marketPeriodTimeframe(period), cadenceLabel: marketPeriodLabel(period),
    marketTradeSessions: sessions ?? 'intraday', priceBasis: 'forward',
    priceBasisAsOf: asOf, priceBasisSnapshot: snapshotId };
}

function describeMarketSample(dataDir, options, market) {
  let db;
  try { db = openCache(dataDir); }
  catch { /* Analysis can still describe the chart and mark the calendar unavailable. */ }
  try {
    const coverage = marketCoverage({ ...options, symbol: market?.symbol, period: market?.period, db });
    if (!db || !market) return coverage;
    const { symbol, period, policy } = market;
    const source = sourceMarketPeriod(period);
    try {
      const last = db.prepare('SELECT MAX(time) AS time FROM candle WHERE policy = ? AND symbol = ? AND period = ?')
        .get(policy, symbol, source)?.time;
      if (source === period) coverage.cache_latest_bar = iso(last);
    } catch { /* Older or uninitialized caches can omit metadata. */ }
    try {
      const lastCheck = db.prepare('SELECT checked_at FROM market_sync WHERE policy = ? AND symbol = ? AND period = ?')
        .get(policy, symbol, source)?.checked_at;
      coverage.cache_checked_at = iso(lastCheck);
    } catch { /* Older caches can omit sync tracking. */ }
    return coverage;
  } finally { db?.close(); }
}

function describeWarnings(coverage) {
  const warnings = [];
  if (coverage.missing_trading_days > 0) warnings.push(`样本中有 ${coverage.missing_trading_days} 个已核验开市日未找到 K 线。`);
  const intraday = coverage.intraday_coverage;
  if (intraday?.suspected_gap_count > 0) warnings.push(`盘中发现 ${intraday.suspected_gap_count} 处疑似缺口。缺口可能与数据供应或无成交有关。`);
  if (intraday?.incomplete_window_count > 0) warnings.push(`有 ${intraday.incomplete_window_count} 个交易时段的请求边界覆盖不足。`);
  if (intraday?.status === 'unavailable') warnings.push('无法核实所选区间的盘中 K 线覆盖。');
  if (coverage.calendar_status === 'unavailable') warnings.push('当前区间缺少可核验的长桥交易日历。');
  else if (coverage.calendar_status === 'partial') warnings.push('长桥交易日历只覆盖所选区间的一部分。');
  return warnings;
}

function hash(text) {
  return createHash('sha256').update(text).digest('hex');
}

function verifyDraftParameters(run) {
  if (run.draft_id && (!record(run.parameters) || hash(JSON.stringify(run.parameters)) !== run.draft_parameters_hash)) {
    throw new Error('已保存的草稿参数与运行摘要不符。');
  }
}

function verifyTradeProperties(run) {
  if (run.trade_properties === undefined && run.trade_properties_hash === undefined) return;
  const parsed = parsePineTradeProperties(run.trade_properties);
  if (!parsed || hash(JSON.stringify(parsed)) !== run.trade_properties_hash) {
    throw new Error('已保存的交易参数与运行摘要不符。');
  }
}

function snapshotHash(metadata, dataset, sourceTimes) {
  const { policy, symbol, period, time_basis } = metadata;
  const content = [policy, symbol, period, time_basis, dataset, sourceTimes];
  if (metadata.source === 'csv' || dataset?.source === 'csv') {
    content.push(metadata.source, metadata.csv_dataset_id, metadata.csv);
  }
  return hash(JSON.stringify(content));
}

function identity(prefix) {
  const now = new Date();
  return { id: `${prefix}_${now.getTime()}_${randomUUID()}`, created_at: now.toISOString() };
}

async function publish(directory, id, files) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(directory, '.pending-'));
  try {
    for (const [filename, data] of Object.entries(files)) {
      await writeFile(join(staging, filename), JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true });
    }
    await rename(staging, join(directory, id));
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function archiveIds(directory, pattern) {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => entry.name).sort().reverse();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

async function stored(directory, id, filename, label, { optional = false } = {}) {
  let text;
  try {
    text = await readFile(join(directory, id, filename), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      if (optional) return null;
      throw new Error(`找不到${label}。`);
    }
    throw new Error(`无法读取${label}。`);
  }
  let value;
  try { value = JSON.parse(text); } catch { /* Report a damaged artifact below. */ }
  if (!record(value) || value.id !== id) throw new Error(`${label}已损坏，无法读取。`);
  return value;
}

function currentDataset(value, allowCsv = false, minimum = 2) {
  const dataset = fields(value, [
    'name', 'candles', 'interval', 'hasVolume', 'demo', 'pineTimeframe', 'cadenceLabel', 'marketTradeSessions',
    'priceBasis', 'priceBasisAsOf', 'priceBasisSnapshot', 'stockData',
    ...(allowCsv ? ['source'] : []),
  ], '数据集');
  if (!marketSessionModes.has(dataset.marketTradeSessions)) throw new Error('当前图表的交易时段设置无效。');
  if ((dataset.priceBasis !== undefined || dataset.priceBasisAsOf !== undefined || dataset.priceBasisSnapshot !== undefined)
    && (dataset.priceBasis !== 'forward' || typeof dataset.priceBasisSnapshot !== 'string'
      || !forwardSnapshotPattern.test(dataset.priceBasisSnapshot) || !Number.isSafeInteger(dataset.priceBasisAsOf)
      || dataset.priceBasisAsOf <= 0 || !Number.isFinite(new Date(dataset.priceBasisAsOf).getTime()))) {
    throw new Error('前复权样本缺少有效的本地快照和采集时间。');
  }
  if (typeof dataset.name !== 'string' || !dataset.name.trim() || dataset.name.length > 256
    || !Number.isSafeInteger(dataset.interval) || dataset.interval < 1
    || typeof dataset.hasVolume !== 'boolean'
    || (dataset.demo !== undefined && typeof dataset.demo !== 'boolean')
    || (dataset.pineTimeframe !== undefined && (typeof dataset.pineTimeframe !== 'string' || !/^\d{0,9}[SDWM]?$/.test(dataset.pineTimeframe) || !dataset.pineTimeframe))
    || (dataset.cadenceLabel !== undefined && (typeof dataset.cadenceLabel !== 'string' || dataset.cadenceLabel.length > 40))) {
    throw new Error('无法冻结当前图表的数据集。');
  }
  const candles = checkedCandles(dataset.candles, dataset.hasVolume, minimum);
  if (dataset.stockData !== undefined) {
    const { source, ticker, currency, priceBasis, batchId } = fields(dataset.stockData,
      ['source', 'ticker', 'currency', 'priceBasis', 'batchId'], '股票行情来源');
    const validBasis = (source === 'tencent' && priceBasis === 'unadjusted')
      || (source === 'yahoo' && priceBasis === 'splitAdjusted');
    if (!validBasis || (batchId !== undefined && (typeof batchId !== 'string' || !onlineBatchPattern.test(batchId))) || typeof ticker !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,31}$/i.test(ticker)
      || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)
      || dataset.demo || dataset.priceBasis || dataset.source === 'csv' || dataset.marketTradeSessions
      || !symbolPattern.test(dataset.name) || dataset.interval !== 86400 || dataset.pineTimeframe !== 'D'
      || candles.some(({ time, periodEnd, tradeSession }) => time % 86400 !== 0 || periodEnd !== undefined || tradeSession !== undefined)) {
      throw new Error('股票行情来源或日线时间口径无效。');
    }
  }
  return { ...dataset, candles };
}

function stockDataPolicy({ source, priceBasis }) {
  return `stock/${source}/daily/${priceBasis}/v1`;
}

function csvText(value, maxLength) {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= maxLength
    && value.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(value);
}

function normalizeCsv(source, metadata, minimum = 2) {
  const { file_name, sha256, period: suppliedPeriod, time_basis, excluded_rows, time_zone, price_basis, symbol, currency, tick_size, data_source } =
    fields(metadata, ['file_name', 'sha256', 'period', 'time_basis', 'excluded_rows', 'time_zone',
      'price_basis', 'symbol', 'currency', 'tick_size', 'data_source'], 'CSV 来源信息');
  const period = parsePeriod(suppliedPeriod);
  const interval = marketPeriodSeconds(period);
  const tradingDate = time_basis === 'trading_date';
  if (!csvText(file_name, 256) || /[/\\]/.test(file_name) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)
    || typeof time_basis !== 'string' || !Object.hasOwn(csvTimeBasis, time_basis) || tradingDate !== (interval >= 86400)
    || !Number.isSafeInteger(excluded_rows) || excluded_rows < 0
    || (time_zone !== undefined && !csvText(time_zone, 64))
    || (price_basis !== undefined && !csvPriceBasis.has(price_basis))
    || (symbol !== undefined && !csvText(symbol, 64))
    || (data_source !== undefined && (typeof data_source !== 'string' || !/^[a-z][a-z0-9_.-]{0,31}$/.test(data_source)))
    || (currency !== undefined && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)))
    || (tick_size !== undefined && (!Number.isFinite(tick_size) || tick_size <= 0))) {
    throw new Error('CSV 来源、周期、时间口径或价格属性无效。');
  }
  const input = currentDataset(source, true, minimum);
  const pineTimeframe = marketPeriodTimeframe(period);
  if (!csvText(input.name, 256) || (input.source !== undefined && input.source !== 'csv')
    || input.demo || input.priceBasis || input.stockData || input.marketTradeSessions || input.interval !== interval
    || (input.pineTimeframe !== undefined && input.pineTimeframe !== pineTimeframe)) {
    throw new Error('CSV 数据集与已确认的周期、格式或来源不一致。');
  }
  const { candles, hasVolume, name } = input;
  if (candles.some((bar, index) => {
    if (bar.tradeSession !== undefined) return true;
    if (tradingDate) return bar.time % 86400 !== 0 || bar.periodEnd !== undefined;
    const end = bar.periodEnd ?? bar.time + interval;
    return end > bar.time + interval || (index + 1 < candles.length && end > candles[index + 1].time);
  })) throw new Error('CSV K 线的日期标签、结束时间或相邻区间无效。');
  return {
    dataset: { name, interval, hasVolume, candles, pineTimeframe, cadenceLabel: marketPeriodLabel(period), source: 'csv' },
    csv: {
      file_name, sha256, period, time_basis, excluded_rows,
      ...(time_zone === undefined ? {} : { time_zone }),
      ...(price_basis === undefined ? {} : { price_basis }),
      ...(symbol === undefined ? {} : { symbol }),
      ...(currency === undefined ? {} : { currency }),
      ...(tick_size === undefined ? {} : { tick_size }),
      ...(data_source === undefined ? {} : { data_source }),
    },
  };
}

function tradePage(strategy, paging) {
  const { limit, offset } = paging;
  const { closedTrades, openTrades } = strategy;
  const closed = closedTrades.slice(offset, offset + limit);
  const openOffset = Math.max(0, offset - closedTrades.length);
  const open = openTrades.slice(openOffset, openOffset + limit - closed.length);
  return { ...paging, total: closedTrades.length + openTrades.length, closed, open };
}

function reportEquity(points) {
  return points.map(({ time, value }) => ({ time, value }));
}

function reportTrade({ id, entryId, entryTime, entryPrice, size, commission }) {
  return { id, entryId, entryTime, entryPrice, size, commission };
}

function reportStrategy(strategy) {
  if (!strategy || ![strategy.equity, strategy.closedTrades, strategy.openTrades].every(Array.isArray)) {
    throw new Error('该运行缺少可打开的策略报告。');
  }
  const { initialCapital, finalEquity, netProfit, openProfit, maxDrawdown, maxDrawdownPercent, currency, wins,
    positionSize, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue,
    defaultQtyType, defaultQtyValue, warnings, scoringWindow } = strategy;
  return { initialCapital, finalEquity, netProfit, openProfit, maxDrawdown, maxDrawdownPercent, currency, wins,
    positionSize, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue,
    defaultQtyType, defaultQtyValue, warnings, ...(scoringWindow && { scoringWindow }),
    equity: reportEquity(strategy.equity), openTrades: strategy.openTrades.map(reportTrade),
    closedTrades: strategy.closedTrades.map((trade) => ({ ...reportTrade(trade), exitId: trade.exitId,
      exitTime: trade.exitTime, exitPrice: trade.exitPrice, profit: trade.profit })),
  };
}

function parseEvaluationRequest(request) {
  const { score_from, score_to, training_from, training_to, warmup_bars = 0 } = fields(request,
    ['score_from', 'score_to', 'training_from', 'training_to', 'warmup_bars'], '研究评价窗口');
  const scoreFrom = parseDate(score_from, 'score_from');
  const scoreTo = parseDate(score_to, 'score_to');
  const trainFrom = parseDate(training_from, 'training_from');
  const trainTo = parseDate(training_to, 'training_to');
  if (scoreFrom === null || (scoreTo !== null && scoreTo <= scoreFrom)) throw new Error('计分区间须有有效起点，且起点在终点之前。');
  if ((trainFrom === null) !== (trainTo === null) || (trainFrom !== null && !(trainFrom < trainTo && trainTo <= scoreFrom))) {
    throw new Error('训练区间须同时提供起止时间，且整体位于计分区间之前。');
  }
  if (!Number.isSafeInteger(warmup_bars) || warmup_bars < 0 || warmup_bars > maxBars) throw new Error('预热根数无效。');
  const requested = { score_from, ...(score_to !== undefined && { score_to }),
    ...(training_from !== undefined && { training_from, training_to }), warmup_bars };
  return { requested, scoreFrom, scoreTo };
}

function selectEvaluation(dataset, request) {
  if (request === undefined) return { dataset };
  const { requested, scoreFrom, scoreTo } = parseEvaluationRequest(request);
  const { warmup_bars } = requested;
  const candles = dataset.candles;
  const from = candles.findIndex(bar => bar.time >= scoreFrom);
  const end = scoreTo === null ? -1 : candles.findIndex(bar => bar.time >= scoreTo);
  const to = end === -1 ? candles.length : end;
  if (from < 0 || to - from < 2) throw new Error('计分区间内至少需要两根冻结 K 线。');
  if (warmup_bars > from) {
    throw new Error('预热根数须为非负整数，且冻结快照须包含足够的计分前 K 线。');
  }
  const scope = {
    requested,
    scoring: { from: candles[from].time, through: candles[to - 1].time, bars: to - from },
    ...(warmup_bars && { warmup: { from: candles[from - warmup_bars].time, through: candles[from - 1].time, bars: warmup_bars } }),
  };
  return { dataset: { ...dataset, candles: candles.slice(from - warmup_bars, to) }, evaluation: scope, warmupBars: warmup_bars };
}

function scoringStrategy(strategy, evaluation) {
  if (!evaluation) return strategy;
  const { from, through, bars } = evaluation.scoring;
  const equity = strategy.equity.filter(point => point.time >= from && point.time <= through);
  if (equity.length !== bars || [...strategy.openTrades, ...strategy.closedTrades].some(trade => trade.entryTime < from || trade.entryTime > through)) {
    throw new Error('引擎输出超出保存的评价区间。');
  }
  return { ...strategy, equity, scoringWindow: { from, through } };
}

function verifyEvaluation(run, dataset = run.dataset) {
  const { evaluation } = run;
  const { scoringWindow, equity } = run.result?.strategy ?? {};
  if (evaluation === undefined && scoringWindow === undefined) return;
  const expected = selectEvaluation(dataset, evaluation?.requested).evaluation;
  if (!expected || JSON.stringify(expected) !== JSON.stringify(evaluation)
    || scoringWindow?.from !== expected.scoring.from || scoringWindow?.through !== expected.scoring.through
    || !Array.isArray(equity) || equity.length !== expected.scoring.bars
    || equity[0].time !== scoringWindow.from || equity.at(-1).time !== scoringWindow.through) {
    throw new Error('回测归档与保存的计分窗口不一致。');
  }
}

function performanceSummary(dataset, strategy) {
  const { strategyReturn, benchmarkReturn, excessReturn, maxCloseDrawdown } = buildBacktestPerformance(dataset, strategy);
  const commission = [...strategy.openTrades, ...strategy.closedTrades].reduce((sum, trade) => sum + (trade.commission ?? 0), 0);
  return {
    strategy_return_percent: strategyReturn ?? null, buy_hold_return_percent: benchmarkReturn ?? null,
    excess_return_points: excessReturn ?? null, max_close_drawdown_percent: maxCloseDrawdown ?? null,
    commission_total: commission,
  };
}

function pythonParameters(args) {
  const { template, fast, slow, quantity, initial_capital, commission_percent, quantity_type } = args;
  if (template !== 'sma-cross' && template !== 'ema-cross') throw new Error('请选择 SMA 或 EMA 交叉模板。');
  const sizeType = quantity_type === undefined ? 'fixed' : quantity_type;
  if (!isPythonQuantityType(sizeType) || !isPythonQuantity(quantity, sizeType)) {
    throw new Error('请输入所选下单方式允许的股数、金额或净值百分比。');
  }
  if (![fast, slow].every(Number.isSafeInteger) || fast < 2 || slow <= fast || slow > 500
    || !Number.isFinite(initial_capital) || initial_capital <= 0
    || initial_capital > 10_000_000_000 || !Number.isFinite(commission_percent)
    || commission_percent < 0 || commission_percent > 10) {
    throw new Error('需要整数周期 2 ≤ 快线 < 慢线 ≤ 500，正数初始资金（最多 100 亿）与 0–10% 手续费。');
  }
  const risk = Object.fromEntries(pythonRiskKeys.flatMap(key => {
    const value = args[key];
    if (value === undefined) return [];
    if (!isPythonRiskValue(key, value)) throw new Error(`风控参数 ${key} 超出了范围。`);
    return [[key, value]];
  }));
  return { template, fast, slow, quantity, initial_capital, commission_percent,
    ...(quantity_type !== undefined && { quantity_type }), ...risk };
}

function snapshotSummary({ dataset, source_times, ...metadata }) {
  return {
    ...metadata,
    has_volume: dataset.hasVolume,
    ...(dataset.marketTradeSessions && { trade_sessions: dataset.marketTradeSessions }),
    ...(dataset.stockData && { stock_data: dataset.stockData }),
  };
}

function seriesPage(items, paging) {
  const { limit, offset } = paging;
  return { ...paging, total: items.length, items: items.slice(offset, offset + limit) };
}

export function createResearchService({ dataDir, executePine, independent }) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir) || typeof executePine !== 'function') {
    throw new TypeError('本机研究服务需要应用数据目录和 Pine 执行器。');
  }
  const research = join(dataDir, 'research');
  const snapshots = join(research, 'snapshots');
  const runs = join(research, 'runs');
  const verifications = join(research, 'verifications');
  const csvDatasets = createCsvDatasetStore(dataDir);
  const drafts = createDraftStore(dataDir);
  const experiments = createExperimentStore(research);

  async function freeze(dataset, metadata, from = null, to = null, sourceTimes, market) {
    const who = identity('snap');
    const { source } = metadata;
    const coverage = source === 'csv' || dataset.stockData
      ? marketCoverage({ candles: dataset.candles, source, from, to, period: metadata.period, confirmed: true })
      : describeMarketSample(dataDir, { candles: dataset.candles, source, from, to,
        confirmed: source === 'cache' || Boolean(market), tradeSessions: market?.sessions,
      }, market);
    const summary = {
      ...who,
      snapshot_id: who.id,
      ...metadata,
      coverage: { ...coverage, scope: source === 'cache' || source === 'csv' ? source : 'chart' },
      warnings: [...metadata.warnings, ...describeWarnings(coverage)],
      data_hash: snapshotHash(metadata, dataset, sourceTimes),
    };
    const snapshot = { ...summary, dataset, source_times: sourceTimes };
    await publish(snapshots, who.id, {
      'snapshot.json': snapshot,
      'summary.json': snapshotSummary(snapshot),
    });
    return summary;
  }

  function importCsvDataset(args) {
    const input = fields(args, ['dataset', 'provenance']);
    const { dataset, csv } = normalizeCsv(input.dataset, input.provenance, 1);
    const contentHash = hash(JSON.stringify([csvPolicy, dataset, csv]));
    return csvDatasets.put(`csv_${contentHash}`, 'import', contentHash, dataset, csv);
  }

  function syncExternalCsvDataset(args) {
    const input = fields(args, ['dataset', 'provenance', 'source_id']);
    if (typeof input.source_id !== 'string' || !/^[0-9a-f]{64}$/.test(input.source_id)) {
      throw new Error('外部 CSV 来源 ID 无效。');
    }
    const { dataset, csv } = normalizeCsv(input.dataset, input.provenance, 1);
    const contentHash = hash(JSON.stringify([csvPolicy, dataset, csv]));
    const identity = hash(JSON.stringify([csvPolicy, 'directory', input.source_id, csv.symbol ?? dataset.name,
      csv.period, csv.time_basis, csv.time_zone, csv.price_basis, csv.currency, csv.tick_size, dataset.hasVolume, ...(csv.data_source ? [csv.data_source] : [])]));
    return csvDatasets.put(`csv_${identity}`, 'directory', contentHash, dataset, csv);
  }

  function listCsvDatasets(args) {
    const paging = page(fields(args, ['limit', 'offset']), 30);
    return { ...paging, ...csvDatasets.list(paging) };
  }

  function readCsvDataset(args) {
    const input = fields(args, ['dataset_id', 'from', 'to', 'limit']);
    const id = parseId(input.dataset_id, csvDatasetIdPattern, 'CSV 数据集 ID');
    const { from, to } = sampleBounds(input);
    const { limit = maxBars } = input;
    if (!Number.isInteger(limit) || limit < 1 || limit > maxBars) throw new Error(`limit 须为 1–${maxBars}。`);
    return csvDatasets.read(id, { from, to, limit, recent: true });
  }

  async function freezeCsvDataset(args) {
    const input = fields(args, ['dataset_id', 'from', 'to']);
    const id = parseId(input.dataset_id, csvDatasetIdPattern, 'CSV 数据集 ID');
    const { from, to } = sampleBounds(input);
    const saved = csvDatasets.read(id, { from, to, limit: maxBars + 1 });
    const { dataset, csv } = normalizeCsv(saved.dataset, saved.csv);
    return freezeCsvSample(dataset, csv, id, from, to);
  }

  function freezeCsvSample(dataset, csv, id, from, to) {
    const warnings = ['样本来自本机 CSV，使用导入时确认的时间口径。'];
    if (csv.excluded_rows) warnings.push(`最近导入时排除了 ${csv.excluded_rows} 根未确认 K 线。`);
    return freeze(dataset, {
      source: 'csv', csv_dataset_id: id, csv, symbol: csv.symbol ?? dataset.name, period: csv.period,
      policy: csvPolicy, time_basis: csvTimeBasis[csv.time_basis], warnings,
    }, from, to);
  }

  function listHistoryDatasets(args) {
    const input = fields(args, ['source', 'price_basis', 'query', 'limit', 'offset']);
    const paging = page(input, 30);
    const { source, price_basis, query = '' } = input;
    if (typeof query !== 'string' || query.length > 64) throw new Error('筛选词过长。');
    const term = query.trim().toUpperCase();
    const empty = { total: 0, datasets: [] };
    if (isOnlineHistorySource(source)) return { ...paging, ...listOnlineHistory(dataDir, source, { ...paging, query: term }) };
    if (source === 'csv') {
      const { total, datasets } = csvDatasets.list({ ...paging, query: term });
      return { ...paging, total, datasets: datasets.map(({ dataset_id, symbol, label, period, origin, first_bar, last_bar, csv, bars, updated_at }) => ({
        ref: { source, kind: 'csv', id: dataset_id }, symbol, label, period, first_bar, last_bar, bars, origin,
        price_basis: csv.price_basis ?? 'unknown', currency: csv.currency, file_name: csv.file_name,
        declared_source: csv.data_source, fetched_at: Date.parse(updated_at),
      })) };
    }
    if (source !== 'longbridge') throw new Error('本机行情来源无效。');
    if (price_basis !== undefined && !['unadjusted', 'forward'].includes(price_basis)) throw new Error('长桥价格口径无效。');
    if (price_basis === 'forward') {
      return { ...paging, ...readHistoryDatabase(dataDir, forwardCacheFile, db => {
        const scope = "FROM forward_history_snapshot WHERE json_array_length(candles) >= 2 AND (instr(symbol, ?) > 0 OR ? = '')";
        const { total } = db.prepare(`SELECT count(*) AS total ${scope}`).get(term, term);
        const datasets = db.prepare(`SELECT snapshot_id, symbol, period, trade_sessions, as_of,
          json_array_length(candles) AS bars, json_extract(candles,'$[0].time') AS first_time,
          json_extract(candles,'$[#-1].time') AS last_time ${scope}
          ORDER BY as_of DESC, snapshot_id LIMIT ? OFFSET ?`).all(term, term, paging.limit, paging.offset).map(row => ({
          ref: { source, kind: 'forward', id: row.snapshot_id }, symbol: row.symbol, period: row.period,
          trade_sessions: row.trade_sessions, price_basis, bars: row.bars,
          first_bar: historyIso(row.first_time), last_bar: historyIso(row.last_time), fetched_at: row.as_of,
        }));
        return { total, datasets };
      }, empty) };
    }
    return { ...paging, ...readHistoryDatabase(dataDir, cacheFile, db => {
      const scope = `FROM candle WHERE policy IN (?, ?) AND (instr(symbol, ?) > 0 OR ? = '')
        GROUP BY policy, symbol, period HAVING count(*) >= 2`;
      const values = [cachePolicy, fullSessionPolicy, term, term];
      const { total } = db.prepare(`SELECT count(*) AS total FROM (SELECT 1 ${scope})`).get(...values);
      const datasets = db.prepare(`SELECT policy, symbol, period, count(*) AS bars, min(time) AS first_time, max(time) AS last_time
        ${scope} ORDER BY symbol, period, policy LIMIT ? OFFSET ?`).all(...values, paging.limit, paging.offset).map(row => {
        const trade_sessions = row.policy === fullSessionPolicy ? 'all' : 'intraday';
        return {
          ref: { source, kind: 'cache', symbol: row.symbol, period: row.period, trade_sessions },
          symbol: row.symbol, period: row.period, trade_sessions, price_basis: 'unadjusted', bars: row.bars,
          first_bar: historyIso(row.first_time), last_bar: historyIso(row.last_time),
        };
      });
      return { total, datasets };
    }, empty) };
  }

  function resolveHistoryDataset(args, { recent = false } = {}) {
    const { ref } = fields(args, ['ref', 'from', 'to']);
    const bounds = sampleBounds(args);
    const { source, kind } = fields(ref, ['source', 'kind', 'id', 'symbol', 'period', 'trade_sessions'], '本机行情定位');
    if (source === 'csv' && kind === 'csv') {
      fields(ref, ['source', 'kind', 'id'], 'CSV 行情定位');
      const id = parseId(ref.id, csvDatasetIdPattern, 'CSV 数据集 ID');
      const saved = csvDatasets.read(id, { ...bounds, limit: recent ? maxBars : maxBars + 1, recent });
      return { ...normalizeCsv(saved.dataset, saved.csv), bounds, csvId: id };
    }
    if (kind === 'online' && isOnlineHistorySource(source)) {
      fields(ref, ['source', 'kind', 'id'], '在线历史行情定位');
      return { dataset: readOnlineHistory(dataDir, source, ref.id, bounds, checkedCandles), bounds };
    }
    if (source !== 'longbridge') throw new Error('本机行情来源与数据类型不一致。');
    if (kind === 'cache') {
      fields(ref, ['source', 'kind', 'symbol', 'period', 'trade_sessions'], '长桥缓存定位');
      const market = marketRequest(ref);
      const sample = cachedSample(dataDir, market, bounds.from, bounds.to);
      return { dataset: cachedDataset(market, sample), bounds, market, sourceTimes: sample.sourceTimes };
    }
    if (kind === 'forward') {
      fields(ref, ['source', 'kind', 'id'], '前复权批次定位');
      const id = parseId(ref.id, forwardSnapshotPattern, '前复权批次 ID');
      const stored = storedForwardBatch(dataDir, id);
      const market = marketRequest(stored);
      const sample = forwardRange(stored, bounds.from, bounds.to);
      const dataset = forwardDataset(market, sample.candles, stored.as_of, id);
      return { dataset, bounds, market: { ...market, policy: forwardPolicy(market.sessions) }, sourceTimes: sample.sourceTimes };
    }
    throw new Error('本机行情来源与数据类型不一致。');
  }

  function readHistoryDataset(args) {
    const { dataset, csv } = resolveHistoryDataset(args, { recent: true });
    return { dataset, ...(csv && { csv }) };
  }

  function freezeHistoryDataset(args) {
    const { dataset, bounds: { from, to }, market, sourceTimes, csv, csvId } = resolveHistoryDataset(args);
    if (csv) return freezeCsvSample(dataset, csv, csvId, from, to);
    if (dataset.stockData) return freezeStockData(dataset, from, to);
    return freezeMarketSample(dataset, market, sourceTimes, from, to);
  }

  function freezeCached(market, from, to, submitted) {
    const sample = cachedSample(dataDir, market, from, to);
    const dataset = cachedDataset(market, sample);
    if (submitted && JSON.stringify(submitted.candles) !== JSON.stringify(dataset.candles)) {
      throw new Error('本机缓存已变化，请重新运行以使用最新样本。');
    }
    return freezeMarketSample(dataset, market, sample.sourceTimes, from, to);
  }

  function freezeMarketSample(dataset, market, sourceTimes, from, to) {
    const { symbol, period, policy } = market;
    const dailyOrHigher = dataset.interval >= 86400;
    return freeze(dataset, {
      source: 'cache', symbol, period, policy, ...forwardPriceMetadata(dataset),
      time_basis: dailyOrHigher ? 'exchange_date_label_utc' : 'provider_utc',
      warnings: [dataset.priceBasis === 'forward' ? forwardWarning : dailyOrHigher
        ? '样本来自本机缓存，时间为交易日展示标签。' : '样本来自本机缓存。'],
    }, from, to, sourceTimes, market);
  }

  function freezeForward(submitted, market, from, to) {
    const { priceBasis, priceBasisAsOf, priceBasisSnapshot } = submitted;
    if (priceBasis !== 'forward' || submitted.demo || !submitted.hasVolume || !market || isCustomMarketPeriod(market.period)) {
      throw new Error('请从已加载的长桥前复权快照选择历史样本。');
    }
    const { candles, sourceTimes } = readForwardHistory(dataDir, submitted, market, from, to);
    const dataset = forwardDataset(market, candles, priceBasisAsOf, priceBasisSnapshot);
    return freezeMarketSample(dataset, { ...market, policy: forwardPolicy(market.sessions) }, sourceTimes, from, to);
  }

  function freezeStockData(dataset, from, to) {
    const { stockData, name: symbol } = dataset;
    return freeze(dataset, {
      source: 'current', symbol, period: '1D', policy: stockDataPolicy(stockData),
      time_basis: 'exchange_date_label_utc',
      warnings: [`样本来自 ${stockData.source === 'tencent' ? '腾讯行情' : 'Yahoo Finance'} 的本机历史批次。`],
    }, from, to);
  }

  async function freezeSnapshot(args) {
    const { source = 'cache' } = fields(args, ['source', 'symbol', 'period', 'from', 'to', 'trade_sessions']);
    if (source !== 'cache' && source !== 'demo') throw new Error('来源须为 cache 或 demo。');
    const period = parsePeriod(args.period);
    const interval = marketPeriodSeconds(period);
    const pineTimeframe = marketPeriodTimeframe(period);
    const cadenceLabel = marketPeriodLabel(period);
    const { from, to } = sampleBounds(args);
    if (source === 'demo') {
      if (args.symbol !== undefined || args.trade_sessions !== undefined || (period !== '5m' && period !== '1h')) {
        throw new Error('演示数据支持 5m 或 1h，且不接受证券代码或交易时段。');
      }
      const demo = makeDemo(interval);
      const candles = checkedCandles(demo.candles.filter((bar) =>
        (from === null || bar.time >= from) && (to === null || bar.time < to)), true);
      return freeze({ ...demo, candles, pineTimeframe, cadenceLabel }, {
        source, symbol: null, period, policy: null, time_basis: 'synthetic_utc',
        warnings: ['样本为确定性演示行情。'],
      }, from, to);
    }
    return freezeCached(marketRequest(args), from, to);
  }

  function readCachedResearchSample(args) {
    const input = fields(args, ['symbol', 'period', 'trade_sessions', 'from', 'to']);
    const market = marketRequest(input);
    const { from, to } = sampleBounds(input);
    if (from === null || to === null) throw new Error('读取已准备的历史样本需要起止日期。');
    return cachedDataset(market, cachedSample(dataDir, market, from, to));
  }

  async function freezeCurrent(args) {
    const dataset = currentDataset(fields(args, ['dataset', 'from', 'to', 'market', 'origin']).dataset);
    const { from, to } = sampleBounds(args);
    if (dataset.candles.some(({ time, periodEnd }) => (from !== null && time < from)
      || (to !== null && (time >= to || (periodEnd !== undefined && periodEnd > to))))) {
      throw new Error('当前图表提交的 K 线超出冻结日期区间。');
    }
    const symbol = symbolPattern.test(dataset.name) ? dataset.name : null;
    const period = currentPeriod(dataset, symbol);
    const market = args.market === undefined ? undefined : marketRequest(fields(args.market, ['symbol', 'period', 'trade_sessions'], '行情范围'));
    const fromCache = args.origin === 'cache';
    const fromForward = args.origin === 'forward';
    if (args.origin !== undefined && (!(fromCache || fromForward) || !market || (fromCache && (from === null || to === null)))) {
      throw new Error('当前冻结样本的来源设置无效。');
    }
    if (market && (dataset.demo || market.symbol !== symbol || market.period !== period
      || (market.sessions ?? 'intraday') !== (dataset.marketTradeSessions ?? 'intraday'))) {
      throw new Error('当前图表与提交的标的、周期或时段不一致。');
    }
    if (dataset.stockData) {
      if (args.origin !== undefined || market) throw new Error('该样本须使用所选股票来源冻结。');
      const { stockData } = dataset;
      const stored = readOnlineHistory(dataDir, stockData.source, stockData.batchId, {
        from: from ?? dataset.candles[0].time, to: to ?? dataset.candles.at(-1).time + 1,
      }, checkedCandles);
      if (stored.name !== dataset.name || stored.hasVolume !== dataset.hasVolume
        || Object.keys(stored.stockData).some(name => stored.stockData[name] !== stockData[name])
        || JSON.stringify(stored.candles) !== JSON.stringify(dataset.candles)) {
        throw new Error('提交的样本与所选来源的本机历史批次不一致。');
      }
      return freezeStockData(stored, from, to);
    }
    if (fromForward) return freezeForward(dataset, market, from, to);
    if (dataset.priceBasis) throw new Error('前复权样本必须从已采集的本地前复权快照冻结。');
    if (fromCache) return freezeCached(market, from, to, dataset);
    const warnings = [market ? '样本来自工作台当前选定的长桥行情。' : '样本来自当前图表提交的 K 线。'];
    if (dataset.marketTradeSessions === 'all') warnings.push('当前图表选择美股全时段。');
    if (dataset.marketTradeSessions === 'intraday') warnings.push('当前图表仅选美股盘中时段。');
    return freeze(dataset, {
      source: 'current', symbol, period, policy: null, time_basis: 'current_chart_labels', warnings,
    }, from, to, undefined, market);
  }

  async function inspectCoverage(args, chart = false) {
    const input = fields(args, ['symbol', 'period', 'trade_sessions', 'from', 'to', ...(chart ? ['bar_times'] : [])]);
    const market = marketRequest(input);
    const { from, to } = sampleBounds(input);
    let candles = [];
    let cacheUnavailable = false;
    let truncated = false;
    if (chart) {
      if (!Array.isArray(input.bar_times) || input.bar_times.length > maxBars) throw new Error('覆盖检查的图表 K 线数量无效。');
      let previous = -Infinity;
      candles = input.bar_times.map((time) => {
        if (!Number.isSafeInteger(time) || time <= previous || !Number.isFinite(new Date(time * 1000).getTime())
          || (from !== null && time < from) || (to !== null && time >= to)) throw new Error('覆盖检查的图表时间或日期区间无效。');
        previous = time;
        return { time };
      });
    } else {
      try { ({ bars: candles, truncated } = cachedSample(dataDir, market, from, to)); }
      catch { cacheUnavailable = true; }
    }
    const coverage = describeMarketSample(dataDir, { candles, source: chart ? 'current' : 'cache', from, to,
      confirmed: true, tradeSessions: market.sessions, completeSample: !truncated && !cacheUnavailable,
    }, market);
    return { ...coverage, scope: chart ? 'chart' : 'cache', symbol: market.symbol, period: market.period,
      ...(cacheUnavailable ? { cache_unavailable: true } : {}), ...(truncated ? { sample_truncated: true } : {}),
    };
  }

  async function runBacktest(args, rerunOf, draft, experiment) {
    const { snapshot_id, source, name, tick_size: tickSize, trade_properties, evaluation } = fields(args,
      ['snapshot_id', 'source', 'parameters', 'name', 'tick_size', 'trade_properties', 'evaluation']);
    const snapshotId = parseId(snapshot_id, snapshotIdPattern, '行情快照 ID');
    if (typeof source !== 'string' || !source.trim() || source.length > maxScriptSize) {
      throw new Error('请提供符合长度限制的 Pine 策略源码。');
    }
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) {
      throw new Error('运行名称须为 1–80 个字符。');
    }
    const parameters = parseParameters(args.parameters);
    const tradeProperties = parsePineTradeProperties(trade_properties);
    if (tickSize !== undefined && (!Number.isFinite(tickSize) || tickSize <= 0)) throw new Error('模拟最小变动价位须为正数。');
    const snapshot = await loadSnapshot(snapshotId);
    const selected = selectEvaluation(snapshot.dataset, evaluation);
    const { dataset, warmupBars } = selected;
    const runtimeDataset = {
      ...dataset,
      candles: dataset.candles.map((bar) => ({ ...bar, volume: dataset.hasVolume ? bar.volume : NaN })),
    };
    const result = await executePine({ dataset: runtimeDataset, source, inputs: parameters, tradeProperties,
      tickSize: tickSize ?? snapshot.csv?.tick_size, warmupBars });
    if (!result?.strategy) throw new Error('策略回测需要包含 strategy() 的 Pine 脚本。');
    const accepted = new Set(result.inputs.map(({ id }) => id));
    for (const key of Object.keys(parameters)) {
      if (!accepted.has(key)) throw new Error(`脚本中没有可调参数 ${key}。`);
    }
    return storeRun({
      snapshot, result, name: name?.trim() ?? 'Pine 策略回测', parameters, runner: engine,
      strategyKind: 'pine', source, rerunOf, draft, tradeProperties, evaluation: selected.evaluation, experiment,
    });
  }

  async function listSnapshots(args) {
    const paging = page(fields(args, ['limit', 'offset']), 20);
    const ids = await archiveIds(snapshots, snapshotIdPattern);
    const selectedIds = ids.slice(paging.offset, paging.offset + paging.limit);
    const items = await Promise.all(selectedIds.map((id) =>
      stored(snapshots, id, 'summary.json', '行情快照摘要', { optional: true })));
    // Old snapshots may contain a full sample in their only archive file.
    for (const [index, summary] of items.entries()) {
      if (!summary) items[index] = snapshotSummary(await loadSnapshot(selectedIds[index]));
    }
    return { ...paging, total: ids.length, snapshots: items };
  }

  async function getSnapshot(args) {
    const { snapshot_id, include_candles = false } = fields(args, ['snapshot_id', 'include_candles', 'limit', 'offset']);
    if (typeof include_candles !== 'boolean') throw new Error('include_candles 须为布尔值。');
    const paging = page(args, 25);
    const snapshot = await loadSnapshot(parseId(snapshot_id, snapshotIdPattern, '行情快照 ID'));
    return {
      ...snapshotSummary(snapshot),
      ...(include_candles && { candles: seriesPage(snapshot.dataset.candles, paging) }),
    };
  }

  async function loadSnapshot(id) {
    const snapshot = await stored(snapshots, id, 'snapshot.json', '行情快照');
    if (snapshot.data_hash !== snapshotHash(snapshot, snapshot.dataset, snapshot.source_times)) {
      throw new Error('行情快照的内容与记录的摘要不符。');
    }
    if (snapshot.source === 'csv' || snapshot.dataset?.source === 'csv' || snapshot.csv !== undefined) {
      const { dataset, csv } = normalizeCsv(snapshot.dataset, snapshot.csv);
      if (snapshot.source !== 'csv' || snapshot.dataset.source !== 'csv' || snapshot.policy !== csvPolicy
        || !csvDatasetIdPattern.test(snapshot.csv_dataset_id) || snapshot.time_basis !== csvTimeBasis[csv.time_basis]
        || snapshot.symbol !== (csv.symbol ?? dataset.name) || snapshot.period !== csv.period) {
        throw new Error('CSV 行情快照与保存的来源信息不一致。');
      }
    }
    if (snapshot.dataset?.stockData) {
      const dataset = currentDataset(snapshot.dataset);
      if (snapshot.source !== 'current' || snapshot.policy !== stockDataPolicy(dataset.stockData)
        || snapshot.time_basis !== 'exchange_date_label_utc' || snapshot.symbol !== dataset.name || snapshot.period !== '1D') {
        throw new Error('股票行情快照与保存的来源信息不一致。');
      }
    }
    if (snapshot.dataset?.priceBasis === 'forward' || snapshot.price_basis === 'forward') {
      const dataset = currentDataset(snapshot.dataset);
      const metadata = forwardPriceMetadata(dataset);
      if (!metadata || snapshot.source !== 'cache' || snapshot.policy !== forwardPolicy(dataset.marketTradeSessions)
        || snapshot.symbol !== dataset.name || snapshot.period !== currentPeriod(dataset, snapshot.symbol)
        || Object.entries(metadata).some(([name, value]) => snapshot[name] !== value)) {
        throw new Error('前复权行情快照与保存的价格口径不一致。');
      }
    }
    return snapshot;
  }

  async function storeRun({ snapshot, result, name, parameters, runner, strategyKind, source, rerunOf, draft, tradeProperties, evaluation, experiment }) {
    const { dataset } = snapshot;
    const strategy = scoringStrategy(result.strategy, evaluation);
    const { equity, closedTrades, openTrades, riskEvents, warnings: strategyWarnings, ...stats } = strategy;
    const who = experiment ? { id: experiment.run_id, created_at: new Date().toISOString() } : identity('run');
    const summary = {
      ...who,
      run_id: who.id,
      snapshot_id: snapshot.snapshot_id,
      name,
      engine: runner,
      strategy_kind: strategyKind,
      source_hash: hash(source ?? JSON.stringify(parameters)),
      parameters,
      source: snapshot.source,
      symbol: snapshot.symbol,
      period: snapshot.period,
      coverage: snapshot.coverage,
      data_hash: snapshot.data_hash,
      policy: snapshot.policy,
      time_basis: snapshot.time_basis,
      ...(snapshot.source === 'csv' ? { csv_dataset_id: snapshot.csv_dataset_id, csv: snapshot.csv } : {}),
      ...forwardPriceMetadata(dataset),
      stats,
      performance: performanceSummary(dataset, strategy),
      ...(evaluation && { evaluation }),
      closed_trade_count: closedTrades.length,
      open_trade_count: openTrades.length,
      ...(riskEvents?.length ? { risk_event_count: riskEvents.length } : {}),
      warnings: [...new Set([...snapshot.warnings, ...(strategyWarnings ?? []), ...(result.warnings ?? [])])],
      ...(rerunOf ? { rerun_of: rerunOf } : {}),
      ...(experiment && { experiment_id: experiment.experiment_id, experiment_position: experiment.position }),
      ...(draft ? { ...draft, draft_parameters_hash: hash(JSON.stringify(parameters)) } : {}),
      ...(tradeProperties ? { trade_properties: tradeProperties, trade_properties_hash: hash(JSON.stringify(tradeProperties)) } : {}),
    };
    await publish(runs, who.id, {
      'summary.json': summary,
      'run.json': { ...summary, dataset, result: { ...result, strategy }, ...(source ? { pine_source: source } : {}) },
    });
    return summary;
  }

  async function rerunBacktest(args) {
    const id = parseId(fields(args, ['run_id']).run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    verifyTradeProperties(run);
    const snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
    if (snapshot.data_hash !== run.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    verifyEvaluation(run, snapshot.dataset);
    if (run.strategy_kind === 'python') {
      if (hash(JSON.stringify(run.parameters)) !== run.source_hash) throw new Error('已保存的 Python 模板参数与运行摘要不符。');
      return runPythonBacktest({ snapshot_id: run.snapshot_id, name: run.name, ...run.parameters, evaluation: run.evaluation?.requested }, id);
    }
    if (typeof run.pine_source !== 'string') {
      throw new Error('该旧运行未保存 Pine 源码。请用原策略与快照创建新回测。');
    }
    if (hash(run.pine_source) !== run.source_hash) throw new Error('已保存的 Pine 源码与运行摘要不符。');
    verifyDraftParameters(run);
    return runBacktest({
      snapshot_id: run.snapshot_id,
      source: run.pine_source,
      parameters: run.parameters,
      name: run.name,
      tick_size: run.result.strategy.tickSize,
      trade_properties: run.trade_properties,
      evaluation: run.evaluation?.requested,
    }, id, draftOrigin(run));
  }

  async function forkDraft(args) {
    const { base_run_id, name } = fields(args, ['base_run_id', 'name']);
    const id = parseId(base_run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    if (run.strategy_kind === 'python' || typeof run.pine_source !== 'string') {
      throw new Error('请选择已有 Pine 源码的回测作为草稿基线。');
    }
    const source = strategyDraftSource(run.pine_source);
    if (hash(source) !== run.source_hash) throw new Error('已保存的 Pine 源码与运行摘要不符。');
    verifyDraftParameters(run);
    verifyTradeProperties(run);
    const base_snapshot_id = parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(base_snapshot_id);
    if (snapshot.data_hash !== run.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    verifyEvaluation(run, snapshot.dataset);
    const title = name === undefined ? `${run.name.trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 76)}（草稿）` : name;
    return drafts.fork({ base_run_id: id, base_snapshot_id, name: strategyDraftName(title), source,
      parameters: parseParameters(run.parameters),
      execution: draftExecution({ tick_size: run.result?.strategy?.tickSize,
        trade_properties: run.trade_properties, evaluation: run.evaluation?.requested }) });
  }

  function createDraft(args) {
    const { name, source, parameters, execution } = fields(args, ['name', 'source', 'parameters', 'execution']);
    return drafts.create({ name: strategyDraftName(name), source: strategyDraftSource(source),
      parameters: parseParameters(parameters), execution: draftExecution(execution) });
  }

  function updateDraft(args) {
    const { draft_id, expected_revision, name, source, parameters, execution } = fields(args,
      ['draft_id', 'expected_revision', 'name', 'source', 'parameters', 'execution']);
    const id = parseId(draft_id, draftIdPattern, '草稿 ID');
    if (name === undefined && source === undefined && parameters === undefined && execution === undefined) {
      throw new Error('请提供要修改的草稿内容。');
    }
    return drafts.update({ draft_id: id, expected_revision: draftRevision(expected_revision),
      ...(name === undefined ? {} : { name: strategyDraftName(name) }),
      ...(source === undefined ? {} : { source: strategyDraftSource(source) }),
      ...(parameters === undefined ? {} : { parameters: parseParameters(parameters) }),
      ...(execution === undefined ? {} : { execution: draftExecution(execution) }),
    });
  }

  function getDraft(args) {
    const { draft_id, revision } = fields(args, ['draft_id', 'revision']);
    return drafts.get({ draft_id: parseId(draft_id, draftIdPattern, '草稿 ID'),
      ...(revision === undefined ? {} : { revision: draftRevision(revision) }) });
  }

  function listDrafts(args) {
    return drafts.list(page(fields(args, ['limit', 'offset']), 20));
  }

  function listDraftRevisions(args) {
    const paging = page(fields(args, ['draft_id', 'limit', 'offset']), 20);
    return drafts.revisions({ draft_id: parseId(args.draft_id, draftIdPattern, '草稿 ID'), ...paging });
  }

  async function runDraftBacktest(args, workspace = false, experiment) {
    const { draft_id, revision, snapshot_id, tick_size, parameters, trade_properties, evaluation } = fields(args,
      ['draft_id', 'revision', 'snapshot_id', 'tick_size', 'evaluation', ...(workspace ? ['parameters', 'trade_properties'] : [])]);
    const draft = getDraft({ draft_id, revision: draftRevision(revision) });
    if (hash(draft.source) !== draft.source_hash) throw new Error('草稿源码与保存的指纹不符。');
    const snapshotId = snapshot_id === undefined ? draft.base_snapshot_id : snapshot_id;
    if (snapshotId === null) throw new Error('请在回测工作区选择行情样本后运行此草稿。');
    if (experiment && (experiment.source_hash !== draft.source_hash || experiment.data_hash !== (await loadSnapshot(snapshotId)).data_hash)) {
      throw new Error('实验固定的源码或行情指纹不匹配。');
    }
    const inherited = draftExecution(draft.execution);
    const overrides = parsePineTradeProperties(trade_properties);
    const execution = draftExecution({
      tick_size: tick_size === undefined ? inherited?.tick_size : tick_size ?? undefined,
      trade_properties: trade_properties === undefined ? inherited?.trade_properties
        : overrides && { ...inherited?.trade_properties, ...overrides },
      evaluation: evaluation === undefined ? inherited?.evaluation : evaluation ?? undefined,
    });
    return runBacktest({ snapshot_id: snapshotId, name: draft.name, source: draft.source,
      parameters: parameters === undefined ? draft.parameters : parameters, ...execution,
    }, undefined, {
      draft_id: draft.draft_id, draft_revision: draft.revision, base_run_id: draft.base_run_id,
      ...draftExecutionChanges(inherited, execution),
    }, experiment);
  }

  async function createExperiment(args) {
    const request = fields(args, ['request_id', 'name', 'draft_id', 'revision', 'snapshot_id', 'evaluation',
      'parameter_sets', 'cost_cases'], '实验计划');
    const { request_id, evaluation } = request;
    if (typeof request_id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(request_id)) {
      throw new Error('请提供有效的实验请求 ID。');
    }
    const name = strategyDraftName(request.name);
    const draft = getDraft({ draft_id: request.draft_id, revision: draftRevision(request.revision) });
    const snapshotId = parseId(request.snapshot_id ?? draft.base_snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(snapshotId);
    const { evaluation: scope } = selectEvaluation(snapshot.dataset,
      evaluation === null ? undefined : evaluation ?? draft.execution?.evaluation);

    function variants(values, group, valueOf) {
      if (!Array.isArray(values) || values.length < 1 || values.length > 12) throw new Error(`${group}须包含 1–12 项。`);
      const names = new Set();
      return values.map(value => {
        const variant = valueOf(value);
        const label = strategyDraftName(value.name);
        if (names.has(label)) throw new Error(`${group}名称须唯一。`);
        names.add(label);
        return { name: label, ...variant };
      });
    }
    const parameters = variants(request.parameter_sets, '参数组', value => {
      const { inputs } = fields(value, ['name', 'inputs'], '参数组');
      return { inputs: Object.fromEntries(Object.entries(parseParameters(inputs)).sort()) };
    });
    const costs = variants(request.cost_cases, '成本场景', value => {
      const { trade_properties, tick_size } = fields(value, ['name', 'trade_properties', 'tick_size'], '成本场景');
      const overrides = trade_properties === undefined ? undefined
        : fields(trade_properties, experimentCostFields, '实验交易成本');
      return draftExecution({ tick_size, trade_properties: overrides }) ?? {};
    });
    if (parameters.length * costs.length > 24) throw new Error('一个实验最多包含 24 个回测组合。');
    const plan = {
      name, draft_id: draft.draft_id, revision: draft.revision, draft_name: draft.name, source_hash: draft.source_hash,
      snapshot_id: snapshot.snapshot_id, data_hash: snapshot.data_hash, symbol: snapshot.symbol, period: snapshot.period,
      evaluation: scope ?? null, parameters, costs,
    };
    if (Buffer.byteLength(JSON.stringify(plan)) > 128_000) throw new Error('实验参数超出大小上限。');
    const items = parameters.flatMap((parameter, index) => costs.map((cost, costIndex) => ({
      position: index * costs.length + costIndex + 1, parameter_set: parameter.name, cost_case: cost.name,
      run_id: identity('run').id,
    })));
    return experiments.create(identity('exp'), request_id, plan, items);
  }

  function experimentId(args, extra = []) {
    return parseId(fields(args, ['experiment_id', ...extra]).experiment_id, experimentIdPattern, '实验 ID');
  }

  async function experimentReceipt(plan, item) {
    const archived = await stored(runs, item.run_id, 'summary.json', '实验回测档案', { optional: true });
    if (!archived) return null;
    if (archived.experiment_id !== plan.experiment_id || archived.experiment_position !== item.position
      || archived.draft_id !== plan.draft_id || archived.draft_revision !== plan.revision
      || archived.source_hash !== plan.source_hash || archived.snapshot_id !== plan.snapshot_id
      || archived.data_hash !== plan.data_hash || JSON.stringify(archived.evaluation ?? null) !== JSON.stringify(plan.evaluation)) {
      throw new Error('已发布的回测档案与实验计划不匹配。');
    }
    const { stats } = archived;
    return { performance: archived.performance, closed_trade_count: archived.closed_trade_count,
      open_trade_count: archived.open_trade_count, costs: { commission_type: stats.commissionType,
        commission_value: stats.commissionValue, slippage: stats.slippage, tick_size: stats.tickSize } };
  }

  async function advanceExperiment(args) {
    const id = experimentId(args);
    const claimed = experiments.claim(id);
    if (!claimed) return experiments.get(id);
    const { item, plan, lease } = claimed;
    let result;
    let failure;
    try {
      result = await experimentReceipt(plan, item);
      if (!result) {
        const parameter = plan.parameters.find(group => group.name === item.parameter_set);
        const cost = plan.costs.find(group => group.name === item.cost_case);
        const draft = getDraft({ draft_id: plan.draft_id, revision: plan.revision });
        try {
          await runDraftBacktest({
            draft_id: plan.draft_id, revision: plan.revision, snapshot_id: plan.snapshot_id,
            parameters: { ...draft.parameters, ...parameter.inputs }, trade_properties: cost.trade_properties,
            tick_size: cost.tick_size, evaluation: plan.evaluation?.requested ?? null,
          }, true, { experiment_id: id, position: item.position, run_id: item.run_id,
            source_hash: plan.source_hash, data_hash: plan.data_hash });
        } catch (error) {
          if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        }
        result = await experimentReceipt(plan, item);
        if (!result) throw new Error('实验回测尚未归档。');
      }
    } catch (error) {
      failure = error instanceof Error ? error.message.slice(0, 520) : '实验回测失败。';
    }
    return experiments.finish(id, item.position, lease, result, failure ?? null);
  }

  async function getResearchEngines(args) {
    fields(args, []);
    const [openpinescript, ml4t] = await Promise.all([
      engineAvailability('openpinescript'), engineAvailability('ml4t'),
    ]);
    return { openpinescript, ml4t };
  }

  function engineAvailability(id) {
    return independent?.availability(id) ?? Promise.resolve({
      engine: id === 'openpinescript' ? 'OpenPineScript' : 'ML4T Backtest', version: '0.2.2',
      available: false, reason: '当前环境未加载独立研究运行器。',
    });
  }

  async function runVerification(args) {
    const id = parseId(fields(args, ['run_id']).run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    const details = {
      run_id: id, snapshot_id: run.snapshot_id, engine: secondaryEngine,
      source_hash: run.source_hash, data_hash: run.data_hash,
    };
    const unavailable = (status, reason_code, reason) => ({ ...details, status, reason_code, reason, coverage: [], comparisons: [], notes: [] });
    if (run.engine !== engine || typeof run.pine_source !== 'string' || !run.result?.strategy) {
      return unavailable('unsupported', 'pine_source_required', '请选择保存了原始策略源码的 PineTS 回测。');
    }
    verifyTradeProperties(run);
    if (run.evaluation?.warmup?.bars) {
      return unavailable('unsupported', 'warmup_order_gate_unavailable', '独立引擎暂不支持在预热期禁止下单，无法复验相同窗口。');
    }
    if (['stop_loss_pct', 'take_profit_pct', 'max_drawdown_pct', 'margin_long', 'margin_short'].some((key) =>
      key.startsWith('margin_') ? run.trade_properties?.[key] !== undefined : Boolean(run.trade_properties?.[key]))) {
      return unavailable('unsupported', 'workbench_risk_unavailable', '独立引擎暂不复验工作台止损、止盈、回撤或保证金覆盖。');
    }
    const available = await engineAvailability('openpinescript');
    if (!available.available) return unavailable('unavailable', 'engine_unavailable', available.reason);
    if (hash(run.pine_source) !== run.source_hash) throw new Error('已保存的 Pine 源码与运行摘要不符。');
    const snapshotId = parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(snapshotId);
    if (run.data_hash !== snapshot.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    verifyEvaluation(run, snapshot.dataset);
    const { dataset } = selectEvaluation(snapshot.dataset, run.evaluation?.requested);
    const {
      initialCapital, currency, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue,
    } = run.result.strategy;
    let second;
    try {
      ({ result: second } = await independent.executeOpenpine({
        dataset, source: run.pine_source, inputs: run.result.inputs,
        reference: { initialCapital, currency, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue,
          overrides: run.trade_properties && readPineTradeProperties(run.trade_properties) },
      }));
    } catch (error) {
      return unavailable('unsupported', 'outside_engine_support', error instanceof Error ? error.message : '独立引擎无法执行该策略。');
    }
    if (!second?.strategy) return unavailable('not_covered', 'strategy_result_missing', '独立引擎没有返回可核对的策略数据。');
    second.strategy = scoringStrategy(second.strategy, run.evaluation);
    const who = identity('verify');
    const report = {
      ...who, verification_id: who.id, ...details,
      ...compareIndependentResults(run.result, second), result: second,
      performance: { primary: performanceSummary(snapshot.dataset, run.result.strategy),
        independent: performanceSummary(snapshot.dataset, second.strategy) },
      ...(run.evaluation && { evaluation: run.evaluation }),
    };
    await publish(join(verifications, id), who.id, { 'verification.json': report });
    return { ...report, dataset: snapshot.dataset };
  }

  async function latestVerification(id, original, snapshot) {
    const directory = join(verifications, id);
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw new Error('无法读取独立复核历史。');
    }
    const recent = entries.filter((entry) => entry.isDirectory() && verificationIdPattern.test(entry.name))
      .map((entry) => entry.name).sort().at(-1);
    if (!recent) return null;
    const report = await stored(directory, recent, 'verification.json', '独立复核');
    original ??= await stored(runs, id, 'run.json', '回测结果');
    if (report.run_id !== id || report.snapshot_id !== original.snapshot_id
      || report.data_hash !== original.data_hash || report.source_hash !== original.source_hash
      || !report.result?.strategy) {
      throw new Error('独立复核与原始策略或行情摘要不符。');
    }
    snapshot ??= await loadSnapshot(parseId(report.snapshot_id, snapshotIdPattern, '行情快照 ID'));
    if (snapshot.data_hash !== report.data_hash) throw new Error('独立复核与原始策略或行情摘要不符。');
    return { ...report, dataset: snapshot.dataset };
  }

  function getVerification(args) {
    const id = parseId(fields(args, ['run_id']).run_id, runIdPattern, '运行 ID');
    return latestVerification(id);
  }

  async function runPythonBacktest(args, rerunOf) {
    const { snapshot_id, name, evaluation } = fields(args, [
      'snapshot_id', 'name', 'template', 'fast', 'slow', 'quantity', 'initial_capital', 'commission_percent',
      'quantity_type', ...pythonRiskKeys, 'evaluation',
    ]);
    const parameters = pythonParameters(args);
    const id = parseId(snapshot_id, snapshotIdPattern, '行情快照 ID');
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) {
      throw new Error('运行名称须为 1–80 个字符。');
    }
    const snapshot = await loadSnapshot(id);
    const selected = selectEvaluation(snapshot.dataset, evaluation);
    if (selected.dataset.candles.length <= parameters.slow) {
      throw new Error(`该慢线需要至少 ${parameters.slow + 1} 根已确认 K 线。`);
    }
    const available = await engineAvailability('ml4t');
    if (!available.available) throw new Error(available.reason);
    const { result } = await independent.executeMl4t({ dataset: selected.dataset, parameters, warmupBars: selected.warmupBars });
    if (!result?.strategy || !Array.isArray(result.strategy.equity)) {
      throw new Error('ML4T 没有返回结构化回测结果。');
    }
    return storeRun({
      snapshot, result, parameters, runner: pythonEngine, strategyKind: 'python', rerunOf, evaluation: selected.evaluation,
      name: name?.trim() ?? (parameters.template === 'sma-cross' ? 'Python SMA 交叉' : 'Python EMA 交叉'),
    });
  }

  async function listRuns(args) {
    const input = fields(args, ['limit', 'offset', 'symbol', 'query', 'created_from', 'created_to', 'experiment_id']);
    const paging = page(input, 20);
    const symbol = input.symbol === undefined ? null : parseSymbol(input.symbol);
    const experiment = input.experiment_id === undefined ? null : parseId(input.experiment_id, experimentIdPattern, '实验 ID');
    if (input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 160)) throw new Error('策略名称搜索词无效。');
    const query = input.query?.trim().toLowerCase();
    const from = parseDate(input.created_from, 'created_from');
    const to = parseDate(input.created_to, 'created_to');
    if (from !== null && to !== null && from >= to) throw new Error('创建日期范围无效。');
    const ids = await archiveIds(runs, runIdPattern);
    const read = id => stored(runs, id, 'summary.json', '运行记录');
    if (!symbol && !experiment && !query && from === null && to === null) {
      return { ...paging, total: ids.length, runs: await Promise.all(ids.slice(paging.offset, paging.offset + paging.limit).map(read)) };
    }
    const items = [];
    let total = 0;
    for (let offset = 0; offset < ids.length; offset += 64) {
      const chunk = await Promise.all(ids.slice(offset, offset + 64).map(read));
      for (const run of chunk) {
        const created = Date.parse(run.created_at) / 1000;
        if ((symbol && run.symbol !== symbol) || (experiment && run.experiment_id !== experiment)
          || (query && !run.name?.toLowerCase().includes(query))
          || (from !== null && !(created >= from)) || (to !== null && !(created < to))) continue;
        if (total >= paging.offset && items.length < paging.limit) items.push(run);
        total++;
      }
    }
    return { ...paging, total, runs: items };
  }

  async function getReport(args) {
    const id = parseId(fields(args, ['run_id', 'limit', 'offset']).run_id, runIdPattern, '运行 ID');
    const paging = page(args, 25);
    const summary = await stored(runs, id, 'summary.json', '运行记录');
    const run = await stored(runs, id, 'run.json', '回测结果');
    verifyTradeProperties(summary);
    verifyTradeProperties(run);
    verifyEvaluation(run);
    if (JSON.stringify(summary.evaluation) !== JSON.stringify(run.evaluation)) throw new Error('回测摘要与计分窗口不一致。');
    if (summary.trade_properties_hash !== run.trade_properties_hash) throw new Error('回测摘要与归档交易参数不一致。');
    return { ...summary, performance: summary.performance ?? performanceSummary(run.dataset, run.result.strategy),
      trades: tradePage(run.result.strategy, paging) };
  }

  async function getRunInputs(args) {
    const run = await getStoredRun(fields(args, ['run_id']));
    const { run_id, snapshot_id, engine, strategy_kind, parameters, source_hash, pine_source, trade_properties } = run;
    if (typeof pine_source === 'string' && hash(pine_source) !== source_hash) {
      throw new Error('已保存的 Pine 源码与运行摘要不符。');
    }
    if (strategy_kind === 'python' && hash(JSON.stringify(parameters)) !== source_hash) {
      throw new Error('已保存的 Python 模板参数与运行摘要不符。');
    }
    verifyDraftParameters(run);
    const { initialCapital, currency, defaultQtyType, defaultQtyValue, commissionType, commissionValue,
      slippage, tickSize, processOrdersOnClose, calcOnOrderFills } = run.result.strategy;
    return {
      run_id, snapshot_id, engine, strategy_kind, source_hash, ...draftOrigin(run),
      pine_source: pine_source ?? null, parameters, pine_inputs: run.result.inputs ?? [],
      ...(run.evaluation && { evaluation: run.evaluation }),
      ...(trade_properties && { trade_properties }),
      settings: { initialCapital, currency, defaultQtyType, defaultQtyValue, commissionType, commissionValue,
        slippage, tickSize, processOrdersOnClose, calcOnOrderFills },
    };
  }

  async function getRunPerformance(args) {
    const { run_id, period } = fields(args, ['run_id', 'period', 'limit', 'offset']);
    const paging = page(args, 25);
    const run = await getStoredRun({ run_id });
    const { dataset, result } = run;
    const sizes = backtestPeriodSizes(dataset.interval);
    if (period !== undefined && !sizes.includes(period)) throw new Error('请选择与行情周期兼容的绩效分期。');
    return { run_id, snapshot_id: run.snapshot_id, time_basis: run.time_basis, currency: result.strategy.currency,
      period_sizes: sizes, performance: performanceSummary(dataset, result.strategy),
      ...(run.evaluation && { evaluation: run.evaluation }),
      ...(period && { period, periods: seriesPage(buildBacktestPeriods(dataset, buildBacktestPerformance(dataset, result.strategy), period), paging) }),
    };
  }

  async function getRunEquity(args) {
    const { run_id } = fields(args, ['run_id', 'limit', 'offset']);
    const paging = page(args, 25);
    const run = await getStoredRun({ run_id });
    const { currency, equity } = run.result.strategy;
    return { run_id, snapshot_id: run.snapshot_id, currency, time_basis: run.time_basis, equity: seriesPage(equity, paging) };
  }

  async function getRunPlots(args) {
    const { run_id, plot_key } = fields(args, ['run_id', 'plot_key', 'limit', 'offset']);
    if (plot_key !== undefined && (typeof plot_key !== 'string' || !plot_key.length || plot_key.length > maxScriptSize)) {
      throw new Error('Pine 输出标识无效。');
    }
    const paging = page(args, 25);
    const run = await getStoredRun({ run_id });
    const entries = Object.entries(run.result.plots ?? {}).filter(([, plot]) =>
      Array.isArray(plot?.data) && plot.data.length > 0 && plot.data.every(({ time, value }) =>
        Number.isFinite(time) && (value == null || Number.isFinite(value) || typeof value === 'boolean')));
    const metadata = { run_id, snapshot_id: run.snapshot_id, time_basis: run.time_basis };
    if (plot_key === undefined) {
      return { ...metadata, plots: seriesPage(entries.map(([key, plot]) => ({
        plot_key: key, title: plot.title || key, points: plot.data.length,
      })), paging) };
    }
    const match = entries.find(([key]) => key === plot_key);
    if (!match) throw new Error('找不到该次运行的数值或布尔 Pine 输出。');
    const [, plot] = match;
    const points = seriesPage(plot.data, paging);
    return { ...metadata, plot_key, title: plot.title || plot_key, points: {
      ...points, items: points.items.map(({ time, value }) => ({ time: time / 1000, value: value ?? null })),
    } };
  }

  async function getStoredRun(args) {
    const id = parseId(fields(args, ['run_id']).run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    verifyTradeProperties(run);
    verifyEvaluation(run);
    if (!marketSessionModes.has(run.dataset?.marketTradeSessions)
      || (Array.isArray(run.dataset?.candles) && run.dataset.candles.some((bar) => !candleSessions.has(bar?.tradeSession)))) {
      throw new Error('回测结果包含无效的交易时段。');
    }
    if (run.source === 'csv' || run.dataset?.source === 'csv' || run.csv !== undefined || run.csv_dataset_id !== undefined) {
      const snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
      if (snapshot.source !== run.source || snapshot.csv_dataset_id !== run.csv_dataset_id
        || JSON.stringify(run.csv) !== JSON.stringify(snapshot.csv)
        || run.data_hash !== snapshot.data_hash || JSON.stringify(run.dataset) !== JSON.stringify(snapshot.dataset)) {
        throw new Error('回测归档与 CSV 行情快照不一致。');
      }
    } else if (run.dataset?.stockData) {
      const snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
      if (run.data_hash !== snapshot.data_hash || JSON.stringify(run.dataset) !== JSON.stringify(snapshot.dataset)) {
        throw new Error('回测归档与所选来源的行情快照不一致。');
      }
    } else if (run.price_basis === 'forward' || run.dataset?.priceBasis === 'forward') {
      const snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
      if (run.data_hash !== snapshot.data_hash || JSON.stringify(run.dataset) !== JSON.stringify(snapshot.dataset)
        || Object.entries(forwardPriceMetadata(snapshot.dataset) ?? {}).some(([name, value]) => run[name] !== value)) {
        throw new Error('回测归档与前复权行情快照不一致。');
      }
    }
    return run;
  }

  function verifiedObservationMarket(snapshot) {
    const unavailable = () => new Error('draftObservationMarketRequired');
    try {
      const dataset = currentDataset(snapshot.dataset);
      if (dataset.priceBasis === 'forward' || dataset.stockData) throw unavailable();
      const market = marketRequest({ symbol: snapshot.symbol, period: snapshot.period,
        trade_sessions: dataset.marketTradeSessions ?? 'intraday' });
      if (dataset.demo || !dataset.hasVolume || dataset.name !== market.symbol || snapshot.symbol !== market.symbol
        || currentPeriod(dataset, market.symbol) !== market.period || snapshot.period !== market.period) throw unavailable();

      const [first] = dataset.candles;
      const last = dataset.candles.at(-1);
      const custom = isCustomMarketPeriod(market.period);
      if (snapshot.source === 'cache') {
        const expectedBasis = dataset.interval >= 86400 ? 'exchange_date_label_utc' : 'provider_utc';
        const validTimes = custom ? snapshot.source_times === undefined : Array.isArray(snapshot.source_times)
          && snapshot.source_times.length === dataset.candles.length && snapshot.source_times.every(Number.isSafeInteger);
        if (snapshot.policy !== market.policy || snapshot.time_basis !== expectedBasis || !validTimes) throw unavailable();
      } else if (snapshot.source === 'current' && snapshot.policy === null && snapshot.time_basis === 'current_chart_labels'
        && snapshot.coverage?.latest_confirmed_bar === iso(last.time)) {
        // A chart snapshot is supplied by the view. Prove its full OHLCV sample against the native cache.
        const to = custom && last.periodEnd ? last.periodEnd + 1 : last.time + 1;
        const cached = cachedDataset(market, cachedSample(dataDir, market, first.time, to)).candles;
        const normalize = (bars) => bars.map(({ tradeSession, ...bar }) => [bar,
          !custom && market.sessions === 'intraday' && tradeSession === 'regular' ? undefined : tradeSession]);
        if (JSON.stringify(normalize(cached)) !== JSON.stringify(normalize(dataset.candles))) throw unavailable();
      } else throw unavailable();

      return { symbol: market.symbol, period: market.period, tradeSessions: market.sessions };
    } catch {
      throw unavailable();
    }
  }

  async function getDraftObservationCandidate(args) {
    const { run_id } = fields(args, ['run_id']);
    const id = parseId(run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    if (run.engine !== engine || run.strategy_kind !== 'pine' || !run.draft_id || !run.result?.strategy) {
      throw new Error('draftObservationRunRequired');
    }
    if (run.result.strategy.tickSize !== undefined) throw new Error('draftObservationSimulatedTick');
    if (run.trade_properties !== undefined) throw new Error('draftObservationTradeOverrides');
    let snapshot;
    let inputs;
    let draft;
    let parameterValues;
    try {
      verifyDraftParameters(run);
      draft = getDraft({ draft_id: run.draft_id, revision: draftRevision(run.draft_revision) });
      const source = strategyDraftSource(run.pine_source);
      inputs = parseParameters(run.parameters);
      const observed = new Map(run.result.inputs.map(input => [input.id, input]));
      parameterValues = [...observed.values()].map(({ id, title, value, defaultValue }) => ({
        id, title, value, defaultValue,
      }));
      snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
      if (run.run_id !== id || run.name !== draft.name || run.base_run_id !== draft.base_run_id
        || run.source_hash !== draft.source_hash || hash(source) !== draft.source_hash || source !== draft.source
        || Object.keys(draft.parameters).some(key => !observed.has(key))
        || Object.entries(inputs).some(([key, value]) => !/^in_[0-9]{1,12}$/.test(key) || observed.get(key)?.value !== value)
        || run.snapshot_id !== snapshot.snapshot_id || run.data_hash !== snapshot.data_hash
        || ['source', 'symbol', 'period', 'policy', 'time_basis'].some((key) => run[key] !== snapshot[key])
        || JSON.stringify(run.dataset) !== JSON.stringify(snapshot.dataset)) throw new Error();
    } catch {
      throw new Error('draftObservationIntegrity');
    }
    if (parameterValues.some(({ id, value, defaultValue }) =>
      (Object.hasOwn(draft.parameters, id) ? draft.parameters[id] : defaultValue) !== value)) {
      throw new Error('draftObservationInputOverrides');
    }
    return { runId: id, draftId: run.draft_id, draftRevision: run.draft_revision, name: run.name,
      source: run.pine_source, inputs: draft.parameters,
      parameterValues: parameterValues.map(({ id, title, value }) => ({ id, title, value, overridden: Object.hasOwn(draft.parameters, id) })),
      ...verifiedObservationMarket(snapshot) };
  }

  async function getObservationEligibility(args) {
    const { run_id } = fields(args, ['run_id']);
    const known = {
      draftObservationRunRequired: 'saved_pine_draft_required',
      draftObservationMarketRequired: 'longbridge_sample_required',
      draftObservationSimulatedTick: 'simulation_tick_size',
      draftObservationTradeOverrides: 'trade_settings_overrides',
      draftObservationInputOverrides: 'temporary_parameters',
      draftObservationIntegrity: 'integrity_check_failed',
    };
    try {
      const { source, inputs, ...candidate } = await getDraftObservationCandidate({ run_id });
      return { eligible: true, confirmation_required: true, ...candidate };
    } catch (error) {
      if (!Object.hasOwn(known, error.message)) throw error;
      return { runId: run_id, eligible: false, reason: known[error.message] };
    }
  }

  function comparisonIds(args) {
    const baselineId = parseId(args.baseline_run_id, runIdPattern, '基线运行 ID');
    const candidateId = parseId(args.candidate_run_id, runIdPattern, '候选运行 ID');
    if (baselineId === candidateId) throw new Error('请选择两份不同的回测。');
    return { baselineId, candidateId };
  }

  async function compareRuns({ baselineId, candidateId }, includeSeries) {
    const [baseline, candidate] = await Promise.all([baselineId, candidateId].map((id) => stored(runs, id, 'run.json', '回测结果')));
    verifyDraftParameters(baseline);
    verifyDraftParameters(candidate);
    verifyTradeProperties(baseline);
    verifyTradeProperties(candidate);
    const firstId = parseId(baseline.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const secondId = parseId(candidate.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const first = loadSnapshot(firstId);
    const second = firstId === secondId ? first : loadSnapshot(secondId);
    const [baselineSnapshot, candidateSnapshot] = await Promise.all([first, second]);
    if (baseline.data_hash !== baselineSnapshot.data_hash || candidate.data_hash !== candidateSnapshot.data_hash) {
      throw new Error('回测记录引用的行情摘要与快照不符。');
    }
    verifyEvaluation(baseline, baselineSnapshot.dataset);
    verifyEvaluation(candidate, candidateSnapshot.dataset);
    return compareArchivedRuns({ baseline, candidate, baselineSnapshot, candidateSnapshot, includeSeries });
  }

  function readRunComparison(args, includeSeries = false) {
    return compareRuns(comparisonIds(fields(args, ['baseline_run_id', 'candidate_run_id'])), includeSeries);
  }

  async function createComparisonPage(args) {
    const input = fields(args, ['baseline_run_id', 'candidate_run_id', 'locale']);
    const { locale = 'zh-CN' } = input;
    if (locale !== 'zh-CN' && locale !== 'en') throw new Error('网页报告语言须为 zh-CN 或 en。');
    const ids = comparisonIds(input);
    const comparison = await compareRuns(ids, true);
    const path = await writeComparisonPage(dataDir, locale, ids.baselineId, ids.candidateId, comparison);
    return { baseline_run_id: ids.baselineId, candidate_run_id: ids.candidateId, locale, path };
  }

  async function createReportPage(args) {
    const { run_id, locale = 'zh-CN' } = fields(args, ['run_id', 'locale']);
    const id = parseId(run_id, runIdPattern, '运行 ID');
    if (locale !== 'zh-CN' && locale !== 'en') throw new Error('网页报告语言须为 zh-CN 或 en。');
    const archive = await stored(runs, id, 'run.json', '回测结果');
    verifyDraftParameters(archive);
    verifyTradeProperties(archive);
    const snapshot = await loadSnapshot(parseId(archive.snapshot_id, snapshotIdPattern, '行情快照 ID'));
    if (archive.data_hash !== snapshot.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    verifyEvaluation(archive, snapshot.dataset);
    const { name, created_at, engine, strategy_kind, parameters, warnings } = archive;
    const { snapshot_id, source, symbol, period, time_basis, data_hash, coverage } = snapshot;
    let verification = null;
    try {
      const saved = await latestVerification(id, archive, snapshot);
      if (saved) {
        const { verification_id, engine, status, reason, coverage, notes, comparisons } = saved;
        verification = { verification_id, engine, status, reason, coverage, notes, comparisons,
          equity: reportEquity(saved.result.strategy.equity), performance: saved.performance };
      }
    } catch {
      verification = { engine: secondaryEngine, status: 'unavailable', reason: '无法读取已保存的独立复验。',
        coverage: [], notes: [], comparisons: [] };
    }
    const path = await writeReportPage(dataDir, locale, id, {
      version: 1, locale,
      run: { run_id: id, snapshot_id, name, created_at, engine, strategy_kind, source, symbol, period, time_basis,
        data_hash, coverage, warnings, parameters, ...forwardPriceMetadata(snapshot.dataset), ...draftOrigin(archive),
        performance: archive.performance ?? performanceSummary(snapshot.dataset, archive.result.strategy),
        ...(archive.evaluation && { evaluation: archive.evaluation }),
        ...(source === 'csv' ? { csv_dataset_id: snapshot.csv_dataset_id, csv: snapshot.csv } : {}),
        ...(archive.trade_properties ? { trade_properties: archive.trade_properties } : {}) },
      dataset: currentDataset(snapshot.dataset, source === 'csv'),
      strategy: reportStrategy(archive.result?.strategy),
      inputs: (archive.result.inputs ?? []).map(({ title, value }) => ({ title, value })),
      verification,
    });
    return { run_id: id, locale, path, ...(verification?.verification_id ? { verification_id: verification.verification_id } : {}) };
  }

  const methods = {
    inspect_market_coverage: inspectCoverage,
    inspect_current_coverage: (args) => inspectCoverage(args, true),
    read_cached_research_sample: readCachedResearchSample,
    freeze_snapshot: freezeSnapshot,
    list_snapshots: listSnapshots,
    get_snapshot: getSnapshot,
    freeze_current: freezeCurrent,
    import_csv_dataset: importCsvDataset,
    sync_external_csv_dataset: syncExternalCsvDataset,
    list_csv_datasets: listCsvDatasets,
    read_csv_dataset: readCsvDataset,
    list_history_datasets: listHistoryDatasets,
    read_history_dataset: readHistoryDataset,
    freeze_history_dataset: freezeHistoryDataset,
    freeze_csv_dataset: freezeCsvDataset,
    run_backtest: runBacktest,
    rerun_backtest: rerunBacktest,
    create_draft: createDraft,
    fork_draft: forkDraft,
    update_draft: updateDraft,
    get_draft: getDraft,
    list_drafts: listDrafts,
    list_draft_revisions: listDraftRevisions,
    run_draft_backtest: runDraftBacktest,
    run_workspace_draft_backtest: (args) => runDraftBacktest(args, true),
    create_experiment: createExperiment,
    list_experiments: (args) => experiments.list(page(fields(args, ['limit', 'offset']), 20)),
    get_experiment: (args) => experiments.get(experimentId(args)),
    advance_experiment: advanceExperiment,
    set_experiment_stopped: (args) => {
      const id = experimentId(args, ['stopped']);
      if (typeof args.stopped !== 'boolean') throw new Error('stopped 须为布尔值。');
      return experiments.setStopped(id, args.stopped);
    },
    retry_experiment_failures: (args) => experiments.retryFailed(experimentId(args)),
    list_runs: listRuns,
    get_report: getReport,
    get_run_inputs: getRunInputs,
    get_run_performance: getRunPerformance,
    get_run_equity: getRunEquity,
    get_run_plots: getRunPlots,
    compare_runs: readRunComparison,
    get_run_comparison: (args) => readRunComparison(args, true),
    create_comparison_page: createComparisonPage,
    create_report_page: createReportPage,
    get_stored_run: getStoredRun,
    get_draft_observation_candidate: getDraftObservationCandidate,
    get_observation_eligibility: getObservationEligibility,
    get_research_engines: getResearchEngines,
    run_verification: runVerification,
    get_verification: getVerification,
    run_python_backtest: runPythonBacktest,
  };
  return async (method, args = {}) => {
    if (typeof method !== 'string' || !Object.hasOwn(methods, method)) throw new Error('不支持的研究工具。');
    return methods[method](args);
  };
}
