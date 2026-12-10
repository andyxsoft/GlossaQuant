import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkResearchSandbox, runResearchSandbox } from './execution-sandbox.mjs';

const version = '0.2.2';
const pythonWorker = fileURLToPath(new URL('./ml4t-runner.py', import.meta.url));
const openpineWorker = fileURLToPath(new URL('./openpine-runner.mjs', import.meta.url));
const profile = `(version 1)
(allow default)
(deny network*)
(deny file-write*)
(deny process-fork)
(deny signal)
(allow signal (target self))
(deny process-exec)
(allow process-exec (literal (param "executable")))
(deny file-read-data (subpath (param "home")) (subpath (param "data")) (subpath "/private/tmp"))
(allow file-read-data
  (literal (param "executable")) (literal (param "worker"))
  (subpath (param "runtime")) (subpath (param "stdlib")))`;

const setup = '请按本机平台的安装说明准备固定版本的引擎和研究隔离环境。';
const engines = { openpinescript: 'OpenPineScript', ml4t: 'ML4T Backtest' };

async function openpineRuntime(dataDir) {
  const runtime = await realpath(join(dataDir, 'research', 'engines', 'openpinescript', 'node_modules'));
  const module = join(runtime, 'openpinescript', 'dist', 'index.mjs');
  const info = JSON.parse(await readFile(join(runtime, 'openpinescript', 'package.json'), 'utf8'));
  if (info.version !== version || !(await stat(module)).isFile()) throw new Error('需要 OpenPineScript 0.2.2。');
  return { runtime, module };
}

async function pythonRuntime(dataDir) {
  const runtime = await realpath(join(dataDir, 'research', 'engines', 'ml4t'));
  if (process.platform === 'win32') {
    const interpreter = join(runtime, 'Scripts', 'python.exe');
    const executable = await realpath(interpreter);
    const configuration = await readFile(join(runtime, 'pyvenv.cfg'), 'utf8');
    const base = /^home\s*=\s*(.+)$/mi.exec(configuration)?.[1].trim();
    if (!base || !isAbsolute(base) || base === parse(base).root || !/^version(?:_info)?\s*=\s*3\.12\b/mi.test(configuration)) {
      throw new Error('ML4T 运行时需要安装脚本创建的 Python 3.12 环境。');
    }
    return { interpreter, executable, runtime, stdlib: base };
  }
  const interpreter = join(runtime, 'bin', 'python');
  const executable = await realpath(interpreter);
  const stdlib = dirname(dirname(executable));
  if (!/^python3\.12(?:[\w.-]*)?$/.test(basename(executable)) || stdlib === '/') {
    throw new Error('ML4T 运行时需要安装脚本创建的 Python 3.12 环境。');
  }
  return { interpreter, executable, runtime, stdlib: join(stdlib, 'lib') };
}

async function call({ executable, runtime, stdlib = runtime, worker, args, cwd, dataDir }, input) {
  const payload = JSON.stringify(input);
  if (Buffer.byteLength(payload) > 20 * 1024 * 1024) throw new Error('独立回测输入超过 20 MiB。');
  const { error, stdout } = await runResearchSandbox({
    macProfile: profile,
    macParameters: { executable, worker, runtime, stdlib, data: dataDir },
    args,
    files: [executable, worker, runtime, stdlib],
    cwd,
    timeout: 18_000,
  }, payload);
  let response;
  try { response = JSON.parse(stdout); } catch { /* Report an interrupted or missing response. */ }
  if (typeof response?.error === 'string') throw new Error(response.error.slice(0, 520));
  if (!error && response) return response;
  if (error?.killed || error?.code === 124) throw new Error('独立引擎超时，请缩小复核样本区间。');
  throw new Error('独立引擎隔离进程没有返回有效结果，请检查固定版本运行环境。');
}

export function independentEngines(dataDir) {
  async function executeOpenpine(input) {
    const { runtime, module } = await openpineRuntime(dataDir);
    const executable = await realpath(process.execPath);
    return call({
      executable, runtime, worker: openpineWorker, cwd: dirname(openpineWorker), dataDir,
      args: [executable, '--permission', `--allow-fs-read=${openpineWorker}`, `--allow-fs-read=${runtime}`,
        '--max-old-space-size=256', openpineWorker, module],
    }, input);
  }

  async function executeMl4t(input) {
    const runtime = await pythonRuntime(dataDir);
    return call({
      ...runtime, worker: pythonWorker, cwd: dirname(pythonWorker), dataDir,
      args: [runtime.interpreter, '-I', '-B', pythonWorker],
    }, input);
  }

  async function availability(engine) {
    try {
      await checkResearchSandbox();
      if (engine === 'openpinescript') await openpineRuntime(dataDir);
      else if ((await executeMl4t({ mode: 'probe' })).version !== version) throw new Error('需要预期版本的 ML4T。');
      return { engine: engines[engine], version, available: true };
    } catch {
      return { engine: engines[engine], version, available: false, reason: setup };
    }
  }

  return { availability, executeOpenpine, executeMl4t };
}
