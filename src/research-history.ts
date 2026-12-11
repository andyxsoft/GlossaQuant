import { getLocale, t, translateChrome } from './i18n';

export interface HistoryRun {
  id: string;
  name: string;
  created_at: string;
  engine: string;
  snapshot_id: string;
  symbol?: string;
  period?: string;
  experiment_id?: string;
  experiment_position?: number;
}

export function historyRunMetadata(run: HistoryRun) {
  const date = new Date(run.created_at);
  return [run.symbol, run.period, run.engine,
    Number.isFinite(date.getTime()) ? date.toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '',
    run.experiment_id && `${t('实验 ID')} ${run.experiment_id} · #${run.experiment_position ?? '—'}`, run.id]
    .filter(Boolean).join(' · ');
}

export function createHistoryFilters(anchor: HTMLElement, search: () => void) {
  const form = document.createElement('form');
  form.className = 'research-history-filters';
  form.innerHTML = `<label>标的<input type="search" name="symbol" placeholder="AAPL.US" maxlength="40"></label>
    <label>策略名称<input type="search" name="query" maxlength="160"></label>
    <label>创建起日（UTC）<input type="date" name="created_from"></label>
    <label>创建止日（UTC，含）<input type="date" name="created_to"></label>
    <label>实验 ID<input type="search" name="experiment_id" maxlength="96"></label>
    <button class="button" type="submit">筛选</button><button class="button subtle" type="reset">清除筛选</button>`;
  anchor.before(form);
  translateChrome(form);
  form.addEventListener('submit', event => { event.preventDefault(); search(); });
  form.addEventListener('reset', () => queueMicrotask(search));
  return {
    args() {
      const fields = new FormData(form);
      const args: Record<string, string> = {};
      for (const [name, input] of fields) {
        const value = String(input).trim();
        if (!value) continue;
        args[name] = name === 'created_to'
          ? new Date(Date.parse(value) + 86400_000).toISOString().slice(0, 10)
          : value;
      }
      return args;
    },
  };
}
