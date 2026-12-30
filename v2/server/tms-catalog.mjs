// 给模型看的「工具目录」：13 个服务 / 48 个工具的用途与参数。
//
// 这份目录是"模型选工具"的唯一依据：模型只能从这里挑，挑不到就老老实实回答知识题。
// 字段：s=服务键（对应 tms-services.mjs）、t=工具名、d=一句话用途、a=参数样板、k=返回形态
//   k: file=给文件  text=查一条能一句话说完的  list=多条  write=会改数据（必须先要允许）
export const TOOL_CATALOG = [
  // 8800 下单模板 / 下单指引
  { s: "templates", t: "get_template_list", d: "列出全部下单模板类型与文件名", a: {}, k: "list" },
  { s: "templates", t: "get_template", d: "按类型下发下单模板文件", a: { template_type: "同行版｜海外仓版｜私人地址版｜FBA地址版｜沃尔玛地址版" }, k: "file" },
  { s: "templates", t: "get_order_guide_list", d: "列下单指引文件清单", a: {}, k: "list" },
  { s: "templates", t: "get_order_guide", d: "下发下单指引 PDF", a: { order_guide: "可选，指引名称" }, k: "file" },
  { s: "templates", t: "pre_check_customer_invoice", d: "预检客户下单发票（需要 Excel base64）", a: { file_content: "Excel 的 base64" }, k: "text" },

  // 8801 报关资料 / 报关件信息
  { s: "customs", t: "get_customs_documents", d: "下报关资料包（压缩包）与报关流程文本", a: {}, k: "file" },
  { s: "customs", t: "get_customs_documents_list", d: "列报关资料清单（有哪些资料、多大）", a: {}, k: "list" },
  { s: "customs", t: "get_customs_information", d: "查某票报关件信息（状态、运单、操作日志）", a: { wayBillNoList: "运单号，多个用逗号", customerNoList: "客户单号", customerNickName: "客户名称" }, k: "text" },

  // 8802 报关标识
  { s: "label", t: "wayBillNo", d: "按运单号查报关状态与「单独报关」标识", a: { wayBillNoList: "运单号" }, k: "text" },
  { s: "label", t: "ladingBillNo_pickingTime", d: "按提单号＋拣货时间查报关标识", a: { ladingBillNoList: "提单号", pickingStartTime: "YYYY-MM-DD", pickingEndTime: "YYYY-MM-DD" }, k: "list" },
  { s: "label", t: "add_label", d: "给运单加「单独报关」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },
  { s: "label", t: "remove_label", d: "去掉运单的「单独报关」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },

  // 8803 审核发票
  { s: "review", t: "wayBill_keyWordList", d: "按单号查审核标识是否已打", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "review", t: "wayBill_orderCreateTime", d: "按下单时间区间查审核情况（会自动按天分段并发查，几天范围要等几十秒到一两分钟）", a: { orderCreateStartTime: "YYYY-MM-DD", orderCreateEndTime: "YYYY-MM-DD（成对传；都不传=查全部）" }, k: "list" },

  // 8804 轨迹 / POD
  { s: "tracking", t: "get_wayBillRoute", d: "查运单轨迹与最新节点", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "tracking", t: "get_POD", d: "取签收证明 POD/PRO 文件", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },

  // 8805 保险费
  { s: "insurance", t: "get_insurance_fee", d: "查运单已发生的保险费金额", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },

  // 8806 打印标签
  { s: "courier", t: "get_LabelZip", d: "下发快递单标签 zip", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },
  { s: "courier", t: "get_printBillTab", d: "下发系统标签 zip", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },

  // 8807 发数据
  { s: "senddata", t: "get_transfer_number", d: "导出货箱转单号", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },
  { s: "senddata", t: "get_wayBill_packBox", d: "导出货箱明细", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },
  { s: "senddata", t: "get_wayBill_service_side", d: "导出服务方信息", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },
  { s: "senddata", t: "get_wayBill_transfer_number", d: "导出转单号", a: { keyWordList: "运单号/FBA/客户单号" }, k: "file" },
  { s: "senddata", t: "get_cost_label", d: "查成本标签与财务流水状态", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "senddata", t: "add_label", d: "加「配载转快递派」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },
  { s: "senddata", t: "remove_label", d: "去掉「配载转快递派」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },

  // 8808 基础费用
  { s: "basicfee", t: "remove_label", d: "去掉运单「超品名」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },
  { s: "basicfee", t: "add_internal_note", d: "给运单批量加内部备注", a: { keyWordList: "运单号/FBA/客户单号", innerRemark: "备注内容" }, k: "write" },
  { s: "basicfee", t: "check_labeling_fee", d: "查运单贴标费明细", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },

  // 8809 报关回传
  { s: "customsreturn", t: "check_customs_declaration", d: "查报关件摘要（是否已回传）", a: { wayBillNo: "运单号", internalCustomsNo: "内部报关单号" }, k: "text" },
  { s: "customsreturn", t: "download_attachment", d: "下载报关底单/提单附件", a: { wayBillNo: "运单号", internalCustomsNo: "内部报关单号" }, k: "file" },

  // 8810 取消与退件
  { s: "cancelreturn", t: "check_waybills", d: "查运单是否可取消/已取消", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "cancelreturn", t: "cancellation_waybills", d: "取消（作废）运单", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },
  { s: "cancelreturn", t: "reorder_waybills", d: "重新下单", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },
  { s: "cancelreturn", t: "domestic_returned", d: "发起国内退件", a: { wayBillNoList: "运单号", consumerNo: "客户单号/FBA", problemNo: "问题件号", consumerName: "客户名称", serviceType: "渠道", remarks: "退件原因" }, k: "write" },
  { s: "cancelreturn", t: "check_domestic_returned", d: "查国内退件记录与进度", a: { wayBillNoList: "运单号", consumerNo: "客户单号/FBA", problemNo: "问题件号", consumerName: "客户名称", serviceType: "渠道" }, k: "text" },
  { s: "cancelreturn", t: "domestic_returned_terminate", d: "终止国内退件", a: { wayBillNoList: "运单号", consumerNo: "客户单号/FBA", problemNo: "问题件号", consumerName: "客户名称", serviceType: "渠道", remarks: "终止原因" }, k: "write" },

  // 8811 货箱与偏远
  { s: "cargobox", t: "check_labels_remote", d: "查运单标识/是否偏远地址/财务流水", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "cargobox", t: "check_cargo_box", d: "查运单装箱明细（几个箱、箱号）", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "cargobox", t: "delete_pack_box", d: "删除货箱（少报箱场景）", a: { wayBillList: "数组：每个运单含 boxQuantity 与 packBoxVoList（货箱的 wayBillId、id）" }, k: "write" },
  { s: "cargobox", t: "add_label", d: "加「私人地址」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },
  { s: "cargobox", t: "remove_label", d: "去掉「私人地址」标识", a: { keyWordList: "运单号/FBA/客户单号" }, k: "write" },

  // 8812 改基础 / 申报
  { s: "basicdeclare", t: "check_basic_information", d: "查运单基础信息（收件人/电话/地址）", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "basicdeclare", t: "check_addr_lib", d: "查地址库（按地址编码或邮编）", a: { addrCode: "地址编码", postCode: "邮编" }, k: "text" },
  { s: "basicdeclare", t: "check_declare_information", d: "查运单申报信息（品名/数量/申报价）", a: { keyWordList: "运单号/FBA/客户单号" }, k: "text" },
  { s: "basicdeclare", t: "change_basic_information", d: "改运单基础信息（收件人/电话/地址）", a: { wayBillList: "数组：check_basic_information 的返回整份传回，改其中字段" }, k: "write" },
  { s: "basicdeclare", t: "change_declare_information", d: "改运单申报信息", a: { wayBillList: "数组：check_declare_information 的返回整份传回，改其中字段" }, k: "write" },
  { s: "basicdeclare", t: "change_goods_image", d: "上传货物图片到 OSS", a: { image_base64: "图片 base64" }, k: "write" }
];

export const CATALOG_BY_TOOL = new Map(TOOL_CATALOG.map(item => [`${item.s}/${item.t}`, item]));

// 给模型看的紧凑目录文本（一行一个工具，省 token）
// 「模式提示」：这些接口的结果有固定套路，模型容易按字面理解答偏（截图里那三类问题都出在这）。
// 提示会印在目录里（选工具时看得到），也会在拿到结果后交给复述模型（决定怎么说话）。
export const TOOL_HINTS = {
  "templates/get_template_list":
    "客户只是笼统说「下单模板/模板发我一份」时别调本接口——直接用 get_template 传 私人地址版 发通用模板；只有客户问「都有哪些模板」时才列清单。",
  "templates/get_template":
    "返回就是文件。客户只回一个类型词（非FBA / 非FBA的 / 沃尔玛 / 同行 / 私人地址）时直接调，不要反问确认；非FBA、私人地址、海外仓都是 私人地址版 那一份通用模板。",
  "templates/get_order_guide_list":
    "客户说「下单指引怎么走、步骤是什么」要的是流程说明，用知识回答；只有明确要 PDF 才调本接口。",
  "templates/get_order_guide":
    "客户明确要指引文件才调；要流程步骤就先按知识说四步，别只丢一个 PDF。指引只有一份，直接不传 order_guide 调最稳。",
  "customs/get_customs_documents_list":
    "客户要资料包时直接调 get_customs_documents 发压缩包，先列清单会让客户再问一次。",
  "tracking/get_POD":
    "客户问「签收了没 / 到哪了」是查轨迹（get_wayBillRoute）；要签收证明文件才调 POD。",
  "label/wayBillNo":
    "结果里「是否已打单独报关标识」要给明确的是/否，别只说「查到了」。"
};

export function hintFor(service, tool) {
  return TOOL_HINTS[`${service}/${tool}`] || "";
}

export function catalogText() {
  return TOOL_CATALOG.map(item => {
    const args = Object.keys(item.a || {}).length ? ` 参数：${Object.entries(item.a).map(([k, v]) => `${k}=${v}`).join("；")}` : " 无参数";
    const hint = TOOL_HINTS[`${item.s}/${item.t}`];
    return `- ${item.s}/${item.t}｜${item.d}｜${args}｜返回：${item.k}${hint ? `｜提示：${hint}` : ""}`;
  }).join("\n");
}
