# CAD 交付、原始资料与独立文件验证

本版增加了可运行的交付前检查、CAD 转换执行接口和资料保存链路。已经验证实际平台 DXF 的独立解析；当前验证环境没有配置 ODA 原生转换器，因此 **没有生成 DWG，也没有宣称完成 DWG 回读或接收软件验收**。

代码入口：

- `dist/core/cad-delivery.js`：交付要求登记、浏览器文件头与有限 DXF 语法检查。
- `scripts/cad-delivery.py`：真实 DXF 独立解析、显式配置 ODA 后的原生转换与回读比较。
- `dist/core/project-documents.js`：有边界的任务书文字提取。
- `dist/core/project-intake-storage.js`：原始资料字节、摘要及 IndexedDB 持久保存。
- `dist/core/project-intake-archive.js`：带文件清单与摘要的可下载 ZIP。
- `dist/core/browser-ids.js`：安全随机 UUID 兼容实现和真实字节 SHA-256。

## 1. 先记录实际接收条件

`normalizeCadContract(input)` 接受以下字段；`analyzeCadContract(input)` 返回缺项及状态。

| 字段 | 应提供的项目条件 |
|---|---|
| `receiver` | 实际接收软件及版本 |
| `dwgVersion` | R2000、R2004、R2007、R2010、R2013 或 R2018 |
| `drawingUnits` | 模型空间长度单位，明确为 `mm` 或 `m` |
| `layerStandard` | 图层名称、线型、线宽等项目标准 |
| `fontStandard` | 字体、字形文件和替代字体约定 |
| `titleBlock` | 图框、图号与版本要求 |
| `plotStandard` | 布局、图幅、比例及打印标准 |
| `source` | 上述要求的实际来源 |
| `confirmedBy` | 记录确认人 |

缺任何一项时状态为 `requires-inputs`。完整录入后为 `contract-recorded`，表示要求已经记录；`nativeConversion` 仍为 `requires-configured-executor`，`cadApplicationReview` 为 `not-run`，`engineeringApproved` 为 `false`。填写了确认人不等于接收软件测试已完成。

DWG 版本签名对应：

| 目标版本 | 文件头签名 |
|---|---|
| R2000 | AC1015 |
| R2004 | AC1018 |
| R2007 | AC1021 |
| R2010 | AC1024 |
| R2013 | AC1027 |
| R2018 | AC1032 |

