import {server} from './service.mjs'
import {pool,id,rows,one,cfg,sha} from './db.mjs'
import {scryptSync} from 'node:crypto'
import assert from 'node:assert/strict'
assert.equal(cfg.database,'v2_simple')
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url='http://127.0.0.1:'+server.address().port
let token=''
async function api(p,b,status=200){
 const r=await fetch(url+(p.startsWith('/')?p:'/api/manage/'+p),{headers:{authorization:'Bearer '+token},...(b?{method:'POST',body:JSON.stringify(b)}:{})})
 if(status!==r.status)throw Error(p+' '+r.status)
 const j=await r.json()
 return j.data||j
}
try{
const password=id(),username=id()
for(const role of ['admin','agent'])await rows("insert into app.accounts(id,username,password_hash,role,status) values($1,$1,$2,$3,'active')",[username+role,'test:'+scryptSync(password,'test',64).toString('hex'),role])
const sign=async role=>token=(await api('auth/login',{username:username+role,password,mode:'password'})).token
await sign('admin')
let lib=await api('/simple/library')
console.log('library',lib.groups.length,lib.cards.length,lib.topics.length)
await api('/simple/scans')
for(const view of ['audit.agent_trace','audit.chat_messages_named','kb.searchable_cards'])await api('/simple/pg?view='+view)
console.log('views ok')
await api('traditional-search')
const f=await one('select file_id from app.file_links where note_id is not null limit 1')
const file=await api('traditional-search/files/'+f.file_id+'/download')
assert.equal(sha(Buffer.from(file.base64,'base64')),(await one('select sha256 from app.files where id=$1',[f.file_id])).sha256)
await api('traditional-search/items',{title:'test',content:'test',type:'常用语'})
console.log('notes ok')
const x=lib.cards.find(x=>x.source==='高置信'&&!x.hold)
await api('/simple/save',{...x,body:x.body+' '})
await api('/simple/save',x,409)
await api('/simple/save',{title:'test',body:'test',topic:x.topic})
console.log('kb ok')
const projectId=(await api('projects',{name:'test'})).item.id,conversationId=(await api('conversations',{projectId,title:'test'})).item.id
const questionMessageId=(await api('messages',{conversationId,role:'user',content:'test'})).item.id
const r=await api('/simple/ask',{q:'报关最低重量',mode:'查',conversationId,questionMessageId})
await api('messages',{conversationId,role:'assistant',content:r.answer,runId:r.auditRunId})
console.log('trace',await one('select status,answer_message_id is not null as linked from audit.agent_runs where id=$1',[r.auditRunId]))
await api('tms/status')
await api('auth/logout',{})
await api('session',null,401)
await sign('agent')
await api('messages?conversationId='+conversationId,null,403)
await api('/simple/pg?view=audit.agent_trace',null,404)
await api('/simple/save',x,403)
console.log('isolation ok')
if(process.env.AI){
for(const mode of ['润','查','查+润']){
 const r=await api('/simple/ask',{q:mode==='润'?'您的货物共 3 件':'双抬头报关是什么意思',mode,persona:'pro'})
 console.log(mode,r.answer.length,r.refs.length)
}}
const real=global.fetch
global.fetch=(u,o)=>String(u).startsWith(url)?real(u,o):Promise.resolve(Response.json({code:200,data:{username:process.env.APPROVED_TMS,nickname:'mock',role:'test',mcp_key:id()}}))
const auth=await api('auth/login',{username:'mock',password,mode:'tms'})
assert.equal(auth.account.id,process.env.APPROVED_ADMIN_ID)
token=auth.token
assert.ok((await api('tms/status')).connected)
await api('tms/agent',{conversationId:(await api('conversations')).items[0].id,allow:true,execute:{},parentRunId:id()},409)
console.log('mock login and invalid plan ok')
const cid=(await api('conversations')).items[0].id
const sessionId=(await one('select id from app.sessions where token_hash=$1',[sha(token)])).id
const execute={service:'cancelreturn',tool:'cancellation_waybills',args:{keyWordList:'TS000000000000'}}
const parentRunId=id(),digest=sha(JSON.stringify([sessionId,process.env.APPROVED_TMS,execute]))
await rows("insert into app.tms_actions(id,actor_id,conversation_id,run_id,args_redacted,status,expires_at) values($1,$2,$3,$4,$5,'pending',now()+interval '1 minute')",[id(),auth.account.id,cid,parentRunId,{digest}])
let n=0
global.fetch=(u,o)=>{
 if(String(u).startsWith(url+'/'))return real(u,o)
 const j=JSON.parse(o.body)
 if(j.method==='tools/call')n++
 return Promise.resolve(Response.json({jsonrpc:'2.0',id:j.id,result:{code:1,data:{successList:[],failureList:[]}}}))
}
const req={conversationId:cid,allow:true,execute,parentRunId,question:'模拟确认'}
await api('tms/agent',{...req,execute:{...execute,args:{}}},409)
await api('tms/agent',req)
await api('tms/agent',req,409)
assert.equal(n,1)
console.log('parameter tampering and replay blocked, mock tool calls',n)
}finally{server.close();await pool.end()}
