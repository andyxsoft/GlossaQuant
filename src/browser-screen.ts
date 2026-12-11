export const workbenchScreens = [1, 2, 3, 4] as const;
export type WorkbenchScreen = (typeof workbenchScreens)[number];

export function screenFromSearch(search: string): WorkbenchScreen {
  const screen = new URLSearchParams(search).get('screen');
  return workbenchScreens.find(number => String(number) === screen) ?? 1;
}

export const browserScreen = typeof document !== 'undefined'
  && document.querySelector('meta[name="workbench-local-service"]')
  ? screenFromSearch(location.search)
  : undefined;
