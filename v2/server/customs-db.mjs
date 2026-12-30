// 报关本地库（按 mcp_key 隔离）：客户名称／客户编号／运单号 的对应关系与上一次查到的结果。
//
// 设计口径（改之前先看）：
//   1. 每个 mcp_key 一个分区：不同账号看到的客户不同，绝不能串；
//   2. 第一次调用慢（接口要跑 TMS 统计+查询，实测 12~55 秒）没关系，结果一律落库；
//   3. 之后的查询一律「先返回本地兜底，再同步去上游刷新」，页面先有内容再自动更新；
//   4. 只做缓存，不做权威：上游没返回过的东西不许编，也不拿别的 mcp_key 的数据顶。
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DB_FILE = resolve(process.env.CUSTOMS_DB_FILE || "storage/customs-db.json");
const MAX_WAYBILLS = 5000;
const MAX_CUSTOMERS = 3000;

export const dbFile = DB_FILE;

export function mcpPartition(mcpKey) {
  return createHash("sha256").update(String(mcpKey || "")).digest("hex").slice(0, 16);
}

export async function readDb() {
  try {
    const parsed = JSON.parse(await readFile(DB_FILE, "utf8"));
    if (!parsed || typeof parsed !== "object") return { version: 1, partitions: {} };
    return { version: 1, partitions: parsed.partitions || {} };
  } catch { return { version: 1, partitions: {} }; }
}

