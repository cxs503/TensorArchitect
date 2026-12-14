# CTR 项目跨入口、旧格式迁移与关闭恢复

SCN-001 的两项条款已在同一套本机 Chromium 与 IndexedDB 环境复核。原工程资料来自 OpeningDesign/CTR 项目全体贡献者，固定提交 `8bd6f2a27715c863ff729457a2dc433de75b5005`，许可为 CC BY-SA 4.0。坡道墙 BIM 和南墙过梁计算输入属于该项目的不同部位。原工程文件、平台重建件及历史审查意见在资料档案中分别登记。

| 验收条款 | 实际操作及核对 |
| --- | --- |
| BIM 选中项目后进入专业设计、资料和成果 | 先恢复资料包 r54 并关联坡道墙 BIM r5。沿项目导航进入专业计算、校审、成果，重启后遍历六个区域。核对平台项目 ID、BIM 文档 ID、BIM 内容、资料档案修订 76 和资料源修订 54。 |
| 关闭后恢复及迁移 | 从已登记的过梁 JSON、XC 原始 CSV、资料档案和坡道墙 BIM 生成兼容格式工程工作区。保存后写入一条未应用的荷载分区备注。通过项目内迁移预览和确认，从已保存快照转入专业生产。关闭整个浏览器，使用同一配置目录和来源重新启动。重启与迁移均无人工搬运文件。 |

复核比较 53 份登记文件的实际字节与 SHA-256、22 条审阅记录、2 份资料区计算、CAD 约定、工程输入两次保存的历史及生产快照。兼容视图的两项数值检查分别覆盖 XC 原结果上下 1 N。生产工作区保留原检查和草稿，执行迁入的计算任务。重启后两个视图再次算得 266214.04225452704 N，XC 的 ELU02 梁端剪力为 266214.050162 N。项目重启前后的生产计算输入和结果摘要完全一致。历史通过状态不进入新计算。

登记的原始模型保留其源杆件对象标签。独立计算副本移除指向南墙过梁的标签，因为当前坡道墙 BIM 缺少该对应构件。未建立过梁与坡道墙的构件关联。兼容文件由本次验证生成，未取得项目团队早年使用 TensorArchitect 的历史文件。外部签审、其他设备或云服务恢复各自另行验收。

使用发布包附带的 r54 资料包、对应档案 JSON 与坡道墙 r5 模型运行。控制器需要 Node、Playwright 和 Chromium，全部页面由本机回环服务提供。脚本接受五个位置参数。

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs CHROMIUM_PATH=/usr/bin/chromium \
  node replay.mjs /path/to/dist received-project.zip model.json final-dossier.json replay-receipt.json
```

[browser.json](browser.json) · [replay.mjs](replay.mjs) · [项目来源](https://github.com/OpeningDesign/CTR/tree/8bd6f2a27715c863ff729457a2dc433de75b5005) · [许可](https://creativecommons.org/licenses/by-sa/4.0/)
