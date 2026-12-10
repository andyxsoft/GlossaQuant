import { maxChartTextLength, maxChartTextLines, normalizeChartText } from './chart-drawing-shapes';
import { onLocaleChange, translateLabel } from './i18n';
import './chart-text-prompt.css';

export interface ChartTextDraft {
  save(text: string): boolean;
  available?(): boolean;
}

interface TextSession {
  target: ChartTextDraft;
  opener?: HTMLElement;
  previousFocus?: HTMLElement;
  saving: boolean;
}

const copy = {
  title: ['添加文字', 'Add text'],
  close: ['关闭文字输入', 'Close text entry'],
  text: ['正文', 'Text'],
  hint: [`最多 ${maxChartTextLength} 个字符、${maxChartTextLines} 行。`, `Up to ${maxChartTextLength} characters and ${maxChartTextLines} lines.`],
  cancel: ['取消', 'Cancel'],
  save: ['添加', 'Add'],
  invalid: ['输入可显示的文字，并检查字符和行数。', 'Enter visible text within the character and line limits.'],
  stale: ['图表已变更。请关闭此窗口并重新选择文字位置。', 'The chart changed. Close this window and pick a text position again.'],
  failed: ['暂时无法添加文字。请重试。', 'Could not add the text. Try again.'],
} as const;

type CopyKey = keyof typeof copy;
const label = (key: CopyKey) => translateLabel(copy[key]);

export function createChartTextPrompt() {
  const dialog = document.createElement('dialog');
  dialog.id = 'chart-text-prompt';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'chart-text-prompt-title');
  dialog.innerHTML = `
    <header class="chart-text-prompt-header">
      <h2 id="chart-text-prompt-title" data-copy="title"></h2>
      <button class="button subtle" type="button" data-chart-text-action="close">×</button>
    </header>
    <form class="chart-text-prompt-form">
      <div class="chart-text-prompt-content">
        <label for="chart-text-prompt-body" data-copy="text"></label>
        <textarea id="chart-text-prompt-body" name="text" rows="5" aria-describedby="chart-text-prompt-hint"></textarea>
        <p id="chart-text-prompt-hint" data-copy="hint"></p>
        <p id="chart-text-prompt-status" role="status" aria-live="polite" aria-atomic="true"></p>
      </div>
      <footer class="chart-text-prompt-actions">
        <button class="button subtle" type="button" data-chart-text-action="cancel" data-copy="cancel"></button>
        <button class="button primary" type="submit" data-chart-text-action="save" data-copy="save"></button>
      </footer>
    </form>`;
  document.body.append(dialog);

  const form = dialog.querySelector('form')!;
  const body = dialog.querySelector('textarea')!;
  const status = dialog.querySelector<HTMLElement>('#chart-text-prompt-status')!;
  const action = (key: string) => dialog.querySelector<HTMLButtonElement>(`[data-chart-text-action="${key}"]`)!;
  let session: TextSession | undefined;
  let error: 'invalid' | 'stale' | 'failed' | undefined;

  function paintStatus() {
    status.textContent = error ? label(error) : '';
    action('save').disabled = error === 'stale' || session?.saving === true;
    if (error === 'invalid') {
      body.setAttribute('aria-invalid', 'true');
      body.setAttribute('aria-describedby', `chart-text-prompt-hint ${status.id}`);
    } else {
      body.removeAttribute('aria-invalid');
      body.setAttribute('aria-describedby', 'chart-text-prompt-hint');
    }
  }

  function localize() {
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-copy]')) node.textContent = label(node.dataset.copy as CopyKey);
    action('close').setAttribute('aria-label', label('close'));
    paintStatus();
  }

  function finish() {
    const previous = session;
    session = undefined;
    const restore = [previous?.opener, previous?.previousFocus].find((element) =>
      element?.isConnected && !element.closest('[hidden], [inert]') && element.getClientRects().length > 0);
    restore?.focus({ preventScroll: true });
  }

  function close() {
    if (dialog.open) dialog.close();
    finish();
  }

  function open(target: ChartTextDraft, opener?: HTMLElement) {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    try {
      if (target.available?.() === false) return false;
    } catch { return false; }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    session = { target, opener, previousFocus, saving: false };
    error = undefined;
    body.value = '';
    localize();
    dialog.showModal();
    body.focus({ preventScroll: true });
    return true;
  }

  action('close').addEventListener('click', close);
  action('cancel').addEventListener('click', close);
  body.addEventListener('input', () => {
    if (error === 'invalid' || error === 'failed') { error = undefined; paintStatus(); }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const active = session;
    if (!active || active.saving || error === 'stale') return;
    const value = normalizeChartText(body.value);
    if (value === undefined) {
      error = 'invalid';
      paintStatus();
      body.focus({ preventScroll: true });
      return;
    }
    active.saving = true;
    try {
      const available = active.target.available?.() !== false;
      if (session !== active) return;
      if (!available) { error = 'stale'; return; }
      const saved = active.target.save(value);
      if (session !== active) return;
      if (saved) close();
      else error = 'failed';
    } catch { if (session === active) error = 'failed'; }
    finally {
      active.saving = false;
      if (session === active) paintStatus();
    }
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) finish(); });
  onLocaleChange(localize);
  localize();

  return { open, close, isOpen: () => dialog.open };
}
