// Shared by the browser, worker and local research runtime. Keep this module host-independent.
import type { Dataset } from './data';
import type { PineTradeProperties } from './pine-trade-properties';

export type Placement = 'auto' | 'main' | 'pane';

export type PineInputValue = string | number | boolean;
export const pineCandleSources = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'hlcc4', 'ohlc4'] as const;

export interface PineInput {
  id: string;
  title: string;
  type: 'int' | 'float' | 'bool' | 'string' | 'price' | 'time' | 'timeframe' | 'session' | 'color' | 'source';
  defaultValue: PineInputValue;
  value: PineInputValue;
  min?: number;
  max?: number;
  step?: number;
  options?: PineInputValue[];
  tooltip?: string;
  group?: string;
}

export interface StrategyTrade {
  id: string;
  entryId: string;
  entryTime: number;
  entryPrice: number;
  size: number;
  commission: number;
}

export interface ClosedStrategyTrade extends StrategyTrade {
  exitId: string;
  exitTime: number;
  exitPrice: number;
  profit: number;
}

export interface ScoringWindow {
  from: number;
  through: number;
}

export interface BacktestRiskEvent {
  time: number;
  kind: 'stop_loss' | 'take_profit' | 'max_drawdown' | 'margin_warning' | 'margin_call' | 'insolvency';
  distancePercent?: number;
  liquidationPrice?: number;
}

export interface EntryGate {
  mode: 'off' | 'inside' | 'outside';
  bars: ReadonlyArray<{time:number;inside:boolean|null}>;
}

export interface DrawdownEpisode {
  percent: number;
  peakTime: number;
  peakEquity: number;
  peakIsInitial: boolean;
  troughTime: number;
  troughEquity: number;
  recoveredAtClose?: number;
}

export const englishPineAuditWarnings: Record<string, string> = {
  '有市价开仓委托因保证金不足取消，请查看委托记录。': 'Market entry cancelled for insufficient margin. See the order history.',
  '模拟买入后现金为负，未计融资利息。请核对成交及强平记录。': 'Negative cash after a simulated buy. No interest charged. Check fills and margin calls.',
  '委托明细已截断，资金诊断仅覆盖保留的记录。': 'Order history truncated. Funding counts cover retained records only.',
};

export interface PineOrderRecord {
  time: number;
  command: 'entry' | 'order';
  id?: string;
  direction?: number;
  type?: 'market' | 'limit' | 'stop' | 'stop-limit';
  requestedQty?: number;
  status: 'not_submitted' | 'pending' | 'filled' | 'cancelled' | 'filtered' | 'halted';
  reasonEvidence?: 'reconstructed';
  reason?: 'insufficient_margin' | 'event_gate' | 'drawdown_halt';
  processedTime?: number;
  sizingPrice?: number;
  fillPrice?: number;
  filledQty?: number;
  // Available only for an isolated market entry from flat. No hypothetical fill is booked.
  checkPrice?: number;
  availableEquity?: number;
  requiredMargin?: number;
  commission?: number;
  costWithFee?: number;
  cashAfterFill?: number;
  borrowed?: number;
}

export interface StrategyResult {
  pineVersion?: number;
  orderAudit?: { calls: number; omitted: number; marginCancellations: number; negativeCashFills: number;
    financingInterestMode: 'not_modeled' };
  orders?: PineOrderRecord[];
  intrabarDrawdown?: DrawdownEpisode;
  closeDrawdown?: DrawdownEpisode;
  maxCloseDrawdownPercent?: number;
  dailyCloseDrawdownPercent?: number | null;
  eventSignals?: {time:number;direction:number;inside:boolean;allowed:boolean;exitOnly:boolean}[];
  scoringWindow?: ScoringWindow;
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  openProfit: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  currency: string;
  defaultQtyType?: string;
  defaultQtyValue?: number;
  marginLong?: number;
  marginShort?: number;
  riskEvents?: BacktestRiskEvent[];
  wins: number;
  positionSize: number;
  processOrdersOnClose: boolean;
  calcOnOrderFills: boolean;
  slippage: number;
  tickSize?: number;
  commissionType: string;
  commissionValue: number;
  equity: { time: number; value: number }[];
  closedTrades: ClosedStrategyTrade[];
  openTrades: StrategyTrade[];
  warnings: string[];
}

interface PlotOptions {
  editable?: boolean;
  style?: string;
  color?: string;
  linewidth?: number;
  linestyle?: string;
  location?: string;
  shape?: string;
  size?: string;
  text?: string;
  char?: string;
  textcolor?: string | null;
  overlay?: boolean;
  offset?: number;
  display?: number | string;
  histbase?: number;
  plot1?: string;
  plot2?: string;
}

export interface Plot {
  data: { time: number; value: unknown; options?: PlotOptions }[];
  options: PlotOptions;
}

export interface PineAlertEvent {
  type: 'alert' | 'alertcondition';
  conditionId?: string;
  time: number;
  message: string;
}

export interface PineResult {
  overlay: boolean;
  plots: Record<string, Plot>;
  inputs: PineInput[];
  warnings?: string[];
  strategy?: StrategyResult;
  alertConditions?: { id: string; title: string }[];
  hasAlertCalls?: boolean;
  alertEvents?: PineAlertEvent[];
}

export interface PineRequest {
  dataset: Dataset;
  source: string;
  inputs?: Record<string, PineInputValue>;
  confirmedBars?: boolean;
  realtimeAlert?: boolean;
  /** Indicator-only preview. Last bar is forming and is excluded from confirmed higher periods. */
  preview?: boolean;
  tickSize?: number;
  tradeProperties?: PineTradeProperties;
  warmupBars?: number;
  entryGate?: EntryGate;
}

export interface PineStrategyInspection {
  pineVersion?: number;
  inputs: PineInput[];
  tradeProperties: PineTradeProperties;
  currency?: string;
  processOrdersOnClose?: boolean;
  calcOnOrderFills?: boolean;
}

export type PineWorkerRequest = { kind: 'run'; request: PineRequest } | { kind: 'inspect'; source: string };

export const maxScriptSize = 160_000;

// Preserve the previous effective defaults of each editor. Do not apply to
// existing scripts, presets or loaded source.
export function newStrategySource(name: string, initialCapital: number, overlay: boolean) {
  return `//@version=6
strategy(${JSON.stringify(name)}, overlay=${overlay}, initial_capital=${initialCapital},
    default_qty_type=strategy.fixed, default_qty_value=1, pyramiding=1,
    commission_type=strategy.commission.percent, commission_value=0, slippage=0,
    margin_long=100, margin_short=100, process_orders_on_close=false,
    calc_on_order_fills=false, calc_on_every_tick=false)`;
}
