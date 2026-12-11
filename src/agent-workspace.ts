import type { desktopBridge } from './market-feed';
import type { ChartSlot } from './multi-chart-layout';

export type AgentChartSlot = 0 | ChartSlot;
interface PageRequest { limit?: number; offset?: number }
export type AgentRequest =
  | { method: 'get_chart_workspace' }
  | { method: 'list_watchlist_scopes'; args: PageRequest }
  | { method: 'read_watchlist'; args: PageRequest & { scope_id?: string } }
  | { method: 'read_screener_result'; args: PageRequest & { kind: 'stock' | 'pine' } }
  | { method: 'list_observations'; args: PageRequest }
  | { method: 'set_chart_market'; args: { slot: AgentChartSlot; symbol: string; period: string; trade_sessions?: 'intraday' | 'all' } }
  | { method: 'list_pine_scripts'; args: { kind?: 'indicator' | 'strategy'; query?: string; limit?: number; offset?: number } }
  | { method: 'get_pine_script'; args: { script_id: string } }
  | { method: 'save_pine_indicator'; args: { name: string; source: string } }
  | { method: 'set_chart_script'; args: { slot: AgentChartSlot; action: 'show' | 'hide'; script_id: string; hide_instance_id?: string } }
  | { method: 'import_tradingview_script'; args: { url: string } }
  | { method: 'open_run'; args: { run_id: string } };

export function agentPage<T>(items: readonly T[], { limit = 20, offset = 0 }: PageRequest) {
  return { total: items.length, items: items.slice(offset, offset + limit), limit, offset,
    next_offset: offset + limit < items.length ? offset + limit : null };
}

interface AgentEvent {
  id: number;
  expires_at: number;
  request: AgentRequest;
}

export class AgentOperationError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export async function connectAgentWorkspace(bridge: NonNullable<typeof desktopBridge>,
  handle: (request: AgentRequest, check: () => Promise<void>) => unknown) {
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
      reply = { result: await handle(request, check) };
    } catch (error) {
      reply = { error: { code: error instanceof AgentOperationError ? error.code : 'operation_failed',
        message: (error instanceof Error ? error.message : String(error)).slice(0, 560) } };
    }
    await bridge.core.invoke('agent_control_reply', { id, reply }).catch(() => undefined);
  });
}
