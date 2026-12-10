import './chart-display-settings.css';
import {
  chartPriceSourceLabel, chartPriceSources, readChartDisplayPreferences, sameChartDisplayPreferences, type ChartDisplayPreferences,
} from './chart-display-preferences';
import { getLocale, onLocaleChange, translateLabel } from './i18n';

export interface ChartDisplaySettingsTarget {
  label: string;
  read(): ChartDisplayPreferences;
  apply(preferences: ChartDisplayPreferences): void;
  available?(): boolean;
  style?(): string;
  companyEventsAvailable?(): boolean;
}

const copy = {
  title: ['图表设置', 'Chart settings'],
  close: ['关闭图表设置', 'Close chart settings'],
  guides: ['参考线', 'Guides'],
  quotes: ['行情显示', 'Market display'],
  timeAxis: ['时间轴', 'Time axis'],
  series: ['价格序列', 'Price series'],
  companyEvents: ['公司事件', 'Company events'],
  dividendEvents: ['分红标记', 'Dividend markers'],
  splitEvents: ['拆并股标记', 'Split markers'],
  earningsEvents: ['财报日期', 'Earnings dates'],
  companyEventsUnavailable: ['在长桥行情图上可开启公司事件标记。', 'Company event markers are available on Longbridge market charts.'],
  priceSource: ['价格来源', 'Price source'],
  priceOnlyAutoScale: ['仅按主图价格自动缩放', 'Scale price chart only'],
  columnsColorByPreviousClose: ['按相邻柱的价格变化着色', 'Color columns by change from the previous column'],
  volumeCandlesColorByPreviousClose: ['成交量 K 线按前收盘价着色', 'Color volume candles by previous close'],
  baselineLevel: ['基准位置 (%)', 'Base level (%)'],
  baselineHint: ['0% 为价格窗底部，100% 为顶部。', '0% is the bottom of the price pane. 100% is the top.'],
  grid: ['网格线', 'Grid lines'],
  crosshair: ['十字光标', 'Crosshair'],
  both: ['横线与竖线', 'Both directions'],
  horizontal: ['仅横线', 'Horizontal only'],
  vertical: ['仅竖线', 'Vertical only'],
  none: ['不显示', 'Off'],
  volume: ['显示成交量', 'Show volume'],
  keepHistoricalPosition: ['切换周期时保留历史位置', 'Keep historical position when changing intervals'],
  lastPriceLine: ['显示最新价线', 'Show last price line'],
  lastPriceLabel: ['在价格轴显示最新价', 'Show last price on scale'],
  barCloseCountdown: ['显示 K 线收盘倒计时', 'Show bar close countdown'],
  reset: ['恢复默认', 'Restore defaults'],
  cancel: ['取消', 'Cancel'],
  apply: ['应用', 'Apply'],
  stale: ['图表或设置已变更，请重新打开图表设置。', 'The chart or its settings changed. Reopen chart settings.'],
  failed: ['无法应用图表设置，可重试。', 'Could not apply chart settings. Try again.'],
  invalidBaseline: ['基准位置必须在 0% 到 100% 之间。', 'Enter a baseline position between 0% and 100%.'],
} as const;

type CopyKey = keyof typeof copy;
const label = (key: CopyKey) => translateLabel(copy[key]);
const directions = ['both', 'horizontal', 'vertical', 'none'] as const;
const priceSeriesStyles = new Set(['line', 'line-markers', 'step-line', 'area', 'baseline', 'columns']);
const companyEventFields = ['dividendEvents', 'splitEvents', 'earningsEvents'] as const;

interface DisplaySettingsSession {
  target: ChartDisplaySettingsTarget;
  original: ChartDisplayPreferences;
  style?: string;
  companyEventsAvailable: boolean;
  opener?: HTMLElement;
  previousFocus?: HTMLElement;
}

