# 正交内隔墙联动编辑

本功能在现有建筑项目中完成一次局部几何修改：移动内隔墙，同步调整两侧净空间和相接内墙，维护门窗宿主与房间归属。所有输出继续读取同一份项目数据，无需另建显示模型或修改项目 schema。

这是几何协调能力。它不判断承重墙能否拆改，不生成结构设计，不自动认定消防、无障碍或施工做法合格。任务书目标面积、走道目标和专业待核验事项保留原始输入与实际计算结果。

## 位移约定与支持范围

`offset` 是相对当前位置的位移，单位为米：

| 墙方向 | `axis` | 正位移 | 负位移 |
|---|---|---|---|
| 竖直墙段，X 坐标固定 | `x` | 沿建筑局部 X 增大方向 | 沿建筑局部 X 减小方向 |
| 水平墙段，Y 坐标固定 | `y` | 沿建筑局部 Y 增大方向 | 沿建筑局部 Y 减小方向 |

端点顺序不改变位移符号。方向以建筑局部坐标为准，与浏览器观察角度、屏幕左右和真北方向无关。

当前支持：

- 非零正交内墙的法向平移；墙的切向长度、厚度和高度保持原输入。
- 两侧一间或多间矩形净空间的共享边界调整。每间参与空间的整条边必须由被移动墙段覆盖。
- 一端接入被移动墙厚范围的正交内墙：随共享边界延伸或缩短接墙端点。贯穿该交点的完整正交墙保持原几何。
- 被移动墙上的门窗保持宿主与局部偏移，跟随墙移动。
- 被延缩接墙上的门窗保持原有建筑局部平面位置。宿主起点发生变化时，重新计算 `offset`；宿主终点改变时通常不需要改写门窗记录。
- 稳定 ID、楼层归属、任务书关联、几何之外的属性和现有设计记录保持连续。

当前拒绝外墙包络移动、楼梯/电梯预留改形、只覆盖部分房间边界的墙段、未明确的共线分段链、歧义短接墙、尺寸压缩至无效值、超出宿主的洞口、改变门窗房间归属的移动，以及涉及锁定对象的操作。阻塞结果包含对象 ID，不提交部分修改。

边界判定中的 `1e-6 m` 数值容差用于浮点连接识别，不是设计尺寸容差或施工验收标准。

## API

模块：`dist/core/building-editing.js`。

```js
import {
  previewPartitionMove,
  applyPartitionMove,
  PartitionMoveError,
} from './core/building-editing.js';

const preview = previewPartitionMove(project, {
  wallId: 'L01-W-P-A-0',
  offset: 0.3,
});

if (preview.canApply) {
  // 应先让使用者看到受影响对象、面积变化和 analysis 中的检查结果。
  const nextProject = applyPartitionMove(project, preview);
  // 把原项目纳入既有撤销历史后，再将 nextProject 设为当前项目。
} else {
  console.table(preview.blockers);
}
```

两个函数都不修改输入项目。`applyPartitionMove` 成功后返回一个新项目，版本增加一次，并撤销旧的人工几何复核标记。保存、自动保存、撤销和 UI 状态更新由调用方沿用现有项目工作流。

### `previewPartitionMove(project, { wallId, offset })`

返回一个可序列化的预览：

```js
{
  baseKey: 'building-v1:…',
  wallId: 'L01-W-P-A-0',
  offset: 0.3,
  axis: 'x',
  units: 'm',
  canApply: true,
  commands: [/* 明确的 update 命令 */],
  changes: [/* 逐对象变化，见下表 */],
  blockers: [],
  affectedObjectIds: [/* 包含随宿主移动的门窗 */],
  summary: {
    spaces: 2,
    walls: 1,
    openings: 0,
    areaBefore: 115.99999999979191,
    areaAfter: 115.99999999979192,
  },
  analysis: {/* analyzeBuildingProject 对候选项目的完整重算结果 */},
}
```

`changes` 中每项的公共字段如下：

| 字段 | 含义 |
|---|---|
| `collection`, `id`, `name` | 对象集合、稳定 ID 与名称 |
| `reasons` | 本次变化原因数组 |
| `before`, `after` | 发生变化的保存字段；随宿主平移的门窗也列出未改变的宿主与局部偏移 |
| `areaBefore`, `areaAfter` | 净空间的原面积与新面积，单位 m²，仅空间项有此字段 |
| `positionBefore`, `positionAfter` | 门窗开口线段的建筑局部坐标 `{x1,y1,x2,y2}`，单位 m |

