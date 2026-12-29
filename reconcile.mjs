import {pool,rows} from './db.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db=await pool.connect()
try{
await db.query('begin')
await db.query('create table if not exists raw_evidence (id text primary key,data jsonb)')
const cards=(await db.query("select * from cards where id like 'X%' and owner is null")).rows
const client=cards.filter(x=>x.id.startsWith('X4.1.1')).flatMap(x=>x.body.split('；'))
for(const x of cards){
 if(x.hold==='客服版待复核'){
 const [a,b]=x.body.split(' 报关分区 '),w=a.split(' ').pop(),key=x.id.startsWith('X4.1.2-1')?'盛森pro/盛森/盛速':'盛稳达'
 assert(client.includes(key+' '+w+' 报关分区 '+b))
 }else if(x.hold==='表格待复核'){
 const n=Number(x.id.split('-').pop())
 if(n===28){await db.query("update cards set body='产品上有UL标：盛森PRO/美森特惠/盛森渠道按敏感品，其他渠道UL免附加费。',hold='' where id=$1",[x.id]);continue}
 if(n>=31&&n<=34)await db.query("insert into cards values($1,'敏感品认定',$2,$3,'','钉钉',$4,'',null) on conflict do nothing",['EXEMPT-'+n,'敏感附加费减免 · '+x.body.split(' ｜ ')[0].slice(2),'以下可免敏感附加费：'+x.body.split(' ｜ ')[0].slice(2),x.doc])
 }else continue
 await db.query('insert into raw_evidence values($1,$2) on conflict do nothing',[x.id,x])
 await db.query('delete from cards where id=$1 and hold=$2 and owner is null',[x.id,x.hold])
}
await db.query("update cards set hold='渠道条件待核实' where id like 'X3.3%' and body like '%华东-盛速可以收%'")
await db.query("update cards set hold='原文链接待核实' where id in ('DOC-0095','DOC-0096','DOC-0357','DOC-0473')")
await db.query("update cards set hold='仅目录' where id='DOC-0006'")
for(let p of fs.readdirSync('private/images',{recursive:true}).filter(p=>p.endsWith('.txt')))await db.query('insert into scans values($1,$2) on conflict(path) do update set ocr=excluded.ocr',[p.slice(0,-4),fs.readFileSync('private/images/'+p,'utf8')])
await db.query('commit')
} catch(e){await db.query('rollback');throw e}finally{db.release()}
console.log(await rows('select source,hold,count(*) from cards group by 1,2'),await rows("select count(*) total,count(*) filter(where length(trim(ocr))>0) valid from scans"))
await pool.end()
