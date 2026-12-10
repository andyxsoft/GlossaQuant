import { workspaceStorage } from './workspace-storage';
import './indicator-templates.css';
import { getLocale, onLocaleChange } from './i18n';
import { maxScriptSize, type PineInputValue, type Placement } from './pine';
import { readChartScriptPlotStyles, type ChartScriptPlotStyles } from './chart-script-style';

export interface IndicatorTemplateScript {
  id: string;
  name: string;
  source: string;
  placement: Placement;
  visible: boolean;
  presetId?: string;
  kind?: 'indicator' | 'strategy';
  originId?: string;
  inputs?: Record<string, PineInputValue>;
  plotStyles?: ChartScriptPlotStyles;
}

export interface IndicatorTemplateSnapshot {
  scripts: readonly IndicatorTemplateScript[];
  selectedId?: string;
}

interface Template {
  id: string;
  name: string;
  snapshot: IndicatorTemplateSnapshot;
}

interface TemplateHooks {
  capture(): IndicatorTemplateSnapshot;
  apply(snapshot: IndicatorTemplateSnapshot): void | boolean | Promise<void | boolean>;
  canApply?(): boolean;
}

type Edit = { kind: 'save' | 'restore' } | { kind: 'rename' | 'delete'; template: Template };
type ChangedTemplate = { previous: Template; index: number };

const templatesKey = 'local-indicator-workbench.indicator-templates.v1';
const restoreKey = 'local-indicator-workbench.indicator-template-restore.v1';
const nameLength = 60;
const placements = new Set<Placement>(['auto', 'main', 'pane']);
const projectName = (value: string) => value.trim().normalize('NFKC').toLowerCase();

