# 庭院学习中心 · Blender 建筑展示详模

这份模型把 TensorArchitect 的原创庭院空间草案深化为可编辑的建筑展示场景：墙体具有真实洞口，门窗具有独立框与玻璃，楼梯、楼板洞、室内家具和场地共同参与 Blender Cycles 渲染。它用于讨论建筑形态、材料、空间与使用意向，**不代表施工 BIM、实测建筑复原或已经完成专业验收的建筑设计**。

作品页：[庭院学习中心](blender-courtyard.html)。

## 1. 来源与项目尺度

平台原有建筑案例的模型属于原创参数化构成研究，不是对应案例原建筑的 BIM。本次使用的是一个新建的原创继续教育学习中心方案；不将示意体块包装为知名建筑的精确复原。

原始项目为 [courtyard-learning-centre.tensorarchitect-building.json](../examples/courtyard-learning-centre.tensorarchitect-building.json)。它以保形分栋方式保留庭院与四翼关系，再生成空间、墙体、门和楼梯。

| 项目 | 本次源项目 |
| --- | --- |
| 场地 | 84 × 72 m，合成研究场地 |
| 建筑外包络 | 60 × 48 m |
| 中央庭院 | 24 × 19.2 m |
| 楼层 | 四翼各两层，每层 3.8 m；共 8 个分栋楼层记录 |
| 源体量屋顶标高 | 7.6 m；展示新增的女儿墙、设备等高于这一标高 |
| 任务书 | 24 间教学班空间，每间 68 ㎡；6 间专用教学空间，每间 90 ㎡；教师支持 48 ㎡；卫生与教学储藏 40 ㎡ |
| 空间记录 | 72 个，包含任务空间、交通、楼梯及备用空间；不等于 72 间教室 |
| 立面深化后的外窗 | 146 个真实墙体洞口中的外窗 |
| 楼层间楼梯 | 8 处连接，包含 16 个梯段、8 个中间平台、8 个楼板洞口 |

四翼在源项目中仍是独立楼栋。它们的外形相接不意味着已经建立跨翼室内通道、连续室内环廊或统一疏散设计。

## 2. 哪些几何保持，哪些是新增设计

[立面源数据导出脚本](../scripts/export-blender-project.mjs)保留原场地、楼栋、楼层、任务书、空间、墙、门、约束及类型任务书。它单独生成一个外窗深化版本，按房间与外墙的邻接关系排窗，并排除被相邻翼楼遮挡的墙段。原项目文件保持独立。

外窗研究采用窗宽 2.2–2.6 m、窗高 2.45 m、窗台高 0.65 m。这些数值是本次原创设计假设，不是采光、通风或法规合格的证明。导出的立面审查记录保存窗与空间的对应关系、翼部接触面检查和无直接外窗房间清单。

| 范围 | 几何与编辑内容 | 来源 |
| --- | --- | --- |
| 建筑主体 | 有厚度的内外墙、真实墙洞、楼板与屋顶板 | 项目几何；外窗来自单独的立面深化版本 |
| 竖向交通 | 真实踏步、梯段、平台、楼板洞 | 现有楼梯派生几何 |
| 门窗构造 | 独立门窗框、竖梃、玻璃、窗台、门扇及把手 | 新增展示设计 |
| 立面细部 | 木色遮阳板、侧向格栅、石材线脚、入口雨棚与支柱 | 新增展示设计 |
| 楼梯防护 | 梯段扶手、栏杆与洞口护栏 | 新增展示设计，尚未专业审查 |
| 屋面 | 女儿墙、压顶、设备及遮挡格栅、光伏组件外观 | 新增展示设计；不包含发电量或设备性能结论 |
| 室内 | 地面饰面、教学桌椅、书架、阅读座位、灯具及布光 | 新增展示设计 |
| 场地 | 地面、铺装、树池、树木、草本、坐凳及入口标识 | 新增展示设计，非实测景观或竖向设计 |

暖色矿物墙面、浅色石材、深铜色金属框、木色细部与低饱和绿植构成主要材料关系。玻璃、实体遮阳和室内共同参与光线计算；窗户不是贴在封闭体块表面的图案。

## 3. 仍需解决的建筑设计问题

### 六间教学班空间没有直接外窗

识别翼楼接触面后，立面审查发现以下六间教学班空间没有直接外窗：

| 楼栋 | 一层 | 二层 |
| --- | --- | --- |
| 北翼 B02 | `B02-L01-P-education-training-class-1` | `B02-L02-P-education-training-class-2` |
| 西翼 B03 | `B03-L01-P-education-training-class-3` | `B03-L02-P-education-training-class-4` |
| 东翼 B04 | `B04-L01-P-education-training-class-5` | `B04-L02-P-education-training-class-6` |

渲染中的室内亮度包含人工照明，不能据此认定这些房间具备合格的天然采光或通风。后续应重新审查房间位置、翼部接触关系和开窗条件，并结合明确的场地与适用要求进行专业判断。几何检查通过也不等于教室使用条件已经解决。

### 1,283.04 ㎡备用面积仍是备用面积

原项目约 **1,283.04 ㎡** 的空间尚无任务书用途，`programId` 保持为 `null`。Blender 场景为这些空间布置了共享阅读与学习家具，形成可讨论的使用意向；这是**新增展示用途假设**，没有回写为原任务书已满足的功能面积，也不能据此宣称建筑空间利用率已经得到验证。

### 专业协调与验收尚未完成

跨翼交通、整体疏散、房间比例、天然采光、通风、无障碍、结构、机电、围护构造和施工细节仍需深化。栏杆、雨棚支承、屋面设备及光伏外观也未完成对应专业计算。本作品的 `engineeringApproved` 保持为 `false`。

