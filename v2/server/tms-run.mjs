// 「按问句调 TMS 接口」的执行层：路由 → 调用 → 摆成两种形态（文件 / 文本）。
//
// 口径（用户 2026-11-21 定）：
//   · 纯资料类 → 直接给资料（返回可下载的文件列表）；
//   · 其他 → 文本回答（一句话+要点，不出表格、不弹面板）；
//   · 写入类 → 必须带 allow=true 才执行，前端先问客服「允许 / 不允许」。
//
// 这里不伪造任何结果：接口失败原样抛错，由上层翻成人话。

import { callTool, TMS_SERVICES } from "./tms-services.mjs";
import {recordStage} from './agent-audit.mjs';
import { callModel } from "./tms-agent.mjs";
import { zhField, zhBool } from "./tms-fields-zh.mjs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const requireVendor = createRequire(import.meta.url);
const XLSX = requireVendor(join(dirname(fileURLToPath(import.meta.url)), "../web/vendor/xlsx.full.min.js"));
import { buildReviewWorkbookBase64, reviewFileName } from "./tms-review-xlsx.mjs";
import { CUSTOMS_STATUS_NAMES } from "../web/api/_customs-client.mjs";
import { routeQuestion } from "./tms-router.mjs";
import { normalizeTmsReadResult, supportsLinkML } from "./tms-linkml.mjs";

// 文件在内存里挂 10 分钟，够客服点下载；重启即失效，不落盘。
const fileCache = new Map();
const FILE_TTL_MS = 10 * 60 * 1000;

function guessContentType(name) {
  const ext = String(name || "").toLowerCase().split(".").pop();
  return { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    pdf: "application/pdf", zip: "application/zip", rar: "application/vnd.rar", txt: "text/plain; charset=utf-8",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xls: "application/vnd.ms-excel" }[ext] || "application/octet-stream";
}

function rememberFile(name, base64, preview = "") {
  const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  fileCache.set(id, { name, base64, at: Date.now(), contentType: guessContentType(name) });
  for (const [key, value] of fileCache) if (Date.now() - value.at > FILE_TTL_MS) fileCache.delete(key);
  return { id, name, size: Math.round((base64.length * 3) / 4), ...(preview ? { preview } : {}) };
}

export function takeFile(id) {
  const hit = fileCache.get(id);
  if (!hit) return null;
  // 不删除：同一个链接客服可能点两三次；过期靠 TTL 清理
  return { name: hit.name, buffer: Buffer.from(hit.base64, "base64"), contentType: hit.contentType };
}

// 从返回体里捞文件：文档里文件都是 file_name + file_content(base64)，报关资料是
// compress_package / process_text 两个对象各自带一套。
export function extractFiles(data) {
  const files = [];
  const textPreview = (node, name) => {
    const ext = String(name || "").toLowerCase().split(".").pop();
    if (!/^(txt|md|markdown|csv|log)$/.test(ext)) return "";
    if (typeof node?.text_content === "string" && node.text_content.trim()) return node.text_content;
    if (typeof node?.file_content === "string" && node.file_content) {
      try { return Buffer.from(node.file_content, "base64").toString("utf8"); } catch { return ""; }
    }
    return "";
  };
  const visit = (node, fallbackName) => {
    if (!node || typeof node !== "object") return;
    if (typeof node.file_content === "string" && node.file_content) {
      const name = String(node.file_name || fallbackName || "下载文件");
      files.push({ name, base64: node.file_content, preview: textPreview(node, name) });
    }
    // get_POD 的 POD 字段是图片 Base64（多张用英文逗号分隔），也要当文件给出去
    if (typeof node.POD === "string" && node.POD.trim().length > 2000) {
      const bill = String(node.wayBillNo || "运单");
      const images = node.POD.split(",").map(s => s.trim()).filter(s => s.length > 2000);
      images.forEach((b64, i) => {
        files.push({ name: `${bill}-POD${images.length > 1 ? `-${i + 1}` : ""}.png`, base64: b64 });
      });
    }
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object") visit(value, key);
    }
  };
  visit(data, "");
  return files;
}

const arr = value => (Array.isArray(value) ? value : value && typeof value === "object" ? [value] : []);
const pick = (row, ...keys) => {
  for (const key of keys) if (row?.[key] !== undefined && row?.[key] !== null && row?.[key] !== "") return row[key];
  return "";
};

// 文本形态：一句人话 + 最多几行要点。客服看的不是字段清单。
// ── 按接口文档字段渲染（2026-12-10）─────────────────────────────────────────
// 客服反馈：「查国内退件」明明接口回了 9 个字段，界面上没有按文档把这 9 个字段给出来。
// 根因：能力卡路径的 plan.id 是 `card-<工具名>`，走不到下面 switch(plan.id) 里那些按路由 id 写的分支，
// 全部掉进 default（只摆前 6 个标量、数组还会被拍成 0=…）。这里改成按「工具」排版，两条路径共用。
const fieldText = (value, limit = 6) => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.filter(item => item !== null && item !== undefined && item !== "").slice(0, limit).join("、");
  if (typeof value === "object") return "";
  return String(value);
};
const rowLine = (fields, row) => fields
  .map(([label, keys]) => {
    // keys 可以是字段名数组，也可以是 (row) => 值 的函数（成败类字段要翻译成中文）
    const value = typeof keys === "function" ? keys(row) : pick(row, ...keys);
    const text = fieldText(value);
    return text ? `${label} ${text}` : "";
  })
  .filter(Boolean)
  .join("｜");

// 运单查询 7 字段（文档 §3.1）
// 运单标识 / 偏远 / 财务流水（货箱与偏远服务 check_labels_remote）
const LABELS_REMOTE_FIELDS = [
  ["运单号", ["wayBillNo"]], ["运单状态", ["wayStatusName"]], ["外部单号", ["extOrderNoList"]],
  ["客户名称", ["consumerName"]], ["服务名称", ["serviceTypeName"]],
  ["运单标识", row => (Array.isArray(row?.wayBillIdentityClassList) && row.wayBillIdentityClassList.length ? row.wayBillIdentityClassList.join("、") : "无")],
  ["是否偏远", row => zhBool(row?.isRemote)],
  ["财务流水状态", row => zhBool(row?.financialTransactionStatus)]
];
const WAYBILL_FIELDS = [
  ["运单", ["wayBillNo"]], ["状态", ["wayStatusName"]], ["客户单号", ["extOrderNoList", "consumerNoList"]],
  ["客户", ["consumerName", "customerName"]], ["服务", ["serviceTypeName"]], ["拣货时间", ["pickingTime"]], ["下单时间", ["orderCreateTime"]]
];
// 查询国内退件 9 字段（文档 §3.5）
const RETURN_QUERY_FIELDS = [
  ["运单", ["wayBillNo"]], ["问题件号", ["problemNo"]], ["客户单号", ["consumerNo"]],
  ["客户", ["consumerShowName", "consumerName"]], ["服务", ["serviceTypeName"]], ["退件状态", ["domesticReturnStatus"]],
  ["最新节点备注", ["lastPointRemark"]], ["部门", ["deptName"]], ["创建时间", ["createByTime"]]
];
// 终止国内退件 10 字段（文档 §3.6：在查询结果基础上去掉 deptName/createByTime，新增 remarks/isTerminateSuccess/terminateFailReason）
const RETURN_TERMINATE_FIELDS = [
  ["运单", ["wayBillNo"]], ["问题件号", ["problemNo"]], ["客户单号", ["consumerNo"]],
  ["客户", ["consumerShowName", "consumerName"]], ["服务", ["serviceTypeName"]], ["退件状态", ["domesticReturnStatus"]],
  ["最新节点备注", ["lastPointRemark"]], ["终止备注", ["remarks"]],
  ["终止结果", row => (pick(row, "isTerminateSuccess") === true ? "成功" : pick(row, "isTerminateSuccess") === false ? "失败" : "")],
  ["失败原因", ["terminateFailReason"]]
];
// 发起国内退件 8 字段（文档 §3.2：查询结果字段 + isCreateSuccess + createFailReason）
const RETURN_CREATE_FIELDS = [
  ["运单", ["wayBillNo"]], ["状态", ["wayStatusName"]], ["客户单号", ["extOrderNoList"]],
  ["客户", ["consumerName", "consumerShowName"]], ["服务", ["serviceTypeName"]], ["下单时间", ["orderCreateTime"]],
  ["发起结果", row => (pick(row, "isCreateSuccess") === true ? "成功" : pick(row, "isCreateSuccess") === false ? "失败" : "")],
  ["失败原因", ["createFailReason"]]
];

function rowsByFields(fields, data, emptyText) {
  const rows = arr(data);
  if (!rows.length) return emptyText;
  const lines = rows.slice(0, 5).map(row => {
    const line = rowLine(typeof fields === "function" ? fields(row) : fields, row);
    return line ? `· ${line}` : "";
  }).filter(Boolean);
  if (!lines.length) return emptyText;
  const tail = rows.length > 5 ? [`……还有 ${rows.length - 5} 条`] : [];
  return [...lines, ...tail].join("\n");
}

