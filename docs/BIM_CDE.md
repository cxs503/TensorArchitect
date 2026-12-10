# 团队云端与持久任务

## 部署接口

`server/cde-service.js` 提供 `handleCdeRequest(request,env)` 和 `consumeCdeJobs(batch,env)`。HTTP 入口必须先经过可信身份网关，再将 `/api/cde/*` 路由到服务。服务只接受网关已验证的 `oai-authenticated-user-id`，同时检查同源请求；不能在公开 Worker 中直接信任客户端自行填写的身份头。

所需绑定：

- `DB`：D1，应用 `drizzle/0001_bim_cde.sql`；使用 D1 小模型存储时还须应用 `drizzle/0002_bim_d1_blobs.sql`。
- `BIM_BUCKET`：可选私有 R2。已绑定时优先保存新模型和计算结果；未绑定时使用真实 D1 私有分块存储，不要求先开通 R2。
- `BIM_JOBS`：可选 Queue producer，消费者调用 `consumeCdeJobs`。缺少队列时任务保留 `queued/unconfigured`，不会报告已经执行。

本模块不改变 Access 登录策略，不创建资源，也不自动迁移生产数据。现有单所有者 Access 配置如要开放团队成员，需要对应配置允许的身份范围；数据库成员角色不能绕过入口身份验证。

## 已实现路径

| 路径（前缀 `/api/cde`） | 方法 | 行为 |
|---|---|---|
| `/status` | GET | 身份、绑定、迁移和队列配置状态 |
| `/workspaces` | GET / POST | 当前成员可见空间 / 创建所有者空间 |
| `/workspaces/:wid/members` | GET / PUT | 成员及角色；仅所有者可变更 |
| `/workspaces/:wid/models` | GET / POST | 模型目录 / 新建不可变版本 |
| `/workspaces/:wid/models/:mid` | GET / PUT | 校验摘要后读取 / 以 `expectedRevision` 更新 |
| `/workspaces/:wid/models/:mid/versions[/N]` | GET | 历史列表 / 读取指定版本 |
| `/workspaces/:wid/models/:mid/issues` | GET / POST | 版本绑定议题；修改须有 `expectedIssueRevision` |
| `/workspaces/:wid/models/:mid/issues/:iid/versions` | GET | 不可变议题修订 |
| `/workspaces/:wid/audit` | GET | 不可变审计事件 |
| `/workspaces/:wid/jobs` | GET / POST | 持久任务目录 / 提交指定模型版本检查 |
| `/workspaces/:wid/jobs/:jid` | GET | 实际任务状态 |
| `/workspaces/:wid/jobs/:jid/result` | GET | 只有完成后才读取校验过的结果 |
| `/workspaces/:wid/jobs/:jid/dispatch` | POST | 重投递尚未执行的 queued 任务 |
| `/workspaces/:wid/jobs/:jid/cancel` | POST | 使用 `expectedRevision` 请求取消 |

模型、空间、审计等主要列表提供 `limit`、`cursor`、`nextCursor` 和 `truncated`。成员最多 200 人、每模型议题最多 500 条、每模型不可变版本最多 1000 个、工作空间排队/运行中任务最多 50 个；达到限额时明确拒绝且不删除历史。R2 单版本最多 16 MiB，D1 分块模式最多 4 MiB；HTTP 在解析前按实际后端上限计数。`/status` 的 `storage` 返回 `r2` 或 `d1-chunked`，并返回实际 `maxSnapshotBytes` 与 `storageLimits`。

D1 模式的总容量、日增长和对象数受到独立配额限制，部分上传也占预留容量，超限时明确返回 507。完整数值、原子清单提交、恢复与 R2 扩容行为见 [D1 小模型存储](BIM_CDE_D1_STORAGE.md)。

## 角色与并发

- `owner`：管理成员，并拥有全部项目操作能力。成员接口不能改写所有者。
- `editor`：保存模型、管理协调议题、提交或取消检查任务。
- `reviewer`：读取模型、管理议题、提交或取消检查任务。
- `viewer`：读取当前工作空间模型、议题、版本和结果。

更新成员角色必须带该成员已读取的 `revision`；改变议题必须带 `expectedIssueRevision`。完全相同的议题同步是幂等的。角色会在模型/议题 SQL 提交条件中再次检查，上传期间撤销编辑权不会导致提交越权。

## 一致性与内容校验

