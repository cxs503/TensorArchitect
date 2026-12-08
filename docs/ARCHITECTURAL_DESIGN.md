# 总图、建筑与精装修设计工具

`dist/core/architectural-design.js` 提供四个真实执行的专业工具。输入采用 JSON，长度单位必须明确为 `m`；结果包含计算结果、数量、统一表格、可绘制的语义图或几何线段，以及问题记录。调用示例：

```js
import {
  listArchitecturalDesignTools,
  runArchitecturalDesignTool,
} from '../dist/core/architectural-design.js';

const descriptor = listArchitecturalDesignTools().find(t => t.id === 'site.grading');
const result = runArchitecturalDesignTool(descriptor.id, descriptor.inputExample);
```

注册表中的示例都是公开合成数据。`architecture.schedules` 的示例 `project: null` 是有意保留的待关联项，运行前须显式注入规范化建筑模型。其他三项可直接运行独立算例；`interiors.finishes` 可以额外关联实际空间 ID。

所有数值检查只核对显式输入。`engineeringApproved`、`regulatoryComplianceChecked` 和 `readyForConstruction` 均保持 `false`。输出 `status` 为 `calculated`、`requires-review` 或 `requires-correction`；它们表示本工具的实际运行状态，不能用来替代全专业施工图完整性或项目签审。

工具注册表同时提供 `outputUnits`，以完整返回路径对应精确单位。例如 `results.totals.cutM3: 'm³'`、`results.rooms.*.areaM2: 'm²'`。星号只代表数组数字下标；未知路径不应接受跨任务绑定。`person` 为人数，`1` 为无量纲计数或比例。没有明确币种的金额不登记为可跨任务引用的物理量。

`inputPathUnits` 同时声明绑定目标的实际单位，例如 `rooms.*.services.*.requiredClearanceM: 'm'`。编排层应分别核对源路径与目标路径，不能仅因调用者把两个标签写成一样就认为兼容。参数登记的单位也须与真实目标路径匹配。完整模型绑定使用 `project`。

## 1. 场地竖向：`site.grading`

输入是两表面的**共同 XY 三角网**：每个节点包含 `x`、`y`、`existingZ`、`designZ` 和数据来源，每个三角形显式引用三个节点。工具不会从散点猜测地形，也不会把两个不同 TIN 的连接关系当作共同网格。

三角形内的高差 `d = designZ - existingZ` 按平面线性变化。先沿 `d=0` 分割正负区域，再将分割多边形三角化，对每个三角片精确积分：

```text
V = A × (d1 + d2 + d3) / 3
fill = 正高差区域的 V
cut = 负高差区域的 -V
netFill = fill - cut
```

因此跨越零高差的三角形同时产生挖方和填方，而不是只报告相抵后的净值。范围内没有土壤松实系数、沉降、地质分类或土方调配假设。

实际校验包括重复 XY、退化三角形、三角形内部面积重叠、非流形共边，以及节点落在另一三角边内部但没有被共同剖分的 T 接点。平面面积低于 `1e-8 m²` 的三角形拒绝计算，重叠面积检测使用 `1e-8 m²` 的容差。最多 1,500 个节点、500 个三角形和 50 个等高线标高；允许多个不连接的计算区域。

输出包括每片平面面积、挖填方、原始/设计最大面坡度、指定高程的线段、道路有符号纵坡及输入最大绝对纵坡的数值核对。等高线去除共边重复线段；当整个三角片正好等于等高线标高时，记录 `flatTriangleIds`，不会任意画一条代表线。图形输出为米制实际线段 `kind: 'geometry'`，不是概念示意图。

