import './symbol-notes-view.css';
import { getLocale, onLocaleChange } from './i18n';
import type { SymbolNote, SymbolNoteDraft, SymbolNotesStore } from './symbol-notes';

const text = {
  'zh-CN': {
    heading: '标的笔记', scope: '笔记范围', current: '当前标的', all: '所有笔记',
    search: '搜索笔记', searchHint: '搜索标题、正文或标的', new: '新建笔记', close: '关闭',
    loading: '正在读取笔记…', listError: '读取笔记失败。', retryList: '重新读取',
    empty: '还没有笔记。', noResults: '没有匹配的笔记。', select: '选择一条笔记，或新建笔记。',
    selectAll: '选择一条笔记查看和编辑。', untitled: '无标题', title: '标题', body: '正文',
    save: '保存', saving: '正在保存…', saved: '笔记已保存。', draft: '未保存',
    invalid: '请填写标题或正文。', saveError: '保存失败，草稿已保留。', delete: '删除笔记',
    deletePrompt: '确定删除这条笔记？', confirmDelete: '确认删除', cancel: '取消',
    deleting: '正在删除…', deleted: '笔记已删除。', deleteError: '删除失败，可以重试。',
    discardPrompt: '要放弃当前草稿，打开另一条笔记吗？', discard: '放弃草稿并继续',
    conflict: '这条笔记已在其他窗口更改或删除。草稿已保留，请先读取最新版本。',
    reviewLatest: '请对照最新版本，选择保留草稿或载入最新内容。',
    readLatest: '读取最新版本', latest: '最新已保存版本', loadLatest: '载入最新内容',
    keepDraft: '保留草稿', acceptVersion: '草稿已保留。再次保存将替换刚读取的已保存版本。',
    removed: '已保存的笔记已被删除，可以把这份草稿另存为新笔记。',
    saveAsNew: '另存为新笔记', reloadError: '读取最新版本失败，草稿已保留。',
    chooseSymbol: '从标的打开笔记可关联新建笔记。',
  },
  en: {
    heading: 'Symbol notes', scope: 'Note scope', current: 'Current symbol', all: 'All notes',
    search: 'Search notes', searchHint: 'Search title, content, or symbol', new: 'New note', close: 'Close',
    loading: 'Loading notes…', listError: 'Could not load notes.', retryList: 'Try again',
    empty: 'No notes yet.', noResults: 'No matching notes.', select: 'Select a note or create a new one.',
    selectAll: 'Select a note to view or edit it.', untitled: 'Untitled', title: 'Title', body: 'Note',
    save: 'Save', saving: 'Saving…', saved: 'Note saved.', draft: 'Unsaved',
    invalid: 'Enter a title or some note text.', saveError: 'Could not save. Your draft was kept.', delete: 'Delete note',
    deletePrompt: 'Delete this note?', confirmDelete: 'Delete note', cancel: 'Cancel',
    deleting: 'Deleting…', deleted: 'Note deleted.', deleteError: 'Could not delete. You can try again.',
    discardPrompt: 'Discard this draft and open another note?', discard: 'Discard draft and continue',
    conflict: 'This note was edited or deleted in another window. Your draft was kept. Read the latest version first.',
    reviewLatest: 'Review the latest version, then keep your draft or load the saved text.',
    readLatest: 'Read latest version', latest: 'Latest saved version', loadLatest: 'Load latest text',
    keepDraft: 'Keep draft', acceptVersion: 'Draft kept. Saving again replaces the latest saved version.',
    removed: 'The saved note was deleted. You can save this draft as a new note.',
    saveAsNew: 'Save as new note', reloadError: 'Could not load the latest version. Your draft was kept.',
    chooseSymbol: 'Open notes from a symbol to create a linked note.',
  },
} as const;

type MessageKey = keyof typeof text.en;
type Scope = 'current' | 'all';
type Operation = 'save' | 'delete' | 'reload';
type Conflict = { latest?: SymbolNote | null };
type Editor = { draft: SymbolNoteDraft; original?: SymbolNote; conflict?: Conflict };
type Confirmation = { kind: 'discard'; next: () => void } | { kind: 'delete' };

function message(key: MessageKey) {
  return text[getLocale() === 'en' ? 'en' : 'zh-CN'][key];
}

function searchKey(value: string) {
  return value.normalize('NFKC').toLowerCase();
}

function isConflict(error: unknown) {
  return /noteConflict/i.test(error instanceof Error ? error.message : String(error));
}

