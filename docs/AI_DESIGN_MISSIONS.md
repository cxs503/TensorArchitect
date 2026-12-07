# AI 建筑设计任务

本轮将 TensorArchitect 的主入口改为持续设计委托：保存原始需求，由模型规划受限方案，执行实际几何、检查与修正，再由用户选择深化方向。前台继续使用原 Sites 地址：<https://tensorarchitect.chuxuesen.chatgpt.site>。Cloudflare Worker 承担私有任务后台，浏览器通过 Sites 的同源代理访问。

本文记录当前实现与部署条件，不代表任意建筑任务均可自动完成。线上能力以 `/api/missions/status` 与各任务保存的执行证据为准。

## 使用方式

1. 在首页输入建筑委托，可用“深化庭院学习中心”提示。起点是现有示范模型，也可导入建筑 / BIM 工作台导出的 JSON。
2. 设置任务名称、设计轮次与模型调用额度，点击“创建并启动任务”。未连接持久执行服务时，页面会显示原因，不会假启动。
3. 在任务页比较实际模型、检查依据与未解问题，选择值得继续深化的方向，再用文字提出修改。运行中可暂停或取消；任务与已有成果继续保留。
4. 从“交付”下载成果，或将候选作为独立副本打开到 BIM 工作台。关闭页面后可从首页最近任务重新打开。

| 页面 | 当前内容 |
| --- | --- |
| 需求 | 原始委托、冻结的场地 / 包络 / 楼层 / 房间需求、源版本与检查条件 |
| 方案 | 实际模型三维与首层剖切，同尺度、同视角比较；指标、修改记录、选择方向、文字反馈 |
| 验证 | 实际 `pass` / `fail` / `unknown`，关联对象与证据；Blender / Tensor 外部执行状态 |
| 交付 | 对应候选的模型、图纸、报告、内容指纹与下载；有验证过的渲染结果才显示成果图 |
| 记录 | 服务保存的执行事件、模型调用、轮次与失败原因 |

首页的 Blender 主图是既有庭院学习中心展示图，不充当新任务的候选成果。新候选视图直接读取其模型几何。旧建筑知识、世界案例、建筑工作台、BIM 工作台入口继续保留。

## 执行架构

| 组件 | 责任与边界 |
| --- | --- |
| `dist/mission-ui.js` | 提交用户动作，读取任务与成果；轮询只发 GET，不触发后台计算；保留本机输入草稿 |
| `server/mission-site-proxy.js` | 从 Sites 已认证用户派生私有任务范围；替换浏览器传入的服务凭据 / owner 信息；只代理允许的同源路由 |
| `DesignMissionWorkflow` | 持久、轻量编排模型规划、逐个候选、修复、交付与外部结果检查；不在 Workflow 步骤本体执行大量几何 CPU 工作 |
| `DesignMissionCoordinator` | SQLite Durable Object；分别绑定 owner 或 mission 身份，执行真实 API 与几何 / I/O 阶段；使用 Durable Object 默认的每次调用 30 秒 CPU 预算 |
| D1 / 可选 R2 | D1 保存任务索引、事件、投递 outbox 与版本边界；模型快照和文件按内容摘要不可变保存；R2 未配置时使用 D1 分块对象存储 |

任务改变通过 `expectedRevision` 比较当前版本。执行引用同时包含 `epoch` 与轮次：暂停、取消或新一轮反馈后，旧调用的迟到结果不能覆盖新状态。创建请求有幂等标识，提交状态与 outbox 一起持久保存；调度对账负责重新投递或标记已停止的工作流，页面读取不承担这项工作。

模型调用先计入额度并保存调用记录，再发送实际请求。计划不合法时只有有限修正机会；服务失败不会改用预制方案冒充 AI 输出。供应商没有报告的 token 数保留为空，任务额度是调用 / 轮次计数，不是费用报价。

来源：[Worker 与协调器](../server/mission-worker.js)、[任务阶段执行](../server/mission-runner.js)、[状态与快照](../server/mission-store.js)、[D1 分块存储](../server/mission-blob-store.js)。

## 当前设计能力

模型规划恰好三种真实布局策略：

| 策略 | 当前含义 |
| --- | --- |
| `horizontal` | 水平中走廊，两侧布置房间 |
| `vertical` | 纵向中走廊，两侧布置房间 |
| `perimeter` | 单侧走廊布房 |

可调整项是走廊宽度、房间需求排序与房间形状权重。后续文字反馈仍转换为这些受控参数，不执行任意代码，也不允许模型直接提交“检查通过”的结论。复杂曲面、任意拓扑改造及未经支持的结构 / 机电修改不在这轮生成器能力内；生成失败会保留诊断。

任务冻结场地、建筑包络、楼层、原需求数量、目标 / 最低面积、项目约束、BIM 数据及锁定对象。方案不能通过删除困难房间、缩小需求或降低阈值获得通过。

