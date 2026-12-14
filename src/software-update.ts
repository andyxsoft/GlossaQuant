import { version } from '../package.json';
import { onLocaleChange, t } from './i18n';
import { workbenchHost as desktopBridge } from './workbench-host';

type UpdateStatus = {
  current: string;
  latest?: string | null;
  checked: boolean;
  checkFailed: boolean;
  installing: boolean;
  installSupported: boolean;
  installFailed: boolean;
};

export function bindSoftwareUpdates(openSettings: () => void) {
  const notice = document.querySelector<HTMLButtonElement>('#show-software-update')!;
  const install = document.querySelector<HTMLButtonElement>('#install-software-update')!;
  const log = document.querySelector<HTMLButtonElement>('#open-software-update-log')!;
  const current = document.querySelector('#software-update-version')!;
  const status = document.querySelector('#software-update-status')!;
  const bridge = desktopBridge?.core;
  let state: UpdateStatus | undefined;
  let requesting = false;
  let requestFailed = false;
  let reading = false;

  function paint() {
    const latest = state?.latest;
    const installing = requesting || state?.installing;
    const failed = requestFailed || state?.installFailed;
    current.textContent = t('当前版本 v{version}', { version: state?.current ?? version });
    notice.hidden = !latest;
    notice.title = latest ? t('{tag} 已发布。升级完成后会重新打开工作台。', { tag: latest }) : '';
    notice.textContent = installing ? t('正在升级') : t('升级 {tag}', { tag: latest ?? '' });
    install.hidden = !latest || !state?.installSupported;
    install.disabled = Boolean(installing);
    log.hidden = !state?.installFailed && !installing;
    status.textContent = installing ? t('正在下载和准备新版。准备完毕后，工作台会自动重开。')
      : failed ? t('升级失败。可查看日志后重试。')
      : latest ? t('{tag} 已发布。升级完成后会重新打开工作台。', { tag: latest })
      : state?.checkFailed ? t('暂时无法检查版本。下次将自动重试。')
      : state?.checked ? t('已是最新版本。')
      : state?.installSupported ? t('正在检查版本。') : '';
  }

  async function refresh() {
    if (!bridge || reading) return;
    reading = true;
    try {
      state = await bridge.invoke<UpdateStatus>('software_update_status', {});
      paint();
    } catch {
      // The old local service closes when the installer is ready to replace it.
    } finally {
      reading = false;
    }
  }

  async function startUpgrade() {
    if (!bridge || !state?.latest || install.disabled) return;
    requesting = true;
    requestFailed = false;
    paint();
    try {
      await bridge.invoke('install_software_update', { tag: state.latest });
      await refresh();
    } catch {
      requestFailed = true;
    } finally {
      requesting = false;
      paint();
    }
  }

  notice.addEventListener('click', () => {
    openSettings();
    void startUpgrade();
  });
  install.addEventListener('click', startUpgrade);
  log.addEventListener('click', () => {
    void bridge?.invoke('open_software_update_log', {}).catch(() => {});
  });

  onLocaleChange(paint);
  paint();
  if (!bridge) return;
  void refresh();
  window.setInterval(() => {
    if (!state?.checked || requesting || state.installing) void refresh();
  }, 2_000);
  window.setInterval(refresh, 60_000);
}
