# Tensor Agent 工具与成果平台

TensorArchitect 0.11 把平台重心放在可复用能力、实际执行证据和可使用成果上。Agent 根据目标决定调用、组合或补充哪些工具；建筑类型和既有布局策略是工具的适用范围。公园、开放空间或新的空间任务不需要先映射成庭院教学楼。

当前端到端实现面向建筑、景观与空间设计：自然语言目标进入任务服务，生成或复用参数化 JavaScript 模块，实际执行后得到通用场景；平台进行独立检查、持久保存模块和任务版本，再提供查看、继续反馈与同源交付。它尚未成为可以在公网任意安装软件或运行任意语言的通用执行主机。

## 能力如何沉淀

1. **发现。** 读取内置工具目录及当前身份保存的模块，检查版本、参数接口、适用范围和历史验证输入。缺少某类项目模板不会自动替换用户目标。
2. **决定复用或补齐。** 适用模块可直接接受新参数；其他情况由 agent 开发纯 JavaScript ES module，或把已保存模块作为明确源码依赖组合。
3. **隔离执行。** 根源码、依赖、包装器和参数分别计算摘要。生产通路使用独立 Dynamic Worker，生成代码没有应用凭据、存储绑定或出网能力。绑定缺失时返回未配置，保留源码和执行状态。
4. **独立验收。** 模块返回场景数据。几何内核检查有限坐标、拓扑、边界以及有明确定义的数量、面积和路径要求。模块自述的评分与“已通过”字段不能代替检查。
5. **保存能力。** 新模块需要同一输入的实际重复执行、至少两份不同合法输入的实际输出，以及参数变化响应。平台记录这些输入上的验证范围、源码与依赖摘要、输入 schema、运行时和检查器版本。
6. **复用并检查新成果。** 已验证能力避免重复开发和重复建立基础证据；每次新输入仍运行模块和当前需求检查。旧输入通过不等于新场地、荷载、法规或审美要求通过。
7. **交付与继续。** 场景、报告、模块源码/完整 bundle、SVG、OBJ、Blender 脚本与任务版本关联保存。反馈产生新轮次，先前结果仍能按轮次读取。

这些行为分别由 [工具目录](../dist/core/agent-tool-catalog.js)、[任务运行器](../server/agent-runner.js)、[模块存储](../server/agent-store.js)及[隔离运行时](AGENT_MODULE_RUNTIME.md)实现。工具库按服务端身份范围隔离，目前没有把所有访客产生的代码自动公开为全站共享模块。

## 已有工具入口

```bash
npm run agent:tools -- list
node scripts/agent-tools.mjs list --query scene
node scripts/agent-tools.mjs inspect scene.analyze
```

CLI 的 stdout 是一个 JSON 文档。通过 npm 调用时，npm 可能额外打印命令标题；自动化消费者可以直接调用 `node scripts/agent-tools.mjs` 或使用 `npm --silent run agent:tools -- ...`。

| 工具 ID | 实际执行内容 | 证据范围 |
| --- | --- | --- |
| `scene.validate` | 规范化通用场景并拒绝非法几何 | 场景合同及几何合法性 |
| `scene.analyze` | 计算数量、面积、范围、路径图及显式要求 | 当前输入的计算结果；其他要求为 `unknown` |
| `scene.mesh` | 场地及对象的同源三角网格 | 可定位对象、实际顶点和面 |
| `scene.export.svg` / `scene.export.obj` | 平面 SVG / 米制 Z 向上 OBJ | 与实际场景一致的几何交付 |
| `scene.export.blender` | 嵌入同源网格的独立 Python 脚本 | 脚本导出；运行后才产生 Blender 渲染证据 |
| `building.layout` | 已有正交建筑包络与房间参数布局 | 该专项工具的三种走道策略 |
| `building.windows` / `building.connectivity` | 已建模外窗与建筑交通连接检查 | 实际几何拓扑；不替代采光、消防或无障碍验收 |
| `building.export.ifc` | 规范建筑项目导出 IFC4 | 建筑实体与已支持关系；通用场景需语义转换 |
| `blender.render` / `tensorfem.solve` | 外部执行器适配入口 | 目录存在不代表服务已连接或本次已经执行 |

