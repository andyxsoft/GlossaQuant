import { invokeResearch } from './research-client';
import { createSavedHistoryPicker } from './saved-history-picker';
import { examples } from './examples';
import { presetImage, presetLink, presetSummary } from './preset-guide';
import { t } from './i18n';
import {
  tag,
  label as L,
  btn,
  form,
  select,
  field,
  textbox,
  term,
  type ProjectAsset as Asset,
  type ProjectPage,
  type ProjectRecord,
} from './project-view';
import type { ProjectOptions } from './project-events';

type Draft = {
  draft_id: string;
  revision: number;
  name: string;
  source: string;
  source_hash: string;
  parameters: Record<string, unknown>;
  execution?: unknown;
};
type Snapshot = {
  snapshot_id: string;
  symbol?: string;
  period: string;
  data_hash: string;
  source: string;
  price_basis?: string;
  coverage: { bars: number; first_bar: string; last_bar: string };
  candles?: { items: { time: number; open: number; high: number; low: number; close: number }[] };
};
const assetName = (a: Asset) =>
  a.kind === 'draft'
    ? (a.name ?? a.id) + ' · v' + a.revision
    : [a.symbol, a.period, a.id.slice(-8)].filter(Boolean).join(' · ');
const draftRef = (d: Draft) => ({ kind: 'draft', id: d.draft_id, revision: d.revision });
const dataRef = (s: { snapshot_id: string }) => ({ kind: 'snapshot', id: s.snapshot_id });
const sampleName = (s: Snapshot) =>
  [
    s.symbol ?? s.source,
    s.period,
    s.coverage.first_bar?.slice(0, 10),
    s.coverage.last_bar?.slice(0, 10),
    s.snapshot_id.slice(-8),
  ].join(' · ');

