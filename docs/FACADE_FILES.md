# v0.2 立面输入、输出与交付清单

这份说明对应 `dist/core/facade-io.js`。v0.2 接收显式矩形窗尺寸，输出同一场景的几何、结果和可核对的交付包。随附样例是用于验证的人工输入，不对应客户项目、现场测量或专业软件验收。

## 1. 文件和接口

所有浏览器接口均为原生 ES module，无第三方 JavaScript 运行时依赖。除清单和 ZIP 创建需要异步 SHA-256 外，其余接口同步返回。

| 接口 | 返回 | 主要约束 |
| --- | --- | --- |
| `createFacadeProject(scene = DEFAULT_SCENE)` | 新项目对象 | 规范化完整场景；生成项目 ID；当前与基准初始一致 |
| `validateFacadeProject(project)` | 规范化项目副本 | v0.2 格式、完整当前/基准、最多 30 个历史快照 |
| `parseFacadeProject(text)` | 规范化项目 | JSON UTF-8 文本，最大 8 MB；不隐式迁移 v0.1 |
| `serializeFacadeProject(project)` | JSON 字符串 | 不持久化结果缓存；保留 ID、输入和用户复核状态 |
| `migrateLegacyProject(text)` | `{ project, warnings }` | 显式有损迁移 v0.1 的当前目标立面 |
| `windowCsvTemplate(scene = DEFAULT_SCENE)` | CSV 字符串 | 11 个必需字段，默认单位米 |
| `importWindowCSV(text, scene, { units: 'm' })` | `{ scene, warnings }` | 单位可为 `m` 或 `mm`；替换窗列表、保留其他当前场景 |
| `exportFacadeDXF(scene)` | DXF 字符串 | 局部尺寸立面、共享网格截交的 A–A 剖面，单位米 |
| `exportFacadeOBJ(scene)` | OBJ 字符串 | 直接使用共享 `sceneSurfaces` 的世界坐标和面 |
| `exportFacadeSVG(scene)` | SVG 字符串 | 带窗宽高和遮阳外挑标注的立面 |
| `exportFacadeCSV(result, currentScene?)` | 结果 CSV 字符串 | 逐窗真实结果；可按同物理场景的当前名称显示，列名包含分母和单位 |
| `await createRunManifest(project, result, options)` | 运行清单 | 严格检查输入、结果和同场景基准 |
| `exportFacadeReport(project, result, manifest, baselineResult = null)` | 完整 HTML 字符串 | 自包含、无外链；必须与运行清单中的输入和指标一致 |
| `await createDelivery(project, result, options)` | `{ manifest, files, zip, zipSHA256, manifestSHA256 }` | `files` 是文本列表；`zip` 是 `Uint8Array` |

`options` 可包含 `sourceRevision` 和 `baselineResult`。`sourceRevision` 是调用方提供的 1–200 字符版本标识，例如提交 SHA 加工作区修改状态；它不是签名，也不能独立证明运行源码。未提供时明确记录为空。

## 2. 显式场景与单位

项目结构如下，完整字段定义见 `facade-scene.js` 和 `FACADE_METHODS.md`：

```json
{
  "format": "tensorarchitect-facade-project",
  "schemaVersion": 2,
  "id": "project-unique-id",
  "name": "立面方案",
  "current": { "...": "完整的 tensorarchitect-facade-scene" },
  "baseline": { "...": "完整的基准场景" },
  "saved": [
    {
      "id": "revision-1",
      "name": "初稿",
      "scene": { "...": "完整场景快照" },
      "createdAt": "2026-12-06T01:00:00.000Z"
    }
  ],
  "updatedAt": "2026-12-06T01:00:00.000Z"
}
```

项目内不保存“仍然有效”的计算缓存。导入后必须按当前输入重新计算。项目 ID、立面 ID、窗 ID、外部箱体 ID 与历史方案 ID 保留；比较依赖窗 ID，因此改 ID 不能当作改名称。

场景只包含一个竖直立面、1–48 扇非重叠矩形窗和 0–20 个外部箱体。几何和材料数值必须完整且是有限数字；数字字符串不能代替 JSON 数值。窗不能超出立面，ID 不能重复。JSON 中的非有限值、危险属性名和过深嵌套被拒绝。

世界轴为 **x 东、y 上、z 北**。从室外正对立面，局部 **u 向右、v 向上、n 向外**。方位角自北顺时针计量：

