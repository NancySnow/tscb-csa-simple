import {randomBytes,timingSafeEqual,scrypt as sc,createCipheriv,createDecipheriv} from 'node:crypto'
import {promisify} from 'node:util'
import {rows,one,insert,tx,fail,sha,id} from './db.mjs'
const scrypt=promisify(sc),text=x=>String(x??'').trim()
async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await scrypt(password, salt, 64);
  return `${salt}:${Buffer.from(hash).toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [salt, hex] = text(stored).split(":");
  if (!salt || !hex) return false;
  const actual = Buffer.from(await scrypt(password, salt, 64));
  const expected = Buffer.from(hex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function agentTokenLoginUrl() {
  const configured = text(process.env.AGENT_TOKEN_LOGIN_URL);
  if (configured) return configured;
  return process.env.NODE_ENV === "test" ? "" : "http://internal-auth.tscb.top/api/login";
}
const key=Buffer.from(sha(process.env.SIMPLE_AUTH_KEY),'hex')
function crypt(value,sid,decrypt=false){
 const buf=Buffer.from(value,decrypt?'base64':'utf8'),iv=decrypt?buf.subarray(0,12):randomBytes(12)
 const c=(decrypt?createDecipheriv:createCipheriv)('aes-256-gcm',key,iv)
 c.setAAD(Buffer.from(sid))
 if(decrypt)c.setAuthTag(buf.subarray(12,28))
 const r=Buffer.concat([c.update(decrypt?buf.subarray(28):buf),c.final()])
 return decrypt?r.toString():Buffer.concat([iv,c.getAuthTag(),r]).toString('base64')
}
export async function session(auth){
 const a=auth.startsWith('Bearer ')&&await one("select a.id,a.username,a.display_name name,a.display_name as \"displayName\",a.role,a.status,a.tms_account as \"tmsAccount\",a.tms_nickname as \"tmsNickname\",s.id sid,f.mime_type,f.payload from app.sessions s join app.accounts a on a.id=s.account_id left join app.files f on f.id=a.avatar_file_id where s.token_hash=$1 and s.revoked_at is null and s.expires_at>now() and a.status='active'",[sha(auth.slice(7))])
 if(!a)fail(401,'请重新登录','INVALID_TOKEN')
 const {mime_type,payload,sid,...u}=a
 return Object.defineProperty({...u,avatar:payload?'data:'+mime_type+';base64,'+payload.toString('base64'):''},'sid',{value:sid})
}
const attempts=new Map()
export async function login(b,a){
 const name=text(b.username),password=b.password
 if(!name||typeof password!=='string'||!password||password.length>500||name.length>100)fail(400,'请检查用户名和密码')
 const k=name.toLowerCase(),now=Date.now()
 for(const [x,v] of attempts)if(now-v.at>60000)attempts.delete(x)
 const v=attempts.get(k)||{at:now,n:0}
 attempts.set(k,v)
 if(++v.n>10)fail(429,'请稍后重试')
 let t
 if(a||b.mode==='tms'){
 const r=await fetch(agentTokenLoginUrl(),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:name,password,code:text(b.code)}),signal:AbortSignal.timeout(15000)}).catch(()=>null)
 const j=await r?.json().catch(()=>null)
 if(!j)fail(502,'TMS 暂不可用')
 if(!r.ok||j.code!==200||!j.data?.username||!j.data.mcp_key)fail(403,'TMS 登录失败，请检查账号和授权','TMS_LOGIN_FAILED')
 t=j.data
 }
 const token=randomBytes(32).toString('hex'),sid=a?.sid||id(),expiresAt=new Date(now+28800000)
 await tx(async c=>{
 let u=a
 if(!a&&t){
 await c.query('select pg_advisory_xact_lock(73622)')
 let choices=await rows('select * from app.accounts where tms_account=$1',[t.username],c)
 u=choices.length>1?choices.find(x=>x.id===process.env.APPROVED_ADMIN_ID&&x.role==='admin'&&t.username===process.env.APPROVED_TMS):choices[0]
 if(!u&&choices.length)fail(409,'绑定冲突')
 if(!u)u=await one("select * from app.accounts where username=$1 and role='agent' and coalesce(tms_account,'')=''",[t.username],c)
 if(!u){
 u={id:id(),username:t.username,display_name:t.nickname||t.username,status:'active',role:'agent',created_by:'tms-login'}
 await insert(c,'app.accounts',u)
 }
 await c.query('update app.accounts set tms_account=$1,tms_nickname=$2 where id=$3',[t.username,t.nickname,u.id])
 }else if(!a){
 u=await one('select * from app.accounts where lower(username)=lower($1)',[name],c)
 if(!u||!await verifyPassword(password,u.password_hash))fail(401,'账号或密码错误')
 }
 if(u.status!=='active')fail(403,'账号已停用')
 if(!a)await insert(c,'app.sessions',{id:sid,account_id:u.id,token_hash:sha(token),expires_at:expiresAt})
 if(t){
 await c.query("update app.tms_credentials set revoked_at=now() where session_id=$1",[sid])
 await insert(c,'app.tms_credentials',{id:id(),account_id:u.id,session_id:sid,tms_username:t.username,tms_nickname:t.nickname,tms_role:t.role,encrypted_mcp_key:crypt(t.mcp_key,sid),key_version:1,key_fingerprint:sha(t.mcp_key),expires_at:expiresAt})
 }
 })
 attempts.delete(k)
 return a?{connected:true,account:t.username,nickname:t.nickname,expiresAt}:{token,expiresAt,account:await session('Bearer '+token)}
}
export async function credential(a){
 const t=await one('select * from app.tms_credentials where account_id=$1 and session_id=$2 and revoked_at is null and expires_at>now() order by created_at desc limit 1',[a.id,a.sid])
 if(t)return {username:t.tms_username,nickname:t.tms_nickname,role:t.tms_role,mcpKey:crypt(t.encrypted_mcp_key,a.sid,true),expiresAt:t.expires_at}
}
export async function profile(path,b,a,auth){
 let requiresReauth=false
 await tx(async c=>{
 if(path==='account/profile'){
 const u=await one('select * from app.accounts where id=$1 for update',[a.id],c)
 if(!await verifyPassword(String(b.currentPassword||''),u.password_hash))fail(403,'密码错误')
 if(!text(b.displayName)||!text(b.username)||b.newPassword&&b.newPassword.length<10)fail(400,'信息无效')
 requiresReauth=!!b.newPassword||b.username!==u.username
 await c.query('update app.accounts set display_name=$1,username=$2,password_hash=$3,updated_at=now() where id=$4',[text(b.displayName),text(b.username),b.newPassword?await hashPassword(b.newPassword):u.password_hash,a.id])
 if(requiresReauth)await c.query('update app.sessions set revoked_at=now() where account_id=$1',[a.id])
 }else{
 const m=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(b.avatar)
 if(!m||m[2].length>1500000)fail(400,'头像无效')
 const payload=Buffer.from(m[2],'base64'),fid=id()
 await insert(c,'app.files',{id:fid,purpose:'avatar',mime_type:m[1],payload,size_bytes:payload.length,sha256:sha(payload),uploaded_by:a.id,storage_backend:'db'})
 await c.query('update app.accounts set avatar_file_id=$1,avatar_updated_at=now() where id=$2',[fid,a.id])
 }
 })
 return {requiresReauth,account:requiresReauth?null:await session(auth)}
}
