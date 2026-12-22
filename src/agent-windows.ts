import { browserScreen, type WorkbenchScreen } from './browser-screen';
import { openWorkbenchScreen, workbenchHost } from './workbench-host';
import { viewError, type ViewRequest } from './agent-views';
import { t } from './i18n';

type WindowRequest = { screen: WorkbenchScreen; ready: boolean; authorized: boolean; foreground: boolean;
  reused: boolean; expired: boolean; request_id: string };
type Registration = { authorized: boolean; launch?: string; transferred: boolean; pending: boolean };

function notice(title: string, action: string, onClick: () => Promise<void>) {
  document.getElementById('agent-window-notice')?.remove();
  const bar = document.createElement('div');
  bar.id = 'agent-window-notice';
  bar.setAttribute('role', 'status');
  const button = document.createElement('button');
  button.className = 'button';
  button.textContent = action;
  const dismiss = document.createElement('button');
  dismiss.className = 'button subtle';
  dismiss.textContent = '×';
  dismiss.setAttribute('aria-label', t('关闭'));
  dismiss.onclick = () => bar.remove();
  button.onclick = async () => {
    button.disabled = true;
    try { await onClick(); bar.remove(); }
    catch { button.disabled = false; button.textContent = t('请重试'); }
  };
  bar.append(title, button, dismiss);
  document.body.append(bar);
}

export async function registerAgentWindow() {
  const bridge = workbenchHost;
  if (!browserScreen || !bridge) return;
  const screen = browserScreen;
  let offered = false;
  let retry: number | undefined;
  const update = async () => {
    clearTimeout(retry);
    const state = await bridge.core.invoke<Registration>('register_workbench_screen', {
      screen, foreground: document.hasFocus() && !document.hidden,
    });
    if (state.pending) {
      retry = window.setTimeout(sync, 240);
      return;
    }
    if (state.launch && !offered) {
      offered = true;
      if (state.authorized) {
        notice(t('Agent 正在控制此标签页'), t('撤销控制'), async () => {
          await bridge.core.invoke('set_agent_control', { enabled: false });
        });
      } else {
        notice(t('Agent 请求在此标签页继续'), t('接手并继续'), async () => {
          await bridge.core.invoke('set_agent_control', { enabled: true });
          offered = false;
          await update();
        });
      }
    }
  };
  function sync() { void update().catch(() => { /* Retried on the next connection or focus. */ }); }
  await bridge.event.listen('workbench-request-focus', () => { window.focus(); sync(); });
  await bridge.event.listen('workbench-market-reconnected', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('blur', sync);
  document.addEventListener('visibilitychange', sync);
  await update();
}

export async function screenStatus(request_id?: string) {
  if (!browserScreen || !workbenchHost) return { screens: [], window_request: null };
  return workbenchHost.core.invoke<{screens: {screen: number; occupied: boolean; multiple: boolean}[];
    window_request: WindowRequest | null; follow_new_windows: boolean}>('workbench_screen_status', { request_id });
}

export async function openAgentWindow(args: Extract<ViewRequest,{method:'open_workbench_window'}>['args'],
  check: () => Promise<void>) {
  if (!browserScreen || !workbenchHost) viewError('当前宿主没有工作台多屏能力。');
  const { screen, request_id } = args;
  const { result, ticket, blocked } = await workbenchHost.core.invoke<{
    result: WindowRequest; ticket?: string; blocked?: string;
  }>('reserve_workbench_screen', { screen, request_id });
  if (blocked) return { status: blocked, request_id, ...await screenStatus() };
  if (ticket) {
    await check();
    const launch = () => openWorkbenchScreen(result.screen, ticket);
    try { await launch(); }
    catch {
      notice(t('浏览器未打开新标签页'), t('打开屏幕 {screen}', { screen: result.screen }), launch);
      return { ...result, status: 'user_action_required', next_action: '请点击工作台的打开屏幕按钮，再按原请求号查询。' };
    }
  }
  return { ...result, status: result.expired ? 'expired' : result.ready ? 'reused' : 'submitted',
    next_action: result.ready && !result.foreground ? '请用户切换到目标屏。重新读取并核实授权与焦点后再继续。'
      : '用 get_workbench_views 查询相同 request_id。仅在目标屏已授权、就绪且屏号相符时继续。' };
}
