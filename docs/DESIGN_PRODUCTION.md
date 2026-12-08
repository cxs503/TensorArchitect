# 全专业设计生产工作区 · v0.18

入口为 `design-production.html`，首页、项目接收、工程计算与 BIM 页面均可进入。这个工作区把专业工具、统一参数、任务依赖、图纸生成、模型交付和校审记录连在同一版本下。资料不齐时可以先执行有依据的部分，未知条件保留待补；参数补齐后按相同任务链重新运行。

## 本轮实际实现

工具目录有 21 项专业工具：新增 13 项，复用原有三维杆系、能源及五项辅助计算。新增工具如下。

| 专业 | 工具 | 实际功能 |
|---|---|---|
| 总图 | `site.grading` | 共同三角网的正负高差分区积分、挖填方、坡度、等高线和道路坡度比较 |
| 建筑 | `architecture.schedules` | 当前模型的房间和门窗表、明示用途人数与净高条件 |
| 建筑 | `architecture.egress` | 有向通行图最短路径、出口分配、共享边累计人数和明示容量比较 |
| 结构 | `structure.model.from-bim` | 显式梁柱轴线、节点、材料、截面及荷载映射，输出实际分析模型 |
| 结构 | `structure.external.prepare` | 与项目、模型、软件版本及任务绑定的外部计算请求 |
| 结构 | `structure.external.import` | 实际响应内容与附件摘要、单位、映射、工况及整体平衡检查 |
| 结构 | `structure.rc.rectangular-flexure` | 单筋矩形纯受弯、单层候选排筋、净距、配筋及压区数值核对 |
| 暖通 | `hvac.room-load-series` | 已提供的房间分项时序负荷、新风显潜热、系统同时峰值及容量比较 |
| 给排水 | `plumbing.pressure-tree` | 明示同时流量、管网连续性、Darcy/Colebrook 阻力及服务压力 |
| 强电 | `electrical.distribution-tree` | 配电树 P/Q/S、电流、累计压降、载流量及明示保护参数比较 |
| 弱电 | `intelligent.network-capacity` | 网络端口、PoE、上行带宽、录像存储及 UPS 容量 |
| 消防 | `fire.cause-effect` | 联动触发、引用、延时、静态命令冲突与场景预期状态 |
| 精装修 | `interiors.finishes` | 房间地墙顶分层做法、洞口并集扣减、材料数量及竖向净距 |

方法和参数详见 [ARCHITECTURAL_DESIGN.md](ARCHITECTURAL_DESIGN.md)、[STRUCTURAL_DESIGN.md](STRUCTURAL_DESIGN.md)、[MEP_SYSTEM_DESIGN.md](MEP_SYSTEM_DESIGN.md)。既有计算继续使用 [STRUCTURAL_FRAME3D.md](STRUCTURAL_FRAME3D.md)、[OPERATIONAL_ENERGY.md](OPERATIONAL_ENERGY.md)。

这些功能不自动补出未提供的地形、地勘、荷载、材料性能、市政条件或设备参数。外部结构契约已经可以导出并检查实际返回内容，但没有连接或执行商业结构软件。暖通时序工具接收有来源的分项负荷，不能把它当作从几何和全年气象求解动态建筑热负荷的引擎。

## 网页操作

1. 导入原生建筑模型、原工程工作区或生产工作区 JSON。模型可以后补。替换模型保留任务原有版本关联，避免旧成果自动变为当前成果。
2. 从专业工具目录添加任务。默认创建待填写模板；点击“算例”或“载入全专业合成算例”才使用明确标记的公共测试数据。
3. 填写参数表单、完整输入与来源。复杂构件或多房间数组可在 JSON 中增删。表单和 JSON 使用同一份计算输入。
4. 在统一参数中登记待补项、暂定值或已确认记录，并在任务输入绑定中引用。暂定值可以计算；缺值只阻断使用它的任务。
5. 运行当前设计。查看计算表、系统关系、错误、待外部任务及各专业仍需完成的设计范围。
6. 导出工作区、可打印报告或 CAD/BIM 阶段成果包。任何编辑都会立即撤销旧报告和旧导出；异步任务晚到也不能覆盖新输入。

本机保存包括未完成的 JSON 草稿；恢复后不会恢复“已计算”状态，须重新执行。校审记录与结果摘要绑定，不构成实名签章。来源或参数确认状态改变，即使数值没变，也会让相关历史记录过期。

## 工作区与依赖

格式：`tensorarchitect-design-production`，版本 1。主要字段为 `project`、`sources`、`parameters`、`tasks`、`reviews` 与 `requiredDisciplines`。所有原始输入必须是有限、无循环的普通 JSON 数据；访问器、危险原型字段和稀疏数组被拒绝。

参数登记保留类型、单位、状态、来源和确认记录人。任务保存工具 ID、输入依据、模型指纹、对象/空间引用、前置任务以及绑定。

下面的绑定把真实雨水计算结果传给流量输入，两端实际单位均为 `m³/s`：

```json
{
  "targetPath": ["flowM3S"],
  "source": {
    "kind": "task",
    "id": "rainwater",
    "path": ["results", "results", "dischargeM3S"],
    "unit": "m³/s"
  },
  "targetUnit": "m³/s"
}
```

单有用户填写的单位标签不够。来源工具及结果路径必须出现在 `outputUnits` 映射中，目标工具及输入路径必须出现在 `inputPathUnits` 映射中。未知路径、输入回显、空值、单位不符或未实现的换算均阻断绑定。不得把 `kWh` 当作扬程 `m`，也不得把真实 `mm²` 写入电压字段。