```text
tangent = (-cos(azimuth), 0, sin(azimuth))
normal  = ( sin(azimuth), 0, cos(azimuth))
world   = origin + u × tangent + v × up + n × normal
```

立面坐标不是经纬度坐标，也没有声明测绘坐标系、地理 CRS 或 IFC 地理配准。经纬度只用于太阳方向。原点和方位需要用户根据项目来源核对。

`provenance.geometryReviewed` 仅记录用户对输入的复核声明。导入 CSV 和旧项目迁移都会重置为 `false`。任何导出、计算或解析器测试都不会自动将它设为 `true`。`inputSha256` 和 `inputFileName` 可记录原始尺寸文件；界面在读取原始字节后计算并写入它们。规范化场景的摘要和原始文件的摘要是不同证据，不应混用。

## 3. CSV 尺寸输入

模板位于 `examples/facade-windows.csv`：

```csv
id,name,u,v,width,height,glassSHGC,overhang,leftFin,rightFin,locked
W01,窗 01,1.1,1,2.2,2.2,0.45,0.6,0,0,false
```

| 列 | 含义 | 单位或值 |
| --- | --- | --- |
| `id` | 稳定窗 ID | 字母或数字首字符；之后允许字母、数字、`_ . : -` |
| `name` | 人类可读名称 | 文本；可以按 CSV 规则引用逗号、引号和换行 |
| `u`, `v` | 窗左下角局部坐标 | 米或显式选择的毫米 |
| `width`, `height` | 净矩形接收面的宽、高 | 米或毫米；不含窗框构造 |
| `glassSHGC` | 常数 SHGC | 0–1，无单位 |
| `overhang` | 窗顶水平板向外伸出距离 | 米或毫米 |
| `leftFin`, `rightFin` | 从室外正对立面的左右侧翼板外挑 | 米或毫米 |
| `locked` | 是否禁止搜索修改该窗的遮阳 | `true`、`false`、`1` 或 `0` |

所有 11 列必需，列顺序可调整，不接受缺列、重列和未知列。CSV 文件限 1 MB，支持 UTF-8 BOM、CRLF/LF 换行及标准双引号引用。空尺寸、`NaN`、无穷、未闭合引号、不一致列数、重叠窗和越界窗都会报错，不静默补尺寸或丢弃窗。

选择毫米时仅换算七个几何字段：`u/v/width/height/overhang/leftFin/rightFin`。SHGC 和锁定值不参与换算。尺寸 CSV 只替换窗对象；立面边界、原点、朝向、位置、工况、外部遮挡体和筛选阈值沿用导入前场景。用户必须核对这部分保留信息是否适用于来源图纸。导入后的结果作废。

CSV 是尺寸输入渠道，不是 DWG、DXF、IFC、RVT 或三维模型导入器，也不会读取图纸中的图层、族、楼层、相位、材质或坐标参考。

## 4. v0.1 显式迁移

迁移入口只接受旧项目格式 `tensorarchitect-project`。迁移把当前所选 `targetFacade` 的重复窗单元展开成逐窗尺寸：

- 立面宽度取旧模型宽或深，层高和层数给出立面总高。
- 分格数为 `ceil(立面宽 / 4.5)`；窗宽为 `分格宽 × WWR / 0.7`；窗高为 `0.7 × 层高`；窗台高为 `0.2 × 层高`。
- 水平遮阳沿用旧目标面外挑，两侧翼板都沿用旧 `fin`。
- 保留旧坐标构造下目标立面的世界位置和朝向；不声称经过现场定位。
- 仅迁移该立面；其他立面、屋顶、内部空间和未建模环境不会虚构为已导入。
- 工况明确采用旧设计日期 06:00–18:00、15 分钟步长、DNI 700 W/m²，并重新计算。
- 旧可见光透射比、房间深度、采光阈值和锁定语义不等同于 v0.2 天空可见比例或搜索条件，会列入迁移警告。

若某个当前、基准或历史场景展开后超过 48 扇窗，迁移失败并解释上限，不截断数据。迁移后的来源类型是 `legacy-migration`，输入复核状态为未复核，不能把模板换算当作实测数据。

## 5. 可编辑几何输出

### DXF

