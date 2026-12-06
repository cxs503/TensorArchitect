# 建筑项目保存、版本与恢复

适用版本：TensorArchitect 0.8.0。本文描述已实现的建筑项目库及云端接口，不把本地自动化测试等同于生产账户的云端验收。

## 1. 保存范围

建筑工作台使用 IndexedDB 保存多个独立建筑文档。文档内容是现有 `tensorarchitect-building` 项目：场地、建筑、楼层、空间任务、空间、墙、门窗、控制值、外观、来源、协调问题、命名版本和设计调用记录。库文档 ID 与建筑模型内部的 `project.id` 分离，因此同一个 JSON 可以导入为多个互不覆盖的本机项目。

构成研究页和立面专项页仍有各自的数据格式及存储流程；本次没有把它们的全部工作状态迁移进建筑项目库。建筑提取的立面仍是独立专项快照，不自动回写建筑模型。

| 内容 | 保存位置 | 恢复方式 |
| --- | --- | --- |
| 当前建筑文档 | 本机 IndexedDB | 项目库打开；刷新后按文档 ID 读取 |
| 每次成功提交的完整建筑修订 | 本机 IndexedDB 不可变修订 | 恢复为新修订，或从其他项目历史另开副本 |
| 建筑项目内的命名版本 | 建筑项目 JSON | 在“版本与交付”恢复；随项目文件导出 |
| 未应用输入及无效表单值 | 按文档与标签 ID 分开的本机草稿 | 同标签重开恢复；过期草稿另开恢复副本或下载原文 |
| 旧存档、导入原文、切换前恢复备份 | 本机原始备份 | 项目库下载原文 |
| 主动提交的云端快照及历史 | Sites 绑定的 D1，按登录用户隔离 | 打开本机副本；云端历史另开独立本机项目 |

“保存文件”下载当前完整建筑项目 JSON，包含该 JSON 内的命名版本和设计记录。它不打包整个 IndexedDB 项目库，也不包含库的全部自动修订、输入草稿、其他文档或全部云端历史。重要阶段可同时保留项目 JSON 和协调交付包；需要的其他历史修订可先恢复为独立文档后下载。

## 2. 本机保存事务

实现位于 `dist/core/building-library.js`，界面保存队列位于 `dist/core/building-session.js`。

每次保存先规范化完整项目，并验证它能在共同文件大小限制内导出。随后在一个 IndexedDB `readwrite` 事务中读取当前库修订号，检查 `expectedRevision`，写入不可变修订、修订索引和文档当前指针。只有事务的 `complete` 事件到达后，调用才返回成功。

写入失败时该事务整体中止，不留下“当前指针已变、历史还没写好”的状态。保存队列保留最新的内存输入，显示失败并提供下载、重试或另存副本。它不会把内存对象变化当成已落盘，也不会用临时内存存储假装 IndexedDB 可用。

文档和修订索引与正文分开保存；列出项目、历史或备份不会读取全部大型正文。读取具体项目时，在读取事务结束后核验 SHA-256、UTF-8 字节数、索引一致性和严格项目格式。异步哈希不在活动的 IndexedDB 事务中执行。失败返回 `CORRUPT_STORAGE`，不覆盖原记录。

界面将本标签的模型保存串行排队，等待中的连续输入可以合并为最新一次提交。切换项目等待队列完成；迟到的旧保存不能写进随后打开的另一文档。即使本标签没有待写输入，外部修订冲突后的“重试”也会重新核对库修订，不直接把过期内容标为已保存。

### 两个标签编辑同一文档

两个连接读取修订 5 后各自编辑，只有先完成事务的一方能够写入修订 6。另一方用 `expectedRevision: 5` 保存时得到 `REVISION_CONFLICT`，其中包含当前修订和经过校验的当前项目。

界面保留本地输入，允许另存独立副本，或者先备份当前输入再读取最新修订。重试仍遵守原子版本检查，不会强行覆盖另一标签。BroadcastChannel 和窗口重新获得焦点时的检查提供变化提示；真正的并发保护由数据库事务负责。

