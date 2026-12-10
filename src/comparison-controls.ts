import './comparison.css';
import { onLocaleChange, t } from './i18n';

const displayModes = {
  relative: '同轴涨跌幅',
  price: '独立价格轴（单标的）',
  pane: '独立价格副图',
} as const;

export interface ComparisonElements {
  toggle: HTMLButtonElement;
  bar: HTMLElement;
  display: HTMLSelectElement;
  list: HTMLElement;
  status: HTMLElement;
}

export function createChartComparisonControls(slot?: number) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'button subtle comparison-toggle';
  toggle.dataset.i18nIgnore = '';
  toggle.hidden = true;
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-controls', 'symbol-dialog');
  const plus = document.createElement('span');
  plus.textContent = '+';
  plus.setAttribute('aria-hidden', 'true');
  const caption = document.createElement('span');
  toggle.append(plus, caption);

  const bar = document.createElement('section');
  bar.className = 'comparison-bar';
  bar.hidden = true;
  const display = document.createElement('select');
  display.className = 'comparison-display';
  display.dataset.i18nIgnore = '';
  const options = Object.entries(displayModes).map(([value, title]) => {
    const option = document.createElement('option');
    option.value = value;
    display.append(option);
    return { option, title };
  });
  const list = document.createElement('ul');
  list.className = 'comparison-list';
  const status = document.createElement('p');
  status.className = 'comparison-status';
  status.setAttribute('role', 'status');
  bar.append(display, list, status);

  if (slot === undefined) {
    toggle.id = 'add-chart-comparison';
    bar.id = 'comparison-bar';
    display.id = 'comparison-mode';
    list.id = 'comparison-legend';
    status.id = 'comparison-status';
  } else {
    toggle.classList.add('multi-chart-compare');
    bar.classList.add('multi-chart-comparison-bar');
  }

  function localize() {
    const context = slot === undefined ? '' : ` · ${t('副图 {slot}', { slot })}`;
    caption.textContent = t('比较');
    toggle.setAttribute('aria-label', `${t('比较标的')}${context}`);
    bar.setAttribute('aria-label', `${t('标的比较')}${context}`);
    display.setAttribute('aria-label', t('比较显示方式'));
    list.setAttribute('aria-label', t('比较标的'));
    for (const { option, title } of options) option.textContent = t(title);
  }

  localize();
  const unsubscribeLocale = onLocaleChange(localize);
  return {
    toggle, bar, display, list, status,
    destroy() {
      unsubscribeLocale();
      toggle.remove();
      bar.remove();
    },
  };
}
