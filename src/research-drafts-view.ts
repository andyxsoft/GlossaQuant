import './research-drafts-view.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { invokeResearch } from './research-client';
import { maxScriptSize, type PineInputValue } from './pine';
import type { StoredRun } from './research-workspace';

interface DraftSummary {
  draft_id: string;
  revision: number;
  base_run_id: string | null;
  base_snapshot_id: string | null;
  name: string;
  created_at: string;
  source_hash: string;
}

interface DraftRevision extends DraftSummary {
  source: string;
  parameters: Record<string, PineInputValue>;
}

interface DraftList { total: number; limit: number; offset: number; drafts: DraftSummary[] }
interface RevisionList { total: number; limit: number; offset: number; revisions: DraftSummary[] }

interface ResearchDraftsViewOptions {
  currentRun(): StoredRun | undefined;
  openRun(run: StoredRun): void;
  exclusively(work: () => Promise<void>): Promise<void>;
  locked(): boolean;
}

const messages = {
  title: ['策略草稿', 'Strategy drafts'],
  close: ['关闭策略草稿', 'Close strategy drafts'],
  drafts: ['已保存草稿', 'Saved drafts'],
  refresh: ['刷新', 'Refresh'],
  create: ['从当前回测创建', 'Create from current run'],
  currentRun: ['当前 Pine 回测 · {name}', 'Current Pine run · {name}'],
  chooseBase: ['可从历史回测打开一条 Pine 运行，再创建草稿。', 'Open a saved Pine run to create a draft.'],
  noDrafts: ['还没有策略草稿。', 'No strategy drafts yet.'],
  pickDraft: ['请选择草稿，查看已保存的修订。', 'Select a draft to view its saved revisions.'],
  previous: ['上一页', 'Previous'],
  next: ['下一页', 'Next'],
  revision: ['已保存修订', 'Saved revision'],
  revisionName: ['修订 {revision}', 'Revision {revision}'],
  latest: ['最新', 'Latest'],
  more: ['更多修订', 'More revisions'],
  baseRun: ['基准运行', 'Base run'],
  snapshot: ['冻结快照', 'Frozen snapshot'],
  draftId: ['草稿 ID', 'Draft ID'],
  name: ['草稿名称', 'Draft name'],
  source: ['Pine 源码', 'Pine source'],
  inputs: ['参数覆盖', 'Input overrides'],
  inputJson: ['参数对象（JSON）', 'Input object (JSON)'],
  inputHelp: ['用输入 ID 作为键。值可为数字、布尔值或文本。移除键后使用脚本默认值。',
    'Use input IDs as keys. Values may be numbers, booleans, or strings. Removing a key restores the script default.'],
  baseInputs: ['基准脚本输入 · {inputs}', 'Base script inputs · {inputs}'],
  save: ['保存新修订', 'Save new revision'],
  run: ['回测此修订', 'Backtest this revision'],
  discard: ['放弃编辑', 'Discard edits'],
  discardReload: ['放弃编辑并载入最新', 'Discard edits and load latest'],
  historical: ['这是已保存的旧修订。可回测此修订，也可切换到最新修订编辑。', 'This saved revision can be backtested. Switch to the latest revision to edit.'],
  frozen: ['使用基准运行的冻结样本回测。', 'Backtests use the base run’s frozen sample.'],
  standalone: ['在回测工作区选择样本后运行此草稿。', 'Choose a sample in the backtest workspace to run this draft.'],
  dirty: ['保存或放弃编辑后可切换修订和运行回测。关闭窗口会保留这次会话中的编辑。',
    'Save or discard edits before switching revisions or running a backtest. Closing the window keeps the edits in this session.'],
  reading: ['正在读取策略草稿…', 'Loading strategy drafts…'],
  creating: ['正在创建草稿…', 'Creating draft…'],
  saving: ['正在保存修订…', 'Saving revision…'],
  running: ['正在使用冻结样本回测…', 'Backtesting the frozen sample…'],
  created: ['草稿已创建。', 'Draft created.'],
  saved: ['已保存修订 {revision}。', 'Saved revision {revision}.'],
  invalidName: ['请输入草稿名称。', 'Enter a draft name.'],
  invalidSource: ['请输入完整的 Pine 策略源码。', 'Enter the complete Pine strategy source.'],
  invalidParameter: ['请输入有效的 JSON 参数对象。键须为有效输入 ID，值须为数字、布尔值或文本。',
    'Enter a valid JSON object with input ID keys and numeric, boolean, or string values.'],
  conflict: ['已有更新修订。这次编辑仍可复制。放弃编辑后可载入最新修订。',
    'A newer revision was saved. You can still copy these edits or discard them to load the latest revision.'],
  missing: ['找不到这次修订。请刷新草稿列表。', 'This revision could not be found. Refresh the draft list.'],
  unavailable: ['暂时无法访问本机草稿。请稍后重试。', 'Local strategy drafts are temporarily unavailable. Try again.'],
  readFailed: ['读取草稿失败，可刷新重试。', 'Could not load strategy drafts. Refresh to try again.'],
  createFailed: ['无法从当前运行创建草稿，请确认已保存的 Pine 源码。', 'Could not create a draft. Check that the saved Pine run has source code.'],
  saveFailed: ['保存失败。本次编辑已保留，可重试。', 'Could not save the revision. Your edits are available to retry.'],
  runFailed: ['回测失败。请核对这一修订的源码和参数后重试。', 'Backtest failed. Check this revision’s source and inputs and try again.'],
  reportFailed: ['已保存运行 {run}。可从历史回测打开。', 'Run {run} was saved. Open it from backtest history.'],
} as const;

