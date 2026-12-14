import { createHash, randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parsePineTradeProperties } from '../src/pine-trade-properties.ts';
import { record } from './request-fields.mjs';

export function hash(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function verifyDraftParameters(run) {
  if (run.draft_id && (!record(run.parameters) || hash(JSON.stringify(run.parameters)) !== run.draft_parameters_hash)) {
    throw new Error('已保存的草稿参数与运行摘要不符。');
  }
}

export function verifyTradeProperties(run) {
  if (run.trade_properties === undefined && run.trade_properties_hash === undefined) return;
  const parsed = parsePineTradeProperties(run.trade_properties);
  if (!parsed || hash(JSON.stringify(parsed)) !== run.trade_properties_hash) {
    throw new Error('已保存的交易参数与运行摘要不符。');
  }
}

export function identity(prefix) {
  const now = new Date();
  return { id: `${prefix}_${now.getTime()}_${randomUUID()}`, created_at: now.toISOString() };
}

export async function publish(directory, id, files, publication) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(directory, '.pending-'));
  try {
    for (const [filename, data] of Object.entries(files)) {
      await writeFile(join(staging, filename), JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true });
    }
    if (publication) publication.commit(id, files, () => renameSync(staging, join(directory, id)));
    else await rename(staging, join(directory, id));
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function archiveIds(directory, pattern) {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => entry.name).sort().reverse();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

export async function stored(directory, id, filename, label, { optional = false } = {}) {
  let text;
  try {
    text = await readFile(join(directory, id, filename), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      if (optional) return null;
      throw new Error(`找不到${label}。`);
    }
    throw new Error(`无法读取${label}。`);
  }
  let value;
  try { value = JSON.parse(text); } catch { /* Report a damaged artifact below. */ }
  if (!record(value) || value.id !== id) throw new Error(`${label}已损坏，无法读取。`);
  return value;
}
