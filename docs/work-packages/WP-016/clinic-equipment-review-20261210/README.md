# 诊所空调设备编号和复核原件

对应 WP-003、WP-007 和 WP-016。适用范围为 SCN-003、SCN-006、SCN-008、SCN-011 中的资料核对、项目复核记录和技术接收。原件来自 buildingSMART 的脱敏已建诊所和顾问模拟模型。[公开来源及 CC BY 4.0 许可](https://github.com/buildingSMART-community/Community-Sample-Test-Files/tree/e464f801719a0aa108cfcd8fd279f20cd91069ce/IFC%202.3.0.1%20%28IFC%202x3%29/Medical-Dental%20Clinic)

设计阶段 Component 第 16 行、移交阶段第 7 行均将 AHU-1 指向同一电气 IFC 出现对象 #1248。该对象标为 AHU-2。电气 #1247 与暖通 #850 均标为 AHU-1，具有不同的 GUID 和 IFC 类别。两个电气对象共用另一条 IfcFanType；两份 COBie 表内的 AHU 类型标识实际指向 #1247 这个出现对象。测试报告第 1 页按 AHU-1 记录现场数据。现场实物对应关系仍需项目方复核。

项目工具包的 cobie-component-readback.py 可用重复的 `--occurrence-mark NAME` 参数对指定工作簿设备名读取 IFC 的 Identity Data.Mark。保留原 GUID 结果、全部直接附着的文本标记、同名候选及项目文件身份。登记表中的 RAF-1 名称为 Fan- RAF-1，其 GUID 缺失。另按测试报告上所印 RAF-1 核查，电气模型中有标记相同、位于另一空间的构件。

reference.py 独立读取项目原件和 OOXML 工作表，按 IFC 反向关联读取标记、类型与空间，以 OpenCASCADE 检查原始模型几何。drawing.py 按 IFC 三角面投影输出 PDF 与米制 DXF，readback.py 用另一条读取路径核对按纸张比例计算的四组边界以及项目附件。browser.mjs 在两个独立浏览器资料库间检查来源版本、复核记录和真实原件下载。源码测试使用合成输入，项目实测使用原始文件。三项技术意见保留为待补资料。

首先从该版本的项目资料接收页取得工具包。将两个工作簿及五份 IFC 依次传给 cobie-component-readback.py，选取 AHU-1、AHU-2、Fan- RAF-1、Fan- RAF-2，保存输出为 marked.json。从该诊所的十四份资料版本开始操作。以下命令的第一个路径是实际输入项目 ZIP，第二个目录保存核对结果。命令从本目录运行。

```sh
python reference.py /path/to/project.zip /path/to/marked.json /path/to/work
python drawing.py /path/to/work /path/to/work
node browser.mjs /path/to/built/dist /path/to/project.zip /path/to/work/equipment-review.json /path/to/received
python readback.py /path/to/project.zip /path/to/work /path/to/received
```

浏览器检查需指定 PLAYWRIGHT_MODULE 和 CHROMIUM_PATH。生成图纸使用 IfcOpenShell、NumPy、Shapely、ezdxf、Matplotlib 及 Noto CJK 字体。读回 PDF 使用 PyMuPDF。接收人可在审阅报告中按档案版本、任务及具体文件重查记录。工程变更指令、责任专业签认及项目接收人的确认仍由项目方提供。
