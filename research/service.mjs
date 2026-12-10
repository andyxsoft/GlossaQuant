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
import { parsePineTradeProperties } from '../src/pine-trade-properties.ts';
import { createDraftStore } from './drafts.mjs';
import { createCsvDatasetStore } from './csv-dataset-store.mjs';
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
const candleFields = ['time', 'open', 'high', 'low', 'close', 'volume', 'tradeSession', 'periodEnd'];
const priceFields = ['open', 'high', 'low', 'close'];
const marketSessionModes = new Set([undefined, 'intraday', 'all']);
const candleSessions = new Set([undefined, 'regular', 'pre', 'post', 'overnight']);
const csvTimeBasis = { bar_open: 'csv_bar_open_utc', bar_close: 'csv_bar_close_utc', trading_date: 'csv_trading_date_utc' };
const csvPriceBasis = new Set(['unadjusted', 'forward', 'backward', 'unknown']);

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
  const { draft_id, draft_revision, base_run_id } = archive;
  return draft_id ? { draft_id, draft_revision, base_run_id } : undefined;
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

function readForwardHistory(dataDir, dataset, market, from, to) {
  const { priceBasisSnapshot, priceBasisAsOf } = dataset;
  let db;
  let snapshot;
  try {
    db = new DatabaseSync(join(dataDir, forwardCacheFile), { readOnly: true, timeout: 3000 });
    snapshot = db.prepare(`SELECT symbol, period, trade_sessions, as_of, candles, source_times
      FROM forward_history_snapshot WHERE snapshot_id = ?`).get(priceBasisSnapshot);
  } catch {
    throw new Error('无法读取已采集的前复权历史。请在图表重新加载前复权行情。');
  } finally { db?.close(); }
  if (!snapshot || snapshot.symbol !== market.symbol || snapshot.period !== market.period
    || snapshot.trade_sessions !== (market.sessions ?? 'intraday') || snapshot.as_of !== priceBasisAsOf) {
    throw new Error('前复权快照与图表的标的、周期、时段或采集时间不一致。');
  }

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
  if (JSON.stringify(selected) !== JSON.stringify(dataset.candles)) {
    throw new Error('提交的 K 线与本地前复权快照的所选区间不一致。');
  }
  return { candles: selected, sourceTimes: times };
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

async function stored(directory, id, filename, label) {
  let text;
  try {
    text = await readFile(join(directory, id, filename), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`找不到${label}。`);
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
    'priceBasis', 'priceBasisAsOf', 'priceBasisSnapshot',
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
  return { ...dataset, candles: checkedCandles(dataset.candles, dataset.hasVolume, minimum) };
}

function csvText(value, maxLength) {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= maxLength
    && value.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(value);
}

function normalizeCsv(source, metadata, minimum = 2) {
  const { file_name, sha256, period: suppliedPeriod, time_basis, excluded_rows, time_zone, price_basis, symbol, currency, tick_size } =
    fields(metadata, ['file_name', 'sha256', 'period', 'time_basis', 'excluded_rows', 'time_zone',
      'price_basis', 'symbol', 'currency', 'tick_size'], 'CSV 来源信息');
  const period = parsePeriod(suppliedPeriod);
  const interval = marketPeriodSeconds(period);
  const tradingDate = time_basis === 'trading_date';
  if (!csvText(file_name, 256) || /[/\\]/.test(file_name) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)
    || typeof time_basis !== 'string' || !Object.hasOwn(csvTimeBasis, time_basis) || tradingDate !== (interval >= 86400)
    || !Number.isSafeInteger(excluded_rows) || excluded_rows < 0
    || (time_zone !== undefined && !csvText(time_zone, 64))
    || (price_basis !== undefined && !csvPriceBasis.has(price_basis))
    || (symbol !== undefined && !csvText(symbol, 64))
    || (currency !== undefined && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)))
    || (tick_size !== undefined && (!Number.isFinite(tick_size) || tick_size <= 0))) {
    throw new Error('CSV 来源、周期、时间口径或价格属性无效。');
  }
  const input = currentDataset(source, true, minimum);
  const pineTimeframe = marketPeriodTimeframe(period);
  if (!csvText(input.name, 256) || (input.source !== undefined && input.source !== 'csv')
    || input.demo || input.priceBasis || input.marketTradeSessions || input.interval !== interval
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
    defaultQtyType, defaultQtyValue, warnings } = strategy;
  return { initialCapital, finalEquity, netProfit, openProfit, maxDrawdown, maxDrawdownPercent, currency, wins,
    positionSize, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue,
    defaultQtyType, defaultQtyValue, warnings,
    equity: reportEquity(strategy.equity), openTrades: strategy.openTrades.map(reportTrade),
    closedTrades: strategy.closedTrades.map((trade) => ({ ...reportTrade(trade), exitId: trade.exitId,
      exitTime: trade.exitTime, exitPrice: trade.exitPrice, profit: trade.profit })),
  };
}

