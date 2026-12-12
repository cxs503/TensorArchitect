# 工程需求、已有能力与开发工作包

> 自动生成自 [platform-plan.json](platform-plan.json)。修改机器清单后运行 `npm run plan:render`；当前产品架构和开发原则见 [总体规划](../PLATFORM_MASTER_PLAN.md)。

盘点基线：`6ffcc31c35ef07768b667877e1d637bf377262e8` / v0.21.1，日期 2026-12-09。

清单包含 **36 项工程需求、26 组能力、18 个工作包、18 个验收场景、16 个现有页面入口**。

## 状态口径

能力的代码、测试和留存记录用于追溯盘点依据，不表示本轮重新执行或完成工程接收。工作包与场景状态描述本次规划的实施验收；已有专项验证不会自动将统一产品场景标为通过。治理检查仅验证契约，不认证科学结论、完整施工深度或线上部署。

## 开发工作包总表

| 工作包 | 优先级 | 工程目的 | 前置依赖 | 状态 |
| --- | --- | --- | --- | --- |
| WP-001 | P0 | 建立工程总体规划及开发约束 | — | 已有本工作包验收记录 |
| WP-002 | P0 | 统一项目身份、项目列表与工作空间 | WP-001 | 进行中 |
| WP-003 | P0 | 旧工作区、资料与检查无损迁移 | WP-002 | 进行中 |
| WP-004 | P1 | 统一Agent、Mission与专业任务编排 | WP-002、WP-003 | 进行中 |
| WP-005 | P1 | 模型回写、版本差异与变更影响 | WP-003、WP-004 | 进行中 |
| WP-006 | P1 | 统一成果目录与CAD/BIM交付任务 | WP-003、WP-005 | 进行中 |
| WP-007 | P1 | 真实方案文件到可编辑语义模型 | WP-002、WP-003 | 进行中 |
| WP-008 | P1 | 统一标准适用性、问题与专业校审 | WP-002、WP-003 | 进行中 |
| WP-009 | P1 | 执行器、存储、协作和可恢复运行 | WP-002 | 进行中 |
| WP-010 | P2 | 结构整体、板壳墙与基础分析深化 | WP-005 | 进行中 |
| WP-011 | P2 | 构件设计、配筋连接与施工节点 | WP-010 | 进行中 |
| WP-012 | P2 | 暖通热湿、系统设备与全年能碳 | WP-005 | 进行中 |
| WP-013 | P2 | 给排水与消防水系统深度 | WP-005、WP-008 | 进行中 |
| WP-014 | P2 | 强弱电、保护和消防联动深度 | WP-005、WP-008 | 进行中 |
| WP-015 | P2 | 总图建筑精装节点与造价约束 | WP-005、WP-008 | 进行中 |
| WP-016 | P1 | 真实委托分阶段验收、工程接收及反馈 | WP-002、WP-003 | 进行中 |
| WP-017 | P3 | 更多类型、美学策略、高阶优化与规模扩展 | WP-004、WP-005、WP-006 | 进行中 |
| WP-018 | P2 | 机电空间布置与全专业综合深化 | WP-005、WP-012、WP-013、WP-014、WP-015 | 进行中 |

## 工程需求矩阵

| 需求 | 工程目标 | 验收要求 | 实施工作包 |
| --- | --- | --- | --- |
| REQ-001 | 统一工程项目身份 | 在资料、模型、任务、问题和成果视图保持同一projectId及明确基线；跨页继续不依赖人为导出再导入。 | WP-002 |
| REQ-002 | 项目范围、阶段与责任 | 登记专业范围、阶段深度、角色、交付清单和当前阻塞；单项完成不能提升全项目状态。 | WP-002、WP-016 |
| REQ-003 | 原始资料及来源版本 | 保留原件、摘要、来源、解析范围和替代关系；原件收到与内容已理解分别记录。 | WP-003、WP-007 |
| REQ-004 | 多格式接收与语义转换 | 实际处理SKP/DWG/IFC/PDF/照片/草图的已支持内容；核对坐标单位和对象映射，列出未支持或损失的信息。 | WP-003、WP-007 |
| REQ-005 | 需求、参数与暂定依据 | 原文需求可追溯；参数有类型单位、来源及暂定/确认/缺失状态；新资料只使依赖任务重新检查。 | WP-003、WP-007 |
| REQ-006 | 可编辑设计模型及对象关系 | 场地、楼栋、楼层、空间、构件和系统有稳定身份；模型修改同步更新受支持的几何、属性、图纸与数量。 | WP-005、WP-007 |
| REQ-007 | 开放目标、方案与美学设计 | 按用户真实任务形成方案及取舍依据；公园不被楼房模板替代；同一需求下比较功能、形体、美学与性能。 | WP-004、WP-017 |
| REQ-008 | 项目级Agent任务编排 | 从项目目标和资料建立依赖任务、选择工具、执行、处理失败和写回成果；人工和Agent操作可在同一任务中继续。 | WP-004 |
| REQ-009 | 工具开发、验证与复用 | 能力缺口成为明确开发任务；新工具记录契约、版本、适用范围、隔离执行和独立验证，再在新输入上复用。 | WP-004 |
| REQ-010 | 模型变更与成果影响 | 变更定位受影响对象、任务、图纸和审阅；旧结果保留为历史且不得覆盖新输入；未受影响结果可按绑定复用。 | WP-003、WP-005 |
| REQ-011 | 总图与场地工程 | 形成实际坐标/标高下的总图、竖向、道路、场地排水、接驳和土方；与建筑入口及室外系统核对。 | WP-015 |
| REQ-012 | 建筑空间、交通与围护 | 完成需求匹配的平立剖、交通、门窗、围护、无障碍和防火适用检查；施工节点索引对应实际构件。 | WP-015、WP-018 |
| REQ-013 | 结构体系、分析模型和荷载 | 建筑构件与分析节点单元可映射；材料、质量、支座、荷载和组合有来源，简化假设可审查。 | WP-010 |
| REQ-014 | 结构整体分析与工程验算 | 按实际体系完成所需静动力、稳定、板墙壳及基础分析；记录独立参考、平衡、收敛及未覆盖工况。 | WP-010 |
| REQ-015 | 结构构件、连接和配筋深化 | 控制内力驱动构件验算和节点/钢筋设计，落实锚固、搭接、箍筋及适用抗震构造，结果关联实体和详图。 | WP-011 |
| REQ-016 | 暖通负荷、系统与设备设计 | 围护/气象/使用条件进入冷热湿负荷，连接设备选择、风水系统、控制、净高和安装节点。 | WP-012、WP-018 |
| REQ-017 | 给排水与泵房系统设计 | 按真实需求、市政和降雨条件设计供水、热水、排水通气、雨水及泵房，核对流量压力、坡度标高和空间路线。 | WP-013、WP-018 |
| REQ-018 | 强电供配电与安装设计 | 负荷等级、回路、压降、短路保护、照明应急、防雷接地与设备/线路/节点按同一系统核对。 | WP-014、WP-018 |
| REQ-019 | 弱电智能化与系统接口 | 系统点位、通信协议、端口/PoE/带宽/存储/UPS容量和空间布线路由相符，接口及联动有明确来源。 | WP-014、WP-018 |
| REQ-020 | 跨专业消防设计 | 同一项目火灾场景下防火分区、疏散、消防水、防排烟、报警联动与应急供电相互核对。 | WP-012、WP-013、WP-014、WP-015、WP-018 |
| REQ-021 | 精装修与综合末端深化 | 平面、天花、铺装、立面、做法和节点对应真实完成面；材料、净高、检修与机电末端协调。 | WP-015、WP-018 |
| REQ-022 | 节能、性能与低碳比较 | 在相同服务边界和实际时段下计算全年负荷/能源/运行碳，声明隐含碳边界和来源，方案比较不靠降低服务或遗漏系统。 | WP-012 |
| REQ-023 | 工程量、预算与限额 | 各专业数量可定位构件，计量扣减、单价、地区时间和未计价项明确；预算与变更差额不把未知价格当零。 | WP-011、WP-015 |
| REQ-024 | 专业协调与问题闭环 | 统一坐标标高，检查碰撞、净高、检修、洞口和专业条件；问题关闭绑定当前对象、版本及处理证据。 | WP-005、WP-008、WP-013、WP-015、WP-018 |
| REQ-025 | 适用标准与条文证据 | 标准有官方来源、版本、实施替代及适用条件；条款检查绑定输入、方法和证据，未覆盖项不当作通过。 | WP-008 |
| REQ-026 | 校核、审核与签发状态 | 真实责任、意见、结果摘要和复核范围可追溯；依据变化使旧复核过期，草案生成与正式签发分别记录。 | WP-008 |
| REQ-027 | 施工图表达与原生CAD | 按阶段生成完整目录、说明、平立剖/系统图/节点/表格、图号比例尺寸索引；DWG/DXF经约定软件读回、编辑和打印。；S0按专业和阶段约定目录/图号、说明、平立剖/系统/节点/表格、轴网尺寸标高比例及修订深度；图数或格式成功不代替内容验收。 | WP-006、WP-011、WP-016、WP-018 |
| REQ-028 | 全专业BIM与交换交付 | 明确各专业几何与属性深度、系统关系和源版本；原生模型/IFC/第三方格式分别验证可编辑性、对象关系及信息损失。；按阶段和使用目的分别验收原生可编辑及IFC模型的几何、属性、系统、坐标单位和来源深度。 | WP-006、WP-016 |
| REQ-029 | 统一版本成果包及接收 | 图纸、BIM、计算书、工程量预算、审阅和缺项来自明确发布基线，包内引用完整；接收反馈进入新修订。；兼容基线冻结各专业模型/来源/运行/工具/文件摘要，并以坐标单位、接口依赖与差异影响检查证明兼容；不能仅自报兼容。 | WP-006、WP-016 |
| REQ-030 | 持久保存、协作与权限 | 完整项目可恢复、并发不静默覆盖、原始资料有备份；公开访客边界和私有资料访问范围保持明确。 | WP-002、WP-009 |
| REQ-031 | 可恢复任务运行与资源 | 长任务有持久状态、幂等、取消、检查点和实际执行证据；隔离、配额及费用边界明确，失败不吞结果。 | WP-004、WP-009 |
| REQ-032 | 独立方法与工程验证 | 每项支持范围有预定义判据、独立参考及实际结果；软件、几何、方法、专业深度和工程接收分别验收。 | WP-010、WP-012、WP-013、WP-014、WP-015、WP-016 |
| REQ-033 | 建筑类型、案例和知识资产 | 类型与案例以来源清楚的资产复用；新增类型映射需求和适用工具，不能用分类覆盖数量冒充工程能力。 | WP-017 |
| REQ-034 | 可用性、性能与跨设备连续性 | 移动端可查看/接收/跟踪/审阅；大模型及长序列有明确资源范围，关键项目状态、结果和恢复不丢失。 | WP-002、WP-009、WP-017 |
| REQ-035 | 需求约束开发与规划一致性 | 每个变更绑定工作包、需求、场景和证据；新入口登记归属；机器清单、可读台账和开发状态保持一致。 | WP-001 |
| REQ-036 | 真实委托与实施反馈验收 | 楼梯与方案委托分别保留真实输入和接收记录；现场复测、变更与竣工核实可反馈，公开合成测试不代替真实项目。 | WP-016 |

