import { z } from 'zod';
import { projectId, factorRef, key, write } from './project-contract.mjs';
import { projectStore, fail, digest } from './project-store.mjs';
import { tool, requireAsset, pagination } from './project-research.mjs';
import { eventBinding } from './events/service.mjs';
import { parseId, snapshotIdPattern } from './request-fields.mjs';
import { selectEvaluation } from './evaluation.mjs';

const market = z.strictObject({
  operator: z.enum(['momentum', 'volume_ratio', 'realized_volatility']),
  lookback: z.int().min(2).max(252),
});
const event = z.strictObject({
  operator: z.enum(['event_window', 'message_count', 'sentiment']),
  event_sample: eventBinding,
});
const component = z.strictObject({
  signal_id: key,
  weight: z
    .number()
    .min(-100)
    .max(100)
    .refine((x) => x !== 0),
});
const scope = { project_id: projectId };
const score = { horizon: z.int().min(1).max(60), score_from: z.iso.date(), score_to: z.iso.date() };
const signal_ids = z.array(key).min(2).max(8);
export const factorTools = {
  compute_factor: tool('按项目因子版本计算快照序列。消息按已冻结窗口统计。情绪只用含 score 的接收回放批次。', {
    ...write,
    factor: factorRef,
    snapshot_id: key,
    spec: z.union([market, event]),
  }),
  combine_factors: tool('同一快照线性加权求和。任一分量缺失则结果为空。', {
    ...write,
    factor: factorRef,
    components: z.array(component).min(2).max(8),
  }),
  get_factor_series: tool(
    '分页读取不可变序列、来源与内容哈希。',
    { ...scope, signal_id: key, ...pagination },
    true,
  ),
  list_factor_series: tool(
    '查看本项目已计算的序列。',
    { ...scope, ...pagination, factor_id: key.optional() },
    true,
  ),
  evaluate_factor: tool('保存时序 IC、秩相关和两端组收益差。次根开盘至第 horizon 根收盘，计分止日不含。', {
    ...write,
    signal_id: key,
    ...score,
  }),
  compare_factors: tool(
    '在相同快照、相同非空决策日及持有期只读比较多个因子。',
    { ...scope, signal_ids, ...score },
    true,
  ),
  prepare_factor_gate: tool(
    '按因子阈值冻结开仓条件。返回 event_snapshot_id 和 event_hash，可用相同快照比较 off、inside、outside。',
    { ...write, signal_id: key, condition: z.enum(['gte', 'lte']), threshold: z.number() },
  ),
};
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
export function marketValues(bars, { operator, lookback: n }) {
  return bars.map((b, i) => {
    if (i < n) return null;
    if (operator === 'volume_ratio') {
      const v = bars.slice(i - n, i).map((x) => x.volume);
      return v.every((x) => x >= 0 && Number.isFinite(x)) &&
        mean(v) > 0 &&
        Number.isFinite(b.volume) &&
        b.volume >= 0
        ? b.volume / mean(v)
        : null;
    }
    const prices = bars.slice(i - n, i + 1).map((x) => x.close);
    if (!prices.every((x) => x > 0 && Number.isFinite(x))) return null;
    if (operator === 'momentum') return b.close / prices[0] - 1;
    const returns = prices.slice(1).map((x, k) => Math.log(x / prices[k]));
    const m = mean(returns);
    return Math.sqrt(returns.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1));
  });
}
function eventValues(sample, op) {
  const scores = new Map(sample.records.filter((r) => r.version === 1).map((r) => [r.event_id, r.score]));
  if (op === 'sentiment' && (sample.visibility !== 'received' || ![...scores.values()].every(Number.isFinite)))
    fail('missing_point_in_time_score');
  return sample.bars.map((b) => {
    if (typeof b.inside !== 'boolean') return null;
    if (op === 'event_window') return +b.inside;
    if (op === 'message_count') return b.refs.length;
    return b.refs.length ? mean(b.refs.map((id) => scores.get(id))) : null;
  });
}
function ranks(a) {
  const sorted = a.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const out = [];
  for (let i = 0; i < a.length;) {
    let j = i + 1;
    while (j < a.length && sorted[j].x === sorted[i].x) j++;
    const r = (i + j - 1) / 2;
    while (i < j) out[sorted[i++].i] = r;
  }
  return out;
}
function corr(x, y) {
  const a = mean(x),
    b = mean(y);
  let xx = 0,
    xy = 0,
    yy = 0;
  for (let i = 0; i < x.length; i++) {
    xx += (x[i] - a) ** 2;
    yy += (y[i] - b) ** 2;
    xy += (x[i] - a) * (y[i] - b);
  }
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
}
export function assess(dataset, series, { score_from, score_to, horizon: h }) {
  const { scoring } = selectEvaluation(dataset, { score_from, score_to }).evaluation;
  const bars = dataset.candles;
  const indices = [],
    y = [];
  for (let i = 0; i + h < bars.length; i++) {
    if (
      bars[i].time < scoring.from ||
      bars[i + h].time > scoring.through ||
      !series.every((s) => Number.isFinite(s[i]))
    )
      continue;
    const open = bars[i + 1].open,
      close = bars[i + h].close;
    if (!(open > 0 && close > 0 && Number.isFinite(close / open))) continue;
    indices.push(i);
    y.push(close / open - 1);
  }
  const n = y.length;
  if (n < 3) fail('insufficient_factor_sample');
  return series.map((values) => {
    const x = indices.map((i) => values[i]),
      order = [...x].sort((a, b) => a - b);
    const k = Math.max(1, Math.floor(n / 5));
    const lo = order[k - 1],
      hi = order[n - k];
    const low = y.filter((_, i) => x[i] <= lo),
      high = y.filter((_, i) => x[i] >= hi);
    const ic = corr(x, y),
      rank_ic = corr(ranks(x), ranks(y));
    return {
      n,
      excluded: scoring.bars - n,
      first: bars[indices[0]].time,
      last: bars[indices.at(-1)].time,
      ic,
      rank_ic,
      positive_ratio: y.filter((r) => r > 0).length / n,
      mean_return: mean(y),
      spread: hi > lo ? mean(high) - mean(low) : null,
      low_count: hi > lo ? low.length : 0,
      high_count: hi > lo ? high.length : 0,
      overlapping_possible: h > 1,
      units: 'fraction',
      constant_signal: order[0] === order[n - 1],
    };
  });
}
export function factorOperations({ directory, actor, loadSnapshot, events }) {
  const store = projectStore(directory);
  async function apply(method, raw) {
    const tool = factorTools[method],
      parsed = tool.inputSchema.safeParse(raw);
    if (!parsed.success) fail('invalid_factor_request');
    const args = parsed.data,
      { project_id: id, spec, components, signal_id } = args;
    const writing = !tool.annotations.readOnlyHint;
    if (writing) {
      const old = store.receipt(method, args, actor);
      if (old) return old;
    }
    const p = store.read({ project_id: id, section: 'assets' });
    if (method === 'list_factor_series') {
      const { limit, offset } = args;
      const rows = store.records(id, 'signals').filter((r) => !args.factor_id || r.factor.id === args.factor_id);
      return { items: rows.slice(offset, offset + limit), total: rows.length, limit, offset };
    }
    const refs = components?.map((c) => c.signal_id) ?? args.signal_ids ?? (signal_id ? [signal_id] : []);
    if (new Set(refs).size !== refs.length) fail('duplicate_signal');
    const inputs = refs.map((key) => {
      const row = store.entry(id, key);
      if (row.section !== 'signals' || digest(row.detail) !== row.signal_hash) fail('invalid_factor_series');
      return row;
    });
    const snapshot_id = args.snapshot_id ?? inputs[0].snapshot_id;
    const snap = await loadSnapshot(parseId(snapshot_id, snapshotIdPattern, '行情快照 ID'));
    const bars = snap.dataset.candles;
    const { symbol, data_hash } = snap;
    for (const s of inputs)
      if (
        s.detail.snapshot_id !== snapshot_id ||
        s.detail.data_hash !== data_hash ||
        s.detail.values.length !== bars.length
      )
        fail('factor_snapshot_mismatch');
    const first = inputs[0];
    if (method === 'get_factor_series') {
      const { limit, offset } = args;
      const { values, ...metadata } = first.detail;
      return {
        ...metadata,
        signal_id,
        signal_hash: first.signal_hash,
        total: values.length,
        limit,
        offset,
        items: values.slice(offset, offset + limit).map((value, i) => ({ time: bars[i + offset].time, value })),
      };
    }
    if (writing && requireAsset(p, 'snapshot', snapshot_id).hash !== data_hash) fail('asset_hash_mismatch');
    const factor = args.factor ?? first.factor;
    const base = { snapshot_id, symbol, factor, data_hash };
    function save(header, detail, extra = {}) {
      return store.commit(method, args, actor, (_, entry) => {
        Object.assign(entry, header, { detail });
        return { ...header, ...extra };
      });
    }
    if (method === 'evaluate_factor' || method === 'compare_factors') {
      const { score_from, score_to, horizon } = args;
      const metrics = assess(
        snap.dataset,
        inputs.map((s) => s.detail.values),
        args,
      );
      const common = { score_from, score_to, horizon, snapshot_id, symbol };
      const items = metrics.map((result, i) => ({
        signal_id: refs[i],
        signal_hash: inputs[i].signal_hash,
        result,
      }));
      if (!writing) return { ...common, items };
      return save({ section: 'evaluations', factor, ...common, ...items[0] }, { ...common, ...items[0] });
    }
    if (method === 'prepare_factor_gate') {
      const { threshold, condition } = args;
      const detail = {
        ...base,
        project_id: id,
        source: 'factor_threshold',
        kind: condition,
        threshold,
        signal_id,
        signal_hash: first.signal_hash,
        version: 1,
        bars: bars.map(({ time }, i) => {
          const x = first.detail.values[i];
          return { time, inside: x === null ? null : condition === 'gte' ? x >= threshold : x <= threshold };
        }),
      };
      const known = detail.bars.filter((b) => b.inside !== null);
      if (!known.length) fail('insufficient_factor_sample');
      const header = {
        ...base,
        section: 'materials',
        event_type: 'gate',
        source: detail.source,
        usage: 'input',
        signal_id,
        threshold,
        condition,
        event_hash: digest(detail),
        count: known.filter((b) => b.inside).length,
        known: known.length,
      };
      return store.commit(method, args, actor, (_, entry) => {
        Object.assign(entry, header, { detail });
        return { ...header, event_snapshot_id: entry.id };
      });
    }
    const def = p.factors.find((f) => f.id === factor.id && f.revision === factor.revision);
    if (!def || (def.symbols.length && !def.symbols.includes(symbol))) fail('factor_scope_conflict');
    let values;
    if (components) {
      values = bars.map((_, i) =>
        inputs.some((s) => s.detail.values[i] === null)
          ? null
          : inputs.reduce((sum, s, j) => sum + components[j].weight * s.detail.values[i], 0),
      );
    } else if (spec.event_sample) {
      if (spec.event_sample.project_id !== id) fail('event_input_mismatch');
      const sample = events.validate(spec.event_sample, snap);
      if (!sample.records) fail('invalid_event_snapshot');
      values = eventValues(sample, spec.operator);
    } else values = marketValues(bars, spec);
    if (values.some((x) => x !== null && !Number.isFinite(x))) fail('invalid_factor_value');
    const count = values.filter(Number.isFinite).length;
    if (!count) fail('insufficient_factor_sample');
    const recipe = spec ?? {
      operator: 'weighted_sum',
      components: components.map((c, i) => ({ ...c, signal_hash: inputs[i].signal_hash })),
    };
    const detail = { version: 1, ...base, spec: recipe, values };
    const header = {
      ...base,
      section: 'signals',
      name: def.name,
      operator: recipe.operator,
      count,
      missing: values.length - count,
      signal_hash: digest(detail),
    };
    return store.commit(method, args, actor, (_, entry) => {
      Object.assign(entry, header, { detail });
      return { ...header, signal_id: entry.id };
    });
  }
  return Object.fromEntries(Object.keys(factorTools).map((m) => [m, (a) => apply(m, a)]));
}
