import './research-observation-view.css';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import { hasWorkbenchHost as desktop } from './workbench-host';
import { marketPeriodLabel, type MarketSelection } from './market-feed';
import type { PineInputValue } from './pine';
import type { StoredRun } from './research-workspace';

export interface DraftObservationPreview {
  runId: string;
  draftId: string;
  draftRevision: number;
  name: string;
  market: MarketSelection;
  inputCount?: number;
  parameterValues?: { id: string; title: string; value: PineInputValue; overridden: boolean }[];
}

interface ObservationViewOptions {
  launcher: HTMLButtonElement;
  currentRun(): StoredRun | undefined;
  locked(): boolean;
  prepare(runId: string): Promise<DraftObservationPreview>;
  enable(preview: DraftObservationPreview): Promise<void>;
  openRules?(): void;
}

const messages = {
  title: ['前向观察', 'Forward observation'],
  launcher: ['观察此修订', 'Observe this revision'],
  close: ['关闭前向观察', 'Close forward observation'],
  review: ['确认启用此修订', 'Enable this revision'],
  cancel: ['取消', 'Cancel'],
  done: ['关闭', 'Close'],
  retry: ['重试读取', 'Retry loading'],
  rules: ['查看脚本提醒', 'View script alerts'],
  name: ['已保存的策略', 'Saved strategy'],
  revision: ['草稿修订', 'Draft revision'],
  draftId: ['草稿 ID', 'Draft ID'],
  run: ['来源回测', 'Source backtest'],
  symbol: ['标的', 'Symbol'],
  period: ['周期', 'Timeframe'],
  sessions: ['交易时段', 'Trade sessions'],
  all: ['全时段', 'All sessions'],
  regular: ['仅盘中', 'Regular session'],
  exchange: ['标的交易时段', 'Instrument session'],
  inputs: ['已保存参数覆盖', 'Saved input overrides'],
  effective: ['将使用的参数', 'Effective inputs'],
  defaults: ['脚本默认', 'Script default'],
  override: ['已保存修订值', 'Saved revision value'],
  scope: ['工作台运行并连接长桥时，按此修订保存的策略、参数和行情范围检查新确认的 K 线。',
    'While the workbench is running and connected to Longbridge, this saved revision and its inputs will check newly confirmed bars for the market selection above.'],
  baseline: ['连接后，首个新取得的已确认样本建立起点。从此之后的模拟入场和出场生成脚本提醒。',
    'The first fresh confirmed sample after connection establishes the baseline. Subsequent simulated entries and exits generate script alerts.'],
  simulation: ['观察只生成模拟成交提醒，不会发送实盘委托。',
    'Observation generates simulated-fill alerts only. It sends no live orders.'],
  loading: ['正在读取已保存的修订和行情范围…', 'Loading the saved revision and market selection…'],
  enabling: ['正在保存观察规则…', 'Saving the observation rule…'],
  saved: ['观察规则已保存。可在脚本提醒中查看状态或恢复已暂停的规则。',
    'The observation rule is saved. View its status or resume a paused rule in Script Alerts.'],
  stale: ['当前回测已切换。请重新打开前向观察并核对修订。', 'The displayed backtest changed. Reopen forward observation to confirm the revision.'],
  requiresRun: ['请选择一份来自草稿修订的已保存 Pine 回测。', 'Select a saved Pine backtest from a draft revision.'],
  integrity: ['草稿修订、回测或源码校验不匹配。请重新运行该修订并打开新报告。',
    'The draft revision, backtest, or source failed validation. Rerun the revision and open its new report.'],
  marketRequired: ['此回测缺少可用于前向观察的真实长桥行情范围。', 'This backtest has no supported Longbridge market selection for forward observation.'],
  simulatedTick: ['此回测使用了手动指定的最小变动价位，仅用于历史模拟。', 'The manually entered tick size applies to historical simulation only.'],
  temporaryInputs: ['本次回测临时修改了策略参数。保存这些参数到新修订并复跑，再发起观察。', 'This backtest used temporary strategy inputs. Save them to a revision and backtest it before observing.'],
  eventGate: ['事件开仓过滤仅支持历史研究，暂不能用于前向观察。', 'Event entry filters support historical research only.'],
  historicalCosts: ['本次回测使用了历史模拟的交易参数覆盖。使用脚本内置交易设置复跑后再发起观察。', 'This backtest used historical trading overrides. Rerun with the script’s trading settings before observing.'],
  previewFailed: ['暂时无法读取这份回测的观察信息，可重试。', 'Could not load observation details for this backtest. Try again.'],
  enableFailed: ['暂时无法保存观察规则，可重试。', 'Could not save the observation rule. Try again.'],
} as const;

