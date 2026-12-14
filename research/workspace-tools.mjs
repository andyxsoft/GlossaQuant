import { z } from 'zod';
import { viewTarget } from './view-tools.mjs';

const token=z.string().regex(/^[A-Za-z0-9:_-]{1,128}$/);
const scope=token.describe('从 list_watchlist_scopes 读取的范围 ID。仅股票全市场扫描可用 market。');
const code=z.string().regex(/^\.?[A-Z0-9][A-Z0-9.-]{0,22}\.(US|HK|SH|SZ|SG)$/);
const command={request_id:token,target:viewTarget.unwrap()};
const read={readOnlyHint:true,openWorldHint:false};
const action={destructiveHint:false,openWorldHint:false};
const threshold={condition:z.enum(['above','below','crossesAbove','crossesBelow']),threshold:z.number().finite()};
const filter=z.strictObject({key:z.string().regex(/^[a-z_]{1,30}$/),min:z.number().optional(),max:z.number().optional(),
  signal:z.string().regex(/^[a-z_]{1,40}$/).optional()});
export const workspaceTools={
  preview_watchlist_change:{
    description:'预览一个自选列表或其分组的精确增删和受影响提醒。只提交确认过的完整代码，不可清空列表。',
    inputSchema:z.strictObject({...command,scope_id:scope,section_id:token.optional(),operation:z.enum(['add','remove']),
      symbols:z.array(code).min(1).max(100)}),annotations:read,
  },
  apply_watchlist_change:{
    description:'用原 request_id 提交预览或查询确认结果。移除、批量更改必须等用户在工作台确认，重复提交不会再次写入。',
    inputSchema:z.strictObject({request_id:token,preview_id:token}),annotations:{...action,destructiveHint:true},
  },
  start_screener:{
    description:'启动新扫描并返回 scan_id。每次先读 get_workbench_views，传 target={page_id, expected_view_revision} 及新 request_id。按原条件用 previous_id 指定最后一次完成记录。自选范围不得替换成全市场。Pine 使用库脚本 ID 或 chart:实例 ID。',
    inputSchema:z.strictObject({...command,scan:z.union([
      z.strictObject({kind:z.enum(['stock','pine']),previous_id:token}),
      z.strictObject({kind:z.literal('stock'),scope_id:scope,market:z.enum(['HK','US','CN']),filters:z.array(filter).max(12)}),
      z.strictObject({kind:z.literal('pine'),scope_id:scope,script_id:token,period:z.string().min(2).max(6),refresh:z.boolean().optional()}),
    ])}),annotations:{...action,openWorldHint:true},
  },
  get_screener_scan:{description:'只读查询指定扫描的进度、状态和分页结果。失败与未选中需分开说明。',
    inputSchema:z.strictObject({scan_id:token,offset:z.number().int().nonnegative().optional(),limit:z.number().int().min(1).max(100).optional()}),annotations:read},
  cancel_screener:{description:'只取消指定 scan_id，不改变最后完成的结果。',inputSchema:z.strictObject({scan_id:token}),annotations:action},
  prepare_alert:{
    description:'准备提醒，必须由工作台用户确认才启用。价格为原价，自选为涨跌百分数，主图脚本仅按已确认收盘绘图值。无阈值时先询问。通知沿用本机设置。',
    inputSchema:z.strictObject({...command,frequency:z.enum(['once','repeating']),alert:z.discriminatedUnion('kind',[
      z.strictObject({kind:z.literal('price'),...threshold,threshold:z.number().positive(),symbol:code}),
      z.strictObject({kind:z.literal('watchlist'),...threshold,scope_id:scope,section_id:token.optional()}),
      z.strictObject({kind:z.literal('script'),...threshold,instance_id:token,plot:z.string().trim().min(1).max(128)}),
    ])}),annotations:action,
  },
  get_alert_request:{description:'只读核实提醒请求、用户决定、规则 ID 及启用状态。',inputSchema:z.strictObject({request_id:token}),annotations:read},
};
