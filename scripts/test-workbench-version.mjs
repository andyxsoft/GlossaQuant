import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-version-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  for (const folder of ['scripts', 'src-tauri']) mkdirSync(join(dir, folder));
  const manifests = ['package.json', 'package-lock.json', 'src-tauri/Cargo.toml',
    'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json'];
  for (const path of [...manifests, 'scripts/workbench-version.mjs']) {
    copyFileSync(new URL('../' + path, import.meta.url), join(dir, path));
  }
  const snapshot = () => manifests.map(path => readFileSync(join(dir, path), 'utf8'));
  const version = JSON.parse(snapshot()[0]).version;
  const [major, minor, patch] = version.split('.').map(Number);
  function run(...args) {
    const result = spawnSync(process.execPath, ['scripts/workbench-version.mjs', ...args], {cwd: dir, encoding: 'utf8'});
    if (result.error) throw result.error;
    return result;
  }
  return {dir, snapshot, run, version, major, minor, patch};
}

test('a release changes every manifest and still needs matching release notes', t => {
  const {dir, run, major, minor, patch} = fixture(t);
  for (const [next, ...flags] of [
    [`${major}.${minor}.${patch + 1}`],
    [`${major}.${minor + 1}.0`, '--minor'],
    [`${major + 1}.0.0`, '--major'],
  ]) {
    const result = run('set', next, ...flags);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(run('check').status, 0);
    const log = join(dir, 'CHANGELOG.md');
    writeFileSync(log, '## 未发布\n');
    assert.match(run('check', 'v' + next).stderr, /corresponding changelog/);
    writeFileSync(log, '## 未发布\n\n## ' + next + ' · 2026-12-14\n');
    assert.equal(run('check', 'v' + next).status, 0);
    assert.equal(run('check', 'v0.0.0').status, 1);
  }
});

test('rejects unplanned milestones, version jumps and invalid input before writing', t => {
  const {run, snapshot, version, major, minor, patch} = fixture(t);
  const original = snapshot();
  for (const args of [
    [version], ['0.0.0'], [`${major}.${minor}.${patch + 2}`],
    [`${major}.${minor + 1}.0`], [`${major + 1}.0.0`],
    [`${major}.${minor + 1}.1`, '--minor'], [`${major + 1}.1.0`, '--major'],
    ['1.0.0-beta'], ['01.0.0'], [version, '--force'],
  ]) {
    assert.equal(run('set', ...args).status, 1, args.join(' '));
    assert.deepEqual(snapshot(), original);
  }
});

test('a mismatched Tauri manifest stops both checks and writes', t => {
  const {dir, run, snapshot, major, minor, patch} = fixture(t);
  writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), '{\n  "version": "mismatch"\n}\n');
  const original = snapshot();
  assert.match(run('check').stderr, /mismatch/);
  assert.match(run('set', `${major}.${minor}.${patch + 1}`).stderr, /mismatch/);
  assert.deepEqual(snapshot(), original);
});
