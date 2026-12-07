# 施工深化协调包的独立文件与几何验收

本目录记录从明确的程序化参考候选生成原生项目、图纸、工程量和工程交付 ZIP，再使用独立解析器回读实际文件的结果。本次 3 个案例全部通过；37 个输入与实现文件的 SHA-256 在生成及回读期间均匹配。机器可读的完整结果见 [independent-validation.json](./independent-validation.json)，生成记录见 [generation.json](./generation.json)。

**这些候选是测试参考数据，未执行视觉识别。** 两个原始候选来自 `examples/sketch-intake/`；增加房间的第三个案例仅用于验证非实体空间的计量隔离。所有记录保留 `visionExecuted:false`。本次验收不构成对建筑师草图的识别准确率、完整结构机电设计或法定施工图审查的证明。

## 实际结果

| 案例 | 物理墙 / 楼板 / 空间数 | 参考楼板面积 m² | 原始实体体积 m³ | 扣除构件交叠后的实体体积 m³ | DXF 张数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [L 形原始参考](./l-plan/package.zip) | 6 / 1 / 0 | 48.2142857143 | 31.9857142857 | 31.7817142857 | 5 |
| [L 形加房间的计量变体](./l-plan-room/package.zip) | 6 / 1 / 1 | 48.2142857143 | 31.9857142857 | 31.7817142857 | 5 |
| [斜边原始参考](./slanted-plan/package.zip) | 4 / 1 / 0 | 63.9053254438 | 34.8651344972 | 34.7274757168 | 5 |

每个 ZIP 含 29 个文件，包含原生项目、工程条件、图纸、IFC、预算、工程量、计算状态、待决事项和文件摘要。Python 实际打开 ZIP，验证全部 CRC、文件字节、SHA-256 和项目版本；目录内展开的文件与 ZIP 内的字节一致。

### 凹形轮廓和斜墙

- L 形楼板在 IFC 中仅出现一次。IfcOpenShell 的 Open CASCADE 几何内核读到的楼板顶面面积为 48.21428575 m²，与独立像素标定多边形的对称差面积约为 `3.57 × 10⁻⁸` m²。外包矩形比参考轮廓多 16.0714285714 m²，该缺口没有被矩形回退填平。
- 斜墙 `sketch-wall-2` 的参考中心线长 7.0919572748 m，方向为 `[-0.2169304578, -0.9761870602]`。IFC 实体的沿墙长、横墙厚和高度均按此方向投影回读验证，最大坐标误差约 `1.47 × 10⁻⁸` m。它保留斜线几何。
- IFC 模型单位为米，全部案例通过 IFC 模式和 EXPRESS 规则检查。墙厚 0.2 m、层高 3.6 m、楼板厚 0.2 m 是明确的测试确认输入，因此测试墙高为 3.4 m；这些数值不是从图像推断出来的工程结论。

### DXF 单位与关联标注

15 张输出 DXF 均由 ezdxf 实际打开：`$INSUNITS=4` 表示毫米，`$MEASUREMENT=1` 表示公制，审计错误和自动修复数量均为 0。输入参考 DXF 的单位单独验证为米，输出验证显式执行毫米到米的换算。

验证器依据 `TA_BIM` 扩展数据定位每段原生墙，回读平面轮廓线的实际端点，并与独立像素标定几何比较。全部墙的关联尺寸保存精确米制数值；显示值按毫米取整，允许的显示舍入误差为 0.5 mm。最大 DXF 坐标误差小于 `4.61 × 10⁻¹¹` m。这里验证的是解析、单位、几何与对象关联，没有启动商用 CAD 软件界面。

### 房间、楼板及交叠计量

L 形计量变体显式增加了面积 6.3775510204 m² 的空间，独立 IFC 回读确认其存在。空间保持 `physical:false`，物理材料体积和扣减计量均排除它。增加空间前后，墙和楼板的实体总量完全一致。

两个 L 形案例都只有一块任意多边形原生楼板，原矩形规划楼板 `slab-sketch-level` 被抑制，没有重复计量。原始工程量按物理构件分别相加，保留墙与墙的几何交叠；项目扣减计量则与独立 Shapely 墙足迹并集加楼板体积比较。三个案例扣减结果的绝对差均不超过 `1.43 × 10⁻¹⁴` m³。

这个扣减规则是已明确标注来源的测试约定。它没有被描述为法定清单计量规则，也没有自动折算材料分层、配筋或措施费用。不同对象的 `area` 含义不同，不能将墙面、楼板和空间面积总和当作建筑面积。

### 未报价预算

三个案例均故意只列一项无单价、无报价来源和日期的楼板计价项，并保留其他专业未配置。实际输出均为：

```json
{
  "status": "incomplete",
  "knownCost": 0,
  "totalCost": null,
  "remaining": null
}
```

楼板工程量有数值，未报价行的 `cost` 和 `unitRate` 保持 `null`；缺价诊断和专业缺项仍在报告中。`knownCost:0` 仅表示已知小计，不表示总预算为零。三个包均保留 `readyForConstruction:false`、`engineeringApproved:false` 和 `regulatoryComplianceChecked:false`。

## 复跑

本次实际环境为 Python 3.12.16、IfcOpenShell 0.9.0.post1、ezdxf 1.4.5、NumPy 2.3.5、Shapely 2.2.0；Node 版本保存在生成记录中。复跑时使用已安装这些依赖的 Python：

```sh
node scripts/verify-construction-package.mjs --python /path/to/geometry-environment/bin/python
```

该命令重新生成本目录中的新证据。为了保留现有快照，可写入其他目录：

```sh
node scripts/verify-construction-package.mjs --output /tmp/construction-readback --python /path/to/geometry-environment/bin/python
```

只回读已经生成的包：

```sh
/path/to/geometry-environment/bin/python scripts/verify-construction-package.py --directory docs/validation/construction --repository .
```

不提供 `--python` 的 JS 调用仅生成文件，明确输出 `generated-independent-readback-not-run`，不会报告独立验收通过。生成记录保存实现的递归相对模块依赖、两个验证脚本、参考候选、图像、源 DXF 和参考清单的摘要。更改这些文件后，应复跑生成及回读，旧记录不能自动背书新版本。

几何数值比较使用绝对长度 10⁻⁶ m、绝对面积 10⁻⁶ m²、绝对体积 10⁻⁶ m³，或参考数值的 10⁻⁷ 相对误差，两者取较大者。它们是软件数值验收阈值，不是施工容差或制图精度承诺。
