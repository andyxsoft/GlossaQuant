import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const onlineStores = {
  tencent: { file: 'history-tencent.sqlite3', applicationId: 0x51485354 },
  yahoo: { file: 'history-yahoo.sqlite3', applicationId: 0x51485359 },
};

export const onlineHistorySources = Object.keys(onlineStores);
export const onlineBatchPattern = /^[0-9a-f]{64}$/;
export const isOnlineHistorySource = (source) => Object.hasOwn(onlineStores, source);
export const historyIso = (time) => new Date(time * 1000).toISOString();

export function readHistoryDatabase(root, file, read, absent = null) {
  const path = join(root, file);
  try {
    if (!lstatSync(path).isFile()) throw new Error('本机行情库文件无效。');
  } catch (error) {
    if (error.code === 'ENOENT') return absent;
    throw error;
  }
  const db = new DatabaseSync(path, { readOnly: true, timeout: 3000 });
  try {
    db.exec('BEGIN');
    const value = read(db);
    db.exec('COMMIT');
    return value;
  } finally { db.close(); }
}

function accessOnline(root, source, read, absent) {
  if (!isOnlineHistorySource(source)) throw new Error('在线历史行情来源无效。');
  const { file, applicationId } = onlineStores[source];
  return readHistoryDatabase(root, file, db => {
    const { application_id, user_version } = db.prepare(
      'SELECT application_id, user_version FROM pragma_application_id(), pragma_user_version()').get();
    if (application_id !== applicationId || user_version !== 1) throw new Error('本机历史行情库来源或版本不一致。');
    return read(db);
  }, absent);
}

export function listOnlineHistory(root, source, { query, limit, offset }) {
  return accessOnline(root, source, db => {
    const scope = `FROM history_batch b JOIN history_series s ON s.id = b.series_id
      WHERE s.source = ? AND s.kind = 'bars' AND (instr(upper(s.symbol), ?) > 0 OR instr(upper(s.ticker), ?) > 0 OR ? = '')`;
    const filter = [source, query, query, query];
    const { total } = db.prepare(`SELECT count(*) AS total ${scope}`).get(...filter);
    const datasets = db.prepare(`SELECT b.id, s.symbol, s.ticker, s.period, s.sessions, s.currency, s.price_basis,
      b.bars, b.first_time, b.last_time, b.fetched_at ${scope}
      ORDER BY b.fetched_at DESC, s.symbol, b.id LIMIT ? OFFSET ?`).all(...filter, limit, offset).map(row => ({
      ref: { source, kind: 'online', id: row.id },
      symbol: row.symbol, ticker: row.ticker, period: row.period, trade_sessions: row.sessions,
      price_basis: row.price_basis, currency: row.currency, bars: row.bars,
      first_bar: historyIso(row.first_time), last_bar: historyIso(row.last_time), fetched_at: row.fetched_at,
    }));
    return { total, datasets };
  }, { total: 0, datasets: [] });
}

export function readOnlineHistory(root, source, id, { from, to }, validateCandles) {
  if (typeof id !== 'string' || !onlineBatchPattern.test(id)) throw new Error('在线历史批次 ID 无效。');
  const result = accessOnline(root, source, db => {
    const batch = db.prepare(`SELECT s.symbol, s.ticker, s.currency, s.price_basis, b.has_volume
      FROM history_batch b JOIN history_series s ON s.id = b.series_id
      WHERE b.id = ? AND s.source = ? AND s.kind = 'bars' AND s.period = '1D' AND s.sessions = 'intraday'`).get(id, source);
    if (!batch) return null;
    const rows = db.prepare(`SELECT time, open, high, low, close, volume
      FROM history_bar WHERE batch_id = ? AND time >= ? AND time < ? ORDER BY time`)
      .all(id, from ?? Number.MIN_SAFE_INTEGER, to ?? Number.MAX_SAFE_INTEGER);
    const hasVolume = Boolean(batch.has_volume);
    return {
      name: batch.symbol, interval: 86400, pineTimeframe: 'D', cadenceLabel: '日线', hasVolume,
      candles: validateCandles(rows, hasVolume),
      stockData: { source, ticker: batch.ticker, currency: batch.currency, priceBasis: batch.price_basis, batchId: id },
    };
  });
  if (!result) throw new Error('在所选来源中找不到该历史批次。');
  return result;
}
