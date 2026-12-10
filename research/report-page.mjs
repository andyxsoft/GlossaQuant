import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const assetsFile = new URL('./report-assets.json', import.meta.url);
let assets;

function scriptJson(payload) {
  // HTML treats script contents as raw text even for application/json.
  return JSON.stringify(payload).replaceAll('<', '\\u003c');
}

const integrity = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

async function reportAssets() {
  if (assets) return assets;
  try {
    const { script, style, notice } = JSON.parse(await readFile(assetsFile, 'utf8'));
    if (typeof script !== 'string' || !script.length || /<\/script[\s/>]/i.test(script)
      || typeof style !== 'string' || !style.length || /<\/style[\s/>]/i.test(style)
      || typeof notice !== 'string' || !notice.length) throw new Error();
    assets = { script, style, notice, scriptHash: integrity(script), styleHash: integrity(style) };
    return assets;
  } catch {
    throw new Error('网页报告组件不可用，请重新构建 Quant Workbench。');
  }
}

async function ownedFolder(parent, child) {
  const directory = join(parent, child);
  try { await mkdir(directory, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!(await lstat(directory)).isDirectory()) throw new Error('本机报告目录无效。');
  return directory;
}

async function writePage(dataDir, locale, folders, payload, title) {
  const { script, style, notice, scriptHash, styleHash } = await reportAssets();
  const policy = `default-src 'none'; script-src ${scriptHash}; style-src ${styleHash}; img-src data:; base-uri 'none'; form-action 'none'`;
  const requiresJavaScript = locale === 'en' ? 'Enable JavaScript to view the interactive report.' : '请启用 JavaScript 查看交互报告。';
  const html = `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}"><title>${title}</title><style id="report-style">${style}</style></head>
<body><main id="report"></main><noscript>${requiresJavaScript}</noscript>
<template id="report-notices"><pre>${notice.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</pre></template>
<script id="report-data" type="application/json">${scriptJson(payload)}</script><script id="report-view">${script}</script></body></html>`;
  let directory = await ownedFolder(dataDir, 'research');
  for (const folder of folders) directory = await ownedFolder(directory, folder);
  const target = join(directory, `${locale}.html`);
  const stage = await mkdtemp(join(directory, '.pending-'));
  try {
    const temporary = join(stage, 'report.html');
    await writeFile(temporary, html, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, target);
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
  return target;
}

export function writeReportPage(dataDir, locale, runId, payload) {
  const title = locale === 'en' ? 'Quant Workbench Backtest' : 'Quant Workbench 回测报告';
  return writePage(dataDir, locale, ['reports', runId], payload, title);
}

export function writeComparisonPage(dataDir, locale, baselineId, candidateId, comparison) {
  const title = locale === 'en' ? 'Quant Workbench Backtest Comparison' : 'Quant Workbench 回测对照';
  return writePage(dataDir, locale, ['comparisons', baselineId, candidateId],
    { version: 1, kind: 'run-comparison', locale, comparison }, title);
}
