// 问句 → 调哪个服务的哪个工具（以及回什么形态）。
//
// 三条口径（用户 2026-11-21 定）：
//   1. 纯资料类（模板、报关资料包、面单、POD、报关底单）→ 直接给资料（可下载的文件）；
//   2. 其他能查的 → 文本回答，不出表、不弹面板；
//   3. 会改数据的（加/去标识、取消、退件、改基础/申报）→ 必须先要客服「允许」。
//
// 路由只是「打算怎么答」，不执行；执行在 server/manage.mjs 的 /api/manage/tms/run。
// 匹配不上就返回 null，交回知识检索——绝不猜一个接口去查。

import { TMS_SERVICES } from "./tms-services.mjs";

// 从问句里抽单号：运单号 TS…、客户单号 FBA…、内部报关单号 NP-…
export function pickIds(question) {
  const text = String(question || "");
  const waybills = [...text.matchAll(/\bTS\d{8,}\b/gi)].map(m => m[0].toUpperCase());
  const fba = [...text.matchAll(/\bFBA[A-Z0-9]{6,}\b/gi)].map(m => m[0].toUpperCase());
  const internal = [...text.matchAll(/\b\d{1,3}P-[A-Z0-9]{4,}\b/gi)].map(m => m[0].toUpperCase());
  return { waybills: [...new Set(waybills)], fba: [...new Set(fba)], internal: [...new Set(internal)] };
}

// keyWordList 类工具：运单号 / FBA / 客户单号都能塞
function keywordList(ids) {
  return [...ids.waybills, ...ids.fba].join(",");
}

