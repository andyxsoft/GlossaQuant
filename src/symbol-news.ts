import { exactSymbol } from './symbols';

export interface SymbolNewsArticle {
  id: string;
  title: string;
  publishedAt: number;
  url?: string;
  publisher?: string;
}

export interface SymbolNewsSnapshot {
  symbol: string;
  fetchedAt: number;
  articles: SymbolNewsArticle[];
  stale?: boolean;
}

export type SymbolNewsKind = 'news' | 'filings';
export interface SymbolNewsRequest {
  kind: SymbolNewsKind;
  refresh: boolean;
  signal: AbortSignal;
}

type LoadNews = (symbol: string, request: Omit<SymbolNewsRequest, 'signal'>) => Promise<SymbolNewsSnapshot>;
type CacheEntry = { snapshot: SymbolNewsSnapshot; recheckAt: number };

const maximumSnapshots = 32;
const maximumArticles = 40;
export const symbolNewsRefreshMs = 60_000;
export const symbolNewsStaleSeconds = 15 * 60;
const freshness = symbolNewsRefreshMs / 1000;
const staleRetry = 5;
const clockTolerance = 120;
const authorizationChanged = '长桥授权已变更，请重试。';
const filingRoots: Readonly<Record<string, string>> = {
  'www.sec.gov': '/Archives/edgar/',
  'www.hkexnews.hk': '/listedco/',
  'www1.hkexnews.hk': '/listedco/',
  'pub.lbkrs.com': '/news-notices/',
  'static.sse.com.cn': '/disclosure/',
  'www.sse.com.cn': '/disclosure/',
  'www.szse.cn': '/disclosure/',
  'disc.static.szse.cn': '/download/disc/',
  'static.cninfo.com.cn': '/finalpage/',
};

const nowInSeconds = () => Math.floor(Date.now() / 1000);

export function safeSymbolNewsUrl(input: unknown): string | undefined {
  if (typeof input !== 'string' || !/^https:\/\//i.test(input) || input.length > 256 || /[?#\s\\\p{Cc}]/u.test(input)) return;
  let url: URL;
  try { url = new URL(input); } catch { return; }
  const id = /^\/news\/([0-9]{1,64})$/.exec(url.pathname)?.[1];
  if (url.protocol !== 'https:' || !/^(www\.)?(longbridge\.com|longportapp\.com)$/.test(url.hostname)
    || url.port || url.username || url.password || !id || /^0+$/.test(id)) return;
  return `https://longbridge.com${url.pathname}`;
}

export function safeSymbolFilingUrl(input: unknown): string | undefined {
  if (typeof input !== 'string' || !/^https:\/\//i.test(input) || input.length > 1024 || /[?#\s\\\p{Cc}]/u.test(input)) return;
  let url: URL;
  try { url = new URL(input); } catch { return; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return;
  if (Object.hasOwn(filingRoots, url.hostname) && url.pathname.startsWith(filingRoots[url.hostname])) return url.href;
}

export function isSymbolNewsAccessError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : error;
  return message === authorizationChanged || message === '当前长桥授权未开放新闻接口。';
}

function limitedText(value: unknown, maximum: number): string | undefined {
  if (typeof value !== 'string') return;
  return value.replace(/\p{Cc}+/gu, ' ').trim().slice(0, maximum).replace(/[\uD800-\uDBFF]$/, '').trimEnd() || undefined;
}

function validTime(value: unknown, now: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= now + clockTolerance;
}

function normalizeSnapshot(symbol: string, kind: SymbolNewsKind, result: SymbolNewsSnapshot, now: number): SymbolNewsSnapshot {
  if (typeof result?.symbol !== 'string' || exactSymbol(result.symbol) !== symbol || !Array.isArray(result.articles)
    || !validTime(result.fetchedAt, now) || now - result.fetchedAt > symbolNewsStaleSeconds || result.articles.length > 200) {
    throw new Error('Invalid symbol news response');
  }
  const articles = new Map<string, SymbolNewsArticle>();
  for (const row of result.articles) {
    if (typeof row?.id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(row.id) || !validTime(row.publishedAt, now)) continue;
    const title = limitedText(row.title, 400);
    if (!title || articles.has(row.id)) continue;
    const url = kind === 'filings' ? safeSymbolFilingUrl(row.url) : safeSymbolNewsUrl(row.url);
    const publisher = limitedText(row.publisher, 120);
    articles.set(row.id, { id: row.id, title, publishedAt: row.publishedAt,
      ...(url && (kind === 'filings' || url.endsWith(`/news/${row.id}`)) ? { url } : {}), ...(publisher ? { publisher } : {}) });
  }
  if (result.articles.length && !articles.size) throw new Error('Invalid symbol news articles');
  return {
    symbol, fetchedAt: result.fetchedAt,
    articles: [...articles.values()].sort((left, right) => right.publishedAt - left.publishedAt).slice(0, maximumArticles),
    ...(result.stale === true || now - result.fetchedAt >= freshness ? { stale: true } : {}),
  };
}

function watchAbort<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void request.then((value) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) abort();
      else resolve(value);
    }, (error) => {
      signal.removeEventListener('abort', abort);
      reject(signal.aborted ? signal.reason : error);
    });
  });
}

