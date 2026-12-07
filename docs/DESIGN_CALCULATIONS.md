# 可复用的前期专业计算工具

版本：`design-calculations 1.0.0`。五个工具对明确输入执行真实计算，输出分项结果、公式、输入来源、适用范围和未完成项。它们可为项目深化和专业模型的建立提供数值基础；不代表已完成整栋结构、全部机电或工程审签。

代码：`dist/core/design-calculations.js`。模块无网络、文件系统或随机数依赖，可在浏览器、Worker 与 Node 中复用。没有预设气候、规范指标、需用系数、荷载、设备效率或专业审批。所有实例均为明确标记的人工算术验证输入，不能直接当作明天真实项目的设计条件。

## API 与结果合同

```js
import {
  listDesignCalculators,
  runDesignCalculation,
} from './core/design-calculations.js';

// 元数据包括 id/name/description/version/scope/limitations/inputUnits/sources/inputExample。
const catalog = listDesignCalculators();

// inputExample 是可执行的人工验证样例；真实项目应替换全部实际输入及来源。
const tool = catalog.find(item => item.id === 'hvac.ventilation-demand');
const report = runDesignCalculation(tool.id, tool.inputExample);
```

两个接口均同步。每次返回的目录和实例为独立副本；调用者修改不会改变工具。计算不修改输入，结果不带随时间变化的值，便于保存、比较和回放。

输出统一包含：

| 字段 | 内容 |
|---|---|
| `format` | `tensorarchitect-design-calculation` |
| `schemaVersion` | `1` |
| `calculatorId` / `calculatorVersion` | 实际执行的工具和版本 |
| `status` | `calculated`：表示本次算术完成，不表示验收通过 |
| `input` | 实际传入的完整 JSON 输入 |
| `inputEvidence` | 整体依据、逐项来源；`verified:false` 保留来源未独立核实状态 |
| `results` | 实际计算分项及总量，字段名包含单位 |
| `equations` / `assumptions` | 实际公式、符号约定与模型假设 |
| `missing` / `warnings` | 模型未覆盖的专业工作与特殊结果解释 |
| `scope` / `limitations` / `methodSources` | 工具边界及方法参考 |
| 三个批准标志 | `engineeringApproved`、`regulatoryComplianceChecked`、`readyForConstruction` 均为 `false` |

输入无效时抛出具有 `code`、`path` 的 `Error`：`invalid_input` 标明缺项、类型、范围或不支持的字段；`unsupported_calculator` 表示不存在的工具；`non_finite_result` 表示数值量级导致非有限结果。不会用空表、零值或示例替代缺失输入，也不会返回一个空的“通过”。

### 所有工具都需要的依据

```json
{
  "basis": {
    "source": "填写实际任务书、计算条件表、图纸或实验来源",
    "date": "2026-12-07",
    "confirmedBy": "实际录入或确认人",
    "note": "本次输入适用范围与尚待核实的信息",
    "sourceDocumentHash": "可选的64位SHA-256十六进制摘要"
  }
}
```

仅 `source` 为必填。上面摘要文字为格式说明，不能原样作为摘要提交；可省略整个可选字段。日期须是有效的 `YYYY-MM-DD`，摘要须为64位十六进制文本。`confirmedBy` 是记录，不能认证身份。工具没有读取原文件，所以声明的摘要和来源仍以 `verified:false` 保存。

所有数值必须是有限的 JSON number，拒绝数字字符串、`null`、布尔值、`NaN` 和无穷大。未知字段直接报错，避免把 `mm` 当 `m` 或遗漏拼错的字段。数组最多1000项，实体编号不可重复。零值在有物理意义时允许，但必须显式提供。

## 1. 房间稳态显热收支

ID：`hvac.sensible-room-balance`。

输入为 `indoorTemperatureC`，至少一项 `envelope`，显式 `gains` 数组（没有增益可填 `[]`），以及完整 `outdoorAir` 对象：

| 对象 | 必需字段与单位 |
|---|---|
| `envelope[]` | `id`、`areaM2`（>0 m²）、`uValueWPerM2K`（≥0 W/(m²·K)）、`adjacentTemperatureC`、`source` |
| `gains[]` | `id`、`kind`（`solar` 或 `internal`）、`sensibleW`（≥0 W）、`source` |
| `outdoorAir` | `flowM3S`（≥0 m³/s）、`temperatureC`、`densityKgM3`（>0）、`specificHeatJPerKgK`（>0）、`source` |

每个围护面可有不同相邻温度，包括相邻房间；程序不会强制全部采用室外温度。摄氏温度须高于绝对零度。U值为本次采用的总传热系数，面积不得重复，空气密度必须与给定体积流量状态一致。

令正值表示热量进入房间：

