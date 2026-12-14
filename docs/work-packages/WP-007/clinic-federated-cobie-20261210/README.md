# 诊所五专业 IFC、两阶段构件清单与电气问题单

WP-006、WP-007、WP-016，REQ-003、REQ-004、REQ-028、REQ-029，SCN-003、SCN-006 的局部验证。基于现有 [#54](https://github.com/cxs503/TensorArchitect/issues/54) 范围和本地集成 0c96ace。

在项目接收页保存五个 IFC 和设计、移交两份 XLSX，下载完整资料 ZIP 与项目工具包。工具包内安装 requirements-cobie.txt 后，运行以下命令。两个阶段分别按表中真实行号留档，跨阶段按原始 GUID 配对。文件同名时传资料 ID。

```bash
python scripts/project-acceptance/cobie-component-readback.py project-intake.zip \
  --design 2013-10-09-Clinic-Design-v14-WORKING-01.xlsx \
  --handover 2013-10-09-Clinic-Handover-v14.xlsx \
  --ifc Clinic_Architectural.ifc --ifc Clinic_Electrical.ifc \
  --ifc Clinic_HVAC.ifc --ifc Clinic_Plumbing.ifc --ifc Clinic_Structural.ifc \
  --output component-review.json
```

工具对照 Component 工作表与所选 IFC 中的 IfcProduct，核对项目、资料编号、版本、来源字节及摘要。工作表标识重复、跨模型标识重复、标识无效、无对应 IfcProduct 和类别冲突分别保留。唯一且类别一致的对象可按 GUID 对比两个阶段的字段。结果可作为资料添加回原项目。模型坐标碰撞、安装状态和签收仍需分别核实。

两表各 5,071 条记录，各有 2,828 条标识和类别唯一匹配，分属建筑 526 条、电气 2,025 条、给排水 277 条。另有 1,180 条缺有效标识、1,038 条有效标识在五个 IfcProduct 清单中无匹配、25 条类别冲突。两表所选范围内全部 2,828 条的安装日期和保修起始日期有改动，1,471 条的序列号有改动。web-ifc 独立检查两阶段共 10,142 行的模型对象候选。另用工作表原始 XML 比对了实际行号、标识、类别和变化字段。

浏览器原先在导入单个电气 IFC 时触发每模型 400,000 三角形上限。BIM 工作台可在「外部模型」输入明确的 GUID 选择范围。载入此例的 25 个设备保留全部 2,389 个 IfcProduct 的记录，2,359 个有表示的对象几何未选入，5 个对象原本没有表示。空白按原流程载入整模。相同原件再次指定更多 GUID 可补充几何，已有定位、可见性和问题引用保留。引用模型交付索引记录所选 GUID 和未选入几何的数量。该操作的范围止于所选几何。

25 个设备的清单类别均为 IfcFlowTerminal，所选电气 IFC 中均为 IfcBuildingElementProxy。客户复核时可用交付的 BCF 定位；议题保持开放。原件档案在全新浏览器恢复后，接收方将同一电气模型关联到本机的恢复项目，逐一检索 25 个 GUID、导入议题、保存刷新并重导。IfcOpenShell/OpenCASCADE 独立计算 25 个实际对象的世界坐标包围盒，与读回几何按每轴 1 mm 容差比较。BIM 宿主模板的合成对象不计入本记录。资料档案和模型文档身份分别留存，恢复可得到新的本机平台项目 ID。

复现时使用交付包内原文件名。独立几何、表格与 BCF 检查执行 `python verify.py 资料目录`。复跑 web-ifc 核对时，将五个原始 IFC 从项目包按 source-files.json 中的原始文件名放入资料目录，运行 `node independent.mjs 仓库绝对路径 资料目录`。浏览器脚本使用同一目录，按 intake、electrical、receive 三阶段执行。PLAYWRIGHT_MODULE 指定 Playwright 的入口，CHROMIUM_PATH 可指定 Chromium。实际生成的本机文档 ID 和归档创建时间会变化。

BSI (2020) "Medical-Dental Test Files," buildingSMART International. 已建诊所的建筑资料经过脱敏，提供方说明其他专业模型用于模拟大型顾问团队。五个 IFC 及两份工作簿保留原始字节，联合核对结果、项目包、BCF 及检查表为本次派生。本次未获得委托项目设计变更或专业接收签认。[原始资料及说明](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
