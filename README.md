# TensorArchitect 0.3.0

**让设计 agent 提出有美学意图、可编辑的建筑立面方案。** 描述建筑气质与使用需求，由真实大模型提出三套构图与色材方案，再用确定性程序检查几何、复算物理指标，采用后继续编辑和交付。

[![Verify TensorArchitect](https://github.com/cxs503/TensorArchitect/actions/workflows/verify.yml/badge.svg)](https://github.com/cxs503/TensorArchitect/actions/workflows/verify.yml)

源码与开发入口：[cxs503/TensorArchitect](https://github.com/cxs503/TensorArchitect)。在线入口：[TensorArchitect 工作台](https://tensorarchitect.chuxuesen.chatgpt.site/)（需具有访问权限的 ChatGPT 账号；实际部署版本以页面及 `build-info.json` 为准）。

随软件发布的案例是显式尺寸**验证样例**，不对应真实工程、实测气象或客户验收。v0.1 的代表窗研究工具及其测试继续保留，入口为 `legacy.html`。

## v0.3 的设计能力

- 设计任务书、改造和概念两种范围；构图策略、节奏、主次、比例与色材意向一起生成。
- 真实模型调用、结构化几何操作、逐套实际计算和独立设计评议。
- 三套可见差异的方案预览、逐项改动说明、采用、撤销和追加反馈迭代。
- 墙面、遮阳、窗框、玻璃和强调色可手工调整；当前设计与收藏版本保存完整外观。
- 保护锁定窗、工况与玻璃物理参数；模型不能通过放宽阈值伪造性能改善。
- 服务端接入 Cloudflare Workers AI，保留 OpenAI Responses 适配；未连接或失败时如实显示。
- 设计来源、真实模型请求记录和设计意图进入项目与交付包。

详细用法、部署配置及边界见 [设计 agent](docs/DESIGN_AGENT.md)。

## 保留的立面工程能力

- 一面固定朝向的竖直立面，使用具有稳定 ID 的独立矩形窗对象。
- 每窗位置、尺寸、SHGC、上遮阳、左右侧翼与锁定状态独立编辑。
- 显式邻楼/障碍物箱体；相邻窗遮阳与障碍物共同参与几何遮挡计算。
- 正立面、三维场景、对象选择及基于实际计算的逐窗入射能叠加。
- 固定 DNI 设计日直射入射能、SHGC 代理量、遮挡比例和窗外天空可见比例。
- 标准与加密采样、约束检查、限定尺寸目录中的实际候选搜索。
- 保留锁定对象和开口几何，候选只修改被选中窗的遮阳尺寸。
- 项目自动保存、版本收藏、共同场景基准对比、过期结果失效与计算取消。
- 项目 JSON、显式窗 CSV 导入，以及带迁移说明的 v0.1 项目转换。
- 使用同一套场景表面生成视图、OBJ、DXF 与 SVG；墙面几何保留实际窗洞口。
- 完整交付 ZIP，包括原始场景、结果、逐窗数据、几何、报告与 SHA-256 清单。

第一版的独立标准窗单元仍可通过旧入口使用。新旧计算的物理范围不同，不能混用其指标名称或将旧版重复显示的窗视为新版本的共享场景验证。

## 使用流程

1. 打开验证样例或导入项目，确认立面宽高、朝向、位置、设计时段与假设。
2. 编辑窗表和邻楼，锁定需要保留的窗。正立面与三维视图用于核对稳定 ID、单位和位置；几何复核由用户自行确认。
3. 进入「AI 设计」，选择保留窗洞的「改造设计」或允许调整未锁定窗洞的「概念设计」，填写用途、气质、构图、色材与保留条件。
4. 模型连接正常后点击「让 agent 设计三套方案」。等待每套方案完成几何检查、实际计算和设计评议，查看真实改动、约束和取舍。
5. 点击「预览」比较设计，再点击「采用并编辑」应用选中的方案。可以手动调整几何与外观，也可以填写追加反馈继续迭代；修改设计起点后，旧候选不能直接采用。
6. 保存项目、收藏版本或导出完整交付包。实际工程试点按 [试点验收](docs/PILOT_ACCEPTANCE.md) 核对输入、数值与专业文件接收。

若要直接查看已执行的真实模型样例，从「打开项目」载入 `downloads/TensorArchitect-v0.3.0-agent-example.tensorarchitect.json`，再到「方案与版本」逐个恢复三套收藏方案。「设计记录与模型来源」保存本轮任务书、提案、评议和调用来源；重新打开项目不会把历史提案自动恢复为可采用的候选卡。

原有目录遮阳搜索仍可独立使用：先计算当前场景，再选择允许调整的窗，设置最大出挑、天空可见比例下限与目录尺寸，执行候选搜索。物理输入改变后，旧计算结果失效。

项目默认保存在当前浏览器。JSON 文件可用于备份、迁移与重新导入；清除浏览器数据可能移除本地项目。

## 本地运行

前端无安装依赖。使用 Node.js 22 或更新版本与 Python 3。

```bash
npm run build
npm run dev
```

然后访问 `http://localhost:5173`。请通过 HTTP 服务打开，避免浏览器直接双击文件时对 ES modules 和 Web Worker 的限制。

独立执行自动化测试：

```bash
npm test
```

完整构建命令 `node scripts/release.mjs` 会生成新旧示例、完整交付包和源码 ZIP，检查 JavaScript 语法、模块/页面资源链接，并运行全部 Node 测试及独立 Python 交付读取检查。普通构建不要求安装 Radiance、SciPy 或专业 CAD 软件。

## 可复现交付与版本

构建后主要输出位于 `dist/`：

| 输出 | 内容 |
| --- | --- |
| `facade-example.tensorarchitect.json` | v0.2 显式多窗验证项目 |
| `downloads/facade-windows.csv` | 可编辑的窗表模板 |
| `downloads/TensorArchitect-v0.3.0-delivery.zip` | 默认验证项目的完整交付包 |
| `downloads/TensorArchitect-v0.3.0-agent-example.tensorarchitect.json` | 真实大模型生成并评议的三方案验证项目，可从“打开项目”载入 |
| `downloads/TensorArchitect-v0.3.0/` | 同一交付包展开的单文件资料 |
| `downloads/TensorArchitect-v0.3.0-benchmark.json` | 当前源代码实际计算的默认场景和候选 |
| `downloads/TensorArchitect-v0.3.0-source.zip` | 包含示例、测试、文档与许可证的源码 |
| `build-info.json` | 应用/引擎版本、源版本、源码内容哈希及本次交付信息 |
| `validation.json` | 本次测试、模块哈希、独立参考和浏览器记录状态 |
| `example.tensorarchitect.json` | 保留的 v0.1 参数项目，用于旧入口和迁移 |

交付包清单将输入场景、求解设置、原始结果和输出文件关联起来。哈希用于检测内容是否发生变化，不表示签名认证、工程批准或对实测建筑的保证。

本地工作树尚未提交时，发布记录使用 `Git HEAD + dirty` 并同时保存实际运行源码的内容哈希。CI 中 `sourceRevision` 对应触发构建的 GitHub 提交。解压源码后可运行相同构建命令重新计算；新运行的时间、运行 ID 和相应交付哈希可以不同。

## 验证记录如何阅读

发布记录区分三类证据：

1. **本次执行的软件测试。** `scripts/check.mjs` 执行全部 Node 测试，保存 TAP 输出；v0.1 与 v0.2 套件同时保留。
2. **独立执行的参考记录。** v0.2 的数值与 Radiance 记录分别位于 `docs/facade-validation.json` 和 `docs/facade-radiance-validation.json`。普通发布将已有记录及其哈希纳入清单，不会冒充重新执行外部求解器；记录不存在时显示 `pending`。发布还会对本次实际生成的交付 ZIP 运行独立 Python CRC/SHA、OBJ 和 SVG 检查，输出 `docs/facade-file-validation.json`；DXF 的 ezdxf 解析检查仅在依赖可用时执行，否则记录 `not-run`。可设置 `TENSORARCHITECT_REQUIRE_EZDXF=1` 将缺少该解析器视为失败。
3. **真实模型与浏览器观察。** 当前浏览器记录为 `docs/browser-qa-v03.json`，真实模型执行记录为 `docs/design-agent-live-validation.json`。缺失时为 `pending`；旧版浏览器记录保留为历史证据，不能替代新版检查。

v0.3 已实际执行概念设计的生成、三方案复算与逐方案评议，以及浏览器中的改造设计、反馈迭代、采用、保存重开和交付导出。可恢复的真实调用样例位于 [`examples/agent-design-example.tensorarchitect.json`](examples/agent-design-example.tensorarchitect.json)。这是合成场景的软件验证案例；模型的美学文案与取舍仍需设计者判断。

生产站点的同源模型调用另有 [实际执行记录](docs/design-agent-production-validation.json)，包含生成、三次确定性复算、评议和 HTTP 检查，并保留执行时的部署版本与源码哈希；后续修改不会改写历史记录。

独立重建入口包括旧版 `tests/reference-physics.py`、新版 `tests/reference-facade-radiance.py` 和 `scripts/validate-facade-files.py`。它们需要各自声明的外部依赖，应根据脚本和执行记录复现。真实执行范围、版本、容差与结果见对应记录，不能据脚本存在就认定验证通过。

方法与输入输出的详细定义见 [FACADE_METHODS.md](docs/FACADE_METHODS.md) 和 [FACADE_FILES.md](docs/FACADE_FILES.md)。

## 计算范围

v0.2 使用一面竖直立面、矩形开口、理想零厚遮阳板及立面局部坐标轴对齐的障碍物箱体。每个窗面对同一个显式几何场景，窗面与天空方向采用数值采样；细小遮挡与低太阳高度问题需要检查采样敏感性。

太阳入射能来自用户给定日期、时段与固定 DNI 的设计情景，默认输入不代表实测天气。玻璃 SHGC 使用常数，其乘积是简化的直射得热指标，包含 SHGC 的透射与吸收后向内放热含义，不是纯光学透射量、制冷负荷、全年能耗或节能率。

**天空可见比例是窗外几何指标。** 它不包含房间内部、反射、工作面照度或完整采光系数，不应标成 DF、sDA、室内采光达标率或法规结论。

软件尚未覆盖任意 BIM/IFC 自动转换、完整房间生成、结构/消防审查、全年气象能耗计算。方案搜索执行的是明确目录和范围内的计算，报告有限搜索策略及不可行情形。

真实项目的几何复核、专业软件接收、预先约定的工程误差和使用价值仍需要合作方提供资料并验收。

## GitHub 构建与开发

每次 push 和 pull request 都运行 `.github/workflows/verify.yml`，也可在 Actions 页面手动执行。工作流使用 Node.js 22、Python 3.12 和固定版本 `ezdxf==1.4.5`，执行 `node scripts/release.mjs`；CI 强制检查本次交付 DXF 的独立解析结果。该解析器是验证依赖，不进入浏览器应用。

成功后提供可运行工作台与验证资料两个构建产物。已有在线站点由 Sites 承载；GitHub 工作流负责构建、测试和产物保存，站点发布状态应单独确认。

`dist/` 下 HTML、CSS 和 JavaScript 是应用源码；下载包、文档副本、构建信息与发布记录由脚本生成。全新 checkout 运行 `npm run build` 后再访问下载与资料链接。

| 文件 | 职责 |
| --- | --- |
| `dist/studio.js`、`studio.css` | 场景编辑、状态、版本、计算与导出 |
| `dist/design-ui.js`、`design.css`、`design-worker.js` | 任务书、生成、预览、计算、评议与迭代 |
| `dist/core/design-agent.js` | 严格设计契约、外观、操作验证和构图统计 |
| `server/` | 模型服务、结构化调用、鉴权和同源代理 |
| `dist/facade-viewer.js` | 同一场景表面的立面/三维显示与对象选择 |
| `dist/facade-worker.js` | 计算、搜索、取消和过期响应隔离 |
| `dist/core/facade-scene.js` | 严格场景格式、坐标、共享表面和基准对齐 |
| `dist/core/facade-solver.js` | 全场景遮挡、积分、天空可见比例与约束 |
| `dist/core/facade-search.js` | 锁定对象及限定尺寸目录中的候选搜索 |
| `dist/core/facade-io.js` | 项目/CSV 导入、几何导出、报告与哈希交付包 |
| `dist/legacy.html` 与原 v0.1 模块 | 代表窗研究工具和迁移起点 |
| `tests/` | 数值、场景、文件与流程回归，以及独立参考入口 |
| `examples/` | 可检查的输入模板与案例资料 |
| `docs/` | 方法、格式、证据与试点验收要求 |

后续修改使用功能分支和 pull request，在所需检查通过后合入 `main`。本仓库遵循已有的 [Apache License 2.0](LICENSE)。
