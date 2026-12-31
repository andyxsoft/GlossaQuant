import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { entryAt, linuxDesktopEntry, publishInstall } from './browser-shortcuts.mjs';
import { setupCommand } from './setup-workbench.mjs';

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const appId = 'local.trading.workbench';
const productName = 'GlossaQuant';

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), "Glossa 安装 'test-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('one command selects each platform and its read-only check', () => {
  const ps = ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/setup-windows.ps1'];
  assert.deepEqual(setupCommand('darwin', []), ['sh', 'scripts/setup.sh', '--browser-only']);
  assert.deepEqual(setupCommand('darwin', ['--check']), ['sh', 'scripts/setup.sh', '--check']);
  assert.deepEqual(setupCommand('linux', []), ['sh', 'scripts/setup-linux.sh']);
  assert.deepEqual(setupCommand('linux', ['--check']), ['sh', 'scripts/setup-linux.sh', '--check']);
  assert.deepEqual(setupCommand('win32', []), ps);
  assert.deepEqual(setupCommand('win32', ['--check']), [...ps, '-Check']);
  assert.throws(() => setupCommand('freebsd', []));
  assert.throws(() => setupCommand('darwin', ['--bad']));
  assert.throws(() => setupCommand('win32', ['--check', '--bad']));
});

test('dispatch works outside the checkout, before npm ci, and propagates failures', async t => {
  const root = await temporary(t);
  const scripts = join(root, 'scripts');
  await mkdir(scripts);
  const dispatcher = join(scripts, 'setup-workbench.mjs');
  await copyFile('scripts/setup-workbench.mjs', dispatcher);
  const script = windows ? 'setup-windows.ps1' : mac ? 'setup.sh' : 'setup-linux.sh';
  await writeFile(join(scripts, script), windows
    ? 'param([switch]$Check)\nif ($Check) { exit 17 }\nexit 18'
    : 'if [ "$1" = --check ]; then exit 17; fi\nexit 18');
  const run = args => spawnSync(process.execPath, [dispatcher, ...args], { cwd: tmpdir() }).status;
  assert.equal(run(['--check']), 17);
  assert.equal(run([]), 18);
  assert.equal(run(['--wrong']), 1);
});

test('desktop command handles spaces, quotes and field codes without a shell', () => {
  const executable = '/opt/My Apps/trading-workbench';
  const plain = linuxDesktopEntry({ productName, executable });
  assert.ok(plain.includes('Exec="/opt/My Apps/trading-workbench" --browser\nIcon=/opt/My Apps/icon.png\n'));
  assert.ok(plain.includes('Terminal=false'));
  const workspace = '/home/example/100% %U "x" $HOME';
  const entry = linuxDesktopEntry({ productName, executable, workspace });
  assert.ok(entry.includes(String.raw`--data-dir "/home/example/100%% %%U \\"x\\" \\$HOME"`));
});

async function fixture(t) {
  const root = await temporary(t);
  const installDir = join(root, 'service');
  const workspace = join(root, '行情 100%');
  const path = join(root, 'menu', mac ? 'GlossaQuant Browser.app'
    : windows ? 'GlossaQuant.lnk' : 'quant-workbench.desktop');
  const executable = join(installDir, windows ? 'trading-workbench.exe' : 'trading-workbench');
  const config = { path, appId, productName, executable, workspace };
  const publish = async (version, beforeSwap = async () => {}) => {
    const stage = await mkdtemp(join(root, 'stage-'));
    await writeFile(join(stage, 'version'), version);
    await writeFile(join(stage, 'workbench-id'), appId);
    if (windows) await copyFile('src-tauri/icons/icon.ico', join(stage, 'icon.ico'));
    await writeFile(join(stage, basename(executable)),
      '#!/bin/sh\nprintf "%s\\n" "$@" > "$0.args"\n', { mode: 0o755 });
    await publishInstall({
      stage, installDir, current: await entryAt(installDir), previous: stage + '-old',
    }, config, beforeSwap);
  };
  return { ...config, installDir, publish };
}

test('install and reinstall publish a working icon referencing the final absolute paths', async t => {
  const { publish, path, installDir, workspace, executable } = await fixture(t);
  await publish('one');
  await publish('two');
  assert.equal(await readFile(join(installDir, 'version'), 'utf8'), 'two');
  assert.ok(!await entryAt(join(dirname(path), '.quant-workbench-install')));
  if (windows) {
    const result = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ' +
      '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:TEST_LINK); ' +
      '@($s.TargetPath,$s.Arguments,$s.IconLocation) | ConvertTo-Json -Compress'],
    { env: { ...process.env, TEST_LINK: path }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(result), [executable, '--browser --data-dir "' + workspace + '"',
      join(installDir, 'icon.ico') + ',0']);
    return;
  }
  if (mac) {
    execFileSync('codesign', ['--verify', '--strict', '--deep', path]);
    assert.deepEqual(await readFile(join(path, 'Contents/Resources/applet.icns')), await readFile('src-tauri/icons/icon.icns'));
    execFileSync('/usr/bin/open', ['-n', '-W', path], { timeout: 12000 });
  } else {
    execFileSync('gio', ['launch', path], { timeout: 12000 });
  }
  for (let i = 0; i < 50 && !await entryAt(executable + '.args'); i++) await wait(100);
  assert.equal(await readFile(executable + '.args', 'utf8'), '--browser\n--data-dir\n' + workspace + '\n');
});