模型绑定只向明确支持的 `project` 字段注入当前模型。结构建模任务的 `results.model` 以 `frame3d-model` 绑定到杆系求解任务的 `model` 字段，后者采用 `{model, options}` 包装。公开的真实联动示例位于 `examples/professional-design/linked-structural-production.json`，运行结果为：建模已准备、杆系已计算、外部请求待执行；文件中没有伪造的商业软件响应。

## 状态与版本

| 状态 | 含义 | 下游行为 |
|---|---|---|
| `calculated` | 声明范围内的本地计算已经运行 | 可使用有单位定义的结果 |
| `prepared` | 分析模型已构建 | 可传给明确支持该模型的求解器 |
| `awaiting-external` | 外部任务已准备但尚未执行 | 仅供结果导入任务引用请求契约，不释放一般计算依赖 |
| `imported` | 外部响应及附件接收检查完成 | 保留外部来源，不能当作独立证明其执行真实性 |
| `requires-correction` | 结果中存在实际错误或失败检查 | 阻断下游计算 |
| `blocked` | 缺输入、无效参数、未知路径或上游不可用 | 保留原因，其他独立任务继续 |
| `stale` | 模型与原关联版本不同 | 核对重绑后重新运行 |
| `disabled` | 未启用 | 不执行 |

工作区、解析后的输入、参数记录、上游成果和结果均通过 SHA-256 保持追溯。摘要能发现版本变化，不能证明数据来源或签署身份真实。当前批准、完整规范核验和施工就绪字段始终保留 false。

## 图纸和 BIM

任务结果中的实际表格和连接关系进入统一出图引擎，生成带图号、版次、来源摘要和页码的 A3 DXF/SVG。长表格跨页，宽表格分列并重复标识列，长节点说明另列完整名称表。系统图明确“不按比例”，给定米制几何选择实际比例后映射到毫米图纸空间。图纸索引保留完整名称和源行/对象引用。

生产图纸的 CAD 模型空间为 420 × 297 mm 纸面表达，图框为 A3；测量真实几何时须按声明比例换算。BIM 参考平立剖继续沿用既有几何导出接口的模型空间约定，两个范围分别位于不同目录。字体引用需要接收端安装相应字体，图形和文字回读不等于接收 CAD 软件实际打印验收。

若工作区关联 BIM，交付包含当前真实实体的 IFC4、原生项目 JSON、模型表和参考图。系统拓扑图不会自动成为具有确定空间坐标的实体设备；未建模构件仍需在 BIM 工作台布置。既有 IFC 联合、碰撞和 BCF 交换继续使用原工作台。

## CLI 与文件验收

```bash
node scripts/export-production-delivery.mjs \
  --workspace examples/design-production-workspace.json \
  --output /tmp/tensorarchitect-production-example \
  --created-at 2026-12-08T12:00:00Z

python3 scripts/validate-production-delivery.py \
  --directory /tmp/tensorarchitect-production-example \
  --report /tmp/tensorarchitect-production-validation.json
```

导出目录须全新，已有目录即使为空也不覆盖。退出码 0 表示本次任务没有阻断、过期、需修正或待外部状态；2 表示阶段文件已写出且存在上述状态；1 表示参数、路径或导出失败。任何退出码都不代表施工批准。

验收器限定已固定的公共合成工作区，逐项核对实际文件、ZIP CRC、清单摘要、DXF/SVG 配对、纸面范围、IFC 实体及独立数值，并从当前源码重建同一字节成果。它不对任意真实工程施加固定18任务，也不把软件算例验收当作项目设计审查。

资源边界：工作区 16 MiB，64 任务，3,000 参数，单任务最多400张生产图，总交付最多600张生产图、128 MiB ZIP。BCF 导入仍保持独立32 MiB上限；当前单个受控 IFC 与既有 BIM 基础交付仍遵守原模块范围，不能因为总 ZIP 上限提升而宣称其无限制。

## 原生 DWG 批量交付

本地脚本已经接入真实 LibreDWG 0.15 转换及回读，不改变原始 DXF：

```bash
python3 scripts/export-production-dwg.py \
  --delivery /tmp/tensorarchitect-production-example \
  --output /tmp/tensorarchitect-native-dwg \
  --bin-dir /path/to/explicitly-installed/libredwg-0.15/programs
```

脚本先检查实际 manifest 与图纸索引，只转换索引内的专业生产 DXF，拒绝符号链接、危险路径、内容摘要不符与已有目标目录。支持的实体范围延用既有 LINE、TEXT、CIRCLE 和 LWPOLYLINE。每张均实际编码为 R2018、解码回读并比较几何与文字；失败项保留诊断，不能被汇总成通过。

输出包含58图合成验证中的真实DWG、逐张接收记录、总体清单与ZIP；批次实际结果见 `docs/production-native-dwg-validation.json`。这是受支持实体的原生字节及语义回读，没有宣称已在 AutoCAD/其他接收端逐张打印，或已经完成工程校审。浏览器本身不运行本地CAD可执行文件，须使用该CLI或由后续执行服务连接同一脚本。

## 完整施工设计的后续接入

平台已经增加专业计算、输入补录、依赖传递、表图、模型打包和版本记录的可执行路径。完整目标还包括板壳/抗震/地基与构件全项设计、动态全年负荷引擎、消防及保护配合专项、完整施工节点、原生软件接收和专业签审。它们在每个专业的 `remainingScope` 中保留，不会归咎为“只缺资料”，也不会由输入一个通过标签变成已实现。

当前公开案例全部为合成测试。用户实际方案、DWG、SKP及项目资料没有复制到公共仓库。
