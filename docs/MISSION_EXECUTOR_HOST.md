# Linux Blender / TensorFEM 执行器入口

`scripts/mission-executor-host.mjs` 为现有任务后台提供真实 HTTP 执行入口。它接收固定格式的建筑项目 JSON，排队调用仓库内的 Blender / TensorFEM 脚本，并保存可核对的完成结果。

**这是可部署的宿主程序，当前不代表已经有线上 Linux 执行服务。** 它默认只监听 `127.0.0.1`，正式使用需要持续运行的 Linux 机器、持久私有目录与 HTTPS 反向代理。本轮不创建托管资源、不开放公网端口，也不升级账户套餐。

## 本地依赖与启动

依赖为 Node 标准库与仓库现有代码，没有新的 npm 包或 Docker 依赖。实际任务还需要宿主机已安装的工具：

- 渲染：可运行 Cycles 的 Blender，通过 `BLENDER_BIN` 指定。
- 求解：通过 `PYTHON_BIN` 指定的 Python 环境及 TensorFEM / PyTorch 依赖；`TENSORFEM_ROOT` 指向受检的固定版本 checkout。
- 当前 TensorFEM 固定版本由 `scripts/tensorfem-mission-executor.py` 中的 `TENSORFEM_REVISION` 定义。执行时核对 Git revision、源码和模块加载位置，拒绝改动或错版。宿主不会下载仓库或安装依赖。

在已准备的机器上，通过受保护的服务环境配置变量，再启动：

```bash
node scripts/mission-executor-host.mjs
```

| 环境变量 | 内容 / 默认值 |
| --- | --- |
| `MISSION_EXECUTOR_TOKEN` | 必填服务端密钥，32–512 字符；不得提交到仓库或前端 |
| `MISSION_EXECUTOR_DATA` | 私有数据目录，默认 `/tmp/tensorarchitect-executor`；生产改用持久磁盘目录，权限 `0700` |
| `MISSION_EXECUTOR_HOST` | 默认 `127.0.0.1`；HTTPS 反向代理连接此地址 |
| `MISSION_EXECUTOR_PORT` | 默认 `8788` |
| `MISSION_EXECUTOR_MAX_QUEUED` | 排队和执行中任务合计上限，默认 `24`；实际执行并发固定为 `1` |
| `MISSION_EXECUTOR_RENDER_TIMEOUT_MS` | 宿主对子进程的总超时，默认 `615000`；已有 Blender CLI 另有自己的执行时限 |
| `MISSION_EXECUTOR_TENSOR_TIMEOUT_MS` | Tensor 子进程总超时，默认 `180000` |
| `BLENDER_BIN` | Blender 可执行文件，默认 `blender` |
| `PYTHON_BIN` | 固定 Python 可执行文件，默认 `python3` |
| `TENSORFEM_ROOT` | 固定版本 TensorFEM checkout；缺失时求解任务明确失败，不报告已求解 |

`/tmp` 适合本地验证，不能承担机器重建后的成果保存。程序不自动删除已完成或失败任务；管理员需要按业务保留期限管理磁盘。删除幂等记录后重新提交可能重新执行，应先核对已有成果和实际费用。

## HTTP 契约

所有接口均要求：

```http
Authorization: Bearer <MISSION_EXECUTOR_TOKEN>
```

执行和查询使用同一请求，避免单独的无身份成果路径：

```http
POST /v1/render
Content-Type: application/json
Idempotency-Key: <jobId>
```

求解路径为 `POST /v1/tensor`。请求总大小限制为 **2 MiB**，按实际接收字节计算，包含分块传输；不接受压缩请求体。`Idempotency-Key` 必须与 JSON 的 `jobId` 完全一致。

请求结构与 `server/mission-executors.js` 一致：

```json
{
  "format": "tensorarchitect-executor-request",
  "schemaVersion": 1,
  "kind": "render",
  "jobId": "a-stable-render-job-id",
  "missionId": "the-mission-id",
  "candidateId": "the-candidate-id",
  "sourceHash": "SHA-256 of serializeBuildingProject(project)",
  "sourceRevision": 1,
  "project": "这里必须是完整标准建筑项目对象",
  "render": {
    "engine": "CYCLES",
    "width": 1280,
    "height": 800,
    "samples": 64,
    "view": "courtyard",
    "decorations": false
  }
}
```

上例是结构说明，不是可执行请求。`sourceHash` 必须为真实的 64 位十六进制摘要，`project` 必须为真实对象。Tensor 请求将 `kind` 改为 `tensor`，使用 `analysisJob` 代替 `render`；分析任务由已有 `createTensorSolverJob` 生成。

接收并保存后返回 `202`：

```json
{
  "status": "pending",
  "jobId": "a-stable-render-job-id",
  "sourceHash": "对应输入摘要",
  "sourceRevision": 1
}
```

客户端重复发送同一 `jobId` 和相同语义的 JSON 查询状态。对象键顺序不影响请求摘要；同一 `jobId` 用于不同请求返回 `409 idempotency_conflict`，不会新建第二份任务。排队和执行期间继续返回 `202 pending`。

经过实际运行与校验的结果返回 `200`，包含：

```text
status: completed
jobId / sourceHash / sourceRevision
execution: 实际执行器、版本、开始和完成时间、来源模型信息
artifacts[]: filename / mime / sha256 / base64 / name
result: TensorFEM 原始实际求解结果（仅 Tensor）
engineeringApproved: false
```

