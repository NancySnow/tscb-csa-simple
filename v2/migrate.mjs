import {cfg,insert,id,sha,one,rows,json} from './db.mjs'
import {writeNotes} from './note-data.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import pg from 'pg'
const pgcfg={...cfg,user:'postgres',password:process.env.POSTGRES_PASSWORD}
const src=new pg.Client({...pgcfg,database:process.env.V2_SOURCE||'v2_old'}),dst=new pg.Client(pgcfg)
await src.connect();await dst.connect()
let stage='schema'
try{
await src.query('begin read only');await dst.query('begin')
await dst.query(fs.readFileSync('v2/schema.sql','utf8'))
let d=(await one("select data from app_state where id='main'",[],src)).data
const add=(t,o)=>insert(dst,t,o),all=q=>rows(q,[],dst)
const snake=k=>k.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())
const pick=(x,n)=>Object.fromEntries(n.split(' ').map(k=>[snake(k),x[k]===''&&k.endsWith('At')?null:x[k]]))
const base='id createdAt updatedAt'
stage='accounts'
for(let a of d.accounts){
 let avatar=null
 if(a.avatar){
 const m=/^data:(image\/[\w+-]+);base64,(.+)$/.exec(a.avatar);assert(m)
 const bytes=Buffer.from(m[2],'base64');avatar=id()
 await add('app.files',{id:avatar,purpose:'avatar',mime_type:m[1],size_bytes:bytes.length,sha256:sha(bytes),payload:bytes,storage_backend:'db',uploaded_by:a.id})
 }
 await add('app.accounts',{...pick(a,base+' username displayName role status passwordHash tmsAccount tmsNickname avatarUpdatedAt createdBy updatedBy'),avatar_file_id:avatar})
}
stage='projects'
let owners=new Map(),convs=new Map()
for(let p of d.projects){owners.set(p.id,p.accountId);await add('app.projects',pick(p,base+' accountId name customerAlias industryTags instructions archivedAt'))}
stage='conversations'
let plans=new Set()
for(let x of d.conversations){
 const actor=owners.get(x.projectId)
 convs.set(x.id,actor)
 let context=Object.fromEntries(['caseRefs','confirmedFacts','executionRules','knowledgeRefs','missingInfo','pendingActions','receipts','systemFields','unanswered'].map(k=>[k,x[k]]))
 await add('app.conversations',{...pick(x,base+' projectId title status activeTopic taskSummary routeSummary responsibleParty nextAction completionCriteria archivedAt'),context_json:context})
 for(const a of x.pendingPlans||[]){
 let key=sha(json([x.id,a.planId,a.createdAt,a.toolCode,a.input]))
 if(plans.has(key))continue
 plans.add(key)
 await add('app.tms_actions',{id:id(),conversation_id:x.id,actor_id:actor,legacy_plan_id:a.planId,tool:a.toolCode,action:String(a.action||''),is_irreversible:!!a.irreversible,status:'legacy_closed',idempotency_key:key,requested_at:a.createdAt?new Date(Number(a.createdAt)||a.createdAt):null,legacy_snapshot:pick(a,'toolName version priority allowStatus requiresAllow')})
 }
}
stage='messages'
let old=new Map(d.messages.map(x=>[x.id,x])),orphans=[],imported=0
for(let m of await rows('select * from tscb_app.chat_messages',[],src)){
 let x=old.get(m.id)
 if(x){assert(x.content===m.content&&x.role===m.role&&x.conversationId===m.conversation_id);old.delete(m.id)}
 if(!convs.has(m.conversation_id)||m.account_id&&convs.get(m.conversation_id)!==m.account_id){orphans.push(m);continue}
 delete m.account_id;await add('app.messages',m);imported++
}
for(let x of old.values()){assert(convs.has(x.conversationId));await add('app.messages',{...pick(x,'id conversationId role content createdAt'),source:'legacy'});imported++}
fs.writeFileSync('private/'+cfg.database+'-unmatched.json',json(orphans),{mode:0o600})
stage='notes'
await writeNotes(dst,d)
for(let f of d.files)await add('app.files',{...pick(f,'id purpose originalName extension mimeType sha256 parseStatus parser uploadedBy uploadedAt deletedAt'),size_bytes:f.size,storage_backend:'archive',storage_key:f.gitPath})
stage='audit'
for(let x of await rows('select * from tscb_app.agent_runs',[],src)){
 const {question,answer,...rest}=x
 await add('audit.agent_runs',{...rest,legacy_context:{question,answer}})
}
for(let x of await rows('select * from tscb_app.agent_steps',[],src))await add('audit.agent_steps',{...x,details:json(x.details)})
for(let x of [...d.feedbackEvents.map(x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[snake(k),v]))),...await rows('select * from tscb_app.feedback_events',[],src)]){
 let {account_name,question_text,answer_text,...o}=x
 await insert(dst,'audit.feedback_events',{...o,client_event_id:o.client_event_id||null,knowledge_ids:Array.isArray(o.knowledge_ids)?o.knowledge_ids:[],legacy_context:{account_name,question_text,answer_text}},'on conflict do nothing')
}
stage='knowledge'
await dst.query(`insert into kb.categories select id,lpad(id::text,2,'0'),label,id,'active' from public.groups1 where id>0;
insert into kb.topics(category_id,name) select parent,name from public.topics where parent>0 order by parent,name;`)
const dir='private/01-客服实操业务知识-20261028/'
for(const f of fs.readdirSync(dir,{recursive:true}).filter(f=>fs.statSync(dir+f).isFile()&&!f.startsWith('4.2')&&!f.startsWith('.'))){
 const b=fs.readFileSync(dir+f)
 await add('app.files',{id:sha(f),original_name:f,purpose:'source',size_bytes:b.length,sha256:sha(b),storage_backend:'disk',storage_key:f})
}
const match=new Map((await all('select id,name from kb.topics')).map(t=>[t.name,t.id]))
const docs=new Set()
for(let x of await all('select c.*,t.parent from public.cards c join public.topics t on c.topic=t.name')){
 let o={id:x.id,keywords:[x.keywords||''],source_file:x.doc,hold_reason:x.hold||null,review_status:x.hold?'pending':'legacy',validity_status:x.hold?'uncertain':'current'}
 if(!x.parent){await add('kb.phrases',{...o,title:x.title,body:x.body,status:x.hold?'disabled':'active',owner_id:x.owner});continue}
 Object.assign(o,{category_id:x.parent,topic_id:match.get(x.topic),is_enabled:!x.hold})
 if(x.source==='高置信')await add('kb.high_confidence',{...o,question:x.title,answer:x.body,source_type:x.owner?'manual':'html',created_by:x.owner,created_at:null,updated_at:null})
 else{
 assert.equal(x.source,'钉钉')
 if(!docs.has(x.doc)){
 const f=await one('select * from app.files where id=$1',[sha(x.doc)],dst)
 await add('kb.documents',{id:sha(x.doc),title:x.doc,original_file_id:f?.id,source_batch:'20261028',checksum:f?.sha256,status:f?'active':'unmatched'})
 docs.add(x.doc)}
 await add('kb.dingtalk',{...o,title:x.title,content:x.body,document_id:sha(x.doc),source_batch:'20261028',source_location:{importId:x.id},content_hash:sha(x.body),imported_at:null,updated_at:null})
 }}
