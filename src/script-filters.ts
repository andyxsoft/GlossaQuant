import { t } from './i18n';
import { topicNames } from './examples';
import { scriptTopics } from './preset-search';

const lists = {
  all: '全部列表', builtin: '内置', community: '社区', library: '我的脚本', favorite: '已收藏', active: '图表中',
};

export function createScriptFilters(search: HTMLInputElement, refresh: () => void) {
  const field = search.parentElement!;
  const source = document.createElement('select');
  source.id = 'script-list-filter';
  source.dataset.i18nIgnore = '';
  for (const value of Object.keys(lists)) source.append(new Option('', value));
  source.onchange = refresh;
  field.prepend(source);

  let topic = '';
  const categories = document.createElement('div');
  categories.className = 'script-categories';
  categories.dataset.i18nIgnore = '';
  categories.setAttribute('role', 'group');
  const filters = topicNames.map(key => {
    const button = document.createElement('button');
    const name = document.createElement('span');
    const count = document.createElement('span');
    button.type = 'button';
    button.append(name, count);
    button.onclick = () => {
      topic = key === topic ? '' : key;
      refresh();
    };
    categories.append(button);
    return { key, name, count, button };
  });
  const status = document.createElement('p');
  status.className = 'script-preview-hint';
  status.dataset.i18nIgnore = '';
  status.setAttribute('role', 'status');
  field.after(categories, status);

  function localize() {
    source.setAttribute('aria-label', t('选择脚本列表'));
    for (const option of source.options) option.textContent = t(lists[option.value as keyof typeof lists]);
    categories.setAttribute('aria-label', t('按用途筛选'));
    for (const { key, name } of filters) name.textContent = t(key);
  }

  function render(candidates: ReadonlySet<string>, matches: number, filtered: boolean) {
    const counts = new Map<string, number>();
    for (const id of candidates) {
      for (const key of scriptTopics(id)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const { key, button, count } of filters) {
      const n = counts.get(key) ?? 0;
      button.hidden = !n && key !== topic;
      button.setAttribute('aria-pressed', String(key === topic));
      if (count.textContent !== String(n)) count.textContent = String(n);
    }
    categories.hidden = !counts.size && !topic;
    const hint = filtered ? t('匹配 {count} 个脚本', { count: matches }) : t('点模拟图看说明，勾选添加到图表');
    if (status.textContent !== hint) status.textContent = hint;
    status.hidden = filtered && !matches;
  }

  return {
    localize, render,
    get active() { return !!topic || source.value !== 'all'; },
    get signature() { return source.value + ':' + topic; },
    allowsList(group?: string) { return source.value === 'all' || !!group?.startsWith(source.value === 'community' ? 'preset-' : source.value + '-'); },
    allowsTopic(id: string) { return !topic || scriptTopics(id).includes(topic); },
    reset() { source.value = 'all'; topic = ''; },
  };
}

// Keep keyboard order aligned with visual order. Move only catalog nodes, never live chart rows.
const originalOrder = new WeakMap<Element, number>();
export function rankCatalog(panel: HTMLElement, scores: ReadonlyMap<Element, number>) {
  const ranks = new Map(scores);
  for (const root of panel.querySelectorAll('.preset-grid, .preset-categories')) {
    const items = [...root.children];
    items.forEach((item, i) => {
      if (!originalOrder.has(item)) originalOrder.set(item, i);
      if (item.hasAttribute('data-category')) {
        const rows = item.querySelectorAll('.preset:not([hidden])');
        ranks.set(item, Math.min(...[...rows].map(row => scores.get(row) ?? Infinity)));
      }
    });
    items.sort((a, b) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity)
      || originalOrder.get(a)! - originalOrder.get(b)!);
    items.forEach((item, i) => {
      if (root.children[i] !== item) root.insertBefore(item, root.children[i]);
    });
  }
}
