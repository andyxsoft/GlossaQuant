import { closeSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

const appId = 0x5150524a;
const schema = `
  CREATE TABLE revisions (
    project TEXT NOT NULL, rev INTEGER NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL CHECK(json_valid(state)),
    PRIMARY KEY(project, rev)
  ) STRICT;
  CREATE TABLE entries (
    id TEXT PRIMARY KEY, project TEXT NOT NULL, rev INTEGER NOT NULL, section TEXT NOT NULL, target TEXT,
    data TEXT NOT NULL CHECK(json_valid(data)), FOREIGN KEY(project,rev) REFERENCES revisions(project,rev)
  ) STRICT;
  CREATE INDEX by_project ON entries(project,rev DESC);
  CREATE INDEX by_target ON entries(target,project);
  CREATE TABLE permissions (subject TEXT PRIMARY KEY) STRICT;
  CREATE TABLE receipts (id TEXT PRIMARY KEY, digest TEXT NOT NULL, response TEXT NOT NULL) STRICT;
`;

export const projectKey = (prefix) => prefix + '_' + randomUUID();
export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function fail(code) {
  throw Object.assign(new Error(code), { projectCode: code });
}
const state = (db, id, revision) => {
  const row = db
    .prepare('SELECT state FROM revisions WHERE project=? AND rev<=? ORDER BY rev DESC LIMIT 1')
    .get(id, revision ?? Number.MAX_SAFE_INTEGER);
  if (!row) fail('reference_unavailable');
  const project = JSON.parse(row.state);
  if (revision && project.revision !== revision) fail('revision_conflict');
  return project;
};
const allowed = (db, id) => Boolean(db.prepare('SELECT 1 FROM permissions WHERE subject=?').get(id ?? 'create'));
function replay(db, method, args, actor) {
  const old = db.prepare('SELECT * FROM receipts WHERE id=?').get(args.request_id);
  if (!old) return;
  if (old.digest !== digest([actor, method, args])) fail('request_conflict');
  return { ...JSON.parse(old.response), replayed: true };
}
const getEntry = (db, project, id) => {
  const row = db.prepare('SELECT data FROM entries WHERE project=? AND id=?').get(project, id);
  if (!row) fail('reference_unavailable');
  return JSON.parse(row.data);
};
const paging = (args, items) => {
  const { limit = 25, offset = 0 } = args;
  return { limit, offset, total: items.length, items: items.slice(offset, offset + limit) };
};

export function projectStore(directory) {
  const file = join(directory, 'projects.sqlite3');
  function withDb(writing, action) {
    if (writing) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      try {
        closeSync(openSync(file, 'wx', 0o600));
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    try {
      if (!lstatSync(file).isFile()) fail('invalid_project_store');
    } catch (e) {
      if (!writing && e.code === 'ENOENT') return null;
      throw e;
    }
    const db = new DatabaseSync(file, { readOnly: !writing });
    try {
      db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
      db.exec(writing ? 'BEGIN IMMEDIATE' : 'BEGIN');
      if (!db.prepare('PRAGMA application_id').get().application_id) {
        if (db.prepare('SELECT COUNT(*) n FROM sqlite_schema').get().n) fail('invalid_project_store');
        if (!writing) return null;
        db.exec(`PRAGMA application_id=${appId}; PRAGMA user_version=1; ${schema}`);
      }
      if (
        db.prepare('PRAGMA application_id').get().application_id !== appId ||
        db.prepare('PRAGMA user_version').get().user_version !== 1
      )
        fail('unsupported_project_store');
      const result = action(db);
      db.exec('COMMIT');
      return result;
    } finally {
      db.close();
    }
  }
  function read(args) {
    const result = withDb(false, (db) => {
      const project = state(db, args.project_id, args.revision);
      const items = [];
      if (args.section !== 'assets')
        for (const row of db
          .prepare(
            "SELECT json_remove(data,'$.detail') AS data FROM entries WHERE project=? AND rev<=? ORDER BY rev DESC",
          )
          .iterate(args.project_id, project.revision)) {
          const item = JSON.parse(row.data);
          if (args.entry_id && args.entry_id !== item.id) continue;
          if (args.section && args.section !== 'activity' && item.section !== args.section) continue;
          if (args.factor_id && item.factor?.id !== args.factor_id) continue;
          if (args.symbol && item.symbol !== args.symbol && !item.factor?.symbols?.includes(args.symbol)) continue;
          if (args.material_status && item.usage !== args.material_status) continue;

          items.push(item);
        }
      const head = state(db, args.project_id);
      return {
        ...project,
        latest_revision: head.revision,
        assets: project.assets ?? [],
        agent_write: head.status === 'active' && allowed(db, project.project_id),
        ...paging(args, items),
      };
    });
    if (!result) fail('reference_unavailable');
    return result;
  }
  return {
    read,
    latest(project, target) {
      return withDb(false, db => {
        const row=db.prepare('SELECT data FROM entries WHERE project=? AND target=? ORDER BY rev DESC LIMIT 1').get(project,target);
        return row && JSON.parse(row.data);
      });
    },
    records(project, section) {
      return withDb(false, db => {
        state(db,project);
        return db.prepare("SELECT json_remove(data,'$.detail') AS data FROM entries WHERE project=? AND section=? ORDER BY rev DESC").all(project,section).map(row=>JSON.parse(row.data));
      }) ?? fail('reference_unavailable');
    },
    entry: (project, id) => withDb(false, (db) => getEntry(db, project, id)) ?? fail('reference_unavailable'),
    list(args) {
      const result = withDb(false, (db) => {
        const matches = [];
        for (const row of db
          .prepare(
            `SELECT r.state FROM revisions r JOIN
          (SELECT project,MAX(rev) rev FROM revisions GROUP BY project) latest USING(project,rev)
          ORDER BY r.at DESC,r.project`,
          )
          .iterate()) {
          const { factors, assets = [], ...p } = JSON.parse(row.state);
          if (args.status && args.status !== p.status) continue;
          if (args.query && !(p.name + ' ' + p.question).toLowerCase().includes(args.query.toLowerCase()))
            continue;
          if (args.symbol && !p.members.some((m) => m.symbol === args.symbol)) continue;
          matches.push({
            ...p,
            factor_count: factors.length,
            script_count: assets.filter((a) => a.kind === 'draft').length,
            snapshot_count: assets.filter((a) => a.kind === 'snapshot').length,
            agent_write: p.status === 'active' && allowed(db, p.project_id),
          });
        }
        return { ...paging(args, matches), agent_create: allowed(db) };
      });
      return result ?? { ...paging(args, []), agent_create: false };
    },
    permissions() {
      return (
        withDb(false, (db) => ({
          create: allowed(db),
          write_projects: db
            .prepare("SELECT subject FROM permissions WHERE subject<>'create' ORDER BY subject")
            .all()
            .map((row) => row.subject),
        })) ?? { create: false, write_projects: [] }
      );
    },
    permit({ project_id, allowed: grant }) {
      return withDb(true, (db) => {
        if (project_id && state(db, project_id).status !== 'active' && grant) fail('archived');
        db.prepare(
          grant ? 'INSERT OR IGNORE INTO permissions VALUES (?)' : 'DELETE FROM permissions WHERE subject=?',
        ).run(project_id ?? 'create');
        return { project_id, allowed: grant };
      });
    },
    receipt(method, args, actor) {
      return withDb(false, (db) => {
        if (actor === 'agent' && !allowed(db, args.project_id)) fail('forbidden');
        return replay(db, method, args, actor);
      });
    },
    commit(method, args, actor, change) {
      const { project_id: id, expected_revision, request_id } = args;
      const fingerprint = digest([actor, method, args]);
      return withDb(true, (db) => {
        if (actor === 'agent' && !allowed(db, id)) fail('forbidden');
        const old = replay(db, method, args, actor);
        if (old) return old;
        const now = new Date().toISOString();
        const project = id
          ? state(db, id)
          : { project_id: projectKey('prj'), revision: 0, status: 'active', created_at: now, factors: [] };
        if (id && project.revision !== expected_revision) fail('revision_conflict');
        if (project.status === 'archived' && method !== 'set_project_archived') fail('archived');
        const revision = ++project.revision;
        project.updated_at = now;
        const entry = { id: projectKey('rec'), created_at: now, revision, actor, method, section: 'scope' };
        const lookup = (key) => getEntry(db, project.project_id, key);
        const find = (key) => {
          const row = db
            .prepare(
              "SELECT id FROM entries WHERE project=? AND (target=? OR (section='materials' AND target||':'||json_extract(data,'$.content_hash')=?)) ORDER BY rev DESC LIMIT 1",
            )
            .get(project.project_id, key, key);
          return row && lookup(row.id);
        };
        const extra = change(project, entry, lookup, find);
        if (entry.assets) {
          project.assets ??= [];
          for (const ref of entry.assets) {
            const i = project.assets.findIndex(
              (a) => a.kind === ref.kind && a.id === ref.id && a.revision === ref.revision,
            );
            if (i === -1) project.assets.push({ ...ref, entry_id: entry.id });
            else if (entry.target?.kind === ref.kind) project.assets[i] = { ...ref, entry_id: entry.id };
          }
          if (project.assets.length > 200) fail('project_limit');
        }
        const result = {
          request_id,
          project_id: project.project_id,
          revision,
          entry_id: entry.id,
          replayed: false,
          ...extra,
        };
        if (project.status === 'archived') db.prepare('DELETE FROM permissions WHERE subject=?').run(id);
        db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').run(
          project.project_id,
          revision,
          now,
          JSON.stringify(project),
        );
        db.prepare('INSERT INTO entries VALUES(?,?,?,?,?,?)').run(
          entry.id,
          project.project_id,
          revision,
          entry.section,
          entry.target_key ?? null,
          JSON.stringify(entry),
        );
        db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(request_id, fingerprint, JSON.stringify(result));
        return result;
      });
    },
  };
}