目录条目含 `version`、`availability`、`inputFormat`、`outputFormats`、`source` 和 `verification`。CLI 调用未连接的外部适配器返回 `executed:false` 和退出码 3，不制造渲染或计算结果。

## 通用场景合同

所有几何使用米制，X/Y 在地面，Z 向上。`kind` 是自由语义标签；平台不以对象名称推断工程通过。`site` 是保留对象 ID，其他 ID 需要唯一。

```json
{
  "format": "tensorarchitect-agent-scene",
  "version": 1,
  "name": "当前空间方案",
  "units": "m",
  "site": {"boundary": [[0,0],[60,0],[60,40],[0,40]]},
  "objects": [{
    "id": "activity-surface",
    "name": "活动场地",
    "kind": "activity",
    "geometry": {"type":"polygon","points":[[8,8],[24,8],[24,20],[8,20]],"z":0.02,"height":0.1},
    "material": {"color":"#c7aa82"}
  }],
  "assumptions": ["场地尺寸是概念设计输入，尚未绑定测绘资料。"]
}
```

| `geometry.type` | 字段及含义 |
| --- | --- |
| `polygon` | `points` 外环、可选 `holes` 孔洞环；`z` 为底面，`height` 可为 0。凹多边形和合法孔洞参与真实三角化。 |
| `path` | `points` 中心线、`width` 宽度、`z` 底面、`height` 厚度、`closed` 是否闭合。圆角截面采用采样合并；步行连接标高取 `z+height`。 |
| `box` | `x,y,z,width,depth,height,rotation`；`x/y` 为基点，`rotation` 为绕该基点的角度制旋转。 |
| `cylinder` | `x,y` 为圆心，`z` 为底面，`radius,height` 为半径和高度。 |
| `sphere` | `x,y,z` 为球心，`radius` 为半径。 |

规范化场景拒绝额外未知字段、非有限数值、退化或自交多边形、非法孔洞和重复 ID。当前最多 500 个设计对象、8,192 个输入几何点，显示网格另有 120,000 顶点/240,000 三角面预算。极密路径的截面合并也有复杂度限制；应拆分任务或提供明确多边形。场景格式上限不是公网任务可以一直使用的存储承诺。

`agentSceneMesh` 返回 `{vertices, faces, objects, bounds, units}`；所有 `faces` 是三角形，含 `objectId/kind/color`，`objects` 记录各对象的顶点和面范围。场地对象也包含在网格中。同一网格同时用于页面显示、OBJ 和 Blender。不同设计对象不自动做布尔合并；相同标高的重叠对象可能产生共面伪影。连续路径网络可以在同一 `path` 内建模，复杂交汇可由明确的合并多边形或后续并集模块表达。

### 计算要求与 `unknown`

`scene.analyze` 接受场景本身，或 `{scene, requirements}`。需求支持：

```json
{
  "scene": {"...": "完整场景"},
  "requirements": {
    "criteria": [
      {"id":"activity-count","type":"object-count","kind":"activity","min":1},
      {"id":"activity-area","type":"area","kind":"activity","min":120},
      {"id":"network","type":"path-connected","kind":"walkway"},
      {"id":"width","type":"path-width","kind":"walkway","min":2.5},
      {"id":"boundary","type":"within-site"}
    ],
    "manualChecks": ["复核整体体验、无障碍坡度与当地规范要求。"]
  }
}
```

`object-count`、`area`、`area-ratio` 接受 `min/max`；`path-width` 接受 `min`；可选 `kind` 精确筛选语义类别。`area-ratio` 是相对场地面积的 0–1 比率。路径连通按实际有宽度线段接触和同一完成面标高计算，不能据此宣布坡度、疏散、无障碍或流量通过。

面积统计明确区分投影面积求和与覆盖并集：多边形扣除孔洞，圆形使用实际半径；选择对象发生重叠时，面积/覆盖率要求保持待核验。路径的长度×宽度仅列作估计，转弯、自交与端盖的精确解析覆盖未计算，不用于声称面积验收通过。报告包含 `pass/fail/unknown`、实际指标、关联对象与计算证据。未知检查类型、人工审阅及完整设计接受保持 `unknown`，并始终保留 `engineeringApproved:false`。

