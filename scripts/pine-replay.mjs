// Offline only. Reuse the host's CSV validation, frozen inputs, isolated Pine
// execution and archive publication. Never copy an untrusted run into history.
import { isDeepStrictEqual } from 'node:util';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marketPeriodSeconds, marketPeriodTimeframe, normalizeMarketPeriod } from '../src/market-periods.ts';

const runtime = fileURLToPath(new URL('../src-tauri/target/research-runtime/', import.meta.url));
const format = 'glossaquant-pine-replay/1';
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => hash(JSON.stringify(value));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const runnerHash = () => hash(readFileSync(join(runtime, 'pine-runner.mjs')));
const required = (value, name) => {
  if (typeof value !== 'string' || !value.trim()) throw Error('缺少 ' + name);
  return value;
};

function invoke(workspace, method, args) {
  const child = spawnSync(join(runtime, 'node'), [join(runtime, 'service.mjs'), 'invoke', workspace], {
    input: JSON.stringify({ method, args }), encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024,
  });
  if (child.status !== 0) throw Error(child.error?.message ?? '本机研究服务运行失败。');
  const response = JSON.parse(child.stdout);
  if (response.error) throw Error(response.error);
  return response.result;
}

function validate(input) {
  const { dataset, provenance, source } = input ?? {};
  if (!Array.isArray(dataset?.candles) || dataset.candles.length < 2) throw Error('缺少行情 dataset.candles。');
  required(source, 'source');
  for (const key of Object.keys(input)) {
    if (!['name', 'dataset', 'source', 'provenance', 'inputs', 'tradeProperties', 'tickSize', 'warmupBars'].includes(key)) {
      throw Error('无法重放的输入字段 ' + key);
    }
  }
  const warmup = input.warmupBars ?? 0;
  if (!Number.isSafeInteger(warmup) || warmup < 0 || warmup > dataset.candles.length - 2) throw Error('预热范围无效。');
  for (const field of ['period', 'calendar', 'time_zone', 'price_basis', 'adjustment', 'dataset_id']) {
    required(provenance?.[field], 'provenance.' + field);
  }
  const period = normalizeMarketPeriod(provenance.period);
  if (!period || dataset.source !== 'csv') throw Error('需要 CSV 来源及工作台支持的周期。');
  const timeframe = marketPeriodTimeframe(period);
  const interval = marketPeriodSeconds(period);
  // The standalone fixture uses a nominal 30-day interval. Both runners use
  // calendar month boundaries when M or 1M is explicit. Preserve the raw input.
  const monthly = period === '1M' && ['M', '1M'].includes(dataset.pineTimeframe);
  if ((dataset.interval !== interval && !(monthly && dataset.interval === 2592000)) ||
      (dataset.pineTimeframe !== timeframe && !monthly)) throw Error('原始周期与声明不符，无法重放。');
  if (interval >= 86400 && provenance.time_basis !== undefined && provenance.time_basis !== 'trading_date') {
    throw Error('日线及以上周期必须按交易日期标记。');
  }
  const versions = provenance.versions;
  if (versions !== undefined) {
    if (!Array.isArray(versions) || !versions.length) throw Error('版本映射为空。');
    let last = -1;
    for (const row of versions) {
      const i = row?.bar_index;
      if (!Number.isSafeInteger(i) || i <= last || !dataset.candles[i] || dataset.candles[i].time !== row.time) {
        throw Error('版本映射与原始 K 线不匹配。');
      }
      for (const key of ['month', 'version', 'available_at']) required(row[key], 'versions.' + key);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) ||
          (monthly && new Date(row.time * 1000).toISOString().slice(0, 7) !== row.month)) throw Error('原始月份键无效。');
      if (row.available_at !== 'unknown' && (!/(Z|[+-]\d\d:\d\d)$/.test(row.available_at) || !Number.isFinite(Date.parse(row.available_at)))) {
        throw Error('可用时间须包含时区，缺失时填 unknown。');
      }
      last = i;
    }
  }
  return { period, dataset: { ...dataset, interval, pineTimeframe: timeframe } };
}

