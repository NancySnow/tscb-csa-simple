// 报关资料 / 报关件信息 MCP 客户端（Streamable HTTP，JSON-RPC）。
//
// 依据：接口/报关预录单接口文档.md（2026-11-05 更新版）。
// 边界（改这个文件前先看这一段）：
//   1. 这套接口只有三个只读工具：get_customs_documents / get_customs_documents_list /
//      get_customs_information。没有任何报关提交、代填或改单能力，本客户端也不提供。
//   2. 四个用户参数（mcp_key / nickname / username / role）每次调用都要带；空值在客户端先拦，
//      不把缺参请求打到上游（上游只会回 code=0 + missing_fields，白耗一次往返）。
//   3. get_customs_information 必须传 wayBillNoList 或 customerNoList 之一；两个都空时
//      上游直接报错、不查全量，这里先在本地拦掉，并如实说明「缺哪个」。
//   4. mcp_key 只在服务端流转：这里不接受、也不返回任何给浏览器的东西。
//   5. 上游失败一律原样抛出（带 msg），绝不编造文件或报关件记录。

import { TMS_KEY_EXPIRED, isTmsKeyExpired } from "./_tms-auth-error.mjs";

const DEFAULT_BASE_URL = "http://innov.tiansheng.lan:8801";
const SERVICE_PATH = "/v1/customer-service/customs-declaration-process";
const HEALTH_PATH = "/v1/customer-service/customs-declaration-process/health";
const PROTOCOL_VERSION = "2025-06-18";

export class CustomsError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "CustomsError";
    this.code = code;
    this.details = details;
  }
}

// 报关件信息里最先给客服看的 8 项：顺序固定，后面的资料类信息排在它们之后。
// 顺序即展示顺序，页面与问答都读这份表，不允许各自排一遍。
export const DECLARATION_FIELDS = [
  { key: "internalCustomsNo", name: "内部报关单号" },
  { key: "customerName", name: "客户名称" },
  { key: "consumerNos", name: "客户单号" },
  { key: "customsStatus", name: "报关状态" },
  { key: "createByTime", name: "创建时间" },
  { key: "wayBillNos", name: "运单号" },
  { key: "declarationType", name: "报关类型" },
  { key: "optLogList", name: "操作日志" }
];

// 报关资料两个文件：名称固定来自目录，但真实文件名仍以上游返回为准。
export const DOCUMENT_FIELDS = [
  { key: "报关资料准备", name: "报关资料准备（压缩包）" },
  { key: "报关流程", name: "报关流程（文本）" }
];

// 信息名称总表：先在页面上把「有多少项、叫什么」列给客服，再按她说的那一项给具体内容。
export const INFO_NAMES = [
  ...DECLARATION_FIELDS.map(item => ({ ...item, source: "declaration" })),
  ...DOCUMENT_FIELDS.map(item => ({ ...item, source: "documents" }))
];

// 报关状态码 → 中文名：口径取自《报关预录单接口文档》2026-11-05 17:22 版 §1.3 的状态码与名称表。
// 只认这张表，不在别处再写一份；接口新增状态时先补文档再补这里。
export const CUSTOMS_STATUS_NAMES = {
  PENDING: "待处理",
  CUSTOMER_SUBMITTED_PLAN: "客户提交方案",
  PLAN_CONFIRMED: "已确定报关方案",
  DOCUMENTS_PROVIDED: "已提供资料",
  PRE_ENTRY_FORM_PROVIDED: "已提供预录单",
  PRE_ENTRY_CONFIRMED: "已确认预录",
  SINGLE_WINDOW_DRAFT: "单一窗口暂存",
  DECLARATION_ARRANGING: "报关安排中",
  CUSTOMS_RELEASED: "报关放行",
  FORM_RETURNED: "已回传底单",
  ARCHIVE: "存档",
  CANCEL: "取消",
  ALL: "所有"
};

// 未知状态码返回空串，由调用方决定怎么显示（不猜中文）。
export function customsStatusName(code) {
  const key = String(code || "").trim().toUpperCase();
  return CUSTOMS_STATUS_NAMES[key] || "";
}

function normalizeUser(user = {}) {
  const value = {
    mcp_key: String(user.mcpKey ?? user.mcp_key ?? "").trim(),
    nickname: String(user.nickname ?? "").trim(),
    username: String(user.username ?? "").trim(),
    role: String(user.role ?? "").trim()
  };
  const missing = Object.entries(value).filter(([, item]) => !item).map(([key]) => key);
  if (missing.length) {
    throw new CustomsError("TMS_USER_PARAMS_MISSING", `缺少 TMS 用户参数：${missing.join("、")}`, { missing_fields: missing });
  }
  return value;
}

