import './chart-script-settings.css';
import type { ChartScriptPlotStyles, ChartScriptStyleField } from './chart-script-style';
import { onLocaleChange, t, translateLabel } from './i18n';
import { createParameterField } from './parameters';
import type { PineInput, PineInputValue, Placement } from './pine';

export interface ChartScriptSettingsDraft {
  placement: Placement;
  inputs: Record<string, PineInputValue>;
  plotStyles?: ChartScriptPlotStyles;
}

export interface ChartScriptSettingsSnapshot extends ChartScriptSettingsDraft {
  inputFields: readonly PineInput[];
  styleFields?: readonly ChartScriptStyleField[];
}

export interface ChartScriptSettingsTarget {
  name: string;
  kind: 'indicator' | 'strategy';
  context?: string;
  read(): ChartScriptSettingsSnapshot;
  apply(draft: ChartScriptSettingsDraft): Promise<void> | void;
  available?(): boolean;
  resetToShared?(): Promise<void> | void;
  returnFocus?(): HTMLElement | undefined;
}

const copy = {
  indicator: ['指标设置', 'Indicator settings'],
  strategy: ['策略设置', 'Strategy settings'],
  close: ['关闭脚本设置', 'Close script settings'],
  params: ['参数', 'Inputs'],
  noInputs: ['此脚本没有可配置的参数。', 'This script has no configurable inputs.'],
  placement: ['显示位置', 'Placement'],
  auto: ['随脚本', 'Auto'],
  main: ['主图', 'Main chart'],
  pane: ['副图', 'Separate pane'],
  style: ['输出样式', 'Plot styles'],
  show: ['显示', 'Show'],
  width: ['线宽', 'Line width'],
  original: ['原始', 'Original'],
  reset: ['恢复默认', 'Restore defaults'],
  shared: ['恢复主图设置', 'Follow main chart settings'],
  cancel: ['取消', 'Cancel'],
  apply: ['应用', 'Apply'],
  applying: ['正在应用设置…', 'Applying settings…'],
  stale: ['脚本或图表已变更，请重新打开设置。', 'The script or chart changed. Reopen settings.'],
  invalid: ['请检查参数的格式和范围。', 'Check the input format and allowed range.'],
  failed: ['无法应用脚本设置。', 'Could not apply script settings.'],
} as const;

type CopyKey = keyof typeof copy;
const label = (key: CopyKey) => translateLabel(copy[key]);
const placements = ['auto', 'main', 'pane'] as const;
const widths = [1, 2, 3, 4] as const;

interface StyleControl {
  field: ChartScriptStyleField;
  visible: HTMLInputElement;
  width?: HTMLSelectElement;
  original?: HTMLOptionElement;
}

interface SettingsSession {
  target: ChartScriptSettingsTarget;
  snapshot: ChartScriptSettingsSnapshot;
  opener?: HTMLElement;
  previousFocus?: HTMLElement;
  reset: boolean;
}

function sameSettings(first: ChartScriptSettingsDraft, second: ChartScriptSettingsDraft) {
  if (first.placement !== second.placement) return false;
  const inputs = new Set([...Object.keys(first.inputs), ...Object.keys(second.inputs)]);
  for (const id of inputs) if (first.inputs[id] !== second.inputs[id]) return false;
  const styles = new Set([...Object.keys(first.plotStyles ?? {}), ...Object.keys(second.plotStyles ?? {})]);
  for (const key of styles) {
    if (first.plotStyles?.[key]?.visible !== second.plotStyles?.[key]?.visible
      || first.plotStyles?.[key]?.width !== second.plotStyles?.[key]?.width) return false;
  }
  return true;
}

