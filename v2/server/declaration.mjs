import {createHash} from 'node:crypto';
import {callTool} from './tms-services.mjs';
const query='check_declare_information', service='basicdeclare';
const columns=[
 ['sysPackBoxNo','系统箱号','fixed'],['packBoxNo','货箱号','fixed'],
 ['chineseGoodsName','中文品名'],['englishGoodsName','英文品名'],['declarQuantity','申报数量','qty'],
 ['declarUnitPrice','申报单价','decimal'],['goodsImage','产品图片','image'],['customsCode','海关编码'],
 ['material','材质'],['purpose','用途'],['brand','品牌'],['modle','型号'],['goodsWeight','产品重量','decimal'],
 ['sku','产品SKU'],['electricity','是否带电','flag'],['magnetism','是否带磁','flag'],
 ['liquid','是否液体','flag'],['powder','是否粉末','flag'],['isPaste','是否膏体','flag']
];
const details=b=>b?.declareInformation?.packBoxProductDetailList;
const revision=b=>createHash('sha256').update(JSON.stringify(b.declareInformation)).digest('hex');
const locked=new Set();
const fail=message=>({ok:false,kind:'error',error:{code:'DECLARATION',message}});
async function read(bill,user,call){
 const data=await call(service,query,{keyWordList:bill},user,30000);
 const matches=(Array.isArray(data)?data:[data]).filter(b=>b?.wayBillNo===bill);
 return matches.length===1?matches[0]:null;
}
function productImage(row){
 const sources=[row.goodsImageUrl,row.goodsImage].filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim());
 for(const src of sources){
  if(/^https?:\/\//i.test(src)||/^data:image\/(png|jpeg|gif|webp|bmp);base64,/i.test(src))return src;
  if(src.startsWith('//'))return 'https:'+src;
 }
 const key=sources[0]||'';
 const base=process.env.TMS_GOODS_IMAGE_BASE_URL;
 if(base&&/^https?:\/\//i.test(base)&&key&&!key.includes('..')&&/^[/\w.-]+$/.test(key))
  return base.replace(/\/+$/,'')+'/'+key.replace(/^\/+/,'');
 return key;
}
function view(b,focus){
 const list=details(b);
 const base={ok:true,kind:'text',verified:true,tool:service+'/'+query};
 if(!Array.isArray(list)||!list.length)return {...base,emptyData:true,text:'未查到可编辑的申报明细，请核对运单和货箱。'};
 const rows=list.map(row=>Object.fromEntries(columns.map(([key])=>[key,key==='goodsImage'?productImage(row):row[key]??''])));
 const hint=focus==='image'?'双击产品图片或图片占位框，即可选择新图。':focus==='qty'?'双击申报数量，即可修改数量。':'双击申报字段可编辑，双击产品图片可换图。';
 return {...base,text:b.wayBillNo+' · '+list.length+' 条申报明细。'+hint+'核对后点击「确认提交」。',
 declaration:{bill:b.wayBillNo,revision:revision(b),columns,rows,focus}};
}
export async function declarationFor(q,selected,ids,user,session,call=callTool){
 const image=/(?:货物|产品|商品|申报)(?:图|照片)|换图|上传.{0,5}图/.test(q);
 const explicit=image||/申报(?:的)?(?:品名|数量|信息|明细|单价|材质|重量)|货箱.*申报/.test(q);
 if(!explicit&&!/^basicdeclare\/(?:check_declare_information|change_declare_information|change_goods_image)$/.test(selected))return;
 if(ids.length!==1||!/^TS\d{10,15}$/.test(ids[0]))return;
 const bill=ids[0];
 const focus=image||selected==='basicdeclare/change_goods_image'?'image':/改|调整|变更/.test(q)&&/数量/.test(q)?'qty':'';
 const b=await read(bill,user,call);
 session.lastIds=[bill];session.pending=null;
 return view(b,focus);
}
function parse(type,value){
 if(typeof value!=='string'||value.length>2000)throw Error('字段格式不正确');
 value=value.trim();
 if(type==='qty'&&(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(+value)))throw Error('申报数量必须为正整数');
 if(type==='decimal'&&(!/^\d+(\.\d+)?$/.test(value)||!Number.isFinite(+value)))throw Error('单价和重量必须为非负数');
 if(type==='flag'&&!['是','否'].includes(value))throw Error('请选择是或否');
 return type==='qty'||type==='decimal'?Number(value):value;
}
export async function saveDeclaration(body,user,call=callTool){
 const {bill,changes,revision:rev}=body.declaration||{};
 if(body.allow!==true||typeof bill!=='string'||!/^TS\d{10,15}$/.test(bill)||!Array.isArray(changes)||!changes.length)return fail('请核对运单并确认修改。');
 if(locked.has(bill))return fail('该票正在提交，请稍后重新查询。');
 locked.add(bill);
 let stage='读取申报信息';
 try{
  const b=await read(bill,user,call),list=details(b);
  if(!b?.declareInformation?.id||!Array.isArray(list)||!list.length||revision(b)!==rev)return fail('申报明细已变化或无法读取，请重新查询后编辑。');
  const uploads=[],seen=new Set();
  stage='校验';
  for(const {index,key,value} of changes){
   const col=columns.find(c=>c[0]===key),row=list[index],id=index+':'+key;
   if(!Number.isInteger(index)||!row?.id||!col||col[2]==='fixed'||seen.has(id))return fail('明细行或字段无效，请重新查询。');
   seen.add(id);
   if(col[2]==='image'){
    if(typeof value!=='string'||value.length>27962028||!(/^(?:iVBORw0KGgo|\/9j\/|R0lGOD|Qk|UklGR)/.test(value))||Buffer.from(value,'base64').toString('base64')!==value)return fail('图片格式不支持或超过 20 MB。');
    uploads.push({row,value});
   }else row[key]=parse(col[2],value);
  }
  if(list.some(r=>!r.id||![r.chineseGoodsName,r.englishGoodsName].some(v=>String(v??'').trim())||!Number.isSafeInteger(+r.declarQuantity)||+r.declarQuantity<=0))return fail('每行请保留至少一个品名并填写正整数数量。');
  stage='上传图片';
  for(const {row,value} of uploads){
   const res=await call(service,'change_goods_image',{image_base64:value},user,90000);
   const key=(Array.isArray(res)?res[0]:res)?.objectKey;
   if(typeof key!=='string'||!key.trim())return fail('未取得图片路径，申报未提交。');
   row.goodsImage=row.goodsImageUrl=key;
  }
  if(uploads.length){
   const latest=await read(bill,user,call);
   if(!details(latest)||revision(latest)!==rev)return fail('上传期间申报已变化，请重新查询。申报未提交。');
  }
  stage='提交申报';
  const result=await call(service,'change_declare_information',{wayBillList:[b]},user,60000);
  const saved=(Array.isArray(result)?result:[result]).find(x=>x?.wayBillNo===bill);
  if(saved?.isUpdateSuccess!==true)return fail(saved?.updateFailReason||'未确认保存成功，请重新查单核实。');
  stage='刷新';
  const fresh=await read(bill,user,call);
  return {ok:true,executed:true,kind:'text',text:'申报已保存。',declaration:details(fresh)?.length?view(fresh,'').declaration:null};
 }catch(e){
  if(stage==='刷新')return {ok:true,executed:true,kind:'text',text:'申报已保存，请重新查询最新明细。'};
  return fail(stage==='校验'?e.message:stage+'未完成，请重新查询核实。');
 }finally{locked.delete(bill)}
}