type Message = keyof typeof messages;
type Phase = 'idle' | 'loading' | 'ready' | 'enabling' | 'saved' | 'error' | 'stale';
type RevisionKey = Pick<DraftObservationPreview, 'runId' | 'draftId' | 'draftRevision'>;
const fixedErrors: Record<string, Message> = {
  draftObservationRunRequired: 'requiresRun', draftObservationIntegrity: 'integrity', draftObservationMarketRequired: 'marketRequired',
  draftObservationEventGate: 'eventGate',
  draftObservationSimulatedTick: 'simulatedTick',
  draftObservationInputOverrides: 'temporaryInputs', draftObservationTradeOverrides: 'historicalCosts',
};
const label = (key: Message) => translateLabel(messages[key]);

function errorLabel(error: unknown, fallback: Message) {
  const code = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
  return Object.hasOwn(fixedErrors, code) ? fixedErrors[code] : fallback;
}

function keyOf(run?: StoredRun): RevisionKey | undefined {
  if (run?.id && run.draft_id && typeof run.draft_revision === 'number' && Number.isSafeInteger(run.draft_revision) && run.draft_revision > 0) {
    return { runId: run.id, draftId: run.draft_id, draftRevision: run.draft_revision };
  }
}

function sameRevision(left?: RevisionKey, right?: RevisionKey) {
  return Boolean(left && right && left.runId === right.runId && left.draftId === right.draftId && left.draftRevision === right.draftRevision);
}

function field(title: Message, value: string, { wide = false, code = false } = {}) {
  const row = document.createElement('div');
  if (wide) row.dataset.span = 'wide';
  const caption = document.createElement('dt');
  caption.textContent = label(title);
  const detail = document.createElement('dd');
  if (code) detail.append(document.createElement('code'));
  (detail.firstElementChild ?? detail).textContent = value;
  row.append(caption, detail);
  return row;
}

