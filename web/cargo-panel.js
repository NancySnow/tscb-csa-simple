(() => {
 const make=(tag,text,cls)=>{
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(cls)el.className=cls;
  return el;
 };
 const yes=v=>v===true?'是（TRUE）':v===false?'否（False）':'未返回';
 function render(root,v,submit,notice='',intent=''){
  const {bill,kind,version}=v, labels=kind==='labels';
  let desired=v.private,busy=false;
  const title=make('div',bill+' · '+(v.customer||'—')+' · '+(v.status||'—')+' · '+(v.service||'—'),'tms-table-title');
  const wrap=make('div',null,'tms-table-wrap'),table=make('table',null,'tms-table');
  wrap.append(table);wrap.style.maxHeight='440px';
  const header=table.createTHead().insertRow(),body=table.createTBody();
  const msg=make('p',notice,'answer-source'),actions=make('div',null,'mcp-actions');
  msg.setAttribute('role','status');
  const save=make('button',labels?'确认提交':'删除勾选货箱','mcp-allow'),reset=make('button','撤销选择','mcp-deny'),summary=make('span','','answer-source');
  save.type=reset.type='button';actions.append(save,reset,summary);
  root.replaceChildren(title,wrap,actions,msg);
  function row(...cells){
   const tr=body.insertRow();
   cells.forEach(c=>{const td=tr.insertCell();if(c instanceof Node)td.append(c);else td.textContent=c||'—'});
   return tr;
  }
  function head(...names){for(const n of names)header.append(make('th',n))}
  const checks=[],indices=()=>checks.flatMap((c,i)=>c.checked?[i]:[]);
  function update(){
   const n=indices().length,dirty=labels?desired!==v.private:n>0;
   save.disabled=busy||!dirty||(!labels&&(!!v.lock||n>=v.total));
   reset.disabled=busy||!dirty;
   summary.textContent=labels?(dirty?'待提交 · '+(desired?'添加':'移除')+'私人地址':''):'共 '+v.total+' 箱，已选 '+n+' 箱'+(n>=v.total?' · 至少保留 1 箱':'');
   checks.forEach(c=>c.disabled=busy||!!v.lock);
  }
  if(labels){
   head('字段','当前值');
   row('运单号',bill);row('运单状态',v.status);row('客户名称',v.customer);row('服务名称',v.service);
   const tags=row('运单标识',v.labels?.join('、')||(v.labels?'无':'未返回'));
   tags.cells[1].style.whiteSpace='normal';
   const td=row('私人地址',yes(v.private)).cells[1];
   row('是否偏远',yes(v.remote));row('财务流水状态',yes(v.flow));
   if(v.private!==null){
    td.dataset.private='';td.tabIndex=0;td.style.cssText='cursor:pointer;user-select:none;background:#e4f4fa';
    const hint=make('small','双击修改');hint.style.cssText='display:inline-block;margin-left:14px;color:#075469;font-weight:bold';
    td.append(hint);
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)hint.animate?.([{opacity:1},{opacity:.32},{opacity:1}],{duration:1100,iterations:3});
    function toggle(){
     if(busy)return;
     desired=!desired;td.firstChild.data=yes(desired);td.style.background=desired===v.private?'#e4f4fa':'#fff0bc';update();
    }
    td.ondblclick=toggle;td.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();toggle()}};
    if(!notice&&((intent==='add_label'&&v.private)||(intent==='remove_label'&&!v.private)))msg.textContent=v.private?'当前已有私人地址标识，无需重复添加。':'当前没有私人地址标识，无需移除。';
   }else msg.textContent='标识列表未返回，无法修改。';
  }else{
   head('选择','序号','货箱号','仓库','货箱状态');
   for(const x of v.boxes){
    const c=make('input');c.type='checkbox';c.setAttribute('aria-label','选择货箱 '+x.no);c.onchange=update;checks.push(c);
    row(c,x.number,x.no,x.warehouse,x.status);
   }
   if(v.lock)msg.textContent=[notice,'不可删除：'+v.lock+'。'].filter(Boolean).join(' ');
  }
  reset.onclick=()=>render(root,v,submit,'已撤销，未提交。');
  save.onclick=async()=>{
   if(busy||save.disabled)return;
   const selected=indices(),desc=labels?(desired?'添加':'移除')+'私人地址标识':'删除 '+selected.length+' 箱，保留 '+(v.total-selected.length)+' 箱\n'+selected.map(i=>v.boxes[i].no).join('\n');
   if(!confirm('请确认运单 '+bill+'（'+v.customer+'）\n'+desc))return;
   busy=true;update();msg.textContent='正在核对并提交，请勿重复操作。';
   try{
    const result=await submit({bill,version,kind,...(labels?{desired}:{indices:selected})},desc);
    if(result?.cargo?.[0])return render(root,result.cargo[0],submit,result.text);
    msg.textContent=result?.error?.message||'未确认结果，请重新查单核对。';
   }catch{msg.textContent='连接中断，请重新查询，勿重复操作。'}
   save.disabled=reset.disabled=true;
  };
  update();
 }
 window.TmsCargo={mount(root,data,submit){
  for(const v of data.cargo){const section=make('section');root.append(section);render(section,v,submit,'',data.intent)}
 }};
})();
