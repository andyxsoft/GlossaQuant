import { translateLabel } from './i18n';

export const label = (cn: string, en: string) => translateLabel([cn, en]);
export function term(key?: string) {
  if (!key) return '';
  const names: Record<string, string> = {
    asset: '研究标的',
    signal: '信号',
    benchmark: '基准',
    host: '工作台',
    agent: 'Agent',
    mainland: '中国内地',
    global: '全球',
    hypothesis: '假设',
    insufficient: '证据不足',
    supported: '支持',
    rejected: '不支持',
    inconclusive: '尚无定论',
    candidate: '候选',
    reference: '参考',
    control: '对照',
    baseline: '基线',
    counterexample: '反例',
    experiment: '实验',
    material: '材料',
    draft: '草稿',
    run: '运行',
    snapshot: '快照',
    news: '新闻',
    filings: '公告',
    succeeded: '完成',
    failed: '失败',
    interrupted: '中断',
    running: '计算中',
    ready: '待启动',
    paused: '待继续',
    cancelled: '已取消',
    queued: '待计算',
    eligible: '纳入',
    outside: '范围外',
    revision: '更正',
    boundary: '超过边界',
    overlap: '窗口重叠',
    unmatched: '无可用对照',
    records: '事件明细',
    bars: '日线',
    rows: '配对明细',
    delay: '延后配对',
    skipped: '剔除明细',
  };
  return Object.hasOwn(names, key) ? label(names[key], key) : key;
}
export type Member = { symbol: string; role: 'asset' | 'benchmark' | 'signal' };
export type Factor = {
  id: string;
  revision: number;
  name: string;
  definition: string;
  symbols: string[];
  requirements?: string;
  invalidation?: string;
};
export interface Project {
  project_id: string;
  revision: number;
  name: string;
  question: string;
  members: Member[];
  status: 'active' | 'archived';
  agent_write: boolean;
  updated_at: string;
}
export type Target = {
  kind: 'run' | 'experiment' | 'draft' | 'snapshot' | 'material';
  id: string;
  revision?: number;
};
export type Article = {
  symbol: string;
  kind: 'news' | 'filings';
  article_id: string;
  headline: string;
  published_at: number;
  fetched_at: number;
};
export type ProjectSelection = { target: Target; name: string } | { article: Article };
export interface StudySummary {
  n: number;
  event: number;
  control: number;
  difference: number;
  absolute_difference: number;
}
export interface ProjectRecord {
  assets?: ProjectAsset[];
  removed_asset?: ProjectAsset;
  event_type?: 'batch' | 'sample' | 'study' | 'gate';
  event_snapshot_id?: string;
  event_hash?: string;
  snapshot_id?: string;
  source?: string;
  region?: string;
  width?: number;
  visibility?: string;
  first?: string;
  last?: string;
  score_from?: string;
  score_to?: string;
  count?: number;
  skipped?: number;
  result?: StudySummary;
  delayed?: StudySummary;
  id: string;
  revision: number;
  actor: string;
  created_at: string;
  section: string;
  method: string;
  target?: Target;
  role?: string;
  available?: boolean;
  label?: string;
  counts?: Record<string, number>;
  factor?: Partial<Factor> & { id: string; revision: number };
  verdict?: string;
  body?: string;
  limitations?: string;
  next_step?: string;
  evidence?: string[];
  previous_id?: string;
  usage?: string;
  symbol?: string;
  kind?: string;
  version?: number;
  article_id?: string;
  published_at?: number;
  reason?: string;
  content_hash?: string;
  fetched_at?: number;
}
export type ProjectAsset = {
  kind: 'draft' | 'snapshot';
  id: string;
  revision?: number;
  name?: string;
  role: string;
  hash?: string;
  symbol?: string;
  period?: string;
  entry_id: string;
};
export interface ProjectPage extends Project {
  assets?: ProjectAsset[];
  factors: Factor[];
  items: ProjectRecord[];
  total: number;
  latest_revision: number;
}
export function tag<K extends keyof HTMLElementTagNameMap>(k: K, cls = '', text = '') {
  const el = document.createElement(k);
  el.className = cls;
  el.textContent = text;
  return el;
}
export function btn(text: string, click: () => void, primary = false) {
  const el = tag('button', primary ? 'button primary' : 'button subtle', text);
  el.type = 'button';
  el.onclick = click;
  return el;
}
export function field(cn: string, en: string, control: HTMLElement) {
  const l = tag('label', '', label(cn, en));
  l.append(control);
  return l;
}
export function textbox(value = '', area = false, required = true) {
  const el = area ? tag('textarea') : tag('input');
  el.required = required;
  el.value = value;
  if (area) el.setAttribute('rows', '3');
  return el;
}
export function select(items: string[][], value = '') {
  const el = tag('select');
  for (const [id, name] of items) el.add(new Option(name, id));
  if (value) el.value = value;
  return el;
}
export function form(title: string, controls: HTMLElement[], name: string, apply: () => void) {
  const el = tag('form', 'pr-card pr-form');
  const submit = tag('button', 'button primary', name);
  submit.type = 'submit';
  el.append(tag('h3', '', title), ...controls, submit);
  el.onsubmit = (e) => {
    e.preventDefault();
    apply();
  };
  return el;
}
export function projectAction(selection: ProjectSelection) {
  const action = btn(label('加入研究项目', 'Add to research project'), () => {
    document.dispatchEvent(new CustomEvent('project-attach', { detail: selection }));
  });
  action.dataset.i18nIgnore = '';
  return action;
}
export function symbolList(value: string) {
  return value
    .trim()
    .toUpperCase()
    .split(/[,，\s]+/)
    .filter(Boolean);
}
export function renderTime(value: string | number) {
  return new Date(typeof value === 'number' ? value * 1000 : value).toLocaleString();
}
