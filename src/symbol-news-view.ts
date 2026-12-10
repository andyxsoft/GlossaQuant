import './symbol-news-view.css';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import { isSymbolNewsAccessError, safeSymbolNewsUrl, type SymbolNewsSnapshot } from './symbol-news';

interface SymbolNewsViewOptions {
  load(symbol: string, options: { refresh: boolean; signal: AbortSignal }): Promise<SymbolNewsSnapshot>;
  openArticle?(url: string): Promise<unknown> | void;
  onOpenFull?(symbol: string, opener: HTMLElement): void;
  compact?: boolean;
}

const copy = {
  title: ['相关新闻', 'Symbol news'],
  provider: ['长桥资讯', 'Longbridge News'],
  loading: ['正在读取相关新闻…', 'Loading news…'],
  refreshing: ['正在刷新新闻…', 'Refreshing news…'],
  empty: ['暂无该标的的相关新闻。', 'No news is available for this symbol.'],
  staleEmpty: ['缓存结果中暂无该标的的相关新闻。', 'No news for this symbol in the cached result.'],
  failed: ['未能读取相关新闻。', 'Could not load news.'],
  noAccess: ['缺少长桥新闻访问权限。', 'Longbridge news access unavailable.'],
  refreshFailed: ['刷新失败，显示上次获取的新闻。', 'Refresh failed. Showing previously loaded news.'],
  stale: ['显示缓存新闻', 'Showing cached news'],
  refreshed: ['更新于', 'Updated'],
  refresh: ['刷新', 'Refresh'],
  retry: ['重试', 'Retry'],
  more: ['显示更多', 'Show more'],
  openFull: ['打开新闻面板', 'Open news panel'],
  openArticle: ['在长桥打开', 'Open on Longbridge'],
  openFailed: ['无法在长桥打开此新闻。', 'Could not open this article on Longbridge.'],
} as const;

const label = (key: keyof typeof copy) => translateLabel(copy[key]);
const pageLimit = 5;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

function button(className: string, activate: () => void) {
  const element = node('button', `button subtle ${className}`);
  element.type = 'button';
  element.addEventListener('click', activate);
  return element;
}

