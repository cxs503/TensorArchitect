# TensorArchitect 0.22.0

## 工程平台总体规划与开发顺序

当前产品规划以真实工程项目贯穿资料接收、方案、专业设计、协调、校审、交付和变更。已有建筑/BIM、Agent、专业生产、照片与CAD能力逐项纳入同一项目体系，按明确工作包实施迁移和补齐。软件版本与各专业实际完成范围仍按下方发布证据记录。

[总体规划](docs/PLATFORM_MASTER_PLAN.md) · [需求、现有能力与开发工作包](docs/planning/IMPLEMENTATION_MAP.md) · [机器清单](docs/planning/platform-plan.json) · [开发规则](AGENTS.md) · [当前执行状态](docs/DEVELOPMENT_STATE.md)

开发顺序：先统一项目身份和旧工作区数据，再打通任务、模型回写与同版交付，随后深化完整专业能力和真实项目接收。每个 PR 关联需求、工作包、验收场景、证据及集成影响，并由规划门禁检查。规划完成不等于后续功能已实现；未执行的集成验收保持待实施状态。

## v0.22 同一个工程项目中的连续工作

首页增加本机项目列表和项目总览，16 个既有入口共用项目导航。资料、模型、专业任务、检查与校审、成果交付沿用同一个明确的项目身份；同名项目保持独立，未关联模型的项目显示关联入口，不自动借用最后打开的模型或样例。

BIM、建筑、草图、工程计算、生产、资料与照片工作区已接入本机项目。工程工作迁移先预览，保留原始 JSON、资料档案、数值检查、未应用草稿和未映射字段；确认后重新计算，重复导入幂等，撤销保留来源历史。保存与切页使用版本冲突检查，失败保留当前输入。

完整源码采用主 ZIP 与 vendor 配套 ZIP，附逐包、逐文件摘要和离线恢复器，保留原许可证及原生 DWG 对应源码，维持每包 25 MiB 门槛。本轮是 WP-002 / WP-003 / WP-009 的明确本机接续与分发范围；云端统一项目、完整任务模型回写和全专业工程验收继续按总体规划推进。

