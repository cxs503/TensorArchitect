# 建筑师项目资料、专业任务与交付准备

模块：`dist/core/project-dossier.js`。格式：`tensorarchitect-project-dossier`，`schemaVersion: 1`。

本模块接收建筑师已经确定的方案与委托，建立可保存、可恢复、可复核来源的项目资料包。它实现资料清单、设计条件、任务书要求、规范适用性登记、假设和决策、已建项目对标、依赖计划与复核记录。**登记了文件不表示解析了模型；制定了施工图任务不表示已经完成专业设计。**

当前计划覆盖总图、建筑、结构、暖通空调、给排水、消防、电气、智能化弱电、精装修、节能与低碳、工程造价及 CAD 交付 12 个计划域，提供 41 项工程条件和 42 个有依赖关系的任务。实际三维结构、分时能源及阶段文件导出见[工程计算与交付](ENGINEERING_DELIVERY.md)。`engineeringApproved`、`regulatoryComplianceChecked`、`readyForConstruction` 在分析和计划结果中始终为 `false`。

## 接入已有模型和任务书

每个原始文件登记 `id`、`role`、`originalName`、`mime`、`bytes`、`sha256`、`source`、`receivedAt` 和 `notes`。`sha256` 必须来自实际文件字节，不能由文件名或截图推算。该模块只检查元数据格式和引用关系；调用方负责读取原文件、计算摘要，并另外保存原始字节。

支持登记的角色为：

| ID | 资料角色 |
| --- | --- |
| `concept-model` | 原始方案模型，包括待适配的 SKP |
| `design-brief` | 完整设计任务书 |
| `site-survey` | 地形测绘、坐标和红线 |
| `planning-approval` | 规划条件及相关批复 |
| `geotechnical-report` | 岩土勘察与基础条件 |
| `utility-conditions` | 市政、供电、供水及能源接驳 |
| `reference-drawings` | 对标项目图纸 |
| `reference-calculations` | 对标项目计算书 |
| `reference-cost` | 对标项目造价资料 |
| `cad-standard` | 图框、图层、字体及 CAD 交付要求 |
| `review-evidence` | 复核、打开、回存及接收记录 |
| `other` | 其他明确来源资料 |

`originalName` 保留文件原名，但不能包含目录路径。单个文件元数据允许登记至 512 MiB，累计不超过 4 GiB；这些上限是资料包记录约束，不表示浏览器解析器能打开相应大小的模型。空文件保持可见，不能满足资料要求。相同摘要对应不同字节数、重复文件 ID、未绑定的来源引用均被拒绝。

资料 JSON 最大 2 MiB，不包含文件内容、base64、外部资源自动请求或凭证。导出 JSON 后仍须保留原始附件；摘要只能用于一致性比对，不能证明工程内容真实或完整。

## 条件、需求、标准与决策

### 工程条件

`PROJECT_CONDITION_DEFINITIONS` 提供稳定 ID、中文名称、专业范围、单位和值类型。包括项目地址、用途、规模、阶段、模型尺寸、坐标红线、规划、地勘、结构体系、材料、荷载、设防、暖通条件、市政接驳、供配电、消防、智能化、预算及 CAD 标准。

条件具有 `value`、`unit`、`source`、`documentIds`、`status` 和 `confirmedBy`。未录入、未确认与已确认分开显示。标记 `confirmed` 必须有实际值、来源和确认人；引用文件必须存在。`false` 和 `0` 是明确值，不会被当作缺失值。例如“控制价 0 元”会忠实保留，但不据此推导可实施；“税费不包含”必须保留为布尔 `false`。

本模块不从已建案例、常用材料、默认荷载或演示场地自动补齐未知条件。已选结构体系也不能替代地勘、设防或作用输入。

### 任务书需求

每条需求记录内容、来源、引用文件、专业范围、验收描述和确认人。状态为 `captured` 或 `confirmed`。已确认需求必须明确验收标准；只有“输出 DWG”这一名称不能证明全部专业设计要求已经收齐。

原文提取的需求初始专业范围为空，验收口径为空；不会把每句话自动分配给所有专业。确认前必须明确选择一个或多个专业并填写实际验收标准。需求编辑器允许纠正原文、来源、专业范围和状态，也可退回待确认；来源附件关联继续保留。

原始委托文本可保存在 `brief`。逐条需求仍应保留自身来源与验收条件，避免后续编辑原文时丢失设计依据。

### 设计依据

标准记录 `title`、`code`、`edition`、`region`、`effectiveDate`、`source`、`documentIds`、`disciplineIds`、`applicability`、`confirmedBy` 和 `rationale`。适用性初始为 `unconfirmed`。确认 `applicable` 或 `not-applicable` 必须记录版本、地区、施行日期、来源、判断理由和责任人。

规范名称登记和适用性确认不执行条文校核。计划仍将实际专业计算、规范实现、独立复核及审签作为独立工作。

