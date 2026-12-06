# Cloudflare 独立部署

本目标将 TensorArchitect 部署到独立的 Cloudflare Worker，使用 Workers Static Assets、D1、Workers AI 和 Cloudflare Access。既有 Sites 构建继续使用 `scripts/build-worker.mjs`；独立部署使用 `scripts/build-cloudflare.mjs`，两者入口和输出目录分开。

部署目标 Worker 为 `tensorarchitect`，入口为 <https://tensorarchitect.cxs503.workers.dev>。本文是部署与回滚操作说明，不是生产验收记录。仓库内的测试只能证明其实际执行范围；完成生产资源创建、发布和真实登录检查后，才可记录部署成功。

## 构建与本地验证

使用项目锁定的 Node 依赖和现有发布工具链：

```sh
npm ci
npm run assets:restore
npm run build
npm run build:cloudflare
npm run verify:cloudflare
```

`assets:restore` 恢复原有独立验证资源；离线重建方法见 `SOURCE_REBUILD.md`。`build` 生成发布文档和下载文件，并执行已有验收。`build:cloudflare` 随后把这些文件复制到独立静态资源目录，不能颠倒这两个构建步骤。

输出目录为 `build/cloudflare/`：

| 文件 | 用途 |
|---|---|
| `index.js` | 已编译的 ESM Worker |
| `assets/` | 本次发布的静态文件集合 |
| `asset-manifest.json` | 可直接发送到静态资源上传会话 API 的 `{manifest}` 正文 |
| `deployment-manifest.json` | Worker 与文件的 SHA256、MIME、大小、必要部署配置 |

`verify:cloudflare` 加载实际 `index.js`，使用本地生成的 RSA 密钥和签名 JWT 检查 21 个场景。它验证 BIM/CDE 身份门禁、实际静态与 IFC WASM 内容哈希、D1 和三个模型状态路由、服务端源文件不可读取及 Queue 导出；使用本地 D1/AI 夹具，不连接生产、不生成模型结果、不写入真实项目。真实 D1、Queue 与 AI 的隔离执行记录见 [BIM_CLOUDFLARE_LIVE.md](BIM_CLOUDFLARE_LIVE.md)。

## 绑定与身份门禁

