# BIM WebGL 渲染与实际验收

`dist/bim-gpu-renderer.js` 在独立 WebGL 画布渲染真实模型三角形，然后合成到现有 2D BIM 画布。平移、旋转、缩放、键盘和鼠标操作继续由 `BuildingViewer` 处理。`BimViewer` 的几何缓存只在项目、对象、筛选、视图模式或剖切变化时重建；相机和选择变化只更新矩阵、选择参数，不上传整模几何。

## 行为

- 有 WebGL 和模板缓冲时自动启用。无法创建上下文、着色器失败或上下文丢失时回到原有确定性 CPU 深度渲染；上下文丢失会主动安排重绘。
- 网格保持实际对象 ID。点击时按当前深度渲染 RGB 身份缓冲，只读取点击处一个像素。采用打包深度 / 模板附件，浏览器实测为 24 位深度；验收覆盖 1 km 深度范围内相差 1 mm 的两个面。
- 世界坐标先用双精度减去包围盒中心，再写 Float32，避免大型坐标直接转换损失局部几何精度。
- 正交相机按包围盒拟合视口，只需固定数量的矩阵运算；并非每次旋转重新投影所有三角形。
- 透明表面按距离选取最近一层，与 CPU 渲染器的语义一致。深度预处理与模板缓冲确保共面三角形不会重复叠加透明度；此方案不模拟多层玻璃的完整光学透射。
- 剖切用实际面裁剪和凸单元截面封口，空心截面、庭院和楼梯洞口保持为空。截面计算随几何缓存，不随每次相机变化重复执行。
- 超过 50,000 三角形时关闭逐面描边；保留全部三角形和身份选择。单次 GPU 准备的安全上限为 500,000 三角形，超过则明确失败并使用既有回退路径，不截断模型。外部 IFC 的现有导入限制未因此提高。

```js
const viewer = new BimViewer(canvas); // 自动 WebGL / CPU
const software = new BimViewer(otherCanvas, {renderer:'cpu'});
viewer.getRenderDiagnostics();
// {backend,geometryBuilds,triangles,objects,geometryUploadBytes,
//  uploadCount,frameCount,prepareMs,cpuSubmitMs,outlines,
//  fallbackReason,requestedRenderer,...}
```

画布 `data-renderer` 为 `webgl`、`cpu` 或 `empty`。`cpuSubmitMs` 仅是 JS 提交耗时，不能当作 GPU 完成帧耗时。选择、诊断和显示均不修改保存模型。

## 实际浏览器检验

`tests/bim-gpu-browser-qa.mjs` 启动本地应用服务，在真实 Chromium 中运行 WebGL，检查：

1. 不透明遮挡、透明输入换序不改变最终颜色、与 CPU 颜色差不超过一个通道值、前景 ID、细薄前景深度。
2. 实际庭院没有可选择表面；实际墙剖切能选到原始构件；真实 pointer 点击触发选择回调；相机与选择不增加上传次数；筛选增加一次上传。
3. 含真实楼梯、板洞的自由平面项目生成实际剖面封口，所有模型顶点位于指定保留半空间。
4. `WEBGL_lose_context` 后自动使用 CPU 渲染器。
5. 20,000 个不同身份的六棱柱，共 400,000 个三角形，保留全部模型和深度选择；连续改变相机只发生一次几何上传。

`bim-gpu-validation.json` 保存每次测量、源文件 SHA-256、浏览器版本、真实渲染器名称及零未捕获异常的结果。当前环境是 Chromium 158 的 ANGLE / Vulkan SwiftShader 软件渲染，不能等同于硬件 GPU 或手机表现。完成帧测量用同步单像素 `readPixels` 作为等待屏障；观察到仅调用 `gl.finish` 未可靠计入全部浏览器渲染工作，因此没有采用其接近零的提交时间作为性能结论。

大模型验收的几何缓冲准确为 48,000,000 字节。准备 / 上传提交、首帧完成、后续八帧完成、首次选择和 Chromium JS 堆快照均逐项记录在 JSON 中。堆快照和上传字节不是显卡总内存测量；没有测量所有浏览器或移动设备，也没有对 CPU 回退执行 400,000 三角形性能承诺。

运行方式：

```sh
node --test tests/bim-gpu.test.mjs tests/bim-viewer.test.mjs
BIM_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
BIM_CHROMIUM_MODULE=/path/to/chromium/build/index.js \
node tests/bim-gpu-browser-qa.mjs
```

接口依据可见 [WebGL readPixels](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/readPixels)、[depthFunc](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/depthFunc) 与 [WebGL 实践建议](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)。本仓库的具体正确性和性能结论来自上述实际验收记录。
