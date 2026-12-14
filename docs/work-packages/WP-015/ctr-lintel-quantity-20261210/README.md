# CTR 南墙过梁两版混凝土计量

Cannery Trail Residences 的原结构程序将南墙过梁高度从 1.00 m 调整为 0.89 m。平台此前对这一对象完成两版重算、出图和技术校核，各版结构资料分别登记在 r36 和 r45。本次从收到的 r73 项目包逐项核对原始程序、分析模型、剖面 DXF 和当时复核引用的文件编号。两版各有 34 段连续梁单元，合计支承中心距 7.62 m，梁宽 0.25 m。[项目原始资料和许可](https://github.com/OpeningDesign/CTR/tree/8bd6f2a27715c863ff729457a2dc433de75b5005)

| 来源修订 | BIM 修订 | 截面高度 m | 支承中心间梁段毛体积 m³ | 原模型梁上墙体自重的等效体积 m³ |
| --- | --- | ---: | ---: | ---: |
| r36 | 2 | 1.00 | 1.90500 | 1.578864 |
| r45 | 3 | 0.89 | 1.69545 | 1.788414 |

梁段减少 0.20955 m³，梁上墙体的自重折算体积增加相同数量。原模型对这两项合计采用同宽、总高 6 ft 的自重范围。建筑构造、混凝土等级、支模、钢筋和支座边界的施工计量需要各自的依据。施工单价、实际工程款及变更价差均留空。

2020 年 6 月 17 日的原始 ODS 按“Lintels on basement walls”一类计取结构设计服务 3.75 小时，时费 75 美元，估算 281.25 美元。该行涵盖多根过梁。承包商 2018 年 12 月的初步报价与预算摘要公开存储为加密对象。本次无法据此取得施工单价。

两版施工工作档案保留同一项目编号、梁对象和 IFC GlobalId，各自绑定模型修订和版本键。项目坐标采用供局部计量的轴线和截面基准。施工页可分别重算、下载和恢复。每版生成 4 张默认协调图；默认 Y 剖面位于模型外，登记为待处理事项。另附一张穿过实际梁段的纵剖面。

## 复核

在源码根目录使用安装了本项目 Python 接收依赖的解释器运行。浏览器步骤使用 Playwright 和 Chromium。两个输入的工程数字模型、原截面 DXF 及 ODS 均来自前一版原生项目资料包。

```sh
CASE=docs/work-packages/WP-015/ctr-lintel-quantity-20261210
python "$CASE/read.py" /path/to/CTR-project.zip > source.json
node "$CASE/model.mjs" source.json model-output
node "$CASE/browser.mjs" dist model-output browser-output
python "$CASE/check.py" model-output browser-output
```

Python 通过 IfcOpenShell 独立读取实体体积，通过 ezdxf 读取剖面图毫米尺寸，并核验四份浏览器交付包的逐文件摘要、费用空值及缺图事项。结构和造价责任专业对本次成果的签发以及合同接收仍待取得。原件与衍生资料按原项目的 CC BY-SA 4.0 署名 OpeningDesign / CTR 全体项目团队。
