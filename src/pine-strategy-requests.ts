type Token = { kind: 'word' | 'number' | 'string' | 'symbol'; value: string };

const parameters = ['symbol', 'timeframe', 'expression', 'gaps', 'lookahead'] as const;
type Parameter = typeof parameters[number];

export const pineRequestPriceSources = ['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'] as const;
const priceSources = new Set<string>(pineRequestPriceSources);
const bindingOperators = new Set(['=', ':=', '+=', '-=', '*=', '/=', '%=', 'in']);
const delimiters = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const closingDelimiters = new Set(delimiters.values());

function readString(source: string, start: number): { token: Token; end: number } {
  const quote = source[start];
  const triple = quote.repeat(3);
  const delimiter = source.startsWith(triple, start) ? triple : quote;
  const contents = start + delimiter.length;
  for (let index = contents; index < source.length; index++) {
    if (source[index] === '\\') index++;
    else if (source.startsWith(delimiter, index)) {
      return { token: { kind: 'string', value: source.slice(contents, index) }, end: index + delimiter.length };
    }
  }
  throw new Error('跨周期策略校验发现未闭合的 Pine 字符串');
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const nextToken = /[ \t\r\n]+|\/\/[^\n]*|[A-Za-z_][A-Za-z_0-9]*|\d+|:=|=>|==|!=|<=|>=|[-+*/%]=|[^]/y;
  let index = 0;
  while (index < source.length) {
    if (source[index] === '"' || source[index] === "'") {
      const { token, end } = readString(source, index);
      tokens.push(token);
      index = end;
      continue;
    }
    nextToken.lastIndex = index;
    const value = nextToken.exec(source)![0];
    index = nextToken.lastIndex;
    if (/^[ \t\r\n]/.test(value) || value.startsWith('//')) continue;
    const kind = /^[A-Za-z_]/.test(value) ? 'word' : /^\d/.test(value) ? 'number' : 'symbol';
    tokens.push({ kind, value });
  }
  return tokens;
}

function tokenIs(token: Token | undefined, value: string) {
  return token?.kind !== 'string' && token?.value === value;
}

export function pineRequestMethods(source: string) {
  if (!/\brequest\b/.test(source)) return [];
  const tokens = tokenize(source);
  return tokens.flatMap((token, index) => token.kind === 'word' && token.value === 'request'
    ? [tokenIs(tokens[index + 1], '.') && tokens[index + 2]?.kind === 'word' ? tokens[index + 2].value : ''] : []);
}

function delimiterPairs(tokens: readonly Token[]) {
  const pairs = new Map<number, number>();
  const stack: { index: number; close: string }[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.kind !== 'symbol') continue;
    const close = delimiters.get(token.value);
    if (close) stack.push({ index, close });
    else if (closingDelimiters.has(token.value)) {
      const open = stack.pop();
      if (open?.close !== token.value) throw new Error('跨周期策略校验发现未配对的 Pine 括号');
      pairs.set(open.index, index);
    }
  }
  if (stack.length) throw new Error('跨周期策略校验发现未配对的 Pine 括号');
  return pairs;
}

function readArguments(tokens: readonly Token[], pairs: ReadonlyMap<number, number>, open: number) {
  const args: Token[][] = [];
  const end = pairs.get(open)!;
  let start = open + 1;
  for (let index = start; index < end; index++) {
    if (tokenIs(tokens[index], ',')) {
      args.push(tokens.slice(start, index));
      start = index + 1;
    } else index = pairs.get(index) ?? index;
  }
  args.push(tokens.slice(start, end));
  return args;
}

// PineTS 0.13.1 static props default to 100 even for v5. Distinguish
// omitted margins from explicit literals and non-literal expressions.
export function declaredStrategyMargins(source: string) {
  const tokens = tokenize(source);
  const start = tokens.findIndex((token, i) => tokenIs(token, 'strategy') && tokenIs(tokens[i + 1], '('));
  const args = readArguments(tokens, delimiterPairs(tokens), start + 1);
  const supplied = new Set<string>();
  for (const [index, arg] of args.entries()) {
    if (arg[0]?.kind === 'word' && tokenIs(arg[1], '=')) supplied.add(arg[0].value);
    // Positional strategy() arguments after close_entries_rule.
    else if (index === 20 || index === 21) supplied.add(index === 20 ? 'margin_long' : 'margin_short');
  }
  return supplied;
}

function bindArguments(args: readonly Token[][]) {
  const bound = new Map<Parameter, readonly Token[]>();
  let named = false;
  for (const [index, arg] of args.entries()) {
    const hasName = arg[0]?.kind === 'word' && tokenIs(arg[1], '=');
    const name = hasName ? arg[0].value : parameters[index];
    if ((!hasName && named) || !parameters.includes(name as Parameter)) {
      throw new Error('跨周期策略只接受 symbol、timeframe、expression、gaps 和 lookahead 参数');
    }
    const key = name as Parameter;
    const value = hasName ? arg.slice(2) : arg;
    if (bound.has(key) || !value.length) throw new Error('跨周期策略请求的参数重复或缺少值');
    bound.set(key, value);
    named ||= hasName;
  }
  return bound;
}

