import { execFile } from 'node:child_process';
import { access, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const bubblewrap = '/usr/bin/bwrap';
const prlimit = '/usr/bin/prlimit';
const windowsHost = 'WORKBENCH_SANDBOX_HOST';
const outputLimit = 24 * 1024 * 1024;

export const pineIsolationProfile = `(version 1)
(allow default)
(deny network*)
(deny file-write*)
(deny process-fork)
(deny signal)
(allow signal (target self))
(deny process-exec)
(allow process-exec (literal (param "node")))
(deny file-read-data (subpath (param "home")) (subpath (param "data")))
(allow file-read-data (literal (param "node")) (literal (param "worker")))`;

function restrictProcesses() {
  const variants = {
    x64: { audit: 0xc000003e, clone: 56, fork: [57, 58] },
    arm64: { audit: 0xc00000b7, clone: 220, fork: [] },
  };
  const arch = variants[process.arch];
  if (!arch) throw new Error('该 Linux 架构缺少研究进程过滤器。');

  const allow = 0x7fff0000;
  const errno = 0x00050000;
  const instructions = [
    [0x20, 0, 0, 4], // seccomp_data.arch
    [0x15, 1, 0, arch.audit],
    [0x06, 0, 0, 0x80000000], // Unexpected syscall ABI: kill the process.
    [0x20, 0, 0, 0], // seccomp_data.nr
    [0x35, 0, 1, 0x40000000],
    [0x06, 0, 0, errno | 1],
    [0x15, 0, 1, 435], // clone3; ENOSYS lets pthread fall back to clone.
    [0x06, 0, 0, errno | 38],
    ...arch.fork.flatMap(number => [[0x15, 0, 1, number], [0x06, 0, 0, errno | 1]]),
    [0x15, 0, 3, arch.clone],
    [0x20, 0, 0, 16], // Low bits of clone flags (seccomp_data.args[0]).
    [0x45, 1, 0, 0x00010000], // CLONE_THREAD
    [0x06, 0, 0, errno | 1],
    [0x06, 0, 0, allow],
  ];
  const binary = Buffer.alloc(instructions.length * 8);
  instructions.forEach(([code, yes, no, operand], index) => {
    const start = index * 8;
    binary.writeUInt16LE(code, start);
    binary[start + 2] = yes;
    binary[start + 3] = no;
    binary.writeUInt32LE(operand, start + 4);
  });
  return binary;
}

export async function checkResearchSandbox() {
  if (process.platform === 'darwin') {
    await access('/usr/bin/sandbox-exec');
  } else if (process.platform === 'linux') {
    await Promise.all([access(bubblewrap), access(prlimit)]);
    restrictProcesses();
  } else if (process.platform === 'win32' && isAbsolute(process.env[windowsHost] ?? '')) {
    await access(process.env[windowsHost]);
  } else {
    throw new Error('当前系统缺少受支持的研究隔离环境。');
  }
}

function execute(command, args, options, input) {
  return new Promise(resolve => {
    const child = execFile(command, args, {
      cwd: options.cwd,
      env: options.env ?? {},
      timeout: options.timeout,
      killSignal: 'SIGKILL',
      maxBuffer: outputLimit,
      windowsHide: true,
    }, (error, stdout) => resolve({ error, stdout }));
    child.stdin.on('error', () => { /* The exit callback handles a closed input pipe. */ });
    child.stdin.end(input);
  });
}

// Each platform receives the same trusted executable, script and read-only runtime paths.
export async function runResearchSandbox({ macProfile, macParameters, args, files, cwd, timeout }, input) {
  await checkResearchSandbox();
  if (process.platform === 'darwin') {
    const parameters = { ...macParameters, home: homedir() };
    const canonical = await Promise.all(Object.entries(parameters).map(async ([name, value]) => {
      const location = await realpath(value).catch(error => {
        if (error.code === 'ENOENT') return value;
        throw error;
      });
      return ['-D', `${name}=${location}`];
    }));
    const definitions = canonical.flat();
    return execute('/usr/bin/sandbox-exec', [...definitions, '-p', macProfile, ...args], { cwd, timeout }, input);
  }

  if (process.platform === 'win32') {
    return execute(process.env[windowsHost], ['--research-isolate', JSON.stringify({ args, files, timeout })],
      { cwd, timeout: timeout + 1_000, env: {
        SystemRoot: process.env.SystemRoot,
        WORKBENCH_DATA_DIR: process.env.WORKBENCH_DATA_DIR,
      } }, input);
  }

  const temporary = await mkdtemp(join(tmpdir(), 'quant-research-sandbox-'));
  try {
    const filter = join(temporary, 'processes.bpf');
    await writeFile(filter, restrictProcesses(), { mode: 0o600 });
    const mounts = ['/lib', '/lib64', '/usr/lib', '/usr/lib64', '/etc/ld.so.cache', '/usr/share/zoneinfo']
      .flatMap(path => ['--ro-bind-try', path, path]);
    const allowed = [...new Set(files)].flatMap(path => ['--ro-bind', path, path]);
    return await execute('/bin/sh', [
      '-c', 'exec 3<"$1" || exit; shift; exec "$@"', 'workbench-sandbox', filter,
      prlimit, '--as=8589934592', '--core=0', '--fsize=0', '--',
      bubblewrap, '--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL',
      '--proc', '/proc', '--dev', '/dev', ...mounts, ...allowed,
      '--remount-ro', '/', '--chdir', '/', '--seccomp', '3', '--', ...args,
    ], { cwd, timeout }, input);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
