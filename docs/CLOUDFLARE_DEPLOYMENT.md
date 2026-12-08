# Cloudflare 独立部署

本目标将 TensorArchitect 部署到独立的 Cloudflare Worker，使用 Workers Static Assets、D1 和 Workers AI。构建提供两个明确的部署配置：默认 `private` 使用 Cloudflare Access；显式 `public` 允许访客直接打开站点，以服务端签名 Cookie 隔离各访客的数据。既有 Sites 构建继续使用 `scripts/build-worker.mjs`；独立部署使用 `scripts/build-cloudflare.mjs`，两者入口和输出目录分开。

部署目标 Worker 为 `tensorarchitect`，入口为 <https://tensorarchitect.cxs503.workers.dev>。本文是部署与回滚操作说明，不是生产验收记录。仓库内的测试只能证明其实际执行范围；完成生产资源配置、发布和对应配置的实际入口检查后，才可记录部署成功。

## 构建与本地验证

使用项目锁定的 Node 依赖和现有发布工具链：

```sh
npm ci
python -m pip install --only-binary=:all: -r docs/ci-geometry-requirements.txt
npm run assets:restore
TENSORARCHITECT_REQUIRE_EZDXF=1 TENSORARCHITECT_REQUIRE_IFC=1 npm run build
npm run build:cloudflare -- --profile public
npm run verify:cloudflare
```

以上选择公开部署。私有部署使用 `npm run build:cloudflare -- --profile private`，省略参数也默认私有；不根据本地环境中的秘密自动推断公开范围。`verify:cloudflare` 读取生成清单中的配置并验证对应行为。

`assets:restore` 恢复原有独立验证资源；离线重建方法见 `SOURCE_REBUILD.md`。`build` 先检查 IfcOpenShell、Shapely、ezdxf、lxml、NumPy 和 pytest 的实际导入，再重生成发布文档、下载文件及 `build-info.json`，执行现有 Node 检查、当前交付的独立几何/文件验证与实际编译 Worker 检查。世界模型和庭院 Blender 证据只按保存的源文件与产物哈希核验；哈希吻合时不启动 Blender、不把历史渲染标为本次执行。

开始构建会作废旧的通过记录。只有全部发布步骤完成，才生成 `build/release-receipt.json`。该本地完整性收据绑定当前运行源码、发布脚本、测试、配置以及每个可发布静态文件和下载文件的 SHA-256。`build:cloudflare` 必须在其后执行，并拒绝缺失、失败、源码变化或下载文件变化的收据。修改源码后只运行 `build:cloudflare` 不能复用旧 `passed` 报告；必须重新执行 `npm run build`。外部浏览器、真实云端、渲染和工程记录仍保留其各自的实际执行范围。

输出目录为 `build/cloudflare/`：

| 文件 | 用途 |
|---|---|
| `index.js` | 已编译的 ESM Worker |
| `assets/` | 本次发布的静态文件集合 |
| `asset-manifest.json` | 可直接发送到静态资源上传会话 API 的 `{manifest}` 正文 |
| `deployment-manifest.json` | Worker 与文件的 SHA256、MIME、大小、必要部署配置 |

`verify:cloudflare` 加载实际 `index.js`。私有配置使用本地 RSA 密钥和签名 JWT；公开配置使用本地随机会话密钥取得真实签名访客 Cookie，并检查无 Cookie 写入、跨源写入和不同访客身份。两种配置都检查实际静态与 IFC WASM 内容哈希、D1 和模型状态路由、服务端源文件不可读取及 Queue 导出。它使用本地 D1/AI/任务网关夹具，不连接生产、不生成模型结果、不写入真实项目。既有真实 D1、Queue 与 AI 的隔离执行记录见 [BIM_CLOUDFLARE_LIVE.md](BIM_CLOUDFLARE_LIVE.md)；历史记录不等于本次公开部署验收。

## 绑定与身份门禁

### v0.16 可重复出图

`dist/core/photo-drawing-set.js`与照片工作台提供本机A3图册、版本快照、DXF及打印PDF。新增的两项内置Agent工具复用同一核心；更新前后台时继续保留所有现有绑定、数据库与Secret，无新增迁移、服务订阅或推理调用。图册和参数备份只在用户主动导出时下载，用户照片不进入静态资源。发布后应检查改参后的图纸版本、比例、下载文件和旧版本恢复，不以页面标题替代实际验收。

