# BIM 工程计算、信息要求与实施管理

本模块在同一 BIM 项目中保存分析输入、构件关联、项目要求、施工任务、费用清单和设备台账。新增能力均有明确的可执行范围。计算收敛、信息要求通过和工程审签是不同状态；所有计算报告保留 `engineeringApproved:false`。

## 已实现的可运行范围

| 模块 | 实际执行的工作 | 明确边界 |
| --- | --- | --- |
| 管网 | 真实管段端口、端点连接、弯头/三通/变径节点识别，恒密度稳态流量和压力联立计算 | 识别的连接节点需要真实管件损失输入；没有自动生成制造级管件；不计算瞬态、可压缩流、温度耦合或压力依赖需求 |
| 结构 | 2D 线弹性 Euler–Bernoulli 刚接框架；节点力、力矩、局部均布荷载；非零指定位移；位移、反力、杆端力和沿杆采样 | 不计算剪切变形、二阶效应、屈曲、塑性、抗震、混凝土配筋或三维稳定 |
| 信息要求 | IFC 类适用范围，属性、属性值、材料、分类和部分属性字段的存在/比较检查 | 未进行几何或法规合格判断 |
| IDS | 真实 IDS 1.0 XML 导入/导出，明确支持的 IFC4 信息子集，官方 XSD 独立检查 | 复杂适用关系、正则表达式、partOf、测量单位值比较等未实现时拒绝导入，不静默忽略 |
| 空间路线 | 从净空间、孔洞、宿主门和真实直跑/折返楼梯生成路径；净宽、净高、踏高/踏深、指定起点至指定出口距离；核对真实楼板支持和开口 | 起点不是整个空间的最不利点；最低建模楼层为外门出口基准；不支持任意楼梯形态；家具、动态障碍、人员和烟气未参与 |
| 施工计划 | 完成后开始（FS）前置关系、非负等待、日历天 CPM、总时差、关键依赖边/并行路径、构件计划/实际状态 | 不进行工作日历、资源平衡或概率工期模拟 |
| 清单费用 | 按实际构件数量、长度、面积、净体积、质量或手工数量计算分项费用 | 综合单价由用户提供；不同币种不相加；缺失值保持未知；未内置地区清单、税费或构造扣减规则 |
| 设备运维 | 构件关联资产、设备编号、厂家/型号/序列号、维修记录、到期与逾期判断 | 不代表已接入现场传感器、订单或设备厂商系统 |
| Tensor 桥接 | 可下载、有版本/对象映射/单位/输入指纹的 TensorFEM 二维框架任务请求 | `status:not-submitted`，`execution:null`；没有远程执行证据时不宣称 TensorFEM 已运行 |

## 数据与一致性

数据位于可选的 `project.bim.engineering`。不存在该字段的旧项目继续使用原格式；启用后的标准子项为 `mep`、`structure`、`rules`、`spatial` 和 `lifecycle`。

输入采用有限数、固定字段、数量上限和真实对象引用校验。分析模型可独立定义，也可关联 BIM 对象。关联源对象被删除时，须先明确修改分析、清单、任务和资产中的引用；不会静默丢失关联。

`applyEngineeringCommands(project, commands, {expectedRevision})` 在副本上执行完整命令组，全部引用校验通过才提交并增加项目版本。失败不会留下部分修改。支持：

```js
{ op: 'replace-all', value: completeEngineeringData }
{ op: 'replace', section: 'mep', value: completeNetwork }
{ op: 'replace', section: 'structure', value: completeFrame }
{ op: 'replace', section: 'rules', value: informationRules }
{ op: 'replace', section: 'spatial', value: routeData }
{ op: 'replace', section: 'lifecycle', value: lifecycleData }
{ op: 'upsert', collection: 'structure.nodes', value: completeNode }
{ op: 'remove', collection: 'structure.nodes', id: 'NODE-ID' }
```

集合包括 `mep.nodes/edges`、`structure.nodes/members/materials/sections/loads`、`rules`、`spatial.nodes/edges/requirements` 和 `lifecycle.tasks/costItems/assets`。`upsert` 替换完整对象，不作含糊的深层合并。