export function createSymbolNewsCache(read: LoadNews) {
  const cache = new Map<string, CacheEntry>();
  const pending = new Map<string, Promise<SymbolNewsSnapshot>>();
  let generation = 0;

  function invalidate() {
    generation += 1;
    cache.clear();
    pending.clear();
  }

  function remember(key: string, snapshot: SymbolNewsSnapshot, now: number) {
    const recheckAt = snapshot.stale
      ? Math.min(now + staleRetry, snapshot.fetchedAt + symbolNewsStaleSeconds)
      : Math.min(now, snapshot.fetchedAt) + freshness;
    cache.delete(key);
    cache.set(key, { snapshot, recheckAt });
    if (cache.size > maximumSnapshots) cache.delete(cache.keys().next().value!);
    return snapshot;
  }

  async function load(input: string, { kind, refresh, signal }: SymbolNewsRequest): Promise<SymbolNewsSnapshot> {
    signal.throwIfAborted();
    const symbol = exactSymbol(input);
    if (!symbol) throw new Error('Invalid symbol');
    const key = `${kind}:${symbol}`;
    const saved = cache.get(key);
    let request = pending.get(key);
    const now = nowInSeconds();
    if (!request && !refresh && saved && now < saved.recheckAt && now >= saved.snapshot.fetchedAt - clockTolerance) {
      cache.delete(key);
      cache.set(key, saved);
      return saved.snapshot;
    }
    if (!request) {
      if (pending.size >= maximumSnapshots) throw new Error('Too many symbol news requests');
      const started = generation;
      const loading = Promise.resolve().then(() => {
        if (started !== generation) throw new Error(authorizationChanged);
        return read(symbol, { kind, refresh });
      }).then((value) => {
        if (started !== generation) throw new Error(authorizationChanged);
        const receivedAt = nowInSeconds();
        const snapshot = normalizeSnapshot(symbol, kind, value, receivedAt);
        if (saved && snapshot.fetchedAt < saved.snapshot.fetchedAt) throw new Error('Outdated symbol news response');
        return remember(key, snapshot, receivedAt);
      }).catch((error) => {
        if (started !== generation) throw new Error(authorizationChanged);
        if (isSymbolNewsAccessError(error)) {
          invalidate();
          throw error;
        }
        const failedAt = nowInSeconds();
        if (!saved?.snapshot.articles.length || !validTime(saved.snapshot.fetchedAt, failedAt)
          || failedAt - saved.snapshot.fetchedAt >= symbolNewsStaleSeconds) throw error;
        return remember(key, { ...saved.snapshot, stale: true }, failedAt);
      }).finally(() => {
        if (pending.get(key) === loading) pending.delete(key);
      });
      request = loading;
      pending.set(key, request);
    }
    return watchAbort(request, signal);
  }

  return Object.assign(load, { invalidate });
}