### 假设与设计决策

决策记录事项、值、专业、来源、状态、责任人及理由。状态为 `proposed`、`accepted` 或 `rejected`。待决事项逐项进入缺项报告；接受决策必须记录来源、责任人与理由。接受一个假设不会自动写入已确认条件，也不能替代相应原始资料。

## 一个或多个已建项目对标

每个案例记录建成依据、适用范围、可信程度及其理由，并按区位、气候、用途、规模、结构、系统、预算和规范进行比较。每个维度有 `unknown`、`similar` 或 `different` 状态；明确的比较结论必须有证据和来源。可信程度是资料提供者登记的判断，不是平台自动计算的概率。

`references` 保留每个案例自身的已知资料缺口和未知维度。`referenceCoverage` 汇总一个或多个案例的互补覆盖：不同案例可以分别支持建筑、结构、系统或成本比较，不会替缺资料的案例补造数据。只有已记录建成依据、适用范围、可信程度且无显式未处理缺口的候选，才进入汇总覆盖。

即使所需维度均有记录，`engineeringTransferApproved` 仍为 `false`。气候、荷载、地勘、使用人数、规范及造价时点的差异需要在本项目重新设计与计算。

## 专业计划与交付清单

`planProjectDisciplines` 生成有向无环任务图。任务包含输入条件、资料角色、前置任务、逐项阻塞、专业工具范围和预期成果。

| 工作域 | 主要任务和最终应具备的成果 |
| --- | --- |
| 综合输入 | 原始资料核对、逐条需求、对标比较、适用标准 |
| 总图 | 坐标标高和规划条件、竖向道路、接驳、室外管线及消防场地 |
| 建筑 | 方案语义重建、空间与竖向交通、围护做法、平立剖与构造节点 |
| 结构 | 体系与基础、荷载组合、整体与抗震稳定分析、构件承载力配筋、施工图 |
| 暖通 | 逐房间负荷、新风、冷热源、系统与设备、控制、图纸 |
| 给排水 | 需求、雨污水、水力、设备与管径、系统和平面图 |
| 消防 | 防火分区与疏散策略，消防水电、报警、防排烟及联动，专项图纸 |
| 电气 | 负荷与供电、短路电压降及保护、设备线路、防雷接地、图纸 |
| 智能化 | 系统容量拓扑、通信安防楼控、接口、点表及图纸 |
| 协调 | 净高、碰撞、专业接口、预留预埋与问题闭环 |
| 造价 | 计价范围和限额、工程量与扣减依据、分专业预算及缺项 |
| CAD | 接收软件和模板、原生 DWG、打开编辑回存和打印验收 |
| 复核接收 | 独立计算与图纸复核、修改关闭、责任人审签和最终接收 |

任务状态含义：

| 状态 | 含义 |
| --- | --- |
| `blocked` | 条件、文件、需求、依据、前置任务或委托范围仍有阻塞 |
| `ready` | 本模块支持的步骤具备启动所需的输入记录，不表示执行完成 |
| `needs-capability` | 输入和前置记录齐备，但仍需已验收的外部工具或专业责任人 |
| `evidence-recorded` | 当前来源版本存在录入的通过记录；证据真实性、专业身份和其他阻塞不会被自动确认或隐藏 |
| `needs-rework` | 最新当前版本复核记录为不通过 |

现有平台的二维线弹性框架、稳态管网、BIM 几何及 DXF 工具可由后续任务调用，但本计划不会把它们标成全楼结构、完整机电或原生 DWG 能力。专业步骤的 `execution` 保持 `not-executed-by-this-module`。缺失专业不会被静默跳过：若缩小委托范围但某任务依赖被排除专业，保留 `scope-dependency` 阻塞，要求补充相应交付或调整范围。

## 版本、保存与复核失效

所有 API 返回新对象，不修改调用者持有的旧资料包。`revision` 是资料包修订，`sourceRevision` 是工程输入来源修订。

- 新增或修改资料、条件、需求、标准、假设、案例及委托信息会增加两个修订号。
- 仅追加复核记录增加 `revision`，不改变 `sourceRevision`，因此可以对同一来源版保存多个专业复核。
- 完全相同的更新保持原修订号，不制造无意义的过期状态。
- 每条复核绑定明确的 `sourceRevision`；来源变化后既有记录保持在历史中，并显示 `stale`。
- `activeModelDocumentId` 绑定当前选中的模型来源文件；旧资料包省略时默认为 `null`。`setActiveProjectModel(dossier, documentId)` 只接受已登记文件，切换到不同来源会增加来源修订；同一模型重新附加原件不会制造新的修订。
- 同一任务当前来源版本存在多条记录时，后追加记录优先；外部提供的时间戳不能覆盖追加顺序。
- 通过记录必须附有证据描述或已登记文件引用。记录属于录入者的声明，不是身份认证、电子签章或自动验真。

