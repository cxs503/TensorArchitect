# 生产环境浏览器验收

本页提供独立的实际 HTTPS 验收入口，不宣称某次发布已经通过。

## 运行条件与范围

执行脚本为 `tests/manual/production-live-browser.mjs`。提供一个不存在的输出目录、明确的 HTTPS origin 和本次发布的 `deployment-manifest.json`：

```bash
EXPECTED_MISSION_WORKER_SHA256='替换为本次发布的64位SHA256' \
node tests/manual/production-live-browser.mjs \
  /tmp/tensorarchitect-live-new \
  https://tensorarchitect.cxs503.workers.dev \
  /tmp/deployment-manifest.json
```

Playwright 与 Chromium 须已安装；可通过 `PLAYWRIGHT_MODULE`、`CHROMIUM_EXECUTABLE_PATH` 或 `CHROMIUM_MODULE` 选择环境。脚本阻止跨来源请求及所有网页写请求。只使用公共合成算例，不提交实际委托资料、不调用模型、不新增云端项目。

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