function pythonParameters(args) {
  const { template, fast, slow, quantity, initial_capital, commission_percent } = args;
  if (template !== 'sma-cross' && template !== 'ema-cross') throw new Error('请选择 SMA 或 EMA 交叉模板。');
  if (![fast, slow, quantity].every(Number.isSafeInteger) || fast < 2 || slow <= fast || slow > 500
    || quantity < 1 || quantity > 100_000 || !Number.isFinite(initial_capital) || initial_capital <= 0
    || initial_capital > 10_000_000_000 || !Number.isFinite(commission_percent)
    || commission_percent < 0 || commission_percent > 10) {
    throw new Error('需要整数周期 2 ≤ 快线 < 慢线 ≤ 500，整数股数 1–100,000，正数初始资金（最多 100 亿）与 0–10% 手续费。');
  }
  return { template, fast, slow, quantity, initial_capital, commission_percent };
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

  async function freeze(dataset, metadata, from = null, to = null, sourceTimes, market) {
    const who = identity('snap');
    const { source } = metadata;
    const coverage = source === 'csv'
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
    await publish(snapshots, who.id, { 'snapshot.json': { ...summary, dataset, source_times: sourceTimes } });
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
      csv.period, csv.time_basis, csv.time_zone, csv.price_basis, csv.currency, csv.tick_size, dataset.hasVolume]));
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
    const warnings = ['样本来自本机 CSV，使用导入时确认的时间口径。'];
    if (csv.excluded_rows) warnings.push(`最近导入时排除了 ${csv.excluded_rows} 根未确认 K 线。`);
    return freeze(dataset, {
      source: 'csv', csv_dataset_id: id, csv, symbol: csv.symbol ?? dataset.name, period: csv.period,
      policy: csvPolicy, time_basis: csvTimeBasis[csv.time_basis], warnings,
    }, from, to);
  }

  function freezeCached(market, from, to, submitted) {
    const sample = cachedSample(dataDir, market, from, to);
    const dataset = cachedDataset(market, sample);
    if (submitted && JSON.stringify(submitted.candles) !== JSON.stringify(dataset.candles)) {
      throw new Error('本机缓存已变化，请重新运行以使用最新样本。');
    }
    const { symbol, period, policy } = market;
    const dailyOrHigher = dataset.interval >= 86400;
    return freeze(dataset, {
      source: 'cache', symbol, period, policy,
      time_basis: dailyOrHigher ? 'exchange_date_label_utc' : 'provider_utc',
      warnings: [dailyOrHigher ? '样本来自本机缓存，时间为交易日展示标签。' : '样本来自本机缓存。'],
    }, from, to, sample.sourceTimes, market);
  }

  function freezeForward(submitted, market, from, to) {
    const { priceBasis, priceBasisAsOf, priceBasisSnapshot, interval } = submitted;
    if (priceBasis !== 'forward' || submitted.demo || !submitted.hasVolume || !market || isCustomMarketPeriod(market.period)) {
      throw new Error('请从已加载的长桥前复权快照选择历史样本。');
    }
    const { symbol, period, sessions } = market;
    const { candles, sourceTimes } = readForwardHistory(dataDir, submitted, market, from, to);
    const dataset = { name: symbol, candles, interval, hasVolume: true, pineTimeframe: marketPeriodTimeframe(period),
      cadenceLabel: marketPeriodLabel(period), marketTradeSessions: sessions ?? 'intraday',
      priceBasis, priceBasisAsOf, priceBasisSnapshot };
    const policy = forwardPolicy(sessions);
    return freeze(dataset, { source: 'cache', symbol, period, policy, ...forwardPriceMetadata(dataset),
      time_basis: interval >= 86400 ? 'exchange_date_label_utc' : 'provider_utc',
      warnings: [forwardWarning],
    }, from, to, sourceTimes, { ...market, policy });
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

  async function runBacktest(args, rerunOf, draft) {
    const { snapshot_id, source, name, tick_size: tickSize, trade_properties } = fields(args,
      ['snapshot_id', 'source', 'parameters', 'name', 'tick_size', 'trade_properties']);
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
    const { dataset } = snapshot;
    const runtimeDataset = {
      ...dataset,
      candles: dataset.candles.map((bar) => ({ ...bar, volume: dataset.hasVolume ? bar.volume : NaN })),
    };
    const result = await executePine({ dataset: runtimeDataset, source, inputs: parameters, tradeProperties,
      tickSize: tickSize ?? snapshot.csv?.tick_size });
    if (!result?.strategy) throw new Error('策略回测需要包含 strategy() 的 Pine 脚本。');
    const accepted = new Set(result.inputs.map(({ id }) => id));
    for (const key of Object.keys(parameters)) {
      if (!accepted.has(key)) throw new Error(`脚本中没有可调参数 ${key}。`);
    }
    return storeRun({
      snapshot, result, name: name?.trim() ?? 'Pine 策略回测', parameters, runner: engine,
      strategyKind: 'pine', source, rerunOf, draft, tradeProperties,
    });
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

  async function storeRun({ snapshot, result, name, parameters, runner, strategyKind, source, rerunOf, draft, tradeProperties }) {
    const { dataset } = snapshot;
    const { equity, closedTrades, openTrades, warnings: strategyWarnings, ...stats } = result.strategy;
    const who = identity('run');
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
      closed_trade_count: closedTrades.length,
      open_trade_count: openTrades.length,
      warnings: [...new Set([...snapshot.warnings, ...(strategyWarnings ?? []), ...(result.warnings ?? [])])],
      ...(rerunOf ? { rerun_of: rerunOf } : {}),
      ...(draft ? { ...draft, draft_parameters_hash: hash(JSON.stringify(parameters)) } : {}),
      ...(tradeProperties ? { trade_properties: tradeProperties, trade_properties_hash: hash(JSON.stringify(tradeProperties)) } : {}),
    };
    await publish(runs, who.id, {
      'summary.json': summary,
      'run.json': { ...summary, dataset, result, ...(source ? { pine_source: source } : {}) },
    });
    return summary;
  }

  async function rerunBacktest(args) {
    const id = parseId(fields(args, ['run_id']).run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    verifyTradeProperties(run);
    const snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
    if (snapshot.data_hash !== run.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    if (run.strategy_kind === 'python') {
      if (hash(JSON.stringify(run.parameters)) !== run.source_hash) throw new Error('已保存的 Python 模板参数与运行摘要不符。');
      return runPythonBacktest({ snapshot_id: run.snapshot_id, name: run.name, ...run.parameters }, id);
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
    const base_snapshot_id = parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(base_snapshot_id);
    if (snapshot.data_hash !== run.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    const title = name === undefined ? `${run.name.trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 76)}（草稿）` : name;
    return drafts.fork({ base_run_id: id, base_snapshot_id, name: strategyDraftName(title), source,
      parameters: parseParameters(run.parameters) });
  }

  function createDraft(args) {
    const { name, source, parameters } = fields(args, ['name', 'source', 'parameters']);
    return drafts.create({ name: strategyDraftName(name), source: strategyDraftSource(source),
      parameters: parseParameters(parameters) });
  }

  function updateDraft(args) {
    const { draft_id, expected_revision, name, source, parameters } = fields(args,
      ['draft_id', 'expected_revision', 'name', 'source', 'parameters']);
    const id = parseId(draft_id, draftIdPattern, '草稿 ID');
    if (name === undefined && source === undefined && parameters === undefined) throw new Error('请提供要修改的草稿内容。');
    return drafts.update({ draft_id: id, expected_revision: draftRevision(expected_revision),
      ...(name === undefined ? {} : { name: strategyDraftName(name) }),
      ...(source === undefined ? {} : { source: strategyDraftSource(source) }),
      ...(parameters === undefined ? {} : { parameters: parseParameters(parameters) }),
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

  async function runDraftBacktest(args, workspace = false) {
    const { draft_id, revision, snapshot_id, tick_size, parameters, trade_properties } = fields(args,
      ['draft_id', 'revision', 'snapshot_id', 'tick_size', ...(workspace ? ['parameters', 'trade_properties'] : [])]);
    const draft = getDraft({ draft_id, revision: draftRevision(revision) });
    if (hash(draft.source) !== draft.source_hash) throw new Error('草稿源码与保存的指纹不符。');
    const snapshotId = snapshot_id === undefined ? draft.base_snapshot_id : snapshot_id;
    if (snapshotId === null) throw new Error('请在回测工作区选择行情样本后运行此草稿。');
    return runBacktest({ snapshot_id: snapshotId, name: draft.name, source: draft.source,
      parameters: parameters === undefined ? draft.parameters : parameters, tick_size, trade_properties,
    }, undefined, { draft_id: draft.draft_id, draft_revision: draft.revision, base_run_id: draft.base_run_id });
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
    const unavailable = (status, reason) => ({ ...details, status, reason, coverage: [], comparisons: [], notes: [] });
    if (run.engine !== engine || typeof run.pine_source !== 'string' || !run.result?.strategy) {
      return unavailable('unsupported', '请选择保存了原始策略源码的 PineTS 回测。');
    }
    verifyTradeProperties(run);
    if (run.trade_properties) return unavailable('unsupported', '独立引擎无法应用本次运行覆盖的交易参数。');
    const available = await engineAvailability('openpinescript');
    if (!available.available) return unavailable('unavailable', available.reason);
    if (hash(run.pine_source) !== run.source_hash) throw new Error('已保存的 Pine 源码与运行摘要不符。');
    const snapshotId = parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID');
    const snapshot = await loadSnapshot(snapshotId);
    if (run.data_hash !== snapshot.data_hash) throw new Error('回测记录引用的行情摘要与快照不符。');
    const { dataset } = snapshot;
    const {
      initialCapital, currency, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue,
    } = run.result.strategy;
    let second;
    try {
      ({ result: second } = await independent.executeOpenpine({
        dataset, source: run.pine_source, inputs: run.result.inputs,
        reference: { initialCapital, currency, processOrdersOnClose, calcOnOrderFills, slippage, tickSize, commissionType, commissionValue },
      }));
    } catch (error) {
      return unavailable('unsupported', error instanceof Error ? error.message : '独立引擎无法执行该策略。');
    }
    if (!second?.strategy) return unavailable('not_covered', '独立引擎没有返回可核对的策略数据。');
    const who = identity('verify');
    const report = {
      ...who, verification_id: who.id, ...details,
      ...compareIndependentResults(run.result, second), result: second,
    };
    await publish(join(verifications, id), who.id, { 'verification.json': report });
    return { ...report, dataset };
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
    const { snapshot_id, name } = fields(args, [
      'snapshot_id', 'name', 'template', 'fast', 'slow', 'quantity', 'initial_capital', 'commission_percent',
    ]);
    const parameters = pythonParameters(args);
    const id = parseId(snapshot_id, snapshotIdPattern, '行情快照 ID');
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) {
      throw new Error('运行名称须为 1–80 个字符。');
    }
    const snapshot = await loadSnapshot(id);
    if (snapshot.dataset.candles.length <= parameters.slow) {
      throw new Error(`该慢线需要至少 ${parameters.slow + 1} 根已确认 K 线。`);
    }
    const available = await engineAvailability('ml4t');
    if (!available.available) throw new Error(available.reason);
    const { result } = await independent.executeMl4t({ dataset: snapshot.dataset, parameters });
    if (!result?.strategy || !Array.isArray(result.strategy.equity)) {
      throw new Error('ML4T 没有返回结构化回测结果。');
    }
    return storeRun({
      snapshot, result, parameters, runner: pythonEngine, strategyKind: 'python', rerunOf,
      name: name?.trim() ?? (parameters.template === 'sma-cross' ? 'Python SMA 交叉' : 'Python EMA 交叉'),
    });
  }

  async function listRuns(args) {
    const paging = page(fields(args, ['limit', 'offset']), 20);
    let entries;
    try { entries = await readdir(runs, { withFileTypes: true }); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      entries = [];
    }
    const ids = entries.filter((entry) => entry.isDirectory() && runIdPattern.test(entry.name))
      .map((entry) => entry.name).sort().reverse();
    const items = await Promise.all(ids.slice(paging.offset, paging.offset + paging.limit)
      .map((id) => stored(runs, id, 'summary.json', '运行记录')));
    return { ...paging, total: ids.length, runs: items };
  }

  async function getReport(args) {
    const id = parseId(fields(args, ['run_id', 'limit', 'offset']).run_id, runIdPattern, '运行 ID');
    const paging = page(args, 25);
    const summary = await stored(runs, id, 'summary.json', '运行记录');
    const run = await stored(runs, id, 'run.json', '回测结果');
    verifyTradeProperties(summary);
    verifyTradeProperties(run);
    if (summary.trade_properties_hash !== run.trade_properties_hash) throw new Error('回测摘要与归档交易参数不一致。');
    return { ...summary, trades: tradePage(run.result.strategy, paging) };
  }

  async function getStoredRun(args) {
    const id = parseId(fields(args, ['run_id']).run_id, runIdPattern, '运行 ID');
    const run = await stored(runs, id, 'run.json', '回测结果');
    verifyTradeProperties(run);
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
      if (dataset.priceBasis === 'forward') throw unavailable();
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
    if (run.trade_properties !== undefined) throw new Error('draftObservationIntegrity');
    let snapshot;
    let inputs;
    try {
      verifyDraftParameters(run);
      const draft = getDraft({ draft_id: run.draft_id, revision: draftRevision(run.draft_revision) });
      const source = strategyDraftSource(run.pine_source);
      inputs = parseParameters(run.parameters);
      snapshot = await loadSnapshot(parseId(run.snapshot_id, snapshotIdPattern, '行情快照 ID'));
      if (run.run_id !== id || run.name !== draft.name || run.base_run_id !== draft.base_run_id
        || run.source_hash !== draft.source_hash || hash(source) !== draft.source_hash || source !== draft.source
        || JSON.stringify(inputs) !== JSON.stringify(draft.parameters)
        || Object.keys(inputs).some((key) => !/^in_[0-9]{1,12}$/.test(key))
        || run.snapshot_id !== snapshot.snapshot_id || run.data_hash !== snapshot.data_hash
        || ['source', 'symbol', 'period', 'policy', 'time_basis'].some((key) => run[key] !== snapshot[key])
        || JSON.stringify(run.dataset) !== JSON.stringify(snapshot.dataset)) throw new Error();
    } catch {
      throw new Error('draftObservationIntegrity');
    }
    return { runId: id, draftId: run.draft_id, draftRevision: run.draft_revision, name: run.name,
      source: run.pine_source, inputs, ...verifiedObservationMarket(snapshot) };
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
    const { name, created_at, engine, strategy_kind, parameters, warnings } = archive;
    const { snapshot_id, source, symbol, period, time_basis, data_hash, coverage } = snapshot;
    let verification = null;
    try {
      const saved = await latestVerification(id, archive, snapshot);
      if (saved) {
        const { verification_id, engine, status, reason, coverage, notes, comparisons } = saved;
        verification = { verification_id, engine, status, reason, coverage, notes, comparisons,
          equity: reportEquity(saved.result.strategy.equity) };
      }
    } catch {
      verification = { engine: secondaryEngine, status: 'unavailable', reason: '无法读取已保存的独立复验。',
        coverage: [], notes: [], comparisons: [] };
    }
    const path = await writeReportPage(dataDir, locale, id, {
      version: 1, locale,
      run: { run_id: id, snapshot_id, name, created_at, engine, strategy_kind, source, symbol, period, time_basis,
        data_hash, coverage, warnings, parameters, ...forwardPriceMetadata(snapshot.dataset), ...draftOrigin(archive),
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
    freeze_current: freezeCurrent,
    import_csv_dataset: importCsvDataset,
    sync_external_csv_dataset: syncExternalCsvDataset,
    list_csv_datasets: listCsvDatasets,
    read_csv_dataset: readCsvDataset,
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
    list_runs: listRuns,
    get_report: getReport,
    compare_runs: readRunComparison,
    get_run_comparison: (args) => readRunComparison(args, true),
    create_comparison_page: createComparisonPage,
    create_report_page: createReportPage,
    get_stored_run: getStoredRun,
    get_draft_observation_candidate: getDraftObservationCandidate,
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
