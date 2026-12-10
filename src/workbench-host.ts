export interface WorkbenchHost {
  core: { invoke<T>(command: string, args: Record<string, unknown>): Promise<T> };
  event: { listen<T>(name: string, callback: (event: { payload: T }) => void): Promise<() => void> };
}

export const nativeWorkbenchHost = typeof window === 'undefined'
  ? undefined
  : (window as Window & { __TAURI__?: WorkbenchHost }).__TAURI__;

const sessionKey = 'quant-workbench.browser-session';

async function browserSession(ticket: string | null): Promise<string | null> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!ticket) {
    let previous: string | null;
    try { previous = sessionStorage.getItem(sessionKey); } catch { return null; }
    if (!previous) return null;
    // A duplicated tab can inherit sessionStorage, but Agent permission belongs to one page.
    headers.Authorization = `Bearer ${previous}`;
  }
  const response = await fetch('/_workbench/session', {
    method: 'POST',
    headers,
    body: JSON.stringify(ticket ? { ticket } : {}),
  });
  if (!response.ok) return null;
  const body: { session: string } = await response.json();
  try { sessionStorage.setItem(sessionKey, body.session); } catch { /* The session can still be used in this page. */ }
  return body.session;
}

async function listenForEvents(session: string, signal: AbortSignal, receive: (event: string) => void) {
  while (!signal.aborted) {
    try {
      const response = await fetch('/_workbench/events', { headers: { Authorization: `Bearer ${session}` }, signal });
      if (response.status === 403) return;
      if (!response.ok || !response.body) throw new Error('工作台事件流不可用。');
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
  if (typeof document === 'undefined' || !document.querySelector('meta[name="workbench-local-service"]')) return undefined;

  const fragment = new URLSearchParams(location.hash.slice(1));
  const ticket = fragment.get('workbench-session');
  if (ticket) history.replaceState(window.history.state, '', location.pathname + location.search);

  const authorized = browserSession(ticket).catch(() => null);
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

export const workbenchHost = nativeWorkbenchHost ?? browserWorkbenchHost();
