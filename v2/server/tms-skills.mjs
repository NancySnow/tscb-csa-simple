import { routeStep } from './agent-audit.mjs';
// 方案 C：能力卡（skill card）——意图匹配 + 槽位抽取 → 确定性执行 → 模板化回答。
//
// 和 tms-agent.mjs（模型自由决策）的分工：
//   · 匹配意图：由卡片自己的「触发描述 + 强信号词」决定，模型不参与；
//   · 抽槽位：先用规则抽（单号/日期/地址码），抽不到的才让模型补；
//   · 执行：交给 tms-run.runPlan，参数只来自卡片登记的键，绝不瞎编；
//   · 说话：用卡片的三态模板（成功/空/失败），模型最多润色，不改事实。
//
// 设计原则（2026-11-23）：
//   1. 没命中卡片 → 明说「这句没对上具体查询」，不许用知识兜底；
//   2. 槽位缺失 → 先用会话槽位（这票/上一单）补，补不到才问一句；
//   3. 接口报错 → 原样报上游原话，不许替上游圆场。

import { readFileSync } from "node:fs";
import { zhField, zhBool } from "./tms-fields-zh.mjs";
import { TOOL_CATALOG } from "./tms-catalog.mjs";

// 自动生成的口语说法（scripts/gen-card-triggers.mjs 产出）：命中算强信号，权重比手写略低
const bigrams = value => {
  const text = String(value || "").replace(/[\s，。？！、,.?!：:；;"'（）()【】\[\]]/g, "");
  const out = new Set();
  for (let i = 0; i < text.length - 1; i++) out.add(text.slice(i, i + 2));
  return out;
};
// 模糊命中：和生成说法的二元组重合度，用来接「没见过但意思一样」的说法
function fuzzyScore(question, phrases) {
  const qb = bigrams(question);
  if (!qb.size) return 0;
  let best = 0;
  for (const p of phrases) {
    if (!p || p.length < 4) continue;
    const pb = bigrams(p);
    if (!pb.size) continue;
    let inter = 0;
    for (const g of pb) if (qb.has(g)) inter += 1;
    const score = inter / pb.size;
    if (score > best) best = score;
  }
  return best;
}

const AUTO_PHRASES = (() => {
  try { return JSON.parse(readFileSync(new URL("./tms-card-triggers.json", import.meta.url), "utf8")); }
  catch { return {}; }
})();
import { runPlan } from "./tms-run.mjs";
import { callTool } from "./tms-services.mjs";

// ── 一、卡片的手写部分：只有「容易理解错的工具」需要写清楚 ──────────────
// describe 会参与语义匹配；example 是这套环境里实测能出数据的样本（回归用）。
const OVERRIDES = {
  // 发数据四张导出表（2026-11-25 按需求表「合并，增加导出四个表格信息」补齐）：
  // 以前只有 get_transfer_number 有说法，另外三张全靠 42 分的弱命中，问「运单转单号」会导成「货箱转单号」。
  "senddata/get_wayBill_packBox": {
    describe: "导出运单装箱明细（Excel，一行一箱，含箱号/尺寸/重量；客服嘴里的「运单货箱信息」「出货明细表」也是它）",
    triggers: [/装箱信息/, /货箱明细/, /出货明细/, /箱明细/, /(导出|下载|给我|要).{0,6}(装箱|货箱|箱子|箱|明细表)/, /(货箱|装箱|明细).{0,4}(导出|表格|下载|表)/],
    slots: ["ids"],
    ok: names => `运单装箱信息已导出：${names}。`,
    empty: () => "这几票没有可导的货箱记录。",
    sample: { keyWordList: "TS26070227524" }
  },
  "senddata/get_wayBill_transfer_number": {
    describe: "导出运单转单号信息（Excel，一行一票）、运单对应的转单号表",
    triggers: [/运单转单号/, /运单.{0,4}转单/, /转单号.{0,4}运单/],
    slots: ["ids"],
    ok: names => `运单转单号信息已导出：${names}。`,
    empty: () => "这几票没有运单转单号可导。",
    sample: { keyWordList: "TS26070227524" }
  },
  // 按接口文档：get_wayBill_service_side = 导出「运单数据」（整票数据表），不是只导服务方那一列。
  "senddata/get_wayBill_service_side": {
    describe: "导出运单数据（Excel，整票数据表；客服说的「运单数据」「运单明细导出」就是它）",
    triggers: [/运单数据/, /导出.{0,6}运单(数据|明细)/, /运单.{0,4}数据导出/, /服务方/, /服务商/, /派送方/, /承运商信息/],
    slots: ["ids"],
    ok: names => `运单数据已导出：${names}。`,
    empty: () => "这几票没有运单数据可导。",
    sample: { keyWordList: "TS26070227524" }
  },
  "templates/get_template": {
    describe: "要下单模板、模板发我一份、B2B导入模板、模板下载，按地址类型给对应的 Excel",
    triggers: [/模板/, /导入模板/, /导入表/, /导入的?excel/i, /B2B/i, /填单表/, /表格/, /excel/i],
    slots: ["template_type"],
    ok: names => `下单模板已给：${names}。客户填完发回来就能下单。`,
    empty: () => "模板文件这次没取到，我这边回头补一下。",
    sample: { template_type: "私人地址版" }
  },
  "templates/get_template_list": {
    describe: "有哪些模板、模板有几种、模板类型清单、海外仓/同行/FBA 分别用哪个",
    triggers: [/模板.*(几种|哪些|哪个|清单|类型)/],
    slots: [],
    ok: text => `模板清单：${text}`,
    sample: {}
  },
  "templates/get_order_guide": {
    describe: "下单指引、下单流程指引、系统怎么下单、操作指引 PDF",
    triggers: [/下单指引/, /指引怎么走/, /操作指引/, /下单流程/, /流程说明/, /说明书/, /填哪些/, /怎么填/, /有文档/],
    slots: [],
    ok: names => `下单指引已给：${names}。`,
    sample: {}
  },
  "customs/get_customs_documents": {
    describe: "报关资料包、报关要准备什么资料、报关流程文本、压缩包",
    triggers: [/报关.*(准备什么资料|资料.*(清单|压缩包|都有啥|有啥|哪些))/, /资料包/, /报关.*流程/, /流程.*怎么走/, /报关资料.*(发我|给我|打包)/, /报关.*资料/, /报关.*材料/],
    slots: [],
    ok: names => `报关资料已给：${names}。解压后的填写口径以关务要求为准。`,
    sample: {}
  },
  "customs/get_customs_information": {
    describe: "这票报关到哪一步、报关状态、报关进度、报关件信息、内部报关单号",
    triggers: [/报关.*(到哪|状态|进度|步骤|处理|完成|弄完|弄好|搞定|办完|走完|怎么样了|卡住|卡了|停住|回音|动静|消息|进展)/, /报关件/, /清关.*(动静|进度|状态|到哪|怎么样|回音|消息)/, /清关那边/],
    slots: ["ids"],
    ok: text => `报关进度：${text}`,
    empty: () => "TMS 里没有这票的报关件记录（可能还没建报关单）。",
    sample: { wayBillNoList: "TS26110485308" }
  },
  "label/wayBillNo": {
    describe: "这票有没有单独报关标识、报关标识是什么、报关标识查询",
    triggers: [/报关标识/, /单独报关/],
    slots: ["ids"],
    ok: text => `报关标识：${text}`,
    empty: () => "这票没有报关标识。",
    sample: { wayBillNoList: "TS26110581332" }
  },
  "label/ladingBillNo_pickingTime": {
    describe: "按提单号查报关件、这张提单下有哪些票、提单号批次报关标识",
    triggers: [/提单号/, /提单(?!附件)/],
    slots: ["ladingBillNo"],
    ok: text => text,
    empty: () => "这张提单号下没有报关件记录。",
    sample: { ladingBillNoList: "ZIMUSHH32378766" }
  },
  "review/wayBill_keyWordList": {
    describe: "这票审核标识、审核了没有、发票审核状态",
    triggers: [/审核/, /审过/, /审了/, /审没/],
    slots: ["ids"],
    ok: text => `审核情况：${text}`,
    empty: () => "这几票没有审核记录。",
    sample: { keyWordList: "TS26110485308" }
  },
  "review/wayBill_orderCreateTime": {
    describe: "按下单时间查运单审核、这段时间哪些单没审核、某几天漏审核",
    triggers: [/漏审核/, /下单.*(哪些单|时间|区间)/, /哪几天/, /审核.*(统计|汇总|状态统计)/, /没审|未审/, /哪些单.*(没|未)/],
    slots: ["dateRange"],
    ok: text => text,
    empty: () => "这段时间没有下单的运单。",
    sample: { orderCreateStartTime: "2026-11-05", orderCreateEndTime: "2026-11-06" }
  },
  "tracking/get_wayBillRoute": {
    describe: "运单现在到哪了、物流轨迹、最新节点、什么时候能提取、派送了没有",
    triggers: [/到哪了/, /轨迹/, /物流状态/, /能提取/, /什么时候到/, /多久到/, /签收(了|没有|没|情况)/, /收货(了|没有|没)/, /派送了/, /在路上/, /在途/, /在哪/, /到哪一步/, /走到哪/],
    slots: ["ids"],
    ok: text => text,
    empty: () => "这票没有轨迹记录。",
    sample: { keyWordList: "TS26110485308" }
  },
  "tracking/get_POD": {
    describe: "POD、签收证明、签收图片、收货凭证",
    triggers: [/POD/i, /签收证明/, /收货凭证/, /签收图/, /签收单/, /签收照片/, /签收凭证/],
    slots: ["ids"],
    kind: "file",
    ok: names => `POD 签收证明已给：${names}。`,
    empty: () => "这票系统里没有 POD 图片（承运商没回传），不是没签收。",
    sample: { keyWordList: "TS26101086197" }
  },
  "insurance/get_insurance_fee": {
    describe: "保价费、保险费、这票买保价了吗、保价收了多少",
    triggers: [/保价/, /保险费/],
    slots: ["ids"],
    ok: text => `保险费：${text}`,
    empty: () => "这票没有保险费记录（没买保价）。",
    sample: { keyWordList: "TS26070184854" }
  },
  "courier/get_LabelZip": {
    describe: "快递面单、快递单标签、面单文件、快递单 zip、打标签",
    triggers: [/快递面单/, /快递单/, /面单/, /标签/, /\blabel\b/i],
    slots: ["ids"],
    kind: "file",
    ok: names => `快递单标签已给：${names}。`,
    empty: () => "这票没有快递单（没走快递派），要系统标签的话我另发。",
    sample: { keyWordList: "TS26100313102" }
  },
  "courier/get_printBillTab": {
    describe: "系统标签、打印标签、箱贴",
    triggers: [/系统标签/, /打印标签/, /箱贴/],
    slots: ["ids"],
    kind: "file",
    ok: names => `系统标签已给：${names}。`,
    sample: { keyWordList: "TS26110485308" }
  },
  "senddata/get_cost_label": {
    describe: "成本标签、财务流水、成本打标了没有",
    triggers: [/成本标签/, /财务流水/, /财务标记/, /财务.*(打了|标了|标记)/, /打标/],
    slots: ["ids"],
    ok: text => text,
    empty: () => "未查到成本标签记录，无法确认财务流水状态。",
    sample: { keyWordList: "TS26110485308" }
  },
  "senddata/get_transfer_number": {
    describe: "导出货箱转单号信息（Excel，一行一箱）、箱号对应单号表",
    triggers: [/转单号/, /单号表/, /货箱.*单号/, /号码表/, /对单号/, /单号那张表/],
    slots: ["ids"],
    kind: "file",
    ok: names => `货箱转单号已导出：${names}。`,
    sample: { keyWordList: "TS26110485308" }
  },
  "basicfee/check_labeling_fee": {
    describe: "贴标费、贴标收费明细、贴标收了多少钱、操作费",
    triggers: [/贴标费/, /贴标/],
    slots: ["ids"],
    ok: text => `贴标费：${text}`,
    empty: () => "这票没有贴标费记录。",
    sample: { keyWordList: "TS26102022845" }
  },
  "customsreturn/check_customs_declaration": {
    describe: "报关回传、底单回传了没有、报关件是否已回传",
    triggers: [/回传/],
    slots: ["ids"],
    ok: text => `报关回传：${text}`,
    empty: () => "这票没有报关回传记录。",
    sample: { wayBillNo: "TS26110485308" }
  },
  "customsreturn/download_attachment": {
    describe: "报关底单、提单附件、报关附件下载",
    triggers: [/底单/, /报关附件/, /提单附件/, /附件下载/],
    slots: ["ids"],
    kind: "file",
    ok: names => `报关附件已给：${names}。`,
    empty: () => "这票没有可下载的报关附件。",
    sample: { wayBillNo: "TS26110485308" }
  },
  "cancelreturn/check_waybills": {
    describe: "这票现在什么状态、运单状态、取消了吗、取消成功没有、作废了没有（查可取消/已取消视图）",
    triggers: [/取消了吗/, /被取消/, /取消成功/, /作废了/, /取消没取消/, /取没取消/, /取消了没/, /取消了没有/, /是不是.*废/, /已经废/, /废了没/, /取消掉/, /取消没有/, /取消没$/, /作废没$/, /废了没/, /现在.*状态/, /运单.*状态/, /是什么状态/],
    slots: ["ids"],
    ok: text => `取消情况：${text}`,
    // 这个接口是「可取消／已取消」视图：已签收、在途的运单查不到是正常的，
    // 不能一句「没查到运单」让客服以为单号错了。
    empty: () => "这个条件下没有可取消/已取消的运单记录。已签收或在途的运单通常不会出现在这里；要我确认这票现在什么状态，可以改查轨迹或基础信息。",
    sample: { keyWordList: "FBA199C9KTSA" }
  },
  "cancelreturn/check_domestic_returned": {
    describe: "国内退件记录、退件进度、退回到哪了",
    triggers: [/退件记录/, /退件进度/, /退回.*(到哪|进度)/, /国内退件/, /查.*退件/],
    slots: ["customerOrIds"],
    ok: text => `国内退件：${text}`,
    // 2026-12-10：原来只说一句「没有查到国内退件记录」，客服看不出这到底是「没发起过」还是「单号不对」，
    // 实测用真实存在的退件记录能查到 9 个字段，空白只代表「这个条件下没有记录」，不等于这票不存在。
    empty: () => [
      "这个条件下没有国内退件记录（我已经查过 TMS，不是没查）。",
      "空结果有三种可能：① 这票还没发起过国内退件；② 单号不是这票的退件关联单号（要用发起退件时的运单号/问题件号/客户单号）；③ 这票不在你当前登录的 TMS 账号权限内。",
      "要确认这票本身，我可以再查它的运单信息；也可以把客户名称发我，我按客户名把退件记录列出来。"
    ].join(""),
    sample: { consumerName: "英奇科技" }
  },
  "cargobox/check_cargo_box": {
    describe: "这票有几个箱、总共几箱、多少箱、箱号是哪些、货箱明细、装箱信息",
    triggers: [/几个箱/, /总共几箱/, /多少箱/, /几箱/, /箱数/, /箱号/, /货箱/, /装箱/],
    slots: ["ids"],
    ok: text => `货箱：${text}`,
    empty: () => "这票没有货箱记录。",
    sample: { keyWordList: "TS26110485308" }
  },
  "basicdeclare/check_addr_lib": {
    describe: "这个地址是不是偏远、地址库、邮编偏远判断、FBA 仓库地址",
    triggers: [/偏远/, /地址库/],
    slots: ["addr"],
    ok: text => `地址库：${text}`,
    empty: () => "地址库里没有这个地址。",
    sample: { addrCode: "PSP3", postCode: "92240" }
  },
  "basicdeclare/check_basic_information": {
    describe: "基础信息、收件人、地址、电话、这票的收货信息",
    triggers: [/基础信息/, /收件人/, /收货信息/],
    slots: ["ids"],
    ok: text => `基础信息：${text}`,
    empty: () => "这票没有基础信息。",
    sample: { keyWordList: "TS26110485308" }
  },
  "basicdeclare/check_declare_information": {
    describe: "申报信息、申报品名、申报价、申报数量",
    triggers: [/申报信息/, /申报明细/, /申报.*(品名|价|数量|什么|哪些|了)/, /报关.*怎么报/, /怎么报的/],
    slots: ["ids"],
    ok: text => `申报信息：${text}`,
    empty: () => "这票没有申报信息。",
    sample: { keyWordList: "TS26110485308" }
  }
};

// ── 二、写操作卡片：一律需要允许 ──────────────────────────────────────
const WRITE_CARDS = {
  "label/add_label": { describe: "加单独报关标识、打单独报关", triggers: [/加.*单独报关/, /打.*单独报关/] },
  "label/remove_label": { describe: "去掉单独报关标识、移除单独报关", triggers: [/去掉.*单独报关/, /移除.*单独报关/, /单独报关.*(去掉|移除|取消)/] },
  "senddata/add_label": { describe: "加配载转快递派标识", triggers: [/配载转快递派/] },
  "senddata/remove_label": { describe: "去掉配载转快递派标识", triggers: [/去掉.*快递派/] },
  "cargobox/add_label": { describe: "加私人地址标识", triggers: [/加.*私人地址标识/] },
  "cargobox/remove_label": { describe: "去掉私人地址标识", triggers: [/去掉.*私人地址标识/] },
  "cargobox/delete_pack_box": { describe: "删箱、少报箱、删除货箱、删掉一个箱子", triggers: [/删箱/, /少报/, /删(除|掉).*箱/, /去掉.*箱/, /箱.*删/] },
  "basicfee/remove_label": { describe: "去掉超品名标识", triggers: [/超品名/] },
  "basicfee/add_internal_note": { describe: "加内部备注、改备注", triggers: [/内部备注/, /备注/] },
  "cancelreturn/cancellation_waybills": { describe: "取消运单、作废运单", triggers: [/取消吧/, /那就取消/, /帮我取消/, /作废/] },
  "cancelreturn/reorder_waybills": { describe: "重新下单", triggers: [/重新下单/, /重下单/] },
  "cancelreturn/domestic_returned": { describe: "发起国内退件、办退件", triggers: [/退件/, /退回/] },
  "cancelreturn/domestic_returned_terminate": { describe: "终止国内退件", triggers: [/终止.*退件/] },
  "basicdeclare/change_basic_information": { describe: "改收件人电话、改地址、改基础信息", triggers: [/改.*(电话|地址|收件人)/] },
  "basicdeclare/change_declare_information": { describe: "改申报信息", triggers: [/改.*申报/] },
  "basicdeclare/change_goods_image": { describe: "传货物图片", triggers: [/货物图片/, /传图/] }
};

// ── 三、从目录自动生成剩余卡片（参数按 catalog 登记键） ────────────────
function autoCard(entry) {
  const id = `${entry.s}/${entry.t}`;
  const keys = Object.keys(entry.a || {});
  const write = WRITE_CARDS[id];
  return {
    id,
    service: entry.s,
    tool: entry.t,
    kind: entry.k === "write" ? "write" : entry.k === "file" ? "file" : "text",
    describe: write?.describe || entry.d,
    triggers: write?.triggers || [],
    slots: keys.includes("keyWordList") ? ["ids"]
      : keys.includes("wayBillNoList") ? ["ids"]
        : keys.includes("wayBillNo") ? ["ids"]
          : keys.includes("wayBillList") ? ["ids"]
            : keys.includes("template_type") ? ["template_type"]
              : keys.includes("orderCreateStartTime") ? ["dateRange"]
                : keys.includes("addrCode") ? ["addr"]
                  : keys.includes("ladingBillNoList") ? ["ladingBillNo"]
                    : keys.length ? ["free"] : [],
    ok: entry.k === "file" ? names => `文件已给：${names}。`
      : entry.k === "list" ? text => text
        : text => text,
    empty: () => "接口这次没返回对应记录。",
    sample: entry.a || {}
  };
}

export const CARDS = TOOL_CATALOG.map(entry => {
  const id = `${entry.s}/${entry.t}`;
  const custom = OVERRIDES[id];
  return { ...autoCard(entry), ...(custom || {}), id, service: entry.s, tool: entry.t };
});

// ── 四、槽位抽取（规则优先，抽不到留空让上层问） ─────────────────────────
const RE_TS = /\bTS\d{8,}\b/gi;
const RE_FBA = /\bFBA[A-Z0-9]{6,}\b/gi;
const RE_INTERNAL = /\b\dP-[A-Z0-9]{4,}\b/gi;
const RE_BL = /\b(?:(?:ZIMU|COSU|MSCU|OOLU|ONEY|HLCU|CMAU|EGLV|WHLU)[A-Z0-9]{5,}|TDH[A-Z0-9]*(?:-\d+)?)\b/gi;
const RE_DATE_ISO = /(\d{4})-(\d{1,2})-(\d{1,2})/g;
const RE_DATE_CN = /(\d{1,2})\s*月\s*(\d{1,2})\s*[号日]?/g;
const RE_ADDRCODE = /\b[A-Z]{3,4}\d\b/;

export function extractIds(question) {
  const text = String(question || "");
  const raw = [...(text.match(RE_TS) || []), ...(text.match(RE_FBA) || []), ...(text.match(RE_INTERNAL) || [])];
  // 排除箱号：形如 FBA26LUJD3K9U000002（末尾 U+6 位数字），它不是查询关键字
  return [...new Set(raw.map(s => s.toUpperCase()).filter(id => !/U\d{6}$/.test(id)))];
}

export function extractLadingBill(question) {
  const hit = String(question || "").match(RE_BL);
  return hit ? hit[0].toUpperCase() : "";
}

// 时间区间：支持 2026-11-05~11-06、11-05 到 11-06、11 月 5 号到 6 号、单日
export function extractDateRange(question) {
  const text = String(question || "");
  const y = 2026;
  const iso = [...text.matchAll(/(\d{4})-(\d{1,2})-(\d{1,2})/g)].map(m => ({ y: +m[1], m: +m[2], d: +m[3] }));
  if (iso.length >= 2) return { start: fmt(iso[0]), end: fmt(iso[1]) };
  // 中文「11 月 5 号到 6 号」／「11 月 5 号到 11 月 6 号」
  const cn = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[号日][^\d]{0,4}(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*[号日]/);
  if (cn) {
    const em = cn[3] ? +cn[3] : +cn[1];
    return { start: fmt({ y, m: +cn[1], d: +cn[2] }), end: fmt({ y, m: em, d: +cn[4] }) };
  }
  // 「11-05 到 11-06」这种只写月日
  const md = [...text.matchAll(/(?:^|[^\d])(\d{1,2})-(\d{1,2})(?![\d])/g)]
    .map(m => ({ y, m: +m[1], d: +m[2] }))
    .filter(x => x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= 31);
  if (md.length >= 2) return { start: fmt(md[0]), end: fmt(md[1]) };
  if (iso.length === 1) return { start: fmt(iso[0]), end: fmt(iso[0]) };
  const cnOne = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[号日]/);
  if (cnOne) return { start: fmt({ y, m: +cnOne[1], d: +cnOne[2] }), end: fmt({ y, m: +cnOne[1], d: +cnOne[2] }) };
  if (md.length === 1) return { start: fmt(md[0]), end: fmt(md[0]) };
  return null;
}

const fmt = ({ y, m, d }) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// 地址库查询：addrCode 和 postCode 只需给一个就能查（实测 postCode 单独也能命中）
export function extractAddr(question) {
  const text = String(question || "");
  const code = (text.match(RE_ADDRCODE) || [""])[0].toUpperCase();
  const post = (text.match(/\b\d{5}\b/) || [""])[0];
  if (code) return { addrCode: code, postCode: post };
  if (post) return { addrCode: "", postCode: post };
  return null;
}

const TYPE_WORDS = [
  [/海外仓|非\s*FBA|通用/, "海外仓版"],
  [/沃尔玛/, "沃尔玛地址版"],
  [/同行/, "同行版"],
  [/FBA|亚马逊/i, "FBA地址版"],
  [/私人地址|私人/, "私人地址版"]
];

export function extractTemplateType(question) {
  for (const [re, type] of TYPE_WORDS) if (re.test(String(question || ""))) return type;
  return "私人地址版";   // 没指名就发通用版（知识口径：私人地址/海外仓/非FBA 同一份）
}

// 会话槽位：承接「这票」「上一单」
export function newSession() {
  return { lastIds: [], lastCustomer: "", lastLadingBill: "", lastDateRange: null, lastTemplateType: "", pending: null };
}

// 上一句在等客服补槽位时，这一句只回了值（箱号、单号、日期、电话…）也要能接住
function looksLikeSlotValue(text) {
  const raw = String(text || "").trim();
  if (!raw || raw.length > 40) return false;
  return /[A-Za-z0-9]{4,}|\d{4}-\d{1,2}-\d{1,2}|\d{5,}|第\s*\d+\s*箱/.test(raw);
}

// 问句里到底有没有「日期」（2026-12-11 修）：
// 先把单号/箱号/提单号这类标识整段抠掉，再要求剩下的部分是像样的月-日（1–12 月、1–31 日）。
// 起因：「提单号：TDH0525-1 查询报关标识」里的 25-1 被当成 5 月 1 日，
// 于是「按下单时间查运单审核」白拿 300 分，把「查报关标识」挤成了「要你给时间区间」。
export function hasRealDate(text) {
  const cleaned = String(text || "")
    .replace(/\b[A-Za-z]{2,}[A-Za-z0-9]*(?:-\d+)+/g, " ")   // TDH0525-1 / XDD2026666819-01
    .replace(/\bTS\d{6,}\b/gi, " ")
    .replace(/\bFBA[0-9A-Z]{6,}\b/gi, " ")
    .replace(/\b\d{8,}\b/g, " ");                            // 20260310 这种纯数字串，先不当日期
  if (/\d{4}-\d{1,2}-\d{1,2}/.test(cleaned)) return true;
  const monthDays = /(?<!\d)(0?[1-9]|1[0-2])\s*[-月/]\s*(0?[1-9]|[12]\d|3[01])(?!\d)/;
  const dayMonths = /(?<!\d)(0?[1-9]|[12]\d|3[01])\s*[-月/]\s*(0?[1-9]|1[0-2])(?!\d)/;
  return monthDays.test(cleaned) || dayMonths.test(cleaned);
}

export function extractSlots(card, question, session = newSession()) {
  const need = card.slots || [];
  const slots = {};
  const ids = extractIds(question);
  const useIds = ids.length ? ids : session.lastIds;
  for (const key of need) {
    if (key === "ids") {
      if (!useIds.length) return { missing: "单号" };
      slots.ids = useIds;
    } else if (key === "ladingBillNo") {
      const bl = extractLadingBill(question) || session.lastLadingBill;
      if (!bl) return { missing: "提单号" };
      slots.ladingBillNo = bl;
    } else if (key === "dateRange") {
      const range = extractDateRange(question) || session.lastDateRange;
      if (!range) return { missing: "时间区间" };
      slots.dateRange = range;
    } else if (key === "addr") {
      const addr = extractAddr(question);
      if (!addr) return { missing: "地址编码和邮编" };
      slots.addr = addr;
    } else if (key === "template_type") {
      slots.templateType = extractTemplateType(question) || session.lastTemplateType || "私人地址版";
    } else if (key === "customerOrIds") {
      const name = String(question).match(/[\u4e00-\u9fa5]{2,12}(?:科技|物流|供应链有限公司|信息|贸易有限公司)/);
      if (name) slots.customer = name[0];
      else if (useIds.length) slots.ids = useIds;
      else return { missing: "客户名称或单号" };
    } else if (key === "free") {
      slots.free = String(question).slice(0, 200);
    }
  }
  return { slots };
}

// 槽位 → 工具参数（只填卡片登记的键，别的一律不传）
export function argsFromSlots(card, slots) {
  const keys = Object.keys(TOOL_CATALOG.find(e => `${e.s}/${e.t}` === card.id)?.a || {});
  const args = {};
  const ids = (slots.ids || []).map(String);
  const bills = ids.filter(id => /^TS/i.test(id));                       // 运单号
  const custNos = ids.filter(id => /^FBA/i.test(id));                    // 客户单号
  const problemNos = ids.filter(id => /^P\d/i.test(id));                 // 问题件号
  for (const key of keys) {
    if (/^(keyWordList|wayBillNoList|wayBillNo)$/.test(key)) {
      const use = bills.length ? bills : ids;
      if (use.length) args[key] = use.join(",");
    } else if (key === "consumerNo") {
      if (custNos.length) args[key] = custNos.join(",");
    } else if (key === "problemNo") {
      if (problemNos.length) args[key] = problemNos.join(",");
    } else if (key === "consumerName") {
      if (slots.customer) args[key] = slots.customer;
    } else if (key === "template_type") args[key] = slots.templateType || "私人地址版";
    else if(key==="pickingStartTime" && slots.dateRange) args[key]=slots.dateRange.start;
    else if(key==="pickingEndTime" && slots.dateRange) args[key]=slots.dateRange.end;
    else if (key === "orderCreateStartTime") args[key] = slots.dateRange?.start;
    else if (key === "orderCreateEndTime") args[key] = slots.dateRange?.end;
    else if (key === "ladingBillNoList") args[key] = slots.ladingBillNo;
    else if (key === "addrCode") { if (slots.addr?.addrCode) args[key] = slots.addr.addrCode; }
    else if (key === "postCode") args[key] = slots.addr?.postCode;
    // 备注类参数只从问句里取。以前这里兜底成「客户已确认」，等于系统替客服编了一个写操作参数
    // （2026-12-09 事故：允许卡上就这么写着 remarks=客户已确认，客服根本没说过这句话）。
    else if (/^(innerRemark|remarks)$/.test(key)) { const free = String(slots.free || "").trim(); if (free) args[key] = free; }
  }
  // wayBillList 这类结构参数，字段名对不上就不传（宁可失败也不要传错）
  if (args.wayBillList) delete args.wayBillList;
  // 以 List 结尾的单号型参数必须是字符串：实测传成数组，上游报
  // 「wayBillNoList Input should be a valid string」，白跑一次。
  for (const [key, value] of Object.entries(args)) {
    if (!/List$/.test(key) || value === null || value === undefined) continue;
    if (Array.isArray(value)) args[key] = value.filter(Boolean).join(",");
    else if (typeof value === "object") delete args[key];
  }
  return args;
}

// 允许卡上的参数摘要：结构型参数给人能读懂的一句话，别显示 [object Object]
function summarizeArgs(args) {
  const parts = [];
  for (const [key, value] of Object.entries(args || {})) {
    if (value === null || value === undefined || value === "") continue;
    if (Array.isArray(value)) {
      const first = value[0] || {};
      if (key === "wayBillList") {
        const bill = first.wayBillNo || "—";
        const boxes = Array.isArray(first.packBoxVoList) ? first.packBoxVoList : [];
        if (boxes.length) parts.push(`运单 ${bill}：删 ${boxes.map(b => b.packBoxNo || b.id).join("、")}`);
        else parts.push(`运单 ${bill}（整份回传，改其中字段）`);
      } else parts.push(`${key}=${value.length} 项`);
    } else parts.push(`${key}=${value}`);
  }
  return parts.join(" · ");
}

// 「客服说的是哪个箱子」——箱号格式各客户不同（FBA…U000001 / XDD2026666819-01 …），
// 所以不靠固定正则，拿问句里出现的字面去和这票真实的箱号列表对：
// ① 问句里出现完整箱号 → 就是它（可以一次说好几个）；
// ② 「02 号箱 / 第 2 箱 / -03」这种指代 → 按序号或尾号对；
// ③ 箱号被打错一两位 → 按数字主干前缀兜一层。
// 都不中就不猜，交给客服在表里自己勾（宁可不预勾，也不要勾错一箱）。
export function pickBoxesFromQuestion(question, boxes) {
  const list = (Array.isArray(boxes) ? boxes : []).filter(box => box && (box.packBoxNo || box.id));
  if (!list.length) return [];
  const norm = v => String(v || "").toUpperCase().replace(/[\s　]/g, "");
  const qNorm = norm(question);
  const literal = list.filter(box => {
    const no = norm(box.packBoxNo);
    return no && qNorm.includes(no);
  });
  if (literal.length) return literal;
  const refs = [];
  for (const match of qNorm.matchAll(/(?:第(\d{1,3})个?(?:货)?箱|(\d{1,3})号(?:货)?箱)/g)) {
    refs.push(match[1] || match[2]);
  }
  for (const match of qNorm.matchAll(/-(\d{1,3})(?!\d)/g)) refs.push(match[1]);
  const picked = [];
  for (const ref of [...new Set(refs.filter(Boolean))]) {
    const wanted = String(Number(ref));
    const hit = list.filter(box => {
      const no = norm(box.packBoxNo);
      return no.endsWith(`-${ref}`) || no.endsWith(`-${wanted.padStart(2, "0")}`) || String(box.number) === wanted;
    });
    for (const box of hit) if (!picked.includes(box)) picked.push(box);
  }
  if (picked.length) return picked;
  const qDigits = qNorm.match(/([A-Z]{2,})(\d{6,})/);
  if (!qDigits) return [];
  const stem = qDigits[2].slice(0, 8);
  return list.filter(box => norm(box.packBoxNo).includes(stem));
}

// 只要一个箱时（给写参数兜底）取第一个
export function pickBoxFromQuestion(question, boxes) {
  return pickBoxesFromQuestion(question, boxes)[0] || null;
}

// 结构复杂的写操作要先把「现值」取回来拼参数（文档要求整份传回），
// 缺关键信息（新电话 / 要删哪一箱）就先问，别弹一个注定失败的「允许」。
export async function prepareWriteArgs(card, question, slots, user) {
  const ids = slots.ids || [];
  const bill = ids.find(id => /^TS/i.test(id)) || ids[0] || "";
  if (card.tool==="add_internal_note") {
    const note=String(question).match(/(?:内部备注|备注)(?:为|内容为|是|[:：])\s*(.+)/)?.[1]?.trim();
    if(!note)return {missing:"请在原指令后填写「备注：具体内容」，再核对运单。"};
    return {args:{keyWordList:ids.join(","),innerRemark:note}};
  }
  if(card.tool==="change_goods_image") return {missing:"请提供货物图片。此处不能直接上传至 OSS，尚未执行。"};
  if(card.tool==="change_declare_information") return {missing:"请先核对箱号、申报品名和新数量。整份申报信息未核实，不能提交。"};
  if (card.tool === "change_basic_information") {
    if(/地址/.test(question))return {missing:"请提供新地址并核对完整收件信息，暂不提交地址变更。"};
    const cleaned = String(question)
      .replace(/\b(?:TS|FBA)[A-Z0-9]{6,}\b/gi, " ")
      .replace(/[A-Z0-9]{6,}U\d{6}/gi, " ");
    const phone = (cleaned.match(/1[3-9]\d{9}|\+?\d{7,15}/) || [""])[0];
    if (!phone) return { missing: "要改成的电话是多少？把号码发我，我直接改。" };
    const rows = await callTool("basicdeclare", "check_basic_information", { keyWordList: bill }, user, 30000);
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) return { missing: `TMS 里查不到 ${bill} 的基础信息，先确认单号。` };
    const copy = JSON.parse(JSON.stringify(row));
    if (Array.isArray(copy.basicInformation) && copy.basicInformation.length) copy.basicInformation[0].phone = phone;
    else return { missing: `${bill} 没有可改的基础信息明细。` };
    return { args: { wayBillList: [copy] } };
  }
  // 删货箱的常规入口不在这里：runCard 会先把货箱表摆给客服勾选（见 runCargoBoxRemoval），
  // 提交只认表上的按钮，所以不替客服预先拼 wayBillList。这里只在「已经明确允许执行」的
  // 极端路径上兜个底：把命中的箱整份原样传回去。
  if (card.tool === "delete_pack_box") {
    const rows = await callTool("cargobox", "check_cargo_box", { keyWordList: bill }, user, 30000);
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) return { missing: `TMS 里查不到 ${bill} 的货箱信息，先确认单号。` };
    const boxes = Array.isArray(row.packBoxVoList) ? row.packBoxVoList : [];
    const target = pickBoxFromQuestion(question, boxes);
    if (!target) {
      const list = boxes.map(b => b.packBoxNo).filter(Boolean);
      return { missing: `要删哪个箱号？这票现有 ${boxes.length} 箱${list.length ? `：${list.slice(0, 6).join("、")}${list.length > 6 ? "…" : ""}` : ""}。把箱号发我。` };
    }
    return { args: { wayBillList: [{ wayBillNo: row.wayBillNo, boxQuantity: row.boxQuantity,
      packBoxVoList: boxes.filter(box => String(box.id) === String(target.id)) }] } };
  }
  return null;
}

