import { connectWorkspaceStorage } from './workspace-storage';
import { restoreWorkbenchPreferences } from './workbench-preferences';
import { warmStartupMarket } from './market-selection';

void connectWorkspaceStorage().then(() => {
  restoreWorkbenchPreferences();
  warmStartupMarket();
  return import('./main');
});
