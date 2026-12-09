# CST 平面应力膜分析与原生墙关联

本增量提供两个可执行专业工具，并接入设计生产任务、计算书、同源 CAD 图页和 ZIP 交付链。它处理显式二维网格的小应变、各向同性线弹性平面应力问题；没有板弯曲、壳体、完整剪力墙配筋设计、基础或整栋结构验收。

| 工具 | 输入 | 实际输出 |
| --- | --- | --- |
| `structure.plane-stress.cst` | 显式节点、三角形、材料、厚度、支座及节点荷载组成的 `model` | 节点位移/约束反力、单元应变/应力/主应力/von Mises 应力、能量和平衡检查、网格图和计算表 |
| `structure.plane-stress.wall` | 当前原生 BIM 项目中的单片无洞直墙，显式材料、网格、边界支座和边缘面力 | 同一 CST 结果、墙体与网格/世界坐标映射、模型摘要及来源关联 |

当前专业工具目录为 **31 项**，动态 `createProductionExample()` 为 **28 项任务**。历史 `examples/design-production-workspace.json` 保持原来的 26 项，原数值验收继续使用该固定样本；历史样本与当前动态示例应分别统计。

## 求解范围与输入契约

`dist/core/structural-plane-stress.js` 提供 `normalizePlaneStressCST` 和 `solvePlaneStressCST`。模型限 120 节点、500 个三节点常应变三角形，采用稠密刚度矩阵及尺度化 Cholesky 分解。坐标及厚度单位为 m，节点力为 N，弹性模量和应力为 Pa。

输入必须是有限数值组成的普通 JSON。未知字段、错误单位、重复 ID、缺失来源、非法材料、零面积/重复单元、孤立或坐标重合节点、悬挂节点、非流形边、相交或重叠三角形均被拒绝。模型、各单元、非零节点力都须有来源；约束节点须有 `supportSource`。记录来源不表示程序已确认其工程真实性。

每节点有两项平面位移，`fixed:[boolean,boolean]` 指定自由或零位移约束。没有弹簧、接触、指定非零位移、材料非线性或大变形。奇异/不稳定约束被分解检查拒绝。支持正反单元顺序；应变第三项为工程剪应变 `gamma_xy`。

独立检查自由自由度残差、全局力平衡、关于首节点的力矩平衡以及单元能量/总体应变能/外力功关系，相对阈值固定 `1e-8`。未通过时状态为 `requires-correction`。通过仅说明该离散系统数值自洽，不能证明实际模型、荷载或网格密度适用。

拓扑判断采用局部叉积浮点误差界，避免远处大坐标放宽近处小单元容差。绘图边键采用无歧义 ID 元组。独立审查发现的“远处单元使微小重叠漏检”和“含冒号 ID 导致图线丢失”均已修正并加入可复现回归测试。

## BIM 墙体映射

`structural-plane-stress-tools.js` 的墙工具仅接受当前 `project.walls` 中未拆除、无洞口的原生直墙。当前原生墙模型限定轴线方向；支持正反 X/Y。外部参考、后置编辑构件、带洞墙及不满足当前墙模型的输入被拒绝。

`mesh.along` / `mesh.height` 指定规则三角网格；墙长、高、厚度来自 BIM 墙。局部 U 沿起点至终点，V 为世界向上；原点包含所属建筑平移与标高，节点位于墙中面。关联记录项目 SHA-256、项目键/修订号、墙 ID、世界坐标、节点/单元映射和荷载合力。项目或上游改变后，现有生产依赖机制标记过期结果并阻断使用。

材料 `E`、`nu` 和来源必须显式给出，不将 BIM 材质名称当作已确认的结构材料。边界支座须有依据。边缘面力 `tractionPa:[tu,tv]` 单位 Pa，按真实厚度及分段长度积分为节点力，分段端点采用半权重。不会猜测自重、楼层分摊、邻构件刚度或实际连接。

材料指派、支座荷载专业复核、相邻结构与完整墙设计的确认标志仍为 false。分析表及网格图可交付，物理墙由项目 IFC 提供；分析不会另造物理结构构件。

两个工具的 `result.results` 都有 `analysis`、规范化的 `model`、`modelSHA256` 以及 `association`（独立网格为 null）。`results.model` 是 `plane-stress-cst-model` 类型的可绑定输出，可输入另一项 CST 任务。测试覆盖真实绑定、过期项目和上游失败阻断。

## 实际生产交付

计算表覆盖节点/支座/荷载、单元/材料、位移/反力、应力/主应力、应变/能量、平衡；墙工具增加世界节点映射。未变形网格 `cst-mesh` 进入现有同源 A3 DXF/SVG 图页。分页保留全部表行，文件清单绑定来源和内容摘要。

下列完整动态样本数据来自实际执行 `createProductionDelivery(createProductionExample())`：

| 项目 | 实际数量 |
| --- | ---: |
| 已执行且 calculated 的任务 | 28 |
| 生产图页 | 123 |
| 全部 DXF / SVG（含项目几何图） | 139 / 139 |
| IFC | 2 |
| ZIP 内文件 | 500 |
| CAD 转换输入分包 | 2（100 张、23 张） |
| 无法分包图页 | 0 |

