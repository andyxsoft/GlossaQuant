import { maxScriptSize } from '../src/pine.ts';

// Validation shared by direct calls, MCP and saved experiment requests.
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export const snapshotIdPattern = new RegExp(`^snap_[0-9]{13}_${uuid}$`);
export const csvDatasetIdPattern = /^csv_[0-9a-f]{64}$/;
export const runIdPattern = new RegExp(`^run_[0-9]{13}_${uuid}$`);
export const draftIdPattern = new RegExp(`^draft_[0-9]{13}_${uuid}$`);
export const verificationIdPattern = new RegExp(`^verify_[0-9]{13}_${uuid}$`);
export const experimentIdPattern = new RegExp(`^exp_[0-9]{13}_${uuid}$`);

export function record(value) {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function fields(value, allowed, name = '参数') {
  if (!record(value)) throw new Error(`${name}必须是 JSON 对象。`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${name}包含不支持的字段：${key}。`);
  }
  return value;
}

export function parseDate(value, name) {
  if (value === undefined) return null;
  const match = typeof value === 'string'
    && /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|\+00:00))?$/.exec(value);
  if (match) {
    const time = Date.parse(value);
    if (Number.isFinite(time) && new Date(time).toISOString().startsWith(match[1])) return time / 1000;
  }
  throw new Error(`${name}须使用 UTC ISO 时间或 YYYY-MM-DD。`);
}

export function parseId(value, pattern, name) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`${name}无效。`);
  return value;
}

export function page(args, defaultLimit) {
  const { limit = defaultLimit, offset = 0 } = args;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
    || !Number.isSafeInteger(offset) || offset < 0) throw new Error('分页 limit 须为 1–100，offset 须为非负整数。');
  return { limit, offset };
}

export function parseParameters(value = {}) {
  if (!record(value) || Object.keys(value).length > 256) throw new Error('Pine 参数须为最多 256 项的 JSON 对象。');
  const parameters = Object.create(null);
  for (const [key, item] of Object.entries(value)) {
    if (!key.trim() || key.length > 128 || ['__proto__', 'constructor', 'prototype'].includes(key)
      || !(typeof item === 'boolean' || Number.isFinite(item) || (typeof item === 'string' && item.length <= maxScriptSize))) {
      throw new Error('Pine 参数名或参数值无效。参数值须为有限数字、布尔值或文本。');
    }
    parameters[key] = item;
  }
  return parameters;
}
