import './script-alerts-view.css';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import { marketPeriodLabel, type MarketSelection } from './market-feed';
import { isCustomMarketPeriod, marketPeriodSeconds } from './market-periods';
import type {
  ScriptAlertCandidate, ScriptAlertCondition, ScriptAlertDraft, ScriptAlertEvent, ScriptAlertMonitorState, ScriptAlertRule,
  ScriptAlertSnapshot,
} from './script-alerts';

const messages = {
  title: ['脚本提醒', 'Script alerts'],
  close: ['关闭脚本提醒', 'Close script alerts'],
  rules: ['规则', 'Rules'],
  history: ['触发记录', 'History'],
  new: ['新建提醒', 'New alert'],
  refresh: ['刷新', 'Refresh'],
  help: ['工作台运行并连接长桥时监控已启用的规则。暂停规则可停止监控。',
    'The running workbench monitors enabled rules while connected to Longbridge. Pause a rule to stop monitoring it.'],
  frozen: ['提醒按创建时保存的脚本和参数运行。',
    'Alerts use the script and inputs saved at creation.'],
  script: ['图表脚本', 'Chart script'],
  chooseScript: ['选择指标或策略', 'Choose an indicator or strategy'],
  indicator: ['指标', 'Indicator'],
  strategy: ['策略', 'Strategy'],
  regular: ['仅盘中', 'Regular session'],
  all: ['全时段', 'All sessions'],
  mode: ['提醒来源', 'Alert source'],
  timing: ['计算时机', 'Evaluation timing'],
  timingRealtime: ['盘中实时', 'Real time'],
  timingAtClose: ['收盘确认', 'Bar close'],
  realtimeHelp: ['使用长桥盘中推送。信号可能在收盘前变化，每条规则每根 K 线最多提醒一次。',
    'Uses live Longbridge updates. Signals can change before the close. Each rule alerts at most once per bar.'],
  modePlot: ['指标数值', 'Indicator value'],
  modeNamed: ['Pine 命名条件', 'Named Pine condition'],
  modeCalls: ['任意 alert() 调用', 'Any alert() call'],
  modeFills: ['模拟成交', 'Simulated fills'],
  modeCombined: ['模拟成交或 alert() 调用', 'Simulated fills or alert() calls'],
  plot: ['指标输出', 'Indicator output'],
  condition: ['触发条件', 'Trigger condition'],
  threshold: ['阈值', 'Threshold'],
  fills: ['模拟成交类型', 'Simulated fill type'],
  namedCondition: ['Pine 条件', 'Pine condition'],
  pineHelp: ['提醒检查已确认 K 线的收盘计算。同一提醒在每根 K 线上最多生成一条记录，可包含多条 Pine 消息。',
    'Alerts evaluate at the close of confirmed bars. Each rule records at most one event per bar, which may contain multiple Pine messages.'],
  frequency: ['触发频率', 'Frequency'],
  once: ['单次', 'Once'],
  repeating: ['重复', 'Repeating'],
  onceInfo: ['触发后停止。', 'Stops after the first trigger.'],
  repeatingInfo: ['每根符合条件的 K 线最多触发一次。', 'Fires at most once for each matching bar.'],
  expires: ['到期时间（可选，本机时区）', 'Expiration (optional, local time)'],
  create: ['创建提醒', 'Create alert'],
  cancel: ['返回', 'Back'],
  pause: ['暂停', 'Pause'],
  resume: ['恢复', 'Resume'],
  delete: ['删除', 'Delete'],
  confirm: ['删除', 'Delete'],
  confirmMessage: ['删除此提醒？', 'Delete this alert?'],
  keep: ['保留', 'Keep'],
  active: ['已启用', 'Active'],
  paused: ['已暂停', 'Paused'],
  triggered: ['已触发', 'Triggered'],
  expired: ['已到期', 'Expired'],
  crossesAbove: ['上穿', 'Crosses above'],
  crossesBelow: ['下穿', 'Crosses below'],
  above: ['高于', 'Above'],
  below: ['低于', 'Below'],
  any: ['任意模拟成交', 'Any simulated fill'],
  entry: ['模拟入场成交', 'Simulated entry fill'],
  exit: ['模拟出场成交', 'Simulated exit fill'],
  entered: ['入场', 'Entry'],
  exited: ['出场', 'Exit'],
  chart: ['打开图表', 'Open chart'],
  recorded: ['触发时间', 'Triggered'],
  bar: ['K 线时间', 'Bar time'],
  checked: ['上次检查 K 线', 'Last bar checked'],
  last: ['最近触发', 'Last trigger'],
  expiration: ['到期', 'Expires'],
  observed: ['实际值', 'Observed value'],
  simulated: ['模拟成交', 'Simulated fills'],
  pineMessages: ['Pine 消息', 'Pine messages'],
  observationRevision: ['前向观察 · 草稿修订 {revision}', 'Forward observation · draft revision {revision}'],
  observationRun: ['来源回测', 'Source backtest'],
  observationDraft: ['草稿 ID', 'Draft ID'],
  noRules: ['还没有脚本提醒。', 'No script alerts yet.'],
  noEvents: ['还没有脚本提醒的触发记录。', 'No script alert history yet.'],
  noScripts: ['当前长桥图表没有可创建提醒的已运行脚本。', 'No running script on the current Longbridge chart is available for an alert.'],
  noSources: ['此脚本暂无可用于提醒的数值输出或 Pine 条件。', 'This script has no numeric outputs or Pine conditions available for alerts.'],
  choose: ['请选择当前图表上的指标或策略。', 'Choose an indicator or strategy from the current chart.'],
  invalidThreshold: ['请输入有效的数值阈值。', 'Enter a valid numeric threshold.'],
  invalidExpiry: ['到期时间必须晚于当前时间。', 'Expiration must be in the future.'],
  reading: ['正在读取脚本提醒…', 'Loading script alerts…'],
  saving: ['正在保存…', 'Saving…'],
  readError: ['无法读取脚本提醒，可刷新重试。', 'Could not load script alerts. Refresh to try again.'],
  writeError: ['无法保存提醒，请确认图表和脚本后重试。', 'Could not save the alert. Check the chart and script and try again.'],
  actionError: ['操作失败，请刷新后重试。', 'Could not update the alert. Refresh and try again.'],
  saved: ['脚本提醒已创建。', 'Script alert created.'],
  pausedNotice: ['提醒已暂停。', 'Alert paused.'],
  resumedNotice: ['提醒已恢复。', 'Alert resumed.'],
  deletedNotice: ['提醒已删除。', 'Alert deleted.'],
  idleMonitor: ['当前没有启用的脚本提醒。', 'No script alerts are active.'],
  watchingMonitor: ['正在监控长桥行情。', 'Monitoring Longbridge market data.'],
  unavailableMonitor: ['暂时无法完成监控。请检查长桥连接、行情权限或交易时段。', 'Monitoring is temporarily unavailable. Check the Longbridge connection, data permissions, or trading sessions.'],
  notifications: ['系统通知', 'System notifications'],
  notificationsOn: ['开启系统通知', 'Enable system notifications'],
  notificationsOff: ['关闭系统通知', 'Disable system notifications'],
  notificationsShared: ['此开关控制提醒的系统通知。', 'This setting controls system alert notifications.'],
  notificationsFailed: ['无法更新系统通知设置。', 'Could not update the notification setting.'],
  noticeHistory: ['查看记录', 'View history'],
  noticeDismiss: ['关闭提醒消息', 'Dismiss notification'],
} as const;

