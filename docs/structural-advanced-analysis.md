# 三维杆系模态、显式反应谱与线性特征屈曲

本模块实际组装矩阵并求解。三个工具分别是 `structure.frame3d.modal`、`structure.frame3d.response-spectrum` 和 `structure.frame3d.buckling`。这组能力适用于明确输入的直线、等截面、刚接 Euler–Bernoulli 杆系，不能代表包含剪力墙、楼板、筏板的项目已完成整体结构设计或抗震规范验收。

## 接入约定

`dist/core/structural-advanced-tools.js` 导出同步函数 `listStructuralAdvancedTools()` 和 `runStructuralAdvancedTool(toolId,input)`。生产路由可直接 `await` 同步返回值。每个描述符包含 `inputExample`、`inputUnits`、`inputPathUnits`、`outputUnits`、方法来源与适用范围。

结果沿用 `results / tables / diagrams / issues / limitations` 约定，并明确保持 `engineeringApproved:false`、`regulatoryComplianceChecked:false`、`readyForConstruction:false`。当前图示数组为空；振型数值、谱节点响应和杆端力、屈曲形状均在实际结果中，供平台绘图与计算书使用。

输入单位路径相对工具输入，输出单位路径相对完整工具信封，故为 `results.modes.*.frequency` 等。通配符只匹配数字数组索引；`X/Y/Z` 已逐项展开。结构模型对象输入映射为 `model:'frame3d-model'`，可直接绑定建模工具的 `results.model`。局部杆端力十二分量分别映射 `N` 或 `N·m`，不存在允许跨任务隐式混用力和弯矩的单位标签。

本模块只对原静力文件增加一个内部组装入口 `assembleFrame3DSystem(input)`，原有静力 API 不变。该入口返回校验后的模型、真实静力刚度、杆件矩阵与变换、支承及求解函数，属于内存计算接口，不能直接作为 JSON 交付物。

## 质量、边界与模态

输入包为 `{model,mass,options}`。`model` 沿用三维静力杆系格式，单位明确为 m、N、Pa、kg、rad。模态不使用模型静力荷载产生的预应力，且不支持非零支座位移。

质量输入必须选择一种模式：

- `consistent-member`：每个已使用材料须有明确 `density`，并实际由密度、面积、杆长组装分布质量。
- `explicit-nodal`：忽略杆件分布质量，只使用明确的节点对角质量/惯量。不自动把重力荷载、活荷载或楼面荷载转换为质量。

两种模式均允许 `nodalMasses`。每项包含节点 ID、全局三向平移质量（kg）、三向旋转惯量（kg·m²）和来源。质量与惯量不得为负。未支持附加惯量张量的非对角项；不会根据一个点质量自行推断转动惯量。

一致质量的轴向和扭转使用线性插值，弯曲使用三次 Hermite 插值。扭转转动质量为 `ρ(Iy+Iz)`，不把 St Venant 扭转常数 `J` 当作极惯性矩。弯曲质量不包含横向转动惯量修正与剪切变形，是明确的 Euler–Bernoulli 模型。

约束消元后实际求解：

```text
Kf φi = λi Mf φi
ωi = sqrt(λi), fi = ωi/(2π), Ti = 2π/ωi
φiᵀ Mf φi = 1
```

先对质量矩阵作对角缩放 Cholesky，构造对称合同变换，再执行有扫描次数上限的循环 Jacobi 特征求解。质量秩亏不会用人工小质量填补。刚体、机构、非正特征值、矩阵非正定、特征残差超限或迭代不收敛均抛出明确错误。

振型为质量归一向量，平移分量单位 kg⁻¹ᐟ²，转角分量单位 m⁻¹·kg⁻¹ᐟ²，不能直接解释为真实位移。结果输出质量正交误差和独立特征方程残差。

### 有效质量的两个分母

