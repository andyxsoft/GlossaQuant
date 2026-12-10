import './alerts-workspace.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import { marketSelection } from './market-feed';

export type AlertCondition = 'crossesAbove' | 'crossesBelow' | 'above' | 'below';
export type AlertFrequency = 'once' | 'repeating';

export interface AlertInput {
  symbol: string;
  condition: AlertCondition;
  price: number;
  frequency: AlertFrequency;
  expiresAt?: number | null;
}

export interface AlertRule extends AlertInput {
  id: number;
  status: 'active' | 'paused' | 'triggered' | 'expired';
  createdAt: number;
  updatedAt: number;
  lastTriggeredAt?: number | null;
}

export interface AlertEvent {
  id: number;
  ruleId: number;
  symbol: string;
  condition: AlertCondition;
  price: number;
  targetPrice: number;
  sourceTimestamp: number;
  triggeredAt: number;
}

export interface AlertMonitor {
  state: 'idle' | 'unconnected' | 'watching' | 'unavailable';
  activeSymbols: number;
  lastPollAt?: number | null;
  latestSourceTimestamp?: number | null;
}

export type AlertMonitorStatus = AlertMonitor;
export interface AlertList {
  rules: AlertRule[];
  events: AlertEvent[];
  monitor?: AlertMonitor;
}
export type AlertSnapshot = AlertList;

export interface AlertsOptions {
  list: () => Promise<AlertList>;
  create: (input: AlertInput) => Promise<unknown>;
  update: (id: number, input: AlertInput) => Promise<unknown>;
  pause: (id: number, paused: boolean) => Promise<unknown>;
  remove: (id: number) => Promise<unknown>;
  pickSymbol: () => Promise<string | undefined>;
  readMarket: () => { symbol?: string; price?: number } | undefined;
  openChart: (symbol: string) => void;
  requestNotifications?: (enabled?: boolean) => Promise<boolean>;
  notificationsEnabled?: () => Promise<boolean>;
}

