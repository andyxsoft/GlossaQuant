import { z } from 'zod';
import { strategyParameters } from './agent-backtest.mjs';
import { projectId, key, write } from './project-contract.mjs';
import { projectStore, fail, digest } from './project-store.mjs';
import { calendars } from './events/calendar.mjs';
import xnys from './events/xnys.json' with { type: 'json' };

export const tool = (description, shape, readOnlyHint = false) => ({
  description,
  inputSchema: z.strictObject(shape),
  annotations: { openWorldHint: false, readOnlyHint, destructiveHint: false },
});
const project = { project_id: projectId };
const task = { ...project, task_id: key };
const act = { ...write, task_id: key };
const steps = z.int().min(1).max(8).default(1);
export const pagination = {
  limit: z.int().min(1).max(50).default(20),
  offset: z.int().min(0).max(1000000).default(0),
};
export function researchTools(job = z.record(z.string(), z.unknown())) {
  const plan = { name: z.string().trim().min(1).max(100), jobs: z.array(job).min(1).max(8) };
  return {
    get_project_overview: tool('汇总本项目固定输入、因子、材料、近期任务和结论。', project, true),
    get_source_coverage: tool(
      '区分本地事件包、导入批次和长桥新闻与公告的实际留存。区域配置不证明联网可用。',
      { project_id: projectId.optional(), region: z.enum(['mainland', 'global']).optional() },
      true,
    ),
    compare_project_results: tool(
      '仅比较项目关联或任务已归档的两份运行。',
      { ...project, baseline_run_id: key, candidate_run_id: key },
      true,
    ),
    validate_research_task: tool(
      '只读预检本项目 1–8 组固定版本实验，合计最多 96 项。检查计分窗口与事件覆盖，不执行 Pine。',
      { ...project, ...plan },
      true,
    ),
    create_research_task: tool('锁定通过预检的计划，返回 task_id。创建后显式启动。', { ...write, ...plan }),
    list_research_tasks: tool('分页查看项目任务和完成数。', { ...project, ...pagination }, true),
    get_research_task: tool('重连后先读任务、计划、实验 ID 和每个组合的状态及运行 ID。', task, true),
    start_research_task: tool('首次启动任务，每次 1–8 个组合。后续用 resume_research_task。', { ...act, steps }),
    resume_research_task: tool(
      '显式继续同一计划。每次用新请求号及最新修订。仅在指定 retry_failed 时重试失败项。',
      { ...act, steps, retry_failed: z.boolean().default(false) },
    ),
    cancel_research_task: tool('取消后停止领取，保留在途和已完成运行。', { ...act }),
  };
}
export function requireAsset(p, kind, id, revision) {
  const a = p.assets?.find((a) => a.kind === kind && a.id === id && a.revision === revision);
  if (!a) fail('asset_not_in_project');
  return a;
}
function coverage(store, args) {
  const records = args.project_id ? store.records(args.project_id, 'materials') : [];
  const sources = [...calendars].map(([batch_id, b]) => ({
    batch_id,
    source: b.source,
    from: b.from,
    through: b.through,
    count: b.records.length,
    hash: digest(b),
    transport: 'bundled',
    regions: ['mainland', 'global'],
    visibility: ['published'],
  }));
  const grouped = new Map();
  for (const m of records) {
    if (args.region && args.region !== m.region) continue;
    if (m.event_type === 'batch')
      sources.push({
        batch_id: m.id,
        source: m.source,
        kind: m.kind,
        hash: m.event_hash,
        from: m.from,
        through: m.through,
        count: m.count,
        transport: 'import',
        regions: [m.region],
      });
    if (m.source !== 'longbridge' || m.event_type) continue;
    const k = [m.region, m.kind, m.symbol].join(':');
    const g = grouped.get(k) ?? {
      source: m.source,
      kind: m.kind,
      symbol: m.symbol,
      region: m.region ?? 'unknown',
      count: 0,
      first: m.published_at,
      last: m.published_at,
      latest_fetch: m.fetched_at,
      complete: false,
    };
    g.count++;
    g.first = Math.min(g.first, m.published_at);
    g.last = Math.max(g.last, m.published_at);
    g.latest_fetch = Math.max(g.latest_fetch, m.fetched_at);
    grouped.set(k, g);
  }
  return {
    calendar: {
      name: xnys.calendar,
      start: xnys.start,
      end: xnys.end,
      source: xnys.source,
      extension: xnys.extension,
    },
    sources,
    providers: [
      {
        source: 'longbridge',
        channels: ['news', 'filings'],
        regions: ['mainland', 'global'],
        connectivity: 'unverified',
        requires: 'authorized_window',
      },
    ],
    observed: [...grouped.values()],
    unclassified: records.filter((m) => m.source === 'longbridge' && !m.region).length,
  };
}

