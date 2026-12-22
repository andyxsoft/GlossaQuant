import { browserScreen, prepareBrowserScreen, requestPageTicket, screenFromSearch, screenName,
  type WorkbenchScreen } from './browser-screen';
import { withMarketDataGateway, type MarketDataSource } from './market-data-gateway';

export interface WorkbenchHost {
  core: { invoke<T>(command: string, args: Record<string, unknown>, source?: MarketDataSource): Promise<T> };
  event: { listen<T>(name: string, callback: (event: { payload: T }) => void): Promise<() => void> };
}

export const nativeWorkbenchHost = typeof window === 'undefined'
  ? undefined
  : (window as Window & { __TAURI__?: WorkbenchHost }).__TAURI__;

const sessionKey = 'quant-workbench.browser-session';
const launchTicket = browserScreen ? new URLSearchParams(location.hash.slice(1)).get('workbench-session') : null;
if (launchTicket !== null) history.replaceState(history.state, '', location.pathname + location.search);
const authorized = browserScreen && !nativeWorkbenchHost ? browserSession(launchTicket).catch(() => null) : undefined;
export const resumeBrowserPage = Boolean(browserScreen && launchTicket === null);

export async function prepareBrowserPage() {
  if (!authorized) return;
  if (!await authorized) return 'invalid';
  const fixed = launchTicket !== null && new URLSearchParams(location.search).has('screen');
  const ready = await prepareBrowserScreen(() => workbenchHost!.core.invoke<string>('create_browser_screen_ticket', {}), fixed);
  if (!ready) {
    if (fixed && window.opener) window.close();
    return fixed ? 'occupied' : 'full';
  }
}

export const marketReconnectEvent = 'workbench-market-reconnected';

export async function openWorkbenchScreen(screen: WorkbenchScreen, reservedTicket?: string) {
  if (!browserScreen || !workbenchHost) return;
  if (screen === browserScreen) return;
  const target = window.open('', screenName(screen));
  if (!target) throw new Error('请允许工作台打开新标签页。');
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('screen', String(screen));
  let empty = false;
  try {
    empty = target.location.href === 'about:blank';
    if (target.location.origin === url.origin && screenFromSearch(target.location.search) === screen) {
      target.focus();
      return;
    }
    if (reservedTicket && !empty) throw new Error('该屏已占用，请重新读取窗口状态。');
    const ticket = reservedTicket ?? await workbenchHost.core.invoke<string>('create_browser_screen_ticket', {});
    url.hash = new URLSearchParams({ 'workbench-session': ticket }).toString();
    target.location.replace(url.href);
    target.focus();
  } catch (failure) {
    if (empty && !target.closed) target.close();
    throw failure;
  }
}

async function browserSession(ticket: string | null): Promise<string | null> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (ticket === null) {
    let previous: string | null;
    try { previous = sessionStorage.getItem(sessionKey); } catch { return null; }
    if (previous) headers.Authorization = `Bearer ${previous}`;
    else {
      ticket = await requestPageTicket();
      if (!ticket) return null;
    }
  }
  const response = await fetch('/_workbench/session', {
    method: 'POST',
    headers,
    body: JSON.stringify(ticket !== null ? { ticket } : {}),
  });
  if (!response.ok) return null;
  const body: { session: string } = await response.json();
  try { sessionStorage.setItem(sessionKey, body.session); } catch { /* The session can still be used in this page. */ }
  return body.session;
}

async function listenForEvents(
  session: string, signal: AbortSignal, receive: (event: string) => void, reconnect: () => void,
) {
  let hasConnected = false;
  while (!signal.aborted) {
    try {
      const response = await fetch('/_workbench/events', { headers: { Authorization: `Bearer ${session}` }, signal });
      if (response.status === 403) return;
      if (!response.ok || !response.body) throw new Error('工作台事件流不可用。');
      if (hasConnected) reconnect();
      hasConnected = true;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        while (!signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += chunk.value;
          let end = buffer.indexOf('\n\n');
          while (end !== -1) {
            const event = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (event.startsWith('data: ')) receive(event.slice(6));
            end = buffer.indexOf('\n\n');
          }
        }
      } finally {
        reader.releaseLock();
      }
    } catch {
      if (signal.aborted) return;
    }
    if (!signal.aborted) await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

function browserWorkbenchHost(): WorkbenchHost | undefined {
  if (!browserScreen) return undefined;
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  let events: AbortController | undefined;

  const requireSession = async () => {
    const session = await authorized;
    if (!session) throw new Error('本机工作台会话无效，请重新使用启动入口打开。');
    return session;
  };

  return {
    core: {
      async invoke<T>(command: string, args: Record<string, unknown>): Promise<T> {
        const session = await requireSession();
        const response = await fetch('/_workbench/invoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
          body: JSON.stringify({ command, args }),
        });
        if (response.status === 403) throw new Error('本机工作台会话无效，请重新使用启动入口打开。');
        const body: { result: T } | { error: unknown } = await response.json();
        if ('error' in body) throw body.error;
        return body.result;
      },
    },
    event: {
      async listen<T>(name: string, callback: (event: { payload: T }) => void) {
        const session = await requireSession();
        const deliver = (payload: unknown) => callback({ payload: payload as T });
        const subscribers = listeners.get(name) ?? new Set();
        subscribers.add(deliver);
        listeners.set(name, subscribers);
        if (!events) {
          events = new AbortController();
          void listenForEvents(session, events.signal, data => {
            const event: { name: string; payload: unknown } = JSON.parse(data);
            for (const listener of listeners.get(event.name) ?? []) listener(event.payload);
          }, () => {
            for (const listener of listeners.get(marketReconnectEvent) ?? []) listener(undefined);
          });
        }
        return () => {
          subscribers.delete(deliver);
          if (!subscribers.size) listeners.delete(name);
          if (!listeners.size) {
            events?.abort();
            events = undefined;
          }
        };
      },
    },
  };
}

const host = nativeWorkbenchHost ?? browserWorkbenchHost();
export const workbenchHost = host && withMarketDataGateway(host);

export const hasWorkbenchHost = Boolean(workbenchHost);

export function setNativeLocale(locale: string) {
  return nativeWorkbenchHost?.core.invoke<void>('set_workbench_locale', { locale });
}

export async function saveNativeChartExport(file: Blob, name: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return workbenchHost!.core.invoke<string>('save_chart_export', { name, bytes: Array.from(bytes) });
}
