import './script-import.css';
import { onLocaleChange, t, translateLabel } from './i18n';
import type { ChartSlot } from './multi-chart-layout';
import { maxScriptSize } from './pine';
import { pineSourceBlocker } from './pine-runtime-source';
import { pineScriptKind, type ScriptKind } from './pine-script-kind';

export { pineScriptKind } from './pine-script-kind';

export interface PublishedScript {
  name: string;
  source: string;
  kind?: ScriptKind;
  author?: string;
  license?: string;
  sourceAccess?: 'unavailable';
}

export interface ScriptImportDraft extends PublishedScript {
  publicationId: string;
  sourceUrl: string;
}

interface ScriptImportOptions {
  lookup: (publicationId: string) => PublishedScript | undefined;
  fetchPublished?: (publicationId: string) => Promise<PublishedScript>;
  save: (draft: ScriptImportDraft, attachToChart: boolean, slot?: ChartSlot, sourceBlocker?: string) => Promise<void>;
}

interface ScriptImportOpenOptions {
  url?: string;
  focusSource?: boolean;
  opener?: HTMLElement;
  slot?: ChartSlot;
}

export const maxTradingViewScriptUrlLength = 2048;
const maxNameLength = 240;

export function parseTradingViewScriptUrl(raw: string): { id: string; url: string } | undefined {
  const value = raw.trim();
  if (!value || value.length > maxTradingViewScriptUrlLength) return;
  const noScheme = /^(?:(?:www|[a-z]{2})\.)?tradingview\.com\//i.test(value);
  let url: URL;
  try { url = new URL(noScheme ? `https://${value}` : value); } catch { return; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password
    || !/^(?:(?:www|[a-z]{2})\.)?tradingview\.com$/.test(url.hostname)) return;
  const id = /^\/script\/([A-Za-z0-9]{8})(?:-[^/]+)?\/?$/.exec(url.pathname)?.[1];
  if (id) return { id, url: `https://www.tradingview.com/script/${id}/` };
}

const messages = {
  title: ['添加 TradingView 脚本', 'Add a TradingView script'],
  link: ['TradingView 发布链接', 'TradingView publication URL'],
  original: ['打开原始发布页', 'Open original publication'],
  editSource: ['自定义名称或粘贴源码', 'Customize name or paste source'],
  pasteSource: ['粘贴 Pine 源码', 'Paste Pine source'],
  name: ['名称（可选）', 'Name (optional)'],
  source: ['Pine 源码（可选）', 'Pine source (optional)'],
  sourceExample: ['在这里粘贴完整的 Pine 源码', 'Paste the complete Pine source here'],
  lookup: ['已收录这份脚本，可以直接添加。粘贴不同的源码会另存一份。', 'This script is already in your library. Add it directly or paste different source to save a separate copy.'],
  linkImport: ['公开源码可直接导入。受保护或仅限邀请的公开发布会保存为链接。', 'Open source imports directly. Protected and invite-only public publications are saved as links.'],
  savedLink: ['此脚本已保存为链接。可粘贴你有权使用的 Pine 源码。', 'This script is saved as a link. You can paste Pine source you have access to.'],
  unavailable: ['可粘贴完整 Pine 源码，也可先保存链接。桌面 App 支持直接读取公开源码。', 'Paste complete Pine source or save the link. The desktop app can fetch open source directly.'],
  cancel: ['取消', 'Cancel'],
  saveLink: ['保存链接', 'Save link'],
  importScript: ['导入脚本', 'Import script'],
  importAndAttach: ['导入并添加到图表', 'Import and add to chart'],
  saveToLibrary: ['保存到脚本库', 'Save to library'],
  fetchPending: ['正在读取公开源码…', 'Fetching public source…'],
  savePending: ['正在保存…', 'Saving…'],
  invalidUrl: ['请输入 TradingView 脚本的公开发布链接。', 'Enter a public TradingView script publication URL.'],
  longSource: ['Pine 源码超过工作台的长度上限。', 'Pine source exceeds the workbench size limit.'],
  invalidSource: ['请粘贴包含 indicator()、study() 或 strategy() 声明的完整 Pine 源码。', 'Paste complete Pine source with an indicator(), study(), or strategy() declaration.'],
  attachToChart: ['同时添加到当前图表', 'Also add to current chart'],
  attachToSecondary: ['同时添加到副图 {slot}', 'Also add to secondary chart {slot}'],
  publicationNotFound: ['找不到这个发布页，请检查链接。', 'The publication could not be found. Check the link.'],
  sourceUnavailable: ['此发布页的源码当前不可读取。可以保存链接，或补充你有权使用的源码。', 'Source is unavailable for this publication. Save the link or paste source you have access to.'],
  restrictedSource: ['这个发布页的源码受保护或仅限邀请。可以保存链接，或补充你有权使用的源码。', 'This publication has protected or invite-only source. Save the link or paste source you have access to.'],
  indicatorDestination: ['存入指标库', 'Save to the indicator library'],
  strategyDestination: ['存入策略库', 'Save to the strategy library'],
  unsupportedScript: ['此发布项是 Pine 库。请选择指标或策略的发布链接。', 'This publication is a Pine library. Choose an indicator or strategy publication.'],
  networkError: ['未能连接 TradingView。可以重试、粘贴源码或保存链接。', 'Could not reach TradingView. Retry, paste the source, or save the link.'],
  unexpectedResponse: ['未能从发布页读取可用的 Pine 源码。可打开原始页查看、粘贴源码或先保存链接。', 'Could not read usable Pine source from this publication. Open the original, paste the source, or save the link.'],
  saveError: ['保存失败。链接和源码已保留，可以重试。', 'Could not save. The link and source are still here for you to retry.'],
  draftKept: ['已保留上一链接的手动编辑。切回原链接即可恢复。', 'Your edits for the previous link are kept. Enter that link again to restore them.'],
  draftRestored: ['已恢复此链接的手动编辑。', 'Restored your edits for this link.'],
} satisfies Record<string, readonly [string, string]>;

