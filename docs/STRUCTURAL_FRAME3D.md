# 三维杆系计算与可复算计算书

此模块将明确的空间杆系、材料、截面、边界、工况及组合转成实际静力结果。它是施工深化流程中的有限范围计算工具，不是整栋建筑结构设计或施工签发模块。

## 已实现范围

- 每节点六个自由度，顺序为 `ux, uy, uz, rx, ry, rz`；三维直杆采用十二自由度 Euler–Bernoulli 线弹性单元。
- 轴向、两个主轴方向弯曲和 Saint-Venant 扭转；材料输入 `E/G`，截面输入 `A/Iy/Iz/J`。
- 用户指定截面方向、刚性节点、显式约束及非零支座位移；不自动创建或猜测支座。
- 全局坐标的节点力与节点矩；局部坐标的均布三向力及均布扭矩；由显式密度、截面面积及重力向量计算自重。
- 多工况与用户显式系数组合；复用同一缩放 Cholesky 分解求解多个右端项。
- 节点位移、转角、反力、反力矩，杆件局部端力，内部截面力及其解析极值，变形采样、应变能、方程残差和整体平衡残差。
- 分别提供工况和组合包络，保留控制工况/组合 ID、极值位置、杆件 `objectId` 映射及输入变化摘要。
- 由同一输入重新求解生成可打印 HTML 计算书，包含原始可复算 JSON；HTML 对用户文本转义。

未实现三维剪力墙/壳、抗震/模态/反应谱/时程、P–Delta、二阶稳定、材料塑性、节点释放、刚域/偏心、剪切变形、翘曲扭转、混凝土承载力/配筋/裂缝、钢构件稳定、地基基础和抗浮。未执行中国现行规范的自动荷载组合。`ULS`、`SLS` 是输入标签，不是通过某项验算的判定。所有输出的 `engineeringApproved`、`regulatoryComplianceChecked` 和 `readyForConstruction` 均为 `false`。

## 入口和示例

源文件：`dist/core/structural-frame3d.js`。输入示例：`examples/engineering/frame3d-cantilever.json`，明确标为合成解析基准，不代表实际工程。

```js
import {
  normalizeFrame3D,
  solveLinearFrame3D,
  runFrame3DLoadCombinations,
  exportFrame3DCalculationHTML,
} from './dist/core/structural-frame3d.js';

const normalized = normalizeFrame3D(input);
const one = solveLinearFrame3D(normalized, {loadCaseId: 'P'});
const all = runFrame3DLoadCombinations(normalized, {samplesPerMember: 12});
const html = exportFrame3DCalculationHTML(normalized);
```

`solveLinearFrame3D` 在只有一个工况时可省略 `loadCaseId`；多个工况时必须选定工况。组合只由 `runFrame3DLoadCombinations` 执行；不存在的组合不会自动创建。计算书函数接收模型输入并重新计算，不能通过传入伪造的 `solved: true` 结果生成合格书。

## 严格输入契约

根对象为 `format: "tensorarchitect-frame3d"`、`schemaVersion: 1`，具备 `id`、可选 `name`，以及下列字段。未知字段、数值字符串、非有限数、缺失引用、重复 ID、重复工况载荷记录和不支持的单元参数直接拒绝。

| 字段 | 内容与单位 |
|---|---|
| `units` | 必须明确为 `{length:"m", force:"N", stress:"Pa", mass:"kg", rotation:"rad"}`，不静默换算毫米或千牛。 |
| `basis` | 必填 `source`；可选 `sourceDocumentHash` 为 64 位十六进制 SHA-256，`confirmedBy` 为记录人。来源记录不等于认证。 |
| `sourceRevision` / `sourceModelHash` | 可选非负整数版本与模型 SHA-256。模块记录但不自动加载或核验外部 BIM。 |
| `nodes[]` | `id`、`position[3]`、显式布尔 `restraints[6]`、可选 `prescribed[6]`。位移/转角单位分别为 m/rad；自由 DOF 的 prescribed 必须为零。 |
| `materials[]` | `id, E, G, source`；可选 `density` (kg/m³)，施加自重时每个已使用材料必须具有正密度。 |
| `sections[]` | `id, A, Iy, Iz, J, source`；A 为 m²，其余为 m⁴，均须为正值，y/z 为主轴。 |
| `members[]` | `id, from, to, materialId, sectionId, localY[3]`；可选 `objectId` 仅用于追溯。 |
| `loadCases[]` | `id, source`，可选 `name`；`nodalLoads`、`memberLoads` 可为空；可选 `gravity`。 |
| `nodalLoads[]` | 每节点一条：`nodeId, forces[3], moments[3]`，全局坐标，单位 N、N·m。 |
| `memberLoads[]` | 每杆件一条：`memberId, forcePerLength[3], torsionPerLength?`，局部坐标，单位 N/m 与 N·m/m。省略扭矩表示零。 |
| `gravity` | `acceleration[3]` 为全局 m/s²，必填 `source`。不会自动施加 9.81 或推定重力方向。 |
| `combinations[]` | `id, source, limitState`，可选 `name`；`factors:[{caseId,factor}]` 显式给出每个系数，允许有意的负系数或零系数。 |
| `assumptions[]` | 可选假设文本数组，随输入保留。 |

节点 prescribed 定义了所有工况与组合共同的边界状态；组合只放大荷载，**共同支座位移始终只施加一次**。不能将它当作独立沉降工况再以荷载系数叠加。独立工况的不同支座位移尚不支持，应分别建立不同模型输入。