原理参考：[Autodesk Civil 3D — About Composite Volumes](https://help.autodesk.com/cloudhelp/2024/ENU/Civil3D-UserGuide/files/GUID-A3C76CEC-EE1F-45D4-8D34-E819EB51BD24.htm)。该来源解释共同三角网和复合体积方法；本模块没有调用 Civil 3D，也没有实现两个不同 TIN 的自动叠合。

## 2. 建筑表格：`architecture.schedules`

读取规范化模型中未拆除的 `space`、`door` 和 `window`，生成房间表和门窗表。支持原始建筑对象及可编辑 BIM 作者对象。门窗尺寸来自当前对象尺寸或模型几何数量，房间面积来自当前模型。

额外资料按稳定对象 ID 关联：

- `roomData`：用途、人数、所需净高和来源。
- `openingData`：门窗表编号、可选耐火时间、可选传热系数和来源。

未知资料保留 `null` 并记录问题；不会从“防火门”等名称猜测性能，也不会将未录入的人数当作零人。结构净高的定义沿用平台 `authoringClearHeight`，未扣除装修厚度和机电占用。净高比较只针对用户输入要求。模型空间面积不代表法定建筑面积。

重复 ID、不存在的构件、门窗误关联空间、空间误关联门窗会拒绝计算。结果记录项目 ID、修订号和模型指纹；对象存在及面积吻合均不能自动证明完整的设计几何等价。

## 3. 疏散图：`architecture.egress`

输入节点为 `room`、`junction`、`exit`，边包含实测或设计路径长度、净宽、方向、是否可用和来源。图上 `x/y` 只用于排布，实际距离使用显式 `lengthM`。出口为终止节点，不允许穿过一个安全出口再把另一个节点算为独立可达出口。

正权最短路径计算遵守关闭边及单向边。默认每个房间选择距离最近的可达出口；`assignments` 可以显式指定房间的目标出口。相等路径按稳定节点/边 ID 的顺序选择，以便重现结果。

核对项目包括：

- 选定路径的总长度与 `maxTravelM`。
- 全路径及出口最小净宽与 `minWidthM`。
- 可达出口个数与 `minimumReachableExits`。
- 各共享边和出口累计分配人数与 `width × capacityPersonsPerM`。

所有阈值和容量系数必须有明确来源，软件没有内置所谓通用法定数值。容量系数单位为 `person/m`，不是 `person/(m·s)` 的流率。共享出口被多个房间使用时会累计人数，不会分别通过后忽略合计超载。工具不自动为容量优化重新分配人数。

不可达路径记录 `null` 长度，保留未疏散人数，不会序列化 `Infinity`。可达出口计数不能证明路线独立、出口间距、疏散门有效性或安全区划；本模块也没有烟气、火灾、行为或时间仿真。最多 300 个节点、1,500 条边、50 个出口。

背景参考：[NIST — Safety of Building Occupants, Building Egress](https://www.nist.gov/el/fire/safety-building-occupants-building-egress)。NIST 研究中的完整疏散行为与时程范围比这里的静态路径算术广，不能用静态计算冒充完整疏散评估。

## 4. 精装修：`interiors.finishes`

每个房间输入简单闭合多边形、可选内部孔洞、完成面楼面标高、吊顶底标高和结构底标高；材料、地面/墙面/吊顶做法和分层厚度均显式提供。内部孔洞必须严格位于外边界内部，不得互相接触、重叠或嵌套。

几何量为：

```text
floorArea = 外轮廓面积 - 孔洞面积
ceilingArea = floorArea
wallGrossArea = 外边界及孔洞边界总周长 × 完成面净高
wallNetArea = wallGrossArea - 吊顶以下洞口矩形并集面积
netVolume = 表面净面积 × 层厚
orderVolume = netVolume × (1 + 明示损耗比例)
```

孔洞边界计入墙面周长的前提是边界确有需计量饰面，须由输入人核对。每个洞口指定 `ringIndex`、`edgeIndex`、沿边偏移、宽、相对完成面楼面的底高及高度。重复洞口 ID 被拒绝；不同洞口区域若重叠，按矩形并集只扣一次，并保留需要复核的问题。洞口高于吊顶的部分不扣减可见墙面。未计算返边、门窗套、踢脚、龙骨、收口及连接构造。

材料密度、单价、单位质量碳因子可为 `null`，未知值不会转换成零。材料数量包含明示订货损耗；成本和碳量在系数已知时按订货数量计算。该材料碳范围排除运输、安装、更换、运营及报废阶段，不能当作完整生命周期碳值。金额沿用输入单价的共同币种/金额单位，工具不进行汇率或材料价格查询。

机电服务对象输入底面、顶面和所需吊顶以上净距。工具核对底面减吊顶标高是否足够，以及顶面是否高于结构底；该竖向区间检查不能替代真实三维碰撞或检修可达性。

可选 `project` 和 `spaceId` 关联实际空间，并比较净面积。面积不一致产生纠正项；面积一致仍保持 `geometryEquivalenceVerified: false`，因为相同面积不证明轮廓、位置和构造吻合。房间轮廓图使用实际输入米制几何。

## 输入与验证

模块拒绝非有限数值、循环、访问器、自定义原型、稀疏数组、原型污染键和未知业务字段，所有数值输出再次检查有限性。原始输入不会被修改。

运行：

```bash
node --test tests/architectural-design.test.mjs
```

26 项验证包括实际输出单位路径、独立混合挖填解析值、大坐标平移不变性、反向三角形、重叠/退化/T 接点、真实建筑对象尺寸、拆除对象排除、共享疏散边人数、出口终止语义、装修洞口并集、孔洞面积与周长、吊顶以上洞口裁切、未知成本/碳保留及输入安全边界。

公开示例位于 `examples/professional-design/`，不包含用户实际项目资料。