统一基底平动影响向量 `R` 覆盖所有节点。一致质量包含约束端耦合，惯性向量为 `b=(M R)free`，而不是只取 `Mff Rfree`。对质量归一振型，参与系数为 `Γi=φiᵀb`，有效质量为 `Γi²`。

同时报告：

```text
physicalMass = Rᵀ M R
projectedMass = bᵀ Mf⁻¹ b
cumulativeEffectiveMass = Σ Γi²
```

物理总质量包含约束节点直接附加的质量。当前有限自由度空间不能表达的惯性在 `unrepresentedMass` 中保留。全部离散模态可穷尽投影质量，却不一定穷尽物理质量。默认谱验收阈值的分母是完整物理质量，不能用缩小分母掩盖粗网格或支座附加质量。

## 显式单方向反应谱

在模态输入外，必须提供单位方向向量、谱、`SRSS` 或 `CQC`、以及有效质量最低占比。谱须明确为伪加速度谱，单位 s / m/s²，包含来源、阻尼比、严格递增的周期点、`linear` 插值、`error` 范围外策略。程序不将 g 隐式换为 m/s²，不以绝对加速度谱替代伪加速度谱，也不默认外推。

实际逐模态计算：

```text
ui = φi Γi Sa(Ti)/λi
```

再从真实弹性杆件刚度计算局部端力，按分量执行 SRSS 或等阻尼 CQC。CQC 保留有符号模态分量的交叉项。相关系数在重复频率时等于 1，并由独立白噪声振子互功率谱积分核对。

输出为单方向、各分量不同时发生的峰值估计，不是一个有符号且静力平衡的荷载工况。局部杆端力峰值不能逐项独立相加作为受力状态。`baseElasticForcePeak` 是先按每个模态合计支座弹性力再组合，不能用已组合的各支座峰值简单求和替代。

支座量明确标记为 `K u` 的弹性支座作用，不包含基底直接附加质量的刚性惯性反力。未实施缺失质量/残余模态修正、方向组合或规范基底剪力调整。未达到明确输入的物理有效质量占比，或在近重根子空间中间截断时，保留真实结果但返回 `requires-correction` 和 error 问题；生产依赖链应阻断下游。

## 参考轴力与线性特征屈曲

输入包为 `{model,reference,options}`，参考值必须明确指定 `load-case` 或 `combination` 的 ID 和来源。先用原静力求解器实际求解参考荷载及支反力，再从真实杆端力和均布轴载计算沿杆轴力。

取压缩为正，几何刚度为：

```text
G = ∫ P(x) Bslopeᵀ Bslope dx
Kf φ = λ Gf φ
```

三点 Gauss 积分对“线性变化轴力 × Hermite 斜率乘积”的五次多项式精确。均布轴载或重力造成的变轴力不会被替换为某个端点的常轴力。拉力为稳定项，保留其负贡献。

对弹性刚度 Cholesky 合同变换，求解 `Lk⁻¹ G Lk⁻ᵀ`，正倒数特征值给出参考荷载的正比例临界倍数。全为拉力/零几何刚度导致没有正屈曲模态时明确失败，不把它报告为无限承载力。若最低临界倍数不大于 1，返回需要修正状态。

这是未变形几何上轴力初始应力刚度的线性分岔分析。未进行 P–Delta 非线性平衡、初始缺陷、弯矩初始位移刚度、材料塑性、侧扭或局部屈曲。振型幅度任意，逐模态说明归一方式，不预测屈曲后的位移。

## 执行界限

高级稠密求解限 240 个自由度，最多输出 120 个模态，谱点限 1000 个。默认最多 80 次 Jacobi 扫描，可显式设置 1–160；默认相对非对角范数阈值 `1e-14`、特征残差阈值 `1e-7`、质量正交阈值 `1e-8`。对角缩放 Cholesky 枢轴不大于 `1e-12` 明确失败。数值阈值不是规范限值，也不代替网格收敛检验。

## 已执行的验证

运行环境为 Python 3.12.16、NumPy 2.4.6、SciPy 1.17.0，使用仓库现有工程依赖约束。审计文件为 `docs/structural-advanced-independent-validation.json`。

