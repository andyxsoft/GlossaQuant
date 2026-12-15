import type { BacktestPerformance } from './backtest-performance';
import type { DrawdownEpisode, PineOrderRecord, StrategyResult } from './pine';

type Translate = (pair: readonly [string, string]) => string;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

export function renderBacktestAudit(host: HTMLElement, strategy: StrategyResult, performance: BacktestPerformance,
  interval: number, locale: string, say: Translate) {
  host.replaceChildren();
  host.className = 'backtest-audit';
  host.dataset.i18nIgnore = '';
  const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 5 });
  const qty = new Intl.NumberFormat(locale, { maximumSignificantDigits: 12 });
  const money = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = (value: number) => new Date(value * 1000).toISOString()
    .slice(0, interval >= 86400 ? 10 : interval < 60 ? 19 : 16).replace('T', ' ');
  const pct = (value?: number) => value === undefined ? '—' : fmt.format(value) + '%';
  const pine = strategy.pineVersion !== undefined || strategy.marginLong !== undefined;
  const drawdown = node('details');
  drawdown.append(node('summary', say(['回撤计算与恢复', 'Drawdown and recovery'])));
  const episode = (title: string, percent?: number, data?: DrawdownEpisode) => {
    const section = node('div');
    section.append(node('strong', title + ' · ' + pct(percent)));
    if (data) {
      const peak = data.peakIsInitial ? say(['初始资金', 'Initial capital']) : say(['前高', 'Peak']);
      const recovery = data.recoveredAtClose === undefined ? say(['期末未恢复', 'Not recovered by end'])
        : say(['收盘恢复', 'Recovered at close']) + ' ' + date(data.recoveredAtClose);
      section.append(node('p', [peak + ' ' + date(data.peakTime), say(['低点', 'Trough']) + ' ' + date(data.troughTime), recovery].join(' · ')),
        node('p', `(1 − ${qty.format(data.troughEquity)} ÷ ${qty.format(data.peakEquity)}) × 100% ≈ ${pct(data.percent)}`));
    } else if (percent) section.append(node('p', say(['缺少可定位的峰谷证据。', 'Peak and trough evidence unavailable.'])));
    drawdown.append(section);
  };
  if (pine) {
    episode(say(['柱内最大回撤', 'Max intrabar drawdown']), strategy.maxDrawdownPercent, strategy.intrabarDrawdown);
    drawdown.append(node('p', say(['按柱内不利价格计算，持仓浮盈不抬高已实现权益上限。',
      'Uses adverse intrabar prices. Open gains do not raise the realized equity ceiling.'])));
  }
  episode(say(['收盘净值最大回撤', 'Max closing equity drawdown']), performance.maxCloseDrawdown, performance.closeDrawdown);
  drawdown.append(node('p', say(['按当前周期收盘净值更新前高，包含浮盈。工作台账户回撤停机按此口径判断。',
    'Closing peaks include open gains at the sample interval. The workbench drawdown halt uses this measure.'])),
    node('p', interval === 86400 ? say(['本样本为日线，收盘回撤即日收盘回撤。', 'Daily bars provide daily closing drawdown.'])
      : say(['此运行没有独立的日收盘净值，日收盘回撤不可得。', 'No separate daily equity series. Daily closing drawdown unavailable.'])),
    node('p', say(['日期为 UTC 柱标签。恢复指低点出现后首次收盘达到前高。', 'UTC bar labels. Recovery is the first close at or above the prior peak after the trough.'])));
  host.append(drawdown);
  if (!pine) return;
  const { orderAudit: audit, orders } = strategy;
  const details = node('details');
  const heading = node('summary', say(['委托与资金', 'Orders and funding']));
  details.append(heading);
  host.append(details);
  const settings = [strategy.pineVersion && 'Pine v' + strategy.pineVersion,
    say(['多头保证金', 'Long margin']) + ' ' + pct(strategy.marginLong),
    say(['空头保证金', 'Short margin']) + ' ' + pct(strategy.marginShort), strategy.currency].filter(Boolean);
  details.append(node('p', settings.join(' · ')));
  if (!orders || !audit) {
    details.append(node('p', say(['旧档案未记录委托过程，无法追溯取消原因。', 'This archive has no order history or cancellation reasons.'])));
    return;
  }
  const flags = [audit.marginCancellations && say(['保证金不足取消', 'Margin cancellations']) + ' ' + audit.marginCancellations,
    audit.negativeCashFills && say(['成交后负现金', 'Negative cash after fill']) + ' ' + audit.negativeCashFills,
    audit.omitted && say(['已省略', 'Omitted']) + ' ' + audit.omitted].filter(Boolean);
  heading.textContent += ' · ' + [say(['调用', 'Calls']) + ' ' + audit.calls, ...flags].join(' · ');
  if (flags.length) heading.className = 'audit-alert';
  if (!orders.length) {
    details.append(node('p', say(['计分期未观察到 strategy.entry 或 strategy.order 调用。', 'No strategy.entry or strategy.order calls during scoring.'])));
    return;
  }
  details.append(node('p', say(['时间为 UTC 柱标签。仅核算空仓单笔、下一开盘市价开仓的资金。买入后现金按扣费后、强平前估算，未计融资利息。取消单金额仅为试算。',
    'UTC bar labels. Funding covers isolated market entries from flat at the next open. Cash is estimated after fees and before liquidation, with no financing interest. Cancelled amounts are estimates.'])));
  if (audit.marginCancellations) details.append(node('p', say(['保证金不足由取消状态、下一开盘检查价、所需保证金和可用权益复核得出。',
    'Margin cancellations are inferred from cancellation status, next-open check price, required margin and available equity.'])));
  if (audit.omitted) details.append(node('p', say(['资金统计仅覆盖保留的记录。', 'Funding counts cover retained orders only.'])));
  const statuses: Record<PineOrderRecord['status'], readonly [string, string]> = {
    filled: ['已成交', 'Filled'], cancelled: ['已取消，原因未定', 'Cancelled, reason unknown'],
    pending: ['期末待处理', 'Pending at end'], not_submitted: ['未生成委托', 'No order created'],
    filtered: ['事件过滤', 'Event filter'], halted: ['回撤停机', 'Drawdown halt'],
  };
  const list = node('div');
  const controls = node('div');
  controls.className = 'audit-controls';
  const previous = node('button', say(['上一页', 'Previous']));
  const next = node('button', say(['下一页', 'Next']));
  previous.type = next.type = 'button';
  const counter = node('span');
  controls.append(previous, counter, next);
  details.append(controls, list);
  const size = 15;
  let offset = 0;
  function show(rows: PineOrderRecord[]) {
    controls.hidden = rows.length <= size;
    previous.disabled = offset === 0;
    next.disabled = offset + size >= rows.length;
    counter.textContent = `${offset + 1}–${Math.min(offset + size, rows.length)} / ${rows.length}`;
    list.replaceChildren();
    for (const row of rows.slice(offset, offset + size)) {
      const item = node('article');
      const state = row.reason === 'insufficient_margin' ? say(['保证金不足取消', 'Cancelled for insufficient margin']) : say(statuses[row.status]);
      const direction = row.direction === 1 ? say(['买', 'Buy']) : row.direction === -1 ? say(['卖', 'Sell']) : '';
      const title = [date(row.time), 'strategy.' + row.command, row.id, direction, row.type, state,
        row.processedTime !== undefined && date(row.processedTime)].filter(Boolean).join(' · ');
      item.append(node('strong', title));
      if (row.borrowed || row.reason === 'insufficient_margin') item.className = 'audit-alert';
      const fields: string[] = [];
      const field = (label: readonly [string, string], value?: number, format = money) => {
        if (value !== undefined) fields.push(say(label) + ' ' + format.format(value));
      };
      field(['请求量', 'Requested'], row.requestedQty, qty);
      field(['估量参考价', 'Sizing reference'], row.sizingPrice, qty);
      field(['成交量', 'Filled qty'], row.filledQty, qty);
      field(['成交价', 'Fill price'], row.fillPrice, qty);
      if (row.fillPrice === undefined) field(['检查价', 'Check price'], row.checkPrice, qty);
      field(['可用权益', 'Available equity'], row.availableEquity);
      field(['所需保证金', 'Required margin'], row.requiredMargin);
      field(['费用', 'Fee'], row.commission);
      field(['含费占款', 'Cost incl. fees'], row.costWithFee);
      field(['买入后现金', 'Cash after buy'], row.cashAfterFill);
      field(['隐含借款', 'Implied borrowing'], row.borrowed);
      if (fields.length) item.append(node('p', fields.join(' · ')));
      list.append(item);
    }
  }
  previous.onclick = () => { offset -= size; show(orders); };
  next.onclick = () => { offset += size; show(orders); };
  show(orders);
}