| 绑定 | 类型 | 值或用途 |
|---|---|---|
| `ASSETS` | 静态资源绑定 | 本次发布完整静态集合 |
| `DB` | D1 | 专用建筑项目数据库 |
| `AI` | Workers AI | 当前账户的模型调用能力 |
| `BIM_JOBS` | Queue | `tensorarchitect-bim-jobs`；Worker 同时提供实际队列消费入口 |
| `BIM_BUCKET` | 可选 R2 | 私有模型对象后端；未配置时使用具备独立限额与 SHA 校验的 D1 分块后端 |
| `ACCESS_TEAM_DOMAIN` | 字符串 | `https://<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | 字符串 | 此 Access 应用的 64 位十六进制 audience |
| `ACCESS_ALLOWED_EMAIL` | 字符串 | 仅允许的项目所有者邮箱，填写部署配置，不写入仓库 |
| `DESIGN_PROVIDER` | 字符串 | `cloudflare` |
| `DESIGN_MODEL` | 字符串 | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `DESIGN_SOURCE_REVISION` | 字符串 | 本次发布构建记录的源码修订 |
| `DESIGN_KERNEL_SHA256` | 字符串 | 本次实际上传编译 Worker 的 SHA-256 |
| `ACCESS_OWNER_ID` | 可选字符串 | 仅迁移已有所有者数据时使用的固定身份映射 |

直接部署在 Worker 内调用现有设计与建筑服务，复用请求校验和模型响应处理。它不需要复制原 Sites 的 `DESIGN_GATEWAY_TOKEN`；原网关和旧 Sites 可继续作为回滚入口。

先为此 Worker 的入口建立所有者专用 Access 应用和允许策略，再开放发布入口。将策略的目标绑定到这个 Worker，使用当前账户已配置的身份提供方。保留既有私有访问范围；不要加入 `Everyone`、匿名绕过或范围过大的域名策略。记录 Access 应用 audience，填入 `ACCESS_AUD`。若有额外生产域名或预览入口，也必须有相应保护，或保持关闭。

应用再次验证 `Cf-Access-Jwt-Assertion`：只接受配置团队的 JWKS、公钥签名、正确 audience/issuer、有效期限和已签名的所有者邮箱。外部传入的 Sites 身份头、邮箱头、Cookie 或 Authorization 均不能直接成为 D1 身份。

**所有静态请求都必须先执行 Worker。** 发布时保留构建清单中的必要配置：

```json
{
  "main_module": "index.js",
  "compatibility_date": "2026-12-06",
  "assets": {
    "config": {
      "run_worker_first": true,
      "html_handling": "none",
      "not_found_handling": "none"
    }
  },
  "observability": {
    "enabled": true,
    "logs": {"enabled": true, "invocation_logs": true},
    "traces": {"enabled": true}
  }
}
```

`run_worker_first` 不能改为部分路径匹配：否则匹配到静态文件时，平台可能先于应用身份验证返回内容。应用只通过生成的精确文件清单访问 `ASSETS`，不使用 SPA 回退。静态目录不包含服务端代码、隐藏文件或符号链接。

## D1 初始化与迁移

为独立部署创建专用 D1，并将它绑定为 `DB`。新建空库执行 `drizzle/0000_building_projects.sql`，随后检查 `building_projects` 和 `building_project_revisions` 两张表及其索引。请求处理器不会自动创建或修改表结构。

v0.10 的团队项目额外依次执行 `drizzle/0001_bim_cde.sql` 与 `drizzle/0002_bim_d1_blobs.sql`。两者只新增 CDE 元数据、不可变历史及私有分块存储表、索引和触发器；执行前检查实际 schema，已经应用的迁移不能重复执行。记录迁移文件哈希和原有项目表状态，执行后核对全部 27 个 CDE schema 对象。

当前未启用 R2 的部署使用 D1 分块存储，单份快照最多 4 MiB，并有工作空间/全局及每日配额。界面显示实际后端和大小限制。以后绑定 R2 时仍能读取旧 D1 快照；R2 故障不会悄悄把新写入切到 D1。详见 [BIM_CDE_D1_STORAGE.md](BIM_CDE_D1_STORAGE.md)。

创建独立 Queue 并绑定为 `BIM_JOBS`。发布含 `queue()` 的 Worker 后，再配置该 Worker 的 push consumer；推荐本版从每批 1 条、并发 1、最多重试 3 次开始。消费者按保存版本与内容哈希执行实际检查，不以入队成功代替执行完成。

迁移旧站前先读取旧库实际状态。若存在项目，应先导出并核对项目、版本历史和所有者映射；完整复制并验证后再切换入口。默认直接部署的所有者标识由可信团队地址与已验证邮箱稳定派生。确需沿用旧库标识时，仅通过部署控制的 `ACCESS_OWNER_ID` 映射到已核实的原所有者，不能从请求参数或自定义 JWT 字段接受该映射。

发布或回滚代码不应删除 D1，也不应清空版本历史。数据库结构变化需要单独的备份、迁移与兼容性判断。

## 使用 Cloudflare 原生 API 发布

使用已连接账户的 Cloudflare API 能力，先读取账户、Worker、D1 和 Access 现有配置，避免覆盖无关资源。每次部署前记录当前 Worker 版本和部署，以便回滚。

1. **注册完整资源清单。** 将 `asset-manifest.json` 发送到 `POST /accounts/{account_id}/workers/scripts/tensorarchitect/assets-upload-session`。清单必须包含本次需要的全部文件，包括未变化文件。
2. **按会话返回的桶上传文件。** 对每个返回的哈希，查找 `deployment-manifest.json` 中的文件记录，读取 `assets/` 对应内容并核对 SHA256/大小。按 API 要求把文件内容进行 Base64 编码，使用 multipart/form-data 发送到 `POST /accounts/{account_id}/workers/assets/upload?base64=true`。使用此会话返回的上传 JWT，不以账户 API Token 替代上传令牌。每个部分的 MIME 使用清单值。
3. **取得完成令牌。** 全部桶完成后，保存 API 返回的完成 JWT；如果没有待上传文件，初始会话的 JWT 已是完成令牌。令牌只用于本次部署，不提交到仓库或日志。
4. **上传 Worker 与元数据。** 把完成 JWT 放入元数据 `assets.jwt`，合并上述必要路由配置、已核实的 D1/AI/Access 绑定。通过 Worker 上传 API 的 multipart 请求发送 `metadata` 和 `index.js`。脚本上传接口会创建并部署版本；若采用版本上传流程，应再创建明确指向新版本的部署。
5. **核对部署。** 读取实际 Worker 设置和部署版本，确认资源绑定、Access audience、全路径 `run_worker_first`、观测配置以及入口保护与预期一致。记录 Worker SHA256、资源清单哈希和部署版本 ID。

此项目不包含 Wrangler 配置。若后续使用 Cloudflare CLI，先按官方 `cf` 文档检查当前命令与身份配置；不要为了部署额外生成与现有构建无关的 Wrangler 项目。

## 生产检查与回滚

未登录访问入口、静态文件、下载与 API，预期被 Access 登录流程拦截；直接传入伪造身份头也不能获得项目。通过所有者真实登录后，检查首页、建筑编辑器、世界模型页面和下载；确认 `/api/projects/status` 可用并实际验证项目保存与读取，再检查两个模型状态和一次受控设计请求。只把已执行项目记录为通过，不以本地签名夹具替代生产登录或真实模型执行。

出现发布问题时，先停止扩大流量，读取已记录的前一版本，然后通过 Cloudflare 的部署管理恢复那个 Worker 版本及其对应静态资源集合。保留同一 D1 与所有者身份配置。版本回滚不会还原数据库内容，因此涉及数据库迁移时先判断旧代码是否仍兼容。恢复后重新检查身份门禁、项目读取和主要页面。

如果独立入口暂不可用，既有私有 Sites 可继续作为操作入口；不要为了绕过登录故障把任一入口改为公开。

## 官方参考

- [Workers 静态资源直接上传 API](https://developers.cloudflare.com/workers/static-assets/direct-upload/)
- [Workers 静态资源路由配置](https://developers.cloudflare.com/workers/static-assets/routing/advanced/)
- [验证 Cloudflare Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
- [Workers 版本与部署](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/)
- [Cloudflare CLI 与代理](https://developers.cloudflare.com/cf/agents/)