### v0.15 照片重建

`/api/photo-reconstruction/status` 与 `/api/photo-reconstruction/recognize` 复用既有 `SKETCH_VISION_MODEL` 和 AI 绑定，不需要新数据库迁移。识别仅在主动提交后执行，至多六张 PNG/JPEG，每张512 KiB，总流式正文4 MiB；同源身份与公开计算额度继续生效。照片保存在浏览器本机，上传素材不会进入静态发布清单。真实识别返回待确认观察和直接读数候选，不自动赋予绝对尺寸或覆盖楼梯参数。配置和测试夹具都不能替代实际线上运行记录。

`build/mission/index.js` 同时带有照片专项的 Agent 工具目录，更新现有 `tensorarchitect-missions` 时保留全部既有 Durable Object、Workflow、D1 和 Secret，已经应用过的迁移不能重复创建。原生 Rhino 和 Blender 导出器为本机执行工具；本版未增加在线桌面 CAD 执行环境。工作台和复现流程见 [照片重建](PHOTO_RECONSTRUCTION.md)。

### v0.12 草图与工程交付

`/api/sketch/status` 与 `/api/sketch/recognize` 通过现有设计网关处理；图像识别另需显式 `SKETCH_VISION_MODEL`，允许的模型及原生视觉协议见 `server/sketch-model.js`。缺少视觉配置时返回 `503 vision_unconfigured`，不回退到文字模型或示例几何。识别 POST 使用既有公开计算额度；状态读取、DXF、描线、PDF 本机转图和本机出图不消耗模型次数。

浏览器处理 PDF 使用锁定版本的 `pdfjs-dist`。`npm run build` 和 `npm run dev` 会从 `node_modules` 准备同源静态依赖（含字体、CMap、解码器及许可证），不从第三方 CDN 加载，也不把原 PDF 上传。部署时必须一并上传完整资产清单。`dist/vendor/pdfjs` 是可重建依赖，禁止手改；更新依赖须同时更新锁文件并重新发布验证。

新工程条件和预算采用独立侧车及本机 IndexedDB，不新增生产数据库表。导入图片和下载档案保留源文件摘要；未完成的专业计算、未知预算和陈旧条件原样导出。实际视觉调用及几何文件回读证据需单独记录，不由接口配置或单元测试推定成功。

### v0.11 Agent 工具与持久任务

首页与 `/api/agent/*` 使用通用 Agent 任务协议，现有 `/api/missions/*` 保留专用建筑流程。两者使用相同的可信身份代理，后台仍为 `tensorarchitect-missions`；新增接口不会获得浏览器提供的 owner 权限。

`npm run build` 同时生成 `build/mission/index.js` 和 `build/mission/manifest.json`。对现有后台应用 `server/agent-migrations.sql`，对前端 `DB` 重新应用可重复执行的 `server/public-visitor-migrations.sql`，使 Agent 幂等预算记录可用。在后台保留现有 AI、D1、Workflow、Mission Durable Object 及 Secret，增加：

```json
{
  "bindings": [
    {"name":"AGENT_MODULE_LOADER","type":"worker_loader"},
    {"name":"AGENT_COORDINATOR","type":"durable_object_namespace","class_name":"AgentTaskCoordinator"}
  ],
  "migrations": {
    "old_tag":"mission-v1",
    "new_tag":"agent-v1",
    "new_sqlite_classes":["AgentTaskCoordinator"]
  }
}
```

这段只列新增项，上传时须合并既有绑定。`old_tag` 必须匹配实际后台版本；已完成 `agent-v1` 的后续代码更新不再次应用创建迁移。全新部署使用构建清单中的 `freshMigrations`。Secret 使用严格 `inherit` 绑定保留，不能读取后写入仓库。后台 `AGENT_PLATFORM_VERSION`、`DESIGN_SOURCE_REVISION` 和 `AGENT_KERNEL_SHA256` 可记录实际版本和编译文件摘要。