const messages = {
  'zh-CN': {
    manage: '指标模板', close: '关闭指标模板', saveCurrent: '保存当前脚本', restore: '恢复应用前的脚本',
    undoEdit: '撤销模板修改', empty: '还没有指标模板', templateList: '已保存模板', choose: '选择一个模板查看脚本。',
    noScripts: '此模板不包含脚本。', visible: '显示', hidden: '隐藏', auto: '随脚本', main: '主图', pane: '副图',
    effect: (current: number, count: number) => `将当前的 ${current} 个脚本替换为此模板的 ${count} 个脚本。应用后可以恢复。`,
    summary: (count: number, visible: number) => `${count} 个脚本 · ${visible} 个显示`,
    apply: '应用模板', rename: '重命名', delete: '删除', save: '保存', cancel: '取消', name: '模板名称',
    saveTitle: '保存为指标模板', renameTitle: '重命名模板', deleteTitle: '删除模板', restoreTitle: '恢复应用前的脚本',
    confirmDelete: (name: string) => `删除「${name}」？可以撤销。`,
    confirmRestore: (current: number, count: number) => `当前的 ${current} 个脚本将替换为应用前保存的 ${count} 个脚本。`,
    duplicate: '已有同名模板。', missingName: '请输入模板名称。', stored: '模板已保存。', deleted: '模板已删除。',
    renamed: '模板名称已更新。', undone: '模板修改已撤销。', restoring: '正在恢复脚本…', applying: '正在应用模板…',
    applied: '模板已应用。', alreadyApplied: '当前脚本已与模板一致。', restored: '已恢复应用前的脚本。', storage: '无法写入本机模板存储。',
    transientRestore: '恢复点可在本次会话使用。', working: '请在当前工作图空闲时应用或保存模板。',
    applyFailure: '无法应用这组脚本。', badSnapshot: '当前脚本配置无效。',
  },
  en: {
    manage: 'Indicator templates', close: 'Close indicator templates', saveCurrent: 'Save current scripts',
    restore: 'Restore previous scripts', undoEdit: 'Undo template edit', empty: 'No indicator templates yet',
    templateList: 'Saved templates', choose: 'Choose a template to preview its scripts.',
    noScripts: 'This template is empty.', visible: 'Visible', hidden: 'Hidden', auto: 'As scripted', main: 'Main chart', pane: 'Pane',
    effect: (current: number, count: number) => `Replace the current ${current} scripts with the ${count} in this template. You can restore the previous set.`,
    summary: (count: number, visible: number) => `${count} scripts · ${visible} visible`,
    apply: 'Apply template', rename: 'Rename', delete: 'Delete', save: 'Save', cancel: 'Cancel', name: 'Template name',
    saveTitle: 'Save indicator template', renameTitle: 'Rename template', deleteTitle: 'Delete template', restoreTitle: 'Restore previous scripts',
    confirmDelete: (name: string) => `Delete “${name}”? You can undo this change.`,
    confirmRestore: (current: number, count: number) => `Replace the current ${current} scripts with the previous set of ${count} scripts.`,
    duplicate: 'A template with this name already exists.', missingName: 'Enter a name for the template.',
    stored: 'Template saved.', deleted: 'Template deleted.', renamed: 'Template renamed.', undone: 'Template edit undone.',
    restoring: 'Restoring scripts…', applying: 'Applying template…', applied: 'Template applied.',
    alreadyApplied: 'The current scripts already match this template.',
    restored: 'Previous scripts restored.', storage: 'Could not save to local template storage.',
    transientRestore: 'You can restore the previous scripts in this session.', working: 'Return to the active work chart and wait for it to be ready.',
    applyFailure: 'Could not apply this script set.', badSnapshot: 'The current script configuration is invalid.',
  },
  ja: {
    manage: 'インジケーターテンプレート', close: 'テンプレートを閉じる', saveCurrent: '現在のスクリプトを保存',
    restore: '適用前のスクリプトに戻す', undoEdit: 'テンプレートの編集を取り消す', empty: 'テンプレートがありません',
    templateList: '保存済みテンプレート', choose: 'テンプレートを選んでスクリプトを確認してください。',
    noScripts: 'このテンプレートにはスクリプトがありません。', visible: '表示', hidden: '非表示',
    auto: 'スクリプトの設定に従う', main: 'メインチャート', pane: 'サブチャート',
    effect: (current: number, count: number) => `現在の ${current} 件をテンプレートの ${count} 件に置き換えます。適用後に元に戻せます。`,
    summary: (count: number, visible: number) => `スクリプト ${count} 件 · 表示中 ${visible} 件`,
    apply: 'テンプレートを適用', rename: '名前を変更', delete: '削除', save: '保存', cancel: 'キャンセル', name: 'テンプレート名',
    saveTitle: 'インジケーターテンプレートとして保存', renameTitle: 'テンプレート名を変更',
    deleteTitle: 'テンプレートを削除', restoreTitle: '適用前のスクリプトに戻す',
    confirmDelete: (name: string) => `「${name}」を削除しますか？この操作は取り消せます。`,
    confirmRestore: (current: number, count: number) => `現在の ${current} 件を適用前の ${count} 件に戻します。`,
    duplicate: '同じ名前のテンプレートがあります。', missingName: 'テンプレート名を入力してください。',
    stored: 'テンプレートを保存しました。', deleted: 'テンプレートを削除しました。', renamed: 'テンプレート名を変更しました。',
    undone: 'テンプレートの編集を取り消しました。', restoring: 'スクリプトを復元中…', applying: 'テンプレートを適用中…',
    applied: 'テンプレートを適用しました。', alreadyApplied: '現在のスクリプトはこのテンプレートと同じです。',
    restored: '適用前のスクリプトに戻しました。', storage: 'ローカルのテンプレートストレージに保存できませんでした。',
    transientRestore: 'このセッション中は適用前のスクリプトに戻せます。', working: '現在の作業チャートが準備できてから操作してください。',
    applyFailure: 'スクリプトを適用できませんでした。', badSnapshot: '現在のスクリプト設定が無効です。',
  },
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInputs(value: unknown): Record<string, PineInputValue> | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) throw new Error('invalid inputs');
  const inputs: Record<string, PineInputValue> = Object.create(null);
  const keys = Object.keys(value).sort();
  for (const key of keys) {
    const input = value[key];
    if (!/^in_\d+$/.test(key)
      || !(typeof input === 'string' || typeof input === 'boolean' || (typeof input === 'number' && Number.isFinite(input)))) {
      throw new Error('invalid input');
    }
    inputs[key] = input;
  }
  return keys.length ? inputs : undefined;
}

