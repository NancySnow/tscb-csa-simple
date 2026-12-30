// LinkML 只在构建期生成 JSON Schema；线上 Node 用 Ajv 校验标准化后的对象。
// 第一批仅覆盖三个只读工具，避免把上游字段差异继续扩散到格式化器和 Agent。
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2019 from "ajv/dist/2019.js";

const schemaPath = name => fileURLToPath(new URL(`../schemas/generated/${name}`, import.meta.url));
const loadSchema = name => JSON.parse(fs.readFileSync(schemaPath(name), "utf8"));

function compile(name) {
  const ajv = new Ajv2019({ allErrors: true, strict: false });
  return ajv.compile(loadSchema(name));
}

const validators = {
  "get_wayBillRoute": compile("tms-tracking.schema.json"),
  "get_insurance_fee": compile("tms-insurance.schema.json"),
  "get_customs_information": compile("tms-customs.schema.json")
};

const list = value => Array.isArray(value) ? value : [];
const text = value => value === undefined || value === null ? "" : String(value);
const number = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const integer = value => Math.max(0, Math.trunc(number(value)));

function normalizeTracking(data) {
  return {
    shipments: list(data).map(row => ({
      waybill_no: text(row?.wayBillNo),
      customer_name: text(row?.consumerName),
      shipment_status: text(row?.wayStatus),
      events: list(row?.wayBillRouteList).map(event => ({
        created_by: text(event?.createByUser),
        created_at: text(event?.createByTime),
        updated_by: text(event?.updateByUser),
        updated_at: text(event?.updateByTime),
        description: text(event?.routeContent),
        remarks: text(event?.remarks),
        occurred_at: text(event?.routeTime),
        transport_status: text(event?.transportStatus)
      }))
    }))
  };
}

function normalizeInsurance(data) {
  return {
    shipments: list(data).map(row => ({
      waybill_no: text(row?.wayBillNo),
      customer_name: text(row?.consumerName),
      shipment_status: text(row?.wayStatus),
      fees: list(row?.wayBillReceivableList).map(fee => ({
        business_time: text(fee?.currentBusTime),
        category_name: text(fee?.categoryName),
        currency_name: text(fee?.currencyName),
        billing_unit: text(fee?.accountUnitName),
        unit_price: number(fee?.feeUnit),
        total_amount: number(fee?.categoryTotalFee),
        description: text(fee?.descs)
      }))
    }))
  };
}

function normalizeCustoms(data) {
  const statistics = data?.statistics || {};
  const page = data?.page || {};
  return {
    statistics: {
      total: integer(statistics.total),
      status_counts: list(statistics.statusCountList).map(item => ({
        code: text(item?.code),
        name: text(item?.name),
        count: integer(item?.count)
      })),
      ...(statistics.error ? { error: text(statistics.error) } : {})
    },
    declarations: list(data?.declarations).map(item => ({
      internal_customs_no: text(item?.internalCustomsNo),
      customer_name: text(item?.customerName),
      customer_numbers: list(item?.consumerNos).map(text),
      customs_status: text(item?.customsStatus),
      created_at: text(item?.createByTime),
      waybill_numbers: list(item?.wayBillNos).map(text),
      operation_logs: list(item?.optLogList).map(log => ({
        user_name: text(log?.userName),
        module_name: text(log?.moduleName),
        action_name: text(log?.optBtnName),
        occurred_at: text(log?.optTime)
      }))
    })),
    page: {
      page_number: integer(page.pageNum),
      page_size: integer(page.pageSize),
      total_count: integer(page.totalCount),
      total_pages: integer(page.totalPages),
      has_next: Boolean(page.hasNext),
      has_previous: Boolean(page.hasPrev),
      paged: Boolean(page.paged)
    }
  };
}

const normalizers = {
  "get_wayBillRoute": normalizeTracking,
  "get_insurance_fee": normalizeInsurance,
  "get_customs_information": normalizeCustoms
};

export function supportsLinkML(tool) {
  return Object.hasOwn(normalizers, tool);
}

export function normalizeTmsReadResult(tool, data) {
  const normalize = normalizers[tool];
  if (!normalize) return data;
  const model = normalize(data);
  const validate = validators[tool];
  if (!validate(model)) {
    const detail = validate.errors
      ?.map(error => `${error.instancePath || "/"} ${error.message}`)
      .join("；") || "未知结构错误";
    const failure = new Error(`TMS 返回不符合 LinkML 模型：${tool}：${detail}`);
    failure.code = "TMS_LINKML_VALIDATION_FAILED";
    failure.validationErrors = validate.errors;
    throw failure;
  }
  return model;
}

