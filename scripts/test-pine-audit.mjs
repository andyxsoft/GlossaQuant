import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { newStrategySource } from '../src/pine.ts';
import { closingDrawdowns } from '../src/backtest-performance.ts';

const runtime = resolve('src-tauri/target/research-runtime');
function execute(script, args, request) {
  const result = JSON.parse(execFileSync(join(runtime, 'node'), [join(runtime, script), ...args], {
    input: JSON.stringify(request), encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024,
  }));
  assert.ifError(result.error);
  return result.result;
}
const run = request => execute('pine-runner.mjs', [], request).strategy;
const near = (n, expected, tolerance = 0.0001) => assert.ok(Math.abs(n - expected) < tolerance, n + ' vs ' + expected);
const first = Date.UTC(2020, 0, 1) / 1000;
const second = Date.UTC(2020, 1, 1) / 1000;
const third = Date.UTC(2020, 2, 1) / 1000;
function sample(version = 6, margin, target = 99, shape = 'gap', price = 110) {
  const source = `//@version=${version}
strategy("Paper", initial_capital=100000, currency=currency.CNY, default_qty_type=strategy.percent_of_equity,
    default_qty_value=${target}, commission_type=strategy.commission.percent, commission_value=0.1,
    slippage=0, ${margin === undefined ? '' : 'margin_long='+margin+','} pyramiding=0, process_orders_on_close=false)
if bar_index == 0
    strategy.entry("L", strategy.long)
plot(close)`;
  const values = shape === 'gap' ? [[100,100,100,100], Array(4).fill(price), Array(4).fill(price)]
    : [[100,100,100,100],[100,150,100,150],[150,150,110,110]];
  const candles = values.map(([open, high, low, close], i) => ({ time: [first, second, third][i], open, high, low, close, volume: 100000 }));
  return { source, dataset: { name: 'TEST', source: 'csv', interval: 2592000, hasVolume: true, pineTimeframe: '1M', candles } };
}

for (const v of [5, 6]) for (const margin of [undefined, 100]) for (const [shape, target] of [['gap',99],['gap',80],['peak',80]]) {
  test(`Pine v${v}, margin ${margin ?? 'default'}, ${shape} ${target}%`, () => {
    const r = run(sample(v, margin, target, shape));
    assert.equal(r.pineVersion, v);
    assert.equal(r.marginLong, margin ?? (v === 5 ? 0 : 100));
    assert.equal(r.orders.length, 1);
    const [order] = r.orders;
    assert.equal(order.time, first);
    assert.equal(order.processedTime, second);
    assert.equal(order.sizingPrice, 100);
    near(order.requestedQty, 100000 * target / 100 / 100 / 1.001);
    if (shape === 'peak') {
      near(r.maxDrawdownPercent, 0.07992008);
      near(r.maxCloseDrawdownPercent, 22.853878);
      assert.equal(r.dailyCloseDrawdownPercent, null);
      assert.equal(r.intrabarDrawdown.peakTime, first);
      near(r.intrabarDrawdown.troughEquity, 99920.07992);
      assert.equal(r.intrabarDrawdown.recoveredAtClose, second);
      assert.equal(r.closeDrawdown.peakTime, second);
      assert.equal(r.closeDrawdown.troughTime, third);
      assert.equal(r.closeDrawdown.recoveredAtClose, undefined);
    } else if (target === 99 && r.marginLong) {
      assert.equal(order.status, 'cancelled');
      assert.equal(order.reason, 'insufficient_margin');
      assert.equal(order.reasonEvidence, 'reconstructed');
      assert.equal(order.availableEquity, 100000);
      assert.equal(order.checkPrice, 110);
      near(order.requiredMargin, 108791.20879);
      near(order.costWithFee, 108900);
      assert.equal(order.cashAfterFill, undefined);
      assert.equal(order.fillPrice, undefined);
      assert.equal(r.openTrades.length, 0);
      assert.equal(r.finalEquity, 100000);
      assert.match(r.warnings.join(), /保证金不足/);
    } else {
      assert.equal(order.status, 'filled');
      assert.equal(order.fillPrice, 110);
      near(order.cashAfterFill, target === 99 ? -8900 : 12000);
      if (target === 99) {
        near(order.borrowed, 8900);
        assert.match(r.warnings.join(), /未计融资利息/);
      } else assert.deepEqual(r.warnings, []);
    }
    assert.deepEqual(r.riskEvents, []);
  });
}