版本和转换接口参照 [ezdxf 官方 ODA 支持文档](https://ezdxf.readthedocs.io/en/stable/addons/odafc.html)。转换器来源为 [Open Design Alliance File Converter](https://www.opendesign.com/guestfiles/oda_file_converter)。程序不会自动下载软件或接受其许可。

## 2. 浏览器检查不冒充原生 CAD 引擎

```js
import {inspectCadBytes} from './core/cad-delivery.js';

const report = inspectCadBytes({
  name: file.name,
  bytes: new Uint8Array(await file.arrayBuffer()),
});
```

浏览器检查覆盖：

- 文件内容是否与 DWG 后缀相符；把 ASCII DXF 改名为 `.dwg` 会被拒绝。
- ASCII DXF 的组码、SECTION/ENDSEC/EOF、实体目录、图层及有限几何数值检查。
- `$ACADVER` 与 `$INSUNITS` 的读取，毫米/米单位的明确呈现。
- 空实体文件、损坏组码或非有限几何数值的失败。

ASCII DXF 成功后状态为 `syntax-inspected`，`integrityVerified:false`。识别到 DWG 文件头只返回 `requires-native-reader`；一个仅含 `AC1032` 的文件不会获得完整性通过。二进制 DXF 和需要旧代码页处理的内容也不能据此宣布已经读通。

本检查不会核实字体替代、外部参照、图纸视觉效果、模型空间真实尺寸或全部 DXF 实体语义，这些由独立解析和实际接收软件补充。

## 3. 真实 CLI 检查与转换

Python 执行器需要已安装的 `ezdxf`。本轮独立验证使用 **ezdxf 1.4.5**。

检查执行器：

```sh
python scripts/cad-delivery.py status
```

独立解析已有 DXF：

```sh
python scripts/cad-delivery.py inspect \
  --input /absolute/path/drawing.dxf \
  --report /absolute/path/drawing-inspection.json
```

原生 ODA 已由运行环境合法安装并配置后，才执行实际转换：

```sh
python scripts/cad-delivery.py convert \
  --input /absolute/path/drawing.dxf \
  --output /absolute/path/drawing.dwg \
  --version R2018 \
  --converter /absolute/path/ODAFileConverter \
  --report /absolute/path/drawing-conversion.json
```

`--converter` 是运维人员明确配置的本地执行文件路径，不能取自上传任务书或模型中的文字。POSIX 环境会检查执行权限。实际设置通过 `ezdxf.options.set('odafc-addon', 'unix_exec_path', path)`；Windows 对应 `win_exec_path`。这是实际安装的 ezdxf 1.4.5 所读取的配置项；不能只给 Python 模块临时添加一个同名属性。

转换要求输入是现有 `.dxf`、不超过64 MiB、具有模型空间实体、独立审计无错误或修复，并明确毫米或米。输出必须是现有目录中尚不存在的 `.dwg`，使用排他创建，避免覆盖已有交付。

状态与退出码：

| 状态 | 退出码 | 含义 |
|---|---:|---|
| `available` | 0 | 发现已配置的转换器执行文件；不表示某个项目已转换 |
| `dxf-inspected` | 0 | 实际 DXF 被独立读取，审计无需修复且有模型空间实体 |
| `executor-unconfigured` | 3 | 未发现原生转换执行器，不产生 DWG |
| `requires-correction` | 2 | DXF 为空、存在审计错误或需要修复 |
| `failed` | 2 | 输入、执行或读取失败 |
| `readback-failed` | 2 | 已尝试真实转换，但回读比较失败，不发布最终 DWG |
| `converted-and-readback-checked` | 0 | 实际生成目标版本 DWG，指定比较项目通过后发布文件 |

### 原生回读比较的范围

执行器先在临时目录生成 DWG，核对真实文件及目标版本签名，再调用原生读入链路将 DWG 回读为可检查文档。比较单位、实体类型数量、图层、布局、文字样式、文字内容、外部参照、模型边界及审计结果。任何比较失败都不写入最终输出路径。

这些比较能发现一批交付损坏，但**不构成完整几何等价证明**。相同外包框和实体数量可能对应不同局部几何；字体实际渲染、外部参照可解析性、标注关联、版式和复杂实体仍须在指定接收软件验收。即使文件通过回读，`cadApplicationVisualReview` 仍为 `not-run`，`engineeringApproved` 仍为 `false`。

## 4. 原始文件、任务书与可恢复交接

### 实际字节保存

`prepareIntakeFile` 读取实际文件字节后计算 SHA-256；读取后的长度必须与文件声明一致。单文件要求1字节至64 MiB，项目已保存原件合计不超过128 MiB。文件数据作为独立字节保存，不塞入项目条件 JSON。

`openProjectIntakeStorage` 使用 IndexedDB 保存档案、原件、计算记录和交付条件。每次加载重新核对原始文件长度和摘要。`expectedRevision` 在同一个读写事务内比较；两个标签页基于同一版本同时保存时，只允许一个成功，另一个返回 `revision_conflict`。

档案元数据可以记录尚缺原件的资料，但完整 ZIP 导出会检查每份原件，缺失时阻止导出完整包，不把文件名当成已保存文件。浏览器站点存储可以被用户清除；重要资料应下载交接包保留。

### 任务书文字提取

支持 UTF-8 TXT/MD/CSV，以及 DOCX 主文档正文。DOCX 支持 ZIP stored 与 raw-deflate，包括合法的 data descriptor。目录和本地记录需一致，正文必须通过长度和 CRC32 检查；重复主文档、加密、越界、过大解压内容及 DTD/实体定义会被拒绝。

DOCX 文件上限64 MiB、主文档解压上限4 MiB，提取文本上限12万 JavaScript 字符单元。保留段落、制表符、换行和支持的 XML 文本转义。批注、页眉页脚、脚注、嵌入图和公式不包含在提取结果中，需另行核对。该功能不是通用 OpenXML 完整验证器。

PDF、扫描图、照片与原生 SKP 可以保留原件，但本模块返回 `not-extracted`，不会假装已经读出其任务书。提取后的需求按源文件和原行号记录，状态为 `captured`；确认验收口径及责任人是后续独立动作。

### ZIP 交付内容

`createProjectIntakeArchive` 包含项目档案、输入检查、专业任务计划、计算记录、CAD 条件、可选 SketchUp 交换记录、全部原始文件、源文件映射及 SHA-256 清单。

原件以安全归档路径写入，原文件名保留在 `source-files.json`。归档器拒绝绝对路径、盘符路径、反斜杠、路径穿越及重复名称。ZIP 中逐文件保存大小与摘要，完整 ZIP 也返回摘要。测试用 Python 标准库 `zipfile` 与 `hashlib` 独立回读，核对每份原件的实际字节，并非仅用同一份 JavaScript 逻辑自检。

## 5. 本轮真实验证结果

执行命令：

```sh
node --test tests/project-intake-files.test.mjs tests/browser-ids.test.mjs
python tests/test_cad_delivery.py -v
```

| 检查 | 实际结果 |
|---|---|
| Node 文件、DOCX、IndexedDB、归档、CAD 与 UUID 检查 | 15项通过，0失败，0跳过 |
| Python 独立 CAD 检查 | 7项通过，0失败，0跳过 |
| 实际平台 BIM 平面 DXF | AC1021，`$INSUNITS=4`（mm） |
| 独立解析实体 | 1016个 LINE，24个 TEXT |
| ezdxf 审计 | 0错误、0修复 |
| 中文图名、房间文字与单位标注 | 通过实际解析保留 |
| ODA 实际状态 | `executor-unconfigured` |
| 真实转换请求（输入为平台 DXF） | 退出码3、`conversionExecuted:false`，没有输出 DWG 文件 |

DOCX 测试文件由 Python 标准库生成，分别覆盖 stored、deflate、带 data descriptor 及偏移字节视图。损坏正文 CRC、伪造本地记录、解压尺寸、目录越界、重复主文档、非法实体定义均进入失败验证。IndexedDB 使用 `fake-indexeddb` 的事务实现验证关闭重开、原件持久化、并发写冲突及存储后篡改检测；它不代替不同浏览器的现场兼容验收。

Python 测试直接运行平台的真实 DXF 生成函数，再用 ezdxf 独立读取。没有伪造 ODA 程序，没有把 DXF 改名为 DWG，也没有使用模拟回读作为真实转换证据。后续原生转换和接收软件验收应在执行器可用后以建筑师的实际图纸重新执行并留存报告。

## Native R2018 export for modelspace drawing sets

The optional [LibreDWG 0.15 delivery CLI](CAD_NATIVE_LIBREDWG.md) now supports actual R2018 DWG output for the platform’s LINE / CIRCLE / TEXT / LWPOLYLINE drawing sets, with strict Unicode, unit, style and per-entity readback checks. It uses an explicitly installed local converter and remains separate from browser DXF export. The existing ODA path is unchanged.
