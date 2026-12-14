import './symbol-news-view.css';
import { projectAction } from './project-view';
import { hasWorkbenchHost } from './workbench-host';
import { getLocale, onLocaleChange, translateLabel } from './i18n';
import {
  isSymbolNewsAccessError, safeSymbolFilingUrl, safeSymbolNewsUrl, symbolNewsRefreshMs, symbolNewsStaleSeconds,
  type SymbolNewsKind, type SymbolNewsRequest, type SymbolNewsSnapshot,
} from './symbol-news';

interface SymbolNewsViewOptions {
  load(symbol: string, options: SymbolNewsRequest): Promise<SymbolNewsSnapshot>;
  openArticle?(url: string, kind: SymbolNewsKind): Promise<unknown> | void;
  onOpenFull?(symbol: string, opener: HTMLElement, kind: SymbolNewsKind): void;
  compact?: boolean;
}

const copy = {
  title: ['标的资讯', 'Symbol news & filings'],
  news: ['新闻', 'News'],
  filings: ['公告', 'Filings'],
  provider: ['长桥资讯', 'Longbridge News'],
  loading: ['正在读取长桥资讯…', 'Loading from Longbridge…'],
  refreshing: ['正在刷新资讯…', 'Refreshing…'],
  empty: ['暂无该标的的相关新闻。', 'No news is available for this symbol.'],
  emptyFilings: ['暂无该标的的公告。', 'No filings are available for this symbol.'],
  staleEmpty: ['缓存结果中暂无记录。', 'No entries in the cached result.'],
  failed: ['未能读取长桥资讯。', 'Could not load from Longbridge.'],
  noAccess: ['当前长桥授权无法读取此资讯。', 'This feed is unavailable with the current Longbridge authorization.'],
  refreshFailed: ['刷新失败，显示上次获取的资讯。', 'Refresh failed. Showing previously loaded entries.'],
  stale: ['显示缓存资讯', 'Showing cached entries'],
  refreshed: ['更新于', 'Updated'],
  refresh: ['刷新', 'Refresh'],
  retry: ['重试', 'Retry'],
  more: ['显示更多', 'Show more'],
  openFull: ['打开资讯面板', 'Open news & filings panel'],
  openArticle: ['在长桥打开', 'Open on Longbridge'],
  openFiling: ['打开公告原文', 'Open original filing'],
  openFailed: ['无法打开原文。', 'Could not open the original.'],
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
  element.open = !compact;
  const summary = node('summary');
  const body = node('div', 'symbol-news-body');
  const kinds = node('div', 'symbol-news-kinds');
  const showNews = button('symbol-news-kind', () => update(symbol, 'news'));
  const showFilings = button('symbol-news-kind', () => update(symbol, 'filings'));
  kinds.append(showNews, showFilings);
  const toolbar = node('div', 'symbol-news-toolbar');
  const status = node('p', 'symbol-news-status');
  status.setAttribute('role', 'status');
  const refresh = button('symbol-news-refresh', () => { void request(true); });
  toolbar.append(status, refresh);
  const articles = node('ul', 'symbol-news-articles');
  const footer = node('div', 'symbol-news-actions');
  const more = button('symbol-news-more', showMore);
  footer.append(more);
  const full = button('symbol-news-full', () => { if (symbol) onOpenFull?.(symbol, full, kind); });
  if (onOpenFull) footer.append(full);
  body.append(kinds, toolbar, articles, footer);
  element.append(summary, body);

  let symbol: string | undefined;
  let kind: SymbolNewsKind = 'news';
  let snapshot: SymbolNewsSnapshot | undefined;
  let pending: AbortController | undefined;
  let refreshTimer: number | undefined;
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
      const opened = await openArticle(url, kind);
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
    const url = kind === 'filings' ? safeSymbolFilingUrl(article.url) : safeSymbolNewsUrl(article.url);
    const headline = url ? node('a', 'symbol-news-headline') : node('span', 'symbol-news-headline');
    headline.textContent = article.title;
    headline.title = article.title;
    if (url && headline instanceof HTMLAnchorElement) {
      headline.href = url;
      headline.target = '_blank';
      headline.rel = 'noopener noreferrer';
      headline.title = `${article.title} · ${label(kind === 'filings' ? 'openFiling' : 'openArticle')}`;
      headline.setAttribute('aria-label', headline.title);
      if (openArticle) headline.addEventListener('click', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (openFailed) { openFailed = false; paintStatus(); }
        void openOriginal(url, symbol);
      });
    }
    const meta = node('div', 'symbol-news-article-meta');
    if (kind === 'news') {
      const source = node('span', 'symbol-news-publisher');
      source.textContent = article.publisher || label('provider');
      meta.append(source);
    }
    const published = newsDate(article.publishedAt);
    if (published) {
      const time = node('time');
      time.dateTime = published.toISOString();
      time.textContent = format.format(published);
      meta.append(time);
    }
    if(hasWorkbenchHost && snapshot && !snapshot.stale && !failure && symbol) {
      meta.append(projectAction({article:{symbol,kind,article_id:article.id,headline:article.title,
        published_at:article.publishedAt,fetched_at:snapshot.fetchedAt}}));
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
    else if (!count) setStatus(label(snapshot?.stale ? 'staleEmpty' : kind === 'filings' ? 'emptyFilings' : 'empty'), snapshot?.stale === true);
    else {
      const fetched = newsDate(snapshot?.fetchedAt);
      const format = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'short', timeStyle: 'short' });
      const checked = fetched ? format.format(fetched) : '';
      setStatus([snapshot?.stale ? label('stale') : checked ? label('refreshed') : '', checked].filter(Boolean).join(' '), snapshot?.stale === true);
    }
  }

  function paint() {
    summary.textContent = label('title');
    showNews.textContent = label('news');
    showFilings.textContent = label('filings');
    showNews.setAttribute('aria-pressed', String(kind === 'news'));
    showFilings.setAttribute('aria-pressed', String(kind === 'filings'));
    articles.setAttribute('aria-label', label(kind));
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

  function clearRefresh() {
    window.clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }

  function stop() {
    clearRefresh();
    pending?.abort();
    pending = undefined;
  }

  async function request(fresh: boolean) {
    if (!symbol || !element.open || document.hidden || pending) return;
    clearRefresh();
    const owner = symbol;
    const active = new AbortController();
    pending = active;
    failure = undefined;
    openFailed = false;
    paintStatus();
    try {
      const result = await load(owner, { kind, refresh: fresh, signal: active.signal });
      if (pending !== active || symbol !== owner || !element.open) return;
      if (result.symbol !== owner) throw new Error('Unexpected news symbol');
      snapshot = result;
    } catch (error) {
      if (pending !== active || symbol !== owner || !element.open) return;
      if (isSymbolNewsAccessError(error)) {
        snapshot = undefined;
        visible = pageLimit;
        failure = 'access';
      } else {
        if (snapshot && Date.now() / 1000 - snapshot.fetchedAt >= symbolNewsStaleSeconds) snapshot = undefined;
        failure = 'request';
      }
    } finally {
      if (pending === active) {
        pending = undefined;
        paint();
        if (element.open && !document.hidden) refreshTimer = window.setTimeout(() => { void request(false); }, symbolNewsRefreshMs);
      }
    }
  }

  function update(next?: string, nextKind = kind) {
    if (next === symbol && nextKind === kind) return;
    stop();
    symbol = next;
    kind = nextKind;
    snapshot = undefined;
    failure = undefined;
    openFailed = false;
    visible = pageLimit;
    element.hidden = !symbol;
    articles.replaceChildren();
    setStatus('');
    paint();
    void request(false);
  }

  const unsubscribe = onLocaleChange(paint);
  function syncVisibility() {
    if (!element.open || document.hidden) stop();
    else if (refreshTimer === undefined) void request(false);
  }
  element.addEventListener('toggle', syncVisibility);
  document.addEventListener('visibilitychange', syncVisibility);
  paint();

  return {
    element,
    update,
    destroy() {
      stop();
      symbol = undefined;
      unsubscribe();
      element.removeEventListener('toggle', syncVisibility);
      document.removeEventListener('visibilitychange', syncVisibility);
      element.remove();
    },
  };
}
