import {createHash} from 'node:crypto';
import {callTool} from './tms-services.mjs';
import {checkWriteIds} from './tms-run.mjs';

const label='私人地址';
const tools={labels:'check_labels_remote',boxes:'check_cargo_box'};
const pending=new Set();
const err=message=>({ok:false,kind:'error',error:{code:'CARGO_PANEL',message}});
const list=v=>Array.isArray(v)?v:v?[v]:[];
const bool=v=>v===true||v==='true'?true:v===false||v==='false'?false:null;
export function cargoIntent(q,id){
 if(/私人地址/.test(q)&&!/模板|下单指引|地址库|收件人/.test(q))
   return /移除|取消|去掉|删除/.test(q)?'remove_label':/添加|加上|打上/.test(q)?'add_label':'check_labels_remote';
 if(/偏远/.test(q)&&!/费用|偏远费/.test(q))return 'check_labels_remote';
 if(/(?:删|移除).*?(?:货箱|箱子|个箱|[一\d]箱)/.test(q))return 'delete_pack_box';
 if(/几箱|各箱号|货箱明细/.test(q)&&!/申报|导出|下载|转单/.test(q))return 'check_cargo_box';
 if(id?.startsWith('cargobox/'))return id.split('/')[1];
}
export const cargoQuery=t=>['delete_pack_box','check_cargo_box'].includes(t)?tools.boxes:tools.labels;
function panel(r,kind){
 const {wayBillNo:bill,wayStatusName:status,consumerName:customer,serviceTypeName:service}=r;
 const v={bill,status,customer,service,kind};
 if(kind==='labels'){
  v.labels=Array.isArray(r.wayBillIdentityClassList)?r.wayBillIdentityClassList:null;
  v.private=v.labels?v.labels.includes(label):null;
  v.remote=bool(r.isRemote);v.flow=bool(r.financialTransactionStatus);
 }else{
  v.total=Number(r.boxQuantity);
  v.boxes=list(r.packBoxVoList).map(x=>({number:x.number,no:x.packBoxNo,warehouse:x.goodsWarehouse,status:x.boxStatusName}));
  const reasons=[];
  if(!['已下单','已收货','调度中'].includes(status))reasons.push('运单状态为'+(status||'未知')+'，仅已下单、已收货、调度中可删除');
  if(v.total<=1)reasons.push('至少保留 1 箱');
  const boxes=list(r.packBoxVoList);
  if(!boxes.length||v.total!==boxes.length||boxes.some(x=>!x.id||!x.wayBillId||!x.packBoxNo)||new Set(boxes.map(x=>x.id)).size!==boxes.length||new Set(boxes.map(x=>x.wayBillId)).size!==1)reasons.push('货箱明细不完整，请重新查询');
  v.lock=reasons.join('；');
 }
 v.version=createHash('sha256').update(JSON.stringify([v,kind==='boxes'?r.packBoxVoList:null])).digest('hex');
 return v;
}
export async function queryCargo(intent,args,user,session,call=callTool){
 const tool=cargoQuery(intent),kind=tool===tools.boxes?'boxes':'labels';
 const filters=Object.fromEntries(['keyWordList','consumerName','serviceType'].filter(k=>args[k]).map(k=>[k,args[k]]));
 if(!Object.keys(filters).length)return {kind:'ask',text:'请提供运单号、客户或渠道。'};
 const rows=list(await call('cargobox',tool,filters,user,45000)).filter(r=>r.wayBillNo);
 session.pending=null;session.lastIds=rows.map(r=>r.wayBillNo);
 const cargo=rows.map(r=>panel(r,kind));
 const text=!rows.length?'未查到符合条件的运单。':kind==='boxes'?'货箱明细 · 勾选要删除的货箱，核对后确认。每票至少保留 1 箱。':'运单标识 · 双击「私人地址」切换是或否，确认后生效。偏远和财务流水只读。';
 return {ok:true,kind:'text',verified:true,tool:'cargobox/'+tool,emptyData:!rows.length,text,cargo,intent};
}
export async function submitCargo(body,user,call=callTool){
 const {bill,kind,version,indices,desired}=body.cargo||{};
 if(body.allow!==true||typeof bill!=='string'||!/^TS\d{8,}$/.test(bill)||!Object.hasOwn(tools,kind))return err('请核对运单并确认操作。');
 const args={keyWordList:bill},blocked=checkWriteIds(args);
 if(blocked)return err(blocked);
 if(pending.has(bill))return err('该票正在处理，请勿重复提交。');
 pending.add(bill);
 const load=async()=>{
  const rs=list(await call('cargobox',tools[kind],args,user,45000)).filter(x=>x.wayBillNo===bill);
  if(rs.length!==1)throw Error();
  return rs[0];
 };
 let sent=false,succeeded=false,tool;
 try{
  const r=await load(),v=panel(r,kind);
  if(v.version!==version)return err('运单信息已变化，请重新查询后操作。');
  let payload,flag,selected;
  if(kind==='labels'){
   if(typeof desired!=='boolean'||v.private===null||desired===v.private)return err('标识未变化或状态未知。');
   tool=desired?'add_label':'remove_label';payload=args;flag=desired?'add_success':'remove_success';
  }else{
   if(v.lock)return err(v.lock);
   if(!Array.isArray(indices)||!indices.length||indices.length>=v.total||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0||i>=v.total))return err('请核对勾选范围，每票至少保留 1 箱。');
   selected=indices.map(i=>r.packBoxVoList[i]);
   tool='delete_pack_box';flag='isDeleteSuccess';
   payload={wayBillList:[{...r,packBoxVoList:selected}]};
  }
  sent=true;
  const result=list(await call('cargobox',tool,payload,user,60000)).find(x=>x.wayBillNo===bill);
  succeeded=result?.[flag]===true;
  const next=panel(await load(),kind);
  const match=kind==='labels'?next.private===desired:next.total===v.total-selected.length&&selected.every(x=>!next.boxes.some(y=>y.no===x.packBoxNo));
  const ok=succeeded&&match;
  const message=ok?(kind==='labels'?'私人地址标识已'+(desired?'添加':'移除'):'已删除 '+selected.length+' 箱')+'，已刷新。':result?.deleteFailReason||result?.add_fail_reason||result?.remove_fail_reason||'未核实操作成功，请检查刷新后的结果。';
  return {kind:'text',card:'cargobox/'+tool,ok,executed:succeeded,text:message,cargo:[next],...(!ok?{error:{message}}:{})};
 }catch{
  return err(succeeded?'接口报告已执行，刷新失败，请重新查询，勿重复提交。':sent?'结果不明，请重新查询后核对，勿重复提交。':'查询失败，尚未提交。');
 }finally{pending.delete(bill)}
}
