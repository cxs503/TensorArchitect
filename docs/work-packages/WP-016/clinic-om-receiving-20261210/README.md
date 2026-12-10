# 诊所两阶段运维文件收件

项目接收页下载的工具包现可依据已归档的两阶段 COBie 工作簿，核对另行提供的运维 ZIP。先以发布方 SHA-256 核对完整运维包，再逐行保留 Document 原文、工作表行号、文件匹配方式、目标表行号和实际文件摘要。仅大小写不同的引用单独列出。同名不同目录的文件保持独立。专业接收人与项目变更单仍需分别提供。工具读取 ZIP 内容，不执行附件或 Office 宏。

## 来源与范围

源数据为 **BSI (2020) “Medical-Dental Test Files,” buildingSMART International**。CC BY 4.0。公开资料以已建、脱敏诊所为基础，专业模型包含为 COBie 软件测试模拟的顾问成果。两阶段工作簿和 2013-10-09-ClinicOM.zip 均保留原始字节。本次生成文件清单、技术核对记录和可重开的本地项目包。完整运维包的发布方摘要为 b11d6fe844bc7120968ff7831f420819ad6d9bdbfd0e2f345e7f30c7f6a72cb1。[原始文件及许可](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic)

设计表 Document 有 0 条有效数据，移交表有 675 条，均登记为 As Built / Contractor Certified。532 条路径与归档完全一致，105 条只在忽略大小写后唯一匹配，38 条涉及 32 个未匹配路径。497 个归档文件中有 493 个至少被引用一次，另有 4 个未被两表引用。按文件类型另计，493 份 PDF 均可打开，共 4,108 页，其余 4 个为二进制 Word 文件。PDF 的 SigFlags 与二进制 ByteRange 检查未检出电子签名指示；扫描件上的手写签章和合同效力须由专业人员核实。

目标对象工作表另行查核。618 条引用对应唯一行，54 条对应多行，3 条指向未在 Type 表出现的 Door Type G；这三条都有对应文件。两张热水立管图均按原路径读取，各一页，其登记的系统名对应 System 表的五行。两图与核对报告已添加回原有 7 份资料的同一档案，重新导出的 10 份资料在新的 Chromium 资料库恢复并刷新后仍可读。

对原始 OOXML 按唯一名称另外配对。269 个空间的楼层、可用高度、总面积、净面积字段均一致。366 个类型的厂家和型号字段均发生变化。5,071 个构件的类型、空间字段一致，安装和保修起始字段各有 5,071 项变化，序列号字段有 2,173 项变化。两个 Issue 表都没有数据行。可核对的是两阶段资料的实际差异，委托方发布的设计变更单、同版重算和签收仍待补齐。

## 复现

从项目接收页导出含两份原始工作簿的完整资料 ZIP，并下载项目工具包。解压工具包，安装 requirements-cobie.txt 后可直接运行以下命令。输入文件同名时可用项目文件 ID 选择。

```sh
python scripts/project-acceptance/cobie-document-readback.py 项目.zip --design 设计.xlsx --handover 移交.xlsx --om-zip 运维.zip --om-sha256 发布方SHA256 --output 运维核对.json
```

本次浏览器回放使用此前的七份原件资料包、运维原包及新的空输出目录。Node 24、Playwright 与 Chromium 运行入口；PYTHON 指向安装 openpyxl、IfcOpenShell 和 PyMuPDF 的解释器。从仓库根目录运行下列脚本。第二个脚本直接解读 OOXML、PDF 和收发两份档案，并独立验证行号、路径、文件和 SHA-256。

```sh
node docs/work-packages/WP-016/clinic-om-receiving-20261210/browser.mjs 项目.zip 运维.zip 输出目录
python docs/work-packages/WP-016/clinic-om-receiving-20261210/verify.py 项目.zip 运维.zip 输出目录
```

[浏览器收发](browser.json) · [独立逐行复核](independent.json)