\[
Q_{\mathrm{env}}=\sum_i U_iA_i(T_{\mathrm{adj},i}-T_{\mathrm{room}}),\quad
Q_{\mathrm{air}}=\rho\dot Vc_p(T_{\mathrm{air}}-T_{\mathrm{room}})
\]

\[
Q_{\mathrm{net}}=Q_{\mathrm{env}}+Q_{\mathrm{solar}}+Q_{\mathrm{internal}}+Q_{\mathrm{air}}.
\]

`netSensibleW` 保留符号；`sensibleRemovalRequiredW=max(Qnet,0)`，`sensibleAdditionRequiredW=max(-Qnet,0)`。还返回各面、各增益、空气质量流量及分项显热。

该工具是忽略热容的集中参数收支。EnergyPlus 的[区域空气能量平衡](https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/2.1-basis-for-the-zone-and-air-system-integration.html)说明气流显热项及定常化的区别；这里的 UA 近似不实现 EnergyPlus 的动态表面热平衡。太阳输入应是已经进入房间的显热；不能同时在边界温度和增益中重复计入同一太阳效应。潜热、蓄热、时变太阳得热、未录入渗透风和设备损失均未计算。结果不是空调机组总冷量或选型结论。

## 2. 显式指标的新风量

ID：`hvac.ventilation-demand`。

完整输入：`occupants`（非负整数）、`areaM2`（>0）、`personRateLSPerPerson`（≥0 L/(s·人)）、`areaRateLSPerM2`（≥0 L/(s·m²)）、`personRateSource`、`areaRateSource`、`combination`。

人数项 `occupants × personRate` 和面积项 `area × areaRate` 分别计算，再按用户明确选择的方式组合：

| `combination` | 采用的流量 |
|---|---|
| `sum` | 两项相加 |
| `maximum` | 两项取较大值 |
| `person-only` | 仅人数项 |
| `area-only` | 仅面积项 |

两项输入及来源仍须明确，即使某一项在当前规则中不参与合计。返回 `personComponentLS`、`areaComponentLS`、`outdoorAirLS`、`outdoorAirM3S`、`outdoorAirM3H`。换算为 1 L/s = 0.001 m³/s = 3.6 m³/h。

组合方法参考 [EnergyPlus Zone Outdoor Air Design Data](https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/10.8-zone-outdoor-air-design-data.html)。程序不采用其示例数值或默认指标，不推断哪种规则适用本项目，也不自动计算空气分配效率、多区域系统效率、特殊排风与压力平衡。

## 3. 电负荷、回路电流与压降

ID：`electrical.load-and-drop`。

`phase` 必须为 `single-phase` 或 `three-phase-balanced`。`voltageV` 为有效值：单相使用回路电压，三相使用线间电压。

`loads` 至少一项，每项包含 `id`、`installedRealPowerW`（≥0 W）、`demandFactor`（0–1）、`powerFactor`（>0且≤1）、`reactiveMode`（`lagging` / `leading`）及 `source`。输入功率为设备的**电气输入有功功率**；电机轴功率需先按已知效率转换。

`branch` 必需 `oneWayResistanceOhm`、`oneWayReactanceOhm`（均≥0 Ω）及 `source`。它们是**单根导体单程总阻抗**，不是每公里值；必须包含实际长度及适用频率、温度。单相去回导体阻抗假定相同；三相各相相同。未支持的 `lengthM` 字段会报错，以避免重复乘长度。

正弦稳态下，设滞后无功为正、超前无功为负：

\[
P_i=P_{\mathrm{installed},i}k_i,\quad
S_i=P_i/\mathrm{pf}_i,\quad
Q_i=\pm S_i\sqrt{1-\mathrm{pf}_i^2},\quad
S=\sqrt{(\sum_iP_i)^2+(\sum_iQ_i)^2}.
\]