test('Inspection honors the v5 defaults for each omitted side only', () => {
  for (const [version, params, expected] of [[5,'',[0,0]], [6,'',[100,100]],
    [5,', margin_long=100',[100,0]], [5,', margin_short=25',[0,25]], [5,', margin_long=20+30',[undefined,0]]]) {
    const source = `//@version=${version}\nstrategy("margin_long=25"${params}) // margin_short=99\nplot(close)`;
    const { inspection } = JSON.parse(execFileSync(join(runtime,'node'),[join(runtime,'pine-runner.mjs')],
      { input:JSON.stringify({ source, inspect:true }), encoding:'utf8' }));
    assert.equal(inspection.pineVersion, version);
    assert.deepEqual([inspection.tradeProperties.margin_long,inspection.tradeProperties.margin_short], expected);
    if (expected[0] !== undefined) {
      const actual = run({ ...sample(), source });
      assert.deepEqual([actual.marginLong, actual.marginShort], expected);
    }
  }
});

test('No call, pending, cancellation, filter, warmup and explicit override', () => {
  const req = sample();
  const edit = source => run({ ...req, source });
  assert.deepEqual(edit(req.source.replace('== 0', '== 9')).orders, []);
  assert.equal(edit(req.source.replace('== 0', '== 2')).orders[0].status, 'pending');
  const manual = edit(req.source + '\nstrategy.cancel("L")');
  assert.equal(manual.orders[0].status, 'cancelled');
  assert.equal(manual.orders[0].reason, undefined);
  const limit = edit(req.source.replace('strategy.long)', 'strategy.long, limit=80)'));
  assert.equal(limit.orders[0].status, 'pending');
  const risk = edit(req.source.replace('if bar_index', 'strategy.risk.allow_entry_in(strategy.direction.short)\nif bar_index'));
  assert.equal(risk.orders[0].reason, undefined);
  const gate = { mode: 'inside', bars: req.dataset.candles.map(({ time }) => ({ time, inside: false })) };
  const filtered = run({ ...req, entryGate: gate });
  assert.equal(filtered.orders[0].status, 'filtered');
  assert.equal(filtered.eventSignals[0].allowed, false);
  assert.deepEqual(run({ ...req, warmupBars: 1 }).orders, []);
  const override = run({ ...req, tradeProperties: { margin_long: 0 } });
  near(override.orders[0].borrowed, 8900);
  const repeated = edit(req.source.replace('if bar_index == 0','if bar_index >= 0').replace('=99,','=80,'));
  assert.equal(repeated.orders[1].status, 'not_submitted');
  const order = edit(req.source.replace('strategy.entry', 'strategy.order'));
  assert.equal(order.orders[0].command, 'order');
  assert.equal(order.orders[0].reason, 'insufficient_margin');
});

test('Commission-induced liquidation, closing halt, recovery, daily availability and v6 editors', () => {
  const charged = run(sample(5,100,99,'gap',101.05));
  near(charged.orders[0].cashAfterFill, -39.5);
  assert.equal(charged.riskEvents[0].kind, 'margin_call');
  assert.equal(charged.orders[0].status, 'filled');
  const peak = sample(6,100,80,'peak');
  const stopped = run({ ...peak, tradeProperties: { max_drawdown_pct: 10 } });
  assert.deepEqual(stopped.riskEvents, [{ kind: 'max_drawdown', time: third }]);
  const daily = run({ ...peak, dataset: { ...peak.dataset, pineTimeframe: 'D', interval: 86400 } });
  near(daily.dailyCloseDrawdownPercent, 22.853878);
  const points = [105,90,105,110,60,110,120].map((value, time) => ({ time, value }));
  const dd = closingDrawdowns(points, 100).closeDrawdown;
  assert.deepEqual([dd.peakTime, dd.troughTime, dd.recoveredAtClose], [3,4,5]);
  for (const amount of [10000,1000000]) {
    const template = run({ ...peak, source: newStrategySource('Template', amount, amount === 10000) + '\nplot(close)' });
    assert.deepEqual([template.pineVersion,template.initialCapital,template.defaultQtyValue,template.marginLong,template.marginShort],
      [6, amount, 1, 100, 100]);
  }
});

