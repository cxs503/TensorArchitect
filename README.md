# TensorArchitect 0.1.0

面向单栋规则办公建筑的方案研究工作台。首版已实现参数化几何、窗与遮阳编辑、基于物理公式的太阳与天空光计算、约束方案搜索、保存恢复和可编辑几何导出。

[![Verify TensorArchitect](https://github.com/cxs503/TensorArchitect/actions/workflows/verify.yml/badge.svg)](https://github.com/cxs503/TensorArchitect/actions/workflows/verify.yml)

源码与后续开发入口：[cxs503/TensorArchitect](https://github.com/cxs503/TensorArchitect)。当前在线体验：[TensorArchitect 工作台](https://tensorarchitect.chuxuesen.chatgpt.site/)（需要拥有访问权限的 ChatGPT 账号）。

## 使用

打开已发布工作台，编辑建筑或目标立面，点击“计算当前方案”；点击“搜索改进方案”比较取舍，采用候选后继续编辑。项目自动保存在当前浏览器，JSON 可备份或迁移。“保存方案”保留可恢复的模型版本。修改参数会使旧结果失效，导入项目会重新计算。

示例为参数化研发办公楼，不对应真实工程项目。默认地点只用于太阳历算，未引入实测气象。

## 本地运行

无需安装前端依赖。使用 Node.js 22 或更新版本与 Python 3；测试只使用 Node 内置模块。

```bash
node scripts/release.mjs
python -m http.server 8080 --directory dist
```

然后访问 `http://localhost:8080`。请通过 HTTP 服务打开；浏览器的 ES modules 与 Web Worker 不支持直接双击 `index.html` 的通用运行方式。

独立数值参考可用 `python tests/reference-physics.py` 重建，需要 NumPy 与 SciPy。普通测试读取已保存的独立参考，不需要 Python 数值依赖。

完整校验与发布包生成：

```bash
node scripts/release.mjs
```

源代码归档会自动生成到 `dist/downloads/`。归档不包含账户、凭据或部署身份。若仅解压源码运行，下载链接在运行 release 脚本后生成。

## GitHub 构建与日常开发

每次 push 和 pull request 都会运行 `.github/workflows/verify.yml`，也可以在 Actions 页面手动执行。工作流使用 Node.js 22 和 Python 3.12，运行 `node scripts/release.mjs`，检查 JavaScript 语法、模块和页面资源链接，再执行完整自动化测试。

成功后，工作流提供两份构建产物，保留 14 天：

- `TensorArchitect-workbench`：可通过 HTTP 静态服务运行的完整工作台，包含示例、报告、方法说明和源码 ZIP。
- `TensorArchitect-validation`：本次测试输出、数值参考与验证记录。记录中的 `sourceRevision` 对应触发构建的 GitHub 提交。

`docs/browser-qa.json` 是首版人工浏览器验收的历史记录，Actions 不会重新执行浏览器交互检查。已有在线站点由 Sites 承载；此工作流负责 GitHub 构建、测试和产物保存，尚未配置自动部署到该站点。

`dist/` 中的 HTML、CSS、JavaScript 是应用源码，需要提交。`dist/downloads/`、`dist/docs/`、示例及运行验证输出由发布脚本生成，不提交到 Git。全新 checkout 请先运行 `npm run build`；`npm test` 可单独运行数值与数据流程测试。

后续修改使用功能分支和 pull request，在 CI 通过后合入 `main`。仓库使用已有的 [Apache License 2.0](LICENSE)。

## 已实现

- 中文工作台及自适应布局，三维轨道旋转、缩放、平面视图、立面选择。
- 宽度、进深、楼层、层高、建筑旋转及四立面独立窗墙比/遮阳/侧翼。
- 经纬度、UTC 偏移和日期控制，几何太阳方向与楼体示意阴影。
- 固定 DNI 设计日直射得热积分；标准阴天工作面的直达天空光积分。
- 目标立面有限参数枚举、锁定条件、天空光下限及最大出挑检查。
- 最多少量调整、综合权衡、直射控制三类不同候选；不可行候选明确标识。
- 本地自动保存、方案收藏、撤销、项目基准、JSON 导入导出。
- DXF 标准层外轮廓、SVG 矢量平面、OBJ 外表面与遮阳、CSV 实算数据、HTML 计算报告。
- 结果与模型版本匹配；共同场景基准对比；数值、几何与文件校验。

## 计算范围

分析采用**独立标准窗单元**。整栋三维视图重复排布该单元，物理结果未包含相邻窗互遮挡、周边建筑、内部反射和复杂房间布局。

太阳辐射指标：设计日当地时间 06:00–18:00、固定 DNI 700 W/m²、常数 SHGC，按固定立面面积归一。它不是实际天气、制冷负荷、全年能耗或节能率。

天空光：CIE 标准阴天相对亮度、玻璃可见光透射比、0.8 m 工作面上的30个样点。仅含直达天空光，不是完整采光系数 DF、sDA、现场照度或规范合规结论。

首版没有接入云端大模型、Radiance、EnergyPlus、CFD、结构验算、消防审查、任意 BIM/IFC 导入或完整房间生成。确定性方案搜索是实际执行的计算流程，不使用预先写好的候选数值。

## 结构

| 文件 | 职责 |
| --- | --- |
| `dist/app.js` | 工作台状态、输入、保存、比较与导出操作 |
| `dist/viewer.js` | 无外部依赖的 Canvas 参数化三维/平面视图 |
| `dist/worker.js` | 隔离计算任务，取消与过期结果处理 |
| `dist/core/geometry.js` | 朝向、窗几何、阴影多边形裁剪 |
| `dist/core/physics.js` | 太阳历算、日积分、天空光、参数校验 |
| `dist/core/optimizer.js` | 有限候选搜索、复算与约束 |
| `dist/core/project.js` | 项目格式、二维/三维/数据/报告导出 |
| `dist/core/session.js` | 共同场景基准与结果匹配键 |
| `tests/` | 独立数值参考、解析/集成/格式回归 |
| `docs/` | 方法、限制、数值证据、浏览器验收与路线图 |

## 下一阶段

先用真实建筑设计团队的改版任务验证输入成本、方案采纳率与总人工时间。之后按数据与客户需求增加复杂几何、成熟采光/能耗引擎、标准气象与设计意图输入。详见 `docs/ROADMAP.md`。