已有每分钟定时协调入口同时恢复 Mission 与 Agent 队列；任务实际分步执行由 `AgentTaskCoordinator` 的持久 alarm 驱动。前端无需增加新密钥，继续使用公开或私有配置各自的任务凭据。部署后先检查 `/api/agent/status` 的模型、任务存储和模块执行器状态，再实际验证首次开发、不同输入复用以及历史成果下载。源码测试中的固定模型响应不能替代该线上验收。

完整工具合同与应用边界见 [AGENT_TOOL_PLATFORM.md](AGENT_TOOL_PLATFORM.md)，隔离执行配置见 [AGENT_MODULE_RUNTIME.md](AGENT_MODULE_RUNTIME.md)。公开生成的 JavaScript 在独立 Dynamic Worker 中运行；Blender 输出目前为同源 Python 场景脚本，未配置在线渲染服务时不会声明已渲染。

### 前端既有绑定

| 绑定 | 类型 | 值或用途 |
|---|---|---|
| `ASSETS` | 静态资源绑定 | 本次发布完整静态集合 |
| `DB` | D1 | 专用建筑项目数据库 |
| `AI` | Workers AI | 当前账户的模型调用能力 |
| `BIM_JOBS` | Queue | `tensorarchitect-bim-jobs`；Worker 同时提供实际队列消费入口 |
| `BIM_BUCKET` | 可选 R2 | 私有模型对象后端；未配置时使用具备独立限额与 SHA 校验的 D1 分块后端 |
| `MISSION_GATEWAY` | Service binding | 现有私有任务 Worker；使用服务绑定时无需公开后台入口 |
| `MISSION_GATEWAY_URL` | 可替代字符串 | 仅在没有服务绑定时配置纯 HTTPS origin；不能包含路径、查询或凭据 |
| `DESIGN_PROVIDER` | 字符串 | `cloudflare` |
| `DESIGN_MODEL` | 字符串 | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `DESIGN_SOURCE_REVISION` | 字符串 | 本次发布构建记录的源码修订 |
| `DESIGN_KERNEL_SHA256` | 字符串 | 本次实际上传编译 Worker 的 SHA-256 |

`MISSION_GATEWAY` 与 `MISSION_GATEWAY_URL` 是二选一的任务连接方式；清单的 `bindingAlternatives` 明确标明替代关系。两种方式都需要下表对应配置的任务密钥。仅有服务绑定、没有匹配密钥时，任务功能不能视为已配置。

| 配置 | 绑定 | 类型与用途 |
|---|---|---|
| public | `PUBLIC_ACCESS_ENABLED` | 文本 `true`；清单显式写入 |
| public | `PUBLIC_SESSION_SECRET` | Secret，32–512 UTF-8 字节；使用至少 32 个随机字节生成的密钥；只在部署时设置 |
| public | `MISSION_PUBLIC_GATEWAY_TOKEN` | Secret，至少 32 字节；仅用于公开访客任务代理 |
| public 后台 | `MISSION_PUBLIC_SERVICE_TOKEN` | 私有任务 Worker 上的 Secret，与公开网关 Token 匹配 |
| private | `PUBLIC_ACCESS_ENABLED` | 文本 `false`；清单显式写入，避免沿用公开配置 |
| private | `ACCESS_TEAM_DOMAIN` | `https://<team>.cloudflareaccess.com` |
| private | `ACCESS_AUD` | 此 Access 应用的 64 位十六进制 audience |
| private | `ACCESS_ALLOWED_EMAIL` | 仅允许的项目所有者邮箱，在部署时配置 |
| private | `ACCESS_OWNER_ID` | 可选；仅用于已核实的旧所有者数据映射 |
| private / Sites | `MISSION_GATEWAY_TOKEN` | 私有网关 Secret，对应后台 `MISSION_SERVICE_TOKEN` |

公开配置不要求 `ACCESS_*` 绑定，不使用私有任务 Token 回退；私有任务后台保留独立凭据。构建清单只列出 Secret 名称、类型和长度要求。构建不读取密钥值，Worker 模块、静态文件、源码下载和提交都不得包含实际秘密。

