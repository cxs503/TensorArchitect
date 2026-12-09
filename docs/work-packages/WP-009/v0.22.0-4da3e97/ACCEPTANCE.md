# v0.22.0 / 4da3e97 实际发布与只读验收回执

本回执确认 PR #40 项目连续工作与 PR #41 当前 BIM 结构任务、同版阶段交付已经进入正式站点。最终线上检查于 **2026-12-09 15:35（北京时间）**完成。证据中的原始机器时间使用 UTC。

| 身份 | 实际值 |
| --- | --- |
| 站点 | <https://tensorarchitect.cxs503.workers.dev> |
| 软件版本 | `0.22.0` |
| 已部署源码 | `4da3e97079ff80b4c160a9967cfc2596da2c3c4d` |
| Release ID | `bd768ecd-a77d-4f2c-ac20-e45fe7fa9e22` |
| 主线 CI | [48249460423](https://github.com/cxs503/TensorArchitect/actions/runs/48249460423)，六个作业全部成功 |
| CI 发布包 | artifact `16257383522`，SHA-256 `dbecb6c08516815280773e1049a38b64b597e54e460e95af0d571549932c7305` |
| 集成记录 | [PR #40](https://github.com/cxs503/TensorArchitect/pull/40)、[PR #41](https://github.com/cxs503/TensorArchitect/pull/41) |

机器可读汇总与逐文件摘要见 [acceptance.json](acceptance.json)。本目录是后续保存的发布验收证据，**不是新的 Worker 发布**；文档提交与已部署源码分别记录。源码下载包对应上表的固定提交，不含在部署后才写入的本回执。

## 1. 实际通过的检查

| 检查 | 结果 | 证据及准确范围 |
| --- | --- | --- |
| 精确源码 CI | 1,594 Node 测试、53 浏览器检查通过；六个作业成功 | [CI 记录](ci-execution-summary.json)。浏览器分组为 21 项连续工作、9 项模型、13 项资料/照片、10 项结构/阶段交付。专业验收仍限于各测试声明的输入和方法。 |
| 正式发布包 | 812 项资产、10 个发布文件校验和、两个原生 workerd 启动检查通过 | [成品身份](prepared-artifact.json)、[源码包审计](source-ci-audit.json)。812 项是包内资产核验数量，并非全部逐个在线请求。 |
| 线上 Worker | 两项实际下载的模块字节均匹配该 CI 包 | [实际 Worker 摘要](actual-worker-hashes.json)、[验收结束部署观察](deployment-after-acceptance.json)。不只核对声明的环境变量。 |
| 首页与执行状态 | 12 / 12 通过 | [浏览器记录](agent-runtime-live.json)。1440、768、390、320 像素宽度导航与控件；本机目标草稿恢复；未配置执行器不能提交任务。 |
| 项目连续工作与源码入口 | 6 / 6 通过 | [项目浏览器记录](../../WP-002/v0.22.0-4da3e97/project-continuity-live.json)。通过实际 UI 建项目，六区携带身份；保留未应用输入并跨页/刷新恢复；同名项目各自独立；可见源码链接完整。 |
| 只读 HTTP | 64 / 64 通过，63 次 GET/HEAD | [HTTP 复验](live-readonly-recheck.json)。49 个选定静态路由逐字匹配；公开访客、安全头、原生 DWG 条件响应 CSP、四个状态端点和固定运行诊断通过。 |
| 正式站点源码下载与恢复 | 四个下载文件逐字匹配；实际完整恢复通过 | [下载观察](source-download-observation.json)、[在线源码审计](source-online-audit.json)。含主包、全部配套包、分发清单、恢复说明。 |
| 重复恢复 | `already-restored`，无改写 | [幂等恢复](source-online-idempotence.json)。1,193 个文件、60 个目录的内容、集合、mtime/ctime、inode 和权限均保持不变。 |

上述不同检查有交叉覆盖，不合并成“全部工程能力通过”的总数。线上浏览器使用新上下文和公开合成本机数据；允许的网络方法只有 GET/HEAD。没有生产云工作区/不可变历史写入，没有远程模型或任务调用。打开已有公开样例页可能执行该页面原有本机演示计算，不将其计为用户真实工程验收。

## 2. 两项部署的实际身份

| Worker | 版本 ID / 流量 | 实际模块字节 / SHA-256 |
| --- | --- | --- |
| `tensorarchitect-missions` | `c2d36700-cda6-4d7c-9707-52032123dcd9`，版本 20，100% | 2,055,389 / `053952f022217b35b25cfee25ebbae74de8c487a4cf79ebc516001d570b332e7` |
| `tensorarchitect` | `7a1241ac-cd8d-468c-bc6f-3a77b186f74a`，版本 18，100% | 1,180,594 / `a6213f08cde264c1dc5df7e4e7c2af7f28121d4832b16c07539f11e1d935cb1b` |

只读部署观察记录的创建时间分别为 07:21:29 UTC 与 07:22:13 UTC，任务 Worker 在前、前端在后。验收前后均为同一源码及版本。原始 [部署观察](deployment-observation.initial.json) 保留当时 `liveAcceptancePending:true`；本汇总及最终观察补充其后实际通过的结果，不覆盖历史记录。

早先 `601b1d2` / PR #40 成品经过 CI 校验并暂存了 82 项资产。编排会话恢复时主线已经包含 PR #41，两个 Worker 均指向较新的 `4da3e97`。后续验收因此全部改用当前实际包；没有把较早准备说成部署成功，没有再次部署旧包。本验收阶段只读取当前部署，不能声称重新执行了这些 Worker 上传。

公开访问仍可用；执行诊断实际为 `503 / unconfigured / executed:false`，`modelInvoked:false`、`persistenceAccessed:false`。既有 Dynamic Workers 账户限制没有变化，未改计费或以其他执行器代替。

## 3. SCN-015 的完整证据链

| 成品 | 实际字节数 | SHA-256 |
| --- | --- | --- |
| `TensorArchitect-v0.22.0-source.zip` | 13,765,663 | `2342e130f033d699dc9bf8dbe0000262369c2038576720084669480c8b210a6a` |
| `TensorArchitect-v0.22.0-source-vendor-001.zip` | 17,803,098 | `34a3df57c2da0cbe2b41cc549fc66db18ea64f47db7444c5776c264db8899f33` |
| 分发清单 | 717 | `3351f62e06929fe678a5dce20d6d4269a76340c1acfe3a225bcc5765a39a14b2` |
| 恢复说明 | 2,485 | `1619f63ab23cd9f3fa02410d7d5b859795786bcaf4edbd39e8b36f3510d9246a` |

两个 ZIP 均低于原 25 MiB（26,214,400 字节）门禁。实际解包包含 1,192 个清单文件及清单本身，共 75,163,972 字节；10 个治理文件和两项归档/恢复脚本逐字匹配固定 Git 提交。所有成员、CRC、大小和摘要均检查，许可证、来源记录及 11,414,671 字节原生 DWG 对应源码仍保留。

实际网页 `facade.html` 的“方法与验证”区域列出主包、全部配套包和恢复说明，浏览器取得的分发清单及说明与正式包相同。ZIP 的真实下载、完整离线重组和再次恢复由独立记录覆盖。原来的 22 项归档回归（含负向用例）及既有 CI 保持不变，缺包、篡改、重复路径、链接、路径逃逸和目标冲突等仍拒绝恢复。

`source-online-audit.json` 与 `source-online-idempotence.json` 保留各自执行时尚待其他分项的标志；不能单独将任一份报告解释为全部场景通过。此回执把完成后的下载、恢复、重复恢复和可见入口证据合并，**仅将 SCN-015 的三条既定验收标为 verified**。WP-009 的云端权限、协作、备份和可恢复执行仍未整体完成。

## 4. 失败保留与检查器修正

1. PR #40 最初两个 CI 运行总体失败；其 1,558 项 Node 测试通过不代替整个 CI 成功。原记录与浏览器同步修正仍见 [CI 修正说明](../../WP-002/ci-validation-corrections.json)。修正后的 PR/push CI 和后续主线 CI 均成功。
2. 项目线上浏览器首次执行在等待本机修订时失败。实际 UI/IndexedDB 已保存，检查器的异步谓词被提前当作就绪，得到 `false` 后读取修订字段。改为在外层有界轮询中等待 `page.evaluate` 的实际结果，身份、完整草稿、修订和摘要判据不变。所有初始、诊断和中间报告保留在 [WP-002 本次目录](../../WP-002/v0.22.0-4da3e97/)，最终报告另存。没有为通过检查修改已部署产品。
3. 首次 HTTP 检查错误地要求普通首页 200 响应必须包含 ETag；实际正文大小和摘要已与 CI 一致，传输层没有返回该头。保留 [初始失败](live-readonly.initial-failure.json)。复验对普通响应强制比较实际正文，有 ETag 时必须匹配；原生 DWG 条件请求仍严格要求 304 与原 CSP，实际四项均通过。

## 5. 复现与后续边界

本次最终通过记录使用的只读检查器按原字节保存在本目录的 [HTTP 脚本](scripts/validate-live-readonly.py)、[在线源码审计脚本](scripts/audit-source-distribution.py) 及 [项目浏览器脚本](../../WP-002/v0.22.0-4da3e97/scripts/validate-project-live.mjs)。所存源码审计脚本对应 `source-online-audit.json` 的执行摘要；较早 `source-ci-audit.json` 记录另一版审计器摘要，其当时脚本没有单独归档，不把最终脚本称作两次执行的相同字节。最终在线审计再次核对同一完整 CI 包，并实际恢复从正式站点下载的文件。

各脚本 `--help` 说明所需精确发布包、来源提交、浏览器和新输出路径；原报告保留真实临时路径、命令及时间。首页检查使用固定源码中的 `scripts/validate-agent-runtime-live.mjs`。源码恢复实际使用下载包内与 Git 匹配的 `scripts/source-restore.py`，不是用另造的恢复器代替。

项目索引及本机草稿通过本次范围检查；完整跨设备同步、Mission 全流程身份、所有历史成果迁移、完整结构和机电施工深度、全部变更传播、接收软件及专业签审仍需各自验收。SCN-014、SCN-016、SCN-017 保持其原声明的局部范围，各大工作包保持 `in-progress`。

私有原件接收已有进展，其原件、对象、单位/编码/块语义、版本对齐和工程结果继续在授权私有工作区中处理。公开 CI 日志中的旧 `realProject` 等生成状态属于该构建记录，不能用于否定私有接收，也不能用于证明实际工程已经通过。下一步沿主规划第 15 节推进原生资料语义对齐及实际来源绑定的模型和专业深化，不重复已完成的下载和本轮集成。