## 本地 CLI：调用与交付

内置工具不需要调用模型。下面使用仓库内明确标注的验证夹具：

```bash
node scripts/agent-tools.mjs run scene.analyze \
  --input docs/validation/agent-scene/scene.json

node scripts/agent-tools.mjs run scene.export.svg \
  --input docs/validation/agent-scene/scene.json --output /tmp/agent-plan.svg

node scripts/agent-tools.mjs run scene.export.obj \
  --input docs/validation/agent-scene/scene.json --output /tmp/agent-scene.obj

node scripts/agent-tools.mjs run scene.export.blender \
  --input docs/validation/agent-scene/scene.json --output /tmp/agent-scene.py
```

省略 `--input` 或指定 `--input -` 时从 stdin 读 JSON。默认结果放在 stdout 的 `result`；使用 `--output` 时导出原始文本或结果 JSON，stdout 返回文件路径、字节数和 SHA-256。所有输入文件上限为 2 MiB，运行时与场景合同还有各自更小的限制。退出码 0 表示调用完成，1 表示参数/输入/运行错误，2 表示实际检查存在 `fail`，3 表示外部执行器未配置；0 不消除 `unknown`。

### 已保存模块的新输入

完整 bundle 包含 `source`、`inputSchema`、源码摘要及明确的依赖源码。任务 API 的 `module-bundle` 成果适合保存；模块列表只有发现所需的元数据，不能当作完整依赖包使用。

```bash
node scripts/agent-tools.mjs run-module \
  --bundle docs/validation/agent-scene/reviewed-module.json \
  --input docs/validation/agent-scene/reviewed-input.json \
  --trusted-local --output /tmp/agent-local-result.json
```

`--trusted-local` 明确选择已经审阅的本地 CI/dev 验证路径。CLI 不从 URL 下载 bundle，不把源码导入 Node 宿主，也不使用宿主 `eval`。它调用[固定 workerd 本地适配器](../scripts/agent-module-local-worker.mjs)，每次创建独立进程与 Worker，随后重新校验新场景。已有 `codeHash` 或依赖摘要与源码不一致时拒绝执行。输出的 `priorValidation.adopted:false` 表示旧包中的通过标签没有被当作本次验收；CLI 本身不把模块提升到持久工具库。workerd 开发适配器不是完整操作系统安全沙箱，未知公共源码使用部署的隔离通路。

可通过 `--requirements requirements.json` 指定本次要求，格式为 `{intent,assumptions,criteria,manualChecks}`。省略时仍执行几何基础检查，完整任务接受保持待核验。

## Agent HTTP API

入口位于 [server/agent-service.js](../server/agent-service.js)。通过工作台同源代理访问；身份来自可信网关或签名访客 cookie，调用者不能以参数指定他人的 owner。下例的 `AGENT_SITE` 应换成已经获准访问的实际部署。公开部署可先 GET 建立访客会话；私有部署仍需要其有效登录会话。示例不把后台服务令牌交给页面或任意客户端。

```bash
AGENT_SITE='https://your-authorized-workspace.example'
AGENT_COOKIES="$(mktemp)"
curl --fail-with-body --cookie-jar "$AGENT_COOKIES" \
  "$AGENT_SITE/api/agent/status"
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  "$AGENT_SITE/api/agent/tools?q=scene"
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  "$AGENT_SITE/api/agent/modules"
```

`status` 分别返回模型、隔离执行、D1 存储和任务执行配置；以实际返回为准。`configured:true` 也不表示 Blender 或 FEM 已连接。

