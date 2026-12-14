# 项目内的 DXF 线性尺寸复核

对应 WP-004、WP-007、WP-016，覆盖 REQ-003、REQ-004、REQ-008、REQ-027、REQ-029 以及 SCN-003 和 SCN-006 的局部流程。接续 [#54](https://github.com/cxs503/TensorArchitect/issues/54) 和 [#97](https://github.com/cxs503/TensorArchitect/pull/97)。

在项目接收页保存 DXF，在「DXF 图纸核对」中选择原件，下载「本图尺寸复核包」。包中包含原件字节、资料档案和图纸标识、来源版本、读取器及其 SHA-256。解压后按 README 本地执行，读取器依据 DXF 定义点和方向计算米制长度。将生成的 JSON 添加为项目资料，选中该记录与对应图纸后点击「核对线性尺寸」。项目可保存同名图纸的多个版本。较新的资料保存操作仍允许查看旧版图纸与其原有回执。

网页核对所选原件、资料编号、摘要、单位、报告内的端点和数值，列出文字覆盖及解析遗漏。接收方还可用随任务的原件、请求和读取器执行 `--verify-readback`，从 DXF 重算后逐项比对完整结果。同长度但端点被整体平移的伪造报告会在这一步被拒绝。作业保留旧版脚本，能按原来的读取逻辑离线重放。解释范围沿用 ezdxf 的模型空间 XY 线性和对齐标注。纸空间、块内标注及显示值需另行核对。两者均保留待审状态。

## 来源与实测

使用公开、脱敏的已建诊所建筑 IFC。以 1C18 检查室的源 GUID 定位几何，取世界坐标最低水平面的三角形并集，将外环及孔洞投影到 DXF 的 XY 平面。两条测量线标注该轮廓的轴向包围尺寸，11.476 × 8.276 m。两份派生图纸各用同一文件名进入项目。A 版沿用自动尺寸，B 版把横向标注显示文字改成 `9999`。两版几何相同。这次改动用于软件复核，原建筑资料保持原样。

- Chromium 通过项目界面实际下载两个任务包，离线读取并导回各自的结果。旧回执与同名新版原件配对被拒绝，几何数值被篡改时也被拒绝。
- 完整资料 ZIP 的四份原件可按摘要独立读回。全新浏览器会话恢复后，可重新选择图纸和回执，看到第二版覆盖文字和源定义几何长度。
- LibreCAD 2.2.1.6 将两版图纸分别打印为 A3 PDF，比例为 1:40；横向文字读回分别为 11476 和 9999。FreeCAD 1.0.0 的内置 DXF 接收器将两版导入并另存为 FCStd。重开后，轮廓世界包围尺寸一致。该读取路径没有生成两个可编辑的 DIMENSION 对象。纸面文字、定义几何和接收软件保留的对象需要分别核对。[CAD 读回记录](./cad-receiving.json)

## 复现

`clinic-drawing.py 原始建筑.ifc 输出目录` 由原件生成派生图和几何依据，依赖 IfcOpenShell、NumPy、Shapely、ezdxf。用 `node scripts/package-project-tools.mjs` 生成项目页分发的工具。设置 `PLAYWRIGHT_MODULE` 为 Playwright 入口路径、`PYTHON` 为安装 ezdxf 的 Python、`CHROMIUM_PATH` 为浏览器路径，再运行 `node browser.mjs 仓库路径 输出目录`。测试只使用本机回环地址。图纸文件中的生成时间等 CAD 元数据可随重建变化，任务和回执绑定每次生成的实际字节。

BSI (2020) "Medical-Dental Test Files," buildingSMART International. 来源版本为 `e464f801719a0aa108cfcd8fd279f20cd91069ce`。DXF、PDF 和 FCStd 为本次从一个公开建筑空间派生的校核资料。[原始资料与归属](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