type Message = keyof typeof messages;
type Work = 'reading' | 'creating' | 'saving' | 'running';
type Feedback = { key: Message; values?: Record<string, string | number>; error?: boolean; detail?: string };
const pageSize = 15;
const errorMessage: Record<string, Message> = {
  strategyDraftRevisionConflict: 'conflict', strategyDraftNotFound: 'missing', strategyDraftRevisionNotFound: 'missing',
  strategyDraftStorageUnavailable: 'unavailable',
};

function say(key: Message, values?: Record<string, string | number>) {
  return translateLabel(messages[key], undefined, values);
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, content = '', className = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = content;
  return element;
}

function lineageField(key: Message, value: string) {
  const group = node('div');
  const detail = node('dd');
  detail.append(node('code', value));
  group.append(node('dt', say(key)), detail);
  return group;
}

function shortDate(iso: string) {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(parsed) : '';
}

export function createResearchDraftsView(options: ResearchDraftsViewOptions) {
  const launcher = document.querySelector<HTMLButtonElement>('#open-research-drafts')!;
  launcher.dataset.i18nIgnore = '';
  launcher.hidden = !desktop;
  const dialog = node('dialog', '', 'research-drafts-dialog');
  dialog.id = 'research-drafts-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'research-drafts-title');
  dialog.innerHTML = `
    <header class="research-drafts-header">
      <h2 id="research-drafts-title" data-message="title"></h2>
      <button class="button subtle" type="button" data-action="close">×</button>
    </header>
    <div class="research-drafts-basis">
      <p id="research-drafts-basis"></p>
      <button class="button subtle" type="button" data-action="fork" data-message="create" aria-describedby="research-drafts-basis"></button>
    </div>
    <div class="research-drafts-body">
      <section class="research-drafts-sidebar" aria-labelledby="research-drafts-list-title">
        <header><h3 id="research-drafts-list-title" data-message="drafts"></h3>
          <button class="button subtle" type="button" data-action="refresh" data-message="refresh"></button></header>
        <ul class="research-drafts-list" aria-labelledby="research-drafts-list-title"></ul>
        <p class="research-drafts-note" data-blank-list data-message="noDrafts" hidden></p>
        <div class="research-drafts-pagination" hidden>
          <button class="button subtle" type="button" data-action="previous" data-message="previous"></button>
          <output></output>
          <button class="button subtle" type="button" data-action="next" data-message="next"></button>
        </div>
      </section>
      <form class="research-drafts-editor" novalidate>
        <p class="research-drafts-note" data-pick-draft data-message="pickDraft"></p>
        <div class="research-drafts-revision" data-editor hidden>
          <label class="research-drafts-field" for="research-drafts-revision"><span data-message="revision"></span>
            <select id="research-drafts-revision" aria-describedby="research-drafts-edit-note"></select></label>
          <button class="button subtle" type="button" data-action="more" data-message="more" hidden></button>
        </div>
        <dl class="research-drafts-lineage" data-editor hidden></dl>
        <label class="research-drafts-field" for="research-drafts-name" data-editor hidden><span data-message="name"></span>
          <input type="text" id="research-drafts-name" maxlength="80" autocomplete="off"></label>
        <label class="research-drafts-field" for="research-drafts-source" data-editor hidden><span data-message="source"></span>
          <textarea id="research-drafts-source" maxlength="${maxScriptSize}" rows="9" spellcheck="false" autocapitalize="off"></textarea></label>
        <details class="research-drafts-parameters" data-editor hidden><summary data-message="inputs"></summary>
          <label class="research-drafts-field" for="research-drafts-inputs"><span data-message="inputJson"></span>
            <textarea id="research-drafts-inputs" rows="4" spellcheck="false" autocapitalize="off" aria-describedby="research-drafts-input-help research-drafts-base-inputs"></textarea></label>
          <p class="research-drafts-note" id="research-drafts-input-help" data-message="inputHelp"></p>
          <p class="research-drafts-note" id="research-drafts-base-inputs" hidden></p>
        </details>
        <p class="research-drafts-note" id="research-drafts-edit-note" data-editor hidden></p>
        <div class="research-drafts-actions" data-editor hidden>
          <button class="button subtle" type="button" data-action="discard" data-message="discard" hidden></button>
          <button class="button subtle" type="submit" data-action="save" data-message="save"></button>
          <button class="button primary" type="button" data-action="run" data-message="run" aria-describedby="research-drafts-edit-note"></button>
        </div>
      </form>
    </div>
    <p class="research-drafts-status" role="status"></p>`;
  document.body.append(dialog);

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-action="${name}"]`);
  const name = find<HTMLInputElement>('#research-drafts-name');
  const source = find<HTMLTextAreaElement>('#research-drafts-source');
  const inputs = find<HTMLTextAreaElement>('#research-drafts-inputs');
  const revisions = find<HTMLSelectElement>('#research-drafts-revision');
  const status = find('.research-drafts-status');
  const list = find('.research-drafts-list');
  const form = find<HTMLFormElement>('form');
  let data: DraftList | undefined;
  let revisionList: RevisionList | undefined;
  let current: DraftRevision | undefined;
  let head = 0;
  let work: Work | undefined;
  let feedback: Feedback | undefined;
  let invalid: HTMLElement | undefined;
  let originalSource = '';
  let originalInputs = '';
  let conflicted = false;
  let returnFocus: HTMLElement | undefined;

  const dirty = () => Boolean(current && (name.value !== current.name || source.value !== originalSource || inputs.value !== originalInputs));
  function pineBase() {
    const report = options.currentRun();
    if (report && (report.strategy_kind === 'pine' || (!report.strategy_kind && /^pinets\b/i.test(report.engine)))) return report;
  }

  function setDisabled(button: HTMLButtonElement, disabled: boolean) {
    button.setAttribute('aria-disabled', String(disabled));
  }

  function renderList(blocked: boolean) {
    const focus = list.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.draftId : undefined;
    const rows = (data?.drafts ?? []).map((draft) => {
      const row = node('li');
      const control = node('button', '', 'button subtle');
      control.type = 'button';
      control.dataset.draftId = draft.draft_id;
      control.setAttribute('aria-current', String(current?.draft_id === draft.draft_id));
      setDisabled(control, blocked);
      control.append(node('strong', draft.name), node('small', [say('revisionName', { revision: draft.revision }), shortDate(draft.created_at)].filter(Boolean).join(' · ')));
      control.onclick = () => { if (!blocked && !dirty()) void selectDraft(draft.draft_id, 'list'); };
      row.append(control);
      return row;
    });
    list.replaceChildren(...rows);
    if (focus) rows.find((row) => row.firstElementChild instanceof HTMLButtonElement && row.firstElementChild.dataset.draftId === focus)
      ?.querySelector('button')?.focus({ preventScroll: true });
    find('[data-blank-list]').hidden = !data || rows.length > 0;
    find('.research-drafts-pagination').hidden = !data || data.total <= pageSize;
    const start = data?.offset ?? 0;
    const end = start + rows.length;
    find('.research-drafts-pagination output').textContent = `${start + 1}–${end} / ${data?.total ?? 0}`;
    setDisabled(action('previous'), blocked || start === 0);
    setDisabled(action('next'), blocked || !data || end >= data.total);
  }

  function renderRevisions() {
    const rows = revisionList?.revisions ?? [];
    revisions.replaceChildren(...rows.map((row) => {
      const label = say('revisionName', { revision: row.revision }) + (row.revision === head ? ` · ${say('latest')}` : '');
      return new Option(label, String(row.revision));
    }));
    if (current) revisions.value = String(current.revision);
    action('more').hidden = !revisionList || rows.length >= revisionList.total;
  }

  function render() {
    const locked = options.locked() || Boolean(work);
    const changed = dirty();
    const historical = Boolean(current && current.revision !== head);
    const base = pineBase();
    launcher.textContent = say('title');
    launcher.disabled = options.locked();
    if (!dialog.open) return;
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-message]')) element.textContent = say(element.dataset.message as Message);
    action('close').setAttribute('aria-label', say('close'));
    dialog.setAttribute('aria-busy', String(Boolean(work)));
    find('#research-drafts-basis').textContent = base ? say('currentRun', { name: base.name }) : say('chooseBase');
    setDisabled(action('close'), Boolean(work));
    setDisabled(action('fork'), locked || changed || !base);
    setDisabled(action('refresh'), locked || changed);
    renderList(locked || changed);
    renderRevisions();
    find('[data-pick-draft]').hidden = Boolean(current);
    for (const editor of dialog.querySelectorAll<HTMLElement>('[data-editor]')) editor.hidden = !current;
    revisions.disabled = locked || changed;
    setDisabled(action('more'), locked || changed);
    name.readOnly = source.readOnly = inputs.readOnly = locked || historical;
    const defaults = base && base.id === current?.base_run_id ? base.result.inputs : undefined;
    const baseInputs = find('#research-drafts-base-inputs');
    baseInputs.hidden = !defaults?.length;
    baseInputs.textContent = defaults?.length ? say('baseInputs', {
      inputs: defaults.map(({ id, title, defaultValue }) => `${id} · ${title} (${JSON.stringify(defaultValue)})`).join(' · '),
    }) : '';
    if (current) find('.research-drafts-lineage').replaceChildren(lineageField('draftId', current.draft_id),
      ...(current.base_run_id ? [lineageField('baseRun', current.base_run_id)] : []),
      ...(current.base_snapshot_id ? [lineageField('snapshot', current.base_snapshot_id)] : []));
    find('#research-drafts-edit-note').textContent = say(changed ? 'dirty' : current && !current.base_snapshot_id ? 'standalone'
      : historical ? 'historical' : 'frozen');
    action('discard').hidden = !changed;
    action('discard').textContent = say(conflicted ? 'discardReload' : 'discard');
    setDisabled(action('discard'), locked);
    action('save').hidden = historical;
    setDisabled(action('save'), locked || !changed || conflicted);
    setDisabled(action('run'), locked || changed || !current?.base_snapshot_id);
    const message = work ? say(work) : feedback ? [say(feedback.key, feedback.values), feedback.detail].filter(Boolean).join(' ') : '';
    if (status.textContent !== message) status.textContent = message;
    status.dataset.error = String(!work && Boolean(feedback?.error));
  }

  function loadEditor(next: DraftRevision) {
    current = next;
    name.value = next.name;
    source.value = next.source;
    originalSource = source.value;
    originalInputs = inputs.value = JSON.stringify(next.parameters, null, 2);
    conflicted = false;
    invalid?.removeAttribute('aria-invalid');
    invalid = undefined;
  }

  async function transact(kind: Work, fallback: Message | ((detail: string) => Feedback), callback: () => Promise<void>) {
    if (work || options.locked()) return false;
    work = kind;
    feedback = undefined;
    render();
    try {
      await callback();
      return true;
    } catch (error) {
      const code = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
      const known = Object.hasOwn(errorMessage, code) ? errorMessage[code] : undefined;
      if (known === 'conflict') conflicted = true;
      feedback = known ? { key: known, error: true }
        : typeof fallback === 'function' ? fallback(code) : { key: fallback, error: true };
      return false;
    } finally {
      work = undefined;
      render();
    }
  }

  function listDrafts(offset = 0) {
    return invokeResearch<DraftList>('list_drafts', { offset, limit: pageSize });
  }

  function listRevisions(draftId: string, offset = 0) {
    return invokeResearch<RevisionList>('list_draft_revisions', { draft_id: draftId, offset, limit: pageSize });
  }

  async function readDraft(draftId: string) {
    const next = await invokeResearch<DraftRevision>('get_draft', { draft_id: draftId });
    const history = await listRevisions(draftId);
    revisionList = history;
    head = Math.max(next.revision, ...history.revisions.map(({ revision }) => revision));
    loadEditor(next);
  }

  function refreshList(offset = 0, refreshEditor = false) {
    return transact('reading', 'readFailed', async () => {
      data = await listDrafts(offset);
      const nextId = (refreshEditor ? current?.draft_id : undefined) ?? (!current ? data.drafts[0]?.draft_id : undefined);
      if (nextId) await readDraft(nextId);
    });
  }

  async function selectDraft(draftId: string, focus?: 'list') {
    const updated = await transact('reading', 'readFailed', () => readDraft(draftId));
    if (updated && focus === 'list') revisions.focus({ preventScroll: true });
  }

  function markInvalid(key: Message, field: HTMLElement) {
    invalid?.removeAttribute('aria-invalid');
    invalid = field;
    field.setAttribute('aria-invalid', 'true');
    const disclosure = field.closest('details');
    if (disclosure) disclosure.open = true;
    feedback = { key, error: true };
    render();
    field.focus();
  }

  function editedParameters() {
    try {
      const result: unknown = JSON.parse(inputs.value);
      if (result && typeof result === 'object' && !Array.isArray(result)) {
        const pairs = Object.entries(result);
        const valid = pairs.length <= 256 && pairs.every(([key, value]) => key.trim() && key.length <= 128
          && !['__proto__', 'constructor', 'prototype'].includes(key)
          && (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
            || (typeof value === 'string' && value.length <= maxScriptSize)));
        if (valid) return result as Record<string, PineInputValue>;
      }
    } catch { /* The input stays available for correction. */ }
    markInvalid('invalidParameter', inputs);
  }

  function onAction(id: string, callback: () => void | Promise<unknown>) {
    const control = action(id);
    control.onclick = () => { if (control.getAttribute('aria-disabled') !== 'true') void callback(); };
  }

  form.addEventListener('input', () => {
    invalid?.removeAttribute('aria-invalid');
    invalid = undefined;
    if (!conflicted) feedback = undefined;
    render();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!current || action('save').hidden || action('save').getAttribute('aria-disabled') === 'true') return;
    const nextName = name.value.trim();
    if (!nextName) { markInvalid('invalidName', name); return; }
    if (!source.value.trim()) { markInvalid('invalidSource', source); return; }
    const parameters = editedParameters();
    if (!parameters) return;
    const { draft_id, revision } = current;
    const nextSource = source.value !== originalSource ? source.value : undefined;
    void transact('saving', 'saveFailed', async () => {
      const updated = await invokeResearch<DraftRevision>('update_draft', {
        draft_id, expected_revision: revision, name: nextName, ...(nextSource === undefined ? {} : { source: nextSource }), parameters,
      });
      const rows = revisionList?.revisions ?? [];
      revisionList = {
        total: (revisionList?.total ?? 0) + Number(!rows.some((entry) => entry.revision === updated.revision)),
        limit: pageSize, offset: 0, revisions: [updated, ...rows.filter((entry) => entry.revision !== updated.revision)],
      };
      if (data) data = { ...data, drafts: data.drafts.map((entry) => entry.draft_id === draft_id ? updated : entry) };
      head = updated.revision;
      loadEditor(updated);
      feedback = { key: 'saved', values: { revision: updated.revision } };
    });
  });

  revisions.addEventListener('change', () => {
    if (!current?.base_snapshot_id || dirty()) return;
    const draftId = current.draft_id;
    const revision = Number(revisions.value);
    void transact('reading', 'readFailed', async () => {
      const next = await invokeResearch<DraftRevision>('get_draft', { draft_id: draftId, revision });
      loadEditor(next);
    });
  });
  onAction('more', async () => {
    if (!current || !revisionList) return;
    const draftId = current.draft_id;
    const prior = revisionList;
    await transact('reading', 'readFailed', async () => {
      const page = await listRevisions(draftId, prior.revisions.length);
      const merged = new Map([...prior.revisions, ...page.revisions].map((revision) => [revision.revision, revision]));
      revisionList = { ...page, revisions: [...merged.values()].sort((a, b) => b.revision - a.revision) };
      head = Math.max(head, ...page.revisions.map(({ revision }) => revision));
    });
  });
  onAction('previous', () => refreshList(Math.max(0, (data?.offset ?? 0) - pageSize)));
  onAction('next', () => refreshList((data?.offset ?? 0) + pageSize));
  onAction('refresh', () => refreshList(data?.offset, true));
  onAction('fork', async () => {
    const base = pineBase();
    if (!base || dirty()) return;
    const created = await transact('creating', 'createFailed', async () => {
      const draft = await invokeResearch<DraftRevision>('fork_draft', { base_run_id: base.id });
      head = draft.revision;
      revisionList = { total: 1, offset: 0, limit: pageSize, revisions: [draft] };
      loadEditor(draft);
      const earlier = data?.offset === 0 ? data : undefined;
      data = { total: (earlier?.total ?? 0) + 1, offset: 0, limit: pageSize, drafts: [draft, ...(earlier?.drafts ?? [])].slice(0, pageSize) };
      try { data = await listDrafts(); } catch { /* The newly saved draft remains selectable. */ }
      feedback = { key: 'created' };
    });
    if (created) name.focus();
  });
  onAction('discard', () => {
    if (!current) return;
    if (conflicted) return selectDraft(current.draft_id, 'list');
    loadEditor(current);
    feedback = undefined;
    render();
    name.focus();
  });
  onAction('run', async () => {
    if (!current || dirty()) return;
    const { draft_id, revision } = current;
    let savedRun: string | undefined;
    const opened = await transact('running', (detail) => savedRun ? { key: 'reportFailed', error: true, values: { run: savedRun } }
      : { key: 'runFailed', error: true, detail: detail.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 500) }, async () => {
      await options.exclusively(async () => {
        const result = await invokeResearch<{ run_id: string }>('run_draft_backtest', { draft_id, revision });
        savedRun = result.run_id;
        const archive = await invokeResearch<StoredRun>('get_stored_run', { run_id: savedRun });
        if (!archive?.result?.strategy || !archive.dataset?.candles?.length) throw new Error('Incomplete strategy report');
        options.openRun(archive);
      });
    });
    if (opened) {
      returnFocus = document.querySelector<HTMLElement>('#leave-stored-run') ?? launcher;
      dialog.close();
    }
  });
  onAction('close', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (work) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const target = returnFocus?.isConnected && !returnFocus.hidden ? returnFocus : launcher;
    target.focus({ preventScroll: true });
    returnFocus = undefined;
  });

  function open(opener?: HTMLElement) {
    if (!desktop || options.locked() || work || dialog.open || document.querySelector('dialog[open]')) return false;
    returnFocus = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : launcher);
    dialog.showModal();
    render();
    (dirty() ? source : action('refresh')).focus();
    if (!dirty()) void refreshList(data?.offset);
    return true;
  }

  launcher.addEventListener('click', () => open(launcher));
  onLocaleChange(render);
  render();
  return { open, refresh: render };
}
