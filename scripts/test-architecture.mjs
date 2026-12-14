// Analyze local runtime imports, excluding type-only dependencies and test drivers.
// Dynamic imports count for isolation, but are not eager initialization cycles.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFileSync(join(root, file), 'utf8');
const files = new Set([
  ...readdirSync(join(root, 'src'), { recursive: true }).filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map(f => 'src/' + f.split(sep).join('/')),
  ...readdirSync(join(root, 'research'), { recursive: true }).filter(f => /\.(ts|mjs)$/.test(f) && !/smoke|benchmark/.test(f))
    .map(f => 'research/' + f.split(sep).join('/')),
]);

const graph = new Map();
for (const file of files) {
  const input = read(file);
  const code = file.endsWith('.ts') ? ts.transpileModule(input, {
    fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
  }).outputText : input;
  const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const eager = new Set();
  const lazy = new Set();
  function inspect(node) {
    const dynamic = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword;
    const specifier = dynamic ? node.arguments[0] : node.moduleSpecifier;
    if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith('.')) {
      const path = posix.join(posix.dirname(file), specifier.text);
      if (!/\.(?:css|json|svg|pine\?raw)$/.test(path)) {
        const target = [path, path + '.ts', path + '.mjs', path + '/index.ts'].find(candidate => files.has(candidate));
        assert.ok(target, file + ' has an unclassified local import ' + path);
        (dynamic ? lazy : eager).add(target);
      }
    }
    if (file.startsWith('src/') && ts.isStringLiteral(node) && node.text === 'research_call') {
      assert.equal(file, 'src/research-client.ts', 'Route research operations through the typed workbench client');
    }
    ts.forEachChild(node, inspect);
  }
  inspect(ast);
  graph.set(file, { eager, lazy });
}

const visited = new Set();
const stack = new Set();
function visit(file) {
  assert.ok(!stack.has(file), 'Static import cycle: ' + [...stack, file].join(' -> '));
  if (visited.has(file)) return;
  stack.add(file);
  for (const dependency of graph.get(file).eager) visit(dependency);
  stack.delete(file);
  visited.add(file);
}
for (const file of files) visit(file);

function isolate(entry, forbidden) {
  const seen = new Set();
  function walk(file, path) {
    if (seen.has(file)) return;
    assert.ok(!forbidden.includes(file), 'Unexpected dependency: ' + [...path, file].join(' -> '));
    seen.add(file);
    const { eager, lazy } = graph.get(file);
    for (const child of [...eager, ...lazy]) walk(child, [...path, file]);
  }
  walk(entry, []);
}

const host = ['src/main.ts', 'src/workbench-host.ts', 'src/research-client.ts', 'src/pine-worker-client.ts'];
for (const entry of ['research/entry.mjs', 'research/pine-runner.ts', 'research/report-view.ts', 'src/pine.worker.ts']) {
  isolate(entry, host);
}
isolate('src/research-client.ts', ['src/market-feed.ts', 'src/main.ts']);
for (const file of ['research/draft-operations.mjs', 'research/experiment-operations.mjs', 'research/evaluation.mjs']) {
  isolate(file, ['research/service.mjs', 'research/entry.mjs']);
}

// Check the desktop API only. STDIO MCP deliberately has additional methods and aliases.
const client = read('src/research-client.ts').split('export type ResearchMethod =')[1].split(';')[0];
const native = read('src-tauri/src/research.rs').split('pub async fn research_call(')[1].split(') {')[0];
const operations = text => Array.from(text.matchAll(/['"]([a-z][a-z_0-9]+)['"]/g), m => m[1]).sort();
const methods = operations(client);
assert.ok(methods.length > 0);
assert.deepEqual(methods, operations(native), 'The workbench research client and Rust allowlist diverged');

console.log(graph.size, 'modules, no static cycles, runtime boundaries OK,', methods.length, 'desktop methods aligned.');
for (const file of ['src/main.ts', 'src/market-feed.ts', 'src/research-client.ts', 'research/service.mjs']) {
  const consumers = [...graph.values()].filter(node => node.eager.has(file)).length;
  console.log(file, read(file).trimEnd().split('\n').length, 'lines,', graph.get(file).eager.size, 'direct imports,', consumers, 'importers');
}