直接部署在 Worker 内调用现有设计与建筑服务，复用请求校验和模型响应处理。它不需要复制原 Sites 的 `DESIGN_GATEWAY_TOKEN`；原网关和旧 Sites 可继续作为回滚入口。

### public：公开入口与访客隔离

公开发布前核对 Cloudflare 边缘配置：目标 Worker 的公开入口不能仍被所有者邮箱 Access 应用拦截；只有应用配置为公开、前置 Access 门禁也与公开目标一致，访客才无需邮箱验证。私有任务 Worker 和其它不属于本次公开范围的入口保持原保护。

同源 HTTPS `GET /` 或 API 状态请求可以建立访客会话，Cookie 为 `__Host-tensorarchitect-visitor`，包含 `Path=/; Secure; HttpOnly; SameSite=Lax`，没有 `Domain`，有效期 30 天。写请求要求该站点发出的有效签名 Cookie 和匹配站点的 `Origin`。未带会话的写入返回 401，跨源写入返回 403。不同访客得到不同的服务端身份，不能通过传入所有者头访问原私有项目。清除 Cookie 或更换签名密钥会失去原匿名身份；公开入口本身不提供跨设备账号恢复。

### private：所有者 Access

私有发布先为此 Worker 的入口建立所有者专用 Access 应用和允许策略。将策略目标绑定到这个 Worker，使用当前账户已配置的身份提供方，记录应用 audience 并填入 `ACCESS_AUD`。私有配置不应加入 `Everyone`、匿名绕过或范围过大的域名策略。额外生产域名或预览入口同样需要保护，或保持关闭。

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

两种配置都保留全路径 `run_worker_first`，使入口会话、身份处理和静态响应规则保持一致。应用只通过生成的精确文件清单访问 `ASSETS`，不使用 SPA 回退。静态目录不包含服务端代码、隐藏文件或符号链接。

## D1 初始化与迁移

为独立部署创建专用 D1，并将它绑定为 `DB`。新建空库执行 `drizzle/0000_building_projects.sql`，随后检查 `building_projects` 和 `building_project_revisions` 两张表及其索引。请求处理器不会自动创建或修改表结构。

v0.10 的团队项目额外依次执行 `drizzle/0001_bim_cde.sql` 与 `drizzle/0002_bim_d1_blobs.sql`。两者只新增 CDE 元数据、不可变历史及私有分块存储表、索引和触发器；执行前检查实际 schema，已经应用的迁移不能重复执行。记录迁移文件哈希和原有项目表状态，执行后核对全部 27 个 CDE schema 对象。

公开配置还需要在同一站点 D1 执行 `server/public-visitor-migrations.sql`，创建访客额度用量表、事务预留表和日期索引。该迁移不更改原项目所有权；缺少这些表时，公开计算和云保存会返回 503，不会在无法确认额度时继续调用后台。读取、下载和本地编辑不消耗这些额度。

默认公开计算限额为每天每访客 6 次、每 IP 20 次、全站 30 次；单次云保存最多 2 MiB，并同时限制访客、IP、全站每日及累计存储写入额度。限额在同一 D1 事务中检查和预留，访客/IP 桶使用 HMAC 摘要，不保存原始 IP。可配置的上限及取值范围以 `server/public-visitor-budget.js` 为准；修改部署上限前核对任务与模型服务的实际预算。私有身份不经过这些公开额度计数。

当前未启用 R2 的部署使用 D1 分块存储，单份快照最多 4 MiB，并有工作空间/全局及每日配额。界面显示实际后端和大小限制。以后绑定 R2 时仍能读取旧 D1 快照；R2 故障不会悄悄把新写入切到 D1。详见 [BIM_CDE_D1_STORAGE.md](BIM_CDE_D1_STORAGE.md)。

创建独立 Queue 并绑定为 `BIM_JOBS`。发布含 `queue()` 的 Worker 后，再配置该 Worker 的 push consumer；推荐本版从每批 1 条、并发 1、最多重试 3 次开始。消费者按保存版本与内容哈希执行实际检查，不以入队成功代替执行完成。

迁移旧站前先读取旧库实际状态。若存在项目，应先导出并核对项目、版本历史和所有者映射；完整复制并验证后再切换入口。默认直接部署的所有者标识由可信团队地址与已验证邮箱稳定派生。确需沿用旧库标识时，仅通过部署控制的 `ACCESS_OWNER_ID` 映射到已核实的原所有者，不能从请求参数或自定义 JWT 字段接受该映射。

