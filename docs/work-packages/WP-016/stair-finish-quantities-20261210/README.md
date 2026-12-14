# 楼梯水平石材面层的同版工程量

照片工作台根据模型中每个踏面及中间平台的实际水平轮廓计算面积。A-001 图纸在 A3 和 DXF 中列出两跑与中间平台的面积、小计范围和尺寸依据。选择“面层工程量 JSON”可下载逐构件模型 ID、平方米数、相应参数及其来源、案例、出图版次、快照 ID 和来源 SHA-256。离线图册生成器也会把数量写入 drawing-set.json 和图纸里。数量范围限于模型已建的水平石材，两端楼层平台、踢面、收边、损耗和价格另计。

## 复核数据

源自历史楼梯观察登记的项目有 8 条照片观察、0 张可读取现场原图、18 个暂定参数。用其现有模型计算得到第一跑 5.85 m²、第二跑 5.85 m²、中间平台 4.80 m²。16.50 m² 只描述这个暂定模型。原项目仍需核对实测梯段宽度、踏深、各跑级数、平台尺寸以及施工范围。

| 合成校验版次 | 第一跑 / 第二跑踏面数 | 第一跑 / 第二跑面积 | 中间平台面积 | 水平面积合计 |
| --- | --- | --- | ---: | ---: |
| R01 | 13 / 13 | 5.85 / 5.85 m² | 4.80 m² | 16.50 m² |
| R02 | 13 / 13 | 6.24 / 6.24 m² | 5.10 m² | 17.58 m² |
| R03 | 14 / 15 | 6.72 / 7.20 m² | 5.10 m² | 19.02 m² |

R02 的梯段宽由 1,500 调整为 1,600 mm，层高由 4,200 调整为 4,480 mm。R03 在相同宽度上把两跑踢面数调整为 15 和 16；各跑最后一级分别接平台或楼层。逐构件核对覆盖 4 套 OBJ、4 套 DXF 和 24 张 A3；检查各石材对象顶面的两片实际三角形，另以矩形尺寸独立手算。源 SHA-256 对标准键序排列的完整项目与出图设置复算。两个同几何的 R01 来自不同项目，源摘要不同。重新打开后恢复合成 R01，工程量文件逐字节一致。未应用改动和过期标签都无法导出新的工程量。

## 复现

在代码库根目录，向脚本传入上一轮交接包中的历史观察索引 JSON 和合成验证的 sender.zip。Node 24 与 Playwright/Chromium 运行浏览器测试，Python 需要 ezdxf 和 PyMuPDF。浏览器使用本机服务器、独立资料库和显式关闭的在线识别接口。每次新保存的版本都有独立快照 ID。

```sh
node docs/work-packages/WP-016/stair-finish-quantities-20261210/browser.mjs 历史楼梯-观察索引.photo-stair.json sender.zip /tmp/stair-quantities
python docs/work-packages/WP-016/stair-finish-quantities-20261210/readback.py /tmp/stair-quantities
node --test --test-isolation=none tests/photo-drawing-workspace.test.mjs tests/photo-drawing-set.test.mjs
```

[浏览器收发与拒绝记录](browser.json) · [独立几何与出图读回](independent.json)
