import type { Dataset } from './data';
import { projectAction, label as projectLabel } from './project-view';
import type { ResearchEvaluation } from './backtest-performance';
import { getLocale, t, type Locale } from './i18n';
import { hasWorkbenchHost as desktop, workbenchHost as desktopBridge } from './workbench-host';
import { invokeResearch } from './research-client';
import type { PineInputValue, PineResult, StrategyResult } from './pine';
import { freezeResearchSample, type ResearchCoverage, type ResearchFreezeSample } from './research-coverage';
import { createHistoryFilters, historyRunMetadata, type HistoryRun } from './research-history';

interface RunSummary extends HistoryRun {
  event_input?: { mode: 'inside' | 'outside' | 'off'; event_hash: string };
  draft_id?: string;
  draft_revision?: number;
  base_run_id?: string;
}

export interface StoredRun extends RunSummary {
  dataset: Dataset;
  result: PineResult & { strategy: StrategyResult };
  pine_source?: string;
  parameters?: Record<string, PineInputValue>;
  coverage?: ResearchCoverage;
  evaluation?: ResearchEvaluation;
  strategy_kind?: 'pine' | 'python';
}

interface RunRequest {
  sample: ResearchFreezeSample;
  name: string;
  source: string;
  parameters: Record<string, PineInputValue>;
  tick_size?: number;
  assertScope?: () => void;
}

interface ReportPage {
  run_id: string;
  locale: Locale;
  path: string;
}

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '无法访问本机回测存档。';
}