/**
 * 把一批明细行做成前端可直接渲染的表（2026-12-10 客服反馈：装箱明细只给 Excel，聊天里看不到）。
 * columns: [{key, label}]；rows: 原始对象（前端按 key 取值）。
 * keepKeys: 不进表格、但前端联动要用的字段（货箱的 boxId / wayBillId / selectable）。
 */
export function buildTable(columns, rows, extra = {}, keepKeys = []) {
  const list = arr(rows).filter(row => row && typeof row === "object");
  if (!list.length) return null;
  return {
    columns,
    // 以前这里只保留 columns 里的键，把 boxId 一起丢了 → 前端勾了箱也认不出是哪一箱（删除按钮永远「未选择」）
    rows: list.slice(0, 200).map(row => ({
      ...Object.fromEntries(columns.map(col => [col.key, row[col.key] ?? ""])),
      ...Object.fromEntries(keepKeys.filter(key => key in row).map(key => [key, row[key]]))
    })),
    truncated: list.length > 200,
    total: list.length,
    ...extra
  };
}

// cargobox/check_cargo_box：一箱一行，带删除需要的 wayBillId / 箱 id
export function cargoBoxTable(data) {
  // 删除接口（delete_pack_box）的入参与 check_cargo_box 的**返回结构完全一致**（文档 §1.2「最佳实践」），
  // 所以这里把每条运单的原始对象一起带给前端：勾选后只需把这些原始对象里的 packBoxVoList 换成勾中的箱，
  // 原样回传即可，不用手工拼 id/wayBillId，也不会漏字段。
  const rows = [];
  const wayBills = [];
  for (const item of arr(data)) {
    if (!item || typeof item !== "object") continue;
    const boxes = arr(item.packBoxVoList);
    const boxQuantity = Number(item.boxQuantity ?? boxes.length) || 0;
    if (!boxes.length) {
      rows.push({ wayBillNo: item.wayBillNo || "", number: "", boxNo: "（无货箱）", warehouse: "", status: "", wayBillId: "", boxId: "", selectable: false });
      continue;
    }
    // 每个运单的原始底稿（删除时原样回传）
    wayBills.push({
      wayBillNo: item.wayBillNo || "",
      wayStatusName: item.wayStatusName || "",
      extOrderNoList: arr(item.extOrderNoList),
      consumerName: item.consumerName || "",
      serviceTypeName: item.serviceTypeName || "",
      boxQuantity,
      boxes: boxes.map(box => ({
        id: String(box.id || ""),
        wayBillId: String(box.wayBillId || ""),
        number: box.number ?? "",
        packBoxNo: box.packBoxNo || "",
        goodsWarehouse: box.goodsWarehouse || "",
        boxStatusName: box.boxStatusName || ""
      }))
    });
    for (const box of boxes) {
      rows.push({
        wayBillNo: item.wayBillNo || "",
        number: box.number ?? "",
        boxNo: box.packBoxNo || box.id || "",
        warehouse: box.goodsWarehouse || "",
        status: box.boxStatusName || "",
        wayBillId: box.wayBillId || "",
        boxId: box.id || "",
        selectable: true
      });
    }
  }
  const table = buildTable([
    { key: "wayBillNo", label: "运单号" },
    { key: "number", label: "序号" },
    { key: "boxNo", label: "箱号" },
    { key: "warehouse", label: "货物所在仓" },
    { key: "status", label: "货箱状态" }
  ], rows, { deletable: true }, ["boxId", "wayBillId", "selectable"]);
  if (!table) return null;
  // 删除底稿 + 服务限制（TMS 要求每个运单删完至少留 1 个货箱，件数区间 [1,999]）
  table.remove = { wayBills, minKeepPerWaybill: 1 };
  table.selectable = rows.filter(row => row.selectable).length;
  return table;
}

/**
 * 删除前校验（服务端兜底，前端拦不住的这里也要拦）：
 * 每个运单删完必须至少留 1 个货箱，且 packBoxVoList 里的 id / wayBillId 不能为空。
 */
export function validatePackBoxRemoval(args) {
  const list = arr(args?.wayBillList);
  if (!list.length) return "没有给出要删除的货箱（wayBillList 为空）";
  for (const item of list) {
    const boxes = arr(item?.packBoxVoList);
    const bill = item?.wayBillNo || "(未知运单)";
    if (!boxes.length) return `运单 ${bill} 没有勾选任何货箱`;
    const bad = boxes.find(box => !String(box?.id || "").trim() || !String(box?.wayBillId || "").trim());
    if (bad) return `运单 ${bill} 的货箱缺少 id / wayBillId（删除接口必填），请重新查询后再删`;
    const total = Number(item?.boxQuantity ?? boxes.length) || boxes.length;
    const keep = total - boxes.length;
    if (keep < 1) return `运单 ${bill} 删完会一个货箱都不剩（共 ${total} 箱，勾了 ${boxes.length} 箱）；TMS 要求每个运单至少保留 1 个货箱，最多删 ${Math.max(0, total - 1)} 个`;
  }
  return "";
}

// senddata/get_wayBill_packBox：把导出的 xlsx 解出前若干行，聊天里先给表、再给文件
export function packBoxFileTable(base64, maxRows = 50) {
  const clean = String(base64 || "").replace(/^data:[^,]+,/, "");
  if (!clean) return null;
  try {
    const book = XLSX.read(Buffer.from(clean, "base64"), { type: "buffer" });
    const sheet = book.Sheets[book.SheetNames[0]];
    if (!sheet) return null;
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false });
    if (!matrix.length) return null;
    const header = matrix[0].map(cell => String(cell ?? "").trim());
    const body = matrix.slice(1, maxRows + 1);
    return {
      columns: header.map((title, index) => ({ key: `c${index}`, label: title || `列${index + 1}` })),
      rows: body.map(line => Object.fromEntries(header.map((title, index) => [`c${index}`, line[index] ?? ""]))),
      total: matrix.length - 1,
      truncated: matrix.length - 1 > maxRows
    };
  } catch (error) {
    return null;   // 解析失败就不给表，文件照常发
  }
}

// 报关标识（文档《报关标识 MCP 接口文档》§1.1）：data 是「以内部报关单号为一条」的数组，
// 每条的 wayBillNoList / wayBillIdentityClassList 一一对应。
// 2026-12-11 实测缺陷：通用排版只摆第一条，问「TS26061649745 TS26042415635 TS26111856057 查报关标识」
// 时第二张报关单（1P-AEJQIH / TS26111856057）被整条丢掉，客服看到的是「共 2 项」，
// 既不知道还有一张报关单，也不知道这三票其实都没有「单独报关」标识。
function labelReport(data, asked = []) {
  const list = arr(data).filter(item => item && typeof item === "object");
  if (!list.length) return "";
  const seen = [];
  const lines = list.map(item => {
    const no = item.internalCustomsNo || "—";
    const status = item.customsStatusName || item.customsStatus || "—";
    const marks = item.wayBillIdentityClassList && typeof item.wayBillIdentityClassList === "object"
      ? item.wayBillIdentityClassList : {};
    const waybills = arr(item.wayBillNoList).length ? arr(item.wayBillNoList).map(String) : Object.keys(marks);
    const parts = waybills.map(bill => {
      seen.push(bill);
      const mark = String(marks[bill] ?? "").trim();
      return `${bill}（${mark || "无单独报关标识"}）`;
    });
    return `· 内部报关单号 ${no}｜报关状态 ${status}｜${parts.join("、") || "该报关单下没有运单"}`;
  });
  const missing = arr(asked).map(String).filter(id => id && !seen.includes(id));
  const tail = missing.length ? `\n没有查到报关件的运单：${missing.join("、")}。` : "";
  return `共 ${list.length} 张报关单、${seen.length} 票运单。\n${lines.join("\n")}${tail}`;
}

