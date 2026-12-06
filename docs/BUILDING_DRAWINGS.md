# 同源建筑 CAD 图纸与定比例图册

本模块把当前 `tensorarchitect-building` 项目转换为可编辑的 DXF 图元、定比例 A3 SVG 图页与可离线打印的 HTML 图册。图纸、OBJ 和 IFC 复用墙体扣洞及楼板/楼梯开洞几何。交付状态保持 **建筑协调草案**；图纸生成、独立解析或打印成功均不等于工程签审。

## 交付内容

每套图册提供一张总图、每层一张平面、每栋四张立面及两张剖面，每图分别有 `.dxf` 和 `.svg`。默认两层一栋样例为 9 图 / 9 个 DXF / 9 个 SVG；加入模型、表格、图册和说明后，完整 ZIP 为 29 个文件。

| 文件 | 内容 |
| --- | --- |
| `site-plan.dxf` / `.svg` | 场地、用户退界、建筑位置、北向和场地总体尺寸 |
| `plan-<level>.dxf` / `.svg` | 实际墙截面、门窗、空间、楼梯、楼板洞口、剖切线和总体尺寸 |
| `elevation-<building>-<side>.dxf` / `.svg` | 南、北、东、西外包矩形边界上的正投影及楼层标高 |
| `section-<building>-x.dxf` / `.svg` | A—A，X 为常数；存在已派生楼梯时穿过第一梯段，否则取建筑宽度中点 |
| `section-<building>-y.dxf` / `.svg` | B—B，Y 为常数，取建筑深度中点 |
| `drawing-index.json` | 图号、文件名、源项目版本、实际切高、切面、纸张、比例、打印坐标转换、门窗编号及限制 |
| `drawing-book.html` | 自包含图册、目录和打印入口；无外部字体、脚本或网络依赖 |
| `opening-schedule.csv` | 保留原始门窗 ID、宿主和米制尺寸，增加与图上编号对应的 `drawing_mark` |

这些文件进入原有 `createBuildingDelivery()` ZIP。`manifest.json` 仍记录项目 SHA-256、每个文件的实际 UTF-8 字节数和 SHA-256，以及所有当前校核失败和待核验事项。清单不摘要自身。

## 单位与坐标

模型 JSON、IFC、OBJ、既有空间/门窗 CSV 的长度单位仍是 **m**。图纸尺寸和 DXF 模型空间采用 **mm**，`$INSUNITS=4`，不存在把米数写入毫米声明的隐式缩放。

- 总图采用场地坐标，建筑的 `x/y` 偏移实际进入图形。
- 平面采用建筑局部 `x/y`；楼面标高在图头明示。
- 立面和剖面的横坐标为建筑局部投影距离，竖向坐标为项目零点的实际绝对标高。不会把楼层标高再次叠加建筑偏移。
- 北、东立面从观察者方向反转横轴；南、西不反转。
- SVG 的 `viewBox` 是纸面毫米。几何转换为 `paperX = originX + modelMmX / scale`，`paperY = originY - modelMmY / scale`。原点与实际比例进入图纸索引及 SVG 元数据，并由独立读取器实测核对。

## 切面、开洞和遮挡范围

默认平面切高为楼面以上 **1.2 m / 1200 mm**，可以通过 API 更改。跨越切面的墙洞实际扣除墙截面；窗台高于切面的高窗采用虚线，不能抹掉切面处墙体。低于切面的洞口和低墙作为投影表达。门窗为简化填充板，没有从输入中推断不存在的门扇开启方向、窗框构造或防火等级。

平面中的 D001、W001 等是**当前项目版本的逐实例编号**，不是已设计的产品类型。编号按原始 ID 排序生成，可由 `drawing-index.json.openingMarks` 和门窗 CSV 反查到原始 ID。原始稳定 ID 还保留在 DXF XDATA 及 SVG `data-object-id` 中。新增对象后编号可能改变；跨版本应使用原始 ID。

