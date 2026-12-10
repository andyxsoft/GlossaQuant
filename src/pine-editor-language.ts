import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { insertNewline } from '@codemirror/commands';
import { ensureSyntaxTree, HighlightStyle, indentService, indentUnit, StreamLanguage, syntaxHighlighting, type StringStream } from '@codemirror/language';
import { Prec, type EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';

const keywords = new Set(['if', 'else', 'switch', 'for', 'while', 'to', 'by', 'in', 'break', 'continue', 'var', 'varip',
  'const', 'input', 'simple', 'series', 'import', 'as', 'export', 'method', 'type', 'enum']);
const blockHeaders = new Set(['if', 'else', 'switch', 'for', 'while', 'type', 'enum']);
const types = new Set(['int', 'float', 'bool', 'string', 'color', 'array', 'matrix', 'map', 'line', 'linefill',
  'label', 'box', 'table', 'polyline', 'chart.point']);
const functions = new Set(['indicator', 'strategy', 'library', 'plot', 'plotshape', 'plotchar', 'plotarrow', 'plotbar', 'plotcandle',
  'hline', 'fill', 'bgcolor', 'barcolor', 'alert', 'alertcondition', 'input', 'na', 'nz', 'fixnan', 'time', 'time_close', 'timestamp']);
const variables = new Set(['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'hlcc4', 'ohlc4', 'bar_index', 'last_bar_index',
  'last_bar_time', 'time', 'time_close', 'timenow', 'dayofmonth', 'dayofweek', 'weekofyear', 'month', 'year']);
const literals = new Set(['true', 'false', 'na']);
const members: Record<string, readonly string[]> = {
  ta: ['sma', 'ema', 'wma', 'vwma', 'rma', 'roc', 'rsi', 'macd', 'atr', 'stdev', 'variance', 'highest', 'lowest',
    'highestbars', 'lowestbars', 'crossover', 'crossunder', 'cross', 'change', 'barssince', 'valuewhen', 'pivothigh', 'pivotlow',
    'supertrend', 'bb', 'stoch', 'vwap', 'cum', 'rising', 'falling', 'linreg', 'dmi', 'tr'],
  math: ['abs', 'avg', 'ceil', 'floor', 'log', 'log10', 'max', 'min', 'pow', 'round', 'round_to_mintick', 'sign', 'sqrt', 'sum'],
  input: ['int', 'float', 'bool', 'string', 'text_area', 'source', 'color', 'time', 'timeframe', 'symbol', 'session', 'price', 'enum'],
  request: ['security', 'security_lower_tf', 'financial', 'earnings', 'dividends', 'splits', 'currency_rate'],
  strategy: ['entry', 'exit', 'order', 'close', 'close_all', 'cancel', 'cancel_all', 'long', 'short', 'equity', 'netprofit',
    'position_size', 'position_avg_price', 'opentrades', 'closedtrades', 'fixed', 'cash', 'percent_of_equity'],
  barstate: ['isfirst', 'islast', 'ishistory', 'isrealtime', 'isnew', 'isconfirmed', 'islastconfirmedhistory'],
  barmerge: ['gaps_off', 'gaps_on', 'lookahead_off', 'lookahead_on'],
  syminfo: ['ticker', 'tickerid', 'prefix', 'root', 'description', 'type', 'timezone', 'currency', 'mintick', 'pointvalue'],
  timeframe: ['period', 'multiplier', 'in_seconds', 'from_seconds', 'change', 'isintraday', 'isdaily', 'isweekly', 'ismonthly'],
  color: ['new', 'rgb', 'from_gradient', 'red', 'green', 'blue', 'orange', 'yellow', 'white', 'black', 'gray', 'teal', 'purple'],
  plot: ['style_line', 'style_linebr', 'style_stepline', 'style_area', 'style_histogram', 'style_columns', 'style_circles', 'style_cross'],
  display: ['all', 'none', 'pane', 'data_window', 'price_scale', 'status_line'],
  str: ['tostring', 'tonumber', 'format', 'format_time', 'length', 'contains', 'substring', 'replace_all', 'split'],
  array: ['new', 'from', 'get', 'set', 'size', 'push', 'pop', 'unshift', 'shift', 'clear', 'sum', 'avg', 'sort'],
  line: ['new', 'delete', 'set_xy1', 'set_xy2', 'set_color', 'get_price', 'style_solid', 'style_dashed', 'style_dotted'],
  label: ['new', 'delete', 'set_xy', 'set_text', 'set_color', 'style_label_up', 'style_label_down'],
  box: ['new', 'delete', 'set_top', 'set_bottom', 'set_left', 'set_right', 'set_bgcolor'],
  table: ['new', 'cell', 'delete', 'clear', 'merge_cells'],
  ticker: ['new', 'standard', 'heikinashi', 'modify'],
  log: ['info', 'warning', 'error'],
};

type Quote = '"' | "'" | '"""' | "'''";
interface PineEditorState {
  quote?: Quote;
  brackets: { closing: string; indent: number }[];
  indent: number;
  headerIndent?: number;
  last: string;
}

function stringToken(stream: StringStream, state: PineEditorState, delimiter: Quote) {
  while (!stream.eol()) {
    if (stream.match(delimiter)) {
      state.quote = undefined;
      return 'pineString';
    }
    if (stream.next() === '\\') stream.next();
  }
  state.quote = delimiter;
  return delimiter.length === 3 ? 'pineOpenMultiline' : 'pineOpenString';
}

function wordToken(stream: StringStream, word: string) {
  const calls = Boolean(stream.match(/^\s*\(/, false));
  if (calls && (functions.has(word) || word.includes('.'))) return 'pineFunction';
  if (literals.has(word)) return 'pineLiteral';
  if (word === 'and' || word === 'or' || word === 'not') return 'operator';
  if (types.has(word)) return 'typeName';
  if (keywords.has(word)) return 'keyword';
  if (calls) return 'pineFunction';
  const [namespace, member] = word.split('.');
  if (variables.has(word) || (member && Object.hasOwn(members, namespace) && members[namespace].includes(member))) return 'pineBuiltin';
  return 'variableName';
}

const nameCompletions = new Map<string, Completion>();
for (const [names, type] of [[keywords, 'keyword'], [types, 'type'], [literals, 'constant'],
  [variables, 'variable'], [functions, 'function']] as const) for (const label of names) {
  nameCompletions.set(label, { label, type });
}
for (const label of Object.keys(members)) {
  if (!nameCompletions.has(label)) nameCompletions.set(label, { label, type: 'namespace', apply: `${label}.` });
}
const globalCompletions = [...nameCompletions.values()];

function inLiteralString(state: EditorState, position: number, tree = ensureSyntaxTree(state, position, 25)) {
  if (!tree) return false;
  const token = tree.resolveInner(position, -1);
  if (token.name === 'pineOpenMultiline' || token.name === 'pineOpenString'
    || (token.name === 'pineString' && position > token.from && position < token.to)) return true;
  const current = state.doc.lineAt(position);
  if (current.text.slice(0, position - current.from).trim()) return false;
  let previousLine = current.number - 1;
  while (previousLine > 0 && !state.doc.line(previousLine).text.trim()) previousLine--;
  if (!previousLine) return false;
  const previous = tree.resolveInner(state.doc.line(previousLine).to, -1);
  return previous.name === 'pineOpenMultiline' || (previous.name === 'pineOpenString'
    && previousLine === current.number - 1 && /^[ \t]/.test(current.text));
}

function pineCompletions(context: CompletionContext): CompletionResult | null {
  const tree = ensureSyntaxTree(context.state, context.pos, 25);
  if (!tree) return null;
  const token = tree.resolveInner(context.pos, -1).name;
  if (token === 'pineComment' || token === 'pineAnnotation' || inLiteralString(context.state, context.pos, tree)) return null;
  const word = context.matchBefore(/[A-Za-z_][A-Za-z0-9_.]*/);
  if (!word && !context.explicit) return null;
  const dot = word?.text.lastIndexOf('.') ?? -1;
  const validFor = /^[A-Za-z_][A-Za-z0-9_]*$|^$/;
  if (word && dot >= 0) {
    const namespace = word.text.slice(0, dot);
    if (!Object.hasOwn(members, namespace)) return null;
    return { from: word.from + dot + 1, options: members[namespace].map((label) => ({ label, detail: namespace })), validFor };
  }
  return { from: word?.from ?? context.pos, options: globalCompletions, validFor };
}

const language = StreamLanguage.define<PineEditorState>({
  name: 'Pine Script',
  languageData: { commentTokens: { line: '//' }, autocomplete: pineCompletions },
  tokenTable: {
    pineString: tags.string, pineOpenString: tags.string, pineOpenMultiline: tags.string,
    pineComment: tags.lineComment, pineAnnotation: tags.meta,
    pineLiteral: tags.atom, pineFunction: tags.function(tags.variableName), pineBuiltin: tags.standard(tags.variableName),
  },
  mergeTokens: false,
  startState: () => ({ brackets: [], indent: 0, last: '' }),
  copyState: (state) => ({ ...state, brackets: [...state.brackets] }),
  blankLine(state) {
    if (state.quote?.length === 1) state.quote = undefined;
  },
  token(stream, state) {
    if (stream.sol()) {
      state.indent = stream.indentation();
      if (state.quote?.length === 1 && state.indent === 0) state.quote = undefined;
      if (!state.brackets.length && !state.quote) {
        state.headerIndent = undefined;
        state.last = '';
      }
    }
    if (state.quote) return stringToken(stream, state, state.quote);
    if (stream.eatSpace()) return null;
    if (stream.match('//', false)) {
      const annotation = Boolean(stream.match(/^\/\/(?:@\w+|#(?:end)?region\b)/, false));
      stream.skipToEnd();
      return annotation ? 'pineAnnotation' : 'pineComment';
    }
    const quote = stream.match(/^(?:"""|'''|"|')/);
    if (Array.isArray(quote)) {
      state.last = 'string';
      return stringToken(stream, state, quote[0] as Quote);
    }
    const word = stream.match(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/);
    if (Array.isArray(word)) {
      const [name] = word;
      if (blockHeaders.has(name) && (!state.last || state.last === '=' || state.last === ':=')) state.headerIndent = state.indent;
      state.last = name;
      return wordToken(stream, name);
    }
    if (stream.match(/^#[\da-fA-F]{6}(?:[\da-fA-F]{2})?(?![\da-fA-F])/)) {
      state.last = 'color';
      return 'pineLiteral';
    }
    if (stream.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/)) {
      state.last = 'number';
      return 'number';
    }
    const op = stream.match(/^(?:=>|:=|==|!=|[<>]=|[+*/%-]=|[?=+*/%<>-])/);
    if (Array.isArray(op)) {
      state.last = op[0];
      return 'operator';
    }
    const mark = stream.next()!;
    state.last = mark;
    if (mark === '(' || mark === '[') state.brackets.push({ closing: mark === '(' ? ')' : ']', indent: state.indent });
    else if (mark === state.brackets.at(-1)?.closing) state.brackets.pop();
    if (mark === '(' || mark === ')') return 'paren';
    if (mark === '[' || mark === ']') return 'squareBracket';
    return null;
  },
  indent(state, textAfter, context) {
    if (state.quote) return null;
    const bracket = state.brackets.at(-1);
    if (bracket) {
      return textAfter.trimStart().startsWith(bracket.closing) ? bracket.indent : Math.max(state.indent, bracket.indent + context.unit);
    }
    if (state.headerIndent !== undefined) return state.headerIndent + context.unit;
    return state.last === '=>' ? state.indent + context.unit : state.indent;
  },
});

const pineHighlight = HighlightStyle.define([
  { tag: tags.lineComment, color: 'var(--muted)' },
  { tag: [tags.meta, tags.keyword, tags.typeName], color: 'var(--accent)', fontWeight: '600' },
  { tag: tags.string, color: 'var(--positive)' },
  { tag: [tags.number, tags.atom], color: 'var(--pine-editor-number, var(--danger))' },
  { tag: tags.function(tags.variableName), color: 'var(--pine-editor-function, var(--accent))' },
  { tag: tags.standard(tags.variableName), color: 'var(--positive)' },
]);

const preserveLiteralIndent = indentService.of((context, position) => inLiteralString(context.state, position)
  ? (context.simulatedBreak === null ? context.lineIndent(position) : 0) : undefined);
const literalNewline = Prec.high(keymap.of(['Enter', 'Shift-Enter'].map((key) => ({
  key,
  // CodeMirror's indented newline removes spaces after the cursor.
  run: (view) => !view.state.readOnly && !view.composing
    && view.state.selection.ranges.some(({ from }) => inLiteralString(view.state, from)) && insertNewline(view),
}))));

export const pineEditorLanguageSupport = [language, syntaxHighlighting(pineHighlight), indentUnit.of('    '), preserveLiteralIndent, literalNewline];