检查来自实际模型，包括原输入是否保持、需求与面积、墙 / 门 / 窗几何、教学空间的真实外窗、真实门洞和楼梯形成的室内交通、需求空间能否到达真实室外出口。邻翼遮挡的窗、仅接触的建筑轮廓和被封堵的外门不能作为通过依据。

自动修正目前包括增加具备实际宿主墙的外窗，以及匹配邻翼公共交通空间之间的真实门洞。每次尝试重新检查，只有实际改善且未改变冻结要求的修改才接受。所有剩余失败继续保留。

**选择方向表示保存设计取舍。** 有未解失败时仍可选方向、下载模型和继续反馈，但任务保持问题状态。几何试点条件通过也不代表建筑审批或专业签审；`engineeringApproved` 保持 `false`。直接外窗检查不代替定量采光 / 通风，交通连通不代替消防疏散、无障碍和完整规范审查。尚未求解的采光、日照、能耗等结果继续为 `unknown`。

来源：[冻结要求与候选规则](../dist/core/design-mission.js)、[实际几何检查与修正](../dist/core/design-mission-geometry.js)。

## 同源交付

每个候选的 `sourceHash` 为规范化、序列化建筑模型的 SHA-256，并保留 `sourceRevision`。JSON 模型、IFC、逐层 SVG 平面、检查报告和交付清单均从该候选生成。清单记录文件自身的 SHA-256；下载经过当前用户的任务范围核验，并验证存储内容摘要。

Blender / Tensor 返回结果必须匹配 `jobId`、`sourceHash` 与 `sourceRevision`，还要有实际执行器版本、开始 / 完成时间、成果文件及可核对的文件摘要。`pending`、导出的输入任务和供应商一句“完成”均不足以形成完成状态。

## Blender 与 Tensor 的当前边界

本轮已有外部执行适配代码，**云端持续 Blender / TensorFEM 服务目前未配置**。页面据实显示 `unconfigured`，使用实际模型视图等待渲染；不会把本地验收结果回填成某个线上候选已完成。

重任务需要部署在能够持续运行 Blender / Python 的 Linux 服务上，并由服务提供方暴露 HTTPS 接口。适配器调用 `POST /v1/render` 或 `POST /v1/tensor`，携带服务端令牌与幂等任务标识。重复查询同一任务应返回同一来源版本的状态，计算未结束返回 `pending`。当前已提供 [Linux HTTP 宿主程序](../scripts/mission-executor-host.mjs) 与 [部署说明](./MISSION_EXECUTOR_HOST.md)，包括私有磁盘队列、单并发、幂等复用和重启中断恢复，但尚未部署持续公网执行服务。

Tensor 目前只接入有明确材料、支座、荷载和模型关联的二维线弹性 Euler–Bernoulli 框架。缺少这些输入时返回 `blocked`，不从建筑外形自动编造分析模型。Blender 渲染展示空间与材质，不提供结构或法规结论。

本轮不升级 Cloudflare 账户套餐，也不因本地验证成功而宣称常驻求解服务可用。后续连接服务时，继续执行任务既有的额度、版本匹配和证据校验。

实现：[外部适配器](../server/mission-executors.js)、[Blender CLI](../scripts/run-mission-render.mjs)、[实际 Blender 渲染脚本](../scripts/blender/render_mission.py)、[TensorFEM 执行器](../scripts/tensorfem-mission-executor.py)。

## 部署配置

构建任务 Worker：

```bash
node scripts/build-mission-worker.mjs
```

输出 `build/mission/index.js` 和 `build/mission/manifest.json`。构建只产生部署文件，不会创建云资源或发布站点。当前构建清单指定脚本名 `tensorarchitect-missions`、兼容日期 `2026-12-07`。

通过原生 Cloudflare 部署配置以下绑定与迁移；不将令牌写入仓库或前端代码：

| 名称 | 类型 / 配置 |
| --- | --- |
| `MISSION_DB` | D1，数据库名 `tensorarchitect-missions`；执行 `server/mission-migrations.sql` |
| `MISSION_WORKFLOW` | Workflow，名称 `tensorarchitect-design-mission`，类 `DesignMissionWorkflow` |
| `MISSION_COORDINATOR` | Durable Object，类 `DesignMissionCoordinator`；迁移 tag `mission-v1`，`new_sqlite_classes: ["DesignMissionCoordinator"]` |
| `AI` | 使用 Cloudflare 模型时的 Workers AI 绑定 |
| `DESIGN_PROVIDER` / `DESIGN_MODEL` | 当前默认 `cloudflare` / `@cf/meta/llama-3.3-70b-instruct-fp8-fast`；以部署配置与状态接口为准 |
| `MISSION_SERVICE_TOKEN` | 私有后台认证 secret；与 Sites 代理的对应 secret 一致 |
| `MISSION_BUCKET` | 可选 R2；未连接时使用 D1 分块回退 |
| `MISSION_TRUSTED_ORIGIN` | 可选额外来源限制 |
| `MISSION_BLENDER_URL` / `MISSION_BLENDER_TOKEN` | 可选 Blender HTTPS 根地址 / secret；当前未配置 |
| `MISSION_TENSOR_URL` / `MISSION_TENSOR_TOKEN` | 可选 TensorFEM HTTPS 根地址 / secret；当前未配置 |