立面表达外包矩形边界上的正投影，包括抵达边界的墙体端面、真实洞口、门窗填充板和楼板。近侧外边界遮挡后方对象；内退外墙、背景物体和透视效果在当前范围之外。图头及图册明确此规则。不能将当前立面作为任意凹凸外形或复杂幕墙的隐藏线结果。

剖面按声明的 X/Y 平面与真实墙体材料单元、扣洞楼板、门窗填充板、楼梯踏步和平台求交。没有相交的构件不显示。图纸不推断剖切后方投影、地基、基础、屋面做法或结构支承。

楼梯使用已经通过几何适配的梯段、踏步、平台及板洞。适配失败的预留空间保留失败记录，不生成虚构楼梯。尚无楼层的建筑保留写明未完成的空图页，项目仍可导出协调包，并保留 `building-empty` 失败检查。

## CAD 图元与对象关联

DXF 为 AC1021，使用实际 `LINE`、闭合 `LWPOLYLINE` 和 `TEXT` 实体。墙及板输出真实材料外边界和洞口轮廓，内部矩形计算分块不会成为虚构的立面分缝。SVG 采用不显示内部边线的材料填充。包含规范图层、线型、文字样式、模型空间块记录及 `TA_BUILDING` APPID，独立 `ezdxf` 审计要求无错误及无修复。

| 图层 | 用途 |
| --- | --- |
| `TA_SITE` / `TA_BUILDING` | 场地边界、建筑轮廓 |
| `TA_WALL_CUT` / `TA_WALL_VIEW` | 实际墙截面、立面墙体 |
| `TA_OPENING` / `TA_OVERHEAD` | 门窗、切面以外的虚线投影 |
| `TA_SPACE` | 空间边界 |
| `TA_SLAB` / `TA_VOID` | 楼板及板洞 |
| `TA_STAIR` | 梯段、踏步、平台和向上方向 |
| `TA_SECTION` / `TA_LEVEL` | 剖切标记、楼层标高线 |
| `TA_DIMENSION` / `TA_TEXT` | 尺寸、文字说明 |

每个 CAD 实体附带 `TA_BUILDING` XDATA：实体 ID、源对象 ID、项目 ID、图纸 ID、建筑/楼层，以及门窗宿主 ID。尺寸是按当前几何计算的可编辑线和文字，**不是关联 DIMENSION 对象**。CAD 内另行修改后，必须重新核对标注。

常见纯字母、数字、连字符 ID 直接用于文件名；含标点的 ID 使用 `id_` 前缀及可逆 base64url 编码，例如 `A.B` 与 `A:B` 不会生成同名文件。最长合法 ID 也不会因逐字符转义膨胀而超过 CAD XDATA 或文件名限制。OBJ 分组直接保留无空白的规范对象 ID，修复过去把这两个 ID 都替换成 `A_B` 的语义合并问题。

## 纸张与打印

SVG 固定为 `width="420mm" height="297mm" viewBox="0 0 420 297"`，A3 横向。图框、标题、比例文字、比例尺、版本、图号及页码属于纸面坐标，不参与 CAD 模型尺寸。

每个视图独立一页。默认首选比例为 1:100；如果几何无法装入可用区域，采用可容纳的标准比例，并在图头和索引中明确记录原首选比例、实际比例和调整状态。不会保持 1:100 标注却暗中缩小几何。很大的场地因此使用更小比例，而不是截掉场地边界。

打开 `drawing-book.html`，使用“打印 / 保存 PDF”。打印对话框应选择 A3 横向、实际大小 / 100%，关闭适应页面及浏览器页眉页脚。打印设备或 PDF 查看器再次缩放会改变物理比例；可用图上的 20 mm 比例尺检查输出。长房间名称在纸面上可能缩略，完整名称与尺寸仍在项目和 CSV 中。

## API

模块：`dist/core/building-drawings.js`。主要 API 同时由 `building-io.js` 导出，方便工作台集成。

