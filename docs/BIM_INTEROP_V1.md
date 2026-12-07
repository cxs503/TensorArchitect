# 外部 IFC 与 Blender 互通

## 已实现并执行的路径

- 浏览器通过独立模块 Worker 运行本地固定版 `web-ifc 0.0.81` WASM，接收 STEP IFC。无需运行时 CDN、跨源隔离或服务端上传。
- 保留原始 GUID、STEP ID、类别、名称、楼层层级、类型属性、实例属性、数量属性、材料、系统归属、源文件 SHA-256 及导入诊断。几何应用 IFC 放置矩阵，以米和 Z 向上保存。属性及材料层厚度保留源单位。
- 多个模型可独立显示、平移与绕 Z 轴旋转。参考网格不计入原生材料算量，不冒充现有凸体 SAT 检查已经覆盖。
- 可将严格验证为闭合、无孔、轴对齐长方体的支持类别转换为独立可编辑构件；源参考保留。曲线、孔洞和斜向实体拒绝该转换。
- BCF 2.1 选择集引用外部模型的原始 GUID，并记录源文件名。相同 GUID 在多个载入模型中出现时使用显式对象 ID 消歧；信息不足时报告歧义。
- Blender 桥接导出实际对象网格、源 GUID、材料和版本标识；保存 `.blend`、执行 Cycles 渲染并生成返回文件。未编辑网格的、未锁定原生箱体可回传保持竖向且无剪切/镜像的变换。其他几何修改明确拒绝，不能破坏宿主关系。

## 接口

```js
// 浏览器建议通过 dist/ifc-import-worker.js 调用，结束后 terminate 释放解析器内存。
worker.postMessage({ requestId, bytes: arrayBuffer, options: { sourceName: file.name } }, [arrayBuffer]);
// 接收 {requestId,progress}，最终 {requestId,model} 或 {requestId,error}。

applyFederationCommands(project, [{ op: 'add', model }]);
applyFederationCommands(project, [{ op: 'transform', id, transform: { translation:[0,0,0], rotationZ:0 } }]);
federationObjects(project); // 只读视图描述符，source='ifc-reference'。
referenceToBimElement(project, modelId, expressId, {levelId}); // 返回待添加构件，未直接改项目。

await createBimBlenderScene(project);
await applyBimBlenderReturn(project, returned); // 校验来源、所有对象和网格，再原子提交。
```

持久结构为可选 `project.bim.federation={schemaVersion:1,models:[...]}`。对象 ID 为 `IFCREF:<模型ID>:<STEP ID>`。源模型删除或替换不能留下悬空协调问题。

## 验收证据

1. `node --test tests/bim-federation.test.mjs tests/bim-blender-bridge.test.mjs tests/bim-exchange.test.mjs`：19 个测试实际通过，包含原有原生 IFC 和 BCF 回归。
2. `python scripts/ifc-build-fixtures.py` 使用独立 IfcOpenShell API 生成 3 份源模型：IFC4 毫米/31°/大偏移、IFC4 米/轴对齐、IFC4X3 米/−17°/偏移。不是本平台 IFC 导出器生成；包含真正墙洞、倾斜空心圆管、类型与属性、无几何资料对象。
3. `node scripts/ifc-validate-interop.mjs`：30 个产品均保留，18 个几何实体与独立 OCC 世界坐标、体积、表面积比较。多面体门槛为坐标 `1e-5 m`、体积/面积相对误差 `1e-5`；离散圆管门槛分别为 `1.5 mm` 和 `1%`。结果在 `bim-external-ifc-validation.json`。
4. `node tests/ifc-browser-qa.mjs`：真实 Chromium 模块 Worker 运行固定 WASM，3 个模型、30 个对象、18 个几何实体导入成功；0 未捕获异常。报告在 `bim-ifc-browser-validation.json`。可通过 `BIM_PLAYWRIGHT_MODULE`、`BIM_CHROMIUM_MODULE` 指定现有浏览器工具。
5. `node scripts/blender-validate-bridge.mjs`：实际 Blender 4.3.2 导入/保存/渲染 106 个非空间对象，保留 106 个 GUID；柱位移 `[0.5,0.25,0] m` 实际回传成功；修改网格摘要和过期模型被拒绝。结果在 `bim-blender-interop-validation.json`，模型与渲染在 `artifacts/bim-interop/blender/`。

## 明确范围

- 支持度来自固定解析器和实际输出。任何有表示但没有可用三角网格的对象均保留并诊断；不声称任意 IFC 几何都能重建为可编辑参数模型。
- 当前工作集最多 8 个源模型、合计 20,000 个产品、400,000 顶点及 400,000 三角形。超限整次拒绝，不静默截断。原生项目文件的总体大小限制仍适用。
- 地理坐标系、地图转换保留为资料；不自动进行地图投影转换。联合模型由使用者确认共同坐标和定位变换。
- 复杂结构化属性的未支持类型明确记录。没有源单位的测量值不可直接当成 SI 指标进行 IDS 数值判定。
- 外部参考不合并到原生 `model.ifc`/`model.obj`。交付 JSON 包含解析后的来源资料和网格，`references/index.json` 记录源文件摘要；原始 IFC 字节须另行提供并匹配摘要。
- 独立参考使用一个创作库及三个固定源文件；没有执行 Revit/ArchiCAD 的真实软件签收。Blender 的实际通过不代替这些接收软件验收。
- Blender 返回支持箱体变换和已存在材料的颜色。自由网格、宿主墙、楼梯、外部参考等编辑保持为表现层变化，回传会拒绝不支持的修改。相机作为返回信息提供，不自动改写 BIM 模型。

## 第三方组件

`dist/vendor/web-ifc/PROVENANCE.json` 记录固定 npm 包、完整性摘要、源仓库和未修改文件。其 MPL-2.0 许可证与未修改 API/WASM 一并保存。