export function createResearchWorkspace(
  request: () => Promise<RunRequest | undefined>,
  showRun: (run: StoredRun) => void,
  leaveRun: () => void,
  exclusively: (work: () => Promise<void>) => Promise<void>,
  showCompletedRun: (run: StoredRun) => void,
) {
  const entry = find<HTMLButtonElement>('open-research-runs');
  const save = find<HTMLButtonElement>('save-research-run');
  const leave = find<HTMLButtonElement>('leave-stored-run');
  const report = find<HTMLButtonElement>('open-research-report');
  const reportStatus = find('research-report-page-status');
  const dialog = find<HTMLDialogElement>('research-runs-dialog');
  const input = find<HTMLInputElement>('research-run-id');
  const load = find<HTMLButtonElement>('load-research-run');
  const close = find<HTMLButtonElement>('close-research-runs');
  const recent = find<HTMLUListElement>('recent-research-runs');
  const prev = find<HTMLButtonElement>('research-history-prev');
  const next = find<HTMLButtonElement>('research-history-next');
  let historyOffset = 0;
  const filters = createHistoryFilters(find('recent-research-title'), () => { historyOffset = 0; void refreshRecent(); });
  const status = find('research-runs-status');
  const saveStatus = find('research-save-status');
  const context = find('stored-run-context');
  let lookingUp = false;
  let listing = 0;
  let currentRunId: string | undefined;
  let reportRequest = 0;
  let openingReport = false;
  let workspaceBusy = false;

  function setLookupBusy(active: boolean) {
    lookingUp = active;
    input.disabled = load.disabled = close.disabled = active;
    for (const item of recent.querySelectorAll('button')) item.disabled = active;
  }

  async function getRun(id: string) {
    const run = await invokeResearch<StoredRun>('get_stored_run', { run_id: id });
    if (!run?.result?.strategy || !run.dataset?.candles || run.dataset.candles.length < 2) {
      throw new Error('该运行缺少可打开的策略报告或行情快照。');
    }
    return run;
  }

  async function openRun(id: string) {
    if (!id || lookingUp) return;
    setLookupBusy(true);
    status.textContent = '正在读取已保存的运行…';
    try {
      await exclusively(async () => showRun(await getRun(id)));
      dialog.close();
      leave.focus();
    } catch (failure) {
      status.textContent = failureMessage(failure);
    } finally {
      setLookupBusy(false);
    }
  }

  function recentMessage(text: string) {
    const row = document.createElement('li');
    row.className = 'meta';
    row.dataset.i18n = '';
    row.textContent = text;
    recent.replaceChildren(row);
  }

  async function refreshRecent() {
    const version = ++listing;
    prev.disabled = next.disabled = true;
    recentMessage('正在读取…');
    try {
      const criteria = filters.args();
      const { runs, total } = await invokeResearch<{ runs: RunSummary[]; total: number }>(
        'list_runs', { limit: 12, offset: historyOffset, ...criteria });
      if (listing !== version || !dialog.open) return;
      prev.disabled = historyOffset === 0;
      next.disabled = historyOffset + 12 >= total;
      if (!runs.length) return recentMessage(Object.keys(criteria).length ? '没有符合条件的回测。' : '还没有已保存的回测。');
      recent.replaceChildren(...runs.map((run) => {
        const item = document.createElement('li');
        const action = document.createElement('button');
        const name = document.createElement('strong');
        const meta = document.createElement('span');
        action.type = 'button';
        action.className = 'button';
        action.disabled = lookingUp;
        name.textContent = run.name;
        meta.textContent = historyRunMetadata(run);
        action.append(name, meta);
        action.addEventListener('click', () => { input.value = run.id; void openRun(run.id); });
        item.append(action,projectAction({name:run.name,target:{kind:'run',id:run.id}}));
        return item;
      }));
    } catch (failure) {
      if (listing === version && dialog.open) recentMessage(failureMessage(failure));
    }
  }

  async function freezeAndRun() {
    let savedId: string | undefined;
    try {
      saveStatus.hidden = false;
      saveStatus.classList.remove('research-error');
      saveStatus.textContent = '正在读取所选行情样本…';
      await exclusively(async () => {
        const selection = await request();
        if (!selection) return;
        const { sample, assertScope, ...script } = selection;
        assertScope?.();
        saveStatus.textContent = `正在冻结 ${sample.dataset.candles.length.toLocaleString()} 根已收盘 K 线…`;
        const snapshot = await freezeResearchSample(sample);
        assertScope?.();
        saveStatus.textContent = '正在运行已冻结的策略…';
        const run = await invokeResearch<{ run_id: string }>('run_backtest', { snapshot_id: snapshot.snapshot_id, ...script });
        savedId = run.run_id;
        const saved = await getRun(savedId);
        assertScope?.();
        showCompletedRun(saved);
      });
      saveStatus.hidden = true;
      leave.focus();
    } catch (failure) {
      saveStatus.hidden = false;
      saveStatus.classList.add('research-error');
      saveStatus.textContent = `${savedId ? `运行 ${savedId} 已保存。` : ''}${failureMessage(failure)}`;
    }
  }

  function showReportStatus(text: string, error = false) {
    reportStatus.hidden = !text;
    reportStatus.classList.toggle('research-error', error);
    reportStatus.textContent = text;
  }

  async function openReportPage() {
    const runId = currentRunId;
    if (!runId || !desktopBridge || workspaceBusy || openingReport) return;
    const locale = getLocale();
    const version = ++reportRequest;
    const current = () => version === reportRequest;
    openingReport = report.disabled = true;
    report.setAttribute('aria-busy', 'true');
    showReportStatus('正在生成本地报告…');
    let failed = false;
    let pageCreated = false;
    try {
      const created = await invokeResearch<ReportPage>('create_report_page', { run_id: runId, locale });
      if (!current() || locale !== getLocale()) return;
      if (created?.run_id !== runId || created.locale !== locale) throw new Error('Unexpected report identity');
      pageCreated = true;
      await desktopBridge.core.invoke<void>('open_research_report', { runId, locale });
    } catch (failure) {
      if (!current() || locale !== getLocale()) return;
      failed = true;
      const code = typeof failure === 'object' && failure !== null && 'code' in failure ? failure.code : undefined;
      showReportStatus(!pageCreated ? '无法生成此运行的本地报告。请重试。'
        : code === 'fileUnavailable' || code === 'unsafePath' ? '本地报告文件不可用。请重新生成。'
          : '无法在默认浏览器中打开本地报告。', true);
    } finally {
      if (current()) {
        openingReport = false;
        report.disabled = workspaceBusy;
        report.removeAttribute('aria-busy');
        if (!failed) showReportStatus('');
      }
    }
  }

  if (desktop) {
    entry.hidden = false;
    entry.addEventListener('click', () => {
      input.value = '';
      historyOffset = 0;
      status.textContent = '';
      dialog.showModal();
      input.focus();
      void refreshRecent();
    });
    close.addEventListener('click', () => dialog.close());
    prev.addEventListener('click', () => { historyOffset = Math.max(0, historyOffset - 12); void refreshRecent(); });
    next.addEventListener('click', () => { historyOffset += 12; void refreshRecent(); });
    dialog.addEventListener('cancel', (event) => { if (lookingUp) event.preventDefault(); });
    find('research-runs-form').addEventListener('submit', (event) => { event.preventDefault(); void openRun(input.value.trim()); });
    save.addEventListener('click', () => void freezeAndRun());
    leave.addEventListener('click', () => { leaveRun(); entry.focus(); });
    report.addEventListener('click', () => { void openReportPage(); });
  }

  return {
    getRun,
    update(working: boolean, run: StoredRun | undefined, canSave: boolean) {
      if (!desktop) return;
      workspaceBusy = working;
      if (currentRunId !== run?.id) {
        reportRequest++;
        currentRunId = run?.id;
        openingReport = false;
        report.removeAttribute('aria-busy');
        showReportStatus('');
      }
      report.hidden = !run;
      report.disabled = working || openingReport;
      entry.disabled = working;
      save.disabled = working || !canSave;
      save.hidden = Boolean(run);
      leave.disabled = working;
      leave.hidden = !run;
      context.hidden = !run;
      const gate = run?.event_input?.mode;
      const gateText = gate === 'inside' ? projectLabel('仅窗口内', 'Inside') : gate === 'outside' ? projectLabel('仅窗口外', 'Outside') : projectLabel('关闭过滤', 'Off');
      context.textContent = run ? [run.name, `运行 ${run.id}`, run.engine,
        gate ? projectLabel('事件开仓 · ', 'Event entry · ') + gateText : '',
        run.draft_revision === undefined ? '' : t('草稿修订 {revision}', { revision: run.draft_revision })].filter(Boolean).join(' · ') : '';
      context.title = run ? [`快照 ${run.snapshot_id}`, run.draft_id,
        run.event_input?.event_hash,
        run.base_run_id ? t('基线运行 {id}', { id: run.base_run_id }) : ''].filter(Boolean).join(' · ') : '';
      find('stored-run-badge').hidden = !run;
    },
  };
}