export function toText(plan, data) {
  // 先按工具排版：接口文档写了几个字段就给几个（不再截前 6 个标量）
  // 报关标识两个查询工具返回结构完全一致（文档 §1.1），一套排版管两个
  if (plan.service === "label" && (plan.tool === "wayBillNo" || plan.tool === "ladingBillNo_pickingTime")) {
    const asked = String(plan.args?.wayBillNoList || "").split(/[,，;；\s]+/).filter(Boolean);
    const out = labelReport(data, asked);
    if (out) return out;
  }
  const byTool = {
    check_waybills: () => rowsByFields(WAYBILL_FIELDS, data, "这个单号没有查到运单。"),
    check_labels_remote: () => rowsByFields(LABELS_REMOTE_FIELDS, data, "这个单号没有查到标识/偏远信息。"),
    check_domestic_returned: () => rowsByFields(RETURN_QUERY_FIELDS, data, "没有查到国内退件记录。"),
    domestic_returned: () => rowsByFields(RETURN_CREATE_FIELDS, data, "接口没有返回发起结果。"),
    domestic_returned_terminate: () => rowsByFields(RETURN_TERMINATE_FIELDS, data, "接口没有返回终止结果。")
  };
  if (byTool[plan.tool]) {
    const out = byTool[plan.tool]();
    if (out) return out;
  }
  const rows = arr(pick(data, "list", "records", "wayBillList", "data", "rows") || data);
  if (plan.tool === "wayBill_orderCreateTime") {
    if (!rows.length) return "这个时间段没有下单的运单。";
    const statues = {};
    rows.forEach(r => { const s = String(r?.wayStatusName || "未知"); statues[s] = (statues[s] || 0) + 1; });
    const head = `共 ${rows.length} 票（${Object.entries(statues).map(([k, v]) => `${k} ${v}`).join("、")}）`;
    const lines = rows.slice(0, 8).map(r =>
      `· ${r?.wayBillNo || ""}｜${r?.consumerName || ""}｜${r?.wayStatusName || ""}｜${r?.boxCount ?? "?"} 箱`);
    return [head, ...lines, rows.length > 8 ? `……还有 ${rows.length - 8} 票` : ""].filter(Boolean).join("\n");
  }
  switch (plan.id) {
    case "order-template-types": {
      const list = arr(data);
      if (!list.length) return "接口没有返回模板清单。";
      const focus = String(plan.args.focusType || "");
      const hit = focus ? list.find(item => pick(item, "template_type") === focus) : null;
      const rest = list.filter(item => item !== hit).map(item => `${pick(item, "template_type") || "—"}`);
      if (!hit) {
        return `现在有 ${list.length} 种下单模板：${list.map(item => pick(item, "template_type") || "—").join("、")}。要哪份直接说，我把文件发你。`;
      }
      const head = `${focus}就是这份：${pick(hit, "file_name") || "文件"}。`;
      const tail = rest.length ? `另外还有 ${rest.length} 种：${rest.join("、")}。要哪份直接说，我把文件发你。` : "";
      return `${head}${tail}`;
    }
    case "customs-status": {
      const list = arr(data?.declarations || data?.list || data);
      if (!list.length) return "这个条件下没有查到报关件：换个运单号或客户单号再试。";
      return list.slice(0, 3).map(item => {
        const no = pick(item, "internalCustomsNo");
        const rawStatus = pick(item, "customsStatusName", "customsStatusText", "customsStatus");
        // 8801 只回状态码（DECLARATION_ARRANGING 这种），这里按文档 §1.3 的对照表翻成中文
        const status = CUSTOMS_STATUS_NAMES[rawStatus] || rawStatus;
        const customer = pick(item, "customerName");
        const waybills = arr(pick(item, "wayBillNos", "wayBillNoList")).join("、");
        return `内部报关单号 ${no || "—"}${customer ? `（${customer}）` : ""}：报关状态 ${status || "—"}${waybills ? `；运单 ${waybills}` : ""}。`;
      }).join("\n");
    }
    case "customs-label": {
      const groups = arr(data);
      if (!groups.length) return "这个单号没有查到报关记录。";
      return groups.slice(0, 3).map(group => {
        const marked = Object.entries(group?.wayBillIdentityClassList || {}).filter(([, v]) => v).map(([k]) => k);
        return `内部报关单号 ${pick(group, "internalCustomsNo")}：报关状态 ${pick(group, "customsStatusName") || "—"}；` +
          `运单 ${arr(group?.wayBillNoList).join("、") || "—"}；单独报关标识：${marked.length ? marked.join("、") : "都没有"}`;
      }).join("\n");
    }
    case "tracking": {
      // 8804 字段口径见文档 §1.2：外层 wayBillNo / wayStatus / wayBillRouteList，
      // 每条轨迹是 routeContent（内容）+ routeTime（时间）+ transportStatus（运输状态）
      const first = arr(data)[0] || {};
      const nodes = arr(pick(first, "wayBillRouteList", "routeList", "trackList"));
      const latest = nodes[nodes.length - 1] || {};
      const where = pick(latest, "routeContent", "transportStatus");
      const when = pick(latest, "routeTime");
      const status = pick(first, "wayStatus");
      const head = `运单 ${pick(first, "wayBillNo") || plan.args.keyWordList.split(",")[0]}${status ? `：${status}` : ""}`;
      if (!nodes.length) return `${head}；接口没有返回轨迹节点。`;
      return `${head}；最新节点 ${where || "—"}${when ? `（${when}）` : ""}；共 ${nodes.length} 条轨迹。`;
    }
    case "insurance": {
      const first = arr(data)[0] || {};
      const fees = arr(pick(first, "wayBillReceivableList"));
      if (!fees.length) return `运单 ${pick(first, "wayBillNo") || plan.args.keyWordList}：没有保险费记录。`;
      const total = fees.reduce((sum, fee) => sum + Number(pick(fee, "amount", "totalAmount", "receivableAmount") || 0), 0);
      return `运单 ${pick(first, "wayBillNo") || plan.args.keyWordList}：保险费 ${fees.length} 笔，合计 ${Number.isFinite(total) ? total : "—"}。`;
    }
    case "review-invoice": {
      const list = arr(pick(data, "list", "wayBillList") || data);
      if (!list.length) return "这个单号没有查到审核记录。";
      return list.slice(0, 3).map(row => `运单 ${pick(row, "wayBillNo")}：${pick(row, "wayStatusName", "wayStatus") || "—"}；审核标识 ${pick(row, "identityClassNames", "identityClassName", "auditStatus") || "未标"}`).join("\n");
    }
    case "cargo-box": {
      const first = arr(data)[0] || {};
      const boxes = arr(pick(first, "packBoxVoList", "packBoxList", "boxList"));
      return `运单 ${pick(first, "wayBillNo") || plan.args.keyWordList}：共 ${boxes.length} 个箱；` +
        (boxes.length ? `箱号 ${boxes.slice(0, 5).map(box => pick(box, "packBoxNo", "boxNo")).filter(Boolean).join("、")}${boxes.length > 5 ? " 等" : ""}` : "接口没有返回箱明细");
    }
    case "remote": {
      const first = arr(data)[0] || {};
      const remote = pick(first, "isRemote", "remoteFlag", "remote");
      return `运单 ${pick(first, "wayBillNo") || plan.args.keyWordList}：${String(remote) === "1" || remote === true ? "是偏远地址" : "不是偏远地址"}；${pick(first, "addrTypeName", "addressType") || ""}`.trim();
    }
    case "cost-label": {
      const first = arr(data)[0] || {};
      return `运单 ${pick(first, "wayBillNo") || plan.args.keyWordList}：成本标签 ${pick(first, "labelNames", "labelName") || "无"}；财务流水 ${pick(first, "financeStatusName", "financeStatus") || "—"}`;
    }
    default: {
      // 兜底：第一行对象的标量按「字段 值」摆出来（最多 12 个），数组展开成顿号连接，
      // 嵌套对象只报数量。以前只摆 6 个标量、数组还会被拍成 0=xxx，文档写了 9 个字段却只露 6 个。
      const target = rows[0] || data;
      if (!target || typeof target !== "object") return "接口没有返回内容。";
      const flat = [];
      for (const [key, value] of Object.entries(target)) {
        if (flat.length >= 12) break;
        const label = zhField(key);                       // 字段名一律中文（查不到才用原名）
        if (Array.isArray(value)) {
          const shown = typeof value[0] === "object" ? "" : fieldText(value);
          if (shown) flat.push(`${label} ${shown}`);
          else if (value.length) flat.push(`${label} 共 ${value.length} 项`);
        } else if (value && typeof value === "object") {
          const count = Object.keys(value).length;
          if (count) flat.push(`${label} 共 ${count} 项`);
        } else if (typeof value === "boolean") {
          flat.push(`${label} ${zhBool(value)}`);          // isRemote / financialTransactionStatus 这类给「是/否」
        } else if (value !== "" && value !== null && value !== undefined) {
          flat.push(`${label} ${value}`);
        }
      }
      return flat.length ? flat.join("｜") : "接口没有返回内容。";
    }
  }
}

// 回答形态（2026-12-11）：fields＝按接口文档字段确定性排版（默认）；raw＝学 DeepSeek Harness，
// 把工具原始返回整段交给模型自己讲，一条不丢（字段渲染器会把嵌套明细压成「共 N 项」）。
export function answerStyle() {
  const raw = String(process.env.TMS_ANSWER_STYLE || "").trim().toLowerCase();
  if (raw === "raw") return "raw";
  if (raw === "fields") return "fields";
  return "hybrid";   // 默认：只在会丢明细时才问模型
}

// 「这份返回里有没有嵌套明细」——有的话字段排版只会写「共 N 项」，交给模型讲具体值。
export function hasNestedDetail(data) {
  const rows = Array.isArray(data) ? data : [data];
  return rows.some(row => {
    if (!row || typeof row !== "object") return false;
    return Object.values(row).some(value => {
      if (Array.isArray(value)) return value.some(item => item && typeof item === "object") || (value.length > 0 && value.every(item => typeof item === "string"));
      if (value && typeof value === "object") return Object.keys(value).length > 0;
      return false;
    });
  });
}

const RAW_ANSWER_SYSTEM = `你是天盛跨境物流客服工作台的答题器。用户会给你：客服的问题 + 接口返回的原始数据（JSON）。
要求：
1. 只用数据里有的信息回答。数据里没有、或为空串的（比如电话是 ""），要明确说「返回里没有/为空」，绝不编造。
2. 多条记录要逐条讲，不能只讲第一条。嵌套明细（货箱、申报品名、地址、轨迹节点）要说到具体值，不许写「共 N 项」了事。
3. 单号、金额、状态、时间照原文搬，不要换算、不要补单位、不要改写。
4. 值为空串、空数组、空对象的，用「无」「没有」表述（例如「无单独报关标识」「没有保险费」），
   不要写「空串」「""」「null」「共 0 项」这类机器话。
5. 中文输出，前面一句结论，后面用「·」逐条列；不要出现英文字段名。不要输出 JSON。`;

