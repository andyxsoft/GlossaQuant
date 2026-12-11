import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const applicationId = 0x51455850;
const leaseMs = 45_000;
const schema = `
  CREATE TABLE experiments (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, request_id TEXT UNIQUE NOT NULL,
    plan TEXT NOT NULL CHECK(json_valid(plan)), stopped INTEGER NOT NULL DEFAULT 0 CHECK(stopped IN (0,1))
  ) STRICT;
  CREATE TABLE cases (
    experiment_id TEXT NOT NULL REFERENCES experiments(id), position INTEGER NOT NULL,
    run_id TEXT NOT NULL UNIQUE, spec TEXT NOT NULL CHECK(json_valid(spec)), attempts INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','failed','succeeded')),
    lease TEXT, lease_until INTEGER, failure TEXT, result TEXT CHECK(result IS NULL OR json_valid(result)),
    PRIMARY KEY (experiment_id, position)
  ) STRICT, WITHOUT ROWID;
`;

export function createExperimentStore(directory) {
  const path = join(directory, 'experiments.sqlite3');

  function connect(write, readOrWrite) {
    if (write) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      try { closeSync(openSync(path, 'wx', 0o600)); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    try {
      if (!lstatSync(path).isFile()) throw new Error('研究实验数据库不是普通文件。');
    } catch (error) {
      if (!write && error.code === 'ENOENT') return null;
      throw error;
    }
    const db = new DatabaseSync(path, { readOnly: !write });
    try {
      db.exec('PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
      const existing = () => db.prepare('PRAGMA application_id').get().application_id;
      if (write) db.exec('BEGIN IMMEDIATE');
      if (!existing()) {
        if (db.prepare('SELECT COUNT(*) AS n FROM sqlite_schema').get().n) {
          throw new Error('研究实验数据库格式无效。');
        }
        if (!write) return null;
        db.exec(`PRAGMA application_id=${applicationId}; PRAGMA user_version=1; ${schema}`);
      }
      if (existing() !== applicationId || db.prepare('PRAGMA user_version').get().user_version !== 1) {
        throw new Error('研究实验数据库版本不受支持。');
      }
      const result = readOrWrite(db);
      if (write) db.exec('COMMIT');
      return result;
    } finally {
      db.close();
    }
  }

  function present(row) {
    const { id, created_at, stopped, plan } = row;
    return { experiment_id: id, created_at, stopped: Boolean(stopped), ...JSON.parse(plan) };
  }

  function detail(db, id) {
    const experiment = db.prepare('SELECT * FROM experiments WHERE id = ?').get(id);
    if (!experiment) throw new Error('找不到研究实验。');
    const now = Date.now();
    const items = db.prepare('SELECT * FROM cases WHERE experiment_id = ? ORDER BY position').all(id).map(row => ({
      position: row.position,
      run_id: row.run_id,
      ...JSON.parse(row.spec),
      status: row.status === 'running' && row.lease_until <= now ? 'interrupted' : row.status,
      attempts: row.attempts,
      ...(row.failure && { error: row.failure }),
      ...(row.result && { result: JSON.parse(row.result) }),
    }));
    const counts = { queued: 0, running: 0, interrupted: 0, failed: 0, succeeded: 0 };
    for (const item of items) counts[item.status]++;
    return { ...present(experiment), counts, items };
  }

  return {
    create(identity, requestId, plan, items) {
      const encoded = JSON.stringify(plan);
      return connect(true, db => {
        const previous = db.prepare('SELECT id, plan FROM experiments WHERE request_id = ?').get(requestId);
        if (previous) {
          if (previous.plan !== encoded) throw new Error('此请求 ID 已用于不同的实验计划。');
          return detail(db, previous.id);
        }
        db.prepare('INSERT INTO experiments (id, created_at, request_id, plan) VALUES (?, ?, ?, ?)')
          .run(identity.id, identity.created_at, requestId, encoded);
        const insert = db.prepare('INSERT INTO cases (experiment_id, position, run_id, spec) VALUES (?, ?, ?, ?)');
        for (const { position, run_id, ...spec } of items) insert.run(identity.id, position, run_id, JSON.stringify(spec));
        return detail(db, identity.id);
      });
    },

    get(id) {
      const experiment = connect(false, db => detail(db, id));
      if (!experiment) throw new Error('找不到研究实验。');
      return experiment;
    },

    list({ limit, offset }) {
      const result = connect(false, db => ({
        total: db.prepare('SELECT COUNT(*) AS total FROM experiments').get().total,
        experiments: db.prepare(`SELECT e.id, e.created_at, e.stopped, e.plan,
          count(c.position) AS cases, sum(c.status = 'succeeded') AS succeeded, sum(c.status = 'failed') AS failed
          FROM experiments e JOIN cases c ON c.experiment_id = e.id GROUP BY e.id
          ORDER BY e.id DESC LIMIT ? OFFSET ?`).all(limit, offset).map(row => {
          const { parameters, costs, ...experiment } = present(row);
          return { ...experiment, cases: row.cases, succeeded: row.succeeded, failed: row.failed };
        }),
      }));
      return { limit, offset, ...(result ?? { total: 0, experiments: [] }) };
    },

    setStopped(id, stopped) {
      return connect(true, db => {
        db.prepare('UPDATE experiments SET stopped = ? WHERE id = ?').run(Number(stopped), id);
        return detail(db, id);
      });
    },

    retryFailed(id) {
      return connect(true, db => {
        db.prepare("UPDATE cases SET status = 'queued', failure = NULL WHERE experiment_id = ? AND status = 'failed'").run(id);
        return detail(db, id);
      });
    },

    claim(id) {
      return connect(true, db => {
        const experiment = detail(db, id);
        if (experiment.stopped || experiment.counts.running) return null;
        const item = experiment.items.find(item => item.status === 'interrupted')
          ?? experiment.items.find(item => item.status === 'queued');
        if (!item) return null;
        const lease = randomUUID();
        db.prepare(`UPDATE cases SET status = 'running', attempts = attempts + 1, lease = ?, lease_until = ?
          WHERE experiment_id = ? AND position = ?`).run(lease, Date.now() + leaseMs, id, item.position);
        return { plan: experiment, item, lease };
      });
    },

    finish(id, position, lease, result, failure) {
      return connect(true, db => {
        db.prepare(`UPDATE cases SET status = ?, result = ?, failure = ?, lease = NULL, lease_until = NULL
          WHERE experiment_id = ? AND position = ? AND lease = ?`).run(
          result ? 'succeeded' : 'failed', result ? JSON.stringify(result) : null, failure, id, position, lease);
        return detail(db, id);
      });
    },
  };
}
