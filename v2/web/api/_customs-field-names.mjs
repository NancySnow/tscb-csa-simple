// 接口字段 key → 客服看得懂的中文名。
// 来源：报关预录单字段脑图（4 支 / 24 子类 / 188 叶子）里的「接口 key → 客服叫法」。
// 前端 MCP 卡片已整体下线，这份表现在只服务服务端字段匹配；要改直接改这里，别再找生成脚本。
export const CUSTOMS_FIELD_NAMES = {
  "confirmed": "已确认",
  "customsStatus": "报关状态",
  "declarationType": "报关方式",
  "internalCustomsNo": "内部报关单号",
  "splitPackBoxStatus": "拆分箱状态",
  "splitStatus": "拆分状态",
  "customerName": "客户名称",
  "customsBrokerAccountId": "报关行账号ID",
  "customsBrokerAccountName": "报关行",
  "domesticConsignor": "境内发货人",
  "foreignConsignee": "境外收货人",
  "productionSalesUnit": "生产销售单位",
  "customsDeclarationWayBillDtoList": "运单明细",
  "consumerNo": "客户单号",
  "packageCount": "件数",
  "serviceTypeName": "服务",
  "volume": "体积",
  "wayBillDeclareCode": "申报代码",
  "wayBillDeclareName": "申报代码名称",
  "wayBillNo": "运单号",
  "weight": "重量",
  "packBoxNoList": "箱号列表",
  "consumerNos": "客户单号汇总",
  "wayBillNoList": "运单号汇总",
  "infoWayBillCount": "明细件数",
  "infoWayBillVolume": "明细体积",
  "infoWayBillWeight": "明细重量",
  "wayBillCount": "运单数",
  "wayBillTotalCount": "系统件数",
  "wayBillTotalVolume": "系统体积",
  "wayBillTotalWeight": "系统重量",
  "addrDetailCodeList": "地址编码",
  "customsDeclareCodeList": "申报代码集",
  "customsDeclareNameList": "申报代码名称集",
  "forecastPlanName": "预报计划",
  "goodsWarehouseList": "所在站点",
  "loadBillNoList": "提单号",
  "postCodeList": "邮编",
  "serviceTypeNameList": "服务集",
  "shippingBillNumber": "提运单号",
  "customsDeclarationOfficialQuestionDtoList": "资料问题",
  "customsIdentifyVoList": "报关标识",
  "innerRemark": "内部备注",
  "inspectionRegistrationDtoList": "查验登记",
  "isSentAttachment": "已发附件",
  "preRecordGenerateFlag": "预录单已生成",
  "createById": "createById",
  "createByTime": "createByTime",
  "createByUser": "createByUser",
  "customerId": "customerId",
  "consumerId": "consumerId",
  "declarationHeadId": "declarationHeadId",
  "forecastPlanId": "forecastPlanId",
  "id": "id",
  "updateById": "updateById",
  "updateByTime": "updateByTime",
  "updateByUser": "updateByUser",
  "customsDeclarationInfoDto": "customsDeclarationInfoDto",
  "agentCode": "报关行代码",
  "agentCodeScc": "报关行信用代码",
  "agentName": "报关行名称",
  "contractAgreementNumber": "合同协议号",
  "customsDeclarationBillNo": "报关单号",
  "customsMaster": "主管海关",
  "customsNumber": "海关编号",
  "cutMode": "成交方式",
  "cutModeName": "成交方式名称",
  "declCiqCode": "申报单位代码",
  "declarationDate": "申报日期",
  "departurePort": "离境口岸",
  "departurePortName": "离境口岸名称",
  "englishGoodsName": "英文品名",
  "entryType": "报关单类型",
  "entryTypeName": "报关单类型名称",
  "flightNumberAbb": "航班号",
  "grossWeight": "报关毛重",
  "iePort": "进出境口岸",
  "iePortName": "进出境口岸名称",
  "licenseNo": "许可证号",
  "netWeight": "报关净重",
  "preShipmentMethod": "运输方式",
  "productName": "品名",
  "remark": "备注",
  "shippingAddress": "发货地址",
  "shippingMark": "唛头",
  "supervisionMode": "监管方式代码",
  "supervisionModeName": "监管方式",
  "trafMode": "运输方式代码",
  "trafModeName": "运输方式名称",
  "transactionMode": "成交方式代码",
  "transactionModeName": "成交方式",
  "transportVehicleName": "运输工具名称",
  "wrapType": "包装种类代码",
  "wrapTypeName": "包装种类",
  "customsDeclarationTitleDto": "报关单表头",
  "domesticConsignorCreditCode": "境内发货人信用代码",
  "domesticConsignorCustomsCode": "境内发货人海关编码",
  "productionSalesUnitCreditCode": "生产销售单位信用代码",
  "productionSalesUnitCustomsCode": "生产销售单位海关编码",
  "addPoxErrorTag": "加箱异常标记",
  "addrDetailCode": "地址编码",
  "cancelWayBillTag": "取消运单标记",
  "consumerName": "客户名称",
  "customsDeclarationDto": "customsDeclarationDto",
  "domesticReturnTag": "国内退回标记",
  "goodsWarehouse": "所在站点",
  "identifier": "报关标识",
  "loadBillNo": "提单号",
  "postCode": "邮编",
  "problemItemTag": "异常件标记",
  "removePoxErrorTag": "撤箱异常标记",
  "sysLoadBillNo": "系统提单号",
  "customsDeclarationPackBoxDtoList": "customsDeclarationPackBoxDtoList",
  "packBoxNo": "箱号",
  "isStowageCustomsNotified": "装柜报关已通知",
  "preRecordStatus": "预录单状态",
  "belongCompanyId": "belongCompanyId",
  "businessOrgId": "businessOrgId",
  "customsDeclarationId": "customsDeclarationId",
  "customsDeclarationWayBillId": "customsDeclarationWayBillId",
  "packBoxId": "packBoxId",
  "wayBillId": "wayBillId",
  "loadBillId": "loadBillId",
  "serviceTypeId": "serviceTypeId",
  "mainBusinessId": "mainBusinessId",
  "mainFinanceId": "mainFinanceId",
  "mainSalesId": "mainSalesId",
  "salasOrgId": "salasOrgId",
  "userId": "操作人ID",
  "userName": "操作人",
  "moduleName": "模块",
  "optBtnName": "操作",
  "newStatus": "新状态",
  "oldStatus": "原状态",
  "optTime": "时间",
  "optRecordId": "记录ID",
  "optRecordNo": "记录编号",
  "reqParam": "请求参数",
  "_id": "日志主键",
  "saasId": "租户ID",
  "statistics": "statistics",
  "statusCountList": "状态明细",
  "code": "状态码",
  "count": "数量",
  "name": "name",
  "total": "总数"
};