1. 规范化模型并计算实际 UTF-8 字节的 SHA-256。
2. 私有对象键为 `cde/<workspace>/models/<model>/<sha>.json`。R2 使用条件写避免覆盖；D1 使用不可变块和完整性验证后的原子清单提交。
3. 一个 D1 batch 内以 SQL CAS 更新模型 head、插入不可变版本、记录审计。任一 SQL 失败整体回滚。
4. 每次读取私有对象都校验长度和摘要。缺失、尚未完成或损坏的对象不会作为正常模型返回。

对象字节提交与模型 head 提交分为两个阶段，即使二者都在 D1 中也保持同一协议。若字节写入后 SQL 失败或 CAS 竞争落败，可能留下未被版本引用的内容对象。服务不会删除它，以免误删并发成功提交所引用的相同内容；运维回收需要核对所有引用与预留计数，当前未提供自动回收接口。HTTP 503 表示操作未确认，客户端应保留本地数据并读取云端状态，不应假设成功或失败。

历史恢复通过读取指定旧版本，再以当前 head 的 `expectedRevision` 保存为一个新版本，原历史保持不变。模型 JSON 下载是可校验备份；跨账号恢复应先通过目标工作空间权限。

## 任务执行

任务记录绑定 `modelRevision` 和对应不可变内容。队列消息只携带工作空间/任务 ID。消费者通过 SQL 获得 5 分钟租约；重复投递不会同时发布两个结果，过期租约可被新的消费者接管。发布结果时重新核对租约、取消状态及摘要。

从团队库打开模型时，标签页会按本机文档记录本次看到的云端模型及修订。重新进入团队项目后，页面先检查成员身份和可访问空间，恢复原修订作为下次保存的比较条件。编辑历史版本会创建独立本机副本。

作业提交支持可选的 requestId。相同空间、成员和编号对同一模型版本的重提返回先前作业。重用编号提交其他模型或版本会产生冲突。团队项目页面在当前标签页保存尚未取得回执的编号，收到回执后才释放，以支持断线重连及刷新。已排队但投递未完成时可使用已有作业的重新投递操作。作业列表和下载结果带有查询时的模型最新版本，历史结果保留原输入版本和摘要。

实际实现的 `bim-checks` 调用原生几何检查程序，限额为 50,000 对和 1,000 条结果。检查被截断时保留原有 `truncated` 结果，任务执行结束不代表全模型检查通过。外部 IFC 参考网格没有被此原生凸体检查覆盖，结果中显式标识 `externalReferenceModelsChecked:false`。

排队任务可直接取消；运行中的任务设置取消标志，消费者在返回及提交前检查，取消后的计算结果不会发布。当前同步几何计算不会在任意 CPU 指令中间中断。计算异常保存 `failed` 与错误代码；超过实际存储大小或明确配额的结果也记录失败。暂时性存储/SQL 异常留给队列重试。没有实际计算时不会产生成功结果。

## 实际验收

`node --test tests/cde-service.test.mjs` 使用真实 SQLite 执行生产 SQL，以及实际文件读写实现 R2 兼容条件操作。当前 13 项测试覆盖角色隔离、上传期间权限变更、CAS 并发、SQL 回滚、摘要损坏、对象缺失、部分上传、议题版本、真实检查计算、队列未配置、投递失败、取消、租约接管和失败状态。

`node scripts/validate-cde-service.mjs` 另外验证文件数据库和对象存储关闭/重新打开后的恢复、历史读取、指定旧版本检查，以及独立修改存储字节后的摘要拒绝。实际结果写入 `bim-cde-validation.json`。

`node --test tests/cde-d1-storage.test.mjs` 的 10 项专项测试覆盖 4 MiB 实际字节、64 块读写、部分上传与恢复、并发幂等、原子配额、日增长限制、损坏拒绝、R2 扩容保留旧 D1 版本，以及完全不配置 R2 的团队保存、历史、真实任务和文件数据库恢复。`node scripts/validate-cde-d1.mjs` 产生独立持久化验收报告 `bim-cde-d1-validation.json`。

这些证据验证应用行为和持久化契约。生产 Cloudflare 身份、D1/R2/Queue 绑定、跨设备访问和恢复仍须在实际部署后执行，不能由本地测试替代。

官方 API 依据：

- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://developers.cloudflare.com/r2/api/workers/workers-api-reference/
- https://developers.cloudflare.com/queues/configuration/javascript-apis/
