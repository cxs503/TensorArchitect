# 从原始 DXF 复算待审的楼层轮廓

公开合成原图以毫米绘制。旋转块中，外轮廓为 6 m × 3 m，洞口为 1.5 m × 2 m。独立几何预期为净面积 15 m²、含洞边周长 25 m。房间名称来自块内居中对齐的 TEXT，面积来自附着于本次 INSERT 的 ATTRIB 原文 `Area=150000 cm²`。轮廓和标注均有完整实例路径。同一原图还有一条未选直线和一个未解析圆，审阅包分别记录这两项。

在包含此功能的项目接收页下载项目工具包并完整解压，进入含有 `README.txt` 和 `requirements-cad.txt` 的目录。用 Python 3.12 运行 `python -m pip install -r requirements-cad.txt` 安装锁定版本的 ezdxf。安装依赖后，原件处理可以在本机离线完成。源码用户也可在仓库根目录运行 `node scripts/package-project-tools.mjs`，生成同一个 `dist/downloads/TensorArchitect-project-tools.zip`。

在解压目录或仓库根目录运行下面的命令。输出文件 `floor-review.json` 可用于项目接收；应与所附 `packet.json` 的 JSON 内容相同。成功生成待审包时返回码为 2。调用程序需要核对 JSON 格式及内容；参数错误也可能返回 2。

```sh
fixture=docs/work-packages/WP-007/footprint-review-20261210
python scripts/project-acceptance/dxf-footprint-review.py "$fixture/synthetic-floor.dxf" \
  --selection "$fixture/selection.json" --selection-sha256 dc75b58b6a097959357cc1146e6eb3d2d3c76cad9b38085331827481ee024682 \
  --projection "$fixture/projection.json" --projection-sha256 9b7e5540d86363b84ff23831020f0658223176094c3a6516edde116d0f149abb \
  --review "$fixture/review.json" --review-sha256 39b07f3acf2194f0be6d8f7a1eae0edc1d096fc0961c9efc04522c792605dcf9 > floor-review.json
```

`review.json` 绑定原始图纸和轮廓选择的 SHA-256，记录候选 ID、登记资料 ID、明确楼层及其源坐标标高与依据、房间名称与面积的两个标注实例路径。面积数字可携带 m²、cm²、mm²、ft² 或等价的受支持写法。无单位数字仅在侧车给出面积单位和明确出处时可换算。图纸的长度单位独立于面积标注的单位。没有可核对的标注时将对应路径置为 null，原件与轮廓仍可进入待审记录；已有原件和侧车的摘要不符时拒绝生成本包。

`boundary` 保留来源边、轮廓、扣洞面积、米制比例、平面基底及未选/未解析的图元。`annotations` 保存真实文字、世界锚点与投影锚点。`issues` 指出尚待核对的原因。候选通过有限输入检查才带有 `taskInput`，可在现有 `architecture.schedules` 入口预览。任务的 `sourceFootprint.reviewStatus` 始终为 `pending`。真实项目内还须核对登记资料、楼层及语义、可见轮廓与所有孔洞、标注依据，并使用现有项目复核流程。投影坐标和源楼层标高都采用原图局部米制世界坐标。未知标注、引线标注、MTEXT、未匹配的面积、过长的轮廓等保留待审。本验证不签发楼层模型或工程面积。

本次本机验证基于 `632326b2ed724d40a017e0e459b859e05a896503`，对应 WP-007、WP-016、REQ-003/004/006/027 与 SCN-003/006。Python 3.12.14、ezdxf 1.4.5 实跑 DXF 回归 34/34。Node v24.22.3 实际调用建筑明细工具取得 15 m²、25 m 和下游面积 null；现有建筑专业测试 36/36。规划与生成映射检查均通过。用例涵盖实例变换、面积单位、实体与父级可见性、锚点落在孔内或离开平面、非水平/暂定平面、显式标高冲突、原件与侧车错配、超过目标环顶点数和已留存原件重放。专业接收与实际项目审核需另有回执。
