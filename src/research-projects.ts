import './research-projects.css';
import { registerProjects } from './project-bridge';
import { drawResearch, researchRecord } from './project-lab';
import { sourcePanel, type SourceReader } from './project-feed';
import { eventViews, type ProjectOptions } from './project-events';
import { assetViews } from './project-assets';
import { onLocaleChange } from './i18n';
import { hasWorkbenchHost } from './workbench-host';
import { invokeResearch, type ResearchMethod } from './research-client';
import {
  term,
  btn,
  field,
  form,
  label as L,
  renderTime,
  select,
  symbolList,
  tag,
  textbox,
  type Factor,
  type Member,
  type Project,
  type ProjectPage,
  type ProjectRecord,
  type ProjectSelection,
} from './project-view';

const tabs = () => [
  ['activity', L('项目概览', 'Overview')],
  ['scripts', L('回测脚本', 'Scripts')],
  ['datasets', L('项目数据', 'Data')],
  ['materials', L('消息与证据', 'Sources')],
  ['factors', L('因子', 'Factors')],
  ['signals', L('因子计算', 'Factor series')],
  ['tasks', L('研究任务', 'Tasks')],
  ['studies', L('事件检验', 'Studies')],
  ['links', L('实验与引用', 'Experiments')],
  ['notes', L('研究记录', 'Notes')],
];
function message(e: unknown) {
  const raw = e instanceof Error ? e.message : String(e);
  const errors: Record<string, string> = {
    '不支持的桌面研究操作。': L(
      '当前服务不支持此项目操作。请更新工作台后重启本机服务。',
      'Update the workbench and restart the local service to use research projects.',
    ),
    project_limit: L(
      '项目最多包含 100 个因子和 200 个脚本版本或快照。',
      'Project limit is 100 factors and 200 pinned scripts or snapshots.',
    ),
    invalid_factor_request: L(
      '请核对回看根数、持有期、日期和非零权重。',
      'Check windows, dates and non-zero weights.',
    ),
    invalid_factor_series: L(
      '因子序列不可用，请核对来源版本。',
      'Factor series unavailable. Check the input version.',
    ),
    missing_point_in_time_score: L(
      '情绪计算需要带有逐事件评分的接收回放样本。',
      'Select an as-received batch with a score on each event.',
    ),
    asset_not_in_project: L('请先把匹配的脚本版本或快照加入项目。', 'Pin the matching draft or snapshot first.'),
    asset_hash_mismatch: L('脚本或行情摘要已变，请核对原始版本。', 'Check the original script or snapshot hash.'),
    insufficient_factor_sample: L(
      '有效样本不足，请核查数据字段、预热和计分区间。',
      'Insufficient sample. Check fields, warmup and scoring dates.',
    ),
    task_terminal: L('任务已结束，请刷新查看。', 'Task already closed. Refresh to inspect it.'),
    task_state_conflict: L('任务状态已改变，请刷新后继续。', 'Task status changed. Refresh before continuing.'),
    task_busy: L('当前组合尚在计算，请稍后刷新。', 'A case is still running. Refresh later.'),
    task_limit: L('任务最多 96 项，计划不能超过 256 KB。', 'Limit the plan to 96 cases and 256 KB.'),
    invalid_project_scope: L('因子标的必须属于项目，代码不能重复。', 'Symbols must be unique project members.'),
    invalid_project_input: L(
      '请检查输入。标的需带市场后缀，例如 SPY.US。',
      'Check the fields. Include a market suffix such as SPY.US.',
    ),
    factor_scope_conflict: L('请先调整使用这些标的的因子。', 'Update affected factors first.'),
    revision_conflict: L('项目已更新，请刷新核对后再保存。', 'The project changed. Refresh before saving.'),
    missing_run_evidence: L(
      '请关联实际运行或有效检验后再判定。',
      'Link a run or valid study before reaching a verdict.',
    ),
    duplicate_material: L('该版本已收录。', 'This version was already collected.'),
    reference_unavailable: L('当前工作区找不到该版本。', 'Reference unavailable in this workspace.'),
    invalid_event_request: L('请检查事件字段、日期和窗口长度。', 'Check event fields, dates and window length.'),
    invalid_factor_scope: L('请选择适用于该标的的因子修订。', 'Select a factor revision covering this symbol.'),
    no_eligible_events: L('事件与行情范围未相交，或缺少窗口覆盖。', 'No eligible events within coverage.'),
    invalid_event_snapshot: L('事件档案缺失或摘要异常，请核对原始输入。', 'Missing or damaged event snapshot.'),
    unknown_event_coverage: L(
      '计分区间含未知窗口。请先核对来源覆盖期。',
      'Unknown window in scoring period. Check coverage.',
    ),
    archived: L('项目已归档，请先恢复。', 'Restore the archived project first.'),
  };
  return errors[raw] ?? raw;
}
const date = (p: Project) => renderTime(p.updated_at);
const symbols = (p: Project) => p.members.map((m) => m.symbol).join(' · ');
const factorRef = (f: Factor) => ({ id: f.id, revision: f.revision });
const writable = (p: Project) => p.status === 'active';
type List = { items: Project[]; total: number; agent_create: boolean };
type TabState = {
  section: string;
  offset: number;
  factor_id?: string;
  symbol?: string;
  material_status?: string;
  revision?: number;
};
export function connectResearchProjects(openRun: (id: string) => Promise<void>, readNews?: SourceReader) {
  if (!hasWorkbenchHost) return;
  const launcher = document.getElementById('open-research-projects') as HTMLButtonElement;
  const dialog = tag('dialog', 'pr-dialog');
  dialog.id = 'research-projects';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'pr-heading');
  const title = tag('h2');
  title.id = 'pr-heading';
  const header = tag('header', 'pr-row'),
    layout = tag('div', 'pr-layout'),
    side = tag('aside'),
    content = tag('section', 'pr-body');
  const status = tag('p', 'pr-status');
  status.role = 'status';
  const close = btn('', () => dialog.close());
  header.append(title, close);
  layout.append(side, content);
  dialog.append(header, layout, status);
  document.body.append(dialog);
  let id = '',
    epoch = 0,
    listOffset = 0,
    editing = false,
    locked = false;
  let query = '',
    selection: ProjectSelection | undefined;
  let shown: ProjectPage | undefined;
  const states = new Map<string, TabState>();
  const view = (): TabState => states.get(id) ?? { section: 'activity', offset: 0 };
  const alive = (token: number) => dialog.open && epoch === token;
  function navigate(section: string, rest: Partial<TabState> = {}) {
    states.set(id, { section, offset: 0, ...rest });
    editing = false;
    void refresh();
  }
  function error(e: unknown) {
    content.inert = false;
    status.textContent = message(e);
  }
  let lastWrite: { key: string; request_id: string } | undefined;
  async function mutate(method: ResearchMethod, args: Record<string, unknown>, p?: Project, section?: string) {
    if (locked || (p && p.project_id !== id)) return;
    const token = epoch;
    locked = true;
    layout.inert = true;
    header.inert = true;
    status.textContent = L('正在保存…', 'Saving…');
    try {
      const key = JSON.stringify([method, p?.project_id, p?.revision, args]);
      if (lastWrite?.key !== key) lastWrite = { key, request_id: crypto.randomUUID() };
      const input =
        method === 'set_project_permission'
          ? args
          : {
              request_id: lastWrite.request_id,
              ...(p ? { project_id: p.project_id, expected_revision: p.revision } : {}),
              ...args,
            };
      const result = await invokeResearch<{ project_id?: string }>(method, input);
      lastWrite = undefined;
      if (!alive(token)) return;
      if (method === 'create_research_project') {
        id = result.project_id!;
        listOffset = 0;
        query = '';
      }
      if (method === 'collect_project_article' || method === 'link_project_evidence') selection = undefined;
      editing = false;
      if (section) states.set(id, { section, offset: 0 });
      await refresh(L('已保存', 'Saved'));
    } catch (e) {
      if (alive(token)) error(e);
    } finally {
      locked = false;
      layout.inert = false;
      header.inert = false;
    }
  }
  function pageControls(offset: number, total: number, limit: number, change: (next: number) => void) {
    const nav = tag('div', 'pr-row');
    if (total > limit) {
      const prev = btn(L('上一页', 'Previous'), () => change(Math.max(0, offset - limit)));
      const next = btn(L('下一页', 'Next'), () => change(offset + limit));
      prev.disabled = offset === 0;
      next.disabled = offset + limit >= total;
      nav.append(prev, tag('small', '', `${offset + 1}–${Math.min(total, offset + limit)} / ${total}`), next);
    }
    return nav;
  }
  function scopeForm(p?: Project) {
    const name = textbox(p?.name),
      question = textbox(p?.question, true);
    const role = (r: string) =>
      textbox(
        p?.members
          .filter((m) => m.role === r)
          .map((m) => m.symbol)
          .join(', '),
        false,
        false,
      );
    const asset = role('asset'),
      benchmark = role('benchmark'),
      signal = role('signal');
    asset.placeholder = 'SPY.US, QQQ.US';
    const group = (el: typeof asset, role: Member['role']) =>
      symbolList(el.value).map((symbol) => ({ role, symbol }));
    return form(
      p ? L('编辑范围', 'Edit scope') : L('新建项目', 'New project'),
      [
        field('项目名称', 'Project name', name),
        field('研究问题', 'Question', question),
        field('研究标的', 'Assets', asset),
        field('对照标的', 'Benchmarks', benchmark),
        field('信号标的', 'Signal sources', signal),
      ],
      L('保存项目', 'Save project'),
      () => {
        const scope = {
          name: name.value,
          question: question.value,
          members: [...group(asset, 'asset'), ...group(benchmark, 'benchmark'), ...group(signal, 'signal')],
        };
        void mutate(
          p ? 'revise_research_project' : 'create_research_project',
          p ? { change: scope } : scope,
          p,
          'activity',
        );
      },
    );
  }
  function factorForm(p: ProjectPage, f?: Factor) {
    const name = textbox(f?.name),
      definition = textbox(f?.definition, true);
    const applicable = textbox(
      (f?.symbols ?? p.members.filter((m) => m.role === 'asset').map((m) => m.symbol)).join(', '),
      false,
      false,
    );
    const requirements = textbox(f?.requirements, false, false),
      reject = textbox(f?.invalidation, false, false);
    return form(
      f ? L('修订因子', 'Revise factor') : L('登记因子', 'Define factor'),
      [
        field('名称', 'Name', name),
        field('定义', 'Definition', definition),
        field('适用标的', 'Applicable symbols', applicable),
        field('数据要求', 'Data requirements', requirements),
        field('否决条件', 'Invalidation', reject),
      ],
      L('保存因子修订', 'Save revision'),
      () =>
        void mutate(
          'revise_research_project',
          {
            change: {
              factor: {
                ...(f && { id: f.id }),
                name: name.value,
                definition: definition.value,
                symbols: symbolList(applicable.value),
                ...(requirements.value && { requirements: requirements.value }),
                ...(reject.value && { invalidation: reject.value }),
              },
            },
          },
          p,
          'factors',
        ),
    );
  }
  function chooseFactor(p: ProjectPage) {
    const el = select([
      ['', L('整个项目', 'Whole project')],
      ...p.factors.map((f) => [f.id, f.name + ' · v' + f.revision]),
    ]);
    return {
      field: field('关联因子', 'Factor', el),
      selected: () => {
        const f = p.factors.find((f) => f.id === el.value);
        return f ? { factor: factorRef(f) } : {};
      },
    };
  }
  function noteForm(p: ProjectPage, item?: ProjectRecord) {
    const body = textbox('', true),
      limitations = textbox(),
      next = textbox();
    const previous = item?.section === 'notes';
    const evidence = textbox((previous ? item?.evidence?.join(', ') : item?.id) ?? '', false, false);
    const f = chooseFactor(p);
    const verdict = select([
      ['hypothesis', L('假设', 'Hypothesis')],
      ['insufficient', L('证据不足', 'Insufficient')],
      ['inconclusive', L('待复核', 'Inconclusive')],
      ['rejected', L('否决', 'Rejected')],
      ['supported', L('支持', 'Supported')],
    ]);
    return form(
      L('追加研究记录', 'Append note'),
      [
        f.field,
        field('判定', 'Verdict', verdict),
        field('内容', 'Note', body),
        field('证据记录 ID，逗号分隔', 'Evidence IDs, comma separated', evidence),
        field('局限', 'Limitations', limitations),
        field('下一步', 'Next step', next),
      ],
      L('保存记录', 'Save note'),
      () =>
        void mutate(
          'append_project_note',
          {
            ...f.selected(),
            body: body.value,
            verdict: verdict.value,
            limitations: limitations.value,
            next_step: next.value,
            evidence: evidence.value.split(/[,，\s]+/).filter(Boolean),
            ...(previous && { previous_id: item!.id }),
          },
          p,
          'notes',
        ),
    );
  }
  function attachForm(p: ProjectPage, selected?: ProjectSelection) {
    const f = chooseFactor(p);
    if (selected && 'article' in selected) {
      const reason = textbox('', false, false);
      return form(
        L('收录出处', 'Collect source'),
        [
          tag('strong', '', selected.article.headline),
          tag(
            'small',
            '',
            L(
              '仅保存出处、时间及摘要指纹，不改变回测输入。',
              'Stores provenance, time and digest only. Backtest inputs are unchanged.',
            ),
          ),
          f.field,
          field('收录理由', 'Reason', reason),
        ],
        L('保存为参考', 'Save reference'),
        () =>
          void mutate(
            'collect_project_article',
            { ...selected.article, ...f.selected(), ...(reason.value && { reason: reason.value }) },
            p,
            'materials',
          ),
      );
    }
    const kind = select(
      [
        ['run', L('运行', 'Run')],
        ['experiment', L('实验', 'Experiment')],
        ['snapshot', L('行情快照', 'Snapshot')],
        ['draft', L('草稿', 'Draft')],
        ['material', L('材料', 'Material')],
      ],
      selected?.target.kind,
    );
    const target = textbox(selected?.target.id);
    const revision = textbox('1');
    revision.setAttribute('type', 'number');
    const rev = field('草稿修订', 'Draft revision', revision);
    rev.hidden = kind.value !== 'draft';
    kind.onchange = () => (rev.hidden = kind.value !== 'draft');
    const role = select([
      ['reference', L('参考', 'Reference')],
      ['baseline', L('基线', 'Baseline')],
      ['candidate', L('候选', 'Candidate')],
      ['control', L('对照', 'Control')],
      ['counterexample', L('反例', 'Counterexample')],
    ]);
    return form(
      selected?.name ?? L('引用已有档案', 'Link existing evidence'),
      [
        f.field,
        field('类型', 'Type', kind),
        field('对象 ID', 'Object ID', target),
        rev,
        field('用途', 'Role', role),
      ],
      L('保存引用', 'Link'),
      () =>
        void mutate(
          'link_project_evidence',
          {
            target: {
              kind: kind.value,
              id: target.value.trim(),
              ...(kind.value === 'draft' && { revision: Number(revision.value) }),
            },
            role: role.value,
            ...f.selected(),
          },
          p,
          'links',
        ),
    );
  }
  function editor(el: HTMLElement) {
    content.querySelector('.pr-editor')?.remove();
    el.classList.add('pr-editor');
    el.append(btn(L('取消', 'Cancel'), () => el.remove()));
    content.prepend(el);
    content.scrollTop = 0;
    el.querySelector<HTMLElement>('input,textarea,select')?.focus();
  }
  function projectOptions(p: ProjectPage, canWrite: boolean): ProjectOptions {
    const token = epoch;
    return {
      p,
      canWrite,
      current: () => alive(token) && p.project_id === id,
      show: editor,
      error,
      save: (method, args, section) => mutate(method, args, p, section),
      open: async (runId) => {
        await openRun(runId);
        if (alive(token)) dialog.close();
      },
    };
  }
  function record(p: ProjectPage, r: ProjectRecord, canWrite: boolean) {
    const card = tag('article', 'pr-card');
    const head = tag('div', 'pr-row');
    const version = r.factor ? p.factors.find((f) => f.id === r.factor!.id) : undefined;
    const factor = r.factor ? (r.factor.name ?? version?.name ?? r.factor.id) + ' · v' + r.factor.revision : '';
    const labels: Record<string, string> = {
      tasks: L('研究任务', 'Task'),
      task_updates: L('任务进度', 'Task action'),
      signals: L('因子序列', 'Series'),
      evaluations: L('因子评估', 'Evaluation'),
      links: L('研究引用', 'Reference'),
      scope: L('项目范围', 'Scope'),
      notes: L('研究记录', 'Note'),
      materials: L('消息出处 · 仅参考', 'Source · Reference only'),
      factors: L('因子修订', 'Factor revision'),
    };
    const title = [
      r.event_type
        ? {
            gate: L('因子开仓条件', 'Factor gate'),
            sample: L('冻结事件样本', 'Frozen events'),
            batch: L('导入批次', 'Imported batch'),
            study: L('事件检验', 'Event study'),
          }[r.event_type]
        : (labels[r.section] ?? r.section),
      factor,
      r.symbol,
    ]
      .filter(Boolean)
      .join(' · ');
    head.append(
      tag('strong', '', title),
      tag('small', '', renderTime(r.created_at) + ' · ' + term(r.actor) + ' · v' + r.revision),
    );
    card.append(head);
    if (r.target) {
      card.append(
        tag(
          'p',
          '',
          [term(r.role), r.label, term(r.target.kind), r.target.id, r.target.revision].filter(Boolean).join(' · '),
        ),
      );
      if (r.available === false) card.append(tag('strong', '', L('原档案缺失或不可用', 'Original unavailable')));
      else if (r.target.kind === 'run') {
        card.append(
          btn(L('打开原报告', 'Open original report'), async () => {
            const token = ++epoch;
            try {
              await openRun(r.target!.id);
              if (alive(token)) dialog.close();
            } catch (e) {
              if (alive(token)) error(e);
            }
          }),
        );
      } else if (r.counts)
        card.append(
          tag(
            'p',
            '',
            Object.entries(r.counts)
              .map(([k, n]) => term(k) + ' ' + n)
              .join(' · '),
          ),
        );
    }
    researchRecord(card, r, projectOptions(p, canWrite));
    eventViews(projectOptions(p, canWrite)).render(card, r);
    if (r.removed_asset)
      card.append(tag('p', '', L('已移出清单 · ', 'Removed · ') + (r.removed_asset.name ?? r.removed_asset.id)));
    if (r.section === 'materials' && !r.event_type) {
      card.append(
        tag('p', '', ['Longbridge', term(r.kind), r.article_id, 'v' + r.version].join(' · ')),
        tag(
          'p',
          '',
          L('发布 ', 'Published ') +
            renderTime(r.published_at!) +
            ' · ' +
            L('采集 ', 'Fetched ') +
            renderTime(r.fetched_at!),
        ),
        tag(
          'small',
          '',
          L('未保留受限正文和标题 · 指纹 ', 'Restricted title and text omitted · Digest ') + r.content_hash,
        ),
      );
      if (r.reason) card.append(tag('p', '', r.reason));
    }
    if (r.section === 'factors') {
      const f = r.factor!;
      card.append(
        tag('p', '', f.definition),
        tag('small', '', [f.symbols?.join(', '), f.requirements, f.invalidation].filter(Boolean).join(' · ')),
      );
      if (canWrite && version && f.revision === version.revision)
        card.append(btn(L('修订', 'Revise'), () => editor(factorForm(p, version))));
    }
    if (r.body) {
      card.append(
        tag('p', '', term(r.verdict) + ' · ' + r.body),
        tag('p', '', L('限制　', 'Limits · ') + r.limitations),
        tag('p', '', L('下一步　', 'Next · ') + r.next_step),
      );
      const refs = tag('div', 'pr-row');
      for (const ref of r.evidence ?? []) {
        const item = p.items.find((i) => i.id === ref);
        const name =
          item?.event_type === 'study'
            ? L('检验 ', 'Study ') + item.score_from?.slice(0, 4)
            : (item?.label ?? ref.slice(-8));
        const link = btn(L('查看证据 ', 'Evidence ') + name, () => void showEntry(p, ref));
        link.title = ref;
        refs.append(link);
      }
      if (refs.childElementCount) card.append(refs);
    }
    if (r.previous_id)
      card.append(btn(L('查看前版', 'Previous version'), () => void showEntry(p, r.previous_id!)));
    const footer = tag('div', 'pr-row');
    footer.append(tag('small', '', r.id));
    if (canWrite && r.section !== 'scope')
      footer.append(
        btn(r.body ? L('追记', 'Revise note') : L('引用到记录', 'Cite in note'), () => editor(noteForm(p, r))),
      );
    footer.append(btn(L('当时范围', 'Scope at the time'), () => navigate('activity', { revision: r.revision })));
    card.append(footer);
    return card;
  }
  async function showEntry(p: ProjectPage, entry_id: string) {
    const token = epoch;
    try {
      const result = await invokeResearch<ProjectPage>('get_research_project', {
        project_id: p.project_id,
        revision: p.revision,
        entry_id,
      });
      if (!alive(token)) return;
      if (!result.items.length) throw new Error('reference_unavailable');
      editor(record(p, result.items[0], false));
    } catch (e) {
      if (alive(token)) error(e);
    }
  }
  function draw(p: ProjectPage, state: TabState) {
    const canWrite = writable(p) && !state.revision;
    const title = tag('div', 'pr-row');
    title.append(tag('h2', '', p.name), tag('small', '', p.project_id + ' · v' + p.revision));
    content.append(
      title,
      tag('p', '', p.question),
      tag('small', '', p.members.map((m) => m.symbol + ' (' + term(m.role) + ')').join('  ·  ')),
    );
    if (state.revision) {
      content.append(
        btn(L('历史修订 · 返回最新', 'Historical revision · Back to latest'), () => navigate('activity'), true),
      );
    }
    const bar = tag('div', 'pr-row pr-tabs');
    for (const [section, name] of tabs()) {
      const tab = btn(name, () => navigate(section, { revision: state.revision }));
      tab.setAttribute('aria-pressed', String(state.section === section));
      bar.append(tab);
    }
    content.append(bar);
    if (selection && canWrite) content.append(attachForm(p, selection));
    else if (selection) content.append(tag('p', '', L('请选择可写的项目。', 'Select a writable project.')));
    const inventory = assetViews(projectOptions(p, canWrite), (key) =>
      navigate(key, { revision: state.revision }),
    );
    if (['scripts', 'datasets', 'activity'].includes(state.section)) inventory.draw(content, state.section);
    if (state.section === 'scripts' || state.section === 'datasets') return;
    if (['signals', 'tasks'].includes(state.section)) {
      drawResearch(content, projectOptions(p, canWrite), state.section, Boolean(state.revision));
      content.append(
        pageControls(state.offset, p.total, 15, (offset) => navigate(state.section, { ...state, offset })),
      );
      return;
    }
    if (state.section === 'materials' && !state.revision)
      sourcePanel(content, projectOptions(p, canWrite), readNews, () => void refresh());
    const actions = tag('div', 'pr-row');
    if (state.section === 'activity' && !state.revision) {
      if (canWrite) {
        actions.append(
          btn(L('编辑范围', 'Edit scope'), () => editor(scopeForm(p))),
          btn(
            p.agent_write
              ? L('撤销 Agent 写入', 'Revoke agent writes')
              : L('允许 Agent 写入本项目', 'Allow agent writes here'),
            () => void mutate('set_project_permission', { project_id: id, allowed: !p.agent_write }, p),
          ),
        );
      }
      actions.append(
        btn(
          canWrite ? L('归档项目', 'Archive project') : L('恢复项目', 'Restore project'),
          () => void mutate('set_project_archived', { archived: canWrite }, p),
        ),
      );
    }
    if (canWrite) {
      if (state.section === 'factors')
        actions.append(btn(L('添加因子', 'Add factor'), () => editor(factorForm(p)), true));
      if (state.section === 'notes')
        actions.append(btn(L('写研究记录', 'Write note'), () => editor(noteForm(p)), true));
      if (state.section === 'links' && !selection)
        actions.append(btn(L('引用档案', 'Link archive'), () => editor(attachForm(p)), true));
    }
    if (state.section === 'materials') {
      eventViews(projectOptions(p, canWrite)).tools(actions);
      const usage = select(
        [
          ['', L('全部用途', 'All uses')],
          ['reference', L('仅参考', 'Reference only')],
          ['input', L('冻结输入', 'Frozen input')],
        ],
        state.material_status,
      );
      usage.setAttribute('aria-label', L('材料用途', 'Source usage'));
      usage.onchange = () =>
        navigate(state.section, { ...state, offset: 0, material_status: usage.value || undefined });
      actions.append(usage);
    }
    if (state.section !== 'activity') {
      const f = select(
        [['', L('全部因子', 'All factors')], ...p.factors.map((f) => [f.id, f.name])],
        state.factor_id,
      );
      f.onchange = () => navigate(state.section, { ...state, offset: 0, factor_id: f.value || undefined });
      actions.append(f);
      if (!['notes', 'studies'].includes(state.section)) {
        const s = select(
          [['', L('全部标的', 'All symbols')], ...p.members.map((m) => [m.symbol, m.symbol])],
          state.symbol,
        );
        s.onchange = () => navigate(state.section, { ...state, offset: 0, symbol: s.value || undefined });
        actions.append(s);
      }
    }
    content.append(actions);
    if (!p.items.length && state.section === 'studies')
      content.append(
        tag(
          'small',
          '',
          L(
            '先在“消息与证据”冻结事件样本，再选择检验价格反应。',
            'Freeze an event sample under Sources and study its price response.',
          ),
        ),
      );
    if (!p.items.length) {
      const empty =
        state.section === 'materials'
          ? L(
              '在标的资讯的新闻或公告旁点“加入研究项目”，收录出处。',
              'Use Add to research project beside news and filings.',
            )
          : L('此范围内还没有记录。', 'No records in this view.');
      content.append(tag('p', 'pr-empty', empty));
    }
    for (const r of p.items) content.append(record(p, r, canWrite));
    content.append(
      pageControls(state.offset, p.total, 15, (offset) => navigate(state.section, { ...state, offset })),
    );
  }
  async function refresh(info = '') {
    shown = undefined;
    const token = ++epoch;
    try {
      content.inert = true;
      status.textContent = L('读取项目…', 'Reading projects…');
      const list = await invokeResearch<List>('list_research_projects', {
        limit: 30,
        offset: listOffset,
        ...(query && { query }),
      });
      if (!alive(token)) return;
      const search = textbox(query, false, false);
      search.placeholder = L('名称或研究问题', 'Name or question');
      search.setAttribute('aria-label', search.placeholder);
      search.onchange = () => {
        query = search.value.trim();
        listOffset = 0;
        id = '';
        void refresh();
      };
      const create = btn(
        L('＋ 新建项目', '＋ New project'),
        () => {
          editing = true;
          void refresh();
        },
        true,
      );
      side.replaceChildren(create, search);
      if (!id && list.items.length) id = list.items[0].project_id;
      for (const p of list.items) {
        const b = btn('', () => {
          id = p.project_id;
          editing = false;
          void refresh();
        });
        b.setAttribute('aria-pressed', String(id === p.project_id && !editing));
        b.append(
          tag('strong', '', (writable(p) ? '' : L('已归档 · ', 'Archived · ')) + p.name),
          tag('small', '', symbols(p)),
          tag('small', '', date(p)),
        );
        side.append(b);
      }
      side.append(
        pageControls(listOffset, list.total, 30, (offset) => {
          listOffset = offset;
          id = '';
          void refresh();
        }),
        btn(
          list.agent_create
            ? L('撤销 Agent 创建权限', 'Revoke agent creation')
            : L('允许 Agent 创建项目', 'Allow agent creation'),
          () => void mutate('set_project_permission', { allowed: !list.agent_create }),
        ),
      );
      content.replaceChildren();
      content.scrollTop = 0;
      if (editing || !id) content.append(scopeForm());
      else {
        const state = view();
        const result = await invokeResearch<ProjectPage>('get_research_project', {
          project_id: id,
          ...(['scripts', 'datasets'].includes(state.section)
            ? { revision: state.revision, section: 'assets' }
            : state),
          limit: 15,
        });
        if (!alive(token)) return;
        shown = result;
        draw(result, state);
      }
      status.textContent = info;
      content.inert = false;
    } catch (e) {
      if (alive(token)) {
        content.replaceChildren();
        error(e);
      }
    }
  }
  function translate() {
    launcher.textContent = title.textContent = L('研究项目', 'Research projects');
    close.textContent = L('关闭', 'Close');
  }
  translate();
  onLocaleChange(translate);
  header.append(btn(L('刷新', 'Refresh'), () => void refresh()));
  function open(item?: ProjectSelection) {
    if (locked) return;
    selection = item;
    editing = false;
    if (!dialog.open) dialog.showModal();
    void refresh();
  }
  registerProjects({
    dialog,
    read: () => ({
      open: dialog.open,
      generation: epoch,
      ...(dialog.open && {
        editing: Boolean(
          locked ||
          editing ||
          selection ||
          content.inert ||
          content.querySelector('.pr-editor,form') ||
          content.querySelector('[data-collecting]'),
        ),
        ...(shown && {
          project_id: shown.project_id,
          revision: shown.revision,
          section: view().section,
          assets: shown.assets ?? [],
          historical: Boolean(view().revision),
        }),
      }),
    }),
    open: async (project, section) => {
      id = project;
      query = '';
      listOffset = 0;
      editing = false;
      states.set(id, { section, offset: 0 });
      if (!dialog.open) dialog.showModal();
      await refresh();
    },
  });
  launcher.hidden = false;
  launcher.addEventListener('click', () => open());
  document.addEventListener('project-attach', (e) => open((e as CustomEvent<ProjectSelection>).detail));
  dialog.addEventListener('close', () => {
    epoch++;
    selection = undefined;
    content.replaceChildren();
  });
  dialog.addEventListener('cancel', (e) => {
    if (locked) e.preventDefault();
  });
}
