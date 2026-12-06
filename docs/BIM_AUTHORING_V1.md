# 自由建筑创作、复合做法与实际楼梯宿主

本模块把斜墙、墙上门窗、多边形空间、庭院、楼板与屋面保存在同一个建筑项目中。屏幕、算量、碰撞、图纸和 IFC 从这些保存参数生成实际几何。固定验收模型用于检验软件，不是经过结构安全、机电或法规审查的真实设计。

## 已实现的关系

| 输入 | 关联结果 |
| --- | --- |
| X / Y 轴网位置 | 关联控制点坐标；墙端点；按比例、起点或终点定位的门窗；墙环围成的净空间；关联节点的板边界 |
| 任意平面角度的直墙 | 实际墙体、洞口扣减、门窗框与板体、同 ID 的 IFC 墙和洞口关系 |
| 有序墙环 | 按真实墙厚求交形成净空间；庭院墙环生成内洞；错误连接、倒置、自交、退化环被拒绝 |
| 层高、标高 | 随层墙高、板顶与板底、净空间体积；可级联移动上层；实际楼梯重新适配 |
| 墙 / 板 / 屋面类型的做法层 | 总厚度、空间净边界、真实材料分层体积、密度 / 价格 / 碳因子计算、IFC 材料层集 |
| 门窗类型 | 所有引用实例的洞口宽高、框宽、框深、板体厚度、实际几何与计量 |
| 显式原生板替换 | 原生板被抑制；楼梯洞口指向实际多边形板；原生板与替换板不能重复存在 |

项目仍为 `schemaVersion:2`，BIM 仍为 `schemaVersion:1`。只有启用创作时才保存可选 `bim.authoring`；旧项目不被注入此键。可选工程、外部模型数据分别由 `bim.engineering`、`bim.federation` 的严格归一化器处理。未知字段或悬空引用会明确报错。

## 可调用接口

```js
import {
  enableAuthoring, applyAuthoringCommands,
  defaultAuthoringWall, defaultAuthoringOpening,
  createAuthoringDemoProject, addAuthoringStairCore,
  authoringQuantities,
} from './core/bim-authoring-commands.js';
import {applyBimCommands,bimQuantities} from './core/bim-model.js';

let project = createAuthoringDemoProject();
project = addAuthoringStairCore(project); // 固定样例中可容纳的真实双跑楼梯间

project = applyAuthoringCommands(project, [{
  op: 'update', collection: 'grids', id: 'AG-X2',
  changes: {position: 22},
}], {expectedRevision: project.revision});

project = applyAuthoringCommands(project, [{
  op: 'setLevel', id: 'L01', changes: {height: 4}, cascade: true,
}]);

const type = project.bim.types.find(t => t.id === 'AT-WALL');
const layers = structuredClone(type.construction.layers);
layers[2].thickness = .1;
project = applyBimCommands(project, [{
  op: 'update', collection: 'types', id: type.id,
  changes: {construction: {layers}},
}]);

const authored = authoringQuantities(project); // 行、分类汇总、总计都只包含创作构件
const selected = bimQuantities(project, {objectIds: ['A0-W0', 'A0-S']});
```

`applyAuthoringCommands` 接受 1–300 条命令，支持 `add/update/remove`，集合为 `grids/nodes/walls/openings/rooms/slabs/constraints`。`setLevel` 的可修改字段为 `height/elevation/slabThickness`，`cascade:true` 级联移动同建筑较高楼层。类型和材料继续使用 `applyBimCommands`。

整个命令批次在副本上归一化、重建依赖、核查引用、锁定和约束，成功后只增加一次修订号。任何失败均不部分修改原项目。`expectedRevision` 可拒绝过期编辑。修改锁定状态须显式指定 `allowUnlock:true`；间接轴网、类型、材料、楼层修改也不能绕过既有锁定。

### 持久数据

`bim.authoring` 包含 `schemaVersion:1` 与七个数组。所有 ID 保持稳定。

| 集合 | 关键字段 |
| --- | --- |
| `grids` | `id,name,buildingId,axis:'x'|'y',position` |
| `nodes` | `id,name,buildingId,x,y,gridXId,gridYId,locked`；有轴网时坐标从轴网重建 |
| `walls` | `levelId,startNodeId,endNodeId,thickness,heightMode:'level'|'fixed',height,kind,typeId,materialId,locked,phase` |
| `openings` | `wallId,kind:'door'|'window',anchor:'start'|'end'|'ratio',offset,width,height,sill,typeId,materialId,locked,phase` |
| `rooms` | `levelId,kind,boundary:[{wallId,reverse}],holeBoundaries,extraHoles,profile,holes` 及类型、材料、锁定、阶段 |
| `slabs` | `levelId,category:'slab'|'roof',profile,holes,nodeIds,holeNodeIds,z,attachment:'fixed'|'level-top'|'level-bottom',thickness,replacesDerivedId` 及通用字段 |
| `constraints` | `kind:'length'|'horizontal'|'vertical'|'parallel'|'perpendicular',wallIds,value,tolerance` |

墙环外边界逆时针、内洞顺时针。`reverse` 用来反转宿主墙的引用方向。独立空间允许直接给多边形；具有墙环的空间以派生净边界为准。`ratio` 门窗偏移作用于 `墙长 − 门窗宽`，因此 `0.5` 表示洞口居中。坐标和长度单位均为米。