test('foreign entries are preserved and the old installation survives a failed final move', async t => {
  const { publish, installDir, path } = await fixture(t);
  await publish('one');
  const previous = await entryAt(path);
  await assert.rejects(publish('two', () => rm(join(dirname(path), '.quant-workbench-install', basename(path)),
    { recursive: true })), { code: 'ENOENT' });
  assert.equal((await entryAt(path)).ino, previous.ino);
  assert.equal(await readFile(join(installDir, 'version'), 'utf8'), 'one');
  await rm(path, { recursive: true });
  await mkdir(path);
  await writeFile(join(path, 'keep'), 'unrelated');
  await assert.rejects(publish('three'), /快捷入口/);
  assert.equal(await readFile(join(path, 'keep'), 'utf8'), 'unrelated');
  assert.equal(await readFile(join(installDir, 'version'), 'utf8'), 'one');
});

test('the native Mac installer still launches its adjacent bundle in browser mode', { skip: !mac }, async t => {
  const root = await temporary(t);
  const bundle = join(root, 'GlossaQuant.app');
  const macOS = join(bundle, 'Contents/MacOS');
  await mkdir(macOS, { recursive: true });
  const program = join(macOS, 'fixture');
  await writeFile(program, '#!/bin/sh\nprintf "%s\\n" "$@" > "$0.args"\n', { mode: 0o755 });
  await writeFile(join(bundle, 'Contents/Info.plist'), `<plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>local.test.glossa.fixture</string>
    <key>CFBundleExecutable</key><string>fixture</string>
    <key>CFBundlePackageType</key><string>APPL</string>
  </dict></plist>`);
  const launcher = join(root, 'GlossaQuant Browser.app');
  execFileSync('sh', ['scripts/create-macos-launcher.sh', launcher, appId + '.browser-launcher', basename(bundle)]);
  execFileSync('/usr/bin/open', ['-n', '-W', launcher], { timeout: 12000 });
  for (let i = 0; i < 50 && !await entryAt(program + '.args'); i++) await wait(100);
  assert.equal(await readFile(program + '.args', 'utf8'), '--browser\n');
});

test('GitHub installer works outside a checkout and cleans up on failure', { skip: windows }, async t => {
  const root = await temporary(t);
  const cwd = join(root, 'empty');
  const temp = join(root, 'temp');
  const scripts = join(root, 'source', 'scripts');
  for (const dir of [cwd, temp, scripts]) await mkdir(dir, { recursive: true });
  const archive = join(root, 'main.tar.gz');
  const installer = fileURLToPath(new URL('./install.sh', import.meta.url));
  const pack = () => execFileSync('tar', ['-czf', archive, '-C', root, 'source']);
  const stub = async (name, body) => writeFile(join(root, name), '#!/bin/sh\nset -eu\n' + body, { mode: 0o755 });
  await stub('uname', 'echo "$TEST_OS"');
  await stub('curl', `
    while [ "$1" != --output ]; do shift; done
    test "$3" = https://codeload.github.com/andyxsoft/GlossaQuant/tar.gz/refs/heads/main
    if [ "$FAIL_DOWNLOAD" = yes ]; then exit 22; fi
    cp "$ARCHIVE" "$2"
  `);
  for (const script of ['setup.sh', 'setup-linux.sh']) {
    await writeFile(join(scripts, script), 'echo "$0 $*"\nexit "$SETUP_STATUS"\n');
  }
  const run = async (platform, args = [], status = 0, fail = false) => {
    const result = spawnSync('sh', [installer, ...args], { cwd, encoding: 'utf8', env: {
      PATH: root + ':' + process.env.PATH, TEST_OS: platform, TMPDIR: temp, ARCHIVE: archive,
      FAIL_DOWNLOAD: fail ? 'yes' : 'no', SETUP_STATUS: String(status),
    } });
    assert.deepEqual(await readdir(cwd), []);
    assert.deepEqual(await readdir(temp), []);
    return result;
  };
  pack();
  const legacy = await run('Darwin');
  assert.equal(legacy.status, 0);
  assert.match(legacy.stdout.trim(), /scripts\/setup\.sh$/);
  await writeFile(join(scripts, 'create-macos-launcher.sh'), '');
  pack();
  for (const [platform, args, expected] of [
    ['Darwin', [], 'scripts/setup.sh --browser-only'],
    ['Darwin', ['--desktop'], 'scripts/setup.sh'],
    ['Darwin', ['--check'], 'scripts/setup.sh --check'],
    ['Linux', [], 'scripts/setup-linux.sh'],
    ['Linux', ['--check'], 'scripts/setup-linux.sh --check'],
  ]) {
    const result = await run(platform, args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim().split('\n').at(-1), expected);
  }
  assert.equal((await run('Darwin', [], 17)).status, 17);
  assert.equal((await run('Linux', [], 0, true)).status, 22);
  await writeFile(archive, 'invalid archive');
  const bad = await run('Darwin');
  assert.notEqual(bad.status, 0);
  assert.doesNotMatch(bad.stdout, /scripts\/setup/);
});
