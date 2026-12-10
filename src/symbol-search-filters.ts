import './symbol-search-filters.css';
import { getLocale, translateLabel } from './i18n';
import { symbolAssetKinds, symbolAssetLabel, type SymbolSearchFacets, type SymbolVenueOption } from './symbol-search-facets';

const messages = {
  'zh-CN': { filters: '标的筛选', kind: '标的类型', exchange: '交易所', allKinds: '全部类型', allExchanges: '全部交易所', clear: '清除筛选' },
  en: { filters: 'Symbol filters', kind: 'Asset type', exchange: 'Exchange', allKinds: 'All types', allExchanges: 'All exchanges', clear: 'Clear filters' },
};

function createField(name: 'kind' | 'exchange') {
  const label = document.createElement('label');
  label.className = 'symbol-search-filter';
  const caption = document.createElement('span');
  const select = document.createElement('select');
  select.dataset.symbolFilter = name;
  label.append(caption, select);
  return { label, caption, select };
}

export function createSymbolSearchFilters({ onChange }: { onChange: () => void }) {
  const element = document.createElement('div');
  element.className = 'symbol-search-filters';
  element.dataset.i18nIgnore = '';
  element.setAttribute('role', 'group');
  const kind = createField('kind');
  const exchange = createField('exchange');
  const allKinds = new Option('', 'all');
  const allExchanges = new Option('', '');
  const assetOptions = symbolAssetKinds.map((value) => ({ value, option: new Option('', value) }));
  kind.select.append(allKinds, ...assetOptions.map(({ option }) => option));
  exchange.select.append(allExchanges);
  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'button subtle symbol-search-filter-clear';
  clearButton.dataset.clearSymbolFilters = '';
  element.append(kind.label, exchange.label, clearButton);

  function read(): SymbolSearchFacets {
    return { kind: kind.select.value as SymbolSearchFacets['kind'], exchange: exchange.select.value };
  }

  function refreshState() {
    const current = read();
    clearButton.hidden = current.kind === 'all' && !current.exchange;
    exchange.select.disabled = exchange.select.length <= 1;
  }

  function refreshLocale() {
    const locale = getLocale();
    const label = (key: keyof typeof messages.en) => translateLabel([messages['zh-CN'][key], messages.en[key]]);
    element.setAttribute('aria-label', label('filters'));
    kind.caption.textContent = label('kind');
    exchange.caption.textContent = label('exchange');
    allKinds.textContent = label('allKinds');
    allExchanges.textContent = label('allExchanges');
    clearButton.textContent = label('clear');
    for (const { value, option } of assetOptions) option.textContent = symbolAssetLabel(value, locale);
  }

  function update(choices: readonly SymbolVenueOption[]) {
    const selected = exchange.select.selectedOptions[0];
    const previous = selected?.value ?? '';
    const values = new Map(choices.filter(({ value }) => value).map(({ value, label }) => [value, label]));
    if (previous && !values.has(previous)) values.set(previous, selected.text);
    const entries = [...values];
    if (exchange.select.length === entries.length + 1 && entries.every(([value, label], index) => {
      const option = exchange.select.options[index + 1];
      return option.value === value && option.text === label;
    })) return;
    exchange.select.replaceChildren(allExchanges, ...entries.map(([value, label]) => new Option(label, value)));
    exchange.select.value = previous;
    refreshState();
  }

  function reset() {
    kind.select.value = 'all';
    exchange.select.value = '';
    refreshState();
  }

  function clearExchange() {
    exchange.select.value = '';
    refreshState();
  }

  function changed() {
    refreshState();
    onChange();
  }

  function clear() {
    if (clearButton.hidden) return;
    const restoreFocus = document.activeElement === clearButton;
    reset();
    if (restoreFocus) kind.select.focus({ preventScroll: true });
    onChange();
  }

  kind.select.addEventListener('change', changed);
  exchange.select.addEventListener('change', changed);
  clearButton.addEventListener('click', clear);
  refreshLocale();
  reset();

  return { element, read, update, reset, clear, clearExchange, refreshLocale };
}
