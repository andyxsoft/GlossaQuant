import { onLocaleChange, t, translateChrome } from './i18n';
import { marketError, marketSelection, type MarketSelection } from './market-feed';
import { fillStockSourceOptions, isOnlineStockSource, showStockSourceCoverage, type OnlineStockSource } from './stock-history';
import './stock-history.css';

export function bindStockHistoryDialog(options: {
  opener: HTMLButtonElement;
  current(): { symbol: string; source: OnlineStockSource };
  openSource(source: OnlineStockSource, selection: MarketSelection): Promise<void>;
}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'stock-history-dialog';
  dialog.setAttribute('aria-labelledby', 'stock-history-title');
  dialog.innerHTML = `
    <form>
      <h2 id="stock-history-title" data-i18n>股票行情来源</h2>
      <label><span data-i18n>数据来源</span><select name="source" aria-describedby="stock-history-coverage"></select></label>
      <div id="stock-history-coverage" class="stock-source-coverage meta" aria-live="polite" data-i18n-ignore></div>
      <label><span data-i18n>证券代码</span><input name="symbol" spellcheck="false" required maxlength="32"></label>
      <p class="meta" role="status" data-history-status hidden></p>
      <div class="stock-history-actions">
        <button type="button" class="button subtle" data-history-close>取消</button>
        <button type="submit" class="button primary">打开图表</button>
      </div>
    </form>
  `;
  document.body.append(dialog);
  const form = dialog.querySelector('form')!;
  const source = form.elements.namedItem('source') as HTMLSelectElement;
  const symbol = form.elements.namedItem('symbol') as HTMLInputElement;
  const details = dialog.querySelector<HTMLElement>('#stock-history-coverage')!;
  const status = dialog.querySelector<HTMLElement>('[data-history-status]')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const close = dialog.querySelector<HTMLButtonElement>('[data-history-close]')!;

  function setStatus(message = '') {
    status.hidden = !message;
    status.textContent = message;
  }
  function setLoading(loading: boolean) {
    for (const control of [source, symbol, submit, close]) control.disabled = loading;
  }
  const showCoverage = () => showStockSourceCoverage(source.value, 'chart', details, symbol);
  function localize() {
    translateChrome(dialog);
    fillStockSourceOptions(source);
    showCoverage();
  }
  localize();
  onLocaleChange(localize);
  source.addEventListener('change', () => {
    showCoverage();
    setStatus();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (submit.disabled) event.preventDefault(); });
  options.opener.addEventListener('click', () => {
    const current = options.current();
    source.value = current.source;
    symbol.value = current.symbol;
    showCoverage();
    setStatus();
    dialog.showModal();
    symbol.select();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled || !isOnlineStockSource(source.value)) return;
    const picked = source.value;
    let selection: MarketSelection;
    try { selection = marketSelection(symbol.value, '1D'); }
    catch (error) { setStatus(t(marketError(error))); return; }
    setLoading(true);
    setStatus(t('正在读取历史行情…'));
    void options.openSource(picked, selection).then(() => dialog.close(), (error: unknown) => setStatus(t(marketError(error))))
      .finally(() => setLoading(false));
  });
}
