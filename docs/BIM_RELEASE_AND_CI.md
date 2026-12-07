# 0.10.0 发布包与验收来源

`node scripts/release.mjs` 保留既有立面、建筑、BIM、类型图谱与研究案例验收，并实际生成、独立验证综合 BIM 项目交付。完整 Node 测试数量从本次 `scripts/check.mjs` 执行结果读取，不从历史报告复制。

## 综合交付

| 交付 | 0.10.0 下载位置 |
| --- | --- |
| 可编辑综合项目 | `downloads/TensorArchitect-v0.10.0-bim-integrated-project.tensorarchitect-building.json` |
| 27 文件综合 ZIP | `downloads/TensorArchitect-v0.10.0-bim-integrated-delivery.zip` |
| ZIP 内全部原文件 | `downloads/TensorArchitect-v0.10.0-bim-integrated/` |
| 工程结果 | 同目录 `engineering-report.json` |
| 协调结果 | 同目录 `coordination-checks.json` |
| 交叠扣减计量及计价 | 同目录 `measurement.json`、`measurement-pricing.json` |
| 实际项目信息要求 | 同目录 `information-requirements.ids` |
| 补充交付哈希清单 | 同目录 `release-manifest.json` |
| Blender 桥脚本 | `downloads/TensorArchitect-v0.10.0-blender-bim-bridge.py` |
| 已核对的七页 PDF | `downloads/TensorArchitect-v0.10.0-bim-integrated-drawings.pdf`，仅在下述核对通过时存在 |

综合 ZIP 来自本次执行的 `validate-bim-integrated.mjs`，其中项目和全部 27 个成员按实际字节提取，不混入上次残留文件。OpenCascade、GEOS、IFC4 EXPRESS、DXF、材料工程量及跨层路线的结果保存在 `docs/bim-integrated-validation.json`。

补充工程结果仍保留模型原有协调冲突和三项示例疏散距离失败。计量使用明确未确认的默认示例优先级，未把它自动认作合同计量依据。圆形、不支持或受未知实体影响的扣减量保持未知，原始 BIM 工程量不变；缺少单价和不兼容计量口径的清单不生成完整价格。

发布过程会清空并重建生成的 downloads/docs 副本。源代码包保留全部现有源目录，并增加 `SOURCE-MANIFEST.json`，逐项记录实际归档字节的大小和 SHA-256。IFC 的 JS、WASM、许可与来源文件、综合项目、复现脚本和 CI 工作流是必需成员。下载包不会再嵌套进源代码 ZIP，Blender 二进制和单独 PDF 也不被误当成源代码复制。

## 各类记录的绑定范围

| 记录 | 发布时如何判断 | 执行含义 |
| --- | --- | --- |
| 综合项目、旧立面／建筑／BIM文件验收、类型默认项目及完整测试 | 本次实际执行，核对被验证的 ZIP 和源文件 | `this-release` |
| BIM 主界面与综合工作区浏览器记录 | 版本和完整运行时代码 SHA-256 均匹配；包含 WASM | `separately-executed-current-source`，没有重新打开浏览器 |
| 创作、数值工程、计量、IFC、GPU 和本地 CDE 记录 | 对 `sourceHashes` 或 `sourceFiles` 声明的每个文件重新计算哈希 | `separately-executed-current-source-subset`；只覆盖所声明的文件子集 |
| Blender 交接记录 | 实际记录中的 Python 桥脚本 SHA-256 匹配 | 只绑定该脚本，明确不扩展为整个 JavaScript 或运行时已在 Blender 验证 |
| 线上 Cloudflare 记录 | 使用其完整运行时哈希或明确声明的文件哈希子集 | 保留原始测试身份、绑定和生产适用性范围；发布命令不会访问线上账户 |
| PDF | 实际 PDF 字节、当前重新生成的 HTML、打印脚本哈希、七页与视觉验收记录全部匹配 | `separately-printed-current-html`，复制已审阅文件而非声称重新打印 |

缺失记录、失配源码、失配 PDF 或无 PDF 文件时，发布记录明确标记待完成。缺失 PDF 不阻止离线软件构建，也不会产生一个未经打印的新 PDF。CI 通常没有人工审阅后的本地 PDF，因此只交付本次生成的 SVG／DXF／HTML，并保留 PDF 的待完成状态。

发布前后还会比较运行时代码文件集合及哈希。构建期间源码变化会中止发布；生成目录不参与运行时哈希，避免下载副本导致自我引用。

## CI 的实际工作

`.github/workflows/verify.yml` 使用三个任务，并保留现有 `verify` 任务名称。

1. **独立工程验收**在 Python 3.12 的独立环境中实际运行闭式梁、PyNite 框架、EPANET 及官方 IDS XSD 校验，上传本次生成的数值记录和 IDS。依赖锁在 `ci-engineering-requirements.txt`。
2. **Blender 桥验收**在固定 Ubuntu 24.04 发行版上安装其 Blender 包，实际导入、保存 `.blend`、渲染和回传受支持变换。报告记录真正运行的 Blender 版本，不把本地 4.3.2 版本或渲染结果照搬到 CI。
3. **主 verify**下载前两项同一工作流的结果，安装 `ci-geometry-requirements.txt`，执行创作、独立 IFC 输入／BCF 交接、交叠计量、文件持久化 CDE 与 D1 分块存储验收，再运行完整发布构建。最后继续执行既有 Blender 存档完整性、全部 World 模型与证据核对，以及 Cloudflare 构建和本地 Worker 验证。

工程环境选择 NumPy **2.4.6**／SciPy **1.17.0**，满足 PyNiteFEA **3.2.2** 声明的 NumPy 最低版本。WNTR **1.5.0** 会导入未声明的 `six`，因此显式锁定 **1.17.0**，不依赖其他包偶然带入。该组合已在干净 Python 3.12 环境完成真实数值复跑。几何环境继续使用其独立验证所采用的 NumPy **2.3.5**，两个环境不会混装。

三个任务都在 checkout 之后、Node／Python 设置及任何依赖安装之前，清理本轮会重新生成的执行报告。主 `verify` 同时清理随后会由同一工作流的上游产物替换的工程与 Blender 两份报告。因此，即使工具设置、依赖安装或验证器启动失败，`always()` 上传也不会把这些仓库旧报告误当成本轮执行结果。浏览器、PDF、GPU、真实云端和 World 等另行执行的记录保留，并继续按各自声明的哈希范围核对；失败任务仍会失败，依赖它的 `verify` 不会继续执行。

Cloudflare 线上验收不在无凭据 CI 中自动运行；已有线上记录只按其声明范围保留和核对。发布构建不会将 24 个 World 模型的已保存几何／渲染证据写成重新渲染的结果。

配置 CI 不等于远端运行已经通过。实际远端工作流状态以 GitHub Actions 为准，本地发布状态以 `docs/release-validation.json`、`docs/test-results.tap` 和本次命令退出码为准。
