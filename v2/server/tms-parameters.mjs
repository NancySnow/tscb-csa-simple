import {readDb,searchCustomersLocal} from './customs-db.mjs';
// PPT 02 的规则快照。运行时不读取可编辑页面。
export const patterns={
  wayBillNo: /\b(TS\d{8,})\b/i,
  wayBillNoList: /\b(TS\d{8,})\b/gi,
  ladingBillNoList: /\b((?:ZIMU|COSU|MSCU|OOLU|ONEY|HLCU|CMAU|EGLV|WHLU)[A-Z0-9]{5,}|TDH[A-Z0-9]+(?:-\d+)?)\b/gi,
  internalCustomsNo: /内部(?:报关单|关单)号\s*(?:是|为|[:：])?\s*([A-Z0-9][A-Z0-9_-]*)/gi,
  customerNo: /客户单号\s*(?:是|为|[:：])?\s*([A-Z0-9][A-Z0-9_-]*)/gi,
  customerNoList: /客户(?:编号|编码)\s*(?:是|为|[:：])?\s*([A-Z0-9_-]+(?:[\s,，、;；]+[A-Z0-9_-]+)*)/gi,
  consumerNo: /客户(?:单号|参考号)\s*(?:是|为|[:：])?\s*([A-Z0-9][A-Z0-9_-]*)/gi,
  problemNo: /问题件号\s*(?:是|为|[:：])?\s*([A-Z0-9][A-Z0-9_-]*)/gi,
  consumerName: /客户(?:名称|全称)\s*(?:是|为|[:：])\s*([^，,；;。\n]+?)(?=走|使用|渠道|服务类型|[，,；;。\n]|$)/g,
  customerNickName: /客户(?:昵称|简称)\s*(?:是|为|[:：])\s*([^，,；;。\n]+)/g,
  serviceType: /(\bUPS\b|海运)/gi,
  pickingStartTime: /(?:拣货|揽货)(?:开始时间|时间|日期)?\s*(?:从|[:：])?\s*((?:\d{4}[-年])?\d{1,2}[-月]\d{1,2}[日号]?)/g,
  pickingEndTime: /(?:拣货|揽货)[^，,。；;\n]{0,24}?(?:到|至|截止|~|～)\s*((?:\d{4}[-年])?\d{1,2}[-月]\d{1,2}[日号]?)/g,
  orderCreateStartTime: /(?:下单|订单创建)(?:开始时间|时间|日期)?\s*(?:从|[:：])?\s*((?:\d{4}[-年])?\d{1,2}[-月]\d{1,2}[日号]?)/g,
  orderCreateEndTime: /(?:下单|订单创建)[^，,。；;\n]{0,24}?(?:到|至|截止|~|～)\s*((?:\d{4}[-年])?\d{1,2}[-月]\d{1,2}[日号]?)/g,
  addrCode: /\b([A-Z]{3,4}\d)\b/gi,
  postCode: /\b(\d{5})\b/g,
  innerRemark: /(?:内部备注|备注)(?:内容为|为|是|[:：])\s*(.+)$/s,
  remarks: /(?:退件备注|退件原因|终止原因)(?:为|是|[:：])\s*(.+)$/s,
  template_type: /(海外仓|非\s*FBA|通用|沃尔玛|同行|\bFBA\b|亚马逊|私人地址|私人)/gi,
  order_guide: /(?:下单指引|指引名称)\s*[:：]\s*([^，,；;。\n]+)/g,
  file_content: /^(.+\.xlsx?)$/i,
  image_base64: /^(.+\.(?:jpe?g|png|webp))$/i,
  pageNum: /第\s*([1-9]\d*)\s*页/g,
  pageSize: /每页\s*([1-9]\d*)\s*条/g,
  wayBillList: /\b(TS\d{8,}|FBA[A-Z0-9]{6,}U\d{6})\b/gi,
  keyWordList_A: /\b(?![A-Z0-9]*U\d{6}\b)(TS\d{8,}|FBA[A-Z0-9]{6,})\b/gi,
  keyWordList_B: /\b(TS\d{8,}|P\d{8,})\b/gi,
  keyWordList_customer: /客户单号\s*(?:为|是|[:：])?\s*([A-Z0-9][A-Z0-9_-]*)/gi
};
const unique=xs=>[...new Set(xs.filter(Boolean))];
const split=v=>String(v||'').split(/[\s、,，;；]+/).filter(Boolean);
const fba=/\bFBA[A-Z0-9]{6,}\b/gi;
const box=v=>/U\d{6}$/i.test(v);
const dates=['pickingStartTime','pickingEndTime','orderCreateStartTime','orderCreateEndTime'];
const search=['consumerName','serviceType'];
const returns=['check_domestic_returned','domestic_returned_terminate'];
export function schema(s,t,base){
  const keys=new Set(Object.keys(base));
  if(s==='cancelreturn'){
    keys.clear();keys.add('keyWordList');
    for(const k of [...search,...(returns.includes(t)?['consumerNo','problemNo']:dates)]) keys.add(k);
    if(['domestic_returned','domestic_returned_terminate'].includes(t))keys.add('remarks');
  }
  if(s==='customsreturn') {keys.add('customerNo');keys.add('customerNickName')}
  if(t==='get_customs_information'){keys.add('pageNum');keys.add('pageSize')}
  if(s==='senddata'&&!['add_label','remove_label'].includes(t)){
    for(const k of dates.slice(0,2))keys.add(k);
  }
  if((s==='senddata'&&keys.has('pickingStartTime'))||(['cargobox','basicdeclare'].includes(s)&&keys.has('keyWordList')))search.forEach(k=>keys.add(k));
  return Object.fromEntries([...keys].map(k=>[k,base[k]||k]));
}
// DeepSeek 只提供候选。参数必须来自原话，模型不能构造文件、运单对象或决定授权。
export function scan(input,defs={},proposal={}){
  const q=input.normalize('NFKC').replace(/^已选【[^】]+】\s*/,'');
  const values={},model={},sources={};
  const stem=q.split(/(?:内部备注|备注|终止原因|退件原因)(?:为|是|[:：])/)[0];
  for(const [key,re] of Object.entries(patterns)){
    if(key.startsWith('keyWordList_'))continue;
    values[key]=[];
    if(!Object.hasOwn(defs,key)||['file_content','image_base64','wayBillList'].includes(key))continue;
    const raw=proposal?.[key];
    const prose=['innerRemark','remarks','order_guide'].includes(key);
    const source=prose?q:stem;
    const parts=[raw].flat().filter(x=>typeof x==='string'||Number.isSafeInteger(x))
      .flatMap(x=>prose?[String(x).trim()]:String(x).split(/[,，、;；]/).map(v=>v.trim()));
    const candidate=unique(parts.filter(x=>x&&x.length<=500&&source.includes(x)));
    const valid=x=>{
      if(dates.includes(key))return !!date(x)&&new RegExp('^(?:'+iso.source+')$').test(x);
      if(['consumerName','customerNickName','serviceType'].includes(key))return x.length<=50&&!/^(?:客户|运单|全部|所有|这票|海运费)$|(?:TS|FBA)\d/i.test(x);
      if(key==='order_guide')return x.length<100&&!/刚才|第一份|指引发给/.test(x);
      if(key==='template_type')return /^(?:海外仓|非\s*FBA|通用|沃尔玛|同行|FBA|亚马逊|私人地址|私人)(?:地址)?版?$/i.test(x);
      if(['pageNum','pageSize'].includes(key))return /^[1-9]\d*$/.test(x)&&source.includes('页');
      if(key==='postCode')return /^\d{5}$/.test(x)&&new RegExp('\\b'+x+'\\b').test(source);
      if(key==='addrCode')return /^[A-Z]{3,4}\d$/i.test(x)&&new RegExp('\\b'+x+'\\b','i').test(source);
      if(key==='wayBillNo'||key==='wayBillNoList')return /^TS\d{8,}$/i.test(x)&&source.split(/[^a-z0-9]+/i).includes(x);
      if(key==='ladingBillNoList')return /^[a-z0-9-]{5,}$/i.test(x)&&!/^(TS|FBA)/i.test(x)&&(/提单/.test(source)||new RegExp(re.source,"i").test(x));
      // 有明确类型标签、备注及写入目标必须核对原文的边界和归属。
      return false;
    };
    const accepted=candidate.length&&parts.filter(Boolean).length===candidate.length&&candidate.every(valid);
    if(accepted&&key==='template_type'&&unique(source.match(re)||[]).length>1){values[key]=unique(source.match(re));continue}
    if(accepted){values[key]=candidate;model[key]=candidate;sources[key]='model';continue}
    const matches=unique([...source.matchAll(new RegExp(re.source,re.flags.includes('g')?re.flags:re.flags+'g'))].map(m=>m[1].trim()));
    values[key]=matches;
    if(matches.length){
      const exact=matches.length===candidate.length&&candidate.every(v=>matches.includes(v));
      if(exact){values[key]=candidate;model[key]=candidate}
      sources[key]=exact?'model':'regex';
    }
  }
  const kw=[proposal?.keyWordList].flat().filter(x=>typeof x==='string').flatMap(split);
  model.keyWordList=unique(kw.filter(x=>stem.toUpperCase().includes(x.toUpperCase())));
  return {q,values,model,sources};
}
function date(raw){
  const m=raw.match(/^(?:(\d{4})[-年])?(\d{1,2})[-月](\d{1,2})/);
  if(!m)return '';
  const d=[m[1]||new Date(Date.now()+28800000).getUTCFullYear(),m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
  const n=Date.parse(d);
  return Number.isFinite(n)&&new Date(n).toISOString().startsWith(d)?d:'';
}
const iso=/\b(?:\d{4}-)?\d{1,2}-\d{1,2}\b|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]?/g;
const remember=new WeakMap();
export async function parameters(card,defs,scanResult,session,user={}){
  const {q,values:v,model,sources}=scanResult, {tool:t,service:s,id}=card;
  const write=card.kind==='write', has=k=>Object.hasOwn(defs,k);
  const group=has('keyWordList')?(returns.includes(t)?'B':'A'):null;
  const ask=(text,extra={})=>({ask:{card:id,kind:'ask',text,field:'补充或修改参数',...extra}});
  const args={},slots={},used=new Set();
  const put=(key,vals)=>{if(has(key)&&vals.length){args[key]=unique(vals).join(',');vals.forEach(x=>used.add(x.toUpperCase()))}};
  const original=q.split(/(?:内部备注|备注|终止原因|退件原因)(?:为|是|[:：])/)[0];
  const tokens=unique((original.match(fba)||[]).map(x=>x.toUpperCase()).filter(x=>!box(x)));
  const types=remember.get(session)||new Map();
  remember.set(session,types);
  const explicit=new Map();
  for(const m of original.matchAll(/(客户单号|客户参考号|货物编号|FBA号)\s*(?:为|是|:)?\s*(FBA[A-Z0-9]{6,})\b/gi)){
    const k=m[2].toUpperCase(),type=m[1].startsWith('客户')?'customer':'cargo';
    if(explicit.has(k)&&explicit.get(k)!==type)return ask(k+' 同时标了两种类型，请修改后再确认。');
    explicit.set(k,type);
  }
  for(const [k,type] of explicit)types.set(k,type);
  const unknown=tokens.filter(x=>!types.has(x));
  if(unknown.length)return ask(group==='B'?'退件查询和终止仅接受客户单号、运单号或问题件号。请核对以下编号。':'请确认每个 FBA 编号是客户单号还是货物编号。',{fbaIds:unknown,customerOnly:group!=='A',group});
  const clients=tokens.filter(x=>types.get(x)==='customer');
  if(group!=='A'&&clients.length!==tokens.length)return ask('该操作不支持货物编号（FBA号）。请改用该工具支持的编号。');
  const tagged=unique([...original.matchAll(patterns.keyWordList_customer)].map(m=>m[1]).filter(x=>!box(x)).concat(clients));
  const bills=(original.match(/\bTS\d{8,}\b/gi)||[]).map(x=>x.toUpperCase()).filter(x=>!tagged.some(y=>y.toUpperCase()===x));
  if(!group&&!has('customerNo')&&tagged.length)return ask('请提供此操作支持的编号，不能直接使用客户单号。');
  if(has('customerNo')&&bills.length&&tagged.length)return ask('运单号与客户单号同时出现，请分开查询或保留一个条件。');
  put('internalCustomsNo',v.internalCustomsNo);
  put('customerNo',tagged);put('consumerNo',unique([...v.consumerNo,...clients]));
  put('customerNoList',v.customerNoList.flatMap(split));
  put('problemNo',v.problemNo);
  for(const k of ['wayBillNo','wayBillNoList']){
    const vals=model[k]?.map(x=>x.toUpperCase());
    const exact=vals&&vals.length===bills.length&&bills.every(x=>vals.includes(x));
    if(has(k)&&bills.length)sources[k]=exact?'model':'regex';
    put(k,exact?vals:bills);
  }
  put('ladingBillNoList',v.ladingBillNoList);

  for(const key of ['consumerName','customerNickName','serviceType','addrCode','postCode','order_guide','remarks']){
    if(!has(key))continue;
    if(['addrCode','postCode'].includes(key)&&v[key].length>1)return ask('存在多个地址编码或邮编，请确认要查哪一个。');
    put(key,v[key]);
  }
  if(has('consumerName')&&!args.consumerName){
    const m=q.match(/(?:导出|查一下|查询|筛选)([\u4e00-\u9fa5、，和与 ]{2,40}?)(?:走|的运单)/);
    if(m&&!/全部|我的|所有|这票|客户单号|运单|信息/.test(m[1])){put('consumerName',m[1].split(/[、，和与 ]/).filter(Boolean));sources.consumerName='regex';}
  }
  if(user.mcpKey&&(args.consumerName||args.customerNickName)){
    const field=args.customerNickName?'customerNickName':'consumerName';
    const db=await readDb().catch(()=>null);
    if(db?.partitions)for(const value of args[field].split(',')){
      const candidates=searchCustomersLocal(db,user.mcpKey,value);
      const names=unique(candidates.map(c=>field==='customerNickName'?c.nickName:c.name||c.nickName));
      if(names.length>1&&!names.includes(value))return ask('客户名称有多个匹配，请核对后填写全称：'+names.slice(0,5).join('、'));
    }
  }
  if(has('pageNum')){
    if(/第\s*0\s*页|每页\s*0\s*条/.test(q))return ask('页码和每页条数必须大于 0。');
    args.pageNum=Number(v.pageNum[0]||1);args.pageSize=Math.min(20,Number(v.pageSize[0]||10));
    if(!Number.isSafeInteger(args.pageNum))return ask('请检查页码。');
    if(/下一页/.test(q))return ask('请填写具体页码，例如第 2 页。');
  }
  if(has('template_type')&&v.template_type.length>1)return ask('检测到多个模板类型，请选择一个。');
  for(const prefix of ['picking','orderCreate']){
    const start=prefix+'StartTime',end=prefix+'EndTime';
    if(!has(start))continue;
    const both=has('pickingStartTime')&&has('orderCreateStartTime');
    const picking=/拣货|揽货/.test(q),order=/下单|订单创建/.test(q);
    const found=q.match(iso)||[];
    const shortEnd=q.match(/(\d{1,2})月\d{1,2}[日号]?\s*(?:至|到|~)\s*(\d{1,2})[日号]/);
    if(found.length===1&&shortEnd)found.push(shortEnd[1]+'月'+shortEnd[2]+'日');
    if(both&&found.length&&!picking&&!order)return ask('请确认日期指拣货时间还是下单时间。');
    if(both&&!(prefix==='picking'?picking:order))continue;
    const datesFound=both&&picking&&order?[...v[start],...v[end]]:found;
    if(!datesFound.length){
      if(/上周|最近|昨天|今天|本月|上月/.test(q))return ask('请补充并确认具体起止日期。');
      continue;
    }
    const selected=[model[start]?.[0],model[end]?.[0]].filter(Boolean);
    const aligned=selected.length===datesFound.length&&selected.every((x,i)=>date(x)===date(datesFound[i]));
    const d1=date(aligned?selected[0]:datesFound[0]);
    let last=(aligned?selected[1]:datesFound[1])||datesFound[0];
    if(/^\d{4}/.test(datesFound[0])&&!/^\d{4}/.test(last))last=d1.slice(0,4)+'-'+last;
    const d2=date(last);
    if(!d1||!d2||d1>d2||datesFound.length>2||(/仅从|开始时间|截止时间/.test(q)&&datesFound.length<2))return ask('请核对起止日期，结束日期不能早于开始日期。');
    sources[start]=aligned?'model':'regex';sources[end]=datesFound.length===1?'derived':sources[start];args[start]=d1;args[end]=d2;slots.dateRange={start:d1,end:d2};
  }
  // 最后才使用所选工具的关键字规则，已经进入专属字段的值不能再次使用。
  let ids=bills;
  if(group){
    const re=patterns['keyWordList_'+group];
    // 校验原文边界和批量覆盖，避免部分漏提或捏造写入目标。
    const expected=unique([...bills,...(group==='A'?tokens:(original.match(/\bP\d{8,}\b/gi)||[])),...tagged]).filter(x=>!used.has(x.toUpperCase())&&!box(x));
    const submitted=model.keyWordList.filter(x=>!used.has(x.toUpperCase())&&!box(x));
    const validBatch=expected.length===submitted.length&&expected.every(x=>submitted.some(y=>y.toUpperCase()===x.toUpperCase()));
    const matched=validBatch?submitted.map(y=>expected.find(x=>y.toUpperCase()===x.toUpperCase())):[...original.matchAll(re)].map(m=>m[1].toUpperCase());
    const complete=unique([...matched,...tagged]).filter(x=>!used.has(x.toUpperCase())&&!box(x));
    ids=complete;
    if(ids.length)sources.keyWordList=validBatch?'model':'regex';
    if(group==='A'&&/\bP\d{8,}\b/i.test(original)&&!tagged.length)return ask('此操作不接受问题件号，请改用运单号、客户单号或货物编号。');
    if(!ids.length&&!Object.keys(args).length&&!write&&/这票|这单|刚才|上述|对应|该票|上一票/.test(q)){
      sources.keyWordList='context';ids=(session.lastIds||[]).filter(x=>group==='A'||/^TS\d{8,}$/i.test(x));
    }
    if(ids.length)args.keyWordList=ids.join(',');
  }
  if(!group&&has('wayBillNo')&&!args.wayBillNo&&!write&&/这票|对应|刚才/.test(q)){put('wayBillNo',(session.lastIds||[]).filter(x=>/^TS\d+$/i.test(x)));if(args.wayBillNo)sources.wayBillNo='context';}
  if(original.match(fba)?.some(box)&&t!=='delete_pack_box')return ask('检测到货箱号，请改用运单号或其他支持的编号。');
  if(write&&args.consumerName&&!ids.length&&!args.consumerNo&&!args.problemNo)return ask('请明确要操作的目标单号。');
  if(write&&!ids.length&&!args.consumerNo&&!args.problemNo&&t!=='change_goods_image')return ask('写入前请填写本次操作的单号。');
  if(write&&has('wayBillList')&&!bills.length&&t!=='change_goods_image')return ask('请提供 TS 运单号，再核对原记录。');
  if(group==='B'&&args.keyWordList&&(args.problemNo||args.consumerNo))return ask('退件查询同时包含不同编号条件，请分开查询以避免条件相互限制。');
  if(write&&ids.length&&ids.some(x=>!/^TS\d{8,}$/i.test(x))&&has('wayBillList'))return ask('该操作需要运单号。');
  if(ids.length)slots.ids=ids;
  if(!ids.length&&write)slots.ids=split(args.consumerNo||args.problemNo);
  if(has('orderCreateStartTime')&&!group&&!slots.dateRange&&!/全部|所有/.test(q))return ask('请填写订单创建起止日期，或明确查询全部。');

  const fields=Object.keys(args).filter(k=>!['pageNum','pageSize','remarks'].includes(k));
  if(has('addrCode')&&!args.addrCode&&!args.postCode)return ask('请提供地址编码或邮编。');
  if(!fields.length&&!write&&(group||has('wayBillNo')||has('wayBillNoList'))){
    return ask('请提供本次查询的单号或其他支持的筛选条件。');
  }
  if(has('ladingBillNoList')&&!args.ladingBillNoList&&!slots.dateRange)return ask('请填写提单号或拣货日期。');
  if(has('template_type')&&v.template_type.length)slots.templateType=v.template_type[0];
  return {args,slots,group,sources};
}