// 写操作执行完的排版：先说做了什么，再给这票的关键状态（不铺字段、不出现数组下标）
export function formatWriteResult(card, data, ids) {
  const rows = Array.isArray(data) ? data : (data ? [data] : []);
  const action = card.describe.split("、")[0];
  const head = `已完成：${action}${ids?.length ? `（${ids.join("、")}）` : ""}`;
  const lines = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const parts = [];
    const bill = row.wayBillNo || row.wayNo || "";
    if (bill) parts.push(`运单 ${bill}`);
    if (row.wayStatusName) parts.push(`${zhField("wayStatusName")} ${row.wayStatusName}`);
    if (row.consumerName || row.consumerShowName) parts.push(`客户 ${row.consumerName || row.consumerShowName}`);
    // 退件三兄弟（文档 §3.2/§3.5/§3.6）返回的字段以前一个都没回显，客服看不到成败和备注
    if (row.problemNo) parts.push(`问题件号 ${row.problemNo}`);
    if (row.consumerNo) parts.push(`客户单号 ${row.consumerNo}`);
    if (row.serviceTypeName) parts.push(`服务 ${row.serviceTypeName}`);
    if (row.domesticReturnStatus) parts.push(`退件状态 ${row.domesticReturnStatus}`);
    if (row.lastPointRemark) parts.push(`最新节点备注 ${row.lastPointRemark}`);
    if (row.remarks) parts.push(`备注 ${row.remarks}`);
    if (row.deptName) parts.push(`部门 ${row.deptName}`);
    // 逐条成败：文档明确写了 code=1 只代表调用成功，要看 isXxxSuccess；这里对任何写接口都通用
    for (const [key, value] of Object.entries(row)) {
      const matched = key.match(/^is([A-Z]\w+)Success$/);
      if (!matched) continue;
      const label = matched[1].toLowerCase().includes("terminate") ? "终止结果"
        : matched[1].toLowerCase().includes("create") ? "发起结果"
          : matched[1].toLowerCase().includes("cancel") ? "取消结果"
            : matched[1].toLowerCase().includes("reorder") ? "重新下单结果"
              : "结果";
      parts.push(`${label} ${value === true ? "成功" : value === false ? "失败" : String(value)}`);
    }
    for (const [key, value] of Object.entries(row)) {
      const matched = key.match(/^(\w+)FailReason$/);
      if (matched && value) parts.push(`失败原因 ${value}`);
    }
    const ext = Array.isArray(row.extOrderNoList) ? row.extOrderNoList.filter(Boolean) : [];
    if (ext.length) parts.push(`客户单号 ${ext.join("、")}`);
    if (row.orderCreateTime) parts.push(`下单时间 ${row.orderCreateTime}`);
    // 标识类接口（加/去标识、查标识）都会带这几个字段，缺一个客服就看不到关键结论
    if (Array.isArray(row.wayBillIdentityClassList)) {
      parts.push(`${zhField("wayBillIdentityClassList")} ${row.wayBillIdentityClassList.length ? row.wayBillIdentityClassList.join("、") : "无"}`);
    }
    if (row.isRemote !== undefined && row.isRemote !== null) parts.push(`${zhField("isRemote")} ${zhBool(row.isRemote)}`);
    if (row.financialTransactionStatus !== undefined && row.financialTransactionStatus !== null) {
      parts.push(`${zhField("financialTransactionStatus")} ${zhBool(row.financialTransactionStatus)}`);
    }
    if (row.add_success === true) parts.push("结果 加标识成功");
    if (row.remove_success === true) parts.push("结果 去标识成功");
    if (row.deletePackBoxVoList?.length) parts.push(`已删货箱 ${row.deletePackBoxVoList.map(b => b.packBoxNo || b.id).join("、")}`);
    if (parts.length) lines.push(`· ${parts.join("｜")}`);
  }
  return lines.length ? [head, ...lines].join("\n") : head;
}