// 把原始数据交给模型组答案（DSH 的做法）。失败返回空串，调用方退回字段排版。
export async function composeFromRaw(question, plan, data, { timeoutMs = 12000 } = {}) {
  let raw = "";
  try { raw = JSON.stringify(data ?? null); } catch { raw = ""; }
  if (!raw || raw === "null" || raw === "[]") return "";
  const payload = raw.length > 8000 ? `${raw.slice(0, 8000)}…（已截断）` : raw;
  const composeStart=Date.now();
  const out = await callModel([
    { role: "user", content: `${RAW_ANSWER_SYSTEM}\n\n客服问：${question}\n\n接口 ${plan?.service || ""}/${plan?.tool || ""} 返回的原始数据：\n${payload}` }
  ], { maxTokens: 1200, timeoutMs }).catch(error => {
    // 不静默：raw 档失败要退回字段排版，但得在 pm2 日志里留痕，否则「为什么还是老样子」查不出来
    console.warn(`[raw] 组答案失败 ${plan?.service || ""}/${plan?.tool || ""}: ${String(error?.message || error).slice(0, 160)}`);
    return "";
  });
  const text = String(out || "").trim();
  if (text.length < 4) console.warn(`[raw] 模型没吐出内容 ${plan?.service || ""}/${plan?.tool || ""}（原始数据 ${raw.length} 字符）`);
  recordStage('compose',text.length>=4?'success':'degraded',plan.service+'/'+plan.tool,
    {reason:text.length<4?'模型未生成有效摘要，回退字段排版':undefined},composeStart);
  return text.length >= 4 ? text : "";
}

// 对外的 runPlan：字段排版之外，raw 档在这里把「原始返回 → 模型」接上去，只改文字，不动 files/table。
export async function runPlan(plan, user, options = {}) {
  const box = {};
  const result = await runPlanInner(plan, user, options, box);
  if (!result) return result;
  // 记录数：给上层判断「到底有没有数据」，别再用文字里有没有「没有」二字去猜（2026-12-11 踩过：
  // raw 档模型写的「这票没有单独报关标识」被当成空结果，整段被换成卡片空话术，明细全丢）
  const data = box.data;
  const recordCount = Array.isArray(data) ? data.length
    : (data && typeof data === "object" ? Object.keys(data).length : 0);
  result.rawRecords = recordCount;
  // 财务布尔值由接口原值确定，避免模型改写状态。
  if(plan.tool==='get_cost_label')return result;
  const style = answerStyle();
  if (result.kind !== "text" || style === "fields") return result;
  if (!data || (Array.isArray(data) && !data.length)) return result;
  // 混合档（默认）：只有「字段排版会丢东西」的才交给模型——也就是行里带明细数组/对象的。
  // 纯标量的简单答案仍走确定性排版（快、不花钱、不会被模型改写）。
  if (style === "hybrid" && !hasNestedDetail(data)) return result;
  const composed = await composeFromRaw(plan.question || "", plan, data).catch(() => "");
  if (!composed) return result;
  return { ...result, text: composed, answerStyle: "raw", fieldsText: result.text };
}

// 模型（甚至知识原文）给的名字经常和上游对不上：知识里写《天盛系统下单操作指引》，
// 上游实际叫「天盛系统下单流程指引251208」。名字错了不该让客服吃「接口没有返回文件」，
// 这里按清单自己找一次再重试。
async function callWithFallback(plan, user, timeout) {
  try {
    return await callTool(plan.service, plan.tool, plan.args, user, timeout);
  } catch (error) {
    const retry = await fallbackArgs(plan, user, timeout);
    if (!retry) throw error;
    return await callTool(plan.service, plan.tool, retry, user, timeout);
  }
}

async function fallbackArgs(plan, user, timeout) {
  if (plan.service !== "templates") return null;
  if (plan.tool === "get_order_guide") {
    const rows = await callTool("templates", "get_order_guide_list", {}, user, timeout).catch(() => null);
    if (!Array.isArray(rows) || !rows.length) return null;
    if (rows.length === 1) return {};                       // 只有一份，不传参数就是它
    const hit = pickBest(rows, plan.args?.order_guide, row => [row.template_type, row.template_name, row.file_name]);
    return hit ? { ...plan.args, order_guide: String(hit.template_type || "") } : null;
  }
  if (plan.tool === "get_template") {
    const rows = await callTool("templates", "get_template_list", {}, user, timeout).catch(() => null);
    if (!Array.isArray(rows) || !rows.length) return null;
    const hit = pickBest(rows, plan.args?.template_type, row => [row.template_type, ...(row.aliases || []), row.template_name, row.file_name]);
    if (hit) return { ...plan.args, template_type: String(hit.template_type) };
    return null;
  }
  return null;
}

function pickBest(rows, want, fieldsOf) {
  const norm = value => String(value || "").replace(/\s+/g, "").toLowerCase();
  const target = norm(want);
  if (target) {
    const scored = rows.map(row => {
      let score = 0;
      for (const field of fieldsOf(row).map(norm).filter(Boolean)) {
        if (field === target) score = Math.max(score, 4);
        else if (field.includes(target) || target.includes(field)) score = Math.max(score, 3);
      }
      return { row, score };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    if (scored.length) return scored[0].row;
  }
  return rows.length === 1 ? rows[0] : null;
}

// 上游的业务失败原话往往很干（「未查询到运单」），补一句人话，但原文照留，别掩盖
export function friendlyError(message) {
  const raw = String(message || "").trim();
  if (/未查询到运单|未查询到数据|没有查询到/.test(raw)) {
    return `这个单号在 TMS 里查不到（上游原文：${raw}）。确认一下是不是运单号／客户单号，或者这票是不是不在我们系统里。`;
  }
  if (/Session not found|invalid session|会话(已)?失效/i.test(raw)) {
    return "TMS 那边的连接过期了（上游原文：Session not found）。点下面「重新登录」刷新一下授权，我马上能继续查。";
  }
  if (/不存在/.test(raw)) return `${raw}（上游原文照录，没做替换）`;
  return raw;
}

// 上游就慢的接口，给足时间（8803 按时间查是「列表+逐单统计」，8802 按提单号查要全库扫）
const SLOW_MS = Number(process.env.TMS_SLOW_TIMEOUT_MS) || 150000;
// 8803 按下单时间查：上游是「先拉该段时间全部运单，再逐单查统计」，冷的时候单日实测能到 60~90 秒。
// 2026-11-25 起单独给到 5 分钟（可用 TMS_REVIEW_TIMEOUT_MS 覆盖），其余慢接口维持原值。
const REVIEW_MS = Number(process.env.TMS_REVIEW_TIMEOUT_MS) || 300000;
const SLOW_TOOLS = {
  "review/wayBill_orderCreateTime": REVIEW_MS,
  "label/ladingBillNo_pickingTime": SLOW_MS
};

// ── 写操作单号闸（2026-11-22 定，2026-12-10 默认放开）─────────────────────
// 起因：自测时用客户真运单跑了 remove_label，把「超品名」标识删掉了，且没有补回的接口。
// 当时立的规矩是「写接口只认 8 个测试运单」。但工作台本来就是给客服办真单的，
// 这个闸把真实业务一起挡住了（删货箱、加备注、发起退件全被它拦在门外）。
//
// 现在的口径：默认放开，真实单号照常执行。安全靠这三道，而不是靠单号白名单——
//   ① 写操作必须客服自己点【允许】/【删除勾选的货箱】，服务端从不自行发起；
//   ② 删除货箱另有结构校验（原样回传 + 每票至少留 1 箱，见 validatePackBoxRemoval）；
//   ③ 每次写操作都在 pm2 日志里留一行审计（谁 / 哪个接口 / 哪一票），出事能倒查。
// 需要临时收紧（批量脚本、联调）：TMS_WRITE_ID_ALLOWLIST=strict 回到这 8 个测试运单，
// 或填逗号分隔的单号清单，只放行那几张。
export const TEST_WAYBILLS = [
  "TS26092494521",
  "TS26062447091",
  "TS26101541444",
  "TS26070227524",
  "FBA981236666",
  "TS26042415635",
  "FBA199C9KTSA",
  "TS26051375039"
];

// 从入参里把「像单号的东西」捞出来：至少 2 个字母 + 至少 6 位数字
export function idsInArgs(args) {
  const found = new Set();
  // 这些键里装的是箱号/内部主键，不是运单号，别拿去跟测试单号比对
  const SKIP_KEY = /^(packBoxNo|boxNo|packingNo|wayBillId|id|boxId|warehouse|goodsWarehouse)$/i;
  const walk = (value, keyName = "") => {
    if (typeof value === "string") {
      if (SKIP_KEY.test(keyName)) return;
      for (const token of value.split(/[\s,，;；|/]+/)) {
        const clean = token.trim().toUpperCase();
        if (clean.length < 8) continue;
        if ((clean.match(/[A-Z]/g) || []).length < 2) continue;
        if ((clean.match(/[0-9]/g) || []).length < 6) continue;
        if (/U\d{6}$/.test(clean)) continue;   // 箱号（FBA…U000001）不算关键字
        found.add(clean);
      }
      return;
    }
    if (Array.isArray(value)) { value.forEach(item => walk(item, keyName)); return; }
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) walk(v, k);
    }
  };
  walk(args);
  return [...found];
}