原因值目前为：

- `partition-translation`：选中隔墙的法向平移。
- `shared-negative-boundary` / `shared-positive-boundary`：共享边界两侧的空间调整。
- `perpendicular-endpoint`：正交接墙端点延缩。
- `preserve-opening-position`：更新门窗偏移以保持其平面位置。
- `host-translation`：门窗随被移动宿主平移。

`commands` 只包含实际保存字段的修改。`changes` 还包含局部记录不变、实际位置随宿主改变的门窗，因而两者长度可能不同。接墙长度变化会改变墙厚占用面积，参与房间的净面积合计不必保持恒定；预览显示实际计算值。

`blockers` 的每项均为：

```js
{
  code: 'opening-space-change',
  message: '位移会改变门窗与原房间的完整对应关系；请先协调门窗位置。',
  objectIds: ['A', 'B', 'S', 'WIN-A'],
}
```

输入项目本身无法通过既有归一化时，函数抛出原始项目格式错误。操作不支持、对象不存在、位移无效等情况返回阻塞预览。无法构造合法候选时 `analysis` 为 `null`；能够构造但因新几何错误或门窗归属变化被阻止时，仍返回候选的实际分析结果。

### `applyPartitionMove(project, preview)`

应用阶段重新运行关联识别和全部验证，不直接信任外部传入的命令数组：

1. 以 `buildingProjectKey` 检查预览是否基于当前项目。
2. 根据 `wallId` 与 `offset` 重算候选和阻塞条件。
3. 检查传入命令与重算命令完全一致。
4. 通过现有 `applyBuildingCommands` 再次执行原子编辑和锁定检查。

失败时抛出 `PartitionMoveError`，常用 `code` 为：

| 错误代码 | UI 处理 |
|---|---|
| `stale-partition-preview` | 当前项目已改变，要求重新预览 |
| `changed-partition-preview` | 预览命令被改写或与输入不一致，要求重新预览 |
| `partition-move-blocked` | 展示 `error.blockers` 及其关联对象 |
| `invalid-partition-preview` | 没有有效预览，先生成预览 |

更新后的项目会保留应用时已有的协同问题、设计记录和版本记录；不能用预览阶段的旧副本覆盖这些记录。已锁定门窗的宿主几何也受现有核心锁定规则保护，即使门窗的局部偏移没有变化，也不会绕过锁定。

## 几何门禁与项目要求

`canApply` 表示此次局部编辑通过了所声明的联动门禁，并不表示整个项目已通过所有检查：

- 参与对象原有的几何失败必须先处理。
- 应用后不得新增 `geometry` 或 `stair-geometry` 失败。
- 无关区域原有的失败保持可见，不能生成虚假的全项目通过状态。
- 门和窗都必须保持原房间归属。仅检查门连接图不足以发现窗从一个房间变成另一个房间的问题。
- 项目自定净面积、目标面积和走道宽度等要求不被自动放宽。局部编辑产生的目标偏差保留在 `analysis` 中，供使用者作设计判断。
- 单次联动沿用核心最多 200 条命令的限制。超限返回阻塞，不拆成多次隐式提交。

UI 应先应用或清晰处理未保存表单输入，再生成联动预览；只在 `canApply` 为真时启用应用按钮。任何后续几何编辑后，都应重新预览。单次成功联动应进入一次撤销历史，恢复历史项目后通过同一导出函数重新生成图纸和模型。

## 验证

执行：

```sh
TENSORARCHITECT_REQUIRE_IFC=1 node --test tests/building-editing.test.mjs
```

专用测试包含 15 项，使用有明确解析尺寸的独立房间/墙/洞口夹具，并覆盖水平与竖直墙、两种端点顺序、正负位移、正交接墙、反向宿主上的门位、参与对象锁定、过期/篡改预览、局部拓扑歧义、外窗归属变化、任务书面积偏差及无关既存错误。

输出检查包含 JSON 保存重开、SVG 米制坐标、实际 mesh 边界、OBJ、IFC 与恢复原项目后的输出一致性；最后调用独立 Python 读取器解析实际交付 ZIP，核验 SVG/OBJ 和 IFC schema、墙体洞口 Boolean 体积。`TENSORARCHITECT_REQUIRE_IFC=1` 将 IFC 解析设为必须通过的门禁，运行环境需安装 IfcOpenShell。

这些测试是几何和文件一致性验证。真实浏览器的预览、应用、撤销与保存流程需要 UI 集成后另行实测。
