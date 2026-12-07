# SketchUp 方案接收与参考几何交换

本通路用于接收建筑师已有的 SketchUp 方案，保留实际面几何、组件实例路径、累计变换、标签及材质来源，并在 TensorArchitect 中检查尺寸、查看参考模型和导出 OBJ。输入是 SketchUp Desktop 内运行导出脚本得到的交换 JSON。浏览器没有原生 `.skp` 解析器。

## 建筑师的操作

1. 保留原始 `.skp`，记录版本。希望交换文件与磁盘模型一致时，先在 SketchUp 中保存当前修改。
2. 在 SketchUp Desktop 2020 或更新版本中加载 `scripts/sketchup/tensorarchitect_export.rb`。可将该文件放入 SketchUp 的 Plugins 目录后重启；也可在 Ruby Console 中使用 `load 'C:/完整路径/tensorarchitect_export.rb'`，将路径替换为实际下载位置。脚本只读取模型，不修改、另存或覆盖 SKP。
3. 在 **Extensions / Plugins → TensorArchitect** 中选择：
   - **Export visible reference geometry**：按导出时的模型可见性设置导出面，记录过滤说明。
   - **Export all reference geometry**：包含隐藏对象和隐藏标签中的面。初次项目接收可用此项检查完整参考范围。
4. 保存为 `项目名.tensorarchitect-sketchup.json`，与原始 `.skp` 一起交付。交换文件超过 32 MiB 或几何预算时，脚本会停止，不会写出截断模型；需要在 SketchUp 中明确拆分工作集。
5. 在项目接收工作台导入交换文件，核对整体尺寸、层高、庭院和洞口、旋转与镜像实例、轴向以及参考范围。模型无误后再确认工程构件语义。

模型名称和标签只是来源信息。例如，标签叫“承重墙”不自动获得承重属性或结构验算结论。

## 实际导出范围

导出器从 `model.entities` 开始递归遍历 Group / ComponentInstance，并按父变换乘以当前实例变换建立累计变换。同一组件定义出现多次时，完整实例路径使每个面实例保持独立身份。

SketchUp 的内部长度是英寸。脚本将局部面顶点和累计变换的平移量乘以精确换算因子 `0.0254`，交换文件统一使用米。线性变换部分保留旋转、非均匀缩放和反射。浏览器变换后重新计算实际三角形面积和边界；反射变换会调整三角形绕序，使正面材质方向保持一致。

面三角形使用 `Face#mesh(0)` 的真实镶嵌结果，保留内环形成的孔洞。PolygonMesh 的负索引表示隐藏边，脚本取索引绝对值后转为从零开始；未使用外轮廓扇形填充。出现非三角形或退化结果时停止导出。导出时还将变换后的逐三角形面积与宿主 `Face#area(transform)` 比较；不一致则停止。此检查将在实际桌面导出时执行，当前未将它标为已执行证据。

累计变换先拒绝透视分量，再通过变换基点规范化仿射矩阵，兼容旧模型可能保留的非单位齐次缩放项。每个实际顶点再与规范化矩阵的结果核对，避免把不可表示的变换静默近似。

保留的来源包括：

- 原 SKP 文件名、SketchUp 版本、导出器版本、时间和模型 GUID。
- 已保存 SKP 的 SHA-256；若模型有未保存修改，明确记录 `modifiedSinceSave:true`。此时摘要只识别磁盘上的已保存文件。
- 面及组件实例的持久 ID、组件定义 GUID、名称、面标签与实例标签。
- 正面/背面材质、从父实例继承的材质来源、颜色和透明度。
- 纹理文件名和纹理物理宽高；不包含图片、UV 或 PBR 通道。

可见性检查仅对以 Face 结尾的完整实例路径执行，避开官方文档所记载的 SketchUp 2026 之前“以 Group / ComponentInstance 结尾时抛出异常”的问题。父级隐藏和标签状态仍参与完整面路径检查。

未导出的边线、标注、文字、图像、剖切平面等实体按类型计数诊断。活动剖切显示不会切割原始面几何。自定义绘图轴、地理坐标和测绘坐标转换不自动推断。

## Agent / 浏览器接口

`dist/core/sketchup-exchange.js` 提供：

```js
const model = parseSketchUpExchange(text); // 含 32 MiB 文本限制
const normalized = normalizeSketchUpExchange(model);
const report = analyzeSketchUpExchange(model);
const mesh = sketchUpExchangeMesh(model);
const obj = exportSketchUpOBJ(model);
const preview = exportSketchUpSVG(model, {view:'isometric'}); // 或 plan
```

