# 结构模型、外部计算交换与矩形截面设计

本模块把显式 BIM 轴线、结构分析参数、外部结果和单截面设计接入同一生产工作区。它实际验证输入、计算数值并生成明细表；各项适用范围和未完成设计分别保存。公开算例均为合成输入，不含委托项目文件。

## 工具与状态

核心模块：`dist/core/structural-design.js`。统一入口为 `await runStructuralDesignTool(toolId, input)`；`listStructuralDesignTools()` 返回工具说明、参数样例、必需字段、单位和可绑定结果路径。

| 工具 ID | 实际动作 | 返回状态 |
|---|---|---|
| `structure.model.from-bim` | 验证世界轴线、显式节点、引用、材料、截面及荷载，形成旧三维杆系模块可直接计算的模型 | `prepared`、`requires-review` 或 `requires-correction` |
| `structure.external.prepare` | 建立项目、分析模型、任务及软件版本的 SHA-256 交换契约 | `awaiting-external` |
| `structure.external.import` | 读取外部响应，核对当前版本、完整对象覆盖、单位和实际报告内容；独立复核静力整体平衡 | `imported` 或 `requires-correction` |
| `structure.rc.rectangular-flexure` | 根据明确的材料与截面限制，求单筋矩形截面受弯和同直径单层排筋候选，核对给定配筋 | `calculated` 或 `requires-correction` |

`prepared` 仅表示模型已整理，`awaiting-external` 表示外部计算尚未执行，`imported` 仅表示接收检查完成。任何状态均不授予工程签审或施工就绪；`engineeringApproved`、`regulatoryComplianceChecked` 和 `readyForConstruction` 保持 `false`。

每个结果统一包含 `results`、`tables`、`diagrams`、`issues`、`limitations` 和方法来源。表格是真实输出；图为明确注明的连接或力学示意，不伪造钢筋节点和其他未设计构件。

## 1. BIM 至显式杆系模型

### 输入

```js
const result = await runStructuralDesignTool('structure.model.from-bim', {
  project,                    // 当前原生建筑/BIM 模型
  modelId: 'ANALYSIS-1',
  name: '本次显式杆系',
  basis: {source: '经过确认的分析方案与条件版本'},
  toleranceM: 0.001,           // 必须显式填写；支持 0–0.01 m
  nodes,                      // 世界坐标、六自由度约束及支座位移
  memberAssignments,          // BIM ID ↔ 杆件 ID、I/J 节点、材料、截面、localY
  materials,                  // E、G、density 及来源，均须明确
  sections,                   // A、Iy、Iz、J 及来源，均须明确
  loadCases,                  // 节点力/力矩、局部均布载、显式自重
  combinations,               // 显式系数；不自动选取规范组合
  assumptions: []
});
// 输入可用时：result.results.model 可直接传 runFrame3DLoadCombinations。
```

`memberAssignments` 的每项字段如下：

```json
{
  "id": "M1",
  "objectId": "BIM-BEAM-1",
  "from": "N1",
  "to": "N2",
  "materialId": "MAT1",
  "sectionId": "SEC1",
  "localY": [0, 1, 0]
}
```

节点、截面、荷载等字段沿用 [STRUCTURAL_FRAME3D.md](STRUCTURAL_FRAME3D.md) 的严格模式与显式 SI 单位。建模入口额外要求材料密度，避免后续自重计算遗漏。模型规模沿用三维杆系的 80 节点、400 杆件、16 工况和 24 组合上限。

### 实际几何核对

支持原生 `segment` 梁柱，以及原生 `box` 竖直柱的质心轴线。线段端点加上所属建筑的平面坐标和所属楼层标高后，与分析节点的世界坐标逐端核对。旋转柱使用旋转后的截面质心，不把盒子角点作为柱轴。I/J 方向可以反向；映射表保留 `forward` / `reverse`。

模型中的每个杆件必须关联一个实际、未拆除、受支持的 BIM 梁或柱。相同实体不可被多个未说明的完整杆件重复占用；想将一根实体分成多个分析单元时，需要后续的显式分段映射扩展。未知实体、盒体梁的猜测轴线、错误世界坐标或超出指定容差的节点会被拒绝。

不同节点 ID 落在容差范围内时，程序保留两者并列为需要修正，`results.model` 返回 `null`；不会静默焊接。独立连接分量也会逐项列出。未纳入的梁柱，以及板、屋面、基础、明确为结构或承重的墙保留在覆盖缺项中。

轴线端点一致不证明以下条件一致，因此这些验证字段明确为 `false`：材料实际性能、有效/开裂截面、荷载和支承、完整承重体系。程序不会根据“混凝土”“C30”之类名称推导 E、G、密度、荷载或构造系数。

## 2. 外部计算任务与结果

### 生成任务

