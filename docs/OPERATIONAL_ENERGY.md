# 分时运行能耗与碳排账本

实现：`dist/core/operational-energy.js`。这是给定负荷、性能和能源条件后的真实数值计算模块。它可作为机电系统方案评价与计算书的数据来源，不产生建筑动态冷热负荷，也不把数值结果升级为节能规范、绿建评级或工程签审结论。

## 可运行入口

```js
import fs from 'node:fs';
import {
  normalizeOperationalEnergyInput,
  calculateOperationalEnergy,
  compareOperationalEnergy,
  exportOperationalEnergyHTML,
} from './dist/core/operational-energy.js';

const design = JSON.parse(await fs.promises.readFile(
  'examples/engineering/energy-design.json', 'utf8'));
const baseline = JSON.parse(await fs.promises.readFile(
  'examples/engineering/energy-baseline.json', 'utf8'));

const result = calculateOperationalEnergy(design);
const comparison = compareOperationalEnergy(baseline, design);
const printable = exportOperationalEnergyHTML({baseline, design});
```

`exportOperationalEnergyHTML`也接受单个原始输入。报告入口会重新运行计算，不接受调用者提交的“已经通过”结果。三个例子均明确标为合成手算工况，不含真实项目、当地默认气象或规范推荐系数：

- `energy-baseline.json`：三小时固定需求、COP 2/2、无光伏。
- `energy-design.json`：相同需求、COP 4/3、显式交流侧光伏曲线。
- `energy-district-heat.json`：一小时购热与输送效率示例。

## 输入契约

顶层只允许 `format/schemaVersion/id/name/basis/boundary/period/systems/steps`。

| 字段 | 内容及单位 |
| --- | --- |
| `format`, `schemaVersion` | `tensorarchitect-operational-energy`，版本 1 |
| `basis` | 非空来源；可记录日期、确认人、备注、原资料 SHA-256。记录不认证资料真实性。 |
| `boundary.floorAreaM2` | 正面积，m²；必须给面积来源。 |
| `boundary.weatherKey/useProfileKey/thermalServiceKey` | 明确气象、使用时段和冷热服务边界的标识，每项都有来源文字。相同标识不代表外部证据已经验证。 |
| `period.start/end` | 含秒和明确时区的 ISO 时间戳，例如 `2026-01-01T00:00:00+08:00`；最多 366 天。 |
| `systems.heating` | 能源为 `electricity`、`district-heat` 或 `none`，并附来源。 |
| `systems.cooling` | 能源为 `electricity` 或 `none`，并附来源。当前不支持购冷。 |
| `systems.photovoltaic.maximumExportKW` | 明确外送功率上限；0 表示不得外送，不表示没有光伏。需给来源。 |
| `steps` | 1–20,000 个有编号、起止及来源的时间步，顺序递增、不重叠，全部在声明时段内。 |

每个时间步要求下列输入，均为该时段平均值，输入功率不可同时混用峰值或累计电量：

| 字段 | 解释 |
| --- | --- |
| `heatingDemandKW`, `coolingDemandKW` | 服务边界收到的冷热需求，kW，非设备电气输入。两者可同时为正，例如不同区域需求；本模块不自动推断热回收。 |
| `heatingPerformanceRatio` | 电供热时为收到热量/电输入的性能比；购热时为收到热量/购热量的输送换热效率，后者不得大于 1。 |
| `coolingPerformanceRatio` | 收到冷量/电输入的性能比。 |
| `performanceSource` | 两项性能输入的来源，包括所涵盖的边界。系统为 `none` 时对应需求须为 0、性能比须显式 `null`。 |
| `electricLoadsKW` | 必填 `fans/pumps/lighting/equipment/other` 五项独立电气输入；不能再次计入已按性能比求得的冷热机电输入。 |
| `pvGenerationKW` | 交流母线可用光伏功率，已扣除逆变、相关转换损耗，尚未扣除本模块算出的弃光。 |
| `gridCarbonKgCO2ePerKWh`, `districtHeatCarbonKgCO2ePerKWh` | 明示购电/购热因子，kgCO₂e/kWh，均必填。未使用能源的因子保留为共同比较情景，不乘入不存在的能源消耗。 |
| `carbonFactorSource` | 因子的地区、年份、核算方法等依据。不内置或推测中国电网、校园热源或合同电力的因子。 |

所有数字都必须是有限数值；不接受数字字符串、漏填或负功率。格式拒绝未知字段，避免把已经计算的购电量、系统电输入等作为第二份需求重复加入。输入并不改变原项目模型。

## 实际计算

时间长度由两个带时区的时间戳之差计算，不假定每行恰好一小时。各能源逐步积分后采用补偿求和。

\[
E_i = \overline{P}_i \Delta t_i
\]

电供热和制冷的输入分别为 `heatingDemandKW / heatingPerformanceRatio`、`coolingDemandKW / coolingPerformanceRatio`。购热为 `heatingDemandKW / heatingPerformanceRatio`，不会再把收到的热量加作第二笔购热。独立风机、水泵、照明、设备和其他电负荷与电供冷热输入汇总为电气需求。

每步采用自用优先的显式光伏分配：

1. 自用为光伏可用功率与电气需求的较小者。
2. 购电为电气需求减光伏可用功率后的正部分。
3. 光伏余量先按外送上限外送，再将剩余列作弃用。
4. 外送不抵消其他时段的购电；不模拟储能或净计量合同。

因此应分别满足：

\[
E_\mathrm{demand}=E_\mathrm{import}+E_\mathrm{PV,self}
\]

