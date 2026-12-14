import { agentScriptMatch } from './agent-market';
import { AgentOperationError, agentPage, type AgentRequest, type AgentChartSlot } from './agent-workspace';
import { pineSourceBlocker } from './pine-runtime-source';
import { parseTradingViewScriptUrl, pineScriptKind, type PublishedScript } from './script-import';
import { saveLibraryEntry, type LibraryEntry } from './script-library';

type ScriptRequest = Extract<AgentRequest, { method: 'list_pine_scripts' | 'get_pine_script' | 'save_pine_indicator' |
  'import_tradingview_script' | 'set_chart_script' }>;
type Check = () => Promise<void>;

interface ScriptPorts {
  catalog(): LibraryEntry[];
  scriptCatalogEntry(id: string): LibraryEntry | undefined;
  rememberLibraryEntry(entry: LibraryEntry): void;
  fetchPublished(id: string): Promise<PublishedScript>;
  canEdit(slot: Exclude<AgentChartSlot, 0>): boolean;
  hasInstance(slot: AgentChartSlot, id: string): boolean;
  hideAgentChartScript(slot: AgentChartSlot, id: string): Promise<boolean>;
  showAgentChartScript(slot: AgentChartSlot, entry: LibraryEntry, check: Check): Promise<{ instance_id: string; persisted: boolean }>;
  checkAgentWorkspace(): void;
  exclusively<T>(work: () => Promise<T>): Promise<T>;
}

function describeAgentScript(entry: LibraryEntry) {
  return { script_id: entry.id, name: entry.name, kind: entry.kind ?? null, builtin: Boolean(entry.builtin),
    source_url: entry.sourceUrl ?? null, author: entry.author ?? null, license: entry.license ?? null,
    source_access: entry.source.trim() ? 'available' : entry.sourceAccess ?? 'unknown' };
}

export function agentCompatibility(entry: LibraryEntry) {
  return entry.source.trim() ? pineSourceBlocker(entry.source) ?? null : null;
}

export function createAgentScripts({ catalog, scriptCatalogEntry, rememberLibraryEntry, fetchPublished, canEdit,
  hasInstance, hideAgentChartScript, showAgentChartScript, checkAgentWorkspace, exclusively }: ScriptPorts) {
  async function importAgentScript(raw: string, check: () => Promise<void>) {
    const item = parseTradingViewScriptUrl(raw);
    if (!item) throw new AgentOperationError('invalid_publication', '请输入公开的 TradingView 脚本发布链接。');
    const id = `tv:${item.id}`;
    const existing = scriptCatalogEntry(id);
    if (existing?.source || existing?.sourceAccess) {
      return { ...describeAgentScript(existing), compatibility_issue: agentCompatibility(existing), reused: true };
    }
    let published: PublishedScript;
    let fetchStatus = 'ok';
    try {
      published = await fetchPublished(item.id);
    } catch (error) {
      const reason = typeof error === 'string' ? error : '';
      if (!['sourceUnavailable', 'networkError', 'unexpectedResponse', 'sourceTooLarge'].includes(reason)) {
        throw new AgentOperationError('publication_error', reason || '无法获取 TradingView 发布。');
      }
      fetchStatus = reason;
      published = { name: existing?.name ?? `TradingView ${item.id}`, source: '' };
    }
    await check();
    const entry = await saveLibraryEntry({ ...published, id, sourceUrl: item.url });
    rememberLibraryEntry(entry);
    return { ...describeAgentScript(entry), compatibility_issue: agentCompatibility(entry), fetch_status: fetchStatus, reused: false };
  }

  return async function scripts(request: ScriptRequest, check: Check) {
    switch (request.method) {
      case 'list_pine_scripts': {
        const { kind, limit = 20, offset = 0 } = request.args;
        const query = request.args.query?.trim() ?? '';
        const entries = catalog().flatMap((entry) => {
          if (kind && entry.kind !== kind) return [];
          const match = agentScriptMatch(entry, query);
          return match ? [{ ...describeAgentScript(entry), match }] : [];
        });
        const rank = { id: 0, exact: 1, partial: 2 };
        if (query) entries.sort((a, b) => rank[a.match] - rank[b.match]);
        const page = agentPage(entries, { limit: limit ?? 20, offset: offset ?? 0 });
        return { scripts: page.items, total: page.total, next_offset: page.next_offset };
      }
      case 'get_pine_script': {
        const entry = scriptCatalogEntry(request.args.script_id);
        if (!entry) throw new AgentOperationError('script_not_found', '脚本库里找不到该 ID。');
        return { ...describeAgentScript(entry), source: entry.source || null, compatibility_issue: agentCompatibility(entry) };
      }
      case 'save_pine_indicator':
        checkAgentWorkspace();
        return exclusively(async () => {
          const { name, source: code } = request.args;
          if (pineScriptKind(code) !== 'indicator') throw new AgentOperationError('invalid_indicator', '需要一份完整的 Pine 指标源码。');
          const entry = await saveLibraryEntry({ id: `local:${crypto.randomUUID()}`, name: name.trim(), source: code, kind: 'indicator' });
          rememberLibraryEntry(entry);
          return { ...describeAgentScript(entry), compatibility_issue: agentCompatibility(entry) };
        });
      case 'set_chart_script': {
        checkAgentWorkspace();
        const { slot, action, script_id, hide_instance_id } = request.args;
        if (slot !== 0 && !canEdit(slot)) {
          throw new AgentOperationError('chart_unavailable', '目标副图当前不可修改。');
        }
        return exclusively(async () => {
          if (action === 'hide') return { slot, instance_id: script_id, visible: false, persisted: await hideAgentChartScript(slot, script_id) };
          const entry = scriptCatalogEntry(script_id);
          if (!entry) throw new AgentOperationError('script_not_found', '脚本库里找不到该 ID。');
          if (hide_instance_id && !hasInstance(slot, hide_instance_id)) {
            throw new AgentOperationError('script_not_found', '目标图表找不到需替换的脚本实例。');
          }
          const result = await showAgentChartScript(slot, entry, check);
          let hidden: string | null = null;
          if (hide_instance_id && result.instance_id !== hide_instance_id) {
            await check();
            result.persisted = (await hideAgentChartScript(slot, hide_instance_id)) && result.persisted;
            hidden = hide_instance_id;
          }
          return { slot, ...result, visible: true, hidden_instance_id: hidden };
        });
      }
      case 'import_tradingview_script':
        checkAgentWorkspace();
        return exclusively(() => importAgentScript(request.args.url, check));
    }
  };
}