```js
const prepared = await runStructuralDesignTool('structure.external.prepare', {
  project,
  model: modelResult.results.model,
  requestedScopes: ['static-frame'],
  solver: {name: '实际求解器名称', version: '实际版本'},
  taskId: 'STRUCTURAL-EXTERNAL-1',
  toleranceM: 0.001,
  equilibriumRelativeTolerance: 1e-6
});
const task = prepared.results.task;
```

当前导出的是严格 JSON 契约，没有连接或执行 YJK、PKPM、ETABS、SAP2000 等软件；`externalSolverExecuted` 和 `nativeSolverAdapterAvailable` 为 `false`。实际宿主适配器必须实现该契约，或由工程人员从已执行软件导出符合契约的响应。

允许登记 `static-frame`、`modal`、`response-spectrum`、`shell`、`second-order`、`member-design`、`foundation` 七类外部范围。但目前任务内的模型只有直杆与显式静力输入；其他范围进入 `unsupportedInputScopes`，显示所需专业模型尚未提供。添加范围名称不会自动生成壳单元、质量、谱、土弹簧或完整构件设计。

### 摘要绑定

程序先归一化项目和分析模型，以 UTF-8 的规范 JSON 计算 SHA-256。对象键按排序写入，数组保留顺序，数值使用 JSON 数值表示。

- 项目摘要覆盖当前完整归一化项目，而不仅是版号或选中的构件。
- 分析摘要覆盖完整模型、材料、截面、支承、荷载、组合、假设及来源项目摘要。
- 任务摘要覆盖除 `taskSHA256` 自身以外的全部任务内容，包括软件版本、请求范围、轴线容差和数值平衡容差。
- 导入时从当前项目重新构造任务，核对完整内容。即使未增加版号，几何或其他项目内容变化也会使原任务过期。

摘要是内容对应证据，不是发件人认证、外部软件执行证明或电子签章。

### 响应内容

导入调用为：

```js
const imported = await runStructuralDesignTool('structure.external.import', {
  project,
  task,
  response
});
```

`response` 顶层结构：

```text
format: "tensorarchitect-structural-response"
schemaVersion: 1
taskId / taskSHA256 / projectSHA256 / analysisSHA256
solver: {name, version}
runId / executedAt（真实 UTC ISO 日期）
units: {length:"m", force:"N", stress:"Pa", mass:"kg", rotation:"rad", moment:"N·m"}
cases: [{id, nodes:[...], members:[...]}]
scopeResults: [{scope, status, reportSha256, summary}]
attachments: [{id, name, mediaType, encoding, content, sha256}]
```

每个已请求范围必须返回 `completed`、`failed` 或 `not-run`。声明 `completed` 的范围必须引用实际随响应传入的报告内容。仅提供文件名、外链、摘要或“通过”字样会被拒绝。附件可为 JSON、纯文本、HTML 或 PDF，使用 UTF-8 或 base64；PDF 必须使用 base64，另核对文件头。逐个附件核对实际字节的 SHA-256，最大 8 MiB，累计最大 12 MiB。JSON 附件额外执行解析和有限数值检查；此处不声称完成 PDF/HTML 的内容真实性审查。

`static-frame` 声明完成时，原模型的每个工况和每个组合必须完整返回全部节点和杆件：

| 结果项 | 字段 | 单位/顺序 |
|---|---|---|
| 节点 | `id` | 原分析节点 ID |
| 节点 | `displacementM`、`rotationRad` | 全局 X/Y/Z 的三项平移 m 和转角 rad |
| 节点 | `reactionN`、`reactionNm` | 全局 X/Y/Z 的三项支座反力 N 和反力矩 N·m |
| 杆件 | `id`、`objectId` | 原杆件 ID 及唯一对应的 BIM ID |
| 杆件 | `localEndForces` | `FxI,FyI,FzI,MxI,MyI,MzI,FxJ,FyJ,FzJ,MxJ,MyJ,MzJ` |

局部端力顺序和符号采用现有三维杆系核心的定义。外部软件适配器负责转换其原生约定；仅改单位标签或复制同名字段不足以满足契约。

### 独立静力平衡

程序直接从任务内的节点载荷、局部均布载、显式自重和组合系数求总外力与总外力矩；以首个节点为稳定的力矩参考原点，把外部反力加入后独立核对。反力矩也按同一原点换算。力和力矩各自归一化，避免把 N 与 N·m 混入一个分母。

平衡不满足输入容差时保留原始外部结果并返回 `requires-correction`、`importChecksPassed:false`，阻止其被视为可用设计依据。平衡通过只证明整体静力条件；不证明位移、本构、构件端力、模态、抗震、配筋或地基结果正确。非静力报告只接收并保留外部来源，明确列为该平台未复算。

## 3. 单筋矩形正截面受弯与单层排筋

所有尺寸用 mm，材料设计强度用 MPa，弯矩用 kN·m，钢筋面积用 mm²。输入必须明确：

