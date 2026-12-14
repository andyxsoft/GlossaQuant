import { translateLabel, type LocaleValues } from './i18n';
import type { QuickSearchCommand } from './quick-search';

type Label = readonly [zh: string, en: string];

const groups = {
  market: ['行情与自选', 'Market & watchlists'],
  chart: ['图表', 'Chart'],
  interval: ['周期', 'Intervals'],
  drawing: ['画线', 'Drawings'],
  script: ['指标与脚本', 'Indicators & scripts'],
  research: ['策略与回测', 'Strategies & backtests'],
  settings: ['设置', 'Settings'],
} as const;

type Group = keyof typeof groups;

export function quickCommand(
  id: string,
  group: Group,
  labels: Label,
  run: QuickSearchCommand['run'],
  details?: Pick<QuickSearchCommand, 'detail' | 'thumbnail' | 'preview' | 'matchesTerms' | 'shortcut' | 'fallback' | 'disabled'>
    & { labelValues?: LocaleValues },
  keywords?: readonly string[],
): QuickSearchCommand {
  const { labelValues, ...display } = details ?? {};
  return { id, group: translateLabel(groups[group]), label: translateLabel(labels, undefined, labelValues), run,
    keywords: [...labels, ...groups[group], ...(keywords ?? [])], ...display };
}

function availableButton(id: string) {
  const button = document.getElementById(id);
  return button instanceof HTMLButtonElement && !button.matches(':disabled,[aria-disabled="true"]')
    && !button.closest('[hidden], [inert]') && button.getClientRects().length > 0 ? button : undefined;
}

export function runQuickButton(id: string) {
  const button = availableButton(id);
  if (!button) return false;
  button.click();
  return true;
}

type ButtonAction = readonly [id: string, group: Group, label: Label, shortcut?: string, keywords?: readonly string[]];

const toolbarActions: readonly ButtonAction[] = [
  ['add-watchlist-symbol', 'market', ['添加自选标的', 'Add a symbol to watchlist'], undefined, ['添加股票', 'add ticker']],
  ['open-stock-screener', 'market', ['打开选股器', 'Open stock screener'], undefined, ['筛选', 'filter stocks']],
  ['open-pine-screener', 'script', ['打开 Pine 筛选', 'Open Pine screener'], undefined, ['自选指标', '筛选', 'watchlist scan', 'indicator screener']],
  ['toggle-watchlist', 'market', ['切换自选面板', 'Toggle watchlist']],
  ['open-alerts', 'market', ['打开价格提醒', 'Open price alerts'], undefined, ['预警', 'notifications']],
  ['open-watchlist-alerts', 'market', ['打开自选提醒', 'Open watchlist alerts']],
  ['open-symbol-profile', 'market', ['查看当前标的资料与估值', 'View symbol profile and valuation'], undefined, ['基本面', 'fundamentals']],
  ['show-bar-replay', 'chart', ['打开 K 线回放', 'Open bar replay'], undefined, ['历史回放', 'replay candles']],
  ['leave-chart-history', 'chart', ['返回实时行情', 'Return to live data']],
  ['open-chart-export', 'chart', ['导出主图', 'Export primary chart'], '⌘⇧E', ['保存图表', 'PNG', 'CSV', 'snapshot']],
  ['manage-chart-layouts', 'chart', ['管理图表布局', 'Manage chart layouts'], undefined, ['打开布局', '保存布局', 'load layout', 'save layout']],
  ['candle-details-display', 'chart', ['切换主图 K 线详情', 'Toggle primary candle details'], undefined, ['开高低收', 'OHLC']],
  ['trade-markers-display', 'chart', ['切换主图成交标记', 'Toggle primary fill markers'], undefined, ['交易信号', 'simulated fills']],
  ['open-script-alerts', 'script', ['打开脚本提醒', 'Open script alerts']],
  ['tab-pine', 'script', ['打开 Pine 编辑器', 'Open Pine Editor'], '⌘2'],
  ['tab-backtest', 'research', ['打开策略回测', 'Open strategy backtest'], '⌘3', ['策略测试', 'strategy tester']],
  ['open-research-projects', 'research', ['打开研究项目', 'Open research projects']],
  ['open-research-runs', 'research', ['打开历史回测', 'Open saved backtests'], '⌘4'],
  ['open-research-drafts', 'research', ['打开策略草稿', 'Open strategy drafts']],
  ['open-run-comparison', 'research', ['对照两份回测', 'Compare backtests']],
  ['open-research-report', 'research', ['在浏览器打开报告', 'Open report in browser'], undefined, ['HTML', '离线报告']],
  ['leave-stored-run', 'research', ['返回工作图', 'Return to working chart']],
];

export function workbenchToolbarActions() {
  return toolbarActions.flatMap(([id, group, text, shortcut, keywords]) => availableButton(id)
    ? [quickCommand(id, group, text, () => runQuickButton(id), { shortcut }, keywords)] : []);
}
