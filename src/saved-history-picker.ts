import { getLocale, t } from './i18n';
import { invokeResearch } from './research-client';
import type { MarketDataSource } from './market-data-gateway';
import { sampleBounds } from './research-sample';

type HistoryReference =
  | { source: 'tencent' | 'yahoo'; kind: 'online'; id: string }
  | { source: 'csv'; kind: 'csv'; id: string }
  | { source: 'longbridge'; kind: 'forward'; id: string }
  | { source: 'longbridge'; kind: 'cache'; symbol: string; period: string; trade_sessions: 'intraday' | 'all' };

interface SavedHistory {
  ref: HistoryReference;
  symbol: string;
  period: string;
  price_basis: 'unadjusted' | 'forward' | 'backward' | 'splitAdjusted' | 'split_adjusted' | 'unknown';
  trade_sessions?: 'intraday' | 'all';
  currency?: string;
  bars: number;
  first_bar: string;
  last_bar: string;
  declared_source?: string;
  file_name?: string;
  fetched_at?: number;
  origin?: 'import' | 'directory';
}

const priceLabels = {
  unadjusted: '不复权', forward: '前复权', backward: '后复权',
  splitAdjusted: '拆股调整', split_adjusted: '拆股调整', unknown: '复权口径未声明',
};
const pageSize = 50;

export function createSavedHistoryPicker(root: HTMLElement, onRange: (first: string, last: string) => void) {
  const source = root.querySelector<HTMLSelectElement>('[data-history-source]')!;
  const query = root.querySelector<HTMLInputElement>('[data-history-query]')!;
  const records = root.querySelector<HTMLSelectElement>('[data-history-data]')!;
  const status = root.querySelector<HTMLElement>('[data-history-summary]')!;
  const prev = root.querySelector<HTMLButtonElement>('[data-history-prev]')!;
  const next = root.querySelector<HTMLButtonElement>('[data-history-next]')!;
  let datasets: SavedHistory[] = [];
  let page = 0;
  let request = 0;
  let opened = false;

  function selected() {
    return records.selectedIndex >= 0 ? datasets[records.selectedIndex] : undefined;
  }

  function showSelection() {
    const item = selected();
    if (!item) return;
    const sessions = item.trade_sessions === 'all' ? t('全时段') : item.trade_sessions === 'intraday' ? t('仅盘中') : '';
    const fetched = Number.isFinite(item.fetched_at) ? t('记录于 {time}', {
      time: new Date(item.fetched_at!).toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' }),
    }) : undefined;
    const origin = item.origin === 'directory' ? t('本地目录') : item.origin === 'import' ? t('导入文件') : undefined;
    status.textContent = [`${item.first_bar.slice(0, 10)} — ${item.last_bar.slice(0, 10)}`,
      t('{count} 根 K 线', { count: item.bars.toLocaleString(getLocale()) }),
      t(priceLabels[item.price_basis]), sessions, item.currency, origin, item.declared_source, item.file_name, fetched,
    ].filter(Boolean).join(' · ');
    onRange(item.first_bar, item.last_bar);
  }

  async function refresh() {
    const token = ++request;
    records.closest('label')!.hidden = true;
    prev.disabled = next.disabled = true;
    records.replaceChildren();
    datasets = [];
    status.textContent = t('正在读取…');
    try {
      const forward = source.value === 'longbridge-forward';
      const picked = forward ? 'longbridge' : source.value as MarketDataSource;
      const result = await invokeResearch<{ datasets: SavedHistory[]; total: number }>('list_history_datasets', {
        source: picked, ...(forward ? { price_basis: 'forward' } : {}),
        query: query.value.trim(), limit: pageSize, offset: page * pageSize,
      });
      if (request !== token) return;
      datasets = result.datasets;
      records.replaceChildren(...datasets.map((item, index) => new Option(
        [item.symbol, item.period, item.trade_sessions === 'all' ? t('全时段') : '',
          `${item.first_bar.slice(0, 10)} — ${item.last_bar.slice(0, 10)}`, item.declared_source, item.file_name]
          .filter(Boolean).join(' · '), String(index))));
      records.closest('label')!.hidden = !datasets.length;
      prev.disabled = page === 0;
      next.disabled = (page + 1) * pageSize >= result.total;
      if (datasets.length) showSelection();
      else status.textContent = t('这个来源没有匹配的本机行情。');
    } catch (error) {
      if (request === token) status.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  function reset() {
    page = 0;
    void refresh();
  }

  source.addEventListener('change', reset);
  query.addEventListener('change', reset);
  query.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    reset();
  });
  records.addEventListener('change', showSelection);
  prev.onclick = () => { page--; void refresh(); };
  next.onclick = () => { page++; void refresh(); };

  return {
    open(current?: MarketDataSource) {
      if (!opened && current) source.value = current;
      opened = true;
      reset();
    },
    close() {
      request++;
    },
    async freeze(dates: { from: string; through: string }) {
      const item = selected();
      if (!item) throw new Error(t('请选择一份本机行情。'));
      return invokeResearch<{ snapshot_id: string }>('freeze_history_dataset', { ref: item.ref, ...sampleBounds(dates) });
    },
  };
}