成果响应最多 8 MiB，成果原始字节合计最多 6 MiB，每项 base64 字符串也有对应上限，与上游适配器一致。所有文件摘要、来源版本和基本图像签名在发布完成状态前核对。Tensor 只有实际执行成功的 `solved` / `requires-review` 结果能形成完成响应；原始结果状态继续保留，完成响应不代表工程签审。

失败任务以 `200` 返回终态 `status: failed`、原因和空成果列表。验证错误使用相应 4xx；队列满等临时条件使用 503。`GET /health` 也需要 Bearer，返回宿主是否接收请求及当前排队 / 执行数量，不代表 Blender 或 Tensor 已完成验收。

## 固定执行路径

渲染通过固定 Node 子进程启动 `scripts/run-mission-render.mjs`。该入口调用现有 `renderMissionRequest()`，校验规范模型摘要、导出实际网格，再异步运行固定 Blender Python 脚本。HTTP 接收与状态查询不等待长时间渲染完成。

Tensor 通过固定的 `PYTHON_BIN` 启动 `scripts/tensorfem-mission-executor.py`，传入本任务磁盘中的标准项目、分析 JSON 和预期摘要。结果与执行证据分别生成 JSON 成果，保留 TensorFEM 返回的真实数值、状态及版本。

请求不能提供可执行文件路径、脚本、命令或下载地址；未知顶层和渲染设置字段会被拒绝。没有 shell 拼接、任意模型代码执行或 URL 下载逻辑。宿主密钥不传入子进程环境。

## 磁盘与重启行为

目录布局：

```text
MISSION_EXECUTOR_DATA/
  host.lock
  jobs/<sha256(jobId)>/
    request.json
    state.json
    result.json
    process.log
    output/
```

真实请求文件是私有业务数据，不是日志。记录和结果以临时文件、`fsync`、原子重命名提交；运行状态在启动子进程前落盘。任务状态包括 `queued`、`running`、`completed`、`failed`，成果另有内容摘要。读取已完成记录时重新核验摘要，损坏记录不会触发静默重算。

数据目录具有独占宿主锁，不允许两个宿主同时使用。每次启动：

- 尚未开始的 `queued` 任务校验后继续排队。
- 先前的 `running` 一律记为 `failed / interrupted`，即使磁盘已有未确认的输出，也不会自动改为完成或重复运行。
- 在 Linux 上，仅按固定脚本和当前任务目录匹配、停止本宿主用户的遗留子进程。正式运行仍应使用能管理整个子进程组的进程监管器。
- 已完成任务通过磁盘摘要校验后复用；已失败任务保持失败。需要重新执行时，必须由任务调用方明确使用新的 `jobId`。

正常 `SIGTERM` / `SIGINT` 会停止接收新请求、终止当前固定子进程、保存中断状态，并保留尚未执行的队列。日志只记录事件类型、任务摘要前缀、执行类型、状态和错误代码，不记录 HTTP headers、密钥或完整委托。

## 常驻服务与 HTTPS

以下仅为运维示例，不代表本轮已安装或启动该服务。使用独立系统用户、持久目录和受保护的环境文件：

```ini
[Unit]
Description=TensorArchitect external executors
After=network.target

[Service]
Type=simple
User=tensorarchitect
Group=tensorarchitect
WorkingDirectory=/opt/tensorarchitect
EnvironmentFile=/etc/tensorarchitect/executor.env
Environment=MISSION_EXECUTOR_DATA=/var/lib/tensorarchitect-executor
StateDirectory=tensorarchitect-executor
StateDirectoryMode=0700
ExecStart=/usr/bin/node /opt/tensorarchitect/scripts/mission-executor-host.mjs
Restart=on-failure
KillMode=control-group
TimeoutStopSec=20
UMask=0077

[Install]
WantedBy=multi-user.target
```

环境文件至少配置令牌与可执行文件路径，文件内容只允许服务管理员读取。TLS 反向代理应指向回环端口，保留 `Authorization` / `Idempotency-Key`，允许所需 JSON 大小并避免记录这些请求头或 body。不要将 `process.log`、请求文件或数据目录作为静态目录公开。

确认 HTTPS 服务可用后，在任务 Worker 服务端连接：

| Worker 变量 | 对应配置 |
| --- | --- |
| `MISSION_BLENDER_URL` | 服务 HTTPS 根地址，不含路径、查询参数或 fragment |
| `MISSION_BLENDER_TOKEN` | 与宿主 `MISSION_EXECUTOR_TOKEN` 一致的 secret |
| `MISSION_TENSOR_URL` | 同一宿主或另一个已准备的 Tensor HTTPS 根地址 |
| `MISSION_TENSOR_TOKEN` | 对应宿主 secret |

宿主超时、任务后台轮询期限和实际计算规模应一起验收。后台停止等待不代表宿主结果已产生；任何一层缺少完成证据时继续显示待处理或失败状态。

## 验证

标准库 HTTP 测试：

```bash
node --test tests/mission-executor-host.test.mjs
```

这些测试覆盖认证、输入字节界限（含分块）、幂等冲突、并发控制、来源不匹配、磁盘复用、损坏记录和重启中断。测试内的响应夹具只验证传输契约，不冒充 Blender 图像或 Tensor 数值验收。

实际验收应使用真实任务 JSON：通过 HTTP 提交渲染请求，保存第一次 pending 和最终 completed 响应，核对模型摘要、`render-evidence.json`、图像文件摘要；使用真实固定版本 TensorFEM 与已确认分析输入核对对应求解。已有本地数值报告见 [TensorFEM 验收记录](./mission-tensorfem-validation.json)，其范围不能自动扩展到新的建筑候选。
