# Medical-Dental Clinic 建筑 IFC 的接收与移交清单复核

本记录对应 WP-006、WP-007，覆盖 REQ-003、REQ-004、REQ-028、REQ-029 及 SCN-006 的建筑 IFC 接收环节。主规划的 SCN-006 仍为 planned。

样本来自一座已建成的两层诊所。提供方脱敏了建筑模型，并为模拟大型顾问团队添加了其他专业模型。本次仅导入建筑 IFC。模型记录四个 IfcBuildingStorey 和 269 个 IfcSpace。保留源文件字节和源 GUID。

- 建筑 IFC 的 SHA-256 为 `2ac970ce065ecac4e0c9e5f453a257169e90d0067f419b7e33533a64ef837880`。原始 3,298 个 IfcProduct 在平台均有对应记录。3,258 个带几何，40 个原本没有表示。
- 基线导入因 542,133 个原始顶点超过显示网格限额而失败。修复后，在每个变换及材质分组内仅合并位置完全相同的顶点。保留 126,975 个顶点位置和全部 230,369 个三角形。浏览器下载物中 691,107 个有序三角形顶点和 5,035 个颜色分组均与 web-ifc 原输出逐项一致。
- 逐对象使用 IfcOpenShell 0.9.0.post1（OpenCASCADE）对照世界坐标包围盒。3,258 个对象的六个边界坐标偏差全部在 1 毫米内，最大约 0.607 毫米。此项指标衡量外包围盒。
- Chromium 上传、自动保存、下载项目、刷新重开同一本地文档，并按原 GUID 检索成功。项目 JSON 小于原有的 32 MiB 上限。打开下载物后，在 BIM 的外部 IFC 视图查看 Clinic_Architectural。宿主自带示例办公楼，不计入上述数量。
- 原发布的两份 COBie 表中，4 个楼层、267 个空间与 526 条构件记录在设计和移交两阶段都唯一匹配建筑 IFC。526 条构件的序列号、安装日期、保修起始日期发生变化。两表另外各有 3,365 个有效构件标识未在单独建筑 IFC 中出现。
- 两阶段空间表的第 155 行（1F02）及 270 行（Site）缺少有效 ExtIdentifier。另外有两个 IFC 空间没有对应的有效清单标识。BCF 2.1 保留这两个空间和开放议题；两边的具体对应关系待确认。提供方把相关工作簿作为软件测试资料，本记录仅用于跨格式读回。使用方的委托设计变更、校审签发及接收回执仍待验证。

复核包内运行 `python verify.py .`。依赖为 IfcOpenShell、NumPy、openpyxl。它从建筑 IFC、浏览器项目 JSON 和两份工作簿重算对象及清单匹配，并独立解读 BCF ZIP/XML。逐三角形复核使用 `node verify-corners.mjs /绝对路径/TensorArchitect .`，仓库需已安装锁定的 web-ifc。两项检查分别衡量独立引擎几何一致性和显示网格保真性。

BSI (2020) "Medical-Dental Test Files," buildingSMART International. 来源版本为 `e464f801719a0aa108cfcd8fd279f20cd91069ce`。原 IFC 和工作簿仅改文件名，网格、项目文件、校核议题及统计为本次派生。[原始样本和许可说明](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
