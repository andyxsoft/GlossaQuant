import './watchlist-alerts-view.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import type {
  WatchlistAlertEvent, WatchlistAlertInput, WatchlistAlertMonitor, WatchlistAlertRule,
  WatchlistAlertSnapshot, WatchlistAlertTarget,
} from './watchlist-alerts';

export interface WatchlistAlertsViewOptions {
  list(): Promise<WatchlistAlertSnapshot>;
  create(input: WatchlistAlertInput): Promise<unknown>;
  pause(id: WatchlistAlertRule['id'], paused: boolean): Promise<unknown>;
  remove(id: WatchlistAlertRule['id']): Promise<unknown>;
  openChart?(event: WatchlistAlertEvent): void;
  targets?(): readonly WatchlistAlertTarget[];
}

export interface WatchlistAlertsOpenOptions {
  target?: WatchlistAlertTarget;
  opener?: HTMLElement;
}

type Tab = 'rules' | 'history';
type SyncState = 'pending' | 'ready' | 'unavailable';
type Values = Record<string, string | number>;

const copy = {
  title: ['自选涨跌幅提醒', 'Watchlist change alerts'],
  close: ['关闭', 'Close'],
  rules: ['规则', 'Rules'],
  history: ['触发记录', 'History'],
  new: ['新建提醒', 'New alert'],
  refresh: ['刷新', 'Refresh'],
  target: ['监测范围', 'Watchlist or section'],
  comparison: ['条件', 'Condition'],
  threshold: ['涨跌幅阈值（%）', 'Change threshold (%)'],
  frequency: ['触发频率', 'Frequency'],
  expires: ['到期时间（可选，本机时区）', 'Expiration (optional, local time)'],
  scope: ['按长桥常规交易时段报价相对昨收的涨跌幅检查。提醒范围随列表或分组成员更新。',
    'Checks the regular-session Longbridge quote against the prior close. Membership follows the watchlist or section.'],
  controls: ['工作台运行并接通长桥时检查行情。提醒只发送通知。', 'Quote checks run while the workbench is open and connected to Longbridge. Alerts only send notifications.'],
  onceHelp: ['每个标的只触发一次，移除后再加入也会保留触发状态。', 'Each symbol can fire once, including if it is removed and added back.'],
  repeatHelp: ['每个标的离开条件区间后可再次触发。', 'Each symbol can trigger again after leaving the condition range.'],
  noMembers: ['这个范围暂无可监测标的，先添加标的再创建提醒。', 'Add a supported symbol to this watchlist or section to create an alert.'],
  once: ['每个标的一次', 'Once per symbol'],
  repeating: ['可重复触发', 'Repeating'],
  crossesAbove: ['上穿', 'Crosses above'],
  crossesBelow: ['下穿', 'Crosses below'],
  above: ['高于', 'Above'],
  below: ['低于', 'Below'],
  active: ['已启用', 'Active'],
  paused: ['已暂停', 'Paused'],
  expired: ['已到期', 'Expired'],
  orphaned: ['列表或分组缺失', 'Watchlist or section missing'],
  orphanedHelp: ['如果恢复原列表或分组，提醒将再次跟随其成员。', 'Restoring the original watchlist or section reconnects its membership.'],
  monitorPending: ['正在读取监测状态…', 'Checking monitor status…'],
  idle: ['当前没有待检查的标的', 'No symbols to check'],
  unconnected: ['等待长桥行情连接', 'Waiting for Longbridge quotes'],
  watching: ['长桥行情监测运行中', 'Longbridge quote monitor active'],
  unavailable: ['行情暂不可用', 'Quotes temporarily unavailable'],
  syncPending: ['正在同步自选成员…', 'Syncing watchlist membership…'],
  syncUnavailable: ['自选成员同步失败，正在等待重试。', 'Could not sync watchlist membership. Waiting to retry.'],
  members: ['当前标的 {count}', 'Current symbols {count}'],
  firedMembers: ['其中已触发 {count}', 'Already triggered {count}'],
  expiry: ['到期 {time}', 'Expires {time}'],
  last: ['上次触发 {time}', 'Last triggered {time}'],
  quoteTime: ['报价时间 {time}', 'Quote time {time}'],
  eventTime: ['触发时间 {time}', 'Triggered {time}'],
  openChart: ['打开 {symbol} 图表', 'Open {symbol} chart'],
  create: ['创建提醒', 'Create alert'],
  cancel: ['取消', 'Cancel'],
  pause: ['暂停', 'Pause'],
  resume: ['恢复', 'Resume'],
  delete: ['删除', 'Delete'],
  confirm: ['确认删除此规则？', 'Delete this alert rule?'],
  confirmDelete: ['确认删除', 'Confirm deletion'],
  emptyRules: ['还没有自选涨跌幅提醒。', 'No watchlist change alerts.'],
  emptyHistory: ['还没有触发记录。', 'No triggered alerts.'],
  loading: ['正在读取提醒…', 'Loading alerts…'],
  saving: ['正在保存提醒…', 'Saving alert…'],
  loadFailed: ['暂时无法读取自选提醒。可刷新重试。', 'Could not load watchlist alerts. Refresh to try again.'],
  saveFailed: ['暂时无法保存自选提醒。可重试。', 'Could not save the watchlist alert. Try again.'],
  badThreshold: ['请输入 −100% 到 10,000% 之间的阈值。', 'Enter a threshold between −100% and 10,000%.'],
  badExpiry: ['请选择将来的到期时间。', 'Select a future expiration time.'],
  badTarget: ['监测范围已变更。请选择当前列表或分组。', 'The target changed. Select an existing watchlist or section.'],
  created: ['提醒已创建。', 'Alert created.'],
  resumed: ['提醒已恢复。', 'Alert resumed.'],
  suspended: ['提醒已暂停。', 'Alert paused.'],
  deleted: ['提醒已删除。', 'Alert deleted.'],
  toast: ['{symbol} {change} · {name}', '{symbol} {change} · {name}'],
  viewHistory: ['查看记录', 'View history'],
} as const;