// ── 五、语义匹配（BM25 轻量版 + 强信号词加权） ─────────────────────────
function tokens(text) {
  const raw = String(text || "").toLowerCase();
  const words = raw.match(/[a-z]+|\d+|[\u4e00-\u9fa5]{1,2}/g) || [];
  return words;
}

// 动作词加权：问句里的「去掉/加/改」决定是查还是改，别让「查标识」盖过「去掉标识」
const ASK_REMOVE = /去掉|移除|删除|帮我删|删掉/;
const ASK_ADD = /加成|加上|加个|打上|打个|帮我加|加一下|标一下|标记一下|打标|打.*标识|加.*(标识|报关)/;
const ASK_CHANGE = /改成|修改|换成|改一下|调整/;
const ASK_STATE = /是不是|有没有|是否|查一下|看一下/;
const $listTool = card => card.kind === "text" && /_list$/.test(card.tool);
const ASK_RETURN = /退回|退件/;
const ASK_CANCEL = /取消|作废/;
const WANT_STATE_Q = /有没有|是不是|是否|了吗|了没|没有|吗|呢|没$|没？|没\?/;
// 写操作必须有「让我做」的语气，否则算问状态
const IMPERATIVE = /帮我|给我|把|麻烦|直接|去|办一下|处理一下|弄一下|操作一下|取消掉|作废|删掉|关掉|加个|加上|标一下/;
const TYPE_HINT = /海外仓|非\s*FBA|通用|FBA|亚马逊|沃尔玛|同行|私人地址/i;
const ASK_LIST = /几种|哪些|哪个|清单|类型|有哪/;

