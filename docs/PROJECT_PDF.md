# 任务书 PDF 文字提取

`dist/core/project-pdf.js` 在浏览器中读取用户提供的 PDF **已有文字层**。它按实际页码返回可核对的文字，不进行 OCR，不识别图纸几何，也不把提取出的句子视为已经确认的工程要求。

## 接入与返回值

仅在项目接收 UI 确认文件扩展名为 `.pdf` 后动态加载：

```js
const {readProjectPDFText}=await import('./core/project-pdf.js');
const extracted=await readProjectPDFText(originalBytes,{sourceName:file.name});
// extracted: {text, method:'pdfjs-text-content', sourceName?, pageCount, limitations}
```

`originalBytes` 必须是包含原始文件内容的 `Uint8Array`。模块在交给 PDF.js 前建立独立副本；PDF.js 向 Worker 转移 ArrayBuffer 不会移走原件、原件的子视图或资料归档仍需使用的字节。

每页正文前有 `【第 1 页】` 这样的页码标记。某页没有提取出文字时，在 `limitations` 中列出实际页码。如果全文件都没有可复制的正文，返回 `text:''`，不会只用页码标记制造一份“已提取的任务书”。UI 应保留原件并提示提供文字版或经核对的 OCR 文本。

可选参数：

| 参数 | 规则 |
|---|---|
| `sourceName` | 可选来源文件名，最多 240 字符，不含控制字符 |
| `timeoutMs` | 默认 30,000 毫秒；允许缩短，不能延长到 30 秒以上 |
| `signal` | 可选 `AbortSignal`，可取消进行中的读取 |

**不要从 `project-documents.js`、Agent 工具目录或服务端入口导入此模块。** 它有浏览器 PDF 资源依赖，独立入口可避免将 PDF.js 带入 Cloudflare Worker 的构建依赖图。

## 资源、大小与执行限制

使用锁定的 `pdfjs-dist 6.5.438`。`scripts/vendor-pdfjs.mjs` 将模块、Worker、字符映射和标准字体准备到同源的 `dist/vendor/pdfjs/`。读取上传文件时不会将 PDF 发到模型服务，也不从 PDF 中读取外部文件地址作为请求目标。

| 范围 | 最大值 / 行为 |
|---|---|
| 原 PDF | 20 MiB；在复制和解析之前检查 |
| 页面 | 100 页；读取正文之前检查实际页树的页数 |
| 文字 | 120,000 个 JavaScript 字符单元，包含页码和换行；逐个文字块检查 |
| 总读取时限 | 默认 30 秒，含组件加载、文档加载和逐页文字流 |
| 清理等待 | 最多额外 500 毫秒，随后销毁本次读取独占的 Worker |
| 超限 / 错误 | 整次失败，不返回截断的任务书 |

读取采用 `streamTextContent` 逐页消费，避免先将整页全部文字聚合后才检查长度。页面处理后释放其资源；成功、异常、取消和超时均销毁加载任务及本次 Worker。浏览器如果不能建立实际 Worker，则明确报组件运行错误，不使用会阻塞页面、难以中止的主线程后备解析。

这些是输入、输出及时间预算，不是 PDF 格式的完整审计器或所有中间内存分配的严格证明。PDF.js 可能修复某些内部索引错误后继续读取；读取成功不等于原文件完整性已经获得独立验证。

## 错误与正文边界

错误携带可由 UI 使用的 `code` 和中文消息：

| `code` | 含义 |
|---|---|
| `pdf_size` / `pdf_format` | 输入字节大小或 PDF 头无效 |
| `pdf_invalid` | 文件末尾不完整、解析器拒绝结构或正文不能读取 |
| `pdf_locked` | PDF 需要密码；本模块不请求或尝试密码 |
| `pdf_pages` / `pdf_text_limit` | 页数或字符预算超限 |
| `pdf_timeout` / `pdf_aborted` | 读取超时或被调用方取消 |
| `pdf_runtime` | 组件缺失、版本不一致或浏览器无法建立独立 Worker |
| `pdf_unsupported` | 不支持的纯 XFA 表单 |
| `pdf_options` / `pdf_read_failed` | 参数无效或其他正文读取失败 |

文字按 PDF 内部顺序拼接，并保留 PDF.js 提供的行尾信息。多栏、表格、公式、上下标、阅读顺序及缺失字符映射仍需对照原件。批注、交互表单填写值、附件及图片中的文字不作为正文处理。图片和扫描页面不会通过本模块得到 OCR 文本。

## 验证范围

```sh
node --test tests/project-pdf.test.mjs
```

测试实际调用固定版本 PDF.js 解析完整的 PDF 对象、xref 和内容流，覆盖两页任务书、页码、来源字节保留、空白页、真实加密 PDF、101 页限制、流式字符预算、损坏与截断、超时和取消后的资源恢复。解析结果没有使用模拟文字替代。

Node 24 的测试将两个浏览器资源入口重定向到同版本的 `legacy` 构建，因为现代浏览器构建使用 Node 24 尚未实现的 `Uint8Array.toHex`。该构建包含官方兼容补丁和真实解析引擎；这项 Node 解析验证不冒充浏览器 Worker 已运行。正式浏览器入口仍使用应用同源发布的现代构建，页面与 Worker 资源应随版本一同发布。

`tests/fixtures/project-pdf/` 中的 PDF 是人为构造的测试文件，不含客户资料。实际任务书中的扫描件、复杂排版、中文字体和损坏字体映射仍须结合原件复核。

## 官方接口依据

- [PDF.js `getDocument`：字节输入会将所有权转移给 Worker](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html)
- [PDFPageProxy：文字流、文字内容与页面清理](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html)
- [PDFDocumentLoadingTask：密码异常处理与销毁加载任务](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFDocumentLoadingTask.html)

实现同时核对了本项目实际安装的 `pdfjs-dist 6.5.438` 类型声明与代码；文档核对日期为 2026-12-07。