// 返回 null 表示放行；返回字符串表示拒绝原因。
// 默认放行（真实单号照常执行）；要收紧就设 TMS_WRITE_ID_ALLOWLIST：
//   strict / on        → 只放行 TEST_WAYBILLS 那 8 张测试运单
//   逗号分隔的单号清单  → 只放行这几张
//   off / none / 空     → 不限制（默认）
function writeAllowlist() {
  const raw = String(process.env.TMS_WRITE_ID_ALLOWLIST || "").trim();
  if (!raw || /^(off|none|open|不限)$/i.test(raw)) return null;
  if (/^(on|strict|测试)$/i.test(raw)) return new Set(TEST_WAYBILLS);
  const list = raw.split(/[,\s]+/).filter(Boolean);
  return list.length ? new Set(list) : null;
}

export function checkWriteIds(args) {
  const allowed = writeAllowlist();
  if (!allowed) return null;
  const ids = idsInArgs(args);
  if (!ids.length) return null;
  const bad = ids.filter(id => !allowed.has(id));
  if (!bad.length) return null;
  return `写操作当前只放行指定单号（服务端设了 TMS_WRITE_ID_ALLOWLIST）：这次单号 ${bad.join("、")} 不在名单里，已拦住，没有调用接口。`
    + `名单：${[...allowed].join("、")}。`;
}

// ── 8803 按天切片（2026-11-22 定）──────────────────────────────────────
// 这个接口是「先查该时间段全部运单，再逐单查统计」，1 票约 8 秒、17 票 26 秒，
// 4 天以上直接超时。所以窗口一大就自己切成 1 天一段并发查，再合并去重。
const DAY_MS = 86400000;
const SLICE_CONCURRENCY = 3;   // 上游要扛得住，别再高
const SLICE_MAX_DAYS = 31;     // 一次最多切 31 天

function parseDay(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function fmtDay(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

async function orderCreateByDays(args, user, timeout) {
  const start = parseDay(args?.orderCreateStartTime);
  const end = parseDay(args?.orderCreateEndTime);
  if (start === null && end === null) return null;      // 都没给：交给上游默认（查全部）
  const from = start === null ? end : start;
  const to = end === null ? start : end;
  if (from > to) return null;
  const days = Math.round((to - from) / DAY_MS) + 1;
  if (days <= 1) return null;                            // 单日直接查；超过 1 天就切

  const useDays = Math.min(days, SLICE_MAX_DAYS);
  const slices = Array.from({ length: useDays }, (_, i) => fmtDay(from + i * DAY_MS));
  const rows = [];
  const seen = new Set();
  let failed = 0;
  let cursor = 0;
  const startedAt = Date.now();
  const perDayMs = Math.min(timeout, 150000);  // 单日给到 150 秒；以前 20 秒会把慢的那天直接判失败
  const deadline = startedAt + timeout;        // 整批按这个接口的超时（默认 5 分钟）封顶
  const failedDays = [];
  const worker = async () => {
    while (cursor < slices.length) {
      const day = slices[cursor++];
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        if (Date.now() > deadline) { failed += 1; failedDays.push(day); break; }
        try {
          const part = await callTool("review", "wayBill_orderCreateTime",
            { orderCreateStartTime: day, orderCreateEndTime: day }, user, perDayMs);
          for (const row of (Array.isArray(part) ? part : [part])) {
            const key = String(row?.wayBillNo || row?.consumerNo || JSON.stringify(row));
            if (seen.has(key)) continue;
            seen.add(key);
            rows.push(row);
          }
          ok = true;
        } catch { if (attempt === 1) { failed += 1; failedDays.push(day); } }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SLICE_CONCURRENCY, slices.length) }, worker));
  return { rows, days: useDays, totalDays: days, truncated: days > SLICE_MAX_DAYS, failed, failedDays, seconds: Math.round((Date.now() - startedAt) / 1000) };
}

// 8803 单日（或不切片）的结果：逐票把「审核标识」说清楚。
// 以前这里掉到通用 toText，出来是「? 箱」，标识数组整个丢掉，等于没答客服问的东西。
export function orderCreateRowsText(data, args = {}) {
  const list = arr(data);
  const from = String(args?.orderCreateStartTime || "").trim();
  const to = String(args?.orderCreateEndTime || "").trim();
  const range = from && to && from !== to ? `${from} 至 ${to}` : (from || to || "全部");
  if (!list.length) return `按下单时间（${range}）没有任何运单。`;
  const isReviewed = row => Array.isArray(row?.wayBillIdentityClassList) && row.wayBillIdentityClassList.includes("已审核");
  const reviewed = list.filter(isReviewed).length;
  const head = `按下单时间 ${range} 共 ${list.length} 票：已审核 ${reviewed} 票，未审核 ${list.length - reviewed} 票。`;
  const lines = list.slice(0, 30).map(reviewRowLine);
  if (list.length > 30) lines.push(`……还有 ${list.length - 30} 票没列`);
  return [head, ...lines].join("\n");
}

// 一票一行：单号｜客户｜状态｜箱数｜审核判定｜其他标识（多天/单日共用同一套，看到的样子一致）
function reviewRowLine(row) {
  const marks = Array.isArray(row?.wayBillIdentityClassList) ? row.wayBillIdentityClassList.filter(Boolean) : [];
  const verdict = marks.includes("已审核") ? "已审核" : "未审核（没有审核标识）";
  const others = marks.filter(m => m !== "已审核");
  return `· ${row?.wayBillNo || "—"}｜${row?.consumerName || "—"}｜${row?.wayStatusName || "—"}`
    + (row?.boxCount ? `｜${row.boxCount} 箱` : "")
    + `｜${verdict}`
    + (others.length ? `｜其他标识：${others.join("、")}` : "");
}

// 8803 的答案形态=「一句话结论 + 一个 xlsx」：两个 sheet（已审核/未审核），客服直接拿去核对。
// 原值块（raw）在这一类里不再给：9 个数值列念成文字既占屏又对不上表。
function reviewFile(rows, args) {
  try { return [rememberFile(reviewFileName(args), buildReviewWorkbookBase64(rows))]; }
  catch { return []; }
}

function orderCreateText(sliced) {
  const head = `按下单时间查了 ${sliced.days} 天（自动按天分段并发查，用时约 ${sliced.seconds} 秒），共 ${sliced.rows.length} 票。`
    + (sliced.truncated ? `范围超过 ${SLICE_MAX_DAYS} 天，只查了前 ${SLICE_MAX_DAYS} 天。` : "")
    + (sliced.failed ? `其中 ${sliced.failed} 天没查通${sliced.failedDays?.length ? `（${sliced.failedDays.join("、")}）` : ""}，这几天的数据不完整。` : "");
  if (!sliced.rows.length) {
    if (sliced.failed) {
      return `${head}这 ${sliced.days} 天都没查通（${(sliced.failedDays || []).join("、")}），是接口超时、不是没有运单；稍后重问一次我再查。`;
    }
    return `${head}这 ${sliced.days} 天里没有运单。`;
  }
  // 多天也是「拼起来逐票看」：和单日同一套行格式，未审核的在前面，已审核的跟在后面
  const isReviewed = row => Array.isArray(row?.wayBillIdentityClassList) && row.wayBillIdentityClassList.includes("已审核");
  const pending = sliced.rows.filter(row => !isReviewed(row));
  const reviewed = sliced.rows.length - pending.length;
  const lines = [head + `已审核 ${reviewed} 票，未审核 ${pending.length} 票。`];
  const ordered = [...pending, ...sliced.rows.filter(isReviewed)];
  for (const row of ordered.slice(0, 30)) lines.push(reviewRowLine(row));
  if (ordered.length > 30) lines.push(`……还有 ${ordered.length - 30} 票没列，看下面那份 Excel`);
  return lines.join("\n");
}