### 局部轴和符号

局部 x 从 `from` 指向 `to`。`localY` 是全局方向提示，将其投影至垂直于 x 的平面并归一化得到局部 y；局部 z = x × y，采用右手系。零向量或近似平行杆轴的提示被拒绝。结果 `localAxes` 返回实际三个单位向量。

节点转角均按右手法则，局部弯曲满足 `rz = dv/dx`、`ry = -dw/dx`。12 个端力的顺序为 `FxI,FyI,FzI,MxI,MyI,MzI,FxJ,FyJ,FzJ,MxJ,MyJ,MzJ`，表示按局部正轴的杆端力向量 `k_local * u_local - f_equivalent`。截面力结果使用独立字段 `N,Vy,Vz,T,My,Mz`；从 I 端沿 x 读取。判断软件间符号相容性时，应对照端力与截面力约定，不能仅比较没有轴系定义的六个数。

## 数值方法及结果范围

用直接刚度法组装 `K_global = Tᵀ K_local T`，均布载按一致节点载荷转换；在指定非零支座位移下，约化右端项为 `F_free - K_free,fixed * u_fixed`。对约化矩阵先做对角缩放，再 Cholesky 分解。非正刚度、奇异/病态矩阵和未连接自由度直接拒绝，不用任意对角正则化掩盖机构。

梁的内部变形保留均布载的特解：弯曲含四次项，轴向与扭转含二次项。这样简支均布梁不会因为两端平移均为零而得到“变形为零”。`maxSampledDisplacement` 明确是采样极值；不是完整连续极值解。截面力 `My/Mz` 则检查剪力为零的内部驻点，端力和截面力包络附控制工况。

应变能通过 `N²/(EA) + T²/(GJ) + My²/(EIy) + Mz²/(EIz)` 的三点 Gauss 积分计算，对本模块支持的均布载多项式为精确积分。结果另保留 `nodalQuadraticEnergy = 0.5 uᵀ K u`，但不会把它当作有均布载特解时的完整应变能。例如两端全固定的均布载梁，所有节点位移为零，实际应变能仍为正。

自由 DOF 的力、力矩残差分开归一化；整体力及力矩平衡也分别检查。整体力矩以第一个节点为参考点，避免场地大坐标引入不必要抵消误差。`converged` 仅描述上述数值检查，和材料/规范合规无关。

输入变化摘要由规范化模型生成，格式为 `fnv1a64:...`；它是变化检测标记，不是密码学真实性或签章证据。源文件与交付包可另行使用 SHA-256 绑定。

## 边界及资源限制

每个输入最多 80 节点、400 杆件、16 工况、24 组合。采样分段数为整数 2–40，默认 12；批量结果最多 60,000 个杆件采样点。超限报错，要求拆分任务，不截断输出。稠密矩阵适合小型验证模型和局部分析，不宣称可替代整楼大型稀疏求解器。

## 实际验证

运行：

```sh
node --test tests/structural-frame3d.test.mjs
```

测试覆盖两个主轴悬臂弯曲、轴向、扭转、端矩、三向均布载、分布扭矩、简支内部四次挠度、固定端特解应变能、显式自重、任意整体旋转协变、两杆件连续悬臂、非零支座位移、负系数组合与控制包络、机构和断开节点、严格输入校验及安全报告输出。参考值来自独立的梁解析式，不用自身计算结果生成期望值。

合成悬臂示例取 L=4m、E=200GPa、G=80GPa、A=0.02m²、Iy=2e−5m⁴、Iz=5e−5m⁴、J=1e−5m⁴。

| 核对项 | 解析值 | 本模块实际结果 |
|---|---:|---:|
| P 工况 B 节点 ux (m) | 0.000001 | 0.000001 |
| P 工况 B 节点 uy (m) | −0.004746666666667 | −0.004746666666667 |
| P 工况 B 节点 uz (m) | 0.015 | 0.014999999999999996 |
| P 工况 B 节点 rx (rad) | 0.002 | 0.002 |
| P 工况 B 节点 ry (rad) | −0.0055 | −0.005499999999999999 |
| G 工况 B 节点 uz (m) | −0.01232136 | −0.012321359999999998 |
| C1=1.2G+1.5P，B 节点 uz (m) | 0.007714368 | 0.0077143679999999975 |
| C2=G−P，B 节点 uz (m) | −0.02732136 | −0.027321359999999996 |

这四个运行结果的最大归一化方程/整体平衡残差为约 `9.85e-16`。示例组合系数只用于数值测试，不是工程采用建议。没有运行 OpenSees 或其他外部求解器交叉计算，也没有把这些合成数据用于幼儿园项目结论。

## 一手方法资料

- [OpenSees: Elastic Beam Column Element](https://opensees.github.io/OpenSeesDocumentation/user/manual/model/elements/elasticBeamColumn.html)：三维线弹性梁截面和材料参数。
- [OpenSees: Linear Transformation](https://opensees.github.io/OpenSeesDocumentation/user/manual/model/geomTransf/Linear.html)：小位移坐标变换及无几何刚度的适用范围。此模块使用 `localY` 提示向量，接口不同于 OpenSees 的 `vecxz`，不能直接交换同一个向量。

上述文档是方法依据，未作为软件运行或工程规范认证的证据。
