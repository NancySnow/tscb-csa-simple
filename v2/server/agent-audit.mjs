import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
const context = new AsyncLocalStorage();
const warn = err => console.error('[agent-audit] storage error', String(err?.code||'unavailable').slice(0,32));
export function clean(value) {
  return String(value ?? '').replace(/\x00/g,'')
    .replace(/(bearer\s+|(?:password|密码|api[_-]?key|access[_-]?token|mcp[_-]?key|secret|authorization|cookie)["']?\s*[:=：]\s*["']?)(?:bearer\s+)?[^"'\s,，;]+/gi,'$1[已脱敏]')
    .replace(/\bsk-[a-z0-9_-]{16,}/gi,'[已脱敏]')
    .replace(/(postgres(?:ql)?:\/\/)[^\s@]+@/gi,'$1[已脱敏]@');
}
function safeArgs(args) {
  return Object.fromEntries(Object.entries(args||{}).slice(0,40).map(([k,v])=>[k,
    /^(keywordlist|waybillno(list)?|consumerno|template_type|ordercreate(start|end)time|picking(start|end)time|ladingbillno|page(size|no)?)$/i.test(k)
    ? clean(v).slice(0,1500) : '[已脱敏]']));
}
function step(run,stage,status,tool,details,start=Date.now()) {
  run.steps.push({stage,status,tool,details,at:new Date(start),ms:Date.now()-start});
}
// 仅写入受控的阶段、字段名和诊断信息，不保存模型原文或完整接口返回。
export function recordStage(stage,status,tool,details={},start=Date.now()){
  const run=context.getStore();
  if(run&&!run.closed)step(run,stage,status,tool,details,start);
}
export function routeStep(card,missing) {
  const run=context.getStore();
  if(run) step(run,'route',missing?'needs_input':'selected',card,{missing:clean(missing)});
}
export async function traceTool(service,tool,args,invoke) {
  const run=context.getStore();
  if(!run) throw Error("audit unavailable");
  const start=Date.now(), name=service+'/'+tool;
  const info={args:safeArgs(args)};
  try {
    const result=await invoke();
    info.count=Array.isArray(result)?result.length:null;
    info.fields=result && typeof result==='object' && !Array.isArray(result)?Object.keys(result).filter(k=>/^[a-z_][a-z_0-9]{0,48}$/i.test(k)).slice(0,30):[];
    const flags=(Array.isArray(result)?result:[result]).flatMap(row=>
      Object.entries(row||{}).filter(([k,v])=>/^(is\w*Success|add_success|remove_success|success)$/.test(k) && typeof v==='boolean').map(([,v])=>v));
    if(flags.length) { info.passed=flags.filter(Boolean).length; info.failed=flags.length-info.passed; }
    const failed=info.failed>0 || result?.success===false || result?.ok===false || result?.code===0;
    step(run,'tool',failed?'failed':info.count===0?'empty':'success',name,info,start);
    return result;
  } catch(err) {
    step(run,'tool','failed',name,{...info,code:clean(err.code),message:clean(err.message).slice(0,500)},start);
    throw err;
  }
}
export function outcome(r,steps=[]) {
  if(['not_executed','handed_off','blocked'].includes(r.receipt?.status)) return r.receipt.status;
  if(r.needsAllow) return 'awaiting_confirmation';
  if(r.error || r.ok===false || r.kind==='error' || r.success===false) return 'failed';
  if(r.cancelled) return 'cancelled';
  if(r.blockedWrite) return 'blocked';
  if(steps.some(s=>s.details?.failed>0)) return 'failed';
  if(r.kind==='ask' || r.unmatched) return 'needs_input';
  if(r.degraded) return 'degraded';
  if(r.emptyData || steps.some(s=>s.stage==='render'&&s.status==='empty')) return 'empty';
  if(steps.some(s=>s.status==='failed'||s.status==='degraded')) return 'degraded';
  if(r.executed && /失败|未成功|未执行/.test(r.text||'')) return 'needs_review';
  if(r.enough===false) return 'insufficient';
  return 'success';
}
export async function startRun(pool,channel,body,accountId) {
  if(!pool) return;
  const id=randomUUID(), start=Date.now(), steps=[];
  const parent=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.parentRunId)?body.parentRunId:null;
  const run={id,pool,start,steps};
  const conversation=clean(body.conversationId||body.context?.conversationId).slice(0,160)||null;
  try {
    await pool.query(`INSERT INTO audit.agent_runs(id,account_id,conversation_id,channel,mode,status,authorized,parent_run_id)
      VALUES($1,$2,$3,$4,$5,'running',$6,(SELECT id FROM audit.agent_runs WHERE id=$7 AND account_id=$2 AND status='awaiting_confirmation'))`,
      [id,accountId,conversation,channel,body.mode||channel,typeof body.allow==='boolean'?body.allow:null,parent]);
    step(run,'receive','success',null,{channel});
    if(typeof body.allow==='boolean'&&(body.allow||channel.endsWith('/decline')||parent)) step(run,'authorization',body.allow?'allowed':'denied',null,{});
    return run;
  } catch(err){warn(err)}
}
export async function finishRun(run,r={}) {
  if(!run || run.closed) return;
  run.closed=true;
  try{
    if(run.steps.length===1 && run.steps[0].details.channel.startsWith('ask/'))
      step(run,'answer',outcome(r),null,{mode:run.steps[0].details.channel,sourceCount:r.sources?.length},run.start);
    const status=outcome(r,run.steps);
    const success=status==='success'?true:status==='failed'?false:null;
    const tool=clean(r.card||run.steps.findLast(s=>s.tool)?.tool||r.tool)||null;
    const err=r.error?.message||r.error||r.degradeNote||(status==='failed'?(r.reason||r.text||'执行失败'):'');
    const answer=r.text||r.answer||r.assistant||r.receipt?.result||r.summary||r.message||r.reply||err||(r.needsAllow?r.desc:'')||r.files?.map(f=>f.name).join('、');
    step(run,'response',status,tool,{kind:r.kind,verified:typeof r.verified==='object'?r.verified?.ok:r.verified,executed:r.executed,source:r.source,files:r.files?.length});
    await run.pool.query(`WITH updated AS (
      UPDATE audit.agent_runs SET status=$2,success=$3,tool=$4,legacy_context=$5::jsonb,error_code=$6,error_message=$7,
      finished_at=clock_timestamp(),duration_ms=$8 WHERE id=$1 RETURNING id)
      INSERT INTO audit.agent_steps(run_id,seq,stage,status,tool,details,started_at,duration_ms)
      SELECT id,n,x->>'stage',x->>'status',x->>'tool',x->'details',(x->>'at')::timestamptz,(x->>'ms')::int
      FROM updated CROSS JOIN jsonb_array_elements($9::jsonb) WITH ORDINALITY AS j(x,n)`,
      [run.id,status,success,tool,null,clean(r.error?.code||r.code)||null,clean(err)||null,Date.now()-run.start,JSON.stringify(run.steps)]);
  }catch(err){warn(err)}
}
export async function auditRequest(pool,channel,body,account,invoke) {
  const run=await startRun(pool,channel,body,account);
  if(!run) throw Error("audit unavailable");
  try {
    const r=await context.run(run,()=>invoke(run.id));
    await finishRun(run,r);
    return {...r,auditRunId:run.id};
  }catch(err){
    await finishRun(run,{error:{code:err.code||'INTERNAL_ERROR',message:err.message}});
    throw err;
  }
}
