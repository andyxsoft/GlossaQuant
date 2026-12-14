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

export interface StrategyResult {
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
  inputs: PineInput[];
  tradeProperties: PineTradeProperties;
  currency?: string;
  processOrdersOnClose?: boolean;
  calcOnOrderFills?: boolean;
}

export type PineWorkerRequest = { kind: 'run'; request: PineRequest } | { kind: 'inspect'; source: string };

export const maxScriptSize = 160_000;