function run(workspace, input) {
  const { dataset, period } = validate(input);
  const { name, source, inputs, tradeProperties, tickSize, warmupBars, provenance } = input;
  const sampleHash = digest({ dataset: input.dataset, provenance });
  const { dataset_id } = invoke(workspace, 'import_csv_dataset', {
    dataset, provenance: { file_name: 'pine-replay-' + sampleHash.slice(0, 16) + '.json', sha256: sampleHash,
      time_basis: dataset.interval >= 86400 ? 'trading_date' : provenance.time_basis, data_source: 'pine_replay',
      time_zone: provenance.time_zone, price_basis: provenance.price_basis, period, excluded_rows: 0 },
  });
  const { snapshot_id, data_hash } = invoke(workspace, 'freeze_csv_dataset', { dataset_id });
  const evaluation = warmupBars ? { warmup_bars: warmupBars,
    score_from: new Date(dataset.candles[warmupBars].time * 1000).toISOString().replace('.000Z', 'Z') } : undefined;
  const { run_id, engine, source_hash } = invoke(workspace, 'run_backtest', {
    snapshot_id, name, source, parameters: inputs, trade_properties: tradeProperties, tick_size: tickSize, evaluation,
  });
  const { result } = invoke(workspace, 'get_stored_run', { run_id });
  return { run_id, snapshot_id, evidence: { dataset_id, data_hash, engine, source_hash, result } };
}

function trial(input) {
  const workspace = mkdtempSync(join(tmpdir(), 'pine-replay-'));
  try { return run(workspace, input).evidence; }
  finally { rmSync(workspace, { recursive: true, force: true }); }
}

function verify(file) {
  const { payload, sha256 } = read(file);
  if (payload?.format !== format) throw Error('研究记录格式不支持。');
  validate(payload.input);
  if (sha256 !== digest(payload) || payload.input_hash !== digest(payload.input)) throw Error('研究记录内容或输入指纹不一致。');
  return payload;
}

function compare(a, b) {
  const mapping = ({ input }) => {
    const entries = new Map(input.dataset.candles.map(bar => [bar.time, { bar }]));
    for (const row of input.provenance.versions ?? []) entries.get(row.time).version = row;
    return entries;
  };
  const left = mapping(a);
  const right = mapping(b);
  const times = [...new Set([...left.keys(), ...right.keys()])].sort((x, y) => x - y);
  const first = times.find(t => !isDeepStrictEqual(left.get(t), right.get(t)));
  return { same_input: a.input_hash === b.input_hash, same_data: a.evidence.data_hash === b.evidence.data_hash,
    same_source: a.evidence.source_hash === b.evidence.source_hash,
    same_runner: a.runner_sha256 === b.runner_sha256, same_result: isDeepStrictEqual(a.evidence.result, b.evidence.result),
    first_difference: first === undefined ? null : { time: first, month: new Date(first * 1000).toISOString().slice(0, 7),
      baseline: left.get(first) ?? null, candidate: right.get(first) ?? null },
    final_equity: [a.evidence.result.strategy.finalEquity, b.evidence.result.strategy.finalEquity] };
}

function main([action, file, target]) {
  if (!file || !target) throw Error('用法：node scripts/pine-replay.mjs pack 输入.json 记录.json | replay 记录.json 工作区 | diff 记录甲.json 记录乙.json');
  if (action === 'pack') {
    const input = read(file);
    validate(input);
    const payload = { format, runner_sha256: runnerHash(), input_hash: digest(input), input, evidence: trial(input) };
    writeFileSync(target, JSON.stringify({ sha256: digest(payload), payload }), { flag: 'wx', mode: 0o600 });
    return { input_hash: payload.input_hash, data_hash: payload.evidence.data_hash, final_equity: payload.evidence.result.strategy.finalEquity };
  }
  if (action === 'diff') return compare(verify(file), verify(target));
  if (action !== 'replay') throw Error('不支持的命令。');
  const { input, evidence, runner_sha256 } = verify(file);
  if (runner_sha256 !== runnerHash()) throw Error('Pine 运行器指纹不一致，未导入。');
  if (digest(trial(input)) !== digest(evidence)) throw Error('隔离复跑结果或冻结指纹不一致，未导入。');
  const saved = run(resolve(target), input);
  if (digest(saved.evidence) !== digest(evidence)) throw Error('目标工作区与预检结果不一致，请核对 ' + saved.run_id);
  return { run_id: saved.run_id, snapshot_id: saved.snapshot_id, data_hash: evidence.data_hash,
    dataset_id: evidence.dataset_id, final_equity: evidence.result.strategy.finalEquity };
}

try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
catch (error) { console.error(error.message); process.exitCode = 1; }