// ── 「查」还是「改」：确定性判定（2026-12-09 加）──────────────────────────────
// 事故复现：客服问「TS26051375039 查退件信息」，系统弹出
//   「这一步会改系统数据：发起国内退件（wayBillNoList=TS26051375039 · remarks=客户已确认）」。
// 三条根因：
//   ① 下面 actionBoost 里 /退件|退回/ 无条件给写卡 domestic_returned 加 90 分；
//   ② 写卡只按「有没有让我做」的语气扣 80 分，抵不过那 90 分，照样赢；
//   ③ argsFromSlots 把 remarks 兜底成「客户已确认」——模型/系统自己编了一个写操作参数。
// 现在改成：句子里没有明确执行动词，就一律按「查询」处理，写卡不参与竞争；
// 抢不到读卡时按同一服务的读接口兜底，绝不把「查」变成「改」。
const EXEC_VERB = /(发起|提交|办退件|退回去|退回客户|帮我退|给我退|终止|取消掉|作废掉|重新下单|重下单|删掉|删除|去掉|移除|加[^，。？]{0,8}(标识|备注|标)|打上[^，。？]{0,6}标|标一下|改成|改为|改一下|修改为|加急|传图|上传)/;
const QUERY_VERB = /(查|查询|看看|看一下|是什么|什么状态|状态|进度|到哪|记录|有没有|是否|多少|几票|打了没|了吗|了没|怎么样|能不能|可不可以|能否|还是|还能|撤回|吗$|吗？|吗\?)/;
const EXEC_IMPERATIVE = /(帮我|给我|替我|麻烦|直接|马上|立刻|现在就|把)/;

