import { AgentOperationError } from './agent-workspace';
import { invokeResearch } from './research-client';
import type { ProjectPage } from './project-view';

type Controller = {
  dialog: HTMLDialogElement;
  read: () => {
    open: boolean;
    project_id?: string;
    revision?: number;
    section?: string;
    editing?: boolean;
    generation?: number;
  };
  open: (project: string, section: string) => Promise<void>;
};
let current: Controller | undefined;
export function registerProjects(controller: Controller) {
  current = controller;
}
export function readProjects() {
  return current?.read() ?? { open: false };
}
export async function showProject(
  args: { project_id: string; section?: string },
  check: () => Promise<void>,
  guard: (dialog: HTMLDialogElement) => void,
) {
  const ui = current;
  if (!ui) throw new AgentOperationError('workspace_locked', '项目面板尚未就绪。');
  const before = ui.read();
  const validate = () => {
    guard(ui.dialog);
    const state = ui.read();
    if (state.editing || state.generation !== before.generation || state.open !== before.open)
      throw new AgentOperationError('workspace_locked', '项目已切换或仍有编辑。请先处理当前内容。');
  };
  validate();
  await invokeResearch<ProjectPage>('get_research_project', { project_id: args.project_id, section: 'assets' });
  await check();
  validate();
  await ui.open(args.project_id, args.section ?? 'activity');
  const after = ui.read();
  if (
    !after.open ||
    after.project_id !== args.project_id ||
    !after.revision ||
    after.section !== (args.section ?? 'activity')
  )
    throw new AgentOperationError('workspace_locked', '未能确认项目视图，请重新读取项目上下文。');
  return after;
}