export function researchOperations({ directory, actor, inspectDraft, experiments, compare }) {
  const store = projectStore(directory);
  const tools = researchTools();
  const page = (id) => store.read({ project_id: id, section: 'assets' });
  function check(p) {
    if (p.status !== 'active') fail('archived');
    if (actor === 'agent' && !p.agent_write) fail('forbidden');
  }
  function scope(p, plan) {
    const d = requireAsset(p, 'draft', plan.draft_id, plan.revision);
    const s = requireAsset(p, 'snapshot', plan.snapshot_id);
    if (d.hash !== plan.source_hash || s.hash !== plan.data_hash) fail('asset_hash_mismatch');
    if (plan.event_sample && plan.event_sample.project_id !== p.project_id) fail('event_input_mismatch');
  }
  async function prepare(p, args) {
    const plans = [];
    const inspected = new Map();
    let total = 0;
    for (const job of args.jobs) {
      requireAsset(p, 'draft', job.draft_id, job.revision);
      requireAsset(p, 'snapshot', job.snapshot_id);
      if (job.event_sample && job.event_sample.project_id !== p.project_id) fail('event_input_mismatch');
      if ('request_id' in job) fail('invalid_project_input');
      const { plan } = await experiments.prepareExperiment({ ...job, request_id: 'validate' });
      scope(p, plan);
      if (!inspected.has(plan.source_hash)) inspected.set(plan.source_hash, await inspectDraft(plan));
      const { inputs } = inspected.get(plan.source_hash);
      for (const variant of plan.parameters) {
        const resolved = strategyParameters({}, inputs, variant.inputs).parameters;
        variant.inputs = Object.fromEntries(Object.entries(resolved).sort(([a], [b]) => a.localeCompare(b)));
      }
      total += plan.parameters.length * plan.costs.length;
      plans.push(plan);
    }
    if (total > 96 || Buffer.byteLength(JSON.stringify(plans)) > 256000) fail('task_limit');
    return { name: args.name, total, plan_hash: digest(plans), plans };
  }
  function getTask(project_id, task_id, full = true) {
    const t = store.entry(project_id, task_id);
    if (t.section !== 'tasks' || digest(t.detail) !== t.plan_hash) fail('invalid_research_task');
    const last = store.latest(project_id, 'task:' + task_id);
    const counts = { succeeded: 0, failed: 0, running: 0, queued: 0, interrupted: 0 };
    const jobs = (last?.experiment_ids ?? []).map((experiment_id) => {
      const e = experiments.methods.get_experiment({ experiment_id });
      if (e.task_owner !== task_id) fail('invalid_research_task');
      for (const k of Object.keys(counts)) counts[k] += e.counts[k];
      return { experiment_id, items: e.items.map(({ result, ...item }) => item) };
    });
    if (!jobs.length) counts.queued = t.total;
    const status = last?.cancelled
      ? 'cancelled'
      : !jobs.length
        ? 'ready'
        : counts.running
          ? 'running'
          : counts.interrupted
            ? 'interrupted'
            : counts.queued
              ? 'paused'
              : counts.failed
                ? 'failed'
                : 'succeeded';
    return {
      project_id,
      task_id,
      name: t.name,
      created_at: t.created_at,
      plan_hash: t.plan_hash,
      total: t.total,
      status,
      counts,
      ...(full && { plans: t.detail, jobs }),
    };
  }
  function listed(id, limit, offset) {
    const rows = store.records(id, 'tasks');
    return {
      total: rows.length,
      limit,
      offset,
      items: rows.slice(offset, offset + limit).map((t) => getTask(id, t.id, false)),
    };
  }
  async function invoke(method, input) {
    const parsed = tools[method].inputSchema.safeParse(input);
    if (!parsed.success) fail('invalid_project_input');
    const args = parsed.data;
    const { project_id: id, task_id } = args;
    if (method === 'get_source_coverage') return coverage(store, args);
    const p = page(id);
    if (method === 'get_project_overview') {
      const tasks = listed(id, 5, 0);
      const sections = Object.fromEntries(
        ['materials', 'notes', 'links', 'studies', 'signals', 'evaluations'].map((k) => {
          const rows = store.records(id, k);
          return [k, { total: rows.length, recent: rows.slice(0, 3) }];
        }),
      );
      return { ...p, sections, tasks };
    }
    if (method === 'compare_project_results') {
      const runs = new Set();
      for (const link of store.records(id, 'links')) {
        if (link.target.kind === 'run') runs.add(link.target.id);
        if (link.target.kind === 'experiment') {
          try {
            for (const item of experiments.methods.get_experiment({ experiment_id: link.target.id }).items)
              if (item.status === 'succeeded') runs.add(item.run_id);
          } catch {
            /* missing references are ineligible */
          }
        }
      }
      for (const t of store.records(id, 'tasks'))
        for (const job of getTask(id, t.id).jobs)
          for (const item of job.items) if (item.status === 'succeeded') runs.add(item.run_id);
      const { baseline_run_id, candidate_run_id } = args;
      if (!runs.has(baseline_run_id) || !runs.has(candidate_run_id)) fail('run_not_in_project');
      return { project_id: id, comparison: await compare({ baseline_run_id, candidate_run_id }, false) };
    }
    if (method === 'list_research_tasks') return listed(id, args.limit, args.offset);
    if (method === 'get_research_task') return { ...getTask(id, task_id), revision: p.revision };
    if (method === 'validate_research_task')
      return { project_id: id, revision: p.revision, ...(await prepare(p, args)) };
    check(p);
    const old = store.receipt(method, args, actor);
    if (old) return task_id ? { ...old, ...getTask(id, task_id), latest_revision: p.revision } : old;
    if (method === 'create_research_task') {
      const { plans, ...summary } = await prepare(p, args);
      return store.commit(method, args, actor, (_, entry) => {
        Object.assign(entry, summary, { section: 'tasks', detail: plans });
        return { ...summary, task_id: entry.id, status: 'ready' };
      });
    }
    const prior = getTask(id, task_id);
    const cancel = method === 'cancel_research_task';
    if (['succeeded', 'cancelled'].includes(prior.status)) fail('task_terminal');
    if (!cancel && (method === 'start_research_task') !== (prior.status === 'ready')) fail('task_state_conflict');
    if (!cancel && prior.status === 'running') fail('task_busy');
    if (!cancel) prior.plans.forEach((plan) => scope(p, plan));
    const receipt = store.commit(method, args, actor, (_, entry) => {
      const experiment_ids = prior.jobs.map((j) => j.experiment_id);
      if (!cancel && !experiment_ids.length)
        for (const [i, plan] of prior.plans.entries()) {
          // A crash between the two SQLite commits reuses the same experiment and run IDs.
          experiment_ids.push(
            experiments.register({
              request_id: '!task:' + task_id + ':' + i,
              plan: { ...plan, task_owner: task_id },
            }).experiment_id,
          );
        }
      Object.assign(entry, {
        section: 'task_updates',
        target_key: 'task:' + task_id,
        task_id,
        experiment_ids,
        cancelled: cancel,
      });
      return { task_id, experiment_ids };
    });
    if (!receipt.replayed && !cancel) {
      if (args.retry_failed) for (const exp of receipt.experiment_ids) experiments.retry(exp);
      for (let i = 0; i < args.steps; i++) {
        const head = page(id);
        check(head);
        if (head.revision !== receipt.revision) break;
        const current = getTask(id, task_id);
        if (!['paused', 'interrupted'].includes(current.status)) break;
        const next = current.jobs.find((j) => j.items.some((c) => ['interrupted', 'queued'].includes(c.status)));
        if (!next) break;
        await experiments.advanceExperiment({ experiment_id: next.experiment_id }, task_id);
      }
    }
    return { ...receipt, ...getTask(id, task_id), latest_revision: page(id).revision };
  }
  return Object.fromEntries(Object.keys(tools).map((method) => [method, (args) => invoke(method, args)]));
}
