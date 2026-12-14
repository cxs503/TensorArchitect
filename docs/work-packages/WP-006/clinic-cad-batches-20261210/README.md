# 综合门诊 2C06 同版 CAD 分包与收件

对两次门诊建筑模型修订 r3、r4，以及从工作台实际取得的一份 r4 交付，各以完整生产 ZIP 和其自动生成的 cad-batches/cad-batch-001.zip 分别转换五张 DWG。六次实际浏览器操作均交付全部图纸，每组五对原生 DWG 字节完全一致。固定执行提交为 01a8a3f126491bccd7aa9842c260ec40531d3b5e。三份交付对应两次模型修订。[原建筑 IFC 与材料依据](../../WP-015/clinic-ceiling-material-20261210/README.md)

吊顶平面原生文件在追加两项批注并另存后，26 个原图元全部保留。三图按 1∶25 回算均为 10.924508397 m²；原建筑 IFC 几何独立值为 10.924508398 m²。两次模型修订中该房间均为同一矩形。门诊资料库从 r25 接续至 r37，独立收件重取原 IFC 和十二份引用。责任专业签认、实际项目 SKP 和纸质样张待取得。

## 复验

在三个子目录 r3、r4、received 中分别放置该次 production.zip，并从各自原包提取 cad-batches/cad-batch-001.zip 到同一子目录。convert.mjs 接收 dist 和总目录两个参数，使用本机 Chromium、Playwright 执行两种入口。check-source.mjs 接收总目录和仓库根目录，重算完整生产输入、任务绑定和图纸目录摘要。measure.py 接收总目录、独立 LibreDWG 程序目录、LibreCAD 可执行文件和 WP-015 的 clinic-basis.json；依赖 ezdxf、PyMuPDF、Shapely。输出的度量与历史回执可比，重跑时项目时间和 PDF 元数据可不同。

[同版摘要](origins.json) · [逐图 DWG、面积及回存实测](measurements.json) · [独立项目库收件](receiving.json)
