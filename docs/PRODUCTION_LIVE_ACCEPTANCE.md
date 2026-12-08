# 生产环境浏览器验收

本页提供独立的实际 HTTPS 验收入口，并保留已完成的生产只读验证和隔离云写入验证记录。

## 运行条件与范围

执行脚本为 `tests/manual/production-live-browser.mjs`。提供一个不存在的输出目录、明确的 HTTPS origin 和本次发布的 `deployment-manifest.json`：

```bash
EXPECTED_MISSION_WORKER_SHA256='替换为本次发布的64位SHA256' \
node tests/manual/production-live-browser.mjs \
  /tmp/tensorarchitect-live-new \
  https://tensorarchitect.cxs503.workers.dev \
  /tmp/deployment-manifest.json
```

Playwright 与 Chromium 须已安装；可通过 `PLAYWRIGHT_MODULE`、`CHROMIUM_EXECUTABLE_PATH` 或 `CHROMIUM_MODULE` 选择环境。受管执行器如通过已有代理联网，可显式提供无凭据的 `LIVE_QA_PROXY_URL`。浏览器须信任该执行器已经提供的代理 CA；脚本不关闭 TLS 验证，并过滤浏览器分发包中关闭网页安全、站点隔离及强制单进程的参数。脚本阻止跨来源请求及所有网页写请求。只使用公共合成算例，不提交实际委托资料、不调用模型、不新增云端项目。

验收包括匿名直接访问、两独立访客 Cookie、精确线上版本、后台 sourceRevision 与编译 Worker 摘要、工具目录、18 项实际任务和六项独立断言、改参失效与重算、缺参补录、本机 IndexedDB 恢复、390px 布局及真实交付 ZIP。实际加载的静态响应逐一与冻结发布清单核对 SHA-256；开始和结束的版本必须一致。报告不记录 Cookie 值。

两访客 Cookie 不同只能证明身份发行分离，**不能替代云数据隔离、历史版本恢复或并发冲突验收**。本脚本当前不执行云写入测试。图纸完整性和校验值也不代表工程规范整体合规、原生 CAD 视觉验收或施工批准。

## 独立 GitHub Actions

`.github/workflows/production-live-qa.yml` 仅由 `feature/production-live-qa-v019` 分支的相关文件 push 触发，不修改既有 `verify.yml`、应用构建或部署资源。

`tests/manual/production-live-target.json` 显式登记 origin、release tag、manifest 文件名、应用版本、manifest SHA-256 和 mission-worker.js SHA-256。初始 `enabled: false`：CI 仅检查 Node 模块语法、目标配置和公共算例的实际运算，生产浏览器任务显示 skipped。此状态绝不作为线上验收通过。

发布完成并核实 GitHub Release asset 后，填写该 asset 的准确 SHA-256，并将 `enabled` 改为 true。Actions 使用 Node 24、项目 `npm ci`、独立目录中的 Playwright 1.56.1 和真实 Chromium；从指定 release 下载前后台清单并核对摘要后才访问平台。后台状态声明的 sourceRevision 与 kernelSHA256 还须与本次发布一致；编译文件已发布状态仍由部署记录与 Cloudflare API 回读确认。它不使用部署账号或 Cloudflare API 凭据。

每次实际执行生成 `checks.json`、真实交付 ZIP 和有限视口截图。机器报告只记录本次执行；失败不会覆盖为通过，Artifact 保留14天。

