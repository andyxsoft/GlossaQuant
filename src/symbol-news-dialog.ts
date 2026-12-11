import './symbol-news-dialog.css';
import { onLocaleChange, translateLabel } from './i18n';
import type { SymbolNewsKind } from './symbol-news';
import { createSymbolNewsView } from './symbol-news-view';
import { exactSymbol } from './symbols';

export function createSymbolNewsDialog(options: Parameters<typeof createSymbolNewsView>[0]) {
  const dialog = document.createElement('dialog');
  dialog.className = 'symbol-news-dialog';
  dialog.id = 'symbol-news-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'symbol-news-dialog-title');
  dialog.innerHTML = `
    <header class="symbol-news-dialog-header">
      <div><h2 id="symbol-news-dialog-title"></h2><p class="symbol-news-dialog-symbol"></p></div>
      <button type="button" class="button subtle"></button>
    </header>`;
  const heading = dialog.querySelector('h2')!;
  const identity = dialog.querySelector('p')!;
  const close = dialog.querySelector('button')!;
  const news = createSymbolNewsView({ ...options, compact: false });
  const content = document.createElement('div');
  content.className = 'symbol-news-dialog-content';
  content.append(news.element);
  dialog.append(content);
  document.body.append(dialog);
  let opener: HTMLElement | undefined;

  function localize() {
    heading.textContent = translateLabel(['标的资讯', 'Symbol news & filings']);
    close.textContent = translateLabel(['关闭', 'Close']);
  }

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    news.update();
    if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
    opener = undefined;
  });
  onLocaleChange(localize);
  localize();

  return {
    open(input: string, name?: string, from?: HTMLElement, kind: SymbolNewsKind = 'news') {
      const symbol = exactSymbol(input);
      if (!symbol || dialog.open || document.querySelector('dialog[open]')) return false;
      opener = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
      identity.textContent = name && name !== symbol ? `${name} · ${symbol}` : symbol;
      dialog.showModal();
      dialog.scrollTop = 0;
      news.element.open = true;
      news.update(symbol, kind);
      close.focus();
      return true;
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