function readSnapshot(value: unknown): IndicatorTemplateSnapshot | undefined {
  if (!record(value) || !Array.isArray(value.scripts)) return;
  const seen = new Set<string>();
  const scripts: IndicatorTemplateScript[] = [];
  for (const script of value.scripts) {
    if (!record(script)) return;
    const { id, name, source, placement, visible, presetId } = script;
    if (typeof id !== 'string' || !id.trim() || seen.has(id)
      || typeof name !== 'string' || !name.trim() || typeof source !== 'string'
      || !source.trim() || source.length > maxScriptSize || typeof visible !== 'boolean'
      || !placements.has(placement as Placement) || (presetId !== undefined && typeof presetId !== 'string')) return;
    try {
      const kind = script.kind === 'indicator' || script.kind === 'strategy' ? script.kind : undefined;
      const originId = typeof script.originId === 'string' && script.originId.length <= 160 ? script.originId : undefined;
      scripts.push({ id, name, source, placement: placement as Placement, visible, presetId, kind, originId,
        inputs: readInputs(script.inputs), plotStyles: readChartScriptPlotStyles(script.plotStyles) });
    } catch { return; }
    seen.add(id);
  }
  const selectedId = typeof value.selectedId === 'string' && seen.has(value.selectedId) ? value.selectedId : undefined;
  return { scripts, selectedId };
}

function readStored(key: string): unknown {
  try { return JSON.parse(workspaceStorage.getItem(key) ?? 'null'); }
  catch { return null; }
}

function readTemplates(): Template[] {
  const values = readStored(templatesKey);
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const names = new Set<string>();
  return values.flatMap((value) => {
    if (!record(value) || typeof value.name !== 'string' || typeof value.id !== 'string'
      || !value.id.trim() || seen.has(value.id)) return [];
    const name = value.name.trim();
    const key = projectName(name);
    if (!key || name.length > nameLength || names.has(key)) return [];
    const snapshot = readSnapshot(value.snapshot);
    if (!snapshot) return [];
    seen.add(value.id);
    names.add(key);
    return [{ id: value.id, name, snapshot }];
  });
}