/** "query" | "execute"：查询类问题绝不允许走写接口。 */
export function intentOf(question) {
  const raw = String(question || "");
  if (!EXEC_VERB.test(raw)) return "query";
  // 有执行动词但同时是在问（「能不能发起退件」「有没有发起过退件」「退件到哪一步」）→ 仍然只查
  if (QUERY_VERB.test(raw) && !EXEC_IMPERATIVE.test(raw)) return "query";
  return "execute";
}

/** 写卡被拦下时，用同一服务的读卡兜底（查该查的，而不是改）。 */
const READ_FALLBACK = {
  "cancelreturn/domestic_returned": question => (/退件|退回/.test(String(question || "")) ? "cancelreturn/check_domestic_returned" : "cancelreturn/check_waybills"),
  "cancelreturn/domestic_returned_terminate": () => "cancelreturn/check_domestic_returned",
  "cancelreturn/cancellation_waybills": () => "cancelreturn/check_waybills",
  "cancelreturn/reorder_waybills": () => "cancelreturn/check_waybills",
  "label/add_label": () => "label/wayBillNo",
  "label/remove_label": () => "label/wayBillNo",
  "senddata/add_label": () => "senddata/get_cost_label",
  "senddata/remove_label": () => "senddata/get_cost_label",
  "basicfee/remove_label": () => "basicfee/check_labeling_fee",
  "basicfee/add_internal_note": () => "basicfee/check_labeling_fee",
  "cargobox/add_label": () => "cargobox/check_labels_remote",
  "cargobox/remove_label": () => "cargobox/check_labels_remote",
  "cargobox/delete_pack_box": () => "cargobox/check_cargo_box",
  "basicdeclare/change_basic_information": () => "basicdeclare/check_basic_information",
  "basicdeclare/change_declare_information": () => "basicdeclare/check_declare_information",
  "basicdeclare/change_goods_image": () => "basicdeclare/check_basic_information"
};

