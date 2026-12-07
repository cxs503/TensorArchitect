# 施工深化、专业计算、造价与审查包

本模块把既有建筑模型的图纸、受限工程计算、工程量、显式预算及人工待决事项汇集为同一项目版本的协调包。它使用现有真实几何与求解器，不生成默认荷载、设备选型、虚构单价或默认专业签审。

交付阶段固定为 `coordination-draft`。`engineeringApproved`、`regulatoryComplianceChecked` 和 `readyForConstruction` 保持 `false`。完整结构、机电、消防与施工节点设计缺口在报告中逐专业列出，不能通过填写一个布尔值隐藏。

## 文件与入口

- `dist/core/construction-workflow.js`：工程条件侧车、规范来源登记、人工待决、能力覆盖、实际计算与出图、ZIP。
- `dist/core/construction-cost.js`：来源明确、版本绑定的清单计算与分专业造价。
- `tests/construction-workflow.test.mjs`：完整性、预算边界、币种、变更失效、真实计算状态和交付字节验证。

模块不扩展 `tensorarchitect-building` 的严格主格式。工程条件使用独立的 `construction-context.json`，主项目仍通过现有 `normalizeBuildingProject` 验证。

## 稳定接口

```js
import {
  CONSTRUCTION_DISCIPLINES,
  createConstructionContext,
  analyzeConstructionWorkflow,
  createConstructionPackage,
  exportConstructionBudgetCSV,
} from './core/construction-workflow.js';

// project 是当前支持格式中经过几何核对的原生项目。
// 草图的尺寸、层高、对象及工程条件必须通过上游输入流程明确。
const context = createConstructionContext(project, {
  location: '填写实际项目地区',
  requiredDisciplines: [
    'architecture', 'structure', 'hvac',
    'electrical', 'low-voltage', 'fire', 'plumbing',
  ],
  budget: {
    currency: 'CNY',
    limit: null,                       // 没有输入上限时保持未知；0 也是有效上限
    stage: 'drawing-budget',
    scope: '',                         // 说明包含与排除的费用范围
    scopeDeclaredComplete: false,
    measurementMode: 'raw',
    items: [],
  },
});

const report = analyzeConstructionWorkflow(project, context);
const delivery = await createConstructionPackage(project, context);
// delivery.bytes / delivery.zip 为可下载的真实 ZIP 字节。
// delivery.files / manifest / report 可用于界面、归档和独立验收。
```

其他导出：

- `normalizeConstructionContext(input, project)`
- `REQUIRED_CONSTRUCTION_CONDITIONS`
- `DEFAULT_CONSTRUCTION_DISCIPLINES`
- `normalizeConstructionBudget(input, project, {sourceProjectKey})`
- `calculateConstructionBudget(project, input, {objects, requiredDisciplines, measurement, sourceProjectKey})`

`analyzeConstructionWorkflow` 支持 `createdAt`、`drawingOptions`、`coordination`、`engineering` 选项。测试与归档可显式给定 `createdAt`，格式为可解析的 ISO 时间。输出中的计算、图纸与预算均绑定当前规范化项目。

## 工程条件与规范来源

侧车包含以下字段：

| 字段 | 内容 |
|---|---|
| `projectId` / `sourceProjectKey` | 项目身份及条件确认时的源版本指纹 |
| `location` | 实际项目地区 |
| `requiredDisciplines` | 本轮要求覆盖的专业；默认七个专业 |
| `conditions` | 工程输入值、单位、来源、确认状态、确认人及关联对象 |
| `standards` | 规范名称、编号、版本、地区、生效日期、来源和适用性记录 |
| `decisions` | 人工待决事项、决定、依据、决定人及绑定版本 |
| `budget` | 显式清单与总体预算控制输入 |
| `measurement` | 可选的项目构件扣减计量配置 |

默认条件包括草图比例与关键尺寸、项目地区、用途、结构体系、地勘、设计作用、暖通设计条件、供电、弱电需求、消防依据、给排水接驳及造价范围。未提供的条件显示为待补，不使用示例假设补齐。

条件格式：

```js
{
  id: 'source-dimensions',
  name: '草图比例、关键尺寸与层高',
  discipline: 'architecture',
  value: '',                 // 字符串、有限数字或布尔值
  unit: '',
  source: '',
  status: 'unconfirmed',     // 或 confirmed
  confirmedBy: '',
  objectIds: [],
}
```

`confirmed` 同时需要条件值、来源与确认人。该状态表示输入记录完整，不认证身份或证明专业结论正确。规范记录也仅表示来源与适用性已登记，不表示条文已全部转换为可执行检查。

规范行：

```js
{
  id: 'PROJECT-STANDARD-1', title: '填写规范名称',
  code: '', version: '', region: '', effectiveDate: null,
  source: '', discipline: 'general',
  applicability: 'unconfirmed', // applicable / not-applicable
  confirmedBy: '',
}
```

人工待决行：

```js
{
  id: 'DECISION-1', title: '待确定的构造或专业接口',
  discipline: 'architecture', status: 'open', // resolved
  note: '', decidedBy: '', objectIds: [],
  // sourceProjectKey 由新建侧车时绑定，已保存的旧指纹不会自动更新。
}
```

## 当前工程计算的实际范围

| 专业 | 可执行部分 | 仍未实现的完整设计任务 |
|---|---|---|
| 建筑 | 当前几何平立剖、空间与自定义尺寸检查 | 完整节点、做法、法定规划与综合专项审查 |
| 结构 | 二维线弹性 Euler–Bernoulli 杆系、明确输入与残差检查 | 整栋三维、抗震、稳定、荷载组合、承载力、配筋及基础设计 |
| 暖通 | 给定条件的稳态不可压管网、几何协调 | 冷热负荷、设备与系统选型、控制及完整暖通设计 |
| 给排水 | 给定需求、恒压泵的稳态网络 | 用水/排水设计、水源、选型、雨水及完整系统设计 |
| 强弱电 | 明确对象的几何协调 | 供配电、短路、电压降、保护配合、通信安防系统设计 |
| 消防 | 显式项目阈值的有限空间路线与信息检查 | 完整防火、疏散、消防水、电、报警联动及防排烟设计 |