// 同一字段的多个叫法（「报关方式」「报关类型」都指 declarationType）。
export const CUSTOMS_FIELD_ALIASES = {
  "已确认": [
    "confirmed"
  ],
  "报关状态": [
    "customsStatus"
  ],
  "报关方式": [
    "declarationType"
  ],
  "内部报关单号": [
    "internalCustomsNo"
  ],
  "拆分箱状态": [
    "splitPackBoxStatus"
  ],
  "拆分状态": [
    "splitStatus"
  ],
  "客户名称": [
    "customerName",
    "consumerName"
  ],
  "报关行账号ID": [
    "customsBrokerAccountId"
  ],
  "报关行": [
    "customsBrokerAccountName"
  ],
  "境内发货人": [
    "domesticConsignor"
  ],
  "境外收货人": [
    "foreignConsignee"
  ],
  "生产销售单位": [
    "productionSalesUnit"
  ],
  "运单明细": [
    "customsDeclarationWayBillDtoList"
  ],
  "客户单号": [
    "consumerNo"
  ],
  "件数": [
    "packageCount"
  ],
  "服务": [
    "serviceTypeName"
  ],
  "体积": [
    "volume"
  ],
  "申报代码": [
    "wayBillDeclareCode"
  ],
  "申报代码名称": [
    "wayBillDeclareName"
  ],
  "运单号": [
    "wayBillNo"
  ],
  "重量": [
    "weight"
  ],
  "箱号列表": [
    "packBoxNoList"
  ],
  "客户单号汇总": [
    "consumerNos"
  ],
  "运单号汇总": [
    "wayBillNoList"
  ],
  "明细件数": [
    "infoWayBillCount"
  ],
  "明细体积": [
    "infoWayBillVolume"
  ],
  "明细重量": [
    "infoWayBillWeight"
  ],
  "运单数": [
    "wayBillCount"
  ],
  "系统件数": [
    "wayBillTotalCount"
  ],
  "系统体积": [
    "wayBillTotalVolume"
  ],
  "系统重量": [
    "wayBillTotalWeight"
  ],
  "地址编码": [
    "addrDetailCodeList",
    "addrDetailCode"
  ],
  "申报代码集": [
    "customsDeclareCodeList"
  ],
  "申报代码名称集": [
    "customsDeclareNameList"
  ],
  "预报计划": [
    "forecastPlanName"
  ],
  "所在站点": [
    "goodsWarehouseList",
    "goodsWarehouse"
  ],
  "提单号": [
    "loadBillNoList",
    "loadBillNo"
  ],
  "邮编": [
    "postCodeList",
    "postCode"
  ],
  "服务集": [
    "serviceTypeNameList"
  ],
  "提运单号": [
    "shippingBillNumber"
  ],
  "资料问题": [
    "customsDeclarationOfficialQuestionDtoList"
  ],
  "报关标识": [
    "customsIdentifyVoList",
    "identifier"
  ],
  "内部备注": [
    "innerRemark"
  ],
  "查验登记": [
    "inspectionRegistrationDtoList"
  ],
  "已发附件": [
    "isSentAttachment"
  ],
  "预录单已生成": [
    "preRecordGenerateFlag"
  ],
  "createById": [
    "createById"
  ],
  "createByTime": [
    "createByTime"
  ],
  "createByUser": [
    "createByUser"
  ],
  "customerId": [
    "customerId"
  ],
  "consumerId": [
    "consumerId"
  ],
  "declarationHeadId": [
    "declarationHeadId"
  ],
  "forecastPlanId": [
    "forecastPlanId"
  ],
  "id": [
    "id"
  ],
  "updateById": [
    "updateById"
  ],
  "updateByTime": [
    "updateByTime"
  ],
  "updateByUser": [
    "updateByUser"
  ],
  "customsDeclarationInfoDto": [
    "customsDeclarationInfoDto"
  ],
  "报关行代码": [
    "agentCode"
  ],
  "报关行信用代码": [
    "agentCodeScc"
  ],
  "报关行名称": [
    "agentName"
  ],
  "合同协议号": [
    "contractAgreementNumber"
  ],
  "报关单号": [
    "customsDeclarationBillNo"
  ],
  "主管海关": [
    "customsMaster"
  ],
  "海关编号": [
    "customsNumber"
  ],
  "成交方式": [
    "cutMode",
    "transactionModeName"
  ],
  "成交方式名称": [
    "cutModeName"
  ],
  "申报单位代码": [
    "declCiqCode"
  ],
  "申报日期": [
    "declarationDate"
  ],
  "离境口岸": [
    "departurePort"
  ],
  "离境口岸名称": [
    "departurePortName"
  ],
  "英文品名": [
    "englishGoodsName"
  ],
  "报关单类型": [
    "entryType"
  ],
  "报关单类型名称": [
    "entryTypeName"
  ],
  "航班号": [
    "flightNumberAbb"
  ],
  "报关毛重": [
    "grossWeight"
  ],
  "进出境口岸": [
    "iePort"
  ],
  "进出境口岸名称": [
    "iePortName"
  ],
  "许可证号": [
    "licenseNo"
  ],
  "报关净重": [
    "netWeight"
  ],
  "运输方式": [
    "preShipmentMethod"
  ],
  "品名": [
    "productName"
  ],
  "备注": [
    "remark"
  ],
  "发货地址": [
    "shippingAddress"
  ],
  "唛头": [
    "shippingMark"
  ],
  "监管方式代码": [
    "supervisionMode"
  ],
  "监管方式": [
    "supervisionModeName"
  ],
  "运输方式代码": [
    "trafMode"
  ],
  "运输方式名称": [
    "trafModeName"
  ],
  "成交方式代码": [
    "transactionMode"
  ],
  "运输工具名称": [
    "transportVehicleName"
  ],
  "包装种类代码": [
    "wrapType"
  ],
  "包装种类": [
    "wrapTypeName"
  ],
  "报关单表头": [
    "customsDeclarationTitleDto"
  ],
  "境内发货人信用代码": [
    "domesticConsignorCreditCode"
  ],
  "境内发货人海关编码": [
    "domesticConsignorCustomsCode"
  ],
  "生产销售单位信用代码": [
    "productionSalesUnitCreditCode"
  ],
  "生产销售单位海关编码": [
    "productionSalesUnitCustomsCode"
  ],
  "加箱异常标记": [
    "addPoxErrorTag"
  ],
  "取消运单标记": [
    "cancelWayBillTag"
  ],
  "customsDeclarationDto": [
    "customsDeclarationDto"
  ],
  "国内退回标记": [
    "domesticReturnTag"
  ],
  "异常件标记": [
    "problemItemTag"
  ],
  "撤箱异常标记": [
    "removePoxErrorTag"
  ],
  "系统提单号": [
    "sysLoadBillNo"
  ],
  "customsDeclarationPackBoxDtoList": [
    "customsDeclarationPackBoxDtoList"
  ],
  "箱号": [
    "packBoxNo"
  ],
  "装柜报关已通知": [
    "isStowageCustomsNotified"
  ],
  "预录单状态": [
    "preRecordStatus"
  ],
  "belongCompanyId": [
    "belongCompanyId"
  ],
  "businessOrgId": [
    "businessOrgId"
  ],
  "customsDeclarationId": [
    "customsDeclarationId"
  ],
  "customsDeclarationWayBillId": [
    "customsDeclarationWayBillId"
  ],
  "packBoxId": [
    "packBoxId"
  ],
  "wayBillId": [
    "wayBillId"
  ],
  "loadBillId": [
    "loadBillId"
  ],
  "serviceTypeId": [
    "serviceTypeId"
  ],
  "mainBusinessId": [
    "mainBusinessId"
  ],
  "mainFinanceId": [
    "mainFinanceId"
  ],
  "mainSalesId": [
    "mainSalesId"
  ],
  "salasOrgId": [
    "salasOrgId"
  ],
  "操作人ID": [
    "userId"
  ],
  "操作人": [
    "userName"
  ],
  "模块": [
    "moduleName"
  ],
  "操作": [
    "optBtnName"
  ],
  "新状态": [
    "newStatus"
  ],
  "原状态": [
    "oldStatus"
  ],
  "时间": [
    "optTime"
  ],
  "记录ID": [
    "optRecordId"
  ],
  "记录编号": [
    "optRecordNo"
  ],
  "请求参数": [
    "reqParam"
  ],
  "日志主键": [
    "_id"
  ],
  "租户ID": [
    "saasId"
  ],
  "statistics": [
    "statistics"
  ],
  "状态明细": [
    "statusCountList"
  ],
  "状态码": [
    "code"
  ],
  "数量": [
    "count"
  ],
  "name": [
    "name"
  ],
  "总数": [
    "total"
  ]
};

