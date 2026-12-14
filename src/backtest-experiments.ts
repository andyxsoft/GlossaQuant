import { getLocale, onLocaleChange, t, translateChrome } from './i18n';
import { invokeResearch } from './research-client';
import { projectAction } from './project-view';
import { createParameterField } from './parameters';
import type { PineInputValue } from './pine';
import type { StoredRun } from './research-workspace';

type Counts = Record<'queued' | 'running' | 'interrupted' | 'failed' | 'succeeded', number>;
interface CaseResult {
  performance: { strategy_return_percent: number | null; buy_hold_return_percent: number | null;
    max_close_drawdown_percent: number | null; commission_total: number };
  costs: { commission_type: string; commission_value: number; slippage: number; tick_size: number };
  closed_trade_count: number;
}
interface Experiment {
  experiment_id: string;
  name: string;
  snapshot_id: string;
  symbol?: string;
  period?: string;
  stopped: boolean;
  counts: Counts;
  items: { position: number; parameter_set: string; cost_case: string; status: keyof Counts;
    run_id: string; error?: string; result?: CaseResult }[];
}
type CatalogItem = Pick<Experiment, 'experiment_id' | 'name' | 'symbol' | 'period' | 'stopped'> & { cases: number; succeeded: number; failed: number };
const statusLabel: Record<keyof Counts, string> = {
  queued: '待运行', running: '运行中', interrupted: '可恢复', failed: '失败', succeeded: '已完成',
};