// 「TS26110584136,TS26110588631」→ 数组；只含逗号、空格的串视为没传。
export function splitNumbers(value) {
  return String(value || "")
    .split(/[,，\s]+/)
    .map(item => item.trim())
    .filter(Boolean);
}

// 客户昵称可能含空格（如「广州 沃芙」），只按中英文逗号拆，不按空格拆。
export function splitNickNames(value) {
  return String(value || "")
    .split(/[,，]/)
    .map(item => item.trim())
    .filter(Boolean);
}

function parseSse(raw) {
  let last = null;
  for (const line of String(raw || "").split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const text = line.slice(5).trim();
    if (!text || text === "[DONE]") continue;
    try { last = JSON.parse(text); } catch { /* 单条坏数据跳过，不让整包失败 */ }
  }
  if (!last) throw new CustomsError("TMS_INVALID_RESPONSE", "上游返回了无法解析的 SSE 数据");
  return last;
}

function unwrapBusiness(payload, toolName) {
  let value = payload?.result ?? payload;
  if (Array.isArray(value?.content)) {
    const textPart = value.content.find(part => part?.type === "text")?.text ?? value.content[0]?.text;
    if (value.isError && !textPart) throw new CustomsError("TMS_TOOL_ERROR", `上游 ${toolName} 返回错误`);
    try { value = JSON.parse(textPart); }
    catch { throw new CustomsError("TMS_INVALID_RESPONSE", `上游 ${toolName} 返回了非 JSON 内容`); }
  }
  if (payload?.error) throw new CustomsError("TMS_JSONRPC_ERROR", String(payload.error.message || "JSON-RPC 错误"), { error: payload.error });
  if (!value || typeof value !== "object") throw new CustomsError("TMS_INVALID_RESPONSE", `上游 ${toolName} 返回了空结果`);
  if (Number(value.code) !== 1) {
    const message = String(value.msg || `上游 ${toolName} 返回 code=${value.code}`);
    // code=0 是「一切失败」的统一码：只有 msg 明确指向凭证失效才判 TMS_KEY_EXPIRED（判据见 _tms-auth-error.mjs）。
    // 判对了前端才能弹「重新连接 TMS」；判错（缺参、业务参数、对方服务挂了）会把锅丢给客服去重输密码。
    if (isTmsKeyExpired(message, value.data)) {
      throw new CustomsError(TMS_KEY_EXPIRED, `TMS 授权已失效（上游：${message}）`, { upstream_message: message });
    }
    const details = value.data && typeof value.data === "object" && Array.isArray(value.data.missing_fields)
      ? { missing_fields: value.data.missing_fields }
      : {};
    throw new CustomsError("TMS_BUSINESS_ERROR", message, details);
  }
  return value.data;
}

function listOf(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return [];
}