// 按提单号查到「单独报关标识」的核对口径（2026-11-23 业务确认）：
//   规则：每一个报关单号，应当恰好有 1 票运单标着「单独报关」。
//   符合的报关单号 / 不符合的报关单号都要列出来（0 票标 = 漏标；≥2 票标 = 多标）。
export function ladingMarkSummary(data) {
  const records = Array.isArray(data) ? data : (data ? [data] : []);
  if (!records.length) return "这张提单号下没有报关件记录。";
  const statuses = new Set();
  const groups = [];
  for (const rec of records) {
    if (rec?.customsStatusName) statuses.add(String(rec.customsStatusName));
    const ids = rec?.wayBillIdentityClassList;
    const bills = ids && typeof ids === "object" && Object.keys(ids).length
      ? Object.entries(ids).map(([bill, mark]) => [String(bill), String(mark || "").trim()])
      : (Array.isArray(rec?.wayBillNoList) ? rec.wayBillNoList.map(bill => [String(bill), ""]) : []);
    groups.push({ customsNo: String(rec?.internalCustomsNo || "（无报关单号）"), bills });
  }
  const totalBills = groups.reduce((n, g) => n + g.bills.length, 0);
  const okList = [], noneList = [], multiList = [];
  for (const g of groups) {
    const marked = g.bills.filter(([, mark]) => mark);
    if (marked.length === 1) okList.push({ ...g, marked });
    else if (marked.length === 0) noneList.push(g);
    else multiList.push({ ...g, marked });
  }
  const brief = (list, max = 6) => (list.length > max ? `${list.slice(0, max).join("、")} 等 ${list.length} 票` : list.join("、"));
  const head = `这张提单下 ${groups.length} 个报关单号（${totalBills} 票）`
    + (statuses.size ? `，报关状态：${[...statuses].join(" / ")}` : "") + "。";
  const rule = "核对口径：每个报关单号应当恰好有 1 票标「单独报关」。";
  const lines = [head, rule, `符合的 ${okList.length} 个：`];
  if (okList.length) {
    for (const g of okList) lines.push(`· ${g.customsNo}（${g.marked[0][0]}）`);
  } else lines.push("· 无");
  const bad = noneList.length + multiList.length;
  lines.push(`不符合的 ${bad} 个：`);
  if (!bad) lines.push("· 无");
  for (const g of noneList) {
    lines.push(`· ${g.customsNo}：0 票标（该报关单号下 ${g.bills.length} 票都没标${g.bills.length ? `：${brief(g.bills.map(([b]) => b))}` : ""}）`);
  }
  for (const g of multiList) {
    lines.push(`· ${g.customsNo}：${g.marked.length} 票标了（${brief(g.marked.map(([b]) => b))}）`);
  }
  return lines.join("\n");
}

// 审核标识查多票（8803 wayBill_keyWordList）：逐票说清楚「已审核 / 未审核 / 没查到」，
// 别把「没审核标识」糊成「核实后回复」——模板里必须写死「未审核」。
export function reviewMarkSummary(data, requested) {
  const rows = Array.isArray(data) ? data : (data ? [data] : []);
  const want = String(requested || "").split(/[,\s，;；]+/).map(s => s.trim()).filter(Boolean);
  const got = new Map();
  for (const row of rows) {
    const bill = String(row?.wayBillNo || "").trim();
    if (bill) got.set(bill, row);
  }
  const lines = [];
  for (const bill of (want.length ? want : [...got.keys()])) {
    const row = got.get(bill);
    if (!row) { lines.push(`· ${bill}：TMS 里没有这票的审核记录（查不到这票）`); continue; }
    const marks = Array.isArray(row?.wayBillIdentityClassList) ? row.wayBillIdentityClassList.filter(Boolean) : [];
    const reviewed = marks.includes("已审核");
    const others = marks.filter(m => m !== "已审核");
    lines.push(`· ${bill}｜${row?.consumerName || "—"}｜${row?.wayStatusName || "—"}｜`
      + `${reviewed ? "已审核" : "未审核（没有审核标识）"}`
      + (others.length ? `｜其他标识：${others.join("、")}` : ""));
  }
  return [`共 ${lines.length} 票：`, ...lines].join("\n");
}

// 费用类（保险费 / 贴标费）：必须把「科目 + 金额 + 单位」说清楚。
// 以前拍平成 key=value，模型看不到金额，就会编「需要进一步核实」。
// 入参单号切分：客服一次可能甩 5 个单号进来，分隔符按接口文档的五种都认
const INPUT_ID_SPLIT = /[,，;；\s\t]+/;
export function splitInputIds(value) {
  return String(value == null ? "" : value).split(INPUT_ID_SPLIT).map(item => item.trim()).filter(Boolean);
}

/**
 * 入参出参对账：客服给了 N 个单号、接口只回了 M 条时，缺的那些必须逐个点名。
 * 2026-12 生产上出现过：一次传 5 个单号，接口只返回 2 条，另外 3 个被静默跳过，
 * 客服以为「就这两票」，漏了三票 —— 静默省略比答错更危险。
 */
function reconcileMissing(rows, inputIds, label) {
  const asked = splitInputIds(inputIds);
  if (!asked.length) return [];
  const got = new Set(rows.map(row => String(row?.waybill_no ?? row?.wayBillNo ?? "").trim().toUpperCase()).filter(Boolean));
  const missing = asked.filter(id => !got.has(id.toUpperCase()));
  if (!missing.length) return [];
  return [
    "",
    `⚠️ 这 ${missing.length} 个单号没有查到任何记录：${missing.join("、")}`,
    `这 ${missing.length} 个单号无法查询${label}，请先核对单号是否正确（单号打错、或系统里没有这票都会是这种结果），上面的结果不要当成全部。`
  ];
}

export function feeSummary(data, label, inputIds = "") {
  const rows = Array.isArray(data?.shipments) ? data.shipments : (Array.isArray(data) ? data : (data ? [data] : []));
  if (!rows.length) {
    const tail = reconcileMissing([], inputIds, label);
    return `没有查到${label}记录。${tail.length ? `\n${tail.join("\n")}` : ""}`;
  }
  const lines = [];
  let total = 0, currency = "人民币";
  for (const row of rows) {
    const bill = String(row?.waybill_no ?? row?.wayBillNo ?? "").trim();
    const head = [bill, row?.customer_name ?? row?.consumerName, row?.shipment_status ?? row?.wayStatus].filter(Boolean).join("｜");
    if (head) lines.push(`${head}`);
    const fees = Array.isArray(row?.fees) ? row.fees : (Array.isArray(row?.wayBillReceivableList) ? row.wayBillReceivableList : []);
    if (!fees.length) { lines.push(`· 没有${label}记录（这票没产生${label}）`); continue; }
    for (const fee of fees) {
      const name = String(fee?.category_name ?? fee?.categoryName ?? label);
      const amount = Number(fee?.total_amount ?? fee?.categoryTotalFee ?? fee?.unit_price ?? fee?.feeUnit ?? 0);
      total += amount;
      currency = String(fee?.currency_name ?? fee?.currencyName ?? currency);
      const unit = String(fee?.billing_unit ?? fee?.accountUnitName ?? "");
      const when = String(fee?.business_time ?? fee?.currentBusTime ?? "");
      lines.push(`· ${name} ${amount} 元${unit ? `／${unit}` : ""}${when ? `（${when} 记账）` : ""}`);
    }
  }
  if (total) lines.push(`合计：${Number(total.toFixed(2))} ${currency === "人民币" ? "元" : currency}`);
  lines.push(...reconcileMissing(rows, inputIds, label));
  return lines.join("\n");
}

// 成本标签（8807 get_cost_label）：文档口径＝「标识列表里有没有『成本标签』」＋「是否已进入财务流水」。
export function costLabelSummary(data,question="") {
  const rows = Array.isArray(data) ? data : (data ? [data] : []);
  if (!rows.length) return "未查到成本标签记录，无法确认财务流水状态。";
  return rows.map(row => {
    const marks = Array.isArray(row?.wayBillIdentityClassList) ? row.wayBillIdentityClassList.filter(Boolean) : [];
    const hasCost = marks.some(m => /成本/.test(String(m)));
    const value=row?.financialTransactionStatus;
    const flow=value===true||/^true$/i.test(String(value))?'是（TRUE）':value===false||/^false$/i.test(String(value))?'否（False）':'未返回，无法确认';
    if(/财务流水|流水状态/.test(question)&&!/成本|标签|标识|渠道|实重|材重|拣货/.test(question)){
      return (row?.wayBillNo?row.wayBillNo+' · ':'')+'财务流水状态：'+flow;
    }
    const service = String(row?.serviceTypeName || "").trim();
    return [
      `成本标签：${row?.wayBillNo || "-"}｜${row?.consumerName || "—"}｜${row?.wayStatusName || "—"}`,
      // 服务（渠道）必须带上：成本口径按渠道分，客服核对时第一眼就要看这个
      ...(service ? [`· 服务：${service}`] : []),
      `· 标识：${marks.length ? marks.join("、") : "无"}（${hasCost ? "含「成本标签」，已打" : "没有「成本标签」标识，未打"}）`,
      `· 财务流水状态：${flow}`,
      `· 拣货时间：${row?.pickingTime || "—"}｜实重：${row?.realWeight ?? "—"}${row?.pickVolumeWeight ? `｜材重：${row.pickVolumeWeight}` : ""}`
    ].join("\n");
  }).join("\n\n");
}

