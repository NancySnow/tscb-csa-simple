# 天盛客服简洁版 V2

服务目录为 /opt/tscb-csa-simple，systemd 单元 csa-simple 使用该工作目录加载 .env 和 v2/service.mjs。生产代码、页面、接口规则和依赖清单均在 v2/。旧版根目录脚本、web/ 与 public 下的旧知识表只供回退核对，禁止将旧初始化脚本指向生产库。

8801 使用 csa-simple-pg 的 5422 端口，数据库 simple。业务、知识和审计数据分别在 app、kb、audit 下。HTML 和人工知识进入 kb.high_confidence，钉钉进入 kb.dingtalk。共享笔记保存在 app.notes。管理员可在 /pg.html 查看三个只读视图。

运行依赖包括独立数据库、本目录 private 下的资料与图片、模型服务、TMS 登录和业务服务。运行时不读取绘画版服务、代码或数据库。迁移脚本仅用于一次性转换，切勿在已有 V2 数据的库重跑。隔离测试脚本仅允许运行在含测试数据的 v2_simple。

csa-simple-backup.timer 每天 03:35 运行 v2/backup.sh。备份含私有资料及密钥，仅限服务器运维使用。恢复到新集群还需配置 csa_runtime 和 simple_reader 角色，恢复依赖后复核权限及服务配置。切换前快照位置记录在 private/v2-location。回退前必须先保存 V2 增量并对账，重新启用旧版不会自动合并两边数据。
