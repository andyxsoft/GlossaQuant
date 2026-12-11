import Papa from 'papaparse';
import type { IChartApi, IRange, Time } from 'lightweight-charts';
import type { Candle, Dataset } from './data';
import { getLocale, onLocaleChange, t } from './i18n';
import './chart-export.css';

type Scope = 'visible' | 'all';
type ExportCandle = { candle: Candle; confirmed: boolean };

interface ChartExportOptions {
  chart: IChartApi;
  readDataset: () => Dataset;
  readProvisional?: () => Candle | undefined;
  save?: (file: Blob, name: string) => Promise<void | string>;
}

const symbolPattern = /^\.?[A-Z0-9][A-Z0-9.-]{0,22}\.(US|HK|SH|SZ|SG)$/;

function timeframe(dataset: Dataset) {
  const pine = dataset.pineTimeframe;
  if (pine && /^\d{1,9}$/.test(pine)) {
    const minutes = Number(pine);
    return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
  }
  if (pine && /^\d{0,9}[SDWMQ]$/.test(pine)) return /^\d/.test(pine) ? pine : `1${pine}`;
  if (dataset.interval === 604800) return '1W';
  if (dataset.interval % 86400 === 0) return `${dataset.interval / 86400}D`;
  if (dataset.interval % 3600 === 0) return `${dataset.interval / 3600}h`;
  if (dataset.interval % 60 === 0) return `${dataset.interval / 60}m`;
  return `${dataset.interval}s`;
}

export function chartExportFilename(dataset: Dataset, extension: 'csv' | 'png', now = new Date()) {
  const symbol = symbolPattern.test(dataset.name)
    ? dataset.name.replaceAll('.', '-').replace(/^-/, '')
    : dataset.demo ? 'DEMO' : 'DATASET';
  const interval = timeframe(dataset).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
  const basis = dataset.priceBasis === 'forward' ? '-forward-adjusted' : '';
  return `workbench-chart-${symbol}-${interval}${basis}-${stamp}.${extension}`;
}

export function chartExportCandles(
  dataset: Dataset,
  scope: Scope,
  visible: IRange<Time> | null,
  provisional?: Candle,
): ExportCandle[] {
  if (scope === 'visible' && (!visible || typeof visible.from !== 'number' || typeof visible.to !== 'number')) return [];
  const inRange = (candle: Candle) => scope === 'all'
    || (candle.time >= Number(visible?.from) && candle.time <= Number(visible?.to));
  const confirmed = dataset.candles.filter(inRange).map((candle) => ({ candle, confirmed: true }));
  if (provisional && inRange(provisional) && provisional.time > (dataset.candles.at(-1)?.time ?? -Infinity)) {
    confirmed.push({ candle: provisional, confirmed: false });
  }
  return confirmed;
}

export function chartExportCsv(dataset: Dataset, candles: readonly ExportCandle[]) {
  const stock = dataset.stockData;
  const fields = [
    'time', 'open', 'high', 'low', 'close', ...(dataset.hasVolume ? ['volume'] : []),
    'symbol', 'timeframe', 'interval_seconds', 'data_source', 'market_trade_sessions', 'trade_session', 'time_basis', 'bar_status',
    ...(dataset.priceBasis === 'forward' ? ['price_basis', 'price_basis_as_of_utc'] : stock ? ['price_basis', 'currency'] : []),
  ];
  const dataSource = stock?.source ?? dataset.source ?? (dataset.demo ? 'demo'
    : dataset.marketTradeSessions || dataset.priceBasis === 'forward' ? 'longbridge' : 'chart');
  const timeBasis = stock ? 'trading_date' : dataSource === 'longbridge'
    ? (dataset.interval >= 86400 ? 'exchange_trading_date_utc' : 'provider_utc') : 'chart_utc';
  const interval = timeframe(dataset);
  const asOf = typeof dataset.priceBasisAsOf === 'number' ? new Date(dataset.priceBasisAsOf) : undefined;
  const basis = dataset.priceBasis === 'forward'
    ? ['forward', asOf && Number.isFinite(asOf.getTime()) ? asOf.toISOString() : '']
    : stock ? [stock.priceBasis === 'splitAdjusted' ? 'split_adjusted' : 'unadjusted', stock.currency] : [];
  const data = candles.map(({ candle, confirmed }) => [
    new Date(candle.time * 1000).toISOString(), candle.open, candle.high, candle.low, candle.close,
    ...(dataset.hasVolume ? [candle.volume] : []), dataset.name, interval, dataset.interval,
    dataSource, dataset.marketTradeSessions ?? '', candle.tradeSession ?? '', timeBasis,
    confirmed ? 'confirmed' : 'provisional', ...basis,
  ]);
  return Papa.unparse({ fields, data }, { escapeFormulae: true }) + '\r\n';
}

