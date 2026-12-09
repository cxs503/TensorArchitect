# TensorArchitect v0.21.1：修复首页移动导航溢出

本补丁处理 v0.21 正式上线后的真实浏览器检查发现的问题：390px 首页的文档宽度变成 833px，导航内容撑宽了整个页面。专业生产页的 23 个线上验收场景已经通过；首页诊断的版本、源码、未配置状态和输入保留检查也已通过，但其完整验收因布局失败而停止。保留的失败记录见 [首页原始报告](agent-runtime-v021-failed-validation.json)。

## 修改范围

首页导航采用允许换行的布局，并允许 flex 子项在可用空间内缩小；保留全部导航链接。首页工具栏补上明确的按钮间距和换行规则。修复直接处理撑宽页面的元素，不通过隐藏文档横向溢出来裁掉内容。

线上运行诊断验证脚本同时核对实际 HTML、JavaScript 和 CSS 与当前发布源码的字节摘要，并检查 320、390、768、1440 四种视口。每种宽度都要求页面不产生横向溢出，全部 9 个导航链接及 5 个首页按钮的地址、尺寸、左右边界和可聚焦状态都符合预期。重新加载后还须恢复本机草稿，且全程没有非 GET/HEAD 请求或页面异常。

候选样式的注入预览只能作为修改前后的开发验证，必须明确记录 `candidateCSSInjected`。正式上线验收使用新的浏览器上下文读取真实部署资源，不注入候选样式，且要求版本、提交和文件摘要全部吻合。

候选修复已通过 9 个开发验收场景；四种宽度的文档宽度均等于视口，导航及按钮均保留可访问尺寸，截图已单独审阅。[候选验证报告](home-layout-v0211-candidate-validation.json) 保留 `candidateCSSInjected:true` 和原页面的 v0.21 身份，不能代替新的线上验收。

## 既有生产证据

v0.21 已由 main `8341f0fb71e13abec3392763c84c78027b0e36dc` 和 [CI 48200376468](https://github.com/cxs503/TensorArchitect/actions/runs/48200376468) 构建并上线：1,489 项测试通过、0 项失败。以下记录均保留其原来的版本和来源身份，不冒充 v0.21.1 的执行结果。

- [v0.21 部署回执](deployment-v021-20261209.json)：两项服务的实际版本、流量、绑定保留及中转关闭记录。
- [v0.21 专业生产页线上验收](production-live-v021-validation.json)：23 个验收场景，包括 28 项实际合成任务、139 DXF、139 SVG、28 本计算书及 2 IFC。
- [v0.21 只读资源核对](deployment-v021-readonly-20261209.json)：22 个资源摘要与 4 个状态端点。
- [v0.21 首页失败记录](agent-runtime-v021-failed-validation.json)：真实的 390px / 833px 溢出，不改写为通过。

## 范围边界

本补丁保留 v0.21 的计算与交付范围：31 项专业工具、28 项动态合成任务，以及原 26 任务固定回归输入。完整施工图、板壳与基础、完整构件节点和真实项目专业验收仍待完成。

当前账户的 Dynamic Workers 加载器仍受 Cloudflare Workers Paid plan 条件限制。HTTP 503、`unconfigured` 和 `executed:false` 仍是准确状态；本补丁不把布局修复或本地执行证据视为动态任务已经接通。

## 上线后复验

设置已安装的 Playwright 与 Chromium 路径，然后使用真实生产提交执行：

```bash
node scripts/validate-agent-runtime-live.mjs \
  --origin https://tensorarchitect.cxs503.workers.dev \
  --version 0.21.1 --source "$DEPLOYED_MAIN_SHA" \
  --runtime unconfigured --output artifacts/agent-runtime-live-v0211.json
```

最终激活状态以 [生产版本](https://tensorarchitect.cxs503.workers.dev/build-info.json)、精确发布包、实际部署回执和新的线上浏览器结果为准。
