import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const applicationId = 0x51435356;
const schemaVersion = 1;
const candleFields = ['open', 'high', 'low', 'close', 'volume', 'periodEnd'];
const changeExampleLimit = 5;
const schema = `
  CREATE TABLE csv_dataset (
    dataset_id TEXT PRIMARY KEY,
    origin TEXT NOT NULL CHECK(origin IN ('import', 'directory')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    header TEXT NOT NULL CHECK(json_valid(header)),
    provenance TEXT NOT NULL CHECK(json_valid(provenance)),
    bars INTEGER NOT NULL CHECK(bars >= 1),
    first_time INTEGER NOT NULL,
    last_time INTEGER NOT NULL,
    CHECK(first_time <= last_time)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE csv_candle (
    dataset_id TEXT NOT NULL REFERENCES csv_dataset(dataset_id),
    time INTEGER NOT NULL,
    open REAL NOT NULL,
    high REAL NOT NULL,
    low REAL NOT NULL,
    close REAL NOT NULL,
    volume REAL,
    period_end INTEGER,
    PRIMARY KEY (dataset_id, time)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX csv_dataset_updated ON csv_dataset(updated_at DESC, dataset_id);
`;

function databasePath(dataDir, write) {
  try {
    if (write) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const directory = join(realpathSync(dataDir), 'research');
    if (write) {
      try { mkdirSync(directory, { mode: 0o700 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    if (!lstatSync(directory).isDirectory()) throw new Error('CSV 研究目录无效。');
    const path = join(directory, 'csv-datasets.sqlite3');
    if (write) {
      try { closeSync(openSync(path, 'wx', 0o600)); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1 || (file.mode & 0o077) !== 0) {
      throw new Error('CSV 数据库文件无效。');
    }
    return path;
  } catch (error) {
    if (!write && error.code === 'ENOENT') return null;
    throw error;
  }
}

function summary(row) {
  const { dataset_id, origin, created_at, updated_at, provenance, header, bars, first_time, last_time } = row;
  const csv = JSON.parse(provenance);
  const label = JSON.parse(header).name;
  return { dataset_id, origin, created_at, updated_at, label, symbol: csv.symbol ?? label,
    period: csv.period, bars, first_bar: new Date(first_time * 1000).toISOString(),
    last_bar: new Date(last_time * 1000).toISOString(), csv };
}

function barAt(time) {
  return new Date(time * 1000).toISOString();
}

function initialChanges(unchanged = 0) {
  return { inserted: 0, updated: 0, unchanged, first_changed_bar: null, last_changed_bar: null, examples: [] };
}

function classifyChange(changes, bar, previous) {
  const fields = candleFields.flatMap(name => {
    const before = previous?.[name] ?? null;
    const after = bar[name] ?? null;
    return before === after ? [] : [{ name, before, after }];
  });
  if (previous && !fields.length) {
    changes.unchanged++;
    return;
  }
  const type = previous ? 'updated' : 'inserted';
  changes[type]++;
  const time = barAt(bar.time);
  changes.first_changed_bar ??= time;
  changes.last_changed_bar = time;
  if (changes.examples.length < changeExampleLimit) changes.examples.push({ time, type, fields });
}

export function createCsvDatasetStore(dataDir) {
  function access(write, missing, work) {
    const path = databasePath(dataDir, write);
    if (!path) return missing();
    const db = new DatabaseSync(path, { readOnly: !write, timeout: 5000 });
    try {
      if (write) db.exec('PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;');
      db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
      const { application_id, user_version, populated } = db.prepare(`
        SELECT application_id, user_version, EXISTS(SELECT 1 FROM sqlite_schema) AS populated
        FROM pragma_application_id(), pragma_user_version()
      `).get();
      let available = application_id === applicationId && user_version === schemaVersion;
      if (!available && application_id === 0 && user_version === 0 && !populated) {
        if (write) {
          db.exec(`${schema} PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${schemaVersion};`);
          available = true;
        }
      } else if (!available) throw new Error('CSV 数据库版本不受支持。');
      const result = available ? work(db) : missing();
      db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  }

  function absent() { throw new Error('找不到 CSV 数据集。'); }

  return {
    put(datasetId, origin, contentHash, dataset, csv) {
      return access(true, absent, (db) => {
        const find = db.prepare('SELECT * FROM csv_dataset WHERE dataset_id = ?');
        const saved = find.get(datasetId);
        const track = origin === 'directory';
        if (saved?.content_hash === contentHash) {
          return { ...summary(saved), ...(track ? { changes: initialChanges(dataset.candles.length) } : {}) };
        }
        if (saved && (saved.origin !== 'directory' || !track)) throw new Error('已有不同内容的 CSV 数据集。');
        const { candles, ...header } = dataset;
        const first = candles[0].time, last = candles.at(-1).time;
        const timestamp = new Date().toISOString();
        const headerText = JSON.stringify(header), provenance = JSON.stringify(csv);
        const changes = track ? initialChanges() : null;
        const prior = track && saved ? new Map(db.prepare(`
          SELECT time,open,high,low,close,volume,period_end AS periodEnd FROM csv_candle
          WHERE dataset_id = ? AND time IN (SELECT value FROM json_each(?))
        `).all(datasetId, JSON.stringify(candles.map(bar => bar.time))).map(row => [row.time, row])) : null;
        if (!saved) {
          db.prepare(`INSERT INTO csv_dataset
            (dataset_id, origin, created_at, updated_at, content_hash, header, provenance, bars, first_time, last_time)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(datasetId, origin, timestamp, timestamp, contentHash, headerText, provenance, candles.length, first, last);
        }
        const write = db.prepare(`
          INSERT INTO csv_candle (dataset_id,time,open,high,low,close,volume,period_end)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(dataset_id,time) DO UPDATE SET open = excluded.open, high = excluded.high, low = excluded.low,
            close = excluded.close, volume = excluded.volume, period_end = excluded.period_end
          WHERE open IS NOT excluded.open OR high IS NOT excluded.high OR low IS NOT excluded.low
            OR close IS NOT excluded.close OR volume IS NOT excluded.volume OR period_end IS NOT excluded.period_end
        `);
        for (const bar of candles) {
          if (changes) classifyChange(changes, bar, prior?.get(bar.time));
          write.run(datasetId, bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume ?? null, bar.periodEnd ?? null);
        }
        if (saved) {
          if (dataset.interval < 86400 && db.prepare(`
            SELECT 1 FROM (
              SELECT time, period_end, LEAD(time) OVER (ORDER BY time) AS next_time
              FROM csv_candle WHERE dataset_id = ? AND time BETWEEN ? AND ?
            ) WHERE COALESCE(period_end, time + ?) > next_time LIMIT 1
          `).get(datasetId, first - dataset.interval, last + dataset.interval, dataset.interval)) {
            throw new Error('更新后的 CSV K 线时间区间互相重叠。');
          }
          db.prepare(`
            UPDATE csv_dataset SET updated_at = ?, content_hash = ?, header = ?, provenance = ?,
              (bars, first_time, last_time) = (
                SELECT COUNT(*), MIN(time), MAX(time) FROM csv_candle WHERE dataset_id = ?
              )
            WHERE dataset_id = ?
          `).run(timestamp, contentHash, headerText, provenance, datasetId, datasetId);
        }
        return { ...summary(find.get(datasetId)), ...(changes ? { changes } : {}) };
      });
    },

    list({ limit, offset, query = '' }) {
      return access(false, () => ({ total: 0, datasets: [] }), db => {
        const where = query ? `WHERE instr(upper(coalesce(json_extract(provenance, '$.symbol'), json_extract(header, '$.name'))), ?) > 0
                                    OR instr(upper(json_extract(provenance, '$.file_name')), ?) > 0` : '';
        const args = query ? [query, query] : [];
        return {
          total: db.prepare(`SELECT COUNT(*) AS count FROM csv_dataset ${where}`).get(...args).count,
          datasets: db.prepare(`SELECT * FROM csv_dataset ${where} ORDER BY updated_at DESC, dataset_id LIMIT ? OFFSET ?`)
            .all(...args, limit, offset).map(summary),
        };
      });
    },

    read(datasetId, { from, to, limit, recent = false }) {
      return access(false, absent, (db) => {
        const row = db.prepare('SELECT * FROM csv_dataset WHERE dataset_id = ?').get(datasetId);
        if (!row) return absent();
        const dataset = JSON.parse(row.header);
        const checks = ['dataset_id = ?'];
        const values = [datasetId];
        if (from !== null) { checks.push('time >= ?'); values.push(from); }
        if (to !== null) {
          checks.push('time < ?'); values.push(to);
          if (dataset.interval < 86400) { checks.push('COALESCE(period_end, time + ?) <= ?'); values.push(dataset.interval, to); }
        }
        const bars = db.prepare(`
          SELECT time,open,high,low,close,volume,period_end FROM csv_candle
          WHERE ${checks.join(' AND ')} ORDER BY time ${recent ? 'DESC' : 'ASC'} LIMIT ?
        `).all(...values, limit);
        if (recent) bars.reverse();
        dataset.candles = bars.map(({ period_end, ...bar }) => period_end === null ? bar : { ...bar, periodEnd: period_end });
        return { ...summary(row), dataset };
      });
    },
  };
}