export function assetViews(options: ProjectOptions, navigate: (section: string) => void) {
  const { p, current, show, error, save, canWrite } = options;
  const scripts = (p.assets ?? []).filter((a) => a.kind === 'draft');
  const samples = (p.assets ?? []).filter((a) => a.kind === 'snapshot');
  const pin = (target: object, role: string, section: string) =>
    save('link_project_evidence', { target, role }, section);
  function guard(fn: () => Promise<void>) {
    return () => {
      void fn().catch((e) => {
        if (current()) error(e);
      });
    };
  }
  function submitOnce(
    title: string,
    controls: HTMLElement[],
    submit: string,
    fn: (editor: HTMLElement) => Promise<void>,
  ) {
    const el = form(
      title,
      controls,
      submit,
      guard(async () => {
        if (!el.isConnected || el.inert) return;
        el.inert = true;
        try {
          await fn(el);
        } finally {
          el.inert = false;
        }
      }),
    );
    show(el);
    return el;
  }
  const role = () =>
    select([
      ['candidate', L('候选策略', 'Candidate')],
      ['baseline', L('基线策略', 'Baseline')],
      ['control', L('对照', 'Control')],
    ]);
  function newDraft() {
    const templates = examples.filter((e) => e.kind === 'strategy' && !e.sourceUrl);
    const preset = select([['', L('自定义 Pine', 'Custom Pine')], ...templates.map((entry) => [entry.id, t(entry.name)])]);
    const preview = tag('div', 'pr-template-preview');
    preview.hidden = true;
    preview.setAttribute('aria-live', 'polite');
    const name = textbox(),
      source = textbox('', true),
      purpose = role();
    source.name = 'source';
    preset.onchange = () => {
      const template = templates.find((entry) => entry.id === preset.value);
      preview.replaceChildren();
      preview.hidden = !template;
      if (template) {
        name.value = t(template.name);
        source.value = template.source;
        const text = tag('div', '', presetSummary(template));
        const note = tag('small');
        note.append(tag('span', '', t('模拟行情（1 小时）')));
        const link = presetLink(template);
        if (link) note.append(link);
        text.append(note);
        preview.append(presetImage(template), text);
      }
    };
    let saved: Draft | undefined;
    submitOnce(
      L('新建项目脚本', 'New project script'),
      [
        field('从模板开始', 'Template', preset),
        field('脚本名称', 'Script name', name),
        field('脚本用途', 'Role', purpose),
        preview,
        field('策略源码', 'Pine strategy', source),
      ],
      L('保存并加入项目', 'Save and add'),
      async (el) => {
        if (!saved) {
          saved = await invokeResearch<Draft>('create_draft', { name: name.value, source: source.value });
          name.disabled = source.disabled = preset.disabled = true;
          el.append(tag('small', '', L('已保存草稿 ', 'Draft saved ') + saved.draft_id));
        }
        if (current() && el.isConnected) await pin(draftRef(saved), purpose.value, 'scripts');
      },
    );
  }
  async function pickDraft(offset = 0) {
    const page = await invokeResearch<{ drafts: Draft[]; total: number }>('list_drafts', { offset, limit: 50 });
    if (!current()) return;
    const choice = select(page.drafts.map((d) => [d.draft_id, d.name + ' · ' + d.draft_id.slice(-8)])),
      version = select([]),
      purpose = role();
    const nav = tag('div', 'pr-row');
    if (offset)
      nav.append(
        btn(
          '←',
          guard(() => pickDraft(offset - 50)),
        ),
      );
    if (offset + 50 < page.total)
      nav.append(
        btn(
          '→',
          guard(() => pickDraft(offset + 50)),
        ),
      );
    const refresh = guard(async () => {
      const draft_id = choice.value;
      version.replaceChildren();
      const all: Draft[] = [];
      do {
        const { revisions, total } = await invokeResearch<{ revisions: Draft[]; total: number }>(
          'list_draft_revisions',
          { draft_id, limit: 100, offset: all.length },
        );
        if (!current() || draft_id !== choice.value) return;
        all.push(...revisions);
        if (!revisions.length || all.length >= total) break;
      } while (true);
      version.replaceChildren(
        ...all.map((d) => new Option('v' + d.revision + ' · ' + d.name, String(d.revision))),
      );
    });
    choice.onchange = refresh;
    if (!choice.value) return newDraft();
    version.required = true;
    show(
      form(
        L('固定已有脚本版本', 'Pin script revision'),
        [
          field('草稿', 'Draft', choice),
          field('固定修订', 'Revision', version),
          field('脚本用途', 'Role', purpose),
          nav,
        ],
        L('加入脚本', 'Add script'),
        () =>
          void pin({ kind: 'draft', id: choice.value, revision: Number(version.value) }, purpose.value, 'scripts'),
      ),
    );
    refresh();
  }
  async function pickSnapshot(offset = 0) {
    const page = await invokeResearch<{ snapshots: Snapshot[]; total: number }>('list_snapshots', {
      limit: 50,
      offset,
    });
    if (!current()) return;
    const choice = select(page.snapshots.map((s) => [s.snapshot_id, sampleName(s)]));
    if (!choice.value) return freezeHistory();
    const nav = tag('div', 'pr-row');
    if (offset)
      nav.append(
        btn(
          '←',
          guard(() => pickSnapshot(offset - 50)),
        ),
      );
    if (offset + 50 < page.total)
      nav.append(
        btn(
          '→',
          guard(() => pickSnapshot(offset + 50)),
        ),
      );
    show(
      form(
        L('固定已有行情快照', 'Pin a snapshot'),
        [field('选择快照', 'Snapshot', choice), nav],
        L('加入数据', 'Add data'),
        () => void pin({ kind: 'snapshot', id: choice.value }, 'reference', 'datasets'),
      ),
    );
  }
  function freezeHistory() {
    const bind = <T extends HTMLElement>(el: T, key: string) => {
      el.setAttribute('data-history-' + key, '');
      return el;
    };
    const source = bind(
      select([
        ['longbridge', 'Longbridge'],
        ['longbridge-forward', L('长桥前复权', 'Longbridge adjusted')],
        ['csv', 'CSV'],
        ['tencent', 'Tencent'],
        ['yahoo', 'Yahoo'],
      ]),
      'source',
    );
    const query = bind(textbox('', false, false), 'query'),
      list = bind(select([]), 'data');
    const from = textbox(),
      through = textbox();
    for (const box of [from, through]) box.setAttribute('type', 'date');
    const nav = tag('div', 'pr-row');
    nav.append(
      bind(
        btn('←', () => {}),
        'prev',
      ),
      bind(
        btn('→', () => {}),
        'next',
      ),
    );
    let saved: { snapshot_id: string } | undefined;
    const el = submitOnce(
      L('从历史库冻结数据', 'Freeze from history'),
      [
        field('行情来源', 'Source', source),
        field('搜索历史数据', 'Search history', query),
        field('历史数据', 'History', list),
        field('起日', 'From', from),
        field('截止日，含', 'Through', through),
        nav,
        bind(tag('small'), 'summary'),
      ],
      L('冻结并加入项目', 'Freeze and add'),
      async (box) => {
        if (!saved) {
          saved = await picker.freeze({ from: from.value, through: through.value });
          box.append(tag('small', '', L('已冻结 ', 'Snapshot saved ') + saved.snapshot_id));
          box
            .querySelectorAll<HTMLInputElement>('input, select, [data-history-prev], [data-history-next]')
            .forEach((c) => (c.disabled = true));
        }
        if (current() && box.isConnected) await pin(dataRef(saved), 'reference', 'datasets');
      },
    );
    const picker = createSavedHistoryPicker(el, (first, last) => {
      from.value = first.slice(0, 10);
      through.value = last.slice(0, 10);
    });
    picker.open();
  }
  async function preview(a: Asset, offset = 0) {
    const box = tag('div', 'pr-card');
    box.append(tag('strong', '', assetName(a)));
    if (a.kind === 'draft') {
      const d = await invokeResearch<Draft>('get_draft', { draft_id: a.id, revision: a.revision });
      if (a.hash && a.hash !== d.source_hash) throw Error(L('脚本摘要不匹配。', 'Script digest mismatch.'));
      box.append(
        tag('small', '', d.source_hash),
        tag('pre', 'pr-code', d.source),
        tag('small', '', L('参数及执行设置', 'Parameters and execution')),
        tag('pre', 'pr-code', JSON.stringify({ parameters: d.parameters, execution: d.execution }, null, 2)),
      );
    } else {
      const s = await invokeResearch<Snapshot>('get_snapshot', {
        snapshot_id: a.id,
        include_candles: true,
        offset,
        limit: 50,
      });
      if (a.hash && s.data_hash !== a.hash) throw Error(L('快照摘要不匹配。', 'Snapshot digest mismatch.'));
      box.append(
        tag(
          'small',
          '',
          [s.source, s.price_basis, sampleName(s), s.coverage.bars + L(' 根', ' bars')]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      const nav = tag('div', 'pr-row');
      if (offset)
        nav.append(
          btn(
            '←',
            guard(() => preview(a, offset - 50)),
          ),
        );
      if (offset + 50 < s.coverage.bars)
        nav.append(
          btn(
            '→',
            guard(() => preview(a, offset + 50)),
          ),
        );
      nav.append(
        tag('small', '', offset + 1 + '–' + (offset + s.candles!.items.length) + ' / ' + s.coverage.bars),
      );
      const lines = s.candles!.items.map((c) =>
        [new Date(c.time * 1000).toISOString(), c.open, c.high, c.low, c.close].join('    '),
      );
      box.append(
        nav,
        tag(
          'pre',
          'pr-code',
          ['UTC                             Open    High    Low    Close', ...lines].join('\n'),
        ),
      );
    }
    if (current()) show(box);
  }
  async function run(a: Asset) {
    if (!samples.length) throw Error(L('请在项目数据添加行情快照。', 'Add a project snapshot first.'));
    const { items } = await invokeResearch<ProjectPage>('get_research_project', {
      project_id: p.project_id,
      revision: p.revision,
      section: 'studies',
      limit: 100,
    });
    if (!current()) return;
    const input = select(samples.map((s) => [s.id, assetName(s)]));
    const study = select([
      ['', L('普通回测 · 使用脚本设置', 'Plain backtest · draft settings')],
      ...items.map((s) => [s.id, [s.symbol, s.score_from, s.score_to, s.id.slice(-8)].join(' · ')]),
    ]);
    const mode = select([
      ['off', L('关闭过滤', 'Off')],
      ['inside', L('仅窗口内', 'Inside only')],
      ['outside', L('仅窗口外', 'Outside only')],
    ]);
    const warmup = textbox('25');
    warmup.setAttribute('type', 'number');
    warmup.setAttribute('min', '0');
    const info = tag('small');
    let chosen: ProjectRecord | undefined, sample: ProjectRecord | undefined;
    const sync = guard(async () => {
      chosen = items.find((i) => i.id === study.value);
      sample = undefined;
      mode.disabled = warmup.disabled = !chosen;
      input.disabled = Boolean(chosen);
      info.textContent = '';
      if (!chosen) return;
      const id = chosen.id;
      const event = await invokeResearch<ProjectRecord>('get_project_event', {
        project_id: p.project_id,
        entry_id: chosen.event_snapshot_id,
        limit: 1,
      });
      if (!current() || study.value !== id) return;
      input.value = event.snapshot_id!;
      if (!input.value)
        throw Error(L('请先将此检验的快照加入项目。', 'Add the study snapshot to this project first.'));
      sample = event;
      info.textContent = [
        event.source,
        event.kind,
        event.width + L(' 个收盘', ' closes'),
        L('结束日不含', 'End excluded'),
      ].join(' · ');
    });
    study.onchange = sync;
    sync();
    let runId: string | undefined;
    submitOnce(
      assetName(a),
      [
        field('检验区间与事件', 'Study or plain run', study),
        field('项目行情', 'Project snapshot', input),
        field('开仓过滤', 'Entry gate', mode),
        field('预热根数', 'Warmup', warmup),
        info,
      ],
      L('运行并保存引用', 'Run and link'),
      async (el) => {
        if (!runId) {
          if (study.value && (!chosen || !sample))
            throw Error(L('请等待事件样本就绪。', 'Wait for the frozen sample.'));
          const args = {
            draft_id: a.id,
            revision: a.revision,
            snapshot_id: input.value,
            ...(chosen &&
              sample && {
                event_input: {
                  project_id: p.project_id,
                  event_snapshot_id: sample.id,
                  event_hash: sample.event_hash,
                  mode: mode.value,
                },
                evaluation: {
                  score_from: chosen.score_from,
                  score_to: chosen.score_to,
                  warmup_bars: Number(warmup.value),
                },
              }),
          };
          const result = await invokeResearch<{ run_id: string }>('run_draft_backtest', args);
          runId = result.run_id;
          el.querySelectorAll<HTMLInputElement>('input,select').forEach((c) => (c.disabled = true));
          el.append(tag('small', '', L('回测已保存，可按 ID 补关联 ', 'Run saved. Link by ID ') + runId));
        }
        if (current() && el.isConnected)
          await save(
            'link_project_evidence',
            {
              target: { kind: 'run', id: runId },
              role: a.role,
              ...(chosen?.factor && { factor: { id: chosen.factor.id, revision: chosen.factor.revision } }),
            },
            'links',
          );
      },
    );
  }
  function draw(el: HTMLElement, section: string) {
    if (section === 'activity') {
      const bar = tag('div', 'pr-assets');
      for (const [key, name, n] of [
        ['scripts', L('回测脚本', 'Scripts'), scripts.length],
        ['datasets', L('行情快照', 'Snapshots'), samples.length],
        ['factors', L('因子定义', 'Factors'), p.factors.length],
      ] as const) {
        const go = btn('', () => navigate(key));
        go.append(tag('strong', '', String(n)), tag('span', '', name));
        const first =
          key === 'scripts'
            ? scripts[0] && assetName(scripts[0])
            : key === 'datasets'
              ? samples[0] && [samples[0].symbol, samples[0].period].filter(Boolean).join(' · ')
              : p.factors[0]?.name;
        go.append(tag('small', '', first ? first + (n > 1 ? ' +' + (n - 1) : '') : L('尚未添加', 'None added')));
        bar.append(go);
      }
      el.append(bar);
      return;
    }
    const isDraft = section === 'scripts',
      assets = isDraft ? scripts : samples;
    const controls = tag('div', 'pr-row');
    if (canWrite) {
      if (isDraft)
        controls.append(
          btn(
            L('加入已有脚本', 'Add existing script'),
            guard(() => pickDraft()),
            true,
          ),
          btn(L('新建脚本', 'New script'), newDraft),
        );
      else
        controls.append(
          btn(
            L('加入已有快照', 'Add snapshot'),
            guard(() => pickSnapshot()),
            true,
          ),
          btn(L('从历史库冻结', 'Freeze history'), freezeHistory),
        );
    }
    if (!isDraft)
      controls.append(btn(L('查看消息和事件样本', 'View sources and event samples'), () => navigate('materials')));
    el.append(
      controls,
      tag(
        'small',
        '',
        isDraft
          ? L('每版独立保存。更新草稿后，可继续加入新修订。', 'Each revision is pinned separately.')
          : L(
              '行情按快照固定。移出清单保留原件和历史运行。',
              'Removing a snapshot keeps its source and historical runs.',
            ),
      ),
    );
    if (!assets.length)
      el.append(
        tag(
          'p',
          'pr-empty',
          isDraft
            ? L('尚未加入回测脚本。', 'No pinned scripts.')
            : L('尚未加入行情快照。', 'No pinned snapshots.'),
        ),
      );
    for (const a of assets) {
      const card = tag('article', 'pr-card'),
        actions = tag('div', 'pr-row');
      card.append(
        tag('strong', '', assetName(a)),
        tag('small', '', [term(a.role), a.id, a.hash?.slice(0, 12)].filter(Boolean).join(' · ')),
      );
      if (isDraft && canWrite)
        actions.append(
          btn(
            L('用项目数据回测', 'Run with project data'),
            guard(() => run(a)),
            true,
          ),
        );
      actions.append(
        btn(
          isDraft ? L('查看脚本', 'View script') : L('预览行情', 'Preview prices'),
          guard(() => preview(a)),
        ),
      );
      if (canWrite)
        actions.append(
          btn(L('移出清单', 'Remove'), () =>
            show(
              form(
                L('移出当前清单，保留历史和原件', 'Remove from list, preserve history'),
                [tag('p', '', assetName(a))],
                L('确认移出', 'Confirm removal'),
                () =>
                  void save(
                    'revise_research_project',
                    {
                      change: {
                        remove_asset: { kind: a.kind, id: a.id, ...(a.revision && { revision: a.revision }) },
                      },
                    },
                    section,
                  ),
              ),
            ),
          ),
        );
      card.append(actions);
      el.append(card);
    }
  }
  return { draw };
}
