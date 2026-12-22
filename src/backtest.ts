import './backtest-audit-view.css';
import { renderBacktestAudit } from './backtest-audit-view';
import './backtest-trade-table.css';
import { backtestBenchmarkMetrics, buildBacktestPerformance, type BacktestPerformance } from './backtest-performance';
import { createBacktestPerformanceView } from './backtest-performance-view';
import { createBacktestTradeTable } from './backtest-trade-table';
import type { Dataset } from './data';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import type { StrategyResult } from './pine';

export interface BacktestReportEntry {
  id: string;
  name: string;
  result: StrategyResult;
}

const amountFormatter = () => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
const precisionFormatter = () => new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 10 });

function formatTime(time: number, interval: number) {
  return new Date(time * 1000).toISOString().slice(0, interval >= 86_400 ? 10 : interval < 60 ? 19 : 16).replace('T', ' ');
}

function changeTone(value: number) {
  return value > 0 ? 'profit' : value < 0 ? 'loss' : '';
}

export function createBacktestReport(
  showFills: (result?: StrategyResult) => void,
  tradeActions: Parameters<typeof createBacktestTradeTable>[1],
) {
  const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const panel = find('backtest');
  const picker = find<HTMLSelectElement>('backtest-select');
  const metrics = find('backtest-metrics');
  const warning = find('backtest-warning');
  const trades = createBacktestTradeTable(find('backtest-trade-table'), tradeActions);
  trades.setLocale(getLocale());
  const performanceView = createBacktestPerformanceView(find('equity-chart'));
  let performance: BacktestPerformance | undefined;
  let choices: BacktestReportEntry[] = [];
  let current: BacktestReportEntry | undefined;
  let dataset: Dataset | undefined;
  let chartScope = '';
  let amount = amountFormatter();
  let precision = precisionFormatter();

  function paintReportText() {
    find('trade-summary').textContent = t('模拟成交明细');
    if (!current || !dataset) return;
    const result = current.result;
    const { initialCapital, finalEquity, closedTrades, wins, netProfit, openProfit, maxDrawdownPercent } = result;
    const totalReturn = initialCapital > 0 ? (finalEquity / initialCapital - 1) * 100 : null;
    const currency = result.currency ? ` ${result.currency}` : '';
    if (performance) renderBacktestAudit(find('backtest-audit'), result, performance, dataset.interval, getLocale(), translateLabel);
    const stats = [
      ['初始资金', `${amount.format(initialCapital)}${currency}`, ''],
      ['期末净值', `${amount.format(finalEquity)}${currency}`, ''],
      ['总收益率', totalReturn === null ? '—' : `${amount.format(totalReturn)}%`, changeTone(totalReturn ?? 0)],
      ['已实现净盈亏', amount.format(netProfit), changeTone(netProfit)],
      ['持仓净盈亏', amount.format(openProfit), changeTone(openProfit)],
      [result.pineVersion || result.marginLong !== undefined ? '柱内最大回撤' : '引擎最大回撤', `${precision.format(Math.abs(maxDrawdownPercent))}%`, ''],
      ['收盘净值最大回撤', performance?.maxCloseDrawdown === undefined ? '—' : `${precision.format(performance.maxCloseDrawdown)}%`, ''],
      ['平仓胜率', closedTrades.length ? `${amount.format(wins / closedTrades.length * 100)}%` : '—', ''],
      ...backtestBenchmarkMetrics(performance).map(({ label, value, unit }) => [label,
        unit === 'points' ? t('{value} 个百分点', { value: amount.format(value) }) : `${amount.format(value)}%`, changeTone(value)]),
    ];
    metrics.replaceChildren(...stats.map(([label, value, tone]) => {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = t(label);
      detail.textContent = value;
      detail.className = tone;
      item.append(term, detail);
      return item;
    }));
    const { processOrdersOnClose, calcOnOrderFills, slippage, commissionType, commissionValue } = result;
    const commissionUnit = commissionType === 'percent' ? '%'
      : t(commissionType === 'cash_per_order' ? '{currency}/单' : '{currency}/单位', { currency });
    find('backtest-settings').textContent = [
      t(processOrdersOnClose ? '允许收盘成交' : '收盘信号的市价单从下一根 K 线起成交'),
      t('手续费 {amount}', { amount: `${precision.format(commissionValue)}${commissionUnit}` }),
      t('滑点 {ticks} tick', { ticks: slippage }),
      ...(calcOnOrderFills ? [t('成交后重算')] : []),
    ].join(' · ');
    warning.textContent = result.warnings.map((message) => t(message)).join(' · ');
    warning.hidden = result.warnings.length === 0;
    const { candles, interval } = dataset;
    const window = result.scoringWindow;
    const range = t('{symbol} · {start} 至 {end} · UTC', {
      symbol: dataset.demo ? t(dataset.name) : dataset.name,
      start: formatTime(window?.from ?? candles[0].time, interval),
      end: formatTime(window?.through ?? candles[candles.length - 1].time, interval),
    });
    find('backtest-dataset').textContent = window
      ? `${translateLabel(['实际计分范围', 'Actual scoring window'])} · ${range}`
      : chartScope === 'archive' ? range : `${translateLabel(['图表预览', 'Chart preview'])} · ${range}`;
  }

  function select(id: string, contextChanged = false) {
    const selected = choices.find((choice) => choice.id === id) ?? choices[0];
    if (!contextChanged && selected?.result === current?.result && selected?.id === current?.id) return;
    trades.clearSelection();
    current = selected;
    panel.hidden = !selected;
    find('jump-backtest').hidden = !selected;
    showFills(selected?.result);
    if (!selected || !dataset) {
      trades.set();
      performance = undefined;
      performanceView.set();
      return;
    }
    picker.value = selected.id;
    const { interval } = dataset;
    performance = buildBacktestPerformance(dataset, selected.result);
    performanceView.set(performance, { interval, currency: selected.result.currency, dataset });
    paintReportText();
    trades.set({ result: selected.result, interval, identity: JSON.stringify([
      chartScope, selected.id, dataset.name, interval, dataset.marketTradeSessions, dataset.priceBasis, dataset.priceBasisSnapshot,
    ]) });
  }

  picker.addEventListener('change', () => select(picker.value));
  onLocaleChange((locale) => {
    amount = amountFormatter();
    precision = precisionFormatter();
    paintReportText();
    trades.setLocale(locale);
  });

  return {
    update(reports: BacktestReportEntry[], data: Dataset, scope = '', preferredId?: string) {
      const scopeChanged = scope !== chartScope;
      const contextChanged = scopeChanged || dataset !== data;
      chartScope = scope;
      dataset = data;
      if (reports.length !== choices.length || reports.some((report, index) =>
        report.id !== choices[index].id || report.name !== choices[index].name)) {
        picker.replaceChildren(...reports.map((report) => new Option(report.name, report.id)));
      }
      choices = reports;
      select(preferredId ?? (scopeChanged ? '' : current?.id ?? ''), contextChanged);
      if (current) picker.value = current.id;
    },
    select,
    preview: (data: Dataset, scope: string) => dataset === data && chartScope === scope ? current : undefined,
    clearTradeSelection: trades.clearSelection,
  };
}