type Message = keyof typeof messages;
type ImportOperation = { stage: 'fetchPending' | 'savePending' };
const label = (message: Message) => translateLabel(messages[message]);

const fetchErrors = new Map<string, Message>([
  ['invalidPublication', 'invalidUrl'],
  ['publicationNotFound', 'publicationNotFound'],
  ['sourceUnavailable', 'sourceUnavailable'],
  ['unsupportedScript', 'unsupportedScript'],
  ['networkError', 'networkError'],
  ['unexpectedResponse', 'unexpectedResponse'],
  ['sourceTooLarge', 'longSource'],
]);
const canSaveLinkAfterError = new Set<Message>(['networkError', 'sourceUnavailable', 'unexpectedResponse', 'longSource']);

export function createScriptImport(launcher: HTMLElement, { lookup, fetchPublished, save }: ScriptImportOptions) {
  const dialog = document.createElement('dialog');
  dialog.className = 'script-import';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'script-import-title');
  dialog.innerHTML = `
    <form novalidate>
      <h2 id="script-import-title" data-message="title"></h2>
      <label for="script-import-url" data-message="link"></label>
      <input id="script-import-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" required
        maxlength="${maxTradingViewScriptUrlLength}" placeholder="https://www.tradingview.com/script/…/" aria-describedby="script-import-status">
      <div class="script-import-publication">
        <p id="script-import-hint"></p>
        <div class="script-import-publication-actions">
          <a target="_blank" rel="noopener noreferrer" data-message="original" hidden></a>
          <button class="button subtle" type="button" data-message="pasteSource" hidden></button>
        </div>
      </div>
      <details class="script-import-manual">
        <summary data-message="editSource"></summary>
        <div>
          <label for="script-import-name" data-message="name"></label>
          <input id="script-import-name" type="text" maxlength="${maxNameLength}" autocomplete="off">
          <label for="script-import-source" data-message="source"></label>
          <textarea id="script-import-source" rows="9" spellcheck="false" autocapitalize="off" aria-describedby="script-import-hint script-import-status"></textarea>
        </div>
      </details>
      <label class="script-import-attach" hidden>
        <input id="script-import-attach" type="checkbox" checked>
        <span></span>
      </label>
      <p class="script-import-destination" hidden></p>
      <p class="script-import-compatibility" role="status" hidden></p>
      <p id="script-import-status" role="status" hidden></p>
      <div class="script-import-actions">
        <button class="button subtle" type="button" data-message="cancel"></button>
        <button class="button subtle" type="button" data-message="saveLink" hidden></button>
        <button class="button primary" type="submit"></button>
      </div>
    </form>`;
  const form = dialog.querySelector('form')!;
  const url = dialog.querySelector<HTMLInputElement>('#script-import-url')!;
  const name = dialog.querySelector<HTMLInputElement>('#script-import-name')!;
  const source = dialog.querySelector('textarea')!;
  const hint = dialog.querySelector<HTMLParagraphElement>('#script-import-hint')!;
  const original = dialog.querySelector('a')!;
  const pasteSource = dialog.querySelector<HTMLButtonElement>('[data-message="pasteSource"]')!;
  const status = dialog.querySelector<HTMLParagraphElement>('#script-import-status')!;
  const manual = dialog.querySelector('details')!;
  const attach = dialog.querySelector<HTMLInputElement>('#script-import-attach')!;
  const attachOption = attach.closest('label')!;
  const attachLabel = attachOption.querySelector('span')!;
  const destination = dialog.querySelector<HTMLParagraphElement>('.script-import-destination')!;
  const compatibility = dialog.querySelector<HTMLParagraphElement>('.script-import-compatibility')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-message="cancel"]')!;
  const saveLink = dialog.querySelector<HTMLButtonElement>('[data-message="saveLink"]')!;
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  let error: Message | undefined;
  let notice: Message | undefined;
  let invalid: HTMLInputElement | HTMLTextAreaElement | undefined;
  let pending: ImportOperation | undefined;
  let fetched: { id: string; script: PublishedScript } | undefined;
  let fallbackId: string | undefined;
  let fallbackFocus: HTMLElement | undefined;
  let targetSlot: ChartSlot | undefined;
  let manualPublicationId: string | undefined;
  const manualDrafts = new Map<string, { name: string; source: string }>();
  let checkedSource: string | undefined;
  let checkedBlocker: string | undefined;

  function sourceBlocker(code: string) {
    if (code !== checkedSource) {
      checkedSource = code;
      checkedBlocker = code.length <= maxScriptSize && pineScriptKind(code) ? pineSourceBlocker(code) : undefined;
    }
    return checkedBlocker;
  }

  function publication() {
    const parsed = parseTradingViewScriptUrl(url.value);
    if (!parsed) return;
    const imported = fetched?.id === parsed.id ? fetched.script : undefined;
    return { ...parsed, prior: imported ?? lookup(parsed.id) };
  }

  function render() {
    const item = publication();
    const hasSavedSource = Boolean(item?.prior?.source.trim());
    original.hidden = !item;
    if (item) original.href = item.url;
    else original.removeAttribute('href');
    hint.textContent = label(hasSavedSource ? 'lookup'
      : item?.prior?.sourceAccess === 'unavailable' ? 'restrictedSource'
      : item?.prior ? 'savedLink' : fetchPublished ? 'linkImport' : 'unavailable');
    name.placeholder = item?.prior?.name ?? (item ? `TradingView ${item.id}` : '');
    source.placeholder = label('sourceExample');
    const hasPasted = Boolean(source.value.trim());
    const hasSource = hasSavedSource || hasPasted;
    const kind = hasPasted ? pineScriptKind(source.value) : item?.prior?.kind;
    const blocker = item && hasSource ? sourceBlocker(hasPasted ? source.value : item.prior?.source ?? '') : undefined;
    destination.hidden = !item || !kind;
    destination.textContent = kind ? label(kind === 'strategy' ? 'strategyDestination' : 'indicatorDestination') : '';
    compatibility.hidden = !blocker;
    compatibility.textContent = blocker ? t(blocker) : '';
    const canFetchSource = Boolean(fetchPublished && item?.prior?.sourceAccess !== 'unavailable');
    const fallback = Boolean(item && fallbackId === item.id);
    saveLink.hidden = !item || hasSource || !canFetchSource || !fallback;
    pasteSource.hidden = !item || manual.open || hasSource || (!fallback && canFetchSource);
    attachOption.hidden = !item || Boolean(blocker) || (!hasSource && !canFetchSource);
    attachLabel.textContent = targetSlot === undefined ? label('attachToChart')
      : label('attachToSecondary').replace('{slot}', String(targetSlot));
    const submitLabel = !item ? 'importScript' : !hasSource && !canFetchSource ? 'saveLink'
      : attach.checked && !blocker ? 'importAndAttach' : 'saveToLibrary';
    submit.textContent = label(pending?.stage ?? submitLabel);
    for (const field of [url, name, source, attach, pasteSource, saveLink, submit]) field.disabled = Boolean(pending);
    cancel.disabled = pending?.stage === 'savePending';
    const feedback = error ?? pending?.stage ?? notice;
    status.hidden = !feedback;
    status.classList.toggle('sr-only', Boolean(pending && !error));
    status.dataset.state = error ? 'error' : 'progress';
    status.textContent = feedback ? label(feedback) : '';
    for (const field of [url, source]) field.setAttribute('aria-invalid', String(field === invalid));
  }

  function switchManualDraft() {
    const id = parseTradingViewScriptUrl(url.value)?.id;
    if (!id || id === manualPublicationId) return;
    if (manualPublicationId) {
      const edited = Boolean(name.value.trim() || source.value.trim());
      if (edited) manualDrafts.set(manualPublicationId, { name: name.value, source: source.value });
      else manualDrafts.delete(manualPublicationId);
      const previous = manualDrafts.get(id);
      name.value = previous?.name ?? '';
      source.value = previous?.source ?? '';
      notice = previous ? 'draftRestored' : edited ? 'draftKept' : undefined;
    }
    manualPublicationId = id;
  }

  function showError(message: Message, field?: HTMLInputElement | HTMLTextAreaElement) {
    error = message;
    invalid = field;
    if (field === source) manual.open = true;
    render();
    field?.focus();
  }

  function open({ url: initialUrl, focusSource = false, opener, slot }: ScriptImportOpenOptions = {}) {
    if (dialog.open || pending || document.querySelector('dialog[open]')) return false;
    fallbackFocus = opener;
    targetSlot = slot;
    form.reset();
    url.value = initialUrl ?? '';
    error = invalid = undefined;
    notice = undefined;
    manualPublicationId = parseTradingViewScriptUrl(url.value)?.id;
    manualDrafts.clear();
    fetched = undefined;
    fallbackId = undefined;
    manual.open = focusSource || !fetchPublished;
    render();
    dialog.showModal();
    (manual.open && initialUrl && publication() ? source : url).focus();
    return true;
  }

  function localize() {
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-message]')) {
      element.textContent = label(element.dataset.message as Message);
    }
    render();
  }

  function close() {
    if (pending?.stage === 'savePending') return;
    pending = undefined;
    dialog.close();
  }

  document.body.append(dialog);
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.addEventListener('click', () => open());
  cancel.addEventListener('click', close);
  pasteSource.addEventListener('click', () => {
    manual.open = true;
    render();
    source.focus();
  });
  manual.addEventListener('toggle', render);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const focus = fallbackFocus;
    fallbackFocus = undefined;
    if (focus?.getClientRects().length && document.activeElement === document.body && !document.querySelector('dialog[open]')) {
      focus.focus({ preventScroll: true });
    }
  });
  form.addEventListener('input', (event) => {
    error = invalid = undefined;
    notice = undefined;
    if (event.target === url) switchManualDraft();
    render();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await submitDraft(false);
  });
  saveLink.addEventListener('click', () => { void submitDraft(true); });

  async function submitDraft(linkOnly: boolean) {
    if (pending) return;
    const item = publication();
    if (!item) { showError('invalidUrl', url); return; }
    if (linkOnly && fallbackId !== item.id) return;

    const pasted = source.value;
    const hasPasted = Boolean(pasted.trim());
    let prior = item.prior;
    if (!linkOnly && !hasPasted && !prior?.source.trim() && prior?.sourceAccess !== 'unavailable' && fetchPublished) {
      const request: ImportOperation = { stage: 'fetchPending' };
      pending = request;
      error = invalid = undefined;
      render();
      try {
        const downloaded = await fetchPublished(item.id);
        if (pending !== request) return;
        if (typeof downloaded?.name !== 'string' || typeof downloaded.source !== 'string') {
          error = 'unexpectedResponse';
        } else if (downloaded.source.length > maxScriptSize) {
          error = 'longSource';
        } else if (downloaded.source === '' && downloaded.sourceAccess === 'unavailable') {
          prior = downloaded;
          fetched = { id: item.id, script: prior };
        } else {
          const kind = pineScriptKind(downloaded.source);
          if (kind && (!downloaded.kind || downloaded.kind === kind)) {
            prior = { ...downloaded, kind };
            fetched = { id: item.id, script: prior };
          } else error = 'unexpectedResponse';
        }
      } catch (reason) {
        if (pending !== request) return;
        error = fetchErrors.get(typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : '') ?? 'networkError';
      } finally {
        if (pending === request) pending = undefined;
      }
      if (error) {
        fallbackId = canSaveLinkAfterError.has(error) ? item.id : undefined;
        render();
        submit.focus();
        return;
      }
    }

    const scriptSource = linkOnly ? '' : hasPasted ? pasted : prior?.source ?? '';
    if (scriptSource.length > maxScriptSize) { showError('longSource', source); return; }
    const kind = hasPasted && !linkOnly ? pineScriptKind(pasted) : prior?.kind ?? pineScriptKind(scriptSource);
    if (scriptSource.trim() && (!kind || scriptSource.includes('\0'))) { showError('invalidSource', source); return; }
    const blocker = scriptSource ? sourceBlocker(scriptSource) : undefined;
    const draft: ScriptImportDraft = {
      publicationId: item.id,
      sourceUrl: item.url,
      name: name.value.trim() || prior?.name || `TradingView ${item.id}`,
      source: scriptSource,
      kind,
      author: prior?.author,
      license: prior?.license,
      sourceAccess: scriptSource ? undefined : prior?.sourceAccess,
    };
    pending = { stage: 'savePending' };
    error = invalid = undefined;
    notice = undefined;
    render();
    try {
      await save(draft, Boolean(scriptSource) && attach.checked && !blocker, targetSlot, blocker);
      dialog.close();
    } catch {
      error = 'saveError';
    } finally {
      pending = undefined;
      render();
      if (error) submit.focus();
    }
  }
  onLocaleChange(localize);
  localize();
  return { open };
}
