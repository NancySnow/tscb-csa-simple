import { traceTool } from './agent-audit.mjs';
// 13 个 TMS MCP 服务的登记表 + 统一调用入口。
//
// 依据：接口/需求清单和对应接口文档/20261030-2-MCP需求清单.xlsx 与同目录 13 份接口文档。
// 端口、路径、工具名一一对应文档；对不上就以文档为准，别在这里自行发明。
//
// 用法：
//   const result = await callTool("customs", "get_customs_documents", {}, user);
//   result 就是文档里说的 data（已剥掉 code/msg 外壳）。

import { createTmsMcpClient, TmsMcpError } from "../web/api/_tms-mcp-client.mjs";

const HOST = process.env.TMS_HOST || "innov.tiansheng.lan";

export const TMS_SERVICES = {
  templates:      { port: 8800, path: "order-templates",                    name: "系统下单模板、下单指引" },
  customs:        { port: 8801, path: "customs-declaration-process",        name: "报关流程资料、报关进度" },
  label:          { port: 8802, path: "customs-label",                      name: "报关标识查询" },
  review:         { port: 8803, path: "review-invoice",                     name: "运单审核发票查询" },
  tracking:       { port: 8804, path: "track-shipment-status",              name: "运单轨迹与POD查询" },
  insurance:      { port: 8805, path: "price-protection-process",           name: "保价处理、保险费查询" },
  courier:        { port: 8806, path: "check-courier-waybill",              name: "打印标签" },
  senddata:       { port: 8807, path: "send-data",                          name: "发数据（运单数据导出）" },
  basicfee:       { port: 8808, path: "basic-fee",                          name: "基础费用" },
  customsreturn:  { port: 8809, path: "customs-declaration-return",         name: "报关回传" },
  cancelreturn:   { port: 8810, path: "cancellation-returns-waybills",      name: "取消与退件" },
  cargobox:       { port: 8811, path: "cargo-box-and-remote",               name: "货箱与偏远标识" },
  basicdeclare:   { port: 8812, path: "change-basic-declare",               name: "修改基础和申报信息" }
};

// 每个服务一个客户端实例（各自保持 session，不串）
const clients = new Map();
function clientOf(key) {
  const svc = TMS_SERVICES[key];
  if (!svc) throw new TmsMcpError("TMS_UNKNOWN_SERVICE", `没有这个服务：${key}`);
  if (!clients.has(key)) {
    clients.set(key, createTmsMcpClient({
      baseUrl: `http://${HOST}:${svc.port}`,
      path: `/v1/customer-service/${svc.path}`,
      timeoutMs: Number(process.env.TMS_TIMEOUT_MS || 30000)
    }));
  }
  return clients.get(key);
}

export function serviceUrl(key) {
  const svc = TMS_SERVICES[key];
  return svc ? `http://${HOST}:${svc.port}/v1/customer-service/${svc.path}` : "";
}

// 统一调用：serviceKey + 工具名 + 业务参数 + 登录用户（含 mcpKey）
export async function callTool(serviceKey, tool, args, user, timeoutMs = 0) {
  return traceTool(serviceKey, tool, args, () => clientOf(serviceKey).callTool(tool, args || {}, user, timeoutMs));
}

export async function healthOf(serviceKey) {
  return clientOf(serviceKey).health();
}

// 服务全量体检：给运维/自检用，一次看清 13 个服务谁没起来。
export async function healthAll() {
  const entries = await Promise.all(Object.keys(TMS_SERVICES).map(async key => [key, await healthOf(key)]));
  return entries.map(([key, value]) => ({ key, ...TMS_SERVICES[key], ...value }));
}