- 已按工程设计条件确定的正数弯矩大小，以及上部或下部受拉；不把带符号构件内力静默转为截面设计作用。
- 截面宽高、保护层、箍筋直径、最小净距及净距/直径限制。
- `fcDesignMPa`、`fyDesignMPa`、`alpha1`、`xiLimit`、`rhoMin`，及最小配筋率分母使用毛截面 `b*h` 还是有效截面 `b*d`。
- 候选钢筋直径与最少/最多根数；可另提供一组已选配筋进行核对。
- 来源、标准号、版次、条款记录；这些文字用于追溯，不自动证明适用。

计算基于显式的等效矩形压区和屈服受拉钢筋合力：

\[
\alpha_1 f_c b x=f_y A_s,\qquad
M=f_y A_s(d-x/2),\qquad
d=h-c-\phi_{st}-\phi_s/2.
\]

所需压区深度取二次方程的较小根。实现采用其稳定的等价形式，避免小弯矩下 `1-sqrt(1-ε)` 的相减精度损失。对每个候选直径重新计算钢筋中心和有效高度，逐个检查受弯值、`x/d`、最小配筋和单层净距，再按钢筋面积、根数、直径排序。

超过显式 `xiLimit` 时不继续输出基于受拉钢筋已屈服假设的抗弯值，`capacityKNm` 返回 `null`。有效高度不足时也保留空的不可计算结果，不产生 NaN/Infinity。候选清单无可行解会列出修正项；已给定配筋单独核对，可以独立于候选目录成立。

结果提供真实单层钢筋中心坐标 `barPositions`，以及推荐和给定方案各自的面积、有效高度、压区深度、净距与失败项目。该坐标只描述本截面的受拉单层排布，不是整根梁或完整施工节点。

不覆盖轴力与双向弯曲、受压钢筋、剪扭、预应力、裂缝与挠度、锚固搭接、抗震构造、耐久防火及完整内力包络。没有从一个截面的 `calculated` 推断这些设计已经完成。

## 4. 生产工作区的结果绑定

工具目录以完整路径给出 `outputUnits`。例如：

| 来源结果路径 | 类型/单位 |
|---|---|
| `structure.model.from-bim` → `results.model` | `frame3d-model` |
| `structure.external.prepare` → `results.task` | `structural-external-task` |
| `structure.external.import` → `results.cases.*.nodes.*.displacementM.*` | `m` |
| 同工具 → `results.cases.*.members.*.localEndForces.3` | `N·m` |
| `structure.rc.rectangular-flexure` → `results.selected.steelAreaMm2` | `mm²` |
| 同工具 → `results.selected.capacityKNm` | `kN·m` |

`*` 只匹配数字数组索引；不能将输入回显、任意字段或未列出的结果树声称成一种单位。节点/杆件数组形状由结构模块验证。空值代表当前范围不可得，不能作为下游已计算参数。

## 验证

执行：

```bash
node --test tests/structural-design.test.mjs
```

当前 24 项测试覆盖以下真实风险：

- 世界坐标、柱旋转质心、反向 I/J、错误对象、拆除对象、未知密度、孤立节点、相邻但未连接节点和未纳入对象。
- 建模后运行现有三维求解器，并核对已独立推导的悬臂位移。
- `createStructuralDesignExample()` 提供显式选择后载入的一柱一梁公开模型及真实建模 → 求解 → 外部任务准备输入；端力算例独立叠加柱端矩转角、轴向缩短和梁挠度核对，不包含伪造的外部求解响应。
- 完整版本和任务摘要、附件字节内容、单位、工况与节点/杆件覆盖、外部结果的独立整体平衡。
- 具有 `d=400 mm`、`As=400 mm²`、压区 `x=40 mm` 的独立平衡算例，恢复 `30.4 kN·m` 抗弯值。
- 超筋、超大需求、净距不足、最小配筋、无效有效高度，以及不在候选目录中的给定配筋。
- 访问器、原型字段、稀疏数组、循环输入和非有限数值不会进入计算。

以上验证没有执行商业结构求解器，没有证明所有中国规范条文已实现，也没有签发任何真实工程。

## 方法与版本来源

2026-12-08 核对：

1. [住建部公告 2024 年第 62 号](https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2024/art_17339_778180.html)：确认 GB/T 50010-2010 名称及 2024 年修订实施信息；只作为版本元数据，不称为已获得完整条款实现。
2. [FHWA，PSC Girder Example — Deck Slab Design，Design Step 4.8](https://www.fhwa.dot.gov/Bridge/lrfd/pscus04.cfm)：用于单筋矩形截面平衡、压区及力臂推导。实现使用用户明确提供的设计强度和系数，不移用该示例的 AASHTO 系数。
3. [OpenSees Elastic Beam Column Element](https://opensees.github.io/OpenSeesDocumentation/user/manual/model/elements/elasticBeamColumn.html)：用于说明三维杆系参数和范围。实际本地数值求解仍由平台既有核心执行，外部交换工具不声称运行 OpenSees。