await dst.query(`insert into kb.evidence(id,evidence_type,locator,extracted_text,verification_status) select 'scan-'||md5(path),'scan',jsonb_build_object('path',path),ocr,'pending' from public.scans;
insert into kb.evidence(id,evidence_type,raw_data,verification_status) select 'raw-'||id,'raw',data,'archive' from public.raw_evidence`)
for(const [i,[title,description,resolution]] of JSON.parse(fs.readFileSync('review.json')).entries())await add('kb.review_issues',{id:String(i+1),issue_type:'import',title,description,resolution,status:'open'})
stage='permissions'
await dst.query(`grant usage on schema kb,app,audit to csa_runtime;
grant select,insert,update,delete on all tables in schema app,kb to csa_runtime;
grant usage,select on all sequences in schema kb to csa_runtime;
grant select,insert,update on all tables in schema audit to csa_runtime;
revoke delete,update on audit.change_log,kb.high_confidence_history,kb.dingtalk_history from csa_runtime;
grant usage on schema audit,kb to simple_reader;
grant select on audit.agent_trace,audit.chat_messages_named,kb.searchable_cards to simple_reader;`)
let counts={}
for(let {schemaname:s,tablename:t} of await all("select * from pg_tables where schemaname in ('app','kb','audit')"))counts[t]=+(await all('select count(*) n from '+s+'.'+t))[0].n
assert.equal(Object.keys(counts).length,26)
assert.equal(counts.high_confidence+counts.dingtalk+counts.phrases,+(await all('select count(*) n from public.cards'))[0].n)
assert.equal(counts.messages,imported)
console.log(counts,'unmatched',orphans.length,'searchable',await all('select count(*) from kb.searchable_cards'))
await dst.query('commit')
}catch(e){await dst.query('rollback');console.log(stage,e.code,String(e.message).slice(0,140),e.table,e.column,e.stack.split('\n').slice(-2));process.exitCode=1}
finally{await src.end();await dst.end()}
