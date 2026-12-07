# 草图接入与确认建模

版本：`sketch-intake 1.0.0`。入口是既有概念平面图或 CAD 线稿；输出是待核对的来源候选及确认后的可编辑单层 BIM。候选不代表施工图、结构布置、机电方案、预算或工程合规。

## 已实现的工作链

1. PNG/JPEG 上传时分别保留原始文件和实际提交图片的 SHA-256。图片压缩后不得沿用原文件摘要。实际图像字节由后端重新校验摘要、格式完整性与尺寸。
2. 明确配置的 Workers AI 视觉模型读取实际图片，返回像素坐标下的墙线、房间、可识别洞口、可选楼板外轮廓和疑点。文件名、图中原文与补充说明仅作为不可信数据，不得改变系统任务。
3. 无视觉连接、失败、无效 JSON、越界几何、非平面照片或模糊图像，都不能触发样例建筑或布局模板。无连接时仍可底图描线和 DXF 导入。
4. 用户在底图上核对、编辑或手工绘制候选，确认哪些线是墙中心线及内外墙类别。ASCII DXF 的线段默认不选择，需按图层或逐线选定。
5. 用户明确确认两点实际长度（图片）或单位／长度（CAD），以及层高、墙厚、板厚。每个选中洞口还需确认高度和窗台高度。
6. 确认后按源坐标生成 `bim.authoring` 节点、自由方向墙、宿主门窗、房间和已有明确轮廓的楼板。保留斜墙、凹多边形和像素 Y 轴转换；不运行 `building.layout`，不复制任何已有模板。
7. 项目通过原有 `normalizeBuildingProject` 验证，可进入 BIM 工作台编辑、导出 IFC/DXF 等。

只有单层平面信息时不会复制楼层。图上未明确的数据不会成为真实工程材料、结构分析输入、配筋或机电设备。

## HTTP 协议

路由由应用的既有身份、同源和公共预算入口保护。服务本身不接受客户传入身份或服务密钥。

| 接口 | 内容 |
| --- | --- |
| `GET /api/sketch/status` | `configured`、`vision`、能力和大小限制 |
| `POST /api/sketch/recognize` | 实际图片识别，返回 `{candidate, run}` |

请求示例（摘要和 Base64 均应从真实文件计算）：

```json
{
  "image": {
    "name": "concept-plan.png",
    "mime": "image/png",
    "base64": "实际图像的纯Base64，不含data前缀",
    "sha256": "实际提交图片字节的64位SHA256",
    "originalSHA256": "压缩之前原文件的64位SHA256（可选）"
  },
  "brief": "保留源平面的斜墙，无法辨认的位置列入疑点。"
}
```

单张图片最多 512 KiB、单边最多 4096 像素；完整 JSON 请求最多 1 MiB。不接受图片 URL、SVG、任意 MIME、损坏容器或与实际字节不符的摘要。`originalSHA256` 是客户端声明的原始文件追溯值；服务没有原始字节时返回 `originalSHA256Verified:false`。

`run` 记录实际配置、请求 ID、时间、来源摘要、响应候选摘要及可获得的 token 使用。`executed:true` 表示获得并处理了一次模型响应；它不代表候选准确。请求已提交但没有确定响应时为 `executed:null`，不得将此记成已验证识别。供应商响应无效或几何验证失败返回明确的 `error.code`，不使用第二次模型调用编造替代答案。

常见错误：`vision_unconfigured`（503）、`invalid_image`（422）、`image_hash_mismatch`（422）、`invalid_vision_json`（422）、`invalid_vision_candidate`（422）、`vision_timeout`（504）。`not-a-plan` 和 `unreadable` 是带空几何的候选状态，供界面呈现来源与下一步操作。

## 视觉供应商配置

独立设置 `SKETCH_VISION_MODEL=@cf/qwen/qwen3.8-27b`，并提供既有 `AI` binding。仍支持显式选择 `@cf/meta/llama-4-scout-17b-16e-instruct`；2026-12-07 的两张简单验证图在最终 Qwen 适配器下通过了真实调用，Llama 首次调用的错误结果已保留。不会沿用 `DESIGN_MODEL` 文字模型，不会运行时自动换模型，也不会代替账户同意额外模型许可。

两个模型都采用官方文档的 `messages[].content` 数组，其中图片为 `image_url.url` 的 data URL。Qwen 使用 `response_format: {type:'json_schema', json_schema:{name, strict:true, schema}}`、`reasoning_effort:'low'` 和 `max_completion_tokens:4096`；Llama 使用 `guided_json` 和 `max_tokens:4096`。服务仍独立执行完整 JSON 合同和几何验证，不信任供应商的结构化输出保证。

一次调用最多 110 秒，浏览器识别等待 130 秒，应用代理应至少 150 秒。超时不能保证供应商停止计费，不自动重试；没有确定响应时保持 `executed:null`，不能事后将该请求标为成功。较复杂的图可能超过输出或延迟预算，截断结果明确拒绝，不补齐或替换。

协议核对来源：

