import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, posix } from 'node:path';

const powershell = ['-NoProfile', '-ExecutionPolicy', 'Bypass'];

export function shortcutPath(productName, settingsRoot) {
  switch (process.platform) {
    case 'darwin': return join(homedir(), 'Applications', productName + ' Browser.app');
    case 'win32': {
      const menu = execFileSync('powershell.exe', [...powershell, '-Command',
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Environment]::GetFolderPath("Programs")'],
      { encoding: 'utf8' }).trim();
      if (!menu) throw new Error('无法定位开始菜单。');
      return join(menu, productName + '.lnk');
    }
    case 'linux': return join(settingsRoot, 'applications', 'quant-workbench.desktop');
    default: throw new Error('不支持当前系统。');
  }
}

export async function entryAt(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function linuxDesktopEntry({ productName, executable, workspace }) {
  // Exec is parsed twice, first as a desktop string, then as a list of quoted arguments.
  const value = text => text.replaceAll('\\', '\\\\').replaceAll('\t', '\\t');
  const argument = text => '"' + text.replace(/[\\"$`]/g, '\\$&').replaceAll('%', '%%') + '"';
  const args = [argument(executable), '--browser'];
  if (workspace) args.push('--data-dir', argument(workspace));
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=' + productName,
    'Exec=' + value(args.join(' ')),
    'Icon=' + value(posix.join(posix.dirname(executable), 'icon.png')),
    'Terminal=false',
    'Categories=Office;Finance;',
    '',
  ].join('\n');
}

async function prepareShortcut(stage, current, config) {
  const { path, executable, workspace, appId, productName } = config;
  const conflict = new Error('快捷入口已由其他文件使用 ' + path);
  if (process.platform === 'darwin') {
    const identifier = appId + '.browser-launcher';
    if (current) {
      const plist = join(path, 'Contents/Info.plist');
      if (!(current.isDirectory() || current.isSymbolicLink()) || !await entryAt(plist)) throw conflict;
      const id = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist],
        { encoding: 'utf8' }).trim();
      if (id !== identifier) throw conflict;
    }
    execFileSync('sh', ['scripts/create-macos-launcher.sh', stage, identifier, '', executable, workspace],
      { stdio: 'inherit' });
    return;
  }

  if (current && !current.isFile()) throw conflict;
  if (process.platform === 'win32') {
    const result = execFileSync('powershell.exe', [...powershell, '-File', 'scripts/windows-browser-shortcut.ps1',
      stage, path, executable, appId, ...(workspace ? [workspace] : [])], { encoding: 'utf8' });
    if (result.trim() === 'remove-legacy') return join(dirname(path), 'Quant Workbench.lnk');
    return;
  }

  if (current) {
    const old = await readFile(path, 'utf8');
    // The previous installer used the same fields without a workspace argument.
    if (![productName, 'Quant Workbench'].some(name => old.includes('\nName=' + name + '\n'))
      || !/^Exec="\/.*\/trading-workbench" --browser(?: --data-dir ".*")?$/m.test(old)
      || !/^Icon=\/.*\/icon\.png$/m.test(old)) throw conflict;
  }
  await writeFile(stage, linuxDesktopEntry(config), { flag: 'wx' });
}

// Each rename stays on its own filesystem. Keep both backups until the last move succeeds.
async function publishMoves(moves) {
  const completed = [];
  try {
    for (const [from, to] of moves) {
      await rename(from, to);
      completed.push([to, from]);
    }
  } catch (error) {
    for (const [from, to] of completed.reverse()) {
      try {
        await rename(from, to);
      } catch (restoreError) {
        console.error('未能恢复 ' + to, restoreError.message);
      }
    }
    throw error;
  }
}

export async function publishInstall({ stage, installDir, current, previous }, config, beforeSwap) {
  const { path } = config;
  const menu = dirname(path);
  const lock = join(menu, '.quant-workbench-install');
  const shortcut = join(lock, basename(path));
  const backup = join(lock, 'previous');
  await mkdir(menu, { recursive: true });
  await mkdir(lock);
  let installed = false;
  try {
    const old = await entryAt(path);
    const legacy = await prepareShortcut(shortcut, old, config);
    await beforeSwap();
    const moves = [];
    if (current) moves.push([installDir, previous]);
    moves.push([stage, installDir]);
    if (old) moves.push([path, backup]);
    moves.push([shortcut, path]);
    await publishMoves(moves);
    installed = true;
    if (legacy) await rm(legacy, { force: true }).catch(() => console.warn('旧版快捷方式保留在 ' + legacy));
  } finally {
    if (!installed && await entryAt(backup)) console.error('旧版快捷入口备份位于 ' + backup);
    else await rm(lock, { recursive: true, force: true });
  }
}