export function createChartScriptSettings() {
  const dialog = document.createElement('dialog');
  dialog.id = 'chart-script-settings-dialog';
  dialog.className = 'chart-script-settings';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'chart-script-settings-title');
  dialog.setAttribute('aria-describedby', 'chart-script-settings-name chart-script-settings-context');
  dialog.innerHTML = `
    <header class="chart-script-settings-header">
      <div>
        <h2 id="chart-script-settings-title"></h2>
        <strong id="chart-script-settings-name"></strong>
        <p id="chart-script-settings-context" hidden></p>
      </div>
      <button class="button subtle" type="button" data-chart-script-action="close">×</button>
    </header>
    <form class="chart-script-settings-form" novalidate>
      <div class="chart-script-settings-body">
        <fieldset class="chart-script-placement">
          <legend data-copy="placement"></legend>
          <select id="chart-script-settings-placement">
            ${placements.map((value) => `<option value="${value}" data-copy="${value}"></option>`).join('')}
          </select>
        </fieldset>
        <fieldset>
          <legend data-copy="params"></legend>
          <p class="chart-script-settings-empty" data-copy="noInputs" hidden></p>
          <div class="chart-script-inputs"></div>
        </fieldset>
        <fieldset class="chart-script-style" hidden>
          <legend data-copy="style"></legend>
          <div class="chart-script-style-fields"></div>
        </fieldset>
      </div>
      <footer class="chart-script-settings-footer">
        <p id="chart-script-settings-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></p>
        <div class="chart-script-settings-actions">
          <button class="button subtle" type="button" data-chart-script-action="reset" data-copy="reset"></button>
          <button class="button subtle" type="button" data-chart-script-action="follow-main" data-copy="shared" hidden></button>
          <div>
            <button class="button subtle" type="button" data-chart-script-action="cancel" data-copy="cancel"></button>
            <button class="button primary" type="submit" data-chart-script-action="apply" data-copy="apply"></button>
          </div>
        </div>
      </footer>
    </form>`;
  document.body.append(dialog);

  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-chart-script-action="${name}"]`);
  const form = find<HTMLFormElement>('form');
  const body = find('.chart-script-settings-body');
  const placement = find<HTMLSelectElement>('#chart-script-settings-placement');
  const inputHost = find('.chart-script-inputs');
  const styleHost = find('.chart-script-style-fields');
  const status = find('#chart-script-settings-status');
  let session: SettingsSession | undefined;
  let parameters: ReturnType<typeof createParameterField>[] = [];
  let styles: StyleControl[] = [];
  let error: 'invalid' | 'stale' | 'failed' | undefined;
  let errorDetail = '';
  let applying = false;

  function paintStatus() {
    const message = applying ? label('applying') : error ? [label(error), errorDetail && t(errorDetail)].filter(Boolean).join(' ') : '';
    if (status.textContent !== message) status.textContent = message;
    status.dataset.tone = error && !applying ? 'error' : '';
    body.setAttribute('aria-busy', String(applying));
    for (const field of form.querySelectorAll<HTMLFieldSetElement>('fieldset')) field.disabled = applying;
    for (const control of [action('reset'), action('cancel'), action('close')]) control.disabled = applying;
    for (const control of [action('apply'), action('follow-main')]) control.disabled = applying || error === 'stale';
  }

  function localize() {
    if (session) {
      find('#chart-script-settings-title').textContent = label(session.target.kind);
      const context = find('#chart-script-settings-context');
      context.textContent = session.target.context ?? '';
      context.hidden = !context.textContent;
    }
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-copy]')) element.textContent = label(element.dataset.copy as CopyKey);
    placement.setAttribute('aria-label', label('placement'));
    action('close').setAttribute('aria-label', label('close'));
    for (const parameter of parameters) parameter.localize();
    for (const { field, visible, width, original } of styles) {
      visible.setAttribute('aria-label', `${label('show')} · ${field.label}`);
      width?.setAttribute('aria-label', `${label('width')} · ${field.label}`);
      if (original) original.textContent = `${label('original')} (${field.defaultWidth} px)`;
    }
    paintStatus();
  }

  function buildFields(snapshot: ChartScriptSettingsSnapshot) {
    inputHost.replaceChildren();
    const groups = new Map<string, HTMLElement>();
    parameters = snapshot.inputFields.map((input) => {
      const parameter = createParameterField(input, true);
      parameter.control.dataset.chartScriptInput = input.id;
      parameter.row.classList.add('chart-script-setting-row');
      const group = input.group?.trim() ?? '';
      let container = groups.get(group);
      if (!container) {
        container = document.createElement('div');
        container.className = 'chart-script-input-group';
        if (group) {
          const heading = document.createElement('h3');
          heading.textContent = group;
          container.append(heading);
        }
        groups.set(group, container);
        inputHost.append(container);
      }
      container.append(parameter.row);
      return parameter;
    });
    find('.chart-script-settings-empty').hidden = parameters.length > 0;

    const plotStyles = new Map(Object.entries(snapshot.plotStyles ?? {}));
    styleHost.replaceChildren();
    styles = (snapshot.styleFields ?? []).map((field) => {
      const row = document.createElement('div');
      row.className = 'chart-script-setting-row';
      row.dataset.chartScriptPlot = field.key;
      const description = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = field.label;
      const visible = document.createElement('input');
      visible.type = 'checkbox';
      visible.dataset.chartScriptPlotVisible = '';
      visible.checked = plotStyles.get(field.key)?.visible !== false;
      description.append(visible, name);
      row.append(description);
      styleHost.append(row);
      if (field.defaultWidth === undefined) return { field, visible };
      const width = document.createElement('select');
      width.dataset.chartScriptPlotWidth = '';
      const original = new Option('', '');
      width.add(original);
      for (const size of widths) if (size !== field.defaultWidth) width.add(new Option(`${size} px`, String(size)));
      const saved = plotStyles.get(field.key)?.width;
      width.value = saved !== undefined && saved !== field.defaultWidth ? String(saved) : '';
      row.append(width);
      return { field, visible, width, original };
    });
    find('.chart-script-style').hidden = styles.length === 0;
  }

  function readDraft(active: SettingsSession): ChartScriptSettingsDraft | undefined {
    const inputs = new Map(Object.entries(active.reset ? {} : active.snapshot.inputs));
    let invalid: HTMLElement | undefined;
    for (const { input, control, read } of parameters) {
      const value = read();
      if (value === undefined) {
        control.setAttribute('aria-invalid', 'true');
        control.setAttribute('aria-describedby', status.id);
        invalid ??= control;
        continue;
      }
      control.removeAttribute('aria-invalid');
      control.removeAttribute('aria-describedby');
      if (!active.reset && value === input.value) continue;
      if (value === input.defaultValue) inputs.delete(input.id);
      else inputs.set(input.id, value);
    }
    if (invalid) {
      error = 'invalid';
      errorDetail = '';
      paintStatus();
      invalid.focus();
      return;
    }
    const clearStyles = active.reset && styles.length > 0;
    const overrides = new Map(Object.entries(clearStyles ? {} : active.snapshot.plotStyles ?? {}));
    for (const { field, visible, width } of styles) {
      const prior = overrides.get(field.key);
      const size = width ? widths.find((value) => String(value) === width.value && value !== field.defaultWidth) : prior?.width;
      const shown = visible.checked ? undefined : false;
      if (shown === undefined && size === undefined) overrides.delete(field.key);
      else overrides.set(field.key, { ...(shown === false && { visible: false as const }), ...(size !== undefined && { width: size }) });
    }
    return { placement: placements.find((value) => value === placement.value) ?? 'auto', inputs: Object.fromEntries(inputs),
      ...(styles.length || active.snapshot.plotStyles !== undefined ? { plotStyles: Object.fromEntries(overrides) } : {}) };
  }

  function finish() {
    const previous = session;
    session = undefined;
    applying = false;
    if (!previous) return;
    const focusable = (element?: HTMLElement) => element?.isConnected
      && !element.closest('[hidden], [inert]') && !element.matches(':disabled') && element.getClientRects().length;
    const focus = focusable(previous.opener) ? previous.opener : [previous.target.returnFocus?.(), previous.previousFocus].find(focusable);
    focus?.focus({ preventScroll: true });
  }

  function close() {
    if (dialog.open) dialog.close();
    finish();
  }

  function open(target: ChartScriptSettingsTarget, opener?: HTMLElement): boolean {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    let snapshot: ChartScriptSettingsSnapshot;
    try {
      if (target.available?.() === false) return false;
      const current = target.read();
      snapshot = { ...current, inputs: { ...current.inputs },
        inputFields: current.inputFields.map((input) => ({ ...input, options: input.options?.slice() })),
        styleFields: current.styleFields?.map((field) => ({ ...field })),
        plotStyles: current.plotStyles && Object.fromEntries(Object.entries(current.plotStyles).map(([key, style]) => [key, { ...style }])) };
    } catch { return false; }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    session = { target, snapshot, opener, previousFocus, reset: false };
    error = undefined;
    errorDetail = '';
    find('#chart-script-settings-name').textContent = target.name;
    placement.value = snapshot.placement;
    action('follow-main').hidden = !target.resetToShared;
    buildFields(snapshot);
    localize();
    dialog.showModal();
    placement.focus({ preventScroll: true });
    return true;
  }

  async function apply(shared = false) {
    const active = session;
    if (!active || !dialog.open || applying || error === 'stale') return;
    try {
      if (active.target.available?.() === false || !sameSettings(active.snapshot, active.target.read())) {
        error = 'stale';
        errorDetail = '';
        paintStatus();
        action('cancel').focus({ preventScroll: true });
        return;
      }
      const draft = shared ? undefined : readDraft(active);
      if (!shared && !draft) return;
      if (draft && sameSettings(active.snapshot, draft)) { close(); return; }
      applying = true;
      error = undefined;
      errorDetail = '';
      paintStatus();
      status.focus({ preventScroll: true });
      if (shared) await active.target.resetToShared?.();
      else if (draft) await active.target.apply(draft);
      if (session === active) close();
    } catch (cause) {
      if (session !== active) return;
      applying = false;
      error = 'failed';
      errorDetail = (cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '').slice(0, 400);
      paintStatus();
      action(shared ? 'follow-main' : 'apply').focus({ preventScroll: true });
    }
  }

  action('close').addEventListener('click', close);
  action('cancel').addEventListener('click', close);
  action('reset').addEventListener('click', () => {
    if (!session || applying) return;
    session.reset = true;
    placement.value = 'auto';
    for (const { input, control, write } of parameters) {
      write(input.defaultValue);
      control.removeAttribute('aria-invalid');
      control.removeAttribute('aria-describedby');
    }
    for (const { visible, width } of styles) {
      visible.checked = true;
      if (width) width.value = '';
    }
    if (error !== 'stale') { error = undefined; errorDetail = ''; paintStatus(); }
  });
  action('follow-main').addEventListener('click', () => { if (session?.target.resetToShared) void apply(true); });
  form.addEventListener('input', (event) => {
    if (event.target instanceof HTMLElement && event.target.hasAttribute('aria-invalid')) {
      event.target.removeAttribute('aria-invalid');
      event.target.removeAttribute('aria-describedby');
    }
    if (error === 'invalid' || error === 'failed') { error = undefined; errorDetail = ''; paintStatus(); }
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); void apply(); });
  dialog.addEventListener('keydown', (event) => {
    if (applying && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (!applying) close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) finish(); });
  onLocaleChange(localize);
  localize();
  return { open };
}
