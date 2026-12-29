import {server,answer} from './service.mjs'
import chromium from '@sparticuz/chromium'
import {chromium as pw} from 'playwright-core'
import assert from 'node:assert/strict'
import {pool} from './db.mjs'
const orig=global.fetch
global.fetch=(url,opt)=>url==='http://127.0.0.1:8800/api/manage/session'&&opt.headers.authorization==='Bearer synthetic'?Response.json({data:{account:{id:'sim',role:'admin'}}}):orig(url,opt)
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const root='http://127.0.0.1:'+server.address().port
const browser=await pw.launch({args:chromium.args,executablePath:await chromium.executablePath()})
try{
const p=await browser.newPage()
p.setDefaultTimeout(4000)
p.on('pageerror',e=>console.log('page',e.message))
p.on('dialog',async d=>{console.log('dialog',d.message());await d.dismiss()})
await p.goto(root);assert(await p.isVisible('#login'))
await p.evaluate(()=>localStorage.setItem('ts-kb-manage-token-v1','synthetic'))
const data={session:{account:{username:'测试'}},projects:{items:[{name:'通用咨询',id:'pr'}]},conversations:{items:[{id:'co',projectId:'pr',title:'测试会话',updatedAt:'2026-12-29'}]},messages:{items:[{role:'user',content:'测试消息'}]},'tms/agent':{kind:'text',text:'模拟查件成功'}}
let calls=0
await p.route('**/api/manage/**',r=>{let k=new URL(r.request().url()).pathname.slice(12);if(k==='tms/agent')calls++;return r.fulfill({json:{ok:true,data:r.request().method()==='POST'&&k!=='tms/agent'?{item:{id:'co'}}:data[k]}})})
await p.reload()
await p.waitForSelector('#welcome')
assert(await p.isVisible("#foldHistory + #logout"));
await p.click("#foldHistory");assert(await p.isVisible("#openHistory + #logout"));assert(!await p.isVisible("#right"));await p.click("#openHistory");assert(await p.isVisible("#right"));assert(await p.isVisible("#logout"));assert.equal(await p.locator("#hint span").count(),5)
await p.click('#edit');await p.click('#add');await p.waitForSelector('#subject');await p.click('#close')
await p.click('#docs');await p.click('#review');await p.waitForSelector('.entry');await p.click('#held');await p.waitForSelector('.entry');await p.click('#close')
await p.click('[data-conv]');await p.getByText('测试消息').waitFor()
await p.click('#fresh');await p.fill('#question','模拟单号');await p.click('[data-action=tms]');await p.getByText('模拟查件成功').first().waitFor()
await p.route('**/simple/ask',r=>r.fulfill({json:{answer:'模拟答案',refs:[{id:'H1',source:'高置信',file:'资料',title:'资质'}]}}))
for(let m of ['查','润','查+润']){await p.fill('#question','测试提问');await p.click('[data-action="'+m+'"]');await p.waitForSelector('#send button:enabled')}
assert.equal(calls,1);assert.equal(await p.locator('[data-ref]').count(),3)
await p.locator('[data-ref]').first().click();await p.waitForSelector('details.entry[open]');await p.click('#close')
for(const width of [1440,1024,390]){
 await p.setViewportSize({width,height:830});if(width>800)await p.click('#fresh')
 console.log(width,await p.evaluate(()=>['shell','messages','compose','send'].map(id=>{let el=document.getElementById(id);return [el.clientWidth,el.scrollWidth,el.getBoundingClientRect().bottom]})))
}
await p.click("#openHistory");await p.click("#foldHistory");assert(await p.isVisible("#openHistory + #logout"));assert(!await p.isVisible("#right"));await p.click("#logout");await p.waitForSelector("#login")
for(const width of [390,1440]){await p.setViewportSize({width,height:830});await p.evaluate(()=>localStorage.setItem("ts-kb-manage-token-v1","synthetic"));await p.goto(root+"/traditional-search"+(width<760?"-mobile":"")+".html");await p.waitForSelector("#notesLogout");assert.equal((await p.innerText(".notes-top")).replace(/\s/g,""),"共享笔记退出返回");await p.click("#notesLogout");await p.waitForSelector("#login")}
console.log('smoke ok')
}finally{await browser.close();server.close();await pool.end()}