- [Cloudflare Llama 4 Scout 模型文档](https://developers.cloudflare.com/workers-ai/models/llama-4-scout-17b-16e-instruct/)
- [Cloudflare 官方模型 schema 源文件](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/workers-ai-models/llama-4-scout-17b-16e-instruct.json)
- [Cloudflare Qwen3.8-27B 模型文档](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/)
- [Cloudflare Qwen 官方模型 schema 源文件](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/workers-ai-models/qwen3.8-27b.json)

来源文本仅作模型协议依据，不能代替当前部署的实际调用验证。

## 浏览器与 Agent 核心接口

`dist/core/sketch-intake.js` 导出：

```js
createSketchCandidate(source); // 空候选，适用于手工描线
normalizeSketchCandidate(candidate);
parseSketchDXF(text, {name, sha256, unit}); // 返回含诊断的候选
calibrateSketchCandidate(candidate, calibration); // 明确的比例记录
createBuildingFromSketch(candidate, options); // 返回原生建筑项目
await sketchSHA256(bytesOrText);
```

候选合同：

```js
{
  format: 'tensorarchitect-sketch-candidate', version: 1,
  source: {name, mime, sha256, originalSHA256?, width, height,
    units: 'px' | 'unknown' | 'm' | 'mm' | 'cm' | 'ft' | 'in',
    bounds?: {min: [x,y], max: [x,y]}},
  coordinates: 'image-pixels-top-left' | 'cad-xy',
  walls: [{id, start: [x,y], end: [x,y],
    kind: 'unknown' | 'external' | 'internal', selected, layer?, confidence?, evidence?}],
  spaces: [{id, name, polygon: [[x,y], ...], kind, selected, confidence?, evidence?}],
  openings: [{id, wallId, kind: 'door' | 'window', offset, width,
    selected, confidence?, evidence?}],
  outline: [[x,y], ...],
  diagnostics: [{code, message}],
  recognition: {status, executed, provider?, model?, requestId?, sourceSHA256?}
}
```

`offset`、`width` 与所有候选坐标均使用源单位，未转换为米；offset 从宿主墙 `start` 沿墙方向计量。`spaces.kind` 精确使用项目已有的 `SPACE_KINDS`。识别置信度只是模型启发式数值，不能作为实测正确率或验收证据。

确认接口：

```js
const project = createBuildingFromSketch(candidate, {
  name: '客户平面深化草案',
  calibration: {start: [100,200], end: [700,200], metres: 12, confirmed: true},
  // CAD也可使用 calibration: {unit:'mm', confirmed:true}
  levelHeight: 3.6,
  wallThickness: 0.2,
  slabThickness: 0.2,
  geometryConfirmed: true,
  openingHeights: { 'door-1': {height:2.1, sill:0} }
});
```

上述尺寸是接口示例，实际使用时必须由项目输入确定。选中墙的 kind 不得仍为 unknown；门窗垂直尺寸不提供默认值；重复的中心线拒绝建模。确认后的项目记录来源、比例、工程输入、候选与 BIM ID 映射。

导入项目的矩形容器仅包围实际几何，不是新的建筑外轮廓或用地红线。没有明确 `outline` 时抑制自动矩形楼板，保留缺项。项目保留场地／规划参数、专业设计和材料待确认事项；现有编辑器需要的宽松范围值仅作为容纳草案的技术占位，不作为法定规范条件或验收结论。

## ASCII DXF 范围

支持 `ENTITIES` 中的平面 `LINE`、由直线组成的 `LWPOLYLINE`（含闭合标记）；读取 `$INSUNITS` 的米、毫米、厘米、英尺、英寸。原坐标与图层保留，不自动选择墙。未知单位必须另外确认。

圆弧、非零 bulge、多段线厚度／非零高程、非默认 OCS、3D 线段、INSERT、其他实体均列入诊断，不静默展平或替换。多段线宽度不自动作为墙厚。无支持线段、不完整组码、损坏数值、超过 400 线段或 1 MiB 的输入均失败。复杂图纸应先在 CAD 中按范围拆分或转换所需实体。

## 验证范围

运行：

```bash
node --test tests/sketch-intake.test.mjs tests/sketch-service.test.mjs tests/sketch-recordings.test.mjs
```

测试覆盖真实几何换算、斜墙保形、像素 Y 翻转、洞口切除、凹轮廓面积、可编辑 IFC 往返、未定标阻断、DXF 图层选择及未支持实体、图像完整性／摘要、无视觉配置、严格模型候选和超时。

服务单元测试使用明确的供应商响应夹具，验证协议与失败语义，**不证明视觉模型识别准确率**。`examples/sketch-intake` 的程序化图片是标注的验证样例，供真实部署验收：应记录实际请求模型、源图片摘要、候选结果与人工复核误差。真实图片识别成功也只证明该样例，不能据此宣称任意草图可以自动转施工图。

真实 Cloudflare 调用的源摘要、请求参数、原始响应、严格服务重放结果和尺度核验见 [验证记录](validation/sketch-intake/README.md)。最终两图的墙数及各端点与程序化图完全一致；首次 Qwen 输出虽然几何正确，但房间名为空，仍被严格拒绝并原样保留。最终提示明确未命名占位名，且 schema 增加 `name.minLength:1`，没有修补已返回的候选。

现有 BIM 协调图是线框投影：DXF 保留真实轮廓和尺度，同时可能显示凹楼板三角剖分的内部对角线（本次 L 图 3 条；凸斜边图没有额外对角线）。这类输出可用于核对，不等同于经过专业整理的施工图纸。