发布或回滚代码不应删除 D1，也不应清空版本历史。数据库结构变化需要单独的备份、迁移与兼容性判断。

## 使用 Cloudflare 原生 API 发布

使用已连接账户的 Cloudflare API 能力，先读取账户、Worker、D1 和 Access 现有配置，避免覆盖无关资源。每次部署前记录当前 Worker 版本和部署，以便回滚。

1. **注册完整资源清单。** 将 `asset-manifest.json` 发送到 `POST /accounts/{account_id}/workers/scripts/tensorarchitect/assets-upload-session`。清单必须包含本次需要的全部文件，包括未变化文件。
2. **按会话返回的桶上传文件。** 对每个返回的哈希，查找 `deployment-manifest.json` 中的文件记录，读取 `assets/` 对应内容并核对 SHA256/大小。按 API 要求把文件内容进行 Base64 编码，使用 multipart/form-data 发送到 `POST /accounts/{account_id}/workers/assets/upload?base64=true`。使用此会话返回的上传 JWT，不以账户 API Token 替代上传令牌。每个部分的 MIME 使用清单值。
3. **取得完成令牌。** 全部桶完成后，保存 API 返回的完成 JWT；如果没有待上传文件，初始会话的 JWT 已是完成令牌。令牌只用于本次部署，不提交到仓库或日志。
4. **上传 Worker 与元数据。** 把完成 JWT 放入元数据 `assets.jwt`，合并清单中的路由配置、显式 `PUBLIC_ACCESS_ENABLED`、已核实的 D1/AI/Queue/任务连接及对应配置的秘密。公开配置加入新的访客与任务秘密；私有配置保留 Access 和私有任务秘密。通过 Worker 上传 API 的 multipart 请求发送 `metadata` 和 `index.js`。脚本上传接口会创建并部署版本；若采用版本上传流程，应再创建明确指向新版本的部署。
5. **核对部署。** 读取实际 Worker 设置和部署版本，确认配置名、资源绑定、任务凭据名称、全路径 `run_worker_first`、观测配置以及边缘入口范围与预期一致；私有配置另核对 Access audience。记录 Worker SHA256、资源清单哈希、发布收据哈希和部署版本 ID，日志不记录秘密值。

此项目不包含 Wrangler 配置。若后续使用 Cloudflare CLI，先按官方 `cf` 文档检查当前命令与身份配置；不要为了部署额外生成与现有构建无关的 Wrangler 项目。

## 生产检查与回滚

公开配置从全新浏览器会话访问入口，应直接看到应用，不出现邮箱验证。检查首页、项目与世界模型入口、下载及状态 API；用不同访客会话验证数据隔离，验证无会话/跨源写入被拒，再对实际已配置的任务后台和模型分别执行受控检查。私有配置未登录访问仍应被 Access 登录流程拦截，通过所有者真实登录后再验证相同业务功能。只把已执行项目记录为通过，不以本地夹具替代生产访问、任务执行或模型推理。

出现发布问题时，先停止扩大流量，读取已记录的前一版本，然后通过 Cloudflare 的部署管理恢复那个 Worker 版本及其对应静态资源集合。保留同一 D1 与所有者身份配置。版本回滚不会还原数据库内容，因此涉及数据库迁移时先判断旧代码是否仍兼容。恢复后重新检查身份门禁、项目读取和主要页面。

回滚时同时核对部署配置：恢复私有版本必须恢复对应 Access 门禁和私有 Token；恢复公开版本必须保留访客会话隔离和公开任务凭据。既有私有 Sites 可继续作为所有者操作入口。

## 官方参考

- [Workers 静态资源直接上传 API](https://developers.cloudflare.com/workers/static-assets/direct-upload/)
- [Workers 静态资源路由配置](https://developers.cloudflare.com/workers/static-assets/routing/advanced/)
- [验证 Cloudflare Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
- [Workers 版本与部署](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/)
- [Cloudflare CLI 与代理](https://developers.cloudflare.com/cf/agents/)