test('Slippage, uncertain tick rounding, concurrent orders and post-halt calls', () => {
  const slipped = run({ ...sample(), tickSize: 0.05, tradeProperties: { slippage: 2 } });
  near(slipped.orders[0].sizingPrice, 100.1);
  near(slipped.orders[0].checkPrice, 110.1);
  assert.equal(slipped.orders[0].reason, 'insufficient_margin');
  const offGrid = sample(6,100,99,'gap',110.034);
  Object.assign(offGrid.dataset.candles[0],{open:100.034, high:100.034,low:100.034,close:100.034});
  const uncertain = run({ ...offGrid, tickSize:0.05 });
  assert.equal(uncertain.orders[0].status, 'cancelled');
  assert.equal(uncertain.orders[0].sizingPrice, undefined);
  assert.equal(uncertain.orders[0].reason, undefined);
  const multiple = sample();
  multiple.source = multiple.source.replace('plot(close)', '    strategy.order("S", strategy.short, qty=1)\nplot(close)');
  assert.equal(run(multiple).orders[0].reason, undefined);
  const peak = sample(6,100,80,'peak');
  peak.dataset.candles.push({...peak.dataset.candles[2],time:Date.UTC(2020,3,1)/1000});
  peak.source = peak.source.replace('== 0','>= 0');
  const halted = run({ ...peak, tradeProperties:{max_drawdown_pct:10} });
  assert.equal(halted.orders.at(-1).status,'halted');
  assert.equal(halted.orders.at(-1).reason,'drawdown_halt');
});

test('Long runs count omitted calls and warn about partial diagnostics', () => {
  const req = sample(6,100,80);
  req.source = req.source.replace('== 0','>= 0');
  req.dataset.interval = 86400;
  req.dataset.pineTimeframe = 'D';
  req.dataset.candles = Array.from({length:4099}, (_,i) => ({ ...req.dataset.candles[0],time:first+i*86400 }));
  const result = run(req);
  assert.equal(result.orderAudit.calls,4099);
  assert.equal(result.orderAudit.omitted,3);
  assert.equal(result.orders.length,4096);
  assert.match(result.warnings.join(), /截断/);
  assert.equal(result.openTrades.length,1);
});

