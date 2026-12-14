# 门诊 2C06 吊顶材料与 RAF-1 风机依据

Medical-Dental Clinic 的建筑 IFC 和移交 COBie 工作簿来自同一公开资料版本，专业模型按测试项目的来源说明使用。这里复核二层 2C06 牙科诊疗室的建筑构造及 RAF-1 的移交参数。资料提供方为 buildingSMART International，原包和派生资料依 CC BY 4.0 使用。[原工程版本及许可](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce)

## 房间和材料

原 IFC 的空间 0ClPCUC7jCQRnj1dhupHsj 与吊顶 2Xm8mTFlXE_vTXaS55sT6f 的水平投影完全重合。该处为无洞轴对齐矩形，净面积 10.924508398 m²。IFC 标注的构造厚度为 52 mm，由吊顶可见下表面向上读取两层。

| 原材料名称 | 厚度 | 同版模型净量 |
| --- | ---: | ---: |
| Ceiling Tile 600 x 600 | 16 mm | 0.174792134 m³ |
| Default | 36 mm | 0.393282302 m³ |
| 合计 | 52 mm | 0.568074437 m³ |

第二层在原件中命名为 Default，其具体材质未取得。IFC 的投影面积乘上下表面间距、原件属性 Volume 及独立计算的长方体体积三者相符。原表面模型有 12 个三角面，合并重合顶点后有 6 条边的邻面朝向不一致。直接在原网格上作带符号四面体求和得到 61.952030262 m³。保留这次失败读数；表中数值另由已核对的矩形边界、上下表面、分层厚度及原工程属性支持。没有改写原 IFC。

IfcSpace 的基底至吊顶下表面为 2.68 m。移交表的 UsableHeight 为 2.60 m、NetArea 为 12.003 m²。房间基底是本次对比的标高起点，实际成品地面标高和两种面积口径的差异仍待核实。

装修工作台直接选取既有原生房间 CLINIC-2C06，项目和空间 ID 沿用。r3 的初核包络与 r4 的复核轮廓版本摘要不同。该房间本身在这两版均为同一矩形，因此其净量相同。r4 的另六间诊疗室不满足当前矩形范围，选择器将其排除。存在洞、斜边、按墙派生边界或与同层其他编辑房间外包矩形重叠的选取需另作几何复核。工作台通过 materialLayers 的 floor 和 ceiling 接收构造层；未知整面构造明记 null。采购损耗和单价各自可以为 null。材料单独计价，楼地面构造、采购量、材料金额、整房总价在本案例留空。

两个版本各输出五张表图，每版包含材料 CSV 和 DXF。当前版本又分别通过浏览器资料库导出并重开，四个交付包按文件摘要、DXF 图层、比例和独立 CSV 解析逐包复核。

## 风机工况

同一工程移交表将 RAF-1 记为离心风机，对应 9,130 L/s、外部静压 620 Pa、设计电机 15 kW、最高转速 1,050 rpm，并注明与 AHU-1 联锁。当前表格提供的额定点不足以形成全年工况。仍需同一风机全压与效率曲线、系统阻力、驱动效率、逐时需求与控制模式，以及停机用电。项目年用电留空。软件侧另用 250 个独立解析工况和 8,760 / 8,784 小时常年、闰年验证电耗及服务时段；该数值检验独立于门诊的实际运行。

## 复核入口

check-inputs.py 接收建筑 IFC、移交工作簿和 JSON 输出路径。production.mjs 接收既有门诊 r3 和 r4 的原生模型、依据 JSON 及输出目录。browser.mjs 接收空目录、r4 模型和 r4-input.json，从项目工作台导出并重开。readback.py 接收依据 JSON 和待核 ZIP。运行环境需要 Node 24、Playwright、Chromium、IfcOpenShell、NumPy、Shapely、ezdxf 和 openpyxl。

[原件摘要及独立几何](clinic-basis.json) · [工作台两版回执](production-receipt.json) · [浏览器恢复](browser.json) · [四份包的材料表与 DXF 核对](independent.json)
