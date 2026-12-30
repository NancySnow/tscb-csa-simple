/* 按问句调 TMS 接口（2026-11-21 新口径）
 *
 * 三条规矩：
 *   1. 纯资料类 → 直接给资料（文件卡 + 下载）；
 *   2. 其他 → 文本回答（一句话 + 要点，不出表格、不弹面板）；
 *   3. 写入类 → 先出「要不要执行」两键，客服点允许才真的调。
 *
 * 除了「要登录」和「要允许」，其余一律不做弹窗/抽屉/表单。
 * 接口没命中（route 返回 null）就返回 false，交回知识检索，不猜接口。
 */
(() => {
  "use strict";
  const TOKEN_KEY = "ts-kb-manage-token-v1";

  const get = (path) => fetch(path, {
    headers: { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}`, Accept: "application/json" }
  }).then(async r => { const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, ...j }; });

  const post = (path, body) => fetch(path, {
    method: "POST",
    headers: { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ""}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body || {})
  }).then(async r => { const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, ...j }; });

  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const messages = () => document.querySelector("#messages");
  let lastSummary = "";

  function appendAssistant(html) {
    const host = messages();
    if (!host) return null;
    host.insertAdjacentHTML("beforeend", `<article class="message message-assistant">${html}</article>`);
    const node = host.lastElementChild;
    // 标成「活卡」：工作台一旦重绘（改标题、切会话、落历史），这些气泡会被 stash 后再挂回来，
    // 不会出现「接口明明报了错，页面上却什么都没有」
    node.setAttribute("data-mcp-live", "1");
    node.querySelector("[data-tms-relogin]")?.addEventListener("click", () => window.KbAuth?.logout?.());
    node.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return node;
  }

  // ── TMS 登录弹窗（2026-11-26）───────────────────────────────────────
  // 授权不可用时不要把人踢回登录页：这里只登录 TMS，换一份可用的 key，
  // 当前工作台会话、聊天记录、草稿都不受影响。
  let connectNode = null;

  function closeTmsConnect() {
    connectNode?.remove();
    connectNode = null;
  }

  function openTmsConnect(onDone) {
    closeTmsConnect();
    const mask = document.createElement("div");
    mask.className = "tms-connect-mask";
    mask.innerHTML = `<div class="tms-connect-card" role="dialog" aria-modal="true" aria-label="登录 TMS 系统">
      <h3>登录 TMS 系统</h3>
      <p class="tms-connect-hint">用 TMS 客服账号登录一次就行，不会影响你当前的工作台登录。</p>
      <label class="tms-connect-field">TMS 账号 / 手机号<input name="username" autocomplete="username" inputmode="text"></label>
      <label class="tms-connect-field">密码<input name="password" type="password" autocomplete="current-password"></label>
      <p class="tms-connect-msg" role="status"></p>
      <div class="mcp-actions">
        <button type="button" class="mcp-allow" data-tms-connect-submit="1">登录 TMS</button>
        <button type="button" class="mcp-deny" data-tms-connect-cancel="1">取消</button>
      </div>
    </div>`;
    document.body.appendChild(mask);
    connectNode = mask;
    const card = mask.querySelector(".tms-connect-card");
    const msg = mask.querySelector(".tms-connect-msg");
    const userInput = mask.querySelector('input[name="username"]');
    const passInput = mask.querySelector('input[name="password"]');
    const submit = mask.querySelector("[data-tms-connect-submit]");
    userInput?.focus();

    const say = (text, bad) => { if (msg) { msg.textContent = text; msg.classList.toggle("is-error", Boolean(bad)); } };
    mask.addEventListener("click", event => {
      if (event.target === mask || event.target.closest("[data-tms-connect-cancel]")) closeTmsConnect();
    });
    mask.addEventListener("keydown", event => {
      if (event.key === "Escape") closeTmsConnect();
      if (event.key === "Enter" && !event.isComposing) submit?.click();
    });
    submit?.addEventListener("click", async () => {
      const username = String(userInput?.value || "").trim();
      const password = String(passInput?.value || "");
      if (!username || !password) { say("账号和密码都要填。", true); return; }
      submit.disabled = true;
      say("正在登录 TMS…");
      const res = await post("/api/manage/tms/connect", { username, password, code: "" }).catch(() => null);
      const payload = res?.data || res || {};
      submit.disabled = false;
      if (payload?.connected) {
        const account = payload.account ? `（${payload.account}）` : "";
        closeTmsConnect();
        const question = String(onDone?.question || "").trim();
        appendAssistant(`<p>TMS 已连上${esc(account)}。</p>
          <p class="answer-source">${question ? "点下面的按钮我直接重查刚才那一问，也可以自己再发一次。" : "把要查的那句再发一次就行。"}</p>
          ${question ? '<div class="mcp-actions"><button type="button" class="mcp-allow" data-tms-retry="1">重查刚才那一问</button></div>' : ""}`);
        const bubble = messages()?.lastElementChild;
        if (bubble && question) bubble.dataset.tmsRetry = question;
        return;
      }
      const message = payload?.error?.message || res?.error?.message || "登录没成功（账号密码错误或 TMS 未放行）";
      say(String(message), true);
    });
  }

  // 文本回答的动作行：一键复制 + 一键润色（润色＝在这条答案上再润一次）
  function actionsHtml(data) {
    const text = String(data?.text || "").trim();
    if (!text) return "";
    return `<div class="answer-meta">`
      + `<button type="button" class="mind-copy" data-copy="${esc(text)}">一键复制</button>`
      + `<button type="button" class="polish-button" data-tms-polish="1">一键润色</button></div>`;
  }

  // 等待提示：超过 1 秒才跑 Kirby（product 那只），接口回来立即收掉
  function waitHint(label, text) {
    const card = window.KbWait?.show?.(label, text);
    if (card) return card;
    const node = appendAssistant(`<p>${esc(text)}</p>`);
    return { node, stop() { node?.remove(); } };
  }

  // 接口返回的明细表（2026-12-10 客服反馈：装箱明细只给 Excel，聊天里看不到；
  // 查货箱后还要能勾选箱号、点一下就删）。deletable=true 时每行带勾选框 + 一键删除。
  function tableHtml(table, context = {}) {
    if (!table || !Array.isArray(table.columns) || !table.rows?.length) return "";
    const deletable = table.deletable === true && table.remove?.wayBills?.length;
    // 客服说的是「把这箱删了」时，服务端已按箱号把目标箱预勾好（preselect）；这里只负责把勾打上
    const pre = new Set(deletable ? (table.remove.preselect || []).map(String) : []);
    const head = table.columns.map(col => `<th>${esc(col.label)}</th>`).join("");
    const rows = table.rows.map((row, index) => {
      const cells = table.columns.map(col => `<td>${esc(row[col.key] ?? "")}</td>`).join("");
      const check = pre.has(String(row.boxId)) ? " checked" : "";
      const pick = deletable && row.selectable !== false
        ? `<td class="pick"><input type="checkbox" data-box-pick="1" data-row="${index}"${check} aria-label="选择第 ${index + 1} 行"></td>`
        : "";
      return `<tr>${pick}${cells}</tr>`;
    }).join("");
    const hints = [];
    if (deletable) {
      const totals = table.remove.wayBills.map(w => `运单 ${w.wayBillNo} 共 ${w.boxQuantity} 箱`).join("；");
      hints.push(`<p class="answer-source">${esc(totals)}；TMS 要求每个运单删完至少保留 1 个货箱。</p>`);
    }
    const actions = deletable
      ? `<div class="mcp-actions"><button type="button" class="mcp-allow" data-box-remove-go="1">删除勾选的货箱</button><span class="answer-source" data-box-picked>未选择</span></div>`
      : "";
    const title = table.title ? `<div class="tms-table-title">${esc(table.title)}</div>` : "";
    const selectHead = deletable ? '<th class="pick">选</th>' : "";
    return `${title}<div class="tms-table-wrap"><table class="tms-table"><thead><tr>${selectHead}${head}</tr></thead><tbody>${rows}</tbody></table></div>`
      + hints.join("")
      + (table.truncated ? `<p class="answer-source">表格只显示前 ${table.rows.length} 行（共 ${table.total} 行），完整明细见下方文件。</p>` : "")
      + actions;
  }

  // 勾选删除：按文档 §1.2「最佳实践」——check_cargo_box 的返回结构与 delete_pack_box 的入参完全一致，
  // 所以拿勾中的箱把原记录里的 packBoxVoList 换掉、原样回传，不手工拼 id/wayBillId；
  // 删除前本地先拦「删完是否还剩至少 1 箱」，服务端还会再拦一次。
  function wireBoxRemoval(node, question) {
    if (!node || node.dataset.boxWired === "1") return;
    const go = node.querySelector("[data-box-remove-go]");
    if (!go) return;
    const table = node.__tmsTable;
    if (!table?.remove?.wayBills?.length) return;
    node.dataset.boxWired = "1";
    const label = node.querySelector("[data-box-picked]");
    const boxes = () => [...node.querySelectorAll("[data-box-pick]")];
    const rowOf = box => table.rows[Number(box.dataset.row)] || {};
    // 勾中的箱按运单分组，返回 [{wayBillNo, 勾中箱 ids, 该运单原始底稿}]
    const selection = () => {
      const picked = boxes().filter(box => box.checked).map(rowOf);
      return table.remove.wayBills.map(wayBill => ({
        wayBill,
        picked: wayBill.boxes.filter(box => picked.some(row => row.boxId === box.id))
      })).filter(entry => entry.picked.length);
    };
    const update = () => {
      const picked = selection();
      const total = picked.reduce((sum, entry) => sum + entry.picked.length, 0);
      const problems = picked
        .filter(entry => (Number(entry.wayBill.boxQuantity) || entry.wayBill.boxes.length) - entry.picked.length < 1)
        .map(entry => `运单 ${entry.wayBill.wayBillNo} 只剩 ${entry.wayBill.boxQuantity} 箱，删完必须保留 1 箱`);
      if (label) {
        label.textContent = !total ? "未选择"
          : problems.length ? `已选 ${total} 个：${problems.join("；")}`
            : `已选 ${total} 个货箱`;
      }
      go.disabled = total === 0 || problems.length > 0;
    };
    boxes().forEach(box => box.addEventListener("change", update));
    update();
    go.addEventListener("click", async () => {
      const picked = selection();
      if (!picked.length) return;
      const wayBillList = picked.map(entry => ({
        wayBillNo: entry.wayBill.wayBillNo,
        wayStatusName: entry.wayBill.wayStatusName,
        extOrderNoList: entry.wayBill.extOrderNoList,
        consumerName: entry.wayBill.consumerName,
        serviceTypeName: entry.wayBill.serviceTypeName,
        boxQuantity: entry.wayBill.boxQuantity,
        packBoxVoList: entry.picked
      }));
      const names = picked.flatMap(entry => entry.picked.map(box => box.packBoxNo)).filter(Boolean).join("、");
      const after = picked.map(entry => `运单 ${entry.wayBill.wayBillNo} 删除后剩 ${(Number(entry.wayBill.boxQuantity) || entry.picked.length) - entry.picked.length} 箱`).join("；");
      const ok = window.confirm?.(`确认删除这 ${picked.reduce((n, e) => n + e.picked.length, 0)} 个货箱？\n${names}\n${after}\n\n删除不可撤销。`);
      if (ok === false) return;
      go.disabled = true;
      const hint = appendAssistant(`<p>正在删除：${esc(names)}…</p>`);
      const data = await post("/api/manage/tms/agent", { question: question || "删除货箱", allow: true, execute: { service: "cargobox", tool: "delete_pack_box", args: { wayBillList } } }).catch(() => null);
      const result = data?.data || data || {};
      hint?.remove();
      if (result.ok === false || result.error) {
        appendAssistant(errorHtml(result));
        go.disabled = false;
        return;
      }
      appendAssistant(`${textHtml(result.text || "货箱已删除。")}${verifiedHtml(result)}`);
      // 删完重查一次，把最新货箱表补在下面（比就地改勾选状态可靠）
      const bill = picked.map(entry => entry.wayBill.wayBillNo).filter(Boolean)[0];
      if (bill) {
        node.querySelector(".mcp-actions")?.remove();
        boxes().forEach(box => { box.checked = false; });
        go.disabled = true;
        const refreshed = await post("/api/manage/tms/agent", { question: `${bill} 查货箱`, history: [] }).catch(() => null);
        const fresh = refreshed?.data || refreshed || {};
        const freshTable = fresh.table;
        if (freshTable?.rows?.length) {
          const freshNode = appendAssistant(`<p class="answer-source">删除后重新查询 ${esc(bill)} 的货箱：</p>${tableHtml(freshTable)}`);
          freshNode.__tmsTable = freshTable;
          wireBoxRemoval(freshNode, `${bill} 查货箱`);
        } else {
          appendAssistant(`<p class="answer-source">删除后重新查询 ${esc(bill)} 的货箱没拿到结果，可以再问一次「${esc(bill)} 查货箱」。</p>`);
        }
      }
    });
  }

  function textHtml(text) {
    return (String(text || "").split("\n").filter(Boolean).map(line => `<p>${esc(line)}</p>`).join(""))
      || "<p>接口没有返回内容。</p>";
  }

  // 大小要能看懂：导出表就 4~6 KB，按 MB 两位小数会全变成「0.00 MB」，看着像空文件
  function sizeLabel(bytes) {
    const size = Number(bytes) || 0;
    if (!size) return "大小未知";
    if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
    return `${(size / 1024 / 1024).toFixed(2)} MB`;
  }

  function fileHtml(data) {
    const files = Array.isArray(data.files) ? data.files : [];
    const rows = files.map(file => `<a class="tms-file" href="${esc(file.url || `/api/manage/tms/file/${file.id}`)}" download="${esc(file.name)}" target="_blank" rel="noopener">
        <span class="tms-file-name">${esc(file.name)}</span>
        <span class="tms-file-size">${sizeLabel(file.size)} · 点击下载</span>
      </a>${file.preview ? `<div class="tms-file-preview-wrap"><pre class="tms-file-preview">${esc(file.preview)}</pre><button type="button" class="mind-copy tms-file-copy" data-copy="${esc(file.preview)}">复制文本</button></div>` : ""}`).join("");
    return `${rows || "<p>接口没有返回文件。</p>"}${data.note ? `<p class="answer-source">${esc(data.note)}</p>` : ""}`;
  }

  // 查过的标「已查 TMS」，没查成的标「没查系统」，让客服一眼看出哪条是真实数据
  // 来自 server/tms-fields-zh.mjs 和接口手册。
  const rawLabels={
  "content_type": "内容类型",
  "success": "是否成功",
  "compress_package": "压缩包",
  "process_text": "报关流程说明",
  "addresseeName": "收件人姓名",
  "postCode": "邮政编码",
  "boxCount": "箱数",
  "customerWeight": "客户重量",
  "customerVolumeWeight": "客户体积重",
  "customerVolume": "客户体积",
  "realWeight": "实际重量",
  "volumeWeight": "体积重量",
  "tollWeightForKg": "计费重量（千克）",
  "tollWeightForVolume": "计费体积",
  "volume": "体积",
  "wayBillIdCount": "运单数量",
  "downloadType": "下载类型",
  "pickVolumeWeight": "拣货体积重",
  "bucketName": "存储桶名称",
  "objectKey": "对象键",
  "fileName": "文件名",
  "fileType": "文件类型",
  "operator": "操作人",
  "action": "操作内容",
  "module": "模块",
  "time": "时间",
  "status": "状态",
  "result": "结果",
  "list": "列表",
  "rows": "记录",
  "total": "总数",
  "name": "名称",
  "value": "值",
  "address": "地址",
  "city": "城市",
  "country": "国家",
  "phone": "电话",
  "currency": "币种",
  "weight": "重量",
  "length": "长",
  "width": "宽",
  "height": "高",
  "quantity": "数量",
  "description": "描述",
  "reason": "原因",
  "details": "明细",
  "pageNum": "页码",
  "pageSize": "每页条数",
  "createdAt": "创建时间",
  "updatedAt": "更新时间",
  "dataList": "数据列表",
  "goodsName": "商品名称",
  "orderNo": "订单号",
  "code": "返回码",
  "msg": "提示信息",
  "data": "返回数据",
  "message": "提示信息",
  "missing_fields": "缺失的参数",
  "mcp_key": "mcp_key",
  "nickname": "昵称",
  "username": "账号",
  "role": "角色",
  "wayBillNo": "运单号",
  "wayBillNoList": "运单号列表",
  "wayBillList": "运单列表",
  "wayNo": "运单号",
  "wayStatusName": "运单状态",
  "wayStatus": "运单状态",
  "extOrderNoList": "外部单号",
  "consumerName": "客户名称",
  "consumerShowName": "客户名称",
  "customerName": "客户名称",
  "consumerNo": "客户单号",
  "consumerNos": "客户单号列表",
  "consumerNoList": "客户单号列表",
  "serviceTypeName": "服务名称",
  "serviceTypeNameList": "服务名称列表",
  "serviceType": "服务（渠道）",
  "pickingTime": "拣货时间",
  "pickingStartTime": "拣货开始时间",
  "pickingEndTime": "拣货结束时间",
  "orderCreateTime": "下单时间",
  "orderCreateStartTime": "下单开始时间",
  "orderCreateEndTime": "下单结束时间",
  "keyWordList": "关键字",
  "customerNickName": "客户昵称",
  "customerIdList": "客户 ID 列表",
  "internalCustomsNo": "内部报关单号",
  "customsStatusName": "报关状态",
  "customsStatus": "报关状态代码",
  "customsDeclareNameList": "报关方式列表",
  "forecastPlanName": "预报计划名称",
  "forecastPlan": "预报计划",
  "file_name": "文件名",
  "file_content": "文件内容",
  "file_size": "文件大小",
  "encoding": "编码方式",
  "idCount": "报关件数量",
  "file_path": "文件路径",
  "file_sha256": "文件校验值",
  "template_type": "模板类型",
  "template_name": "模板名称",
  "order_guide": "指引名称",
  "boxQuantity": "箱数",
  "packBoxVoList": "货箱明细",
  "deletePackBoxVoList": "已删除的货箱",
  "packBoxNo": "箱号",
  "number": "序号",
  "goodsWarehouse": "货物所在仓",
  "boxStatusName": "货箱状态",
  "wayBillId": "运单 ID",
  "id": "ID",
  "checkResult": "校验结果",
  "wayBillIdentityClassList": "运单标识列表",
  "isRemote": "是否偏远",
  "financialTransactionStatus": "财务流水状态",
  "identityClassId": "标识 ID",
  "identityClassName": "标识名称",
  "add_success": "加标识是否成功",
  "remove_success": "去标识是否成功",
  "add_fail_reason": "加标识失败原因",
  "remove_fail_reason": "去标识失败原因",
  "failReason": "失败原因",
  "isCreateSuccess": "发起退件是否成功",
  "createFailReason": "发起退件失败原因",
  "isTerminateSuccess": "终止退件是否成功",
  "terminateFailReason": "终止退件失败原因",
  "isCancelSuccess": "取消是否成功",
  "cancelFailReason": "取消失败原因",
  "isReorderSuccess": "重新下单是否成功",
  "reorderFailReason": "重新下单失败原因",
  "problemNo": "问题件号",
  "domesticReturnStatus": "退件状态",
  "lastPointRemark": "最新节点备注",
  "deptName": "部门",
  "createByTime": "创建时间",
  "remarks": "备注",
  "innerRemark": "内部备注",
  "wayBillRouteList": "轨迹节点",
  "routeContent": "节点内容",
  "routeTime": "节点时间",
  "transportStatus": "运输状态",
  "routeList": "轨迹节点",
  "trackList": "轨迹节点",
  "wayBillReceivableList": "费用明细",
  "amount": "金额",
  "totalAmount": "合计金额",
  "receivableAmount": "应收金额",
  "feeUnit": "计费单位",
  "categoryTotalFee": "该类费用合计",
  "accountUnitName": "结算单位",
  "isPassed": "预检是否通过",
  "errorCount": "错误条数",
  "warningCount": "提示条数",
  "errors": "错误明细",
  "warnings": "提示明细",
  "skipped": "是否跳过校验",
  "fileSize": "文件字节数",
  "goodsPropList": "商品属性",
  "jobNumber": "作业号",
  "pickupNo": "提货单号"
};
  // 使用接口文档字段名。保留原键作为提示，不猜测未知字段或状态码。
  function decodeRaw(raw) {
    if(Array.isArray(raw.rows))return raw.rows;
    const text=String(raw.text??'').trim();
    if(!text)return [];
    try{
      const parsed=JSON.parse(text);
      return Array.isArray(parsed)?parsed:[parsed];
    }catch{
      return text.split(/\r?\n/).filter(Boolean).map(line=>{
        try{return JSON.parse(line)}catch{return raw.clipped?'旧记录已截断，无法还原此行':line}
      });
    }
  }
  function rawTables(raw) {
    const safeKey=k=>!/(password|secret|token|cookie|authorization|api[_-]?key|mcp[_-]?key)/i.test(k);
    const label=k=>Object.hasOwn(rawLabels,k)?rawLabels[k]:k;
    const rows=decodeRaw(raw);
    function cell(v,k){
      if(/base64|^file_content$|^compress_package$/i.test(k)&&typeof v==="string")return "二进制内容已省略";
      if(!safeKey(k))return '已隐藏';
      if(k==='financialTransactionStatus')return /^true$/i.test(String(v))?'是（TRUE）':/^false$/i.test(String(v))?'否（False）':'未返回，无法确认';
      if(v===null)return '空值';
      if(v===undefined)return '未返回';
      if(v==='')return '空字符串';
      if(typeof v==='boolean')return v?'是':'否';
      if(typeof v==='object'){
        if(Array.isArray(v)&&!v.length)return '空列表';
        if(Array.isArray(v)&&v.every(x=>typeof x==='string'))return v.map(x=>cell(x,k)).join('、');
        if(!Object.keys(v).length)return '空对象';
        return table(Array.isArray(v)?v:[v]);
      }
      return '<span style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(v)+'</span>';
    }
    function table(items){
      if(items.length>100)return Array.from({length:Math.ceil(items.length/100)},(_,i)=>"<details "+(i?"":"open")+"><summary>第 "+(i*100+1)+" 至 "+Math.min(items.length,(i+1)*100)+" 条</summary>"+table(items.slice(i*100,i*100+100))+"</details>").join("");
      const records=items.map(x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{值:x});
      const keys=[...new Set(records.flatMap(x=>Object.keys(x)))];
      if(!keys.length)keys.push('值');
      if(records.length===1&&keys.length>1){
        const lines=keys.map(k=>'<tr><th scope="row" title="'+esc(k)+'" style="width:1%;vertical-align:top">'+esc(label(k))+'</th><td style="white-space:normal;overflow-wrap:anywhere">'+cell(records[0][k],k)+'</td></tr>').join('');
        return '<div class="tms-table-wrap" style="max-height:460px;overflow:auto"><table class="tms-table" aria-label="系统返回明细"><tbody>'+lines+'</tbody></table></div>';
      }
      if(keys.length>50&&items.length>1)return items.map((r,i)=>'<details><summary>记录 '+(i+1)+'</summary>'+table([r])+'</details>').join('');
      const header=keys.map(k=>'<th scope="col" title="'+esc(k)+'">'+esc(label(k))+'</th>').join('');
      const body=records.map((r,i)=>'<tr><th scope="row">'+(i+1)+'</th>'+keys.map(k=>'<td style="white-space:normal;min-width:6em;max-width:38em;vertical-align:top">'+(Object.keys(r).length?cell(Object.hasOwn(r,k)?r[k]:undefined,k):'空对象')+'</td>').join('')+'</tr>').join('');
      return '<div class="tms-table-wrap" style="max-height:420px;overflow:auto"><table class="tms-table"><thead><tr><th>序号</th>'+header+'</tr></thead><tbody>'+body+'</tbody></table></div>';
    }
    return (rows.length?table(rows):'<p>系统未返回记录。</p>')+(raw.tableLimited||(!raw.rows&&raw.clipped)?'<small>内容过长，仅展示部分原值。</small>':'');
  }
  function verifiedHtml(data) {
    if(data?.verified!==true&&!(data?.ok&&data?.raw))return '';
    const head='<p class="answer-source">已查 TMS 系统 · '+esc(data.tool||'接口')+'</p>';
    const raw=data.raw;
    if(!raw)return head;
    return head+'<details class="tms-raw tms-raw-origin" open><summary>系统返回原值（'+(Number(raw.count)||0)+' 条）</summary>'+rawTables(raw)+'</details>';
  }
  // 知识库口径的说明：要明说「没查系统」
  function noteHtml(data) {
    const note = String(data?.note || "").trim();
    return note ? `<p class="answer-source">${esc(note)}</p>` : "";
  }

  function unverifiedHtml(data) {
    const ref = String(data?.reference || "").trim();
    return `<p class="answer-source">以上是知识说明，不是这票的系统数据${ref ? `；参考：${esc(ref.slice(0, 200))}` : ""}</p>`;
  }

  function errorHtml(data) {
    const message = String(data?.error?.message || "");
    const code = String(data?.error?.code || "");
    // 工作台登录本身过期：这里既查不了知识也查不了系统，只能重新登录工作台（登录时会顺带刷新 TMS 授权）
    if (code === "TOKEN_EXPIRED" || code === "AUTH_REQUIRED" || code === "INVALID_TOKEN") {
      return `<p>工作台登录已过期，这一问没有发出去（不是接口报错）。</p>
        <p class="answer-source">重新登录一次就会连 TMS 授权一起刷新；这次没有发起查询，也没有用示例数据顶替。</p>
        <div class="mcp-actions"><button type="button" class="mcp-allow" data-kb-relogin="1">重新登录工作台</button></div>`;
    }
    const sessionGone = /Session not found|会话失效|会话已失效|连接过期/i.test(message);
    if (code === "TMS_KEY_EXPIRED" || code === "TMS_AUTH_REQUIRED" || sessionGone) {
      return `<p>${sessionGone ? "TMS 那边的连接断了（上游原文：Session not found）。" : "这票要查 TMS，但当前这台设备还没有可用的 TMS 授权（上游拒了这份 key）。"}</p>
        <p class="answer-source">这里直接登录一次 TMS 就能续上，不用退出工作台；这次没有发起查询，也没有用示例数据顶替。</p>
        <div class="mcp-actions"><button type="button" class="mcp-allow" data-tms-connect="1">登录 TMS（刷新授权）</button></div>`;
    }
    const tried = data?.tool || data?.plan?.tool;
    const label = tried ? `（试的接口：${esc(tried)}）` : "";
    const detail = data?.error?.message || data?.error?.code || "上游没返回原因";
    // 写操作没做成：明说「数据没被改动」，别让客服以为可能改了一半
    if (data?.executed === false) {
      return `<p>没做成：${esc(detail)}</p><p class="answer-source">这次没有改动任何数据。</p>`;
    }
    return `<p>接口没查通${label}：${esc(detail)}</p><p class="answer-source">没有用示例数据或知识说明顶替。</p>`;
  }

  // 写操作：先问一句，允许了才执行。除了这两个键，不弹别的东西。
  function allowHtml(plan, extra = {}) {
    const what = extra.desc || plan.desc || plan.label || plan.tool;
    const ids = plan.args?.keyWordList || plan.args?.wayBillNoList || plan.args?.wayBillNo || "";
    const detail = extra.argsSummary || plan.argsSummary || (ids ? `单号 ${ids}` : "");
    return `<p>这一步会改系统数据：<b>${esc(what)}</b>${detail ? `（${esc(detail)}）` : ""}。</p>
      <p class="answer-source">只对这一次有效；不允许就什么都不做。</p>
      <div class="mcp-actions">
        <button type="button" class="mcp-allow" data-tms-allow="1">允许</button>
        <button type="button" class="mcp-deny" data-tms-deny="1">不允许</button>
      </div>`;
  }

  async function execute(question, ownerNode, allow) {
    const data = await post("/api/manage/tms/run", { question, allow: allow === true });
    // 接口层报错（如 TMS 授权过期）是顶层信封 {ok:false,error:{code,message}}，业务结果才是 data
    const payload = data?.data || data || {};
    if (payload.needsAllow) {
      const node = appendAssistant(allowHtml(payload.plan || {}));
      if (node) {
        node.querySelector("[data-tms-allow]")?.addEventListener("click", async () => {
          node.querySelector(".mcp-actions")?.remove();
          const hint = appendAssistant("<p>正在执行…</p>");
          const done = await post("/api/manage/tms/run", { question, allow: true });
          const result = done?.data || {};
          hint?.remove();
          if (result.ok) {
            appendAssistant((result.kind === "file" ? fileHtml(result) : textHtml(result.text)) + verifiedHtml(result));
            lastSummary = result.kind === "file"
              ? `已给资料：${(result.files || []).map(f => f.name).join("、") || "文件"}`
              : String(result.text || "");
          } else {
            appendAssistant(errorHtml(result));
            lastSummary = `接口没查通：${result?.error?.message || "未知错误"}`;
          }
        });
        node.querySelector("[data-tms-deny]")?.addEventListener("click", () => {
          node.querySelector(".mcp-actions")?.remove();
          appendAssistant("<p>好，这次没有执行，也没有调用任何接口。</p>");
        });
      }
      return true;
    }
    if (payload.ok) {
      appendAssistant((payload.kind === "file" ? fileHtml(payload) : textHtml(payload.text)) + verifiedHtml(payload));
      lastSummary = payload.kind === "file"
        ? `已给资料：${(payload.files || []).map(f => f.name).join("、") || "文件"}`
        : String(payload.text || "");
      return true;
    }
    appendAssistant(errorHtml(payload));
    lastSummary = `接口没查通：${payload?.error?.message || "未知错误"}`;
    return true;
  }

  // 主入口：true = 已经答了这个问句；false = 交给知识检索
  // 主入口：知识 + 48 个接口一起交给模型，由模型决定「直接答 / 查哪个接口 / 先问客服要参数」。
  // 带上最近几轮问答：客服说「非FBA」「沃尔玛的」这种省略句时，模型要靠上下文接住
  function recentHistory() {
    try {
      const items = [...document.querySelectorAll("#messages article")].slice(-8);
      return items.map(node => ({
        role: /message-user/.test(node.className) ? "user" : "assistant",
        // 折叠着的「系统返回原值」不进上下文：那是给客服核对的，塞给模型只会挤掉正文
        content: (() => {
          const copy = node.cloneNode(true);
          copy.querySelectorAll("details").forEach(el => el.remove());
          return (copy.textContent || "").replace(/\s+/g, " ").trim().slice(0, 400);
        })()
      })).filter(item => item.content);
    } catch { return []; }
  }

  // 附件里有 Excel：这是「客户填的下单表」，走 8800 预检（8800 pre_check_customer_invoice）
  function pickInvoice(attachments) {
    const list = Array.isArray(attachments) ? attachments : [];
    return list.find(file => /\.(xlsx|xls)$/i.test(String(file?.name || ""))) || null;
  }

  async function handleInvoice(question, invoice, options = {}) {
    const hint = waitHint("下单预检", "正在预检这份下单表…");
    let res = null;
    try {
      res = await post("/api/manage/tms/invoice-check", { question, conversationId:options.conversationId, fileName: invoice.name, fileBase64: invoice.dataBase64 });
    } finally { hint.stop(); }
    const data = res?.data || res || {};
    if (data?.ok === false || data?.kind === "error") {
      appendAssistant(errorHtml(data));
      return { handled: true, summary: `预检没跑通：${data?.error?.message || "未知错误"}` };
    }
    const raw = String(data.text || "");
    if (options.polish) {
      const polished = await polishText(raw, question || "预检这份下单表");
      if (polished) {
        appendAssistant(polishedHtml(polished, raw, data));
        return { handled: true, summary: polished };
      }
    }
    const node = appendAssistant(textHtml(raw) + verifiedHtml(data) + actionsHtml(data));
    bindPolish(node, question, data);
    return { handled: true, summary: raw };
  }


  function sendClarification(value, node) {
    const box=document.getElementById("question");
    if (!box || box.value.trim()) { alert("请先处理输入框里的草稿"); return; }
    box.value=value;
    box.dispatchEvent(new Event("input",{bubbles:true}));
    const button=document.querySelector('[data-action="tms"]');
    if (!button || button.disabled) {box.focus();return}
    node.querySelectorAll("button,input,textarea").forEach(el=>el.disabled=true);
    button.click();
  }
  function renderPrompt(question,data) {
    const node=appendAssistant(textHtml(data.text));
    if(!node)return;
    const panel=document.createElement("div");
    panel.style.cssText="display:flex;flex-wrap:wrap;gap:10px;margin:12px 0;align-items:center";
    node.append(panel);
    const button=(label,fn)=>{
      const b=document.createElement("button"); b.type="button";b.textContent=label;
      b.style.cssText="border:1px solid #86b4a5;border-radius:10px;background:#eef8f4;color:#135843;padding:9px 14px;cursor:pointer";
      b.onclick=fn;panel.append(b);
    };
    if(data.fbaIds?.length){
      const picks=new Map();
      const bulk=kind=>picks.forEach(el=>el.value=kind);
      if(data.fbaIds.length>1){
        button('全部选为客户单号',()=>bulk('客户单号'));
        if(!data.customerOnly)button('全部选为货物编号',()=>bulk('货物编号'));
      }
      for(const id of data.fbaIds){
        const row=document.createElement('label'),sel=document.createElement('select');
        row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;flex-wrap:wrap';
        row.textContent=id;
        sel.style.cssText='padding:9px;border:1px solid #9bafc3;border-radius:8px;background:white;color:#16394a';
        sel.add(new Option('请选择编号类型',''));
        sel.add(new Option('客户单号','客户单号'));
        if(!data.customerOnly)sel.add(new Option('货物编号（FBA号）','货物编号'));
        else sel.add(new Option('是货物编号，改用其他单号','replace'));
        picks.set(id,sel);row.append(sel);panel.append(row);
      }
      const hint=document.createElement('div');hint.style.width='100%';hint.setAttribute('role','status');panel.append(hint);
      button('确认编号类型',()=>{
        for(const el of picks.values()){
          if(!el.value){hint.textContent='请逐个确认编号类型。';el.focus();return}
          if(el.value==='replace'){panel.remove();renderPrompt(data.prefill,{text:'请换成该操作支持的编号后再提交。'});return}
        }
        const msg=data.prefill.replace(/\bFBA[A-Z0-9]{6,}\b/gi,id=>picks.has(id.toUpperCase())?picks.get(id.toUpperCase()).value+' '+id:id);
        sendClarification('已选【'+data.actionLabel+'】 '+msg,node);
      });
      button('取消',()=>panel.remove());
      return;
    }
    if(data.choices?.length){
      data.choices.forEach(item=>button(item.label,()=>sendClarification(item.prompt,node)));
      return;
    }
    const label=document.createElement("label");
    label.style.cssText="display:grid;gap:6px;width:100%;font-weight:600";
    label.textContent=data.field||"补充参数";
    const field=document.createElement("textarea");
    field.rows=2;field.value=data.prefill||question;
    field.style.cssText="width:100%;box-sizing:border-box;border:1px solid #a3b6ca;border-radius:10px;padding:10px;font:inherit;font-weight:400";
    label.append(field);panel.append(label);
    const ids=[...new Set(question.match(/\b(?:TS|FBA)[A-Z0-9]{6,}\b/gi)||[])];
    for(const id of ids){
      const row=document.createElement('label'),input=document.createElement('input');
      row.textContent='单号 '; input.value=id;input.style.cssText='padding:8px;border:1px solid #a3b6ca;border-radius:7px';
      let previous=id;
      input.onchange=()=>{const value=input.value.trim().toUpperCase();if(!/^(TS|FBA)[A-Z0-9]{6,}$/.test(value)){input.value=previous;return}
        field.value=field.value.replaceAll(previous,value);previous=value};
      row.append(input);panel.append(row);
    }
    button("确认参数并重新检查",()=>{const v=field.value.trim();if(v && v!==question)sendClarification(v,node);else field.focus()});
    button("取消",()=>panel.remove());
  }
  async function handle(question, options = {}) {
    lastSummary = "";
    const invoice = pickInvoice(options.attachments);
    if (invoice) return handleInvoice(question, invoice, options);
    if (!String(question || "").trim()) return { handled: false };
    const response = await post("/api/manage/tms/agent", { question, conversationId:options.conversationId, history: recentHistory() }).catch(() => null);
    const data = response?.data || response;
    if (!data) return { handled: false };

    if (data.kind === "ask") {
      // 没查成 / 缺参数的问句也是「没答案」，别让它长得像回答
      renderPrompt(question,data);
      lastSummary = String(data.text || "");
      return { handled: true, summary: lastSummary };
    }
    if (data.cargo?.length) {
      const node=appendAssistant(textHtml(data.text)+'<section data-cargo></section>'+verifiedHtml(data));
      window.TmsCargo.mount(node.querySelector('[data-cargo]'),data,async(cargo,desc)=>{
        const reply=await post('/api/manage/tms/agent',{question:'确认 '+cargo.bill+' '+desc,conversationId:options.conversationId,parentRunId:data.auditRunId,allow:true,cargo});
        return reply?.data||reply;
      });
      lastSummary=data.text+' '+data.cargo.map(v=>v.bill).join('、');
      return {handled:true,summary:lastSummary};
    }
    if (data.declaration) {
      const node=appendAssistant(textHtml(data.text)+'<section data-declaration></section>'+verifiedHtml(data));
      window.TmsDeclaration.mount(node.querySelector('[data-declaration]'),data.declaration,async declaration=>{
        const reply=await post('/api/manage/tms/agent',{question:'确认修改 '+declaration.bill+' 申报信息',conversationId:options.conversationId,parentRunId:data.auditRunId,allow:true,declaration});
        return reply?.data||reply;
      });
      lastSummary=data.text;
      return {handled:true,summary:lastSummary};
    }
    if (data.kind === "text") {
      // 查+润：查完立刻改写成「能直接发客户」的话术，原值折叠在下面
      if (options.polish) {
        const polished = await polishText(String(data.text || ""), question);
        if (polished) {
          appendAssistant(polishedHtml(polished, String(data.text || ""), data));
          lastSummary = polished;
          return { handled: true, summary: lastSummary };
        }
      }
      const node = appendAssistant(textHtml(data.text) + tableHtml(data.table) + verifiedHtml(data) + noteHtml(data) + actionsHtml(data));
    if (data.table?.deletable) { node.__tmsTable = data.table; wireBoxRemoval(node, question); }
      // 知识库口径的回答：服务端把用到的知识卡一起带回来了，铺到右栏（左聊右看）。
      // 以前这段只渲染正文，卡在这里被丢掉，右栏永远是空的——客服看到「知识库口径」却看不到依据。
      if (Array.isArray(data.cards) && data.cards.length) {
        try { window.KbContextPane?.renderServerCards?.(data.cards); } catch { /* 右栏出错不影响正文 */ }
      }
      bindPolish(node, question, data);
      lastSummary = String(data.text || "");
      return { handled: true, summary: lastSummary };
    }
    if (data.needsAllow) {
      const plan = { ...(data.plan || {}), desc: data.desc, argsSummary: data.argsSummary };
      renderAllow(question, plan, { desc: data.desc, argsSummary: data.argsSummary, parentRunId:data.auditRunId, conversationId:options.conversationId, onDecision:options.onDecision });
      const what = String(data.desc || plan.desc || plan.label || "改这笔数据").trim();
      const ids = plan.args?.keyWordList || plan.args?.wayBillNoList || plan.args?.wayBillNo || "";
      const summary = `等客服允许后再执行：${what}${ids ? `（${ids}）` : ""}。没有点「允许」之前，系统数据没有改动。`;
      lastSummary = summary;
      return { handled: true, summary };
    }
    // 失败先判：failing 的 file 类工具（比如指引名给错）以前会被下面 file 分支吞成「接口没有返回文件」
    if (data.ok === false || data.kind === "error") {
      const node = appendAssistant(errorHtml(data));
      if (node) node.dataset.tmsQuestion = String(question || "");
      lastSummary = `接口没查通：${data?.error?.message || "未知错误"}`;
      return { handled: true, summary: lastSummary };
    }
    if (data.kind === "file") {
      // 结论 + 文件一起给：审核标识这类答案是「一句话 + 一份 xlsx」，别只甩个下载链接
      const lead = String(data.text || "").trim();
      appendAssistant((lead ? textHtml(lead) : "") + tableHtml(data.table) + fileHtml(data) + verifiedHtml(data) + actionsHtml({ text: lead }));
      lastSummary = lead ? lead : `已给资料：${(data.files || []).map(f => f.name).join("、") || "文件"}`;
      return { handled: true, summary: lastSummary };
    }
    return { handled: false };
  }

  // 写操作：问一句「允许 / 不允许」，允许后才真的执行
  function renderAllow(question, plan, extra = {}) {
    const node = appendAssistant(allowHtml(plan, extra));
    if (!node) return;
    // 这张卡不落库；标成 MCP 卡后，页面内重绘（切会话/重排）会把它挂回来，
    // 不会再退化成一个没有按钮的「等客服允许后再执行」文字气泡。
    node.setAttribute("data-mcp-card", "allow");
    const edit=document.createElement("button");
    edit.type="button";edit.textContent="编辑参数";
    edit.onclick=()=>{
      node.querySelector(".mcp-actions")?.remove();
      edit.remove();
      renderPrompt(question,{text:"编辑后将重新校验，并再次请求执行授权。",field:"操作和参数"});
    };
    node.append(edit);
    node.querySelector("[data-tms-allow]")?.addEventListener("click", async () => {
      edit.remove();node.querySelector(".mcp-actions")?.remove();
      const hint = waitHint("执行写操作", "正在提交到 TMS 系统…");
      const execute = plan?.service && plan?.tool
        ? { service: plan.service, tool: plan.tool, args: plan.args || {} }
        : null;
      let done = null;
      try { done = await post("/api/manage/tms/agent", { question, allow: true, execute, parentRunId:extra.parentRunId, conversationId:extra.conversationId }); }
      finally { hint.stop(); }
      const result = done?.data || {};
      if (result.ok && result.kind === "file") {
        appendAssistant((result.table ? tableHtml(result.table) : "") + fileHtml(result) + verifiedHtml(result));
        lastSummary = `已执行并给出文件：${(result.files || []).map(f => f.name).join("、")}`;
      } else if (result.ok) {
        appendAssistant(textHtml(result.text || "已执行。") + verifiedHtml(result));
        lastSummary = String(result.text || "已执行");
      } else {
        appendAssistant(errorHtml(result));
        lastSummary = `执行失败：${result?.error?.message || "上游没返回原因"}`;
      }
      extra.onDecision?.(lastSummary);
    });
    node.querySelector("[data-tms-deny]")?.addEventListener("click", () => {
      node.querySelector(".mcp-actions")?.remove();
      edit.remove();post("/api/manage/tms/decline",{question,allow:false,parentRunId:extra.parentRunId,conversationId:extra.conversationId}).catch(()=>{});
      extra.onDecision?.("好，这次没有执行，也没有调用任何接口。");
      appendAssistant("<p>好，这次没有执行，也没有调用任何接口。</p>");
    });
  }


  // ── 授权到期提醒（2026-11-23）─────────────────────────────────────
  // 客服最怕的是「问了才报错」。这里主动查 /tms/status：
  //   · 已断开 → 直接出「重新登录」；
  //   · 15 分钟内到期 → 提示续期；
  //   · 每 5 分钟看一次，同一状态只提醒一次，别刷屏。
  const AUTH_NOTICE_KEY = "tscb-tms-auth-notice";
  let authNoticeShown = "";

  function authNoticeHtml() {
    return `<p>还没连上 TMS，这边查不了系统数据。</p>
      <p class="answer-source">点下面按钮就地登录 TMS，不用退出工作台；这次没有发起任何查询。</p>
      <div class="mcp-actions"><button type="button" class="mcp-allow" data-tms-connect="1">登录 TMS</button></div>`;
  }

  async function checkTmsAuth() {
    let status = null;
    try {
      const res = await get("/api/manage/tms/status");
      status = res?.data || null;
    } catch { return; }
    if (!status) return;
    // 不再按时间预警：mcp_key 不会因为过了几个小时就失效（2026-11-26 业务确认），
    // 只有「真的没连上/被上游拒」才提示登录。
    const kind = status.connected === false ? "expired" : "";
    if (!kind) { authNoticeShown = ""; return; }
    if (authNoticeShown === kind) return;   // 同一种状态只提醒一次
    if (sessionStorage.getItem(AUTH_NOTICE_KEY) === kind) return;
    authNoticeShown = kind;
    try { sessionStorage.setItem(AUTH_NOTICE_KEY, kind); } catch { /* 私密模式忽略 */ }
    appendAssistant(authNoticeHtml(kind));
  }

  // 页面加载后查一次，之后每 5 分钟复查
  function watchTmsAuth() {
    setTimeout(checkTmsAuth, 1500);
    setInterval(checkTmsAuth, 5 * 60 * 1000);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchTmsAuth, { once: true });
  else watchTmsAuth();


  // 润色：把系统原值改写成能直接发客户的话，但不许改动数字与状态。
  // 用知识问答那套润色通道（/api/ask mode=polish + 客户问题背景），性格沿用全局设置。
  async function polishText(rawText, question) {
    if (!window.DeepSeekAsk?.ask) return "";
    try {
      const payload = await window.DeepSeekAsk.ask(rawText, "polish", null, {
        sourceQuestion: question,
        firstQuestion: question
      });
      const text = String(payload?.answer || payload?.data?.answer || "").trim();
      return text;
    } catch { return ""; }
  }

  // 三个按钮的落地：登录 TMS 弹窗、重新登录工作台、连上后重查刚才那一问
  function workbenchLoginUrl() {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return returnTo === "/" || returnTo === "/index.html" ? "/" : `/?returnTo=${encodeURIComponent(returnTo)}`;
  }

  document.addEventListener("click", event => {
    const connect = event.target.closest("[data-tms-connect]");
    if (connect) {
      event.preventDefault();
      openTmsConnect({ question: connect.closest("article")?.dataset.tmsQuestion || "" });
      return;
    }
    if (event.target.closest("[data-kb-relogin]")) {
      event.preventDefault();
      location.href = workbenchLoginUrl();
      return;
    }
    const retry = event.target.closest("[data-tms-retry]");
    if (retry) {
      event.preventDefault();
      const article = retry.closest("article");
      const question = article?.dataset.tmsRetry || "";
      article?.querySelector(".mcp-actions")?.remove();
      if (question) handle(question, {});
    }
  });

  function polishedHtml(polished, rawText, data) {
    return `<p class="tms-polished">${esc(polished)}</p>`
      + `<div class="answer-meta"><button type="button" class="mind-copy" data-copy="${esc(polished)}">复制话术</button>`
      + `<button type="button" class="mind-copy" data-tms-show-raw="1">看原始答复</button></div>`
      + `<details class="tms-raw"><summary>原始答复</summary>${textHtml(rawText)}</details>`
      + verifiedHtml(data)
      + `<p class="answer-source">上面这段话术由系统原值改写，数字与状态未改动。</p>`;
  }

  function bindPolish(node, question, data) {
    node?.querySelector("[data-tms-polish]")?.addEventListener("click", async () => {
      const btn = node.querySelector("[data-tms-polish]");
      if (btn) { btn.disabled = true; btn.textContent = "润色中…"; }
      const polished = await polishText(String(data?.text || ""), question);
      if (btn) { btn.disabled = false; btn.textContent = "一键润色"; }
      if (!polished) { appendAssistant("<p>这次没能润色（模型没返回），上面那条原始结果可以照用。</p>"); return; }
      appendAssistant(polishedHtml(polished, String(data?.text || ""), data));
    });
    node?.querySelector("[data-tms-show-raw]")?.addEventListener("click", () => {
      node.querySelector(".tms-raw")?.setAttribute("open", "open");
    });
  }

  // 老版气泡可能随会话切换重新挂回。只转换系统原值，保留普通消息里的代码块。
  const chat=messages();
  if(chat){
    const upgrade=()=>{
      for(const pre of chat.querySelectorAll('article.message-assistant details.tms-raw-origin pre.tms-raw-json')){
        const block=pre.closest('details');
        const clipped=/截断|先显示/.test(block.querySelector('summary')?.textContent||'');
        pre.insertAdjacentHTML('beforebegin',rawTables({text:pre.textContent,clipped}));
        pre.remove();
      }
    };
    upgrade();
    new MutationObserver(changes=>{
      if(changes.some(c=>Array.from(c.addedNodes).some(n=>n.nodeType===1&&(n.matches('pre.tms-raw-json')||n.querySelector('pre.tms-raw-json')))))upgrade();
    }).observe(chat,{childList:true,subtree:true});
  }
  window.TmsAnswer = { handle, checkTmsAuth };
})();