export function createChartDisplaySettings() {
  const dialog = document.createElement('dialog');
  dialog.id = 'chart-display-settings-dialog';
  dialog.className = 'chart-display-settings';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'chart-display-settings-title');
  dialog.setAttribute('aria-describedby', 'chart-display-settings-target');
  dialog.innerHTML = `
    <header class="chart-display-settings-header">
      <div>
        <h2 id="chart-display-settings-title" data-copy="title"></h2>
        <p id="chart-display-settings-target"></p>
      </div>
      <button class="button subtle" type="button" data-chart-display-action="close">×</button>
    </header>
    <form class="chart-display-settings-form" novalidate>
      <div class="chart-display-settings-body">
        <fieldset>
          <legend data-copy="guides"></legend>
          <label class="chart-display-settings-select">
            <span data-copy="grid"></span>
            <select data-chart-display-field="grid" name="grid">
              ${directions.map((value) => `<option value="${value}" data-copy="${value}"></option>`).join('')}
            </select>
          </label>
          <label class="chart-display-settings-select">
            <span data-copy="crosshair"></span>
            <select data-chart-display-field="crosshair" name="crosshair">
              ${directions.map((value) => `<option value="${value}" data-copy="${value}"></option>`).join('')}
            </select>
          </label>
        </fieldset>
        <fieldset>
          <legend data-copy="quotes"></legend>
          <label class="chart-display-settings-check">
            <input type="checkbox" data-chart-display-field="volume" name="volume"><span data-copy="volume"></span>
          </label>
          <label class="chart-display-settings-check">
            <input type="checkbox" data-chart-display-field="lastPriceLine" name="lastPriceLine"><span data-copy="lastPriceLine"></span>
          </label>
          <label class="chart-display-settings-check">
            <input type="checkbox" data-chart-display-field="lastPriceLabel" name="lastPriceLabel"><span data-copy="lastPriceLabel"></span>
          </label>
          <label class="chart-display-settings-check">
            <input type="checkbox" data-chart-display-field="barCloseCountdown" name="barCloseCountdown"><span data-copy="barCloseCountdown"></span>
          </label>
        </fieldset>
        <fieldset>
          <legend data-copy="timeAxis"></legend>
          <label class="chart-display-settings-check">
            <input type="checkbox" data-chart-display-field="keepHistoricalPosition" name="keepHistoricalPosition"><span data-copy="keepHistoricalPosition"></span>
          </label>
        </fieldset>
        <fieldset data-chart-display-series>
          <legend data-copy="series"></legend>
          <label class="chart-display-settings-check">
            <input type="checkbox" data-chart-display-field="priceOnlyAutoScale" name="priceOnlyAutoScale"><span data-copy="priceOnlyAutoScale"></span>
          </label>
          <label class="chart-display-settings-select" data-chart-display-source>
            <span data-copy="priceSource"></span>
            <select data-chart-display-field="priceSource" name="priceSource">
              ${chartPriceSources.map((source) => `<option value="${source}"></option>`).join('')}
            </select>
          </label>
          <label class="chart-display-settings-check" data-chart-display-columns-color hidden>
            <input type="checkbox" data-chart-display-field="columnsColorByPreviousClose" name="columnsColorByPreviousClose"><span data-copy="columnsColorByPreviousClose"></span>
          </label>
          <label class="chart-display-settings-check" data-chart-display-volume-candles-color hidden>
            <input type="checkbox" data-chart-display-field="volumeCandlesColorByPreviousClose" name="volumeCandlesColorByPreviousClose"><span data-copy="volumeCandlesColorByPreviousClose"></span>
          </label>
          <label class="chart-display-settings-select" data-chart-display-baseline hidden>
            <span data-copy="baselineLevel"></span>
            <input type="number" min="0" max="100" step="any" inputmode="decimal" required aria-describedby="chart-display-baseline-hint" data-chart-display-field="baselineLevel" name="baselineLevel">
          </label>
          <p id="chart-display-baseline-hint" class="chart-display-settings-hint" data-copy="baselineHint" hidden></p>
        </fieldset>
        <fieldset data-chart-display-company-events>
          <legend data-copy="companyEvents"></legend>
          ${companyEventFields.map((field) => `
            <label class="chart-display-settings-check">
              <input type="checkbox" data-chart-display-field="${field}" name="${field}"><span data-copy="${field}"></span>
            </label>`).join('')}
          <p id="chart-display-company-events-hint" class="chart-display-settings-hint" data-copy="companyEventsUnavailable" hidden></p>
        </fieldset>
        <p id="chart-display-settings-status" class="chart-display-settings-status" role="status" aria-live="polite" aria-atomic="true"></p>
      </div>
      <footer class="chart-display-settings-footer">
        <button class="button subtle" type="button" data-chart-display-action="reset" data-copy="reset"></button>
        <div class="chart-display-settings-actions">
          <button class="button subtle" type="button" data-chart-display-action="cancel" data-copy="cancel"></button>
          <button class="button primary" type="submit" data-chart-display-action="apply" data-copy="apply"></button>
        </div>
      </footer>
    </form>`;
  document.body.append(dialog);

  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-chart-display-action="${name}"]`);
  const grid = find<HTMLSelectElement>('[data-chart-display-field="grid"]');
  const crosshair = find<HTMLSelectElement>('[data-chart-display-field="crosshair"]');
  const volume = find<HTMLInputElement>('[data-chart-display-field="volume"]');
  const lastPriceLine = find<HTMLInputElement>('[data-chart-display-field="lastPriceLine"]');
  const lastPriceLabel = find<HTMLInputElement>('[data-chart-display-field="lastPriceLabel"]');
  const barCloseCountdown = find<HTMLInputElement>('[data-chart-display-field="barCloseCountdown"]');
  const keepHistoricalPosition = find<HTMLInputElement>('[data-chart-display-field="keepHistoricalPosition"]');
  const priceOnlyAutoScale = find<HTMLInputElement>('[data-chart-display-field="priceOnlyAutoScale"]');
  const priceSourceLabel = find<HTMLLabelElement>('[data-chart-display-source]');
  const priceSource = find<HTMLSelectElement>('[data-chart-display-field="priceSource"]');
  const columnsColorLabel = find<HTMLLabelElement>('[data-chart-display-columns-color]');
  const columnsColorByPreviousClose = find<HTMLInputElement>('[data-chart-display-field="columnsColorByPreviousClose"]');
  const volumeCandlesColorLabel = find<HTMLLabelElement>('[data-chart-display-volume-candles-color]');
  const volumeCandlesColorByPreviousClose = find<HTMLInputElement>('[data-chart-display-field="volumeCandlesColorByPreviousClose"]');
  const baseline = find<HTMLLabelElement>('[data-chart-display-baseline]');
  const baselineLevel = find<HTMLInputElement>('[data-chart-display-field="baselineLevel"]');
  const baselineHint = find('#chart-display-baseline-hint');
  const companyEvents = find<HTMLFieldSetElement>('[data-chart-display-company-events]');
  const companyEventsHint = find('#chart-display-company-events-hint');
  const companyEventControls = companyEventFields.map((field) => ({
    field, input: find<HTMLInputElement>(`[data-chart-display-field="${field}"]`),
  }));
  const form = find<HTMLFormElement>('form');
  const scope = find('#chart-display-settings-target');
  const status = find('.chart-display-settings-status');
  let session: DisplaySettingsSession | undefined;
  let error: 'stale' | 'failed' | 'invalidBaseline' | undefined;

  function paintStatus() {
    const text = error ? label(error) : '';
    if (status.textContent !== text) status.textContent = text;
    action('apply').disabled = error === 'stale';
    if (error === 'invalidBaseline') {
      baselineLevel.setAttribute('aria-invalid', 'true');
      baselineLevel.setAttribute('aria-describedby', `${baselineHint.id} ${status.id}`);
    } else {
      baselineLevel.removeAttribute('aria-invalid');
      baselineLevel.setAttribute('aria-describedby', baselineHint.id);
    }
  }

  function localize() {
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-copy]')) element.textContent = label(element.dataset.copy as CopyKey);
    const locale = getLocale();
    chartPriceSources.forEach((source, index) => { priceSource.options[index].textContent = chartPriceSourceLabel(source, locale); });
    if (session) scope.textContent = session.target.label;
    action('close').setAttribute('aria-label', label('close'));
    paintStatus();
  }

  function setDraft(preferences: ChartDisplayPreferences) {
    grid.value = preferences.grid;
    crosshair.value = preferences.crosshair;
    volume.checked = preferences.volume;
    lastPriceLine.checked = preferences.lastPriceLine;
    lastPriceLabel.checked = preferences.lastPriceLabel;
    barCloseCountdown.checked = preferences.barCloseCountdown;
    keepHistoricalPosition.checked = preferences.keepHistoricalPosition;
    priceOnlyAutoScale.checked = preferences.priceOnlyAutoScale;
    priceSource.value = preferences.priceSource;
    columnsColorByPreviousClose.checked = preferences.columnsColorByPreviousClose;
    volumeCandlesColorByPreviousClose.checked = preferences.volumeCandlesColorByPreviousClose;
    baselineLevel.value = String(preferences.baselineLevel);
    for (const { field, input } of companyEventControls) input.checked = preferences[field];
  }

  function readDraft(original: ChartDisplayPreferences) {
    const next = readChartDisplayPreferences({
      grid: grid.value, crosshair: crosshair.value, volume: volume.checked,
      lastPriceLine: lastPriceLine.checked, lastPriceLabel: lastPriceLabel.checked,
      barCloseCountdown: barCloseCountdown.checked,
      keepHistoricalPosition: keepHistoricalPosition.checked,
      priceOnlyAutoScale: priceOnlyAutoScale.checked,
      priceSource: priceSource.disabled ? original.priceSource : priceSource.value,
      baselineLevel: baselineLevel.disabled ? original.baselineLevel : baselineLevel.valueAsNumber,
      columnsColorByPreviousClose: columnsColorByPreviousClose.disabled ? original.columnsColorByPreviousClose : columnsColorByPreviousClose.checked,
      volumeCandlesColorByPreviousClose: volumeCandlesColorByPreviousClose.disabled
        ? original.volumeCandlesColorByPreviousClose : volumeCandlesColorByPreviousClose.checked,
    });
    for (const { field, input } of companyEventControls) next[field] = companyEvents.disabled ? original[field] : input.checked;
    return next;
  }

  function finish() {
    const previous = session;
    session = undefined;
    if (!previous) return;
    const control = [previous.opener, previous.previousFocus].find((element) =>
      element?.isConnected && !element.closest('[hidden], [inert]') && element.getClientRects().length > 0);
    control?.focus({ preventScroll: true });
  }

  function close() {
    if (dialog.open) dialog.close();
    finish();
  }

  function open(target: ChartDisplaySettingsTarget, opener?: HTMLElement): boolean {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    let original: ChartDisplayPreferences;
    let style: string | undefined;
    let companyEventsAvailable: boolean;
    try {
      if (target.available?.() === false) return false;
      original = readChartDisplayPreferences(target.read());
      style = target.style?.();
      companyEventsAvailable = target.companyEventsAvailable?.() !== false;
    } catch { return false; }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    session = { target, original, style, companyEventsAvailable, opener, previousFocus };
    error = undefined;
    priceSourceLabel.hidden = priceSource.disabled = style !== undefined && !priceSeriesStyles.has(style);
    columnsColorLabel.hidden = columnsColorByPreviousClose.disabled = style !== 'columns';
    volumeCandlesColorLabel.hidden = volumeCandlesColorByPreviousClose.disabled = style !== 'volume-candles';
    baseline.hidden = style !== 'baseline';
    baselineLevel.disabled = baseline.hidden;
    baselineHint.hidden = baseline.hidden;
    companyEvents.disabled = !companyEventsAvailable;
    companyEventsHint.hidden = companyEventsAvailable;
    if (companyEventsAvailable) companyEvents.removeAttribute('aria-describedby');
    else companyEvents.setAttribute('aria-describedby', companyEventsHint.id);
    setDraft(original);
    localize();
    dialog.showModal();
    grid.focus({ preventScroll: true });
    return true;
  }

  action('close').addEventListener('click', close);
  action('cancel').addEventListener('click', close);
  action('reset').addEventListener('click', () => {
    const defaults = readChartDisplayPreferences(undefined);
    if (session && companyEvents.disabled) {
      for (const field of companyEventFields) defaults[field] = session.original[field];
    }
    setDraft(defaults);
    if (error && error !== 'stale') { error = undefined; paintStatus(); }
  });
  form.addEventListener('input', () => {
    if (error && error !== 'stale') { error = undefined; paintStatus(); }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const active = session;
    if (!active || !dialog.open || error === 'stale') return;
    const { target, original, style, companyEventsAvailable } = active;
    try {
      if (target.available?.() === false || target.style?.() !== style
        || (target.companyEventsAvailable?.() !== false) !== companyEventsAvailable
        || !sameChartDisplayPreferences(original, readChartDisplayPreferences(target.read()))) {
        error = 'stale';
        paintStatus();
        action('cancel').focus({ preventScroll: true });
        return;
      }
      if (!baselineLevel.disabled && !baselineLevel.validity.valid) {
        error = 'invalidBaseline';
        paintStatus();
        baselineLevel.focus({ preventScroll: true });
        return;
      }
      const next = readDraft(original);
      if (!sameChartDisplayPreferences(original, next)) target.apply(next);
      close();
    } catch {
      error = 'failed';
      paintStatus();
    }
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) finish(); });
  onLocaleChange(localize);
  localize();
  return { open };
}