输出 ASCII DXF `AC1021`，`$INSUNITS = 6`，即米。立面采用局部 `(u, v)`；所有窗是闭合 `LWPOLYLINE`，保留窗 ID 文字、宽高尺寸和水平/左右侧翼外挑值。整体立面宽高也有标注。

| 图层 | 内容 |
| --- | --- |
| `TA_FACADE` | 立面边界 |
| `TA_WINDOW` | 闭合窗洞口 |
| `TA_SHADE` | 遮阳的立面投影 |
| `TA_CONTEXT_PROJECTION` | 外部箱体的立面投影，明确不是立面上的实体 |
| `TA_SECTION` | A–A 截线与实际截交剖面 |
| `TA_DIMENSION` | 尺寸线、刻线和数值文字 |
| `TA_NOTE` | 窗 ID、单位、坐标和限制说明 |

A–A 剖面穿过输入列表中第一扇窗的水平中心，剖面横轴为向外的 `n`，竖轴为 `v`。剖面从共享网格的 `localPoints` 截交得到，包含该截面真实穿过的窗、墙、遮阳和外部箱体。没有被截到的侧翼板不会画成剖面实体；外挑值仍在立面文字中给出。

尺寸由可编辑线、刻线和文字构成，**不是** CAD 关联 `DIMENSION` 对象。零厚度遮阳不能作为施工板厚；本文件不含连接节点、结构设计、型材、剖面构造或 BIM 分类。目标软件接收时仍应检查单位、坐标、实体数和实际尺寸。

### OBJ

OBJ 的每个面直接来自求解器和视图共用的 `sceneSurfaces(scene)`，不另建一套近似几何。保留面 ID、所属窗/箱体 ID、类型、世界坐标以及面索引。墙已在洞口位置切分，玻璃后面不再叠一张不透明墙。

文件注释声明米单位和世界轴，但 OBJ 自身没有统一强制的单位语义；接收软件必须按米导入。模型由表面构成，窗和遮阳为零厚度，不是封闭实体或加工模型，不带 MTL 材质库、构造语义和施工参数。

### SVG

SVG 是自包含矢量立面，宽高和位置从同一输入尺寸转换，带总体尺度及逐窗宽高/遮阳值。外部箱体用虚线投影并裁切至立面范围；完整外部几何在 JSON、OBJ 和 DXF 中。SVG 不将几何投影涂成计算结果或室内照度。

## 6. 结果 CSV 与同场景比较

`window-metrics.csv` 每行对应真实窗 ID。列包含窗面积、SHGC、窗面入射量、无遮挡入射分母、SHGC 折算直射得热、按窗面积积分后的总量、直射遮挡比例、面积平均暴露时长、窗外天空可见比例和采样质量。分母在列名中写明为 `m² glazing`，不混同立面面积。

计算后的名称、来源说明和 revision 变化不改变物理场景。交付 CSV 使用当前输入的窗名；`result.json` 仍保留求解时的原始场景快照。清单的 `result.metadataPolicy` 和 `sceneMetadataDiffers` 明确记录这一差别。只有物理 `sceneKey` 完全一致时才允许重用数值；异步生成清单前会捕获输入和结果副本，下载过程中继续编辑不会混入半新半旧的文件。

天空可见比例是前上方、朝外的 π sr 立体角可见比例，**不是**室内照度、采光系数 DF、sDA 或达标率。SHGC 得热只是在指定设计时段将直射入射量乘常数 SHGC，**不是**纯光学透射、全年能耗、制冷负荷或实际节能量。

清单和报告接受结果前会核对：

1. 当前引擎版本、物理场景 key 和结果自带场景一致。
2. 窗 ID 集合完整且不重复；窗面积与输入尺寸相符。
3. 分项和汇总的面积、入射量、SHGC 得热、遮挡分母与天空比例一致；网格均值与逐窗入射量一致。
4. 输入、输出和采样值有限，分数及坐标在有效范围。
5. 提供基准结果时，基准必须是 `alignBaseline(baseline, current)` 的重新计算结果，且采样设置相同。

`alignBaseline` 复制当前窗几何、玻璃、外部遮挡、位置、工况和约束，仅替换同 ID 窗的三个遮阳外挑值。报告不会直接拿历史不同天气、几何或材料结果作改善比较。任何当前窗在基准中缺少 ID 时，清单记录 `incomplete-baseline` 和 `missingIds`，报告不给整体或逐窗改善结论，因为相邻遮阳的影响不能通过简单删除一行消除。

