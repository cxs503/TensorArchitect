# 草图识别真实调用记录 · 2026-12-07

这些文件记录对两张明确标注 **VALIDATION FIXTURE / NOT FOR CONSTRUCTION** 的程序化平面图进行的真实 Cloudflare Workers AI 调用。它们验证“特定源图 → 像素候选 → 确认比例 → 可编辑几何”的有限链路，不是实际建筑设计成果或通用识别准确率评测。

## 输入与调用

源文件在 `examples/sketch-intake`。`manifest.json` 与 `*.candidate.json` 是独立的几何参考；调用模型时只提交源 PNG、图像宽高、源摘要和通用提取任务，**没有发送参考候选、期望顶点、期望墙数或参考尺寸**。图片底部自身包含验证样例的已知长度说明；它没有被转换为自动定标输入。

| 源图 | 实际 PNG SHA-256 | 图像 |
| --- | --- | --- |
| L 型 | `28b7007101b1dcbce68e409b536c38134a4b4968ed8d04909a69dd13022fac5f` | 800 × 600；17,333 bytes |
| 斜边四边形 | `575f9aa4d3afc500d61679409e5771732a871f36683358f4e73b06181491cd25` | 800 × 600；17,797 bytes |

实际使用既有账号的 `POST /accounts/{account_id}/ai/run/@cf/qwen/qwen3.8-27b`。`*.response.json` 是未经修补的 Cloudflare 响应包；`*.request.json` 保留实际提示、schema、参数与源摘要，data URL 的重复图片字节以源文件路径代替。没有云资源创建或自动模型回退。

协议依据为 [Qwen 模型页](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/) 与 [Cloudflare 官方 schema](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/workers-ai-models/qwen3.8-27b.json)。最终请求使用 `response_format.json_schema`、`reasoning_effort:'low'`、`max_completion_tokens:4096`、`temperature:0`。适配器仍须严格检查模型输出，结构化输出并不保证正确。

## 结果与失败记录

| 调用 | 源几何 | 严格服务结果 | API 耗时 | 输出 tokens |
| --- | --- | --- | --- | --- |
| Llama 首次 L 型 | 错误矩形，且拒识状态带有几何 | 拒绝；保留原始响应 | 见独立记录 | 见独立记录 |
| Qwen 首次 L 型 | 6 墙与全部端点精确匹配 | 拒绝：房间 `name` 为空 | 未单独计时；工具往返约 80 秒 | 1,684 |
| Qwen 首次斜边图 | 4 墙与全部端点精确匹配 | 拒绝：房间 `name` 为空 | 27,037 ms | 1,179 |
| Qwen 最终 L 型 | 6 墙与全部端点精确匹配 | HTTP 200，候选通过 | 69,052 ms | 1,370 |
| Qwen 最终斜边图 | 4 墙与全部端点精确匹配 | HTTP 200，候选通过 | 21,644 ms | 1,001 |

API 耗时是在 Cloudflare execute 内包围 `cloudflare.request` 测得，包含调用、排队和推理时间，排除连接器往返，不等于纯生成时间。两个最终调用开始于 `2026-12-07T15:25:57.400Z`（中国时间 23:25:57）；均为 `finish_reason:'stop'`，没有截断。最初的空名称没有被客户端替换；后续把 schema 的 `name.minLength` 收紧为 1，并要求模型为无标签空间使用明确占位名 `Unlabelled space`，再重新真实调用。

最终几何没有手工修补。源图与两张实际候选的边集合完全相等，最大端点偏差为 0 像素。模型的置信度仍是未经校准的自述值；两张干净样例不能证明真实手绘图、扫描施工图或复杂标注图的识别性能。模型观察文字中出现的“single-storey”等措辞也不能作为建筑实际层数的证据，应用只建立当前图片所示的一张平面。

## 严格服务与几何回读

`qwen-final-validation.json` 记录对真实响应进行严格服务重放后的几何验证。此重放没有再调用 AI，也没有把参考答案注入供应商。重放本身不能替代发布之后的浏览器端真实识别验收。

为检验换算，两个样例显式确认顶边为 10 m，层高 3.6 m、墙厚 0.2 m、板厚 0.2 m；这些只是软件验证输入，不能用作客户项目的默认工程尺寸。保留源图凹角与斜边之后：

- L 型楼板轮廓面积为 48.21428571428571 m²；斜边图为 63.90532544378699 m²，与参考几何一致。这是测试轮廓面积，不是法定建筑面积、净使用面积或清单计量结论。
- 两个原生 IFC 均能回读为相同的可编辑项目。
- DXF 明确使用 mm，两张图所有真实外边界均保留，比例正确。既有协调线框出图器在凹 L 型楼板还显示 3 条内部三角剖分投影线；凸斜边图没有额外楼板线。这是已记录的出图限制，未将其称为清理完成的施工图。
- DXF 再导入时所有线均未自动选择为墙，仍需人工判别图层和中心线。
- 所有物理对象均未定价（L 型 7 / 7，斜边图 5 / 5）；没有材料、结构设计、配筋、设备选型或合规结论。

最终 `*.candidate.json`、`*.project.json`、`*.ifc`、`*.plan.dxf` 是上述验证的具体文件，摘要在 `qwen-final-validation.json`。它们供人工复核，不能提交为施工成果。

复核命令：

```bash
node --test tests/sketch-intake.test.mjs tests/sketch-service.test.mjs tests/sketch-recordings.test.mjs
```

20 项测试通过。`sketch-recordings` 仅读取已保存真实响应，验证初轮失败保持失败、最终候选严格通过、比例确认不可跳过、IFC 可编辑回读、DXF 外边界与斜边保留；CI 中不会进行新的模型调用。
