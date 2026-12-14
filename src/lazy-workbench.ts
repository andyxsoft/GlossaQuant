import type { createPineEditor } from './pine-editor';

// A repeated click while a chunk is loading uses the latest opener only.
// Do not keep rejected promises: a transient failure must allow a retry.
export function deferredView<T extends object>(load: () => Promise<T>, failed: () => void) {
  let instance: T | undefined;
  let pending: Promise<T> | undefined;
  function ready() {
    if (instance) return Promise.resolve(instance);
    return pending ??= load().then(view => instance = view).finally(() => { pending = undefined; });
  }
  let requested: ((view: T) => void) | undefined;
  return {
    current: () => instance, ready,
    use(action: (view: T) => void) {
      if (instance) return action(instance);
      const waiting = Boolean(requested);
      requested = action;
      if (waiting) return;
      void ready().then(view => {
        const open = requested;
        requested = undefined;
        open?.(view);
      }, () => {
        requested = undefined;
        failed();
      });
    },
  };
}

export function createDeferredEditor(host: HTMLElement, panel: HTMLElement,
  options: Parameters<typeof createPineEditor>[1], failed: () => void): ReturnType<typeof createPineEditor> {
  let text = '';
  let readOnly = false;
  let focus = false;
  const editor = deferredView(async () => {
    const { createPineEditor } = await import('./pine-editor');
    const view = createPineEditor(host, options);
    view.load(text);
    view.setReadOnly(readOnly);
    observer.disconnect();
    return view;
  }, failed);
  function activate() {
    if (panel.hidden) return;
    editor.use(view => {
      if (focus && !panel.hidden) view.focus();
      focus = false;
    });
  }
  const observer = new MutationObserver(activate);
  observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  activate();
  return {
    load(value, keepHistory) {
      text = value;
      editor.current()?.load(value, keepHistory);
    },
    read(preferred) {
      return editor.current()?.read(preferred) ?? text;
    },
    setReadOnly(value) {
      readOnly = value;
      editor.current()?.setReadOnly(value);
    },
    focus() {
      focus = true;
      activate();
    },
  };
}
