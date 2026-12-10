import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const target = process.env.TAURI_ENV_TARGET_TRIPLE ?? process.env.CARGO_BUILD_TARGET;
const platform = target?.includes('windows') ? 'win' : target?.includes('linux') ? 'linux'
  : target?.includes('darwin') ? 'darwin' : process.platform === 'win32' ? 'win' : process.platform;

if (platform === 'darwin') {
  execFileSync('sh', ['scripts/prepare-research-node.sh'], { stdio: 'inherit' });
} else {
  await preparePortableNode();
}

async function preparePortableNode() {
  const version = '24.22.3';
  const rawArch = target?.split('-')[0] ?? process.arch;
  const arch = { aarch64: 'arm64', arm64: 'arm64', x64: 'x64', x86_64: 'x64' }[rawArch];
  const checksums = {
    'linux-arm64': '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8',
    'linux-x64': '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2',
    'win-arm64': 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14',
    'win-x64': 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f',
  };
  const checksum = checksums[`${platform}-${arch}`];
  if (!checksum) throw new Error(`不支持的研究运行时平台 ${platform}-${rawArch}`);

  const windows = platform === 'win';
  const name = `node-v${version}-${platform}-${arch}`;
  const archive = `${name}.${windows ? 'zip' : 'tar.gz'}`;
  const nodePath = windows ? `${name}/node.exe` : `${name}/bin/node`;
  const runtime = resolve('src-tauri/target/research-runtime');
  const marker = join(runtime, 'version');
  const binary = join(runtime, 'node');
  const licensed = join(runtime, 'Node-LICENSE');
  if (await ready()) return;
  await mkdir(runtime, { recursive: true });
  const staging = await mkdtemp(join(runtime, '.node.'));
  try {
    const downloaded = join(staging, archive);
    execFileSync('curl', ['--proto', '=https', '--fail', '--silent', '--show-error', '--location',
      '--retry', '2', `https://nodejs.org/dist/v${version}/${archive}`, '--output', downloaded], { stdio: 'inherit' });
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(downloaded)) hash.update(chunk);
    if (hash.digest('hex') !== checksum) throw new Error(`${archive} 的 SHA-256 校验失败。`);
    execFileSync('tar', ['-xf', downloaded, '-C', staging, nodePath, `${name}/LICENSE`], { stdio: 'inherit' });
    await rename(join(staging, nodePath), binary);
    await rename(join(staging, name, 'LICENSE'), licensed);
    if (windows) await copyFile(binary, join(runtime, 'node.exe'));
    await writeFile(marker, `${name}\n`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  async function ready() {
    try {
      if ((await readFile(marker, 'utf8')).trim() !== name) return false;
      const contents = [binary, licensed, ...(windows ? [join(runtime, 'node.exe')] : [])];
      return (await Promise.all(contents.map(stat))).every(entry => entry.isFile());
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }
}