export function readFallbackFor(card, question) {
  const picker = READ_FALLBACK[`${card?.service}/${card?.tool}`] || READ_FALLBACK[card?.id];
  if (!picker) return null;
  const id = typeof picker === "function" ? picker(question) : picker;
  const target = CARDS.find(entry => entry.id === id);
  return target && target.kind !== "write" ? target : null;
}

function actionBoost(card, question) {
  let boost = 0;
  const id = card.id;
  const queried = intentOf(question) === "query";
  // 出口闸的第一道：查询意图下写卡直接淘汰（不给它参与竞争的机会）
  if (card.kind === "write" && queried) return -9999;
  const readOnly = /^(check_|get_)/.test(card.tool) || card.tool === "wayBillNo";
  // 执行意图下的「动作对位」：同一服务里 add_/remove_/change_ 这类写卡优先，纯读卡让位。
  // 不加这一段的话「给这票加单独报关标识」会落到 label/wayBillNo（只读查询）——
  // 客服以为标识加上了，其实只是查了一下（2026-12-09 同批复测里就是这样）。
  if (!queried) {
    const wantsAdd = /加|打上|标上|贴/.test(question);
    const wantsRemove = /去掉|移除|取消|删|清掉/.test(question);
    const wantsChange = /改成|改为|修改|改一下|变更/.test(question);
    if (wantsAdd && /(^|\/)add_/.test(card.tool)) boost += 150;
    else if (wantsRemove && /(^|\/)(remove_|delete_|cancellation_)/.test(card.tool)) boost += 150;
    else if (wantsChange && /(^|\/)change_/.test(card.tool)) boost += 150;
    if (readOnly && (wantsAdd || wantsRemove || wantsChange)) boost -= 120;
  }
  // 动作词决定「查还是改」：问「去掉标识」时，读接口不该赢
  if (ASK_REMOVE.test(question)) {
    if (/remove_label|delete_pack_box|cancellation_waybills|domestic_returned_terminate/.test(id)) boost += 130;
    else if (readOnly) boost -= 50;
  }
  if (ASK_ADD.test(question) && !ASK_REMOVE.test(question)) {
    if (/add_label|add_internal_note/.test(id)) boost += 120;
    else if (readOnly) boost -= 40;
  }
  if (ASK_CHANGE.test(question)) {
    if (/change_/.test(id)) boost += 120;
    else if (readOnly) boost -= 40;
  }
  // 模板：问「有几种/哪些」给清单，点了具体类型（哪个/发我/给我）就直接给那份文件
  // 明确要文件（发我/给我/打包）时，清单类接口让位给「给文件」的接口
  if (/发我|给我|打包|下载/.test(question)) {
    if (card.kind === "file" && /customs|templates|courier|senddata|customsreturn/.test(card.service)) boost += 40;
    if ($listTool(card)) boost -= 30;
  }
  // 取消/作废：问句在问「取消了没」→ 查；在说「取消掉/作废这票」→ 执行
  if (ASK_CANCEL.test(question)) {
    const asking = WANT_STATE_Q.test(question);
    if (asking && card.tool === "check_waybills") boost += 70;
    else if (!asking && card.tool === "cancellation_waybills") boost += 120;
  }
  // 问「有没有/是不是」且没有「让我发/给我下载」的语气 → 下载类接口往后退
  if (card.kind === "file" && WANT_STATE_Q.test(question) && !/发我|给我|下载|打包|发一下|导出|来一份/.test(question)) boost -= 90;
  // 写接口没有「让我做」的语气就往后退（「取消没」「要取消吗」都是问状态）
  if (card.kind === "write" && !IMPERATIVE.test(question)) boost -= 80;
  // 「流程怎么走 / 步骤」是在问做法：写接口别抢
  if (asksProcess(question) && card.kind === "write") boost -= 90;
  // 「是不是/有没有」是在问状态：写接口往后退
  if (ASK_STATE.test(question) && card.kind === "write") boost -= 60;
  // 退回/退件：问「退到哪一步/有没有退件」→ 查退件记录；说「发起退件/退回客户」→ 才是发起国内退件。
  // 以前这里无条件给 domestic_returned 加 90 分，等于把「查退件信息」判成了写操作。
  if (ASK_RETURN.test(question)) {
    if (queried) {
      if (card.tool === "check_domestic_returned") boost += 120;
      else if (card.tool === "check_waybills") boost += 50;
    } else if (/发起|办退件|退回去|退回客户/.test(question) && card.tool === "domestic_returned") {
      boost += 90;
    }
  }
  // 「终止退件」必须是终止接口，不能落到「发起国内退件」上（这两个都会改数据，选错了更糟）
  if (/终止/.test(question)) {
    if (card.tool === "domestic_returned_terminate") boost += 150;
    else if (card.tool === "domestic_returned" && !/发起/.test(question)) boost -= 200;
  }
  // 「底单回来了吗 / 回传了吗」问的是状态，不是要文件
  if (/回来了吗|回来没|回了没|回了没有|回了|有回吗|有回没|有没有回|回了吗|有没有回来|回传了吗|回传了没|有没有回传|到账了吗|给了吗|给了没/.test(question)) {
    if (card.tool === "check_customs_declaration") boost += 90;
    else if (card.tool === "download_attachment") boost -= 120;
  }
  // 句子里直接出现提单号形态（ZIMU/COSU…）→ 走按提单号查
  if (/\b(?:(?:ZIMU|COSU|MSCU|OOLU|ONEY|HLCU|CMAU|EGLV|WHLU)[A-Z0-9]{5,}|TDH[A-Z0-9]*(?:-\d+)?)\b/i.test(question) && card.tool === "ladingBillNo_pickingTime") boost += 140;
  // 问句里带日期区间 → 走「按下单时间查」，别走关键词查
  // 2026-12-11 修：以前用 /\d{1,2}[-月]\d{1,2}/ 判日期，「提单号：TDH0525-1 查询报关标识」里的
  // 「25-1」被当成 5 月 1 日 → 给了「按下单时间查运单审核」+300 分，把报关标识查询挤成「要时间区间」。
  const hasDate = hasRealDate(question);
  if (hasDate) {
    if (card.tool === "wayBill_orderCreateTime") boost += 80;
    else if (card.tool === "wayBill_keyWordList") boost -= 40;
  }
  // 「11月11号运单的审核标识」这种：只有日期、没有单号 —— 就是按时间查，别让「按单号查标识」抢。
  // 有单号的问句仍按单号查（那种更快也更准）。
  const hasBillNo = /\bTS\d{8,}|\bFBA[0-9A-Z]{6,}/i.test(question);
  if (hasDate && !hasBillNo) {
    if (card.tool === "wayBill_orderCreateTime") boost += 220;
    else if (card.tool === "wayBill_keyWordList") boost -= 150;
  }
  // 发数据四张表：说「导出/表格/明细/下载」就别让「查几箱」抢；运单转单号 与 货箱转单号 彻底分开
  const wantsExport = /导出|表格|明细|下载|打包|给我|发我/.test(question);
  if (/运单转单号|运单.{0,4}转单/.test(question)) {
    if (card.tool === "get_wayBill_transfer_number") boost += 180;
    else if (card.tool === "get_transfer_number") boost -= 130;
  } else if (/货箱转单号|箱.{0,2}转单号|转单号/.test(question)) {
    // 「货箱转单号」是明确的表名：给足分并要求它一定赢，别再让「运单货箱信息」那张抢
    const containerTransfer = /货箱转单号|箱.{0,2}转单号/.test(question);
    if (card.tool === "get_transfer_number") boost += containerTransfer ? 240 : 90;
    else if (card.tool === "get_wayBill_transfer_number") boost -= 60;
    else if (containerTransfer && card.tool === "get_wayBill_packBox") boost -= 200;
  }
  if (/运单数据|导出.{0,6}运单(数据|明细)/.test(question)) {
    if (card.tool === "get_wayBill_service_side") boost += 170;
    else if (card.tool === "get_wayBill_packBox" || card.tool === "get_transfer_number") boost -= 80;
  }
  if (wantsExport && !/转单号/.test(question) && /货箱|装箱|箱明细|出货明细|装箱信息/.test(question)) {
    if (card.tool === "get_wayBill_packBox") boost += 150;
    else if (card.tool === "check_cargo_box") boost -= 110;
  }
  // 系统标签 / 快递单标签 别互相抢
  if (/系统标签|打印标签|箱贴/.test(question) && card.tool === "get_printBillTab") boost += 80;
  if (/快递面单|快递单|面单/.test(question) && card.tool === "get_LabelZip") boost += 80;
  // 「这几票的标签一起打」：多单 + 一起/都 → 走快递单标签（多单合并 zip）
  if (/标签/.test(question) && /一起|都|批量/.test(question) && /(?:get_LabelZip|get_printBillTab)$/.test(id)) {
    boost += id.endsWith("get_LabelZip") ? 40 : -40;
  }
  if (/模板/.test(question)) {
    const wantsFile = TYPE_HINT.test(question) && /哪个|哪份|发我|给我|要这个|要那份/.test(question);
    const wantsList = /几种|哪些|清单|类型/.test(question) && !wantsFile;
    if (wantsFile && id === "templates/get_template") boost += 80;
    if (wantsList && id === "templates/get_template_list") boost += 60;
  }
  return boost;
}

