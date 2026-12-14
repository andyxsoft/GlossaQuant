import type { AlertCondition, AlertFrequency, AlertMonitor } from './alerts-workspace';
import { workbenchHost as desktopBridge } from './workbench-host';
import { createWatchlistAlertsView } from './watchlist-alerts-view';

interface WatchlistAlertScope {
  listId: string;
  sectionId?: string;
  name: string;
}

export interface WatchlistAlertTarget extends WatchlistAlertScope {
  symbols: readonly string[];
}

export interface WatchlistAlertInput extends WatchlistAlertScope {
  condition: AlertCondition;
  threshold: number;
  frequency: AlertFrequency;
  expiresAt?: number | null;
}

export interface WatchlistAlertRule extends WatchlistAlertInput {
  id: number;
  status: 'active' | 'paused' | 'expired' | 'orphaned';
  memberCount: number;
  triggeredMemberCount: number;
  createdAt: number;
  updatedAt: number;
  lastTriggeredAt?: number | null;
}

export interface WatchlistAlertEvent extends WatchlistAlertScope {
  id: number;
  ruleId: number;
  symbol: string;
  condition: AlertCondition;
  changePercent: number;
  threshold: number;
  sourceTimestamp: number;
  triggeredAt: number;
}

export interface WatchlistAlertSnapshot {
  rules: WatchlistAlertRule[];
  events: WatchlistAlertEvent[];
}

export type WatchlistAlertMonitor = AlertMonitor;

export function connectWatchlistAlerts(launcher: HTMLButtonElement, openChart: (event: WatchlistAlertEvent) => void) {
  const bridge = desktopBridge;
  if (!bridge) return;
  const invoke = <T>(command: string, args: Record<string, unknown> = {}) => bridge.core.invoke<T>(command, args);
  let targets: WatchlistAlertTarget[] = [];
  let pending: WatchlistAlertTarget[] | undefined;
  let latestKey: string | undefined;
  let syncing = false;
  let retry: number | undefined;
  let retryDelay = 2_000;
  const view = createWatchlistAlertsView({
    list: () => invoke<WatchlistAlertSnapshot>('list_watchlist_alerts'),
    async create(input) {
      const target = targets.find(({ listId, sectionId }) => listId === input.listId && sectionId === input.sectionId);
      if (!target?.symbols.length) throw new Error('watchlistAlertEmptyTarget');
      return invoke<WatchlistAlertRule>('create_watchlist_alert', { input: { ...input, name: target.name }, symbols: target.symbols });
    },
    pause: (id, paused) => invoke<WatchlistAlertRule>('set_watchlist_alert_paused', { id, paused }),
    remove: (id) => invoke<void>('delete_watchlist_alert', { id }),
    targets: () => targets,
    openChart,
  });

  async function synchronize() {
    if (syncing || !pending) return;
    syncing = true;
    window.clearTimeout(retry);
    retry = undefined;
    const request = pending;
    pending = undefined;
    view.setSyncStatus('pending');
    try {
      await invoke<WatchlistAlertSnapshot>('sync_watchlist_alert_memberships', { targets: request });
      retryDelay = 2_000;
      if (!pending) {
        view.setSyncStatus('ready');
        view.receive();
      }
    } catch {
      if (!pending) {
        pending = request;
        view.setSyncStatus('unavailable');
        retry = window.setTimeout(() => { void synchronize(); }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30_000);
      }
    } finally {
      syncing = false;
      if (pending && retry === undefined) void synchronize();
    }
  }

  function syncTargets(next: WatchlistAlertTarget[]) {
    targets = next.map((target) => ({ ...target, symbols: [...new Set(target.symbols)].sort() }));
    const key = JSON.stringify(targets);
    if (key === latestKey) return;
    latestKey = key;
    pending = targets;
    retryDelay = 2_000;
    void synchronize();
  }

  let monitorEventSeen = false;
  void Promise.allSettled([
    bridge.event.listen<WatchlistAlertEvent>('watchlist-alert-triggered', ({ payload }) => view.receive(payload)),
    bridge.event.listen<WatchlistAlertMonitor>('alert-monitor-status', ({ payload }) => {
      monitorEventSeen = true;
      view.setMonitor(payload);
    }),
    invoke<WatchlistAlertMonitor>('get_alert_monitor_status').then((status) => {
      if (!monitorEventSeen) view.setMonitor(status);
    }),
  ]);
  launcher.hidden = false;
  launcher.addEventListener('click', () => view.open({ opener: launcher }));
  return { syncTargets, open: view.open };
}
