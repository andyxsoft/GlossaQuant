import { workspaceStorage } from './workspace-storage';
import { autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching } from '@codemirror/language';
import { closeSearchPanel, gotoLine, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder, tooltips } from '@codemirror/view';
import { onLocaleChange, translateLabel } from './i18n';
import { pineEditorLanguageSupport } from './pine-editor-language';
import './pine-editor.css';

const wrapKey = 'local-indicator-workbench.pine-word-wrap.v1';
const chinesePhrases = {
  Find: '查找', Replace: '替换', next: '下一处', previous: '上一处', all: '选中全部',
  'match case': '区分大小写', regexp: '正则表达式', 'by word': '整词',
  replace: '替换', 'replace all': '全部替换', close: '关闭',
  'Go to line': '跳到行', go: '跳转', Completions: '代码建议',
  'current match': '当前匹配', 'on line': '所在行',
  'replaced match on line $': '已替换第 $ 行的匹配项', 'replaced $ matches': '已替换 $ 处匹配项',
  'Control character': '控制字符',
};

const editorTheme = EditorView.theme({
  '&.cm-editor': { height: '100%', backgroundColor: 'var(--field)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace' },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0 9px' },
  '.cm-gutters': { backgroundColor: 'var(--surface-raised)', color: 'var(--muted)', borderRight: '1px solid var(--edge)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--accent-soft)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller .cm-selectionBackground': { backgroundColor: 'var(--accent-border)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '.cm-placeholder': { color: 'var(--muted)' },
  '.cm-panels, .cm-tooltip': { backgroundColor: 'var(--surface-raised)', color: 'var(--text)', borderColor: 'var(--control-border)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
  '.cm-button, .cm-textfield': {
    border: '1px solid var(--control-border)', background: 'var(--field)', color: 'var(--text)',
    borderRadius: '4px', padding: '2px 6px',
  },
  '.cm-button:hover': { background: 'var(--control-hover)' },
  '.cm-searchMatch, .cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: '1px solid var(--accent-border)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--accent-border)' },
});

const normalizeLines = (source: string) => source.replace(/\r\n?/g, '\n');

export function createPineEditor(host: HTMLElement, options: { onEdit(): void; onRun(): void;
  inputId?: string; labelId?: string; descriptionId?: string }) {
  const toolbar = document.createElement('div');
  toolbar.className = 'pine-editor-tools';
  toolbar.dataset.i18nIgnore = '';
  const viewport = document.createElement('div');
  viewport.className = 'pine-editor-viewport';
  viewport.dataset.i18nIgnore = '';
  const position = document.createElement('span');
  position.className = 'pine-editor-position';
  const wrapping = new Compartment();
  const access = new Compartment();
  const language = new Compartment();
  let wordWrap = false;
  let readOnly = false;
  let original = '';
  let originalText = '';

  try { wordWrap = workspaceStorage.getItem(wrapKey) === 'true'; } catch { /* Use the session default. */ }

  function button(action: string, run: () => void) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'button subtle';
    element.dataset.pineEditorAction = action;
    element.addEventListener('click', run);
    toolbar.append(element);
    return element;
  }

  const find = button('search', () => openSearchPanel(view));
  const line = button('line', () => gotoLine(view));
  const wrap = button('wrap', () => {
    wordWrap = !wordWrap;
    view.dispatch({ effects: wrapping.reconfigure(wrapExtension()) });
    wrap.setAttribute('aria-pressed', String(wordWrap));
    try { workspaceStorage.setItem(wrapKey, String(wordWrap)); } catch { /* Keep the session preference. */ }
  });
  find.setAttribute('aria-keyshortcuts', 'Control+F Meta+F');
  line.setAttribute('aria-keyshortcuts', 'Control+Alt+G Meta+Alt+G');
  toolbar.append(position);
  host.append(toolbar, viewport);

  function wrapExtension() { return wordWrap ? EditorView.lineWrapping : []; }
  function accessExtension() { return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]; }
  function localeExtension() {
    const phrases = Object.fromEntries(Object.entries(chinesePhrases).map(([english, chinese]) =>
      [english, translateLabel([chinese, english])]));
    return [EditorState.phrases.of(phrases),
      placeholder(translateLabel(['在这里粘贴 Pine Script v5/v6 源码', 'Paste Pine Script v5 or v6 source']))];
  }

  function updatePosition(state: EditorState) {
    const current = state.selection.main.head;
    const row = state.doc.lineAt(current);
    const column = current - row.from + 1;
    position.textContent = translateLabel(['第 {line} 行，第 {column} 列', 'Ln {line}, Col {column}'], undefined, { line: row.number, column });
  }

  const extensions = [
    editorTheme, pineEditorLanguageSupport, lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(),
    history(), drawSelection(), bracketMatching(), search({ top: true, literal: true }), autocompletion(),
    tooltips({ parent: document.body }),
    EditorView.contentAttributes.of({ id: options.inputId ?? 'source', 'aria-labelledby': options.labelId ?? 'pine-source-label',
      'aria-describedby': options.descriptionId ?? 'script-status', spellcheck: 'false', autocapitalize: 'off', tabindex: '0' }),
    EditorView.updateListener.of(({ state, docChanged, selectionSet }) => {
      if (docChanged || selectionSet) updatePosition(state);
      if (docChanged) options.onEdit();
    }),
    Prec.high(keymap.of(['Ctrl-Enter', 'Meta-Enter'].map((key) => ({
      key,
      run(editor) {
        if (!editor.state.readOnly && !editor.composing && editor.hasFocus) options.onRun();
        return true;
      },
    })))),
    keymap.of([...searchKeymap, ...historyKeymap, indentWithTab, ...defaultKeymap]),
  ];

  function state(doc: string) {
    return EditorState.create({ doc, extensions: [...extensions, wrapping.of(wrapExtension()), access.of(accessExtension()), language.of(localeExtension())] });
  }

  const view = new EditorView({ state: state(''), parent: viewport });

  function localize() {
    find.textContent = translateLabel(['查找替换', 'Find and replace']);
    line.textContent = translateLabel(['跳到行', 'Go to line']);
    wrap.textContent = translateLabel(['自动换行', 'Word wrap']);
    wrap.setAttribute('aria-pressed', String(wordWrap));
    updatePosition(view.state);
  }

  localize();
  onLocaleChange(() => {
    closeSearchPanel(view);
    view.dispatch({ effects: language.reconfigure(localeExtension()) });
    localize();
  });

  return {
    read(preferredSource?: string) {
      const text = view.state.doc.toString();
      if (preferredSource !== undefined && normalizeLines(preferredSource) === text) return preferredSource;
      return text === originalText ? original : text;
    },
    load(source: string, keepHistory = false) {
      original = source;
      originalText = normalizeLines(source);
      if (keepHistory && view.state.doc.toString() === originalText) return;
      view.setState(state(originalText));
      view.scrollDOM.scrollTop = view.scrollDOM.scrollLeft = 0;
      updatePosition(view.state);
    },
    setReadOnly(value: boolean) {
      if (readOnly === value) return;
      readOnly = value;
      if (value) closeSearchPanel(view);
      view.dispatch({ effects: access.reconfigure(accessExtension()) });
    },
    focus: () => view.focus(),
  };
}
