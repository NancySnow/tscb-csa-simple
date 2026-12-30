// 「接口 + 知识」一起喂给模型，由模型决定这一问怎么答（用户 2026-11-21 定）。
//
// 分工：
//   · 模型：读问句 + 知识片段 + 48 个工具目录，自己选——直接答 / 调哪个工具 / 还缺什么参数；
//   · 代码：只做守门（工具必须在目录里、参数不能瞎编、写操作必须允许、失败如实说），不替模型判断意图。
//
// 模型只准回三种 JSON 之一：
//   {"action":"answer","text":"…"}                     直接回答（用知识或常识）
//   {"action":"tool","service":"customs","tool":"get_customs_information","args":{…},"why":"…"}
//   {"action":"ask","text":"…"}                          缺参数，问客服要一句话

import { CATALOG_BY_TOOL, TOOL_CATALOG, catalogText } from "./tms-catalog.mjs";
// 查询/执行意图判定与「写接口的读接口替身」复用能力卡那一套，避免两条路各写一份口径
import { intentOf as intentOfQuestion } from "./tms-skills.mjs";

const intentOf = question => intentOfQuestion(question);

// 写接口 → 同服务的读接口（查询意图下用它兜底）
const READ_SIBLING = {
  "cancelreturn/domestic_returned": "cancelreturn/check_domestic_returned",
  "cancelreturn/domestic_returned_terminate": "cancelreturn/check_domestic_returned",
  "cancelreturn/cancellation_waybills": "cancelreturn/check_waybills",
  "cancelreturn/reorder_waybills": "cancelreturn/check_waybills",
  "label/add_label": "label/wayBillNo",
  "label/remove_label": "label/wayBillNo",
  "senddata/add_label": "senddata/get_cost_label",
  "senddata/remove_label": "senddata/get_cost_label",
  "basicfee/remove_label": "basicfee/check_labeling_fee",
  "basicfee/add_internal_note": "basicfee/check_labeling_fee",
  "cargobox/add_label": "cargobox/check_labels_remote",
  "cargobox/remove_label": "cargobox/check_labels_remote",
  "cargobox/delete_pack_box": "cargobox/check_cargo_box",
  "basicdeclare/change_basic_information": "basicdeclare/check_basic_information",
  "basicdeclare/change_declare_information": "basicdeclare/check_declare_information",
  "basicdeclare/change_goods_image": "basicdeclare/check_basic_information"
};

function config() {
  const base = String(process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
  return {
    base,
    key: String(process.env.DEEPSEEK_API_KEY || ""),
    model: String(process.env.DEEPSEEK_MODEL || "deepseek-chat"),
    style: String(process.env.DEEPSEEK_API_STYLE || "anthropic")
  };
}

export async function callModel(messages, { temperature, maxTokens = 800, timeoutMs = 25000 } = {}) {
  const { base, key, model, style } = config();
  if (!key) throw new Error("缺少 DEEPSEEK_API_KEY");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (style === "anthropic") {
      const response = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, temperature,max_tokens: maxTokens, system:messages.find(m=>m.role==="system")?.content,messages:messages.filter(m=>m.role!=="system") }),
        signal: controller.signal
      });
      const payload = await response.json();
      const parts = Array.isArray(payload?.content) ? payload.content : [];
      return parts.filter(p => p.type === "text").map(p => p.text).join("").trim();
    }
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, temperature,max_tokens: maxTokens, messages }),
      signal: controller.signal
    });
    const payload = await response.json();
    return String(payload?.choices?.[0]?.message?.content || "").trim();
  } finally { clearTimeout(timer); }
}