CAD 分包是后续原生 CAD 转换的输入。`conversionPerformed` 和 `nativeInspectionPerformed` 仍为 false，分包成功不表示已获得或检查 DWG。

## 独立非仿射数值验证

`scripts/validate-structural-plane-stress-independent.py` 将 JS 求解器作为黑盒。Python 从 Vandermonde 插值系统独立求基函数梯度，用张量应变能双线性形式组装，再由 SciPy 求解；不读取 JS 矩阵或预存参考解。

制造解在 2 m × 1 m 矩形上定义为：

```text
u(x,y) = [1e-4, -7e-5] × x(2-x)y(1-y)
E = 70 GPa, nu = 0.27, thickness = 0.1 m
```

四边零位移，体力解析取 `-div(sigma)`，6×6 Duffy/Gauss 积分用于一致节点荷载与连续体误差。验证包含 2/4/8 划分、畸变网格、异质材料网格和加密收敛。异质材料只与独立离散解比较，不把同质制造解当作其连续体真解。

| 规则划分 | 节点 / 单元 | 位移相对 L2 误差 | 应力相对 L2 误差 |
| --- | ---: | ---: | ---: |
| 2 × 2 | 9 / 8 | 56.7355% | 72.6679% |
| 4 × 4 | 25 / 32 | 18.9761% | 41.5608% |
| 8 × 8 | 81 / 128 | 5.1945% | 21.6664% |

位移收敛阶为 1.5801、1.8691，应力为 0.8061、0.9398。与独立离散解的最大相对位移差约 `3.54e-15`。预先声明的离散对比容差 `1e-9`（反力 `1e-8`），细网格位移/应力 L2 容差 6%/25%，最小收敛阶 1.5/0.8，实际 **6/6 项通过**。

**细网格连续体应力误差仍约 21.67%**。这证明了该制造解上的加密行为，不能证明任意模型已有足够网格精度。每次普通求解的 `execution.meshConvergenceVerified` 仍为 false，不给出自动网格精度或工程合格结论。

原五项仿射补片验证及五项拒绝输入检查保留于 `tests/structural-plane-stress.test.mjs`。新增专项覆盖纯剪切解析应变/主应力/能量、混合尺度重叠、合法 ID 图线完整性、墙体反向坐标、厚度及力积分、失败阻断与真实交付。

## 独立文件读回

`scripts/validate-structural-plane-stress-delivery.py` 每次创建新两任务工作区，调用真实 `export-production-delivery.mjs`，读取本次生成的 ZIP、CSV、计算书、DXF、SVG 和 IFC，不复用旧交付包。

实际两任务样本有 **20 张生产图页、28 个 DXF、28 个 SVG、1 个 IFC、113 个 ZIP 内文件**，**261/261 项通过**。独立读回核对：

- ZIP 成员、CRC、字节长度及 SHA-256，计算表全行与计算书；
- DXF 审计、毫米单位、同源 SVG/DXF 图元和 A3 布局；
- 从节点坐标独立计算网格边长，核对绘图比例；
- 均匀拉伸补片的解析位移、1 MPa 应力及 0.5 J 能量；
- IfcOpenShell 模式验证、OCC 墙实体的世界包络/厚度/体积和分析节点中面位置。

它证明测试产物的文件与几何一致性。目标商业 CAD 的字体、原生打开和打印尚需实际应用验收，不能据此宣称完整施工图或原生 CAD 验收通过。

## 复现与来源绑定

```bash
node --test tests/structural-plane-stress.test.mjs tests/structural-plane-stress-production.test.mjs
python scripts/validate-structural-plane-stress-independent.py --report docs/structural-plane-stress-independent-validation.json
python scripts/validate-structural-plane-stress-delivery.py --report docs/structural-plane-stress-delivery-validation.json
```

数值脚本需 NumPy/SciPy，文件脚本需仓库锁定的 ezdxf/IfcOpenShell。文件脚本可加 `--output NEW_DIRECTORY` 保留实际产物，路径须不存在。报告记录本次执行时间、库版本、容差、逐项结果、源文件摘要及运行前后来源是否一致。当前源码验收须使用本次执行与源码摘要绑定，历史报告不能替代执行。

## 尚未覆盖的工程要求

当前没有板/壳弯曲、三维连续体、带洞剪力墙整体分析、基础土体、完整楼层/整栋荷载与组合传递、钢筋构造详图、节点连接设计、稳定及非线性验算，也未完成现行中国结构规范逐条工程校核。单片墙映射不会证明该墙具有正确的真实荷载或约束。

各层级继续保持 `engineeringApproved:false`、`regulatoryComplianceChecked:false`、`readyForConstruction:false`。本批可验收范围是显式输入下的 CST 膜分析、有限墙体映射、生产集成、独立数值对照和文件读回；完整工程设计仍需后续模型、计算、规则及专业审核链。
