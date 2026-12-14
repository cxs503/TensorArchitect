# CTR 坡道墙四版剖面的原生 DWG 接收

来源为 OpeningDesign 的 Cannery Trail Residences 项目。沿用项目资料库中的四组历史输入与 W4/W5 局部取样模型，A、B、C、D 的资料修订为 3、8、11、15，模型修订为 2、3、4、5。每个截面取高 1 m 的墙样。输入来源、发布日期、许可及原件索引随各版 stage.json 提供。上游内容使用 CC BY-SA 4.0，本次派生图纸保留同许可。[原项目变更 #79](https://github.com/OpeningDesign/CTR/issues/79) · [项目源码快照](https://github.com/OpeningDesign/CTR/tree/8bd6f2a27715c863ff729457a2dc433de75b5005) · [许可](https://creativecommons.org/licenses/by-sa/4.0/)

## 工程接收实测

从四个已保存的项目模型重新生成剖面，逐字节比对历史 DXF，再用原生 DWG 页面的文件选择和批量下载入口生成四张 AC1032/R2018。每张都校验实际范围、保存的视口及 15 项交换属性。原生 LibreDWG 0.15 读取四张实际 DWG，ezdxf 重新量取 W4 和 W5 截面边线。A 至 D 分别有 78、79、79、79 个原有图元。单位毫米，各图保留 6 条文字。每个图元均保留 TA_BIM 数据。

| 版 | 模型 | W4 厚度 mm | W5 厚度 mm |
| --- | --- | ---: | ---: |
| A | r2 | 254.0 | 203.2 |
| B | r3 | 304.8 | 203.2 |
| C | r4 | 304.8 | 203.2 |
| D | r5 | 304.8 | 203.2 |

接收端在单独的 TA_REVIEW 图层增加 W4 量线和一条文字，另存原生 R2018 后再解码，检查全部原始几何和构件关联、追加的两项标记、单位、图形范围和视口。原件和回存件的 ezdxf 审计均为 0 错误、0 修复。独立编译的原生 LibreDWG 和浏览器引擎同源。原生写入器每版报告两次未找到 0x1F 句柄，完整日志随件保留。

在回存件的打印副本中将文字指定为 LibreCAD 自带的 Noto Sans SC 字体及 0.18 mm 线宽，再次对比数据确认位置、内容与对象信息相同。LibreCAD 2.2.1.6 按 1∶10 打印 A3 PDF；各页以矢量长度核对两种墙厚，四页合并后与各自原页渲染逐像素相同。该验证覆盖数字打印。

FreeCAD 1.0.0 的 Draft 原生 DWG 入口通过已配置的 LibreDWG 程序打开四张原图，FCStd 保存和重开后保留原有边线、6 条文字以及新增量线。在本次自带的常规导出设置下，选中所有含 Shape 或 Text 的对象返存 DWG，每版均丢失全部文字、TA_BIM 关联和毫米单位声明。FreeCAD 再打开时把每单位解释为 25.4 mm。对应回存件按实测结果单独收录。保留单位、文字及构件关联的回存件在每版的 width-review.dwg。

项目档案在同一 CTR 的 r117 基础上追加七份资料。一条 CAD 回读记录同时关联三份既有工程原件与七份新增文件，独立浏览器恢复 r124 后逐件重下核对哈希。保留原 114 份资料、64 条复核，合计 121 份资料、65 条复核。技术核对登记为“需要补充资料”。SCN-006 仍待验收，包括实际项目 SKP、同版自动分包与约定接收方的专业接收证明。

## 复验

需要 Chromium、Playwright、FreeCAD、LibreCAD 及其 noto-sans-sc.lff、独立的 LibreDWG 0.15 命令行、Python ezdxf 与 PyMuPDF。目录参数 STAGES 为证据包内含 a、b、c、d 四个目录的输入目录。以仓库根目录为起点，将以下示例变量替换为本机路径。程序保留原档案与原图，在新目录中写入结果。

```sh
case_dir=docs/work-packages/WP-006/ctr-bim-dwg-reception-20261210
node "$case_dir/batch.mjs" dist "$STAGES" "$BATCH"
python "$case_dir/receive.py" dist "$STAGES" "$BATCH" "$NATIVE" "$TOOLS" "$LIBRECAD" "$FONT"
CTR_RECEIVING_ROOT="$NATIVE" CTR_DWG_READER="$TOOLS/dwg2dxf" PATH="$TOOLS:$PATH" freecad "$case_dir/freecad.FCMacro"
python "$case_dir/prepare_review.py" "$BATCH" "$NATIVE" "$ATTACHMENTS" "$TOOLS/dwg2dxf"
node "$case_dir/archive.mjs" dist "$R117_ZIP" "$ATTACHMENTS/attachments.json" "$ARCHIVE"
node --test --test-isolation=none tests/native-dwg*.test.mjs
```

PLAYWRIGHT_MODULE 和 CHROMIUM_PATH 可指定浏览器依赖。技术归档包括每版的原模型、DXF、DWG、可编辑工程副本、打印图、浏览器与独立接收报告。技术核查记录中的时间、文件哈希和外部程序版本对应各自的实际运行。
