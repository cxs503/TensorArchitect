# 既有楼梯照片 → 参数化实体 → 同源复测图

## 本模块的任务

`photo-reconstruction.html` 是既有建筑照片重建的第一个专项工作台。首个类型为双跑折返楼梯。用户上传照片后，平台保存本机证据，登记照片部位与 SHA-256，再以明确来源的参数建立梯段、石材面层、中间平台、中央墙、栏杆与独立扶手。新照片不会直接被当成预设楼梯的识别结果。

这是照片约束的参数化复原与复测底稿。全部默认数字标记为 `assumed`。没有执行 SfM/MVS 摄影测量、相机配准、点云测绘或未知尺寸的准确恢复。`constructionReady` 和 `engineeringApproved` 始终为 false；不得由导入文件里的通过标志改变。结构配筋、锚固、焊缝、材料强度、完整支承及法定设计审签没有从照片推断。

## 首个照片案例的证据

用户提供的总览和平台视角支持双跑180°折返、中央实体分隔墙、连续倾斜底面、石材踏步、密竖杆栏杆及较低的独立扶手。两张尺照的背景为木格柜，与楼梯总览缺少共同定位特征，不能确认同一部位。约38–40 mm仅是某金属条可见面宽的照片候选，不作为整座楼梯的比例基准。另一尺照存在明显视差，不能把约7 cm的边缘投影当作净距。

公共源码不包含上传的原始照片。默认项目的证据索引仅记录观察说明；本机上传与SHA核对后才存在实际照片字节。项目JSON保存来源索引，原图在当前浏览器IndexedDB中保留；跨设备应另行保留原照片。私有导出可按明确照片目录加入证据附页。

## 同源参数与几何

0.16增加了[可调尺寸、可重复出图的施工图初稿图册](PHOTO_DRAWING_DRAFTS.md)：暂定尺寸可直接生成A3图纸，改参后保存新版并重新导出。新图册包含实际比例、图号、尺寸链、标高、节点索引和版本快照；旧复测视图及普通项目JSON仍保留兼容性。

`dist/core/photo-reconstruction.js` 在浏览器、Node及Agent工具中使用同一套实现。每个参数为 `{value,status,source,evidenceIds}`：

- `assumed`：显式建模假设，不能当作现场值。
- `photo-estimated`：照片读数候选，必须引用照片。
- `measured`：用户登记的测量值，必须引用部位已确认的测量记录；平台不声称独立到场复测。

模型坐标为毫米、右手系、Z向上。两跑踢面数量分别登记，踏高由总高差除以总踢面数计算；平台标高由第一跑踢面数推导。当前工具采用两跑相同踏高与踏深的模型约束，真实楼梯若存在非均匀级高、非平行梯段或异形平台，应增加适合的几何模块，不能强行套入。

网格保留语义对象ID、构件类型、参数引用及挤出轮廓。各视图、OBJ、DAE和DXF均从相同参数/模型生成。修改尺寸后重新出图，旧几何版本的复核标志失效。栏杆截面、板厚、连接位置仍是可编辑参考构造；复测图没有伪造锚栓或配筋详图。

## 真实视觉候选接口

`GET /api/photo-reconstruction/status` 报告当前是否配置视觉模型；`POST /api/photo-reconstruction/recognize` 接收最多6张 PNG/JPEG。每张上限512 KiB、最大边长4096像素，总请求流上限4 MiB。用户主动点击视觉识别才提交图片，默认的本机保存和建模不会上传照片。

接口复用现有 `SKETCH_VISION_MODEL` 和 Workers AI 绑定。照片文本和补充说明均作为不可信数据。图像哈希按收到的字节重新计算；压缩副本及原始文件哈希分别登记，原图哈希只由客户端声明，不冒充服务端校验。返回候选记录照片关系、观察、可直接辨认的数字及仍缺测量；没有标尺或可读尺寸标注时不使用常见值填充绝对尺寸。提供方返回也必须通过本地schema、引用、读数和数量检查。

