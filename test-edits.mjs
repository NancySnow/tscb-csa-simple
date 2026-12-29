import {server} from './service.mjs'
import {pool} from './db.mjs'
import assert from 'node:assert/strict'
const client=await pool.connect()
const fetchReal=global.fetch
global.fetch=(url,opt)=>{assert.equal(url,'http://127.0.0.1:8800/api/manage/session');return Response.json({data:{account:{role:opt.headers.authorization.slice(7),id:'test'}}})}
await client.query('begin')
pool.query=(q,v)=>client.query(q,v)
pool.connect=async()=>({query:(q,v)=>['begin','commit','rollback'].includes(q)?null:client.query(q,v),release:()=>{}})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const call=(p,b,role='admin')=>fetchReal('http://127.0.0.1:'+server.address().port+'/simple/'+p,{method:b?'POST':'GET',headers:{authorization:'Bearer '+role,'Content-Type':'application/json'},body:JSON.stringify(b)})
try{
const data={title:'模拟测试',body:'测试回复',topic:'模拟二级'}
assert.equal((await call('save',data,'staff')).status,403)
assert.equal((await call('topic',{name:data.topic,parent:1})).status,200)
assert.equal((await call('save',data)).status,200)
assert.equal((await call('topic',{old:data.topic,name:'客户对接',merge:true})).status,200)
const list=await (await call('library',undefined,'staff')).json()
assert(!list.cards.some(x=>x.hold))
assert.equal(list.cards.find(c=>c.title===data.title).topic,'客户对接')
assert.equal((await call('topic',{old:'客户对接',name:'系统下单',merge:true})).status,400)
console.log('permissions and save ok')
}finally{await client.query('rollback');client.release();await pool.end();server.close()}
