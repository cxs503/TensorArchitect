# 通用场景工具：实际 Blender 与本地模块验证

本目录是 **reviewed fixture**：经过审阅的确定性软件验证场景与参数模块。它用于核对通用几何、同源交付、真实 Blender 执行及 CLI 新输入检查。它不是一次在线模型任务的输出，也不证明公网有常驻 Blender 服务或工程设计已批准。

![Blender CPU Cycles 实际渲染的独立验证场景](render.png)

## 保留内容

| 文件 | 内容 |
| --- | --- |
| `scene.json` | 实际送入导出器的规范化场景，稳定 JSON 字节用于源摘要 |
| `mesh.json` | `agentSceneMesh` 的实际网格，包含 site 与所有设计对象 |
| `render-scene.py` | 实际执行过的完整 Blender 脚本，场景文字只在 base64 JSON 载荷中 |
| `render.png` / `render-evidence.json` | 实际渲染图、执行时间、几何数量、源码/网格/脚本/产物摘要 |
| `verify-blend.py` / `readback-evidence.json` | 独立 Blender 进程重新打开 `.blend`，逐顶点、逐面与材质及产物哈希核对 |
| `reviewed-module.json` / `reviewed-input.json` | 有界尺寸参数的纯 JavaScript 可信 CLI 样例；不自称已注册为持久验证资产 |
| `local-cli-evidence.json` | 该参数模块通过明确 `--trusted-local` 路径的真实 workerd 回执和本次几何检查 |

大体积/二进制可编辑 `.blend` 不放入版本库，按下述命令重建。

## 本次实际执行

2026-12-07，系统 Blender 4.3.2，CPU Cycles，640×480，16 samples，4 CPU 线程。场景含 33 个设计对象，加场地共 34 个网格对象；2,550 顶点、4,964 三角面。独立回读确认拓扑与材质关联一致，最大浮点坐标误差为 `1.7744140592412805e-6 m`。

源场景 SHA-256：`4252fd53e23e80871183841de6b466e53d706b448913bc9ccaf59a1fe0619aaa`。

最终 PNG SHA-256：`aa63683859b28f4d0d5a2e4298269dcb7f42b1192235a89f70be9b3a737d3550`。

渲染时发现并修复了同一 path 内矩形/圆盖重叠造成的共面黑斑：内核现在合并该 path 的采样截面再三角化，并用直线、折线、闭环、凹形、自交及折返路径的面积和闭合体积测试核对。最终场景把连续环路和入口作为同一条路径。不同设计对象不自动布尔合并；重叠对象仍按原输入表示，不能将本夹具通过扩展为任意模型的无伪影保证。

## 从仓库根目录复现

```bash
blender --background --factory-startup \
  --python docs/validation/agent-scene/render-scene.py -- \
  --output /tmp/agent-blender-output --width 640 --height 480 \
  --samples 16 --threads 4

blender --background /tmp/agent-blender-output/scene.blend \
  --python docs/validation/agent-scene/verify-blend.py -- \
  --directory /tmp/agent-blender-output

node scripts/agent-tools.mjs run-module \
  --bundle docs/validation/agent-scene/reviewed-module.json \
  --input docs/validation/agent-scene/reviewed-input.json \
  --trusted-local --output /tmp/agent-local-result.json
```

脚本输出 `scene.json`、`mesh.json`、`scene.blend`、`render.png` 和 `render-evidence.json`；回读脚本补充 `readback-evidence.json`。输出目录由调用方指定。复跑会写入新的时间和 `.blend` 哈希，渲染 PNG 也可能随 Blender 版本、硬件或采样实现变化，不能据此伪造与本次逐字节一致的执行记录。

完整接口与检查边界见 [Agent 工具平台](../../AGENT_TOOL_PLATFORM.md)。
