export const workbenchScreens = [1, 2, 3, 4] as const;
export type WorkbenchScreen = (typeof workbenchScreens)[number];

export function screenFromSearch(search: string): WorkbenchScreen {
  const screen = new URLSearchParams(search).get('screen');
  return workbenchScreens.find(number => String(number) === screen) ?? 1;
}

export let browserScreen = typeof document !== 'undefined'
  && document.querySelector('meta[name="workbench-local-service"]')
  ? screenFromSearch(location.search)
  : undefined;

export const screenName = (screen: WorkbenchScreen) => `quant-workbench-screen-${screen}`;
const pages = browserScreen && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('quant-workbench-pages') : undefined;

// Only a live page on this service's origin can issue a one-use ticket.
// Talk to the first responder so four tabs don't mint four tickets per request.
export function requestPageTicket(): Promise<string | null> {
  if (!pages) return Promise.resolve(null);
  const channel = pages;
  const id = crypto.randomUUID();
  return new Promise(resolve => {
    let issuer: WorkbenchScreen | undefined;
    const timeout = window.setTimeout(() => finish(null), 3000);
    function finish(ticket: string | null) {
      clearTimeout(timeout);
      channel.removeEventListener('message', receive);
      resolve(ticket);
    }
    function receive({ data }: MessageEvent) {
      if (data?.type === 'available' && !issuer && workbenchScreens.includes(data.screen)) {
        issuer = data.screen;
        channel.postMessage({ type: 'issue', id, screen: issuer });
      }
      if (data?.type === 'ticket' && data.id === id && typeof data.ticket === 'string') finish(data.ticket);
    }
    channel.addEventListener('message', receive);
    channel.postMessage({ type: 'discover' });
  });
}

function servePages(screen: WorkbenchScreen, issue: () => Promise<string>) {
  if (!pages) return;
  const announce = () => pages.postMessage({ type: 'available', screen });
  pages.onmessage = ({ data }) => {
    if (data?.type === 'discover') announce();
    if (data?.screen !== screen) return;
    if (data.type === 'focus') window.focus();
    if (data.type === 'issue' && typeof data.id === 'string') {
      void issue().then(ticket => pages.postMessage({ type: 'ticket', id: data.id, ticket }))
        .catch(() => { /* The requester times out if this session has expired. */ });
    }
  };
  announce(); // A second homepage may have started before this page finished signing in.
}

// Hold the screen for this document only. A cloned tab can inherit both the
// URL and sessionStorage, but cannot inherit the original document's lock.
function claim(screen: WorkbenchScreen) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise<boolean>((resolve, reject) => {
    void navigator.locks.request(screenName(screen), { ifAvailable: true }, lock => {
      resolve(Boolean(lock));
      if (lock) return new Promise<void>(release => {
        window.addEventListener('pagehide', () => release(), { once: true });
      });
    }).catch(reject);
  });
}

export async function prepareBrowserScreen(issue: () => Promise<string>, fixed: boolean) {
  if (!browserScreen) return true;
  const requested = browserScreen;
  const candidates = fixed ? [requested] : [requested, ...workbenchScreens.filter(n => n !== requested)];
  for (const screen of candidates) {
    if (!await claim(screen)) continue;
    browserScreen = screen;
    window.name = screenName(screen);
    if (screen !== requested) {
      const url = new URL(location.href);
      url.searchParams.set('screen', String(screen));
      history.replaceState(history.state, '', url);
    }
    servePages(screen, issue);
    window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
    return true;
  }
  if (fixed) pages?.postMessage({ type: 'focus', screen: requested });
  return false;
}