[本版范围与使用](docs/RELEASE_0_22_0.md) · [工作包验证记录](docs/work-packages/WP-002/validation.json) · [项目首页](https://tensorarchitect.cxs503.workers.dev/) · [线上版本](https://tensorarchitect.cxs503.workers.dev/build-info.json)

## v0.21.1 首页移动布局修复

v0.21 上线后真实浏览器发现首页导航在 390px 视口撑宽到 833px。本补丁让导航在可用宽度内真实换行，保留所有入口，并整理首页操作按钮的换行与间距。线上复验增加 320/390/768/1440 四种宽度及实际 CSS 字节核对，不以隐藏横向内容通过检查。

[本补丁范围与验证](docs/RELEASE_0_21_1.md) · [v0.21 实际上线回执](docs/deployment-v021-20261209.json) · [保留的首页失败记录](docs/agent-runtime-v021-failed-validation.json)

## v0.21 结构膜分析与任务执行诊断

新增独立三角网格与原生无洞直墙的二维面内膜分析，连接当前 BIM 几何、明示材料/支承/载荷、真实位移应力、计算书和 CAD/IFC 交付。非仿射制造解、独立 SciPy 求解和实际 CAD/IFC 读回进入当前提交的 CI；完整剪力墙、板弯曲、壳、基础及构件节点设计仍待实现。专业目录为 31 项工具，页面动态合成流程为 28 任务，原有 26 任务固定样例继续回归。

首页新增“检查任务执行”和现有专业工具入口。运行诊断只使用固定输入，核验实际隔离、依赖、空环境和禁网，不创建任务或写入项目历史。当前 Cloudflare 账户添加动态加载器时返回 10195，要求 Workers Paid plan；未升级套餐，也未把本地验证写成线上已连接。

[本版范围与复现](docs/RELEASE_0_21_0.md) · [膜分析](docs/STRUCTURAL_PLANE_STRESS_CST.md) · [运行环境](docs/AGENT_MODULE_RUNTIME.md) · [实际线上版本](https://tensorarchitect.cxs503.workers.dev/build-info.json)

## v0.20 专业计算、实体钢筋与完整交付

设计生产工作台现有 29 项专业工具，公共合成流程实际运行 26 项任务，生成 103 张专业表图。新增三维框架模态/反应谱/特征值屈曲、多水源环网与泵/压力出流、复阻抗三相短路和显式保护曲线、耦合动态显热及逐时能碳核算。经有限截面计算的直筋可生成实际可编辑 BIM、IfcReinforcingBar 和带尺寸圆截面的 CAD 图。

任务间单位换算须显式选用已实现的转换，失败结果保留数值诊断并阻断下游。完整逐时结果保存为 JSON、CSV 和计算书；8,760 小时表不会重复生成数千张 CAD。专业 CAD 按转换器容量自动分包，103 张图分成 100 + 3 张；每批都保留原图、来源摘要和实际转换后的回读记录。完整专业范围仍逐项列出待实现内容，合成算例不授予工程批准。

[本轮实现与验证](docs/RELEASE_0_20_0.md) · [结构动力与稳定](docs/structural-advanced-analysis.md) · [动态热工及能碳](docs/BUILDING_THERMAL_V020.md) · [持续开发状态](docs/DEVELOPMENT_STATE.md)。线上是否已激活本版，以 [build-info.json](https://tensorarchitect.cxs503.workers.dev/build-info.json) 和独立部署回执为准。

## v0.18 全专业设计生产

新增 `design-production.html`，以统一参数、任务依赖和版本记录连接总图、建筑、结构、暖通、给排水、消防、强电、弱电、精装修及节能计算。13个新增专业工具与既有8项计算统一发现与执行，产出A3专业明细/系统图、计算书、当前真实IFC及待补清单。支持先用注明来源的暂定值推进，补录后重算；错误、缺项、模型过期与待外部计算分别保留。

使用、范围与示例见 [全专业生产说明](docs/DESIGN_PRODUCTION.md)，文件验收见 [独立记录](docs/production-delivery-validation.json)。公开案例为软件合成验证，完整专业施工设计、外部专项求解及签审按实际能力状态列出。


**供 agent 发现、复用、组合和扩展工具，并沉淀可验证成果的 Tensor 工具平台。** Agent 从目标检索已有能力，遇到缺口时开发参数化模块，经隔离执行与独立检查后保存模块、版本及适用范围；新输入复用已有能力并重新检查实际成果。当前通路面向建筑、景观与空间场景，任务入口位于 `agent.html`，既有建筑布局、BIM、案例和专业计算保留为专项工具。平台同时提供机器可读的工具目录、CLI/API、场景查看以及同源 JSON/SVG/OBJ/Blender 脚本交付。协议、复用边界和可复现示例见 [Agent 工具平台](docs/AGENT_TOOL_PLATFORM.md)。

[![Verify TensorArchitect](https://github.com/cxs503/TensorArchitect/actions/workflows/verify.yml/badge.svg)](https://github.com/cxs503/TensorArchitect/actions/workflows/verify.yml)

源码与开发入口：[cxs503/TensorArchitect](https://github.com/cxs503/TensorArchitect)。Cloudflare 主入口：[项目接收与深化](https://tensorarchitect.cxs503.workers.dev/project-intake.html) · [草图深化与出图](https://tensorarchitect.cxs503.workers.dev/construction.html) · [BIM 工作台](https://tensorarchitect.cxs503.workers.dev/bim.html)。当前 Cloudflare 入口沿用公开访客会话，各访客的云端数据隔离；本机工作档案保存在浏览器。既有 [Sites 工作台](https://tensorarchitect.chuxuesen.chatgpt.site/)继续保留，需具有访问权限的 ChatGPT 账号。实际线上版本以页面和 `build-info.json` 为准；发布与真实模型执行证据单独记录，不由源码版本推断。

## 0.17：三维结构、分时能碳与全专业交付工作区

新增 `engineering.html`，从明确的模型和计算输入运行工程任务，并导出可重算的输入、计算书、分专业毫米 DXF/SVG、IFC、覆盖清单及逐文件 SHA-256。工作台从空白开始，提供显式合成算例、JSON 导入编辑、本机保存恢复、版本失效与整包下载；未曾计算的设计内容保持待完成。

- **真实三维结构静力计算**：六自由度空间杆系、节点/均布/自重载荷、显式工况组合、位移/反力/截面力、平衡及能量检查、可打印计算书。新增与刚度法独立的静力平衡及虚功积分测试，覆盖异质空间折线杆、扭矩与支座沉降。板壳、抗震、配筋和基础仍待专项实现。
- **分时用能与运营碳**：明确冷热需求、设备性能、辅助电负荷、时段与排放因子，逐时段核算购电/购热及光伏自用、外送和限发；同等服务边界才计算改善率。局部时间输入不会变成全年节能结论。
- **模型与结果关联**：旧模型指纹在恢复时保留，模型或输入变化会撤销旧结果；未知对象、错误单位、缺少计算或不完整年度数据不能通过数值比较。独立算例不计为实际楼栋专业完成。
- **全专业交付范围**：总图、建筑、结构、暖通、给排水、消防、强电、弱电、精装修和节能低碳共 33 个成果族分别记录。专业参考图使用实际对象与跨层相交，不将综合平面换标签复制为各专业成果。新增九个可复用 Agent 工具和受控 CLI 导出器。
- **CAD 接收可靠性**：扫描嵌套块中存活实体的数值属性，发现非有限 `ATTRIB` / `ATTDEF`、不可用包围盒或回读差异时拒绝发布，原图保持不变。

使用、真实实现范围、验证方法及后续工程验收见 [工程计算与交付](docs/ENGINEERING_DELIVERY.md)。网页源码已提供；线上版本仍以实际部署及 `build-info.json` 为准。完整全专业施工图、地域规范校核和专业签审尚未完成。

## 0.16：可调尺寸、可重复出图的建筑施工图初稿

[楼梯工作台](https://tensorarchitect.cxs503.workers.dev/photo-reconstruction.html)可以用当前暂定尺寸直接出图，并在复测后改参、保存新版、重新导出。新增六张A3横版图纸：图纸目录与参数说明、楼梯投影平面、立面、剖面、踏步节点示意、栏杆尺寸详图。图号、项目编号、日期、版次、尺寸来源及每页实际比例随同一参数快照生成。指定比例放不下时明确报错，不偷偷缩小后保留错误比例。

网页保留最近20份出图快照，可查看参数变化、恢复旧版、下载当前版DXF和打印整套PDF。原项目JSON继续可用；图册档案另外包含设置与版本历史。新建案例或恢复普通项目时不会把其他案例的版本带入。全部尺寸保留暂定/照片估读/用户实测的来源，未知配筋与锚固做法保持待深化。

离线复现：`scripts/export-photo-drawing-set.mjs` 从同一项目输出图册SVG、真实毫米DXF与三维交换模型；`scripts/render-photo-drawing-pdf.py`保持A3物理尺寸生成PDF。使用说明见[可重复出图](docs/PHOTO_DRAWING_DRAFTS.md)。这些出图功能不依赖视觉模型调用，照片自动重建的能力与运行结果单独验收。

## 0.15：既有楼梯照片、可编辑模型与同源二维图纸

新增 [照片重建工作台](https://tensorarchitect.cxs503.workers.dev/photo-reconstruction.html)。首个专项案例是双跑折返楼梯：照片保存在本机，逐项记录来源和摘要；可编辑参数驱动三维梯段、面层、平台、中央墙、栏杆和独立扶手，同时更新平面、立面、剖面和栏杆图。每个尺寸保留“推定 / 照片候选 / 实测”状态；上传照片本身不会把示例参数变成识别或测绘结果。

- **照片证据与真实识别**：用户主动提交后，由现有视觉模型接口返回观察、照片关系、可直接读出的尺寸候选及缺测项；不能从无尺度照片补造绝对尺寸，也不自动覆盖模型参数。配置、夹具验证和真实云端执行分别记录。
- **同源编辑和导出**：浏览器可旋转三维、隐藏中央墙、编辑参数、保存恢复项目，导出毫米 DXF、SVG、OBJ 和 COLLADA DAE，并打印图册。参数或证据改变会使旧复核失效；所有版本都保持 `constructionReady: false`。
- **原生 Rhino 离线交付**：附带 Node/Python 导出器，以相同构件定义生成有效闭合的 Rhino Extrusion/BRep、3DM、A3 PDF；可通过真实 Blender 执行生成预览、GLB 和可编辑场景。导出器实际回读 3DM、DXF、DAE 并记录文件摘要。Rhino/SketchUp 桌面接收仍须单独检查。
- **首个案例范围**：当前照片足以支持可审查的形体假设；总高、级数、净宽及构造尺寸尚未实测。尺子局部照片与主体楼梯的对应关系保持未确认，结构配筋、锚固节点和专业审签不由照片推定。

使用及复现：[照片重建与楼梯图纸](docs/PHOTO_RECONSTRUCTION.md)。第二个案例在取得任务和资料后独立建立，不复制本例作为识别结果。新增八个内置 Agent 工具及两个真实执行器适配入口。

## 0.14：完整资料恢复、深化审阅与可执行性准入

项目接收工作区现在可直接恢复完整 ZIP：先核对原件、清单、模型来源与计算记录，再展示资料包和本机同一项目的版本差异。预览及取消不写入项目；替换已有项目须明确选择，保存时仍核对本机存储修订，其他页面刚保存的修改不会被旧预览覆盖。原始项目身份、来源版本、历史计算与复核记录继续保留。

新增离线可打印的深化审阅 HTML，把项目资料、需求与条件、10 个专业的任务和缺项、规范与案例、计算输入输出和历史状态、CAD 接收约定集中展示。报告中的已保存结果不因排版而变成独立验证或施工批准。Agent 可直接调用 `project.review.report` 和 `project.review.export.html`，无需模型或动态代码执行器。

公共 Agent 的新任务、模块提交、复用与继续操作先读取可信后台的对应运行能力。明确不可执行或无法确认时，在新的公共额度事务之前拒绝；内置工具保持独立可用。既有已准入请求的幂等重放沿用原记录，派发后结果不明的操作不自动退款或重复执行。详见 [公共任务准入](docs/PUBLIC_AGENT_ADMISSION.md)。

使用与恢复边界：[完整资料恢复与深化审阅](docs/PROJECT_INTAKE_TRANSFER.md)。本次增加的是资料交接与审阅闭环，原生 SketchUp/DWG、动态运行器和真实项目专业验收仍分别以实际运行证据为准。

## 0.13：接收建筑师方案与真实工程条件

新增 `project-intake.html` 工作区，可在真实项目材料到达前建立档案、整理待补条件与交付约定。文件原件、SHA-256、来源、任务书需求、专业范围、对标依据、计算和复核记录绑定同一来源修订。

- **模型与任务书接收**：TXT/Markdown/DOCX 正文和 PDF 文字层可在本机提取，扫描 PDF 明确保留待补。原始 SKP 保存为来源文件；SketchUp Desktop 导出器输出实际实例变换、三角网格、材质与源文件信息，工作区可核对参考几何并导出同源 OBJ。它不把任意网格自动宣称为语义 BIM。
- **可编辑的工程输入**：10 个专业、36 项设计条件、38 项有依赖的准备与交付任务；逐条确认需求范围与验收口径。规范版本、适用区域、已建案例证据和设计决策均可修改，未提供的内容保持待补。
- **实际辅助计算**：稳态房间显热、新风量、电负荷与近似支路压降、合理公式雨水峰值流量、水泵输入功率。工具要求明确数值及来源，保留全部输入、公式范围和结果，样例有独立标记。
- **版本与备份**：IndexedDB 保存原件；同一项目并发写入冲突会拒绝覆盖。输入或当前模型来源改变后，旧计算与复核保留为历史。完整 ZIP 包含原件、任务计划、记录、CAD 条件及逐文件摘要；档案 JSON 只包含元数据，恢复时须附加原件。
- **CAD 接收准备**：登记软件、DWG 版本、单位、图层、字体、图框和打印标准；检查实际 DXF 内容，拒绝改名伪装的 DWG。附带 Python 工具支持真实 ODA 转换及回读比对，未配置执行器时返回明确不可执行状态。
- **Agent 工具入口**：上述确定性工具可以通过已有 CLI/API 直接调用，工具目录提供输入样例、单位、验证范围。既有场景 Agent 能发现这些工具，但其自动状态机仍面向场景模块；目录可发现不代表已经完成自主全专业编排。

使用说明：[项目资料与专业计划](docs/PROJECT_DOSSIER.md) · [SketchUp 交换](docs/SKETCHUP_EXCHANGE.md) · [PDF 任务书](docs/PROJECT_PDF.md) · [有界专业计算](docs/DESIGN_CALCULATIONS.md) · [CAD 接收及执行器](docs/CAD_DELIVERY.md)。工具包由发布脚本生成，入口为 `/downloads/TensorArchitect-project-tools.zip`。截图中的浏览器 `crypto.randomUUID` 兼容问题已集中处理，仍使用系统密码学随机数。

真实 SketchUp 宿主导出、原生 DWG 转换和项目专业验收必须分别取得实际执行证据；当前软件测试与合成算例不替代这些步骤。全专业施工图深化仍需真实项目输入、适用的专业求解器及设计复核。

## 0.12：从实际草图到同源工程交付

`construction.html` 接通草图来源、几何确认、可编辑 BIM、专业缺项、造价清单和图纸交付，复用现有建模、出图及计算工具。Agent 工具目录同时新增 DXF 草图导入、确认后建模与工程审查入口。

- **接收已有设计**：PNG/JPEG、在本机选页转图的 PDF、受支持的 ASCII DXF，以及原生项目 JSON。DWG 需要先另存为 DXF。图片视觉模型必须显式配置，文字模型可用不代表图像识别已连接。
- **保留草图形状**：原图叠加可编辑墙线；明确选墙、内外墙类别、比例、层高、墙厚、板厚与洞口高度后转为原生模型。支持斜墙与已给出的凹形轮廓；没有边界时不补造矩形楼板。当前平面导入建立一层，可继续在 BIM 工作台深化多层和构件。
- **跨专业条件与费用**：独立保存地区、结构、机电、消防等条件、规范来源及人工待决。工程量和有来源、有日期的单价形成分专业预算；未知价格及未完整覆盖的总价保留未知，成本达标与工程合规分别记录。
- **同源成果**：当前模型对应的 SVG、毫米 DXF、可打印 HTML 图册、IFC、原生项目、实际计算输入/结果、工程量、费用和待处理事项统一打包。文件逐一绑定 SHA-256 和项目版本。支持工作档案下载、IndexedDB 自动保存和恢复。
- **改动需要重新核对**：草图改动后旧模型不能直接作为本次成果导出；从 BIM 返回后旧人工数量和费用范围保留原版本，不自动重新批准。

本版交付阶段是 `coordination-draft`。任意草图的完整结构布置与构件设计、配筋、全部机电设计、完整地域规范校核和专业签审尚未完成；现有二维框架和稳态管网求解不等同于全专业施工图设计。图片识别返回候选，仍须叠加检查并确认尺度。使用合同和限制见 [草图接入](docs/SKETCH_INTAKE.md) 与 [工程深化及费用](docs/CONSTRUCTION_WORKFLOW.md)。验证样例见 [examples/sketch-intake](examples/sketch-intake)。

[建筑设计全栈任务与工程验收](docs/BUILDING_DESIGN_STACK.md) 定义 12 个任务域、48 个完整工程目标及各自的输入、输出和验收条件。**v0.10 已新增自由平面建模、独立验证的二维框架与稳态管网计算、真实跨层路线、IDS 子集、4D/清单/资产、外部 IFC/Blender、受限 AI 事务和团队 CDE。** 详细的已实现范围、独立证据与专业边界以 [BIM v1 功能与验收](docs/BIM_V1_ACCEPTANCE.md) 为准；既有运行时任务目录保留完整工程目标，未在本轮逐项改写。完整地域规范、商业 BIM 软件接收、专业签审和真实项目工程验收仍未完成。

随软件发布的三层 BIM 综合示例、两层办公建筑和原立面案例均为**合成验证样例**。它们用于检查软件行为、几何、计算和文件交换，不对应真实测绘、实测气象或客户工程验收。

## 建筑谱系与类型化平台

平台以 **20 个功能族、142 个细分类型、10 条独立分类轴** 组织建筑任务。混合用途可组合，每个用途保留自己的容量与功能输入；比例仅表达设计意向，不代表已经完成按份额分区。类型目录是平台自有的可扩展分类，并非声称完整复刻任一国家规范或 Uniclass 编码。

- **建筑谱系**：居住、办公、商业、酒店、餐饮、教育、医疗、照护、文化、体育、科研、工业、物流、交通、公共服务、宗教纪念、农业、市政能源、数字基础设施、临时应急等功能族。
- **按需求启动**：不同类型使用不同输入、空间清单和专业任务；142 个类型可以启动可编辑的正交空间草案。专业工艺与规范检查保持明确的待核验状态。
- **世界案例**：24 座建筑、六大洲、14 个功能族；关键事实绑定原始来源和核对日期，设计启发与假设参数分开保存。
- **设计研究**：12 种原创构成策略，可调尺寸、层数、空隙、间距、转角与颜色；实际网格支持 JSON 保存恢复、OBJ 和 SVG 导出。
- **继续建筑设计**：先审阅待导入项目，保存当前内容后创建独立建筑文档；原项目和原始备份保留在项目库。正交庭院与组团可选择保留各体块的平面、空洞、间隙和高度，作为独立楼栋继续设计；其余构成保留明确的矩形简化入口。独立楼栋间的连接与专业分隔仍需设计。
- **类型感知 agent 与交付**：类型输入与待核验任务进入模型上下文；候选不能修改该任务书。带类型的协调包包含 `type-brief.txt` 和 `type-requirements.json`。

入口为 `index.html` / `atlas.html`，建筑规划工作台位于 `building.html`，BIM 建模、专业与协同入口为 `bim.html`，立面专项仍位于 `facade.html`。建筑与 BIM 工作台使用同一个本机 IndexedDB 多项目库，保留个人云端快照，并新增有角色权限、不可变版本、条件更新和后台任务的 [团队 CDE](docs/BIM_CDE.md)。构成研究和立面专项仍使用各自的文件与存储流程。CDE 的版本协同不表示多人同时编辑同一个模型；生产身份和实际读写仍按部署证据单独验收。

详细设计：[平台全栈开发矩阵](docs/ARCHITECTURE_PLATFORM.md) · [建筑谱系与边界](docs/BUILDING_TYPOLOGY.md) · [世界案例与来源](docs/ARCHITECTURE_CASES.md)。

**能力边界：** “类型覆盖”表示输入、任务与可编辑概念草案已经覆盖，并不表示医院洁污流线、机场运行、工厂工艺、完整结构机电设计、完整消防或施工图签审均已完成。构成练习继续使用原创教学参数；Blender 研究复原则逐项列出公开参数、估计几何及未建部分，不代表完整测绘或竣工 BIM。

## 0.10：建筑创作、专业计算与实施协同

- **建筑创作与构造层**：斜向宿主墙、门窗、关联多边形空间、楼板/屋面、轴网及楼层编辑；构造材料层驱动厚度与数量；真实梯段、踏步、平台和宿主板洞共享同一几何。见 [建筑创作](docs/BIM_AUTHORING_V1.md)。
- **结构与管网计算**：实际二维线弹性框架求解，以及恒密度稳态管网的联立流量/压力计算；显式支座、荷载、材料/截面和压力边界，报告位移、反力、内力、质量/能量残差。独立对标包含 36 个闭式梁、20 个 PyNite 框架和 16 个 EPANET 网络；来源几何变化会使结果过期。见 [工程模块](docs/BIM_ENGINEERING.md)。
- **项目要求与跨层路线**：支持的 IDS 1.0 信息规则导入/导出；真实门、逐级楼梯和楼面平台的路径、净宽与净高检查。用户明确填写阈值、来源、区域和日期；综合示例保留 3 个距离超限项，未获得疏散批准。
- **4D、费用与运维**：FS 依赖及等待、CPM 和并行关键路径；实际 3D 构件按计划/录入进度着色；分币种清单、未知金额、资产与维修记录。受支持实体可按用户确认的规则进行交叠扣减，详见 [计量规则](docs/BIM_MEASUREMENT.md)。
- **外部 IFC 与 Blender**：多来源 IFC 的实际网格、单位、放置、GUID 和属性；实际 Blender 场景生成、渲染和受支持变换回传。外部网格保留参考模型语义，转换只覆盖已支持的对象。见 [互操作范围](docs/BIM_INTEROP_V1.md)。
- **受限 AI 设计事务**：模型提出有类型的操作，实际建模/工程内核生成预览与证据，采用时重放并检查基础版本。锁定、任务书、信息/空间规则和既有分析控制受保护；不能通过删除构件、拆除、清空分析或改荷载让检查通过。
- **团队与大模型交互**：CDE 工作空间、成员角色、不可变版本、修订冲突、问题讨论、审计和后台计算任务；私有 D1 小模型存储与可选 R2。WebGL 支持实际深度、拾取与缓存，并保留 CPU 回退，性能结论仅适用于记录的测量环境。见 [CDE](docs/BIM_CDE.md)、[D1 存储](docs/BIM_CDE_D1_STORAGE.md)、[GPU 验证](docs/BIM_GPU_RENDERER.md)。
- **综合交付与验收**：三层庭院示例包含 106 个模型对象、2 处真实跨层楼梯连接，统一导出 IFC、图纸、数量、IDS 和工程结果。见 [综合示例](docs/BIM_INTEGRATED_ACCEPTANCE.md)、[功能验收登记](docs/BIM_V1_ACCEPTANCE.md)、[发布与 CI](docs/BIM_RELEASE_AND_CI.md)。

可编辑综合项目为 `downloads/TensorArchitect-v0.10.0-bim-integrated-project.tensorarchitect-building.json`，交付包为 `downloads/TensorArchitect-v0.10.0-bim-integrated-delivery.zip`。专业计算和可用文件交换均有明确范围；整栋建筑结构设计、完整机电设计、商业接收软件往返和工程签审继续作为独立目标，所有相关报告保留 `engineeringApproved:false`。

## 保留的 0.9：BIM 建模、信息、算量与协调

- **统一可编辑模型**：旧 schemaVersion 1 项目显式升级到 v2，原有快照保持兼容；柱、梁、基础、管线、风管、桥架、设备、栏杆、家具、自定义楼板/屋面加入同一项目，支持旋转、倾斜扫掠和凹轮廓/孔洞。
- **类型、材料与属性**：类型继承与实例覆盖、有类型的属性集、分类、机电系统、锁定及原子引用校验；改变材料或类型也不能绕过构件锁定。
- **工程量与估价**：显式孔洞/空腔扣减、解析圆形截面、构件独立数量、材料质量/体积单价/材料碳因子；未知系数保留未知。示例材料数值均为演示假设，非报价或实测。
- **模型协调**：凸分解 SAT 硬碰，清楚标识的净距候选、检查预算和截断状态；碰撞关联问题、责任人、优先级、评论、正交视点、版本差异和状态闭环。
- **完整文件交换**：真实 IFC4 构件、类型、材料、分类、Psets 和 QTO；原生 IFC 受控验证回读；BCF 2.1 问题包导入导出；完整模型 OBJ、CSV、SVG、毫米 DXF 与含 SHA-256 清单的交付 ZIP。
- **独立验收**：IfcOpenShell schema/OCC、官方 BCF2.1 XSD、ezdxf 与自动化浏览器流程；当前执行结果和历史记录分别记录，不推断工程签审或通用第三方 IFC 接收。

v0.9 基础使用说明见 [BIM 工作台](docs/BIM_WORKBENCH.md)，模型/API 约定见 [BIM 数据契约](docs/BIM_DATA_CONTRACT.md)；其中旧版待开发清单由本版 [功能验收登记](docs/BIM_V1_ACCEPTANCE.md) 补充。保留的基础示例下载为 `downloads/TensorArchitect-v0.10.0-bim-example.tensorarchitect-building.json` 和 `downloads/TensorArchitect-v0.10.0-bim-delivery.zip`。

## 保留的 0.8：项目可靠性、联动编辑与 CAD 图册

- **项目库与恢复**：独立文档 ID、不可变自动修订、原始备份、旧单槽幂等迁移；保存事务检查预期修订，跨标签冲突保留输入并提供另存副本。未应用名称、对象属性、任务书、控制值及设计输入可以保存为恢复草稿；损坏记录保留原文和可读历史。项目 JSON 与本机快照使用一致的 32 MiB UTF-8 限制。
- **个人云端快照**：服务按 Sites 注入的用户 ID 隔离 D1 文档和历史；使用独立云修订及条件更新，冲突返回 409，未配置或数据库异常返回 503。每个云快照限制 1,900,000 字节，超限仍可继续本机保存与文件恢复。云端为主动提交；本地 SQLite 与模拟身份测试不代表生产账户已完成读写验收。
- **隔墙联动编辑**：对支持的正交内墙先预览法向位移、邻接净空间面积、接墙端点及门窗位置，再原子应用并一次撤销。锁定对象、歧义拓扑、洞口越界、房间归属改变和新增几何失败会阻止操作；原任务书面积偏差保持可见。
- **同源 CAD 与图册**：从当前模型生成总图、逐层平面、每栋四立面与双剖面，输出 1:1 毫米 DXF、A3 定比例 SVG、图纸索引和自包含打印图册。默认两层一栋样例为 9 图、9 个 DXF、9 个 SVG，完整协调 ZIP 为 29 个文件。图纸记录实际比例、源版本、门窗实例编号与对象 ID；默认平面切高为 1.2 m。
- **独立验收**：项目库/保存队列/云服务覆盖事务、失败回滚、冲突、损坏恢复与身份隔离；图纸读取器独立核验 DXF 单位与实体、SVG 物理比例、实际墙洞/板洞、尺寸、图纸目录及文件哈希。浏览器、生产登录身份与目标 CAD/BIM 接收分别记录，不由单元测试替代。

详细范围：[项目保存与恢复](docs/BUILDING_PROJECT_RELIABILITY.md) · [隔墙联动编辑](docs/BUILDING_LINKED_EDITING.md) · [毫米 CAD 与 A3 图册](docs/BUILDING_DRAWINGS.md)。这些模块提升建筑协调草案的可编辑性和恢复能力，交付状态仍为 `coordination-draft`，`engineeringApproved: false`。

## 保留的 0.7 能力：24 个世界建筑实体模型

[在线模型库](https://tensorarchitect.chuxuesen.chatgpt.site/world.html)为全部 24 个案例提供独立的可编辑 Blender 场景、两个实际 Cycles 渲染视角和同源三角网格。案例库使用实际渲染缩略图，逐例进入模型页后可旋转、缩放、按高度切层并下载 `.blend` 继续编辑。

- **逐栋建模**：曲面壳、庭院、架空柱、退台、连桥、楼板、幕墙及选取的代表性空间由专用脚本建立；不是把同一种体块换名交付。
- **同源交付**：每例保存 `.blend`、网页网格、两张 PNG、两张 JPG、渲染清单和独立重新打开场景后的核验记录，共八个文件。
- **成品验收**：正式图为 1280 × 896、Cycles CPU、自适应采样上限 64。模型及网页网格的实际几何一致性、当前源快照、文件哈希和双视角均核对；48 张正式图逐张审阅并绑定实际图片哈希。
- **浏览兼容**：支持 WebGL 的浏览器使用图形加速；缺少 WebGL 时使用同源网格的兼容三维投影。两条路径均可旋转、缩放和按高度切层，兼容路径明确标注细面显示和透明遮挡近似。
- **研究范围**：公开尺寸、估计比例、已建特征和遗漏逐例显示。未公开的全部室内、隐蔽构造、设备及施工细部不视为完成；模型并非完整竣工 BIM，也不发放工程批准。

模型和文件位于 [examples/world-buildings](examples/world-buildings)，实现与复现步骤见 [世界建筑模型交付说明](docs/WORLD_BUILDING_MODELS.md)。实际验证与网页操作分别记录于 [场景复验汇总](docs/world-model-validation.json)、[正式图审阅](docs/world-visual-review.json)和 [浏览器工作流](docs/world-browser-qa.json)。此版本继续保留原有类型任务书、空间方案、IFC 协调交付和原创构成练习。

## 0.6 的工程基础优化

- **目标面积收敛**：房间按任务书原始目标生成；权重仅改变形状偏好，多余面积单列为共享前厅或备用房。数量、用途、最低值与逐房目标 ±1% 共同参与采用门禁，无法容纳时不缩减需求、不改阈值。
- **真实竖向几何**：直跑/折返楼梯、逐踏步表面、平台与楼板洞使用同一派生几何；跨层门连接图只接受实际生成成功的楼梯。尺寸不足、门位不符或净空失败明确报告。
- **形体衔接**：正交庭院与组团提供保形分栋转换，保留每栋位置、尺寸、高度及中间空隙。适用范围、独立楼栋语义与未设计的连接均写入项目来源。
- **默认项目约束修复**：新建类型样例的假设场地根据既有退界、覆盖率及容积率上限推导，原阈值不变；不修改导入项目或既有用户场地。
- **完整发布门禁**：每次构建逐项检查全部 142 个类型与 24 个案例。案例的已有项目约束失败采用精确的案例/规则期望清单，几何错误与面积不符不豁免；证据绑定当前源码及版本。
- **执行链路一致**：前端核对模型执行器版本，真实调用记录核对站点源码与网关来源，服务返回实际质量测量；明显超出楼层总面积的需求在调用模型前被拒绝。

这些改动提升方案建模、设计比较与协调交换的可靠性。真实项目、专业接收、当地规范及施工图审签仍需完成，交付状态保持 `coordination-draft`。

## 持续保留的建筑工作台能力

| 工作环节 | 当前可执行内容 |
| --- | --- |
| 任务书与需求 | 项目用途、设计意图、输入来源；房间类别、数量、目标与最低净面积；实际布置与需求差额 |
| 场地与项目模型 | 矩形场地、北向、退界；多建筑和多楼层数据；建筑位置、楼层标高、层高与楼板厚度 |
| 空间与构件 | 可编辑净空间、墙中心线与厚度、宿主门窗、锁定状态；真实墙洞；受限正交内墙、邻接空间、接墙和门窗的联动预览与原子编辑 |
| 模型视图 | 楼层平面、三维与场地视图；对象选择、空间标注和选定楼层剖切显示 |
| 方案比选 | 三种参数化空间组织策略；大模型选择受控布局参数和外观色彩，由程序生成真实空间、墙和门窗 |
| 检查与问题 | 几何冲突、门连接、空间需求、用户高度/退界/面积代理/走道阈值；人工问题登记及对象关联 |
| 项目记录 | IndexedDB 多项目库、事务修订、并发冲突处理、原文与输入草稿恢复、JSON 文件、撤销及命名版本；个人 D1 云端接口；设计来源和调用记录 |
| 图纸与交换 | 总图/平面/四立面/双剖面的毫米 DXF、A3 SVG 与打印图册；图纸索引、房间/门窗 CSV、IFC4、OBJ 及同源 SHA-256 协调 ZIP |

项目中的建筑、楼层、空间、墙和门窗具有稳定 ID。长度单位为米，楼层标高是相对项目零点的完成地面标高。楼板顶面为该标高加层高，底面再扣除板厚；墙高受楼板底面限制。视图、图纸、表格和交换文件读取同一组对象与墙洞关系。

建筑规划器的空间面积采用净矩形面积；BIM 创作空间支持扣除孔洞的净多边形面积。建筑外轮廓面积及其楼层合计属于几何统计。覆盖率与容积率仅是根据这些几何量计算的代理值，适用工程的建筑面积、计容和规划规则需要另行确定。

### Agent 如何参与设计

建筑方案有两种明确标注的来源：

- **参数化生成**：在横向双侧布房、纵向双侧布房和侧走道策略中，依据原始目标面积生成三个可编辑候选；无法容纳时保留具体失败原因。
- **真实模型生成**：服务端模型根据任务书提出布局策略、需求顺序、走道宽度、房间形状偏好、外观颜色和设计理由；确定性执行器建立实际对象并重新检查。

`building.html` 的空间规划模型在上述参数范围内组织正交空间；`bim.html` 另有可执行自由平面对象操作的受限 BIM agent。任意曲面、电梯和完整专业构造仍未覆盖；楼梯支持受限的直跑/折返梯段、平台与实际楼板开孔。外观颜色表示美学意向，不自动成为材料的热工、防火或光学参数。几何、面积和阈值结果由程序计算；方案中的设计理由由模型提供。

采用方案时重新检查起点、锁定对象、几何和逐房目标拟合。每间需求房间必须满足原始数量、用途、最低面积和目标 ±1% 的软件拟合策略；该容差不作为法规标准。用户高度、覆盖率等尚未满足的候选只能「采用为待协调草案」，原失败继续保留，不能成为工程批准。项目变化后旧候选失效；锁定条件与整栋布局生成冲突时保留明确的拒绝原因。未配置模型服务或调用失败时显示实际状态，参数化结果具有独立的来源标识。

模型接入使用服务端配置和同源代理，保留原有 Cloudflare Workers AI 与 OpenAI Responses 适配。实际启用的供应商、模型和执行证据以服务状态及对应记录为准。项目保存调用来源、执行参数和调用标识；历史记录的存在不表示每轮完整输入与全部候选都可重放。

## 使用流程

### BIM 综合工作区

在 `bim.html` 选择「新建综合工程验收项目」创建三层庭院示例，或打开自己的项目，进入创作、结构/管网、信息与空间、施工费用、外部模型或团队工作区。先核对来源、单位、分析支承/荷载及项目阈值，再运行当前版本的实际计算；修改关联几何后重新提取或重建对应输入。查看逐项未通过和未知结果，最后保存项目版本并导出交付。团队保存、后台任务和 AI 服务均以接口实际返回状态为准。

### 建筑规划工作台

1. 打开建筑项目工作台，载入验证样例或项目 JSON，先核对场地、建筑尺寸、楼层标高、北向及来源。
2. 在「任务书」中填写用途、设计意图与空间需求，设置用户项目控制值。任务书的数量和最低面积会进入后续检查。
3. 在「模型与平面」中核对空间、墙和门窗，选择需要编辑或锁定的对象。移动支持的内隔墙时先预览空间、接墙和门窗变化，再应用；调整建筑控制尺寸时，通过布局重建协调其关联构件。
4. 进入「方案比选」，使用「按空间需求生成三种布局」或已连接模型的「让 agent 设计三套方案」。比较实际图面、面积、设计理由及未通过项，采用后继续编辑。
5. 在「任务与验收」查看软件覆盖范围，在「校核与协同」定位问题。人工将问题标记为已处理不会清除模型中仍然存在的几何冲突。
6. 在「项目库」管理独立文档、自动修订和原始备份；有本机冲突时选择另存副本，或先备份当前输入再载入最新修订。需要云端副本时主动提交并检查实际返回状态。
7. 在「版本与交付」保存命名版本，选择楼层、切高、立面方向、剖切位置和首选比例，导出 DXF、图册或协调草案 ZIP。图册按实际标注比例打印；图纸、模型和检查仍须按项目要求复核。

项目默认保存到当前浏览器的项目库。JSON 文件可跨设备恢复当前完整建筑文档及其命名版本，但不打包整个本机库的自动历史或所有草稿。云端提交与本机自动保存分开，生产登录后的读取、更新、历史和跨会话恢复仍需实际验收。建筑项目、立面专项项目和旧版参数项目继续使用各自的格式与工作台。

## 保留的立面专项

`facade.html` 保留 v0.2/v0.3 的显式多窗立面研究与美学设计 agent，`legacy.html` 保留 v0.1 的代表窗研究工具。

立面专项支持独立矩形窗、SHGC、上遮阳和左右侧翼、锁定、周边箱体、共同场景遮挡、设计日直射计算、天空可见比例、限定目录搜索、版本与 JSON/CSV/OBJ/DXF/SVG/ZIP 交付。v0.3 的真实模型流程还包括构图和色彩提案、逐套确定性复算、设计评议、追加反馈及采用。

建筑工作台可以从选定建筑的一侧实际外墙提取窗洞及前方建筑箱体。经纬度、时区、设计日工况和玻璃 SHGC 需要操作者明确输入，提取结果保存建筑 ID、版本及项目来源。它是供立面专项继续研究的独立快照，后续专项修改不会自动回写整体建筑。

立面方法仍采用竖直平立面、矩形开口、理想零厚遮阳板及箱体障碍物。太阳入射能对应用户给定日期、时段与固定 DNI；常数 SHGC 的乘积是简化的直射得热代理量。窗外天空可见比例是几何指标，未计算室内反射、工作面照度、完整采光系数、全年热工或运行能耗。

详细方法、文件范围和试点流程见 [设计 agent](docs/DESIGN_AGENT.md)、[立面计算方法](docs/FACADE_METHODS.md)、[立面文件格式](docs/FACADE_FILES.md) 和 [立面试点验收](docs/PILOT_ACCEPTANCE.md)。

## 当前工程边界

`building.html` 的概念布局仍采用矩形场地、多栋矩形建筑和正交净空间。`bim.html` 的创作层已支持斜向墙、多边形空间/板和关联开口，不能再将平台全部模型范围描述为矩形。正交庭院与组团研究的保形转换仍把体块保存为独立建筑；跨楼栋连接、完整场地地形、任意曲面和通用实体编辑尚需设计与验证。

楼梯从逐层对齐的净空间及真实门位推导，支持受限直跑和折返形式。v0.10 进一步核实逐级路径、平台、真实板洞、上层楼板支持和所支持范围的净高。完整扶手/防护构造、楼梯结构设计、电梯及井道仍未完成。门窗为具有实际宿主开孔的简化实体。构件原始数量与按用户规则扣减后的计量分别保存，后者需确认适用口径，不自动成为工程结算依据。

IFC4 导出包含真实空间层级、构件、材料/类型/属性/数量以及宿主开孔和填充关系。外部 IFC 已能解析为带来源数据的联合参考模型，原生受控子集支持验证回读。独立引擎验收覆盖记录的单位、放置、语义和几何；任意编辑后的无损往返及 Revit/Archicad/Rhino 等特定接收流程仍需实际验收。

当前图纸读取建筑与 BIM 创作几何，含轴网/尺寸、门窗与材料分层表、平立剖、毫米 DXF、SVG 和打印图册。图号、源版本、实例编号和实际打印比例保留；尺寸仍以可编辑线和文字表达。完整遮挡线消隐、CAD 原生关联尺寸、专业节点/说明及施工图审签未完成。

二维线弹性框架、稳态管网、指定起点的跨层路线、IDS 子集及团队版本协同已实现并有独立证据。完整荷载组合/抗震/配筋、热力电气与瞬态、全域最不利疏散和无障碍、地方规范包、年度采光热工、专业审签及真实项目接收仍未完成。TensorFEM 外部任务仅导出可追踪请求，未执行时保持 `not-submitted`。交付仍为 `coordination-draft`，`engineeringApproved:false`。

完整任务依赖及后续批次见 [建筑设计全栈任务与工程验收](docs/BUILDING_DESIGN_STACK.md) 和 [产品路线](docs/ROADMAP.md)。

## 本地运行

使用 **Node.js 24** 与 **Python 3.12**。Node 依赖固定在 `package-lock.json`；v0.10 完整发布会实际执行综合 IFC/几何验收，因此也需安装独立的几何验证环境：

```bash
python -m venv .venv-geometry
source .venv-geometry/bin/activate
python -m pip install --only-binary=:all: -r docs/ci-geometry-requirements.txt
npm ci
npm run assets:restore
npm run build
npm run dev
```

然后访问 `http://localhost:5173/bim.html`。通过 HTTP 服务打开页面，以便 ES modules、Web Worker 和本机项目库正常使用。模型生成需要已配置的服务端接口；参数化方案不需要模型密钥。云端项目和 CDE 需要可信身份、数据库迁移与对应绑定；仅运行本地页面不代表接通生产云存储。Cloudflare 构建、私有登录和回滚步骤见 [独立部署说明](docs/CLOUDFLARE_DEPLOYMENT.md)。

独立运行自动化测试：

```bash
npm test
```

`assets:restore` 校验并补齐固定提交中的历史 Blender/世界模型验收文件；完整 Git checkout 已有正确文件时会直接跳过。源码 ZIP 不重复嵌入这些二进制资产，重建步骤见 [源码包与验证资产恢复](docs/SOURCE_REBUILD.md)。

完整构建 `node scripts/release.mjs` 生成各代示例、综合交付和源码 ZIP，检查 JavaScript 语法与资源链接，运行 Node 测试及独立 Python 文件验收。综合项目使用实际 IFC/OCC、GEOS、DXF 和跨层路线参考计算；缺失必需依赖会使该阶段失败。最终 Worker 的真实 SQLite 路由、身份隔离、冲突和关闭重开验收独立记录。Node 24 的 `node:sqlite` 用于 SQL 事务测试；验证依赖不进入浏览器发布文件。

需要与 CI 一样强制执行文件解析时，安装验证依赖后运行：

```bash
python -m pip install --only-binary=:all: -r docs/ci-geometry-requirements.txt
TENSORARCHITECT_REQUIRE_EZDXF=1 TENSORARCHITECT_REQUIRE_IFC=1 npm run build
```

结构/管网/IDS 的外部参考求解在另一 Python 环境使用 `docs/ci-engineering-requirements.txt`，不要与几何环境混装不同 NumPy 约束；命令见 [工程复现](docs/BIM_ENGINEERING.md)。发布构建不会冒充重新运行 Blender、Radiance、真实浏览器或商业 CAD/BIM 软件，已保存的外部证据按其源文件绑定范围核对，详见 [发布与 CI](docs/BIM_RELEASE_AND_CI.md)。

## 可复现交付与版本

构建后主要输出位于 `dist/`：

| 输出 | 内容 |
| --- | --- |
| `downloads/TensorArchitect-v0.10.0-bim-integrated-project.tensorarchitect-building.json` | 三层庭院 BIM 综合项目，含创作、真实楼梯、专业分析、项目规则和施工费用 |
| `downloads/TensorArchitect-v0.10.0-bim-integrated-delivery.zip` | 同源 IFC/BCF、图纸、数量与模型交付；保留实际未通过结果 |
| `downloads/TensorArchitect-v0.10.0-bim-integrated/` | 展开交付与工程报告、协调检查、计量/计价、IDS 和哈希清单 |
| `downloads/TensorArchitect-v0.10.0-bim-integrated-drawings.pdf` | 仅当打印源、PDF 字节和已审阅记录匹配时附带的七页图册 |
| `building-example.tensorarchitect.json` | 两层建筑验证项目 |
| `downloads/TensorArchitect-v0.10.0-building-example.tensorarchitect.json` | 带发布版本名的同一建筑样例 |
| `downloads/TensorArchitect-v0.10.0-building-agent-example.tensorarchitect-building.json` | 随本版打包的历史 v0.4 建筑模型项目，保留当时三套可恢复版本与调用来源 |
| `downloads/TensorArchitect-v0.10.0-school-agent-example.tensorarchitect-building.json` | 小学类型任务书，三套可恢复版本，实际运行和类型待核验事项以记录为准 |
| `downloads/TensorArchitect-v0.10.0-building-delivery.zip` | 建筑项目、检查、总平立剖毫米 DXF/A3 SVG、图册/索引、房间与门窗 CSV、IFC4、OBJ 及 SHA-256 清单 |
| `downloads/TensorArchitect-v0.10.0-building/` | 建筑交付包的展开文件 |
| `facade-example.tensorarchitect.json`、`downloads/facade-windows.csv` | 保留的显式多窗立面样例与窗表模板 |
| `downloads/TensorArchitect-v0.10.0-delivery.zip` | 保留的立面专项交付包 |
| `downloads/TensorArchitect-v0.10.0-agent-example.tensorarchitect.json` | 随本版打包的历史 v0.3 真实模型立面项目，在 `facade.html` 打开 |
| `downloads/TensorArchitect-v0.10.0-benchmark.json` | 当前源码计算的立面默认场景及候选 |
| `downloads/TensorArchitect-v0.10.0-source.zip` | 源码、示例、测试、文档、锁定依赖清单及 D1 schema/迁移；不含部署身份和凭据 |
| `build-info.json` | 应用与引擎版本、源版本、源码内容哈希及本次交付信息 |
| `validation.json` | 本次软件/文件测试与各版本外部、浏览器、模型证据状态 |
| `example.tensorarchitect.json` | 保留的 v0.1 参数项目，用于旧入口和迁移 |

交付清单将输入模型、检查结果与文件内容关联起来。哈希用于检测内容变更，不表示签名认证或工程批准。本地工作树尚未提交时，发布记录使用 `Git HEAD + dirty` 并保存实际源码内容哈希；CI 的 `sourceRevision` 对应触发构建的提交。重建会产生新的执行时间，运行 ID 与相应交付哈希也可能改变。

## Blender 建模与真实渲染

[庭院学习中心作品页](docs/blender-courtyard.html)展示一套从项目实体几何继续深化的原创建筑模型：60×48m 外包络、两层、真实中央庭院，包含有厚度的墙和门窗洞、独立窗框玻璃、实际楼梯与板洞、遮阳、栏杆、室内家具、屋面及场地景观。四张图均由同一 Blender 场景通过 Cycles 实际渲染。

- [可编辑 Blender 场景](examples/blender/courtyard-learning-centre.blend)
- [模型来源、细部范围与复现步骤](docs/BLENDER_MODELS.md)
- [源项目与立面导出器](scripts/export-blender-project.mjs)、[Blender 建模与独立核验脚本](scripts/blender)

这是一套完整可编辑的建筑展示场景。本样例不是名建筑测绘复原或施工 BIM；世界案例另由下述 24 套研究复原交付。四翼仍是独立楼栋；6间教学空间缺少直接外窗、备用区用途和专业条件仍待设计。渲染中的材料、照明和家具不替代专业验证。

## 验证记录如何阅读

### 当前 v0.10 的 BIM 证据

[功能验收登记](docs/BIM_V1_ACCEPTANCE.md) 汇总已实现范围、实际测试和独立结果；[综合交付](docs/bim-integrated-validation.json)、[工程数值](docs/bim-engineering-independent-validation.json)、[计量](docs/bim-measurement-validation.json)、[外部 IFC](docs/bim-external-ifc-validation.json)与 [Blender 回传](docs/bim-blender-interop-validation.json)保留各自的真实输入、版本和源文件摘要。

[BIM 浏览器流程](docs/bim-browser-qa-v010.json)与 [综合工作区浏览器流程](docs/bim-workspace-browser-qa-v010.json)使用真实 Chromium 执行；全量 Node 回归、GPU、本地 CDE 与独立引擎证据分别记录。发布命令重新校验证据范围，不把已有记录写成当次重新执行。云端实机与正式部署状态以验收登记及对应上线记录为准。

### 保留的 v0.6 独立执行记录

- [浏览器实际工作流](docs/browser-qa-v06.json)：正交庭院保形导入、三维空洞、逐房面积比较、采用、保存、重开恢复和实际ZIP下载。桌面执行；本轮未声称已测移动端。
- [生产站点真实小学模型调用](docs/building-engineering-live-validation.json)：2026-12-06实际调用已发布的同源服务，一次返回三套方案、0次修复，逐套重新执行参数、面积/楼梯检查、采用与JSON恢复。包含站点与网关来源、实际用量、输入输出哈希和明确的设计质量评议。
- [实际三方案的独立交付检查](docs/building-engineering-delivery-validation.json)：直接导出该次模型返回的A01/A02/A03，分别通过IfcOpenShell检查空间面积、墙体扣洞体积、楼梯踏步和平台、楼板洞。三套IFC分别形成118/118/102个实际几何形体，schema错误均为0；尚未在Revit或ArchiCAD中进行人工交付验收。
- [本轮可恢复小学项目](examples/school-engineering-agent-example.tensorarchitect-building.json)：保存本轮三套版本，4间普通教室均约68㎡、2间专用教室均约90㎡，原数量、最低面积和控制条件不变；在建筑工作台使用「打开项目」，再从「版本与交付」恢复各版本。构建后的同一文件位于 `dist/downloads/TensorArchitect-v0.10.0-school-engineering-agent-example.tensorarchitect-building.json`。

该样例的48×28m两层包络原样保留，目标功能房间仅540㎡，仍有约1536–1632㎡的显式共享/备用净面积。模型文字中的“空间利用率高”没有得到这一分配结果的支持，记录中明确不采纳该结论。目标拟合通过不等于校园功能、包络效率或学校工程设计验收通过；所有专业事项和工程批准边界继续保留。

本轮合成任务的原始请求、真实返回结果和调用记录保存在 `examples/live-validation-v06/`。安装上述独立解析器后，运行 `node scripts/validate-building-live-deliveries.mjs` 可重新导出并核验该次实际返回的三套方案；该命令不调用模型，也不覆盖已保存的验证记录，新的结果写入 `artifacts/live-building-v06/`。

### 保留的 v0.5 执行记录

- [v0.5 浏览器操作记录](docs/browser-qa-v05.json)：建筑谱系、类型任务书、案例构成研究与工作台衔接的浏览器证据；具体执行版本、动作、结果与未执行项以记录为准。
- [v0.5 类型感知建筑模型调用记录](docs/building-type-agent-live-validation.json)：v0.5 类型任务书进入模型上下文的历史执行证据。实际调用、候选检查、恢复验证与待核验事项以记录为准，不将打包动作视为模型重跑。
- [小学类型设计项目](examples/school-agent-example.tensorarchitect-building.json)：小学类型任务书，三套可恢复版本，实际运行和类型待核验事项以记录为准。构建后的下载文件为 `dist/downloads/TensorArchitect-v0.10.0-school-agent-example.tensorarchitect-building.json`，在 `building.html` 打开。

该小学样本通过执行一致性与记录保留检查，但实际教室面积明显超过目标、模型文字中的房间比例也与几何不符；`designQualityReview` 保留这些问题，样本仍须继续设计，不能作为学校方案验收通过。

### 每次发布的软件与文件检查

`docs/design-presets-validation.json` 由当前源码逐次生成，记录全部类型与案例的输入、实际几何、面积拟合、失败项与源码摘要；它不复用历史通过结果。

`scripts/check.mjs` 执行全部 Node 测试并保存 TAP 输出。建筑模块的回归包括模型约束、方案与锁定、同源交换几何、立面提取和界面状态；原 v0.1/v0.2/v0.3 测试继续保留。

每次发布对当次建筑 ZIP 执行 `scripts/validate-building-files.py`，生成 `docs/building-file-validation.json`。检查包括 ZIP CRC、逐文件 SHA-256、完整图纸目录、SVG 几何与物理比例、图册单页一致性、毫米 DXF 实体/XDATA/尺寸、CSV 净面积和标高、OBJ 对象及体积；依赖可用时，进一步运行 IfcOpenShell schema/EXPRESS 校验与实体几何读回，核对空间层级、门窗宿主、开孔、数量、标高和坐标，并验证楼梯踏步标高/体积、平台及楼板洞的布尔体积和实际贯通。强制 IFC 或 DXF 模式缺少相应依赖，或验证失败时，构建失败。

当前 BIM 浏览器证据使用 `docs/bim-browser-qa-v010.json` 和 `docs/bim-workspace-browser-qa-v010.json`，版本和完整运行源码摘要匹配后才属于当前版本。`docs/browser-qa-v08.json`、`docs/browser-qa-v06.json`、`docs/building-engineering-live-validation.json` 及更早记录保留为相应版本的历史执行。记录缺失时为 `pending`，历史执行不会因打包进新版本而成为当次重跑。

### 保留的历史 v0.4 建筑证据

- [v0.4 浏览器操作记录](docs/browser-qa-v04.json)：当时建筑项目工作台的操作证据，与 v0.5 谱系和案例入口的浏览器记录分开保存。
- [v0.4 建筑模型真实调用记录](docs/building-agent-live-validation.json)：保留当时私有生产站点的调用、部署源码哈希、三套方案重建复算和恢复验证信息。调用时间、用量、输入/输出哈希与部署身份均属于历史执行，不改写为 v0.5 本轮结果。
- [v0.4 可恢复建筑三方案项目](examples/building-agent-example.tensorarchitect-building.json)：在建筑工作台打开后，可到“版本与交付”恢复当时的方案。它是合成验证项目，所有专业待核验项保留。

### 保留的历史专项证据

- [v0.3 浏览器记录](docs/browser-qa-v03.json)：立面改造设计、反馈迭代、采用、保存重开和交付等实际操作。
- [v0.3 真实模型执行](docs/design-agent-live-validation.json)：概念设计生成、三方案复算及逐方案评议；[生产同源调用记录](docs/design-agent-production-validation.json) 另存当时的部署与源码信息。
- [可恢复的真实模型立面样例](examples/agent-design-example.tensorarchitect.json)：在立面专项中逐个恢复三套收藏方案，查看对应任务书与设计记录。
- [v0.2 数值参考](docs/facade-validation.json) 与 [Radiance 对照](docs/facade-radiance-validation.json)：对应记录所载的外部遮挡和设计日直射算例。普通发布引用其内容及哈希，不重新执行外部求解器。

这些历史专项记录验证相应版本的立面能力，不替代 v0.6 整体建筑功能的执行记录。立面 ZIP 的独立 Python 检查仍在每次发布执行并生成 `docs/facade-file-validation.json`，ezdxf 缺失时其 DXF 检查记录为 `not-run`。

独立复现入口还包括 `tests/reference-physics.py`、`tests/reference-facade-radiance.py` 和 `scripts/validate-facade-files.py`。实际执行范围、版本、容差、依赖和结果以对应记录为准。真实项目仍需提供测绘输入、专业接收软件、预先约定的工程误差以及人员复核结果。

## GitHub 构建与开发

每次 push 和 pull request 运行 `.github/workflows/verify.yml`，也可手动执行。工作流使用 Node.js 24、Python 3.12，将独立工程求解、实际 Blender 桥验收和主几何/发布验收分为三个任务；几何与数值环境分别锁定依赖。实际执行内容和源快照绑定见 [发布与 CI](docs/BIM_RELEASE_AND_CI.md)，远端是否通过以 GitHub Actions 结果为准。Cloudflare 与 Sites 构建入口分开，生产身份、发布和云端读写不会由无凭据 CI 自动完成。

`dist/` 下 HTML、CSS 和 JavaScript 是应用源码；下载包、文档副本、构建信息与发布记录由脚本生成。全新 checkout 先运行 `npm run build`，再访问下载及资料链接。

| 文件 | 职责 |
| --- | --- |
| `dist/index.html`、`dist/atlas.html`、`dist/atlas-ui.js`、`dist/atlas.css` | 平台入口、建筑谱系、类型任务书、世界案例、研究编辑与工作台导入衔接 |
| `dist/core/building-types.js` | 20 个功能族、142 个类型、10 条独立轴；需求规范化、差异化空间模板与类型检查 |
| `dist/core/architecture-cases.js` | 世界建筑案例、原始资料来源、设计启发与示例研究参数 |
| `dist/core/architecture-massing.js` | 原创构成研究、参数网格、研究文件与 OBJ/SVG 导出、保形分栋及显式矩形转译 |
| `dist/atlas-viewer.js` | 构成研究与案例预览显示 |
| `dist/building.html`、`dist/building-ui.js`、`dist/building.css` | 建筑项目工作台、任务书、编辑、比选、问题、版本与交付 |
| `dist/bim.html`、`dist/bim-workspace-ui.js`、`dist/bim-cde-ui.js` | BIM 创作、专业计算、4D、参考模型、AI 与团队工作区 |
| `dist/core/bim-authoring.js`、`bim-authoring-commands.js` | 宿主墙/洞口、多边形空间/板、构造层、轴网与原子编辑 |
| `dist/core/bim-engineering.js`、`bim-structural.js`、`bim-mep.js` | 专业数据、来源关联、二维框架与稳态网络实际求解 |
| `dist/core/bim-rules.js`、`bim-rules-spatial.js`、`bim-lifecycle.js`、`bim-measurement.js` | IDS 子集、真实空间/楼梯路线、CPM/费用/资产与交叠计量 |
| `dist/core/bim-federation*.js`、`dist/bim-gpu-renderer.js` | 外部 IFC、Blender 交换、参考模型与 GPU 渲染 |
| `dist/core/bim-agent.js`、`server/bim-agent-service.js` | 受限 AI 命令、确定性预览/采用门禁与真实模型服务 |
| `dist/building-viewer.js` | 建筑平面、三维与场地显示；读取共享模型几何 |
| `dist/core/building-spatial-solver.js`、`building-area-policy.js` | 按原始目标求解净空间、明确不可行诊断、统一逐房验收策略 |
| `dist/core/building-stairs.js` | 派生梯段、平台、净空诊断与楼板开孔，供视图和交换共同读取 |
| `dist/core/building-project.js` | 严格项目格式、几何检查、空间布局、锁定、版本与事务编辑 |
| `dist/core/building-workflow.js` | 保留的 12 个任务域、48 项完整工程目标目录；v0.10 有界新增范围以验收登记补充 |
| `dist/core/building-io.js` | 建筑 JSON、平立剖、CSV、IFC4、OBJ 与哈希交付包 |
| `dist/core/building-facade.js` | 从整体建筑提取实际窗洞与上下文，建立独立立面研究快照 |
| `server/building-service.js` | 类型任务书与待核验任务的模型上下文、受控布局参数执行及调用来源 |
| `server/gateway-worker.js`、`site-worker.js` | 服务端模型鉴权、供应商调用与同源代理 |
| `server/cloudflare-worker.js`、`scripts/build-cloudflare.mjs` | 独立 Cloudflare 入口、私有身份校验与构建 |
| `dist/facade.html`、`studio.js`、`design-ui.js` 与 `core/facade-*.js` | 保留的立面编辑、美学 agent、物理计算与交换能力 |
| `dist/legacy.html` 与原 v0.1 模块 | 代表窗研究工具和迁移起点 |
| `scripts/validate-building-files.py` | 建筑交付 ZIP 的独立解析及 IFC 语义/几何核对 |
| `tests/`、`examples/`、`docs/` | 回归与独立参考、验证样例、任务范围与验收证据 |

后续修改使用功能分支和 pull request，在所需检查通过后合入 `main`。本仓库遵循已有的 [Apache License 2.0](LICENSE)。
