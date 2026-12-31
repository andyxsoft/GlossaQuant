import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function setupCommand(platform, args) {
  const check = args[0] === '--check';
  if (args.length && (!check || args.length !== 1)) {
    throw new Error('用法：npm run workbench:install [-- --check]');
  }
  switch (platform) {
    case 'darwin':
      return ['sh', 'scripts/setup.sh', check ? '--check' : '--browser-only'];
    case 'linux':
      return ['sh', 'scripts/setup-linux.sh', ...args];
    case 'win32':
      return ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        'scripts/setup-windows.ps1', ...(check ? ['-Check'] : [])];
    default:
      throw new Error('支持 macOS 13.5+、Ubuntu 24.04 桌面版和 Windows 11 x64。');
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...args] = setupCommand(process.platform, process.argv.slice(2));
    const result = spawnSync(command, args, { cwd: new URL('../', import.meta.url), stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
