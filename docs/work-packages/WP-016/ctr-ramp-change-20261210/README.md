# Cannery Trail Residences 坡道墙变更 79

OpeningDesign / CTR 的公开住宅工程在 2019 年 11 月 2 日提出 W4 地下墙厚 10 in、W5 上墙厚 8 in 的配筋方案。11 月 5 日，项目议题转达总包意见，采用 12 in 现浇下墙承托预制板，上方过渡至 8 in。结构方确认修改基础和墙身详图。11 月 7 日、22 日的总包发图以及次年许可修订图均保留 12 / 8 in 的局部截面。[原始项目议题](https://github.com/OpeningDesign/CTR/issues/79) · [总包意见](https://github.com/OpeningDesign/CTR/issues/79#issuecomment-549903045) · [结构回复](https://github.com/OpeningDesign/CTR/issues/79#issuecomment-549911553)

发布的 11 月 7 日 DWG 来自 Git 提交 `6b44a73`，文件头 AC1027。平台原生 LibreDWG/WASM 0.15 回读原件，ezdxf 按原始定义点独立量取了 9 个尺寸。2D78 和 2D92 为 12、8 in。标准尺寸核对工具同样读出 9 项，另列 83 个未展开的块参照。PDF 原幅 42 × 30 in，详图 3 的比例为 1∶8。三份 S202 中相同截面的墙边线分别相距 108 和 72 PDF 点，与 CAD 尺寸一致。图号相同的历史版本通过日期和文件摘要区分。

在同一原生资料档案下建立两个稳定的 BIM 墙对象，每段按 1 m × 1 m 的墙面取样。每个资料版本都从同一版模型导出计量、IFC、SVG 及毫米制 DXF。W4 混凝土由 0.2540 增至 0.3048 m³/m²，上墙保持 0.2032 m³/m²。用 IfcOpenShell/OpenCASCADE 回读四版实体体积，独立读取 DXF 线段并核对资料包、复核版本和浏览器实际下载的原件。四版均使用同一个项目及两个 IFC GUID。总量、洞口扣减、承载力和钢筋工程量另需相应输入。

2020 年 8 月 3 日的州政府有条件批准函与目录属于同一事务 3311643。签章目录第 1 页列明 7 月 15 日版 S202。Poppler pdfsig 确认 SHA-256 签名覆盖完整两页目录，内容签名有效，核查日证书已过期。目录没有提供单张 S202 的密码学摘要。标注 8 月 4 日发给总包的文件于 8 月 10 日同批进入 Git。另存计算输入 `ramp_RCwalls_rev1/data.py` 仍写地下墙厚 10 in，折算并保留两位小数为 0.25 m。本次核查只证明历史审批的范围和单位墙面计量，12 in 墙的同版承载力计算、接收人实际签收以及对本次平台结果的责任专业签认仍待补。

## 复现

归档含公开原件、来源 URL、历史 Git 版本、四个独立可恢复的资料包、完整模型和独立读取结果。原件目录为 `source/`，四版应用输出在 `stages/a` 至 `stages/d`。将本目录的脚本放在同一目录，在已解压的证据包根目录运行。以下命令为核查与重新执行提供两个独立入口。

```sh
python scripts/verify.py .
node scripts/dwg.mjs /path/to/built/dist source/nov07-S202.dwg S202-readback.dxf dwg.json
python scripts/measure-source.py . > reference.json
node scripts/browser.mjs /path/to/built/dist . /path/to/new-stages
```

离线检查需要 Python、IfcOpenShell、PyMuPDF、ezdxf 及 Poppler 的 pdfsig。浏览器脚本从本版 dist 启动本机静态服务，使用 Playwright 与 Chromium，可通过 PLAYWRIGHT_MODULE 与 CHROMIUM_PATH 指定路径。既有资料包可由项目资料接收页的“恢复完整资料包 ZIP”入口导入。每一版的 model.json 可独立供模型接口重开。工作包 WP-007、WP-015、WP-016 对应 SCN-003、006、008、011 的限定范围。

原工程材料应注明 OpeningDesign / CTR 全体项目团队。项目 README 规定除另有标注外采用 CC BY-SA 4.0。复核图和改编内容沿用该许可。[项目许可](https://github.com/OpeningDesign/CTR/blob/8bd6f2a27715c863ff729457a2dc433de75b5005/README.md) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