test('Portable run, version comparison, archive pagination, legacy and offline reports', () => {
  const temp = mkdtempSync(join(tmpdir(), 'test-glossa-replay-'));
  const cli = (...args) => {
    const proc = spawnSync(process.execPath, ['scripts/pine-replay.mjs', ...args], { encoding: 'utf8', timeout: 45000 });
    if (proc.status !== 0) throw new Error(proc.stderr || proc.error?.message);
    return JSON.parse(proc.stdout);
  };
  try {
    const input = { ...sample(), provenance: { dataset_id: 'synthetic', period: '1M', calendar: 'monthly',
      price_basis: 'unknown', time_zone: 'UTC', adjustment: 'none',
      versions: [{ bar_index: 1, time: second, month: '2020-02', version: 'release1', available_at: 'unknown' }] } };
    input.source = input.source.replace('== 0', '>= 0');
    const file = join(temp, 'in.json'), a = join(temp, 'a.json'), b = join(temp, 'b.json');
    writeFileSync(file, JSON.stringify(input));
    const info = cli('pack', file, a);
    input.provenance.versions[0].version = 'release2';
    writeFileSync(file, JSON.stringify(input));
    cli('pack', file, b);
    const compared = cli('diff', a, b);
    assert.equal(compared.first_difference.month, '2020-02');
    assert.equal(compared.same_input, false);
    assert.equal(compared.same_result, true);
    assert.equal(compared.same_source, true);
    assert.equal(compared.same_runner, true);
    const moved = join(temp, 'moved');
    const duplicate = cli('replay', a, moved);
    const dir = join(temp, 'workspace');
    const { run_id, data_hash, snapshot_id } = cli('replay', a, dir);
    assert.equal(data_hash, info.data_hash);
    assert.notEqual(duplicate.run_id, run_id);
    assert.notEqual(duplicate.snapshot_id, snapshot_id);
    assert.equal(duplicate.data_hash, data_hash);
    assert.equal(duplicate.final_equity, info.final_equity);
    const other = execute('service.mjs', ['invoke', moved], {method:'get_report', args:{run_id:duplicate.run_id}});
    const invoke = (method, extra = {}) => execute('service.mjs', ['invoke', dir], {method, args: {run_id, ...extra}});
    const report = invoke('get_report', {limit:1,offset:1});
    assert.equal(report.orders.total, 3);
    assert.equal(other.trades.open[0].entryTime, third);
    assert.deepEqual(other.trades.open[0], invoke('get_report').trades.open[0]);
    assert.equal(report.orders.items[0].time, second);
    assert.equal(report.orders.items[0].status, 'filled');
    assert.equal(report.stats.orders, undefined);
    assert.equal(report.snapshot_id, snapshot_id);
    assert.equal(invoke('get_run_inputs').settings.marginLong, 100);
    assert.equal(invoke('get_run_performance').performance.max_daily_close_drawdown_percent, null);
    const page = readFileSync(invoke('create_report_page').path,'utf8');
    const archived = JSON.parse(page.match(/id="report-data" type="application\/json">(.+?)<\/script>/s)[1]);
    assert.equal(archived.strategy.orders[0].reason, 'insufficient_margin');
    assert.equal(archived.strategy.marginLong,100);
    const path = join(dir, 'research', 'runs', run_id, 'run.json');
    const summaryPath = join(dir, 'research', 'runs', run_id, 'summary.json');
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    delete summary.performance.close_drawdown;
    delete summary.performance.max_daily_close_drawdown_percent;
    delete summary.stats.pineVersion;
    delete summary.stats.orderAudit;
    writeFileSync(summaryPath, JSON.stringify(summary));
    const runFile = JSON.parse(readFileSync(path, 'utf8'));
    for (const field of ['orders','orderAudit','pineVersion','intrabarDrawdown','closeDrawdown']) delete runFile.result.strategy[field];
    writeFileSync(path, JSON.stringify(runFile));
    const legacy = invoke('get_report');
    assert.equal(legacy.orders,null);
    assert.equal(legacy.performance.max_daily_close_drawdown_percent, null);
    assert.equal(legacy.performance.max_close_drawdown_percent, report.performance.max_close_drawdown_percent);
    assert.ok(invoke('create_report_page').path);
    const corrupt = JSON.parse(readFileSync(a,'utf8'));
    corrupt.payload.input.dataset.candles[0].volume = 0;
    writeFileSync(file,JSON.stringify(corrupt));
    const bad = join(temp, 'rejected');
    assert.throws(() => cli('replay',file,bad), /指纹/);
    delete corrupt.payload.input.dataset.candles;
    writeFileSync(file,JSON.stringify(corrupt));
    assert.throws(() => cli('replay',file,bad), /缺少行情/);
    const wrongRunner = JSON.parse(readFileSync(a,'utf8'));
    wrongRunner.payload.runner_sha256 = '0'.repeat(64);
    wrongRunner.sha256 = createHash('sha256').update(JSON.stringify(wrongRunner.payload)).digest('hex');
    writeFileSync(file,JSON.stringify(wrongRunner));
    assert.throws(() => cli('replay',file,bad), /运行器指纹/);
    input.provenance.versions[0].bar_index = 0;
    writeFileSync(file,JSON.stringify(input));
    assert.throws(() => cli('pack',file,bad), /版本映射/);
    assert.equal(existsSync(bad),false);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
