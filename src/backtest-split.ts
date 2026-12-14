// Keep the preferred ratio separate from temporary constraints (settings, narrow windows).
const minReport = 450;
const minScript = 330;
const grip = 14;
export const canSplitReport = (element: HTMLElement) => element.clientWidth >= minReport + minScript + grip;

export function createBacktestSplit(results: HTMLElement, divider: HTMLElement, pane: HTMLElement) {
  let preferred = 40;
  let width = 0;
  let percentage = preferred;
  let pointer: number | undefined;

  function layout() {
    width = results.clientWidth - grip;
    const split = !pane.hidden && canSplitReport(results);
    results.toggleAttribute('data-split', split);
    divider.hidden = !split;
    if (!split) return;
    const min = Math.max(25, minScript * 100 / width);
    const max = Math.min(65, 100 - minReport * 100 / width);
    percentage = Math.max(min, Math.min(max, preferred));
    results.style.setProperty('--script-width', (width * percentage / 100) + 'px');
    divider.setAttribute('aria-valuemin', String(Math.round(min)));
    divider.setAttribute('aria-valuemax', String(Math.round(max)));
    divider.setAttribute('aria-valuenow', String(Math.round(percentage)));
    divider.setAttribute('aria-valuetext', Math.round(percentage) + '%');
  }
  function adjust(value: number) {
    preferred = value;
    layout();
    preferred = percentage;
  }
  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer !== undefined) return;
    pointer = event.pointerId;
    divider.setPointerCapture(pointer);
    divider.focus({ preventScroll: true });
  });
  divider.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer || divider.hidden) return;
    adjust((results.getBoundingClientRect().right - event.clientX - grip / 2) * 100 / width);
  });
  divider.addEventListener('lostpointercapture', () => { pointer = undefined; });
  divider.addEventListener('dblclick', () => { preferred = 40; layout(); });
  divider.addEventListener('keydown', event => {
    switch (event.key) {
      case 'ArrowLeft': adjust(percentage + 2); break;
      case 'ArrowRight': adjust(percentage - 2); break;
      case 'Home': adjust(0); break;
      case 'End': adjust(100); break;
      case 'Enter': preferred = 40; layout(); break;
      default: return;
    }
    event.preventDefault();
  });
  new ResizeObserver(layout).observe(results);
  return layout;
}