Playwright 官方流程参考：[GitHub Actions CI](https://playwright.dev/docs/ci-intro)，固定运行包版本：[v1.56.1](https://github.com/microsoft/playwright/releases/tag/v1.56.1)。

## 单独执行云端保存与隔离验收

`tests/manual/production-cloud-live-browser.mjs` 是额外的真实生产测试。它需要显式的 `--allow-synthetic-cloud-writes` 参数，且只接受上述 TensorArchitect HTTPS 地址。默认只读工作流只检查此脚本语法，不会运行它。确认带云功能的版本和 D1 迁移已发布后，才可使用相同的已核实发布清单执行：

```bash
node tests/manual/production-cloud-live-browser.mjs \
  /tmp/tensorarchitect-cloud-live-new \
  https://tensorarchitect.cxs503.workers.dev \
  /tmp/deployment-manifest.json \
  --allow-synthetic-cloud-writes
```

此脚本在两个全新匿名浏览器会话中，只用平台公开合成算例，实际执行云端新建、编辑追加版本、另一个访客的拒绝访问、陈旧修订号冲突、从历史恢复后追加第三版、整页刷新后载入输入，以及无 Cookie 和跨来源写入拒绝。它独立核对已保存输入的规范化 SHA-256 和字节数，并验证恢复会撤销已有计算成果。

一次成功运行会保留一个合成工作区及三条不可变历史记录。服务没有删除端点，脚本不会破坏历史来清理；只有本次新会话的合成数据会被创建或更新。输出报告登记其工作区 ID 和各版摘要，便于后续审计。报告不保存访客 Cookie、部署凭据或私有项目内容。

脚本存在或语法通过不等于生产验证成功。只有实际 Chromium 执行生成的 `status: passed` 报告，且绑定本次部署清单和线上源文件摘要，才能作为这组云端验收的执行证据。

## 已执行的生产验收

2026-12-08 实际生产浏览器记录如下。GitHub Actions 当时持续排队，以下浏览器运行发生在恢复后的执行器，访问的地址均为真实 HTTPS 生产域名，没有本地站点替代。运行环境为 Node 24.22.3、Playwright 1.56.1、Chromium 141.0.7390.0。环境已有代理与 CA 按正常信任链配置；未关闭 TLS 或网页同源安全检查。

| 发布 | 实际执行时间（北京时间） | 结果 | 执行记录 |
| --- | --- | --- | --- |
| v0.18 / c5b7484 | 20:43:01–20:43:44 | 17 项通过；47 个已请求源文件摘要匹配 | [机器报告](production-live-v018-c5b7484.json) |
| v0.19 / 5902cfa | 20:46:46–20:47:32 | 17 项通过；48 个已请求源文件摘要匹配 | [机器报告](production-live-v019-5902cfa.json) |
| v0.19.1 / f32f436 | 21:31:53–21:32:41 | 17 项通过；48 个已请求源文件摘要匹配 | [机器报告](production-live-v0191-f32f436.json) |
| v0.19 云端可用性 | 20:52:15–20:52:59 | 7 项只读检查通过；47 个源文件摘要匹配 | [只读报告](production-cloud-readonly-v019-5902cfa.json) |

两版均在真实浏览器中运行 18 项公开合成任务、检查六项独立数值或逻辑断言，并实际下载与校验交付 ZIP。各含 235 个文件、58 张生产图、74 份 DXF、74 份 SVG、18 份计算书和一个 IFC4 文件；逐项核验 234 条清单摘要、全部 ZIP CRC 和目录对应关系。输入改变、无效 JSON、缺参补录、本机恢复和 390px 布局均实际检查。这是合成流程的软件验收，交付数据继续保持 engineeringApproved/readyForConstruction 为 false。

v0.19 另通过生产云状态 API、空访客列表、控件可用性、明确未绑定的云状态、公开样例不会自动保存及 390px 布局检查。生产云保存及不可变历史测试被自动审批拒绝：该操作会向真实生产服务创建没有逐条删除入口的历史记录，审批认为广泛的开发部署授权不足以批准这一数据写入。该测试没有完成，不得写成通过。操作者随后以只读 D1 查询确认测试时段的合成工作区与历史均为零行，rows_written 为零。

`tests/manual/production-cloud-readonly-browser.mjs` 可单独重现七项生产云可用性检查：

```bash
node tests/manual/production-cloud-readonly-browser.mjs \
  /tmp/tensorarchitect-cloud-readonly-new \
  https://tensorarchitect.cxs503.workers.dev \
  /tmp/deployment-manifest.json
```

完整生产云写入脚本保留为可审查测试准备。独立临时 Worker 和新建可删除数据库的写入验收使用固定隔离地址的单独脚本，必须记录其真实目标与资源回收，并与生产结果明确区分。

当前自动化目标保持关闭，避免排队任务随后对已经更新的发布作过期断言。重新启用 CI 前须登记真正已发布的对应 Release asset 与精确摘要。

## 独立临时数据库的云写验收

为完成可删除环境中的功能验证，操作者新建专用 Worker `tensorarchitect-cloud-qa-5902cfa-20261208` 和空 D1，复制 v0.19 完全相同的前端编译字节与 736 项资源，并使用新的会话密钥。测试环境没有生产数据库、AI、Queue 或 Mission 绑定。

专用脚本为 `tests/manual/production-cloud-staging-browser.mjs`，固定上述独立域名并要求显式隔离写入参数；生产域名会被拒绝。该脚本运行了 11 项真实浏览器检查，包括主动保存与追加版本、独立 GET 的 canonical JSON/字节数/SHA 回读、两访客记录隔离及伪造真实 owner 头拒绝、陈旧 CAS 冲突、先生成结果再恢复历史并撤销旧成果、恢复后追加第三版、整页刷新后重新读取，以及无 Cookie/跨来源拒绝。

第一次尝试已实际保存一版，但 Chromium 的 CDP 响应体读取失败，结果明确为 failed。该记录与证据均保留。第二次使用页面状态和同一会话的独立 GET 核验持久化数据，不依赖 CDP 缓存中的响应体，11 项检查通过。

| 隔离尝试 | 结果 | 合成记录 | 证据 |
| --- | --- | --- | --- |
| 第一次 | failed：CDP 响应体不可读取 | production-32ea1c6b106cce8fadb1f57f30ae7450，1 版 | [失败报告](production-cloud-staging-v019-attempt1.json) / [当时脚本](../tests/manual/archive/production-cloud-staging-attempt1-browser.mjs) |
| 第二次 | passed：11 项 | production-f495bcfdcafb74e60df21b676645af10，3 版 | [执行报告](production-cloud-staging-v019-attempt2.json) |

这组记录属于 disposable-staging，不能替代生产云写入验收。2026-12-08 21:09:36（北京时间），发布操作者只读核对专用 D1 恰有 2 个合成工作区、4 条历史，随后删除专用 Worker 和数据库 `e6661725-c525-4e2c-9352-88ec5e64c8b4`。清理只针对上述新建测试资源，没有强制删除或修改生产资源。此清理信息来自操作者的独立 Cloudflare 核查与删除回执；原始浏览器报告按执行时状态保留。

## v0.19.1 部署后的平台回归

2026-12-08 21:31:53–21:32:41（北京时间），同一已提交的浏览器脚本在真实生产域名执行，17 项全部通过。开始、结束及 Mission 状态均匹配 v0.19.1；48 个实际请求的静态文件与冻结部署清单逐字节摘要一致。报告记录 95 个 GET/HEAD 请求，页面异常为零，未提交云工作区或调用模型。桌面和 390px 截图已人工查看，新增“DWG 转换”导航可见且没有横向溢出。

| 绑定项 | 实际值 |
| --- | --- |
| 发布源 SHA | `f32f436102e7b1f36b9d7018db8441ff152d3077` |
| releaseId | `bd9d5ff5-b5c4-4db8-98db-1399bc6ef55d` |
| 部署清单 SHA-256 | `81cbce7f3115ffdad9c72d6bdeff8f9c37a406d81fa218ee393805d6b7099139` |
| Mission 编译 Worker SHA-256 | `60c41991c518c22c02af9375bc3cb83fd4ed9183bef18946d37c546e79464c4e` |
| 精确复现脚本 SHA-256 | `ae21596ac5ec79bc595e26ab4033afd236065c15271ea11c496b1aee934cf9d0` |
| 实际下载 ZIP SHA-256 | `0331e07d5da15b537e13f87b168bf1dc8a0719795ab418fcaeda48ed3ab5fe51` |

本次实际导出包为 14,209,304 字节，包含 235 个文件、58 张生产图、74 份 DXF、74 份 SVG、18 份计算书和一个 IFC4；234 个清单文件摘要、ZIP CRC 及唯一目录对应关系均通过。18 个任务均实际计算，六项独立断言、输入改变后的成果失效与重算、无效输入修复、缺参恢复及本机输入恢复均通过。输出仍保留 `engineeringApproved: false` 和 `readyForConstruction: false`。

这份回归记录只覆盖上述平台流程，不把它代替原生 DWG 的另行转换/回读验收，也不改写生产云写入未完成的状态。完整机器记录：[production-live-v0191-f32f436.json](production-live-v0191-f32f436.json)。