### 分析过期与人工覆盖

来源关联有两个独立指纹：

- `sourceGeometryHash`：关联 BIM 几何、楼层/建筑定位、类型、材料关联和阶段。
- `sourceAnalysisHash`：提取后分析模型的节点坐标、连接、尺寸和截面。

修改压力、流量、荷载、支座或材料分析参数不会因项目修订号变化而错误标记几何过期。修改源 BIM 几何后，报告返回 `stale` 并停止显示旧几何对应的结果。手工修改分析节点、连接或截面后，仍能计算当前输入，但显示 `analytical-overrides / requires-review`，明确不能作为源 BIM 几何自动一致性验证。没有完整来源指纹的手工关联显示 `unverified-association`。

这些指纹是版本变化检测，不是安全签名。每次计算另有完整规范输入指纹、求解适用范围和残差。保存/恢复命名版本会同时恢复全部分析输入和关联。

## 管网计算

### 输入

节点 `position` 为世界坐标米，`pressure` 为已知边界表压 Pa（未知为 `null`），`demand` 为取用流量 m³/s，正值流出网络。每个连通网络必须至少有一个压力边界。

支路具有明确的起止节点、长度、内截面、粗糙度、局部损失系数和可选恒定增压。圆管内径和矩形管道内宽/高从实体壁厚中扣除后提取。端点按明确容差合并；管线交叉不会自动获得物理连接。中途三通需先显式分段。

支持三种阻力关系：

1. `linear`：压降 = RQ，R 的单位为 Pa·s/m³。
2. `quadratic`：压降 = RQ|Q|，R 的单位为 Pa·s²/m⁶。
3. `darcy-weisbach`：Darcy–Weisbach 沿程损失加局部损失，可使用用户给定的 Darcy 摩阻系数，或由黏度与粗糙度计算。

自动摩阻使用圆管 Hagen–Poiseuille 层流关系、矩形管层流级数及湍流 Colebrook 隐式关系。矩形湍流按水力直径近似。Re 2000–4000 区间使用连续插值帮助求解，但结果明确标记 `transition-review`；它未被宣称为已验证流动工况。

### 求解与结果

以 `p + ρgz` 为节点势，支路压降反求流量，再以阻力导数构造节点连续方程 Jacobian；带回溯的 Newton 迭代同时满足各节点流量平衡和各支路能量关系。无压力锚点、非正定/奇异网络或非收敛结果会明确报告。

结果包含节点压力、边界供流、各支路流量/流速/Re/摩阻系数、连续方程残差和能量残差。固定边界节点的供流与未知节点的残差分别记录，避免把供水量误称为质量不守恒。

## 结构计算

`solveLinearFrame2D(model)` 的节点自由度为 `[Ux, Uy, Rz]`；正转角为逆时针，长度 m、力 N、力矩 N·m、弹性模量 Pa。`plane` 标记 XY/XZ/YZ 的二维分析表达。

每根杆件的截面积 A 与平面弯曲惯性矩 I 显式输入。矩形梁、柱的自动提取只覆盖已明确实现的方向和截面；倾斜矩形扫掠需要人工确认截面主轴，不能直接投影成一个貌似完整的框架。提取不会自动修补梁柱间隙、偏心或节点刚域，也不会自动设置支座和荷载。

求解器装配刚度矩阵和一致均布荷载，处理非零指定位移，使用缩放 Cholesky 求解自由自由度。机构、未约束自由度和病态系统明确拒绝。均布荷载的沿杆位移包含相应的内部特解，因此简支梁两端位移为零时仍能获得实际跨中挠度。

报告提供节点位移/反力、杆端力、沿杆位移和内力采样、线性方程残差、整体平衡残差和应变能。最大位移和应力是指定采样密度下的最大值；没有将采样最大值宣称为一般连续结构的严格极值。提供截面高度时显示弹性正应力估计；这不构成材料承载力或规范验算。