type Message = keyof typeof messages;
type Page = 'rules' | 'history' | 'create';
type PlotCondition = Extract<ScriptAlertCondition, { kind: 'plot' }>;
type FillCondition = Extract<ScriptAlertCondition, { kind: 'fills' }>;
type AlertMode = 'modePlot' | 'modeNamed' | 'modeCalls' | 'modeFills' | 'modeCombined';

const comparisons: PlotCondition['comparison'][] = ['crossesAbove', 'crossesBelow', 'above', 'below'];
const fillActions: FillCondition['action'][] = ['any', 'entry', 'exit'];
const frequencies: ScriptAlertDraft['frequency'][] = ['once', 'repeating'];
const label = (key: Message) => translateLabel(messages[key]);
const observationLabel = (revision: number) => translateLabel(messages.observationRevision, undefined, { revision });

interface ScriptAlertsViewOptions {
  list(): Promise<ScriptAlertSnapshot>;
  create(draft: ScriptAlertDraft): Promise<unknown>;
  pause(id: ScriptAlertRule['id'], paused: boolean): Promise<unknown>;
  remove(id: ScriptAlertRule['id']): Promise<unknown>;
  openChart?(selection: MarketSelection): void;
  chartScripts(): readonly ScriptAlertCandidate[];
  notificationsEnabled?(): Promise<boolean>;
  requestNotifications?(enabled: boolean): Promise<boolean>;
}

function node<K extends keyof HTMLElementTagNameMap>(name: K, className = '', text = '') {
  const result = document.createElement(name);
  result.className = className;
  result.textContent = text;
  return result;
}

function marketLabel(market: MarketSelection) {
  return [market.symbol, t(marketPeriodLabel(market.period)),
    market.tradeSessions && label(market.tradeSessions === 'all' ? 'all' : 'regular')].filter(Boolean).join(' · ');
}

function numberLabel(value: number) {
  return new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 12 }).format(value);
}

