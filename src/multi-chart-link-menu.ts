import { getLocale, onLocaleChange } from './i18n';
import { chartLinkGroups, type ChartLinkGroup, type ChartLinkKind } from './multi-chart-links';
import './multi-chart-link-menu.css';

export interface ChartLinkMenuState {
  targetLabel: string;
  groups: Record<ChartLinkKind, ChartLinkGroup | null>;
  global: Record<ChartLinkKind, boolean>;
}

interface ChartLinkMenuOptions {
  read: () => ChartLinkMenuState | undefined;
  apply: (kind: ChartLinkKind, group: ChartLinkGroup | null) => boolean;
}

const copy = {
  'zh-CN': {
    title: '图表联动', badge: '联动', close: '关闭图表联动', symbol: '标的联动', period: '周期联动',
    shortSymbol: '标', shortPeriod: '周', all: '全部图表', shortAll: '全', none: '不联动',
    group: (value: string) => `${value} 组`,
    layout: '目前与布局中的全部图表同步。选择分组或不联动会关闭这一项全局同步。',
    hint: '同组图表同步对应的设置。标的和周期可以使用不同的组。',
    failed: '未能更新联动设置。',
  },
  en: {
    title: 'Chart linking', badge: 'Link', close: 'Close chart linking', symbol: 'Symbol group', period: 'Interval group',
    shortSymbol: 'S', shortPeriod: 'I', all: 'All charts', shortAll: 'All', none: 'Unlinked',
    group: (value: string) => `Group ${value}`,
    layout: 'This setting currently syncs every chart in the layout. Choosing a group or Unlinked turns off this layout-wide sync.',
    hint: 'Charts in the same group share the selected setting. Symbol and interval can use different groups.',
    failed: 'Could not update chart linking.',
  },
};

const kinds = ['symbol', 'period'] as const;
const all = 'all';
let menuCount = 0;

export function chartLinkBadge(state: ChartLinkMenuState): { text: string; description: string } {
  const words = copy[getLocale() === 'en' ? 'en' : 'zh-CN'];
  const active = kinds.flatMap((kind) => {
    const group = state.global[kind] ? words.shortAll : state.groups[kind];
    if (!group) return [];
    return [`${kind === 'symbol' ? words.shortSymbol : words.shortPeriod} ${group}`];
  });
  const details = kinds.map((kind) => {
    const group = state.groups[kind];
    const value = state.global[kind] ? words.all : group ? words.group(group) : words.none;
    return `${words[kind]} ${value}`;
  });
  return { text: active.join(' · ') || words.badge, description: [words.title, state.targetLabel, ...details].filter(Boolean).join(' · ') };
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

export function createChartLinkMenu(options: ChartLinkMenuOptions) {
  const dialog = node('dialog', 'chart-link-menu');
  menuCount++;
  dialog.id = menuCount === 1 ? 'chart-link-menu' : `chart-link-menu-${menuCount}`;
  dialog.dataset.i18nIgnore = '';
  const header = node('header', 'chart-link-menu-header');
  const heading = node('div', 'chart-link-menu-heading');
  const title = node('h2');
  title.id = `${dialog.id}-title`;
  dialog.setAttribute('aria-labelledby', title.id);
  const target = node('p', 'chart-link-menu-target');
  target.id = `${dialog.id}-target`;
  dialog.setAttribute('aria-describedby', target.id);
  heading.append(title, target);
  const dismiss = node('button', 'button subtle chart-link-menu-close', '×');
  dismiss.type = 'button';
  dismiss.dataset.chartLinkClose = '';
  header.append(heading, dismiss);
  const content = node('div', 'chart-link-menu-body');
  const hint = node('p', 'chart-link-menu-hint');
  content.append(hint);
  const fields = kinds.map((kind) => {
    const row = node('div', 'chart-link-menu-field');
    const label = node('label');
    const caption = node('span');
    const select = node('select');
    select.dataset.chartLinkKind = kind;
    const layoutOption = new Option('', all);
    layoutOption.disabled = true;
    select.append(layoutOption, new Option('', ''), ...chartLinkGroups.map((group) => new Option('', group)));
    const notice = node('p', 'chart-link-menu-layout');
    notice.id = `${dialog.id}-${kind}-layout`;
    label.append(caption, select);
    row.append(label, notice);
    content.append(row);
    return { kind, select, caption, layoutOption, notice };
  });
  const status = node('p', 'chart-link-menu-status');
  status.setAttribute('role', 'status');
  content.append(status);
  dialog.append(header, content);
  document.body.append(dialog);

  let opener: HTMLElement | undefined;
  let failed = false;

  function render(state: ChartLinkMenuState) {
    const words = copy[getLocale() === 'en' ? 'en' : 'zh-CN'];
    title.textContent = words.title;
    target.textContent = state.targetLabel;
    dismiss.title = words.close;
    dismiss.setAttribute('aria-label', words.close);
    hint.textContent = words.hint;
    status.textContent = failed ? words.failed : '';
    for (const { kind, select, caption, layoutOption, notice } of fields) {
      caption.textContent = words[kind];
      layoutOption.textContent = words.all;
      layoutOption.hidden = !state.global[kind];
      select.options[1].textContent = words.none;
      chartLinkGroups.forEach((group, index) => { select.options[index + 2].textContent = words.group(group); });
      const value = state.global[kind] ? all : state.groups[kind] ?? '';
      if (select.value !== value) select.value = value;
      notice.hidden = !state.global[kind];
      notice.textContent = words.layout;
      if (state.global[kind]) select.setAttribute('aria-describedby', notice.id);
      else select.removeAttribute('aria-describedby');
    }
  }

  function close() {
    if (!dialog.open) return;
    dialog.close();
    const previous = opener;
    opener = undefined;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }

  function refresh() {
    if (!dialog.open) return;
    const state = options.read();
    if (state) render(state);
    else close();
  }

  for (const { kind, select } of fields) {
    select.addEventListener('change', () => {
      const state = options.read();
      if (!state) { close(); return; }
      const value = select.value;
      const group = value === '' ? null : chartLinkGroups.find((candidate) => candidate === value);
      if (group === undefined || (!state.global[kind] && state.groups[kind] === group)) { render(state); return; }
      failed = !options.apply(kind, group);
      refresh();
    });
  }
  dismiss.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const { left, top, right, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
  });

  function open(trigger?: HTMLElement) {
    const state = options.read();
    if (!state || !dialog.isConnected) return false;
    if (dialog.open) { render(state); return true; }
    if (document.querySelector('dialog[open]')) return false;
    failed = false;
    opener = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    render(state);
    dialog.showModal();
    fields[0].select.focus({ preventScroll: true });
    return true;
  }

  const stopLocale = onLocaleChange(refresh);
  return {
    open, close, refresh, isOpen: () => dialog.open,
    destroy() { close(); stopLocale(); dialog.remove(); },
  };
}