export async function writeDb(db) {
  await mkdir(dirname(DB_FILE), { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(db), "utf8");
  await rename(tmp, DB_FILE);
}

function partitionOf(db, mcpKey) {
  const key = mcpPartition(mcpKey);
  if (!db.partitions[key]) db.partitions[key] = { customers: {}, waybills: {}, keywords: {}, updatedAt: "" };
  return db.partitions[key];
}

function trimMap(map, limit) {
  const entries = Object.entries(map || {}).sort((a, b) => String(b[1]?.updatedAt || "").localeCompare(String(a[1]?.updatedAt || "")));
  return Object.fromEntries(entries.slice(0, limit));
}

const clean = value => String(value || "").trim();

// 一次上游查询的结果落库。
// 注意两套编号：matchList 给的是 TMS 客户编码（customerCode，如 100319），
// declarations 里的 consumerNos 是报关系统里的客户编号（如 4293433WFB）；
// 两者用「客户名称」对上——matchList.nickName 就是 declarations.customerName（如 广州沃芙）。
// 所以客户记录两个编号都存，查询时优先用能做到报关查询的那个（consumerNos）。
export function upsertQueryResult(db, mcpKey, { declarations = [], customerMatch = null, keyword = "" } = {}) {
  if (!mcpKey) return false;
  const part = partitionOf(db, mcpKey);
  const at = new Date().toISOString();
  let changed = false;

  const byName = new Map();
  for (const [key, item] of Object.entries(part.customers || {})) {
    if (item?.name) byName.set(item.name, key);
  }
  const findKeyForName = name => byName.get(clean(name)) || "";

  // ① 昵称匹配结果：先落一份（只有 TMS 客户编码，可能还没有报关客户编号）
  for (const item of customerMatch?.matchList || []) {
    const nick = clean(item.nickName) || clean(item.customerName);
    if (!nick) continue;
    const existKey = findKeyForName(nick);
    const key = existKey || `tms:${clean(item.customerCode) || nick}`;
    const prev = part.customers[key] || {};
    part.customers[key] = {
      ...prev,
      key,
      name: nick,
      nickName: nick,
      tmsCode: clean(item.customerCode) || prev.tmsCode || "",
      id: clean(item.id) || prev.id || "",
      matchType: clean(item.matchType) || prev.matchType || "",
      updatedAt: at
    };
    byName.set(nick, key);
    changed = true;
  }

  // ② 报关件结果：客户名称 + consumerNos（这才是有报关数据的那个编号）
  for (const item of declarations) {
    const name = clean(item.customerName);
    const code = clean((item.consumerNos || [])[0]);
    if (name) {
      const existKey = findKeyForName(name);
      const key = code || existKey || `name:${name}`;
      const prev = part.customers[key] || {};
      if (existKey && existKey !== key) delete part.customers[existKey];
      part.customers[key] = { ...prev, key, name, nickName: name, code: code || prev.code || "", tmsCode: prev.tmsCode || "", id: prev.id || "", updatedAt: at };
      byName.set(name, key);
      changed = true;
    }
    for (const no of (item.wayBillNos || []).map(clean).filter(Boolean)) {
      part.waybills[no] = {
        no,
        customerKey: code || `name:${name}`,
        customerNo: code,
        customerName: name,
        internalCustomsNo: clean(item.internalCustomsNo),
        customsStatus: clean(item.customsStatus),
        createByTime: clean(item.createByTime),
        updatedAt: at
      };
      changed = true;
    }
  }

  if (keyword) part.keywords[clean(keyword)] = { at, count: (customerMatch?.matchList || []).length };
  if (changed) {
    part.customers = trimMap(part.customers, MAX_CUSTOMERS);
    part.waybills = trimMap(part.waybills, MAX_WAYBILLS);
    part.updatedAt = at;
  }
  return changed;
}

// 本地搜客户：昵称 / 名称 / 两个编号 任一包含即命中（与接口 contains 口径一致）。
export function searchCustomersLocal(db, mcpKey, keyword) {
  const part = db.partitions[mcpPartition(mcpKey)];
  if (!part) return [];
  const wanted = clean(keyword).toLowerCase();
  const list = Object.values(part.customers || {});
  if (!wanted) return list.slice(0, 20);
  return list
    .filter(item => [item.nickName, item.name, item.code, item.tmsCode].some(value => clean(value).toLowerCase().includes(wanted)))
    .sort((a, b) => {
      const score = item => (clean(item.nickName).toLowerCase() === wanted ? 2 : clean(item.code) ? 1 : 0);
      return score(b) - score(a);
    })
    .slice(0, 50);
}

export function findWaybillLocal(db, mcpKey, waybillNo) {
  const part = db.partitions[mcpPartition(mcpKey)];
  if (!part) return null;
  return part.waybills?.[clean(waybillNo)] || null;
}

export function findCustomerLocal(db, mcpKey, { code = "", nick = "" } = {}) {
  const part = db.partitions[mcpPartition(mcpKey)];
  if (!part) return null;
  const customers = Object.values(part.customers || {});
  const wantedCode = clean(code);
  if (wantedCode) {
    const hit = customers.find(item => clean(item.code) === wantedCode || clean(item.tmsCode) === wantedCode);
    if (hit) return hit;
  }
  const wantedNick = clean(nick).toLowerCase();
  if (wantedNick) {
    return customers.find(item => clean(item.nickName).toLowerCase() === wantedNick)
      || customers.find(item => clean(item.nickName).toLowerCase().includes(wantedNick))
      || null;
  }
  return null;
}

// 本地库中某客户名下的运单（最多 limit 条）
export function listWaybillsByCustomer(db, mcpKey, customer, limit = 10) {
  const part = db.partitions[mcpPartition(mcpKey)];
  if (!part || !customer) return [];
  const keys = new Set([customer.key, customer.code, `name:${customer.name}`].filter(Boolean));
  return Object.values(part.waybills || {})
    .filter(item => keys.has(item.customerKey) || (customer.code && item.customerNo === customer.code))
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .slice(0, limit);
}

export function partitionStats(db, mcpKey) {
  const part = db.partitions[mcpPartition(mcpKey)];
  if (!part) return { customers: 0, waybills: 0, updatedAt: "" };
  return { customers: Object.keys(part.customers || {}).length, waybills: Object.keys(part.waybills || {}).length, updatedAt: part.updatedAt || "" };
}