浏览器存储、附件读取和归档由接入层完成；核心不访问网络、文件系统、数据库、第三方账号或付费计算服务。

`dist/core/project-intake-flow.js` 处理实际文件接收、重复附加与来源版本绑定。导入只有元数据的档案后，重新附加交换 JSON 会重新解析并恢复参考模型。归档中改为摘要名称的原件可以按唯一 SHA-256 与角色恢复，同时保留原文件名；摘要匹配多条记录时要求用原名消歧，不猜选。重复附加同一任务书不会再次拼接正文。

`receiveProjectFiles` 接受可选 `documentTextReader({name, bytes})` 回调；默认使用通用文档读取器。浏览器专用 PDF 读取器可以由页面按文件类型延迟加载，无需引入通用模块或 Worker 构建。文字读取失败保留原件并报告缺项。

计算表单绑定项目 ID 与来源修订。切换项目、选择其他模型或修改工程条件后，未执行的计算输入及即时结果清空；历史计算保留来源版本。各类编辑表单也检查来源版本，避免把旧表单直接覆盖新项目。

### 页面内编辑与确认

`dist/project-review-editors.js` 为依据、对标和决策记录提供完整编辑器。`renderProjectReviewEditors(dossier, report)` 返回三个已经转义的 HTML 片段，`installProjectReviewEditors({documentRoot, getState, save, action})` 将提交事件委托到 `standard-list`、`reference-list`、`decision-list`。

编辑器可在原记录上确认依据版本及适用性、填写八个维度的案例证据、更新建成依据及可信程度、处理明确的资料缺口，并采纳或否决设计决策。专业范围和来源附件可同时编辑。空记录保持未确认；保存按钮不会自动选择适用、建成或采纳状态。数值 0、布尔 false、文字与未知值可以分别表达。

每张表单绑定项目 ID 和来源修订。当前项目或来源已经变化时拒绝保存旧表单，避免将旧输入覆盖新项目。持久化失败不修改当前状态，也不清空用户正在填写的值；调用方继续使用现有原子保存和冲突处理。来源始终以转义文本显示，不建立可执行的用户自定义链接。

## API

```js
import {
  createProjectDossier, normalizeProjectDossier,
  updateProjectDossierInfo, addProjectDocument, setProjectCondition,
  setActiveProjectModel,
  addProjectRequirement, updateProjectRequirement,
  addProjectStandard, updateProjectStandard,
  addProjectDecision, updateProjectDecision,
  addProjectReference, updateProjectReference,
  addProjectReview, analyzeProjectDossier,
  planProjectDisciplines, exportProjectDossier,
} from './core/project-dossier.js';

let dossier = createProjectDossier({
  name: '待接收的建筑项目',
  brief: '以建筑师提供的方案模型和任务书开展深化。',
});

// metadata.sha256 和 metadata.bytes 必须由接入层从实际文件字节取得。
dossier = addProjectDocument(dossier, metadata);

dossier = setProjectCondition(dossier, 'budget-include-tax', {
  value: false,
  source: '甲方确认的预算范围文件第 2 条',
  documentIds: ['actual-registered-document-id'],
  status: 'confirmed',
  confirmedBy: '项目实际责任人',
});

const readiness = analyzeProjectDossier(dossier);
const plan = planProjectDisciplines(dossier);
const savedJSON = exportProjectDossier(dossier);
const restored = normalizeProjectDossier(JSON.parse(savedJSON));
```

更新需求、依据、决策和案例时使用对应 `updateProject*(dossier, id, changes)`，保留记录 ID，不必追加重复的未确认记录。未知字段、修改 ID、不存在的记录和不完整确认均被拒绝。

`examples/project-intake/architect-brief.example.json` 是根据本次建筑师委托文字建立的启动模板。它只有明确标记为待确认的需求，没有项目模型、地勘、规范条文、价格或计算结果，不能当作已接收的真实工程。

## 验证

```bash
node --test tests/project-dossier.test.mjs tests/project-review-editors.test.mjs tests/project-intake-flow.test.mjs
```

验证覆盖真实测试字节摘要、文件元数据与内容验证区分、零值和布尔值、确认来源、无效文档引用、复核失效及多记录、无操作更新、原位确认、互补案例、未知缺口、依赖无环、专业范围缺失、JSON 往返、危险字段与访问器、大小和日期边界、失败不修改原对象，以及缺少 `crypto.randomUUID` 的运行环境。测试文件明确使用合成数据，不证明真实 SKP 解析、规范符合性、专业设计或 CAD 接收。

页面编辑器回归还覆盖 HTML 转义、未确认默认值、八维对标输入、原位保存、输入校验失败、持久化失败、来源版本冲突、跨项目误提交和重复安装事件监听。委托 DOM 测试使用显式测试框架；不能把它当作真实浏览器或接收 CAD 软件验收。
