import './forward-history-view.css';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';

export interface ForwardHistoryState {
  label: string;
  key?: string;
  active: boolean;
  from?: string;
  through?: string;
  requestedThrough?: string;
  asOf?: number;
  stale?: boolean;
  warning?: string;
}

export interface ForwardHistoryInput {
  through?: string;
  refresh: boolean;
}

interface ForwardHistoryOptions {
  id?: string;
  read(): ForwardHistoryState | undefined;
  apply(input: ForwardHistoryInput): Promise<boolean | void>;
  exit(): void;
}

const copy = {
  launcher: ['前复权', 'Forward adjusted'],
  activeLauncher: ['前复权历史', 'Forward-adjusted history'],
  title: ['查看前复权历史', 'View forward-adjusted history'],
  close: ['关闭前复权窗口', 'Close forward-adjusted history'],
  scope: ['截止交易日（含）', 'Through trading date (inclusive)'],
  dateHint: ['按交易所当地日期。留空查看最近的已收盘 K 线。', 'Uses exchange-local dates. Leave blank for the most recent confirmed bars.'],
  latest: ['使用最近窗口', 'Use the latest window'],
  range: ['当前历史范围', 'Current history range'],
  asOf: ['快照时间（UTC）', 'Snapshot time (UTC)'],
  stale: ['当前显示上次保存的前复权快照。', 'Showing the last saved adjusted snapshot.'],
  cancel: ['取消', 'Cancel'],
  open: ['查看历史', 'View history'],
  refresh: ['刷新当前窗口', 'Refresh current window'],
  exit: ['返回不复权行情', 'Return to unadjusted prices'],
  loading: ['正在读取前复权历史…', 'Loading forward-adjusted history…'],
  changed: ['图表已变更。请关闭此窗口后重新打开。', 'The chart changed. Close and reopen this window.'],
  failed: ['无法读取前复权历史，请重试。', 'Could not load forward-adjusted history. Try again.'],
  invalid: ['请输入有效的交易日期。', 'Enter a valid trading date.'],
} as const;

type CopyKey = keyof typeof copy;
const label = (key: CopyKey) => translateLabel(copy[key]);

interface Session {
  key?: string;
  label: string;
  opener: HTMLElement;
  pending: boolean;
  message?: 'changed' | 'failed' | 'invalid';
}