// 日期：拣货开始/结束时间（YYYY-MM-DD），要求成对
export function pickDates(question) {
  const dates = [...String(question || "").matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map(m => m[1]);
  return { dates };
}

// 模板类型只能用清单里的 5 个名字（同行版/海外仓版/私人地址版/FBA地址版/沃尔玛地址版），
// 传别的直接「模板获取失败」；所以先从问句里认，认不出默认同行版。
function pickTemplateType(question) {
  const q = String(question || "");
  // 否定要先看：「非FBA」「不是FBA」指的是通用版，不能被里面的 FBA 命中
  if (/非\s*FBA|不是\s*FBA|不要\s*FBA|不用\s*FBA/i.test(q)) return "私人地址版";
  if (/通用/.test(q)) return "私人地址版";
  if (/海外仓/.test(q)) return "海外仓版";
  if (/私人地址/.test(q)) return "私人地址版";
  if (/沃尔玛/.test(q)) return "沃尔玛地址版";
  if (/FBA/i.test(q)) return "FBA地址版";
  return "同行版";
}

const RULES = [
  // ── 资料类：直接给文件 ────────────────────────────────────────────────
  {
    id: "customs-documents", kind: "file", service: "customs", tool: "get_customs_documents",
    label: "报关资料包 + 报关流程文本",
    test: q => /报关/.test(q) && /资料|材料|压缩包|流程|准备什么/.test(q) && !/哪一步|进度|状态/.test(q)
  },
  {
    id: "order-template-types", kind: "text", service: "templates", tool: "get_template_list",
    label: "模板种类清单",
    // 客服问「海外仓的是哪个」时，先答这一种，再列其余
    args: q => ({ focusType: /海外仓|私人地址|FBA|沃尔玛|同行/i.test(q) ? pickTemplateType(q) : "" }),
    test: q => /模板/.test(q) && /几种|哪些|什么样|有什么/.test(q) && !/发我|给我|下载|要一份/.test(q)
  },
  {
    id: "order-template", kind: "file", service: "templates", tool: "get_template",
    label: "下单模板",
    args: q => ({ template_type: pickTemplateType(q) }),
    test: q => {
      // 问「怎么填／填什么」是要口径，不是要文件：交回知识库
      if (/怎么填|填什么|如何填|怎么用/.test(q) && !/发我|给我|要一份|下载/.test(q)) return false;
      if (/模板/.test(q)) return true;
      // 承接上一句的省略说法：我们刚说「说一声我换对应版本」，客服回「我要沃尔玛的」就得给沃尔玛版
      const typeWord = /海外仓|私人地址|沃尔玛|同行|FBA|通用|非\s*FBA/i.test(q);
      if (!typeWord) return false;
      // 排除真在问业务的句子（「沃尔玛的单怎么下单」「沃尔玛的货到仓了吗」），它们不是要模板
      if (/的单|的票|的单号|订单|怎么|为什么|多少|哪里|是不是|到仓|到哪|到了|了吗|状态|多久|时效|费用|查一下|退|改|取消/.test(q)) return false;
      return /版|模板/.test(q) || /^(我要|要|来|给我|发我|换成|换|选|用)/.test(q) || q.length <= 12;
    }
  },
  {
    // 「下单指引怎么走？一步一步说」要的是步骤，不是文件：这条不接，交回知识库（知识库有四步流程）。
    // 只有明确说「发我 / 要一份 / 下载」才走下面的下载规则。
    id: "order-guide-file", kind: "file", service: "templates", tool: "get_order_guide",
    label: "下单指引文件",
    args: {},
    test: q => /指引/.test(q) && /发我|给我|要一份|下载|来一份|传我/.test(q) && !/怎么走|步骤|一步一步/.test(q)
  },
  {
    id: "courier-label", kind: "file", service: "courier", tool: "get_LabelZip", needsIds: true,
    label: "快递单标签",
    test: q => /面单|标签/.test(q) && /要|发|打印|下载|提供/.test(q)
  },
  {
    id: "pod", kind: "file", service: "tracking", tool: "get_POD", needsIds: true,
    label: "POD / 签收证明",
    test: q => /\bPOD\b|签收证明|签收单|\bPRO\b/i.test(q)
  },
  {
    id: "customs-return", kind: "file", service: "customsreturn", tool: "download_attachment", needsIds: true,
    label: "报关底单 / 提单",
    test: q => /报关底单|底单|报关回传|提单/.test(q)
  },

  // ── 查询类：文本回答 ──────────────────────────────────────────────────
  {
    id: "customs-status", kind: "text", service: "customs", tool: "get_customs_information", needsIds: true,
    label: "报关件信息",
    test: q => /报关/.test(q) && /哪一步|进度|状态|到哪|查一下|查查/.test(q)
  },
  {
    id: "customs-label", kind: "text", service: "label", tool: "wayBillNo", needsIds: true,
    label: "报关标识 / 报关状态",
    test: q => /报关标识|单独报关|标识/.test(q) && !/加|打|补|去|移除|删/.test(q)
  },
  {
    id: "tracking", kind: "text", service: "tracking", tool: "get_wayBillRoute", needsIds: true,
    label: "运单轨迹",
    test: q => /到哪|轨迹|时效|什么时候到|提取|到港/.test(q)
  },
  {
    id: "review-invoice", kind: "text", service: "review", tool: "wayBill_keyWordList", needsIds: true,
    label: "审核标识 / 漏审",
    test: q => /审核|漏审|已审核/.test(q) && !/费用|账单/.test(q)
  },
  {
    id: "insurance", kind: "text", service: "insurance", tool: "get_insurance_fee", needsIds: true,
    label: "保险费 / 保价",
    test: q => /保价|保险费/.test(q)
  },
  {
    id: "cost-label", kind: "text", service: "senddata", tool: "get_cost_label", needsIds: true,
    label: "成本标签 / 财务流水",
    test: q => /成本|财务流水|配载转快递/.test(q)
  },
  {
    id: "cargo-box", kind: "text", service: "cargobox", tool: "check_cargo_box", needsIds: true,
    label: "装箱明细 / 箱号",
    test: q => /箱号|少报|装箱|几个箱/.test(q) && !/删|不要其中/.test(q)
  },
  {
    id: "remote", kind: "text", service: "cargobox", tool: "check_labels_remote", needsIds: true,
    label: "偏远 / 私人地址",
    test: q => /偏远|私人地址|商业地址/.test(q)
  },

  // ── 写入类：先要允许 ──────────────────────────────────────────────────
  {
    id: "label-add", kind: "write", service: "label", tool: "add_label", needsIds: true,
    label: "加「单独报关」标识",
    test: q => /报关标识|单独报关/.test(q) && /加|打|补|标上/.test(q) && !/去|移除|删/.test(q)
  },
  {
    id: "label-remove", kind: "write", service: "label", tool: "remove_label", needsIds: true,
    label: "去「单独报关」标识",
    test: q => /报关标识|单独报关/.test(q) && /去|移除|删|取消/.test(q)
  },
  {
    id: "cancel-waybill", kind: "write", service: "cancelreturn", tool: "cancellation_waybills", needsIds: true,
    label: "取消运单",
    test: q => /取消|不发了|作废/.test(q) && /单号|票|运单|TS/.test(q)
  },
  {
    id: "domestic-return", kind: "write", service: "cancelreturn", tool: "domestic_returned", needsIds: true,
    label: "发起国内退件",
    test: q => /退回|退件/.test(q) && /国内|仓后|要求退/.test(q)
  }
];

// 测试直测通道：「测接口：get_template {"template_type":"同行版"}」
// 只给测试用（客服不会这么说）：把工具名和参数原样打到上游，回文本结果。
function probePlan(q) {
  const matched = /^测接口[:：]\s*([a-zA-Z_]+)\s*(\{[\s\S]*\})?\s*$/.exec(q);
  if (!matched) return null;
  const tool = matched[1];
  let args = {};
  if (matched[2]) { try { args = JSON.parse(matched[2]); } catch { return null; } }
  const service = String(args.__service || "").trim();
  delete args.__service;
  if (!service || !TMS_SERVICES[service]) return null;
  const write = ["add_label", "remove_label", "add_internal_note", "change_basic_information", "change_goods_image",
    "change_declare_information", "cancellation_waybills", "reorder_waybills", "domestic_returned",
    "domestic_returned_terminate", "delete_pack_box"].includes(tool);
  return { id: "probe", kind: write ? "write" : "text", probe: true, service, serviceName: TMS_SERVICES[service].name, tool, label: `直测 ${service}/${tool}`, args, ids: { waybills: [], fba: [], internal: [] } };
}

// 问句 → 计划；匹配不上返回 null（交回知识检索）
export function routeQuestion(question) {
  // 测试时会给问句加「8800 下单模板/指引｜」这种前缀（好让会话名带接口名），匹配前先剥掉
  const q = String(question || "").replace(/^\s*\d{4}\s*[^｜|:：]{0,24}[｜|]\s*/, "").trim();
  if (!q) return null;
  const probe = probePlan(q);
  if (probe) return probe;
  const ids = pickIds(q);
  const hasId = ids.waybills.length + ids.fba.length + ids.internal.length > 0;
  for (const rule of RULES) {
    if (!rule.test(q)) continue;
    // 需要单号的工具：没给单号就不要硬查，交回知识检索去问客服要
    if (rule.needsIds && !hasId) continue;
    const args = typeof rule.args === "function" ? { ...rule.args(q) } : { ...(rule.args || {}) };
    if (rule.needsIds) {
      // 单号参数名每个服务不一样，传错上游会当未知参数直接拒（pydantic unexpected_keyword）：
      //   8801 customs        → wayBillNoList / customerNoList
      //   8802 wayBillNo      → wayBillNoList
      //   8802 写标识         → keyWordList
      //   8809 报关回传       → wayBillNo / internalCustomsNo
      //   其余（轨迹/审核/保价/面单/发数据/费用/箱/取消/改单）→ keyWordList
      if (rule.service === "customs") {
        args.wayBillNoList = ids.waybills.join(",");
        args.customerNoList = ids.fba.join(",");
        args.pageNum = 1;
        args.pageSize = 10;
        if (!args.wayBillNoList && !args.customerNoList) continue;
      } else if (rule.service === "customsreturn") {
        args.wayBillNo = ids.waybills.join(",");
        args.internalCustomsNo = ids.internal.join(",");
        if (!args.wayBillNo && !args.internalCustomsNo) continue;
      } else if (rule.tool === "wayBillNo") {
        args.wayBillNoList = ids.waybills.join(",");
        if (!args.wayBillNoList) continue;
      } else if (rule.tool === "ladingBillNo_pickingTime") {
        args.ladingBillNoList = "";
        if (!ids.waybills.length) continue;
      } else {
        args.keyWordList = keywordList(ids);
        if (!args.keyWordList) continue;
      }
    }
    return {
      id: rule.id,
      kind: rule.kind,
      service: rule.service,
      serviceName: TMS_SERVICES[rule.service]?.name || rule.service,
      tool: rule.tool,
      label: rule.label,
      args,
      ids
    };
  }
  return null;
}
