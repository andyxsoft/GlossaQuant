import { createAlertsWorkspace, type AlertEvent, type AlertMonitor, type AlertSnapshot, type AlertsOptions } from './alerts-workspace';
import { workbenchHost as desktopBridge } from './workbench-host';

export function connectDesktopAlerts(launcher: HTMLButtonElement, options: Pick<AlertsOptions, 'readMarket' | 'pickSymbol' | 'openChart'>) {
  const bridge = desktopBridge;
  if (!bridge) return;
  launcher.hidden = false;
  const invoke = <T>(command: string, args: Record<string, unknown> = {}) => bridge.core.invoke<T>(command, args);
  const alerts = createAlertsWorkspace(launcher, {
    ...options,
    list: () => invoke<AlertSnapshot>('list_alerts'),
    create: (input) => invoke('create_alert', { input }),
    update: (id, input) => invoke('update_alert', { id, input }),
    pause: (id, paused) => invoke('set_alert_paused', { id, paused }),
    remove: (id) => invoke('delete_alert', { id }),
    notificationsEnabled: () => invoke<boolean>('get_alert_notifications_enabled'),
    requestNotifications: (enabled = true) => invoke<boolean>('set_alert_notifications_enabled', { enabled }),
  });
  let monitorReceived = false;
  void Promise.allSettled([
    bridge.event.listen<AlertEvent>('alert-triggered', ({ payload }) => alerts.receive(payload)),
    bridge.event.listen<AlertMonitor>('alert-monitor-status', ({ payload }) => {
      monitorReceived = true;
      alerts.setMonitor(payload);
    }),
    invoke<AlertMonitor>('get_alert_monitor_status').then((status) => {
      if (!monitorReceived) alerts.setMonitor(status);
    }),
  ]).then((results) => {
    if (results.some((result) => result.status === 'rejected')) console.warn('Unable to initialize desktop alert events');
  });
  return alerts;
}