function isQualifiedName(tokens: readonly Token[], namespace: string, name: string) {
  return tokens.length === 3 && tokenIs(tokens[0], namespace) && tokenIs(tokens[1], '.') && tokenIs(tokens[2], name);
}

function isInteger(value: string | undefined, minimum: number) {
  if (value === undefined || !/^\d+$/.test(value)) return false;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum;
}

function validateArguments(args: readonly Token[][]) {
  const bound = bindArguments(args);
  const symbol = bound.get('symbol') ?? [];
  if (!(symbol.length === 1 && symbol[0].kind === 'string' && symbol[0].value === '')
    && !isQualifiedName(symbol, 'syminfo', 'tickerid')) {
    throw new Error('跨周期策略请求的标的须为 syminfo.tickerid 或空字符串');
  }
  const timeframe = bound.get('timeframe') ?? [];
  if (timeframe.length !== 1 || timeframe[0].kind !== 'string' || !isInteger(timeframe[0].value, 1)) {
    throw new Error('跨周期策略请求的周期须为正整数分钟字符串，例如 "15"');
  }
  const expression = bound.get('expression') ?? [];
  const source = expression[0];
  const history = expression.length === 4 && tokenIs(expression[1], '[')
    && expression[2].kind === 'number' && isInteger(expression[2].value, 0) && tokenIs(expression[3], ']');
  if (source?.kind !== 'word' || !priceSources.has(source.value) || (expression.length !== 1 && !history)) {
    throw new Error('跨周期策略请求只支持内置 OHLCV 价格序列和字面量历史下标，例如 close 或 close[1]');
  }
  const gaps = bound.get('gaps');
  if (gaps && !isQualifiedName(gaps, 'barmerge', 'gaps_off')) throw new Error('跨周期策略请求须使用 barmerge.gaps_off');
  const lookahead = bound.get('lookahead');
  if (lookahead && !isQualifiedName(lookahead, 'barmerge', 'lookahead_off')) {
    if (!isQualifiedName(lookahead, 'barmerge', 'lookahead_on')) {
      throw new Error('跨周期策略请求须使用 barmerge.lookahead_off 或受支持的 barmerge.lookahead_on');
    }
    if (!history || !isInteger(expression[2].value, 1)) {
      throw new Error('barmerge.lookahead_on 需要内置价量序列和正整数历史偏移，例如 close[1]');
    }
  }
  return source.value;
}

function rejectShadow(name: string): never {
  throw new Error(`跨周期策略不能将内置名称 ${name} 用作变量或参数`);
}

function checkBindings(tokens: readonly Token[], pairs: ReadonlyMap<number, number>, selectedNames: ReadonlySet<string>) {
  for (const [index, token] of tokens.entries()) {
    const next = tokens[index + 1];
    if (token.kind === 'word' && selectedNames.has(token.value) && !tokenIs(tokens[index - 1], '.')
      && next && next.kind !== 'string' && bindingOperators.has(next.value)) rejectShadow(token.value);
    const close = pairs.get(index);
    if (close === undefined) continue;
    const following = tokens[close + 1];
    if (tokenIs(token, '[') && following && following.kind !== 'string' && bindingOperators.has(following.value)) {
      const name = tokens.slice(index + 1, close).find((part) => part.kind === 'word' && selectedNames.has(part.value));
      if (name) rejectShadow(name.value);
    }
    if (tokenIs(token, '(') && tokens[index - 1]?.kind === 'word' && tokenIs(following, '=>')) {
      for (const arg of readArguments(tokens, pairs, index)) {
        const assignment = arg.findIndex((part) => tokenIs(part, '='));
        const name = assignment < 0 ? arg.at(-1) : arg[assignment - 1];
        if (name?.kind === 'word' && selectedNames.has(name.value)) rejectShadow(name.value);
      }
    }
  }
}

/** Accept only static requests whose secondary expression reads a built-in numeric price series. */
export function validateStrategyMarketRequests(source: string): void {
  const tokens = tokenize(source);
  const pairs = delimiterPairs(tokens);
  const names = new Set(['syminfo', 'barmerge']);
  let count = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.kind !== 'word' || token.value !== 'request') continue;
    const open = index + 3;
    if (tokenIs(tokens[index - 1], '.') || !tokenIs(tokens[index + 1], '.')
      || !tokenIs(tokens[index + 2], 'security') || !tokenIs(tokens[open], '(')) {
      throw new Error('跨周期策略只支持直接调用 request.security()');
    }
    names.add(validateArguments(readArguments(tokens, pairs, open)));
    count++;
  }
  if (!count) throw new Error('跨周期策略没有可验证的 request.security() 调用');
  checkBindings(tokens, pairs, names);
}