演示分析只使用所选实体梁的长度/截面，悬臂支座、荷载和 E 值均明确标为演示假设。整个建筑没有因此被判定为结构已验算。

## 信息要求与 IDS

`validateInformationRequirements(objects, rules)` 使用实际对象属性和材料，不使用显示标签推断 IFC 数据类型。

- 适用范围：对象类别、IFC 类或明确对象 ID。
- 要求：存在、相等、不等、最小/最大值、闭区间或枚举。
- 基数：required、optional、prohibited；存在和可选值不合格是不同状态。
- 明确的数据类型：IFCLABEL、IFCTEXT、IFCIDENTIFIER、IFCREAL、IFCINTEGER、IFCBOOLEAN。

外部 IFC 的 nominal `dataType` 必须真实保留。只知道 UI 字段是 `number` 时，不会把它猜作 IFCREAL。带计量单位的 IfcLengthMeasure 等数值在通用 IFC 输入中可能仍是源单位；未完成转换时，IDS 导入拒绝这些类型的比较，避免以毫米值比较米阈值。

`exportInformationIDS` / `importInformationIDS` 提供真实 XML 文件。当前支持 IFC4 实体适用范围及属性、属性字段、材料、分类的固定值、枚举、闭区间子集。未知关系、条件、版本、命名空间或复杂约束会报错。拒绝 DTD、外部实体、CDATA、重复 XML 属性，以及超限/不完整文档。输出要求至少一项 specification。

官方 IDS 1.0 XSD 和 W3C 引用文件原样保存在 `tests/fixtures/ids-1.0/`，来源、SHA-256 与许可证一并保留。独立审计使用 XMLSchema 4.3.2 校验实际导出的 XML。XSD 通过只说明对应语法有效，不能替代 IDS 语义审计或真实 IFC 的项目交付验收。

## 空间路线与项目阈值

`buildSpatialRoutes(project, {exitDoorIds, thresholds})` 要求用户明确选择出口门。阈值需提供 `source`、`region`、`effectiveDate`、`minDoorWidth`、`minCorridorWidth` 和 `maxTravelDistance`；可另外明确提供 `minStairWidth`、`minStairHeadroom`、`maxRiserHeight` 和 `minTreadDepth`。未给出的楼梯指标不会自动获得法定限值，系统不将任何演示数值解释为当地法定阈值。也可用 `requirements` 直接传入带独立来源的各项要求。

路径来自真实净空间和宿主门。空间内采用可见图绕过多边形内洞，所有路径分段再次校核；门连接只允许穿过当前门框净洞。仅存在几何交叉不产生连通关系。出口须连接最低建模楼层的一个空间与外墙外侧；用户把普通室内节点改为 exit，或把楼上外门选作地面出口，不会产生通过结果。该基准不等同于完成室外集散区域、场地标高或地下层排放条件的设计。

核心 `deriveStairGeometry` 已成功生成的直跑与双跑折返楼梯会自动加入图。每条楼梯边显式保存 `stairId`，路径依次走实际踏面、踢面、折返平台和上下层保留楼面；每一个踏面端点、高度和级数必须与源实体相符。两个楼层的真实门都必须已连到建模空间。手工把整条楼梯改成一条斜直线、移除上层门连接、覆盖板洞或将平台放到悬空区域时，路径会被排除。

验证使用实际原生楼板、多边形替换楼板（包含动态楼梯洞）以及支持的额外板体。路径中心线须不穿楼板实体；还以多边形三角化和矩形裁剪检查踏面/平台**全净宽**与板体的交叠和净高，避免仅中心线畅通却有半幅板体封堵时错误放行。上层平面路径必须得到对应标高的实际楼板支持。楼梯间平面行走范围只包括保留的楼面平台，不把整片楼梯井当作平层楼面。未知楼梯、缺失楼板、无法核实的开口、无连接楼层与遗漏检查起点均不能获得整体通过。

