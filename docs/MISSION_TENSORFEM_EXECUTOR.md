# AI 设计任务：真实 TensorFEM 执行器

本执行器将 `createTensorSolverJob` 的明确二维分析输入传给 TensorFEM 公共 API `FrameModel` / `solve_frame_static`。有限元刚度组装和方程求解由真实 TensorFEM 源码执行。本仓库没有复制其求解算法，也没有用浏览器 JS 求解器冒充 TensorFEM；既有 JS 求解器只在独立验收脚本中用于交叉核对。

## 已验收范围与依赖

| 项目 | 本次锁定值 |
| --- | --- |
| TensorFEM 仓库 | `https://github.com/cxs503/TensorFEM.git` |
| Git revision | `48327da03a6a759b896569e20b2a1319424f401d` |
| package version | `0.45.0` |
| 公共 API | `tensorfem.frame2d.FrameModel`、`tensorfem.frame2d.solve_frame_static` |
| 本次实际 PyTorch | `2.15.0+cpu` |
| 数值精度 | CPU `float64`，1 个 Torch 计算线程 |
| 分析范围 | 二维、等截面直杆、线弹性 Euler–Bernoulli 框架、刚性杆端连接 |
| 支持的荷载 | 明确节点力与力矩、杆件局部横向均布荷载 |
| 支座 | 明确约束；指定位移必须为零 |
| 已输出 | 节点位移/转角、支座反力、局部杆端力、应变能、真实残差与全局平衡 |
| 非工程验收 | 所有输出 `engineeringApproved: false` |

TensorFEM checkout 必须保持上述版本并且源码没有改动。执行器校验实际 Git revision、工作树、`frame2d.py` 对应 Git 对象与实际 import 路径，并将源码 SHA-256、package version、Torch version、开始/结束时间写入执行记录。

框架求解不包含剪切变形、二阶效应、屈曲、材料非线性、配筋、三维稳定或规范审查。`maxNodalDisplacement` 仅表示节点最大位移；本适配器未恢复杆内位移极值或应力。特别是简支梁均布荷载，两端节点位移为零不代表跨中位移为零。因此 `stress` 输出请求被明确拒绝，不能把节点最大位移当作全构件最大挠度。

## 准备外部依赖

TensorFEM 不随本项目复制或提交。执行环境需要 Python 3.11+、Node.js，以及 TensorFEM 声明的 `torch>=2.1`。下面只下载锁定的外部源码；Python/Torch 可使用现有运行环境。

```bash
git clone --filter=blob:none --no-checkout https://github.com/cxs503/TensorFEM.git /tmp/tensorfem-mission-dependency
git -C /tmp/tensorfem-mission-dependency sparse-checkout set src/tensorfem
git -C /tmp/tensorfem-mission-dependency checkout --detach 48327da03a6a759b896569e20b2a1319424f401d
```

若环境尚未安装 Torch，通过环境批准的软件包源安装上述依赖。要重现已保存证据，使用记录中的 `2.15.0+cpu` 环境；换用其他 Torch 版本后必须重新运行下列数值验收，不能沿用旧报告。执行器会在每份结果中保存实际版本。

本次环境的可复制验收命令：

```bash
PYTHONPATH=/home/agent/.cache/uv/archive-v0/QKU6xlESb3KwVYA3 \
  python scripts/verify-tensorfem-mission.py \
  --tensorfem-root /tmp/tensorfem-mission-dependency \
  --output docs/mission-tensorfem-validation.json
```

普通已安装 Torch 的环境运行：

```bash
python scripts/verify-tensorfem-mission.py \
  --tensorfem-root /tmp/tensorfem-mission-dependency \
  --output docs/mission-tensorfem-validation.json
```

报告为实际运行输出，含每个数值案例的完整结果、解析公式、解析误差、与现有 JS 求解器的差值、输入指纹、来源与执行记录。当前报告通过 **22 项检查：8 个实际数值模型、13 个拒绝门禁、1 个真实机构奇异求解失败**。最大归一化自由度残差约为 `5.7601e-15`，最大归一化全局平衡残差约为 `1.4026e-13`。这些值证明本次明确测试范围的执行与数值一致性，不证明建筑工程通过专业设计验收。

