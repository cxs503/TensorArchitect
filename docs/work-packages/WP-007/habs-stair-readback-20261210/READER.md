# 从已登记的测绘扫描图核对尺寸

在项目资料区登记原始 TIFF、PNG 或 JPEG，再导出档案 JSON 和同一份图像。解压项目工具包，安装 requirements-scan.txt，然后运行以下命令。结果可重新登记为同一项目的派生文件。

```sh
python scripts/project-acceptance/survey-scan-readback.py sheet.tif dossier.json selection.json > readback.json
```

选点使用原始像素坐标，原点在左上。viewPixels 指定同一正投影视图的左、上、右、下边界。xReference 和 yReference 分别取图中两个互相垂直的已知尺寸，记录两端和标注的毫米值。independentCheck 另选一段有独立标注的尺寸。toleranceMM 应在读数前确定。各条 spans 在同一视图中量取。照片透视、折页变形、不同视图的拼接、不同标高上的长度和隐蔽构造需另行核对。

```json
{
  "projectId": "PROJECT-ID", "sourceRevision": 1, "documentId": "ORIGINAL-ID", "sha256": "ORIGINAL-SHA256",
  "viewType": "orthographic-survey-drawing", "viewName": "首层平面", "viewPixels": [0,0,800,600],
  "xReference": {"name":"水平标注","start":[50,50],"end":[550,50],"lengthMM":5000},
  "yReference": {"name":"垂直标注","start":[50,50],"end":[50,350],"lengthMM":3000},
  "independentCheck": {"name":"独立开间","start":[150,200],"end":[350,200],"lengthMM":2000},
  "toleranceMM": 5, "spans":[{"name":"踏步水平投影","start":[200,250],"end":[200,278]}]
}
```

工具从原件字节重新计算 SHA-256，并核对项目、资料源版本、文档 ID 和原件长度。只用两条参考线校准。第三条线超出容差时仍保留偏差和全部选点，结果标记 outside-tolerance。输出记录图面读数，现场复测和正式签认单独登记。

可另装 requirements-cad.txt 并加入 --dxf review.dxf。DXF 保存局部毫米坐标、两条校准线、独立核对线和所选跨度。每条线随附原件摘要、选择文件摘要和校准状态。该标记图不含真实世界方位、楼梯实体或完整建筑底图。
