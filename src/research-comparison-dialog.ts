import './run-comparison-view.css';
import { getLocale, onLocaleChange, translateLabel, type Locale } from './i18n';
import { desktop, desktopBridge, invokeResearch } from './market-feed';
import { renderRunComparison, type RunComparison } from './run-comparison-view';
import type { StoredRun } from './research-workspace';
import { onAppearanceChange } from './theme';

interface ComparisonDialogOptions {
  currentRun(): StoredRun | undefined;
  locked(): boolean;
}

interface RecentRun { id: string; name: string; engine: string; created_at: string }
interface RunPair { baseline_run_id: string; candidate_run_id: string }
interface ComparisonPage extends RunPair { locale: Locale }

const copy = {
  title: ['对照回测', 'Compare saved runs'], close: ['关闭回测对照', 'Close backtest comparison'],
  baseline: ['基准运行', 'Baseline run'], candidate: ['候选运行', 'Candidate run'],
  recent: ['最近运行', 'Recent runs'], selectRecent: ['选择最近运行', 'Choose a recent run'],
  id: ['运行 ID', 'Run ID'], idPlaceholder: ['粘贴运行 ID', 'Paste a run ID'],
  compare: ['对比', 'Compare'], browser: ['在浏览器打开', 'Open in browser'],
  direction: ['候选减基准。可选择最近运行，也可输入已保存的运行 ID。', 'Deltas are candidate minus baseline. Choose a recent run or enter a saved run ID.'],
  inherited: ['此候选来自策略草稿，已填入它的基准运行。', 'This candidate came from a strategy draft. Its base run is selected.'],
  loading: ['正在读取两次回测…', 'Loading both runs…'], loadingRecent: ['正在读取最近运行…', 'Loading recent runs…'],
  missingRecent: ['暂时无法显示最近运行，可输入运行 ID。', 'Recent runs could not be loaded. Enter a run ID to continue.'],
  noRecent: ['暂时没有最近运行，可输入运行 ID。', 'No recent runs are available. Enter a run ID to continue.'],
  noBaseline: ['请选择或输入基准运行 ID。', 'Choose or enter a baseline run ID.'],
  noCandidate: ['请选择或输入候选运行 ID。', 'Choose or enter a candidate run ID.'],
  duplicate: ['请选择两次不同的运行。', 'Choose two different runs.'],
  loaded: ['已读取这两次回测。', 'Comparison loaded for these two runs.'],
  failed: ['无法读取对比，请核对两个运行 ID 后重试。', 'Could not load the comparison. Check both run IDs and try again.'],
  opening: ['正在生成网页对比…', 'Preparing the browser comparison…'],
  opened: ['已在浏览器打开对比。', 'Comparison opened in the browser.'],
  openFailed: ['无法在浏览器打开这次对比。', 'Could not open this comparison in the browser.'],
} as const;

type Message = keyof typeof copy;
type Side = 'baseline' | 'candidate';
const text = (key: Message) => translateLabel(copy[key]);

function samePair(a: RunPair, b: RunPair) {
  return a.baseline_run_id === b.baseline_run_id && a.candidate_run_id === b.candidate_run_id;
}

