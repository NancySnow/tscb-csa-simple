import {id,sha,insert,pool,one,rows,fail} from './db.mjs'
import {credential} from './auth.mjs'
import {answerWithModelFallback} from './server/tms-card-agent.mjs'
import {CARDS as SKILL_CARDS,newSession,formatWriteResult} from './server/tms-skills.mjs'
import {submitCargo} from './server/cargo-panel.mjs'
import {saveDeclaration} from './server/declaration.mjs'
import {runDecision,takeFile,friendlyError} from './server/tms-run.mjs'
import {callTool} from './server/tms-services.mjs'
const text=v=>String(v??'').trim(),sessions=new Map(),links=new Map()
export function download(key){
 const x=links.get(key)
 if(x&&x.until>Date.now())return takeFile(x.file)
}
function formatInvoiceCheck(data) {
  const d = data || {};
  const errors = Array.isArray(d.errors) ? d.errors : [];
  const warnings = Array.isArray(d.warnings) ? d.warnings : [];
  const sizeMb = d.fileSize ? `${(Number(d.fileSize) / 1024 / 1024).toFixed(2)}MB` : "";
  const head = d.isPassed
    ? `预检通过：这份文件可以下单（模板：${d.templateType || "—"}${sizeMb ? `，${sizeMb}` : ""}；必须改 0 条，建议改 ${warnings.length} 条）。`
    : `预检没通过：必须改 ${errors.length} 条、建议改 ${warnings.length} 条（模板：${d.templateType || "—"}${sizeMb ? `，${sizeMb}` : ""}）。`;
  const line = (item) => `· 第 ${item.row ?? "?"} 行 ${item.field || ""}：${item.message || ""}`
    + (item.value !== undefined && item.value !== null && String(item.value).trim() !== "" ? `（填的是「${item.value}」）` : "");
  const parts = [head];
  if (errors.length) {
    parts.push(`必须改（${errors.length}）：`);
    errors.slice(0, 15).forEach(item => parts.push(line(item)));
    if (errors.length > 15) parts.push(`……还有 ${errors.length - 15} 条必须改`);
  }
  if (warnings.length) {
    parts.push(`建议改（${warnings.length}，不影响下单）：`);
    warnings.slice(0, 10).forEach(item => parts.push(line(item)));
    if (warnings.length > 10) parts.push(`……还有 ${warnings.length - 10} 条建议改`);
  }
  if (!errors.length && !warnings.length) parts.push("没有需要修改的地方。");
  return parts.join("\n");
}
async function execute(body,user){
    if (body.cargo) return submitCargo(body,user);
    if (body.declaration) return saveDeclaration(body,user);
    if (body.allow === true && body.execute && body.execute.service && body.execute.tool) {
      try {
        const done = await runDecision({
          action: "tool", service: text(body.execute.service), tool: text(body.execute.tool),
          args: body.execute.args || {}, kind: "write"
        }, user, { allow: true });
        // 用卡片里登记的业务动作名 + 关键状态排版，别把上游字段拍平成 key=value
        const card = SKILL_CARDS.find(c => c.service === text(body.execute.service) && c.tool === text(body.execute.tool));
        const ids = String(body.execute.args?.keyWordList || body.execute.args?.wayBillNoList || body.execute.args?.wayBillNo || "")
          .split(/[,\s]+/).filter(Boolean);
        const summary = card ? formatWriteResult(card, done?.data, ids) : String(done?.text || "");
        return { ...done, text: summary, executed: true, verified: true,
          tool: `${text(body.execute.service)}/${text(body.execute.tool)}`, card: card?.id || null };
      } catch (error) {
        return { ok: false, kind: "error", executed: false, error: { code: error?.code || "TMS_ERROR", message: friendlyError(error?.message || error) } };
      }
    }
}
const signature=(sid,user,p)=>sha(JSON.stringify([sid,user.username,p]))
export async function tms(path,b,a,run){
 const user=await credential(a)
 if(path==='tms/status')return {connected:!!user,account:user?.username,nickname:user?.nickname,expiresAt:user?.expiresAt}
 if(!user)fail(403,'请连接 TMS','TMS_AUTH_REQUIRED')
 if(path==='tms/invoice-check'){
 const file_content=text(b.fileBase64).replace(/^data:[^,]+,/,'')
 if(!file_content||!/\.(xls|xlsx)$/i.test(b.fileName))fail(400,'请上传 Excel')
 const data=await callTool('templates','pre_check_customer_invoice',{file_content},user,90000)
 return {ok:true,kind:'text',verified:true,tool:'templates/pre_check_customer_invoice',invoice:{isPassed:data?.isPassed===true,errorCount:+data?.errorCount||0,warningCount:+data?.warningCount||0},text:formatInvoiceCheck(data),data}
 }
 const cid=b.conversationId
 if(!cid)fail(400,'请选择会话')
 if(path==='tms/decline'){
 await rows("update app.tms_actions set status='declined',decided_by=$1,decided_at=now() where actor_id=$1 and run_id=$2 and conversation_id=$3 and status='pending'",[a.id,b.parentRunId,cid])
 return {cancelled:true}
 }
 if(path!=='tms/agent')fail(404,'请重新发起查询')
 if(b.allow===true){
 if([b.cargo,b.declaration,b.execute].filter(Boolean).length!==1)fail(400,'确认参数无效')
 const plan=b.cargo?['cargo',b.cargo.bill,b.cargo.kind,b.cargo.version]:b.declaration?['declaration',b.declaration.bill,b.declaration.revision]:b.execute
 const action=await one("update app.tms_actions set status='processing',decided_at=now(),decided_by=$1 where actor_id=$1 and run_id=$2 and conversation_id=$3 and status='pending' and expires_at>now() and args_redacted->>'digest'=$4 returning id",[a.id,b.parentRunId,cid,signature(a.sid,user,plan)])
 if(!action)fail(409,'授权失效、重复提交或参数变化，请重新查询')
 let r
 try{r=await execute(b,user);return r}
 finally{await rows('update app.tms_actions set status=$2,executed_at=now(),result_summary=$3 where id=$1',[action.id,r&&!r.error&&r.ok!==false&&r.executed!==false?'submitted':'needs_review',r?.kind||'unknown'])}
 }
 const key=JSON.stringify([a.sid,user.username,cid]),now=Date.now()
 for(const map of [links,sessions])for(const [k,v] of map)if(v.until<now)map.delete(k)
 const session=sessions.get(key)?.session||newSession()
 sessions.set(key,{session,until:now+600000})
 const r=await answerWithModelFallback(text(b.question),user,session,Array.isArray(b.history)?b.history.slice(-6):[],{allow:false})
 const plans=r.cargo?.length?r.cargo.map(x=>['cargo',x.bill,x.kind,x.version]):r.declaration?[['declaration',r.declaration.bill,r.declaration.revision]]:r.needsAllow&&r.plan?[{service:r.plan.service,tool:r.plan.tool,args:r.plan.args||{}}]:[]
 for(const p of plans)await insert(pool,'app.tms_actions',{id:id(),actor_id:a.id,conversation_id:cid,run_id:run,service:p.service||p[0],tool:p.tool||p[0],args_redacted:{digest:signature(a.sid,user,p)},status:'pending',expires_at:new Date(now+600000),idempotency_key:sha(run+JSON.stringify(p))})
 for(const f of r.files||[]){const token=id();links.set(token,{file:f.id,until:now+600000});f.url='/api/manage/tms/file/'+token}
 return {...r,skillPath:true}
}
