import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { awaitWorkbenchUpdate } from './await-workbench-update.mjs';
import { entryAt, publishInstall, shortcutPath } from './browser-shortcuts.mjs';

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
if (!windows && !mac && process.platform !== 'linux') throw new Error('不支持当前系统。');
const localData = windows ? process.env.LOCALAPPDATA : join(homedir(), '.local', 'opt');
const settingsRoot = mac ? join(homedir(), 'Library', 'Application Support')
  : windows ? process.env.APPDATA : (process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'));
if (!localData || !settingsRoot || !isAbsolute(settingsRoot)) throw new Error('无法定位当前用户的应用和数据目录。');
const { identifier: appId, productName, version } = JSON.parse(await readFile(
  new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const target = resolve('src-tauri/target');
const destination = process.env.WORKBENCH_INSTALL_DIR || await defaultInstallDirectory();
if (!isAbsolute(destination) || /[\r\n]/.test(destination)) {
  throw new Error('WORKBENCH_INSTALL_DIR 需要不含换行的绝对路径。');
}
const installDir = resolve(destination);
const program = windows ? 'trading-workbench.exe' : 'trading-workbench';
const requestedData = process.env.WORKBENCH_DATA_DIR || join(settingsRoot, appId);
if (!isAbsolute(requestedData) || /[\r\n]/.test(requestedData)) throw new Error('WORKBENCH_DATA_DIR 需要不含换行的绝对路径。');
const data = resolve(requestedData);
const workspace = process.env.WORKBENCH_DATA_DIR ? data : '';
const path = shortcutPath(productName, settingsRoot);
function inside(parent, child) {
  const part = relative(parent, child);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}
if (inside(installDir, data) || inside(data, installDir) || inside(installDir, path) || inside(path, installDir)
    || inside(path, data) || inside(installDir + '.install-lock', data)
    || inside(join(dirname(path), '.quant-workbench-install'), data)) {
  throw new Error('请将程序、工作区和快捷入口放在独立目录。');
}
const npm = process.env.npm_execpath;
if (!npm) throw new Error('请通过 npm run workbench:install 启动安装。');

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

async function defaultInstallDirectory() {
  if (mac) return join(settingsRoot, productName, 'web');
  const legacy = join(localData, 'Quant Workbench');
  const directory = await entryAt(legacy);
  return directory?.isDirectory() && await readInstallMarker(legacy) === appId
    ? legacy : join(localData, productName);
}

async function readInstallMarker(directory) {
  return readFile(join(directory, 'workbench-id'), 'utf8').then(value => value.trim(), error => {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return '';
    throw error;
  });
}

run(process.execPath, [npm, 'run', 'build']);
run(process.execPath, [npm, 'run', 'research:build']);
run('cargo', ['build', '--release', '--locked', '--features', 'tauri/custom-protocol', '--manifest-path', 'src-tauri/Cargo.toml'],
  { env: { ...process.env, CARGO_TARGET_DIR: target } });
// The standalone Mac service keeps the workspace's existing optional engines.
if (!mac) installIndependentEngines();
await installProgram();
console.log(`安装完成 ${join(installDir, program)}`);
const menu = mac ? '访达的应用程序目录' : windows ? '开始菜单' : '应用菜单';
console.log(`从${menu}打开 ${productName}${mac ? ' Browser' : ''}，即可在默认浏览器查看行情。\n${path}`);

function installIndependentEngines() {
  const cwd = join(data, 'research', 'engines');
  run(process.execPath, ['scripts/install-portable-engines.mjs', cwd]);
}

async function installProgram() {
  const parent = dirname(installDir);
  await mkdir(parent, { recursive: true });
  const lock = `${installDir}.install-lock`;
  await mkdir(lock);
  try {
    const stage = await mkdtemp(join(lock, 'staging-'));
    await copyFile(join(target, 'release', program), join(stage, program));
    const research = join(stage, 'research');
    await mkdir(research);
    for (const name of [windows ? 'node.exe' : 'node', 'Node-LICENSE', 'service.mjs', 'report-assets.json',
      'pine-runner.mjs', 'openpine-runner.mjs', 'ml4t-runner.py']) {
      await copyFile(join(target, 'research-runtime', name), join(research, name));
    }
    await cp('skills', join(stage, 'agent', 'skills'), { recursive: true });
    const docs = join(stage, 'docs');
    await mkdir(docs);
    for (const name of ['README.md', 'agent.md', 'projects.md', 'architecture.md']) {
      await copyFile(join('docs', name), join(docs, name));
    }
    await cp('docs/indicators', join(docs, 'indicators'), { recursive: true });
    await cp('readme/indicator-images', join(stage, 'readme', 'indicator-images'), { recursive: true });
    await copyFile('src-tauri/icons/icon.png', join(stage, 'icon.png'));
    if (windows) await copyFile('src-tauri/icons/icon.ico', join(stage, 'icon.ico'));
    await writeFile(join(stage, 'workbench-id'), `${appId}\n`);
    await writeFile(join(stage, 'workbench-version'), `${version}\n`);
    const commit = process.env.WORKBENCH_UPDATE_COMMIT;
    if (commit && /^[0-9a-f]{40}$/.test(commit)) await writeFile(join(stage, 'workbench-commit'), `${commit}\n`);
    if (mac) {
      const executable = join(stage, program);
      run('/usr/bin/strip', ['-S', '-x', executable]);
      run('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime',
        '--identifier', `${appId}.web-service`, executable]);
      run('/usr/bin/codesign', ['--verify', '--strict', executable]);
      run('/usr/bin/codesign', ['--verify', '--strict', join(research, 'node')]);
    }
    const built = JSON.parse(execFileSync(join(stage, program), ['--version', '--json'], { encoding: 'utf8' }));
    if (built.current !== version || !built.installSupported) throw new Error('新程序版本或安装标识校验失败。');

    const current = await entryAt(installDir);
    const previous = join(lock, 'previous');
    if (current) {
      const id = current.isDirectory() && await readInstallMarker(installDir);
      if (id !== appId) throw new Error(`安装路径已由其他文件使用 ${installDir}`);
    }
    const expected = process.env.WORKBENCH_UPDATE_FROM_VERSION;
    if (expected && (await readFile(join(installDir, 'workbench-version'), 'utf8')).trim() !== expected) {
      throw new Error('已安装版本发生变化，请重新检查升级。');
    }
    await publishInstall({ stage, installDir, current, previous }, {
      path, executable: join(installDir, program), workspace, appId, productName,
    }, awaitWorkbenchUpdate);
    if (current) await rm(previous, { recursive: true, force: true });
  } finally {
    const retained = await entryAt(join(lock, 'previous'));
    if (retained) {
      console.error(`旧版工作台备份位于 ${join(lock, 'previous')}`);
    } else {
      await rm(lock, { recursive: true, force: true });
    }
  }
}
