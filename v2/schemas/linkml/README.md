# TMS LinkML 模型

`tms-read-model.yaml` 是三个 TMS 只读接口内部标准数据的唯一模型源：

- `customs/get_customs_information`
- `tracking/get_wayBillRoute`
- `insurance/get_insurance_fee`

生成文件位于 `schemas/generated/`，线上 Node 服务只读取生成的 JSON Schema，
不在请求过程中运行 Python 或 LinkML。

## 重新生成

使用独立 Python 3.9+ 虚拟环境，不要安装进项目既有的 `.venv-cc`：

```bash
python3 -m venv .venv-linkml
.venv-linkml/bin/pip install -r schemas/linkml/requirements.txt
.venv-linkml/bin/gen-json-schema --top-class TrackingResponse \
  schemas/linkml/tms-read-model.yaml > schemas/generated/tms-tracking.schema.json
.venv-linkml/bin/gen-json-schema --top-class InsuranceResponse \
  schemas/linkml/tms-read-model.yaml > schemas/generated/tms-insurance.schema.json
.venv-linkml/bin/gen-json-schema --top-class CustomsResponse \
  schemas/linkml/tms-read-model.yaml > schemas/generated/tms-customs.schema.json
```

生成后运行 `npm run test:tms-linkml`。`.venv-linkml/` 仅为本机构建工具，
不应提交，也不是服务器运行依赖。