type CopyKey = keyof typeof copy;
type Notice = { key: CopyKey; tone?: 'error' | 'success' };
const conditions = ['crossesAbove', 'crossesBelow', 'above', 'below'] as const;
const frequencies = ['once', 'repeating'] as const;
const tabs: readonly Tab[] = ['rules', 'history'];
const monitorStates: readonly WatchlistAlertMonitor['state'][] = ['idle', 'unconnected', 'watching', 'unavailable'];
const minThreshold = -100;
const maxThreshold = 10_000;
function message(key: CopyKey, values?: Values) {
  const formatted = values && Object.fromEntries(Object.entries(values).map(([name, value]) =>
    [name, typeof value === 'number' ? new Intl.NumberFormat(getLocale()).format(value) : value]));
  return translateLabel(copy[key], undefined, formatted);
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function percent(value: number, signed = false) {
  return new Intl.NumberFormat(getLocale(), { style: 'percent', maximumSignificantDigits: 12, signDisplay: signed ? 'exceptZero' : 'auto' }).format(value / 100);
}

function time(key: CopyKey, seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return message(key, { time: new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(date) });
}

function targetKey(value: Pick<WatchlistAlertTarget, 'listId' | 'sectionId'>) {
  return JSON.stringify([value.listId, value.sectionId ?? null]);
}

function replaceOptions(select: HTMLSelectElement, keys: readonly CopyKey[]) {
  const previous = select.value;
  select.replaceChildren(...keys.map((key) => new Option(message(key), key)));
  if (keys.includes(previous as CopyKey)) select.value = previous;
}

export function createWatchlistAlertsView(options: WatchlistAlertsViewOptions) {
  const dialog = node('dialog', 'watchlist-alerts-dialog');
  dialog.id = 'watchlist-alerts-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'watchlist-alerts-title');
  dialog.innerHTML = `
    <header class="watchlist-alerts-header">
      <h2 id="watchlist-alerts-title" data-copy="title"></h2>
      <button class="button subtle" type="button" data-action="close">×</button>
    </header>
    <div class="watchlist-alerts-context">
      <p data-monitor=""></p>
      <p data-sync=""></p>
      <p data-copy="scope"></p>
      <p data-copy="controls"></p>
    </div>
    <div class="watchlist-alerts-nav">
      <div class="watchlist-alerts-tabs" role="tablist" aria-labelledby="watchlist-alerts-title">
        <button class="button subtle" type="button" id="watchlist-alerts-rules-tab" role="tab" aria-controls="watchlist-alerts-rules" data-tab="rules" data-copy="rules"></button>
        <button class="button subtle" type="button" id="watchlist-alerts-history-tab" role="tab" aria-controls="watchlist-alerts-history" data-tab="history" data-copy="history"></button>
      </div>
      <div class="watchlist-alerts-actions">
        <button class="button subtle" type="button" data-action="refresh" data-copy="refresh"></button>
        <button class="button primary" type="button" data-action="new" data-copy="new"></button>
      </div>
    </div>
    <section id="watchlist-alerts-rules" role="tabpanel" aria-labelledby="watchlist-alerts-rules-tab">
      <form class="watchlist-alerts-form" hidden>
        <fieldset>
          <legend class="sr-only" data-copy="new"></legend>
          <div class="watchlist-alerts-field">
            <label for="watchlist-alert-target" data-copy="target"></label>
            <select id="watchlist-alert-target" required aria-describedby="watchlist-alert-target-count"></select>
            <small id="watchlist-alert-target-count"></small>
          </div>
          <div class="watchlist-alerts-form-grid">
            <div class="watchlist-alerts-field">
              <label for="watchlist-alert-condition" data-copy="comparison"></label>
              <select id="watchlist-alert-condition"></select>
            </div>
            <div class="watchlist-alerts-field">
              <label for="watchlist-alert-threshold" data-copy="threshold"></label>
              <input id="watchlist-alert-threshold" type="number" inputmode="decimal" required min="${minThreshold}" max="${maxThreshold}" step="any" placeholder="5">
            </div>
            <div class="watchlist-alerts-field">
              <label for="watchlist-alert-frequency" data-copy="frequency"></label>
              <select id="watchlist-alert-frequency" aria-describedby="watchlist-alert-frequency-help"></select>
              <small id="watchlist-alert-frequency-help"></small>
            </div>
            <div class="watchlist-alerts-field">
              <label for="watchlist-alert-expiry" data-copy="expires"></label>
              <input id="watchlist-alert-expiry" type="datetime-local">
            </div>
          </div>
          <div class="watchlist-alerts-actions">
            <button class="button subtle" type="button" data-action="cancel" data-copy="cancel"></button>
            <button class="button primary" type="submit" data-action="create" data-copy="create"></button>
          </div>
        </fieldset>
      </form>
      <p class="watchlist-alerts-empty" hidden data-copy="emptyRules"></p>
      <ul class="watchlist-alerts-list"></ul>
    </section>
    <section id="watchlist-alerts-history" role="tabpanel" aria-labelledby="watchlist-alerts-history-tab" hidden>
      <p class="watchlist-alerts-empty" hidden data-copy="emptyHistory"></p>
      <ul class="watchlist-alerts-list"></ul>
    </section>
    <p class="watchlist-alerts-status" role="status" aria-live="polite" aria-atomic="true"></p>`;
  const toast = node('div', 'watchlist-alerts-toast');
  toast.hidden = true;
  toast.dataset.i18nIgnore = '';
  const toastText = node('p');
  toastText.setAttribute('role', 'status');
  toastText.setAttribute('aria-live', 'polite');
  const toastActions = node('div');
  const toastHistory = node('button', 'button subtle');
  toastHistory.type = 'button';
  const toastClose = node('button', 'button subtle', '×');
  toastClose.type = 'button';
  toastActions.append(toastHistory, toastClose);
  toast.append(toastText, toastActions);
  document.body.append(dialog, toast);

  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-action="${name}"]`);
  const tabButton = (name: Tab) => find<HTMLButtonElement>(`[data-tab="${name}"]`);
  const panel = (name: Tab) => find<HTMLElement>(`#watchlist-alerts-${name}`);
  const status = find('.watchlist-alerts-status');
  const form = find<HTMLFormElement>('form');
  const fieldset = find<HTMLFieldSetElement>('fieldset');
  const scope = find<HTMLSelectElement>('#watchlist-alert-target');
  const condition = find<HTMLSelectElement>('#watchlist-alert-condition');
  const threshold = find<HTMLInputElement>('#watchlist-alert-threshold');
  const frequency = find<HTMLSelectElement>('#watchlist-alert-frequency');
  const expiry = find<HTMLInputElement>('#watchlist-alert-expiry');
  let snapshot: WatchlistAlertSnapshot | undefined;
  let tab: Tab = 'rules';
  let opener: HTMLElement | undefined;
  let preset: WatchlistAlertTarget | undefined;
  let creating = false;
  let confirming: WatchlistAlertRule['id'] | undefined;
  let busy = false;
  let loading = false;
  let generation = 0;
  let notice: Notice | undefined;
  let monitor: WatchlistAlertMonitor | undefined;
  let syncState: SyncState = 'ready';
  let toastEvent: WatchlistAlertEvent | undefined;
  let toastTimer: number | undefined;
  let toastReturnFocus: HTMLElement | undefined;

  function currentTargets(): readonly WatchlistAlertTarget[] {
    return options.targets?.() ?? (preset ? [preset] : []);
  }

  function renderTargets() {
    const choices = currentTargets();
    const signature = JSON.stringify(choices.map((value) => [targetKey(value), value.name]));
    if (scope.dataset.signature !== signature) {
      const selected = scope.value;
      scope.dataset.signature = signature;
      scope.replaceChildren(...choices.map((value) => new Option(value.name, targetKey(value))));
      if (selected && choices.some((value) => targetKey(value) === selected)) scope.value = selected;
      else if (selected) scope.selectedIndex = -1;
    }
    const current = choices.find((value) => targetKey(value) === scope.value);
    const count = current?.symbols.length ?? 0;
    find('#watchlist-alert-target-count').textContent = count ? message('members', { count }) : message(current ? 'noMembers' : 'badTarget');
    action('create').disabled = busy || !count;
  }

  function ruleAction(rule: WatchlistAlertRule, kind: string, key: CopyKey, run: () => void) {
    const button = node('button', 'button subtle', message(key));
    button.type = 'button';
    button.dataset.itemAction = kind;
    button.setAttribute('aria-label', `${message(key)} · ${rule.name}`);
    button.addEventListener('click', run);
    return button;
  }

  function focusRule(id: WatchlistAlertRule['id'], kind: string) {
    (panel('rules').querySelector<HTMLButtonElement>(`[data-rule-id="${id}"] [data-item-action="${kind}"]`) ?? tabButton('rules')).focus();
  }

  function renderRule(rule: WatchlistAlertRule) {
    const row = node('li', 'watchlist-alerts-row');
    row.dataset.ruleId = String(rule.id);
    const heading = node('div', 'watchlist-alerts-row-header');
    const state = node('span', 'watchlist-alerts-state', message(rule.status));
    state.dataset.ruleState = rule.status;
    heading.append(node('strong', '', rule.name), state);
    row.append(heading, node('p', '', `${message(rule.condition)} ${percent(rule.threshold)} · ${message(rule.frequency)}`));
    const membership = rule.status === 'orphaned' ? message('orphanedHelp') : [message('members', { count: rule.memberCount }),
      rule.frequency === 'once' && message('firedMembers', { count: rule.triggeredMemberCount })].filter(Boolean).join(' · ');
    row.append(node('p', 'watchlist-alerts-meta', membership));
    const dates = [time('expiry', rule.expiresAt), time('last', rule.lastTriggeredAt)].filter(Boolean).join(' · ');
    if (dates) row.append(node('p', 'watchlist-alerts-meta', dates));
    const actions = node('div', 'watchlist-alerts-row-actions');
    if (confirming === rule.id) {
      actions.append(node('small', '', message('confirm')),
        ruleAction(rule, 'confirm', 'confirmDelete', () => { void change(() => options.remove(rule.id), 'deleted'); }),
        ruleAction(rule, 'cancel', 'cancel', () => { confirming = undefined; paint(); focusRule(rule.id, 'delete'); }));
    } else {
      if (rule.status === 'active' || rule.status === 'paused') {
        const pause = rule.status === 'active';
        actions.append(ruleAction(rule, 'toggle', pause ? 'pause' : 'resume', () => {
          void change(() => options.pause(rule.id, pause), pause ? 'suspended' : 'resumed', { id: rule.id, kind: 'toggle' });
        }));
      }
      actions.append(ruleAction(rule, 'delete', 'delete', () => { confirming = rule.id; paint(); focusRule(rule.id, 'confirm'); }));
    }
    row.append(actions);
    return row;
  }

  function renderEvent(event: WatchlistAlertEvent) {
    const row = node('li', 'watchlist-alerts-row');
    const heading = node('div', 'watchlist-alerts-row-header');
    const actual = node('span', 'watchlist-alerts-event-value', percent(event.changePercent, true));
    actual.dataset.tone = event.changePercent > 0 ? 'up' : event.changePercent < 0 ? 'down' : 'flat';
    heading.append(node('strong', '', event.symbol), actual);
    row.append(heading, node('p', '', `${event.name} · ${message(event.condition)} ${percent(event.threshold)}`));
    const dates = [time('eventTime', event.triggeredAt), time('quoteTime', event.sourceTimestamp)].filter(Boolean).join(' · ');
    if (dates) row.append(node('p', 'watchlist-alerts-meta', dates));
    if (options.openChart) {
      const actions = node('div', 'watchlist-alerts-row-actions');
      const button = node('button', 'button subtle', message('openChart', { symbol: event.symbol }));
      button.type = 'button';
      button.dataset.eventId = String(event.id);
      button.addEventListener('click', () => { if (!busy) { close(); options.openChart?.(event); } });
      actions.append(button);
      row.append(actions);
    }
    return row;
  }

  function renderLists() {
    const rules = snapshot?.rules ?? [];
    const events = snapshot?.events ?? [];
    const active = document.activeElement as HTMLElement | null;
    const items = [
      { name: 'rules', rows: rules, render: () => rules.map(renderRule), state: confirming },
      { name: 'history', rows: events, render: () => events.map(renderEvent), state: undefined },
    ] as const;
    for (const { name, rows, render, state } of items) {
      const target = panel(name);
      const list = target.querySelector('ul')!;
      const signature = JSON.stringify([rows, state, getLocale()]);
      if (list.dataset.signature !== signature) {
        const activeRule = active?.closest<HTMLElement>('[data-rule-id]')?.dataset.ruleId;
        const itemAction = active?.dataset.itemAction;
        const activeEvent = active?.dataset.eventId;
        const restore = list.contains(active);
        list.dataset.signature = signature;
        list.replaceChildren(...render());
        if (restore && activeRule && itemAction) focusRule(Number(activeRule), itemAction);
        else if (restore && activeEvent) (list.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(activeEvent)}"]`) ?? tabButton(name)).focus();
      }
      target.querySelector<HTMLElement>('p.watchlist-alerts-empty')!.hidden = !snapshot || rows.length > 0 || (name === 'rules' && creating);
    }
  }

  function paintToast() {
    toast.hidden = !toastEvent || dialog.open;
    if (!toastEvent) return;
    const { symbol, changePercent, name } = toastEvent;
    toastText.textContent = message('toast', { symbol, change: percent(changePercent, true), name });
    toastHistory.textContent = message('viewHistory');
    toastClose.setAttribute('aria-label', message('close'));
  }

  function paint() {
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-copy]')) node.textContent = message(node.dataset.copy as CopyKey);
    action('close').setAttribute('aria-label', message('close'));
    const monitorNode = find('[data-monitor]');
    const monitorState = monitor && monitorStates.includes(monitor.state) ? monitor.state : undefined;
    monitorNode.dataset.monitor = monitorState ?? '';
    monitorNode.textContent = message(monitorState ?? 'monitorPending');
    const syncNode = find('[data-sync]');
    syncNode.hidden = syncState === 'ready';
    syncNode.textContent = syncState === 'pending' ? message('syncPending') : syncState === 'unavailable' ? message('syncUnavailable') : '';
    for (const name of tabs) {
      tabButton(name).tabIndex = name === tab ? 0 : -1;
      tabButton(name).setAttribute('aria-selected', String(name === tab));
      panel(name).hidden = name !== tab;
    }
    form.hidden = !creating;
    fieldset.disabled = busy;
    renderTargets();
    if (condition.dataset.locale !== getLocale()) {
      condition.dataset.locale = getLocale();
      replaceOptions(condition, conditions);
      replaceOptions(frequency, frequencies);
    }
    find('#watchlist-alert-frequency-help').textContent = message(frequency.value === 'repeating' ? 'repeatHelp' : 'onceHelp');
    action('new').hidden = creating && tab === 'rules';
    action('new').disabled = busy || !currentTargets().length;
    action('refresh').disabled = busy || loading;
    action('close').disabled = busy;
    renderLists();
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-item-action], [data-event-id]')) button.disabled = busy;
    const text = busy ? message('saving') : loading && !snapshot ? message('loading') : notice ? message(notice.key) : '';
    if (status.textContent !== text) status.textContent = text;
    status.dataset.tone = busy || (loading && !snapshot) ? '' : notice?.tone ?? '';
    paintToast();
  }

  async function refresh() {
    if (!dialog.open) return;
    const request = ++generation;
    loading = true;
    paint();
    try {
      const value = await options.list();
      if (!dialog.open || request !== generation) return;
      snapshot = value;
      if (notice?.key === 'loadFailed') notice = undefined;
    } catch {
      if (request === generation) notice = { key: 'loadFailed', tone: 'error' };
    } finally {
      if (request === generation) { loading = false; paint(); }
    }
  }

  async function change(run: () => Promise<unknown>, success: CopyKey, focus?: { id: WatchlistAlertRule['id']; kind: string }) {
    if (busy) return;
    busy = true;
    notice = undefined;
    paint();
    try {
      await run();
      notice = { key: success, tone: 'success' };
      confirming = undefined;
      if (success === 'created') creating = false;
      await refresh();
    } catch {
      notice = { key: 'saveFailed', tone: 'error' };
    } finally {
      busy = false;
      paint();
      if (!dialog.open || tab !== 'rules') return;
      if (focus) focusRule(focus.id, focus.kind);
      else if (creating) (action('create').disabled ? scope : action('create')).focus();
      else tabButton('rules').focus();
    }
  }

  function setTab(value: Tab, focus = false) {
    confirming = undefined;
    tab = value;
    paint();
    if (focus) tabButton(value).focus();
  }

  function startForm(target?: WatchlistAlertTarget) {
    const reset = !creating || target;
    creating = true;
    tab = 'rules';
    notice = undefined;
    if (reset) {
      threshold.value = '';
      expiry.value = '';
      condition.value = 'above';
      frequency.value = 'once';
    }
    renderTargets();
    if (target) scope.value = targetKey(target);
    paint();
    (target ? threshold : scope).focus();
  }

  function open({ target, opener: nextOpener }: WatchlistAlertsOpenOptions = {}) {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    opener = nextOpener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    preset = target;
    creating = false;
    confirming = undefined;
    notice = undefined;
    tab = 'rules';
    paint();
    dialog.showModal();
    if (target) startForm(target);
    else tabButton('rules').focus();
    paintToast();
    void refresh();
  }

  function close() { if (dialog.open && !busy) dialog.close(); }

  function dismissToast(restore = true) {
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    const returnFocus = restore && toast.contains(document.activeElement) && toastReturnFocus?.isConnected ? toastReturnFocus : undefined;
    toastTimer = undefined;
    toastEvent = undefined;
    toast.hidden = true;
    returnFocus?.focus();
    toastReturnFocus = undefined;
  }

  function receive(event?: WatchlistAlertEvent) {
    if (dialog.open) { void refresh(); return; }
    if (!event || toastEvent?.id === event.id) return;
    toastEvent = event;
    const active = document.activeElement;
    if (active instanceof HTMLElement && !toast.contains(active)) toastReturnFocus = active;
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { if (!toast.contains(document.activeElement)) dismissToast(false); }, 12_000);
    paintToast();
  }

  action('close').addEventListener('click', close);
  action('refresh').addEventListener('click', () => void refresh());
  action('new').addEventListener('click', () => startForm(preset));
  action('cancel').addEventListener('click', () => { creating = false; notice = undefined; paint(); action('new').focus(); });
  for (const name of tabs) tabButton(name).addEventListener('click', () => setTab(name));
  find('[role="tablist"]').addEventListener('keydown', (event) => {
    if (!(event instanceof KeyboardEvent) || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setTab(event.key === 'Home' ? 'rules' : event.key === 'End' ? 'history' : tab === 'rules' ? 'history' : 'rules', true);
  });
  scope.addEventListener('change', () => { notice = undefined; paint(); });
  frequency.addEventListener('change', paint);
  toastClose.addEventListener('click', () => dismissToast());
  toastHistory.addEventListener('click', () => {
    const launcher = toastReturnFocus;
    open({ opener: launcher });
    if (dialog.open) { dismissToast(false); setTab('history', true); }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || !creating) return;
    const target = currentTargets().find((value) => targetKey(value) === scope.value);
    const value = threshold.valueAsNumber;
    const expiresAt = expiry.value ? Math.floor(new Date(expiry.value).getTime() / 1000) : undefined;
    if (!target?.symbols.length) notice = { key: target ? 'noMembers' : 'badTarget', tone: 'error' };
    else if (!Number.isFinite(value) || value < minThreshold || value > maxThreshold) notice = { key: 'badThreshold', tone: 'error' };
    else if (expiresAt !== undefined && (!Number.isFinite(expiresAt) || expiresAt * 1000 <= Date.now())) notice = { key: 'badExpiry', tone: 'error' };
    else {
      void change(() => options.create({ listId: target.listId, sectionId: target.sectionId, name: target.name,
        condition: condition.value as WatchlistAlertInput['condition'], threshold: value,
        frequency: frequency.value as WatchlistAlertInput['frequency'], expiresAt }), 'created');
      return;
    }
    paint();
  });
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    generation += 1;
    loading = false;
    if (opener?.isConnected) opener.focus();
    opener = undefined;
    preset = undefined;
    paintToast();
  });
  onLocaleChange(() => { if (dialog.open) paint(); else paintToast(); });

  return {
    open, close, receive,
    setMonitor(value?: WatchlistAlertMonitor) { monitor = value; if (dialog.open) paint(); },
    setSyncStatus(value: SyncState) { syncState = value; if (dialog.open) paint(); },
  };
}
