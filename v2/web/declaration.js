(() => {
 const make=(tag,text,cls)=>{
   const el=document.createElement(tag);
   if(text!=null)el.textContent=text;
   if(cls)el.className=cls;
   return el;
 };
 function mount(root,model,submit,notice=''){
  const {rows,columns,bill,revision,focus}=model;
  const draft=new Map(), previews=new Map();
  const wrap=make('div',null,'tms-table-wrap'),table=make('table',null,'tms-table');
  wrap.style.cssText='max-height:52vh;overflow:auto';
  wrap.append(table);
  const top=table.createTHead().insertRow(),body=table.createTBody();
  const summary=make('div',null,'tms-table-title'),msg=make('p',notice,'answer-source');
  msg.setAttribute('role','status');
  const actions=make('div',null,'mcp-actions');
  const button=(title,cls)=>{
   const b=make('button',title,cls);b.type='button';actions.append(b);return b;
  };
  const save=button('确认提交','mcp-allow'),cancel=button('撤销全部','mcp-deny');
  root.replaceChildren(wrap,summary,actions,msg);
  let loading=0,busy=false;
  const current=(i,key)=>draft.get(i+':'+key)?.value??rows[i][key];
  function update(){
   const total=rows.reduce((s,r,i)=>s+Number(current(i,'declarQuantity')),0);
   const cost=rows.reduce((s,r,i)=>s+Number(current(i,'declarQuantity'))*Number(current(i,'declarUnitPrice')),0);
   summary.textContent='共 '+rows.length+' 条明细　申报数量合计 '+total+'　申报总价 '+(rows.some((r,i)=>current(i,'declarUnitPrice')==='')?'—':cost.toFixed(2));
   save.disabled=busy||!!loading||!draft.size;cancel.disabled=busy||!!loading||!draft.size;
   save.textContent=busy?'正在保存…':draft.size?'确认提交（'+draft.size+' 处）':'确认提交';
  }
  for(const [key,label,type] of columns){
   const th=make('th',label);
   th.style.cssText='position:sticky;top:0;z-index:1';
   if(type&&focus===type)th.style.background='#cde9f5';
   top.append(th);
  }
  rows.forEach((row,index)=>{
   const tr=body.insertRow();
   for(const [key,label,type] of columns){
    const td=tr.insertCell(),id=index+':'+key;
    const set=value=>{
     if(String(row[key])===value)draft.delete(id);else draft.set(id,{index,key,value});
     msg.textContent=draft.size?'修改仅保留在当前表格，尚未提交。':'';
     paint();update();
    };
    function paint(){
     td.replaceChildren();
     td.style.background=draft.has(id)?'#fff0bc':'';
     if(type!=='image'){td.textContent=current(index,key)===''?'—':current(index,key);return}
     const local=previews.get(id);
     const value=String(local||row[key]||'').trim();
     // 与 TMS 申报页一致，OSS 返回对象路径时补上图片域名。
     const objectPath=value.replace(/^[/]+/,"");
     const source=/^PACK_BOX_GOODS_IMAGE[a-zA-Z0-9_-]*[/]/i.test(objectPath)&&!objectPath.includes("..")
      ?'https://ts-tms.oss-cn-guangzhou.aliyuncs.com/'+objectPath.split('/').map(encodeURIComponent).join('/')
      :value;
     const thumb=source.startsWith('https://ts-tms.oss-cn-guangzhou.aliyuncs.com/')&&!/[?#]/.test(source)
      ?source+'?x-oss-process=image/resize,w_100':source;
     const box=make('span'),hint=make('span',source?'双击换图':'双击上传');
     box.style.cssText='position:relative;display:inline-grid;place-items:center;vertical-align:middle;width:98px;height:100px;border-radius:8px;overflow:hidden;background:#f1f5f6;box-shadow:inset 0 0 0 1px #c2ced2;user-select:none';
     hint.style.cssText='position:absolute;bottom:5px;left:5px;right:5px;text-align:center;background:rgba(13,43,57,.88);color:white;font-size:12px;font-weight:600;border-radius:5px;line-height:23px;pointer-events:none';
     box.append(hint);td.append(box);
     const fallback=()=>{
      const label=make('span',source?'已有图 · 未预览':'＋');
      label.style.cssText='padding-bottom:22px;color:#425c69;font-size:'+(source?'12px':'25px');
      box.prepend(label);
     };
     if(!source||(!local&&!/^https?:[/][/]/i.test(source)&&!/^data:image[/](png|jpeg|webp|gif|bmp);base64,/i.test(source))){fallback();return}
     const img=make('img');img.alt='产品图片';img.referrerPolicy='no-referrer';img.draggable=false;
     img.style.cssText='display:block;width:98px;height:100px;object-fit:contain;background:white;pointer-events:none';
     img.onload=()=>{
      if(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
       hint.animate?.([{opacity:1},{opacity:0.42},{opacity:1}],{duration:1100,iterations:3,easing:'ease-in-out'});
     };
     img.onerror=()=>{if(img.getAttribute('src')!==source){img.src=source;return}img.remove();fallback()};
     box.prepend(img);img.src=thumb;
    }
    paint();
    if(type==='fixed')continue;
    td.tabIndex=0;td.style.cursor='pointer';td.title='双击或按回车修改'+label;
    function edit(){
     if(busy||loading||td.querySelector('input,select'))return;
     if(type==='image'){
      const file=make('input');file.type='file';file.accept='image/png,image/jpeg,image/webp,image/gif,image/bmp';
      file.onchange=()=>{
       const f=file.files[0];if(!f)return;
       if(!/^image\/(png|jpeg|webp|gif|bmp)$/.test(f.type)||f.size>20*1024*1024){msg.textContent='请选择 20 MB 以内的 PNG、JPEG、WebP、GIF 或 BMP 图片。';return}
       const reader=new FileReader();loading++;update();
       reader.onload=()=>{previews.set(id,reader.result);set(reader.result.split(',')[1])};
       reader.onerror=()=>msg.textContent='图片读取失败，请重新选择。';
       reader.onloadend=()=>{loading--;update()};reader.readAsDataURL(f);
      };file.click();return;
     }
     const field=make(type==='flag'?'select':'input');
     if(type==='flag')for(const v of ['','是','否'])field.add(new Option(v||'请选择',v));
     field.setAttribute('aria-label',label);field.value=current(index,key);field.style.width='135px';
     td.replaceChildren(field);field.focus();field.select?.();
     let ended=false;
     function finish(discard){
      if(ended)return;ended=true;
      const value=field.value.trim();
      if(discard||value===String(current(index,key)))return paint();
      if((type==='qty'&&(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(+value)))||
         (type==='decimal'&&!/^\d+(\.\d+)?$/.test(value))||(type==='flag'&&!value)){
       paint();msg.textContent=label+'格式无效，已恢复原值。';return;
      }
      set(value);
     }
     field.onblur=()=>finish(false);
     field.onkeydown=e=>{e.stopPropagation();if(!e.isComposing&&['Enter','Escape'].includes(e.key)){e.preventDefault();finish(e.key==='Escape')}};
     if(type==='flag')field.onchange=()=>finish(false);
    }
    td.ondblclick=edit;td.onkeydown=e=>{if(e.target===td&&e.key==='Enter')edit()};
   }
  });
  cancel.onclick=()=>mount(root,model,submit,'已撤销本次编辑。');
  save.onclick=async()=>{
   if(busy||loading||!draft.size)return;
   const changes=[...draft.values()];
   const lines=changes.map(({index,key,value})=>{
    const [,label,type]=columns.find(c=>c[0]===key);
    return '第 '+(index+1)+' 行 '+(rows[index].sysPackBoxNo||rows[index].packBoxNo||'')+' '+label+'：'+(type==='image'?'上传并替换图片':(rows[index][key]||'—')+' → '+value);
   });
   if(!confirm('确认修改 '+bill+' 的申报信息？\n'+lines.join('\n')))return;
   busy=true;update();
   try{
    const result=await submit({bill,revision,changes});
    if(!result?.executed||!result.ok){msg.textContent=result?.error?.message||result?.message||'未确认保存成功，请查单核实。';return}
    if(result.declaration){
     const fresh=result.declaration;
     for(const [id,src] of previews){
      const old=rows[Number(id.split(':')[0])];
      const matches=fresh.rows.filter(r=>old.sysPackBoxNo&&r.sysPackBoxNo===old.sysPackBoxNo);
      if(matches.length===1&&rows.filter(r=>r.sysPackBoxNo===old.sysPackBoxNo).length===1&&matches[0].goodsImage&&!/^https?:/i.test(matches[0].goodsImage)&&matches[0].goodsImage!==old.goodsImage)matches[0].goodsImage=src;
     }
     mount(root,fresh,submit,result.text+' 已重新查询。');
    }
    else root.replaceChildren(make('p','已保存，请重新查单查看明细。'));
   }catch{msg.textContent='网络异常，请先查单核实。'}finally{busy=false;update()}
  };
  update();
  if(focus)requestAnimationFrame(()=>{
   const th=top.cells[columns.findIndex(c=>c[2]===focus)];
   if(th)wrap.scrollLeft=Math.max(0,th.getBoundingClientRect().left-wrap.getBoundingClientRect().left-wrap.clientWidth*.65);
  });
 }
 window.TmsDeclaration={mount};
})();
