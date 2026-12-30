(()=>{
'use strict'
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const tokenKey='ts-kb-manage-token-v1',mark='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v7A2.5 2.5 0 0 1 17.5 17H9l-4 3v-3.2A2.5 2.5 0 0 1 4 14.5z"/><path d="M8.5 9.5h7M8.5 12.5h4.5"/></svg>'
document.querySelectorAll('.mark').forEach(el=>el.innerHTML=mark)
let lib,projects=[],history=[],current='',persona='pro',busy=false,timer,context='',seq=0
const token=()=>localStorage.getItem(tokenKey)
function tell(msg){clearTimeout(timer);$('toast').textContent=msg;$('toast').hidden=false;timer=setTimeout(()=>$('toast').hidden=true,3500)}
function logout(){fetch('/api/manage/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+token()},keepalive:true}).catch(()=>{});localStorage.removeItem(tokenKey);location.replace('/')}
window.KbAuth={logout}
async function api(path,body,blob=false){
 const shared=path.startsWith('/'),r=await fetch((shared?'/api/manage':'/simple/')+path,{headers:{Authorization:'Bearer '+(token()||''),'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 if(r.status===401&&path!='/auth/login'){logout();throw Error('登录失效')}
 if(blob&&r.ok)return r.blob()
 const j=await r.json()
 if(!r.ok||j.ok===false)throw Error(j.error?.message||j.error||'请求失败')
 return shared?j.data:j
}
const run=fn=>async(...args)=>{try{await fn(...args)}catch(e){if($('modal').open)alert(e.message);else tell(e.message)}}
$('logout').onclick=logout
$('login').onsubmit=async e=>{
 e.preventDefault();const btn=e.target.querySelector('button');btn.disabled=true
 try{const d=await api('/auth/login',{mode:$('loginMode').value,username:$('username').value.trim(),password:$('password').value})
 localStorage.setItem(tokenKey,d.token);const dest=new URLSearchParams(location.search).get('returnTo')
 location.replace(location.hash==='#review'?'/#review':/^\/(traditional-search(-mobile)?\.html|flomo\/[\w-]+)(\?.*)?$/.test(dest)?dest:'/')}
 catch(e){$('loginError').textContent=e.message}finally{btn.disabled=false}
}
function opt(v,t){return '<option value="'+esc(v)+'">'+esc(t)+'</option>'}
function dialog(title,html){$('heading').textContent=title;$('content').innerHTML=html;$('modal').showModal();$('modal').scrollTop=0}
$('close').onclick=()=>$('modal').close()
function topics(parent){return lib.topics.filter(t=>t.parent===parent)}
function quick(){
 return ['H1','H33','H24','H37'].map(id=>lib.cards.find(c=>c.id===id&&!c.hold)).filter(Boolean)
}
function welcome(){
 $('messages').innerHTML='<div id="welcome"><div class="mark">'+mark+'</div><h2>今天想了解什么？</h2><p>查询业务知识，或把回复润色成合适的语气。</p><div class="tiles">'+quick().map(x=>'<button data-quick="'+x.id+'"><small>'+esc(x.topic)+'</small>'+esc(x.title)+'</button>').join('')+'</div></div>'
}
async function library(){
 lib=await api('library')
 $('edit').hidden=!lib.editor
 $('tree').innerHTML=[...lib.groups.slice(1),lib.groups[0]].map(g=>{
 const list=topics(g.id).filter(t=>lib.cards.some(x=>x.topic===t.name&&!x.hold))
 return '<details><summary><small>'+lib.cards.filter(c=>c.parent===g.id&&!c.hold).length+'</small>'+(g.id?String(g.id).padStart(2,'0')+' ':'')+esc(g.label)+'</summary>'+(list.map(t=>'<button data-topic="'+esc(t.name)+'">'+esc(t.name)+'</button>').join('')||'<small>暂无已发布知识</small>')+'</details>'
 }).join('')
 $('hot').innerHTML=quick().map(x=>'<button data-quick="'+x.id+'">'+esc(x.title)+'</button>').join('')
}
function form(x={}){
 dialog(x.id?'编辑知识':'单条新增','<input id="subject" placeholder="问题"><textarea id="body" placeholder="答案"></textarea><div class="line"><select id="parent">'+lib.groups.map(g=>opt(g.id,g.label)).join('')+'</select><select id="topic"></select><button id="suggest">AI 推荐分类</button></div>'+(x.hold?'<label><input type="checkbox" id="publish"> 已核实「'+esc(x.hold)+'」，确认发布</label>':'')+'<button class="primary" id="save">'+(x.id?'保存':'确认并新增为高置信')+'</button>')
 $('subject').value=x.title||'';$('body').value=x.body||''
 const choose=(parent,t)=>{$('parent').value=parent;$('topic').innerHTML=topics(+parent).map(o=>opt(o.name,o.name)).join('');if(t)$('topic').value=t}
 choose(x.parent??9,x.topic)
 $('parent').onchange=()=>choose($('parent').value)
 $('suggest').onclick=run(async()=>{const {topic}=await api('suggest',{title:$('subject').value});const t=lib.topics.find(t=>t.name===topic);if(t)choose(t.parent,t.name);else alert('请手动选择分类')})
 $('save').onclick=run(async()=>{const btn=$('save');btn.disabled=true;try{await api('save',{id:x.id,version:x.version,title:$('subject').value,body:$('body').value,topic:$('topic').value,publish:$('publish')?.checked});await library();docs()}finally{btn.disabled=false}})
}
function categories(){
 dialog('管理二级分类','<select id="parent">'+lib.groups.slice(1).map(g=>opt(g.id,g.label)).join('')+'</select><select id="old"></select><input id="topicName" placeholder="新分类名，输入已有分类名可合并"><button class="primary" id="change">保存分类</button>')
 const show=()=>{$('old').innerHTML=opt('','＋ 新建二级分类')+topics(+$('parent').value).map(t=>opt(t.name,t.name)).join('')}
 show();$('parent').onchange=show
 $('change').onclick=run(async()=>{const name=$('topicName').value.trim(),old=$('old').value,parent=+$('parent').value,merge=!!old&&old!==name&&topics(parent).some(t=>t.name===name)
 if(merge&&!confirm('将「'+old+'」全部合并到「'+name+'」？'))return
 await api('topic',{old,name,parent,merge});await library();categories()})
}
function docs(topic='',id=''){
 dialog('文档库','<div class="line"><input id="search" type="search" placeholder="搜索问题、答案或文件名"><select id="source">'+['全部来源','高置信','钉钉',...(lib.admin?['待核对']:[])].map(s=>opt(s,s)).join('')+'</select><button id="files">原始资料</button></div><div class="line"><select id="byTopic">'+opt('','全部分类')+lib.topics.map(t=>opt(t.name,lib.groups[t.parent].label+' / '+t.name)).join('')+'</select>'+(lib.admin?'<button id="cats">管理分类</button><button id="review">冲突清单</button><button id="scans">截图核对</button>':'')+'</div><small id="count"></small><div id="entries"></div>')
 $('byTopic').value=topic
 const show=()=>{
 const s=$('search').value.trim().toLowerCase(),src=$('source').value,t=$('byTopic').value
 const list=lib.cards.filter(x=>(!id||x.id===id)&&(!t||x.topic===t)&&(src==='全部来源'||(src==='待核对'?x.hold:x.source===src))&&[x.title,x.doc,x.body,x.keywords,x.id].join(' ').toLowerCase().includes(s))
 $('count').textContent=list.length+' 条'
 $('entries').innerHTML=list.map(x=>'<details class="entry" '+(id?'open':'')+'><summary>'+esc(x.title)+'</summary><small>'+esc([x.source,x.topic,x.doc,x.id,x.hold||'已发布'].join(' · '))+'</small><pre>'+esc(x.body)+'</pre>'+(lib.admin||lib.editor&&x.owner===lib.account?'<button data-edit="'+esc(x.id)+'">编辑</button>':'')+'</details>').join('')
 }
 show();for(let k of ['search','source','byTopic'])$(k).oninput=()=>{id='';show()}
 $('files').onclick=()=>dialog('原始资料',lib.files.map(f=>'<button data-file="'+esc(f)+'">'+esc(f)+'</button>').join(''))
 if(!lib.admin)return
 $('cats').onclick=categories
 $('review').onclick=()=>{dialog('冲突与待核对事项','<div class="line"><button id="report">下载核对清单</button><button id="held">查看待核对原文</button></div>'+lib.review.map(([t,a,q])=>'<div class="entry"><strong>'+esc(t)+'</strong><p>'+esc(a)+'</p><small>'+esc(q)+'</small></div>').join(''))
 $('report').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+lib.review.map(([t,b,c],i)=>(i+1)+'、'+t+'\n'+b+'\n'+c).join('\n\n')+'\n\n待核对来源\n'+lib.cards.filter(c=>c.hold).map(c=>[c.id,c.doc,c.hold,c.title].join(' · ')).join('\n')],{type:'text/plain'}));a.download='8801-口径核对清单.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
 $('held').onclick=()=>{docs();$('source').value='待核对';$('source').oninput()}
 }
 $('scans').onclick=run(async()=>{const scans=await api('scans');dialog('截图核对 · 识别结果不参与检索','<input id="scanFilter" placeholder="搜索原文件或识别文字"><div id="images"></div>')
 const draw=()=>{$('images').innerHTML=scans.filter(s=>(s.path+s.ocr).includes($('scanFilter').value)).map(s=>'<details class="entry"><summary>'+esc(s.path)+'</summary><button data-img="'+esc(s.path)+'">查看原图</button><pre>'+esc(s.ocr||'未识别到文字')+'</pre></details>').join('')}
 draw();$('scanFilter').oninput=draw})
}
$('docs').onclick=()=>docs()
$('edit').onclick=()=>{dialog('编辑知识库','<button class="primary" id="add">单条新增</button><button id="browse">文档库</button>');$('add').onclick=()=>form();$('browse').onclick=()=>docs()}
function hist(){
 const s=$('filter').value.trim().toLowerCase()
 $('history').innerHTML=history.filter(x=>(!$('projects').value||x.projectId===$('projects').value)&&[x.title,x.taskSummary,projects.find(p=>p.id===x.projectId)?.name].join(' ').toLowerCase().includes(s)).map(x=>'<button data-conv="'+esc(x.id)+'" class="'+(current===x.id?'active':'')+'">'+esc(x.title)+'<small>'+esc(projects.find(p=>p.id===x.projectId)?.name)+' · '+esc(x.updatedAt?.slice(0,10))+'</small></button>').join('')||'<small>暂无会话</small>'
}
async function refresh(){
 const prev=$('projects').value
 const [a,b]=await Promise.all([api('/projects'),api('/conversations')])
 projects=a.items;history=b.items
 $('projects').innerHTML=opt('','全部客户')+projects.map(p=>opt(p.id,p.name)).join('')
 if(projects.some(p=>p.id===prev))$('projects').value=prev
 hist()
}
function newChat(){
 if(busy)return
 seq++;current='';context='';$('title').textContent='新对话';$('question').value='';$('upload').value='';welcome();hist();$('question').focus()
}
$('projects').onchange=()=>{if(!busy)newChat();hist()}
$('newProject').onclick=run(async()=>{const name=prompt('客户名称')?.trim();if(!name||busy)return;const {item}=await api('/projects',{name});await refresh();$('projects').value=item.id;newChat()})
$('filter').oninput=hist;$('refresh').onclick=run(refresh);$('fresh').onclick=newChat
function scroll(){const box=$('messages');box.scrollTop=box.scrollHeight}
function bubble(role,content,refs=[]){
 $('welcome')?.remove()
 const el=document.createElement('article');el.className='message message-'+role
 if(role==='user')el.textContent=content
 else el.innerHTML='<div class="copytext">'+esc(content)+'</div><div class="meta">'+refs.map(r=>'<button data-ref="'+esc(r.id)+'" title="'+esc(r.file)+'">'+esc(r.source+' · '+r.title.slice(0,22))+'</button>').join('')+'<button data-copy="'+esc(content)+'">复制</button></div>'
 $('messages').append(el);scroll();return el
}
async function openChat(id){
 if(busy)return
 const n=++seq,{items}=await api('/messages?conversationId='+encodeURIComponent(id))
 if(seq!==n||busy)return
 current=id;$('title').textContent=history.find(x=>x.id===id)?.title||'历史会话';$('messages').replaceChildren()
 for(const m of items)bubble(m.role,m.content)
 context=items.slice(-4).map(x=>x.content).join('\n');hist()
}
async function start(q){
 if(current)return current
 let p=$('projects').value||projects.find(x=>['默认客户','通用','默认项目','通用咨询'].includes(x.name))?.id
 if(!p)p=(await api('/projects',{name:'通用咨询'})).item.id
 const {item}=await api('/conversations',{projectId:p,title:q.slice(0,38)})
 current=item.id;$('title').textContent=item.title;return current
}
const record=(conversationId,role,content,runId)=>api('/messages',{conversationId,role,content,runId})
window.DeepSeekAsk={ask:q=>api('ask',{mode:'润',persona,q})}
function lock(v){busy=v;document.querySelectorAll('#send button,#projects,#newProject,#fresh').forEach(el=>el.disabled=v);$('badge').textContent=v?'处理中…':'知识问答'}
async function send(mode){
 const input=$('question'),file=$('upload').files[0],q=input.value.trim()||(file?'预检这份下单表':'')
 if(busy||!q)return
 if(file&&(mode!=='tms'||file.size>8*1024*1024))return tell('请使用 TMS 提交 8MB 内的 Excel 表')
 lock(true);seq++;let pending
 try{
 const id=await start(q)
 const questionMessageId=(await record(id,'user',q)).item.id;let runId;input.value='';bubble('user',q)
 pending=bubble('assistant',mode==='tms'?'正在查询 TMS…':'正在处理…')
 let result
 if(mode==='tms'){
 let attachments=[]
 if(file){let dataBase64=await new Promise((ok,no)=>{const f=new FileReader();f.onload=()=>ok(f.result.split(',')[1]);f.onerror=no;f.readAsDataURL(file)});attachments=[{name:file.name,dataBase64}]}
 $('upload').value='';$('clip').firstChild.textContent='＋';pending.remove()
 const r=await window.TmsAnswer.handle(q,{conversationId:id,attachments,onDecision:text=>record(id,'assistant',text).catch(()=>tell('执行结果未同步，请核对，勿重复执行'))})
 if(!r?.handled){result='未匹配到 TMS 接口或连接失败，请核对单号和操作。';bubble('assistant',result)}
 else result=r.summary||'已返回 TMS 操作卡片'
 }else{
 const data=await api('ask',{q,mode,persona,context,questionMessageId,conversationId:id});runId=data.auditRunId
 pending.remove();bubble('assistant',data.answer,data.refs)
 result=data.answer+(data.refs?.length?'\n\n来源：'+data.refs.map(r=>r.source+' · '+r.title).join('；'):'')
 }
 context=(context+'\n'+q+'\n'+result).slice(-900)
 try{await record(id,'assistant',result,runId);await refresh()}catch{tell('回复已显示，历史同步失败，请刷新核对')}
 }catch(e){pending?.remove();bubble('assistant',e.message+'。如涉及业务操作，请核对结果后再试。')}
 finally{lock(false);scroll()}
}
$('upload').onchange=()=>{$('clip').firstChild.textContent=$('upload').files[0]?.name.slice(0,16)||'＋'}
function bindHistory(){const sh=document.getElementById('shell'),r=document.getElementById('right'),f=document.getElementById('foldHistory'),o=document.getElementById('openHistory');const set=v=>{(v?f:o).after($('logout'));if(innerWidth>1150)localStorage.setItem('foldHistory',v?'0':'1');sh.classList.toggle('folded',!v);r.classList.toggle('show',v);f.setAttribute('aria-expanded',String(v));o.setAttribute('aria-expanded',String(v));};const mq=matchMedia('(min-width:1151px)');const sync=()=>set(mq.matches&&localStorage.getItem('foldHistory')!=='1');sync();mq.addEventListener('change',sync);f.addEventListener('click',()=>set(false));o.addEventListener('click',()=>set(true));}
bindHistory()
function shortcut(e){
  if(!e)return '';
  if(e.isComposing||e.keyCode===229||e.which===229)return '';
  if(e.key!=='Enter')return '';
  if(e.repeat)return '';
  const c=e.ctrlKey||e.metaKey;
  if(c&&e.shiftKey)return '查+润';
  if(c)return '润';
  if(e.altKey&&!e.shiftKey)return 'tms';
  if(e.shiftKey)return '';
  return '查';
}

$('question').onkeydown=e=>{const mode=shortcut(e);if(mode){e.preventDefault();send(mode)}}

document.addEventListener('click',run(async e=>{
 const btn=e.target.closest('button'),d=btn?.dataset||{}
 for(const [a,b] of [['left','openNav']]){
 if(btn?.id===b)$(a).classList.toggle('show')
 else if(!$(a).contains(e.target)||d.conv||d.quick||d.topic||btn?.id==='fresh')$(a).classList.remove('show')
 }
 if(d.tone){persona=d.tone;document.querySelectorAll('[data-tone]').forEach(el=>el.classList.toggle('active',el===btn))}
 if(d.action)await send(d.action)
 if(innerWidth<=1150&&btn?.id!=='openHistory'&&(!document.getElementById('right').contains(e.target)||d.conv)&&$('right').classList.contains('show'))$('foldHistory').click();if(d.conv)await openChat(d.conv)
 if(d.quick){$('question').value=lib.cards.find(x=>x.id===d.quick).title;$('question').focus()}
 if(d.topic)docs(d.topic)
 if(d.ref)docs('',d.ref)
 if(d.edit)form(lib.cards.find(x=>x.id===d.edit))
 if(d.file||d.img){
 const url=URL.createObjectURL(await api((d.file?'download':'image')+'?f='+encodeURIComponent(d.file||d.img),null,true))
 const el=document.createElement(d.file?'a':'img')
 if(d.file){el.download=d.file.split('/').pop();el.href=url;el.click()}else{el.src=url;btn.replaceWith(el)}
 setTimeout(()=>URL.revokeObjectURL(url),60000)
 }
 if(d.copy){try{await navigator.clipboard.writeText(d.copy)}catch{const el=document.createElement('textarea');el.value=d.copy;document.body.append(el);el.select();document.execCommand('copy');el.remove()}tell('已复制')}
}))
async function init(){
 if(!token()){$('login').hidden=false;return}
 const {account}=await api('/session');$('who').textContent=account.name||account.username
 await library();welcome();$('shell').hidden=false;if(location.hash==='#review'&&lib.admin){docs();$('review').click()}await refresh()
}
window.addEventListener('focus',()=>{if(!busy&&lib)refresh().catch(()=>tell('刷新历史失败，请稍后重试'))})
init().catch(e=>{if($('shell').hidden){$('login').hidden=false;$('loginError').textContent=e.message}else tell(e.message)})
})()
