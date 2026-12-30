// 通用 MCP 客户端（Streamable HTTP · JSON-RPC 2.0）——13 个 TMS 服务共用一套传输。
//
// 依据：接口/需求清单和对应接口文档/ 下 13 份文档，以及 接口/agent_token客户端接口文档.md。
// 边界（改之前先看）：
//   1. 所有服务都是 POST <服务地址>，JSON-RPC 2.0 的 tools/call；每个工具的 arguments 必须带
//      四个用户参数（mcp_key / nickname / username / role）。空值这里先拦，不把缺参请求打到上游。
//   2. mcp_key 只在服务端流转：本模块不接受、也不返回任何给浏览器的凭证。
//   3. 上游失败一律原样抛出（带 msg），绝不编造文件、列表或回执。
//   4. 文件类结果（zip/base64）原样返回，由调用方决定存哪儿、怎么下发。

import { TMS_KEY_EXPIRED, isTmsKeyExpired } from "./_tms-auth-error.mjs";

const PROTOCOL_VERSION = "2025-06-18";

export class TmsMcpError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "TmsMcpError";
    this.code = code;
    this.details = details;
  }
}

function normalizeUser(user = {}) {
  return {
    mcp_key: String(user.mcpKey ?? user.mcp_key ?? "").trim(),
    nickname: String(user.nickname ?? "").trim(),
    username: String(user.username ?? "").trim(),
    role: String(user.role ?? "").trim()
  };
}

function parseSse(raw) {
  let last = null;
  for (const line of String(raw || "").split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const text = line.slice(5).trim();
    if (!text || text === "[DONE]") continue;
    try { last = JSON.parse(text); } catch { /* 坏行跳过 */ }
  }
  if (!last) throw new TmsMcpError("TMS_INVALID_RESPONSE", "上游返回了无法解析的 SSE 数据");
  return last;
}

function unwrapBusiness(payload, toolName) {
  let value = payload?.result ?? payload;
  if (Array.isArray(value?.content)) {
    const textPart = value.content.find(part => part?.type === "text")?.text ?? value.content[0]?.text;
    if (value.isError && !textPart) throw new TmsMcpError("TMS_TOOL_ERROR", `上游 ${toolName} 返回错误`);
    try { value = JSON.parse(textPart); }
    catch {
      // 上游用纯文本报参数错误（FastMCP 的校验信息），把原文带出来，否则客服只看到「非 JSON」
      const raw = String(textPart || "").replace(/\s+/g, " ").trim().slice(0, 300);
      throw new TmsMcpError("TMS_INVALID_RESPONSE", raw ? `上游 ${toolName} 说：${raw}` : `上游 ${toolName} 返回了空内容`);
    }
  }
  if (payload?.error) throw new TmsMcpError("TMS_JSONRPC_ERROR", String(payload.error.message || "JSON-RPC 错误"), { error: payload.error });
  if (!value || typeof value !== "object") throw new TmsMcpError("TMS_INVALID_RESPONSE", `上游 ${toolName} 返回了空结果`);
  if (Number(value.code) !== 1) {
    const message = String(value.msg || `上游 ${toolName} 返回 code=${value.code}`);
    if (isTmsKeyExpired(message, value.data)) throw new TmsMcpError(TMS_KEY_EXPIRED, `TMS 授权已失效（上游：${message}）`, { upstream_message: message });
    const details = value.data && typeof value.data === "object" && Array.isArray(value.data.missing_fields)
      ? { missing_fields: value.data.missing_fields } : {};
    throw new TmsMcpError("TMS_BUSINESS_ERROR", message, details);
  }
  return value.data;
}

// 一个服务一个实例，实例内部保持 Mcp-Session-Id（同一服务连续调用不用重复握手）。
export function createTmsMcpClient({ baseUrl, path, timeoutMs = 30000, fetchImpl = globalThis.fetch } = {}) {
  const endpoint = `${String(baseUrl).replace(/\/+$/, "")}${path}`;
  const healthUrl = `${endpoint}/health`;
  let sessionId = "";
  let nextId = 0;

  async function request(body, headers = {}, limit = timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const raw = await response.text();
      const sid = response.headers.get("mcp-session-id") || "";
      if (sid) sessionId = sid;
      const isSse = (response.headers.get("content-type") || "").includes("text/event-stream");
      let payload;
      if (isSse) payload = parseSse(raw);
      else {
        try { payload = JSON.parse(raw); }
        catch { throw new TmsMcpError("TMS_INVALID_RESPONSE", `上游返回了非 JSON 数据（HTTP ${response.status}）`, { httpStatus: response.status }); }
      }
      if (!response.ok) throw new TmsMcpError("TMS_UPSTREAM_ERROR", payload?.error?.message || `上游 HTTP ${response.status}`, { httpStatus: response.status });
      return payload;
    } catch (error) {
      if (error?.name === "AbortError") throw new TmsMcpError("TMS_TIMEOUT", `接口超时（${Math.round(limit / 1000)}s 无响应）`);
      if (error instanceof TmsMcpError) throw error;
      throw new TmsMcpError("TMS_UNAVAILABLE", `接口连不上：${error?.message || error}`);
    } finally { clearTimeout(timer); }
  }

  // 通知类请求没有 id、上游不回消息：拿到响应头就断开（上游会把 SSE 挂住不关）。
  async function notify(body, headers = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify(body), signal: controller.signal
      });
    } catch { /* 通知失败不影响后续 */ }
    finally { clearTimeout(timer); controller.abort(); }
  }

  async function handshake() {
    if (sessionId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method: "initialize", params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "tscb-cs-agent", version: "1.0.0" } } }),
        signal: controller.signal
      });
      sessionId = response.headers.get("mcp-session-id") || sessionId;
    } catch { /* 有的服务不需要握手，直接往下走 */ }
    finally { clearTimeout(timer); controller.abort(); }
    if (sessionId) await notify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }, { "Mcp-Session-Id": sessionId });
  }

  return {
    async health() {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const response = await fetchImpl(healthUrl, { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal });
        const body = JSON.parse(await response.text() || "{}");
        return { ok: Number(body?.code) === 1, service: body?.data?.service || "", version: body?.data?.version || "" };
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      } finally { clearTimeout(timer); }
    },

    // 调一个工具：args 只放业务参数，用户参数在这里统一补。
    async callTool(tool, args, user, overrideMs = 0) {
      const userParams = normalizeUser(user);
      const missing = Object.entries(userParams).filter(([, v]) => !v).map(([k]) => k);
      if (missing.length) throw new TmsMcpError("TMS_USER_PARAMS_MISSING", `缺用户参数：${missing.join("、")}`);
      const attempt = async () => {
        await handshake();
        const headers = sessionId ? { "Mcp-Session-Id": sessionId, "MCP-Protocol-Version": PROTOCOL_VERSION } : {};
        const payload = await request({
          jsonrpc: "2.0", id: ++nextId, method: "tools/call",
          params: { name: tool, arguments: { ...userParams, ...(args || {}) } }
        }, headers, overrideMs || timeoutMs);
        return unwrapBusiness(payload, tool);
      };
      try {
        return await attempt();
      } catch (error) {
        // 上游 MCP 会话过期是常态（长时间不调用）；丢掉旧 session 重新握手再来一次
        const message = String(error?.message || error);
        if (!/session not found|invalid session|session expired|会话(已)?失效/i.test(message)) throw error;
        sessionId = "";
        return await attempt();
      }
    }
  };
}
