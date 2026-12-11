import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const sources = [
  ['package.json', /(^  "version": ")([^"]+)/m],
  ['package-lock.json', /(^  "version": ")([^"]+)/m],
  ['package-lock.json', /(^    "": \{\r?\n      "name": "[^"]+",\r?\n      "version": ")([^"]+)/m],
  ['src-tauri/Cargo.toml', /(^\[package\]\r?\nname = "trading-workbench"\r?\nversion = ")([^"]+)/m],
  ['src-tauri/Cargo.lock', /(^\[\[package\]\]\r?\nname = "trading-workbench"\r?\nversion = ")([^"]+)/m],
  ['src-tauri/tauri.conf.json', /(^  "version": ")([^"]+)/m],
];
const files = new Map(sources.map(([name]) => [name, readFileSync(new URL(name, root), 'utf8')]));
const current = files.get('package.json').match(sources[0][1])?.[2];
const [action = 'check', input, ...extra] = process.argv.slice(2);
if (extra.length || !['check', 'set'].includes(action) || (action === 'set' && !stable.test(input ?? ''))) {
  throw new Error('Usage: workbench-version.mjs check [vMAJOR.MINOR.PATCH] | set MAJOR.MINOR.PATCH');
}
if (!stable.test(current ?? '')) throw new Error('package.json must declare a stable SemVer version.');
for (const [name, field] of sources) {
  const content = files.get(name);
  const actual = content.match(field)?.[2];
  if (!actual || (action === 'check' && actual !== current)) {
    throw new Error(`${name}: version ${actual ?? 'missing'} does not match ${current}`);
  }
  if (action === 'set') files.set(name, content.replace(field, (_, prefix) => prefix + input));
}
if (action === 'set') {
  for (const [name, content] of files) writeFileSync(fileURLToPath(new URL(name, root)), content);
} else if (input !== undefined) {
  const changelog = readFileSync(new URL('CHANGELOG.md', root), 'utf8');
  if (input !== `v${current}` || !changelog.split(/\r?\n/).some(line => line.startsWith(`## ${current} · `))) {
    throw new Error(`Expected tag v${current} and a corresponding changelog section.`);
  }
}
console.log(`GlossaQuant v${action === 'set' ? input : current}`);