完整基准未提供时记录 `not-calculated`。基准值为零时，改善比例记为 `null`，不输出无穷或误导性的 100%。

## 7. SHA-256 运行清单和 ZIP

运行清单包含：

- 唯一运行 ID、UTC 时间、引擎版本和调用方源码版本标签。
- 精确规范化场景快照、来源信息、单位、坐标原点、切向/法向及变换定义。
- 输入场景、物理输入 key、项目字节和完整结果字节的 SHA-256。
- 报告使用的逐窗/汇总指标、约束、太阳位置、采样设置、收敛诊断及方法假设。
- 对齐后的基准输入、缺失 ID、尺寸变化、基准结果摘要及有效时的比较差值。
- 用户几何复核声明的含义，以及专业软件验收 `not-performed` 状态。
- 交付文件名、MIME、UTF-8 字节数及每个文件的 SHA-256。

ZIP 采用标准无压缩 Store 格式，包含真实 CRC32、中央目录和 UTF-8 标记，可以由 Python `zipfile` 等独立程序读取。没有依赖联网才能展示的报告资源。

| 文件 | 内容 |
| --- | --- |
| `project.tensorarchitect.json` | 可重新导入的完整项目 |
| `scene.json` | 本次精确输入，规范键序 JSON 和末尾换行 |
| `result.json` | 本次完整结果，包含逐点网格 |
| `baseline-aligned.scene.json` | 比较所需的当前环境中的基准尺寸场景 |
| `baseline-result.json` | 可选；调用方实际提供的对齐基准结果 |
| `facade.obj` / `facade.dxf` / `facade.svg` | 几何输出 |
| `window-metrics.csv` | 逐窗实际数据 |
| `report.html` | 可离线打开的自包含报告 |
| `README.txt` | 打开、复算、接收检查和限制 |
| `manifest.json` | 完整文件摘要表和运行证据 |

为避免自引用，`manifest.json` 不给自身摘要，报告嵌入的核心清单不包含 `files` 摘要列表。`createDelivery` 在包外额外返回清单和 ZIP 的 SHA-256，供下载界面或另行记录。不能把 ZIP 自身摘要再写进相同 ZIP 而仍声称它对应最终字节。

SHA-256 证明“这些字节与清单一致”，不证明来源真实、算法物理正确、发布者身份或工程认证。它不是电子签名。修改输入和修改所有摘要仍可能制造一份内部一致的包，因此真实审查仍需要保留已知提交版本、来源文件和审批记录。

## 8. 已实际执行的独立文件验证

`tests/facade-io.test.mjs` 覆盖输入错误、CSV 引号和毫米转换、显式迁移、OBJ 洞口面积/共享面、结果过期、同场景比较、缺失 ID、HTML 转义、精确摘要以及 Python 独立 ZIP CRC 读取。

`scripts/validate-facade-files.py` 再从实际 ZIP 读取文件，执行以下独立检查：

- Python `zipfile` 读取和 CRC32 检查，核对所有摘要、字节数和输入/结果绑定。
- 独立 OBJ 索引解析及逆坐标变换，按输入检查窗、遮阳、外部箱体尺寸，检查墙面不覆盖洞口并核对总面积。
- `ezdxf` 解析、审计和单位读取；核对闭合窗尺寸、ID、尺寸图层与剖面声明。
- Python XML 解析 SVG，核对逐窗 ID。

实际结果保存在 `docs/facade-file-validation.json`，含被检查 ZIP 的 SHA-256、运行 ID、解析器版本和源码文件摘要。该记录只适用于记录中的精确文件，不能自动套用到随后修改的导出器或重建 ZIP。

在已构建交付样例后，可执行：

```bash
python3 scripts/validate-facade-files.py \
  --zip dist/downloads/TensorArchitect-v0.2.0-delivery.zip \
  --out docs/facade-file-validation.json \
  --require-ezdxf
```

`ezdxf` 是可选的独立验证依赖，不是浏览器运行依赖。没有安装时，省略 `--require-ezdxf` 会明确记录 DXF `not-run`；使用此选项则缺依赖即失败，不冒充已通过。

**本次没有实际启动 AutoCAD、Revit 或 Rhino 打开文件。** 独立解析器通过不能替代专业软件验收，也不能证明 IFC/BIM 互操作、设计规范、施工节点或结构安全。
