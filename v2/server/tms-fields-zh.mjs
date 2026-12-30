// 接口字段 → 中文名（2026-12-10，客服反馈「回答里把英文翻译成中文」）。
// 口径：字段名一律给中文；确实需要原名的在括号里保留（`运单状态（wayStatusName）`）。
// 这份表按 13 篇接口文档的返回字段整理，新增字段随时补；查不到就用原名，绝不瞎猜含义。
export const FIELD_ZH = {
  // 通用外壳
  code: "返回码", msg: "提示信息", data: "返回数据", message: "提示信息",
  missing_fields: "缺失的参数", mcp_key: "mcp_key", nickname: "昵称", username: "账号", role: "角色",
  // 运单
  wayBillNo: "运单号", wayBillNoList: "运单号列表", wayBillList: "运单列表", wayNo: "运单号",
  wayStatusName: "运单状态", wayStatus: "运单状态", extOrderNoList: "外部单号",
  consumerName: "客户名称", consumerShowName: "客户名称", customerName: "客户名称",
  consumerNo: "客户单号", consumerNos: "客户单号列表", consumerNoList: "客户单号列表",
  serviceTypeName: "服务名称", serviceTypeNameList: "服务名称列表", serviceType: "服务（渠道）",
  pickingTime: "拣货时间", pickingStartTime: "拣货开始时间", pickingEndTime: "拣货结束时间",
  orderCreateTime: "下单时间", orderCreateStartTime: "下单开始时间", orderCreateEndTime: "下单结束时间",
  keyWordList: "关键字", customerNickName: "客户昵称", customerIdList: "客户 ID 列表",
  // 报关
  internalCustomsNo: "内部报关单号", customsStatusName: "报关状态", customsStatus: "报关状态代码",
  customsDeclareNameList: "报关方式列表", forecastPlanName: "预报计划名称", forecastPlan: "预报计划",
  // 文件类
  file_name: "文件名", file_content: "文件内容", file_size: "文件大小", encoding: "编码方式",
  idCount: "报关件数量", file_path: "文件路径", file_sha256: "文件校验值", template_type: "模板类型",
  template_name: "模板名称", order_guide: "指引名称",
  // 货箱
  boxQuantity: "箱数", packBoxVoList: "货箱明细", deletePackBoxVoList: "已删除的货箱",
  packBoxNo: "箱号", number: "序号", goodsWarehouse: "货物所在仓", boxStatusName: "货箱状态",
  wayBillId: "运单 ID", id: "ID", checkResult: "校验结果",
  // 标识 / 偏远 / 财务
  wayBillIdentityClassList: "运单标识列表", isRemote: "是否偏远",
  financialTransactionStatus: "财务流水状态", identityClassId: "标识 ID", identityClassName: "标识名称",
  add_success: "加标识是否成功", remove_success: "去标识是否成功",
  add_fail_reason: "加标识失败原因", remove_fail_reason: "去标识失败原因", failReason: "失败原因",
  // 退件 / 取消
  isCreateSuccess: "发起退件是否成功", createFailReason: "发起退件失败原因",
  isTerminateSuccess: "终止退件是否成功", terminateFailReason: "终止退件失败原因",
  isCancelSuccess: "取消是否成功", cancelFailReason: "取消失败原因",
  isReorderSuccess: "重新下单是否成功", reorderFailReason: "重新下单失败原因",
  problemNo: "问题件号", domesticReturnStatus: "退件状态", lastPointRemark: "最新节点备注",
  deptName: "部门", createByTime: "创建时间", remarks: "备注", innerRemark: "内部备注",
  // 轨迹 / POD
  wayBillRouteList: "轨迹节点", routeContent: "节点内容", routeTime: "节点时间",
  transportStatus: "运输状态", routeList: "轨迹节点", trackList: "轨迹节点",
  // 费用
  wayBillReceivableList: "费用明细", amount: "金额", totalAmount: "合计金额", receivableAmount: "应收金额",
  feeUnit: "计费单位", categoryTotalFee: "该类费用合计", accountUnitName: "结算单位",
  // 预检 / 申报
  isPassed: "预检是否通过", errorCount: "错误条数", warningCount: "提示条数",
  errors: "错误明细", warnings: "提示明细", skipped: "是否跳过校验", fileSize: "文件字节数",
  goodsPropList: "商品属性", jobNumber: "作业号", pickupNo: "提货单号"
};

/** 字段名 → 中文；查不到就返回原名（不猜）。wantRaw=true 时给「中文（原名）」。 */
export function zhField(field, { wantRaw = false } = {}) {
  const name = String(field || "");
  const zh = FIELD_ZH[name] || FIELD_ZH[name.replace(/_/g, "")] || "";
  if (!zh) return name;
  if (!wantRaw || zh === name) return zh;
  return `${zh}（${name}）`;
}

/** 布尔值 → 是/否（接口返回 true/false，客服看的是「是/否」）。 */
export const zhBool = value => (value === true ? "是" : value === false ? "否" : String(value ?? ""));