export function createBacktestExperiments(root: HTMLElement, openReport: (id: string) => Promise<void>) {
  const dialog = document.createElement('dialog');
  dialog.className = 'backtest-experiments';
  dialog.setAttribute('aria-labelledby', 'backtest-experiments-title');
  dialog.innerHTML = `
    <header><h2 id="backtest-experiments-title">参数与成本实验</h2><button type="button" class="button" data-exp="close">关闭</button></header>
    <section data-exp="catalog" hidden>
      <label>已保存实验<select data-exp="saved"></select></label>
      <div class="independent-backtest-actions">
        <button type="button" class="button" data-exp="prev">上一页</button>
        <button type="button" class="button" data-exp="next">下一页</button>
      </div>
    </section>
    <form data-exp="plan" hidden>
      <p class="meta" data-exp="baseline" data-i18n-ignore></p>
      <label>实验名称<input data-exp="name" maxlength="80" required></label>
      <div data-exp="variants"></div>
      <div class="independent-backtest-actions">
        <button type="button" class="button" data-exp="add-parameters">添加参数组</button>
        <button type="button" class="button" data-exp="add-costs">添加成本场景</button>
        <button class="button primary" type="submit">保存实验</button>
      </div>
    </form>
    <section data-exp="results" hidden>
      <h3 data-exp="name-display" data-i18n-ignore></h3>
      <p class="meta" data-exp="progress" data-i18n-ignore></p>
      <div class="independent-backtest-actions">
        <button type="button" class="button primary" data-exp="advance">计算下一项</button>
        <button type="button" class="button" data-exp="stop">暂停实验</button>
        <button type="button" class="button" data-exp="retry">重试失败项</button>
        <button type="button" class="button" data-exp="read">刷新进度</button>
      </div>
      <div class="backtest-experiment-table"><table>
        <thead><tr><th scope="col">参数组</th><th scope="col">成本场景</th><th scope="col">状态</th>
          <th scope="col">总收益率</th><th scope="col">买入持有收益率</th><th scope="col">收盘净值最大回撤</th>
          <th scope="col">模拟手续费合计</th><th scope="col">平仓笔数</th><th scope="col">报告</th></tr></thead>
        <tbody data-exp="cases" data-i18n-ignore></tbody>
      </table></div>
    </section>
    <p class="meta" role="status" data-exp="message" data-i18n-ignore></p>`;
  root.append(dialog);
  const find = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>(`[data-exp="${key}"]`)!;
  const button = (key: string) => find<HTMLButtonElement>(key);
  const form = find<HTMLFormElement>('plan');
  const saved = find<HTMLSelectElement>('saved');
  const name = find<HTMLInputElement>('name');
  const variants = find('variants');
  const close = button('close');
  const attach = document.createElement('span');
  button('read').after(attach);
  type Group = { kind: 'parameters' | 'costs'; title: HTMLInputElement; inputs?: ReturnType<typeof createParameterField>[]; row: HTMLFieldSetElement };
  let groups: Group[] = [];
  let record: StoredRun | undefined;
  let active: Experiment | undefined;
  let generatedDraft: { draft_id: string; revision: number } | undefined;
  let requestId = '';
  let offset = 0;
  let total = 0;
  let busy = false;
  let opener: HTMLElement | undefined;

  const number = (value: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 4 }).format(value);
  const percent = (value?: number | null) => value == null ? '—' : `${number(value)}%`;
  const message = (value = '') => { find('message').textContent = value; };

  function controls() {
    close.disabled = busy;
    saved.disabled = busy;
    button('prev').disabled = busy || offset === 0;
    button('next').disabled = busy || offset + 20 >= total;
    for (const input of form.elements) {
      if (input instanceof HTMLInputElement || input instanceof HTMLButtonElement || input instanceof HTMLSelectElement) input.disabled = busy;
    }
    button('add-parameters').disabled = busy || !record?.result.inputs.length || groups.filter(item => item.kind === 'parameters').length >= 11;
    button('add-costs').disabled = busy || groups.filter(item => item.kind === 'costs').length >= 11;
    button('advance').disabled = busy || !active || active.stopped || Boolean(active.counts.running)
      || !(active.counts.queued || active.counts.interrupted);
    button('stop').disabled = busy || !active || !(active.counts.queued || active.counts.running || active.counts.interrupted);
    button('retry').disabled = busy || !active?.counts.failed;
    button('read').disabled = busy || !active;
  }

  async function work(action: () => Promise<void>) {
    if (busy) return;
    message();
    busy = true;
    controls();
    try { await action(); }
    catch (error) { message(error instanceof Error ? error.message : String(error)); }
    finally { busy = false; controls(); }
  }

  function render(experiment: Experiment) {
    active = experiment;
    attach.replaceChildren(projectAction({name:experiment.name,target:{kind:'experiment',id:experiment.experiment_id}}));
    find('results').hidden = false;
    find('name-display').textContent = experiment.name;
    find('progress').textContent = [
      [experiment.symbol, experiment.period].filter(Boolean).join(' · '),
      ...Object.entries(experiment.counts).filter(([, count]) => count > 0).map(([key, count]) => `${t(statusLabel[key as keyof Counts])} ${count}`),
    ].filter(Boolean).join(' · ');
    button('stop').textContent = t(experiment.stopped ? '恢复实验' : '暂停实验');
    find('cases').replaceChildren(...experiment.items.map(item => {
      const row = document.createElement('tr');
      const result = item.result;
      const metrics = result?.performance;
      const costs = result?.costs;
      const cost = costs ? `${item.cost_case} · ${number(costs.commission_value)}${costs.commission_type === 'percent' ? '%' : ''} · ${costs.slippage} tick` : item.cost_case;
      for (const text of [item.parameter_set, cost, [t(statusLabel[item.status]), item.error].filter(Boolean).join(' · '),
        percent(metrics?.strategy_return_percent), percent(metrics?.buy_hold_return_percent), percent(metrics?.max_close_drawdown_percent),
        metrics ? number(metrics.commission_total) : '—', result ? String(result.closed_trade_count) : '—']) {
        row.insertCell().textContent = text;
      }
      if (costs) row.cells[1].title = `${costs.commission_type} · ${t('模拟最小变动价位')} ${costs.tick_size}`;
      const report = row.insertCell();
      if (result && item.status === 'succeeded') {
        const open = document.createElement('button');
        open.type = 'button'; open.className = 'button subtle'; open.textContent = t('打开报告');
        open.addEventListener('click', () => void work(async () => { await openReport(item.run_id); dialog.close(); }));
        report.append(open);
      }
      return row;
    }));
  }

  async function load(id: string) {
    render(await invokeResearch<Experiment>('get_experiment', { experiment_id: id }));
  }

  async function list(preferred?: string) {
    const result = await invokeResearch<{ experiments: CatalogItem[]; total: number }>('list_experiments', { limit: 20, offset });
    total = result.total;
    saved.replaceChildren(...result.experiments.map(item => new Option(
      [item.name, item.symbol, item.period, `${item.succeeded}/${item.cases}`].filter(Boolean).join(' · '), item.experiment_id)));
    if (preferred && !result.experiments.some(item => item.experiment_id === preferred)) saved.add(new Option(preferred, preferred));
    if (preferred) saved.value = preferred;
    if (saved.value) await load(saved.value);
    else message(t('还没有已保存的实验。'));
  }

  function open(origin: HTMLElement, source?: StoredRun) {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    opener = origin;
    record = source;
    generatedDraft = undefined;
    requestId = crypto.randomUUID();
    active = undefined;
    offset = total = 0;
    groups = [];
    variants.replaceChildren();
    message();
    find('results').hidden = true;
    find('catalog').hidden = Boolean(source);
    form.hidden = !source;
    if (source) {
      name.value = `${source.name.slice(0, 64)} · ${t('成本实验')}`.slice(0, 80);
      find('baseline').textContent = t('以当前归档的设置为基线，沿用冻结行情和计分窗口。保存实验时建立专用草稿。');
    }
    dialog.showModal();
    if (source) name.focus();
    else void work(() => list());
    controls();
  }

  function add(kind: Group['kind']) {
    if (!record) return;
    const row = document.createElement('fieldset');
    const isCost = kind === 'costs';
    row.innerHTML = `<legend>${isCost ? '成本场景' : '参数组'}</legend>
      <label>名称<input name="label" maxlength="80" required></label>
      ${isCost ? `<label>手续费类型<select name="commission_type">
        <option value="">沿用基线</option><option value="percent">成交金额百分比</option>
        <option value="cash_per_order">每单固定</option><option value="cash_per_contract">每单位固定</option>
      </select></label><label>手续费<input name="commission_value" type="number" step="any" min="0"></label>
      <label>滑点 (tick)<input name="slippage" type="number" step="1" min="0"></label>
      <label>模拟最小变动价位<input name="tick_size" type="number" step="any" min="0.000000000001"></label>` : ''}
      <button type="button" class="button subtle">移除</button>`;
    const title = row.querySelector<HTMLInputElement>('[name="label"]')!;
    const inputs = isCost ? undefined : record.result.inputs.map(input => createParameterField(input));
    const remove = row.querySelector('button')!;
    for (const input of inputs ?? []) row.insertBefore(input.row, remove);
    const group = { kind, title, inputs, row };
    groups.push(group);
    remove.addEventListener('click', () => { groups = groups.filter(item => item !== group); row.remove(); controls(); });
    variants.append(row);
    translateChrome(row);
    controls();
    title.focus();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!record) return;
    const baseline = record;
    const parameter_sets = [{ name: t('基线'), inputs: {} as Record<string, PineInputValue> }];
    const cost_cases: { name: string; trade_properties?: Record<string, string | number>; tick_size?: number }[] = [{ name: t('基线') }];
    for (const { kind, title, row, inputs } of groups) {
      if (kind === 'parameters') {
        const values: Record<string, PineInputValue> = {};
        for (const control of inputs ?? []) {
          const value = control.read();
          if (value !== undefined && value !== control.input.value) values[control.input.id] = value;
        }
        parameter_sets.push({ name: title.value, inputs: values });
        continue;
      }
      const numeric = (key: string) => {
        const field = row.querySelector<HTMLInputElement>(`[name="${key}"]`)!;
        return field.value === '' ? undefined : field.valueAsNumber;
      };
      const commission_type = row.querySelector<HTMLSelectElement>('[name="commission_type"]')!.value;
      const commission_value = numeric('commission_value');
      const slippage = numeric('slippage');
      cost_cases.push({ name: title.value, tick_size: numeric('tick_size'), trade_properties: {
        ...(commission_type && { commission_type }), ...(commission_value !== undefined && { commission_value }),
        ...(slippage !== undefined && { slippage }),
      } });
    }
    if (parameter_sets.length * cost_cases.length > 24) { message(t('一个实验最多包含 24 个回测组合。')); return; }
    void work(async () => {
      generatedDraft ??= await invokeResearch('fork_draft', { base_run_id: baseline.id });
      const draft = generatedDraft!;
      const experiment = await invokeResearch<Experiment>('create_experiment', {
        request_id: requestId, name: name.value, draft_id: draft.draft_id, revision: draft.revision,
        snapshot_id: baseline.snapshot_id, parameter_sets, cost_cases,
      });
      form.hidden = true;
      render(experiment);
      button('advance').focus();
    });
  });

  function command(method: 'advance_experiment' | 'get_experiment' | 'retry_experiment_failures' | 'set_experiment_stopped', args = {}) {
    const id = active?.experiment_id;
    if (id) void work(async () => render(await invokeResearch<Experiment>(method, { experiment_id: id, ...args })));
  }

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => opener?.focus());
  saved.addEventListener('change', () => void work(() => load(saved.value)));
  button('prev').addEventListener('click', () => { offset = Math.max(0, offset - 20); void work(() => list()); });
  button('next').addEventListener('click', () => { offset += 20; void work(() => list()); });
  button('add-parameters').addEventListener('click', () => add('parameters'));
  button('add-costs').addEventListener('click', () => add('costs'));
  button('advance').addEventListener('click', () => command('advance_experiment'));
  button('read').addEventListener('click', () => command('get_experiment'));
  button('retry').addEventListener('click', () => command('retry_experiment_failures'));
  button('stop').addEventListener('click', () => command('set_experiment_stopped', { stopped: !active?.stopped }));
  translateChrome(dialog);
  onLocaleChange(() => {
    groups.forEach(group => group.inputs?.forEach(input => input.localize()));
    if (dialog.open && active) render(active);
  });
  return { open };
}
