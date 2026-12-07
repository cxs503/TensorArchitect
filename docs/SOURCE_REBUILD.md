# 从源码 ZIP 干净重建

源码 ZIP 包含运行时代码、测试、数据库迁移、构建脚本、模型生成器和历史验证记录。为避免把大体积二进制重复嵌入静态 Worker，ZIP **不包含** `examples/world-buildings/` 和 `.blend` 文件。直接解压后运行完整发布构建会缺少模型验证资产；必须先恢复下列已发布文件。

## 固定资产与核验范围

资产仓库为 `cxs503/TensorArchitect`，固定提交：

```text
becbd82adbcc13d28bc6aff88dd692a143ef7b20
```

恢复清单共 **193 个文件、123,230,750 字节**：

- 24 个世界案例各 8 文件，共 192 个、117,258,122 字节：`.blend`、网格 gzip、两个 JPG、两个 PNG、场景清单与独立验证记录。文件路径、大小及 SHA-256 来自随源码保留的 `dist/world-models.json`。
- `examples/blender/courtyard-learning-centre.blend`，5,972,628 字节。大小与 SHA-256 必须同时匹配 `docs/blender-render-manifest.json` 和 `docs/blender-model-validation.json`。

庭院项目的四张 JPG、历史渲染清单、独立验证报告和输入项目已经包含在源码包。`artifacts/blender-source/` 属于确定性的本地导出：现有 `check-blender-evidence.mjs` 会调用 `export-blender-project.mjs` 生成输入副本并核对历史哈希；无需下载该目录，也无需运行 Blender。

## 联网恢复与构建

在解压后的 `TensorArchitect` 根目录，准备 Node.js 24 和 Python 3.12，然后执行：

```bash
npm ci --no-audit --no-fund
python -m pip install --only-binary=:all: -r docs/ci-geometry-requirements.txt
node scripts/restore-validation-assets.mjs
TENSORARCHITECT_REQUIRE_EZDXF=1 TENSORARCHITECT_REQUIRE_IFC=1 npm run build
node scripts/check-blender-evidence.mjs
node scripts/check-world-models.mjs
```

恢复脚本仅访问 `raw.githubusercontent.com` 上上述固定提交的对应文件；不会使用 `main`、分支最新版本、任意清单 URL 或本地凭据。每个完整响应都检查字节数与 SHA-256，最多三个文件并发。网络失败会明确终止，不会将未获取资产当作通过。

## 从明确指定的本地副本恢复

已有完整仓库副本时可以避免再次下载。此命令仅复制清单中缺失的 193 个对应路径，仍逐文件校验固定资产的大小与 SHA-256；不会复制其他源代码、配置、记录或无关文件：

```bash
node scripts/restore-validation-assets.mjs \
  --root /absolute/path/to/unpacked/TensorArchitect \
  --from-checkout /absolute/path/to/existing/TensorArchitect
```

本地副本的工作分支无需与资产提交相同；被读取的每个文件必须与源码包中固定资产清单逐字节一致。没有 Git 环境的源码 ZIP 同样可以使用此模式。它不会把本地副本的分支名当作来源验证。

## 恢复行为

- 已存在且大小、SHA-256 均正确：保留并跳过。
- 已存在但不匹配：明确报错并保留原文件，不自动覆盖用户修改。
- 缺失：先写同目录临时文件，完整校验成功后原子重命名到目标路径。
- 路径逃逸、符号链接、目录伪装文件、异常文件名或不匹配的固定提交：拒绝。
- 失败后已完成的正确资产可保留；重复执行会核验并跳过它们。未通过校验的临时文件会被清理。

脚本输出 `verified-asset-restoration-no-render` 记录，明确恢复数量、复用数量、固定提交和核验总字节数。恢复文件不等于重新执行历史 Blender 渲染、独立 Blender 场景检查或人工图像审查；已有报告不会被改写成新的执行结果。

恢复之后，`npm run build` 会运行本次源码的测试和发布检查。`check-world-models.mjs` 校核所有已保存模型、图片、源文件哈希及历史验证记录；`check-blender-evidence.mjs` 校核学习中心二进制、图片和确定性项目导出。它们均明确声明没有重新渲染历史场景。

完整发布需要 IfcOpenShell、Shapely、ezdxf、lxml、NumPy 和 pytest，不能只安装旧版说明中的 IFC/DXF 读取器。`release.mjs` 会在重建下载前检查这些模块的实际导入；缺少依赖时保留明确失败状态，不沿用先前 `passed` 的构建信息。

发布会重新生成 `build-info.json`、当前交付与源码 ZIP，并执行本次测试和实际编译 Worker 验证。全部步骤成功后才生成本地 `build/release-receipt.json`，它绑定源码、发布工具与所有可发布静态/下载文件的哈希。该收据不在源码 ZIP 内，下载源码后必须重新构建；旧验证 JSON 不能代替新执行。Cloudflare 构建会核对这份收据，源码或下载变化后需要重新运行 `npm run build`。公开站点随后运行 `npm run build:cloudflare -- --profile public`，默认不带参数仍生成私有配置。完整绑定与验收范围见 `CLOUDFLARE_DEPLOYMENT.md`。

## 可重建的边界

完整源码构建需要 Node/npm 依赖、Python 验证器以及上述固定资产。源码包不会包含私有部署身份、凭据、`node_modules`、生成的下载包或运行时数据库内容。数据库迁移与服务源码在包内；部署时需另外提供实际绑定及运行环境。

没有 `.git` 的干净目录以当前运行时代码内容哈希标记来源。构建时间、生成记录、ZIP 时间戳等会变化，因此“干净重建成功”表示所需依赖齐备、代码可构建且检查通过，不声称整个发布 ZIP 与历史产物逐字节相同，也不提升为工程签审。
