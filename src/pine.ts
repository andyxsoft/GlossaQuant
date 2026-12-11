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

export interface StrategyResult {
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
  tickSize?: number;
  tradeProperties?: PineTradeProperties;
  warmupBars?: number;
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

export function runPine(dataset: Dataset, source: string, inputs?: Record<string, PineInputValue>, signal?: AbortSignal,
  options?: Pick<PineRequest, 'confirmedBars'> & { reuseWorker?: boolean }): Promise<PineResult> {
  return requestPineWorker({ kind: 'run', request: { dataset, source, inputs, confirmedBars: options?.confirmedBars } }, signal, options?.reuseWorker);
}

export function inspectPineStrategy(source: string, signal?: AbortSignal): Promise<PineStrategyInspection> {
  return requestPineWorker({ kind: 'inspect', source }, signal);
}

let idleChartWorker: { worker: Worker; timer: number } | undefined;

function takeChartWorker() {
  const idle = idleChartWorker;
  if (!idle) return;
  idleChartWorker = undefined;
  window.clearTimeout(idle.timer);
  return idle.worker;
}

function keepChartWorker(worker: Worker) {
  takeChartWorker()?.terminate();
  const timer = window.setTimeout(() => {
    idleChartWorker = undefined;
    worker.terminate();
  }, 30_000);
  idleChartWorker = { worker, timer };
}

function requestPineWorker<Result>(request: PineWorkerRequest, signal?: AbortSignal, reusable = false): Promise<Result> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = (reusable ? takeChartWorker() : undefined)
      ?? new Worker(new URL('./pine.worker.ts', import.meta.url), { type: 'module' });
    const timer = window.setTimeout(() => {
      finish();
      reject(new Error('脚本运行超时，请缩短数据范围或简化脚本'));
    }, 8_000);

    function finish(reuse = false) {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (reusable && reuse) keepChartWorker(worker);
      else worker.terminate();
    }

    function abort() {
      finish();
      reject(signal?.reason);
    }

    signal?.addEventListener('abort', abort, { once: true });

    worker.onmessage = ({ data }: MessageEvent<{ result: Result } | { error: string }>) => {
      if ('error' in data) {
        finish();
        reject(new Error(data.error));
      } else {
        finish(true);
        resolve(data.result);
      }
    };
    worker.onerror = () => {
      finish();
      reject(new Error('本地 Pine 运行器启动失败'));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('本地 Pine 运行器无法返回结果'));
    };
    try { worker.postMessage(request); }
    catch (error) {
      finish();
      reject(error);
    }
  });
}