// 轨迹（8804 get_wayBillRoute）：客服问「到哪了」，要给最新节点 + 时间，不是只给个「在途」。
export function routeSummary(data) {
  const rows = Array.isArray(data?.shipments) ? data.shipments : (Array.isArray(data) ? data : (data ? [data] : []));
  if (!rows.length) return "这票没有轨迹记录。";
  return rows.map(row => {
    const list = Array.isArray(row?.events) ? row.events : (Array.isArray(row?.wayBillRouteList) ? row.wayBillRouteList : []);
    const sorted = [...list].sort((a, b) => String(b?.occurred_at ?? b?.routeTime ?? b?.created_at ?? b?.createByTime ?? "").localeCompare(String(a?.occurred_at ?? a?.routeTime ?? a?.created_at ?? a?.createByTime ?? "")));
    const latest = sorted[0];
    const lines = [`轨迹：${row?.waybill_no ?? row?.wayBillNo ?? "-"}｜${row?.customer_name ?? row?.consumerName ?? "—"}｜当前状态：${row?.shipment_status ?? row?.wayStatus ?? "—"}`];
    if (latest) {
      lines.push(`· 最新节点：${String(latest.description ?? latest.routeContent ?? "").trim() || "—"}（${latest.occurred_at ?? latest.routeTime ?? latest.created_at ?? latest.createByTime ?? "—"}）`
        + (latest.transport_status ?? latest.transportStatus ? `｜承运状态：${latest.transport_status ?? latest.transportStatus}` : ""));
      if (latest.remarks && String(latest.remarks).trim()) {
        lines.push(`· 节点备注：${String(latest.remarks).trim()}`);
      }
    } else lines.push("· 最新节点：接口没有返回节点明细");
    lines.push(`· 节点数：${list.length}`);
    const recent = sorted.slice(1, 4).filter(Boolean);
    if (recent.length) {
      lines.push("· 最近几次：");
      for (const item of recent) {
        lines.push(`  - ${item.occurred_at ?? item.routeTime ?? item.created_at ?? item.createByTime ?? "—"} ${String(item.description ?? item.routeContent ?? "").trim()}`);
      }
    }
    return lines.join("\n");
  }).join("\n\n");
}

export function customsSummary(data) {
  const rows = Array.isArray(data?.declarations) ? data.declarations : [];
  if (!rows.length) return "这个条件下没有查到报关件：换个运单号或客户单号再试。";
  return rows.slice(0, 3).map(item => {
    const status = CUSTOMS_STATUS_NAMES[item.customs_status] || item.customs_status || "—";
    const customer = item.customer_name ? `（${item.customer_name}）` : "";
    const bills = Array.isArray(item.waybill_numbers) ? item.waybill_numbers.join("、") : "";
    const lines = [`内部报关单号 ${item.internal_customs_no || "—"}${customer}：报关状态 ${status}${bills ? `；运单 ${bills}` : ""}。`];
    const logs = Array.isArray(item.operation_logs)
      ? item.operation_logs.filter(log => log && typeof log === "object")
      : [];
    if (!logs.length) {
      lines.push("· 操作日志：接口未返回日志记录。");
      return lines.join("\n");
    }

    const dated = logs
      .map(log => ({ ...log, occurred_at: String(log.occurred_at || "").trim() }))
      .filter(log => log.occurred_at)
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    const actionCounts = new Map();
    for (const log of logs) {
      const action = String(log.action_name || "").trim() || "未注明操作";
      actionCounts.set(action, (actionCounts.get(action) || 0) + 1);
    }
    const actionText = [...actionCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([action, count]) => `${action}${count > 1 ? `×${count}` : ""}`)
      .join("、");
    const range = dated.length
      ? `，时间从 ${dated[dated.length - 1].occurred_at} 到 ${dated[0].occurred_at}`
      : "";
    lines.push(`· 操作日志：共 ${logs.length} 条${range}${actionText ? `；主要操作：${actionText}` : ""}。`);
    for (const log of dated.slice(0, 3)) {
      const actor = log.user_name ? `，操作人 ${log.user_name}` : "";
      const module = log.module_name ? `，模块 ${log.module_name}` : "";
      const action = log.action_name || "未注明操作";
      lines.push(`  - ${log.occurred_at}：${action}${actor}${module}`);
    }
    if (dated.length > 3) lines.push(`  - ……其余 ${dated.length - 3} 条日志已计入上面的统计。`);
    return lines.join("\n");
  }).join("\n");
}

// 报关件返回里的 optLogList 是页面「操作日志」弹窗的明细表：
// 这里保留每一行，交给前端以内嵌表格展示，不把 36 条日志压成一段文字。
export function customsLogTable(data) {
  const rows = [];
  for (const declaration of Array.isArray(data?.declarations) ? data.declarations : []) {
    const logs = Array.isArray(declaration?.operation_logs) ? declaration.operation_logs : [];
    for (const log of logs) {
      rows.push({
        operator: log?.user_name || "",
        module: log?.module_name || "",
        action: log?.action_name || "",
        time: log?.occurred_at || ""
      });
    }
  }
  if (!rows.length) return null;
  rows.sort((a, b) => String(b.time).localeCompare(String(a.time)));
  return buildTable([
    { key: "operator", label: "操作人" },
    { key: "module", label: "模块" },
    { key: "action", label: "操作" },
    { key: "time", label: "时间" }
  ], rows, { title: "操作日志" });
}

// 灰色备注里要能核对「接口本身返回了什么」：把上游原值一行一条 JSON，超长就截断并标出来。
// 只做展示用，不参与任何判断——上面那句结论仍然由 *_Summary 排版决定。
const RAW_NOTE_MAX = 6000;
export function rawNote(data) {
  if (data === undefined || data === null) return null;
  const rows = Array.isArray(data) ? data : [data];
  // 模型仍使用原有的 6000 字符上限。表格保留嵌套对象的结构，避免截断 JSON。
  let left=180000,nodes=6000,limited=false;
  function display(v,key='',level=0){
    if(/password|secret|token|cookie|authorization|api[_-]?key|mcp[_-]?key/i.test(key))return '已隐藏';
    if(/base64|^file_content$|^compress_package$/i.test(key)&&typeof v==='string')return '二进制内容已省略';
    if(--nodes<0||level>12||left<=0){limited=true;return '…'}
    if(typeof v==='string'){
      if(v.length>left){limited=true;const part=v.slice(0,left);left=0;return part+'…'}
      left-=v.length;
    }
    if(!v||typeof v!=='object')return v;
    const obj=Array.isArray(v)?[]:Object.create(null);
    for(const k of Object.keys(v)){
      if(nodes<=0||left<=0){limited=true;break}
      left-=k.length;
      obj[k]=display(v[k],k,level+1);
    }
    return obj;
  }

  const lines = rows.map(row => {
    try { return JSON.stringify(row); } catch { return String(row); }
  });
  const body = lines.join("\n");
  const clipped = body.length > RAW_NOTE_MAX;
  return {
    count: rows.length,
    ...(clipped?{rows:display(rows),tableLimited:limited}:{}),
    chars: body.length,
    clipped,
    text: clipped ? body.slice(0, RAW_NOTE_MAX) : body
  };
}