`GET /api/agent/runtime-check` 是单独的固定运行样例核验，使用相同的可信身份和同源边界，不接收用户源码/参数，不创建任务或写历史。它与被动 `status` 分开：缺少 Loader 时如实返回 HTTP 503 / `unconfigured`，配置存在后也须实际执行通过才能返回 `passed`。当前进程内 60 秒缓存命中会明确标记，详见[运行状态边界](AGENT_MODULE_RUNTIME.md#配置状态与实际运行核验)。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/agent/runtime-check` | 固定合成模块的隔离执行核验；不接受输入、不调用模型、不读写任务存储 |
| `GET /api/agent/tools?q=...` | 发现内置能力 |
| `POST /api/agent/tools/<tool-id>` | `{input:...}` 直接执行工具 |
| `GET /api/agent/modules` | 当前身份可复用模块与工具目录 |
| `POST /api/agent/modules` | 外部 agent 提交自编参数模块，创建独立执行与验收任务；验证通过后入库 |
| `GET /api/agent/modules/<module-id>` | 模块详情及根源码；依赖仅返回描述 |
| `POST /api/agent/modules/<module-id>/run` | 按模块 schema 接受新输入，创建重新检查的复用任务 |
| `POST /api/agent/tasks` | `{brief,title?,idempotencyKey?}` 创建自然语言目标任务 |
| `GET /api/agent/tasks` / `GET /api/agent/tasks/<task-id>` | 列任务 / 读取当前状态、输出和证据 |
| `POST /api/agent/tasks/<task-id>/continue` | `{feedback,expectedRevision,idempotencyKey?}` 新轮次反馈 |
| `GET /api/agent/tasks/<task-id>/artifacts/<format>` | 下载版本成果，可带 `iteration` / `revision` |

创建自然语言任务：

```bash
cat > /tmp/agent-task-request.json <<'JSON'
{
  "title": "社区公园概念方案",
  "brief": "在60米×40米的概念场地设计社区公园，包含连续步行路线、活动场地、休憩和种植空间。保留场地假设，真实检查边界、路径连通和2.5米最小路径宽度，未核验的专业要求列为待审阅。",
  "idempotencyKey": "park-concept-example-1"
}
JSON
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  -H "Origin: $AGENT_SITE" -H 'Content-Type: application/json' \
  --data-binary @/tmp/agent-task-request.json \
  "$AGENT_SITE/api/agent/tasks" --output /tmp/agent-task.json
```

从返回对象的 `task.id` 取得任务 ID，再读取进度和交付：

```bash
TASK_ID="$(node -p 'JSON.parse(require("fs").readFileSync("/tmp/agent-task.json","utf8")).task.id')"
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  "$AGENT_SITE/api/agent/tasks/$TASK_ID"
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  "$AGENT_SITE/api/agent/tasks/$TASK_ID/artifacts/json?iteration=1" \
  --output /tmp/agent-delivery.json
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  "$AGENT_SITE/api/agent/tasks/$TASK_ID/artifacts/module-bundle?iteration=1" \
  --output /tmp/agent-module.json
```

其他成果格式为 `svg`、`obj`、`blender`、`module`、`report`。任务尚未产生相应结果时，下载返回明确错误。需要固定页面所见版本时同时带上读取到的 `revision`；不一致返回 409。反馈提交同样须带当前 `expectedRevision`，避免覆盖新结果。

直接复用省去模型重新开发。以下假设所选模块的 schema 明确允许 `width/depth`；应先读取实际 schema，再准备参数：

```bash
MODULE_ID='mod_替换为当前身份目录中的实际ID'
cat > /tmp/agent-reuse-request.json <<'JSON'
{
  "input": {"width":72,"depth":48},
  "title": "新场地参数复用",
  "requirements": {
    "intent": "在新场地重新生成并检查边界",
    "assumptions": ["本轮仍为概念场地"],
    "criteria": [{"id":"boundary","type":"within-site"}],
    "manualChecks": ["复核功能和专业适用性"]
  },
  "idempotencyKey": "reuse-input-example-1"
}
JSON
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  -H "Origin: $AGENT_SITE" -H 'Content-Type: application/json' \
  --data-binary @/tmp/agent-reuse-request.json \
  "$AGENT_SITE/api/agent/modules/$MODULE_ID/run"
```

请求成功只表示任务已保存/投递。`queued/running`、`needs-review/completed/failed`、事件和执行回执共同说明当前状态。HTTP 或模型调用成功不是设计验收。

### 外部 agent 提交自己开发的模块

外部 agent 可以直接使用自己的模型、编辑器或开发流程，通过 `POST /api/agent/modules` 提交模块，不必调用平台内置模型。平台创建持久任务，按相同的独立 Worker、重复/不同输入执行和几何检查验证；只有通过验证的模块才进入当前身份的可复用工具库。失败会保留明确错误与执行证据，不自动调用内置模型改写提交的代码。

下面的文件包含一个参数化矩形活动场地模块，演示输入合同、不同测试输入和本轮要求。实际 agent 可替换 `source` 与相应 schema；`dependencyIds` 可引用当前身份已有的模块，平台按保存身份解析依赖源码。

```bash
cat > /tmp/agent-module-submit.json <<'JSON'
{
  "name": "参数化活动场地",
  "description": "按给定场地宽深生成内退2米的活动面，输出可独立检查的概念场景。",
  "source": "export default function(input) { const {width,depth}=input; return {format:'tensorarchitect-agent-scene',version:1,name:'参数化活动场地',units:'m',site:{boundary:[[0,0],[width,0],[width,depth],[0,depth]]},objects:[{id:'activity',name:'活动面',kind:'activity',geometry:{type:'polygon',points:[[2,2],[width-2,2],[width-2,depth-2],[2,depth-2]],z:0.02,height:0.1},material:{color:'#c7aa82'}}],assumptions:['概念场地，专业要求待核验。']}; }",
  "inputSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "width": {"type":"number","minimum":20,"maximum":100},
      "depth": {"type":"number","minimum":20,"maximum":80}
    },
    "required": ["width","depth"]
  },
  "input": {"width":60,"depth":40},
  "testCases": [{"name":"较小场地","input":{"width":36,"depth":24}}],
  "requirements": {
    "intent": "在给定场地内生成一处可编辑活动面",
    "assumptions": ["场地尺寸来自概念输入"],
    "criteria": [
      {"id":"activity-count","type":"object-count","kind":"activity","min":1,"max":1},
      {"id":"boundary","type":"within-site"}
    ],
    "manualChecks": ["复核使用体验、排水和当地专业要求"]
  },
  "dependencyIds": [],
  "idempotencyKey": "external-agent-activity-module-1"
}
JSON
curl --fail-with-body --cookie "$AGENT_COOKIES" \
  -H "Origin: $AGENT_SITE" -H 'Content-Type: application/json' \
  --data-binary @/tmp/agent-module-submit.json \
  "$AGENT_SITE/api/agent/modules" --output /tmp/agent-submitted-task.json
```

新提交返回 `{task}` 和 HTTP 202；合法幂等重试返回既有任务及 HTTP 200。随后按返回的 `task.id` 读取进度、检查证据和 `module-bundle` 成果。公开访客提交自编模块与创建新任务、直接模块复用一样，预留 3 MiB 存储并计 1 次计算请求。

持久创建、提交模块、直接模块复用及继续任务带 `idempotencyKey` 时，同一身份、路由、键和规范化请求内容的合法重试复用记录，跨日也不会重复扣额度；同键改变请求内容返回 409。省略该键则每次请求单独计量。直接调用无持久任务记录的工具仍每次计量。

## 版本、摘要和证据语义

| 字段 | 绑定的对象 |
| --- | --- |
| `codeHash` | 根模块源码字节 |
| `dependencyHash` | 显式依赖路径与各依赖源码摘要 |
| `inputSchemaHash` | 模块参数合同 |
| `wrapperHash` / `runtimeVersion` / `kernelVersion` | 执行包装器、运行时及验证内核版本 |
| `assetHash` / 模块 `id` | 源码、依赖、接口及验证版本组成的保存身份 |
| `inputHash` / `outputHash` / `executionFingerprint` | 本次输入、原始输出及完整执行设置 |
| `sceneHash` | 规范化场景的稳定 JSON 摘要 |
| `requirementsHash` | 本轮冻结的可计算要求与待审阅项 |
| `iteration` / `revision` | 任务成果轮次 / 持久记录修订 |

持久工具库校验保存身份与历史执行证据的对应关系。源码、依赖或参数接口改变需要重新验证。输入改变只复用能力，输出与本次需求重新检查。`executed:true` 表示获得真实执行输出，`contract-verified` 表示列出的输入与基础合同通过；两者均不授予工程批准。Blender 回执额外记录源场景、网格和脚本摘要，以及实际 PNG / `.blend` 的字节数与 SHA-256。

## 实际 Blender 验证与复现

[验证目录](validation/agent-scene/README.md)包含已审阅夹具的源场景、实际网格、完整导出脚本、渲染 PNG、执行证据和独立回读脚本。该样例是确定性软件验证夹具，没有宣称是本轮在线模型任务输出。

2026-12-07 的本地 Blender 4.3.2 / CPU Cycles 执行产生 640×480 图像和可编辑 `.blend`。随后独立 Blender 进程重新打开文件，比较全部 34 个网格对象、2,550 顶点、4,964 三角面和材质关联；最大坐标误差约 0.000001774 米，来自 Blender 单精度存储。实际结果和摘要见 [render-evidence.json](validation/agent-scene/render-evidence.json) 与 [readback-evidence.json](validation/agent-scene/readback-evidence.json)。`.blend` 不放入版本库，可用保留脚本重建。

```bash
blender --background --factory-startup \
  --python docs/validation/agent-scene/render-scene.py -- \
  --output /tmp/agent-blender-output --width 640 --height 480 \
  --samples 16 --threads 4
blender --background /tmp/agent-blender-output/scene.blend \
  --python docs/validation/agent-scene/verify-blend.py -- \
  --directory /tmp/agent-blender-output
```

导出脚本默认 1024×768、32 samples、CPU Cycles，也支持 `--engine eevee`。场景文字在 base64 JSON 中作为数据处理，不拼接为 Python 代码；提供源摘要时运行前验证。相机、光源与材质是展示设置，不代表定量日照验证。

## 当前范围与公开部署预算

当前稳定合同是 JavaScript 参数模块 → 空间场景 → 几何检查/交付。现场生成任意语言模块、任意软件安装、复杂曲面或地形求解、通用布尔实体及跨工具专业语义转换仍需开发相应能力。外部 TensorFEM 适配存在，但本 Agent 通路没有连接持续求解服务；既有专用工程工具的独立算例也不能代替新模型、新材料、边界条件和荷载的验算。

Blender 脚本生成和本地实际运行已有证据；公网 Agent 状态仍明确 `blenderRendering:false`，没有常驻 Blender 执行器。页面三维场景使用真实网格展示，不能把它标记成已完成云端 Blender 渲染。

公开访客默认每日最多 6 次计算请求；创建任务、提交自编模块、继续任务、直接复用模块和直接运行工具各计一次。每个新任务、自编模块提交或直接模块复用预留 3 MiB 存储预算；每日访客存储预算 8 MiB，在没有其他用量时最多容纳两个这样的新任务。全局累计存储预算默认 128 MiB，另受全局/IP 的每日预算控制，并与项目/CDE 存储共用计量。公开任务快照上限 350,000 字节、单模块上限 180,000 字节；每任务最多 3 轮、6 次模型调用。私有身份不受这组公开小上限约束，但仍有场景、运行时和存储容量限制。实际部署可以调整预算，调用方须以当前接口返回为准，不将代码中的几何上限理解为任意规模生成保证。预算来源见 [public-visitor-budget.js](../server/public-visitor-budget.js)；公开部署需应用 [public-visitor-migrations.sql](../server/public-visitor-migrations.sql) 中的 `public_agent_request_admissions` 幂等准入记录表。

任务创建、模块复用任务和继续任务提交相同 `idempotencyKey` 时，同一身份、接口与规范化 JSON 内容的合法重试不重复扣除计算或存储额度，跨日重试同样适用；同键更改内容返回 409。直接运行工具每次实际调用仍计费，读取状态、查看成果与下载不扣计算额度。

检查入口：

```bash
node --test tests/agent-scene.test.mjs tests/agent-blender.test.mjs tests/agent-tools-cli.test.mjs
```

CLI 验证包含真实 workerd 执行、宿主测试环境值不传入生成模块、旧自报通过不被采用、输入 schema 与源码摘要不一致拒绝，以及实际几何和导出内容校验。生产访问、模型调用和部署结果需要各自的线上证据，不能由本地测试代替。
