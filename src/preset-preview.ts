import { makeDemo } from './data';
import type { Preset } from './examples';
import { onLocaleChange, t } from './i18n';
import { legendPlotLabels, legendScriptLabel } from './legend-labels';
import type { PineResult } from './pine';
import { runPine } from './pine-worker-client';
import { presetImage, presetLink, presetSummary } from './preset-guide';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

const colors = ['var(--accent)', 'var(--warning)', 'var(--positive)', 'var(--danger)'];

// Small multiples keep unlike units (e.g. MACD and its histogram) on independent
// scales. Gaps break the path. Only real numeric plots are eligible.
function previewLines(result: PineResult, preset: Preset) {
  const labels = legendPlotLabels(result.plots, preset.id);
  const list = element('div');
  list.className = 'preset-samples';
  for (const [key, plot] of Object.entries(result.plots)) {
    const { style = 'style_line', display } = plot.options;
    if (key.startsWith('__') || display === 'none' || display === 0 || display === 'data_window'
      || !/^style_(line|linebr|columns|histogram|circles|stepline)$/.test(style)) continue;
    const values = plot.data.slice(-96).map(p => typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : NaN);
    const valid = values.filter(Number.isFinite);
    if (valid.length < 2) continue;
    const low = Math.min(...valid);
    const span = Math.max(...valid) - low;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 360 42');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    const points = values.map((v, i) => {
      if (!Number.isFinite(v)) return '';
      const x = 360 * i / (values.length - 1);
      const y = span ? 39 - 36 * (v - low) / span : 21;
      if (style === 'style_circles') return `M${x.toFixed(2)} ${y.toFixed(2)}h0.01`;
      if (!Number.isFinite(values[i - 1])) return `M${x.toFixed(2)} ${y.toFixed(2)}`;
      return style === 'style_stepline' ? `H${x.toFixed(2)}V${y.toFixed(2)}` : `L${x.toFixed(2)} ${y.toFixed(2)}`;
    });
    path.setAttribute('d', points.join(' '));
    path.setAttribute('stroke', colors[list.childElementCount]);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke-width', '1.7');
    if (style === 'style_circles') path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
    const row = element('div');
    const name = element('span', labels.get(key) ?? key);
    const last = values.at(-1)!;
    row.append(name, element('strong', Number.isFinite(last) ? last.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '—'), svg);
    list.append(row);
    if (list.childElementCount === colors.length) break;
  }
  return list;
}

export function openPresetPreview(preset: Preset, onAdd?: () => void) {
  const dialog = element('dialog');
  dialog.className = 'preset-preview';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'preset-preview-name');
  const title = element('h2', t(preset.name));
  title.id = 'preset-preview-name';
  title.tabIndex = -1;
  title.autofocus = true;
  const description = legendScriptLabel(preset.name, preset.id).description;
  const summary = element('p', presetSummary(preset));
  summary.className = 'preset-summary';
  const kind = preset.sourceUrl ? (preset.kind === 'strategy' ? 'TradingView 策略' : 'TradingView 指标')
    : (preset.kind === 'strategy' ? '内置策略' : '内置指标');
  const purposes = [preset.category, ...(preset.topics ?? [])].map(key => t(key));
  const info = element('p', [t(kind), ...purposes,
    preset.minBars && t('默认约需 {count} 根 K 线', { count: preset.minBars }),
    preset.volume && t('需要成交量')].filter(Boolean).join(' · '));
  info.className = 'meta';
  const figure = element('figure');
  figure.append(presetImage(preset), element('figcaption', t(preset.sourceUrl ? '模拟行情（5 分钟）' : '模拟行情（1 小时）')));
  const reference = element('p');
  reference.className = 'meta';
  const link = presetLink(preset);
  if (link) reference.append(link);
  if (preset.author) reference.append(` · ${preset.author} · ${preset.license}`);
  const sample = element('section', t('正在计算模拟数据…'));
  sample.setAttribute('role', 'status');
  const close = element('button', t('关闭'));
  close.className = 'button subtle';
  close.onclick = () => dialog.close();
  const actions = element('footer');
  actions.append(close);
  if (onAdd) {
    const add = element('button', t('添加到图表'));
    add.className = 'button primary';
    add.onclick = () => {
      dialog.close();
      onAdd();
    };
    actions.append(add);
  }
  const controller = new AbortController();
  dialog.onclose = () => {
    controller.abort();
    dialog.remove();
  };
  const content = element('div');
  content.className = 'preset-preview-content';
  content.tabIndex = 0;
  content.append(info, summary, figure);
  if (description) content.append(element('p', description));
  if (preset.hint) content.append(element('p', t(preset.hint)));
  if (link) content.append(reference);
  if (!preset.sourceUrl) content.append(sample);
  dialog.append(title, content, actions);
  document.body.append(dialog);
  dialog.showModal();
  if (preset.sourceUrl) return;
  // No live dataset, chart cache, saved input overrides or research calls.
  void runPine(makeDemo(), preset.source, undefined, controller.signal).then(result => {
    if (!dialog.open) return;
    if (preset.kind === 'indicator') info.append(' · ', t(result.overlay ? '叠加在价格图上' : '独立副图'));
    const lines = previewLines(result, preset);
    const params = result.inputs.map(i => `${t(i.title)} ${t(String(i.value))}`).join(' · ');
    sample.replaceChildren();
    if (params) sample.append(element('p', params));
    if (lines.childElementCount) {
      const charts = element('details');
      charts.append(element('summary', t('模拟行情 · 最近 96 根 · 各线独立缩放')), lines);
      sample.append(charts);
    }
    if (!sample.childElementCount) sample.remove();
  }).catch(() => {
    if (dialog.open) sample.textContent = t('预览计算失败，请稍后重试。');
  });
}

export function previewButton(preset: Preset, toggle: HTMLInputElement, host: 'sidebar' | 'secondary' = 'sidebar') {
  const button = element('button');
  button.type = 'button';
  button.className = 'preset-info';
  button.dataset.i18nIgnore = '';
  const text = element('span');
  text.id = `${host}-preset-summary-${preset.id}`;
  toggle.setAttribute('aria-describedby', [text.id, toggle.getAttribute('aria-describedby')].filter(Boolean).join(' '));
  button.append(presetImage(preset, true), text);
  button.setAttribute('aria-haspopup', 'dialog');
  const localize = () => {
    text.textContent = presetSummary(preset);
    const label = t('预览 {name}', { name: t(preset.name) });
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  localize();
  // The secondary chooser rebuilds its rows when filtering or changing locale.
  if (host === 'sidebar') onLocaleChange(localize);
  button.onclick = () => openPresetPreview(preset, toggle.checked || toggle.disabled ? undefined : () => {
    if (!toggle.checked && !toggle.disabled) toggle.click();
  });
  return button;
}

export function presetGroup(preset: Preset) {
  const kind = preset.kind;
  if (preset.sourceUrl) return document.getElementById(`${kind}-presets`)!;
  const root = document.getElementById(`builtin-${kind}-presets`)!;
  const category = preset.category;
  const group = [...root.querySelectorAll<HTMLElement>('[data-category]')].find(g => g.dataset.category === category);
  if (group) return group.querySelector<HTMLElement>('.preset-grid')!;
  const section = element('section');
  section.dataset.category = category;
  const heading = element('h3', t(category));
  heading.dataset.i18nIgnore = '';
  onLocaleChange(() => { heading.textContent = t(category); });
  const grid = element('div');
  grid.className = 'preset-grid';
  section.append(heading, grid);
  root.append(section);
  return grid;
}
