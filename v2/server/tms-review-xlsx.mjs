// 8803「按下单时间查审核」的结果 → Excel（两个 sheet：已审核 / 未审核）
//
// 为什么不用文字把字段念一遍：一票一行 9 个数值，客服要的是能贴进自己表里核对的账，
// 不是一个念不全的要点清单；原值块又太原始（英文 key、null），干脆给 xlsx。
//
// 列序 = 系统统计口径（2026-11-25 与客服确认），第一列运单号，后 9 列对应
// 运单统计面板上的中文名：箱数 / 客户实重 / 客户材积重 / 客户体积 /
// 收货实重 / 收货材积重 / 收费重（重量）/ 收费重（体积）/ 收货体积。

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// 与服务端已有做法一致：复用仓库自带的 SheetJS（网页端同一份文件），不额外装依赖
const XLSX = require(join(ROOT, "web/vendor/xlsx.full.min.js"));

// [列名, 上游字段]
export const REVIEW_COLUMNS = [
  ["运单号", "wayBillNo"],
  ["箱数", "boxCount"],
  ["客户实重", "customerWeight"],
  ["客户材积重", "customerVolumeWeight"],
  ["客户体积", "customerVolume"],
  ["收货实重", "realWeight"],
  ["收货材积重", "volumeWeight"],
  ["收费重（重量）", "tollWeightForKg"],
  ["收费重（体积）", "tollWeightForVolume"],
  ["收货体积", "volume"]
];

const isReviewed = row => Array.isArray(row?.wayBillIdentityClassList)
  && row.wayBillIdentityClassList.includes("已审核");

function sheetRows(rows) {
  const body = rows.map(row => REVIEW_COLUMNS.map(([, key]) => {
    const value = row?.[key];
    // null/undefined 留空格，别填 0：上游「没返回」和「真的是 0」是两件事
    return value === null || value === undefined ? "" : value;
  }));
  return [REVIEW_COLUMNS.map(([label]) => label), ...body];
}

function toSheet(rows) {
  const sheet = XLSX.utils.aoa_to_sheet(sheetRows(rows));
  sheet["!cols"] = REVIEW_COLUMNS.map(([label], index) => ({ wch: index === 0 ? 18 : Math.max(12, label.length * 2 + 4) }));
  return sheet;
}

// 返回 base64（可以直接交给 rememberFile 做成下载链接）
export function buildReviewWorkbookBase64(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const reviewed = list.filter(isReviewed);
  const pending = list.filter(row => !isReviewed(row));
  const book = XLSX.utils.book_new();
  // 两个 sheet 都要有：未审核 0 票就给一个只有表头的空表，客服一眼能看出「这次真的没有」
  XLSX.utils.book_append_sheet(book, toSheet(reviewed), "已审核");
  XLSX.utils.book_append_sheet(book, toSheet(pending), "未审核");
  return XLSX.write(book, { type: "base64", bookType: "xlsx" });
}

export function reviewFileName(args = {}) {
  const from = String(args?.orderCreateStartTime || "").trim();
  const to = String(args?.orderCreateEndTime || "").trim();
  const range = from && to && from !== to ? `${from}_${to}` : (from || to || "全部");
  return `审核标识_${range}.xlsx`;
}