交换格式：

```js
{
  format: 'tensorarchitect-sketchup-exchange', version: 1,
  name: '项目名称', units: 'm', coordinateSystem: 'right-handed-z-up',
  source: {
    fileName: '项目.skp', sketchupVersion: '实际宿主版本',
    exporterVersion: '1.0.0', exportedAt: 'ISO 时间',
    modelGuid: '宿主模型 GUID', savedFileSHA256: null,
    modifiedSinceSave: true, displayUnit: 'LengthUnit=4'
  },
  options: {visibility:'all', textures:'metadata-only'},
  objects: [{
    id:'su:10:101', name:'面实例名称', tag:'面标签', sourceFaceId:'101',
    instancePath:[{id:'10',name:'组件实例',kind:'component',tag:'实例标签',definitionGuid:'来源 GUID'}],
    transform:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
    positions:[0,0,0, 1,0,0, 0,1,0], indices:[0,1,2],
    frontMaterial:null, backMaterial:null
  }],
  diagnostics:[]
}
```

矩阵按列存储，是从面局部坐标到模型世界坐标的累计仿射变换。末行必须是 `0,0,0,1`，平移分量已经是米。材质非空时包含 `{name,color:[r,g,b,a],texture:null|{fileName,widthMetres,heightMetres},source:'face'|'instance'}`。

`sketchUpExchangeMesh` 同时返回扁平 `positions / indices / groups` 与现有简单查看器使用的 `vertices / faces / objects`。`objects` 表示 **面实例**，不是已经识别的墙、柱或设备。`faces[].color` 为显示颜色，`groups[].color` 保留 RGBA。未指定材质时采用查看器的默认颜色，不生成材料性能。

整体限制为 30,000 个面实例、400,000 个顶点、400,000 个三角形、32 层实例路径及绝对值不超过 1,000,000 米的坐标。超过范围时拒绝本次导入，不静默截断。SVG 预览另限 50,000 个三角形，较大模型仍能读取报告、网格和导出 OBJ。SVG 使用简单投影及画家排序，不是经过 CAD 消隐的施工图。

`reference-ready` 仅表示交换格式与三角形数据可以进入参考复核。报告始终含 `skpParsedInBrowser:false`、`engineeringApproved:false`，不把名字、来源摘要或可显示网格当作真实项目验收。总三角形面积是逐面之和，未扣除重叠，不等于建筑面积、工程量或外表面积。

## 已执行验证与后续桌面验收

```sh
node --test tests/sketchup-exchange.test.mjs
```

Node 回归验证独立规定的旋转/非均匀缩放/反射坐标、重复组件实例、4×4 米方形面扣除中心 2×2 米孔的 12 平方米面积、英寸换算结果、源材质与标签、无效变换、退化几何、数据预算、来源诊断和导出内容。

`examples/sketchup-exchange/courtyard-reference.json` 是程序构造的协议验证样例，文件内明确标记 synthetic。它不对应建筑师的实际 SKP，也不证明 SketchUp 导出器已经在桌面运行。

本环境未提供 SketchUp Desktop。**原生宿主执行状态为 not-run**。首次真实项目接入仍须在指定 SketchUp 版本中导出，并与宿主尺寸和场景逐项核对：原点/旋转、缩放/镜像、多实例、内环孔洞、隐藏标签和材质继承。交换 JSON 和原 SKP 均应登记独立文件摘要。该桌面验收不会由 Node 夹具测试代替。

## 官方 API 依据

- [SketchUp Model：遍历、可见性与已知版本问题](https://ruby.sketchup.com/Sketchup/Model.html#drawing_element_visible%3F-instance_method)
- [SketchUp Face：面镶嵌、内环与法向](https://ruby.sketchup.com/Sketchup/Face.html#mesh-instance_method)
- [Geom::PolygonMesh：索引与隐藏边符号](https://ruby.sketchup.com/Geom/PolygonMesh.html#polygons-instance_method)
- [Geom::Point3d：点变换](https://ruby.sketchup.com/Geom/Point3d.html#transform-instance_method)
- [Length：内部英寸单位与数值序列化](https://ruby.sketchup.com/Length.html)
- [SketchUp Material：正背面材质、颜色与透明度](https://ruby.sketchup.com/Sketchup/Material.html)

文档核对日期：2026-12-07。API 文档支持实现选择，不代替本项目的宿主实际执行证据。