export function createResearchComparisonDialog({ currentRun, locked }: ComparisonDialogOptions) {
  const launcher = document.querySelector<HTMLButtonElement>('#open-run-comparison')!;
  launcher.dataset.i18nIgnore = '';
  const dialog = document.createElement('dialog');
  dialog.id = 'research-comparison-dialog';
  dialog.className = 'research-comparison-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'research-comparison-title');
  dialog.innerHTML = `
    <header class="research-comparison-header">
      <h2 id="research-comparison-title" data-copy="title"></h2>
      <button class="button subtle" type="button" data-action="close">×</button>
    </header>
    <form class="research-comparison-form" novalidate>
      <p class="research-comparison-note" data-copy="direction"></p>
      <p class="research-comparison-note" data-basis-note hidden data-copy="inherited"></p>
      <div class="research-comparison-fields">
        <fieldset><legend data-copy="baseline"></legend>
          <label for="research-comparison-baseline-recent"><span data-copy="recent"></span>
            <select id="research-comparison-baseline-recent" data-side="baseline"></select></label>
          <label for="research-comparison-baseline"><span data-copy="id"></span>
            <input type="text" id="research-comparison-baseline" maxlength="128" autocomplete="off" spellcheck="false"></label>
        </fieldset>
        <fieldset><legend data-copy="candidate"></legend>
          <label for="research-comparison-candidate-recent"><span data-copy="recent"></span>
            <select id="research-comparison-candidate-recent" data-side="candidate"></select></label>
          <label for="research-comparison-candidate"><span data-copy="id"></span>
            <input type="text" id="research-comparison-candidate" maxlength="128" autocomplete="off" spellcheck="false"></label>
        </fieldset>
      </div>
      <p class="research-comparison-note" data-recent-status hidden></p>
      <div class="research-comparison-actions">
        <button class="button subtle" type="button" data-action="browser" data-copy="browser" hidden></button>
        <button class="button primary" type="submit" data-action="compare" data-copy="compare"></button>
      </div>
      <p class="research-comparison-status" role="status"></p>
    </form>
    <div class="research-comparison-result" hidden></div>`;
  document.body.append(dialog);
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', dialog.id);

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-action="${name}"]`);
  const result = find('.research-comparison-result');
  const status = find('.research-comparison-status');
  const fields = {
    baseline: find<HTMLInputElement>('#research-comparison-baseline'),
    candidate: find<HTMLInputElement>('#research-comparison-candidate'),
  };
  const pickers = {
    baseline: find<HTMLSelectElement>('#research-comparison-baseline-recent'),
    candidate: find<HTMLSelectElement>('#research-comparison-candidate-recent'),
  };
  const sides: Side[] = ['baseline', 'candidate'];
  let inputs: RecentRun[] = [];
  let recentStatus: Message | undefined;
  let feedback: Message | undefined;
  let launcherFocus: HTMLElement | undefined;
  let shown: { pair: RunPair; view: ReturnType<typeof renderRunComparison> } | undefined;
  let comparing = false;
  let opening = false;
  let compareRequest = 0;
  let openRequest = 0;
  let recentRequest = 0;

  const selectedPair = (): RunPair => ({ baseline_run_id: fields.baseline.value.trim(), candidate_run_id: fields.candidate.value.trim() });

  function setFeedback(message?: Message) {
    feedback = message;
    const statusMessage = message ? text(message) : '';
    if (status.textContent !== statusMessage) status.textContent = statusMessage;
    status.dataset.error = String(message === 'failed' || message === 'openFailed' || message === 'duplicate'
      || message === 'noBaseline' || message === 'noCandidate');
  }

  function setLatestStatus(message?: Message) {
    recentStatus = message;
    const note = find('[data-recent-status]');
    note.hidden = !message;
    note.textContent = message ? text(message) : '';
  }

  function drawPickers() {
    const format = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'short' });
    for (const side of sides) {
      const list = pickers[side];
      list.replaceChildren(new Option(text('selectRecent'), ''), ...inputs.map(({ id, name, engine, created_at }) => {
        const parsed = Date.parse(created_at);
        const date = Number.isFinite(parsed) ? format.format(parsed) : '';
        return new Option([name, engine, date, id].filter(Boolean).join(' · '), id);
      }));
      list.value = inputs.some(({ id }) => id === fields[side].value.trim()) ? fields[side].value.trim() : '';
      list.disabled = !inputs.length;
    }
  }

  function refresh() {
    launcher.textContent = text('title');
    launcher.hidden = !desktop || !currentRun();
    launcher.disabled = locked();
    action('compare').setAttribute('aria-disabled', String(locked() || comparing));
    action('browser').hidden = !desktopBridge || !shown;
    action('browser').setAttribute('aria-disabled', String(opening || comparing));
    result.hidden = !shown;
    result.setAttribute('aria-busy', String(comparing));
  }

  function retireResult() {
    compareRequest++;
    openRequest++;
    comparing = opening = false;
    shown?.view.dispose();
    shown = undefined;
    for (const field of Object.values(fields)) field.removeAttribute('aria-invalid');
    setFeedback();
    refresh();
  }

  async function loadRecent() {
    const request = ++recentRequest;
    setLatestStatus('loadingRecent');
    try {
      const { runs } = await invokeResearch<{ runs: RecentRun[] }>('list_runs', { limit: 12 });
      if (request !== recentRequest || !dialog.open) return;
      inputs = runs;
      drawPickers();
      setLatestStatus(inputs.length ? undefined : 'noRecent');
    } catch {
      if (request === recentRequest && dialog.open) setLatestStatus('missingRecent');
    }
  }

  function open() {
    const existing = currentRun();
    if (!desktop || !existing || locked() || dialog.open || document.querySelector('dialog[open]')) return;
    launcherFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : launcher;
    const inherited = Boolean(existing.base_run_id && existing.base_run_id !== existing.id);
    fields.baseline.value = inherited ? existing.base_run_id! : existing.id;
    fields.candidate.value = inherited ? existing.id : '';
    find('[data-basis-note]').hidden = !inherited;
    retireResult();
    drawPickers();
    dialog.showModal();
    (inherited ? action('compare') : fields.candidate).focus();
    void loadRecent();
  }

  function invalid(field: HTMLInputElement, message: Message) {
    field.setAttribute('aria-invalid', 'true');
    setFeedback(message);
    field.focus();
  }

  find<HTMLFormElement>('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (locked() || comparing) return;
    const pair = selectedPair();
    if (!pair.baseline_run_id) return invalid(fields.baseline, 'noBaseline');
    if (!pair.candidate_run_id) return invalid(fields.candidate, 'noCandidate');
    if (pair.baseline_run_id === pair.candidate_run_id) return invalid(fields.candidate, 'duplicate');
    retireResult();
    const request = ++compareRequest;
    comparing = true;
    setFeedback('loading');
    refresh();
    try {
      const compared = await invokeResearch<RunComparison>('get_run_comparison', { ...pair });
      if (request !== compareRequest || !dialog.open || !samePair(pair, selectedPair())) return;
      if (compared.baseline?.run_id !== pair.baseline_run_id || compared.candidate?.run_id !== pair.candidate_run_id) throw new Error('Comparison identities differ');
      result.hidden = false;
      shown = { pair, view: renderRunComparison(result, compared, getLocale()) };
      setFeedback('loaded');
    } catch {
      if (request === compareRequest) setFeedback('failed');
    } finally {
      if (request === compareRequest) { comparing = false; refresh(); }
    }
  });

  for (const side of sides) {
    pickers[side].addEventListener('change', () => {
      if (pickers[side].value) fields[side].value = pickers[side].value;
      retireResult();
    });
    fields[side].addEventListener('input', () => {
      const id = fields[side].value.trim();
      pickers[side].value = inputs.some((run) => run.id === id) ? id : '';
      retireResult();
    });
  }

  action('browser').onclick = async () => {
    if (!shown || !desktopBridge || opening || comparing) return;
    const pair = shown.pair;
    const locale = getLocale();
    const request = ++openRequest;
    opening = true;
    setFeedback('opening');
    refresh();
    try {
      const page = await invokeResearch<ComparisonPage>('create_comparison_page', { ...pair, locale });
      if (request !== openRequest || !dialog.open || !shown || !samePair(shown.pair, pair)) return;
      if (locale !== getLocale()) { setFeedback('loaded'); return; }
      if (!samePair(page, pair) || page.locale !== locale) throw new Error('Comparison page identities differ');
      await desktopBridge.core.invoke('open_run_comparison', { baselineRunId: pair.baseline_run_id, candidateRunId: pair.candidate_run_id, locale });
      if (request === openRequest) setFeedback('opened');
    } catch {
      if (request === openRequest) setFeedback('openFailed');
    } finally {
      if (request === openRequest) { opening = false; refresh(); }
    }
  };

  function localize() {
    for (const label of dialog.querySelectorAll<HTMLElement>('[data-copy]')) label.textContent = text(label.dataset.copy as Message);
    action('close').setAttribute('aria-label', text('close'));
    for (const side of sides) fields[side].placeholder = text('idPlaceholder');
    setFeedback(feedback);
    setLatestStatus(recentStatus);
    drawPickers();
    shown?.view.setLocale(getLocale());
    refresh();
  }

  launcher.addEventListener('click', open);
  action('close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    recentRequest++;
    retireResult();
    if (launcherFocus?.isConnected) launcherFocus.focus({ preventScroll: true });
    launcherFocus = undefined;
  });
  onAppearanceChange(() => shown?.view.refreshAppearance());
  onLocaleChange(localize);
  localize();
  return { refresh };
}