const SYSTEM = `你是天盛跨境物流的客服助手。下面给你两样东西：可调用的接口目录，以及知识库检索到的片段。
请自己判断这一问该怎么答，只输出一个 JSON 对象，不要输出任何解释、代码块或多余文字。

可选 action：
1. {"action":"tool","service":"<服务键>","tool":"<工具名>","args":{...},"why":"一句话理由"}
   —— 这一问需要查系统里的真实数据时用。service/tool 必须来自目录，参数名必须与目录一致，不许自造。
2. {"action":"answer","text":"给客服看的回答"}
   —— 不需要查系统（口径、流程、怎么填、注意事项），或知识片段已经够答时用。用中文，口吻像同事。
3. {"action":"ask","text":"要问客服的一句话"}
   —— 需要查系统但缺关键参数（没给单号等）时用。不要凭猜单号去查。

输出模式（按目录里的「返回」字段，回答时照这个来）：
- file：正文只要一句话——这是什么、客服接下来怎么用；文件由系统自动挂下载卡，别再念一遍文件名和大小。
- list：给 3~8 项要点（类型名/单号/状态），不要罗列全部字段，不要贴 JSON。
- text：1~3 句，先给结论（状态、金额、箱数、时间），再补一句必要的细节；不要罗列字段清单。
- write：只说清「要改什么、影响哪几票、能不能撤回」，然后停住等客服点「允许」，不要宣称已执行。

上下文承接（很重要）：
- 你上一句如果问了「哪种类型/哪个单号」，客服这一句只回「非FBA」「沃尔玛的」「TS…」这类短答，
  就把它当成对上一句的回答，直接接着办，不要再反问一遍。
- 「非FBA」= 非 FBA 地址的模板，对应通用模板（私人地址版／海外仓版同一份文件），不是「FBA 的否定后重新问」。

判断原则：
- 要「某票的具体值/状态/文件」→ tool；要「规则、流程、口径、怎么填」→ answer。
- 目录里如果只有能查「这一票」的工具，而客服问的是通用规则，选 answer。
- 写操作（返回：write）也可以选，但只在你确信客服要求执行时才选；系统会让客服点允许。
- 问题里只要出现单号（TS…／FBA…／客户单号），就是「查这一票」，必须走 tool；
  没把握用哪个工具就选 ask 说清缺什么，**绝对不许用知识片段或常识代替这一票的真实数据**。
- 拿不准时宁可 ask 或直说「这项我这边查不到」，也不要给一段听起来像查过的知识。

不要伪装成查过：只有工具返回的数据才能说「这票…是…」；知识片段只能说「规则上…」。

接口目录：
${catalogText()}`;

// 知识片段拼成给模型的参考块
// 知识片段 → 给模型看的一段话。优先用摘要；有固定答案/步骤的，步骤比摘要更值钱。
export function asKnowledgeCard(item) {
  if (!item) return { title: "", content: "" };
  const steps = Array.isArray(item.guidanceSteps) ? item.guidanceSteps.filter(Boolean) : [];
  const snippets = Array.isArray(item.snippets) ? item.snippets.filter(Boolean) : [];
  const parts = [
    String(item.fixedAnswer || "").trim(),
    steps.length ? steps.map((step, i) => `${i + 1}）${String(step).replace(/\s+/g, " ").trim()}`).join(" ") : "",
    String(item.summary || "").trim(),
    snippets.length ? snippets.map(one => String(one).replace(/\s+/g, " ").trim()).join(" / ") : "",
    String(item.fullText || "").replace(/\s+/g, " ").trim()
  ].filter(Boolean);
  // 摘要和全文往往逐字重复，去重后再拼（否则同一句话会出现三四遍）
  const merged = [];
  for (const part of parts) {
    const key = part.replace(/\s+/g, "");
    if (merged.some(one => one.replace(/\s+/g, "").includes(key) || key.includes(one.replace(/\s+/g, "")))) continue;
    merged.push(part);
  }
  return { title: String(item.title || item.category || "知识片段"), content: merged.join("；").slice(0, 700) };
}

export function knowledgeBlock(cards = []) {
  if (!Array.isArray(cards) || !cards.length) return "（没有检索到相关知识片段）";
  return cards.slice(0, 5).map((card, i) => `${i + 1}. ${card.title || "片段"}：${String(card.content || "").replace(/\s+/g, " ").slice(0, 400)}`).join("\n");
}

// 这一问里带单号：句子本身就是「查这一票」，不能再让知识兜底
export function looksLikeIdentifier(question) {
  const raw = String(question || "");
  return /(TS\d{8,}|FBA[A-Za-z0-9]{6,}|\b[A-Z]{2,4}\d{8,}\b|\d{10,})/.test(raw);
}