function newsDate(seconds: number | undefined) {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

export function createSymbolNewsView({ load, openArticle, onOpenFull, compact = false }: SymbolNewsViewOptions) {
  const element = node('details', 'symbol-news');
  element.classList.toggle('symbol-news-compact', compact);
  element.dataset.i18nIgnore = '';
  element.hidden = true;
  const summary = node('summary');
  const body = node('div', 'symbol-news-body');
  const toolbar = node('div', 'symbol-news-toolbar');
  const status = node('p', 'symbol-news-status');
  status.setAttribute('role', 'status');
  const refresh = button('symbol-news-refresh', () => { void request(true); });
  toolbar.append(status, refresh);
  const articles = node('ul', 'symbol-news-articles');
  const footer = node('div', 'symbol-news-actions');
  const more = button('symbol-news-more', showMore);
  footer.append(more);
  const full = button('symbol-news-full', () => { if (symbol) onOpenFull?.(symbol, full); });
  if (onOpenFull) footer.append(full);
  body.append(toolbar, articles, footer);
  element.append(summary, body);

  let symbol: string | undefined;
  let snapshot: SymbolNewsSnapshot | undefined;
  let pending: AbortController | undefined;
  let failure: 'request' | 'access' | undefined;
  let openFailed = false;
  let visible = pageLimit;

  function setStatus(message: string, warning = false) {
    if (status.textContent !== message) status.textContent = message;
    status.classList.toggle('symbol-news-warning', warning);
  }

  async function openOriginal(url: string, owner?: string) {
    if (!openArticle || !owner) return;
    const current = snapshot;
    try {
      const opened = await openArticle(url);
      if (opened === false) throw new Error('Article unavailable');
    } catch {
      if (owner !== symbol || current !== snapshot || !element.open) return;
      openFailed = true;
      paintStatus();
    }
  }

  function articleRow(article: SymbolNewsSnapshot['articles'][number], format: Intl.DateTimeFormat) {
    const row = node('li', 'symbol-news-article');
    row.dataset.newsId = article.id;
    const url = safeSymbolNewsUrl(article.url);
    const headline = url ? node('a', 'symbol-news-headline') : node('span', 'symbol-news-headline');
    headline.textContent = article.title;
    headline.title = article.title;
    if (url && headline instanceof HTMLAnchorElement) {
      headline.href = url;
      headline.target = '_blank';
      headline.rel = 'noopener noreferrer';
      headline.title = `${article.title} · ${label('openArticle')}`;
      headline.setAttribute('aria-label', headline.title);
      if (openArticle) headline.addEventListener('click', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (openFailed) { openFailed = false; paintStatus(); }
        void openOriginal(url, symbol);
      });
    }
    const meta = node('div', 'symbol-news-article-meta');
    const source = node('span', 'symbol-news-publisher');
    source.textContent = article.publisher || label('provider');
    meta.append(source);
    const published = newsDate(article.publishedAt);
    if (published) {
      const time = node('time');
      time.dateTime = published.toISOString();
      time.textContent = format.format(published);
      meta.append(time);
    }
    row.append(headline, meta);
    return row;
  }

  function paintStatus() {
    const count = snapshot?.articles.length ?? 0;
    refresh.textContent = label(failure ? 'retry' : 'refresh');
    refresh.setAttribute('aria-disabled', String(Boolean(pending)));
    articles.setAttribute('aria-busy', String(Boolean(pending)));
    if (openFailed) setStatus(label('openFailed'), true);
    else if (pending) setStatus(label(count ? 'refreshing' : 'loading'));
    else if (failure === 'access') setStatus(label('noAccess'), true);
    else if (failure) setStatus(label(count ? 'refreshFailed' : 'failed'), true);
    else if (!count) setStatus(label(snapshot?.stale ? 'staleEmpty' : 'empty'), snapshot?.stale === true);
    else {
      const fetched = newsDate(snapshot?.fetchedAt);
      const format = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'short', timeStyle: 'short' });
      const checked = fetched ? format.format(fetched) : '';
      setStatus([snapshot?.stale ? label('stale') : checked ? label('refreshed') : '', checked].filter(Boolean).join(' '), snapshot?.stale === true);
    }
  }

  function paint() {
    summary.textContent = label('title');
    articles.setAttribute('aria-label', label('title'));
    more.textContent = label('more');
    full.textContent = label('openFull');
    if (!element.open) return;
    paintStatus();
    const focused = document.activeElement?.closest<HTMLElement>('[data-news-id]');
    const focusedId = focused && articles.contains(focused) ? focused.dataset.newsId : undefined;
    const format = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' });
    const news = snapshot?.articles ?? [];
    const rows = news.slice(0, visible).map((article) => articleRow(article, format));
    articles.replaceChildren(...rows);
    articles.hidden = rows.length === 0;
    more.hidden = news.length <= visible;
    footer.hidden = more.hidden && !onOpenFull;
    if (focusedId) rows.find((row) => row.dataset.newsId === focusedId)?.querySelector('a')?.focus({ preventScroll: true });
  }

  function showMore() {
    const firstNew = visible;
    visible += pageLimit;
    paint();
    const row = articles.children[firstNew];
    if (!(row instanceof HTMLElement)) return;
    const headline = row.querySelector('a');
    if (!headline) row.tabIndex = -1;
    (headline ?? row).focus();
  }

  function stop() {
    pending?.abort();
    pending = undefined;
  }

  async function request(fresh: boolean) {
    if (!symbol || !element.open || pending) return;
    const owner = symbol;
    const active = new AbortController();
    pending = active;
    failure = undefined;
    openFailed = false;
    paint();
    try {
      const result = await load(owner, { refresh: fresh, signal: active.signal });
      if (pending !== active || symbol !== owner || !element.open) return;
      if (result.symbol !== owner) throw new Error('Unexpected news symbol');
      snapshot = result;
    } catch (error) {
      if (pending !== active || symbol !== owner || !element.open) return;
      if (isSymbolNewsAccessError(error)) {
        snapshot = undefined;
        visible = pageLimit;
        failure = 'access';
      } else failure = 'request';
    } finally {
      if (pending === active) { pending = undefined; paint(); }
    }
  }

  const unsubscribe = onLocaleChange(() => {
    if (!symbol || !element.open) { paint(); return; }
    stop();
    void request(false);
  });
  const onToggle = () => { if (element.open) void request(false); else stop(); };
  element.addEventListener('toggle', onToggle);
  paint();

  return {
    element,
    update(next?: string) {
      if (next === symbol) return;
      stop();
      symbol = next;
      snapshot = undefined;
      failure = undefined;
      openFailed = false;
      visible = pageLimit;
      element.open = false;
      element.hidden = !symbol;
      articles.replaceChildren();
      setStatus('');
    },
    destroy() {
      stop();
      symbol = undefined;
      unsubscribe();
      element.removeEventListener('toggle', onToggle);
      element.remove();
    },
  };
}
