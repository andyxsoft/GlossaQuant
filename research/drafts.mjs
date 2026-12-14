import { createHash, randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const schemaVersion = 3;
const applicationId = 0x51445246;
const maxParametersBytes = 8 * 1024 * 1024;
const maxSourceLength = 160_000;
const idTail = '[0-9]{13}_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const draftId = new RegExp(`^draft_${idTail}$`);
const runId = new RegExp(`^run_${idTail}$`);
const snapshotId = new RegExp(`^snap_${idTail}$`);
const summaryColumns = 'd.draft_id, r.revision, d.base_run_id, d.base_snapshot_id, r.name, r.created_at, r.source_hash';
const executionColumn = "execution TEXT CHECK(execution IS NULL OR (json_valid(execution) AND json_type(execution) = 'object'))";
const schema = `
  CREATE TABLE strategy_draft (
    draft_id TEXT PRIMARY KEY,
    base_run_id TEXT CHECK(length(base_run_id) = 54 AND substr(base_run_id, 1, 4) = 'run_'),
    base_snapshot_id TEXT CHECK(length(base_snapshot_id) = 55 AND substr(base_snapshot_id, 1, 5) = 'snap_'),
    current_revision INTEGER NOT NULL CHECK(current_revision BETWEEN 1 AND 9007199254740991),
    CHECK(length(draft_id) = 56 AND substr(draft_id, 1, 6) = 'draft_'),
    CHECK((base_run_id IS NULL) = (base_snapshot_id IS NULL)),
    FOREIGN KEY (draft_id, current_revision) REFERENCES strategy_draft_revision (draft_id, revision)
      DEFERRABLE INITIALLY DEFERRED
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE strategy_draft_revision (
    draft_id TEXT NOT NULL REFERENCES strategy_draft (draft_id),
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80 AND trim(name) <> '' AND instr(name, char(0)) = 0),
    source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND ${maxSourceLength}
      AND trim(source) <> '' AND instr(source, char(0)) = 0),
    parameters TEXT NOT NULL CHECK(length(CAST(parameters AS BLOB)) <= ${maxParametersBytes}
      AND json_valid(parameters) AND json_type(parameters) = 'object'),
    created_at TEXT NOT NULL CHECK(length(created_at) = 24),
    source_hash TEXT NOT NULL CHECK(length(source_hash) = 64 AND source_hash NOT GLOB '*[^0-9a-f]*'),
    ${executionColumn},
    PRIMARY KEY (draft_id, revision)
  ) STRICT, WITHOUT ROWID;
  CREATE TRIGGER draft_base_immutable
     BEFORE UPDATE OF draft_id, base_run_id, base_snapshot_id ON strategy_draft
     BEGIN SELECT RAISE(ABORT, 'immutable strategy draft base'); END;
  CREATE TRIGGER draft_revision_no_update BEFORE UPDATE ON strategy_draft_revision
     BEGIN SELECT RAISE(ABORT, 'immutable strategy draft revision'); END;
  CREATE TRIGGER draft_revision_no_delete BEFORE DELETE ON strategy_draft_revision
     BEGIN SELECT RAISE(ABORT, 'immutable strategy draft revision'); END;
`;

class DraftError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function validate(condition) {
  if (!condition) throw new DraftError('strategyDraftInputInvalid');
}

function validateId(value, pattern) {
  validate(typeof value === 'string' && value.trim() === value && pattern.test(value));
}

function validateRevision(value) {
  validate(Number.isSafeInteger(value) && value > 0);
}

function checkedName(value) {
  validate(typeof value === 'string' && value.trim().length > 0 && value.length <= 80
    && value.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(value));
  return value.trim();
}

function checkedSource(value) {
  validate(typeof value === 'string' && value.trim().length > 0 && value.length <= maxSourceLength
    && value.isWellFormed() && !value.includes('\0'));
  return value;
}

function encodedParameters(value) {
  validate(value !== null && typeof value === 'object'
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
  const keys = Object.keys(value).sort();
  validate(keys.length <= 256);
  const params = Object.create(null);
  for (const key of keys) {
    const item = value[key];
    validate(key.trim().length > 0 && key.length <= 128 && !['__proto__', 'constructor', 'prototype'].includes(key)
      && (Number.isFinite(item) || typeof item === 'boolean' || (typeof item === 'string' && item.length <= maxSourceLength)));
    params[key] = item;
  }
  const encoded = JSON.stringify(params);
  validate(Buffer.byteLength(encoded) <= maxParametersBytes);
  return encoded;
}

function paging(payload) {
  const { limit = 20, offset = 0 } = payload;
  validate(Number.isInteger(limit) && limit >= 1 && limit <= 100
    && Number.isSafeInteger(offset) && offset >= 0);
  return { limit, offset };
}

function createDirectory(directory) {
  try { mkdirSync(directory, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

function databasePath(dataDir, create) {
  try {
    if (create) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const directory = join(realpathSync(dataDir), 'research');
    if (create) createDirectory(directory);
    if (!lstatSync(directory).isDirectory()) throw new DraftError('strategyDraftStorageUnavailable');
    const path = join(directory, 'strategy-drafts.sqlite3');
    if (create) {
      try { closeSync(openSync(path, 'wx', 0o600)); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1 || (file.mode & 0o077) !== 0) {
      throw new DraftError('strategyDraftStorageUnavailable');
    }
    return path;
  } catch (error) {
    if (!create && error.code === 'ENOENT') return null;
    throw error;
  }
}

function storageIdentity(db) {
  const { application_id, user_version, populated } = db.prepare(
    `SELECT application_id, user_version, EXISTS(SELECT 1 FROM sqlite_schema) AS populated
     FROM pragma_application_id(), pragma_user_version()`,
  ).get();
  if (application_id === applicationId && (user_version >= 1 && user_version <= schemaVersion)) return user_version;
  if (application_id === 0 && user_version === 0 && !populated) return 0;
  throw new DraftError('strategyDraftStorageUnavailable');
}

function migrateLegacyDatabase(db) {
  // Foreign keys must be disabled before the transaction because both tables reference each other.
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  const version = storageIdentity(db);
  if (version === 1) {
    db.exec(`
      DROP TRIGGER draft_base_immutable;
      DROP TRIGGER draft_revision_no_update;
      DROP TRIGGER draft_revision_no_delete;
      ALTER TABLE strategy_draft RENAME TO strategy_draft_v1;
      ALTER TABLE strategy_draft_revision RENAME TO strategy_draft_revision_v1;
      ${schema}
      INSERT INTO strategy_draft SELECT * FROM strategy_draft_v1;
      INSERT INTO strategy_draft_revision (draft_id, revision, name, source, parameters, created_at, source_hash)
        SELECT draft_id, revision, name, source, parameters, created_at, source_hash FROM strategy_draft_revision_v1;
      DROP TABLE strategy_draft_revision_v1;
      DROP TABLE strategy_draft_v1;
      PRAGMA user_version = ${schemaVersion};
    `);
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new DraftError('strategyDraftStorageUnavailable');
  } else if (version === 2) {
    db.exec(`ALTER TABLE strategy_draft_revision ADD COLUMN ${executionColumn}; PRAGMA user_version = ${schemaVersion};`);
  }
  db.exec('COMMIT; PRAGMA foreign_keys = ON;');
}

function usingDatabase(dataDir, mode, missing, work) {
  const write = mode !== 'read';
  let db;
  try {
    const path = databasePath(dataDir, mode === 'create');
    if (!path) return missing();
    db = new DatabaseSync(path, { readOnly: !write, timeout: 5000 });
    if (write) {
      db.exec('PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
      const version = storageIdentity(db);
      if (version && version < schemaVersion) migrateLegacyDatabase(db);
    }
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    let initialized = storageIdentity(db);
    if (mode === 'create' && !initialized) {
      db.exec(`${schema} PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${schemaVersion};`);
      initialized = schemaVersion;
    }
    const result = initialized ? work(db, initialized) : missing();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db?.isTransaction) {
      try { db.exec('ROLLBACK'); }
      catch { /* Closing the handle also abandons an open transaction. */ }
    }
    if (error instanceof DraftError) throw error;
    throw new DraftError('strategyDraftStorageUnavailable');
  } finally {
    db?.close();
  }
}

function notFound() {
  throw new DraftError('strategyDraftNotFound');
}

function selectDraft(db, id, revision = null, version = schemaVersion) {
  const row = db.prepare(
    `SELECT ${summaryColumns}, r.source, r.parameters, ${version >= 3 ? 'r.execution' : 'NULL AS execution'}
     FROM strategy_draft d
     JOIN strategy_draft_revision r
       ON r.draft_id = d.draft_id AND r.revision = COALESCE(?, d.current_revision)
     WHERE d.draft_id = ?`,
  ).get(revision, id);
  if (row) return row;
  if (revision !== null && db.prepare('SELECT 1 FROM strategy_draft WHERE draft_id = ?').get(id)) {
    throw new DraftError('strategyDraftRevisionNotFound');
  }
  return notFound();
}

function revisionRecord({ execution, ...row }) {
  return { ...row, parameters: JSON.parse(row.parameters), ...(execution && { execution: JSON.parse(execution) }) };
}

function insertRevision(db, id, revision, name, source, parameters, execution, createdAt) {
  const hash = createHash('sha256').update(source).digest('hex');
  db.prepare(
    `INSERT INTO strategy_draft_revision
       (draft_id, revision, name, source, parameters, execution, created_at, source_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, revision, name, source, parameters, execution, createdAt, hash);
}

export function createDraftStore(dataDir, publication) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) {
    throw new DraftError('strategyDraftStorageUnavailable');
  }
  function create({ name, source, parameters = {}, execution }, baseRun = null, baseSnapshot = null) {
    const title = checkedName(name);
    const script = checkedSource(source);
    const encoded = encodedParameters(parameters);
    const created = new Date();
    const id = publication?.identity('draft').id ?? `draft_${created.getTime()}_${randomUUID()}`;
    const insert = () => usingDatabase(dataDir, 'create', notFound, (db) => {
      db.prepare(
        `INSERT INTO strategy_draft (draft_id, base_run_id, base_snapshot_id, current_revision)
         VALUES (?, ?, ?, 1)`,
      ).run(id, baseRun, baseSnapshot);
      insertRevision(db, id, 1, title, script, encoded, execution ? JSON.stringify(execution) : null, created.toISOString());
      return revisionRecord(selectDraft(db, id));
    });
    return publication ? publication.insertDraft(id, insert) : insert();
  }

  return {
    create(payload) {
      return create(payload);
    },

    fork({ base_run_id, base_snapshot_id, name, source, parameters, execution }) {
      validateId(base_run_id, runId);
      validateId(base_snapshot_id, snapshotId);
      return create({ name, source, parameters, execution }, base_run_id, base_snapshot_id);
    },

    update({ draft_id, expected_revision, name, source, parameters, execution }) {
      validateId(draft_id, draftId);
      validateRevision(expected_revision);
      const title = name === undefined ? undefined : checkedName(name);
      const script = source === undefined ? undefined : checkedSource(source);
      const encoded = parameters === undefined ? undefined : encodedParameters(parameters);
      return usingDatabase(dataDir, 'write', notFound, (db) => {
        const head = selectDraft(db, draft_id);
        if (head.revision !== expected_revision) throw new DraftError('strategyDraftRevisionConflict');
        const nextName = title ?? head.name;
        const nextSource = script ?? head.source;
        const nextParameters = encoded ?? head.parameters;
        const nextExecution = execution === undefined ? head.execution : execution ? JSON.stringify(execution) : null;
        if (nextName === head.name && nextSource === head.source && nextParameters === head.parameters
          && nextExecution === head.execution) {
          return revisionRecord(head);
        }
        const revision = head.revision + 1;
        validateRevision(revision);
        insertRevision(db, draft_id, revision, nextName, nextSource, nextParameters, nextExecution, new Date().toISOString());
        const changed = db.prepare(
          `UPDATE strategy_draft SET current_revision = ? WHERE draft_id = ? AND current_revision = ?`,
        ).run(revision, draft_id, expected_revision);
        if (changed.changes !== 1) throw new DraftError('strategyDraftRevisionConflict');
        return revisionRecord(selectDraft(db, draft_id));
      });
    },

    get({ draft_id, revision }) {
      validateId(draft_id, draftId);
      if (revision !== undefined) validateRevision(revision);
      return usingDatabase(dataDir, 'read', notFound, (db, version) => revisionRecord(selectDraft(db, draft_id, revision, version)));
    },

    list(payload = {}) {
      const { limit, offset } = paging(payload);
      return usingDatabase(dataDir, 'read', () => ({ total: 0, limit, offset, drafts: [] }), (db) => {
        const { total } = db.prepare('SELECT count(*) AS total FROM strategy_draft').get();
        const drafts = db.prepare(
          `SELECT ${summaryColumns} FROM strategy_draft d JOIN strategy_draft_revision r
             ON r.draft_id = d.draft_id AND r.revision = d.current_revision
           ORDER BY r.created_at DESC, d.draft_id DESC LIMIT ? OFFSET ?`,
        ).all(limit, offset).map(row => ({ ...row }));
        return { total, limit, offset, drafts };
      });
    },

    revisions({ draft_id, ...payload }) {
      validateId(draft_id, draftId);
      const { limit, offset } = paging(payload);
      return usingDatabase(dataDir, 'read', notFound, (db) => {
        const { total } = db.prepare('SELECT count(*) AS total FROM strategy_draft_revision WHERE draft_id = ?').get(draft_id);
        if (!total) return notFound();
        const revisions = db.prepare(
          `SELECT ${summaryColumns} FROM strategy_draft d JOIN strategy_draft_revision r USING (draft_id)
           WHERE d.draft_id = ? ORDER BY r.revision DESC LIMIT ? OFFSET ?`,
        ).all(draft_id, limit, offset).map(row => ({ ...row }));
        return { total, limit, offset, revisions };
      });
    },
  };
}
