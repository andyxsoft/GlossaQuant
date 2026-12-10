import { connectWorkspaceStorage } from './workspace-storage';

void connectWorkspaceStorage().then(() => import('./main'));
