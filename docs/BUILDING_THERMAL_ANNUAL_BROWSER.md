# 年度热工任务的真实浏览器容量验收

本次检查在 Chromium **158.0.8127.0** 中实际打开生产工作台，用文件输入控件导入既有公开合成工作区，点击运行与下载按钮。没有在页面外调用计算器替代 UI 运行。输入为一个合成绝热房间的 **8760 个显式时段**，用于验证数据容量与交付完整性；不属于真实天气、实际楼栋年能耗或工程规范验收。

完整记录见 `building-thermal-annual-browser-validation.json`。15 项检查全部通过，页面 JavaScript 错误和 renderer crash 均为 0。测试只读被测代码，54 次请求均为同源 GET，未点击云端保存。

## 实际结果

| 检查对象 | 实际观察 |
| --- | --- |
| 工作区输入 | 8,357,278 字节，通过真实文件控件导入 |
| UI 下载工作区 | 8,357,278 字节，完整对象与源文件相同；原样重新导入成功 |
| 专业任务 | 1 项，实际显示“已计算”；点击运行至完成约 5.000 秒 |
| 逐时结果预览 | DOM 仅 40 条，文字说明“交付包包含全部 8760 行” |
| 结果区域大小 | 13,587 字节 HTML，全量 JSON `<pre>` 为 0 字符；该数字仅指结果区域，输入编辑区仍保留完整输入 |
| 完整结果 JSON | 实际下载 30,947,326 字节；热工、能源及逐时表格各有 8760 条，ID 连续对应 |
| 完整交付 ZIP | 实际下载 98,362,805 字节；点击导出至下载完成约 11.944 秒 |
| 独立档案核验 | Python stdlib 验证 34 个成员的 CRC、33 条 manifest 字节数与 SHA；执行结果与 UI 单独下载 JSON 完全一致 |
| 完整数据与图纸 | 8760 行逐时 CSV、7 张生产图纸、1 个 CAD 转换分包 |

完整结果文件 SHA-256：

`34f3209fb880916aba375322c37a28f3e2d4b1f4f26dfc7ef6d398cb4d91bf5f`

结果记录 SHA-256：

`0224c0f802b080c1fd5aad040f6b0d906992f9eab937ccee2210fb53178667a2`

文件摘要覆盖实际下载字节；结果记录摘要按照既有 production 契约，覆盖规范序列化的 `{inputSHA256, result}`。两种摘要作用不同。输入记录摘要同样覆盖工具、输入、依据、绑定来源与项目关联元数据。

完整交付 ZIP SHA-256：

`af179d4a0a25dd630a62a297371c4ad834b8ba3378067b177e6a5e01443f624f`

该摘要同时由 UI 显示和下载字节的独立 SHA 运算核对。再次运行会使用新的交付时间，整包摘要会随之变化。

## 复现

先运行已有的 `scripts/validate-building-thermal-annual-delivery.mjs` 生成公开年度输入，其输出中的 `files/design-production.json` 就是本检查导入的真实文件。随后设置已有 Playwright 与 Chromium 模块路径，执行：

```sh
NATIVE_PLAYWRIGHT_ENTRY=/path/to/playwright/index.mjs \
NATIVE_CHROMIUM_MODULE=/path/to/chromium/build/index.js \
node scripts/validate-building-thermal-annual-browser.mjs \
  --project-root /path/to/TensorArchitect \
  --input /path/to/annual-delivery/files/design-production.json \
  --output /path/to/empty-ui-audit-directory
```

`--project-root` 指向只读被测目录，可省略以使用当前检出。输出目录必须为空，避免覆盖之前的验收证据。脚本保存实际下载的输入、完整结果、ZIP、截图和审计报告，独立 ZIP 检查只依赖 Python 标准库。仓库仅保留小型脚本与报告，没有提交约 98 MB 的档案。

开发审计脚本时的两次预运行被保留在临时输出中：第一次是脚本遗漏调用 `locator.textContent()`，第二次是脚本误按裸结果计算摘要，未使用 production 既有来源封装。两处均为审计脚本错误；确认正确调用和摘要契约后，用全新浏览器会话完成上述 15 项验收。应用源码未因这两次预运行而修改。

报告保存被测关键源码运行前后 SHA、实际服务的静态文件摘要和下载文件摘要。时长是本次环境的观察值；内存字段来自 Chromium 的离散观测，不能视为峰值内存测量。
