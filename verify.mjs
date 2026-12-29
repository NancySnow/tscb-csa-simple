import fs from 'fs'
import {execFileSync} from 'child_process'
import {AI_CORPUS} from '../tscb-csa/knowledge/ai-corpus.mjs'
import {rows,pool} from './db.mjs'
const dir='private/01-客服实操业务知识-20261028/'
const norm=x=>x.replace(/[^\p{L}\p{N}]/gu,'').toLowerCase()
let list=AI_CORPUS.filter(x=>x.sourceGroup==='01-客服实操业务知识'&&x.sourceBatch==='20261028')
const report=[]
for(let f of new Set(list.map(x=>x.sourceFile))){
 if(f.endsWith('xlsx'))continue
 let file=dir+f,unzip=(...a)=>execFileSync('unzip',a,{maxBuffer:10000000}).toString()
 let data=f.endsWith('wps')?fs.readFileSync(file,'utf16le'):unzip('-p',file,...unzip('-Z1',file).split('\n').filter(x=>/^(word\/document|ppt\/slides\/slide\d+)\.xml$/.test(x))).replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
 const origin=norm(data)
 for(let x of list.filter(x=>x.sourceFile===f)){
 const s=norm(x.text);if(origin.includes(s))continue
 let missing=[]
 for(let n=0;n<s.length;n+=8)if(!origin.includes(s.slice(n,n+8)))missing.push(s.slice(n,n+8))
 report.push([x.id,s.length,missing.length,missing.slice(0,3)])
 }
}
console.log(report)
fs.writeFileSync('private/unmatched.json',JSON.stringify(report))
console.log(await rows("select id from cards where hold='' and (body like '%[object Object]%' or body='' or title='')"))
console.log(await rows("select count(*) as empty from scans where length(trim(ocr))=0"))
await pool.end()
