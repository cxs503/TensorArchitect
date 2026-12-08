# TensorArchitect v0.19.1 发布与验收

2026-12-08 21:31:12（北京时间），v0.19.1 已激活到正式平台。前台与 Mission 服务均为 100% 单版本部署。随后完成真实生产域名的只读浏览器验收；本记录不把软件测试等同于工程审批。

## 访问入口

- [平台首页](https://tensorarchitect.cxs503.workers.dev)
- [全专业设计工作台](https://tensorarchitect.cxs503.workers.dev/design-production.html)
- [原生 DWG 转换](https://tensorarchitect.cxs503.workers.dev/native-dwg.html)
- [BIM 工作台](https://tensorarchitect.cxs503.workers.dev/bim.html)
- [线上发布身份](https://tensorarchitect.cxs503.workers.dev/build-info.json)
- [本次完整源码包](https://tensorarchitect.cxs503.workers.dev/downloads/TensorArchitect-v0.19.1-source.zip)

## 已部署的本轮成果

全专业设计工作区支持专业任务编排、输入绑定、暂定参数及待补项、实际计算、输入变化后的旧结果失效，以及同版 CAD/BIM/计算书打包。已部署的云端工作区保存输入和版本历史，支持载入历史、追加修订与并发冲突提示；恢复后要求重新计算。公开入口以当前浏览器访客会话隔离，尚不是跨设备账号同步。

新增“DWG 转换”入口，可在浏览器内将受支持的毫米制二维 DXF 或平台原始生产交付 ZIP 转为真实 R2018 DWG。它逐张回读并核对语义，保留原始输入、规范化输入、实际 DWG、回读 DXF、摘要及失败/取消记录。当前支持 LINE、CIRCLE、TEXT、LWPOLYLINE；复杂块、三维对象、布局及不支持的属性会被明确拒绝。

正常发布会在计算发布摘要前恢复并核对五份固定原生运行资源；运行二进制、许可与对应源码完整发布。原生页面及模块 Worker 的同源 CSP 在 GET、HEAD、304 中保留。现有数据库、队列、身份及服务绑定在部署中继承，未重新迁移 Durable Objects。

## 实际验证

| 验证范围 | 本次结果 |
| --- | --- |
| 精确源提交的完整 GitHub CI | [48069877914](https://github.com/cxs503/TensorArchitect/actions/runs/48069877914)：发布策略、独立工程、实际 Blender 往返、完整 verify 全部通过；此分支的 publisher 跳过 |
| 本地完整发布 | 1,343 项 Node 测试通过，0 失败；14 项编译项目 Worker 检查通过 |
| 编译后的 Cloudflare 服务 | 私有配置 22 项、公开配置 46 项通过；公开配置含 20 项 Agent 准入检查 |
| 正式网址的设计工作台 | 17 项通过；18 个合成任务实际计算，48 份请求资产摘要吻合；95 次 GET/HEAD，无云工作区写入 |
| 实际下载的 CAD/BIM 包 | 235 个文件，58 张生产图、74 DXF、74 SVG、18 份计算书、1 个 IFC4；234 份清单摘要及 ZIP CRC 全通过 |
| 正式网址的 DWG 转换 | 21 项浏览器检查通过；四图元样例与58张生产图共59张实际转换并下载 |
| 上述59张 DWG 的独立读回 | 原生 LibreDWG + ezdxf 1,888 项通过；另551项档案与来源核对通过；失败图0 |
| 云端工作区写入、历史恢复、冲突及隔离 | 另建独立云环境的11项真实浏览器检查通过；测试 Worker 和专用数据库已删除 |

生产云写入验收没有执行：自动审批拒绝创建不可逐条删除的生产历史测试记录；没有改换渠道重试。生产 D1 只读核查确认对应测试时段新增合成工作区/历史为零。上述隔离测试不冒充生产库写入验证。详见 [生产验收记录](PRODUCTION_LIVE_ACCEPTANCE.md) 、[DWG 线上逐图验收](NATIVE_DWG_LIVE_V0191.md) 与 [DWG 范围及验证](NATIVE_DWG_WEB.md)。

## 发布身份

| 项目 | 值 |
| --- | --- |
| 应用版本 | `0.19.1` |
| 实际部署源 | `f32f436102e7b1f36b9d7018db8441ff152d3077`（[PR31](https://github.com/cxs503/TensorArchitect/pull/31) 已合并） |
| Release ID | `bd9d5ff5-b5c4-4db8-98db-1399bc6ef55d` |
| 部署清单 SHA-256 | `81cbce7f3115ffdad9c72d6bdeff8f9c37a406d81fa218ee393805d6b7099139` |
| 前台 Worker 版本 | `dfd02b44-3230-4d42-b8d4-b491b3a0f052` |
| Mission Worker 版本 | `884be8cc-63b4-4917-97e0-fe88a462a0b1` |
| 前台编译 SHA-256 | `164ca72d2002e4e27fe7802e7cef4e1657c283318e61e495c6c7baa88efd6a35` |
| Mission 编译 SHA-256 | `60c41991c518c22c02af9375bc3cb83fd4ed9183bef18946d37c546e79464c4e` |
| 核验后的静态资产 | 758 份 |

发布包、CI 暂存和 Worker 激活分别记录。后续主分支文档提交或公开 bundle 的产生，不自动表示该提交已替换上述生产版本；线上实际版本以 build-info 和云端部署回执为准。

## 当前仍未完成的工程交付范围

本次使用公共合成项目验收。尚未完成实际项目的全专业施工图深度及中国现行规范逐项合规验收。结构仍以已实现的线弹性框架、组合及有限截面校核为界；完整抗震、板壳/剪力墙、二阶效应、地基基础及商业结构引擎实接仍需推进。机电尚缺完整全年负荷模拟、短路/保护配合、消防水力及防排烟等体系化校核。全专业施工节点和实体 BIM 深度、原生 RVT/SKP 输出，以及接收 CAD 软件的字体与打印验收也未全部完成。

结果保持 `engineeringApproved: false` 和 `readyForConstruction: false`。计算输入、项目条件、规范适用性及专业复核完成后，才可推进对应正式施工成果。