// 二级分类 → 该组字段：客服说「单据标识与状态」时整组一起答。
export const CUSTOMS_SUBGROUPS = [
  {
    "name": "单据标识与状态",
    "keys": [
      "confirmed",
      "customsStatus",
      "declarationType",
      "internalCustomsNo",
      "splitPackBoxStatus",
      "splitStatus"
    ]
  },
  {
    "name": "客户与收发货",
    "keys": [
      "customerName",
      "customsBrokerAccountId",
      "customsBrokerAccountName",
      "domesticConsignor",
      "foreignConsignee",
      "productionSalesUnit"
    ]
  },
  {
    "name": "运单明细·精简",
    "keys": [
      "customsDeclarationWayBillDtoList",
      "consumerNo",
      "packageCount",
      "serviceTypeName",
      "volume",
      "wayBillDeclareCode",
      "wayBillDeclareName",
      "wayBillNo",
      "weight"
    ]
  },
  {
    "name": "箱号·精简",
    "keys": [
      "packBoxNoList"
    ]
  },
  {
    "name": "单号汇总",
    "keys": [
      "consumerNos",
      "wayBillNoList"
    ]
  },
  {
    "name": "件重体合计",
    "keys": [
      "infoWayBillCount",
      "infoWayBillVolume",
      "infoWayBillWeight",
      "wayBillCount",
      "wayBillTotalCount",
      "wayBillTotalVolume",
      "wayBillTotalWeight"
    ]
  },
  {
    "name": "预报与流向",
    "keys": [
      "addrDetailCodeList",
      "customsDeclareCodeList",
      "customsDeclareNameList",
      "forecastPlanName",
      "goodsWarehouseList",
      "loadBillNoList",
      "postCodeList",
      "serviceTypeNameList",
      "shippingBillNumber"
    ]
  },
  {
    "name": "问题与标记",
    "keys": [
      "customsDeclarationOfficialQuestionDtoList",
      "customsIdentifyVoList",
      "innerRemark",
      "inspectionRegistrationDtoList",
      "isSentAttachment",
      "preRecordGenerateFlag"
    ]
  },
  {
    "name": "报关信息·申报栏",
    "keys": [
      "customsDeclarationInfoDto",
      "agentCode",
      "agentCodeScc",
      "agentName",
      "contractAgreementNumber",
      "customsDeclarationBillNo",
      "customsMaster",
      "customsNumber",
      "cutMode",
      "cutModeName",
      "declCiqCode",
      "declarationDate",
      "departurePort",
      "departurePortName",
      "englishGoodsName",
      "entryType",
      "entryTypeName",
      "flightNumberAbb",
      "grossWeight",
      "iePort",
      "iePortName",
      "licenseNo",
      "netWeight",
      "packageCount",
      "preShipmentMethod",
      "productName",
      "remark",
      "shippingAddress",
      "shippingBillNumber",
      "shippingMark",
      "supervisionMode",
      "supervisionModeName",
      "trafMode",
      "trafModeName",
      "transactionMode",
      "transactionModeName",
      "transportVehicleName",
      "volume",
      "weight",
      "wrapType",
      "wrapTypeName"
    ]
  },
  {
    "name": "报关单表头",
    "keys": [
      "customsDeclarationTitleDto",
      "domesticConsignor",
      "domesticConsignorCreditCode",
      "domesticConsignorCustomsCode",
      "foreignConsignee",
      "productionSalesUnit",
      "productionSalesUnitCreditCode",
      "productionSalesUnitCustomsCode"
    ]
  },
  {
    "name": "运单明细·全量",
    "keys": [
      "customsDeclarationWayBillDtoList",
      "addPoxErrorTag",
      "addrDetailCode",
      "cancelWayBillTag",
      "consumerName",
      "consumerNo",
      "customsDeclarationDto",
      "customsDeclarationInfoDto",
      "domesticReturnTag",
      "goodsWarehouse",
      "identifier",
      "innerRemark",
      "internalCustomsNo",
      "loadBillNo",
      "packBoxNoList",
      "packageCount",
      "postCode",
      "problemItemTag",
      "removePoxErrorTag",
      "serviceTypeName",
      "sysLoadBillNo",
      "volume",
      "wayBillDeclareCode",
      "wayBillDeclareName",
      "wayBillNo",
      "weight"
    ]
  },
  {
    "name": "箱明细·全量",
    "keys": [
      "customsDeclarationPackBoxDtoList",
      "packBoxNo"
    ]
  },
  {
    "name": "状态与标记",
    "keys": [
      "customsStatus",
      "declarationType",
      "innerRemark",
      "isSentAttachment",
      "isStowageCustomsNotified",
      "preRecordGenerateFlag",
      "preRecordStatus",
      "splitPackBoxStatus",
      "splitStatus"
    ]
  },
  {
    "name": "汇总与主体",
    "keys": [
      "customerName",
      "internalCustomsNo",
      "wayBillTotalCount",
      "wayBillTotalVolume",
      "wayBillTotalWeight"
    ]
  },
  {
    "name": "谁操作的",
    "keys": [
      "userId",
      "userName"
    ]
  },
  {
    "name": "做了什么",
    "keys": [
      "moduleName",
      "optBtnName"
    ]
  },
  {
    "name": "状态怎么变",
    "keys": [
      "newStatus",
      "oldStatus"
    ]
  },
  {
    "name": "什么时候",
    "keys": [
      "optTime"
    ]
  },
  {
    "name": "对哪一单",
    "keys": [
      "optRecordId",
      "optRecordNo"
    ]
  },
  {
    "name": "请求参数",
    "keys": [
      "reqParam"
    ]
  },
  {
    "name": "状态统计",
    "keys": [
      "statistics",
      "statusCountList",
      "code",
      "count",
      "name",
      "total"
    ]
  }
];