function conditionLabel(condition: ScriptAlertCondition) {
  switch (condition.kind) {
    case 'plot': return [condition.plot, label(condition.comparison), numberLabel(condition.threshold)].join(' · ');
    case 'fills': return label(condition.action);
    case 'alertcondition': return `${label('namedCondition')} · ${condition.title}`;
    case 'alertCalls': return label(condition.includeFills ? 'modeCombined' : 'modeCalls');
  }
}

function dateLabel(value: number) {
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(value * 1000);
}

function setOptions<T extends Message>(select: HTMLSelectElement, keys: readonly T[]) {
  const saved = select.value;
  select.replaceChildren(...keys.map((key) => new Option(label(key), key)));
  if (keys.includes(saved as T)) select.value = saved;
}

function availableModes(candidate?: ScriptAlertCandidate, realtime = false): AlertMode[] {
  if (!candidate) return [];
  if (candidate.kind === 'strategy') {
    if (realtime) return candidate.hasAlertCalls ? ['modeCalls'] : [];
    return candidate.hasAlertCalls ? ['modeFills', 'modeCalls', 'modeCombined'] : ['modeFills'];
  }
  const modes: AlertMode[] = [];
  if (candidate.plots.length) modes.push('modePlot');
  if (candidate.alertConditions?.length) modes.push('modeNamed');
  if (candidate.hasAlertCalls) modes.push('modeCalls');
  return modes;
}

function supportsRealtime(candidate?: ScriptAlertCandidate) {
  const period = candidate?.selection.period;
  return Boolean(period && !isCustomMarketPeriod(period) && marketPeriodSeconds(period) < 86_400
    && availableModes(candidate, true).length);
}

function setNamedConditions(select: HTMLSelectElement, conditions: NonNullable<ScriptAlertCandidate['alertConditions']>) {
  const saved = select.value;
  const counts = new Map<string, number>();
  for (const { title } of conditions) counts.set(title, (counts.get(title) ?? 0) + 1);
  const seen = new Map<string, number>();
  select.replaceChildren(...conditions.map(({ id, title }) => {
    const order = (seen.get(title) ?? 0) + 1;
    seen.set(title, order);
    return new Option(counts.get(title)! > 1 ? `${title} (${order})` : title, id);
  }));
  if (conditions.some(({ id }) => id === saved)) select.value = saved;
}

function renderMessages(values: readonly string[] | undefined, scrollable = false) {
  if (!values?.length) return;
  const group = node('div', 'script-alerts-messages');
  const title = label('pineMessages');
  const items = node('ul', 'script-alerts-message-list');
  if (scrollable) items.tabIndex = 0;
  items.setAttribute('aria-label', title);
  items.append(...values.map((message) => node('li', '', message)));
  group.append(node('span', 'script-alerts-message-label', title), items);
  return group;
}

