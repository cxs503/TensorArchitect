# 楼梯图册原图交接与两版复核

照片工作台的“下载含原图的图册 ZIP”会收集当前项目及最近 20 个图册快照引用的本机照片，按 SHA-256 各存一份。接收方用“恢复项目 / 图册”选取原包，核对项目、版本和缺项数量，再确认存入本机。照片缺少原件时，清单为每次引用区分“仅有登记”和“已登记摘要但无原件”。单独的参数 JSON、旧版图册 JSON 仍可导入。资料包可包含私有照片。

## 项目记录与测试样本

历史用户楼梯记录保留 8 项照片观察。2 张尺照的部位关系待核实；历史浏览器记录记载当时有 2 张用户提供的照片完成上传、摘要计算和刷新后读取。本次可访问资料没有提供上述现场原件或经确认的全局尺度。原始记录见 [楼梯案例](../../../PHOTO_RECONSTRUCTION.md) 和 [2026 年 12 月 8 日浏览器记录](../../../photo-reconstruction-browser-qa.json)。

以下样本使用程序生成的彩色阶梯测试图。两个浏览器会话使用独立资料库。发送方为每版分别上传名叫 same.png 的文件，两者内容不同。另一个已从草稿移除且从未保存到版本的图片仍在发送方本机。接收方首次导入旧 JSON 后可见当前登记及两版历史，原图数为 0。选择 ZIP 后取消，原图数仍为 0。修改一张原图的字节并重建 ZIP 后，接收预览拒绝该包。有效 ZIP 经确认并刷新后，从原图存储中读到了两份不同的文件，另一个草稿图片没有随包传出。恢复 R01、R02 后各版均读到对应图片，再导出的 ZIP 与发送方文件逐字节一致。

| 项目 | R01 | R02 |
| --- | ---: | ---: |
| 梯段几何宽度 | 1,500 mm | 1,600 mm |
| 中平台相对标高 | 2,100 mm | 2,240 mm |
| 上下楼面高差 | 4,200 mm | 4,480 mm |
| A3 图纸 | 6 张 | 6 张 |
| 有现场记录的尺寸 | 0 / 18 | 0 / 18 |

Python 独立解包、计算每张原图摘要并解码图像，核对了当前及两版共 3 次照片引用。通过 ezdxf 读取平面尺寸线的两个梯段宽度，在立面和剖面上分别量取尺寸线的总高与两段高差。PyMuPDF 逐页核对图号、版次、纸幅与初稿标记。技术复核覆盖双跑折返楼梯、项目恢复与 CAD 回读；真实复测、专业审签及接收仍需项目方资料。

## 复现

Node 24、Playwright 与 Chromium 运行收发流程。如果 Playwright 安装在其他目录，可用 PLAYWRIGHT_MODULE 指向其 index.mjs。CHROMIUM_PATH 可指定已安装的浏览器。Python 环境需要 ezdxf、PyMuPDF 和 Pillow。在代码库根目录运行以下命令。

```sh
node docs/work-packages/WP-016/photo-case-evidence-20261210/browser.mjs /tmp/stair-handoff
python docs/work-packages/WP-016/photo-case-evidence-20261210/readback.py /tmp/stair-handoff
node --test --test-isolation=none tests/photo-drawing-workspace.test.mjs tests/photo-reconstruction-ui.test.mjs
```

每次复现均生成新的本地项目和快照 ID。初次运行数据见 [浏览器记录](browser.json) 和 [独立读回记录](readback.json)。