30 秒 CPU 预算属于 Durable Object 的默认执行环境；不要为普通 Worker HTTP 请求添加 `limits.cpu_ms = 30000`，本轮不通过调整该项或升级套餐获取执行能力。Blender / Python 仍在外部服务运行。Workflow 的阶段超时与外部服务超时另行控制，整个任务也受调用与轮次额度约束。

Durable Object 的 SQLite 迁移只创建协调器类别；任务索引、事件和不可变对象表由上述 D1 SQL 创建。保留定时调度入口，使 `scheduled()` 的 outbox / 工作流状态对账能在用户关闭页面后运行。首次部署或发布升级时，验证绑定、迁移、定时触发与实际任务均可运行。

Sites 服务端设置：

| 名称 | 用途 |
| --- | --- |
| `MISSION_GATEWAY_URL` | 任务 Worker 的 HTTPS 根地址；也支持 `MISSION_GATEWAY` service binding |
| `MISSION_GATEWAY_TOKEN` | 代理认证 secret，对应 `MISSION_SERVICE_TOKEN` |

随后沿用现有 Sites 构建与发布流程更新前台；继续使用原 URL 与站点访问权限。部署完成后读取 `/api/missions/status`，再创建、关闭页面、重新打开真实任务，核对后台执行与持久记录。原有建筑 AI 网关配置不承担新任务存储或调度。

## 当前存储和入口限制

前端导入模型文件上限为 1.8 MiB，提交前还会对模型、委托、设置和幂等标识一起序列化后的 UTF-8 字节数检查 2 MiB 上限，与 Sites 代理一致。私有任务服务本身的 8 MiB 输入限制不会绕过这个前台限制。D1 回退每个对象最多 8 MiB、每任务对象数据最多 64 MiB、总对象数据最多 240 MiB；这些是本实现的显式额度，不是账户套餐说明。达到限制会报错并保留已有任务。R2 已有可选接入路径，本轮不为其自动升级套餐。

模型、反馈、导出和多轮快照都会消耗存储，当前是有额度的试点执行能力。创建时默认最多 3 轮、6 次模型调用、最多 2 个几何修正批次（同一批次覆盖本轮候选）、1 次渲染与 1 次 Tensor 任务；具体消耗以保存的 `budget` 为准。暂停 / 取消会阻止旧执行提交新结果，已经发送到外部服务的调用不保证撤销或退回费用。

## 验证与证据

针对本轮核心、状态机、代理、外部执行适配和 UI 的测试命令：

```bash
node --test tests/design-mission.test.mjs tests/mission-runtime.test.mjs tests/mission-proxy.test.mjs tests/mission-executors.test.mjs tests/mission-ui.test.mjs
```

仓库完整验证沿用：

```bash
npm test
npm run check
```

本地 Blender 验收必须提供包含真实项目、模型摘要和修订号的执行请求：

```bash
node scripts/run-mission-render.mjs /absolute/path/request.json /absolute/path/render-output
```

TensorFEM 本地数值验收使用固定版本的真实 TensorFEM checkout：

```bash
python scripts/verify-tensorfem-mission.py --tensorfem-root /absolute/path/TensorFEM --output /absolute/path/mission-tensorfem-validation.json
```

已保存的 [TensorFEM 数值验收报告](./mission-tensorfem-validation.json) 对应明确的独立算例、输入门禁及失败检测，报告内保留实际版本和结果；它不是庭院学习中心结构验收。

本轮真实 Blender 执行有独立的 [验收报告](./mission-blender-validation.json)、[实际渲染图](../examples/mission-render-validation/render.jpg)、[执行证据](../examples/mission-render-validation/render-evidence.json) 与 [可编辑 Blender 场景](../examples/mission-render-validation/model.blend)。这些文件对应报告中的确定性模型和实际本地渲染；它们不是某个云端 AI 任务的已完成渲染，也没有使用首页旧图替代新执行成果。线上候选应继续以各自任务记录、来源摘要和实际返回的文件为准。

[HTTP 执行器真实联调报告](./mission-http-render-validation.json) 记录了回环 HTTP 请求从 `202 pending` 到真实 Blender CLI 执行完成的全过程及成果摘要。此验收没有部署持续公网服务。

[云端 AI 任务验收报告](./mission-cloud-validation.json) 对应显式合成 QA 服务任务：真实模型规划、持久工作流、候选几何、检查与修复，以及从 D1 重新取回的交付文件。实际结果保留了一个无法生成的分支与两个仍需调整的有效候选，不把任务执行结束等同于设计问题全部解决。该报告不代表真人登录后的浏览器端到端验收。