## 已有能力与整合去向

### CAP-001

**统一项目身份、文档与修订**

归属：项目概览。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留建筑与BIM共享文档库，适配其他独立工作区并迁移活动项目与版本引用。

需求：REQ-001、REQ-002、REQ-010、REQ-030、REQ-034。后续工作包：WP-002、WP-003。

**适用边界与剩余工作**

- 建筑/BIM已有共享项目库、历史修订和跨标签冲突处理；尚无贯穿资料、照片、Agent、工程和生产的统一项目聚合根。
- 整合必须保持旧文档及历史可恢复，并建立输入、模型、任务和成果的版本关系。

**代码与验证入口**

代码：[dist/core/building-library.js](../../dist/core/building-library.js) · [dist/core/building-session.js](../../dist/core/building-session.js) · [dist/core/project-intake-storage.js](../../dist/core/project-intake-storage.js)。

测试 / 留存证据：[tests/building-library.test.mjs](../../tests/building-library.test.mjs) · [tests/building-session.test.mjs](../../tests/building-session.test.mjs) · [tests/project-intake-flow.test.mjs](../../tests/project-intake-flow.test.mjs)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-002

**项目资料、任务书与模型接收**

归属：资料与依据。实现：已有明确范围的实现。整合：专项独立工作流。

保留真实原件、来源摘要、资料档案和ZIP恢复内核，挂接统一项目并合并孤立创建入口。

需求：REQ-002、REQ-003、REQ-004、REQ-005、REQ-036。后续工作包：WP-003、WP-007、WP-016。

**适用边界与剩余工作**

- 已有任务书文字提取、档案及原件恢复；原始SKP依赖SketchUp导出交换数据，不等于任意SKP/DWG全语义直接解析。
- 项目接收到Agent目前主要下载工作包；扫描PDF不能由文字层提取冒充识别。

**代码与验证入口**

代码：[dist/core/project-dossier.js](../../dist/core/project-dossier.js) · [dist/core/project-documents.js](../../dist/core/project-documents.js) · [dist/core/project-pdf.js](../../dist/core/project-pdf.js) · [dist/core/sketchup-exchange.js](../../dist/core/sketchup-exchange.js) · [dist/core/project-intake-archive.js](../../dist/core/project-intake-archive.js)。

测试 / 留存证据：[tests/project-dossier.test.mjs](../../tests/project-dossier.test.mjs) · [tests/project-pdf.test.mjs](../../tests/project-pdf.test.mjs) · [tests/sketchup-exchange.test.mjs](../../tests/sketchup-exchange.test.mjs) · [tests/project-intake-restore.test.mjs](../../tests/project-intake-restore.test.mjs)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-003

**草图、平面图与CAD线稿确认建模**

归属：资料与依据。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留视觉候选、底图编辑、尺度确认及原生建模链，将construction档案迁入统一项目。

需求：REQ-003、REQ-004、REQ-006、REQ-027。后续工作包：WP-003、WP-007。

**适用边界与剩余工作**

- 已有草图识别接口、手工描线、ASCII DXF选线和单层墙/门窗/空间建模；视觉能力须以实际服务状态判断。
- 单层信息不自动生成未知楼层、结构荷载或机电设计；待补多层关联、完整CAD语义及增量更新。

**代码与验证入口**

代码：[dist/core/sketch-intake.js](../../dist/core/sketch-intake.js) · [dist/core/construction-session.js](../../dist/core/construction-session.js) · [dist/construction-ui.js](../../dist/construction-ui.js) · [server/sketch-service.js](../../server/sketch-service.js)。

测试 / 留存证据：[tests/sketch-intake.test.mjs](../../tests/sketch-intake.test.mjs) · [tests/sketch-service.test.mjs](../../tests/sketch-service.test.mjs) · [tests/construction-ui-state.test.mjs](../../tests/construction-ui-state.test.mjs)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-004

**照片重建与楼梯参数出图**

归属：资料与依据。实现：已有明确范围的实现。整合：专项独立工作流。

保留楼梯参数、证据和图册版本工具，把专用案例并入项目输入、模型及成果区。

需求：REQ-003、REQ-005、REQ-006、REQ-027、REQ-036。后续工作包：WP-003、WP-006、WP-007。

**适用边界与剩余工作**

- 现有原生模型限定双跑折返楼梯half-turn，支持证据、可调尺寸和重复图册；不是通用任意建筑照片重建。
- 照片项目独立存储，与主BIM对象、项目及版本尚未统一；待补可靠语义映射和多视图重建。

**代码与验证入口**

代码：[dist/core/photo-reconstruction.js](../../dist/core/photo-reconstruction.js) · [dist/core/photo-drawing-set.js](../../dist/core/photo-drawing-set.js) · [dist/photo-reconstruction-ui.js](../../dist/photo-reconstruction-ui.js) · [server/photo-reconstruction-service.js](../../server/photo-reconstruction-service.js)。

测试 / 留存证据：[tests/photo-reconstruction.test.mjs](../../tests/photo-reconstruction.test.mjs) · [tests/photo-reconstruction-integration.test.mjs](../../tests/photo-reconstruction-integration.test.mjs) · [tests/photo-drawing-workspace.test.mjs](../../tests/photo-drawing-workspace.test.mjs)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-005

**建筑谱系、世界案例与设计参考**

归属：工具、案例与知识资产。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留类型、案例和参数化构成数据，将知识入口收敛为项目可引用的共享资源。

需求：REQ-007、REQ-033。后续工作包：WP-017。

**适用边界与剩余工作**

- 已有类型谱系、描述轴、案例来源和概念构成；类型目录不等于所有类型施工设计已实现。
- 混合用途意向不保证面积、交通与防火边界；待补类型约束到项目验收及复杂体量到BIM的语义转换。

**代码与验证入口**

代码：[dist/core/building-types.js](../../dist/core/building-types.js) · [dist/core/architecture-cases.js](../../dist/core/architecture-cases.js) · [dist/core/architecture-massing.js](../../dist/core/architecture-massing.js)。

测试 / 留存证据：[tests/building-types.test.mjs](../../tests/building-types.test.mjs) · [tests/architecture-cases.test.mjs](../../tests/architecture-cases.test.mjs) · [tests/massing-building-transfer.test.mjs](../../tests/massing-building-transfer.test.mjs)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-006

**设计委托、方案生成与反馈迭代**

归属：任务与专业计算。实现：已有明确范围的实现。整合：专项独立工作流。

保留通用Agent与建筑Mission执行器，统一项目任务入口、方案轮次与派生关系。

需求：REQ-007、REQ-008、REQ-010。后续工作包：WP-002、WP-004、WP-017。

**适用边界与剩余工作**

- 现存/api/agent/tasks与/api/missions两套任务体系，前者为通用参数场景，后者为建筑候选及检查。
- Mission进入BIM时创建独立副本；首页任务列表未覆盖接收档案、照片及生产工作区，需统一项目调度和反馈关联。

**代码与验证入口**

代码：[server/agent-runner.js](../../server/agent-runner.js) · [server/mission-runner.js](../../server/mission-runner.js) · [dist/agent-ui.js](../../dist/agent-ui.js) · [dist/mission-ui.js](../../dist/mission-ui.js) · [dist/core/design-mission.js](../../dist/core/design-mission.js)。

测试 / 留存证据：[tests/agent-runner.test.mjs](../../tests/agent-runner.test.mjs) · [tests/design-mission.test.mjs](../../tests/design-mission.test.mjs) · [tests/mission-ui.test.mjs](../../tests/mission-ui.test.mjs)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-007

**工具目录、模块沉淀与实际执行**

归属：运行与开发管理。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留工具注册、CLI、隔离和多输入验证，统一各目录的版本、输入输出及适用范围。

需求：REQ-008、REQ-009、REQ-031、REQ-032。后续工作包：WP-004、WP-009。

**适用边界与剩余工作**

- 已有模块源码与依赖摘要、重复执行、多输入验证及运行诊断；工具库按身份范围隔离。
- 基线生产Dynamic Workers loader未接通；本地证据不能代替线上执行，需真实执行闭环和工具开发到发布的状态管理。

**代码与验证入口**

代码：[dist/core/agent-tool-catalog.js](../../dist/core/agent-tool-catalog.js) · [server/agent-module-runtime.js](../../server/agent-module-runtime.js) · [server/agent-store.js](../../server/agent-store.js) · [server/agent-runtime-check.js](../../server/agent-runtime-check.js) · [scripts/agent-tools.mjs](../../scripts/agent-tools.mjs)。

测试 / 留存证据：[tests/agent-module-runtime.test.mjs](../../tests/agent-module-runtime.test.mjs) · [tests/agent-runtime-check.test.mjs](../../tests/agent-runtime-check.test.mjs) · [tests/agent-preparation-tools.test.mjs](../../tests/agent-preparation-tools.test.mjs) · [docs/RELEASE_0_21_1.md](../../docs/RELEASE_0_21_1.md)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-008

**原生建筑与BIM创作**

归属：设计与模型。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留原生模型、宿主关系与共享项目库，合并建筑/BIM重叠主入口并提供专业视图。

需求：REQ-006、REQ-010、REQ-012、REQ-021、REQ-028。后续工作包：WP-002、WP-005、WP-017、WP-018。

**适用边界与剩余工作**

- 已有自由方向直墙、宿主门窗、多边形空间板屋面、庭院、规则楼梯和复合做法联动。
- 未覆盖任意曲面/NURBS、一般三维CSG或通用约束求解；待补专业结果写回及跨专业变更影响传播。

**代码与验证入口**

代码：[dist/core/building-project.js](../../dist/core/building-project.js) · [dist/core/bim-authoring.js](../../dist/core/bim-authoring.js) · [dist/core/bim-authoring-commands.js](../../dist/core/bim-authoring-commands.js) · [dist/core/bim-model.js](../../dist/core/bim-model.js)。

