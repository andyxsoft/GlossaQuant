import { prepareBrowserPage } from './workbench-host';
import { connectWorkspaceStorage } from './workspace-storage';
import { restoreWorkbenchPreferences } from './workbench-preferences';
import { warmStartupMarket } from './market-selection';

async function start() {
  const problem = await prepareBrowserPage();
  if (problem) {
    const { initializeLocale, t } = await import('./i18n');
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    document.body.replaceChildren(message);
    await initializeLocale();
    message.textContent = t({
      invalid: '本机工作台会话无效，请重新使用启动入口打开。',
      occupied: '该屏幕已打开，请切换到对应的标签页。',
      full: '四个屏幕都已打开。请切换到已有标签页，或关闭一屏后刷新。',
    }[problem]);
    return;
  }
  await connectWorkspaceStorage();
  restoreWorkbenchPreferences();
  warmStartupMarket();
  await import('./main');
}

void start();