## 4. 可编辑场景与四个视角

[Blender 场景脚本](../scripts/blender/build_architectural_scene.py)使用实际源网格建模，保留完整建筑。场景按楼栋、楼层以及主体、立面、室内、楼梯栏杆、屋顶、场地、灯光和相机组织集合。重复构件可共享网格数据，仍可分别选择、移动，或在 Blender 中转为独立数据后编辑。

建筑构件保留 `source_id`、`building_id`、`level_id` 等关联信息；新增构件使用 `presentation_assumption` 标记。备用空间家具另记录 `new_use_assumption`。场景使用米制单位、Z 轴向上，并通过 `source_coordinate_offset_m` 保存居中时的坐标平移。

材质、家具与植被由脚本生成，不需要另行下载贴图。场景内嵌模型范围说明及建模脚本，便于理解来源与后续修改。玻璃对相机与反射光线保留透射和折射，对阴影光线采用透明近似以降低焦散采样噪点；这一展示设置不能用于定量照度或采光计算。

| 相机 | 图像应表达的内容 |
| --- | --- |
| `exterior` | 四翼体量、入口、立面细部与屋面关系 |
| `courtyard` | 人视尺度的庭院、窗框玻璃、遮阳、树池与坐凳 |
| `cutaway` | 西翼 B03 的楼层、房间、楼梯与洞口；通过临时可见性设置隐藏其他翼部、屋顶和部分外墙，完整模型并未删除 |
| `interior` | 学习空间的家具、材料、门窗和室内光线；不构成照度或天然采光验证 |

这些作品图使用真实 Blender 场景经 **Cycles** 渲染。Blender 版本、对象与网格数量、实际采样设置、图像尺寸、文件哈希和渲染耗时，均以成品对应的 `blender-render-manifest.json` 为准。本说明不预设这些执行结果。

## 5. 从源项目复现

在仓库根目录执行源数据导出：

```sh
node scripts/export-blender-project.mjs
```

脚本将立面深化项目、网格、楼梯、分析、立面审查及源清单写入 `artifacts/blender-source/`，同时导出用于交换检查的 OBJ 与 IFC。存在 IFC 文件不代表完成施工 BIM 交付或专业软件验收。

安装 Blender 后，可运行以下示例命令生成模型和四个视角。命令中的宽度、采样数和线程数是可调整的复现参数，并非对已发布图像执行参数的声明：

```sh
blender -b -t 4 --python-exit-code 1 \
  --python scripts/blender/build_architectural_scene.py -- \
  --input artifacts/blender-source/courtyard-learning-centre.presentation.tensorarchitect-building.json \
  --output artifacts/blender-render \
  --views exterior,courtyard,cutaway,interior \
  --width 1600 --samples 96 --threads 4
```

需保留同目录的 [scene_assets.py](../scripts/blender/scene_assets.py)。该脚本是本次固定庭院方案的深化器，场地景观与相机针对本方案布置，不是任意建筑输入均可直接套用的通用渲染器。只生成可编辑模型时追加 `--build-only`；对既有输出目录中的模型重新渲染时可使用 `--reuse`。重新渲染已有模型不会自动重建新的源几何。

渲染后可运行 `blender -b --python-exit-code 1 --python scripts/blender/prepare_scene_delivery.py -- artifacts/blender-render`，使文件打开时直接进入完整外观相机视图。这个步骤只修改初始视口与选择状态，更新模型文件哈希，不改几何或渲染像素。

| 默认输出文件 | 内容 |
| --- | --- |
| `artifacts/blender-render/TensorArchitect_Courtyard_Learning_Centre.blend` | 完整可编辑场景、材质、灯光、相机及内嵌说明 |
| `artifacts/blender-render/courtyard-exterior.png` | 外观渲染 |
| `artifacts/blender-render/courtyard-courtyard.png` | 庭院渲染 |
| `artifacts/blender-render/courtyard-cutaway.png` | 剖切渲染 |
| `artifacts/blender-render/courtyard-interior.png` | 室内渲染 |
| `artifacts/blender-render/blender-render-manifest.json` | 对应本次运行的实际文件、参数、数量、哈希与耗时 |

作品页使用同目录的 `blender-courtyard-exterior.jpg`、`blender-courtyard-courtyard.jpg`、`blender-courtyard-cutaway.jpg` 和 `blender-courtyard-interior.jpg` 作为网页展示图。网页图片与原始 PNG 的格式不同，不能混用文件哈希。

## 6. 源文件入口

- [原始学习中心项目 · GitHub](https://github.com/cxs503/TensorArchitect/blob/main/examples/courtyard-learning-centre.tensorarchitect-building.json)
- [立面源数据导出脚本 · GitHub](https://github.com/cxs503/TensorArchitect/blob/main/scripts/export-blender-project.mjs)
- [Blender 场景与资产脚本 · GitHub](https://github.com/cxs503/TensorArchitect/tree/main/scripts/blender)

[下载可编辑 Blender 模型](https://github.com/cxs503/TensorArchitect/raw/refs/heads/main/examples/blender/courtyard-learning-centre.blend)。模型使用米制单位，包含完整几何、材质、四个相机和内嵌说明，无外部贴图依赖。

实际 [渲染清单](blender-render-manifest.json) 与 [成品几何核验](blender-model-validation.json) 随同版本保留。可编辑二进制模型单独下载，源代码 ZIP 不重复包含 `.blend`；源代码 ZIP 仍包含重新生成模型的项目数据及脚本。
