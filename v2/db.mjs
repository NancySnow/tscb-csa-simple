import pg from 'pg'
import {randomUUID,createHash} from 'node:crypto'
export const cfg={host:'127.0.0.1',port:5422,user:'csa_runtime',database:process.env.V2_DB||'simple',password:process.env.RUNTIME_PASSWORD,max:8,options:'-c timezone=Asia/Shanghai'}
if(!['simple','v2_simple'].includes(cfg.database))throw Error('database')
export const pool=new pg.Pool(cfg)
export async function tx(fn){const c=await pool.connect();try{await c.query('begin');const out=await fn(c);await c.query('commit');return out}catch(e){await c.query('rollback');throw e}finally{c.release()}}
export const rows=async(q,v,c=pool)=>(await c.query(q,v)).rows
export const one=async(...a)=>(await rows(...a))[0]
export const id=randomUUID,sha=b=>createHash('sha256').update(b).digest('hex')
export function fail(status,message,code='REQUEST_FAILED'){throw Object.assign(Error(message),{status,code})}
export const json=x=>JSON.stringify(x??null)
export async function insert(c,t,obj,on=''){
 const keys=Object.keys(obj)
 return c.query('insert into '+t+' ('+keys.join(',')+') values ('+keys.map((_,i)=>'$'+(i+1)).join(',')+') '+on,Object.values(obj))
}
