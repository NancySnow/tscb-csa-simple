import {server} from './service.mjs'
import chromium from '@sparticuz/chromium'
import {chromium as pw} from 'playwright-core'
import assert from 'node:assert/strict'
import {pool,one,rows,id,sha,cfg} from './db.mjs'
assert.equal(cfg.database,'v2_simple')
const token=id()
await rows("insert into app.sessions(id,account_id,token_hash,expires_at) values($1,$2,$3,now()+interval '2 minutes')",[id(),process.env.APPROVED_ADMIN_ID,sha(token)])
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const root='http://127.0.0.1:'+server.address().port
const browser=await pw.launch({args:chromium.args,executablePath:await chromium.executablePath()})
try{
const p=await browser.newPage()
p.setDefaultTimeout(5500)
p.on('pageerror',e=>console.log('page',e.name,e.message.slice(0,90)))
p.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname.slice(0,60))})
await p.addInitScript(t=>localStorage.setItem('ts-kb-manage-token-v1',t),token)
for(const page of ['/','/traditional-search.html','/traditional-search-mobile.html','/pg.html','/全接口对比.html']){
 await p.goto(root+page,{waitUntil:'domcontentloaded'})
 await p.waitForTimeout(900);console.log(new URL(p.url()).pathname)
 console.log(page,await p.locator('body').evaluate(b=>b.innerText.length))
 if(page==='/'){assert(await p.isVisible("#foldHistory + #logout"));await p.click('#foldHistory');assert(await p.isVisible('#openHistory + #logout'))}
}
}finally{await browser.close();server.close();await pool.end()}