const copy = {
  title: ['价格提醒', 'Price alerts'],
  close: ['关闭', 'Close'],
  dismiss: ['关闭提醒', 'Dismiss alert'],
  rules: ['规则', 'Rules'],
  events: ['触发记录', 'History'],
  next: ['新建提醒', 'New alert'],
  editing: ['编辑提醒', 'Edit alert'],
  symbol: ['标的', 'Symbol'],
  search: ['搜索', 'Search'],
  example: ['例如 AAPL.US', 'e.g. AAPL.US'],
  condition: ['条件', 'Condition'],
  target: ['提醒价格', 'Target price'],
  chartPrice: ['用图表价', 'Use chart price'],
  frequency: ['触发频率', 'Frequency'],
  once: ['单次', 'Once'],
  repeating: ['重复', 'Repeating'],
  expires: ['到期时间（可选，本机时区）', 'Expiration (optional, local time)'],
  ruleHelp: ['单次提醒触发后停止。重复提醒在离开条件区间后重新待命。',
    'Once alerts stop after firing. Repeating alerts rearm after the price leaves the condition range.'],
  monitorHelp: ['工作台运行且接通长桥时，提醒使用收到的报价进行检查。', 'Alerts check received quotes while the workbench is running and connected to Longbridge.'],
  create: ['创建提醒', 'Create alert'],
  update: ['保存修改', 'Save changes'],
  refresh: ['刷新', 'Refresh'],
  cancel: ['取消', 'Cancel'],
  edit: ['编辑', 'Edit'],
  pause: ['暂停', 'Pause'],
  resume: ['恢复', 'Resume'],
  delete: ['删除', 'Delete'],
  confirm: ['确认删除 {symbol} 的提醒？', 'Delete the alert for {symbol}?'],
  confirmDelete: ['确认删除', 'Confirm deletion'],
  showChart: ['打开 {symbol} 图表', 'Open {symbol} chart'],
  active: ['监测中', 'Active'],
  paused: ['已暂停', 'Paused'],
  triggered: ['已触发', 'Triggered'],
  expired: ['已到期', 'Expired'],
  crossesAbove: ['上穿', 'Crosses above'],
  crossesBelow: ['下穿', 'Crosses below'],
  above: ['高于', 'Above'],
  below: ['低于', 'Below'],
  monitorIdle: ['当前没有生效的提醒', 'No active alerts'],
  monitorWatching: ['正在检查 {count} 个标的', 'Checking {count} symbols'],
  monitorWatchingOne: ['正在检查 1 个标的', 'Checking 1 symbol'],
  monitorOffline: ['等待长桥行情连接', 'Waiting for Longbridge quotes'],
  monitorUnavailable: ['行情暂不可用', 'Quotes temporarily unavailable'],
  monitorPending: ['正在获取监测状态…', 'Checking monitor status…'],
  lastPoll: ['上次检查 {time}', 'Last checked {time}'],
  latestQuote: ['最新报价时间 {time}', 'Latest quote {time}'],
  expiry: ['到期 {time}', 'Expires {time}'],
  lastTrigger: ['上次触发 {time}', 'Last triggered {time}'],
  quoteTime: ['报价 {time}', 'Quote {time}'],
  observed: ['报价 {price}', 'Quote {price}'],
  askNotifications: ['开启应用通知', 'Enable app notifications'],
  disableNotifications: ['关闭应用通知', 'Disable app notifications'],
  enabledNotifications: ['应用通知已开启。系统通知权限由系统设置管理。', 'App notifications enabled. System permissions are managed in System Settings.'],
  disabledNotifications: ['应用通知已关闭。', 'App notifications disabled.'],
  notificationsFailed: ['无法更改应用通知，请重试。', 'Could not change app notifications. Try again.'],
  emptyRules: ['还没有价格提醒。', 'No price alerts yet.'],
  emptyEvents: ['还没有触发记录。', 'No alert history yet.'],
  readError: ['无法读取价格提醒，请刷新重试。', 'Could not load price alerts. Refresh to try again.'],
  writeError: ['无法保存修改，请重试。', 'Could not save the change. Try again.'],
  invalidSymbol: ['请输入带市场后缀的标的，例如 AAPL.US。', 'Enter a ticker with its market suffix, such as AAPL.US.'],
  invalidPrice: ['提醒价格必须大于零。', 'The target price must be greater than zero.'],
  invalidExpiry: ['到期时间必须晚于当前时间。', 'Expiration must be in the future.'],
  saved: ['提醒已保存。', 'Alert saved.'],
  pausedNotice: ['提醒已暂停。', 'Alert paused.'],
  resumedNotice: ['提醒已恢复。', 'Alert resumed.'],
  deleted: ['提醒已删除。', 'Alert deleted.'],
  reading: ['正在读取价格提醒…', 'Loading price alerts…'],
  saving: ['正在保存…', 'Saving…'],
  toastTitle: ['{symbol} 价格提醒', '{symbol} price alert'],
} as const;
type Message = keyof typeof copy;
const conditions: AlertCondition[] = ['crossesAbove', 'crossesBelow', 'above', 'below'];
const frequencies: AlertFrequency[] = ['once', 'repeating'];
let panelSequence = 0;

function label(key: Message, values: Record<string, string | number> = {}) {
  return translateLabel(copy[key], undefined, values);
}

function control<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}

function button(text: Message, activate?: () => void, style = 'subtle') {
  const item = control('button', `button ${style}`, label(text));
  item.type = 'button';
  if (activate) item.addEventListener('click', activate);
  return item;
}

function setOptions<T extends string>(select: HTMLSelectElement, options: readonly T[]) {
  const current = select.value;
  select.replaceChildren(...options.map((value) => new Option(label(value as Message), value)));
  if (options.includes(current as T)) select.value = current;
}