`construction.layers` 每层包含 `name,materialId,thickness,function`，支持结构、基层、保温、饰面和膜层标签。每种做法最多 24 层、总厚度不超过 2 m。`parameters` 门窗类型包含 `width,height,frameWidth,frameDepth,panelThickness,operation`。开启方式是类型信息，当前几何为关闭状态。

## 楼梯与多边形楼板

`addAuthoringStairCore(project,{x:3,y:3,width:3,depth:6.4,idPrefix:'CORE',wallThickness:.18})` 是用于自由平面验收模型的楼梯间构造函数。它创建可编辑的基础楼梯空间、围护墙和真实门洞；较大创作空间扣除楼梯间及其墙厚范围。调用失败时原模型不变，不能在锁定楼层或建筑中调用。

每层创作板须设置 `replacesDerivedId:'slab-'+levelId` 并采用 `attachment:'level-top'`；原生板 ID 同时列入 `suppressedDerivedIds`。现有楼梯几何内核按真实板厚计算梯段、平台和楼板洞口。洞口自动成为实际多边形板的内洞，IFC 则输出指向该板的 `IfcRelVoidsElement`。交换用切割体在板上下表面各伸出 10 mm，板材料扣减按实际板厚计算。

三层验收样例产生 2 组双跑楼梯、4 个梯段、2 个中间平台和 2 个真实楼板洞口。各洞口面积为 10 m²、板厚为 0.22 m，材料扣减各为 2.2 m³；原生板不会再输出一个覆盖洞口的副本。提高首层层高会重新分配踏步、加长洞口并更新墙高和净空间。

本辅助函数面向每层一个包围空间的规则、同位置矩形楼梯间；在其他平面中应通过编辑对应空间、墙、门和显式宿主关系建模。它未设计栏杆、扶手、节点、支承、配筋、防火和法规适用性。楼梯内核的上方楼板检查采用矩形建筑包络减去真实楼梯洞口，故对于特殊自由轮廓可能保守拒绝。工程扩展 `bim.engineering.spatial` 另有真实房间、门、踏步与保留楼板连接图，按实际板轮廓检查全梯宽与平台净高，范围和独立核查见 `BIM_INTEGRATED_ACCEPTANCE.md`；这不包含最不利占用点、人群运动或规范审签。

## 算量、图纸和交换

墙体扣除其实际门窗洞口，板扣除庭院和楼梯内洞，门窗按框与板体实体计量。复合做法按净面积乘各层厚度计量材料。未提供的密度、单价或碳因子保留 `null`；`knownMass/knownCost/knownCarbon` 表示有数据部分，不冒充完整总额。相交的不同构件不做统一布尔合并或清单计价扣减。

`createBimDrawingSet` 输出各张 SVG、DXF、索引，以及可直接打印的 A3 横向 `BIM-drawing-book.html`。平面、剖切线来自实际模型；剖面填充按真实闭合边界扫描生成，保留内洞。图纸加入轴网、墙和门窗尺寸、做法分层线、净空间标签、门窗及材料信息表。尺寸重新生成时取当前模型长度；图上显示取整至毫米，沿墙文本保持正向可读，SVG 的 `data-measurement-metres` 与 DXF XDATA 保留精确测量数值和构件关联。

IFC4 输出实际斜墙、宿主洞口与填充关系、框板几何、多边形空间与板内洞、材料层集及其使用关系；创作 GUID 由稳定 `authoring:<id>` 身份生成。原生完整数据附件可以精确回读。旧版不能表达创作数据的导出路径会拒绝静默遗漏。

图纸投影仍是无隐藏线消除的线框投影；DXF 尺寸为生成的线和文本及关联元数据，并非 CAD 原生关联式 `DIMENSION` 实体。其输出适用于可核查的协调图册，不能据此声明已经完成专业施工图审查。

## 验收证据

- `tests/bim-authoring.test.mjs`：12 个测试，包括参数联动、错误批次原子回滚、锁定、未知计量系数、版本、稳定 GUID、真实 IFC、图纸尺寸和楼梯宿主。
- `scripts/validate-bim-authoring.mjs`：固定基线、轴网修改、做法厚度修改和层高修改四个案例，共 192 次对象检查。独立 Python / Shapely 从数据合同重建多边形、偏移和洞口；IfcOpenShell / OCC 测量真实 IFC 体积及表面积；IFC4 EXPRESS 检查无错误。
- 同一报告另含带真实楼梯间的 72 个非装配产品 OCC 体积检查，以及根据原始层高、楼梯间坐标和明确踏步假设独立计算的两个板洞面积、厚度与扣减量。
- 最近一次有针对性的模型、创作、楼梯、交换、图纸、视图和 GPU 单元回归共 63 个测试，全部通过。
- 完整记录及源文件哈希在 `bim-authoring-validation.json`；可复现项目在 `examples/bim-authoring-acceptance.tensorarchitect-building.json`。

支持的是有明确范围的直线墙、多边形、框板和规则楼梯关系。当前未实现任意曲面 / NURBS、一般三维 CSG、通用几何约束求解、所有墙交接布尔修剪或不规则曲线楼梯。约束支持的几种关系用于验证事务，冲突时拒绝提交。
