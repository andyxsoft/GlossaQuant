import './symbol-company-events.css';
import { getLocale, onLocaleChange, t, type Locale } from './i18n';

interface EventSection<T> {
  status: 'available' | 'empty' | 'unavailable';
  data: T | null;
  warning: string | null;
}

interface Earnings {
  date: string;
  estimated: boolean;
  delayed: boolean;
  providerLabel: string | null;
  dateZone: string | null;
  delayNotice: string | null;
}

interface CashDividend {
  exDate: string | null;
  recordDate: string | null;
  paymentDate: string | null;
  description: string | null;
}

export interface MarketCompanyEvents {
  symbol: string;
  earnings: EventSection<Earnings>;
  dividends: EventSection<CashDividend[]>;
}

type LoadEvents = (symbol: string, locale: Locale) => Promise<MarketCompanyEvents>;
const eventLifetime = 300_000;
const partialLifetime = 30_000;
const maxEventSnapshots = 24;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', content = '') {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = content;
  return result;
}

export function createCompanyEventsPanel(load: LoadEvents) {
  const details = element('details', 'market-company-events');
  details.hidden = true;
  const summary = element('summary');
  const content = element('div', 'market-company-content');
  const refresh = element('button', 'button subtle market-company-refresh');
  refresh.type = 'button';
  const message = element('p', 'market-company-note');
  message.setAttribute('role', 'status');
  const results = element('div', 'market-company-results');
  content.append(refresh, message, results);
  details.append(summary, content);

  const cache = new Map<string, { snapshot: MarketCompanyEvents; time: number }>();
  const pending = new Map<string, Promise<MarketCompanyEvents>>();
  let symbol: string | undefined;
  let revision = 0;
  let data: MarketCompanyEvents | undefined;
  let loading = false;
  let error = false;

  function section(title: string) {
    const card = element('section', 'market-company-section');
    card.append(element('h3', '', t(title)));
    return card;
  }

  function empty(card: HTMLElement, value: Pick<EventSection<unknown>, 'status' | 'warning'>, noData: string) {
    card.append(element('p', 'market-company-note', value.status === 'unavailable'
      ? t('长桥暂时无法提供这部分公司事件。') : t(noData)));
    if (value.status === 'unavailable' && value.warning) card.append(element('p', 'market-company-note', t(value.warning)));
  }

  function renderEarnings(value: EventSection<Earnings>) {
    const card = section('财报日期');
    const event = value.data;
    if (!event) {
      empty(card, value, '长桥当前未返回未来的财报日期。');
      return card;
    }
    const scheduled = element('p', 'market-company-date');
    const date = element('time', '', event.date);
    date.dateTime = event.date;
    scheduled.append(date);
    if (event.dateZone) scheduled.append(element('span', 'market-company-note', event.dateZone));
    if (event.estimated) scheduled.append(element('span', 'market-company-estimate', t('预计')));
    if (event.delayed) scheduled.append(element('span', 'market-company-estimate', t('已延后')));
    card.append(scheduled);
    if (event.delayNotice) card.append(element('p', 'market-company-note', event.delayNotice));
    return card;
  }

  function renderDividends(value: EventSection<CashDividend[]>) {
    const card = section('近期分红');
    if (!value.data?.length) {
      empty(card, value, '长桥当前未返回分红记录。');
      return card;
    }
    const list = element('ul', 'market-dividend-list');
    for (const dividend of value.data) {
      const row = element('li');
      const dates = element('dl', 'market-dividend-dates');
      for (const [label, value] of [['除息日', dividend.exDate], ['登记日', dividend.recordDate], ['派息日', dividend.paymentDate]] as const) {
        if (!value) continue;
        const time = element('time', '', value);
        time.dateTime = value;
        const field = element('div');
        const date = element('dd');
        date.append(time);
        field.append(element('dt', '', t(label)), date);
        dates.append(field);
      }
      if (dates.childElementCount) row.append(dates);
      if (dividend.description) row.append(element('p', 'market-dividend-description', dividend.description));
      if (row.childElementCount) list.append(row);
    }
    if (list.childElementCount) card.append(list);
    else empty(card, { status: 'empty', warning: null }, '长桥当前未返回分红记录。');
    return card;
  }

  function render() {
    summary.textContent = t('公司事件');
    refresh.textContent = t('刷新事件');
    refresh.disabled = loading;
    message.textContent = loading ? t('正在查询长桥公司事件…')
      : error ? t(data ? '刷新失败，正在显示上次查询的公司事件。' : '长桥公司事件暂不可用，请重试。') : '';
    message.hidden = !message.textContent;
    results.replaceChildren(...(data ? [renderEarnings(data.earnings), renderDividends(data.dividends)] : []));
    content.setAttribute('aria-busy', String(loading));
  }

  async function read(refreshing = false) {
    if (!symbol || !details.open) return;
    const selection = symbol;
    const locale = getLocale();
    const key = `${selection}:${locale}`;
    const current = ++revision;
    const saved = cache.get(key);
    if (saved) data = saved.snapshot;
    const lifetime = saved?.snapshot.earnings.status === 'unavailable' || saved?.snapshot.dividends.status === 'unavailable'
      ? partialLifetime : eventLifetime;
    error = false;
    if (!refreshing && saved && Date.now() - saved.time < lifetime) {
      loading = false;
      render();
      return;
    }
    loading = true;
    render();
    let request = pending.get(key);
    if (!request) {
      request = load(selection, locale).then((snapshot) => {
        if (snapshot?.symbol !== selection) throw new Error('Mismatched symbol');
        cache.delete(key);
        cache.set(key, { snapshot, time: Date.now() });
        if (cache.size > maxEventSnapshots) cache.delete(cache.keys().next().value!);
        return snapshot;
      }).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    try {
      const snapshot = await request;
      if (current === revision) data = snapshot;
    } catch {
      if (current === revision) error = true;
    } finally {
      if (current === revision) {
        loading = false;
        render();
      }
    }
  }

  function invalidate() {
    revision += 1;
    data = undefined;
    loading = false;
    error = false;
  }

  details.addEventListener('toggle', () => {
    if (details.open) void read();
  });
  refresh.onclick = () => { void read(true); };
  onLocaleChange(() => {
    invalidate();
    render();
    if (details.open) void read();
  });
  render();
  return {
    element: details,
    update(next?: string) {
      if (next === symbol) return;
      symbol = next;
      invalidate();
      details.hidden = !symbol;
      if (!symbol) details.open = false;
      render();
      if (details.open) void read();
    },
  };
}
