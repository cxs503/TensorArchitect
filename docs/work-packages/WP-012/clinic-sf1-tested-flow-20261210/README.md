# 综合门诊 SF-1 送风量与风机联算输入核查

公开设计工作簿 Component 第 1923 行与移交工作簿第 1541 行均将 SF-1 放在 2D05 房间。设计阶段类型表未填型号，移交类型表第 255 行列出 Greenheck SS1-20-432-A15。移交 Document 第 556 行所指的 SF-1 测试页记录同一房间、设备编号和型号。第 165 行所指的五页产品资料是侧墙风机安装运维手册。资料来自 buildingSMART 的脱敏门诊 COBie 测试档案，其中包含模拟专业资料；本次结论限于档案内可追溯的数值。[原发布目录](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| 项目 | 设计与移交工作簿 | 历史测试页（印刷页 46） |
| --- | --- | --- |
| 风量 | 3100 L/s | 设计 3100 L/s，实测 3000 L/s。差额 −100 L/s，按设计值计 −3.23%。 |
| 压力 | 外静压 125 Pa | 设计外静压 125 Pa，实测栏 NA。 |
| 转速 | Max Speed 45.5 RPM | 风机设计转速 1750 RPM，实测栏 NA。电机铭牌另记 1725 RPM。字段口径仍待核。 |
| 现场通过判据 | 已核资料未给出 SF-1 容差 | 原表数值随资料保留。技术核对结论为需补资料。 |

公开主线 #128 的耦合模块、参考证据、专项和根测试按 Git 对象逐个核对。它用同一密度和全压基准计算定速风机与树状送风管网的交点，核对总流量、压力和功率。250 个制造解的最大归一化误差为 5.68434×10⁻¹⁴；另有 250 个支路分流参考工况。专项七项通过，根机电回归 93 项通过。SF-1 资料只有单一风量实测及设计外静压，未建立该风机的全压效率曲线、支路阻力及运行序列；该设备的联算工作点和年用电继续留空。SCN-003、008、009 仍待整体验收。[上游提交](https://github.com/cxs503/TensorArchitect/commit/644c53680142a9ca94a46aa941d4c1c215ceb648)

从原门诊 r22 档案在资料工作台补入单页测试报告、五页手册和技术对照记录。在暖通系统任务登记“需补充资料”，关联三个新增文件与两份工作簿。独立浏览器恢复 r25，保留原 21 个文件与 9 条复核，重新下载本轮全部五份引文并核验哈希。本轮记录为软件技术核对，责任专业签收待取得。

## 复验

在项目根目录运行以下命令。设计与移交工作簿来自上述目录，两份原 PDF 来自其 ClinicOM.zip 的 doc 目录。测试页逐项转录、两份原件的预期哈希和单位核对见 verify.py。浏览器程序输入已验收的门诊 r22 原生档案和相邻有原始 PDF 的 SF1-flow.json。

```sh
CASE=docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210
python "$CASE/verify.py" "$DESIGN_XLSX" "$HANDOVER_XLSX" "$SF1_INPUT" "$SF1_INPUT/SF1-flow.json"
node --test --test-isolation=none tests/hvac/pressure-driven-supply-tree.test.mjs
node --test --test-isolation=none tests/mep-system-design.test.mjs
node "$CASE/receive.mjs" dist "$CLINIC_R22" "$SF1_INPUT/SF1-flow.json" "$OUTPUT"
```

证据包提供标准 Zstandard r22→r25 增量，以避免重复分发全部 IFC。使用 r22 原生 ZIP 作为基准解码，所得 r25 ZIP 与浏览器直接导出的完整档案逐字节一致；两者摘要见 browser.json。