测试 / 留存证据：[tests/bim-authoring.test.mjs](../../tests/bim-authoring.test.mjs) · [tests/bim-model.test.mjs](../../tests/bim-model.test.mjs) · [docs/bim-authoring-validation.json](../../docs/bim-authoring-validation.json) · [docs/bim-geometry-independent-validation.json](../../docs/bim-geometry-independent-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-009

**外部模型联合、碰撞与协同问题**

归属：校审与问题。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留IFC联合、BCF和CDE，统一问题与项目/模型版本的关联并复用访问边界。

需求：REQ-004、REQ-024、REQ-026、REQ-028、REQ-030。后续工作包：WP-005、WP-006、WP-007、WP-008、WP-018。

**适用边界与剩余工作**

- 已有IFC GUID/属性/系统/摘要、模型变换、BCF、有限原生转换及CDE版本问题API。
- 外部参考网格不自动进入原生精确计量或现有碰撞覆盖；待补外部更新差异、跨模型协调和CDE/生产版本关系。

**代码与验证入口**

代码：[dist/core/bim-federation.js](../../dist/core/bim-federation.js) · [dist/core/bim-federation-import.js](../../dist/core/bim-federation-import.js) · [dist/core/bim-rules.js](../../dist/core/bim-rules.js) · [dist/core/bim-rules-spatial.js](../../dist/core/bim-rules-spatial.js) · [server/cde-service.js](../../server/cde-service.js)。

测试 / 留存证据：[tests/bim-federation.test.mjs](../../tests/bim-federation.test.mjs) · [tests/cde-service.test.mjs](../../tests/cde-service.test.mjs) · [docs/bim-external-ifc-validation.json](../../docs/bim-external-ifc-validation.json) · [docs/bim-cde-validation.json](../../docs/bim-cde-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-010

**模型查看、Blender与真实渲染**

归属：设计与模型。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留GPU/软件查看器、世界模型及Blender桥接，将渲染和场景资产归入项目版本。

需求：REQ-006、REQ-007、REQ-028、REQ-031、REQ-034。后续工作包：WP-005、WP-009、WP-017。

**适用边界与剩余工作**

- 已有真实场景、Cycles脚本和模型验证；Blender回传只支持明确范围内的变换及材料。
- 任意网格编辑不能自动回写BIM；持续在线渲染依赖执行宿主，需队列、版本绑定和变更审阅。

**代码与验证入口**

代码：[dist/bim-gpu-renderer.js](../../dist/bim-gpu-renderer.js) · [dist/core/bim-federation-blender.js](../../dist/core/bim-federation-blender.js) · [scripts/blender/render_mission.py](../../scripts/blender/render_mission.py) · [scripts/blender-bim-bridge.py](../../scripts/blender-bim-bridge.py)。

测试 / 留存证据：[tests/bim-gpu.test.mjs](../../tests/bim-gpu.test.mjs) · [tests/bim-blender-bridge.test.mjs](../../tests/bim-blender-bridge.test.mjs) · [docs/bim-blender-interop-validation.json](../../docs/bim-blender-interop-validation.json) · [docs/world-model-validation.json](../../docs/world-model-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-011

**总图、建筑表格与疏散关系**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留场地与建筑专业工具，统一资料、模型和专业任务绑定。

需求：REQ-011、REQ-012、REQ-020。后续工作包：WP-015、WP-018。

**适用边界与剩余工作**

- 已有共同三角网挖填方、坡度/等高线、房间门窗表、有向通行图与人数容量比较。
- 尚非完整室外管线、交通、法定疏散/无障碍或人群仿真；待补实际场地来源和项目适用条文。

**代码与验证入口**

代码：[dist/core/architectural-design.js](../../dist/core/architectural-design.js) · [dist/core/building-workflow.js](../../dist/core/building-workflow.js)。

测试 / 留存证据：[tests/architectural-design.test.mjs](../../tests/architectural-design.test.mjs) · [tests/production-independent.test.mjs](../../tests/production-independent.test.mjs) · [docs/ARCHITECTURAL_DESIGN.md](../../docs/ARCHITECTURAL_DESIGN.md)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-012

**结构分析模型、杆系静力与外部结果交换**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留BIM映射、线弹性杆系和外部交换契约，编入统一结构分析任务链。

需求：REQ-013、REQ-014、REQ-032。后续工作包：WP-010。

**适用边界与剩余工作**

- 已有显式轴线/材料/截面/荷载映射、3D六自由度杆系、工况组合包络及平衡校核。
- 外部契约和结果接收不等于商业求解器已执行；待补基础、沉降抗浮、完整分析模型及执行器连接。

**代码与验证入口**

代码：[dist/core/structural-design.js](../../dist/core/structural-design.js) · [dist/core/structural-frame3d.js](../../dist/core/structural-frame3d.js)。

测试 / 留存证据：[tests/structural-design.test.mjs](../../tests/structural-design.test.mjs) · [tests/structural-frame3d.test.mjs](../../tests/structural-frame3d.test.mjs) · [tests/structural-frame3d-independent.test.mjs](../../tests/structural-frame3d-independent.test.mjs) · [docs/STRUCTURAL_DESIGN.md](../../docs/STRUCTURAL_DESIGN.md)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-013

**结构模态、反应谱与线性屈曲**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留当前高级结构内核、独立验证和有效质量阈值阻断，统一质量与结构模型输入。

需求：REQ-013、REQ-014、REQ-032。后续工作包：WP-010。

**适用边界与剩余工作**

- 已经实现一致杆质量/显式节点质量、模态、有效质量、单向伪加速度谱SRSS/CQC和线性特征屈曲，并已注册生产工具。
- 未含完整多向规范抗震、缺失质量修正、时程、P-Delta或材料非线性；不可沿用旧文档宣称动力能力全部缺失。

**代码与验证入口**

代码：[dist/core/structural-advanced.js](../../dist/core/structural-advanced.js) · [dist/core/structural-advanced-tools.js](../../dist/core/structural-advanced-tools.js)。

测试 / 留存证据：[tests/structural-advanced.test.mjs](../../tests/structural-advanced.test.mjs) · [tests/structural-advanced-production.test.mjs](../../tests/structural-advanced-production.test.mjs) · [docs/structural-advanced-independent-validation.json](../../docs/structural-advanced-independent-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-014

**CST膜分析与直墙映射**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留膜分析及无洞直墙映射，统一网格、对象、版本失效和结果视图。

需求：REQ-013、REQ-014、REQ-032。后续工作包：WP-010。

**适用边界与剩余工作**

- 已有线弹性平面应力CST位移、反力、应力应变、能量平衡和无洞直墙中面/世界坐标映射及交付。
- 不是板弯曲、壳、含洞墙、完整剪力墙或非线性混凝土；待补板壳、复杂网格与项目网格收敛。

**代码与验证入口**

代码：[dist/core/structural-plane-stress.js](../../dist/core/structural-plane-stress.js) · [dist/core/structural-plane-stress-tools.js](../../dist/core/structural-plane-stress-tools.js)。

测试 / 留存证据：[tests/structural-plane-stress.test.mjs](../../tests/structural-plane-stress.test.mjs) · [tests/structural-plane-stress-production.test.mjs](../../tests/structural-plane-stress-production.test.mjs) · [docs/structural-plane-stress-independent-validation.json](../../docs/structural-plane-stress-independent-validation.json) · [docs/structural-plane-stress-delivery-validation.json](../../docs/structural-plane-stress-delivery-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-015

**截面设计与钢筋实体**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留截面和直筋工具，连接控制内力、截面计算、BIM对象与定位图。

需求：REQ-015、REQ-027、REQ-028。后续工作包：WP-005、WP-011。

**适用边界与剩余工作**

- 已有单筋矩形纯受弯、单层同直径排筋及校验宿主后生成直纵筋BIM/定位图/表。
- 未覆盖完整受压剪扭、裂缝挠度、锚固搭接、箍筋和抗震节点；不能将已有实体能力写为全缺。

**代码与验证入口**

代码：[dist/core/structural-design.js](../../dist/core/structural-design.js) · [dist/core/reinforcement-design.js](../../dist/core/reinforcement-design.js)。

测试 / 留存证据：[tests/reinforcement-design.test.mjs](../../tests/reinforcement-design.test.mjs) · [docs/reinforcement-independent-validation.json](../../docs/reinforcement-independent-validation.json) · [docs/reinforcement-orientation-independent-validation.json](../../docs/reinforcement-orientation-independent-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-016

**暖通负荷与动态显热模型**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留分项时序和动态热网络内核，统一热区、围护、气象与运行时段输入。

需求：REQ-016、REQ-022、REQ-032。后续工作包：WP-012、WP-018。

**适用边界与剩余工作**

- 已有房间负荷时序、新风显潜热及显式多房间热容/热导、太阳/通风、有限容量双设点和步长核验，存在完整年序列验收。
- 不是BIM/EPW自动生成的完整热湿与HVAC联合仿真；待补热区映射、气象、湿负荷、设备及风水系统深化。

**代码与验证入口**

代码：[dist/core/mep-system-design.js](../../dist/core/mep-system-design.js) · [dist/core/building-thermal-tools.js](../../dist/core/building-thermal-tools.js)。

测试 / 留存证据：[tests/mep-system-design.test.mjs](../../tests/mep-system-design.test.mjs) · [tests/building-thermal.test.mjs](../../tests/building-thermal.test.mjs) · [docs/building-thermal-annual-browser-validation.json](../../docs/building-thermal-annual-browser-validation.json) · [docs/BUILDING_THERMAL_V020.md](../../docs/BUILDING_THERMAL_V020.md)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-017

**给排水、水力网络与泵**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留基础和高级水力工具，统一系统对象、设备与空间引用。

需求：REQ-017、REQ-020、REQ-032。后续工作包：WP-013、WP-018。

**适用边界与剩余工作**

- 已有树网和有环稳态管网、多定水头边界、明确Q-H泵曲线、压力出流及连续性/能量残差。
- 未含完整需求法、非满管排水、水锤、阀状态切换与消防水设计；待补需求依据和空间管线/节点。

**代码与验证入口**

代码：[dist/core/design-calculations.js](../../dist/core/design-calculations.js) · [dist/core/mep-system-design.js](../../dist/core/mep-system-design.js) · [dist/core/mep-advanced-tools.js](../../dist/core/mep-advanced-tools.js)。

测试 / 留存证据：[tests/mep-system-design.test.mjs](../../tests/mep-system-design.test.mjs) · [tests/mep-advanced-tools.test.mjs](../../tests/mep-advanced-tools.test.mjs) · [docs/mep-advanced-independent-validation.json](../../docs/mep-advanced-independent-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-018

**强电配电、短路与保护曲线**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留配电与高级电气内核，统一回路、设备、单线图和项目版本。

需求：REQ-018、REQ-032。后续工作包：WP-014、WP-018。

**适用边界与剩余工作**

- 已有配电P/Q/S、电流压降、明示载流量及单电源径向同电压侧三相对称短路和保护时间包络。
- 未含单相接地/零序/不平衡、厂家组合认证、防雷接地和完整热稳定；不能把全部短路能力列为未实现。

**代码与验证入口**

代码：[dist/core/mep-system-design.js](../../dist/core/mep-system-design.js) · [dist/core/mep-advanced-tools.js](../../dist/core/mep-advanced-tools.js)。

测试 / 留存证据：[tests/mep-system-design.test.mjs](../../tests/mep-system-design.test.mjs) · [tests/mep-advanced-tools.test.mjs](../../tests/mep-advanced-tools.test.mjs) · [docs/mep-advanced-independent-validation.json](../../docs/mep-advanced-independent-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-019

**弱电与消防联动**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留容量与联动工具，统一系统图、点表、模型设备和问题记录。

需求：REQ-019、REQ-020。后续工作包：WP-013、WP-014、WP-018。

**适用边界与剩余工作**

- 已有端口、PoE、带宽、录像存储、UPS和消防正逻辑触发、延时、命令冲突及场景核对。
- 不是完整防火分区、消防水、防排烟或法定联动设计；待补布点布线、设备接口及跨专业规则。

**代码与验证入口**

代码：[dist/core/mep-system-design.js](../../dist/core/mep-system-design.js) · [dist/core/bim-mep.js](../../dist/core/bim-mep.js)。

测试 / 留存证据：[tests/mep-system-design.test.mjs](../../tests/mep-system-design.test.mjs) · [tests/bim-engineering.test.mjs](../../tests/bim-engineering.test.mjs) · [docs/MEP_SYSTEM_DESIGN.md](../../docs/MEP_SYSTEM_DESIGN.md)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-020

**精装修、工程量与造价约束**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留装修做法、几何计量和预算核验，统一材料、对象、计价依据与成本版本。

需求：REQ-021、REQ-023、REQ-024。后续工作包：WP-015、WP-018。

**适用边界与剩余工作**

- 已有地墙顶分层做法、洞口并集扣减、净距、原生凸实体交叠扣减、显式计价与未计价项。
- 尚非完整法定清单、所有几何及材料层独立扣减或自动市场单价；待补装修节点和全专业成本覆盖。

**代码与验证入口**

代码：[dist/core/architectural-design.js](../../dist/core/architectural-design.js) · [dist/core/bim-measurement.js](../../dist/core/bim-measurement.js) · [dist/core/construction-cost.js](../../dist/core/construction-cost.js)。

测试 / 留存证据：[tests/bim-measurement.test.mjs](../../tests/bim-measurement.test.mjs) · [tests/construction-workflow.test.mjs](../../tests/construction-workflow.test.mjs) · [tests/architectural-design.test.mjs](../../tests/architectural-design.test.mjs) · [docs/bim-measurement-validation.json](../../docs/bim-measurement-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-021

**立面性能、能源与低碳比较**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留早期facade/physics工具及能源账本，纳入统一目录并绑定模型、气象与系统条件。

需求：REQ-007、REQ-022、REQ-023、REQ-032。后续工作包：WP-012、WP-015、WP-017。

**适用边界与剩余工作**

- 已有直射遮挡、SHGC指标、窗外天空可见率、有限遮阳搜索、购能/光伏/运营碳比较和动态显热能源桥接。
- 天空可见率不是室内采光，局部直射不是全年节能；待补气象热湿、几何遮阳到热模型和生命周期碳。

**代码与验证入口**

代码：[dist/core/facade-solver.js](../../dist/core/facade-solver.js) · [dist/core/facade-search.js](../../dist/core/facade-search.js) · [dist/core/physics.js](../../dist/core/physics.js) · [dist/core/operational-energy.js](../../dist/core/operational-energy.js) · [dist/core/building-thermal-tools.js](../../dist/core/building-thermal-tools.js)。

测试 / 留存证据：[tests/facade-core.test.mjs](../../tests/facade-core.test.mjs) · [tests/facade-radiance.test.mjs](../../tests/facade-radiance.test.mjs) · [tests/operational-energy.test.mjs](../../tests/operational-energy.test.mjs) · [docs/facade-radiance-validation.json](../../docs/facade-radiance-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-022

**专业生产编排、参数与依赖**

归属：任务与专业计算。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留生产内核作为执行主干，适配旧engineering/design/mission工作区并合并并列入口。

需求：REQ-005、REQ-008、REQ-010、REQ-029、REQ-031。后续工作包：WP-003、WP-004、WP-005。

**适用边界与剩余工作**

- 基线目录实际注册31项工具；已有统一参数、单位路径、依赖阻断、模型过期、结果摘要及校审绑定。
- 工程工作区转入时未完整迁入dossier和numericChecks；待补无损迁移、统一异步任务和变更影响/增量重算。

**代码与验证入口**

代码：[dist/core/design-production.js](../../dist/core/design-production.js) · [dist/core/production-tools.js](../../dist/core/production-tools.js) · [dist/core/production-data.js](../../dist/core/production-data.js) · [dist/design-production-ui.js](../../dist/design-production-ui.js)。

测试 / 留存证据：[tests/design-production.test.mjs](../../tests/design-production.test.mjs) · [tests/production-advanced-integration.test.mjs](../../tests/production-advanced-integration.test.mjs) · [tests/production-independent.test.mjs](../../tests/production-independent.test.mjs) · [docs/production-live-v021-validation.json](../../docs/production-live-v021-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-023

**图纸、计算书、CAD/BIM打包与原生DWG**

归属：成果与交付。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留全部生成、摘要及回读校验，合并分散下载入口，把DWG批次转换作为项目交付任务。

需求：REQ-027、REQ-028、REQ-029、REQ-036。后续工作包：WP-006、WP-011、WP-016、WP-018。

**适用边界与剩余工作**

- 已有同源平立剖、表图/系统图/网格图、DXF/SVG、IFC、计算书、manifest、CAD分包和实际LibreDWG编码/回读。
- 表图和参考投影不等于完整施工节点；分包仍需跨页手动导入，待补自动批次和接收端字体/打印/施工深度验收。

**代码与验证入口**

代码：[dist/core/production-drawings.js](../../dist/core/production-drawings.js) · [dist/core/bim-drawings.js](../../dist/core/bim-drawings.js) · [dist/core/production-cad-batches.js](../../dist/core/production-cad-batches.js) · [dist/core/native-dwg.js](../../dist/core/native-dwg.js) · [dist/native-dwg-ui.js](../../dist/native-dwg-ui.js)。

测试 / 留存证据：[tests/production-drawings.test.mjs](../../tests/production-drawings.test.mjs) · [tests/production-cad-batches.test.mjs](../../tests/production-cad-batches.test.mjs) · [tests/test_production_dwg.py](../../tests/test_production_dwg.py) · [docs/production-native-dwg-validation.json](../../docs/production-native-dwg-validation.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-024

**规范依据、校审、缺项与工程状态**

归属：校审与问题。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留证据和工程状态边界，合并各工作台规范、问题、复核和批准信息。

需求：REQ-002、REQ-025、REQ-026、REQ-032。后续工作包：WP-008、WP-016。

**适用边界与剩余工作**

- 已有规范来源登记、需求条件、专业覆盖、显式数值比较、摘要绑定和过期；元数据核查与条文阅读分开。
- 尚无完整项目适用规则、全部专业审查与实名签章；calculated不能自动提升readyForConstruction。

**代码与验证入口**

代码：[dist/core/project-dossier.js](../../dist/core/project-dossier.js) · [dist/core/project-review-report.js](../../dist/core/project-review-report.js) · [dist/core/engineering-delivery.js](../../dist/core/engineering-delivery.js) · [dist/project-review-editors.js](../../dist/project-review-editors.js)。

测试 / 留存证据：[tests/project-review-report.test.mjs](../../tests/project-review-report.test.mjs) · [tests/project-review-editors.test.mjs](../../tests/project-review-editors.test.mjs) · [tests/engineering-delivery.test.mjs](../../tests/engineering-delivery.test.mjs) · [docs/ENGINEERING_STANDARDS.md](../../docs/ENGINEERING_STANDARDS.md)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-025

**云端保存、公开访问、发布与验收**

归属：运行与开发管理。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

保留公开访问、预算和发布验收门，整合项目持久化、生产/CDE身份和单一发布信息。

需求：REQ-001、REQ-030、REQ-031、REQ-034、REQ-036。后续工作包：WP-002、WP-009、WP-016。

**适用边界与剩余工作**

- 已有访客隔离、云输入快照历史、冲突检测、D1/CDE和源码摘要/浏览器发布验收；恢复生产快照后结果须重算。
- 各云身份未统一，动态执行有真实配置阻塞；待补长期项目/成果恢复和异步执行，整合不得恢复强制邮箱验证。

**代码与验证入口**

代码：[dist/core/production-cloud.js](../../dist/core/production-cloud.js) · [server/production-workspace-service.js](../../server/production-workspace-service.js) · [server/public-visitor-auth.js](../../server/public-visitor-auth.js) · [server/public-visitor-budget.js](../../server/public-visitor-budget.js) · [server/site-worker.js](../../server/site-worker.js)。

测试 / 留存证据：[tests/production-cloud-client.test.mjs](../../tests/production-cloud-client.test.mjs) · [tests/production-cloud-service.test.mjs](../../tests/production-cloud-service.test.mjs) · [tests/release-deployment.test.mjs](../../tests/release-deployment.test.mjs) · [docs/deployment-v021-readonly-20261209.json](../../docs/deployment-v021-readonly-20261209.json)。

以上引用为固定基线的代码及留存记录，本轮规划未重新运行其专业实验。

### CAP-026

**工程规划、开发追踪与自动约束**

归属：运行与开发管理。实现：已有明确范围的实现。整合：局部共享，尚需项目级整合。

本轮建立总体规划、单一机器清单、生成台账和PR/CI契约检查；后续模块按工作包接入。

需求：REQ-035。后续工作包：WP-001。

**适用边界与剩余工作**

- 这是本次规划改动新增的治理能力，不属于v0.21.1历史专业能力。
- 自动检查只核对引用、路径、范围和登记；不认证实际证据内容、科学正确性、工程接收或部署。

**代码与验证入口**

代码：[scripts/verify-platform-plan.mjs](../../scripts/verify-platform-plan.mjs) · [scripts/render-platform-plan.mjs](../../scripts/render-platform-plan.mjs) · [scripts/source-archive.py](../../scripts/source-archive.py)。

测试 / 留存证据：[tests/platform-plan.test.mjs](../../tests/platform-plan.test.mjs) · [tests/test_source_archive.py](../../tests/test_source_archive.py)。

此项治理能力由本次规划改动新增；不是历史专业能力。

## 工作包的交付与验收

### WP-001

**建立工程总体规划及开发约束** · P0 · 已有本工作包验收记录

依赖：—。需求：REQ-035。

复用能力：CAP-026。验收场景：SCN-013。

**应交付**

- 工程主规划、单一追踪清单及可读台账
- 开发Agent规则、PR模板、CI规划契约与回归
- 便携源码包包含同一规划、开发规则与校验器，完整保留既有源码/证据/许可证并满足原有资源大小门槛

**验收条件**

- 完整工程需求均映射到工作包与验收场景，现有主要能力和全部顶层入口入账。
- 真实运行正反向门禁回归；旧安全、发布和专业验收要求保持有效。
- 源码归档回读核对完整文件与哈希；新增规划资料不能通过删除旧资料或提高25MiB静态资源上限来发布。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[tests/platform-plan.test.mjs](../../tests/platform-plan.test.mjs) · [docs/planning/validation.json](../../docs/planning/validation.json) · [tests/test_source_archive.py](../../tests/test_source_archive.py) · [docs/planning/validation-source-archive.json](../../docs/planning/validation-source-archive.json) · [tests/specialist-test-registration.test.mjs](../../tests/specialist-test-registration.test.mjs) · [docs/work-packages/WP-004/coupled-production-20261210/specialist-test-registration.tap](../../docs/work-packages/WP-004/coupled-production-20261210/specialist-test-registration.tap)。

### WP-002

**统一项目身份、项目列表与工作空间** · P0 · 进行中

依赖：WP-001。需求：REQ-001、REQ-002、REQ-030、REQ-034。

复用能力：CAP-001、CAP-006、CAP-008、CAP-025。验收场景：SCN-001、SCN-007、SCN-010、SCN-014。

**应交付**

- 项目聚合索引及旧身份别名
- 统一项目标题、阶段、当前基线与跨页面上下文

**验收条件**

- BIM进入专业设计仍为同一项目，所有现有入口能继续当前项目。
- 保存、恢复、并发和权限有明确行为，不能按名称自动合并无关项目。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

### WP-003

**旧工作区、资料与检查无损迁移** · P0 · 进行中

依赖：WP-002。需求：REQ-003、REQ-004、REQ-005、REQ-010。

复用能力：CAP-001、CAP-002、CAP-003、CAP-004、CAP-022。验收场景：SCN-001、SCN-002、SCN-003、SCN-004、SCN-014。

**应交付**

- dossier/building/construction/photo/engineering/production迁移适配
- 来源、numericChecks、参数、图册和历史引用完整性报告

**验收条件**

- 旧工程任务迁移后可在当前项目查看资料档案和数值检查。
- 可预览、重复执行及回退迁移；不支持字段进入明确清单，不能静默丢失。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

### WP-004

**统一Agent、Mission与专业任务编排** · P1 · 进行中

依赖：WP-002、WP-003。需求：REQ-007、REQ-008、REQ-009、REQ-031。

复用能力：CAP-006、CAP-007、CAP-022。验收场景：SCN-003、SCN-005、SCN-007、SCN-016、SCN-018。

**应交付**

- 项目级任务/运行索引及统一状态
- 从资料档案直接发起Agent任务、调用专业工具并归档成果

**验收条件**

- 同一项目内按依赖执行现有工具，能力缺口转开发任务，用户不用手工拼接各工作包。
- 任务失败、重试及取消可追踪，场景执行和专业计算保留各自适用范围。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-004/coupled-production-20261210/validation.json](../../docs/work-packages/WP-004/coupled-production-20261210/validation.json) · [docs/work-packages/WP-004/coupled-production-20261210/browser.json](../../docs/work-packages/WP-004/coupled-production-20261210/browser.json)。

### WP-005

**模型回写、版本差异与变更影响** · P1 · 进行中

依赖：WP-003、WP-004。需求：REQ-006、REQ-010、REQ-024。

复用能力：CAP-008、CAP-009、CAP-010、CAP-015、CAP-022。验收场景：SCN-002、SCN-003、SCN-004、SCN-007、SCN-017。

**应交付**

- 带源版本和对象范围的修改命令
- 模型—参数—任务—图纸—校审依赖与失效传播

**验收条件**

- Agent/计算结果受控回写当前对象，锁定和并发冲突可处理。
- 轴网、层高、洞口变更触发相关任务/成果过期；旧异步结果不能覆盖新基线。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

### WP-006

**统一成果目录与CAD/BIM交付任务** · P1 · 进行中

依赖：WP-003、WP-005。需求：REQ-027、REQ-028、REQ-029。

复用能力：CAP-004、CAP-009、CAP-023。验收场景：SCN-002、SCN-003、SCN-006、SCN-017、SCN-018。

**应交付**

- 统一图册、计算书、预算和模型成果索引
- 可恢复CAD分包转换任务、交付基线与接收回执

**验收条件**

- 同一基线生成成果包，转换无需用户下载后再跨页上传。
- 约定格式的实际读回、对象引用和信息损失进入交付记录；未支持施工细部保持待完成。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-004/coupled-production-20261210/validation.json](../../docs/work-packages/WP-004/coupled-production-20261210/validation.json) · [docs/work-packages/WP-004/coupled-production-20261210/browser.json](../../docs/work-packages/WP-004/coupled-production-20261210/browser.json) · [docs/work-packages/WP-006/ctr-bim-dwg-reception-20261210/README.md](../../docs/work-packages/WP-006/ctr-bim-dwg-reception-20261210/README.md) · [docs/work-packages/WP-006/clinic-cad-batches-20261210/README.md](../../docs/work-packages/WP-006/clinic-cad-batches-20261210/README.md)。

### WP-007

**真实方案文件到可编辑语义模型** · P1 · 进行中

依赖：WP-002、WP-003。需求：REQ-003、REQ-004、REQ-005、REQ-006。

复用能力：CAP-002、CAP-003、CAP-004、CAP-009。验收场景：SCN-002、SCN-003、SCN-006。

**应交付**

- 多格式解析/交换适配和单位坐标报告
- 原件、识别候选、确认几何和BIM对象的来源映射

**验收条件**

- 实际文件字节和对象在支持范围内读取；照片尺度与未知语义不由默认模板冒充。
- 新资料替代旧资料后支持增量确认，保留原件和旧解释。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-007/source-footprint-production-validation-20261209.json](../../docs/work-packages/WP-007/source-footprint-production-validation-20261209.json) · [tests/architectural-design.test.mjs](../../tests/architectural-design.test.mjs) · [tests/design-production.test.mjs](../../tests/design-production.test.mjs)。

### WP-008

**统一标准适用性、问题与专业校审** · P1 · 进行中

依赖：WP-002、WP-003。需求：REQ-024、REQ-025、REQ-026。

复用能力：CAP-009、CAP-024。验收场景：SCN-003、SCN-011。

**应交付**

- 官方依据和项目生效规则注册表
- 跨专业问题、审阅、签发候选与历史证据索引

**验收条件**

- 条文适用性、输入覆盖、计算检查和人工复核分别记录。
- 依据/模型变化使旧复核过期；未覆盖项可定位且不会被勾选为工程批准。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-008/ctr-basis-history-20261210/README.md](../../docs/work-packages/WP-008/ctr-basis-history-20261210/README.md)。

### WP-009

**执行器、存储、协作和可恢复运行** · P1 · 进行中

依赖：WP-002。需求：REQ-030、REQ-031、REQ-034。

复用能力：CAP-007、CAP-010、CAP-025。验收场景：SCN-007、SCN-010、SCN-015。

**应交付**

- 长任务队列/检查点/资源和执行可用性
- 统一持久项目/成果索引及运行发布验收
- 随源码、模型与证据增长规划大文件分发和资源预算，保留版权/对应源码并在发布前验证服务尺寸限制

**验收条件**

- 真实执行环境验证后才标可用；断网、刷新、重试不会重复费用或丢失部分成果。
- 公开访客隔离、团队权限、原件备份和并发冲突通过实际范围验收。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

### WP-010

**结构整体、板壳墙与基础分析深化** · P2 · 进行中

依赖：WP-005。需求：REQ-013、REQ-014、REQ-032。

复用能力：CAP-012、CAP-013、CAP-014。验收场景：SCN-003、SCN-008、SCN-016、SCN-018。

**应交付**

- 项目分析模型和荷载质量来源
- 所选工程体系所需板壳/洞口墙/基础/非线性及抗震稳定能力

**验收条件**

- 现有杆系、动力、屈曲和膜内核继续独立回归，新增适用范围有独立数值对照。
- 分析对象、荷载、假设及结果能回溯真实BIM，不能把局部算例当整栋设计完成。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-004/coupled-production-20261210/validation.json](../../docs/work-packages/WP-004/coupled-production-20261210/validation.json) · [docs/work-packages/WP-004/coupled-production-20261210/browser.json](../../docs/work-packages/WP-004/coupled-production-20261210/browser.json)。

### WP-011

**构件设计、配筋连接与施工节点** · P2 · 进行中

依赖：WP-010。需求：REQ-015、REQ-023、REQ-027。

复用能力：CAP-015、CAP-023。验收场景：SCN-003、SCN-004、SCN-008。

**应交付**

- 控制内力到构件验算、配筋和连接设计链
- 锚固/搭接/箍筋/节点实体、详图及工程量

**验收条件**

- 受弯以外所需验算和构造按项目范围补齐，计算控制值定位具体构件。
- 修改后构件、表图和用量同步，独立验算与CAD/BIM回读均有记录。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-011/ctr-wall-strip-20261210/README.md](../../docs/work-packages/WP-011/ctr-wall-strip-20261210/README.md) · [docs/work-packages/WP-011/ctr-wall-strip-20261210/independent.json](../../docs/work-packages/WP-011/ctr-wall-strip-20261210/independent.json)。

### WP-012

**暖通热湿、系统设备与全年能碳** · P2 · 进行中

依赖：WP-005。需求：REQ-016、REQ-022、REQ-032、REQ-020。

复用能力：CAP-016、CAP-021。验收场景：SCN-003、SCN-008、SCN-009。

**应交付**

- BIM热区/围护/气象映射和冷热湿负荷
- 设备曲线、系统控制、全年能源碳与方案比较
- 按项目火灾场景组织防排烟分区、风量/压力、设备与控制，以及与建筑/消防联动的接口

**验收条件**

- 现有动态显热和全年序列继续复用，新热湿/系统能力有独立参考。
- 统一服务边界下比较方案，完整逐时结果和设备参数可追溯。
- 防排烟设计在明确适用条件和项目规则下独立复核，与防火分区、补风、机房/竖井及联动状态一致；未支持工况保留缺项。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-012/psychrometrics-20261210.json](../../docs/work-packages/WP-012/psychrometrics-20261210.json) · [docs/work-packages/WP-012/psychrometrics-mixing-endpoint-20261210.json](../../docs/work-packages/WP-012/psychrometrics-mixing-endpoint-20261210.json) · [docs/work-packages/WP-012/cooling-performance-20261210.json](../../docs/work-packages/WP-012/cooling-performance-20261210.json) · [docs/work-packages/WP-012/smoke-airflow-20261210.json](../../docs/work-packages/WP-012/smoke-airflow-20261210.json) · [docs/work-packages/WP-012/fan-supply-tree-20261211.json](../../docs/work-packages/WP-012/fan-supply-tree-20261211.json) · [docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210/README.md](../../docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210/README.md)。

### WP-013

**给排水与消防水系统深度** · P2 · 进行中

依赖：WP-005、WP-008。需求：REQ-017、REQ-020、REQ-024、REQ-032。

复用能力：CAP-017、CAP-019。验收场景：SCN-003、SCN-008。

**应交付**

- 真实项目用水/排水/雨水/消防场景及设备设计
- 管网、泵房、标高/坡度、节点与专业接口

**验收条件**

- 有环水力、泵和压力内核继续验证，排水/热水/消防缺口逐项补齐。
- 系统计算、设备选择和空间路线同源，与消防策略及其他专业核对。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-013/gravity-drainage-20261210.json](../../docs/work-packages/WP-013/gravity-drainage-20261210.json) · [docs/work-packages/WP-004/gravity-drainage-integration-20261210.json](../../docs/work-packages/WP-004/gravity-drainage-integration-20261210.json) · [docs/work-packages/WP-013/fire-water-scenarios-20261210.json](../../docs/work-packages/WP-013/fire-water-scenarios-20261210.json)。

### WP-014

**强弱电、保护和消防联动深度** · P2 · 进行中

依赖：WP-005、WP-008。需求：REQ-018、REQ-019、REQ-020、REQ-032。

复用能力：CAP-018、CAP-019。验收场景：SCN-003、SCN-008。

**应交付**

- 完整项目故障/保护/接地照明与设备数据
- 弱电布点、协议、线路、机柜及跨专业联动

**验收条件**

- 现有短路保护和容量工具保留范围，新故障类型/设备条件独立核验。
- 点位、回路、系统图和设备接口对应实际对象，不以容量表替代完整设计。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-014/asymmetric-faults-20261210.json](../../docs/work-packages/WP-014/asymmetric-faults-20261210.json) · [docs/work-packages/WP-014/conductor-thermal-duty-20261210.json](../../docs/work-packages/WP-014/conductor-thermal-duty-20261210.json)。

### WP-015

**总图建筑精装节点与造价约束** · P2 · 进行中

依赖：WP-005、WP-008。需求：REQ-011、REQ-012、REQ-021、REQ-023、REQ-024、REQ-020、REQ-032。

复用能力：CAP-011、CAP-020、CAP-021。验收场景：SCN-003、SCN-004、SCN-009、SCN-008。

**应交付**

- 场地/建筑/装修施工深度及构造材料库
- 多专业计量规则、预算限额、备选方案和变更费用
- 项目适用的总图消防通行、建筑防火分区、疏散与装修材料策略，连接同一消防场景

**验收条件**

- 平立剖/节点/做法与实际对象一致，交通、净高、收口和检修可复核。
- 数量、扣减、价格来源和未计价项完整，不能靠漏项满足预算。
- 场地几何/挖填、空间/通行检查、装修扣减采用独立参考对照；建筑与总图消防要求有条文依据、对象定位和跨专业复核。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-015/wall-finish-detail-20261210.json](../../docs/work-packages/WP-015/wall-finish-detail-20261210.json) · [docs/work-packages/WP-015/ctr-lintel-quantity-20261210/README.md](../../docs/work-packages/WP-015/ctr-lintel-quantity-20261210/README.md)。

### WP-016

**真实委托分阶段验收、工程接收及反馈** · P1 · 进行中

依赖：WP-002、WP-003。需求：REQ-002、REQ-027、REQ-028、REQ-029、REQ-032、REQ-036。

复用能力：CAP-002、CAP-023、CAP-024、CAP-025。验收场景：SCN-002、SCN-003、SCN-004、SCN-006、SCN-008、SCN-009、SCN-010、SCN-011。

**应交付**

- P1开始楼梯与建筑方案的真实委托阶段验收，按已支持范围逐项验证，不等待全部专业深化完成
- P2持续完成全专业深度验收，以及约定接收软件的CAD/BIM/计算书/预算回执和修订闭环

**验收条件**

- 项目流程与专业深度分别给出结论，待输入和未支持项真实保留。
- 实际项目资料在授权私有环境处理；现场复测与实施变更反馈到对应设计基线。
- 阶段验收按声明范围选择WP-006/007/008/009等必要实现，独立条件具备即可开展；开始本包不代表这些能力或整个项目已通过。
- 本包最终全专业接收必须满足本项目实际适用的WP-006至WP-015及WP-018交付和专业审阅条件；阶段成功不能将整个工作包标为verified。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-016/dxf-instance-intake-20261210.json](../../docs/work-packages/WP-016/dxf-instance-intake-20261210.json) · [docs/work-packages/WP-016/dxf-unit-evidence-20261210.json](../../docs/work-packages/WP-016/dxf-unit-evidence-20261210.json) · [docs/work-packages/WP-016/dxf-spatial-candidates-20261210.json](../../docs/work-packages/WP-016/dxf-spatial-candidates-20261210.json)。

### WP-017

**更多类型、美学策略、高阶优化与规模扩展** · P3 · 进行中

依赖：WP-004、WP-005、WP-006。需求：REQ-007、REQ-033、REQ-034。

复用能力：CAP-005、CAP-006、CAP-008、CAP-010、CAP-021。验收场景：SCN-005、SCN-012。

**应交付**

- 按项目需求扩展更多类型、美学策略及高阶多目标优化；基本方案美学、预算和能耗取舍已在前序设计工作中落实
- 案例来源、复杂几何、模型规模及跨设备体验验证

**验收条件**

- 新增类型使用同一项目和任务合同，用户目标不被案例替代。
- 每项新增复杂几何和规模声明可编辑、可计算、可恢复与交付范围。
- 高级扩展不延后前序方案设计中的基本美学、方案比较、预算与能耗职责。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

### WP-018

**机电空间布置与全专业综合深化** · P2 · 进行中

依赖：WP-005、WP-012、WP-013、WP-014、WP-015。需求：REQ-012、REQ-016、REQ-017、REQ-018、REQ-019、REQ-020、REQ-021、REQ-024、REQ-027。

复用能力：CAP-008、CAP-009、CAP-011、CAP-016、CAP-017、CAP-018、CAP-019、CAP-020、CAP-023。验收场景：SCN-003、SCN-004、SCN-006。

**应交付**

- 系统计算到设备/管线/洞口/末端空间布置
- 综合净高、检修、预留预埋和安装详图

**验收条件**

- 系统拓扑、尺寸、标高与实际可编辑对象一致，受影响专业意见可闭环。
- 全专业平面/系统/剖面/节点按适用范围生成并关联计算与BIM。

可修改文件范围由机器清单中本工作包的 `changeScopes` 定义；新增范围先更新规划并说明工程目的。

本包验证记录：[docs/work-packages/WP-018/pipe-clearance-20261210.json](../../docs/work-packages/WP-018/pipe-clearance-20261210.json) · [docs/work-packages/WP-018/slab-penetration-20261210.json](../../docs/work-packages/WP-018/slab-penetration-20261210.json)。

## 贯穿验收场景

### SCN-001

**同一项目跨入口继续、保存与恢复** · 已执行本场景验证

关联需求：REQ-001、REQ-002、REQ-003、REQ-005、REQ-006、REQ-010、REQ-030、REQ-034。

- 在BIM已选择项目后进入专业设计、资料和成果区，身份和版本保持一致。
- 关闭后恢复完整项目；旧工作区迁移保留资料、数值检查和历史，不依靠用户搬运文件。

本场景执行证据：[docs/work-packages/WP-002/ctr-continuity-20261210/README.md](../../docs/work-packages/WP-002/ctr-continuity-20261210/README.md) · [docs/work-packages/WP-002/ctr-continuity-20261210/browser.json](../../docs/work-packages/WP-002/ctr-continuity-20261210/browser.json) · [docs/work-packages/WP-002/ctr-continuity-20261210/replay.mjs](../../docs/work-packages/WP-002/ctr-continuity-20261210/replay.mjs)。

### SCN-002

**既有楼梯照片、复测与重复出图** · 待实施 / 待执行验收

关联需求：REQ-003、REQ-004、REQ-005、REQ-006、REQ-010、REQ-015、REQ-021、REQ-027、REQ-028、REQ-029、REQ-036。

- 照片观察、暂定尺寸与实测分别留痕，当前双跑折返工具只声明已支持拓扑。
- 改层高/净宽/级数后，同版模型、尺寸、图册及数量更新，旧版可恢复，未完成节点明确列出。

本场景执行证据：[docs/work-packages/WP-016/ctr-stair-connections-20261210/README.md](../../docs/work-packages/WP-016/ctr-stair-connections-20261210/README.md)。

### SCN-003

**建筑方案到全专业阶段成果与接收** · 待实施 / 待执行验收

关联需求：REQ-001、REQ-002、REQ-003、REQ-004、REQ-005、REQ-006、REQ-008、REQ-010、REQ-011、REQ-012、REQ-013、REQ-014、REQ-015、REQ-016、REQ-017、REQ-018、REQ-019、REQ-020、REQ-021、REQ-023、REQ-024、REQ-025、REQ-026、REQ-027、REQ-028、REQ-029、REQ-032、REQ-036。

- 同一项目中接收方案并形成各专业任务、计算模型、协调对象、图纸、计算书、预算和BIM。
- 分别给出项目链路验收和各专业工程深度验收；缺资料或未支持方法不影响其他独立工作，也不能提升工程通过状态。
- 同一火灾场景关联总图/建筑防火、防排烟、消防供水、供配电及报警联动；检查各专业接口和未满足条件。

本场景执行证据：[docs/work-packages/WP-016/ctr-life-safety-20261210/README.md](../../docs/work-packages/WP-016/ctr-life-safety-20261210/README.md) · [docs/work-packages/WP-016/ctr-stair-connections-20261210/README.md](../../docs/work-packages/WP-016/ctr-stair-connections-20261210/README.md) · [docs/work-packages/WP-015/clinic-ceiling-material-20261210/README.md](../../docs/work-packages/WP-015/clinic-ceiling-material-20261210/README.md)。

### SCN-004

**轴网、层高或洞口变更的影响重算** · 待实施 / 待执行验收

关联需求：REQ-005、REQ-006、REQ-010、REQ-013、REQ-015、REQ-023、REQ-024、REQ-026、REQ-027、REQ-028、REQ-029。

- 修改可定位影响对象和下游任务，相关计算/图纸/校审过期，旧异步结果不能覆盖新输入。
- 按新基线更新专业模型、图纸和造价；新增不支持洞口/体系准确阻断相关计算。

本场景执行证据：[docs/work-packages/WP-015/ctr-lintel-quantity-20261210/README.md](../../docs/work-packages/WP-015/ctr-lintel-quantity-20261210/README.md) · [docs/work-packages/WP-016/ctr-b4-geometry-20261210/README.md](../../docs/work-packages/WP-016/ctr-b4-geometry-20261210/README.md)。

### SCN-005

**开放公园目标与能力复用开发** · 已执行本场景验证

关联需求：REQ-007、REQ-008、REQ-009、REQ-033。

- 输入公园目标，任务、几何及评价保持该目标，不被庭院教学楼或其他样例替换。
- 适用模块复用；缺失模块形成开发、独立验证和执行记录，结果归入原项目。

本场景执行证据：[docs/work-packages/WP-017/lincoln-park-20261210/README.md](../../docs/work-packages/WP-017/lincoln-park-20261210/README.md) · [docs/work-packages/WP-017/lincoln-park-20261210/local-receipt.json](../../docs/work-packages/WP-017/lincoln-park-20261210/local-receipt.json) · [docs/work-packages/WP-017/lincoln-park-agent-20261210/README.md](../../docs/work-packages/WP-017/lincoln-park-agent-20261210/README.md) · [docs/work-packages/WP-017/lincoln-park-agent-20261210/receipt.json](../../docs/work-packages/WP-017/lincoln-park-agent-20261210/receipt.json) · [docs/work-packages/WP-017/lincoln-park-open-goals-20261210/README.md](../../docs/work-packages/WP-017/lincoln-park-open-goals-20261210/README.md) · [docs/work-packages/WP-017/lincoln-park-open-goals-20261210/receipt.json](../../docs/work-packages/WP-017/lincoln-park-open-goals-20261210/receipt.json)。

### SCN-006

**原始格式转换与接收端CAD/BIM回读** · 待实施 / 待执行验收

关联需求：REQ-003、REQ-004、REQ-006、REQ-027、REQ-028、REQ-029、REQ-036。

- 实际SKP/DWG/IFC输入按支持范围转换，单位、坐标、宿主和信息损失可核对。
- 同版交付自动组织CAD分包任务并归档；按约定软件执行打开、编辑、回存和打印，反馈可追踪。

本场景执行证据：[docs/work-packages/WP-006/ctr-bim-dwg-reception-20261210/README.md](../../docs/work-packages/WP-006/ctr-bim-dwg-reception-20261210/README.md) · [docs/work-packages/WP-006/clinic-cad-batches-20261210/README.md](../../docs/work-packages/WP-006/clinic-cad-batches-20261210/README.md)。

### SCN-007

**多Agent并发、失败、断网与长任务恢复** · 已执行本场景验证

关联需求：REQ-001、REQ-008、REQ-009、REQ-010、REQ-030、REQ-031、REQ-034。

- 不同Agent及人工修改不静默覆盖，旧输入结果不成为当前成果，任务依赖和执行费用具备幂等边界。
- 断网/刷新/执行器失败后恢复检查点；独立任务继续，取消和部分结果保留。

本场景执行证据：[docs/work-packages/WP-009/ctr-cde-recovery-20261210/README.md](../../docs/work-packages/WP-009/ctr-cde-recovery-20261210/README.md) · [docs/work-packages/WP-009/lincoln-park-agent-recovery-20261210/README.md](../../docs/work-packages/WP-009/lincoln-park-agent-recovery-20261210/README.md) · [docs/work-packages/WP-009/lincoln-park-agent-recovery-20261210/receipt.json](../../docs/work-packages/WP-009/lincoln-park-agent-recovery-20261210/receipt.json)。

### SCN-008

**各专业实际方法与独立数值对照** · 待实施 / 待执行验收

关联需求：REQ-011、REQ-012、REQ-013、REQ-014、REQ-015、REQ-016、REQ-017、REQ-018、REQ-019、REQ-020、REQ-021、REQ-022、REQ-023、REQ-024、REQ-032。

- 按明确几何、边界、工况和单位，对解析解/独立求解器/实验开展适用范围内验证。
- 预定义误差、平衡和收敛要求；保留失败、原始结果与不同方法范围，不能用图纸数量替代计算准确。
- 总图地形/挖填、建筑空间/通行图、装修计量与扣减分别对独立几何、手算或外部方法复核，不因已有局部数值工具免除新增范围验证。

本场景执行证据：[docs/work-packages/WP-011/ctr-biaxial-20261210/README.md](../../docs/work-packages/WP-011/ctr-biaxial-20261210/README.md) · [docs/work-packages/WP-011/ctr-biaxial-20261210/independent.json](../../docs/work-packages/WP-011/ctr-biaxial-20261210/independent.json) · [docs/work-packages/WP-015/clinic-ceiling-material-20261210/README.md](../../docs/work-packages/WP-015/clinic-ceiling-material-20261210/README.md) · [docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210/README.md](../../docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210/README.md)。

### SCN-009

**全年能源、预算限额与低碳方案比较** · 待实施 / 待执行验收

关联需求：REQ-007、REQ-016、REQ-022、REQ-023、REQ-032。

- 相同气象、用途、时段和服务需求下完成全年能源与碳比较，完整逐时数据可追溯。
- 同步核对专业造价、未计价项和限额，变更差额可定位；不能靠遗漏专业或降低服务改善指标。

本场景执行证据：[docs/work-packages/WP-012/ctr-epw-20261210/README.md](../../docs/work-packages/WP-012/ctr-epw-20261210/README.md) · [docs/work-packages/WP-012/ctr-epw-20261210/independent.json](../../docs/work-packages/WP-012/ctr-epw-20261210/independent.json) · [docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210/README.md](../../docs/work-packages/WP-012/clinic-sf1-tested-flow-20261210/README.md)。

### SCN-010

**私有项目、公开成果与运行发布边界** · 待实施 / 待执行验收

关联需求：REQ-003、REQ-029、REQ-030、REQ-031、REQ-034、REQ-036。

- 公开访客与团队项目的数据访问范围正确，私有原件不进入公开CI或示例。
- 固定源码、构建包、实际运行能力和发布记录对应，恢复和只读线上检查能证明所声明范围。

本场景执行证据：尚未登记；现有专项记录不能代替本场景实际执行。

### SCN-011

**依据版本变化与专业校审闭环** · 待实施 / 待执行验收

关联需求：REQ-002、REQ-005、REQ-010、REQ-020、REQ-024、REQ-025、REQ-026、REQ-029。

- 适用依据替换时标记受影响专业、任务和审阅，保留原设计依据，不无声更新历史结论。
- 问题和复核绑定当前结果及责任角色，正式签发与待审阶段成果分别管理。

本场景执行证据：[docs/work-packages/WP-008/ctr-basis-history-20261210/README.md](../../docs/work-packages/WP-008/ctr-basis-history-20261210/README.md)。

### SCN-012

**新增类型、复杂几何和规模扩展** · 已执行本场景验证

关联需求：REQ-006、REQ-007、REQ-012、REQ-028、REQ-033、REQ-034。

- 新增住宅/公共/工业/改造或景观类型复用同一项目合同，明确新增规则和专业需求。
- 复杂模型与大规模数据按声明范围验证编辑、计算、查看、交付和恢复，性能退化与资源限额可见。

本场景执行证据：[docs/work-packages/WP-017/clinic-scale-20261210/README.md](../../docs/work-packages/WP-017/clinic-scale-20261210/README.md) · [docs/work-packages/WP-017/clinic-scale-20261210/browser-receipt.json](../../docs/work-packages/WP-017/clinic-scale-20261210/browser-receipt.json) · [docs/work-packages/WP-017/clinic-scale-20261210/exchange-check.json](../../docs/work-packages/WP-017/clinic-scale-20261210/exchange-check.json) · [docs/work-packages/WP-017/clinic-scale-20261210/scale-check.json](../../docs/work-packages/WP-017/clinic-scale-20261210/scale-check.json) · [docs/work-packages/WP-017/clinic-scale-20261210/model-receipt.json](../../docs/work-packages/WP-017/clinic-scale-20261210/model-receipt.json)。

### SCN-013

**规划与PR约束的正反向验证** · 已执行本场景验证

关联需求：REQ-035。

- 合法规划和范围正确的PR通过；未知需求、依赖环、漏登记入口、越界证据和越范围改动被拒绝。
- 可读台账与机器清单同步；门禁明确仅验证计划契约，不认证工程正确性或部署。

本场景执行证据：[tests/platform-plan.test.mjs](../../tests/platform-plan.test.mjs) · [docs/planning/validation.json](../../docs/planning/validation.json)。

### SCN-014

**本机项目连续工作与旧工程输入迁移** · 已执行本场景验证

关联需求：REQ-001、REQ-002、REQ-003、REQ-004、REQ-005、REQ-010、REQ-030、REQ-034。

- 两个同名项目保持独立身份，主要工作区按显式项目读取；没有关联模型的项目不自动借用全局模型或样例。
- BIM、建筑、资料、工程计算、生产与草图/照片接入在各自实际支持范围保持本机项目，导航与恢复保留输入草稿；CAS冲突拒绝覆盖。
- 工程工作迁移先预览，保留原始文本、档案、数值检查、未应用草稿和未支持字段；重复迁移幂等，回退不覆盖后续编辑。
- 使用公开合成资料验证本机工作链路；不将该范围标为云端协作或实际工程签审完成。

本场景执行证据：[docs/work-packages/WP-002/validation.json](../../docs/work-packages/WP-002/validation.json) · [docs/work-packages/WP-002/browser-validation.json](../../docs/work-packages/WP-002/browser-validation.json) · [docs/work-packages/WP-002/model-workspace-browser.final.json](../../docs/work-packages/WP-002/model-workspace-browser.final.json) · [docs/work-packages/WP-003/source-workspace-browser.final.json](../../docs/work-packages/WP-003/source-workspace-browser.final.json) · [tests/platform-project.test.mjs](../../tests/platform-project.test.mjs) · [tests/production-project-migration.test.mjs](../../tests/production-project-migration.test.mjs) · [tests/project-context-ui.test.mjs](../../tests/project-context-ui.test.mjs) · [tests/project-model-context.test.mjs](../../tests/project-model-context.test.mjs) · [docs/work-packages/WP-002/ci-validation-corrections.json](../../docs/work-packages/WP-002/ci-validation-corrections.json) · [docs/work-packages/WP-002/browser-validation.ci-correction.json](../../docs/work-packages/WP-002/browser-validation.ci-correction.json) · [docs/work-packages/WP-003/source-workspace-browser.ci-correction.json](../../docs/work-packages/WP-003/source-workspace-browser.ci-correction.json) · [docs/work-packages/WP-002/v0.22.0-4da3e97/project-continuity-live.json](../../docs/work-packages/WP-002/v0.22.0-4da3e97/project-continuity-live.json) · [docs/work-packages/WP-009/v0.22.0-4da3e97/acceptance.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/acceptance.json)。

### SCN-015

**完整源码分包校验与离线恢复** · 已执行本场景验证

关联需求：REQ-030、REQ-031、REQ-034。

- 主包和所有配套包均低于原25MiB限制；源码、治理文件、版权和原生运行时对应源码全部进入完整清单。
- 标准库恢复器在写目标前验证所有包和每个文件；缺包、篡改、重复路径、链接和路径逃逸拒绝恢复，目标已有内容不被静默覆盖。
- 实际发布的整组源码能够离线完整重组，重复恢复幂等，网页下载入口列明配套包和恢复说明。

本场景执行证据：[docs/work-packages/WP-009/v0.22.0-4da3e97/acceptance.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/acceptance.json) · [docs/work-packages/WP-009/v0.22.0-4da3e97/source-ci-audit.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/source-ci-audit.json) · [docs/work-packages/WP-009/v0.22.0-4da3e97/source-download-observation.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/source-download-observation.json) · [docs/work-packages/WP-009/v0.22.0-4da3e97/source-online-audit.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/source-online-audit.json) · [docs/work-packages/WP-009/v0.22.0-4da3e97/source-online-idempotence.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/source-online-idempotence.json) · [docs/work-packages/WP-002/v0.22.0-4da3e97/project-continuity-live.json](../../docs/work-packages/WP-002/v0.22.0-4da3e97/project-continuity-live.json) · [docs/work-packages/WP-009/v0.22.0-4da3e97/ci-execution-summary.json](../../docs/work-packages/WP-009/v0.22.0-4da3e97/ci-execution-summary.json) · [docs/work-packages/WP-009/source-distribution-local.json](../../docs/work-packages/WP-009/source-distribution-local.json) · [tests/test_source_archive.py](../../tests/test_source_archive.py)。

### SCN-016

**当前BIM梁柱到有来源的结构任务和阶段成果** · 已执行本场景验证

关联需求：REQ-008、REQ-010、REQ-013、REQ-014、REQ-029、REQ-032。

- 仅从当前模型提取已支持的实际梁柱轴线及几何，明确列出墙板基础和其他未纳入对象；不以合成模型替代用户项目。
- 未知材料、支座、荷载、组合与连接保持待补；补齐显式来源后通过既有依赖链实际求解并产生计算书与图纸；独立解析案例核对真实数值。
- 重复应用、篡改或源模型变化不得覆盖既有工作；修改实际尺寸后旧关联失效，完整工程状态仍未完成。

本场景执行证据：[tests/project-structural-workflow.test.mjs](../../tests/project-structural-workflow.test.mjs) · [tests/project-structural-ui.test.mjs](../../tests/project-structural-ui.test.mjs) · [docs/work-packages/WP-004/project-structure-delivery-validation.json](../../docs/work-packages/WP-004/project-structure-delivery-validation.json)。

### SCN-017

**当前项目同版交付目录及导出期间变更拒绝** · 已执行本场景验证

关联需求：REQ-010、REQ-027、REQ-028、REQ-029。

- 使用明确选定的当前项目、BIM文档及生产快照，核验完整内容SHA和修订，包内实际文件目录与计算/图纸/IFC相互对应。
- 导出前已过期或生成期间被其他标签修改的模型/生产快照拒绝作为当前交付；不静默重绑、不覆盖新输入。
- 无模型的独立计算及缺参/失败任务可生成如实标记的阶段成果；不能伪造完整设计、DWG转换或工程批准。

本场景执行证据：[tests/project-delivery-baseline.test.mjs](../../tests/project-delivery-baseline.test.mjs) · [docs/work-packages/WP-004/project-structure-delivery-validation.json](../../docs/work-packages/WP-004/project-structure-delivery-validation.json)。

### SCN-018

**显式板框架及墙板框架耦合任务与同源阶段成果** · 已执行本场景验证

关联需求：REQ-008、REQ-013、REQ-014、REQ-027、REQ-029、REQ-032。

- 复用已验证显式共享自由度内核，通过既有专业生产与Agent任务实际求解；材料、荷载、约束和连接有明确来源，不推定完整BIM分析模型。
- 计算输出完整保存节点、杆端内力、板结果、墙应力、界面残差、能量及符号约定；显式模型输入和上下游任务结果摘要保持一致，输入变化使受影响结果重新计算。
- 同一实际执行生成计算书、全部CSV及几何投影CAD，逐文件摘要可核对；缺项、非法连接、数值失败和未支持范围明确保留，实际浏览器可在现有专业工作台选择、计算及下载。

本场景执行证据：[docs/work-packages/WP-004/coupled-production-20261210/validation.json](../../docs/work-packages/WP-004/coupled-production-20261210/validation.json) · [docs/work-packages/WP-004/coupled-production-20261210/browser.json](../../docs/work-packages/WP-004/coupled-production-20261210/browser.json) · [tests/project-tasks/coupled-production.test.mjs](../../tests/project-tasks/coupled-production.test.mjs) · [scripts/validate-project-coupled-production.mjs](../../scripts/validate-project-coupled-production.mjs)。

## 当前页面的迁移归属

| 当前入口 | 目标区域 | 工作包 | 迁移动作 |
| --- | --- | --- | --- |
| [dist/index.html](../../dist/index.html) | 项目概览 | WP-002 | 统一项目入口与项目任务概览；完整工具目录移至资产视图按需打开。 |
| [dist/project-intake.html](../../dist/project-intake.html) | 资料与依据 | WP-003 | 作为当前项目的资料与依据视图；原件、档案与Agent任务共享项目身份。 |
| [dist/design-production.html](../../dist/design-production.html) | 任务与专业计算 | WP-004 | 保留专业生产内核，接入项目任务/参数/模型和统一成果索引。 |
| [dist/engineering.html](../../dist/engineering.html) | 任务与专业计算 | WP-003 | 作为专业计算兼容视图；任务、numericChecks和dossier完整接续后再收敛入口。 |
| [dist/construction.html](../../dist/construction.html) | 设计与模型 | WP-003 | 归入项目从图纸建模与出图工具；保留旧工作档案和共享建筑库关联。 |
| [dist/photo-reconstruction.html](../../dist/photo-reconstruction.html) | 资料与依据 | WP-003 | 照片作为项目资料，楼梯建模和图册作为关联任务及成果；保留专用拓扑范围。 |
| [dist/bim.html](../../dist/bim.html) | 设计与模型 | WP-002 | 保留对象编辑和专业视图；顶部采用同一项目上下文及稳定导航。 |
| [dist/building.html](../../dist/building.html) | 设计与模型 | WP-002 | 归入项目建筑创作视图，与BIM保持同一对象和修订。 |
| [dist/agent.html](../../dist/agent.html) | 任务与专业计算 | WP-004 | 通用Agent任务进入项目任务索引，场景成果及模块关联项目。 |
| [dist/mission.html](../../dist/mission.html) | 任务与专业计算 | WP-004 | 保留建筑候选执行器，明确方案派生关系及BIM回写。 |
| [dist/building-mission.html](../../dist/building-mission.html) | 任务与专业计算 | WP-004 | 兼容建筑委托入口，接续当前项目目标和资料。 |
| [dist/native-dwg.html](../../dist/native-dwg.html) | 成果与交付 | WP-006 | 作为交付批次中的转换任务，回读结果归档；保留独立转换的外部文件交换入口。 |
| [dist/atlas.html](../../dist/atlas.html) | 工具、案例与知识资产 | WP-017 | 类型与世界案例作为项目可引用资产，任务与专业适用范围明确。 |
| [dist/world.html](../../dist/world.html) | 工具、案例与知识资产 | WP-017 | 模型和渲染作为有来源案例资产，可在项目中引用。 |
| [dist/facade.html](../../dist/facade.html) | 设计与模型 | WP-017 | 保留专项立面设计和性能工具，在当前项目内绑定实际窗/立面及工况。 |
| [dist/legacy.html](../../dist/legacy.html) | 工具、案例与知识资产 | WP-017 | 历史研究入口明确标注版本和范围，保留可复查能力并归入资产。 |

## 开发约束

- **RULE-001**：每个开发变更绑定稳定工作包、工程需求和验收场景，先检查已有能力和并发工作。
- **RULE-002**：现有工具优先复用；新增专业能力必须说明项目输入、对象关系、输出和独立验证。
- **RULE-003**：跨页面保留项目、模型、资料和任务上下文；新顶层入口登记归属和迁移关系。
- **RULE-004**：旧格式迁移不得静默丢失档案、数值检查、参数来源、照片证据和历史成果。
- **RULE-005**：缺资料只阻断实际依赖任务，其他独立开发/计算/草案继续；暂定值标注来源。
- **RULE-006**：修改模型、输入或依据使受影响成果和复核过期；迟到结果不能覆盖新版本。
- **RULE-007**：目录可发现、源码已实现、本地验证、线上执行及工程接收分别记录。
- **RULE-008**：所有新增方法预定义适用范围、单位、独立参考和判据；失败和未支持项真实保留。
- **RULE-009**：专业成果绑定同一发布基线；图纸张数或交换文件可解析不能替代施工深度。
- **RULE-010**：既有公开访问、私有资料隔离、发布权限与自动审批拒绝约束继续有效。
- **RULE-011**：规划机器清单是映射状态来源，可读台账自动生成；历史版本文档不代替当前状态。
- **RULE-012**：规划门禁验证引用/文件/范围，不认证证据真实性、科学正确性、专业签审或部署。
