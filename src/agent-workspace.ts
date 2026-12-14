import type { workbenchHost as desktopBridge } from './workbench-host';
import type { ChartSlot } from './multi-chart-layout';

export type AgentChartSlot = 0 | ChartSlot;
interface PageRequest { limit?: number; offset?: number }
import type { ViewRequest, ViewTarget } from './agent-views';

import type { WorkspaceAction } from './agent-actions';
export type AgentRequest = WorkspaceAction | ViewRequest | (ChartRequest & { args: { target?: ViewTarget } }) | AgentReadRequest;
type ListingChoice = {catalog_version:string; symbol:string; previous_symbol?:string};
type ChartRequest =
  | { method: 'open_run' | 'return_to_chart'; args: { run_id: string } }
  | { method: 'set_chart_market'; args: { slot: AgentChartSlot; symbol: string; selection?: ListingChoice; expected_symbol?: string; period: string; trade_sessions?: 'intraday' | 'all' } }
  | { method: 'set_chart_script'; args: { slot: AgentChartSlot; action: 'show' | 'hide'; script_id: string; hide_instance_id?: string } };
type AgentReadRequest =
  | { method:'get_project_context'; args:{target?:ViewTarget} }
  | { method:'open_project'; args:{project_id:string;section?:string;target:ViewTarget} }
  | { method: 'resolve_market_symbol'; args: { query: string; market?: 'US' | 'HK' | 'CN' | 'SG' } }
  | { method: 'prepare_market_sample'; args: { preparation?: 'plan'|'reference'; target?: ViewTarget; selection?: ListingChoice; symbol: string; period?: string; trade_sessions?: 'intraday' | 'all';
    provider?: 'longbridge' | 'tencent' | 'yahoo'; range?: '1M' | '3M' | '6M' | '1Y' | '3Y'; from?: string; through?: string } }
  | { method: 'get_chart_workspace' }
  | { method: 'list_watchlist_scopes'; args: PageRequest }
  | { method: 'read_watchlist'; args: PageRequest & { scope_id?: string } }
  | { method: 'read_screener_result'; args: PageRequest & { kind: 'stock' | 'pine' } }
  | { method: 'list_observations'; args: PageRequest }
  | { method: 'list_pine_scripts'; args: { kind?: 'indicator' | 'strategy'; query?: string; limit?: number; offset?: number } }
  | { method: 'get_pine_script'; args: { script_id: string } }
  | { method: 'save_pine_indicator'; args: { name: string; source: string } }
  | { method: 'import_tradingview_script'; args: { url: string } };

export function agentPage<T>(items: readonly T[], request: PageRequest) {
  // Optional Rust fields arrive as null when a desktop caller omitted them.
  const limit=request.limit??20, offset=request.offset??0;
  return { total: items.length, items: items.slice(offset, offset + limit), limit, offset,
    next_offset: offset + limit < items.length ? offset + limit : null };
}

interface AgentEvent {
  id: number;
  epoch: string;
  expires_at: number;
  request: AgentRequest;
}

export class AgentOperationError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export async function connectAgentWorkspace(bridge: NonNullable<typeof desktopBridge>,
  handle: (request: AgentRequest, check: () => Promise<void>) => unknown, reset:()=>void) {
  let epoch:string|undefined;
  await bridge.event.listen<AgentEvent>('workbench-agent-request', async ({ payload }) => {
    const { id, expires_at, request } = payload;
    async function check() {
      if (Date.now() >= expires_at || !await bridge.core.invoke<boolean>('agent_control_pending', { id })) {
        throw new AgentOperationError('desktop_expired', '工作台请求已过期或本机控制已关闭。');
      }
    }
    let reply: unknown;
    try {
      await check();
      if(epoch && epoch!==payload.epoch) reset();
      epoch=payload.epoch;
      reply = { result: await handle(request, check) };
    } catch (error) {
      reply = { error: { code: error instanceof AgentOperationError ? error.code : 'operation_failed',
        message: (error instanceof Error ? error.message : String(error)).slice(0, 560) } };
    }
    await bridge.core.invoke('agent_control_reply', { id, reply }).catch(() => undefined);
  });
}