export function createScriptAlertsView(launcher: HTMLButtonElement, options: ScriptAlertsViewOptions) {
  const dialog = node('dialog', 'script-alerts-dialog');
  dialog.id = 'script-alerts-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'script-alerts-title');
  dialog.innerHTML = `
    <header class="script-alerts-header">
      <h2 id="script-alerts-title" data-label="title"></h2>
      <button class="button subtle script-alerts-close" data-action="close" type="button">×</button>
    </header>
    <div class="script-alerts-context">
      <p class="script-alerts-monitor" role="status" hidden></p>
      <p class="script-alerts-help" data-label="help"></p>
    </div>
    <div class="script-alerts-manage">
      <div class="script-alerts-nav" role="group">
        <button class="button subtle" data-action="rules" data-label="rules" type="button"></button>
        <button class="button subtle" data-action="history" data-label="history" type="button"></button>
        <button class="button subtle" data-action="refresh" data-label="refresh" type="button"></button>
        <button class="button subtle" data-action="notifications" data-label="notifications" type="button" hidden></button>
        <button class="button primary" data-action="new" data-label="new" type="button"></button>
      </div>
      <ul class="script-alerts-list"></ul>
      <p class="script-alerts-empty" hidden></p>
    </div>
    <form class="script-alerts-form" hidden novalidate>
      <div class="script-alerts-field">
        <label for="script-alert-script" data-label="script"></label>
        <select id="script-alert-script"></select>
        <p class="script-alerts-market"></p>
      </div>
      <div class="script-alerts-field">
        <label for="script-alert-timing" data-label="timing"></label>
        <select id="script-alert-timing" aria-describedby="script-alert-realtime-help"></select>
        <p id="script-alert-realtime-help" class="script-alerts-help" data-label="realtimeHelp" hidden></p>
      </div>
      <div class="script-alerts-field script-alerts-mode" hidden>
        <label for="script-alert-mode" data-label="mode"></label>
        <select id="script-alert-mode"></select>
      </div>
      <div class="script-alerts-plot">
        <div class="script-alerts-field">
          <label for="script-alert-plot" data-label="plot"></label>
          <select id="script-alert-plot"></select>
        </div>
        <div class="script-alerts-field">
          <label for="script-alert-comparison" data-label="condition"></label>
          <select id="script-alert-comparison"></select>
        </div>
        <div class="script-alerts-field">
          <label for="script-alert-threshold" data-label="threshold"></label>
          <input id="script-alert-threshold" type="number" step="any">
        </div>
      </div>
      <div class="script-alerts-field script-alerts-fills" hidden>
        <label for="script-alert-fills" data-label="fills"></label>
        <select id="script-alert-fills"></select>
      </div>
      <div class="script-alerts-field script-alerts-named" hidden>
        <label for="script-alert-condition" data-label="namedCondition"></label>
        <select id="script-alert-condition" aria-describedby="script-alert-pine-help"></select>
      </div>
      <p id="script-alert-pine-help" class="script-alerts-help" data-label="pineHelp" hidden></p>
      <div class="script-alerts-field">
        <label for="script-alert-frequency" data-label="frequency"></label>
        <select id="script-alert-frequency"></select>
        <p class="script-alerts-help script-alerts-frequency-help"></p>
      </div>
      <div class="script-alerts-field">
        <label for="script-alert-expiry" data-label="expires"></label>
        <input id="script-alert-expiry" type="datetime-local">
      </div>
      <p class="script-alerts-help" data-label="frozen"></p>
      <p class="script-alerts-form-note" role="status" hidden></p>
      <div class="script-alerts-form-actions">
        <button class="button subtle" type="button" data-action="cancel" data-label="cancel"></button>
        <button class="button primary" type="submit" data-label="create"></button>
      </div>
    </form>
    <p class="script-alerts-status" role="status"></p>`;
  document.body.append(dialog);
  const notices = node('aside', 'script-alerts-notices');
  notices.dataset.i18nIgnore = '';
  notices.setAttribute('aria-live', 'polite');
  notices.setAttribute('aria-relevant', 'additions');
  document.body.append(notices);
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', dialog.id);

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-action="${name}"]`);
  const manage = find('.script-alerts-manage');
  const list = find<HTMLUListElement>('.script-alerts-list');
  const empty = find('.script-alerts-empty');
  const form = find<HTMLFormElement>('form');
  const script = find<HTMLSelectElement>('#script-alert-script');
  const timing = find<HTMLSelectElement>('#script-alert-timing');
  const mode = find<HTMLSelectElement>('#script-alert-mode');
  const named = find<HTMLSelectElement>('#script-alert-condition');
  const plot = find<HTMLSelectElement>('#script-alert-plot');
  const comparison = find<HTMLSelectElement>('#script-alert-comparison');
  const threshold = find<HTMLInputElement>('#script-alert-threshold');
  const fills = find<HTMLSelectElement>('#script-alert-fills');
  const frequency = find<HTMLSelectElement>('#script-alert-frequency');
  const expiry = find<HTMLInputElement>('#script-alert-expiry');
  const draftMarket = find('form .script-alerts-market');
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const status = find('.script-alerts-status');
  const formNote = find('.script-alerts-form-note');
  const monitor = find('.script-alerts-monitor');

  let page: Page = 'rules';
  let snapshot: ScriptAlertSnapshot = { rules: [], events: [] };
  let candidates: readonly ScriptAlertCandidate[] = [];
  let opener: HTMLElement | undefined;
  let confirmId: ScriptAlertRule['id'] | undefined;
  let request = 0;
  let reading = false;
  let readAgain = false;
  let writing = false;
  let monitorState: ScriptAlertMonitorState | undefined;
  let notifications: boolean | undefined;
  let notificationBusy = false;
  const noticedEvents = new Set<number>();
  const expandedLineages = new Set<string>();
  let feedback: Message | undefined;
  let invalid: HTMLInputElement | HTMLSelectElement | undefined;

  const chosen = () => candidates.find((candidate) => candidate.id === script.value);

  function button(text: Message, callback: () => void, kind: string, id?: ScriptAlertRule['id']) {
    const control = node('button', 'button subtle', label(text));
    control.type = 'button';
    control.dataset.rowAction = kind;
    if (id !== undefined) control.dataset.ruleId = String(id);
    control.setAttribute('aria-disabled', String(writing));
    control.onclick = () => { if (!writing) callback(); };
    return control;
  }

  function stamp(title: Message, value?: number | null) {
    if (value == null || !Number.isFinite(value) || !Number.isFinite(new Date(value * 1000).getTime())) return;
    const result = node('span', '', `${label(title)} `);
    const time = node('time', '', dateLabel(value));
    time.dateTime = new Date(value * 1000).toISOString();
    result.append(time);
    return result;
  }

  function renderTimes(row: HTMLElement, fields: ReturnType<typeof stamp>[]) {
    const time = node('div', 'script-alerts-times');
    time.append(...fields.filter((field): field is HTMLSpanElement => Boolean(field)));
    if (time.childElementCount) row.append(time);
  }

  function chartAction(market: MarketSelection, id?: ScriptAlertRule['id']) {
    return button('chart', () => { dialog.close(); options.openChart?.(market); }, 'chart', id);
  }

  function renderLineage(origin: NonNullable<ScriptAlertRule['draftOrigin']>, key: string) {
    const source = node('details', 'script-alerts-lineage');
    source.dataset.lineage = key;
    source.open = expandedLineages.has(key);
    source.append(node('summary', '', observationLabel(origin.draftRevision)));
    const details = node('dl');
    for (const [title, value] of [['observationRun', origin.runId], ['observationDraft', origin.draftId]] as const) {
      const row = node('div');
      const detail = node('dd');
      detail.append(node('code', '', value));
      row.append(node('dt', '', label(title)), detail);
      details.append(row);
    }
    source.append(details);
    return source;
  }

  function renderRule(rule: ScriptAlertRule) {
    const row = node('li', 'script-alerts-row');
    const heading = node('div', 'script-alerts-row-heading');
    const state = node('span', 'script-alerts-badge', label(rule.status));
    state.dataset.state = rule.status;
    heading.append(node('strong', '', rule.scriptName), state);
    row.append(heading, node('p', 'script-alerts-market', marketLabel(rule.market)),
      node('p', 'script-alerts-rule-detail', `${label(rule.realtime ? 'timingRealtime' : 'timingAtClose')} · ${conditionLabel(rule.condition)} · ${label(rule.frequency)}`));
    if (rule.draftOrigin) row.append(renderLineage(rule.draftOrigin, `rule-${rule.id}`));
    renderTimes(row, [stamp('expiration', rule.expiresAt), stamp('checked', rule.lastBarTime), stamp('last', rule.lastTriggeredAt)]);
    const actions = node('div', 'script-alerts-row-actions');
    if (options.openChart) actions.append(chartAction(rule.market, rule.id));
    if (confirmId === rule.id) {
      actions.append(node('span', 'script-alerts-delete-question', label('confirmMessage')),
        button('confirm', () => { void mutate(() => options.remove(rule.id), 'deletedNotice'); }, 'confirm', rule.id),
        button('keep', () => { confirmId = undefined; renderList(); focusRow(rule.id, 'delete'); }, 'keep', rule.id));
    } else {
      if (rule.status === 'active' || rule.status === 'paused') {
        const paused = rule.status === 'active';
        actions.append(button(paused ? 'pause' : 'resume', () => {
          void mutate(() => options.pause(rule.id, paused), paused ? 'pausedNotice' : 'resumedNotice');
        }, 'pause-resume', rule.id));
      }
      actions.append(button('delete', () => {
        confirmId = rule.id;
        renderList();
        focusRow(rule.id, 'confirm');
      }, 'delete', rule.id));
    }
    row.append(actions);
    return row;
  }

  function renderEvent(event: ScriptAlertSnapshot['events'][number]) {
    const row = node('li', 'script-alerts-row');
    row.append(node('strong', '', event.scriptName), node('p', 'script-alerts-market', marketLabel(event.market)),
      node('p', 'script-alerts-rule-detail', `${label(event.realtime ? 'timingRealtime' : 'timingAtClose')} · ${conditionLabel(event.condition)}`));
    if (event.draftOrigin) row.append(renderLineage(event.draftOrigin, `event-${event.id}`));
    if (event.value != null && Number.isFinite(event.value)) {
      row.append(node('p', 'script-alerts-observed', `${label('observed')} ${numberLabel(event.value)}`));
    }
    if (event.fills?.length) {
      const formatted = event.fills.map((fill) => fill.replace(/^(entry|exit) /,
        (_, side: string) => `${label(side === 'entry' ? 'entered' : 'exited')} `));
      row.append(node('p', 'script-alerts-observed', `${label('simulated')} · ${formatted.join(' · ')}`));
    }
    const pineMessages = renderMessages(event.messages);
    if (pineMessages) row.append(pineMessages);
    renderTimes(row, [stamp('recorded', event.triggeredAt), stamp('bar', event.barTime)]);
    if (options.openChart) {
      const actions = node('div', 'script-alerts-row-actions');
      actions.append(chartAction(event.market));
      row.append(actions);
    }
    return row;
  }

  function focusRow(id: ScriptAlertRule['id'], kind: string) {
    const control = [...list.querySelectorAll<HTMLButtonElement>('[data-row-action]')]
      .find((item) => item.dataset.ruleId === String(id) && item.dataset.rowAction === kind);
    control?.focus();
  }

  function renderList() {
    manage.hidden = page === 'create';
    form.hidden = page !== 'create';
    if (page === 'create') return;
    action('rules').setAttribute('aria-pressed', String(page === 'rules'));
    action('history').setAttribute('aria-pressed', String(page === 'history'));
    const active = document.activeElement instanceof HTMLButtonElement && list.contains(document.activeElement)
      ? document.activeElement.dataset : undefined;
    const activeLineage = list.contains(document.activeElement) ? document.activeElement?.closest<HTMLElement>('[data-lineage]')?.dataset.lineage : undefined;
    for (const lineage of list.querySelectorAll<HTMLDetailsElement>('[data-lineage]')) {
      const key = lineage.dataset.lineage!;
      if (lineage.open) expandedLineages.add(key);
      else expandedLineages.delete(key);
    }
    const entries = page === 'rules' ? snapshot.rules.map(renderRule) : snapshot.events.map(renderEvent);
    list.setAttribute('aria-label', label(page));
    list.setAttribute('aria-busy', String(reading));
    list.replaceChildren(...entries);
    empty.hidden = entries.length > 0 || reading || feedback === 'readError';
    empty.textContent = label(page === 'rules' ? 'noRules' : 'noEvents');
    if (active?.ruleId !== undefined && active.rowAction) focusRow(Number(active.ruleId), active.rowAction);
    if (activeLineage) list.querySelector<HTMLElement>(`[data-lineage="${activeLineage}"] summary`)?.focus({ preventScroll: true });
  }

  function renderFeedback() {
    const message = writing ? 'saving' : feedback ?? (reading ? 'reading' : undefined);
    const text = message ? label(message) : '';
    if (status.textContent !== text) status.textContent = text;
    status.dataset.error = String(message === 'readError' || message === 'writeError' || message === 'actionError'
      || message === 'notificationsFailed');
    action('refresh').setAttribute('aria-disabled', String(reading || writing));
    action('new').setAttribute('aria-disabled', String(writing));
  }

  function renderMonitor() {
    monitor.hidden = !monitorState;
    const message = monitorState === 'watching' ? 'watchingMonitor' : monitorState === 'idle' ? 'idleMonitor' : 'unavailableMonitor';
    const text = monitorState ? label(message) : '';
    if (monitor.textContent !== text) monitor.textContent = text;
    monitor.dataset.state = monitorState ?? '';
  }

  function renderNotifications() {
    const toggle = action('notifications');
    toggle.hidden = !options.notificationsEnabled || !options.requestNotifications;
    toggle.textContent = label(notifications === true ? 'notificationsOff' : notifications === false ? 'notificationsOn' : 'notifications');
    toggle.title = label('notificationsShared');
    toggle.setAttribute('aria-pressed', String(notifications === true));
    toggle.setAttribute('aria-disabled', String(notifications === undefined || notificationBusy));
  }

  async function readNotifications() {
    if (!options.notificationsEnabled || !options.requestNotifications || notificationBusy) return;
    notificationBusy = true;
    renderNotifications();
    try { notifications = await options.notificationsEnabled(); }
    catch { /* The last known application preference remains visible. */ }
    finally { notificationBusy = false; renderNotifications(); }
  }

  async function toggleNotifications() {
    if (!options.requestNotifications || notificationBusy || notifications === undefined) return;
    const wanted = !notifications;
    notificationBusy = true;
    renderNotifications();
    try {
      notifications = await options.requestNotifications(wanted);
      feedback = notifications === wanted ? undefined : 'notificationsFailed';
    } catch {
      feedback = 'notificationsFailed';
    } finally {
      notificationBusy = false;
      renderNotifications();
      renderFeedback();
    }
  }

  async function reload() {
    if (reading) { readAgain = true; return; }
    const readingId = ++request;
    reading = true;
    if (feedback === 'readError') feedback = undefined;
    renderFeedback();
    list.setAttribute('aria-busy', 'true');
    try {
      const result = await options.list();
      if (readingId !== request || !dialog.open) return;
      snapshot = result;
    } catch {
      if (readingId === request) feedback = 'readError';
    } finally {
      if (readingId === request) {
        reading = false;
        renderList();
        renderFeedback();
        if (readAgain) {
          readAgain = false;
          if (dialog.open) void reload();
        }
      }
    }
  }

  async function mutate(write: () => Promise<unknown>, success: Message) {
    if (writing) return;
    writing = true;
    feedback = undefined;
    renderList();
    renderFeedback();
    try {
      await write();
      if (!dialog.open) return;
      confirmId = undefined;
      feedback = success;
      await reload();
    } catch {
      feedback = 'actionError';
    } finally {
      writing = false;
      if (dialog.open) { renderList(); renderFeedback(); }
    }
  }

  function updateForm() {
    const candidate = chosen();
    const supportsLive = supportsRealtime(candidate);
    setOptions(timing, supportsLive ? ['timingRealtime', 'timingAtClose'] : ['timingAtClose']);
    timing.disabled = !supportsLive;
    const realtime = timing.value === 'timingRealtime';
    const modes = availableModes(candidate, realtime);
    setOptions(mode, modes);
    setNamedConditions(named, candidate?.alertConditions ?? []);
    const currentPlot = plot.value;
    plot.replaceChildren(...[...new Set(candidate?.plots ?? [])].map((key) => new Option(key, key)));
    if (candidate?.plots.includes(currentPlot)) plot.value = currentPlot;
    draftMarket.textContent = candidate ? marketLabel(candidate.selection) : '';
    find('.script-alerts-mode').hidden = !modes.length;
    find('.script-alerts-plot').hidden = mode.value !== 'modePlot';
    find('.script-alerts-fills').hidden = mode.value !== 'modeFills';
    find('.script-alerts-named').hidden = mode.value !== 'modeNamed';
    find('#script-alert-realtime-help').hidden = !realtime;
    find('#script-alert-pine-help').hidden = realtime || (mode.value !== 'modeNamed' && mode.value !== 'modeCalls'
      && mode.value !== 'modeCombined');
    const warning = !candidates.length ? 'noScripts' : !candidate ? 'choose'
      : !modes.length ? 'noSources' : undefined;
    formNote.hidden = !warning;
    formNote.textContent = warning ? label(warning) : '';
    submit.disabled = writing || Boolean(warning);
    find('.script-alerts-frequency-help').textContent = label(frequency.value === 'once' ? 'onceInfo' : 'repeatingInfo');
  }

  function setCandidate(selected: string) {
    script.replaceChildren(new Option(label('chooseScript'), ''), ...candidates.map((item) =>
      new Option(`${label(item.kind)} · ${item.name}`, item.id)));
    script.value = candidates.some(({ id }) => id === selected) ? selected : '';
    updateForm();
  }

  function openForm(scriptId?: string) {
    page = 'create';
    feedback = undefined;
    candidates = options.chartScripts();
    form.reset();
    timing.value = '';
    mode.value = '';
    clearInvalid();
    setCandidate(scriptId ?? candidates[0]?.id ?? '');
    frequency.value = timing.value === 'timingRealtime' ? 'repeating' : 'once';
    updateForm();
    renderList();
    renderFeedback();
    (candidates.length ? script : action('cancel')).focus();
  }

  function clearInvalid() {
    invalid?.removeAttribute('aria-invalid');
    invalid = undefined;
  }

  function formError(message: Message, field: HTMLInputElement | HTMLSelectElement) {
    clearInvalid();
    invalid = field;
    field.setAttribute('aria-invalid', 'true');
    feedback = message;
    renderFeedback();
    field.focus();
  }

  function localize() {
    for (const control of dialog.querySelectorAll<HTMLElement>('[data-label]')) {
      control.textContent = label(control.dataset.label as Message);
    }
    action('close').setAttribute('aria-label', label('close'));
    find('.script-alerts-nav').setAttribute('aria-label', label('title'));
    setOptions(comparison, comparisons);
    setOptions(fills, fillActions);
    const savedFrequency = frequency.value;
    setOptions(frequency, frequencies);
    if (!savedFrequency) frequency.value = 'once';
    if (page === 'create') setCandidate(script.value);
    renderList();
    renderFeedback();
    renderMonitor();
    renderNotifications();
  }

  function formCondition(candidate: ScriptAlertCandidate): ScriptAlertCondition | undefined {
    const selected = mode.value as AlertMode;
    if (!availableModes(candidate, timing.value === 'timingRealtime').includes(selected)) return;
    switch (selected) {
      case 'modePlot': {
        const value = threshold.valueAsNumber;
        if (!Number.isFinite(value)) {
          formError('invalidThreshold', threshold);
          return;
        }
        if (!candidate.plots.includes(plot.value)) return;
        return { kind: 'plot', plot: plot.value, comparison: comparison.value as PlotCondition['comparison'], threshold: value };
      }
      case 'modeFills': return { kind: 'fills', action: fills.value as FillCondition['action'] };
      case 'modeNamed': {
        const condition = candidate.alertConditions?.find(({ id }) => id === named.value);
        if (condition) return { kind: 'alertcondition', conditionId: condition.id, title: condition.title };
        return;
      }
      case 'modeCalls': return { kind: 'alertCalls' };
      case 'modeCombined': return { kind: 'alertCalls', includeFills: true };
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (writing || page !== 'create') return;
    const candidate = chosen();
    if (!candidate) return formError('choose', script);
    const expiryTime = expiry.value ? Math.floor(new Date(expiry.value).getTime() / 1000) : undefined;
    if (expiryTime !== undefined && (!Number.isFinite(expiryTime) || expiryTime * 1000 <= Date.now())) {
      return formError('invalidExpiry', expiry);
    }
    const condition = formCondition(candidate);
    if (!condition) return;
    const draft: ScriptAlertDraft = {
      scriptId: candidate.id, selection: candidate.selection, condition,
      frequency: frequency.value as ScriptAlertDraft['frequency'], expiresAt: expiryTime,
      realtime: timing.value === 'timingRealtime',
    };
    clearInvalid();
    writing = true;
    feedback = undefined;
    updateForm();
    renderFeedback();
    try {
      await options.create(draft);
      if (!dialog.open) return;
      page = 'rules';
      feedback = 'saved';
      renderList();
      action('new').focus();
      await reload();
    } catch {
      feedback = 'writeError';
    } finally {
      writing = false;
      if (dialog.open) { updateForm(); renderList(); renderFeedback(); }
    }
  });
  form.addEventListener('input', () => {
    if (invalid) { clearInvalid(); feedback = undefined; renderFeedback(); }
  });
  script.addEventListener('change', () => { updateForm(); });
  timing.addEventListener('change', () => { updateForm(); });
  mode.addEventListener('change', () => { updateForm(); });
  frequency.addEventListener('change', () => { updateForm(); });
  action('new').onclick = () => { if (!writing) openForm(); };
  action('refresh').onclick = () => {
    if (!reading && !writing) {
      void reload();
      void readNotifications();
    }
  };
  action('notifications').onclick = () => { void toggleNotifications(); };
  action('rules').onclick = () => { page = 'rules'; confirmId = undefined; renderList(); };
  action('history').onclick = () => { page = 'history'; confirmId = undefined; renderList(); };
  action('cancel').onclick = () => {
    if (writing) return;
    page = 'rules';
    feedback = undefined;
    renderList();
    renderFeedback();
    action('new').focus();
  };
  action('close').onclick = () => { if (!writing) dialog.close(); };
  dialog.addEventListener('cancel', (event) => { if (writing) event.preventDefault(); });
  function retireRead() {
    request++;
    reading = false;
    readAgain = false;
  }

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    retireRead();
    confirmId = undefined;
    const target = opener?.isConnected && opener.getClientRects().length ? opener : launcher;
    target.focus({ preventScroll: true });
    opener = undefined;
  });

  function open(draft?: { scriptId?: string; opener?: HTMLElement; page?: 'history' }) {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    retireRead();
    opener = draft?.opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : launcher);
    page = draft?.page ?? 'rules';
    confirmId = undefined;
    feedback = undefined;
    renderList();
    renderFeedback();
    dialog.showModal();
    if (draft?.scriptId) openForm(draft.scriptId);
    else action(page).focus();
    void reload();
    void readNotifications();
    return true;
  }

  launcher.addEventListener('click', () => open());
  onLocaleChange(localize);
  localize();

  function receive(event?: ScriptAlertEvent) {
    if (event && noticedEvents.has(event.id)) return;
    if (dialog.open) void reload();
    if (!event) return;
    noticedEvents.add(event.id);
    if (noticedEvents.size > 500) noticedEvents.delete(noticedEvents.values().next().value!);
    const toast = node('div', 'script-alerts-notice');
    const summary = node('div', 'script-alerts-notice-copy');
    summary.append(node('strong', '', `${event.market.symbol} · ${event.scriptName}`),
      node('p', '', [conditionLabel(event.condition), event.value == null ? undefined
        : `${label('observed')} ${numberLabel(event.value)}`].filter(Boolean).join(' · ')));
    if (event.draftOrigin) summary.append(node('p', '', observationLabel(event.draftOrigin.draftRevision)));
    const history = button('noticeHistory', () => {
      if (open({ page: 'history', opener: launcher })) toast.remove();
    }, 'notice-history');
    const dismiss = button('noticeDismiss', () => { toast.remove(); }, 'notice-dismiss');
    history.removeAttribute('aria-disabled');
    dismiss.removeAttribute('aria-disabled');
    dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', label('noticeDismiss'));
    toast.append(summary, history, dismiss);
    const pineMessages = renderMessages(event.messages, true);
    if (pineMessages) toast.append(pineMessages);
    notices.append(toast);
    while (notices.childElementCount > 3) {
      const oldest = [...notices.children].find((item) => !item.contains(document.activeElement));
      if (!oldest) break;
      oldest.remove();
    }
    const expire = () => {
      if (!toast.isConnected) return;
      if (toast.contains(document.activeElement) || toast.matches(':hover')) window.setTimeout(expire, 2_000);
      else toast.remove();
    };
    window.setTimeout(expire, 12_000);
  }

  return {
    open,
    receive,
    setMonitor(state: ScriptAlertMonitorState) {
      monitorState = state;
      renderMonitor();
    },
    close() { if (dialog.open && !writing) dialog.close(); },
  };
}
