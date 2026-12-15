import { workspaceStorage } from './workspace-storage';
import './watchlist-columns.css';
import { getLocale, onLocaleChange, t, type Locale } from './i18n';
import type { MarketQuote } from './market-feed';

export const watchlistQuoteColumns = {
  last: { label: '现价', width: 53 },
  changePercent: { label: '涨跌幅', width: 52 },
  change: { label: '涨跌额', width: 55 },
  volume: { label: '成交量', width: 60 },
  turnover: { label: '成交额', width: 65 },
} as const;

export type WatchlistQuoteColumn = keyof typeof watchlistQuoteColumns;
type QuoteDirection = 'flat' | 'rise' | 'fall' | 'unavailable';

export const defaultWatchlistQuoteColumns = ['last', 'changePercent'] as const satisfies readonly WatchlistQuoteColumn[];
const columnOrder = Object.keys(watchlistQuoteColumns) as WatchlistQuoteColumn[];
const storageKey = 'local-indicator-workbench.watchlist-columns.v1';

export function isWatchlistQuoteColumn(value: unknown): value is WatchlistQuoteColumn {
  return typeof value === 'string' && Object.hasOwn(watchlistQuoteColumns, value);
}

export function readWatchlistColumns(): WatchlistQuoteColumn[] {
  try {
    const saved: unknown = JSON.parse(workspaceStorage.getItem(storageKey) ?? 'null');
    if (Array.isArray(saved) && saved.every(isWatchlistQuoteColumn)) {
      return columnOrder.filter((key) => saved.includes(key));
    }
  } catch { /* Use the default columns when preferences are unavailable. */ }
  return [...defaultWatchlistQuoteColumns];
}

export function saveWatchlistColumns(columns: readonly WatchlistQuoteColumn[]) {
  try { workspaceStorage.setItem(storageKey, JSON.stringify(columnOrder.filter((key) => columns.includes(key)))); }
  catch { /* The current session can still use the selected columns. */ }
}

export function watchlistQuoteValue(quote: MarketQuote | undefined, key: WatchlistQuoteColumn): number | undefined {
  const value = quote?.[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  if ((key === 'volume' || key === 'turnover') && value < 0) return;
  return value;
}

function makeFormatters(locale: Locale) {
  return {
    last: new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }),
    change: new Intl.NumberFormat(locale, { maximumFractionDigits: 4, signDisplay: 'exceptZero' }),
    changePercent: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2,
      minimumFractionDigits: 2, signDisplay: 'exceptZero' }),
    compact: new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 }),
    full: new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }),
  };
}

const formatters = new Map<Locale, ReturnType<typeof makeFormatters>>();

export function formatWatchlistQuoteCell(quote: MarketQuote | undefined, key: WatchlistQuoteColumn, locale = getLocale()):
  { text: string; direction: QuoteDirection; title?: string } {
  const value = watchlistQuoteValue(quote, key);
  if (value === undefined) return { text: '—', direction: 'unavailable' };
  let format = formatters.get(locale);
  if (!format) {
    format = makeFormatters(locale);
    formatters.set(locale, format);
  }
  if (key === 'volume' || key === 'turnover') {
    return { text: format.compact.format(value), direction: 'flat', title: format.full.format(value) };
  }
  const direction = key === 'last' || value === 0 ? 'flat' : value > 0 ? 'rise' : 'fall';
  const text = format[key].format(key === 'changePercent' ? value / 100 : value);
  return { text, direction, title: text };
}

export function applyWatchlistColumnLayout(table: HTMLElement, columns: readonly WatchlistQuoteColumn[]) {
  const tracks = columns.map((column) => watchlistQuoteColumns[column].width);
  table.style.setProperty('--watchlist-quote-tracks', ['minmax(0, 1fr)', ...tracks.map((width) => `${width}px`)].join(' '));
  // Leave room for ticker text, the flag and remove controls, gutters, and inline padding.
  const minimum = columns.some((key) => key !== 'last' && key !== 'changePercent')
    ? tracks.reduce((sum, width) => sum + width, 130 + tracks.length * 4) : 0;
  table.style.setProperty('--watchlist-table-min-width', `${minimum}px`);
}

export function createWatchlistColumnPicker({ read, apply }: {
  read: () => readonly WatchlistQuoteColumn[];
  apply: (columns: WatchlistQuoteColumn[]) => void;
}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'watchlist-column-picker';
  dialog.id = 'watchlist-column-picker';
  dialog.setAttribute('aria-labelledby', 'watchlist-column-title');
  dialog.dataset.i18nIgnore = '';
  dialog.innerHTML = `<form>
    <h2 id="watchlist-column-title"></h2>
    <fieldset><legend class="sr-only"></legend><div class="watchlist-column-options"></div></fieldset>
    <footer class="watchlist-column-actions">
      <button class="button subtle" type="button" data-columns-reset></button>
      <button class="button subtle" type="button" data-columns-cancel></button>
      <button class="button primary" type="submit"></button>
    </footer>
  </form>`;
  const form = dialog.querySelector('form')!;
  const options = form.querySelector('.watchlist-column-options')!;
  const reset = form.querySelector<HTMLButtonElement>('[data-columns-reset]')!;
  const cancel = form.querySelector<HTMLButtonElement>('[data-columns-cancel]')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const title = form.querySelector('h2')!;
  const legend = form.querySelector('legend')!;
  const inputs = columnOrder.map((key) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    const text = document.createElement('span');
    input.type = 'checkbox';
    input.name = 'watchlist-column';
    input.value = key;
    label.append(input, text);
    options.append(label);
    return { key, label, input, text };
  });
  let returnFocus: HTMLElement | undefined;

  function localize() {
    title.textContent = t('自选列');
    legend.textContent = t('选择要显示的行情列');
    reset.textContent = t('恢复默认');
    cancel.textContent = t('取消');
    submit.textContent = t('应用');
    for (const { key, label, input, text } of inputs) {
      text.textContent = t(watchlistQuoteColumns[key].label);
      if (key === 'turnover') {
        label.title = t('成交额按各标的原币显示');
        input.setAttribute('aria-description', label.title);
      }
    }
  }

  function select(columns: readonly WatchlistQuoteColumn[]) {
    for (const { key, input } of inputs) input.checked = columns.includes(key);
  }

  reset.addEventListener('click', () => select(defaultWatchlistQuoteColumns));
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = undefined;
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    apply(inputs.filter(({ input }) => input.checked).map(({ key }) => key));
    dialog.close();
  });
  onLocaleChange(localize);
  localize();
  document.body.append(dialog);

  return {
    open(opener: HTMLElement) {
      if (document.querySelector('dialog[open]')) return;
      returnFocus = opener;
      select(read());
      dialog.showModal();
    },
  };
}
