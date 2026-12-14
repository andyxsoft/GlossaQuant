import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9:_-]{1,128}$/);
const slot = z.number().int().min(0).max(3);
const target = {
  page_id: id.describe('get_workbench_views 返回的当前授权页身份，不能用屏号代替。'),
  expected_view_revision: z.number().int().positive().describe('操作前读取的 view_revision，冲突时应重新读取。'),
};
export const viewTarget = z.strictObject(target).optional();
const command = { ...target, request_id: id.describe('每次新动作使用唯一请求号，超时重试沿用原号。') };
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('focus'), slot }),
  z.strictObject({ kind: z.literal('pane'), slot, pane_id: id, state: z.enum(['focused','collapsed','expanded']) }),
  z.strictObject({ kind: z.literal('layout'), mode: z.enum(['single','columns','rows','grid']) }),
  z.strictObject({ kind: z.literal('link'), symbol: z.boolean().optional(), period: z.boolean().optional(),
    range: z.boolean().optional(), crosshair: z.boolean().optional() }).refine(a => Object.keys(a).length > 1),
  z.strictObject({ kind: z.literal('panel'), panel: z.enum(['watchlist','indicators','pine','backtest']),
    visible: z.boolean(), position: z.enum(['left','right','bottom']).optional(),
    fraction: z.number().min(.1).max(.9).optional() }).refine(a =>
      (!a.position || a.panel === 'backtest') && (a.visible || (!a.position && !a.fraction))),
  z.strictObject({ kind: z.literal('report'), tab: z.enum(['performance','trades','details']).optional() }),
  z.strictObject({ kind: z.literal('range'), slot, bars: z.number().int().min(1).max(30000) }),
]);
const local = { openWorldHint: false, destructiveHint: false };
export const viewTools = {
  get_workbench_views: {
    description: '读取授权页屏号、网格实际方位、图槽、指标窗格、面板、回测视图、可用动作与恢复凭据。request_id 可查开窗进度。',
    inputSchema: z.strictObject({ request_id: id.optional() }), annotations: { ...local, readOnlyHint: true },
  },
  open_workbench_window: {
    description: '安装版浏览器打开新的工作台窗口用 next，指定第几屏用 1 至 4。区分页面就绪、前台焦点与许可。未核对目标页前禁止在原页继续。',
    inputSchema: z.strictObject({ ...command, screen: z.union([z.literal('next'), z.number().int().min(1).max(4)]) }),
    annotations: local,
  },
  set_workbench_view: {
    description: '放大图用 focus，独立窗格用 pane，最大化已有回测用 report，最近 N 根用 range，面板显隐/停靠用 panel。同窗分图用 layout，明确改变全局联动用 link。布局和联动按手动偏好保存，其余可临时还原。',
    inputSchema: z.strictObject({ ...command, action }), annotations: local,
  },
  restore_workbench_view: {
    description: '凭当前 restore_id 恢复最近一层临时展示，session 恢复该页可连续恢复的层。退出历史归档另用 return_to_chart。',
    inputSchema: z.strictObject({ ...command, restore_id: id, scope: z.enum(['last','session']).optional() }), annotations: local,
  },
};
