import { execFileSync } from 'node:child_process';
import { cp, copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const windows = process.platform === 'win32';
if (!windows && process.platform !== 'linux') throw new Error('Mac 请用 sh scripts/setup.sh 安装桌面 App。');
const localData = windows ? process.env.LOCALAPPDATA : join(homedir(), '.local', 'opt');
const settingsRoot = windows ? process.env.APPDATA : (process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'));
if (!localData || !settingsRoot) throw new Error('无法定位当前用户的应用和数据目录。');
const appId = 'local.trading.workbench';
const target = resolve('src-tauri/target');
const destination = process.env.WORKBENCH_INSTALL_DIR || join(localData, 'Quant Workbench');
if (!isAbsolute(destination) || /[\r\n]/.test(destination)) {
  throw new Error('WORKBENCH_INSTALL_DIR 需要不含换行的绝对路径。');
}
const installDir = resolve(destination);
const program = windows ? 'trading-workbench.exe' : 'trading-workbench';
const npm = process.env.npm_execpath;
if (!npm) throw new Error('请通过 npm run workbench:install 启动安装。');

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

run(process.execPath, [npm, 'run', 'build']);
run(process.execPath, [npm, 'run', 'research:build']);
run('cargo', ['build', '--release', '--locked', '--features', 'tauri/custom-protocol', '--manifest-path', 'src-tauri/Cargo.toml'],
  { env: { ...process.env, CARGO_TARGET_DIR: target } });
installIndependentEngines();
await installProgram();
if (!windows) await installLinuxShortcut();
console.log(`安装完成 ${join(installDir, program)}。`);

function installIndependentEngines() {
  const data = process.env.WORKBENCH_DATA_DIR || join(settingsRoot, appId);
  if (!isAbsolute(data)) throw new Error('WORKBENCH_DATA_DIR 需要绝对路径。');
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
    await copyFile('src-tauri/icons/icon.png', join(stage, 'icon.png'));
    await writeFile(join(stage, 'workbench-id'), `${appId}\n`);

    const current = await lstat(installDir).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    const previous = join(lock, 'previous');
    if (current) {
      const id = current.isDirectory() && await readFile(join(installDir, 'workbench-id'), 'utf8')
        .catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
      if (id !== `${appId}\n`) throw new Error(`安装路径已由其他文件使用 ${installDir}`);
      await rename(installDir, previous);
    }
    try {
      await rename(stage, installDir);
    } catch (error) {
      if (current) await rename(previous, installDir);
      throw error;
    }
    if (current) await rm(previous, { recursive: true, force: true });
  } finally {
    const retained = await lstat(join(lock, 'previous')).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (retained) {
      console.error(`旧版工作台备份位于 ${join(lock, 'previous')}`);
    } else {
      await rm(lock, { recursive: true, force: true });
    }
  }
}

async function installLinuxShortcut() {
  const root = join(settingsRoot, 'applications');
  const quote = value => `"${value.replace(/[\\"$`]/g, match => `\\${match}`).replaceAll('%', '%%')}"`;
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'quant-workbench.desktop'), [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Quant Workbench',
    `Exec=${quote(join(installDir, program))} --browser`,
    `Icon=${join(installDir, 'icon.png')}`,
    'Terminal=false',
    'Categories=Office;Finance;',
    '',
  ].join('\n'));
}