不能直接相加各设备视在功率，也不能平均各设备功率因数。该关系采用 [Schneider Electric 的功率定义](https://www.electrical-installation.org/enwiki/Definition_of_reactive_power)所述的正弦条件；不包含谐波总功率因数。

单相电流为 `S/V`，平衡三相为 `S/(√3 VLL)`。回路末端负荷的纵向压降近似：

\[
\Delta V_{1\phi}\approx2I(R\cos\phi+X\sin\phi),\quad
\Delta V_{3\phi}\approx\sqrt3I(R\cos\phi+X\sin\phi).
\]

公式来源为 [Schneider Electric 稳态压降计算](https://www.electrical-installation.org/enwiki/Calculation_of_voltage_drop_in_steady_load_conditions)。本工具保留压降符号，超前负荷可能出现负值；这是一阶纵向分量，未解非线性恒功率潮流，也未输出一个伪精确的受端电压。导体损耗按单相 `2I²R`、三相 `3I²R` 单独报告，不反加到既定负荷中迭代。

主要输出为 `realPowerW`、`reactivePowerVar`、`apparentPowerVA`、`powerFactor`、`currentA`、`approximateVoltageDropV`、`approximateVoltageDropPercent`、`conductorLossW`。零需用负荷时电流为0、总功率因数为 `null`。所有结果都不进行隐含压降阈值比较或电缆、断路器选型。

## 4. 合理公式雨水峰值流量

ID：`plumbing.rational-rainwater`。

输入 `intensityMmPerHour`（≥0 mm/h）、`intensitySource`，以及至少一项 `catchments`；每项为 `id`、`areaM2`（>0）、`runoffCoefficient`（0–1）、`source`。

\[
Q[\mathrm{L/s}]=\frac{i[\mathrm{mm/h}]\sum_j C_jA_j[\mathrm{m^2}]}{3600}.
\]

独立量纲核对：1 mm雨落在1 m²面积上等于1 L；因此从 L/h 换成 L/s 除以3600，再换成 m³/s 除以1000。输出含各分区、总面积、有效径流面积、面积加权系数和 `dischargeLS/M3S/M3H`。

合理公式的降雨强度应与汇流时间对应的历时及选定重现期匹配，参见 [TxDOT Hydraulic Design Manual](https://www.txdot.gov/content/txdotoms/us/en/manuals/des/hyd/chapter-4--hydrology/section-12--rational-method/procedure-for-using-the-rational-method.html)。本工具只计算明示强度下的数值，不取得当地暴雨参数，不决定重现期，也不计算汇流时间、排水过程、下游回水或管道尺寸。

各不重叠分区采用同一均匀降雨，并假定在所选控制点同时贡献。总流量为0时会说明这只是给定参数的结果，不表示可以取消排水设施。

## 5. 水泵给定工作点功率

ID：`plumbing.pump-input-power`。

需要明确提供 `flowM3S`（≥0 m³/s）、`totalHeadM`（≥0 m液柱）、`densityKgM3`（>0）、`gravityMS2`（>0），以及 `pumpEfficiency`、`motorEfficiency`、`driveEfficiency`（均>0且≤1）、`operatingPointSource` 与 `efficiencySource`。

\[
P_h=\rho g\dot VH,\quad
P_{\mathrm{pump\ shaft}}=P_h/\eta_p,\quad
P_{\mathrm{motor\ shaft}}=P_{\mathrm{pump\ shaft}}/\eta_d,\quad
P_e=P_{\mathrm{motor\ shaft}}/\eta_m.
\]

泵效率与输入功率关系可参见 [Hydraulic Institute Pump Curves](https://datatool.pumps.org/pump-fundamentals/pump-curves)。这里 `driveEfficiency` 仅指电机轴到泵轴的机械传动效率，直接驱动可明确填1；不暗中包含变频器电气损失。效率、流量和总扬程须属于同一工作点，程序不会根据泵名猜测效率。

输出包括水力、泵轴、电机轴、电输入功率、各级损耗及总效率。总扬程必须由上游计算提供，本工具不求系统曲线工作点，不检查汽蚀、并联运行或最小流量，也不添加电机额定余量。零流量或零扬程返回理想传能需求0并提示：这不代表真实泵电机的空载或关阀功率。

## 实际验证

运行：

```sh
node --test tests/design-calculations.test.mjs
```

该命令已实际执行：20项通过、0项失败。五份 `examples/design-calculations/*.json` 各保存独立手算步骤与固定预期值，测试不把被测函数再次调用的结果当成参考值。

| 人工验证例 | 手算参照 |
|---|---|
| 定常显热 | 围护200 W + 太阳100 W + 室内200 W + 空气1200 W = 净显热1700 W |
| 新风相加 | 人数项100 L/s + 面积项50 L/s = 150 L/s = 540 m³/h |
| 单相电路 | 2300 W、1725 var、2875 VA、12.5 A、5.5 V纵向压降 |
| 雨水 | 100 mm/h、1000 m²、系数0.8 → 80 m³/h = 22.222222… L/s |
| 泵功率 | 水力1962 W、轴功率2452.5 W、电输入2725 W |

另外验证冬季有符号收支、不同邻接温度、四种新风组合、平衡三相独立手算、感性/容性无功抵消、有符号电压上升、明确零工况、分区面积加权、机械传动损耗守恒、未知字段、缺来源、数字字符串、重复编号、无效范围、无穷溢出及输入不被修改。

这些测试证明受限公式实现和失败语义，不验证真实项目输入、气候资料、设备性能或建筑规范适用性。它们与已有二维杆系和管网求解互补；项目绑定、图纸表达及专业审核仍须由上层任务与实际项目资料完成。
