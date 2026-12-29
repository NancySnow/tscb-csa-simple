import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {rows,pool} from './db.mjs'
import {AI_CORPUS} from '../tscb-csa/knowledge/ai-corpus.mjs'
import Excel from 'exceljs'
const dir='private/01-客服实操业务知识-20261028/', files=fs.readdirSync(dir)
const html=JSON.parse(fs.readFileSync('private/知识问答Agent-单文件版.html','utf8').match(/id="kb-data"[^>]*>(.*?)<\/script>/s)[1])
const labels=['公共话术',...Array.from(fs.readFileSync('../tscb-csa/web/app.js','utf8').split('const KB_CLASSES = [')[1].split('];')[0].matchAll(/name: "([^"]+)"/g),m=>m[1])]
if(labels.length!==16||html.items.length!==44)throw Error('source changed')
await rows(`create table if not exists groups1(id int primary key,label text unique);
create table if not exists topics(name text primary key,parent int references groups1 not null);
create table if not exists cards(id text primary key,topic text references topics on update cascade not null,title text not null,body text not null,keywords text,source text,doc text,hold text,owner text);
create table if not exists scans(path text primary key,ocr text);`)
for(let [i,l] of labels.entries()) await rows('insert into groups1 values($1,$2) on conflict do nothing',[i,l])
const topics=['安抚话术','客户对接','计费与重量','系统下单','入仓要求','发票审核','数据与转单号','费用项目','税务与发票','报关与资质','保价规则','时效与派送','提单与底单','异常处理','取消与退件','申报标识']
async function topic(i,t){await rows('insert into topics values($1,$2) on conflict do nothing',[t,i]);if((await rows('select parent from topics where name=$1',[t]))[0].parent!==i)throw Error(t)}
for(let [i,t] of topics.entries())await topic(i,t)
async function add(id,i,t,title,body,doc,hold='',keys=''){
 t=t||topics[i];await topic(i,t)
 await rows('insert into cards values($1,$2,$3,$4,$5,$6,$7,$8,null) on conflict do nothing',[id,t,title,body,keys,id.startsWith('H')?'高置信':'钉钉',doc,hold])
}
for(let [n,x] of html.items.entries()){
 const i=n<9?9:n<11?12:n<16?9:n<19?8:n<30?11:n===31?3:n===32?10:n<36?13:n<38?2:0
 let t=n>=11&&n<=15?'9810 申报':n>=27&&n<=29?'FIST 与送达时段':n>=33&&n<=35?'理赔与申诉':null
 await add('H'+(n+1),i,t,x.title,x.answer,html.meta.source,[3,19,20,33].includes(n)?'口径待确认':[25,29].includes(n)?'信息有效性待核实':'',[...x.tags,...x.questions].join(' '))
}
let docs=AI_CORPUS.filter(x=>x.sourceBatch==='20261028'&&x.sourceGroup==='01-客服实操业务知识')
if(docs.length!==458)throw Error('batch')
let seen=new Set()
for(let x of docs){
 let f=x.sourceFile,b=x.text.trim(),k=b.replace(/\s/g,'')
 if(!files.includes(f))throw Error(f)
 if(f.endsWith('xlsx')||seen.has(k))continue
 seen.add(k)
 let i=({'10':5,2:3,3:5,4:9,5:13,6:10,7:8,8:6,9:11})[parseInt(f)]
 if(f.startsWith('4.6'))i=12
 if(i===11&&/开查|未提取|理赔/.test(b))i=13
 let t=i===9&&/9810/.test(b)?'9810 申报':i===8?'贴标与日常操作':null
 let hold=/100\s*kg|150\s*kg|75\s*天|目的国后60天|美中.{0,12}天|卸船只要/i.test(b)?'口径待确认':k.length<12||/账号[：:]|密码|身份证号|1[3-9]\d{9}/.test(b)?'上下文或隐私待核实':''
 await add(x.id,i,t,b.slice(0,34),b,f,hold,x.title)
}
for(let f of files.filter(f=>/^(3\.3|4\.1|4\.2)/.test(f)&&f.endsWith('xlsx'))){
 let wb=new Excel.Workbook();await wb.xlsx.readFile(dir+f)
 for(let sheet of wb.worksheets){
 let lines=[]
 sheet.eachRow((r,n)=>{
 let a=[];r.eachCell(c=>{let v=c.type===6?c.result:c.text;if(v!=null&&String(v).trim()&&(!c.isMerged||c.master===c))a.push(c.col+'='+String(v).trim())})
 if(a.length)lines.push([n,a.join(' ｜ ')])
 })
 if(!lines.length)continue; if(f.startsWith('4.2')){fs.writeFileSync('private/project-only.json',JSON.stringify(lines));continue}
 let header=lines.shift()?.[1]||''

 for(let [n,b] of lines){
 let id='X'+f.slice(0,5)+'-'+sheet.id+'-'+n
 const row=sheet.getRow(n), val=i=>row.getCell(i).text.trim()
 if(f.startsWith('3')){
 let title=val(2)||val(3),body=b,hold='表格待复核'
 if(n<=10){body='全渠道拒收：'+title;hold=''}
 else if(n===11){body=title;hold=''}
 else if(n>=15&&n<=26){
 body=title+'。'+[3,4,5,6,7,8].filter(i=>val(i)).map(i=>(sheet.getRow(13).getCell(i).text||'出货要求')+'：'+val(i)).join('；');hold=''
 }else if(n===39||n===40){body=title+' 接货准则：'+val(3);hold=''}
 else if(n>44){body=title+' '+[45,48,53,58].filter(i=>i<=n).slice(-1).map(i=>sheet.getRow(i).getCell(3).text)[0]+' '+val(3);title=body.slice(0,36)}
 await add(id,5,'敏感品认定',title.slice(0,55),body,f,hold)
 }else{
 const client=f.startsWith('4.1.1')
 let info=(client?[[1,2],[3,4],[6,7],[8,9]]:[[1,2]]).filter(([i,j])=>val(i)&&val(j)).map(([i,j])=>(client?(i<=3?'盛森pro/盛森/盛速':'盛稳达'):sheet.name)+' '+val(i)+' 报关分区 '+val(j)).join('；')
 if(info)await add(id,9,'合并报关',info.slice(0,40),info,f,client?'':'客服版待复核')
 if(!client&&row.values.some(v=>typeof v==='string'&&v.length>20))await add(id+'note',9,'合并报关',sheet.name+' 内部说明',b,f,'口径待确认')
 }
 } }}
await add('D-PARTNER',13,'开查与索赔模板','合作方的区分 · UPS / 联邦开查与索赔发票',fs.readFileSync('private/partner-note.txt','utf8'),'合作方的区分.docx')
for(let p of fs.readdirSync('private/images',{recursive:true}).filter(p=>p.endsWith('.txt')))await rows('insert into scans values($1,$2) on conflict(path) do update set ocr=excluded.ocr',[p.slice(0,-4),fs.readFileSync('private/images/'+p,'utf8')])
console.log(await rows('select source,hold,count(*) from cards group by 1,2'),await rows('select count(*) from scans'))
await pool.end()