function datetimeValue(time?: number | null) {
  if (time == null) return '';
  const date = new Date(time * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

const quote = (value: number) => new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 }).format(value);
const timeText = (time: number) => new Date(time * 1000).toLocaleString(getLocale(), {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function createAlertsWorkspace(launcher: HTMLElement, options: AlertsOptions) {
  const id = `price-alerts-${++panelSequence}`;
  const dialog = control('dialog', 'price-alerts-dialog');
  const header = control('header', 'price-alerts-header');
  const title = control('h2', '', label('title'));
  title.id = `${id}-title`;
  dialog.setAttribute('aria-labelledby', title.id);
  const close = button('close', () => dialog.close());
  header.append(title, close);
  const monitorPanel = control('div', 'price-alerts-monitor');
  const monitorHelp = control('p', 'price-alerts-monitor-help');
  const monitorText = control('p', 'price-alerts-monitor-text');
  const monitorDetails = control('p', 'price-alerts-monitor-details');
  const monitorInfo = control('div');
  monitorInfo.append(monitorText, monitorDetails, monitorHelp);
  const notify = options.requestNotifications ? button('askNotifications', voidNotification) : undefined;
  monitorPanel.append(monitorInfo);
  if (notify) monitorPanel.append(notify);

  const navigation = control('div', 'price-alerts-navigation');
  navigation.setAttribute('role', 'group');
  navigation.setAttribute('aria-labelledby', title.id);
  const rulesTab = button('rules', () => chooseTab('rules'));
  const eventsTab = button('events', () => chooseTab('events'));
  const reload = button('refresh', () => { void refresh(); });
  navigation.append(rulesTab, eventsTab, reload);
  const rulesPanel = control('div', 'price-alerts-rules');
  const rulesList = control('ul', 'price-alert-list');
  rulesPanel.id = `${id}-rules`;
  rulesTab.setAttribute('aria-controls', rulesPanel.id);
  const eventPanel = control('div', 'price-alerts-events');
  eventPanel.id = `${id}-events`;
  eventsTab.setAttribute('aria-controls', eventPanel.id);
  const eventList = control('ol', 'price-alert-list');
  eventPanel.append(eventList);

  const form = control('form', 'price-alerts-form');
  const formTitle = control('h3', '', label('next'));
  const symbol = control('input');
  symbol.type = 'text';
  symbol.autocomplete = 'off';
  symbol.spellcheck = false;
  symbol.required = true;
  symbol.maxLength = 28;
  const search = button('search', startPicker);
  const symbolGroup = control('div', 'price-alerts-input-actions');
  symbolGroup.append(symbol, search);
  const condition = control('select');
  const price = control('input');
  price.type = 'number';
  price.step = 'any';
  price.min = '0';
  price.required = true;
  const useChartPrice = button('chartPrice', () => {
    const current = chartPrice();
    if (current !== undefined) price.value = String(current);
  });
  const priceGroup = control('div', 'price-alerts-input-actions');
  priceGroup.append(price, useChartPrice);
  const frequency = control('select');
  const expires = control('input');
  expires.type = 'datetime-local';
  expires.step = '1';
  const formHelp = control('p', 'price-alerts-help');
  const save = button('create', undefined, 'primary');
  save.type = 'submit';
  const cancel = button('cancel', () => resetForm());
  const formActions = control('div', 'price-alerts-actions');
  formActions.append(cancel, save);

  const fields: [HTMLElement, Message][] = [];
  function field(key: Message, input: HTMLElement, container: HTMLElement = input) {
    input.id = `${id}-${key}`;
    const block = control('div', 'price-alerts-field');
    const caption = control('label');
    caption.htmlFor = input.id;
    fields.push([caption, key]);
    block.append(caption, container);
    return block;
  }
  form.append(formTitle, field('symbol', symbol, symbolGroup), field('condition', condition),
    field('target', price, priceGroup), field('frequency', frequency), field('expires', expires), formHelp, formActions);
  rulesPanel.append(rulesList, form);
  const status = control('p', 'price-alerts-status');
  status.setAttribute('role', 'status');
  dialog.append(header, monitorPanel, navigation, rulesPanel, eventPanel, status);
  const notices = control('aside', 'price-alert-toasts');
  notices.setAttribute('aria-live', 'polite');
  document.body.append(dialog, notices);

  let rules: AlertRule[] = [];
  let events: AlertEvent[] = [];
  let storedEvents: AlertEvent[] = [];
  let monitor: AlertMonitor | undefined;
  let monitorVersion = 0;
  let editing: number | undefined;
  let deleting: number | undefined;
  let tab: 'rules' | 'events' = 'rules';
  let loading = false;
  let saving = false;
  let notificationBusy = false;
  let notificationGranted = false;
  let notificationKnown = !options.notificationsEnabled;
  let notificationVersion = 0;
  let picking = false;
  let pickId = 0;
  let readAgain = false;
  let refreshTask: Promise<void> | undefined;
  let statusKey: Message | undefined;
  const shownEvents = new Set<number>();
  const received = new Map<number, AlertEvent>();

  function announce(message?: Message) {
    statusKey = message;
    status.textContent = message ? label(message) : '';
  }

  function chartPrice() {
    const market = options.readMarket();
    if (!market) return;
    const candidate = market.price;
    return market.symbol?.toUpperCase() === symbol.value.trim().toUpperCase()
      && typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0 ? candidate : undefined;
  }

  function updatePriceControl() {
    useChartPrice.hidden = chartPrice() === undefined;
  }

  function resetForm(draft?: { symbol: string; price: number }) {
    const source = draft ?? options.readMarket();
    editing = undefined;
    symbol.value = source?.symbol ?? '';
    price.value = '';
    const current = draft?.price ?? chartPrice();
    if (current !== undefined) price.value = String(current);
    condition.value = 'crossesAbove';
    frequency.value = 'once';
    expires.value = '';
    updateForm();
  }

  function updateForm() {
    formTitle.textContent = label(editing === undefined ? 'next' : 'editing');
    save.textContent = label(editing === undefined ? 'create' : 'update');
    cancel.hidden = editing === undefined;
    for (const element of [symbol, search, condition, price, useChartPrice, frequency, expires, save, cancel]) element.disabled = saving;
    updatePriceControl();
  }

  function chooseTab(next: typeof tab) {
    tab = next;
    rulesTab.setAttribute('aria-pressed', String(tab === 'rules'));
    eventsTab.setAttribute('aria-pressed', String(tab === 'events'));
    rulesPanel.hidden = tab !== 'rules';
    eventPanel.hidden = tab !== 'events';
  }

  function paintMonitor(next?: AlertMonitor) {
    monitor = next;
    const stage = next?.state === 'idle' ? 'monitorIdle' : next?.state === 'watching'
      ? next.activeSymbols === 1 ? 'monitorWatchingOne' : 'monitorWatching'
      : next?.state === 'unconnected' ? 'monitorOffline' : next?.state === 'unavailable' ? 'monitorUnavailable' : 'monitorPending';
    monitorText.textContent = label(stage, { count: next?.activeSymbols ?? 0 });
    monitorDetails.textContent = [
      next?.lastPollAt ? label('lastPoll', { time: timeText(next.lastPollAt) }) : '',
      next?.latestSourceTimestamp ? label('latestQuote', { time: timeText(next.latestSourceTimestamp) }) : '',
    ].filter(Boolean).join(' · ');
    monitorDetails.hidden = !monitorDetails.textContent;
    monitorPanel.dataset.state = next?.state ?? 'pending';
  }

  function setMonitor(next?: AlertMonitor) {
    monitorVersion++;
    paintMonitor(next);
  }

  function updateNotifications() {
    if (!notify) return;
    notify.textContent = label(notificationGranted ? 'disableNotifications' : 'askNotifications');
    notify.setAttribute('aria-pressed', String(notificationGranted));
    notify.disabled = !notificationKnown || notificationBusy;
  }

  function readNotifications() {
    if (!options.notificationsEnabled || notificationBusy) return;
    const version = ++notificationVersion;
    void options.notificationsEnabled().then((enabled) => {
      if (version === notificationVersion) notificationGranted = enabled;
    }).catch(() => { /* Preserve the known app preference when it cannot be read. */ })
      .finally(() => {
        if (version !== notificationVersion) return;
        notificationKnown = true;
        updateNotifications();
      });
  }

  function voidNotification() {
    if (!options.requestNotifications || notificationBusy || !notificationKnown) return;
    const desired = !notificationGranted;
    notificationVersion++;
    notificationBusy = true;
    updateNotifications();
    void options.requestNotifications(desired).then((enabled) => {
      notificationGranted = enabled;
      announce(enabled !== desired ? 'notificationsFailed' : enabled ? 'enabledNotifications' : 'disabledNotifications');
    }).catch(() => announce('notificationsFailed'))
      .finally(() => { notificationBusy = false; updateNotifications(); });
  }

  function jump(code: string) {
    if (dialog.open) dialog.close();
    options.openChart(code);
  }

  function symbolButton(code: string) {
    const item = control('button', 'button subtle price-alert-symbol', code);
    item.type = 'button';
    item.setAttribute('aria-label', label('showChart', { symbol: code }));
    item.addEventListener('click', () => jump(code));
    return item;
  }

  function edit(rule: AlertRule) {
    if (saving) return;
    editing = rule.id;
    deleting = undefined;
    symbol.value = rule.symbol;
    condition.value = rule.condition;
    price.value = String(rule.price);
    frequency.value = rule.frequency;
    expires.value = datetimeValue(rule.expiresAt);
    announce();
    updateForm();
    renderRules();
    price.focus();
    price.select();
  }

  function action(text: Message, key: string, activate: () => void, forceDisabled = saving) {
    const item = button(text, activate);
    item.dataset.alertAction = key;
    item.disabled = forceDisabled;
    return item;
  }

  function renderRules() {
    const focus = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.alertAction : undefined;
    rulesList.replaceChildren(...rules.map((rule) => {
      const row = control('li', 'price-alert-row');
      const heading = control('div', 'price-alert-row-heading');
      heading.append(symbolButton(rule.symbol), control('span', `price-alert-badge price-alert-${rule.status}`, label(rule.status)));
      const description = control('p', 'price-alert-condition', `${label(rule.condition)} ${quote(rule.price)} · ${label(rule.frequency)}`);
      const extra = control('p', 'price-alert-time', [
        rule.expiresAt ? label('expiry', { time: timeText(rule.expiresAt) }) : '',
        rule.lastTriggeredAt ? label('lastTrigger', { time: timeText(rule.lastTriggeredAt) }) : '',
      ].filter(Boolean).join(' · '));
      extra.hidden = !extra.textContent;
      const controls = control('div', 'price-alerts-actions');
      if (deleting === rule.id) {
        const question = control('p', 'price-alert-confirm', label('confirm', { symbol: rule.symbol }));
        controls.append(question,
          action('cancel', `${rule.id}:cancel`, () => { deleting = undefined; renderRules(); }),
          action('confirmDelete', `${rule.id}:confirm`, () => void mutate(
            () => options.remove(rule.id), 'deleted', () => { if (editing === rule.id) resetForm(); deleting = undefined; },
          )));
      } else {
        controls.append(action('edit', `${rule.id}:edit`, () => edit(rule)));
        if (rule.status === 'active' || rule.status === 'paused') {
          const paused = rule.status === 'paused';
          controls.append(action(paused ? 'resume' : 'pause', `${rule.id}:pause`, () =>
            void mutate(() => options.pause(rule.id, !paused), paused ? 'resumedNotice' : 'pausedNotice')));
        }
        controls.append(action('delete', `${rule.id}:delete`, () => {
          deleting = rule.id;
          renderRules();
          rowByAction(`${rule.id}:cancel`)?.focus();
        }));
      }
      row.append(heading, description, extra, controls);
      return row;
    }));
    if (!rules.length && !loading) rulesList.append(control('li', 'price-alerts-empty', label('emptyRules')));
    if (focus) rowByAction(focus)?.focus();
  }

  function rowByAction(key: string) {
    return [...rulesList.querySelectorAll<HTMLButtonElement>('button[data-alert-action]')].find((item) => item.dataset.alertAction === key);
  }

  function renderEvents() {
    eventList.replaceChildren(...events.map((event) => {
      const row = control('li', 'price-alert-row');
      const heading = control('div', 'price-alert-row-heading');
      const timestamp = control('time', 'price-alert-time', timeText(event.triggeredAt));
      timestamp.dateTime = new Date(event.triggeredAt * 1000).toISOString();
      heading.append(symbolButton(event.symbol), timestamp);
      const text = control('p', 'price-alert-condition',
        `${label(event.condition)} ${quote(event.targetPrice)} · ${label('observed', { price: quote(event.price) })}`);
      row.append(heading, text, control('p', 'price-alert-time', label('quoteTime', { time: timeText(event.sourceTimestamp) })));
      return row;
    }));
    if (!events.length && !loading) eventList.append(control('li', 'price-alerts-empty', label('emptyEvents')));
  }

  function combineEvents() {
    const merged = new Map(storedEvents.map((event) => [event.id, event]));
    for (const [id, event] of received) {
      if (merged.has(id)) received.delete(id);
      else merged.set(id, event);
    }
    events = [...merged.values()].sort((first, second) => second.id - first.id).slice(0, 200);
  }

  function refresh() {
    if (refreshTask) {
      readAgain = true;
      return refreshTask;
    }
    loading = true;
    reload.disabled = true;
    if (!statusKey) announce('reading');
    refreshTask = Promise.resolve().then(async () => {
      do {
        readAgain = false;
        const version = monitorVersion;
        try {
          const result = await options.list();
          rules = result.rules;
          storedEvents = result.events;
          combineEvents();
          if (result.monitor && version === monitorVersion) paintMonitor(result.monitor);
          if (statusKey === 'reading' || statusKey === 'readError') announce();
        } catch {
          announce('readError');
        }
      } while (readAgain);
    }).finally(() => {
      refreshTask = undefined;
      loading = false;
      reload.disabled = false;
      renderRules();
      renderEvents();
    });
    return refreshTask;
  }

  async function mutate(
    operation: () => Promise<unknown>,
    success: Message,
    complete?: () => void,
  ) {
    if (saving) return;
    saving = true;
    announce('saving');
    updateForm();
    renderRules();
    try {
      await operation();
      complete?.();
      announce(success);
      await refresh();
    } catch {
      announce('writeError');
    } finally {
      saving = false;
      updateForm();
      renderRules();
    }
  }

  function open(draft?: { symbol: string; price: number }) {
    if (dialog.open || picking || document.querySelector('dialog[open]')) return;
    announce();
    deleting = undefined;
    resetForm(draft);
    updateNotifications();
    readNotifications();
    chooseTab('rules');
    dialog.showModal();
    (draft ? price : symbol).focus();
    void refresh();
  }

  function startPicker() {
    if (picking || saving) return;
    picking = true;
    const request = ++pickId;
    dialog.close();
    void Promise.resolve().then(options.pickSymbol).then((selected) => {
      if (request !== pickId) return;
      if (selected) symbol.value = selected;
    }).catch(() => { /* The ticker can still be entered in the alert form. */ }).finally(() => {
      if (request !== pickId) return;
      picking = false;
      if (!dialog.open && !document.querySelector('dialog[open]')) {
        dialog.showModal();
        symbol.focus();
      }
      updatePriceControl();
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving) return;
    let normalized: string;
    try { normalized = marketSelection(symbol.value, '1m').symbol; }
    catch { announce('invalidSymbol'); symbol.focus(); return; }
    const target = price.valueAsNumber;
    if (!Number.isFinite(target) || target <= 0) {
      announce('invalidPrice');
      price.focus();
      return;
    }
    const expiry = expires.value ? Math.floor(new Date(expires.value).getTime() / 1000) : null;
    if (expiry !== null && (!Number.isFinite(expiry) || expiry <= Date.now() / 1000)) {
      announce('invalidExpiry');
      expires.focus();
      return;
    }
    const input: AlertInput = {
      symbol: normalized, condition: condition.value as AlertCondition, price: target,
      frequency: frequency.value as AlertFrequency, expiresAt: expiry,
    };
    const id = editing;
    void mutate(() => id === undefined ? options.create(input) : options.update(id, input), 'saved', resetForm);
  });
  symbol.addEventListener('input', updatePriceControl);
  dialog.addEventListener('close', () => {
    if (!picking) launcher.focus();
  });
  launcher.addEventListener('click', () => open());

  function localize() {
    title.textContent = label('title');
    close.textContent = label('close');
    monitorHelp.textContent = label('monitorHelp');
    rulesTab.textContent = label('rules');
    eventsTab.textContent = label('events');
    reload.textContent = label('refresh');
    formHelp.textContent = label('ruleHelp');
    search.textContent = label('search');
    useChartPrice.textContent = label('chartPrice');
    cancel.textContent = label('cancel');
    for (const [caption, key] of fields) caption.textContent = label(key);
    symbol.placeholder = label('example');
    setOptions(condition, conditions);
    setOptions(frequency, frequencies);
    paintMonitor(monitor);
    updateNotifications();
    updateForm();
    announce(statusKey);
    renderRules();
    renderEvents();
  }
  onLocaleChange(localize);
  localize();
  chooseTab('rules');

  function receive(event: AlertEvent) {
    if (shownEvents.has(event.id)) return;
    shownEvents.add(event.id);
    if (shownEvents.size > 500) shownEvents.delete(shownEvents.values().next().value!);
    received.set(event.id, event);
    if (received.size > 200) received.delete(received.keys().next().value!);
    combineEvents();
    if (dialog.open) {
      renderEvents();
      void refresh();
    }
    const toast = control('div', 'price-alert-toast');
    const content = control('div', 'price-alert-toast-content');
    content.append(control('strong', '', label('toastTitle', { symbol: event.symbol })),
      control('p', '', `${label(event.condition)} ${quote(event.targetPrice)} · ${label('observed', { price: quote(event.price) })}`));
    const remove = () => toast.remove();
    const dismiss = button('dismiss', remove);
    dismiss.textContent = '×';
    dismiss.title = label('dismiss');
    dismiss.setAttribute('aria-label', label('dismiss'));
    const openToast = symbolButton(event.symbol);
    openToast.addEventListener('click', remove, { once: true });
    toast.append(content, openToast, dismiss);
    notices.append(toast);
    while (notices.childElementCount > 3) notices.firstElementChild?.remove();
    window.setTimeout(remove, 12000);
  }

  return { open, refresh, receive, setMonitor };
}
