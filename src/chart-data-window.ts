import type { MouseEventHandler, Time } from 'lightweight-charts';
import type { createWorkspaceChart } from './chart';
import { getLocale, onLocaleChange, t } from './i18n';
import './chart-data-window.css';

export type ChartDataSource = Pick<ReturnType<typeof createWorkspaceChart>, 'chart' | 'paneLegends' | 'inspect'> & { id: number };

const priceFormatter = () => new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 });
const changeFormatter = () => new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function createChartDataWindow(launcher: HTMLButtonElement, container: HTMLElement, primary: ChartDataSource) {
  const panel = node('section', 'chart-data-window');
  panel.id = 'chart-data-window';
  panel.hidden = true;
  panel.setAttribute('aria-labelledby', 'chart-data-window-title');
  const title = node('h2', '', '数据窗口');
  title.id = 'chart-data-window-title';
  title.dataset.i18n = '';
  const header = node('header', 'chart-data-window-header');
  const close = node('button', 'button subtle', '关闭');
  close.type = 'button';
  header.append(title, close);
  const actions = node('div', 'chart-data-window-actions');
  const chartChoice = node('select');
  chartChoice.setAttribute('aria-label', '选择读数图表');
  const follow = node('button', 'button subtle', '跟随光标');
  follow.type = 'button';
  follow.setAttribute('aria-pressed', 'true');
  const latest = node('button', 'button subtle', '最新');
  latest.type = 'button';
  actions.append(chartChoice, follow, latest);
  const instrument = node('p', 'chart-data-instrument');
  const stamp = node('p', 'chart-data-stamp');
  const details = node('div', 'chart-data-readings');
  panel.append(header, actions, instrument, stamp, details);
  container.append(panel);
  launcher.setAttribute('aria-controls', panel.id);
  launcher.setAttribute('aria-expanded', 'false');

  const peers = new Map<number, { source: ChartDataSource; stop: () => void }>();
  let active = primary.id;
  let timestamp: number | undefined;
  let identity: string | undefined;
  let following = true;
  let frame: number | undefined;
  let previous = '';

  function readout(title: string, readings: { label: string; value: string; detail?: string }[]) {
    const group = node('section', 'chart-data-group');
    const terms = node('dl');
    for (const { label, value, detail } of readings) {
      const term = node('dt', '', label);
      if (detail) term.title = detail;
      terms.append(term, node('dd', '', value));
    }
    group.append(node('h3', '', title), terms);
    return group;
  }

  function render() {
    const source = peers.get(active)?.source ?? primary;
    let reading = source.inspect(timestamp);
    if (identity && reading && identity !== reading.identity) {
      timestamp = undefined;
      reading = source.inspect();
    }
    identity = reading?.identity;
    const signature = JSON.stringify([getLocale(), reading]);
    if (signature === previous) return;
    previous = signature;
    instrument.textContent = [reading?.symbol, reading?.cadence,
      reading?.priceBasis === 'forward' ? t('长桥前复权') : undefined].filter(Boolean).join(' · ');
    stamp.textContent = reading?.timestamp ?? '';
    if (!reading?.candle) {
      details.replaceChildren(node('p', 'chart-data-empty', t('所选时点暂无 K 线')));
      return;
    }
    const { candle, previousClose, hasVolume, readings } = reading;
    const number = priceFormatter();
    const prices = ([['开盘', candle.open], ['最高', candle.high], ['最低', candle.low], ['收盘', candle.close]] as const)
      .map(([label, value]) => ({ label: t(label), value: number.format(value) }));
    if (hasVolume) prices.push({ label: t('成交量'), value: number.format(candle.volume) });
    if (previousClose) prices.push({ label: t('较上一根涨跌'), value: changeFormatter().format(candle.close / previousClose - 1) });
    const priceTitle = reading.style === 'heikin-ashi' ? '实际 K 线' : 'K 线';
    details.replaceChildren(readout(t(priceTitle), prices), ...readings.map((group) => readout(group.title, group.values)));
  }

  function queue() {
    if (panel.hidden || frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (!panel.hidden) render();
    });
  }

  function syncChartChoice() {
    chartChoice.replaceChildren(...[...peers.keys()].sort((a, b) => a - b).map((id) => {
      const option = node('option', '', id === primary.id ? t('主图') : t('副图 {number}', { number: id }));
      option.value = String(id);
      return option;
    }));
    chartChoice.value = String(active);
    chartChoice.hidden = peers.size < 2;
  }

  function choose(id: number, time?: number) {
    if (active !== id) identity = undefined;
    active = id;
    timestamp = time;
    chartChoice.value = String(id);
    queue();
  }

  function setCharts(secondary: readonly ChartDataSource[]) {
    const wanted = [primary, ...secondary];
    for (const [id, peer] of peers) {
      if (wanted.some((source) => source.id === id && source.chart === peer.source.chart)) continue;
      peer.stop();
      peers.delete(id);
    }
    for (const source of wanted) {
      if (peers.has(source.id)) continue;
      const move: MouseEventHandler<Time> = (event) => {
        if (!panel.hidden && following && event.sourceEvent && typeof event.time === 'number') choose(source.id, event.time);
      };
      source.chart.subscribeCrosshairMove(move);
      const stopReading = source.paneLegends.subscribeReadings(() => { if (active === source.id) queue(); });
      peers.set(source.id, { source, stop: () => { source.chart.unsubscribeCrosshairMove(move); stopReading(); } });
    }
    if (!peers.has(active)) choose(primary.id);
    syncChartChoice();
    queue();
  }

  function show(id?: number) {
    if (id !== undefined && peers.has(id)) choose(id);
    panel.hidden = false;
    launcher.setAttribute('aria-expanded', 'true');
    queue();
  }

  function hide(restoreFocus = false) {
    panel.hidden = true;
    launcher.setAttribute('aria-expanded', 'false');
    if (restoreFocus) launcher.focus({ preventScroll: true });
  }

  launcher.addEventListener('click', () => panel.hidden ? show() : hide());
  close.addEventListener('click', () => hide(true));
  chartChoice.addEventListener('change', () => choose(Number(chartChoice.value)));
  follow.addEventListener('click', () => {
    following = !following;
    if (!following && timestamp === undefined) timestamp = peers.get(active)?.source.inspect()?.candle?.time;
    follow.setAttribute('aria-pressed', String(following));
    queue();
  });
  latest.addEventListener('click', () => choose(active));
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    hide(true);
  });
  onLocaleChange(() => { syncChartChoice(); queue(); });
  setCharts([]);
  return { show, hide: () => hide(), setCharts };
}