距离定义是逐级踏面水平长度、踢面竖向长度与真实平台折线之和。它是本项目计算的明确量距方法，**不替代任何规范所规定的楼梯量距约定**。楼梯净高范围包含核心梯段/平台、实际板体和入口门；梁、设备和栏杆的净高占用尚未纳入本路线模块。核心本身要求 2 m 最小净高作为明确的软件几何假设，该数值不是法定规范配置。

`checkSpatialRequirements` 对经几何验证的图执行最短路径计算，并记录：

- 当前门框净宽及对应阈值。
- 路线方向的空间截面净宽及对应阈值。
- 楼梯踏高、踏深、梯段/平台净宽、几何净高与明确输入的相应要求。
- 每个指定室内起点到所选出口的最短路线、节点和边。
- 无出口连通、无效路线、缺失空间、未支持楼梯等诊断。
- 要求来源、适用区域、日期和当前几何指纹。

返回值包括 `nodes`、`edges`、`routes`、`stairs`、`disconnectedLevelIds`、逐项 `results` 与诊断。`routes` 保留 `levelId`，每条 `stairs` 记录实际 `flightIds`、`landingIds`、`slabId`、`openingId`、上下层真实门、级数、净宽/净高、逐级折线及其距离方法。几何指纹覆盖空间、宿主墙门、板体和绑定楼梯；增加封堵板或移动门后，既有报告会变为 `stale`，需要重建。

综合三层庭院示例只选择真实首层门 `A0-D0`。它包含 2 处楼梯连接、4 梯段和 2 中间平台，6 个检查起点都能到达出口。每个跨层楼梯有 22 级、20 个水平踏面段和 3 个中间平台段，总折线长 11.700 m，净宽 1.200 m，所检查范围的净高下界 2.200 m。三层教学空间的起点到出口分别为 17.529、38.626、51.626 m。演示保留明确的 30 m 测试要求，因此两处上层教学空间和三层梯间共 3 个距离项显示不通过；没有为获得通过而修改阈值或虚构楼上出口。

空间起点是选定点，未经全域最不利点搜索；导航未模拟家具、门扇开启占用、轮椅转弯、烟气或人群。路径截面宽度是沿当前选定折线的几何量，靠近门口斜向进入时可能小于房间整体宽度；它不声称已经搜索了最大净宽的最优路线。

## 施工、费用与资产

任务必须引用已有前置任务，循环在保存前拒绝。计划使用日历天完成后开始关系和非负等待。计算最早/最迟时间、总时差、关键任务和真实关键依赖边。`criticalPaths` 枚举实际依赖链，保留并行关键路径；超过 32 条时显式标记截断，完整 `criticalLinks` 仍保留。4D 构件状态同时提供计划状态和人工实际完成率，二者不相互覆盖。

费用行支持材料、人工、机械和其他费用。数量可显式输入或引用构件的 count/length/area/netVolume/mass，另有明确的乘数。单价或数量未知时，该行金额保持 `null`，合计同时记录已知金额和未计价项；不会以零价冒充完整预算。不同币种分别汇总。

维修状态只根据观察日期之前的已完成维修记录及投用日期推算。没有维保周期或有效起始记录时显示未排程；未来完成记录不会改变历史观察日的设备状态。

## 结果展示 API

`dist/bim-engineering-results.js` 导出无 DOM 依赖、无副作用的 `renderEngineeringResults(report, {section})`。默认展示完整报告，`section` 可为 `structure`、`mep`、`information`、`spatial` 或 `lifecycle`，便于同一个报告在工作区不同标签中展示。

输出为已转义的中文 HTML，自带限定在 `.eng-results` 下的样式。结构图叠加分析原形与采样变形，明确标示位移放大倍数；报告中的位移、内力、平衡残差与管网流量/压力都有明确单位。甘特图区分关键任务和人工进度。空间图按楼层显示真实路径，并提供逐级楼梯展开图、实际板洞宿主和规则来源。未知成本、尚未配置、来源已过期与输入无效均有独立状态，旧结果不会在过期状态下继续绘制。

## 验证与复现

应用定向回归：