## 3. 三种版本号

| 名称 | 含义 |
| --- | --- |
| 模型 `project.revision` | 建筑模型自身的设计版本 |
| 本机库 `record.revision` | 该本机文档成功提交的递增修订号，用于本机并发检查 |
| 云端 `record.revision` | 该云端文档成功提交的独立递增修订号，用于云端并发检查 |

三者不能混用。例如，模型版本 37 首次上传时，云端修订仍为 1。

本机自动修订是完整项目快照。恢复历史内容会创建新的库修订，不修改被恢复的旧修订。库目前不自动清除这些修订；如果容量不足，新写入明确失败，既有版本保持不变。

项目 JSON 内的命名设计版本最多 20 个。第 21 次保存会拒绝并解释上限，不再静默删除最早版本。命名设计版本的恢复采用项目内核既有语义：恢复设计状态，同时保留当前的协调问题、设计调用记录和版本列表，并清除几何已复核标记。需要恢复某一时刻全部项目内容时，应使用项目库的完整修订。

界面的单步撤销仍是当前编辑会话的内存历史；刷新后的恢复依靠项目库修订，而不是假定撤销栈仍存在。

## 4. 旧存档、损坏内容与输入草稿

### 旧单槽迁移

旧 `localStorage` 项目通过 `migrateLegacy(raw, {source})` 迁移。来源与原始文本的摘要确定迁移 ID。在同一个 IndexedDB 事务中保存原始文本备份和首次有效文档/修订。

两标签同时启动也只会创建一次。再次看到同一份旧文本时，返回迁移后文档的当前修订，不会用旧内容覆盖用户后续编辑。旧 `localStorage` 原文不删除、不改写。损坏 JSON 或不符合格式的内容只产生可下载原始备份及错误，不被备用样例覆盖。

如果首选库文档未通过内容校验，界面保留坏记录并尝试打开独立恢复文档。项目库可以查看任意文档的历史，把仍可读取的历史修订另开为恢复副本。单条记录损坏不应被解释为可以重写原记录。

### 未应用输入

草稿保存原始文本，包括暂时不符合模型格式的数值；只有应用表单后才进入项目规范化流程。草稿不创建模型修订。

允许的内容为四个固定表单：对象属性、任务书、控制值和来源复核；另含未应用项目名称、设计指令、追加意见、选中对象和楼层。字段名严格限定，额外属性、原型属性及凭据字段被拒绝。对象属性草稿必须包含原先选中的对象，防止重开后写到默认选中的其他空间。

项目名称恢复草稿允许保留空串、空白或至 2,000 字符的无效原文；正式模型仍遵守 120 字符等项目规范。界面保留未应用名称穿过重新渲染，并在应用操作中与其他表单一起验证。

输入按约 400 ms 的延迟写入草稿。文档切换会等待草稿写入及异步恢复。页面隐藏时也尝试写入；仍有未落盘模型或草稿时使用离开提示。浏览器突然终止进程不能由离开事件保证最后一次输入完成，因此状态始终以实际事务结果为准。

草稿记录其 `baseRevision`。与当前修订不一致时不直接套用；可从其原修订另开恢复副本。异步读取草稿期间如果已有新输入，迟到内容也不会直接覆盖界面。遇到新的输入需要替换旧草稿时，先保留旧草稿原文备份，再保存新草稿；同一个待恢复对象在当前会话内只归档一次。

## 5. 大小边界

| 对象 | 限制 | 超限行为 |
| --- | --- | --- |
| 建筑项目 JSON / 本机库单快照 | 32 MiB，即 33,554,432 UTF-8 字节 | 文件导出/入库明确失败，保留当前项目和既有存档 |
| 云端单快照正文 | 1,900,000 UTF-8 字节 | HTTP 413，继续保留本机项目及文件恢复能力 |
| 云端请求正文 | 快照上限加 65,536 字节 | 按实际读取的流字节计数，超限中止读取 |
| 单份未应用草稿 | 256 KiB，即 262,144 UTF-8 字节 | 拒绝新草稿，不覆盖上一份已保存草稿 |