// 执行一个计划。allow 只对写操作有意义。
async function runPlanInner(plan, user, { allow = false } = {}, box = null) {
  const serviceName = TMS_SERVICES[plan.service]?.name || plan.service;
  // 写操作留一行审计（单号限制默认已放开，出事靠日志倒查），再走可选的单号收紧
  if (plan.kind === "write") {
    const ids = idsInArgs(plan.args || {});
    console.log(`[write] ${new Date().toISOString()} ${user?.nickname || user?.username || "-"} `
      + `${plan.service}/${plan.tool} ${ids.length ? ids.join(",") : "(无可识别单号)"} allow=${allow === true}`);
    const blocked = checkWriteIds(plan.args || {});
    if (blocked) throw new Error(blocked);
  }
  if (plan.kind === "write" && !allow) {
    return { ok: false, needsAllow: true, kind: "write", plan: publicPlan(plan), serviceName };
  }
  // 删除货箱：入参结构 + 「每个运单至少留 1 个箱」的硬限制，服务端再拦一次
  if (plan.service === "cargobox" && plan.tool === "delete_pack_box") {
    const invalid = validatePackBoxRemoval(plan.args);
    if (invalid) throw new Error(invalid);
  }
  const timeout = SLOW_TOOLS[`${plan.service}/${plan.tool}`] || (plan.kind === "file" ? 45000 : 30000);
  // 「有哪几种模板」：5 个类型其实只对应 3 份文件，必须讲清合并关系，并把文件直接挂出来。
  // 以前这里落到通用 toText，只把第一条拍平成 k=v，剩下 4 条和文件全丢。
  if (plan.service === "templates" && plan.tool === "get_template_list" && !plan.probe) {
    const packed = await templateListAsFiles(user).catch(() => null);
    if (packed) {
      return { ok: true, kind: "file", plan: publicPlan(plan), serviceName,
        files: packed.files, note: packed.note, text: packed.text };
    }
  }
  if (plan.service === "review" && plan.tool === "wayBill_orderCreateTime" && !plan.probe) {
    const sliced = await orderCreateByDays(plan.args || {}, user, timeout);
    if (sliced) {
      const files = reviewFile(sliced.rows, plan.args);
      const shaped = { plan: publicPlan(plan), serviceName, structured: true,
        text: orderCreateText(sliced),
        note: files.length ? "两个 sheet：已审核 / 未审核（未审核那页只有表头就是 0 票）。" : "",
        sliced: { days: sliced.days, failed: sliced.failed, failedDays: sliced.failedDays } };
      return files.length ? { ok: true, kind: "file", files, ...shaped } : { ok: true, kind: "text", ...shaped };
    }
  }
  const data = await callWithFallback(plan, user, timeout);
  if (box) box.data = data;
  const model = supportsLinkML(plan.tool) ? normalizeTmsReadResult(plan.tool, data) : null;
  if (plan.probe) {
    // 直测：原样把上游结果给出来（截断），便于核对字段与形态
    const json = JSON.stringify(data);
    return {
      ok: true, kind: "text", plan: publicPlan(plan), serviceName,
      text: `直测 ${plan.service}/${plan.tool} 返回：\n${json.length > 600 ? json.slice(0, 600) + " …（共 " + json.length + " 字符）" : json}`
    };
  }
  if (plan.tool === "wayBill_orderCreateTime") {
    const files = reviewFile(arr(data), plan.args);
    const shaped = { plan: publicPlan(plan), serviceName, structured: true,
      text: orderCreateRowsText(data, plan.args),
      note: files.length ? "两个 sheet：已审核 / 未审核（未审核那页只有表头就是 0 票）。" : "" };
    return files.length ? { ok: true, kind: "file", files, ...shaped } : { ok: true, kind: "text", ...shaped };
  }
  if (plan.tool === "get_wayBillRoute") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName,
      text: routeSummary(model), raw: rawNote(data), model };
  }
  if (plan.tool === "get_cost_label") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName,
      text: costLabelSummary(data,plan.question), raw: rawNote(data) };
  }
  if (plan.tool === "get_insurance_fee") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName,
      text: feeSummary(model, "保险费", plan.args?.keyWordList), raw: rawNote(data), model };
  }
  if (plan.tool === "get_customs_information") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName,
      text: customsSummary(model), raw: rawNote(data), model, table: customsLogTable(model) };
  }
  if (plan.tool === "check_labeling_fee") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName,
      text: feeSummary(data, "贴标费", plan.args?.keyWordList), raw: rawNote(data) };
  }
  if (plan.tool === "wayBill_keyWordList") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName,
      text: reviewMarkSummary(data, plan.args?.keyWordList), raw: rawNote(data) };
  }
  if (plan.tool === "ladingBillNo_pickingTime") {
    return { ok: true, kind: "text", structured: true, plan: publicPlan(plan), serviceName, text: ladingMarkSummary(data), raw: rawNote(data) };
  }
  const files = extractFiles(data);
  if (files.length) {
    // 装箱明细这类「导出表格」的文件：聊天里先给表（客服能直接看），文件卡片照给
    const table = plan.tool === "get_wayBill_packBox" ? packBoxFileTable(files[0].base64) : null;
    return {
      ok: true,
      kind: "file",
      plan: publicPlan(plan),
      serviceName,
      files: files.map(file => rememberFile(renameExportedFile(plan.tool, file.name), file.base64, file.preview)),
      note: fileNote(plan, data),
      ...(table ? { table } : {})
    };
  }
  // 写操作把原始 data 一起带回去：上层要按「动作 + 结果」排版，别再拍平成 key=value
  const boxTable = plan.tool === "check_cargo_box" ? cargoBoxTable(data) : null;
  return { ok: true, kind: "text", plan: publicPlan(plan), serviceName, text: toText(plan, data),
    raw: rawNote(data),
    ...(boxTable ? { table: boxTable } : {}),
    ...(plan.kind === "write" ? { data } : {}) };
}

// 「都有哪些模板」：别用文字念清单，直接把去重后的模板文件全发过去。
// 清单里 5 个类型名只对应 3 份文件（通用版＝私人地址版/海外仓版，FBA沃尔玛版＝两个名字，同行版）。
export async function templateListAsFiles(user) {
  const list = await callTool("templates", "get_template_list", {}, user, 30000);
  const rows = Array.isArray(list) ? list : [];
  const seen = new Set();
  const types = [];
  for (const row of rows) {
    const type = String(row?.template_type || "").trim();
    const file = String(row?.file_name || "").trim();
    if (!type || !file || seen.has(file)) continue;
    seen.add(file);
    types.push(type);
  }
  const groups = [];
  for (const type of types) {
    try {
      const data = await callTool("templates", "get_template", { template_type: type }, user, 45000);
      const files = extractFiles(data);
      if (files.length) {
        const row = rows.find(item => String(item?.template_type || "").trim() === type) || {};
        groups.push({
          type,
          aliases: Array.isArray(row.aliases) ? row.aliases.filter(Boolean) : [],
          fileSize: Number(row.file_size) || 0,
          files: files.map(file => rememberFile(file.name, file.base64))
        });
      }
    } catch { /* 某一份取不到就跳过，其余照发 */ }
  }
  if (!groups.length) return null;
  const label = group => {
    if (group.type === "私人地址版") return "通用版（私人地址／海外仓／非 FBA）";
    if (group.type === "FBA地址版") return "FBA 沃尔玛版";
    return group.type;
  };
  const typeCount = new Set(rows.map(row => String(row?.template_type || "").trim()).filter(Boolean)).size;
  const kb = size => size ? `${Math.round(size / 1024)} KB` : "";
  const lines = groups.map(group =>
    `· ${label(group)} → ${group.files.map(f => f.name).join("、")}${kb(group.fileSize) ? `　${kb(group.fileSize)}` : ""}`);
  return {
    files: groups.flatMap(group => group.files),
    text: `系统下单模板一共 ${typeCount} 个类型、对应 ${groups.length} 份文件：\n${lines.join("\n")}`,
    note: "要哪份直接说「FBA 的」「私人地址的」「同行的」，我发那一份；也可以点上面文件名直接下载。"
  };
}

// 文件卡下面那句话：按工具给，规则路径和模型路径共用（模型路径的 plan.id 是 agent-xxx，不能只按 id 判）
function fileNote(plan, data) {
  if (plan.tool === "get_template") return templateNote(data);
  const notes = {
    "customs-documents": "压缩包与流程文本都从接口原样取，解压后的填写口径以关务要求为准。",
    "order-guide-file": "指引是 PDF 原件，四步流程也可以直接问我，我按步骤说。"
  };
  if (plan.id && notes[plan.id]) return notes[plan.id];
  return TOOL_FILE_NOTES[plan.tool] || "";
}

// 上游给的文件名有时太笼统（服务方信息那张下载下来就叫「运单.xlsx」），
// 落到客服手里必须一眼看得懂是哪张表，所以按接口改个名。
// 按接口文档：get_wayBill_service_side 导的是「运单数据」，上游文件名只叫「运单.xlsx」，太笼统
const EXPORT_FILE_NAMES = {
  get_wayBill_service_side: "运单数据.xlsx",       // 上游叫「运单.xlsx」，太笼统
  get_wayBill_packBox: "运单装箱明细.xlsx"          // 上游叫「运单装箱信息.xlsx」，按接口文档统一叫「明细」
};
function renameExportedFile(tool, name) {
  const fixed = EXPORT_FILE_NAMES[tool];
  return fixed || name;
}

// 各接口给文件的固定说法（一句话，够客服知道这是什么、怎么用）
const TOOL_FILE_NOTES = {
  get_customs_documents: "压缩包与流程文本都从接口原样取，解压后的填写口径以关务要求为准。",
  get_order_guide: "指引是 PDF 原件；要四步流程的文字版也可以直接问我。",
  get_POD: "签收证明（POD/PRO）是承运商原件，可直接转给客户。",
  get_LabelZip: "快递单标签压缩包，解压后按箱贴。",
  get_printBillTab: "系统标签压缩包，打印前先核对箱号。",
  get_transfer_number: "货箱转单号表，一行一箱。",
  get_wayBill_packBox: "运单装箱明细，一行一箱，含箱号、尺寸、重量。",
  get_wayBill_service_side: "运单数据表，整票字段导出。",
  get_wayBill_transfer_number: "运单转单号表，一行一票。",
  download_attachment: "报关底单/提单附件原件。"
};

// 模板类文件的说明：按「接口实际返回的类型」生成，不写死
function templateNote(data) {
  const type = String(data?.template_type || "").trim();
  const common = type === "私人地址版" || type === "海外仓版";
  if (common) return "这是通用版模板：私人地址、海外仓、非 FBA 地址都用这一份。客户是亚马逊 FBA／沃尔玛 或 同行 的话，说一声我换对应版本。";
  const name = type || "下单";
  return `这是${name}模板。客户地址类型对不上（私人地址／海外仓／非 FBA／同行）的话，说一声我换对应版本。`;
}

function publicPlan(plan) {
  return { id: plan.id, kind: plan.kind, label: plan.label, service: plan.service, tool: plan.tool, args: plan.args };
}

// 模型路径用：直接按 service/tool/args 执行，不经过关键词路由
export async function runDecision(decision, user, { allow = false } = {}) {
  const plan = {
    id: `agent-${decision.tool}`,
    kind: decision.kind === "write" ? "write" : (decision.kind === "file" ? "file" : "text"),
    probe: false,
    service: decision.service,
    serviceName: TMS_SERVICES[decision.service]?.name || decision.service,
    tool: decision.tool,
    label: `${decision.service}/${decision.tool}`,
    args: decision.args || {}
  };
  return runPlan(plan, user, { allow });
}

export function planFor(question) {
  return routeQuestion(question);
}