export function createForwardHistoryView(launcher: HTMLButtonElement, options: ForwardHistoryOptions) {
  const prefix = options.id ?? 'forward-history';
  const listenerController = new AbortController();
  const listener = { signal: listenerController.signal };
  const dialog = document.createElement('dialog');
  dialog.className = 'forward-history-dialog';
  dialog.id = `${prefix}-dialog`;
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', `${prefix}-title`);
  dialog.setAttribute('aria-describedby', `${prefix}-target`);
  dialog.innerHTML = `
    <header class="forward-history-header">
      <div>
        <h2 data-forward-history-part="title" data-copy="title"></h2>
        <p data-forward-history-part="target"></p>
      </div>
      <button class="button subtle" type="button" data-forward-history-action="close">×</button>
    </header>
    <form class="forward-history-form" novalidate>
      <div class="forward-history-body">
        <dl class="forward-history-snapshot" hidden>
          <div data-forward-history-summary="range"><dt data-copy="range"></dt><dd data-forward-history-part="range"></dd></div>
          <div data-forward-history-summary="asOf"><dt data-copy="asOf"></dt><dd><time data-forward-history-part="asof"></time></dd></div>
        </dl>
        <p data-forward-history-part="warning" hidden></p>
        <div class="forward-history-date">
          <label data-copy="scope"></label>
          <input data-forward-history-part="through" type="date" min="0001-01-01" max="9999-12-31">
          <button class="button subtle" type="button" data-forward-history-action="latest" data-copy="latest" hidden></button>
        </div>
        <p data-forward-history-part="date-hint" data-copy="dateHint"></p>
        <p data-forward-history-part="status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></p>
      </div>
      <footer class="forward-history-actions">
        <div class="forward-history-return">
          <button class="button subtle" type="button" data-forward-history-action="exit" data-copy="exit" hidden></button>
          <button class="button subtle" type="button" data-forward-history-action="refresh" data-copy="refresh" hidden></button>
        </div>
        <div class="forward-history-submit">
          <button class="button subtle" type="button" data-forward-history-action="cancel" data-copy="cancel"></button>
          <button class="button primary" type="submit" data-forward-history-action="open" data-copy="open"></button>
        </div>
      </footer>
    </form>`;
  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (name: string) => find<HTMLButtonElement>(`[data-forward-history-action="${name}"]`);
  const part = <T extends HTMLElement>(name: string) => find<T>(`[data-forward-history-part="${name}"]`);
  for (const node of dialog.querySelectorAll<HTMLElement>('[data-forward-history-part]')) {
    node.id = `${prefix}-${node.dataset.forwardHistoryPart}`;
  }
  const through = part<HTMLInputElement>('through');
  const title = part('target');
  const form = find<HTMLFormElement>('form');
  const dateHint = part('date-hint');
  const status = part('status');
  const warning = part('warning');
  const snapshot = find('.forward-history-snapshot');
  const range = part('range');
  const stamp = part<HTMLTimeElement>('asof');
  find<HTMLLabelElement>('[data-copy="scope"]').htmlFor = through.id;
  through.setAttribute('aria-describedby', dateHint.id);
  document.body.append(dialog);
  let session: Session | undefined;

  const alreadyStyled = launcher.classList.contains('forward-history-launch');
  const originalCaption = launcher.textContent;
  const launcherAttributes = ['aria-haspopup', 'aria-controls', 'aria-expanded', 'aria-label', 'data-i18n-ignore',
    'data-forward-history-active', 'hidden', 'title'].map((name) => ({ name, value: launcher.getAttribute(name) }));
  launcher.classList.add('forward-history-launch');
  launcher.dataset.i18nIgnore = '';
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', dialog.id);

  function current(active: Session) {
    const state = options.read();
    return state && (active.key === undefined || state.key === active.key) ? state : undefined;
  }

  function refresh() {
    if (listener.signal.aborted) return;
    const state = options.read();
    launcher.hidden = !state;
    launcher.toggleAttribute('data-forward-history-active', Boolean(state?.active));
    const caption = label(state?.active ? 'activeLauncher' : 'launcher');
    if (launcher.textContent !== caption) launcher.textContent = caption;
    launcher.setAttribute('aria-label', state?.label ? `${caption} · ${state.label}` : caption);
    launcher.title = label('title');
    launcher.setAttribute('aria-expanded', String(dialog.open));
    const active = session;
    if (!active) return;
    const selected = state && (active.key === undefined || active.key === state.key) ? state : undefined;
    if (!selected && !active.pending) active.message = 'changed';
    const isCurrent = Boolean(selected?.active);
    const dates = isCurrent ? [selected?.from, selected?.through].filter(Boolean) : [];
    range.textContent = [...new Set(dates)].join(' – ');
    find('[data-forward-history-summary="range"]').hidden = !range.textContent;
    const asOf = isCurrent ? selected?.asOf : undefined;
    const date = typeof asOf === 'number' && Number.isFinite(asOf) ? new Date(asOf) : undefined;
    const hasStamp = Boolean(date && Number.isFinite(date.getTime()));
    if (date && hasStamp) {
      stamp.dateTime = date.toISOString();
      stamp.textContent = new Intl.DateTimeFormat(getLocale(), { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(date);
    }
    find('[data-forward-history-summary="asOf"]').hidden = !hasStamp;
    snapshot.hidden = !range.textContent && !hasStamp;
    title.textContent = selected?.label ?? active.label;
    warning.textContent = isCurrent ? t(selected?.warning || (selected?.stale ? label('stale') : '')) : '';
    warning.hidden = !warning.textContent;

    through.disabled = active.pending || !selected;
    action('latest').hidden = !through.value;
    action('latest').disabled = through.disabled;
    for (const name of ['refresh', 'exit']) {
      action(name).hidden = !isCurrent;
      action(name).disabled = active.pending || !isCurrent;
    }
    for (const name of ['cancel', 'close']) action(name).disabled = active.pending;
    action('open').disabled = active.pending || !selected || active.message === 'changed';
    if (active.message === 'invalid') {
      through.setAttribute('aria-invalid', 'true');
      through.setAttribute('aria-describedby', `${dateHint.id} ${status.id}`);
    } else {
      through.removeAttribute('aria-invalid');
      through.setAttribute('aria-describedby', dateHint.id);
    }
    const message = active.pending ? label('loading') : active.message ? label(active.message) : '';
    if (status.textContent !== message) status.textContent = message;
  }

  function localize() {
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-copy]')) node.textContent = label(node.dataset.copy as CopyKey);
    action('close').setAttribute('aria-label', label('close'));
    refresh();
  }

  function restoreOpener(active: Session) {
    if (document.querySelector('dialog[open]')) return;
    const opener = [active.opener, launcher].find((element) => element.isConnected
      && !element.closest('[hidden], [inert]') && !element.matches(':disabled, [aria-disabled="true"]')
      && element.getClientRects().length && getComputedStyle(element).visibility === 'visible');
    opener?.focus({ preventScroll: true });
  }

  function finish() {
    const active = session;
    if (!active) return;
    session = undefined;
    refresh();
    restoreOpener(active);
  }

  function close() {
    if (session?.pending) return;
    if (dialog.open) dialog.close();
    finish();
  }

  function open(opener: HTMLElement = launcher) {
    if (listener.signal.aborted || dialog.open || session || document.querySelector('dialog[open]')) return false;
    const state = options.read();
    if (!state) return false;
    session = { key: state.key, label: state.label, opener, pending: false };
    through.value = state.active ? state.requestedThrough ?? '' : '';
    dialog.showModal();
    localize();
    through.focus({ preventScroll: true });
    return true;
  }

  async function apply(refreshWindow: boolean) {
    const active = session;
    if (!dialog.open || !active || active.pending || active.message === 'changed') return;
    const state = current(active);
    if (!state) { active.message = 'changed'; refresh(); return; }
    if (refreshWindow && !state.active) return;
    if (!refreshWindow && !through.validity.valid) {
      active.message = 'invalid';
      refresh();
      through.focus();
      return;
    }
    const requested = refreshWindow ? state.requestedThrough : through.value || undefined;
    active.pending = true;
    active.message = undefined;
    refresh();
    status.focus({ preventScroll: true });
    let success = false;
    try { success = await options.apply({ through: requested, refresh: refreshWindow }) !== false; }
    catch { /* The current window remains available for a retry. */ }
    active.pending = false;
    if (session !== active) return;
    if (success) close();
    else {
      active.message = current(active) ? 'failed' : 'changed';
      refresh();
      (active.message === 'changed' ? action('cancel') : action(refreshWindow ? 'refresh' : 'open')).focus({ preventScroll: true });
    }
  }

  launcher.addEventListener('click', () => open(), listener);
  action('cancel').addEventListener('click', close, listener);
  action('close').addEventListener('click', close, listener);
  action('latest').addEventListener('click', () => {
    through.value = '';
    if (session?.message === 'invalid') session.message = undefined;
    refresh();
    through.focus({ preventScroll: true });
  }, listener);
  through.addEventListener('input', () => {
    if (session?.message === 'invalid' || session?.message === 'failed') session.message = undefined;
    refresh();
  }, listener);
  action('refresh').addEventListener('click', () => { void apply(true); }, listener);
  action('exit').addEventListener('click', () => {
    const active = session;
    if (!active || active.pending || !current(active)?.active) return;
    close();
    options.exit();
  }, listener);
  form.addEventListener('submit', (event) => { event.preventDefault(); void apply(false); }, listener);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !session?.pending) return;
    event.preventDefault();
    event.stopPropagation();
  }, listener);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); }, listener);
  dialog.addEventListener('close', () => { if (!dialog.open) finish(); }, listener);
  const stopLocale = onLocaleChange(localize);
  localize();
  return {
    dialogId: dialog.id,
    open, close, refresh,
    isOpen: () => !listener.signal.aborted && dialog.open,
    destroy(restoreFocus = false) {
      if (listener.signal.aborted) return;
      const active = session;
      const restore = restoreFocus && active && dialog.contains(document.activeElement);
      session = undefined;
      listenerController.abort();
      stopLocale();
      dialog.remove();
      if (!alreadyStyled) launcher.classList.remove('forward-history-launch');
      launcher.textContent = originalCaption;
      for (const { name, value } of launcherAttributes) {
        if (value === null) launcher.removeAttribute(name);
        else launcher.setAttribute(name, value);
      }
      if (restore) restoreOpener(active);
    },
  };
}