本机快照同时检查规范化后的实际导出 JSON，避免“数据库里能保存、漂亮打印成项目文件却无法重新导入”的不一致。字节限制按 UTF-8 计算，不把汉字数量等同于字节数。

云端上限独立于本机上限。Cloudflare D1 的最大行/字符串为 2,000,000 字节，1,900,000 字节正文给名称、身份、时间、哈希等行元数据预留空间。[D1 官方限制](https://developers.cloudflare.com/d1/platform/limits/)

原始恢复备份可以保存未经解析的文本；它仍受浏览器的实际容量限制。容量不足时返回失败，不宣称原始备份已完成。

## 6. 云端事务和身份

`server/project-service.js` 提供云端接口。Sites 部署声明 `d1: "DB"`，由平台提供 D1 绑定；公开源码下载不包含具体 Site 身份或运行时凭据。`db/schema.ts` 为 schema，`drizzle/` 保存生成的 SQL、journal 和 snapshot。

迁移只定义表、索引与约束。请求处理器不建表、不执行 schema 迁移。每次 `prepare()` 只含一条 SQL；多条写入通过 D1 `batch()` 放进同一事务。相关平台语义见 [D1 batch 文档](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)。

创建同时插入当前文档和修订 1。更新使用 `WHERE id = ? AND owner_id = ? AND revision = ?` 的条件 UPDATE，随后仅当 UPDATE 实际更改一行时插入历史；当前结果也在同批次读取。历史插入失败会使当前文档更新一起回滚。

服务信任 Sites 服务端注入的 `oai-authenticated-user-id`，不使用邮箱作为所有权键，也不从请求 JSON 接受 owner。缺失身份返回 401；有跨站 Origin 或 `sec-fetch-site: cross-site` 时返回 403。所有当前文档、列表及历史查询都带 owner 条件；其他用户的文档返回 404。这个身份约定依赖 Sites 的可信入口，本地测试构造的身份 header 只用于测试隔离逻辑。

缺少 DB 绑定、迁移尚未就绪或数据库异常返回 503。`status` 会实际查询当前表和修订表，不仅检查变量是否存在。错误响应不泄露数据库异常正文或 SQL。所有响应使用 `cache-control: no-store`。

保存云端是显式动作；本地自动保存不等于云端自动同步。网络超时意味着提交结果可能未知，客户端不会自动重复 POST；应先刷新云端项目及修订确认结果。打开云端当前项目会创建本机副本并记录云关联；打开云端历史会创建独立本机项目，不自动回滚云端。

## 7. API 契约

### 本机库

```js
const library = await openBuildingLibrary();
const record = await library.create(project); // 独立库文档 ID
const next = await library.save(record.id, changedProject, {
  expectedRevision: record.revision,
});
await library.restore(record.id, 1, {expectedRevision: next.revision});
```

| 方法 | 返回 / 行为 |
| --- | --- |
| `list()` | 文档元数据数组，更新时间降序 |
| `get(id)` | 校验后的 record，不存在为 `null` |
| `create(project, {name?})` | 新文档 record，库修订 1 |
| `save(id, project, {expectedRevision, reason?})` | 成功提交后的新 record |
| `revisions(id)` | 修订元数据，修订号降序 |
| `getRevision(id, revision)` | 校验后的历史 record 或 `null` |
| `restore(id, revision, {expectedRevision})` | 新修订 record，保留旧历史 |
| `backupRaw(raw, {reason, source?})` | 原始备份 ID |
| `listBackups()` / `getBackup(id)` | 备份元数据 / 校验后的原文备份 |
| `migrateLegacy(raw, {source?})` | `{record, backupId, error?}` |
| `getCloudBinding(id)` | `{id, revision, sha256?}` 或 `null` |
| `setCloudBinding(id, binding, {expectedRevision?})` | 只修改关联；不创建模型修订 |
| `saveDraft(documentId, tabId, draft)` | 提交后的草稿记录 |
| `getDraft(documentId, tabId)` | 草稿或 `null` |
| `deleteDraft(documentId, tabId)` | 完成后返回 `true` |
| `close()` | 关闭本机数据库连接 |

record 的主要字段是 `id, revision, name, project, createdAt, updatedAt, bytes, sha256`；本机还包含 `projectRevision` 和可选 `cloud`。冲突异常为 `code: "REVISION_CONFLICT"`，包含 `expectedRevision, actualRevision, current`。

### 云端

| 路由 | 请求正文 | 成功结果 |
| --- | --- | --- |
| `GET /api/projects/status` | — | `{configured, available, maxSnapshotBytes, …}` |
| `GET /api/projects` | — | `{projects, truncated}` |
| `POST /api/projects` | `{project, name?}` | `201 {record}` |
| `GET /api/projects/:id` | — | `{record}` |
| `PUT /api/projects/:id` | `{project, expectedRevision}` | `{record}` |
| `GET /api/projects/:id/revisions` | — | `{revisions, truncated}` |
| `GET /api/projects/:id/revisions/:rev` | — | `{record}` |

云冲突为 `409 {error: {code, message, expectedRevision, actualRevision}, current}`；其他失败使用 `{error: {code, message, …}}`。主要状态还包括 400 请求无效、401 未登录、403 Origin 拒绝、404 不存在或不属于当前用户、413 超限、415 非 JSON、422 项目不符合规范、503 存储未配置/未就绪/保存结果未确认。

云端列表单次最多返回 1,000 项，并以 `truncated` 标明截断。当前界面没有云列表分页；历史仍可按已知修订号读取。

## 8. 已执行验证与生产边界

本地验证使用 Node.js 24；先以 `npm ci` 安装 `package-lock.json` 中固定的开发依赖。2026-12-06 对本模块相关的三份测试实际执行：

```sh
npm ci
node --test tests/building-library.test.mjs \
  tests/building-session.test.mjs \
  tests/project-service.test.mjs
```

结果为 **38 项通过，0 项失败**：

- 项目库 15 项：双连接 CAS、最终写入失败后整体回滚、独立文档、重开与恢复、并发迁移幂等、损坏原文、哈希异常、云关联防回退、较大本地快照、原始备份、草稿隔离与名称原文边界。
- 保存队列及云客户端 15 项：延迟提交、合并等待输入、失败保留与重试、冲突另存、迟到读取、无待写输入时的过期修订重试、读取最新前先备份、备份失败阻止切换、401/409、非 JSON、网络及流式响应超时。
- 云服务 8 项：真实 SQLite 执行生成迁移及生产 SQL，验证创建、并发条件更新、不可变历史、失败回滚、所有权/Origin/身份、未配置和未迁移状态、格式及字节限制。

IndexedDB 自动化使用 `fake-indexeddb` 的事务实现；SQL 自动化使用 Node 24 的 `node:sqlite`，没有用 Map 模拟 SQL。数据库触发器故意使历史 INSERT 失败，确认前面的当前文档 UPDATE 也被事务回滚。重复运行 Drizzle 生成器确认没有未生成的 schema 变化。

这些结果证明测试范围内的存储和接口行为，不证明某次生产云端写入已经发生。实际浏览器的交互验收应由对应版本的浏览器记录说明；既有 v0.7 或其他源码哈希的浏览器记录不替代本版本验收。

发布后的云端验收仍需在正式 Sites 地址、真实登录身份与已迁移的 D1 上执行：读取 status；创建项目；再次读取并核对内容与哈希；条件更新并读取历史；用过期修订确认 409；重新进入会话并打开云端项目。用户隔离的生产验证需要两个实际账户，不得从单账户正常保存推断已经完成。

如果生产入口停在登录或身份不可用，应明确保留该验收项为未完成；部署成功、SQL 单测通过或本机保存成功都不能替代登录后的云端保存证明。
