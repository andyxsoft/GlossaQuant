import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DesktopError } from './agent-desktop.mjs';
import { runMarketBacktest } from './agent-backtest.mjs';

function fail(code, message) { throw new DesktopError(code, message); }
const conflict = () => fail('evidence_conflict','预留的产物与已保存的证据不一致，请核对原工作区。');
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => hash(JSON.stringify(value ?? null, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:a>b?1:0)) : item));
const names = {snap:'snapshot_id',draft:'draft_id',run:'run_id'};
const final = new Set(['completed','direction_mismatch']);

// A separate, workspace-local journal. The lease covers one phase at a time. No DB lock spans
// client IO, market preparation, the Pine worker, or preparing the staging directory.
export function createMarketTasks({dataDir, desktop, dispatch, service, inspect, now=Date.now, lease=90000, fault}) {
  const root = join(dataDir,'research');
  const path = join(root,'market-tasks.sqlite3');
  function transaction(write, work) {
    if (!existsSync(path) && !write) return work(null);
    if (write) {
      mkdirSync(root,{mode:0o700,recursive:true});
      try { closeSync(openSync(path,'wx',0o600)); } catch (e) { if (e.code!=='EEXIST') throw e; }
    }
    if (!lstatSync(path).isFile() || lstatSync(root).isSymbolicLink()) conflict();
    const db = new DatabaseSync(path);
    try {
      db.exec('PRAGMA busy_timeout=5000');
      if (write) db.exec('BEGIN IMMEDIATE');
      if (write) db.exec('CREATE TABLE IF NOT EXISTS market_tasks_v1 (id TEXT PRIMARY KEY, updated INTEGER, state TEXT NOT NULL)');
      const value = work(db);
      if (write) db.exec('COMMIT');
      return value;
    } finally { db.close(); }
  }
  function decode(db,id) {
    const row=db?.prepare('SELECT state FROM market_tasks_v1 WHERE id=?').get(id);
    if (!row) return;
    const t=JSON.parse(row.state);
    if (t.id!==id || digest(t.input)!==t.digest || digest(t.pins)!==t.pin_hash) conflict();
    return t;
  }
  function save(db,t) {
    t.updated=now();
    t.pin_hash=digest(t.pins);
    db.prepare('INSERT OR REPLACE INTO market_tasks_v1 (id,updated,state) VALUES(?,?,?)').run(t.id,t.updated,JSON.stringify(t));
  }
  function actual(t) {
    return t.status==='running' && t.until<=now() ? (t.stop?'stopped':'interrupted')
      : t.status==='running' && t.stop ? 'stopping' : t.status;
  }
  function describe(t,detail=true) {
    if (!t) fail('task_not_found','此工作区没有该请求。');
    const status=actual(t);
    const {instrument, strategy, plan, inputs}=t.pins;
    const ids=Object.fromEntries(Object.keys(t.done).map(k=>[names[k],t.ids[k]]));
    return {request_id:t.id,status,stage:t.stage,updated_at:new Date(t.updated).toISOString(),generation:t.generation,
      ...ids, ...(strategy?.draft_id && {draft_id:strategy.draft_id,revision:strategy.revision}),
      symbol:instrument?.symbol, period:plan?.requested.period, error:t.error,
      ...(detail && {requested:plan?.requested, source_hash:strategy?.source && hash(strategy.source),
        parameters:inputs?.parameters, result:t.result}),
      next_action: final.has(status) ? '按原 run_id 查看报告，禁止重复计算。'
        : status==='running'||status==='stopping' ? '只查询此请求的进度。'
        : status==='needs_selection' ? '核对候选，条件改变请使用新请求号。' : '核对原因后仅在明确要求时继续此任务。'};
  }
  function get({request_id}) { return transaction(false,db=>describe(decode(db,request_id))); }
  function list({offset=0,limit=20}={}) {
    return transaction(false,db=>{
      const total=db?.prepare('SELECT count(*) AS n FROM market_tasks_v1').get().n ?? 0;
      const rows=db?.prepare('SELECT id FROM market_tasks_v1 ORDER BY updated DESC,id LIMIT ? OFFSET ?').all(limit,offset) ?? [];
      return {total,offset,limit,tasks:rows.map(row=>describe(decode(db,row.id),false))};
    });
  }
  function stop({request_id}) {
    return transaction(true,db=>{
      const t=decode(db,request_id);
      if (!t || final.has(t.status)) return describe(t);
      t.stop=true;
      if (actual(t)!=='stopping') t.status='stopped';
      save(db,t);
      return describe(t);
    });
  }
  async function start(args,resume=false) {
    const {request_id:id,background=false,...input}=args;
    const claim=transaction(true,db=>{
      let t=decode(db,id);
      if (!resume && t && digest(input)!==t.digest) fail('request_conflict','同一请求号对应其他条件，请先查询原任务。');
      if (resume && !t) fail('task_not_found','此工作区没有该请求。');
      if (t && (!resume || t.status==='running' && t.until>now() || final.has(t.status))) {
        return {response: !resume && final.has(t.status) ? {...t.result, request_id:id,replayed:true} : describe(t)};
      }
      if (!t) {
        const created=now();
        const ids=Object.fromEntries(Object.keys(names).map(k=>[k,k+'_'+created+'_'+randomUUID()]));
        t={id,ids,input,digest:digest(input),created,generation:0,pins:{},done:{},proofs:{},stage:'baseline'};
      }
      if (resume && args.target) t.target=args.target;
      t.generation++;
      Object.assign(t,{status:'running',until:now()+lease,stop:false,error:null});
      save(db,t);
      return {t};
    });
    if (claim.response) return claim.response;
    const running=execute(claim.t);
    if (background) {
      void running.catch(()=>{}); // Reported by task status or lease expiry if the process exits.
      return {...describe(claim.t),execution_host:'mcp_process'};
    }
    return running;
  }

  async function execute(initial) {
    const {id,generation,ids}=initial;
    function change(work, boundary=false) {
      const result=transaction(true,db=>{
        const t=decode(db,id);
        if (!t || t.generation!==generation || t.status!=='running' || t.until<=now())
          fail('lease_expired','执行权已过期，旧执行者不能提交结果。');
        if (boundary && t.stop) fail('task_stopped','已停在阶段边界。');
        const value=work(t);
        t.until=now()+lease;
        save(db,t);
        return value;
      });
      return result;
    }
    const stage=key=>change(t=>{ t.stage=key; },true);
    async function pin(key,work) {
      const existing=change(t=>{t.stage=key;return t.pins[key];},true);
      if (existing!==undefined) return existing;
      const value=await work();
      if (!value?.status || value.status==='resolved') change(t=>{t.pins[key]=value;});
      return value;
    }
    const publication={
      identity(k) {
        return {id:ids[k],created_at:new Date(initial.created).toISOString()};
      },
      commit(artifact,files,publish) {
        const k=artifact===ids.snap?'snap':'run';
        if (ids[k]!==artifact) conflict();
        const proof=Object.fromEntries(Object.entries(files).map(([name,item])=>[name,hash(JSON.stringify(item))]));
        change(t=>{t.proofs[k]=proof;});
        fault?.(k,'before');
        change(()=>publish());
        fault?.(k,'after');
      },
      insertDraft(artifact,insert) {
        if (artifact!==ids.draft) conflict();
        fault?.('draft','before');
        const result=change(()=>insert());
        fault?.('draft','after');
        return result;
      },
    };
    const writer=service(publication);
    async function recover(k) {
      const t=change(t=>t);
      const artifact=ids[k];
      if (!new RegExp('^'+k+'_[0-9]{13}_[a-f0-9-]{36}$').test(artifact)) conflict();
      if (k==='draft') {
        let row;
        try { row=await dispatch('get_draft',{draft_id:artifact,revision:1}); }
        catch(e) { if (e.code==='strategyDraftNotFound' && !t.done.draft) return; conflict(); }
        if (row.draft_id!==artifact || row.source!==t.pins.strategy.source ||
          (row.base_run_id ?? undefined)!==t.input.base_run_id ||
          digest(row.parameters)!==digest(t.input.base_run_id ? t.pins.strategy.parameters : t.pins.inputs.parameters)) conflict();
        return row;
      }
      const dir=join(root,k==='snap'?'snapshots':'runs',artifact);
      if (!existsSync(dir)) { if (t.done[k]) conflict(); return; }
      if (!lstatSync(dir).isDirectory()) conflict();
      let summary;
      for (const name of ['summary.json',k==='snap'?'snapshot.json':'run.json']) {
        const file=join(dir,name);
        if (!existsSync(file) || !lstatSync(file).isFile()) conflict();
        const bytes=readFileSync(file);
        if (hash(bytes)!==t.proofs[k]?.[name]) conflict();
        if (name==='summary.json') summary=JSON.parse(bytes);
      }
      if (summary[names[k]]!==artifact || (k==='run' && summary.snapshot_id!==ids.snap)) conflict();
      return summary;
    }
    async function artifact(k,method,payload) {
      stage(k);
      let value=await recover(k);
      if (!value) {
        stage(k);
        await writer(method,payload);
        value=await recover(k);
        if (!value) conflict();
      }
      change(t=>{t.done[k]=true;});
      fault?.(k,'receipt');
      return value;
    }
    const target=async()=>initial.target ?? initial.input.target ?? pin('page',async()=>{
      const view=await desktop('get_workbench_views',{});
      return {page_id:view.page_id,expected_view_revision:view.view_revision};
    });
    const task={
      stage,pin,
      async sample(args) {
        const plan=await pin('plan',async()=>desktop('prepare_market_sample',{...args,target:await target(),preparation:'plan'}));
        const {requested}=plan;
        const reference=await pin('reference',async()=>desktop('prepare_market_sample',{
          ...args,...requested,range:undefined, target:await target(),preparation:'reference'}));
        if (['symbol','provider','period','trade_sessions','from','through'].some(key=>requested[key]!==reference.requested[key]))
          conflict();
        const snapshot=await artifact('snap','freeze_history_dataset',reference.freeze);
        return {...snapshot,requested,provider_notices:reference.provider_notices};
      },
    };
    const work={
      task,inspect,
      desktop:async(method,args)=>{
        if (method==='open_run') return desktop(method,{...args,target:await target()});
        return desktop(method,args);
      },
      dispatch:async(method,args)=>{
        if (method==='create_draft' || method==='fork_draft') return artifact('draft',method,args);
        if (method==='run_workspace_draft_backtest'||method==='run_backtest') {
          if (initial.input.draft_id) {
            const pinned=change(t=>t.pins.strategy);
            const current=await dispatch('get_draft',{draft_id:pinned.draft_id,revision:pinned.revision});
            if (current.source!==pinned.source || digest(current.execution)!==digest(pinned.execution)
              || digest(current.parameters)!==digest(pinned.parameters)) conflict();
          }
          return artifact('run',method,args);
        }
        if (method==='get_stored_run' && args.run_id===ids.run) stage('verify');
        return dispatch(method,args);
      },
    };
    try {
      const result=await runMarketBacktest(initial.input,work);
      change(t=>{t.result=result;t.status=result.status;t.stage=final.has(t.status)?'done':t.stage;});
      return {...result,request_id:id};
    } catch(e) {
      if (e.code==='lease_expired') return get({request_id:id});
      const status=e.code==='task_stopped'?'stopped':e.code==='evidence_conflict'?'needs_review':'failed';
      change(t=>{t.status=status;t.error={code:e.code ?? 'research_error',message:e.message};});
      return get({request_id:id});
    }
  }
  return {get,list,stop,start,resume:args=>start(args,true)};
}
