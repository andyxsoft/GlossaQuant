import { invokeResearch } from './research-client';
import {
  btn,
  tag,
  field,
  textbox,
  select,
  term,
  form,
  label as L,
  renderTime,
  type ProjectRecord,
  type ProjectPage,
} from './project-view';
import type { ProjectOptions } from './project-events';
import { eventPlan, eventPreset } from './event-experiment';

type Row = ProjectRecord & {
  operator?: string;
  name?: string;
  signal_hash?: string;
  missing?: number;
  total?: number;
  task_id?: string;
  threshold?: number;
  condition?: string;
  known?: number;
  horizon?: number;
  signal_id?: string;
  plan_hash?: string;
};
type Task = {
  name: string;
  total: number;
  status: string;
  counts: Record<string, number>;
  jobs: {
    experiment_id: string;
    items: { run_id: string; parameter_set: string; cost_case: string; status: string; error?: string }[];
  }[];
  plans: { draft_name: string; revision: number; symbol: string; snapshot_id: string }[];
};
type Stats = {
  ic: number | null;
  rank_ic: number | null;
  spread: number | null;
  n: number;
  excluded: number;
  overlapping_possible: boolean;
};
const number = (v?: number | null) => (v == null ? '—' : v.toFixed(4));
const operators = () => [
  ['momentum', L('动量', 'Momentum')],
  ['volume_ratio', L('量比', 'Volume ratio')],
  ['realized_volatility', L('实现波动率', 'Realized volatility')],
  ['event_window', L('事件窗口', 'Event window')],
  ['message_count', L('消息数', 'Message count')],
  ['sentiment', L('情绪评分', 'Sentiment')],
];
function input(value: string, type = 'number', min?: number, max?: number) {
  const el = textbox(value) as HTMLInputElement;
  el.type = type;
  if (type === 'number') el.step = min === undefined ? 'any' : '1';
  if (min !== undefined) el.min = String(min);
  if (max !== undefined) el.max = String(max);
  return el;
}
function factorSelect(p: ProjectPage) {
  const el = select(p.factors.map((f) => [f.id, f.name + ' · v' + f.revision]));
  return { el, ref: () => ({ id: el.value, revision: p.factors[el.selectedIndex].revision }) };
}
async function gates(o: ProjectOptions) {
  const rows: Row[] = [];
  for (let offset = 0; o.current(); offset += 100) {
    const result = await invokeResearch<ProjectPage>('get_research_project', {
      project_id: o.p.project_id,
      revision: o.p.revision,
      section: 'materials',
      material_status: 'input',
      limit: 100,
      offset,
    });
    rows.push(...result.items.filter((r) => r.event_type === 'sample' || r.event_type === 'gate'));
    if (offset + 100 >= result.total) break;
  }
  return rows;
}
const gateLabel = (r: Row) => [r.symbol, r.source, r.first, r.last, r.id.slice(-8)].filter(Boolean).join(' · ');
const binding = (o: ProjectOptions, r: Row) => ({
  project_id: o.p.project_id,
  event_snapshot_id: r.id,
  event_hash: r.event_hash!,
});
async function calculator(o: ProjectOptions) {
  const { p } = o;
  const f = factorSelect(p);
  const op = select(operators()),
    n = input('20', 'number', 2, 252);
  const sample = select(
    (p.assets ?? [])
      .filter((a) => a.kind === 'snapshot')
      .map((a) => [a.id, [a.symbol, a.period, a.id.slice(-8)].join(' · ')]),
  );
  const rows = (await gates(o)).filter((s) => s.event_type === 'sample');
  if (!o.current()) return;
  const source = select(rows.map((r) => [r.id, gateLabel(r)]));
  const controls = [
    field('因子', 'Factor', f.el),
    field('算法', 'Operator', op),
    field('行情快照', 'Snapshot', sample),
    field('回看根数', 'Lookback', n),
    field('冻结事件', 'Frozen events', source),
  ];
  source.required = true;
  const toggle = () => {
    source.disabled = op.selectedIndex < 3;
    sample.disabled = n.disabled = !source.disabled;
    controls[2].hidden = controls[3].hidden = sample.disabled;
    controls[4].hidden = source.disabled;
  };
  toggle();
  op.onchange = toggle;
  o.show(
    form(L('计算因子序列', 'Calculate series'), controls, L('保存序列', 'Save series'), () => {
      const r = rows[source.selectedIndex];
      const spec = source.disabled
        ? { operator: op.value, lookback: Number(n.value) }
        : { operator: op.value, event_sample: binding(o, r) };
      void o.save(
        'compute_factor',
        { factor: f.ref(), spec, snapshot_id: source.disabled ? sample.value : r.snapshot_id },
        'signals',
      );
    }),
  );
}
async function planner(o: ProjectOptions) {
  const { p } = o;
  const drafts = (p.assets ?? []).filter((a) => a.kind === 'draft');
  const draft = select(drafts.map((d, i) => [String(i), d.name + ' · v' + d.revision]));
  const snapshot = select(
    (p.assets ?? [])
      .filter((a) => a.kind === 'snapshot')
      .map((a) => [a.id, [a.symbol, a.period, a.id.slice(-8)].join(' · ')]),
  );
  const rows = await gates(o);
  if (!o.current()) return;
  const gate = select([['', L('沿用脚本输入', 'Script inputs')], ...rows.map((r) => [r.id, gateLabel(r)])]);
  const name = textbox(p.name);
  const from = input('', 'date'),
    to = input('', 'date'),
    warmup = input('0', 'number', 0, 30000);
  const hint = tag(
    'small',
    '',
    L(
      '普通任务沿用脚本输入。选择条件后比较关闭、条件内和条件外。内置超级趋势将比较三种方向与两档佣金，共 18 项。',
      'Select a gate to compare off, inside and outside. Built-in Supertrend includes 3 directions and 2 costs (18 cases).',
    ),
  );
  gate.onchange = () => {
    const r = rows.find((r) => r.id === gate.value);
    if (r) snapshot.value = r.snapshot_id!;
    snapshot.disabled = !!r;
  };
  const submit = async () => {
    const ref = drafts[draft.selectedIndex],
      r = rows.find((r) => r.id === gate.value);
    const fixed = { draft_id: ref.id, revision: ref.revision!, snapshot_id: snapshot.value };
    const evaluation = { score_from: from.value, score_to: to.value, warmup_bars: Number(warmup.value) };
    const saved = await invokeResearch<{ source: string }>('get_draft', {
      draft_id: ref.id,
      revision: ref.revision,
    });
    if (!o.current()) return;
    const preset =
      r && saved.source === eventPreset.source
        ? eventPlan({ ...fixed, ...evaluation, ...binding(o, r), request_id: '' })
        : undefined;
    const job = {
      name: name.value,
      ...fixed,
      evaluation,
      ...(r && { event_sample: binding(o, r) }),
      parameter_sets:
        preset?.parameter_sets ??
        (r
          ? ['off', 'inside', 'outside'].map((entry_gate) => ({ name: entry_gate, inputs: {}, entry_gate }))
          : [{ name: 'baseline', inputs: {} }]),
      cost_cases: preset?.cost_cases ?? [{ name: 'default' }],
    };
    const plan = { name: name.value, jobs: [job] };
    const checked = await invokeResearch<{ total: number }>('validate_research_task', {
      project_id: p.project_id,
      ...plan,
    });
    if (!o.current()) return;
    o.show(
      form(
        name.value,
        [
          tag(
            'strong',
            '',
            ref.name +
              ' · ' +
              evaluation.score_from +
              ' → ' +
              evaluation.score_to +
              ' · ' +
              checked.total +
              L(' 个组合', ' cases'),
          ),
          tag('small', '', snapshot.value + ' · ' + (r ? gateLabel(r) : 'baseline')),
        ],
        L('固定任务', 'Save task'),
        () => void o.save('create_research_task', plan, 'tasks'),
      ),
    );
  };
  o.show(
    form(
      L('新建研究任务', 'Plan task'),
      [
        field('任务名称', 'Task name', name),
        field('回测脚本', 'Script', draft),
        field('开仓条件', 'Entry gate', gate),
        field('行情快照', 'Snapshot', snapshot),
        field('计分开始', 'From', from),
        field('结束日不含', 'Exclusive end', to),
        field('预热根数', 'Warmup bars', warmup),
        hint,
      ],
      L('预检计划', 'Validate plan'),
      () => void submit().catch(o.error),
    ),
  );
}
async function taskCard(box: HTMLElement, o: ProjectOptions, r: Row, historical: boolean) {
  const card = tag('article', 'pr-card');
  box.append(card);
  card.append(
    tag('strong', '', r.name + ' · ' + r.total + L(' 项', ' cases')),
    tag('small', '', r.id + ' · ' + renderTime(r.created_at)),
  );
  if (historical) return;
  const task_id = r.id;
  await invokeResearch<Task>('get_research_task', { project_id: o.p.project_id, task_id })
    .then((task) => {
      if (!o.current()) return;
      const bar = tag('progress');
      bar.max = task.total;
      bar.value = task.counts.succeeded;
      const line = tag('div', 'pr-row');
      line.append(
        tag('strong', '', term(task.status) + ' · ' + bar.value + '/' + bar.max),
        bar,
        tag('small', '', L('失败 ', 'Failed ') + task.counts.failed),
      );
      const detail = tag('details');
      detail.append(tag('summary', '', L('计划与运行', 'Plans and runs')));
      task.plans.forEach((plan, i) => {
        detail.append(
          tag(
            'p',
            '',
            [plan.draft_name, 'v' + plan.revision, plan.symbol, plan.snapshot_id.slice(-8)].join(' · '),
          ),
        );
        for (const item of task.jobs[i]?.items ?? []) {
          const row = tag('div', 'pr-row');
          row.append(
            tag(
              'small',
              '',
              [item.parameter_set, item.cost_case, term(item.status), item.error].filter(Boolean).join(' · '),
            ),
          );
          if (item.status === 'succeeded')
            row.append(
              btn(
                L('报告', 'Report') + ' · ' + item.run_id.slice(-8),
                () => void o.open(item.run_id).catch(o.error),
              ),
            );
          detail.append(row);
        }
      });
      card.append(line, detail);
      if (o.canWrite && !['cancelled', 'succeeded'].includes(task.status)) {
        const start = task.status === 'ready',
          retry = task.status === 'failed';
        if (task.status !== 'running')
          line.append(
            btn(
              start ? L('启动任务', 'Start') : retry ? L('重试失败项', 'Retry failed') : L('继续任务', 'Continue'),
              () =>
                void o.save(
                  start ? 'start_research_task' : 'resume_research_task',
                  { task_id, steps: 1, ...(retry && { retry_failed: true }) },
                  'tasks',
                ),
              true,
            ),
          );
        if (['paused', 'ready', 'interrupted'].includes(task.status) && task.counts.queued > 1)
          line.append(
            btn(
              L('推进最多 8 项', 'Run up to 8'),
              () =>
                void o.save(
                  start ? 'start_research_task' : 'resume_research_task',
                  { task_id, steps: 8 },
                  'tasks',
                ),
            ),
          );
        line.append(
          btn(L('取消任务', 'Cancel task'), () => void o.save('cancel_research_task', { task_id }, 'tasks')),
        );
      }
    })
    .catch((e) => {
      if (o.current()) card.append(tag('p', '', String(e)));
    });
}
async function preview(o: ProjectOptions, r: Row, offset = 0) {
  type Series = { total: number; spec: unknown; items: { time: number; value: number | null }[] };
  const data = await invokeResearch<Series>('get_factor_series', {
    project_id: o.p.project_id,
    signal_id: r.id,
    offset,
    limit: 50,
  });
  if (!o.current()) return;
  const box = tag('div', 'pr-card'),
    nav = tag('div', 'pr-row');
  const go = (i: number) => void preview(o, r, i).catch(o.error);
  if (offset) nav.append(btn('←', () => go(offset - 50)));
  nav.append(tag('strong', '', offset + 1 + '–' + (offset + data.items.length) + ' / ' + data.total));
  if (offset + 50 < data.total) nav.append(btn('→', () => go(offset + 50)));
  box.append(
    tag('small', '', JSON.stringify(data.spec)),
    nav,
    tag('pre', '', data.items.map((v) => renderTime(v.time) + '   ' + number(v.value)).join('\n')),
  );
  o.show(box);
}
async function pairSeries(o: ProjectOptions, r: Row) {
  const candidates: Row[] = [];
  for (let offset = 0; o.current(); offset += 50) {
    const page = await invokeResearch<{ total: number; items: Row[] }>('list_factor_series', {
      project_id: o.p.project_id,
      offset,
      limit: 50,
    });
    candidates.push(...page.items.filter((s) => s.snapshot_id === r.snapshot_id && s.id !== r.id));
    if (offset + 50 >= page.total) break;
  }
  if (!o.current()) return;
  if (!candidates.length)
    throw Error(L('请先用同一快照计算另一份序列。', 'Calculate another series on this snapshot first.'));
  const other = select(candidates.map((c) => [c.id, [c.name, c.operator, c.id.slice(-8)].join(' · ')]));
  const name = [r.name, r.operator, r.id.slice(-8)].join(' · ');
  const choice = select([
    ['compare', L('共同样本比较', 'Compare paired days')],
    ['combine', L('加权求和', 'Weighted sum')],
  ]);
  const f = factorSelect(o.p);
  const a = input('0.5'),
    b = input('0.5'),
    from = input('', 'date'),
    to = input('', 'date'),
    h = input('3', 'number', 1, 60);
  const values = tag('div', 'pr-feed');
  const controls = [
    tag('small', '', name),
    field('第二份序列', 'Second series', other),
    field('操作', 'Action', choice),
    field('输出因子', 'Output factor', f.el),
    field('第一份权重', 'First weight', a),
    field('第二份权重', 'Second weight', b),
    field('计分开始', 'From', from),
    field('结束日不含', 'Exclusive end', to),
    field('持有根数', 'Horizon', h),
    values,
  ];
  const toggle = () => {
    values.replaceChildren();
    const compare = choice.value === 'compare';
    [f.el, a, b].forEach((el, i) => (controls[i + 3].hidden = el.disabled = compare));
    [from, to, h].forEach((el, i) => (controls[i + 6].hidden = el.disabled = !compare));
  };
  toggle();
  choice.onchange = toggle;
  const submit = async () => {
    const signal_ids = [r.id, other.value];
    if (choice.value === 'combine')
      return o.save(
        'combine_factors',
        {
          factor: f.ref(),
          components: signal_ids.map((signal_id, i) => ({ signal_id, weight: Number(i ? b.value : a.value) })),
        },
        'signals',
      );
    const result = await invokeResearch<{ items: { signal_id: string; result: Stats }[] }>('compare_factors', {
      project_id: o.p.project_id,
      signal_ids,
      score_from: from.value,
      score_to: to.value,
      horizon: Number(h.value),
    });
    if (o.current())
      values.replaceChildren(
        ...result.items.map(({ signal_id, result: m }) =>
          tag(
            'p',
            '',
            [signal_id.slice(-8), 'n=' + m.n, 'IC ' + number(m.ic), 'Rank IC ' + number(m.rank_ic)].join(' · '),
          ),
        ),
      );
  };
  o.show(
    form(
      L('因子比较与组合', 'Compare and combine'),
      controls,
      L('执行', 'Apply'),
      () => void submit().catch(o.error),
    ),
  );
}
function signalActions(o: ProjectOptions, r: Row, card: HTMLElement) {
  const signal_id = r.id;
  const actions = tag('div', 'pr-row');
  actions.append(btn(L('逐根查看', 'Inspect series'), () => void preview(o, r).catch(o.error)));
  if (o.canWrite) {
    actions.append(btn(L('比较与组合', 'Compare and combine'), () => void pairSeries(o, r).catch(o.error)));
    actions.append(
      btn(L('检验因子', 'Evaluate'), () => {
        const from = input('', 'date'),
          to = input('', 'date'),
          h = input('3', 'number', 1, 60);
        o.show(
          form(
            L('次根开盘至持有期收盘', 'Next open to horizon close'),
            [
              field('计分开始', 'From', from),
              field('结束日不含', 'Exclusive end', to),
              field('持有根数', 'Horizon', h),
            ],
            L('保存评估', 'Save evaluation'),
            () =>
              void o.save(
                'evaluate_factor',
                { signal_id, score_from: from.value, score_to: to.value, horizon: Number(h.value) },
                'signals',
              ),
          ),
        );
      }),
      btn(L('设为开仓条件', 'Create gate'), () => {
        const cmp = select([
            ['gte', '≥'],
            ['lte', '≤'],
          ]),
          value = input('0');
        o.show(
          form(
            L('冻结开仓条件', 'Freeze gate'),
            [field('比较', 'Compare', cmp), field('阈值', 'Threshold', value)],
            L('保存条件', 'Save gate'),
            () =>
              void o.save(
                'prepare_factor_gate',
                { signal_id, condition: cmp.value, threshold: Number(value.value) },
                'materials',
              ),
          ),
        );
      }),
    );
  }
  card.append(actions);
}
export function researchRecord(card: HTMLElement, record: ProjectRecord, o: ProjectOptions) {
  const r = record as Row;
  if (r.event_type === 'gate')
    card.append(
      tag(
        'p',
        '',
        [r.signal_id, r.condition === 'gte' ? '≥' : '≤', r.threshold, '·', r.count + '/' + r.known].join(' '),
      ),
    );
  if (r.section === 'signals') {
    card.append(
      tag(
        'strong',
        '',
        [r.name, operators().find(([k]) => k === r.operator)?.[1] ?? r.operator, r.symbol].join(' · '),
      ),
      tag('small', '', [L('有效 ', 'Valid ') + r.count, L('缺失 ', 'Missing ') + r.missing, r.id].join(' · ')),
    );
    signalActions(o, r, card);
  }
  if (r.section === 'evaluations') {
    const m = r.result as unknown as Stats;
    card.append(
      tag(
        'p',
        '',
        [
          r.score_from,
          r.score_to,
          'H' + r.horizon,
          'n=' + m.n,
          'IC ' + number(m.ic),
          'Rank IC ' + number(m.rank_ic),
          L('两端收益差 ', 'Spread ') + number(m.spread),
        ].join(' · '),
      ),
      tag(
        'small',
        '',
        r.signal_id +
          ' · ' +
          L('排除 ', 'Excluded ') +
          m.excluded +
          (m.overlapping_possible ? L(' · 持有期可能重叠', ' · Possible overlap') : ''),
      ),
    );
  }
  if (r.section === 'tasks' || r.section === 'task_updates')
    card.append(tag('small', '', [r.name, r.method, r.task_id ?? r.id].filter(Boolean).join(' · ')));
}
export function drawResearch(box: HTMLElement, o: ProjectOptions, section: string, historical: boolean) {
  const { p } = o;
  const actions = tag('div', 'pr-row');
  const tasks = section === 'tasks';
  const ready =
    p.assets?.some((a) => a.kind === 'snapshot') &&
    (tasks ? p.assets.some((a) => a.kind === 'draft') : p.factors.length);
  if (o.canWrite && ready)
    actions.append(
      btn(
        tasks ? L('新建研究任务', 'Plan task') : L('计算因子', 'Compute factor'),
        () => void (tasks ? planner(o) : calculator(o)).catch(o.error),
        true,
      ),
    );
  if (!ready)
    actions.append(
      tag(
        'p',
        'pr-empty',
        tasks
          ? L('先加入脚本修订和行情快照。', 'Add a draft and a snapshot first.')
          : L('先登记因子并加入行情快照。', 'Define a factor and add a snapshot first.'),
      ),
    );
  box.append(actions);
  if (!tasks) {
    const stats = tag('div', 'pr-feed');
    box.append(stats);
    void invokeResearch<ProjectPage>('get_research_project', {
      project_id: p.project_id,
      revision: p.revision,
      section: 'evaluations',
      limit: 5,
    })
      .then((data) => {
        if (!o.current()) return;
        for (const v of data.items) {
          const card = tag('article', 'pr-card');
          researchRecord(card, v, o);
          stats.append(card);
        }
      })
      .catch((e) => {
        if (o.current()) o.error(e);
      });
  }
  if (tasks) {
    // Keep one native slot available for navigation, refresh and cancellation.
    void (async () => {
      for (const r of p.items) {
        if (!o.current()) break;
        await taskCard(box, o, r, historical);
      }
    })();
  } else {
    for (const r of p.items) {
      const card = tag('article', 'pr-card');
      researchRecord(card, r, o);
      box.append(card);
    }
  }
  if (ready && !p.items.length)
    box.append(
      tag(
        'p',
        'pr-empty',
        tasks
          ? L('预检并保存计划后，可逐项启动和继续。', 'Validate and save a plan to start.')
          : L(
              '选择项目因子和输入，计算后可以检验或设置开仓条件。',
              'Select a factor and sample to evaluate or freeze a gate.',
            ),
      ),
    );
}