独立 Python 脚本不读取生产刚度或质量矩阵。它用多项式位移/应变插值与八点积分重新组装刚度、质量和荷载，独立求解参考静力，再积分几何刚度，以 SciPy 广义对称特征求解器比较结果。11 个模型含空间折杆、混合材料/截面、附加各向异性节点质量、均布轴载和两种端部条件。CQC 还从两阻尼振子互功率谱积分获得，未复用生产相关系数公式。

| 核对项 | 最大实际误差 |
|---|---:|
| 特征值相对差 | 6.06 × 10⁻¹⁰ |
| 用独立矩阵检查输出振型的相对残差 | 3.89 × 10⁻¹⁰ |
| 有效/物理/投影质量汇总相对差 | 1.01 × 10⁻¹⁵ |
| 屈曲系数向量相对差 | 2.08 × 10⁻¹³ |
| 参考轴力相对差 | 6.70 × 10⁻¹³ |
| 反应谱位移峰值向量相对差 | 3.95 × 10⁻¹¹ |
| 反应谱杆端力峰值向量相对差 | 2.59 × 10⁻¹¹ |
| 单独 CQC 相关系数对振子积分的绝对差 | 2.78 × 10⁻¹⁶ |

连续悬臂验证取 L=4 m、E=200 GPa、Iy=2×10⁻⁵ m⁴、A=0.02 m²、ρ=7850 kg/m³。连续体基频为 5.5825300667 Hz，Euler 压屈力为 616850.275068 N。

| 单元数 | 基频相对误差 | 压屈力相对误差 |
|---:|---:|---:|
| 1 | 4.7543 × 10⁻³ | 7.5223 × 10⁻³ |
| 2 | 4.8344 × 10⁻⁴ | 5.1214 × 10⁻⁴ |
| 4 | 3.2708 × 10⁻⁵ | 3.2766 × 10⁻⁵ |
| 8 | 2.0830 × 10⁻⁶ | 2.0602 × 10⁻⁶ |
| 16 | 1.3051 × 10⁻⁷ | 1.2896 × 10⁻⁷ |

另有 26 项模块 Node 测试；连同旧静力和独立静力回归共 48 项通过。三项生产绑定测试覆盖 BIM 分析模型传入、跨任务 kg 质量传数、N/N·m 索引单位和质量阈值失败后的依赖阻断。子模块提交前用临时内存目录桥接执行了这三项测试，不修改共享生产路由；根集成后应直接运行它们。所有测试与例子均为合成软件验证，不是委托项目的计算书。

可复跑命令（生产绑定测试须先完成主目录工具路由集成）：

```bash
node --test tests/structural-advanced.test.mjs tests/structural-frame3d.test.mjs tests/structural-frame3d-independent.test.mjs
node --test tests/structural-advanced-production.test.mjs
python scripts/validate-structural-advanced-independent.py --output docs/structural-advanced-independent-validation.json
```

## 方法资料

- [OpenSees 模态参数定义](https://opensees.github.io/OpenSeesDocumentation/user/manual/analysis/modalProperties.html)：广义质量、参与系数与有效质量。
- [OpenSees 反应谱命令与官方 CQC 示例](https://opensees.github.io/OpenSeesDocumentation/user/manual/analysis/responseSpectrumAnalysis.html)：模态位移与模态组合分开处理。
- [Flexcom 梁单元矩阵理论](https://flexcom.fea.solutions/finite-element-formulation.html)：形函数、一致质量和轴力几何刚度积分。
- [DIANA 广义特征问题](https://manuals.dianafea.com/d101/Analys/node498.html)：自由振动和线性屈曲问题的区别。
- [SciPy `eigh` 官方文档](https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.eigh.html)：独立校核所用广义对称特征求解接口。

实现未宣称运行 OpenSees、Flexcom 或 DIANA；它们是方法资料。实际独立计算器为本次记录中的 SciPy。