\[
E_\mathrm{PV,available}=E_\mathrm{PV,self}+E_\mathrm{export}+E_\mathrm{curtailed}
\]

运行碳只合计每步的购电乘购电因子与购热乘购热因子。`exportCreditKgCO2e` 为 0，外送导致的电网避免排放不扣入本结果。未计算燃料燃烧、制冷剂泄漏、材料隐含碳或可再生能源属性证书交易；因此此结果不是完整范围 1/2/3 企业清单，也不是 GHG Protocol 合规认证。

购入最终能源 EUI 将购电和购热的 kWh 按明示面积相除。这是同量纲最终能源账本；不自动转换为一次能源、标准煤或中国法定节能指标。

## 时间覆盖和可比较性

`coverage.periodStatus` 只有在完整、连续覆盖同一时区偏移下的一个公历年时才为 `annual`；平年 8760 小时，闰年 8784 小时。其他结果均为 `partial-period`。缺少的开始、中间和结束时段分别列在 `coverage.gaps`，不补零、不插值、不重复典型日，`annualized` 始终为 `false`。年度 EUI 在非全年结果中为 `null`。

时间覆盖完整只证明输入时序覆盖，不能证明设备模型、负荷模拟或实际测量已经有效。整个年度填一行恒定均值时，其含义仍然是使用者明示的恒定均值账本，不是自动完成了逐时热负荷模拟。

`compareOperationalEnergy` 当前限定为 **固定需求的系统与供能比较**。两种输入必须具有相同面积、气象标识、使用时段标识、冷热服务标识、声明期间及每一步的时间边界；每步冷热需求、五项独立电需求、两种碳因子也必须完全相同。这样不能靠把风机功率、照明或冷热需求减成 0 取得改善率。不同排放因子属于外部情景变化，此接口拒绝把它算作技术方案改善。

可改变的部分为系统能源种类、设备性能比、光伏可用功率和外送条件。改变围护、通风服务、照明效率等所产生的需求曲线差异，需要另行提供并验证等服务条件，本接口当前拒绝计算。源标识和数值相同仍是输入契约检查，不是对外部证据的真实性背书。

结果分别列出电气需求、购电、购热、购入最终能源、运行碳的绝对变化与比例。光伏导致的购电下降和系统效率导致的电气需求下降分开呈现；基准为 0 时比例返回 `null`。

## 输出及追溯

- `input`：规范化原始输入，独立拷贝。
- `inputHash`：沿用平台 `fnv1a64` 变更指纹，明确标为非认证摘要；交付包仍应另行对实际文件计算 SHA-256。
- `inputEvidence`：依据、边界、系统来源及逐时输入来源，`verified: false`。
- `coverage`：期间性质、声明/已提供/缺失小时数、缺时区间。
- `results.totals`：分项电输入、热输入、光伏分配、购入能源、碳。
- `results.steps`：逐步输入来源、时长、功率、能源与碳结果。
- `results.eui/carbon/photovoltaic/peaks/balances`：面积指标、碳边界、光伏使用率、期间均值峰值及守恒残差。
- `engineeringApproved/regulatoryComplianceChecked/readyForConstruction` 均为 `false`。

报告 HTML 包含公式、汇总、逐时结果、来源与可复算原始输入；所有输入文字均经过 HTML 转义。计算与比较不读取外部网页、执行代码或接受调用方提供的成功标志。

## 独立数值证据

运行：

```bash
node --test tests/operational-energy.test.mjs
```

合成三小时方案的手算：第一小时 `8/4 + 1.5 = 3.5 kW`；后两小时 `12/3 + 1.5 = 5.5 kW`。后两小时光伏每小时提供 8 kWh，其中自用 5.5、外送 1、弃用 1.5 kWh。

| 量 | 独立期望值 |
| --- | ---: |
| 方案电气需求 | 14.5 kWh |
| 方案购电 | 3.5 kWh |
| 光伏可用/自用/外送/弃用 | 16 / 11 / 2 / 3 kWh |
| 方案购电运行碳 | 1.75 kgCO₂e |
| 基准电气需求及购电 | 20.5 kWh |
| 基准购电运行碳 | 10.25 kgCO₂e |
| 电气需求减少比例 | 6 / 20.5 = 29.2682927% |
| 购电减少比例 | 17 / 20.5 = 82.9268293% |
| 购热例：12 kWh 热需求、效率0.8 | 购热15 kWh，损失3 kWh |

测试还核对每步/总量能量平衡、光伏跨时抵扣被禁止、普通/闰年、时区等价、缺时、非法日期与重叠、不同服务和碳因子的比较拒绝、未定义比例、有限结果、输入隔离及报告转义。

## 方法来源

1. [EnergyPlus 26.2 Engineering Reference — Whole-Facility Electric Service](https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/20.1-section-whole-facility-electric-service.html)：区分需求、生产、购电和外送，对时段平均功率按时长积分。本模块采用这一能量收支分账方式，但不运行或替代 EnergyPlus。
2. [GHG Protocol Scope 2 Guidance](https://ghgprotocol.org/sites/default/files/standards/Scope%202%20Guidance_Final_Sept26.pdf)，§5.4、§6.9：购电核算使用总购入量；避免排放需要另行报告，不以外送净抵清单。这里只用作购能与外送边界的方法参考，不宣称满足完整企业碳核算规则。

查阅日期：2026-12-08。项目适用的中国建筑节能和碳排放计算标准、因子版本、数据边界和校审证据仍须由工程设计流程单独核定。
