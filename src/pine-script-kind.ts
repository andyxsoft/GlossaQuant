export type ScriptKind = 'indicator' | 'strategy';

export function pineScriptKind(source: string): ScriptKind | undefined {
  const code = source.replace(/^\uFEFF/, '');
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|("""|''')[\s\S]*?(?:\1|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$)|'(?:[^'\\]|\\[\s\S])*(?:'|$)|\b(?:indicator|study|strategy)\b|[()[\]{}]/g;
  let depth = 0;
  for (const token of code.matchAll(tokens)) {
    const [value] = token;
    if (value === '(' || value === '[' || value === '{') depth++;
    else if (value === ')' || value === ']' || value === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (value === 'indicator' || value === 'study' || value === 'strategy')) {
      const at = token.index;
      const lineStart = Math.max(code.lastIndexOf('\n', at - 1), code.lastIndexOf('\r', at - 1)) + 1;
      if (at === lineStart && /^\s*\(/.test(code.slice(at + value.length))) return value === 'strategy' ? 'strategy' : 'indicator';
    }
  }
}
