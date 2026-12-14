# 浏览器原生 DWG 转换

独立页面为 /native-dwg.html。它接收平台导出的独立、毫米制 ASCII / UTF-8 DXF，调用同源部署的 LibreDWG 0.15 WebAssembly，在独立 Web Worker 中生成真实 R2018 DWG，再回读为 DXF。只有受支持内容通过语义比较，成果才进入下载包。

## 生产 ZIP 批量导入

可直接选择平台原始 production-delivery.zip（最多 64 MiB）。导入器核对 ZIP 本地与中央目录、成员 CRC、大小、路径、大小写重复及文件/目录冲突，随后验证 manifest.json 列出的全部来源文件 SHA-256，再按 drawing-index.json 选择顶部生产图纸。目录引用缺失、摘要不匹配、未入目录的生产 DXF 都会整体拒绝，不能静默跳过。平台生成的是 stored ZIP，重新压缩/加密的 ZIP 不在本版支持范围内。

每张图纸按顺序转换；结果列表明确失败或取消。下载包的 DWG 成果只包含回读通过的图纸，并在总 manifest 中记录全部失败/取消/未执行项、原始路径、输入 SHA-256、是否取消及来源 ZIP 摘要。即使没有一张成功，也可以下载完整的未交付报告包，converted 明确为 0。BIM 参考 DXF 未列入顶部生产目录时不自动转入，界面显示其数量。

## 范围

支持 Z=0、默认拉伸方向、零厚度、连续线型及简单虚线的二维模型空间 LINE、CIRCLE、TEXT、LWPOLYLINE。首版输入限每张 2 MiB，每批 100 张、总计 16 MiB、每张 20,000 图元。平台 BIM 图纸可包含模型与图纸空间的两个空布局块和 TA_BIM 构件关联，逐实体核对保留字符串字段。含其他块定义、OBJECTS 等非空扩展段、未知图元属性、非毫米单位或非有限坐标的输入会被拒绝。ALIGNED 自适应缩放文字在当前支持范围外，避免依源高度低估缩放后的范围。复杂来源图纸应继续使用明确配置的原生 CAD 执行器处理。

比较包括支持图元的坐标与关键显示属性、文字、完整有效图层/文字样式/线型、声明单位、打印样式与线宽显示设置。数值比较分辨率为 1e-7 mm。它不承担工程合规检查，也不替代接收 CAD 应用的字体与打印验收。DWG 写入和回读使用同一个 LibreDWG 引擎；CI 另用独立原生可执行文件及 ezdxf 读回，记录其实际范围。

每个文件使用独立 Worker，内存上限 256 MiB，60 秒超时终止，可主动取消。用户图纸字节只在浏览器内处理；网络读取限于同源脚本、WASM 与许可证等静态资源。页面通过输入检查不意味着转换已执行；转换成功必须有实际 AC1032 字节和回读校验结果。

## DXF 规范化与双重追踪

原始平台 DXF 保留原样。浏览器先以 ezdxf 1.4.5 生成的公开空 R2007 模板补齐符号表、模型/纸空间默认对象及布局关联；模板不含任何项目图元。源文件中的图层、文字样式和支持图元填入模板，采用明确的唯一 handle 分配规则，补齐源 DXF 的有效默认属性。中文 DXF Unicode 转义转换为 UTF-8，输出声明 AC1021。原始与准备后图纸的 13 项语义比较全部通过后，才调用真实 DWG 写入器。

输入 HEADER 采用明确的变量、组码和值域允许列表；未支持的对象句柄引用或 TILEMODE=0 会被拒绝，避免旧 handle 或空纸空间打开设置进入成果。

模型 HEADER、Model LAYOUT 范围和 *Active VPORT 都明确保存。视图采用有限二维几何范围，圆弧多段线按完整弧所在圆作保守覆盖；文字使用字数、高度、宽度因子、倾斜及旋转的保守范围。初始视口宽高比 1.6，额外留 10% 边距。此方法保留图元和字体引用，不宣称精确字形排版；CI 使用 ezdxf 独立计算实际几何范围，并要求准备文件和 DWG 回读的范围及视口覆盖这些几何。

成果包同时保留 source/ 原始 DXF、prepared/ 规范化 DXF、dwg/ 实际 DWG、readback/ 回读 DXF、reports/ 逐张报告。每种字节分别记录 SHA-256；规范化前后语义检查和回读后的视图检查也写入报告。源与回读不一致时不交付该文件，不能仅依据扩展名、签名或图元数量通过验收。

## 构建

运行 scripts/build-native-dwg-wasm.sh 前，激活 Emscripten 4.0.20。CI 固定 emsdk 源码 commit e4fe26ef59168ff44f4c23c466e497bf60b3411e。

