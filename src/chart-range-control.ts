import './chart-range-control.css';
import type { ChartRangePreset } from './chart-range';
import { getLocale, onLocaleChange, t } from './i18n';

export interface ChartRangeControlState {
  selected?: ChartRangePreset;
  pending?: ChartRangePreset;
  disabled?: boolean;
  warning?: string;
  retry?: ChartRangePreset;
}

const ranges = {
  '1D': { short: ['1 日', '1D'], full: ['最近 1 个交易日', 'Last trading day'] },
  '5D': { short: ['5 日', '5D'], full: ['最近 5 个交易日', 'Last 5 trading days'] },
  '1M': { short: ['1 月', '1M'], full: ['最近 1 个月', 'Last month'] },
  '3M': { short: ['3 月', '3M'], full: ['最近 3 个月', 'Last 3 months'] },
  '6M': { short: ['6 月', '6M'], full: ['最近 6 个月', 'Last 6 months'] },
  YTD: { short: ['年初至今', 'YTD'], full: ['年初至今', 'Year to date'] },
  '1Y': { short: ['1 年', '1Y'], full: ['最近 1 年', 'Last year'] },
  '5Y': { short: ['5 年', '5Y'], full: ['最近 5 年', 'Last 5 years'] },
  all: { short: ['全部', 'All'], full: ['全部已加载行情', 'All loaded history'] },
} as const satisfies Record<ChartRangePreset, { short: readonly [string, string]; full: readonly [string, string] }>;

const presets = Object.keys(ranges) as ChartRangePreset[];
const localeIndex = () => getLocale() === 'en' ? 1 : 0;

export function createChartRangeControl(host: HTMLElement, onSelect: (preset: ChartRangePreset) => void) {
  const control = document.createElement('div');
  control.className = 'chart-range-control';
  control.dataset.i18nIgnore = '';
  const toolbar = document.createElement('div');
  toolbar.className = 'chart-range-shortcuts';
  toolbar.setAttribute('role', 'toolbar');
  const feedback = document.createElement('div');
  feedback.className = 'chart-range-control-feedback';
  const status = document.createElement('p');
  status.className = 'chart-range-control-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'button subtle chart-range-retry';
  retry.dataset.chartRangeRetry = '';
  retry.hidden = true;
  feedback.append(status, retry);
  control.append(toolbar, feedback);
  host.append(control);

  let state: ChartRangeControlState = {};
  let tabbable = presets[0];
  const buttons = new Map<ChartRangePreset, HTMLButtonElement>();
  const blocked = () => Boolean(state.disabled || state.pending);

  function focusButton(preset: ChartRangePreset) {
    tabbable = preset;
    for (const [id, button] of buttons) button.tabIndex = id === preset ? 0 : -1;
  }

  for (const preset of presets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button subtle';
    button.dataset.chartRange = preset;
    button.tabIndex = preset === tabbable ? 0 : -1;
    button.addEventListener('focus', () => focusButton(preset));
    button.addEventListener('click', () => { if (!blocked()) onSelect(preset); });
    buttons.set(preset, button);
    toolbar.append(button);
  }

  toolbar.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    event.stopPropagation();
    const index = presets.indexOf(tabbable);
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    const next = event.key === 'Home' ? presets[0] : event.key === 'End' ? presets.at(-1)
      : presets[(index + step + presets.length) % presets.length];
    if (next) buttons.get(next)?.focus();
  });

  retry.addEventListener('click', () => {
    if (blocked() || !state.retry) return;
    const preset = state.retry;
    buttons.get(preset)?.focus({ preventScroll: true });
    onSelect(preset);
  });

  function render() {
    const lang = localeIndex();
    toolbar.setAttribute('aria-label', lang ? 'Chart time range' : '图表时间范围');
    toolbar.setAttribute('aria-busy', String(Boolean(state.pending)));
    for (const [preset, button] of buttons) {
      const { short, full } = ranges[preset];
      if (button.textContent !== short[lang]) button.textContent = short[lang];
      button.title = full[lang];
      button.setAttribute('aria-label', full[lang]);
      button.setAttribute('aria-pressed', String(state.selected === preset));
      button.setAttribute('aria-disabled', String(blocked()));
      button.toggleAttribute('data-chart-range-loading', state.pending === preset);
    }
    const pending = state.pending ? ranges[state.pending].full[lang] : '';
    const message = pending ? (lang ? `Loading chart range · ${pending}…` : `正在加载行情 · ${pending}…`) : state.warning ? t(state.warning) : '';
    if (status.textContent !== message) status.textContent = message;
    status.dataset.tone = !pending && state.warning ? 'warning' : '';
    retry.textContent = lang ? 'Retry' : '重试';
    retry.hidden = !state.retry || Boolean(state.pending);
    retry.setAttribute('aria-disabled', String(blocked()));
    feedback.classList.toggle('chart-range-control-feedback-empty', !message && retry.hidden);
  }

  const stopLocale = onLocaleChange(render);
  render();
  return {
    update(next: ChartRangeControlState) {
      if (next.selected === state.selected && next.pending === state.pending && next.disabled === state.disabled
        && next.warning === state.warning && next.retry === state.retry) return;
      state = { ...next };
      render();
    },
    destroy() { stopLocale(); control.remove(); },
  };
}