export function createResearchObservationView(options: ObservationViewOptions) {
  const { launcher } = options;
  launcher.dataset.i18nIgnore = '';
  const dialog = document.createElement('dialog');
  dialog.id = 'research-observation-dialog';
  dialog.className = 'research-observation-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'research-observation-title');
  dialog.innerHTML = `
    <header class="research-observation-header">
      <h2 id="research-observation-title" data-copy="title"></h2>
      <button class="button subtle" type="button" data-action="close">×</button>
    </header>
    <div class="research-observation-content">
      <dl class="research-observation-preview" hidden></dl>
      <div class="research-observation-notes" hidden>
        <p data-copy="scope"></p><p data-copy="baseline"></p><p data-copy="simulation"></p>
      </div>
      <p class="research-observation-status" role="status"></p>
    </div>
    <footer class="research-observation-actions">
      <button class="button subtle" type="button" data-action="cancel" data-copy="cancel"></button>
      <button class="button subtle" type="button" data-action="retry" data-copy="retry" hidden></button>
      <button class="button subtle" type="button" data-action="rules" data-copy="rules" hidden></button>
      <button class="button primary" type="button" data-action="enable" data-copy="review" hidden></button>
    </footer>`;
  document.body.append(dialog);
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', dialog.id);

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-action="${name}"]`);
  const details = find('.research-observation-preview');
  const status = find('.research-observation-status');
  let phase: Phase = 'idle';
  let selected: RevisionKey | undefined;
  let preview: DraftObservationPreview | undefined;
  let failure: Message | undefined;
  let returnFocus: HTMLElement | undefined;
  let nextAction: (() => void) | undefined;
  let generation = 0;

  function paintPreview() {
    details.hidden = !preview;
    find('.research-observation-notes').hidden = !preview;
    if (!preview) { details.replaceChildren(); return; }
    const { market } = preview;
    const sessions = market.tradeSessions === 'all' ? 'all' : market.tradeSessions === 'intraday' ? 'regular' : 'exchange';
    const rows = [field('name', preview.name), field('revision', String(preview.draftRevision)), field('symbol', market.symbol),
      field('period', t(marketPeriodLabel(market.period))), field('sessions', label(sessions))];
    if (typeof preview.inputCount === 'number') rows.push(field('inputs', new Intl.NumberFormat(getLocale()).format(preview.inputCount)));
    if (preview.parameterValues?.length) {
      const inputRow = field('effective', '', { wide: true });
      const entries = document.createElement('ul');
      for (const input of preview.parameterValues) {
        const entry = document.createElement('li');
        entry.textContent = `${input.title || input.id} · ${JSON.stringify(input.value)} · ${label(input.overridden ? 'override' : 'defaults')}`;
        entries.append(entry);
      }
      inputRow.querySelector('dd')!.append(entries);
      rows.push(inputRow);
    }
    rows.push(field('draftId', preview.draftId, { wide: true, code: true }), field('run', preview.runId, { wide: true, code: true }));
    details.replaceChildren(...rows);
  }

  function refresh() {
    const current = keyOf(options.currentRun());
    const locked = options.locked();
    launcher.hidden = !desktop || !current;
    launcher.disabled = locked;
    launcher.textContent = label('launcher');
    if (!dialog.open) return;
    if (phase !== 'saved' && phase !== 'enabling' && phase !== 'stale' && !sameRevision(selected, current)) {
      generation++;
      phase = 'stale';
      preview = undefined;
    }
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-copy]')) element.textContent = label(element.dataset.copy as Message);
    action('close').setAttribute('aria-label', label('close'));
    action('close').setAttribute('aria-disabled', String(phase === 'enabling'));
    action('cancel').setAttribute('aria-disabled', String(phase === 'enabling'));
    action('cancel').textContent = label(phase === 'saved' || phase === 'stale' ? 'done' : 'cancel');
    action('retry').hidden = phase !== 'error' || failure !== 'previewFailed';
    action('retry').setAttribute('aria-disabled', String(locked));
    action('enable').hidden = !preview || phase === 'saved' || phase === 'stale';
    action('enable').setAttribute('aria-disabled', String(locked || phase === 'loading' || phase === 'enabling'));
    action('rules').hidden = phase !== 'saved' || !options.openRules;
    dialog.dataset.phase = phase;
    dialog.setAttribute('aria-busy', String(phase === 'loading' || phase === 'enabling'));
    const notice = phase === 'error' ? failure : phase === 'loading' || phase === 'enabling' || phase === 'saved' || phase === 'stale' ? phase : undefined;
    const message = notice ? label(notice) : '';
    if (status.textContent !== message) status.textContent = message;
    status.dataset.tone = phase === 'error' || phase === 'stale' ? 'error' : phase === 'saved' ? 'success' : '';
    paintPreview();
  }

  async function prepare() {
    const origin = selected;
    if (!origin) return;
    const request = ++generation;
    phase = 'loading';
    failure = undefined;
    refresh();
    try {
      const prepared = await options.prepare(origin.runId);
      if (request !== generation || !dialog.open) return;
      if (!sameRevision(origin, keyOf(options.currentRun()))) { refresh(); return; }
      if (!sameRevision(prepared, origin)) throw new Error('draftObservationIntegrity');
      preview = prepared;
      phase = 'ready';
    } catch (error) {
      if (request !== generation || !dialog.open) return;
      failure = errorLabel(error, 'previewFailed');
      phase = 'error';
    }
    refresh();
  }

  function open(opener?: HTMLElement) {
    const origin = keyOf(options.currentRun());
    if (!desktop || !origin || options.locked() || dialog.open || document.querySelector('dialog[open]')) return false;
    returnFocus = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : launcher);
    selected = origin;
    preview = undefined;
    nextAction = undefined;
    dialog.showModal();
    void prepare();
    action('cancel').focus();
    return true;
  }

  action('enable').onclick = async () => {
    if (!preview || action('enable').getAttribute('aria-disabled') === 'true') return;
    if (!sameRevision(preview, keyOf(options.currentRun()))) { refresh(); return; }
    const confirmed = preview;
    phase = 'enabling';
    failure = undefined;
    refresh();
    try {
      await options.enable(confirmed);
      phase = 'saved';
    } catch (error) {
      failure = errorLabel(error, 'enableFailed');
      if (failure !== 'enableFailed') preview = undefined;
      phase = 'error';
    }
    refresh();
    if (phase === 'saved') (action('rules').hidden ? action('cancel') : action('rules')).focus();
  };
  action('retry').onclick = () => {
    if (!action('retry').hidden && action('retry').getAttribute('aria-disabled') !== 'true') void prepare();
  };
  const close = () => { if (phase !== 'enabling') dialog.close(); };
  action('close').onclick = action('cancel').onclick = close;
  action('rules').onclick = () => {
    if (phase !== 'saved') return;
    nextAction = options.openRules;
    close();
  };
  dialog.addEventListener('cancel', (event) => { if (phase === 'enabling') event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    generation++;
    const follow = nextAction;
    nextAction = undefined;
    if (returnFocus?.isConnected && !returnFocus.hidden) returnFocus.focus({ preventScroll: true });
    returnFocus = undefined;
    follow?.();
  });
  launcher.addEventListener('click', () => open(launcher));
  onLocaleChange(refresh);
  refresh();
  return { open, refresh };
}
