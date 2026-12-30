# 天盛客服简洁版

线上目录 /opt/tscb-csa-simple，systemd 服务 csa-simple，监听 8801。PostgreSQL 16 容器 csa-simple-pg 仅绑定 127.0.0.1:5422，数据卷 csa-simple-data。配置只存 .env，原件、OCR 和核对材料仅存 private。禁止提交两者。

8800 不需要重启或部署。简洁版通过同机 HTTP 接口复用账号、客户、历史、共享笔记和 TMS。更新共享数据会出现在两边。简洁版引用 ../tscb-csa/web/api/_ask-core.mjs 的模型调用和语气定义，查询仅读简洁版的 cards。公共话术仅用于润色。web/tms-answer.js 适配了参数补充后重回 TMS 按钮。仅管理员可审核、改分类和看原件，经理可维护本人新增条目。

## 资料
首次空库按 seed.mjs、clean.sql、reconcile.mjs 顺序执行。仅初始化使用，线上有人工改动后禁止重新播种。20261028 批次以原文和旧版提取语料交叉核验，表格按行重建。raw_evidence 留存重复及辅助行，不进检索。客户名单另存 private/project-only.json。scans 仅供管理员核对。管理员从 /#review 查看这次导入时的差异快照，文档库按待核对筛选当前未确认内容。

## 检查
在本目录用 node --env-file=.env 运行 verify.mjs、smoke.mjs 和 test-edits.mjs。前端模拟登录和共享接口，编辑测试使用简洁库事务回滚，check-answers.mjs 会调用实际模型。发布前检查 node --check service.mjs 和 node --check web/simple.js。仅重启 csa-simple，勿重启 8800。Git 操作须经明确指令，仅从本目录推送至 NancySnow/tscb-csa-simple。

## 部署前准备
公开仓库不含服务器私有的 review.json、知识原件、客户资料、密钥和数据库。全新环境需单独提供这些文件，无审核清单时可用 review.example.json 初始化 review.json。运行时依赖同机 8800 共享服务及其模型模块。
初始化导入另需 private/partner-note.txt（合作方模板选择说明），与其余原件一起私下交付。