function writeStored(key: string, value: unknown): boolean {
  try {
    if (value === undefined) workspaceStorage.removeItem(key);
    else workspaceStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function createIndicatorTemplates(host: HTMLElement, hooks: TemplateHooks) {
  let templates = readTemplates();
  let previousScripts = readSnapshot(readStored(restoreKey));
  let lastEdit: ChangedTemplate | undefined;
  let selected = templates[0]?.id;
  let editing: Edit | undefined;
  let pending = false;
  let statusText: ((language: typeof messages.en) => string) | undefined;
  let statusError = false;
  const language = () => {
    const locale = getLocale();
    return messages[locale === 'en' || locale === 'ja' ? locale : 'zh-CN'];
  };
  const available = () => !pending && (hooks.canApply?.() ?? true);
  const chosen = () => templates.find((template) => template.id === selected);

  const launcher = element('button', 'button indicator-template-launcher');
  launcher.type = 'button';
  launcher.dataset.i18nIgnore = '';
  launcher.setAttribute('aria-haspopup', 'dialog');
  host.append(launcher);
  const dialog = element('dialog', 'indicator-template-dialog');
  dialog.dataset.i18nIgnore = '';
  dialog.setAttribute('aria-labelledby', 'indicator-template-title');
  dialog.innerHTML = `
    <header class="indicator-template-header">
      <h2 id="indicator-template-title"></h2>
      <button class="button subtle" type="button" data-close>×</button>
    </header>
    <div class="indicator-template-body">
      <div class="indicator-template-toolbar">
        <button class="button" type="button" data-save-current></button>
        <button class="button subtle" type="button" data-restore hidden></button>
        <button class="button subtle" type="button" data-undo-edit hidden></button>
      </div>
      <div class="indicator-template-browser">
        <ul class="indicator-template-list"></ul>
        <div class="indicator-template-preview">
          <h3></h3><p class="indicator-template-empty"></p><ul class="indicator-template-scripts"></ul>
          <p class="indicator-template-effect"></p>
          <div class="indicator-template-actions">
            <button class="button subtle" type="button" data-rename></button>
            <button class="button subtle" type="button" data-delete></button>
            <button class="button primary" type="button" data-apply></button>
          </div>
        </div>
      </div>
      <form class="indicator-template-form" hidden>
        <h3></h3><p></p>
        <label for="indicator-template-name"></label>
        <input id="indicator-template-name" type="text" autocomplete="off" spellcheck="false">
        <div class="indicator-template-actions">
          <button class="button subtle" type="button" data-cancel-edit></button>
          <button class="button primary" type="submit"></button>
        </div>
      </form>
      <p class="indicator-template-status" role="status" aria-live="polite" hidden></p>
    </div>
  `;
  document.body.append(dialog);
  const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const closeButton = find<HTMLButtonElement>('[data-close]');
  const save = find<HTMLButtonElement>('[data-save-current]');
  const restore = find<HTMLButtonElement>('[data-restore]');
  const undoEdit = find<HTMLButtonElement>('[data-undo-edit]');
  const list = find<HTMLUListElement>('.indicator-template-list');
  const preview = find('.indicator-template-preview');
  const previewTitle = preview.querySelector('h3')!;
  const empty = find('.indicator-template-empty');
  const scriptList = find<HTMLUListElement>('.indicator-template-scripts');
  const effect = find('.indicator-template-effect');
  const rename = find<HTMLButtonElement>('[data-rename]');
  const remove = find<HTMLButtonElement>('[data-delete]');
  const apply = find<HTMLButtonElement>('[data-apply]');
  const status = find('.indicator-template-status');
  const browser = find('.indicator-template-browser');
  const toolbar = find('.indicator-template-toolbar');
  const form = find<HTMLFormElement>('form');
  const formTitle = form.querySelector('h3')!;
  const formNote = form.querySelector('p')!;
  const formLabel = form.querySelector('label')!;
  const name = form.querySelector('input')!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const cancel = find<HTMLButtonElement>('[data-cancel-edit]');
  name.maxLength = nameLength;
  let editOpener: HTMLElement | undefined;

  function setStatus(text?: (dict: typeof messages.en) => string, error = false) {
    statusText = text;
    statusError = error;
    paintStatus();
  }

  function paintStatus() {
    status.textContent = statusText?.(language()) ?? '';
    status.hidden = !status.textContent;
    status.dataset.error = String(statusError);
  }

  function refresh() {
    const current = chosen();
    closeButton.disabled = pending;
    save.disabled = !available();
    restore.disabled = !available();
    restore.hidden = previousScripts === undefined;
    apply.disabled = !available();
    undoEdit.hidden = !lastEdit;
    list.querySelectorAll('button').forEach((button) => { button.disabled = pending; });
    rename.disabled = remove.disabled = undoEdit.disabled = pending;
    submit.disabled = pending || (editing?.kind === 'restore' && !available());
    cancel.disabled = pending;
    if (dialog.open && !editing && current) {
      effect.textContent = available() ? language().effect(hooks.capture().scripts.length, current.snapshot.scripts.length) : language().working;
    }
  }

  function paintEditor() {
    if (!editing) return;
    const text = language();
    const needsName = editing.kind === 'save' || editing.kind === 'rename';
    form.hidden = false;
    toolbar.hidden = browser.hidden = true;
    formTitle.textContent = editing.kind === 'save' ? text.saveTitle : editing.kind === 'rename' ? text.renameTitle
      : editing.kind === 'delete' ? text.deleteTitle : text.restoreTitle;
    formNote.textContent = editing.kind === 'delete' ? text.confirmDelete(editing.template.name)
      : editing.kind === 'restore' ? text.confirmRestore(hooks.capture().scripts.length, previousScripts?.scripts.length ?? 0) : '';
    formLabel.textContent = text.name;
    formLabel.hidden = name.hidden = !needsName;
    submit.textContent = needsName ? text.save : editing.kind === 'delete' ? text.delete : text.restore;
    cancel.textContent = text.cancel;
    refresh();
  }

  function paintManager() {
    if (editing) { paintEditor(); return; }
    const text = language();
    const current = chosen();
    form.hidden = true;
    toolbar.hidden = browser.hidden = false;
    list.setAttribute('aria-label', text.templateList);
    list.replaceChildren(...templates.map((template) => {
      const row = element('li');
      const button = element('button', 'button subtle indicator-template-card');
      button.type = 'button';
      button.dataset.templateId = template.id;
      button.setAttribute('aria-pressed', String(selected === template.id));
      button.append(element('strong', '', template.name), element('small', '',
        text.summary(template.snapshot.scripts.length, template.snapshot.scripts.filter(({ visible }) => visible).length)));
      button.addEventListener('click', () => {
        selected = template.id;
        setStatus();
        paintManager();
        focusSelected();
      });
      row.append(button);
      return row;
    }));
    previewTitle.textContent = current?.name ?? '';
    previewTitle.hidden = !current;
    empty.textContent = !current ? (templates.length ? text.choose : text.empty) : text.noScripts;
    empty.hidden = Boolean(current?.snapshot.scripts.length);
    scriptList.replaceChildren(...(current?.snapshot.scripts.map((script) => {
      const item = element('li');
      item.append(element('span', '', script.name), element('small', '', `${text[script.placement]} · ${script.visible ? text.visible : text.hidden}`));
      return item;
    }) ?? []));
    effect.hidden = rename.hidden = remove.hidden = apply.hidden = !current;
    refresh();
  }

  function paintChrome() {
    const text = language();
    launcher.textContent = find('h2').textContent = text.manage;
    closeButton.setAttribute('aria-label', text.close);
    save.textContent = text.saveCurrent;
    restore.textContent = text.restore;
    undoEdit.textContent = text.undoEdit;
    rename.textContent = text.rename;
    remove.textContent = text.delete;
    apply.textContent = text.apply;
    if (dialog.open) {
      const focus = document.activeElement as HTMLElement | null;
      const focusedRow = focus?.dataset.templateId;
      paintManager();
      if (focusedRow) focusSelected();
    }
    paintStatus();
  }

  function focusSelected() {
    const selectedButton = [...list.querySelectorAll('button')].find((button) => button.dataset.templateId === selected);
    (selectedButton ?? save).focus();
  }

  function openEdit(edit: Edit, opener: HTMLElement) {
    editing = edit;
    editOpener = opener;
    name.value = edit.kind === 'rename' ? edit.template.name : '';
    setStatus();
    paintEditor();
    if (!name.hidden) { name.focus(); name.select(); }
    else cancel.focus();
  }

  function leaveEdit(restoreFocus = true) {
    editing = undefined;
    paintManager();
    if (restoreFocus && editOpener && !editOpener.hidden && !editOpener.matches(':disabled')) editOpener.focus();
    else focusSelected();
    editOpener = undefined;
  }

  function persistTemplates(next: Template[]) {
    if (!writeStored(templatesKey, next)) {
      setStatus((text) => text.storage, true);
      return false;
    }
    templates = next;
    return true;
  }

  async function applySnapshot(snapshot: IndicatorTemplateSnapshot, restoring = false) {
    if (!available()) return;
    const before = readSnapshot(hooks.capture());
    const target = readSnapshot(snapshot);
    if (!before || !target) { setStatus((text) => text.badSnapshot, true); return; }
    if (!restoring && JSON.stringify(before) === JSON.stringify(target)) {
      setStatus((text) => text.alreadyApplied);
      return;
    }
    pending = true;
    refresh();
    setStatus((text) => restoring ? text.restoring : text.applying);
    const oldRestore = previousScripts;
    const persistent = restoring || writeStored(restoreKey, before);
    let succeeded = false;
    try {
      if (await hooks.apply(target) === false) throw new Error('apply declined');
      previousScripts = restoring ? undefined : before;
      if (restoring) writeStored(restoreKey, undefined);
      setStatus((text) => restoring ? text.restored : persistent ? text.applied : `${text.applied} ${text.transientRestore}`);
      if (restoring) editing = undefined;
      succeeded = true;
    } catch {
      if (!restoring && persistent) writeStored(restoreKey, oldRestore);
      setStatus((text) => text.applyFailure, true);
    } finally {
      pending = false;
      paintManager();
      if (!editing) (succeeded ? restoring ? save : restore : apply).focus();
      else submit.focus();
    }
  }

  function open() {
    if (dialog.open || document.querySelector('dialog[open]')) return false;
    editing = undefined;
    setStatus();
    dialog.showModal();
    paintChrome();
    focusSelected();
    if (document.activeElement === dialog) closeButton.focus();
    return true;
  }

  launcher.addEventListener('click', open);
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (pending) event.preventDefault();
    else if (editing) { event.preventDefault(); setStatus(); leaveEdit(); }
  });
  dialog.addEventListener('close', () => { if (launcher.isConnected && !launcher.closest('[hidden], [inert]')) launcher.focus(); });
  save.addEventListener('click', () => { if (available()) openEdit({ kind: 'save' }, save); });
  restore.addEventListener('click', () => { if (previousScripts && available()) openEdit({ kind: 'restore' }, restore); });
  rename.addEventListener('click', () => { const template = chosen(); if (template) openEdit({ kind: 'rename', template }, rename); });
  remove.addEventListener('click', () => { const template = chosen(); if (template) openEdit({ kind: 'delete', template }, remove); });
  apply.addEventListener('click', () => { const template = chosen(); if (template) void applySnapshot(template.snapshot); });
  cancel.addEventListener('click', () => { setStatus(); leaveEdit(); });
  name.addEventListener('input', () => setStatus());
  undoEdit.addEventListener('click', () => {
    if (!lastEdit) return;
    const { previous, index } = lastEdit;
    const next = templates.filter(({ id }) => id !== previous.id);
    let name = previous.name;
    let suffix = 1;
    while (next.some((template) => projectName(template.name) === projectName(name))) {
      const ending = ` (${++suffix})`;
      name = previous.name.slice(0, nameLength - ending.length) + ending;
    }
    next.splice(index, 0, { ...previous, name });
    if (!persistTemplates(next)) return;
    selected = previous.id;
    lastEdit = undefined;
    setStatus((text) => text.undone);
    paintManager();
    focusSelected();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!editing || pending) return;
    if (editing.kind === 'restore') {
      if (previousScripts) void applySnapshot(previousScripts, true);
      return;
    }
    if (editing.kind === 'delete') {
      const { template } = editing;
      const index = templates.indexOf(template);
      if (!persistTemplates(templates.filter(({ id }) => id !== template.id))) return;
      lastEdit = { previous: template, index };
      selected = templates[Math.min(index, templates.length - 1)]?.id;
      setStatus((text) => text.deleted);
      leaveEdit(false);
      return;
    }
    const label = name.value.trim();
    if (!label || label.length > nameLength) { setStatus((text) => text.missingName, true); name.focus(); return; }
    const previous = editing.kind === 'rename' ? editing.template : undefined;
    if (templates.some((template) => template.id !== previous?.id && projectName(template.name) === projectName(label))) {
      setStatus((text) => text.duplicate, true); name.focus(); return;
    }
    if (previous) {
      const index = templates.indexOf(previous);
      if (!persistTemplates(templates.map((template) => template === previous ? { ...template, name: label } : template))) return;
      lastEdit = { previous, index };
      setStatus((text) => text.renamed);
    } else {
      if (!available()) { setStatus((text) => text.working, true); return; }
      const snapshot = readSnapshot(hooks.capture());
      if (!snapshot) { setStatus((text) => text.badSnapshot, true); return; }
      const template = { id: crypto.randomUUID(), name: label, snapshot };
      if (!persistTemplates([...templates, template])) return;
      selected = template.id;
      setStatus((text) => text.stored);
    }
    leaveEdit(false);
  });

  onLocaleChange(paintChrome);
  paintChrome();
  return { open, refresh };
}