// ── 问句归一化（2026-11-23）：把口语说法换成「卡片认识的说法」，再去做匹配 ──
// 这一步是 96% → 99% 的关键：不是在卡片里堆说法，而是先把问句翻译成标准说法。
const SYNONYMS = [
  [/箱贴|唛头|箱唛/g, "系统标签"],
  [/面单/g, "快递单标签"],
  [/底单/g, "报关底单"],
  [/弄好|搞定|办完|办妥|走完/g, "完成"],
  [/在路上|在途中/g, "在途"],
  [/走到哪|走到哪一步|到了哪/g, "到哪一步"],
  [/多少个箱|多少箱|几件/g, "几箱"],
  [/贴标费?收了?多少|贴标钱/g, "贴标费"],
  [/保险费?多少|保费/g, "保险费"],
  [/报关标识?有?没有/g, "有没有报关标识"],
  [/审过|审批过/g, "审核"],
  [/取消没|作废没/g, "取消了吗"],
  [/回了没|有回吗|有回没|有没有回/g, "回传了吗"],
  [/发我|发一下|给我发|给一下|发过来|导出来|导出/g, "下载"],
  [/看下|看一下|查下|查一下|瞧瞧/g, "查"],
  [/麻烦|帮我|帮忙|劳烦/g, ""]
];
const STATE_SUFFIX = [
  [/([\u4e00-\u9fa5]{2,8})(了)?没$/, "$1了吗"],
  [/([\u4e00-\u9fa5]{2,8})(了)?没有$/, "$1了吗"]
];
export function normalizeQuestion(question) {
  let text = String(question || "").replace(/\s+/g, " ").trim();
  for (const [re, to] of SYNONYMS) text = text.replace(re, to);
  const head = text.replace(/(TS\d{8,}|FBA[A-Z0-9]{6,}|[A-Z]{4}\d{6,})/gi, " ");
  let normHead = head;
  for (const [re, to] of STATE_SUFFIX) normHead = normHead.replace(re, to);
  return `${normHead} ${text}`.replace(/\s+/g, " ").trim();
}

// 系统确实没有的能力：命中就直接说没对上，别拿别的接口凑（这类最容易答非所问）
const UNSUPPORTED = /报价单|报价表|价格表|账期|信用额度|授信|仓储费|放仓|月结|对账单|汇率|资质|执照|税率|赔付|赔偿|保险条款/;
// 「流程/步骤」只有报关和下单有文档；别的流程问法直接说没对上，别拿别的资料凑
const hasProcessDoc = q => /报关|下单|系统操作/.test(q);
const asksProcess = q => /流程|步骤|怎么走|怎么弄|怎么办|怎么做/.test(q);

// 问「怎么收费/怎么算/什么标准/多少才能」是在问口径，不该查某一票的数据
const ASK_POLICY = /怎么收费|怎么算|收费标准|什么标准|多少才能|需要什么条件|能不能保|保价规则|政策|口径/;
// 问「什么时候要打 / 为什么不能 / 干什么用 / 是什么格式 / 能不能撤回」也是口径题：
// 没有单号时不要硬塞一个查询接口去反问单号（这类问题知识库里有现成口径）。
// 带单号的仍按查询走（「TS… 这票为什么不能取消」要查这票的状态才说得清）。
const ASK_KNOWLEDGE = /(什么时候|为什么|干什么用|有什么用|是什么格式|怎么打开|分别导什么|能不能撤回|可否撤回|还能撤回|能否撤回|判断规则|规则是什么|要不要|需不需要|算不算|什么区别|有什么区别)/;

