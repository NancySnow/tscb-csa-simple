import {insert,rows,sha,id} from './db.mjs'
export async function writeNotes(c,s,prev){
 const save=async(t,o)=>{
 let keys=Object.keys(o).filter(x=>x!=='id')
 await insert(c,'app.'+t,o,'on conflict(id) do update set '+keys.map(x=>x+'=excluded.'+x).join(','))
 }
 let types=new Map(['常用链接','常用语','常用渠道','附加地址','其他'].map((name,i)=>['default:'+(i+1),{id:'default:'+(i+1),name,status:'active',builtIn:true}]))
 for(const t of s.traditionalSearchTypes)types.set(t.id,t)
 for(const x of s.traditionalSearchItems)if(![...types.values()].some(t=>t.name===x.type)){let key=id();types.set(key,{id:key,name:x.type,status:'active'})}
 let n=0
 for(const t of types.values())await save('note_types',{id:t.id,name:t.name,status:t.status,is_builtin:!!t.builtIn,sort_order:n++,created_by:t.createdBy,updated_by:t.updatedBy,created_at:t.createdAt,updated_at:t.updatedAt})
 for(const f of s.traditionalSearchFiles){
 if(prev?.has(f.id))continue
 const bytes=Buffer.from(f.contentBase64||'','base64')
 if(!f.deletedAt&&(!bytes.length||f.sha256&&sha(bytes)!==f.sha256))throw Error('note file verification')
 await insert(c,'app.files',{id:f.id,purpose:'note',original_name:f.name,mime_type:f.mimeType,extension:f.extension,size_bytes:bytes.length,sha256:sha(bytes),payload:bytes,storage_backend:'db',uploaded_by:f.uploadedBy,uploaded_at:f.uploadedAt,deleted_at:f.deletedAt})
 }
 for(const x of s.traditionalSearchItems){
 const t=[...types.values()].find(t=>t.name===x.type&&t.status==='active')||[...types.values()].find(t=>t.name===x.type)
 await save('notes',{id:x.id,type_id:t.id,title:x.title,content:x.content,keywords:x.keywords||[],status:x.status,copy_count:x.copyCount||0,view_count:x.viewCount||0,created_by:x.createdBy,updated_by:x.updatedBy,created_at:x.createdAt,updated_at:x.updatedAt})
 await c.query('delete from app.file_links where note_id=$1',[x.id])
 let j=0;for(const f of x.attachmentIds||[])await insert(c,'app.file_links',{id:id(),file_id:f,note_id:x.id,sort_order:j++})
 }
 for(const a of s.traditionalSearchAudit)await insert(c,'audit.change_log',{id:a.id,actor_id:a.actorId,action:a.action,entity_type:'note',entity_id:a.itemId,summary:a.summary,occurred_at:a.at})
}