```js
import {
  exportBuildingDXF,
  exportBuildingDrawingSVG,
  createBuildingDrawingSet,
  createBuildingDelivery,
  BUILDING_PROJECT_MAX_BYTES,
} from './core/building-io.js';

const cad = exportBuildingDXF(project, {
  kind: 'plan',
  levelId: 'L01',
  cutHeight: 1.2,        // 输入沿用项目的 m；文件输出 mm
  preferredScale: 100, // 控制注释大小；CAD 几何始终为 1:1 毫米
});

const section = exportBuildingDrawingSVG(project, {
  kind: 'section', buildingId: 'B01', axis: 'x', position: 2.5,
});

const drawings = createBuildingDrawingSet(project, {
  paper: 'A3', preferredScale: 100, cutHeight: 1.2,
});
// drawings.sheets: id, view, filename, dxfFilename, svg, dxf, scale,
// preferredScale, scaleAdjusted, paper, bounds, originX, originY, primitives
// drawings.html: 自包含打印图册
// drawings.index: 可序列化图纸索引，含逐实例门窗编号

const delivery = await createBuildingDelivery(project, {
  sourceRevision: 'actual-source-revision',
  drawingOptions: {paper: 'A3', preferredScale: 100, cutHeight: 1.2},
});
```

`kind` 支持 `site`、`plan`、`elevation`、`section`。平面使用 `levelId`；立面使用 `buildingId` 和 `side`；剖面使用 `buildingId`、`axis`、`position`。`position` 为建筑局部米制坐标。`createBuildingDrawingView()` 也可返回毫米原语，用于可量测预览。

原有自动适屏 SVG 预览 API 暂保留兼容；新图册、CAD、ZIP 和需要打印的 UI 应使用本节 API。不要将旧预览的屏幕像素理解为纸张比例。

### 项目文件大小闭环

`BUILDING_PROJECT_MAX_BYTES = 32 * 1024 * 1024`，以实际 UTF-8 字节计数。`serializeBuildingProject()` 与 `parseBuildingProject()` 使用相同限制，浏览器文件入口应复用该常量。

导出的项目 JSON 如果超出限制会明确拒绝，且不会清理版本或修改原始输入。ZIP 导出先通过同一项目序列化检查，避免生成自身不能重新打开的项目文件。需要缩小文件时，应由用户保留原始数据并另存减少历史记录的副本。

## 独立读取与验收

```bash
python scripts/validate-building-files.py \
  --zip path/to/building-delivery.zip \
  --output path/to/validation.json \
  --require-ifc --require-ezdxf

node --test tests/building-drawings.test.mjs tests/building-io.test.mjs
```

独立 Python 读取器不导入 JavaScript 图纸写入器。它从原项目和已经独立复核的楼梯记录重新计算区间并集、墙截面、板洞以及投影；比较 SVG 材料的占据区域，以及 DXF 的真实材料边界、洞口轮廓和其余闭合图元，不要求与写入器采用相同矩形分块方式。

核验包括：

- ZIP CRC、文件名唯一性、逐文件 SHA-256、项目 SHA-256。
- 原有 IFC schema、实际 OCC 几何、墙洞体积、板洞与楼梯检查；OBJ 的对应几何与对象分组。
- 完整的总图/平面/四立面/双剖面目录；源 ID、门窗宿主、楼层与实例编号。
- SVG 实际物理纸张、图框范围、坐标转换、图上比例文字；图册内嵌 SVG 必须与已测量单页一致。
- DXF 实际毫米设置、图层、闭合图元、无修复解析和 XDATA；按原项目测量墙、门窗、标高、切面、楼板和楼梯。
- 尺寸线实际长度与尺寸文字分别对原项目计算值核验。
- 空间及门窗 CSV 的主要几何、建筑/楼层/宿主关系和图上编号。

回归负例包括删除立面开口、移动 CAD 门窗或墙轮廓、修改尺寸文字、改变纸张尺寸、让图册丢页。语法仍有效时这些修改也必须失败。缺少 IfcOpenShell 或 ezdxf 时相应检查记为 `not-run`；强制标志会使缺失依赖导致失败，不能当作已通过。

这些记录证明交付文件在声明范围内与输入一致。实际工程仍需接收端软件导入、编辑回存、打印量测、真实项目资料核对及专业审核；本模块不自动创建这些已经发生的事实。
