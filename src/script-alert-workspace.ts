import { t } from './i18n';
import type { MarketSelection } from './market-feed';
import { sameMarketSelection } from './market-selection';
import type { PineResult } from './pine';
import type { WorkspaceScript } from './script-configuration';
import type { ScriptAlertCandidate, ScriptAlertEvent, ScriptAlertMonitorState, ScriptAlertRule, ScriptAlertSnapshot } from './script-alerts';
import { createScriptAlertsView } from './script-alerts-view';
import type { WorkbenchHost } from './workbench-host';

interface ScriptAlertPorts {
  bridge: WorkbenchHost;
  scriptAlertLauncher: HTMLButtonElement;
  scripts(): readonly WorkspaceScript[];
  cached: ReadonlyMap<string, PineResult>;
  scriptAlertCandidate(id: string): ScriptAlertCandidate | undefined;
  openChart(selection: MarketSelection): void;
}

// Re-read the chart script and its calculated inputs when a rule is submitted.
export function connectScriptAlerts({ bridge, scriptAlertLauncher, scripts, cached, scriptAlertCandidate, openChart }: ScriptAlertPorts) {
  const invoke = <T>(command: string, args: Record<string, unknown> = {}) => bridge.core.invoke<T>(command, args);
  const list = () => invoke<ScriptAlertSnapshot>('list_script_alerts');
  const view = createScriptAlertsView(scriptAlertLauncher, {
    list,
    async create(draft) {
      const current = scriptAlertCandidate(draft.scriptId);
      const script = scripts().find(({ id }) => id === draft.scriptId);
      const result = cached.get(draft.scriptId);
      if (!current || !script || !result || !sameMarketSelection(current.selection, draft.selection)) {
        throw new Error(t('当前图表或脚本已变更，请重新选取。'));
      }
      const { frequency, expiresAt, realtime } = draft;
      let { condition } = draft;
      const missingCondition = () => new Error(t('当前脚本没有此提醒条件。'));
      switch (condition.kind) {
        case 'plot':
          if (!current.plots.includes(condition.plot)) throw missingCondition();
          break;
        case 'fills':
          if (current.kind !== 'strategy') throw missingCondition();
          break;
        case 'alertcondition': {
          const id = condition.conditionId;
          const definition = current.alertConditions?.find((item) => item.id === id);
          if (!definition) throw missingCondition();
          condition = { ...condition, title: definition.title };
          break;
        }
        case 'alertCalls':
          if (!current.hasAlertCalls || (condition.includeFills && current.kind !== 'strategy')) throw missingCondition();
          break;
      }
      const rule = await invoke<ScriptAlertRule>('create_script_alert', { input: {
        market: current.selection, scriptName: script.name, source: script.source,
        inputs: Object.fromEntries(result.inputs.map(({ id, value }) => [id, value])), condition, frequency, expiresAt, realtime,
      } });
      monitor.refresh();
      return rule;
    },
    async pause(id, paused) {
      await invoke('set_script_alert_paused', { id, paused });
      monitor.refresh();
    },
    async remove(id) {
      await invoke('delete_script_alert', { id });
      monitor.refresh();
    },
    chartScripts: () => scripts().flatMap(({ id }) => scriptAlertCandidate(id) ?? []),
    notificationsEnabled: () => invoke<boolean>('get_alert_notifications_enabled'),
    requestNotifications: (enabled) => invoke<boolean>('set_alert_notifications_enabled', { enabled }),
    openChart,
  });
  const monitor = {
    refresh: () => {
      void invoke<ScriptAlertMonitorState>('get_script_alert_monitor_status')
        .then(state => view.setMonitor(state), () => view.setMonitor('unavailable'));
      view.receive();
    },
  };
  void bridge.event.listen<ScriptAlertMonitorState>('script-alert-monitor-status', ({ payload }) => view.setMonitor(payload))
    .catch(() => console.warn('Unable to initialize script alert status'));
  void bridge.event.listen('script-alert-monitor-changed', () => view.receive())
    .catch(() => console.warn('Unable to initialize script alert history events'));
  void bridge.event.listen<ScriptAlertEvent>('script-alert-triggered', ({ payload }) => view.receive(payload))
    .catch(() => console.warn('Unable to initialize script alert events'));
  return { view, monitor };
}
