# Agent 现场模块执行与验证复用

本执行层让 agent 为当前任务编写、组合和运行 JavaScript 工具模块。几何、场景和工程结果的正确性由调用方的独立检查器判断，模块不能自行签发验证结论。既有工具没有覆盖任务时，可以开发新模块；本执行层不要求任务属于预置建筑类型。

## 调用合同

入口位于 `server/agent-module-runtime.js`：

```js
const result = await executeAgentModule({
  source: "import { area } from './deps/geometry.js'; export default input => ({value:area(input.width,input.height)});",
  codeHash: optionalPreviouslyRecordedSHA256,
  dependencies: [{
    specifier: 'deps/geometry.js',
    source: 'export const area = (width, height) => width * height;',
    codeHash: optionalDependencySHA256
  }]
}, {input: {width: 10, height: 8}, env});
```

根模块导出 `default function(input)` 或 `run(input)`，返回纯 JSON 对象。场景任务的返回对象还须通过 `agent-scene.js` 的模型和需求检查。模块输入的字段约束由任务服务按保存的 `inputSchema` 验证；本执行层额外检查 JSON 有效性、深度和字节数。

依赖最多六个，挂载路径必须是唯一的 `deps/name.js`，来源由上层按当前身份检索。运行时不会从 URL、npm 或宿主文件系统补齐依赖。传入的源码 SHA-256 不一致时，在执行前拒绝；依赖列表按路径排序后生成独立摘要。生成模块可以组合已保存模块，避免把每一项底层能力重新写一遍。

## 生产运行时

Cloudflare Worker 上传元数据需要增加以下绑定，名称保持固定：

```json
{"name":"AGENT_MODULE_LOADER","type":"worker_loader"}
```

