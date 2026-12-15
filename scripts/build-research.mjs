import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rolldown } from 'rolldown';

const directory = 'src-tauri/target/research-runtime';
await mkdir(directory, { recursive: true });
for (const [input, name] of [
  ['research/entry.mjs', 'service'],
  ['research/pine-runner.ts', 'pine-runner'],
]) {
  const bundle = await rolldown({ input, platform: 'node', external: /^node:/ });
  try {
    await bundle.write({ file: join(directory, `${name}.mjs`), format: 'es', codeSplitting: false });
  } finally {
    await bundle.close();
  }
}
for (const adapter of ['openpine-runner.mjs', 'ml4t-runner.py']) {
  await copyFile(join('research', adapter), join(directory, adapter));
}

const report = await rolldown({ input: 'research/report-view.ts', platform: 'browser' });
try {
  const { output } = await report.generate({ format: 'iife', codeSplitting: false, minify: true });
  if (output.length !== 1 || output[0].type !== 'chunk') throw new Error('网页报告须打包为单个脚本。');
  const [reportStyle, comparisonStyle, tradeStyle, periodsStyle, auditStyle, notice, license] = await Promise.all([
    readFile('research/report-view.css', 'utf8'), readFile('src/run-comparison-view.css', 'utf8'),
    readFile('src/backtest-trade-table.css', 'utf8'), readFile('src/backtest-periods-view.css', 'utf8'),
    readFile('src/backtest-audit-view.css', 'utf8'),
    readFile('research/report-notice.txt', 'utf8'),
    readFile('node_modules/lightweight-charts/LICENSE', 'utf8'),
  ]);
  const style = `${reportStyle}\n${comparisonStyle}\n${tradeStyle}\n${periodsStyle}\n${auditStyle}`;
  await writeFile(join(directory, 'report-assets.json'), JSON.stringify({ script: output[0].code, style, notice: `${notice}\n${license}` }));
} finally {
  await report.close();
}
