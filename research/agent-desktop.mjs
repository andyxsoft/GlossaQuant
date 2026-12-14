import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const nextAction = '在本机打开工作台，在设置的 Agent 接入页开启本机控制后重试。';

export class DesktopError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function unavailable() {
  return new DesktopError('desktop_unavailable', nextAction);
}

async function endpoint(dataDir) {
  try {
    const descriptor = join(dataDir, 'agent-control.json');
    const metadata = await lstat(descriptor);
    if (!metadata.isFile() || metadata.size > 4096) throw unavailable();
    if (process.getuid && (metadata.uid !== process.getuid() || metadata.mode & 0o077)) throw unavailable();
    const { port, token } = JSON.parse(await readFile(descriptor, 'utf8'));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof token !== 'string'
      || !/^[a-f0-9]{32}$/.test(token)) throw unavailable();
    return { port, token };
  } catch {
    throw unavailable();
  }
}

export async function callDesktop(dataDir, method, args, timeout = 25_000) {
  const { port, token } = await endpoint(dataDir);
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/_workbench/agent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, args }),
      redirect: 'error',
      signal,
    });
    if (!response.ok || !response.body) throw unavailable();
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 2_000_000) {
        throw new DesktopError('desktop_result_too_large', '工作台响应超出大小上限。');
      }
      chunks.push(chunk);
    }
    let reply;
    try { reply = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new DesktopError('desktop_protocol', '工作台响应格式不兼容。请重新连接当前安装版本。'); }
    if (reply.error) throw new DesktopError(reply.error.code, reply.error.message);
    return reply.result;
  } catch (error) {
    if (error instanceof DesktopError) throw error;
    if (signal.aborted) {
      throw new DesktopError('desktop_timeout', '工作台未及时返回。请检查当前状态，确认操作结果后再重试。');
    }
    throw unavailable();
  }
}

export async function desktopAvailability(dataDir) {
  try {
    const ping = await callDesktop(dataDir, 'ping', {}, 1_500);
    return { available: true, ...(ping?.actions && {actions:ping.actions}) };
  } catch (error) {
    return { available: false, code: error.code, next_action: nextAction };
  }
}