export function matchCard(rawQuestion, topK = 3) {
  const question = normalizeQuestion(rawQuestion);
  const q0 = String(question || "");
  if (UNSUPPORTED.test(q0)) return [];
  if (ASK_POLICY.test(q0)) return [];
  if (asksProcess(q0) && !hasProcessDoc(q0)) return [];
  // 口径题且没给单号 → 交知识库，不要拿查询接口反问单号
  if (ASK_KNOWLEDGE.test(q0) && !/\bTS\d{8,}|\bFBA[0-9A-Z]{6,}/i.test(String(rawQuestion || ""))) return [];
  // 意图用「原始问句」判：normalizeQuestion 会把「帮我/麻烦」抹掉，抹完就判不出执行语气了
  const queried = intentOf(rawQuestion) === "query";
  const qTokens = new Set(tokens(question));
  const scored = CARDS.map(card => {
    let strong = 0;
    for (const re of card.triggers || []) if (re.test(question)) strong += 100;
    const docTokens = new Set(tokens(`${card.describe} ${card.tool} ${card.service}`));
    let overlap = 0;
    for (const t of qTokens) if (docTokens.has(t)) overlap += 1;
    // 生成的口语说法：精确命中算 60 分；模糊命中要求同时和描述有词重叠，避免张冠李戴
    const phrases = AUTO_PHRASES[card.id] || [];
    const phraseHit = phrases.find(p => p && String(question).includes(p));
    if (phraseHit) strong = Math.max(strong, 60);
    else if (overlap > 0) {
      const fuzzy = fuzzyScore(question, phrases);
      if (fuzzy >= 0.62) strong = Math.max(strong, 45);
      else if (fuzzy >= 0.45) strong = Math.max(strong, 30);
      else if (fuzzy >= 0.38) strong = Math.max(strong, 22);
    }
    // 工具名里出现问句关键词也算命中（如 get_POD、报价）
    const nameHit = tokens(card.tool).some(t => qTokens.has(t)) ? 5 : 0;
    const score = strong + overlap * 2 + nameHit + actionBoost(card, question);
    // 没有强信号、词重叠又很少 → 不算命中（宁可说没对上，也不硬凑一个接口）
    const credible = strong > 0 || overlap >= 3 || score >= 20;
    // strong = 卡片自己的触发词直接命中，最可信；只有词重叠的算「弱命中」，可交给模型仲裁
    return { card, score, credible, strong };
  })
    // 查询意图下写卡不参与排序（actionBoost 已给 -9999，这里再兜一道，防止以后调整分数时漏掉）
    .filter(item => item.credible && !(queried && item.card.kind === "write"))
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

// ── 六、执行 + 三态模板 ───────────────────────────────────────────────
const isEmptyText = text => /没有|查不到|未查询|无记录|无数据|未匹配|为空|不存在|total=0|count=0$/.test(String(text || ""));
const businessEmpty = msg => /快递单不存在|未查询到|不存在|没有可下载|未匹配/.test(String(msg || ""));

// 删货箱统一出口（2026-12-10 客服口径：要求删除和要求查询都给同一张表）：
// 不管客服说的是「查货箱」还是「把这箱删了」，先跑 check_cargo_box 把货箱表摆出来，
// 再按问句把要删的箱预勾好；真正提交只认表上的【删除勾选的货箱】按钮。
// 这样「删哪一箱、删几个、删完剩几箱」客服点之前全能看见，也不会出现服务端替客服算好参数直接执行。
async function runCargoBoxRemoval(question, user, session, options) {
  const readCard = CARDS.find(card => card.service === "cargobox" && card.tool === "check_cargo_box");
  if (!readCard) return null;
  const res = await runCard(readCard, question, user, session, null, { ...options, writeConfirmed: false });
  const wayBills = res?.table?.remove?.wayBills;
  // 查不到 / 接口报错 / 这票没有货箱：原样交代（含 TMS 的真实原因），别硬造一张空表
  if (!wayBills?.length) return res ? { ...res, card: "cargobox/delete_pack_box" } : res;
  const boxes = wayBills.flatMap(wayBill => wayBill.boxes || []);
  const picked = pickBoxesFromQuestion(question, boxes);
  if (picked.length) res.table.remove.preselect = picked.map(box => String(box.id));
  const bill = wayBills.map(wayBill => wayBill.wayBillNo).filter(Boolean).join("、") || "该运单";
  const total = boxes.length;
  const after = total - picked.length;
  const list = boxes.map(box => `${box.packBoxNo || box.id}${box.boxStatusName ? `（${box.boxStatusName}）` : ""}`);
  const shown = list.slice(0, 8).join("、") + (list.length > 8 ? "…" : "");
  const names = picked.map(box => box.packBoxNo || box.id);
  const head = picked.length
    ? `要删货箱（${bill}）：按你说的勾好了 ${names.join("、")}，这票共 ${total} 箱，删完剩 ${after} 箱。`
      + (after < 1
        ? "注意：这样删完一箱不剩，TMS 会拒绝（每票至少留 1 箱），请少勾一个再来。"
        : "核对无误点下面的【删除勾选的货箱】。")
    : `要删货箱（${bill}）：这票共 ${total} 箱${shown ? `，分别是 ${shown}` : ""}。`
      + (total > 1 ? "TMS 要求每票至少保留 1 箱。" : "只剩 1 箱，删完会一箱不剩，TMS 会拒绝——真要删得先补箱。")
      + "在下面表里勾选要删的箱，再点【删除勾选的货箱】。";
  return { ...res, card: "cargobox/delete_pack_box", tool: "cargobox/delete_pack_box", text: head };
}


export async function runCard(card, question, user, session = newSession(), presetSlots = null, options = {}) {
  // ── 出口闸（2026-12-09）：查询意图绝不执行写卡 ──────────────────────────
  // 前面 matchCard 已经在打分阶段把写卡淘汰了，但还有三条路能绕过它：
  // 模型从全表选卡（planCardWithModel）、模型仲裁（arbitrate）、会话续做（pending）。
  // 一律在这里拦：改成同一服务的读接口去查，读不到就如实说「我只是在问情况，没动数据」。
  if (card.kind === "write" && intentOf(question) !== "execute" && !options?.writeConfirmed) {
    const read = readFallbackFor(card, question);
    if (read) {
      return runCard(read, question, user, session, null, { ...options, writeConfirmed: false });
    }
    return {
      kind: "ask", verified: false, card: card.id, blockedWrite: true,
      text: `这句是在问情况，不是让我改数据，所以没有发起「${String(card.describe || card.tool).split("、")[0]}」。`
        + (session?.lastIds?.length ? `要执行的话回我一句「帮我${String(card.describe || "").split("、")[0]}」，我再问你要不要确认。` : "要执行的话，把单号和要做的动作一起发我。")
    };
  }
  const { slots, missing } = presetSlots ? { slots: presetSlots, missing: null } : extractSlots(card, question, session);
  routeStep(card.id,missing);
  if (missing) {
    session.pending = { cardId: card.id, question, at: Date.now() };
    return {
      kind: "ask", verified: false, card: card.id,
      text: card.kind === "write"
        ? `这一步是「${card.describe.split("、")[0]}」，要改哪一票？给我${missing}我就办。`
        : `这一步是「${card.describe.split("、")[0]}」，需要你给一个${missing}，给我我就查。`
    };
  }
  // 删货箱：要求删除与要求查询都走同一条流程（见 runCargoBoxRemoval）——
  // 先出可勾选的货箱表、按问句预勾，提交只认表上的按钮。这里既不拼参数、也不弹「允许」卡。
  if (card.kind === "write" && card.tool === "delete_pack_box" && options?.writeConfirmed !== true) {
    const removal = await runCargoBoxRemoval(question, user, session, options);
    if (removal) return removal;
  }
  let args = argsFromSlots(card, slots);
  if(options.parameters?.id===card.id){
    const supplied=options.parameters.args;
    args=card.slots.includes('template_type')?{...args,...supplied}:{...supplied};
  }
  if (card.kind === "write") {
    try {
      const prep = await prepareWriteArgs(card, question, slots, user);
      if (prep?.missing) {
        session.pending = { cardId: card.id, question, at: Date.now() };
        return { kind: "ask", verified: false, card: card.id, text: prep.missing };
      }
      if (prep?.args) args = prep.args;
    } catch (error) {
      return { kind: "error", card: card.id, verified: false, error: { code: error?.code || "TMS_ERROR", message: String(error?.message || error) } };
    }
  }
  const plan = {
    id: `card-${card.tool}`,
    kind: card.kind === "write" ? "write" : card.kind === "file" ? "file" : "text",
    probe: false, service: card.service, tool: card.tool,
    label: `${card.service}/${card.tool}`, args,
    question   // 只给服务端 raw 档组答案用；publicPlan 白名单里没有它，不会下发到前端
  };
  const remember = () => {
    if (slots.ids) session.lastIds = slots.ids;
    if (slots.ladingBillNo) session.lastLadingBill = slots.ladingBillNo;
    if (slots.dateRange) session.lastDateRange = slots.dateRange;
    if (slots.templateType) session.lastTemplateType = slots.templateType;
    if (slots.customer) session.lastCustomer = slots.customer;
  };
  try {
    const result = await runPlan(plan, user, { allow: options.allow === true });
    remember();
    session.pending = null;
    if (result.needsAllow) {
      return { ...result, card: card.id, verified: false, tool: plan.label,
        desc: card.describe.split("、")[0],
        argsSummary: summarizeArgs(args),
        text: `这一步要改系统数据（${card.describe.split("、")[0]}），点「允许」我就执行。` };
    }
    if (result.kind === "file") {
      const names = (result.files || []).map(f => f.name).join("、") || "文件";
      // 排版层已经写好结论的（比如审核标识那份 xlsx 配一句话）就别用文件名顶掉它
      const shaped = String(result.text || "").trim();
      return { ...result, card: card.id, verified: true, tool: plan.label, text: shaped || card.ok(names) };
    }
    const text = String(result.text || "");
    if (card.kind === "write") {
      const summary = formatWriteResult(card, result.data, slots.ids);
      return { ...result, card: card.id, verified: true, tool: plan.label, text: summary };
    }
    // raw 档的话术已经是模型写好的完整句子，别再套卡片前缀（否则出现「报关标识：查询结果：…」）
    const wrap = value => (result.answerStyle === "raw" ? value : card.ok(value));
    // 已经由服务端按业务口径排版好的（逐票/逐报关单号），别再当「空结果」处理
    if (result.structured) {
      return { ...result, card: card.id, verified: true, tool: plan.label, text: wrap(text) };
    }
    // 空结果只按「接口到底返回了几条记录」判，不看文字里有没有「没有/查不到」这类字样——
    // 模型自己写的话（尤其 raw 档）经常带「没有」，以前会被误判成空结果、明细全被空话术顶掉
    if (isEmptyText(text) && !(Number(result.rawRecords) > 0)) {
      return { ...result, card: card.id, verified: true, tool: plan.label, emptyData: true, text: card.empty() };
    }
    return { ...result, card: card.id, verified: true, tool: plan.label, text: wrap(text) };
  } catch (error) {
    remember();
    const message = String(error?.message || error);
    // 业务性「不存在」不是接口坏：按卡片的「空」话术回答，别甩一段上游报错给客服
    if (businessEmpty(message)) {
      const text = card.kind === "write"
        ? `没做成：${message}。这次没有改动任何数据。`
        : card.empty();
      return { kind: "text", card: card.id, tool: plan.label, verified: true, emptyData: true, text };
    }
    return { kind: "error", card: card.id, tool: plan.label, verified: false,
      error: { code: error?.code || "TMS_ERROR", message } };
  }
}

// 「这一句是在补上一问缺的那个值」还是「一句新的完整问题」——2026-12-11 定。
// 事故：客服问了「提单号 TDH0525-1 查询报关标识」，被误判成按时间查审核 → 追问「给我时间区间」；
// 之后每一句「TS… 查询报关标识 / 添加单独报关标识」都被这句追问劫走，连着 6 问给了同一个回答。
// 现在的判据：只有「短、像值、且自己没命中另一张卡」才继续补上一问的槽位；否则就是新问题，原样去匹配。
export function shouldResumePending(session, question) {
  const pending = session?.pending;
  if (!pending) return false;
  if (!looksLikeSlotValue(question)) return false;
  if (pending.at && Date.now() - Number(pending.at) > 10 * 60 * 1000) return false;
  const own = matchCard(question, 1)[0];
  if (own && own.score >= 60 && own.card.id !== pending.cardId) return false;
  return true;
}

// 一句话走完：匹配 → 执行。命中度太低就直接说没对上（知识兜底在这里被明确禁止）
export async function answerByCards(question, user, session = newSession(), options = {}) {
  // 上一句问了「要删哪个箱号 / 给我单号」，这一句只回了值 → 接着办
  if (session?.pending) {
    if (shouldResumePending(session, question)) {
      const card = CARDS.find(c => c.id === session.pending.cardId);
      if (card) {
        const merged = `${session.pending.question} ${question}`;
        const res = await runCard(card, merged, user, session, null, options);
        if (res.kind !== "ask") session.pending = null;
        return res;
      }
    }
    // 不补了：这一句要么是新问题，要么已经不像个值。清掉待续槽位，别让它继续劫持后面的问句
    session.pending = null;
  }
  const matched = matchCard(question, 1);
  if (!matched.length || matched[0].score < 4) {
    return { kind: "ask", verified: false, unmatched: true,
      text: "这句我没对上具体的查询项。你是要查报关状态、物流轨迹，还是费用/标签这类？说一句我直接查。" };
  }
  return runCard(matched[0].card, question, user, session, null, options);
}

export { autoCard };
