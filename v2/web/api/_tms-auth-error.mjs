// 三套 TMS 接口的「凭证失效」判据（下单模板 8800 / 报关资料 8801 / 报关标识 8802 共用这一份）。
//
// 为什么要这个文件：
//   `code=0` 是上游「一切失败」的统一码，不是「key 掉了」的专用信号。实测文档里 code=0 至少覆盖：
//     ① 用户参数缺失（data.missing_fields）；② 业务参数为空（运单号空、提单号与时间缺一个）；
//     ③ mcp_key 格式不正确；④ 模板文件不存在／模板获取失败；⑤ 健康检查不健康（HTTP 503）；
//     ⑥ 报关资料某批查询失败（其余批次照常返回）。
//   如果一律按「弹重新登录」，客服会为缺参、为对方服务挂了、为业务参数错误反复重输密码，
//   输完还是 code=0，比不弹更糟。
//
// 判据（两条同时满足才算凭证失效）：
//   ① msg 提到凭证类词（mcp_key / 授权 / 凭证 / token / 登录 / 鉴权）；
//   ② msg 带失效类词（过期 / 失效 / 无效 / 不正确 / 错误 / 非法 / bad / invalid / expired / unauthorized）。
// 反向护栏（命中即判「不是凭证问题」）：
//   · data.missing_fields 存在，或 msg 说「参数不完整／未传入或为空值」——这是我们自己四个用户参数没传全；
//   · 只是业务参数为空（msg 里没有凭证类词）。
//
// 判成凭证失效之后：客户端抛 TMS_KEY_EXPIRED → 服务端作废本地授权（/tms/status 立刻回 false）
// → 前端「重新连接 TMS」按钮可点。只有上游明确说凭证坏了才走这条路，其他失败原样回 msg。

export const TMS_KEY_EXPIRED = "TMS_KEY_EXPIRED";

const CREDENTIAL = /mcp[_\s-]?key|授权|凭证|token|登录|鉴权/i;
const INVALID = /过期|失效|无效|不正确|错误|非法|不合法|bad|invalid|expire|unauthor/i;
const SELF_PARAM = /参数不完整|参数不能为空|未传入或为空值|missing_fields/i;

// 前提条件：调用本函数处已经在传输层确认过 HTTP 2xx。
//   三套客户端（_customs-client / _order-template-client / _customs-label-client）的 call() 都是
//   「先取 raw → 解析 → `if (!response.ok) throw TMS_UPSTREAM_ERROR` → 才 return payload」，
//   unwrapBusiness 于是只可能拿到 2xx 的 body。所以这里不重复判 HTTP：
//   非 2xx（502/503/网关错误页）在到达这里之前就已经变成 TMS_UPSTREAM_ERROR 了，
//   健康检查那条 503 + code=0 也只用来算 ok:false，根本不进 unwrapBusiness。
//   判据因此就是「HTTP 2xx ＋ code=0 ＋ msg 同时命中凭证词与失效词」——三个条件缺一不可。
export function isTmsKeyExpired(message, data) {
  if (data && typeof data === "object" && Array.isArray(data.missing_fields)) return false;
  const text = String(message || "");
  if (!text || SELF_PARAM.test(text)) return false;
  return CREDENTIAL.test(text) && INVALID.test(text);
}
