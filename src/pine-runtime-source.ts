import { maxScriptSize } from './pine';
import { pineRequestMethods, validateStrategyMarketRequests } from './pine-strategy-requests';

export function readPineSource(input: string) {
  const source = input.trim();
  const declarationVersion = /^\/\/@version\s*=\s*([56])\s*$/m.exec(source);
  if (!declarationVersion) throw new Error('请提供带有 //@version=5 或 //@version=6 的 Pine 源码');
  if (source.length > maxScriptSize) throw new Error('脚本超过当前版本的长度上限');
  const syntax = source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*/g, '');
  const declaration = /^\s*(indicator|strategy)\s*\(/m.exec(syntax)?.[1];
  if (!declaration) throw new Error('请提供 indicator() 指标或 strategy() 策略脚本');
  return { source, syntax, declaration, pineVersion: Number(declarationVersion[1]) };
}

export function readPineMarketRequests({ source, syntax }: ReturnType<typeof readPineSource>) {
  if (/^\s*import\s+/m.test(syntax)) throw new Error('此脚本依赖外部 Pine 库，当前工作台无法加载');
  const requests = pineRequestMethods(source);
  if (requests.some((name) => name !== 'security')) throw new Error('本地行情仅开放 request.security() 跨周期接口');
  return requests;
}

export function pineSourceBlocker(input: string) {
  try {
    const script = readPineSource(input);
    const requests = readPineMarketRequests(script);
    if (script.declaration === 'strategy' && requests.length) validateStrategyMarketRequests(script.source);
  } catch (error) {
    if (error instanceof Error) return error.message;
    throw error;
  }
}