执行层使用 Dynamic Workers 创建单次独立 Worker，并显式设置空环境、禁止网络访问及 CPU/子请求上限。模块源码、调用包装器和已解析依赖作为独立 ES modules 注入；用户源码不会通过 `eval` 或 `Function` 在应用宿主执行。Worker Loader 的正式接口及绑定方式见 [Getting started](https://developers.cloudflare.com/dynamic-workers/getting-started/)；网络隔离的语义见 [API reference](https://developers.cloudflare.com/dynamic-workers/api-reference/)，CPU 配额见 [Custom resource limits](https://developers.cloudflare.com/dynamic-workers/usage/limits/)。

每次调用使用新 Worker，防止前一输入修改模块全局状态后影响下一任务。旧版仅提供 `get()` 的绑定使用唯一调用 ID。模块实现和验证资产仍可按内容摘要复用，独立执行不要求重新开发工具。

| 项目 | 默认或硬上限 |
| --- | --- |
| 根模块源码 | 128 KiB |
| 依赖 | 最多 6 项，每项 128 KiB，全部源码合计不超过 512 KiB |
| JSON 输入 | 1 MiB，嵌套深度不超过 40 |
| JSON 输出 | 1,500,000 字节；宿主再次独立执行流式大小限制 |
| CPU | 默认 1,000 ms，调用方最多设置 2,000 ms |
| 总时限 | 默认 5,000 ms，调用方最多设置 15,000 ms |
| 网络和子请求 | `globalOutbound:null`，`subRequests:0` |
| 运行环境 | 空对象；应用密钥、D1、R2、任务身份等不传给生成模块 |

本版本运行合同固定 `compatibilityDate=2026-12-01` 和 `AGENT_MODULE_RUNTIME_VERSION=1.0.0`。原生程序、Blender、Python 科学软件与外部计算服务仍通过相应工具适配器调用；缺少这些执行资源时保持真实未执行状态。

绑定缺失会抛出 `module_runtime_unconfigured`；模块源码可以保存，不能被展示成已经执行。加载失败、缺少依赖、非法输出、超限及取消均返回有类型的失败。任何失败均不自动采用输出。

### 配置状态与实际运行核验

`GET /api/agent/status` 保持被动读取。`runtime.configured` 只表示当前后台绑定提供可调用的 Loader API；`runtime.verification` 单独报告当前进程中的固定样例核验状态。配置存在不会自动产生 `passed`。业务的新建、复用和继续操作保留既有身份、公开额度和准入检查。

新增 `GET /api/agent/runtime-check` 在既有可信网关、签名访客或私有身份以及同源检查之后运行。它只接受该精确路径和 GET，不接受 query、源码、参数或 POST，也不会初始化任务存储。程序仅运行两次应用自有的固定矩形面积模块，检查显式依赖、42/56 两个不同输入结果、每次新 Worker 的局部计数、空环境以及全局 fetch 被拒绝。每次调用上限为 25 ms CPU、1 秒总时限和 2 KiB 输出，复用现有 `globalOutbound:null` 与 `subRequests:0`。

响应保留两次执行摘要和实际检查；成功为 HTTP 200 / `passed`，失败或缺少绑定为 HTTP 503 / `failed` 或 `unconfigured`。未配置响应明确列出 `requiredBinding: {name:'AGENT_MODULE_LOADER', type:'worker_loader'}`。对未知失败不会推定原因，也不会泄露底层异常内容。公开 API 返回 `Cache-Control: no-store`；后台针对同一 Loader 在本进程内合并在途请求，并保留成功或失败结果 60 秒。缓存命中显式标记，不能作为新的执行时间；新进程或新部署需要新的核验。

该诊断不调用模型、不提交 Agent 任务、不读写 D1/R2/DO、不保存项目和工具库，也不消耗或改写任务历史。它不能替代生成模块的独立设计检查、模型推理可用性或工程验收。`global-fetch-rejected` 记录的是固定尝试的实际结果，网络隔离还依赖执行记录中的明确禁网配置。

Cloudflare [当前产品可用性](https://developers.cloudflare.com/dynamic-workers/pricing/)要求 Workers Paid plan。2026-12-09 的部署尝试已由 Cloudflare 返回 HTTP 403 / 错误 10195，表示当前账户不能启用 Worker Loader；保留现有绑定继续发布，不自动修改计费。此具体账户限制属于部署证据，不能从任意一次 `unconfigured` 响应推定出来。本地 workerd 通过也不证明该账户已开通生产 Dynamic Workers；必须在真实目标域名取得 `passed` 才能报告生产隔离执行已连通。原有内置专业工具不依赖此绑定。

## 执行记录与复用边界

成功返回 `{output, execution}`。执行记录由宿主生成，包含根源码 `codeHash`、各依赖摘要、`dependencyHash`、包装器摘要、输入/输出摘要、完整 `executionFingerprint`、运行时版本、限制及执行起止时间。

`executionFingerprint` 绑定源码、依赖、输入、包装器、兼容日期、限制和隔离配置。输入键顺序不影响摘要。依赖或根源码变更都会使完整身份变化。`executed:true` 表示本次实际得到了可解析输出，**不表示设计要求、几何或工程验证通过**。

上层可把已通过的模块验证记录保存为能力资产。复用时，应匹配源码、依赖、运行时与检查器版本及适用范围；每个新输入仍执行当前需求的检查。模块自述的成功、分数和通过标记不构成证据。历史结果的缓存命中应单独标为结果复用，不能改写为新的运行记录。

## 本地与 CI 验证

`scripts/agent-module-local-worker.mjs` 提供显式测试适配器，使用固定的 `workerd` 开发依赖，实际启动独立 workerd 进程、Worker Loader 和子 Worker。每次创建空环境与回环监听，完成或取消后结束进程并移除临时文件；生成模块同样不获得网络或宿主绑定。

```bash
node --test tests/agent-module-runtime.test.mjs
node --test tests/agent-runtime-check.test.mjs
node scripts/agent-module-local-worker.mjs
```

程序化调用须明确传入 `createLocalAgentModuleExecutor({allowTrustedFixtures:true})`。此路径仅用于已审阅的本地/CI 样例，生产 Worker 不导入该脚本，也不会自动回退到它。workerd 官方 CLI 明示它不是完整的宿主操作系统安全沙箱；因此不把本地测试适配器作为接收公共任意源码的服务。

回归包含真实 ES module 与依赖组合、跨调用状态隔离、网络拒绝、空绑定、未挂载导入、语法和运行失败、输出超限、非法 JSON 及无限计算终止。协议测试另外核对生产绑定获得的环境、限制和摘要。真实 workerd 测试与 Cloudflare 线上执行属于不同证据，发布记录必须分别注明。