LibreDWG 来源为官方 GitHub release 0.15 的 libredwg-0.15.tar.xz，SHA-256：
fa24ad4798fcb68ac3432bc6658f037a58d094bde764fa2ca32d86a25266b48d。

GNU FTP 同版本 archive 与 GitHub release archive 的摘要不一定相同，本构建只接受上述已核实的官方 release asset，不用不匹配的下载替换。

构建生成 dist/vendor/native-dwg/native-dwg-engine.js、native-dwg-engine.wasm、GPL-3.0.txt、PROVENANCE.json 及 corresponding-source.zip。必须完整发布这些资源。没有引擎时页面显示不可用，不使用示例文件代替实际转换。

正常平台发布执行 `npm run build`：在生成 release receipt 和运行资产摘要之前，自动按 `native/native-dwg-runtime.json` 恢复并核对五个固定资源；也可单独执行 `npm run assets:restore:native`。有效缓存逐文件校验，恢复失败直接阻断发布。`npm run assets:restore -- --from-checkout ...` 继续只处理其原有离线验证资产。正常发布无需重新编译 SDK。

首页与全专业设计工作台均有“DWG 转换”入口。Cloudflare 构建清单同时提供原生页面和模块 Worker 的精确路径 CSP，外层 Worker 在 GET、HEAD 和 304 响应中保留同一策略。脚本、Worker 和网络读取限同源，仅启用 WASM 所需的 `wasm-unsafe-eval`，不启用任意 JavaScript `unsafe-eval`；上线浏览器验收另行核对实际响应与完整转换。

## 独立开源组件

新增 native-dwg 浏览器组件、桥接 C 文件和对应构建脚本按 GPL-3.0-or-later 提供；仓库其它文件保留各自许可证。原始 LibreDWG 源码、适配源码及构建方法随对应源码包发布。对应源码包中的库源码应与实际编译资产的 PROVENANCE.json 摘要一致。源码包的 licenses/ 同时保留 Emscripten、musl、compiler-rt 与 zlib 的原始版权/许可通知及对应官方源码位置。

## 实际执行记录

scripts/validate-native-dwg-wasm.mjs 使用当前公共合成生产工作区实际生成 58 张图纸，执行 WASM 转换。
scripts/validate-native-dwg-wasm-independent.py 使用单独编译的原生 LibreDWG 和 ezdxf 逐张读回。
scripts/validate-native-dwg-browser.mjs 用实际 Chromium 对四图元示例及58张生产 ZIP 逐张转换、下载，并验证取消后所有输入完整记账。scripts/validate-native-dwg-browser-archive.py 独立原生回读浏览器下载的全部59张 DWG，核对原始/准备/成果摘要及语义。全部 gate 通过才发布不可变预发布运行包，并输出含精确 archive/逐文件 SHA-256 的 native-dwg-runtime.json。正常构建用 scripts/restore-native-dwg-assets.mjs 按此 pin 恢复本地同源资源；未验证 pin 会明确拒绝。

实际通过状态以对应 GitHub Actions 运行及其 artifacts/native-dwg-wasm 报告为准；源码和构建脚本本身不证明执行成功。

官方参考：
- https://github.com/LibreDWG/libredwg/releases/tag/0.15
- https://emscripten.org/docs/porting/connecting_cpp_and_javascript/Interacting-with-code.html
- https://emscripten.org/docs/tools_reference/settings_reference.html

## 2026-12-08 验收快照

运行资产源提交：7e8ca3f6ac3eba20d012a291a812ec2bfb353156。
完整通过的工作流：https://github.com/cxs503/TensorArchitect/actions/runs/48066016244 。

- 58 张公共合成生产图：WASM 实际生成 R2018 DWG，独立原生 LibreDWG + ezdxf 共 2,088 项检查通过，失败 0。
- 实际 Chromium：四图元示例及58张生产 ZIP，转换、下载、取消完整记账、单位拒绝、移动端与同源静态请求共13项通过。
- 浏览器下载的59张 DWG：独立原生/ezdxf 1,888 项检查通过，另551项归档与来源核对通过。
- 已发布运行资产的真实 GitHub 下载、缓存、损坏修复与篡改拒绝共8项通过。ZIP为22,074,376字节，SHA-256为0dec9dc63b63f375d0208bc657a7875290f24e0631be1c40cf67e0ec1609d262。
- 上述为文件生成与表达验收；接收 CAD 应用的可视、字体、打印验收尚未运行，工程审批字段保持 false。

仓库中的 native/native-dwg-runtime.json 固定该实际验证版本和五个文件摘要。报告位于上述工作流的 TensorArchitect-native-dwg-wasm artifact。
