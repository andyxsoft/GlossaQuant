import { execFileSync } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const directory = process.argv[2];
if (!directory || !isAbsolute(directory)) throw new Error('需要独立引擎的绝对安装目录。');
if (!process.env.npm_execpath) throw new Error('请从 npm 的安装入口运行。');
const windows = process.platform === 'win32';
const python = process.env.WORKBENCH_PYTHON || (windows ? 'py' : 'python3.12');
const pythonArgs = windows && !process.env.WORKBENCH_PYTHON ? ['-3.12'] : [];
const version = execFileSync(python, [...pythonArgs, '--version'], { encoding: 'utf8' });
if (!/^Python 3\.12\./.test(version)) throw new Error('独立 Python 引擎需要 Python 3.12。');

const openpine = join(directory, 'openpinescript');
await mkdir(openpine, { recursive: true });
execFileSync(process.execPath, [process.env.npm_execpath, 'install', '--prefix', openpine,
  '--registry', 'https://registry.npmjs.org/', '--ignore-scripts', '--no-audit', '--no-fund',
  '--save-exact', 'openpinescript@0.2.2'], { stdio: 'inherit' });

const ml4t = join(directory, 'ml4t');
const interpreter = windows ? join(ml4t, 'Scripts', 'python.exe') : join(ml4t, 'bin', 'python');
try {
  await access(interpreter);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  execFileSync(python, [...pythonArgs, '-m', 'venv', ml4t], { stdio: 'inherit' });
}
execFileSync(interpreter, ['-m', 'pip', '--require-virtualenv', 'install', '--only-binary=:all:',
  '--index-url', 'https://pypi.org/simple', 'ml4t-backtest==0.2.2'], { stdio: 'inherit' });