function chartCanvas(chart: IChartApi) {
  try {
    const screenshot = chart.takeScreenshot(true, false);
    if (screenshot.width && screenshot.height) return screenshot;
  } catch { /* Use the chart's actual canvas layers as a fallback. */ }

  const chartElement = chart.chartElement();
  const bounds = chartElement.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const canvas = document.createElement('canvas');
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(24_000_000 / (bounds.width * bounds.height)));
  canvas.width = Math.ceil(bounds.width * ratio);
  canvas.height = Math.ceil(bounds.height * ratio);
  const context = canvas.getContext('2d');
  if (!context) return;
  let rendered = false;
  for (const layer of chartElement.querySelectorAll('canvas')) {
    const box = layer.getBoundingClientRect();
    if (!layer.width || !layer.height || !box.width || !box.height) continue;
    context.drawImage(layer, (box.left - bounds.left) * ratio, (box.top - bounds.top) * ratio,
      box.width * ratio, box.height * ratio);
    rendered = true;
  }
  if (rendered) return canvas;
}

async function png(canvas: HTMLCanvasElement) {
  try {
    const file = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (file?.size) return file;
  } catch { /* Older WebViews can still encode a PNG through a data URL. */ }
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png;base64,')) throw new Error();
  const data = atob(url.slice('data:image/png;base64,'.length));
  return new Blob([Uint8Array.from(data, (character) => character.charCodeAt(0))], { type: 'image/png' });
}