`engineeringReport` 中 `invalid`、`failed`、`not-converged`、`requires-review`、`stale`、`not-configured` 均保留，不在汇总时改写成通过。

已有 `docs/bim-engineering-independent-validation.json` 记录的是受限方法的独立数值对照。应用必须以该报告的源文件摘要和适用工况判断复用范围；新增协调包不将其扩大为整栋工程认证。

## 预算数据与完整性

清单行承接现有 lifecycle 明细的数量、单价、构件关联和币种，再增加专业、报价来源与日期、计量依据、费用代码和源版本。

```js
{
  id: 'COST-001', name: '填写实际费用项目',
  discipline: 'structure',
  objectIds: [],
  unit: 'm³',
  quantitySource: 'netVolume', // manual / count / length / area / mass
  quantity: null,
  unitRate: null,
  currency: 'CNY',
  kind: 'material',           // labor / plant / other
  factor: 1,
  priceSource: '',
  priceDate: null,            // YYYY-MM-DD
  measurementBasis: '',
  scopeCode: '',
}
```

规则：

1. 缺数量或单价的行，`cost=null`；不以零价替代。
2. 缺报价来源、日期或计量口径，行保持 `incomplete`，即使数值上可以相乘。
3. `knownCost` 是所选币种的已计算金额小计。只有所有要求专业有清单、所有行完整、范围明确且声明完整时，`totalCost` 才有值。
4. 不同币种独立合计，不执行隐式换汇。存在非预算币种的清单时，不生成单币种完整总价。
5. 已知金额超过上限即可报告 `over-budget`，同时保留其他未知费用；未知费用不会掩盖已知超支。
6. 预算上限为 `null` 表示未设置，`0` 是真实的零上限。
7. 完整且未超限的预算状态为 `within-budget`，与工程合规保持分离。
8. 原有 `bim.engineering.lifecycle.costItems` 可直接导入，但不会为它们生成缺失报价来源、日期或人工数量确认。
9. 自动数量需与单位匹配。长度为 m、面积为 m²、体积为 m³、质量为 kg，其他单位应由用户明确换算为人工清单，不能隐式处理。

预算阶段分别接受 `estimate`、`design-estimate`、`drawing-budget`。这些字段说明使用目的，不自动提升计价深度或赋予法定效力。

### 几何原量与项目扣减

默认 `measurementMode: 'raw'` 使用当前原生几何量。构件之间的交接、法定计价扣减、钢筋、税费、措施费及未建模项目没有被自动补齐。

选择 `project-deduction` 时，仅对 `netVolume` 体积清单采用 `measureBimQuantities` 的项目优先级扣减结果，并验证：

- 报告对应当前项目、版本与指纹；
- 报告正文与 `reportKey` 一致；
- 项目计量规则已明确确认；
- 所选对象全部实际计量；
- 不以整体扣减比例猜测多层材料量，也不自动混合材料套价。

该规则是明确的项目计量约定，不宣称实现国家或地方完整清单计量规则。

## 变更与失效

重新计算始终使用当前项目，但不会把旧条件、旧人工数量或旧范围声明自动改成当前确认：

- 已确认条件、规范适用性、已解决决策在旧指纹下显示 `stale`。
- 人工清单数量绑定的项目变化后，其当前 `cost=null`。
- 自动几何数量重新计算，但旧“范围完整”声明仍需复核新对象、删除对象与费用影响。
- 结构、管网保持既有几何关联检测；源模型变化后，旧分析结果继续以 `stale` 呈现。

复核后由明确编辑动作重新绑定已核对事项。批量替换所有指纹会丢失待复核信息，不应作为自动更新方法。

指纹用于发现陈旧记录，不提供身份认证。交付包另外以 SHA-256 绑定实际文件字节。

## 交付包

`createConstructionPackage` 从同一个规范化项目生成：

- 原生项目与施工深化侧车；
- 当前工程输入和实际工程计算结果；
- 全部检查及人工待补清单；
- 分专业预算 JSON/CSV、工程量和对象台账；
- 规范来源清单；
- 当前实际生成的 SVG、毫米 DXF、可打印 HTML 图册及 IFC；
- 可选的构件扣减计量报告；
- 文件大小、SHA-256、项目版本和交付阶段清单。

SVG、DXF、IFC 保留原有出图及交换能力边界；本模块没有增造结构配筋图、机电系统图或专业节点。完整报告中的缺项与失败项始终进入交付包。

## 验证

```sh
node --test tests/construction-workflow.test.mjs
```

验证覆盖：缺价与缺来源、专业缺项、零上限、已知超支、币种分列、人工数量与范围失效、自动数量重算、单位错误、规范/决策版本、框架和管网真实结果/失败/陈旧状态、计量报告篡改与失效，以及 ZIP 全部文件的摘要、大小和一致版本。

独立文件回读验收见 [施工深化协调包验证](./validation/construction/README.md)。`scripts/verify-construction-package.mjs` 从明确的 L 形与斜边程序化参考候选生成原生项目及 ZIP，`scripts/verify-construction-package.py` 用 IfcOpenShell、ezdxf 和 Shapely 实际回读 IFC/DXF、校核单位与尺寸，并验证房间不计实体材料体积、原生楼板不重复、未知预算不补零。该验收明确记录 `visionExecuted:false`，不将参考候选当作视觉模型输出。