## 单个任务执行

先由现有 JS 项目内核调用 `createTensorSolverJob(project, {analysis})` 创建 `analysis-job.json`；不自行补造材料、截面、支座或荷载。

```bash
python scripts/tensorfem-mission-executor.py \
  --tensorfem-root /tmp/tensorfem-mission-dependency \
  --job /tmp/analysis-job.json \
  --project /tmp/source.tensorarchitect-building.json \
  --expected-source-hash EXPECTED_SERIALIZED_PROJECT_SHA256 \
  --output /tmp/analysis-result.json
```

`--job -` / `--output -` 支持 stdin/stdout。`--expected-source-hash` 的值是现有 `serializeBuildingProject(project)` **完整字符串 UTF-8 字节的 SHA-256**，不是任意 JSON 排序后的摘要。

如果只执行明确的独立数值 fixture，`objectMap` 全为 `objectId:null`，可不传 `--project`。此时结果保留 `modelAssociation.status: independent-analysis`，不会声称其数值结论对应建筑实体；没有源项目的完整 SHA-256。关联 BIM 对象的任务必须附带当前源项目。

供外部 HTTP adapter 使用的 Python 接口：

```python
result = execute_job(
    job,
    tensorfem_root,
    project=current_source_project,
    expected_source_hash=expected_source_sha256,
)
```

函数不接收凭据或联网请求；调用方负责持久排队、租约、隔离执行、结果回传与 artifact 包装。CLI `solved` / `requires-review` 返回退出码 0，`blocked` / `failed` 返回退出码 2；调用方仍须读取具体 `status`、残差和执行记录，不能仅凭退出码标成工程批准。

## 输入和来源门禁

`tensorfem-mission-validate.mjs` 复用本仓库真实 `normalizeFrame2D`、`stableEngineeringHash`、`engineeringModelAssociation` 和 `serializeBuildingProject`。因此 Python 不会用不同的浮点 JSON 表示重算一个不兼容的 FNV 指纹。

- 保留并检查 `inputHash`、分析版本、项目版本、SI 单位和完整 `objectMap`。
- 关联 BIM 的任务重新核对源几何、分析几何指纹与原对象 ID；过期、未经核实或存在未复核分析覆盖的关联被拒绝。
- 缺少节点/杆件、明确非零荷载或支座时返回 `blocked`，不会补自重、使用荷载或边界条件。
- 非零局部轴向均布荷载、非零指定位移、全自由度受限的模型、未支持输出均返回 `blocked`。原荷载不会被悄悄删掉。
- 真实 TensorFEM 求解出现机构、奇异或非有限结果时返回 `failed`；已执行标记保留，不能降格为“未配置”或伪装成通过。
- 固定残差容差为 `1e-7`。解析与 JS 交叉验收比较容差为 `1e-8 × max(1, |reference|)`。

## 庭院学习中心的当前状态

原 `examples/courtyard-learning-centre.tensorarchitect-building.json` 没有可供结构求解的分析节点、杆件、材料、截面、支座与荷载。本次验收对这个真实示例得到 `blocked / missing-analysis-model`，并验证 `execution.executed:false`。没有给该建筑挪用梁算例的假设，也没有把通用梁算例的合格结果作为庭院方案结构合格证明。

## 新增文件

- `scripts/tensorfem-mission-executor.py`：真实执行与结果记录。
- `scripts/tensorfem-mission-validate.mjs`：既有规范模型与来源校验。
- `scripts/tensorfem-mission-fixtures.mjs`：明确独立输入与现有 JS 参考解。
- `scripts/verify-tensorfem-mission.py`：真实 TensorFEM、解析公式、JS 交叉验收。
- `docs/mission-tensorfem-validation.json`：本次实际运行证据。
