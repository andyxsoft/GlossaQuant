export function chartSearchKey(event: KeyboardEvent): string | undefined {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey
    || !(event.currentTarget instanceof HTMLElement) || !event.currentTarget.contains(document.activeElement)
    || (event.target instanceof Element && event.target.closest('input, select, textarea, summary, [contenteditable], [role="textbox"], [hidden], [inert]'))
    || document.querySelector('dialog[open]')) return;
  if (/^(?:\p{L}\p{M}*|[./])$/u.test(event.key)) return event.key;
}
