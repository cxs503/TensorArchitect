# 完整资料恢复与深化审阅

## 使用流程

在 `project-intake.html` 选择“恢复完整资料包 ZIP”。文件读取完成后，页面先显示资料包的项目名称、来源修订、档案修订、文件数量、需求和计算数量，以及本机同一项目的对照。

已有同一项目时，预览还会逐项比较任务书、条件、需求、依据、复核、计算、模型和 CAD 等实际内容，列出发生变化的部分；相同版本号和相同数量不会被当作内容相同。对象键的序列化顺序不构成差异。

- 新项目：核对预览后点击“导入完整项目”。
- 本机已有同一项目：可先下载本机项目备份；只有明确勾选替换并点击“确认替换并恢复”，才写入资料包中的完整状态。
- 取消：不修改项目。选择另一个资料包也不会采用前一次未确认的预览。
- 预览后其他页面保存了同一项目：原子修订检查拒绝覆盖，需要重新选择资料包并核对最新状态。
- 保存空间不足或事务失败：原状态保留，页面不会宣称恢复成功。

恢复保留原项目 ID、附件 ID、来源修订、原始文件名、原始字节、任务书、需求、条件、依据、对标、决策、复核、计算与 CAD 约定。新的浏览器保存时间表示本次恢复，不改写原始记录时间。既有历史计算不会自动升级为当前来源的计算。

“打开档案 JSON”仍是只含档案元数据的轻量入口；它不含附件和侧车计算记录。需要完整跨浏览器交接时使用 ZIP。

## 核验内容与边界

`readProjectIntakeArchive` 读取现有 `tensorarchitect-project-intake-archive` v1。ZIP 容器、文件清单和业务关联分别核对：

1. 文件路径、重复成员、本地和中央目录、压缩方法、CRC、大小及展开数量限制。
2. 清单成员与 ZIP 实际成员的对应、每个文件的实际长度及 SHA-256。
3. `source-files.json`、档案附件 ID、原名、大小、摘要与实际字节的逐项对应。
4. 活动交换模型与明确来源原件的对应，不能把另一份模型放在同一个包中冒充当前模型。
5. 计算的受支持格式、版本、来源修订、样例状态和已保存输入输出；受支持计算在恢复核对时按相同输入重新求值，结果不能静默被替换。
6. CAD 接收约定及各记录的合法结构。

合法的旧来源记录会继续保留为历史。未知或不一致的记录明确报错，不能通过删除它来让完整资料包表面通过。大小和压缩限制以核心导出的 `INTAKE_ARCHIVE_LIMITS` 为准，界面在读入前先检查归档字节数；项目原件仍受单份 64 MiB、合计 128 MiB 的接收限制。

**摘要证明的是内容完整性，不是签名、授权或原始资料真实性。** 同一公式重算一致只核对所支持的数值过程，不验证建筑师的输入、规范适用性、计算方法的完整性或专业批准。ZIP 恢复不会执行其中的脚本，不会安装 SketchUp/CAD 软件，也不会把参考网格转换成已审核的施工 BIM。

## 核心接口

```js
import {readProjectIntakeArchive} from './dist/core/project-intake-archive.js';
import {createProjectIntakeRestoreController} from './dist/core/project-intake-restore.js';

// 单独验证并读取；不写入项目库。
const incoming = await readProjectIntakeArchive(actualZipBytes);
// incoming: {dossier, files, calculations, exchange, cad, verification}

// 浏览器工作区使用受控的预览与原子保存。
const restore = createProjectIntakeRestoreController({storage});
const preview = await restore.inspect(actualZipBytes);
// 核对 preview；本机已有同一项目时，必须有明确的替换选择。
const saved = await restore.commit({replaceExisting: false});
// 也可以 restore.cancel()；cancel 不写入项目。
```

预览返回的对象与待写入状态分离。修改预览文字不会改变将要保存的原件或档案。`commit` 使用预览时实际读取的 `storageRevision`，不从调用方接受任意预期版本来绕过并发检查。

## 深化审阅报告

项目工具栏中的“下载深化审阅报告”生成不依赖网络资源的 HTML；在浏览器打开后可打印为 PDF。报告包含：

- 原始委托、项目资料目录、逐条需求及确认范围。
- 已登记条件、未知值、规范版本与适用性、对标依据、设计决策。
- 12 个计划域及协调任务的依赖、阻塞、预期成果和现有复核，包括精装修和节能与低碳。
- 已保存计算的输入、单位、来源、方法、结果、适用范围与历史状态。
- 参考模型分析、CAD 接收约定及尚需完成的项目。

报告区分当前来源编号、历史编号、未来或无效编号和教学样例。旧记录只有来源修订、没有项目 ID 时，明确记录关联仅来自工作区，不把数字相同当作身份或真实性证明。报告生成不调用模型、不运行原生 CAD，也不把保存的计算改写成新的独立执行。

```js
import {createProjectReviewReport} from './dist/core/project-review-report.js';
const {html, summary} = createProjectReviewReport({dossier, calculations, exchange, cad});
```

Agent 可以使用已有 CLI：

```bash
node scripts/agent-tools.mjs inspect project.review.report
node scripts/agent-tools.mjs run project.review.report --input review-input.json
node scripts/agent-tools.mjs run project.review.export.html --input review-input.json --output project-review.html
```

HTTP 使用已有 `POST /api/agent/tools/project.review.report` 或 `project.review.export.html`，请求为 `{"input":{...}}`，遵守原有身份、请求大小和公共调用额度。CLI/API 不接受完整浏览器状态中的附件字节作为报告输入；只传上述四个字段。

两个 HTTP 工具均返回 JSON 包装：`project.review.report` 的 `result` 为 `{html, summary}`，`project.review.export.html` 的 `result` 为 HTML 字符串。调用者需要提取该字符串保存；CLI 的 `--output` 直接写出 HTML 文件。

报告限制以 `PROJECT_REVIEW_REPORT_LIMITS` 为准：最多 200 条计算，单条 1 MiB、计算合计 12 MiB、交换模型 32 MiB、CAD 约定 16 KiB，生成的 HTML 最多 32 MiB。既有 CLI 还限制整体输入 JSON 为 2 MiB；HTTP 请求为 1 MiB，代理响应为 16 MiB。完整资料包与报告使用不同限额，能够恢复的较大项目不保证能通过所有报告入口一次导出。报告超限会明确报错，不会裁掉历史记录后称为完整报告。

## 验证范围

核心回归覆盖 ZIP 真正往返及独立压缩生产者、损坏与绑定冲突、原始字节、源版本时效、安全 HTML 和明确限额。恢复控制器回归使用 IndexedDB 事务实现，覆盖预览取消、并发新建/修改、保存失败、明确替换和重入。报告通过真实 CLI 文件输出及同一个 HTTP 工具分派器调用，检查实际文件长度和摘要。

这些验证不替代实际浏览器、客户原生模型、商业 CAD 接收软件或工程专业验收。发布记录分别说明当次已执行的环节。