候选不会自动覆盖项目。未配置、超时、拒识、错误JSON和不支持对象均如实失败或保留观察，不回退到演示模型。测试固定响应标为fixture；只有独立真实调用记录可以证明实际云端推理。

同源站点代理、服务间鉴权、访客Cookie、同源请求约束及现有公开计算额度继续生效。新增识别请求纳入既有计算额度，不创建无身份公开模型通道。没有新增生产数据库迁移。

## Agent工具

新增八项内置工具：`photo.stair.create`、`photo.stair.validate`、`photo.stair.mesh`、`photo.stair.review`、`photo.stair.export.svg`、`photo.stair.export.dxf`、`photo.stair.export.obj`、`photo.stair.export.dae`。

`photo.recognize` 为真实视觉接口适配；`photo.stair.export.rhino` 为本机执行器适配。登记工具不代表执行器在线。新的项目类型可以复用照片证据和文件交付机制，几何内核按实际对象扩展，不能把所有建筑照片都改写成楼梯。

## Rhino、SketchUp与PDF实际文件

先在工作台导出项目JSON。Node导出不需要模型服务：

```sh
node scripts/export-photo-reconstruction.mjs --project stair-input.json --out artifacts/photo-stair
```

本机原生模型与PDF：

```sh
python -m pip install -r docs/photo-reconstruction-requirements.txt
python scripts/export-photo-reconstruction.py --project stair-input.json --out artifacts/photo-stair --render --photos /absolute/local/photo-directory
```

`--render` 需要安装Blender，实际执行Cycles并输出可编辑 `.blend`、GLB及两张渲染。脚本失败会直接返回失败，不写假执行结果。未选择该参数时不会声称已经渲染。

3DM以毫米写入Rhino 7兼容格式，适合正交挤出的对象写成原生闭合Extrusion，剪切棱柱保留精确平面BRep。导出程序以独立网格检查封闭性与法向，回读3DM并检查对象数、闭合性、单位及边界。此验证不等于已在Rhino桌面程序打开。

DAE使用COLLADA 1.4.1，可通过SketchUp的 `文件 → 导入` 接收后另存SKP。未提供原生 `.skp` 也未声称运行SketchUp桌面。DXF以mm输出并由ezdxf实际审计；PDF为A3横版复测审阅册，按页适配、不声明固定打印比例。正式交付需由建筑师确定图框、比例、字体、CAD版本及各专业成果范围。

官方格式依据：

- [McNeel rhino3dm：几何与3DM读写](https://www.rhino3d.com/features/developer/rhino3dm/)
- [SketchUp：COLLADA 1.4.1导入](https://help.sketchup.com/en/sketchup/importing-and-exporting-collada-files)
- [SketchUp：CAD导入与单位](https://help.sketchup.com/en/sketchup/importing-and-exporting-cad-files)

## 验收与下一步输入

关键验收是两跑平台闭合、无退化/开口体、单位正确、尺寸修改传播、缺失来源不升级为实测、旧复核失效以及真实文件回读。实际执行结果应以对应的测试输出、导出回执与浏览器记录为准，不以本说明替代运行。

使此案例进入尺寸可信阶段至少需要：上下层及平台标高、两跑完整踢面数量、踏深/踏高/净宽、平台两向尺寸、墙厚与墙端位置。之后补栏杆高度/净距/完整截面、固定位置、板厚与底面资料。结构、锚固和施工做法仍需原图或独立深化。

用户提到第二案例但尚未给出材料。工作台允许建立新案例并登记照片；没有生成或声称已完成第二个案例。

本次本机浏览器实测记录见 `docs/photo-reconstruction-browser-qa.json`。可复现入口为 `tests/manual/photo-reconstruction-browser.mjs`，须提供仓库根目录、输出目录和本案例照片目录，并安装Playwright/Chromium或通过环境变量指定模块；该脚本不执行云端视觉。
