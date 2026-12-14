import { invokeResearch, type ResearchMethod } from './research-client';
import { eventPlan, eventPreset } from './event-experiment';
import {
  term,
  tag,
  label as L,
  btn,
  form,
  select,
  field,
  textbox,
  type ProjectPage,
  type ProjectRecord,
  type StudySummary,
} from './project-view';

const pct = (v?: number | null) => (v == null ? '—' : v.toFixed(3) + '%');
const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);
const next = (d: string) => day(Date.parse(d) / 1000 + 86400);
type Detail = {
  event_id?: string;
  version?: number;
  title?: string;
  published_at?: string;
  available_at?: string;
  received_at?: string;
  decision?: string;
  earliest_fill?: string;
  source_id?: string;
  reason?: string;
  day?: string;
  refs?: string[];
  inside?: boolean | null;
  start?: string;
  last?: string;
  control_start?: string;
  control_last?: string;
  value?: number;
  control?: number;
  diff?: number;
  abs_diff?: number;
  url?: string;
};
type Snapshot = {
  snapshot_id: string;
  symbol?: string;
  period: string;
  created_at: string;
  coverage: { bars: number };
};
type EventCase = {
  run_id: string;
  parameter_set: string;
  cost_case: string;
  status: string;
  error?: string;
  result?: {
    performance: { strategy_return_percent: number; max_close_drawdown_percent: number };
    closed_trade_count: number;
    open_trade_count: number;
  };
};
type Experiment = {
  experiment_id: string;
  counts: Record<string, number>;
  items: EventCase[];
  stopped: boolean;
  event_sample?: { project_id: string; event_snapshot_id: string; event_hash: string };
};
type GateSignal = { time: number; direction: number; inside: boolean; allowed: boolean; exitOnly: boolean };
export interface ProjectOptions {
  p: ProjectPage;
  canWrite: boolean;
  current: () => boolean;
  show: (el: HTMLElement) => void;
  error: (e: unknown) => void;
  save: (method: ResearchMethod, args: Record<string, unknown>, section: string) => Promise<void>;
  open: (runId: string) => Promise<void>;
}
function table(head: string[], rows: (string | HTMLElement)[][]) {
  const box = tag('div', 'pr-table'),
    el = tag('table'),
    tr = el.createTHead().insertRow();
  for (const h of head) tr.append(tag('th', '', h));
  const body = el.createTBody();
  for (const row of rows) {
    const item = body.insertRow();
    for (const col of row) item.insertCell().append(col);
  }
  box.append(el);
  return box;
}
function stats(title: string, s?: StudySummary) {
  return tag(
    'p',
    '',
    title +
      '　' +
      (s
        ? L('配对 ', 'Pairs ') +
          s.n +
          L('　事件 ', '　Event ') +
          pct(s.event) +
          L('　对照 ', '　Control ') +
          pct(s.control) +
          L('　方向差 ', '　Return Δ ') +
          s.difference.toFixed(3) +
          ' pp' +
          L('　绝对变动差 ', '　Absolute Δ ') +
          s.absolute_difference.toFixed(3) +
          ' pp'
        : L('有效配对不足两组', 'Fewer than two matched events')),
  );
}
export function eventViews({ p, canWrite, current, show, error, save, open }: ProjectOptions) {
  const region = () =>
    select([
      ['mainland', L('中国内地 · 本地包', 'Mainland · offline')],
      ['global', L('全球 · 本地包', 'Global · offline')],
    ]);
  function guard(action: () => Promise<void>) {
    return () => {
      void action().catch((e) => {
        if (current()) error(e);
      });
    };
  }
  const detail = async (ref: string, series = 'records', offset = 0) =>
    invokeResearch<ProjectRecord & { items: Detail[]; total: number }>('get_project_event', {
      project_id: p.project_id,
      entry_id: ref,
      series,
      offset,
      limit: 50,
    });
  function importBatch() {
    const input = tag('input');
    input.type = 'file';
    input.accept = '.json';
    input.required = true;
    const area = region();
    show(
      form(
        L('导入结构化事件包', 'Import structured event batch'),
        [
          field('接入环境', 'Network', area),
          field('已核对的 JSON 文件', 'Verified JSON file', input),
          tag(
            'small',
            '',
            L(
              '最多 500 条。请先核对来源、完整性与留存许可。只读取结构化字段。',
              'Up to 500 releases. Verify provenance, coverage and storage rights.',
            ),
          ),
        ],
        L('导入批次', 'Import'),
        guard(async () => {
          const file = input.files?.[0];
          if (!file || file.size > 1000000) throw Error(L('文件不能超过 1 MB。', 'The file must be under 1 MB.'));
          const batch = JSON.parse(await file.text());
          if (current()) await save('import_event_batch', { region: area.value, batch }, 'materials');
        }),
      ),
    );
  }
  async function freeze(batch?: ProjectRecord) {
    const snapshots = await invokeResearch<{ snapshots: Snapshot[] }>('list_snapshots', { limit: 100 });
    if (!current()) return;
    const options = snapshots.snapshots.filter(
      (s) => s.period === '1D' && p.members.some((m) => m.symbol === s.symbol) && s.symbol?.endsWith('.US'),
    );
    const sample = select([
      ...(p.assets ?? [])
        .filter(
          (a) =>
            a.kind === 'snapshot' &&
            a.period === '1D' &&
            a.symbol?.endsWith('.US') &&
            p.members.some((m) => m.symbol === a.symbol) &&
            !options.some((s) => s.snapshot_id === a.id),
        )
        .map((a) => [a.id, L('项目 · ', 'Project · ') + a.symbol + ' · ' + a.id.slice(-8)]),
      ...options
        .sort(
          (a, b) =>
            Number(p.assets?.some((s) => s.id === b.snapshot_id) ?? false) -
            Number(p.assets?.some((s) => s.id === a.snapshot_id) ?? false),
        )
        .map((s) => [
          s.snapshot_id,
          [s.symbol, s.coverage.bars, s.created_at.slice(0, 10), s.snapshot_id.slice(-8)].join(' · '),
        ]),
    ]);
    const factor = select(p.factors.map((f) => [f.id, f.name + ' v' + f.revision + ' · ' + f.symbols.join(', ')]));
    const width = textbox('3');
    width.setAttribute('type', 'number');
    width.setAttribute('min', '1');
    width.setAttribute('max', '10');
    const method = select([
      ['published', L('按发布时间模拟', 'Published time simulation')],
      ['received', L('按接收与处理完成回放', 'As received')],
    ]);
    const area = region();
    if (batch?.region) {
      area.value = batch.region;
      area.disabled = true;
    }
    const calendar = select([
      ['fomc-2021-2025', '2021–2025 · 40'],
      ['fomc-2021-2026', '2021–2026-12-09 · 48'],
    ]);
    const ref = textbox(sample.value);
    sample.onchange = () => (ref.value = sample.value);
    ref.placeholder = 'snap_…';
    const controls = [
      tag(
        'small',
        '',
        L(
          '美股常规日线。当前核验日历为 2020-11-25 至 2026-12-31，整个快照必须连续。',
          'US daily sessions. Use a complete snapshot within 2020-11-25 through 2026-12-31.',
        ),
      ),
      field('接入环境', 'Network', area),
      ...(batch ? [] : [field('声明版本', 'Release vintage', calendar)]),
      field('已冻结日线 · 最近 100 份', 'Recent 100 snapshots', sample),
      field('行情快照 ID', 'Snapshot ID', ref),
      field('因子修订', 'Factor revision', factor),
      field('窗口收盘数', 'Window bars', width),
      field('信息时钟', 'Visibility', method),
    ];
    if (!p.factors.length)
      throw Error(L('请先在因子页登记适用标的和定义。', 'Define a factor with the applicable symbols first.'));
    show(
      form(
        batch?.kind ?? L('美联储决议 · 2021–2025 公开时间包', 'FOMC · 2021–2025 releases'),
        controls,
        L('冻结事件样本', 'Freeze event sample'),
        () => {
          const f = p.factors.find((x) => x.id === factor.value)!;
          void save(
            'prepare_event_sample',
            {
              factor: { id: f.id, revision: f.revision },
              batch_id: batch?.id ?? calendar.value,
              region: area.value,
              snapshot_id: ref.value.trim(),
              visibility: method.value,
              width: Number(width.value),
            },
            'materials',
          );
        },
      ),
    );
  }
  function study(record: ProjectRecord) {
    const from = textbox(record.first),
      to = textbox(record.last ? next(record.last) : '');
    from.setAttribute('type', 'date');
    to.setAttribute('type', 'date');
    show(
      form(
        L('事件收益与同星期对照', 'Matched weekday study'),
        [
          field('计分起日', 'Score from', from),
          field('结束日，不含', 'Exclusive end', to),
          tag(
            'small',
            '',
            L(
              '首个合格收盘的下一开盘到窗口末日收盘。另测顺延一个交易日。',
              'From next open to the last close. Includes a one-session delay check.',
            ),
          ),
        ],
        L('保存检验结果', 'Save study'),
        () =>
          void save(
            'run_event_study',
            {
              event_snapshot_id: record.id,
              score_from: from.value,
              score_to: to.value,
            },
            'studies',
          ),
      ),
    );
  }
  async function inspect(r: ProjectRecord, series = r.event_type === 'study' ? 'rows' : 'records', offset = 0) {
    const data = await detail(r.id, series, offset);
    if (!current()) return;
    const box = tag('div', 'pr-card'),
      nav = tag('div', 'pr-row');
    const jump = (s: string, start = 0) => guard(() => inspect(r, s, start));
    if (r.event_type === 'study') {
      nav.append(
        btn(L('主检验', 'Primary'), jump('rows')),
        btn(L('延后一天', 'One day later'), jump('delay')),
        btn(L('跳过项', 'Excluded'), jump('skipped')),
      );
    } else if (r.event_type === 'sample')
      nav.append(btn(L('来源', 'Sources'), jump('records')), btn(L('逐日窗口', 'Daily window'), jump('bars')));
    if (offset) nav.append(btn('←', jump(series, offset - 50)));
    if (offset + data.items.length < data.total) nav.append(btn('→', jump(series, offset + 50)));
    nav.append(
      tag(
        'small',
        '',
        term(series) +
          ' · ' +
          (data.total ? offset + 1 : 0) +
          '–' +
          (offset + data.items.length) +
          ' / ' +
          data.total,
      ),
    );
    box.append(nav);
    const event = (v: Detail) => {
      const cell = tag('span', '', v.event_id ?? '');
      if (
        v.url &&
        /^https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/monetary\d{8}a\.htm$/.test(v.url)
      ) {
        const link = tag('a', '', ' ↗');
        link.href = v.url;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        cell.append(link);
      }
      return cell;
    };
    if (series === 'bars')
      box.append(
        table(
          [L('交易日', 'Session'), L('窗口内', 'Inside'), L('事件', 'Events')],
          data.items.map((r) => [r.day!, r.inside === null ? '—' : r.inside ? '1' : '0', r.refs!.join(', ')]),
        ),
      );
    else if (series === 'records')
      box.append(
        table(
          [
            L('事件', 'Event'),
            L('版本与来源', 'Source'),
            L('发布 UTC', 'Published UTC'),
            L('可用 UTC', 'Available UTC'),
            L('决策日', 'Decision'),
            L('最早成交', 'Earliest fill'),
            L('状态', 'State'),
          ],
          data.items.map((r) => [
            event(r),
            'v' + r.version + ' · ' + r.source_id + (r.title ? ' · ' + r.title : ''),
            r.published_at!,
            r.available_at ?? '—',
            r.decision ?? '—',
            r.earliest_fill ?? '—',
            term(r.reason) || '—',
          ]),
        ),
      );
    else if (series === 'skipped')
      box.append(
        table(
          [L('事件', 'Event'), L('理由', 'Reason')],
          data.items.map((r) => [event(r), term(r.reason)]),
        ),
      );
    else
      box.append(
        table(
          [
            L('事件', 'Event'),
            L('开盘至收盘', 'Open to close'),
            L('对照', 'Control'),
            L('事件收益', 'Event return'),
            L('对照收益', 'Control return'),
            L('方向差 pp', 'Δ pp'),
            L('绝对差 pp', 'Absolute Δ pp'),
          ],
          data.items.map((r) => [
            event(r),
            r.start + ' / ' + r.last,
            r.control_start + ' / ' + r.control_last,
            pct(r.value),
            pct(r.control),
            r.diff!.toFixed(3),
            r.abs_diff!.toFixed(3),
          ]),
        ),
      );
    show(box);
  }

  async function plan(r: ProjectRecord) {
    const sample = await detail(r.event_snapshot_id!);
    if (!current()) return;
    const warmup = textbox('25');
    warmup.setAttribute('type', 'number');
    warmup.setAttribute('min', '0');
    const request_id = crypto.randomUUID();
    let draft: { draft_id: string; revision: number } | undefined;
    const el = form(
      L('超级趋势 · 18 组实验', 'Supertrend · 18 cases'),
      [
        tag('small', '', sample.symbol + ' · ' + r.score_from + ' — ' + r.score_to + ' · ATR 10 × 3'),
        tag(
          'small',
          '',
          L(
            '仅多、仅空、双向 × 关闭、仅窗口内、仅窗口外 × 0.1% 与 0.2% 佣金。初始 1 万美元，20% 权益仓位，零滑点。',
            'Long, short, both × off, inside, outside × 0.1% or 0.2% fees. USD 10,000, 20% equity, zero slippage.',
          ),
        ),
        field('预热日线数', 'Warmup bars', warmup),
      ],
      L('生成草稿并创建实验', 'Create draft and experiment'),
      guard(async () => {
        const submit = el.querySelector<HTMLButtonElement>('button[type=submit]')!;
        submit.disabled = true;
        try {
          draft ??= await invokeResearch<{ draft_id: string; revision: number }>('create_draft', {
            name: eventPreset.name,
            source: eventPreset.source,
          });
          if (!current() || !el.isConnected) return;
          const args = eventPlan({
            ...draft,
            request_id,
            project_id: p.project_id,
            event_snapshot_id: sample.id,
            event_hash: sample.event_hash!,
            snapshot_id: sample.snapshot_id!,
            score_from: r.score_from!,
            score_to: r.score_to!,
            warmup_bars: Number(warmup.value),
          });
          const exp = await invokeResearch<Experiment>('create_experiment', args);
          const notice =
            L('实验已创建。如引用失败，可按此 ID 补关联 ', 'Created. Link manually if needed ') +
            exp.experiment_id;
          el.append(tag('small', '', notice));
          if (current() && el.isConnected)
            await save(
              'link_project_evidence',
              { target: { kind: 'experiment', id: exp.experiment_id }, role: 'candidate', factor: r.factor },
              'links',
            );
        } finally {
          submit.disabled = false;
        }
      }),
    );
    show(el);
  }
  async function signals(item: EventCase, exp: Experiment) {
    const ref = exp.event_sample!;
    const inputs = await invokeResearch<{ event_signals: GateSignal[] }>('get_run_inputs', {
      run_id: item.run_id,
    });
    if (!current()) return;
    const sample = await detail(ref.event_snapshot_id);
    const events: Detail[] = [...sample.items];
    while (events.length < sample.total)
      events.push(...(await detail(ref.event_snapshot_id, 'records', events.length)).items);
    if (!current()) return;
    const box = tag('div', 'pr-card');
    const history = await invokeResearch<{
      dataset: { candles: { time: number }[] };
      result: {
        strategy: {
          closedTrades: { entryTime: number }[];
          openTrades: { entryTime: number }[];
        };
      };
    }>('get_stored_run', { run_id: item.run_id });
    if (!current()) return;
    const trades = [...history.result.strategy.closedTrades, ...history.result.strategy.openTrades];
    const dates = history.dataset.candles.map((c) => day(c.time));
    box.append(
      tag('strong', '', item.parameter_set + ' · ' + item.cost_case),
      tag(
        'small',
        '',
        L(
          '仅显示产生实际开仓委托意图的收盘。允许委托与实际成交分列。',
          'Entry attempts at close. Permission and fill are separate.',
        ),
      ),
      table(
        [
          L('信号日', 'Decision'),
          L('方向', 'Side'),
          L('窗口事件', 'Events'),
          L('处理', 'Decision'),
          L('实际开仓', 'Actual entry'),
        ],
        inputs.event_signals.map((s) => {
          const i = dates.indexOf(day(s.time)),
            next = dates[i + 1];
          const affected = events.filter(
            (r) =>
              r.reason === 'eligible' &&
              r.decision &&
              dates.indexOf(r.decision) >= 0 &&
              i >= dates.indexOf(r.decision) &&
              i - dates.indexOf(r.decision) < sample.width!,
          );
          return [
            day(s.time),
            s.direction > 0 ? L('多', 'Long') : L('空', 'Short'),
            affected.map((r) => r.event_id).join(', ') ||
              (s.inside ? L('跨样本窗口', 'Window overlaps start') : '—'),
            s.allowed ? L('允许', 'Allowed') : s.exitOnly ? L('仅平仓', 'Exit only') : L('过滤', 'Filtered'),
            s.allowed && trades.some((t) => day(t.entryTime) === next) ? next : '—',
          ];
        }),
      ),
      btn(
        L('返回实验', 'Back to experiment'),
        guard(() => experiment(exp.experiment_id)),
      ),
    );
    show(box);
  }
  async function experiment(experiment_id: string) {
    const ref = { experiment_id };
    let exp = await invokeResearch<Experiment>('get_experiment', ref);
    if (!current()) return;
    const box = tag('div', 'pr-card'),
      actions = tag('div', 'pr-row'),
      status = tag('small'),
      body = tag('div');
    box.append(actions, status, body);
    let working = false,
      stop = false;
    async function advance(all: boolean) {
      if (working) return;
      working = true;
      stop = false;
      try {
        do {
          exp = await invokeResearch<Experiment>('advance_experiment', ref);
          if (!current() || !box.isConnected) return;
          paint();
        } while (
          all &&
          !stop &&
          !exp.stopped &&
          !exp.counts.running &&
          (exp.counts.queued || exp.counts.interrupted)
        );
      } finally {
        working = false;
        if (current() && box.isConnected) paint();
      }
    }
    function paint() {
      actions.replaceChildren();
      if (canWrite && working)
        actions.append(
          btn(L('本组后暂停', 'Pause after case'), () => {
            stop = true;
          }),
        );
      else if (canWrite) {
        if (!exp.stopped && (exp.counts.queued || exp.counts.interrupted)) {
          actions.append(
            btn(
              L('计算剩余项', 'Run remaining'),
              guard(() => advance(true)),
              true,
            ),
            btn(
              L('计算下一项', 'Next case'),
              guard(() => advance(false)),
            ),
          );
        }
        if (exp.stopped)
          actions.append(
            btn(
              L('恢复实验', 'Resume'),
              guard(async () => {
                exp = await invokeResearch('set_experiment_stopped', { ...ref, stopped: false });
                paint();
              }),
            ),
          );
        if (exp.counts.failed)
          actions.append(
            btn(
              L('重置失败项', 'Reset failures'),
              guard(async () => {
                exp = await invokeResearch('retry_experiment_failures', ref);
                paint();
              }),
            ),
          );
      }
      status.title = experiment_id;
      status.textContent =
        L('实验 ', 'Experiment ') +
        experiment_id.slice(-8) +
        ' · ' +
        exp.counts.succeeded +
        '/' +
        exp.items.length;
      body.replaceChildren(
        table(
          [
            L('参数', 'Parameters'),
            L('成本', 'Cost'),
            L('净收益', 'Return'),
            L('收盘回撤', 'Drawdown'),
            L('平仓 / 未平', 'Closed / open'),
            L('状态', 'Status'),
            L('复查', 'Review'),
          ],
          exp.items.map((item) => {
            const links = tag('div', 'pr-row'),
              r = item.result;
            if (r && !working) {
              links.append(
                btn(
                  L('报告', 'Report'),
                  guard(() => open(item.run_id)),
                ),
              );
              if (exp.event_sample?.project_id === p.project_id)
                links.append(
                  btn(
                    L('信号', 'Signals'),
                    guard(() => signals(item, exp)),
                  ),
                );
              if (canWrite)
                links.append(
                  btn(
                    L('引用', 'Link'),
                    () =>
                      void save(
                        'link_project_evidence',
                        {
                          target: { kind: 'run', id: item.run_id },
                          role: 'candidate',
                        },
                        'links',
                      ),
                  ),
                );
            }
            return [
              item.parameter_set,
              item.cost_case,
              pct(r?.performance.strategy_return_percent),
              pct(r?.performance.max_close_drawdown_percent),
              r ? r.closed_trade_count + ' / ' + r.open_trade_count : '—',
              item.error ?? term(item.status),
              links,
            ];
          }),
        ),
      );
    }
    paint();
    show(box);
  }
  function render(card: HTMLElement, r: ProjectRecord) {
    if (r.target?.kind === 'experiment' && r.available)
      card.append(
        btn(
          L('打开实验', 'Open experiment'),
          guard(() => experiment(r.target!.id)),
        ),
      );
    if (!r.event_type || r.event_type === 'gate') return;
    const row = tag('div', 'pr-row');
    row.append(
      btn(
        L('逐条查看', 'Details'),
        guard(() => inspect(r)),
      ),
    );
    if (r.event_type === 'study') {
      card.append(
        tag('strong', '', [r.score_from, r.score_to, L('结束日不含', 'End excluded')].join(' · ')),
        stats(L('主检验', 'Primary'), r.result),
        stats(L('延后一天', 'Delayed'), r.delayed),
        tag('small', '', L('剔除 ', 'Excluded ') + r.skipped + L(' 项 · 仅作描述性比较', ' · Descriptive only')),
      );
      row.append(
        btn(
          L('查看事件样本', 'View event sample'),
          guard(async () => {
            const s = await detail(r.event_snapshot_id!);
            if (current()) await inspect(s);
          }),
        ),
      );
      if (canWrite)
        row.append(
          btn(
            L('超级趋势对照', 'Supertrend experiment'),
            guard(() => plan(r)),
            true,
          ),
        );
    } else {
      card.append(
        tag('strong', '', [r.source, r.kind, term(r.region), r.count + L(' 条', ' records')].join(' · ')),
      );
      if (r.event_type === 'sample') {
        card.append(
          tag(
            'p',
            '',
            [
              r.visibility === 'received'
                ? L('接收回放', 'As received')
                : L('发布时间模拟', 'Published time simulation'),
              r.width + L(' 个收盘', ' closes'),
              r.first,
              r.last,
            ].join(' · '),
          ),
          tag('small', '', r.snapshot_id),
        );
        if (canWrite) row.append(btn(L('检验价格反应', 'Study price response'), () => study(r), true));
      } else if (canWrite)
        row.append(
          btn(
            L('冻结此批次', 'Freeze batch'),
            guard(() => freeze(r)),
          ),
        );
    }
    card.append(tag('small', '', r.event_hash), row);
  }
  function tools(actions: HTMLElement) {
    if (!canWrite) return;
    actions.append(
      btn(
        L('冻结议息事件', 'Freeze FOMC sample'),
        guard(() => freeze()),
        true,
      ),
      btn(L('导入事件包', 'Import event batch'), importBatch),
    );
  }
  return { render, tools };
}
