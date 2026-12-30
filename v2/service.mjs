import http from 'node:http'
import fs from 'node:fs'
import {pool,rows,one,id,tx,fail} from './db.mjs'
import {session,profile,login} from './auth.mjs'
import {notes} from './notes.mjs'
import {tms,download} from './tms.mjs'
import {library,answer,edit} from './knowledge.mjs'
import {auditRequest} from './server/agent-audit.mjs'
const docs='private/01-客服实操业务知识-20261028/',root='v2/web/'
const statics=new Set(fs.readdirSync(root,{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name))
statics.add('vendor/xlsx.full.min.js')
const owned=async(cid,a)=>{if(!await one('select c.id from app.conversations c join app.projects p on p.id=c.project_id where c.id=$1 and p.account_id=$2 and c.archived_at is null',[cid,a.id]))fail(403,'会话不可用')}
async function chat(path,method,u,b,a){
 const get=method==='GET',key=id()
 if(path==='projects'){
 if(get)return {items:await rows('select id,name,updated_at "updatedAt" from app.projects where account_id=$1 and archived_at is null order by updated_at desc',[a.id])}
 if(!b.name?.trim())fail(400,'请输入客户名称')
 return {item:await one('insert into app.projects(id,account_id,name) values($1,$2,$3) returning id,name',[key,a.id,b.name.trim()])}
 }
 if(path==='conversations'){
 if(get)return {items:await rows('select c.id,c.title,c.task_summary "taskSummary",c.project_id "projectId",c.updated_at "updatedAt" from app.conversations c join app.projects p on c.project_id=p.id where p.account_id=$1 and c.archived_at is null order by c.updated_at desc',[a.id])}
 const item=await one("insert into app.conversations(id,project_id,title,status) select $1,id,$2,'active' from app.projects where id=$3 and account_id=$4 returning id,title",[key,b.title,b.projectId,a.id])
 if(!item)fail(403,'客户不可用')
 return {item}
 }
 const cid=get?u.searchParams.get('conversationId'):b.conversationId
 await owned(cid,a)
 if(get)return {items:await rows('select id,role,content,created_at "createdAt" from app.messages where conversation_id=$1 and deleted_at is null order by created_at,id',[cid])}
 if(!['assistant','user'].includes(b.role)||!b.content?.trim())fail(400,'消息无效')
 return tx(async c=>{
 const item=await one("insert into app.messages(id,conversation_id,role,content,source) values($1,$2,$3,$4,'8801') returning id,role,content",[key,cid,b.role,b.content],c)
 await c.query('update app.conversations set updated_at=now() where id=$1',[cid])
 if(b.runId&&b.role==='assistant')await c.query('update audit.agent_runs set answer_message_id=$1 where id=$2 and account_id=$3 and conversation_id=$4 and answer_message_id is null',[key,b.runId,a.id,cid])
 return {item}
 })
}
const fileList=fs.readdirSync(docs,{recursive:true}).filter(f=>fs.statSync(docs+f).isFile()&&!f.startsWith('.')&&!f.startsWith('4.2')&&!f.endsWith('.zip'))
async function handle(req,res){
 const u=new URL(req.url,'http://localhost'),p=decodeURIComponent(u.pathname),auth=req.headers.authorization||'',method=req.method
 const send=(obj,code=200)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
 if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)fail(403,'来源无效')
 if(['/traditional-search.html','/traditional-search-mobile.html','/traditional-file.html'].includes(p)||/^\/flomo\/[\w-]+$/.test(p)){
 res.setHeader('content-type','text/html; charset=utf-8')
 let html=fs.readFileSync(root+(p.startsWith('/flomo/')?'traditional-file.html':p.slice(1)),'utf8').replace('</head>','<link rel="stylesheet" href="/notes.css?v=1229-5"></head>').replace('<body>','<body class="simple-notes">')
 if(p.startsWith('/traditional-search')){
   const header='<header class="notes-top"><h1>共享笔记</h1><button type="button" id="notesLogout">退出</button><a href="/">返回</a></header>'
   // Desktop notes still binds this trigger on initialization.
   const stub=p.endsWith('-mobile.html')?'':'<button hidden id="openPermissions" type="button"></button>'
   html=html.replace(/<header class="(?:app-header|kb-head)">[\s\S]*?<\/header>/,header+stub)
     .replace('</body>','<script>document.getElementById("notesLogout").onclick=()=>window.KBAccount.logout()</script></body>')
 }
 return res.end(html)
 }
 const data=d=>send({ok:true,data:d}),path=p.replace(/^\/api\/manage\//,''),post=method==='POST'
 if(path.startsWith('tms/file/')){
 const f=download(path.split('/')[2])
 if(!f)fail(404,'下载链接失效')
 res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(f.name))
 res.setHeader('Content-Type','application/octet-stream')
 return res.end(f.buffer)
 }
 if(p==='/全接口对比.html'&&!auth){
 res.setHeader('content-type','text/html;charset=utf-8')
 return res.end('<meta charset=utf-8><script>fetch(location.pathname,{headers:{Authorization:"Bearer "+localStorage.getItem("ts-kb-manage-token-v1")}}).then(async r=>{if(r.ok){document.open();document.write(await r.text());document.close()}else document.body.textContent="请先在首页登录管理员账号"})</script><body>')
 }
 const name=p==='/'?'index.html':p.slice(1)
 if(statics.has(name)){if(name==='全接口对比.html'&&(await session(auth)).role!=='admin')fail(403,'仅管理员');
 res.setHeader('Content-Type',({'js':'text/javascript','css':'text/css','html':'text/html'}[name.split('.').pop()]||'application/octet-stream')+'; charset=utf-8')
 return fs.createReadStream(root+name).pipe(res)
 }
 let b={}
 if(post||method==='PATCH'||method==='PUT'||method==='DELETE'){
 let raw='';req.setEncoding('utf8')
 for await(const x of req){raw+=x;if(raw.length>(path.startsWith('traditional-search')||path.startsWith('tms/')?32000000:2000000))fail(413,'内容过长')}
 try{b=JSON.parse(raw||'{}')}catch{fail(400,'格式错误')}
 }
 if(post&&path==='auth/login')return data(await login(b))
 const account=await session(auth),admin=account.role==='admin',editor=admin||account.role==='manager'
 if(path==='session')return data({account})
 if(post&&path==='auth/logout'){
 await rows('update app.sessions set revoked_at=now() where id=$1',[account.sid])
 await rows('update app.tms_credentials set revoked_at=now() where session_id=$1',[account.sid])
 return data({})
 }
 if(method==='PATCH'&&['account/avatar','account/profile'].includes(path))return data(await profile(path,b,account,auth))
 if(admin&&/^qa-r15-shot\/[\w-]+$/.test(path)){
 const file='private/qa-r15/'+path.split('/')[1]+'.png'
 if(!fs.existsSync(file))fail(404,'无截图')
 res.setHeader('content-type','image/png')
 return fs.createReadStream(file).pipe(res)
 }
 if(path.startsWith('traditional-search'))return data(await notes({url:u.href},path.split('/'),method,b,account))
 if((post||method==='GET')&&['projects','conversations','messages'].includes(path))return data(await chat(path,method,u,b,account))
 if(post&&path==='tms/connect')return data(await login(b,account))
 if(path==='tms/status')return data(await tms(path,b,account))
 if(post&&(p==='/simple/ask'||path.startsWith('tms/'))){
 if(b.conversationId)await owned(b.conversationId,account)
 const ask=p==='/simple/ask'
 const result=await auditRequest(pool,ask?'ask/'+b.mode:path,{...b,context:null},account.id,async run=>{
 await rows("update audit.agent_runs set persona=$2,model=$3,question_message_id=(select id from app.messages where conversation_id=$4 and role='user' and ($5::text is null or id=$5) order by created_at desc limit 1) where id=$1",[run,b.persona,process.env.DEEPSEEK_MODEL,b.conversationId,b.questionMessageId])
 if(ask)return answer({...b,runId:run})
 try{const r=await tms(path,b,account,run);if(r?.error?.code==='TMS_KEY_EXPIRED')fail(403,'请重新连接 TMS','TMS_KEY_EXPIRED');return r}catch(e){if(e.code==='TMS_KEY_EXPIRED'){await rows('update app.tms_credentials set revoked_at=now() where session_id=$1',[account.sid]);fail(403,'请重新连接 TMS','TMS_KEY_EXPIRED')}throw e}
 })
 return ask?send(result):data(result)
 }
 if(p==='/simple/library')return send({...await library(admin,editor,account),files:admin?fileList:fileList.filter(x=>x.startsWith('11快递'))})
 if(p==='/simple/download'){
 const f=u.searchParams.get('f')
 if(!fileList.includes(f)||!admin&&!f.startsWith('11快递'))fail(403,'不可下载')
 res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(f.split('/').pop()))
 return fs.createReadStream(docs+f).pipe(res)
 }
 if(admin&&p==='/simple/scans')return send(await rows("select locator->>'path' path,extracted_text ocr from kb.evidence where evidence_type='scan' order by path"))
 if(admin&&p==='/simple/image'){
 const f=u.searchParams.get('f')
 if(!/\.(png|jpe?g)$/i.test(f)||!(await rows("select id from kb.evidence where locator->>'path'=$1",[f])).length)fail(404,'无图片')
 res.setHeader('content-type',/png$/i.test(f)?'image/png':'image/jpeg')
 return fs.createReadStream('private/images/'+f).pipe(res)
 }
 if(admin&&p==='/simple/pg'){
 const table=u.searchParams.get('view')
 const order=new Map([['audit.agent_trace','started_at desc'],['audit.chat_messages_named','created_at desc'],['kb.searchable_cards','id']])
 if(!order.has(table))fail(400,'请选择视图')
 return send(await tx(async c=>{await c.query('set transaction read only');await c.query('set local role simple_reader');return rows('select * from '+table+' order by '+order.get(table)+' limit 100',[],c)}))
 }
 if(post&&p.startsWith('/simple/'))return send(await edit(p,b,account))
 fail(404,'未找到')
}
export const server=http.createServer((req,res)=>handle(req,res).catch(e=>{
 if(res.headersSent)return res.destroy()
 if(!e.status)console.error(e.code||e.name,e.stack?.split('\n')[1])
 res.writeHead(e.status||500,{'Content-Type':'application/json;charset=utf-8'})
 res.end(JSON.stringify({ok:false,error:{code:e.status?e.code:'ERROR',message:e.status?e.message:'服务异常，请稍后重试'}}))
}))
if(process.argv[1]?.endsWith('/service.mjs'))server.listen(8801,'0.0.0.0')