export async function planWithModel({ question, cards = [], history = [], forceTool = false }) {
  const strict = forceTool
    ? "\n\n（这一问里带了单号，属于查某一票的具体数据：必须输出 tool 或 ask，"
      + "不许可用知识片段或常识作答。缺参数就在 ask 里说清缺什么。）"
    : "";
  const user = `客服的问题：${question}${strict}\n\n知识库片段：\n${knowledgeBlock(cards)}`;
  const messages = [
    { role: "user", content: SYSTEM },
    { role: "assistant", content: "明白，我只输出 JSON。" },
    ...history.slice(-6).map(item => ({ role: item.role === "assistant" ? "assistant" : "user", content: String(item.content || "").slice(0, 600) })),
    { role: "user", content: user }
  ];
  const raw = await callModel(messages);
  const decision = parseDecision(raw);
  if (!decision) return { action: "answer", text: "这一问我没处理好，换个说法再试一次？", raw };
  // 守门：工具必须在目录里，参数只保留目录里登记过的键
  if (decision.action === "tool") {
    const spec = CATALOG_BY_TOOL.get(`${decision.service}/${decision.tool}`);
    if (!spec) return { action: "answer", text: "这一问没有对应的查询接口，我按知识答：", raw, invalidTool: `${decision.service}/${decision.tool}` };
    const allowed = new Set(Object.keys(spec.a || {}));
    // 目录里没登记参数的工具（键为空）允许模型自带 keyWordList 这类通用单号参数
    const args = {};
    for (const [key, value] of Object.entries(decision.args || {})) {
      if (!allowed.size || allowed.has(key)) args[key] = value;
    }
    // 查询意图不许挑写接口（2026-12-09）：模型这条路上也出现过「查退件信息 → 发起国内退件」。
    // 挑错就降级成同一服务的读接口，参数里跟风编的备注（remarks/innerRemark）一并丢掉。
    let finalService = spec.s, finalTool = spec.t, finalKind = spec.k, guarded = "";
    if (spec.k === "write" && intentOf(question) !== "execute") {
      for (const key of Object.keys(args)) if (/^(remarks|innerRemark)$/.test(key)) delete args[key];
      const readId = READ_SIBLING[`${spec.s}/${spec.t}`];
      const readSpec = readId ? CATALOG_BY_TOOL.get(readId) : null;
      if (readSpec) {
        finalService = readSpec.s; finalTool = readSpec.t; finalKind = readSpec.k;
        guarded = `查询意图拦截：${spec.s}/${spec.t}（写）→ ${readId}（读）`;
      } else {
        return { action: "ask", text: "这句是在问情况，不是让我改数据，所以我没有发起写操作。要执行的话，请明确说「帮我做某某」。", guarded: `查询意图拦截：${spec.s}/${spec.t}（写，无读接口可替）` };
      }
    }
    return { action: "tool", service: finalService, tool: finalTool, args, kind: finalKind, why: String(decision.why || ""), spec: { ...spec, s: finalService, t: finalTool, k: finalKind }, guarded };
  }
  if (decision.action === "ask") return { action: "ask", text: String(decision.text || "给我单号我再查。") };
  return { action: "answer", text: String(decision.text || "") };
}

// 从模型输出里抠出 JSON（有的模型会包代码块或加前缀）
export function parseDecision(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(candidate.slice(start, end + 1));
    if (!value || typeof value !== "object") return null;
    if (!["tool", "answer", "ask"].includes(value.action)) return null;
    return value;
  } catch { return null; }
}

export { TOOL_CATALOG };

// 工具结果 → 让模型用一句人话总结（失败时退回确定性模板）
export async function summarizeToolResult({ question, decision, data, fallbackText, hint = "" }) {
  try {
    const trimmed = JSON.stringify(data || {}).slice(0, 3000);
    const messages = [
      { role: "user", content: "你在帮跨境物流客服查系统。下面是一次接口查询的结果，请用中文 1~3 句说给客服听：先给结论，不要罗列全部字段，不要编造结果里没有的内容。"
        + (hint ? `\n这个接口的作答约定：${hint}` : "") },
      { role: "user", content: `客服问题：${question}\n接口：${decision.service}/${decision.tool}\n结果：${trimmed}` }
    ];
    const text = await callModel(messages, { maxTokens: 400, timeoutMs: 20000 });
    return text || fallbackText;
  } catch { return fallbackText; }
}