```bash
node --test tests/bim-engineering.test.mjs tests/bim-engineering-results.test.mjs tests/bim-spatial-stairs.test.mjs
```

独立数值与标准文件验证（已在干净的 Python 3.12.16、Linux x86_64 环境执行）：

```bash
python -m venv .venv-engineering-validation
source .venv-engineering-validation/bin/activate
python -m pip install --only-binary=:all: \
  numpy==2.4.6 scipy==1.17.0 PyNiteFEA==3.2.2 \
  wntr==1.5.0 xmlschema==4.3.2 six==1.17.0
python -m pip check
python scripts/validate-bim-engineering-independent.py
```

`six` 是 WNTR 1.5.0 运行时实际导入、但没有在该包依赖元数据中声明的依赖，因此显式安装。PyNiteFEA 3.2.2 要求 NumPy ≥ 2.4.0；本次使用 2.4.6，避免不满足版本约束或使用被撤回的 2.4.0。上述二进制安装和完整审计已通过；所用 EPANET 2.2 Linux 动态库仅依赖系统 libc，不需要 MPI、VTK 或编译器。该命令只覆盖本数值/IDS 审计，独立 IFC、空间几何和 Blender 验收使用各自的依赖与脚本。

审计脚本也支持 `--dependency-path` 指向隔离依赖目录。结果保存在 `docs/bim-engineering-independent-validation.json`，原始确定性输入、实际 JS 结果和导出 IDS 位于 `artifacts/bim-engineering/`。报告记录独立参考引擎的实际版本；发布时仍须检查源码哈希与当前源文件一致。

固定随机种子 147021；预设验证门槛为闭式梁算例归一化误差 1e-9、独立框架位移/转角归一化误差 1e-7、EPANET 网络流量与水头损失归一化差异 2%。管网比较使用水头损失作为归一化尺度，避免大边界压力掩盖压降误差；2% 门槛对应隐式 Colebrook 与 EPANET 湍流近似关联式及单精度输出的差异。

验证集包含 36 个闭式梁算例、20 个相同输入下的 PyNiteFEA 多跨/斜框架、16 个实际 EPA EPANET 2.2 网络，以及一个包含全部已支持信息类别的 IDS 文件。每次报告记录实际版本、源码哈希、输入哈希及运行期间源码是否变化。

另由 `scripts/validate-bim-integrated-spatial.py` 使用独立的 GEOS 几何运算和 Python Floyd–Warshall 重算综合示例：核实 17 个室内路径、4 个门连接、11 个上层楼板支持关系、50 处板体与踏步/平台全净宽净高交叠，并独立重算 6 个起点到出口的距离。逐级路径和 30 m 下的 3 个不通过项均保留原始结果。

最初的 anaStruct 比较受其 float32 坐标表示影响，未通过原定 1e-7 门槛；原结果保存在 `reference-precision-study.json`。更换为未修改的 64 位 PyNiteFEA 独立引擎后继续使用相同输入与原门槛，没有降低门槛。OpenSeesPy 在当前运行环境中未能初始化 MPI，未被计入成功对标。

## 主要参考

- EPA：[EPANET 2.2 网络模型](https://github.com/USEPA/EPANET2.2/blob/master/User_Manual/docs/3_network_model.rst)；[分析算法](https://github.com/USEPA/EPANET2.2/blob/master/User_Manual/docs/12_analysis_algorithms.rst)。
- PyNite：[线弹性框架 API](https://pynite.readthedocs.io/en/latest/FEModel3D.html)；[官方代码](https://github.com/JWock82/Pynite)。
- buildingSMART：[IDS 用户规范及限制](https://github.com/buildingSMART/IDS/blob/development/Documentation/UserManual/specifications.md)；[发布的 IDS 1.0 XSD](https://github.com/buildingSMART/Standards-builds/blob/main/IDS/1.0/ids.xsd)。

实现采用自己的有界 JavaScript 数据和计算模块；这些外部引擎仅用于独立验证，没有把完整外部 BIM 平台作为应用运行依赖。
