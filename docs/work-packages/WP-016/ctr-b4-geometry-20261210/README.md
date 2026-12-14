# CTR 电梯前 B4 木梁的两版局部模型

Cannery Trail Residences 的消防承包方在 2020 年 4 月 23 日询问电梯前 B4 的两处穿管。4 月 24 日的答复在 RFI 1 第一页，图示位于图章 243R，文字答复位于 261R。前后两版 S211 将 B4 标为 5.25 × 18 in 的 LVL 梁。原件与本次项目资料派生内容遵循原项目 CC BY-SA 4.0 许可。[OpeningDesign / CTR 项目团队](https://github.com/OpeningDesign/CTR/tree/8bd6f2a27715c863ff729457a2dc433de75b5005) · [许可](https://creativecommons.org/licenses/by-sa/4.0/) · [原件回读方法](../ctr-lvl-rfi-20261210/README.md)

图中两个圆孔均为 3 in，在梁高中线。沿图示左端至第一孔近边为 22 in，两孔净距为 14 in，孔心里程分别为 23.5 和 40.5 in。为给用户可复算的范围，本例截取图示左端起 45 in 的梁段。最右孔远边至截断面余 3 in。完整梁跨、支座、实际施工和价格依据均待取得。无孔对照版用于量差复算，现场开孔前状况待核。

| 局部复算 | 无孔对照版 | RFI 答复版 |
| --- | ---: | ---: |
| 原生项目模型修订 | 2 | 3 |
| IFC 横孔关系数 | 0 | 2 |
| 实体净体积 m³ | 0.069685989660 | 0.068469739698 |
| 中宽纵剖面的 DXF 截线 | 4 | 68 |
| 普通等截面杆件提取 | 可提取 1 根 | 该梁因开孔被排除 |
| 项目资料修订 | r94 | r102 |

同一原生构件和 IFC GUID 贯穿两版。独立 OpenCascade 精确实体核对了体积、表面积、孔心位置及方向。圆孔图形用 32 边表达，DXF 的最大弦弓差为 0.184 mm，逐根填充线均避开孔口。两孔减少木材体积 0.001216249962 m³；计价单价、金额、整梁承载力与工程签发待核。上一版计量报告与杆件预览在模型修改后均被拒绝。浏览器从无孔梁实际输入两孔，撤销、重做、保存、重开并导出 IFC。两个版本均通过施工工作台及独立库重新计算、下载和核对。四个施工包各有 25 项内容经摘要校验。

原 CTR 档案 r89 有 86 份附件和 33 条复核，接收两版后 r102 有 99 份附件和 36 条复核。新增三条记录均为待补资料的技术核对。r94 的基线核对保留在原资料版次；r102 的两条技术意见分别关联工程量和结构图纸。历史答复引用回到原 PDF 的 261R。项目资料、全部新增附件和引文已在全新 Chromium 资料库回读。专项专业签认、建设方接收、变更价款及施工实施情况待取得。

## 复测

1. 用 model.mjs 读取前一案例的 original-check.json 与 r89 的 receipt.json，第三个参数是两版模型的输出目录。
2. 用 verify.py 读取模型输出目录和 original-check.json。运行环境需要 IfcOpenShell、OpenCascade 原生几何后端、ezdxf 和 Shapely。
3. 用 browser.mjs 读取本版本 dist 目录、模型输出目录和浏览器输出目录。用 check-browser.py 读取模型输出目录和浏览器输出目录。浏览器脚本通过 PLAYWRIGHT_MODULE 定位 Playwright，通过 CHROMIUM_PATH 定位 Chromium。
4. 用 receive.mjs 读取 dist 目录、模型输出目录、浏览器输出目录、收件输出目录与 r89 的原项目 ZIP。receipt.json、model-receipt.json、independent.json、browser-check.json 可分别核对归档、模型、精确实体和浏览器测量。