export function createCustomsClient({
  baseUrl = process.env.CUSTOMS_BASE_URL || DEFAULT_BASE_URL,
  timeoutMs = Number(process.env.CUSTOMS_TIMEOUT_MS || 30000),
  // 查报关件这条要连 TMS：实测一页要 12~54 秒（1.6 万票的账号），单独给 60 秒超时；
  // 上游完全不返回时也不会无限等。
  infoTimeoutMs = Number(process.env.CUSTOMS_INFO_TIMEOUT_MS || 60000),
  fetchImpl = globalThis.fetch
} = {}) {
  const endpoint = `${String(baseUrl).replace(/\/+$/, "")}${SERVICE_PATH}`;
  const healthEndpoint = `${String(baseUrl).replace(/\/+$/, "")}${HEALTH_PATH}`;
  let sessionId = "";
  let nextId = 0;

  async function call(url, body, headers = {}, overrideMs = 0) {
    const limit = Number(overrideMs) > 0 ? Number(overrideMs) : timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const raw = await response.text();
      const sid = response.headers.get("mcp-session-id") || "";
      if (sid) sessionId = sid;
      const isSse = (response.headers.get("content-type") || "").includes("text/event-stream");
      const payload = isSse ? parseSse(raw) : (() => {
        try { return JSON.parse(raw); }
        catch { throw new CustomsError("TMS_INVALID_RESPONSE", `上游返回了非 JSON 数据（HTTP ${response.status}）`, { httpStatus: response.status }); }
      })();
      if (!response.ok) {
        throw new CustomsError("TMS_UPSTREAM_ERROR", payload?.error?.message || `上游 HTTP ${response.status}`, { httpStatus: response.status });
      }
      return payload;
    } catch (error) {
      if (error?.name === "AbortError") throw new CustomsError("TMS_TIMEOUT", `接口超时（${Math.round(limit / 1000)}s 无响应）`);
      if (error instanceof CustomsError) throw error;
      throw new CustomsError("TMS_UNAVAILABLE", `接口连不上：${error?.message || error}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // 通知类请求（没有 id，上游不回消息）：只等响应头，拿到就断开。
  // 踩过的坑：上游把 SSE 连接挂住不关，等 body 会一直等到超时，整个调用被判成 TMS_TIMEOUT。
  async function notify(body, headers = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify(body),
        signal: controller.signal
      });
    } catch { /* 通知失败不影响后续调用 */ }
    finally { clearTimeout(timer); controller.abort(); }
  }

  async function handshake() {
    if (sessionId) return;
    try {
      // initialize 只用来拿 session 头：拿到就断开，body 不解析（上游 SSE 可能不关流）。
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: ++nextId,
            method: "initialize",
            params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "tscb-cs-agent", version: "1.0.0" } }
          }),
          signal: controller.signal
        });
        sessionId = response.headers.get("mcp-session-id") || sessionId;
      } finally { clearTimeout(timer); controller.abort(); }
      if (sessionId) await notify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }, { "Mcp-Session-Id": sessionId });
    } catch { sessionId = sessionId || ""; }
  }

  async function callTool(name, args, user, overrideMs = 0) {
    const userParams = normalizeUser(user);
    await handshake();
    const headers = sessionId ? { "Mcp-Session-Id": sessionId, "MCP-Protocol-Version": PROTOCOL_VERSION } : {};
    const payload = await call(endpoint, {
      jsonrpc: "2.0",
      id: ++nextId,
      method: "tools/call",
      params: { name, arguments: { ...userParams, ...(args || {}) } }
    }, headers, overrideMs);
    return unwrapBusiness(payload, name);
  }

  return {
    async health() {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(healthEndpoint, { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal });
        const raw = await response.text();
        let body = null;
        try { body = JSON.parse(raw); } catch { body = null; }
        return { ok: response.ok && body?.code === 1, httpStatus: response.status, body };
      } catch (error) {
        throw new CustomsError("TMS_UNAVAILABLE", `健康检查失败：${error?.message || error}`);
      } finally {
        clearTimeout(timer);
      }
    },

    // get_customs_documents_list：只给目录（类型、名称、大小、是否存在），不含文件内容。
    async listDocuments(user) {
      const data = await callTool("get_customs_documents_list", {}, user);
      return listOf(data).map(item => ({
        template_type: String(item?.template_type || "").trim(),
        template_name: String(item?.template_name || "").trim(),
        file_name: String(item?.file_name || "").trim(),
        file_size: Number(item?.file_size) || 0,
        exists: item?.exists !== false
      })).filter(item => item.file_name);
    },

    // get_customs_documents：一次返回压缩包（base64）与报关流程文本。
    // 两个部分各自带 success/msg，任一部分失败都不许把另一部分当成「都拿到了」。
    async fetchDocuments(user) {
      const data = await callTool("get_customs_documents", {}, user);
      const pack = data?.compress_package || null;
      const process = data?.process_text || null;
      return {
        package: pack ? {
          ok: pack.success !== false && Boolean(pack.file_content),
          fileName: String(pack.file_name || "").trim(),
          fileSize: Number(pack.file_size) || 0,
          contentType: String(pack.content_type || "application/vnd.rar").trim(),
          msg: String(pack.msg || "").trim(),
          buffer: pack.success !== false && pack.file_content ? Buffer.from(String(pack.file_content), "base64") : null
        } : { ok: false, fileName: "", fileSize: 0, contentType: "", msg: "上游未返回报关资料压缩包", buffer: null },
        process: process ? {
          ok: process.success !== false && Boolean(process.text_content),
          fileName: String(process.file_name || "").trim(),
          fileSize: Number(process.file_size) || 0,
          contentType: String(process.content_type || "text/plain; charset=utf-8").trim(),
          msg: String(process.msg || "").trim(),
          text: String(process.text_content || "").trim(),
          buffer: process.success !== false && process.file_content ? Buffer.from(String(process.file_content), "base64") : null
        } : { ok: false, fileName: "", fileSize: 0, contentType: "", msg: "上游未返回报关流程文本", text: "", buffer: null }
      };
    },

    // get_customs_information：客户昵称／运单号／客户单号 至少一个，否则不发请求。
    // 三个同时给时上游会分批查询再合并去重（批次顺序：昵称 → 运单号 → 客户单号），这里原样透传。
    // 分页：接口对单个 SSE 事件有 1MB 上限，不分页在 349 条时会直接报错；
    // 默认一页 10 条（接口默认值），最多 20 条，翻页用返回的 page.hasNext。
    async listDeclarations({ customerNickName = "", wayBillNoList = "", customerNoList = "", pageNum = 0, pageSize = 0 } = {}, user) {
      const nickNames = splitNickNames(customerNickName);
      const wayBills = splitNumbers(wayBillNoList);
      const customers = splitNumbers(customerNoList);
      if (!nickNames.length && !wayBills.length && !customers.length) {
        throw new CustomsError("TMS_BIZ_PARAMS_MISSING", "客户昵称、运单号、客户单号必须至少传一个：都没给时不查全量", {
          missing_fields: ["customerNickName", "wayBillNoList", "customerNoList"]
        });
      }
      // 没给的条件直接不发（空串虽然上游也接受，但不发更干净，也少一次误判）。
      const args = {};
      if (nickNames.length) args.customerNickName = nickNames.join(",");
      if (wayBills.length) args.wayBillNoList = wayBills.join(",");
      if (customers.length) args.customerNoList = customers.join(",");
      if (Number(pageNum) > 0) args.pageNum = Number(pageNum);
      if (Number(pageSize) > 0) args.pageSize = Math.min(Number(pageSize), 20); // 上游最大 20，超了会被截断，这里先夹住
      const data = await callTool("get_customs_information", args, user, infoTimeoutMs);
      const declarations = listOf(data?.declarations).map(item => {
        const page = item?.pageRecord || {};
        const info = item?.info && typeof item.info === "object" ? item.info : {};
        return {
          internalCustomsNo: String(item?.internalCustomsNo || page.internalCustomsNo || "").trim(),
          customerName: String(item?.customerName || page.customerName || "").trim(),
          consumerNos: Array.isArray(item?.consumerNos) ? item.consumerNos.map(String) : (page.consumerNos || []),
          customsStatus: String(item?.customsStatus || info.customsStatus || "").trim(),
          createByTime: String(item?.createByTime || page.createByTime || "").trim(),
          wayBillNos: Array.isArray(item?.wayBillNos) ? item.wayBillNos.map(String) : (page.wayBillNos || []),
          declarationType: info.declarationType ?? "",
          optLogList: (Array.isArray(item?.optLogList) ? item.optLogList : []).map(log => ({
            optTime: String(log?.optTime || "").trim(),
            optBtnName: String(log?.optBtnName || "").trim(),
            userName: String(log?.userName || "").trim(),
            moduleName: String(log?.moduleName || "").trim()
          })),
          info,
          pageRecord: page
        };
      });
      // statistics：各状态单据数量（TMS getTabCount）。统计失败不影响主流程，只带 error。
      const stats = data?.statistics && typeof data.statistics === "object" ? data.statistics : null;
      const statusCountList = (Array.isArray(stats?.statusCountList) ? stats.statusCountList : []).map(item => {
        const code = String(item?.code || "").trim().toUpperCase();
        return {
          code,
          name: String(item?.name || "").trim() || customsStatusName(code),
          count: Number(item?.count) || 0
        };
      });
      // customerMatch：仅传 customerNickName 时返回，列出匹配到哪些客户、哪些没匹配上。
      const match = data?.customerMatch && typeof data.customerMatch === "object" ? data.customerMatch : null;
      return {
        summary: data?.summary && typeof data.summary === "object" ? data.summary : {},
        total: Number(data?.total) || declarations.length,
        declarations,
        customerMatch: match ? {
          customerIdList: Array.isArray(match.customerIdList) ? match.customerIdList.map(String) : [],
          customerNickName: Array.isArray(match.customerNickName) ? match.customerNickName.map(String) : splitNickNames(customerNickName),
          matchList: (Array.isArray(match.matchList) ? match.matchList : []).map(item => ({
            customerNickName: String(item?.customerNickName || "").trim(),
            id: String(item?.id || "").trim(),
            customerCode: String(item?.customerCode || "").trim(),
            customerName: String(item?.customerName || "").trim(),
            nickName: String(item?.nickName || "").trim(),
            matchType: String(item?.matchType || "").trim()
          })),
          unmatchedList: Array.isArray(match.unmatchedList) ? match.unmatchedList.map(String) : []
        } : null,
        statistics: {
          total: Number(stats?.total) || 0,
          statusCountList,
          error: String(stats?.error || "").trim()
        },
        // page：当前页 / 总页数 / 总条数 / 是否还有下一页
        page: {
          pageNum: Number(data?.page?.pageNum) || 1,
          pageSize: Number(data?.page?.pageSize) || 10,
          totalCount: Number(data?.page?.totalCount ?? data?.summary?.totalCount) || declarations.length,
          totalPages: Number(data?.page?.totalPages) || 1,
          hasNext: data?.page?.hasNext === true,
          hasPrev: data?.page?.hasPrev === true,
          paged: data?.page?.paged !== false
        }
      };
    }
  };
}
