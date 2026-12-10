# 林肯公园两版步道的中断恢复及部分出图

2026-12-10。项目采用西雅图林肯公园已归档的公园界线和两条步道中心线，沿用原任务书 r21、服务数据库和 r48 档案。A 要求宽 1.50 m，B 要求宽 2.40 m。任务和图纸在本机 SQLite、工作进程、Qwen2.5-1.5B、workerd 和 Chromium 中实际执行。[原任务的输入与模型来源](../../WP-017/lincoln-park-open-goals-20261210/README.md)

| SCN-007 登记条件 | 验收观察 |
| --- | --- |
| 并发修改、旧结果、任务依赖与费用幂等 | 两个项目页面同时更新任务书，旧页面收到冲突提示且本地草稿保留。重开后两页认同新任务书。历史任务仍带原文哈希。同一创建请求重发取回原任务编号，改写请求体返回 409。依赖缺失返回 404，已有依赖按版本验证并在独立任务中运行。已入库模型回执跨进程只调用一次，实际 326 个输入及 60 个输出 token。在提供方响应后、服务回执保存前终止另一进程，90 秒租期届满后系统记录本次用量未知，重投没有第二次调用。未取得货币账单。 |
| 刷新、断线、执行器失败，独立任务、取消与部分交付 | 消费者在模型保存后及几何提交后分别退出。竞争消费者在有效租期内重投、完成后再次投递，均未再次运行模型或几何内核。另一个任务在恢复原任务前完成。A、B 各自的 SVG 和 OBJ 共四份与先前验收件逐字节一致。DWG 批处理在首张通过时中止，保留一张完成图、一张取消及两张未开始的明细；手动重跑四张全部完成。另从已归档 CTR 双客户端真实试验重新读取 SQLite 与四个存储对象。断线、旧请求 409、300 秒租期后恢复、取消、历史下载和当前版本均可追溯。[CTR 初次试验](../ctr-cde-recovery-20261210/README.md) |

旧提交 2b674c2 在模块复用计数从 3 加到 4 后终止消费者，任务仍处于执行阶段，没有几何。现将几何快照、任务版本和复用计数放进同一数据库事务。改变模型调用的记账次序后，即使返回文本格式错误，已收到的实际用量、请求号和响应哈希也可追溯。

独立解码器使用固定版本的 LibreDWG WASM；另由 Python ezdxf 比对全部 LINE、TEXT、图层和单位，按原中心线坐标检查几何，并量取横向净宽线。解码与浏览器使用同一 DWG 引擎，几何比对使用独立库。回读获得 1500 mm 和 2400 mm，坐标及宽度比较容差 0.003 mm。CTR 四份剖面 DXF 带 BLOCKS 扩展段，在本次批量转换入口被拒，另存原始拒收记录。公园图纸中的宽度是设计输入，现场净宽、坡度、排水仍须实测；历史技术复核也未替代本轮专业签收。

## 复验

从上一轮 r48 证据包取出“固定提交复验”目录作为 ORIGINAL，其中包含 tasks.sqlite、project-basis.json、received-project.zip、WASM 模块与项目原件的追溯资料。按上一轮说明运行固定权重的本机推理服务。先执行项目根目录的 npm run build。本例使用支持 node:sqlite 的 Node、仓库 workerd、Chromium/Playwright，以及安装 ezdxf 的 Python。SERVICE、DRAWINGS、CAD、RECEIVER 均指新的输出目录；PLAYWRIGHT_MODULE 和 CHROMIUM_PATH 可指定已安装的浏览器工具。CTR_ARCHIVE 指先前 CTR 双客户端试验的证据 ZIP。

```sh
CASE=docs/work-packages/WP-009/lincoln-park-agent-recovery-20261210
node "$CASE/study.mjs" "$ORIGINAL" "$SERVICE"
python "$CASE/check.py" "$ORIGINAL" "$SERVICE" > "$SERVICE/independent-check.json"
node "$CASE/plot.mjs" "$SERVICE" "$DRAWINGS"
node "$CASE/cancel-drawings.mjs" dist "$DRAWINGS" "$CAD"
python "$CASE/check-cad.py" . "$SERVICE" "$DRAWINGS" "$CAD" > "$SERVICE/cad-check.json"
cp "$CAD/cancelled-drawings.zip" "$CAD/complete-drawings.zip" "$SERVICE"
cp "$DRAWINGS/index.json" "$SERVICE/drawings-index.json"
node "$CASE/receive.mjs" dist "$ORIGINAL" "$SERVICE" "$RECEIVER"
python "$CASE/check-team.py" "$CTR_ARCHIVE"
```

r61 独立收件共 58 份资料、1 条既有技术复核，12 个本轮新增附件全部重下并验算哈希。本机验证了调用计数及未知回执的处理。托管执行器部署、生产账单、现场复测和正式专业签认分别继续待办。[首次实测记录](receipt.json)
