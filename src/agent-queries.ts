import { resolveAgentSymbol } from './agent-market';
import { AgentOperationError, agentPage, type AgentRequest } from './agent-workspace';
import type { createPineScreenerView } from './pine-screener-view';
import type { ScriptAlertSnapshot } from './script-alerts';
import type { createStockScreener } from './stock-screener';
import type { createWatchlist } from './watchlist';
import { workbenchHost as desktopBridge } from './workbench-host';

type Query = Extract<AgentRequest, { method: 'resolve_market_symbol' | 'list_watchlist_scopes' |
  'read_watchlist' | 'read_screener_result' | 'list_observations' }>;

interface QuerySources {
  watchlist: Pick<ReturnType<typeof createWatchlist>, 'researchScopes' | 'agentState'>;
  stock(): ReturnType<ReturnType<typeof createStockScreener>['researchResult']> | undefined;
  pine(): ReturnType<ReturnType<typeof createPineScreenerView>['researchResult']> | undefined;
}

// Read the latest completed result without loading or starting either screener.
export function createAgentQueries({ watchlist, stock, pine }: QuerySources) {
  return async function query(request: Query, check: () => Promise<void>) {
    switch (request.method) {
      case 'resolve_market_symbol':
        return resolveAgentSymbol(request.args, watchlist.researchScopes().scopes.flatMap(scope => scope.symbols));
      case 'list_watchlist_scopes': {
        const { active, scopes } = watchlist.researchScopes();
        const { groups } = watchlist.agentState();
        return { active_scope_id: active, ...agentPage(scopes.map(({ id, name, symbols }) =>
          ({ id, name, symbol_count: symbols.length,
            sections: groups.find(group => 'watchlist:' + group.id === id)?.sections?.map(({ id, name }) => ({ id, name })) })), request.args) };
      }
      case 'read_watchlist': {
        const { active, scopes } = watchlist.researchScopes();
        const scope = scopes.find(item => item.id === (request.args.scope_id ?? active));
        if (!scope) throw new AgentOperationError('watchlist_scope_not_found', '找不到指定的自选范围。');
        return { scope_id: scope.id, name: scope.name, ...agentPage(scope.symbols.map(({ symbol, name, assetKind }) =>
          ({ symbol, name, asset_kind: assetKind })), request.args) };
      }
      case 'read_screener_result': {
        const { kind } = request.args;
        if (kind === 'stock') {
          const snapshot = stock();
          if (!snapshot?.result) return { kind, view_status: snapshot?.view_status ?? (desktopBridge ? 'empty' : 'unavailable'), result: null };
          const { page, ...completed } = snapshot.result;
          const { rows, ...provider } = page;
          return { kind, view_status: snapshot.view_status, result: { ...completed, provider, ...agentPage(rows, request.args) } };
        }
        const snapshot = pine();
        if (!snapshot?.result) return { kind, view_status: snapshot?.view_status ?? (desktopBridge ? 'empty' : 'unavailable'), result: null };
        const { scan, ...completed } = snapshot.result;
        const inputs = scan.inputs.map(({ id, title, value }) => ({ id, title, value }));
        const rows = scan.rows.map(({ symbol, warnings, error, ...item }) => ({
          ...item, symbol: symbol.symbol, name: symbol.name, warnings: warnings.slice(0, 10).map(value => value.slice(0, 520)),
          ...(error && { error: error.slice(0, 520) }),
        }));
        return { kind, view_status: snapshot.view_status, result: { ...completed, inputs, columns: scan.columns, ...agentPage(rows, request.args) } };
      }
      case 'list_observations': {
        if (!desktopBridge) throw new AgentOperationError('desktop_unavailable', '本机观察服务不可用。');
        const [snapshot, monitor] = await Promise.all([
          desktopBridge.core.invoke<ScriptAlertSnapshot>('list_script_alerts', {}),
          desktopBridge.core.invoke<string>('get_script_alert_monitor_status', {}),
        ]);
        await check();
        const rules = snapshot.rules.filter(rule => rule.draftOrigin).map(rule => ({
          rule_id: rule.id, name: rule.scriptName, status: rule.status, revision: rule.revision,
          market: rule.market, origin: rule.draftOrigin, last_bar_time: rule.lastBarTime ?? null,
          created_at: rule.createdAt, updated_at: rule.updatedAt, last_triggered_at: rule.lastTriggeredAt ?? null,
        }));
        return { monitor_status: monitor, ...agentPage(rules, request.args) };
      }
    }
  };
}