export function createSymbolNotesView(options: {
  store: SymbolNotesStore;
  labelFor?: (symbol: string) => string;
  onChanged?: () => void;
}) {
  const dialog = document.createElement('dialog');
  dialog.id = 'symbol-notes-dialog';
  dialog.className = 'symbol-notes-dialog';
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'symbol-notes-title');
  dialog.innerHTML = `
    <header class="symbol-notes-header">
      <div><h2 id="symbol-notes-title" data-note-label="heading"></h2><span class="symbol-notes-context"></span></div>
      <button class="button subtle" type="button" data-note-action="close" data-note-label="close"></button>
    </header>
    <div class="symbol-notes-layout">
      <section class="symbol-notes-browser">
        <div class="symbol-notes-scope" role="group">
          <button type="button" data-note-scope="current" data-note-label="current"></button>
          <button type="button" data-note-scope="all" data-note-label="all"></button>
        </div>
        <div class="symbol-notes-browse-tools">
          <input id="symbol-notes-search" type="search" autocomplete="off">
          <button class="button subtle" type="button" data-note-action="new" data-note-label="new"></button>
        </div>
        <p class="symbol-notes-list-status" role="status"></p>
        <button class="button subtle" type="button" data-note-action="retry-list" data-note-label="retryList" hidden></button>
        <ul class="symbol-notes-list"></ul>
      </section>
      <section class="symbol-notes-workspace">
        <p class="symbol-notes-placeholder"></p>
        <form class="symbol-notes-form" novalidate hidden>
          <div class="symbol-notes-editor-top">
            <strong class="symbol-notes-editor-symbol"></strong>
            <span class="symbol-notes-draft" data-note-label="draft" hidden></span>
          </div>
          <label for="symbol-note-title" data-note-label="title"></label>
          <input id="symbol-note-title" type="text" maxlength="120" autocomplete="off">
          <label for="symbol-note-body" data-note-label="body"></label>
          <textarea id="symbol-note-body" maxlength="20000" rows="8"></textarea>
          <div class="symbol-notes-actions">
            <button class="button" type="submit" data-note-action="save" data-note-label="save"></button>
            <button class="button subtle" type="button" data-note-action="delete" data-note-label="delete"></button>
          </div>
        </form>
        <p class="symbol-notes-feedback" role="status"></p>
        <div class="symbol-notes-conflict" hidden>
          <button class="button subtle" type="button" data-note-action="read-latest" data-note-label="readLatest"></button>
          <div class="symbol-notes-conflict-version" hidden>
            <strong data-note-label="latest"></strong>
            <p class="symbol-notes-conflict-copy"></p>
            <div class="symbol-notes-actions">
              <button class="button subtle" type="button" data-note-action="load-latest" data-note-label="loadLatest"></button>
              <button class="button subtle" type="button" data-note-action="keep-draft" data-note-label="keepDraft"></button>
            </div>
          </div>
          <button class="button subtle" type="button" data-note-action="save-as-new" data-note-label="saveAsNew" hidden></button>
        </div>
        <div class="symbol-notes-confirm" hidden>
          <p></p>
          <div class="symbol-notes-actions">
            <button class="button subtle" type="button" data-note-action="confirm-delete" data-note-label="confirmDelete" hidden></button>
            <button class="button subtle" type="button" data-note-action="discard" data-note-label="discard" hidden></button>
            <button class="button subtle" type="button" data-note-action="cancel-delete" data-note-label="cancel"></button>
          </div>
        </div>
      </section>
    </div>`;
  document.body.append(dialog);

  const get = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const action = (id: string) => get<HTMLButtonElement>(`[data-note-action="${id}"]`);
  const context = get('.symbol-notes-context');
  const scopes = get('.symbol-notes-scope');
  const currentScope = get<HTMLButtonElement>('[data-note-scope="current"]');
  const allScope = get<HTMLButtonElement>('[data-note-scope="all"]');
  const search = get<HTMLInputElement>('#symbol-notes-search');
  const list = get<HTMLUListElement>('.symbol-notes-list');
  const listStatus = get('.symbol-notes-list-status');
  const placeholder = get('.symbol-notes-placeholder');
  const form = get<HTMLFormElement>('form');
  const title = get<HTMLInputElement>('#symbol-note-title');
  const body = get<HTMLTextAreaElement>('#symbol-note-body');
  const editorSymbol = get('.symbol-notes-editor-symbol');
  const draftFlag = get('.symbol-notes-draft');
  const feedback = get('.symbol-notes-feedback');
  const conflictBox = get('.symbol-notes-conflict');
  const versionBox = get('.symbol-notes-conflict-version');
  const versionCopy = get('.symbol-notes-conflict-copy');
  const confirmBox = get('.symbol-notes-confirm');
  const confirmText = get('.symbol-notes-confirm p');
  let opener: HTMLElement | undefined;
  let symbol: string | undefined;
  let scope: Scope = 'all';
  let notes: readonly SymbolNote[] = [];
  let editor: Editor | undefined;
  const drafts = new Map<string, Editor>();
  let confirmation: Confirmation | undefined;
  let confirmOpener: HTMLElement | undefined;
  let pending: Operation | undefined;
  let feedbackKey: MessageKey | undefined;
  let listState: 'loading' | 'error' | 'ready' = 'ready';
  let listRequest = 0;

  function symbolLabel(id: string) {
    const name = options.labelFor?.(id);
    return name && name !== id ? `${name} · ${id}` : id;
  }

  function isDirty() {
    return editor !== undefined && (editor.draft.title !== (editor.original?.title ?? '')
      || editor.draft.body !== (editor.original?.body ?? ''));
  }

  function renderList() {
    const focusedId = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.symbolNoteId : undefined;
    const searchTerms = searchKey(search.value.trim()).split(/\s+/).filter(Boolean);
    const matches = notes.filter((note) => {
      const values = searchKey(`${note.title}\n${note.body}\n${symbolLabel(note.symbol)}`);
      return searchTerms.every((term) => values.includes(term));
    });
    const ordered = [...matches].sort((first, second) => second.updatedAt - first.updatedAt);
    const dates = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' });
    let focusAfterRender: HTMLButtonElement | undefined;
    list.replaceChildren(...ordered.map((note) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      const name = document.createElement('strong');
      const meta = document.createElement('span');
      const preview = document.createElement('span');
      button.type = 'button';
      button.dataset.symbolNoteId = note.id;
      if (note.id === editor?.draft.id) button.setAttribute('aria-current', 'true');
      name.textContent = note.title.trim() || message('untitled');
      const date = new Date(note.updatedAt);
      const identity = scope === 'all' ? symbolLabel(note.symbol) : '';
      const time = Number.isFinite(date.getTime()) ? dates.format(date) : '';
      meta.textContent = [identity, time].filter(Boolean).join(' · ');
      preview.className = 'symbol-notes-list-preview';
      preview.textContent = note.body.trim().slice(0, 180);
      button.append(name);
      if (preview.textContent) button.append(preview);
      if (meta.textContent) button.append(meta);
      button.addEventListener('click', () => requestEditor(() => openSavedNote(note), button, note.id));
      row.append(button);
      if (note.id === focusedId) focusAfterRender = button;
      return row;
    }));
    if (focusAfterRender) focusAfterRender.focus({ preventScroll: true });
    else if (focusedId) search.focus({ preventScroll: true });
    list.setAttribute('aria-busy', String(listState === 'loading'));
    listStatus.textContent = listState === 'loading' ? message('loading')
      : listState === 'error' ? message('listError')
        : ordered.length ? '' : message(searchTerms.length ? 'noResults' : 'empty');
    listStatus.hidden = !listStatus.textContent;
    action('retry-list').hidden = listState !== 'error';
  }

  function renderEditor() {
    const conflict = editor?.conflict;
    form.hidden = !editor;
    placeholder.hidden = Boolean(editor);
    placeholder.textContent = message(symbol ? 'select' : 'selectAll');
    editorSymbol.textContent = editor ? symbolLabel(editor.draft.symbol) : '';
    draftFlag.hidden = !isDirty();
    title.readOnly = body.readOnly = Boolean(pending);
    currentScope.disabled = allScope.disabled = Boolean(pending);
    action('new').disabled = !symbol || Boolean(pending);
    action('new').title = symbol ? '' : message('chooseSymbol');
    action('save').disabled = !editor || Boolean(pending || conflict);
    action('delete').hidden = !editor?.original;
    action('delete').disabled = Boolean(pending || conflict);
    feedback.textContent = feedbackKey ? message(feedbackKey) : '';
    feedback.hidden = !feedbackKey;
    conflictBox.hidden = !conflict;
    action('read-latest').hidden = conflict?.latest !== undefined;
    action('read-latest').disabled = Boolean(pending);
    versionBox.hidden = !conflict?.latest;
    versionCopy.textContent = conflict?.latest
      ? [conflict.latest.title.trim() || message('untitled'), conflict.latest.body].filter(Boolean).join('\n')
      : '';
    action('save-as-new').hidden = conflict?.latest !== null;
    confirmBox.hidden = !confirmation;
    confirmText.textContent = confirmation ? message(confirmation.kind === 'delete' ? 'deletePrompt' : 'discardPrompt') : '';
    action('confirm-delete').hidden = confirmation?.kind !== 'delete';
    action('discard').hidden = confirmation?.kind !== 'discard';
  }

  function renderScope() {
    currentScope.hidden = !symbol;
    currentScope.setAttribute('aria-pressed', String(scope === 'current'));
    allScope.setAttribute('aria-pressed', String(scope === 'all'));
    context.textContent = symbol ? symbolLabel(symbol) : '';
    context.hidden = !symbol;
  }

  function render() {
    renderScope();
    renderEditor();
    renderList();
  }

  function showEditor(next?: Editor) {
    editor = next;
    confirmation = undefined;
    confirmOpener = undefined;
    feedbackKey = editor?.conflict?.latest === null ? 'removed'
      : editor?.conflict?.latest ? 'reviewLatest' : editor?.conflict ? 'conflict' : undefined;
    if (next) drafts.delete(next.draft.id);
    title.value = next?.draft.title ?? '';
    body.value = next?.draft.body ?? '';
  }

  function parkEditor() {
    if (editor && (isDirty() || editor.conflict)) drafts.set(editor.draft.id, editor);
    showEditor();
  }

  function showCurrentDraft() {
    if (editor?.draft.symbol === symbol) return;
    parkEditor();
    const next = [...drafts.values()].reverse().find((entry) => entry.draft.symbol === symbol);
    if (next) showEditor(next);
  }

  function focusEditor(next: Editor) {
    showEditor(next);
    render();
    title.focus();
  }

  function openSavedNote(note: SymbolNote) {
    focusEditor(drafts.get(note.id) ?? {
      draft: { id: note.id, symbol: note.symbol, title: note.title, body: note.body, version: note.version },
      original: note,
    });
  }

  function openNewNote(next: string) {
    const current = editor?.draft.symbol === next && !editor.original ? editor : undefined;
    const parked = [...drafts.values()].find((entry) => entry.draft.symbol === next && !entry.original);
    const note = current ?? parked;
    requestEditor(() => focusEditor(note ?? {
      draft: { id: crypto.randomUUID(), symbol: next, title: '', body: '' },
    }), action('new'), note?.draft.id);
  }

  function requestEditor(next: () => void, button: HTMLElement, id?: string) {
    if (pending) return;
    if (id && editor?.draft.id === id) {
      title.focus();
      return;
    }
    if (!isDirty()) {
      next();
      return;
    }
    confirmation = { kind: 'discard', next };
    confirmOpener = button;
    renderEditor();
    action('cancel-delete').focus();
  }

  function cancelConfirmation() {
    const from = confirmOpener;
    confirmation = undefined;
    confirmOpener = undefined;
    renderEditor();
    if (from?.isConnected) from.focus({ preventScroll: true });
    else if (editor) title.focus({ preventScroll: true });
  }

  async function loadList(reset = false) {
    const request = ++listRequest;
    if (reset) notes = [];
    listState = 'loading';
    renderList();
    try {
      const savedNotes = await options.store.list(scope === 'current' ? symbol : undefined);
      if (request !== listRequest) return;
      notes = savedNotes;
      listState = 'ready';
    } catch {
      if (request !== listRequest) return;
      listState = 'error';
    }
    renderList();
  }

  function setScope(next: Scope) {
    if (pending || next === scope || next === 'current' && !symbol) return;
    scope = next;
    if (next === 'current') showCurrentDraft();
    renderScope();
    renderEditor();
    void loadList(true);
  }

  function updateDraft() {
    if (!editor) return;
    editor.draft.title = title.value;
    editor.draft.body = body.value;
    if (!editor.conflict) feedbackKey = undefined;
    renderEditor();
  }

  async function save() {
    if (!editor || pending || editor.conflict) return;
    const draft = { ...editor.draft, title: editor.draft.title.trim() };
    if (!draft.title && !draft.body.trim()) {
      feedbackKey = 'invalid';
      renderEditor();
      title.focus();
      return;
    }
    pending = 'save';
    feedbackKey = 'saving';
    confirmation = undefined;
    renderEditor();
    let saved: SymbolNote | undefined;
    try {
      saved = await options.store.save(draft);
    } catch (error) {
      if (isConflict(error)) {
        editor.conflict = {};
        feedbackKey = 'conflict';
      } else feedbackKey = 'saveError';
    } finally {
      pending = undefined;
      if (!saved) {
        renderEditor();
        (editor.conflict ? action('read-latest') : action('save')).focus();
      }
    }
    if (!saved) return;
    openSavedNote(saved);
    feedbackKey = 'saved';
    renderEditor();
    void loadList();
    options.onChanged?.();
  }

  async function remove() {
    if (!editor?.original || pending || editor.conflict) return;
    pending = 'delete';
    feedbackKey = 'deleting';
    confirmation = undefined;
    confirmOpener = undefined;
    renderEditor();
    try {
      await options.store.remove(editor.original.id, editor.original.version);
    } catch (error) {
      if (isConflict(error)) {
        editor.conflict = {};
        feedbackKey = 'conflict';
      } else feedbackKey = 'deleteError';
      pending = undefined;
      renderEditor();
      (editor.conflict ? action('read-latest') : action('delete')).focus();
      return;
    }
    pending = undefined;
    showEditor();
    feedbackKey = 'deleted';
    render();
    action('new').disabled ? search.focus() : action('new').focus();
    void loadList();
    options.onChanged?.();
  }

  async function readLatest() {
    if (!editor?.conflict || pending) return;
    const selection = editor;
    const conflict = editor.conflict;
    pending = 'reload';
    feedbackKey = 'loading';
    renderEditor();
    try {
      const latest = await options.store.list(selection.draft.symbol);
      conflict.latest = latest.find((note) => note.id === selection.draft.id) ?? null;
      feedbackKey = conflict.latest ? 'reviewLatest' : 'removed';
    } catch {
      feedbackKey = 'reloadError';
    }
    pending = undefined;
    renderEditor();
    (conflict.latest === undefined ? action('read-latest')
      : conflict.latest ? action('keep-draft') : action('save-as-new')).focus();
    void loadList();
  }

  function keepDraft() {
    if (!editor?.conflict?.latest || pending) return;
    editor.original = editor.conflict.latest;
    editor.draft.version = editor.original.version;
    editor.conflict = undefined;
    feedbackKey = 'acceptVersion';
    renderEditor();
    action('save').focus();
  }

  function saveAsNew() {
    if (!editor || editor.conflict?.latest !== null || pending) return;
    editor.draft.id = crypto.randomUUID();
    delete editor.draft.version;
    editor.original = undefined;
    editor.conflict = undefined;
    feedbackKey = undefined;
    void save();
  }

  function close() {
    if (!pending) dialog.close();
  }

  function localize() {
    dialog.querySelectorAll<HTMLElement>('[data-note-label]').forEach((element) => {
      element.textContent = message(element.dataset.noteLabel as MessageKey);
    });
    scopes.setAttribute('aria-label', message('scope'));
    search.setAttribute('aria-label', message('search'));
    search.placeholder = message('searchHint');
    render();
  }

  currentScope.onclick = () => setScope('current');
  allScope.onclick = () => setScope('all');
  search.oninput = () => renderList();
  title.oninput = body.oninput = () => updateDraft();
  form.onsubmit = (event) => { event.preventDefault(); void save(); };
  action('new').onclick = () => {
    const next = symbol;
    if (next) openNewNote(next);
  };
  action('retry-list').onclick = () => { search.focus(); void loadList(); };
  action('close').onclick = close;
  action('delete').onclick = () => {
    confirmation = { kind: 'delete' };
    confirmOpener = action('delete');
    renderEditor();
    action('cancel-delete').focus();
  };
  action('cancel-delete').onclick = cancelConfirmation;
  action('confirm-delete').onclick = () => {
    if (confirmation?.kind === 'delete') void remove();
  };
  action('discard').onclick = () => {
    if (confirmation?.kind === 'discard') confirmation.next();
  };
  action('read-latest').onclick = () => void readLatest();
  action('keep-draft').onclick = keepDraft;
  action('load-latest').onclick = () => {
    if (editor?.conflict?.latest) openSavedNote(editor.conflict.latest);
  };
  action('save-as-new').onclick = saveAsNew;
  dialog.addEventListener('cancel', (event) => {
    if (pending || confirmation) event.preventDefault();
    if (confirmation) cancelConfirmation();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    ++listRequest;
    parkEditor();
    if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
    opener = undefined;
  });
  onLocaleChange(localize);
  localize();

  return {
    isOpen: () => dialog.open,
    open(next?: string, from?: HTMLElement) {
      if (dialog.open || document.querySelector('dialog[open]')) return false;
      opener = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
      symbol = next;
      scope = symbol ? 'current' : 'all';
      if (scope === 'current') showCurrentDraft();
      else parkEditor();
      search.value = '';
      renderScope();
      renderEditor();
      dialog.showModal();
      dialog.scrollTop = 0;
      search.focus();
      void loadList(true);
      return true;
    },
  };
}
