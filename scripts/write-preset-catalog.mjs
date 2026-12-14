// Rebuild only the illustrated tables in the user guide from the same data as the UI.
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

const file = 'docs/indicators/README.zh-CN.md';
const start = '<!-- preset-catalog:start -->';
const end = '<!-- preset-catalog:end -->';
const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false } });
try {
  const { examples } = await server.ssrLoadModule('/src/examples.ts');
  const { presetSummary, presetReference } = await server.ssrLoadModule('/src/preset-guide.ts');
  const groups = new Map();
  const builtins = examples.filter(p => !p.sourceUrl);
  for (const preset of [...builtins.filter(p => p.kind === 'indicator'), ...builtins.filter(p => p.kind === 'strategy'),
    ...examples.filter(p => p.sourceUrl)]) {
    const kind = preset.kind === 'indicator' ? '指标' : '策略';
    const group = preset.sourceUrl ? '社区' + kind : preset.category + kind;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(preset);
  }
  const links = [...groups.keys()].map(group => `[${group}](#${group})`);
  const lines = [start, '', links.join(' · ')];
  for (const [group, items] of groups) {
    lines.push('', '### ' + group, '', '| 模拟图 | 名称 | 怎么读 | TradingView |', '| --- | --- | --- | --- |');
    for (const item of items) {
      const png = `../../readme/indicator-images/catalog/${item.id}.png`;
      const image = `[<img src="${png}" width="144" alt="${item.name}示例">](${png})`;
      const url = presetReference(item);
      const reference = item.sourceUrl ? `[原发布页](${url}) · ${item.author}` : url ? `[相关说明](${url})` : '—';
      const needs = [item.minBars && item.minBars + ' 根', item.volume && '需成交量'].filter(Boolean).join(' · ');
      lines.push(`| ${image} | **${item.name}**${needs ? '<br>' + needs : ''} | ${presetSummary(item)} | ${reference} |`);
    }
  }
  lines.push('', end);
  const original = await readFile(file, 'utf8');
  const from = original.indexOf(start);
  const to = original.indexOf(end);
  if (from === -1 || to < from) throw Error('Missing catalog markers in ' + file);
  const result = original.slice(0, from) + lines.join('\n') + original.slice(to + end.length);
  if (process.argv.includes('--check')) {
    if (result !== original) throw Error('Outdated catalog. Run node scripts/write-preset-catalog.mjs');
  } else await writeFile(file, result);
  console.log(`${examples.length} presets in ${groups.size} groups`);
} finally {
  await server.close();
}