function downloadInBrowser(parent: HTMLElement, file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  parent.append(link);
  try { link.click(); } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export function createChartExport(button: HTMLButtonElement, options: ChartExportOptions) {
  const element = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className?: string) => {
    const child = document.createElement(tag);
    if (className) child.className = className;
    return child;
  };
  function action() {
    const item = element('button', 'button');
    item.type = 'button';
    return item;
  }

  const dialog = element('dialog', 'chart-export-dialog');
  dialog.id = 'chart-export-dialog';
  dialog.dataset.i18nIgnore = '';
  const header = element('header', 'chart-export-header');
  const title = element('h2');
  title.id = 'chart-export-title';
  dialog.setAttribute('aria-labelledby', title.id);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', dialog.id);
  const close = action();
  const imageButton = action();
  const csvButton = action();

  const form = element('div', 'chart-export-options');
  const scopeLabel = element('label');
  const scopeCaption = element('span');
  const scope = element('select');
  const visible = element('option');
  visible.value = 'visible';
  const all = element('option');
  all.value = 'all';
  scope.append(visible, all);
  scopeLabel.append(scopeCaption, scope);

  const confirmLabel = element('label', 'chart-export-check');
  const includeProvisional = element('input');
  includeProvisional.type = 'checkbox';
  const confirmCaption = element('span');
  confirmLabel.append(includeProvisional, confirmCaption);
  const detail = element('p', 'chart-export-detail');
  const destination = element('p', 'chart-export-detail');
  destination.hidden = !options.save;
  const status = element('p', 'chart-export-status');
  status.setAttribute('role', 'status');
  const actions = element('div', 'chart-export-actions');
  actions.append(imageButton, csvButton);
  header.append(title, close);
  form.append(scopeLabel, confirmLabel, detail);
  dialog.append(header, form, actions, destination, status);
  document.body.append(dialog);

  let busy = false;
  function current() {
    const dataset = options.readDataset();
    const provisional = options.readProvisional?.();
    const candles = chartExportCandles(dataset, scope.value as Scope, options.chart.timeScale().getVisibleRange(),
      includeProvisional.checked ? provisional : undefined);
    return { dataset, provisional, candles };
  }
  function paint() {
    title.textContent = t('导出当前图表');
    close.textContent = t('关闭');
    imageButton.textContent = t('保存图表 PNG');
    csvButton.textContent = t('导出 OHLCV CSV');
    scopeCaption.textContent = t('CSV 范围');
    visible.textContent = t('可见区间');
    all.textContent = t('当前图表全部数据');
    confirmCaption.textContent = t('包含未收盘 K 线');
    destination.textContent = t('文件保存到「下载」。');
    const { candles, provisional } = current();
    confirmLabel.hidden = !provisional;
    const unclosedCount = candles.filter(({ confirmed }) => !confirmed).length;
    const confirmed = (candles.length - unclosedCount).toLocaleString(getLocale());
    const unclosed = unclosedCount.toLocaleString(getLocale());
    detail.textContent = unclosedCount ? t('{confirmed} 根已确认，{unclosed} 根未收盘', { confirmed, unclosed })
      : t('{confirmed} 根已确认', { confirmed });
    scope.disabled = includeProvisional.disabled = imageButton.disabled = csvButton.disabled = busy;
  }
  function notice(message = '', failure = false) {
    status.textContent = message;
    status.dataset.failure = String(failure);
  }
  async function save(file: Blob, name: string) {
    if (options.save) {
      const actual = await options.save(file, name);
      const filename = typeof actual === 'string' ? actual.split(/[\\/]/).at(-1) || name : name;
      notice(t('已保存到「下载」 · {name}', { name: filename }));
    } else {
      downloadInBrowser(dialog, file, name);
      notice(t('已发起下载 · {name}', { name }));
    }
  }
  async function exportFile(extension: 'csv' | 'png') {
    if (busy) return;
    const { dataset, candles, provisional } = current();
    if (extension === 'csv' ? !candles.length : !dataset.candles.length && !provisional) {
      notice(t('所选范围没有可导出的 K 线。'), true);
      return;
    }
    busy = true;
    paint();
    notice(t('正在准备导出…'));
    try {
      let file;
      if (extension === 'csv') {
        file = new Blob([chartExportCsv(dataset, candles)], { type: 'text/csv;charset=utf-8' });
      } else {
        const canvas = chartCanvas(options.chart);
        if (!canvas) {
          notice(t('无法生成图表图片。'), true);
          return;
        }
        try { file = await png(canvas); } catch {
          notice(t('无法生成图表图片。'), true);
          return;
        }
      }
      await save(file, chartExportFilename(dataset, extension));
    } catch {
      notice(t('无法保存文件，请重试。'), true);
    } finally {
      busy = false;
      paint();
    }
  }

  button.addEventListener('click', () => {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    scope.value = 'visible';
    includeProvisional.checked = false;
    notice();
    paint();
    dialog.showModal();
    scope.focus();
  });
  close.addEventListener('click', () => dialog.close());
  scope.addEventListener('change', () => { notice(); paint(); });
  includeProvisional.addEventListener('change', () => { notice(); paint(); });
  imageButton.addEventListener('click', () => void exportFile('png'));
  csvButton.addEventListener('click', () => void exportFile('csv'));
  onLocaleChange(() => {
    if (dialog.open) { notice(); paint(); }
  });
}
