import { onLocaleChange, translateLabel } from './i18n';

// A dialog cannot itself enter native fullscreen. Target the player inside it.
export function bindReplayScreen(player: HTMLElement, toggle: HTMLButtonElement) {
  const expanded = () => document.fullscreenElement === player || player.hasAttribute('data-expanded');

  function refresh() {
    const active = expanded();
    toggle.textContent = active ? translateLabel(['退出全屏', 'Exit full screen']) : translateLabel(['全屏', 'Full screen']);
    toggle.setAttribute('aria-pressed', String(active));
  }

  function exit() {
    if (document.fullscreenElement === player) void document.exitFullscreen().catch(refresh);
    player.removeAttribute('data-expanded');
    refresh();
  }

  toggle.onclick = async () => {
    if (expanded()) return exit();
    if (document.fullscreenEnabled && player.requestFullscreen) {
      try {
        await player.requestFullscreen();
        return;
      } catch { /* Embedded web views may restrict native fullscreen. */ }
    }
    if (player.getClientRects().length) player.setAttribute('data-expanded', '');
    refresh();
  };
  document.addEventListener('fullscreenchange', refresh);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !expanded()) return;
    event.preventDefault();
    event.stopPropagation();
    exit();
  }, true);
  onLocaleChange(refresh);
  refresh();
  return exit;
}
