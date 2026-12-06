# 世界建筑 Blender 模型交付说明

资料核查日期：2026-12-06。适用范围：TensorArchitect 的 24 个世界建筑研究复原案例。

这套交付逐栋建立可编辑的 Blender 几何，表达建筑的主要轮廓、围护、楼层、结构特征和选取的代表性空间。网页中的三角网格直接导出自同一 Blender 场景，渲染图由该场景运行 Cycles 得到。原有的原创构成研究入口继续用于参数实验；本文件说明逐栋建筑研究复原的资料依据、文件结构和验证方法。

公开参数、估计几何和未建部分分别记录。模型的定位是建筑研究复原，`engineeringApproved` 与 `asBuilt` 均为 `false`，不能作为完整竣工 BIM、实测记录、施工图或工程签审成果。具体执行状态、对象数、三角面数、文件大小和验证结果以 [world-model-validation.json](world-model-validation.json)、各案例的 `manifest.json` 和 `validation.json` 为准。

## 1. 查看、切层与下载

[在线模型目录](https://tensorarchitect.chuxuesen.chatgpt.site/world.html)按案例展示渲染、三维模型、尺寸依据和来源。可以直接打开某个案例，例如 [劳力士学习中心](https://tensorarchitect.chuxuesen.chatgpt.site/world.html?case=rolex-learning-center)或[罗马万神殿](https://tensorarchitect.chuxuesen.chatgpt.site/world.html?case=pantheon-rome)。完整地址的规则是 `/world.html?case=<案例ID>`；所有 ID 见后文清单。在线可用版本以实际部署的页面和 `build-info.json` 为准。

- **真实渲染**：切换“主要视角”和“另一视角”；默认显示 JPG，“查看原图”打开 PNG。正式规格为每例两视角、每张 1280 × 896 像素、Cycles CPU、64 次采样上限。脚本启用自适应采样，64 并不表示每个像素必然使用相同采样数。
- **旋转实体模型**：拖动旋转，滚轮或加减按钮缩放；画布获得焦点后也可用方向键旋转、加减键缩放。“复位视角”恢复默认显示。
- **切层查看**：滑块按模型包围盒的世界 Z 高度裁去上方表面，用于查看内部关系。它是显示裁切，不自动识别建筑楼层，也不生成有封口、尺寸或专业标注的剖面图；下载的几何保持原样。
- **下载 Blender 模型**：保存该案例的 `.blend`，可继续编辑对象、集合、材质、相机和场景。文件内的 `READ_ME.txt`、建模脚本及来源 JSON 文本块记录其构成和证据。

浏览器优先使用 WebGL；没有 WebGL 时自动启用 Canvas 2D 兼容三维浏览，两条路径均读取并校验同一份实际网格。兼容路径逐面执行透视投影和高度裁切，仅略过当前视角下投影面积不足 0.35 CSS 平方像素的细面，并公开处理与显示计数；放大后重新计算这些面。兼容路径的透明与交叉遮挡使用深度排序近似，需核对细部或材料效果时可查看 Cycles 图或下载完整 `.blend`。鼠标、键盘、缩放、复位和案例切换保持相同操作。

浏览器显示保留了导出的几何，采用轻量材质与透明显示；其光照、玻璃表现与 Cycles 渲染不同。当前渲染也使用玻璃阴影的展示近似，图像亮度不能用作采光、能耗或材料性能的计算结果。

## 2. 每个案例交付哪些文件

正式资产放在 `examples/world-buildings/<案例ID>/`，每例保留以下八个文件。建模工作目录通常为 `artifacts/world-buildings/<案例ID>/`，具有相同的可复验文件集合。

| 文件 | 用途 |
|---|---|
| `<案例ID>.blend` | 可编辑的场景、米制单位、材质、两台相机、内嵌来源和脚本快照。 |
| `model.mesh.gz` | 同一场景经求值并三角化后的压缩网页几何，含位置、法线、颜色与不透明/透明顶点分界。 |
| `exterior.jpg` | 主要视角的网页展示图。 |
| `opposite.jpg` | 另一视角的网页展示图。 |
| `exterior.png` | 主要视角的 PNG 原图，也是独立复验的图像证据。 |
| `opposite.png` | 另一视角的 PNG 原图，也是独立复验的图像证据。 |
| `manifest.json` | 场景范围、建模说明、实际渲染参数、源文件哈希、文件长度及 SHA-256。 |
| `validation.json` | 独立重新打开已保存 `.blend` 后执行的检查与指标，绑定模型和验证器哈希。 |

文件名中的案例 ID 与网页参数、来源记录及模型头部一致。网页资源通过 `/world-assets/<案例ID>/<文件名>` 提供；完整目录和资产哈希记录在 [world-models.json](../dist/world-models.json)。只下载 `.blend` 即可编辑；要独立复验完整交付，应一并取得上述八个文件及对应仓库版本的验证脚本。

## 3. 资料、尺寸与几何的区别

建模依据分别存放在 [A 组来源记录](world-case-sources-a.json)、[B 组来源记录](world-case-sources-b.json)和 [C 组来源记录](world-case-sources-c.json)。每个案例都保留主来源链接、证据摘要、公开参数、估计部分和遗漏。下面的清单依据这三份记录及实际 builder 返回的模型说明整理。

“公开参数”表示所引用机构、运营方、设计方或研究资料明确给出的尺寸或数量，并不自动赋予其余几何测量精度。英尺换算出的较多小数仅表示单位换算。资料没有给出可核定尺寸时，清单直接标为估计；即使模型中具有具体数值，也不能把该数值写回原建筑事实。

部分来源只获得了机构页面的索引摘要，来源记录保留了这一限制，例如邱园的部分申遗资料和新古尔纳的大学研究图纸。未取得的图纸没有被当作逐点放样依据。照片和图纸用于查阅研究，没有作为第三方网格或纹理打包；亚历山大图书馆的外墙笔画、鹿特丹市场的内衬色板使用原创抽象表达。

### A 组：住宅、公共建筑与文化空间

| 案例 / ID | 已建特征 | 公开参数与估计的界线 | 明显遗漏与范围 |
|---|---|---|---|
| 萨伏伊别墅 `villa-savoye` | 独立架空柱、后退曲线底层、具有真实墙面空隙的带状窗、开放屋顶露台、坡道、螺旋楼梯、弧形日光浴屏墙。 | [勒·柯布西耶基金会](https://www.fondationlecorbusier.fr/en/work-architecture/achievements-villa-savoye-and-gardeners-lodge-poissy-france-1928-1931/)及运营方支持这些空间特征；21.5 × 19 × 9.27 米外包络、柱网、层高、窗格与室内划分均为估计。 | 门房、全部原装固定家具、实测场地和隐蔽构造；坡道与楼梯未按原图逐尺寸复刻。 |
| 流水别墅 `fallingwater` | 错位悬挑露台、砂岩核心与层理、红色框架和转角玻璃、通往溪流的踏步、客房与带顶连接、岩层溪流和静态瀑布。 | [Fallingwater 运营方](https://fallingwater.org/history/the-kaufmanns-fallingwater/designing-fallingwater/)支持平台、石核及临溪关系；主屋约 28 × 25 × 13.2 米、出挑长度、客房位置和河床为比例估计。 | 精确地形、悬挑配筋及加固系统、全部原装家具和房间；水景没有水动力模拟。 |
| 马赛居住单元 `unite-marseille` | 架空柱与转换层、独立楼板、深凹彩色阳台、内部街道、代表性家具、双层商业带、屋顶体育及幼儿活动设施。 | [基金会](https://www.fondationlecorbusier.fr/oeuvre-architecture/realisations-unite-dhabitation-marseille-france-1945-1952/)公开整体 135 × 24 × 56 米；37 个立面分格、17 层居住显示带、设施位置和样本户内布局是重建离散化与估计。 | 23 种原始户型的完整逐户复原、全部复式连接、管网与疏散合规计算。 |
| SESC 庞培亚文化体育中心 `sesc-pompeia` | 体育塔真实不规则孔洞、服务塔、四层斜向步桥、圆筒水塔、坡屋顶砖厂房、木平台和部分运动设施。 | [Sesc](https://portal.sescsp.org.br/online/artigo/compartilhar/13465_A%2BHISTORIA%2BDO%2BCONJUNTO%2BESPORTIVO%2BDO%2BSESC%2BPOMPEIA)支持双塔和四层连桥关系；体育塔 29 × 34 × 43.5 米、服务塔 13 × 27 × 48 米、水塔高 62 米及厂房排列均为估计。 | 厂房全部内部功能空间、真实河渠坐标、桥梁配筋及专业连接节点。 |
| 蓬皮杜中心 `centre-pompidou` | 14 榀钢门架、跨越展厅的桁架、168 个摇臂的几何表达、外置拉杆和交叉支撑、内侧玻璃、透明扶梯管与踏步、彩色管线和广场。 | [馆方结构资料](https://www.centrepompidou.fr/en/offre-aux-professionnels/enseignants/dossiers-ressources-sur-lart/larchitecture-du-centre-pompidou/structure-et-modules)给出 166 × 60 × 42 米、12.8 米门架间距、45 米主跨及 0.85 米柱径；摇臂外形、扶梯端点和管线路径为估计。166 米总长与 13 × 12.8 米之间的 0.4 米差异在来源说明中保留。 | 地下基础、完整设备系统、原构件制造模型及 2030 年改造方案。 |
| 悉尼歌剧院 `sydney-opera-house` | 两组主要镜像白壳与较小餐厅壳群、具厚度的解析球面、放射肋和面板缝、折面玻璃、基座台阶、选取的内厅舞台与坡形座席。 | [2017 年保护管理计划，书内 26–27 页](https://www.sydneyoperahouse.com/sites/default/files/collaborodam_assets/soh-cmp-interactive-1.pdf#page=21)给出共同球半径 246 英尺，模型取约 75 米；壳片裁切边界、支点、间距、约 123 × 184 × 6 米基座和座席为估计。 | 原 Yellow Book 精确放样坐标、完整后台与地下层、真实全部瓷砖和连接节点、声学内壳。 |
| 毕尔巴鄂古根海姆博物馆 `guggenheim-bilbao` | 独立非对称钛板曲面与接缝、石灰石展厅、折面玻璃中庭、三层组织、曲线步道、玻璃电梯井、临河雨棚与桥岸环境。 | [馆方](https://www.guggenheim-bilbao.eus/en/the-building/inside-the-museum)支持三层、中庭和材料关系；约 164 × 86 × 48 米范围、自由曲面控制点和展厅布局均为估计。馆方公布的建筑与展览面积不是本模型的面积验算结果。 | 原 CATIA 生产曲面和钢节点、全部 20 个展厅原平面、艺术品及公共雕塑、完整消防机电。 |
| 仙台媒体中心 `sendai-mediatheque` | 13 组变截面曲线钢管束、贯穿楼板的真实孔洞、选取管束中的楼梯及电梯、独立幕墙、南侧双层玻璃、书架与展墙。 | [运营方](https://www.smt.jp/info/about/character/)公开 13 组管束、地上 7 层和最大高 36.49 米；设计档案边长约 50 米。旧施工资料另列 34.8 米，保留阶段差异；管束坐标、层高及家具布局为估计。 | 地下两层、原蜂窝钢板和抗震构造、每层完整运营布置及设备管线。 |

### B 组：学习、交通、浴场与高层建筑

| 案例 / ID | 已建特征 | 公开参数与估计的界线 | 明显遗漏与范围 |
|---|---|---|---|
| 劳力士学习中心 `rolex-learning-center` | 连续起伏楼板与屋顶、14 个贯穿两者的真实庭院开口、庭院及外围玻璃、开放阅览桌与书架。 | [EPFL 研究文献](https://infoscience.epfl.ch/server/api/core/bitstreams/2007cc7c-16f8-458a-b780-10bfd86823b4/content)列 166 × 120 米平面及 14 个孔洞；庭院中心、椭圆近似轮廓、曲面高程、板厚和分格为估计。 | 原设计完整曲面控制网、全部服务房间与隔声包间、地下层和相邻校园建筑。 |
| TWA 航空中心 `twa-flight-center` | 四片混凝土翼形壳、分叉支撑、曲面玻璃、开放夹层、红色下沉休息区、两条具有内腔的管状通道。 | [运营方收录报道](https://www.twahotel.com/hotel-project-would-revive-embodiment-jet-age-kennedy-airport)列屋盖宽 310 英尺，换算为 94.488 米；该来源不是原施工图。壳形、分叉、进深及通道截面等均为估计。 | 范围为历史航站主厅和通道；完整机场卫星厅、后来两座酒店楼、全部室内细部与历史标识未包含。 |
| 瓦尔斯温泉浴场 `therme-vals` | 石质室体、横向层理、独立屋面与窄缝、真实池体及楼板开口、室外池、南向深洞口、露台和实体草坡。 | [7132 官方册](https://7132.com/media/rqvnkqir/7132-broschuere-spa.pdf)支持石英岩、窄缝及室内外池；约 57 × 39 × 5.3 米范围、15 个模型室体的数量布置、池形和层理尺度都列为研究估计。 | 完整原始浴池平面及房间名称对应、地下更衣与设备、酒店、原结构及管线。 |
| 亚历山大图书馆 `bibliotheca-alexandrina` | 倾斜圆盘、斜顶圆形石墙、真正穿透屋面的北向锯齿采光口、七级阅览台地、水景、球形天文馆、原创外墙笔画。 | [Snøhetta](https://www.snohetta.com/projects/bibliotheca-alexandrina)列直径 160 米、最高 32 米、地下 12 米和七级台地；屋面分格、具体坡面、台地边界、柱网、天文馆和水景位置为估计。 | 11 层全部房间与垂直交通、藏书系统及完整附馆、原墙面约 4000 字符的艺术排布、全部地下施工范围。 |
| 滨海湾金沙酒店与空中花园 `marina-bay-sands` | 三座双翼弧形塔楼、57 层楼板与幕墙、地面中庭、船形空中花园、泳池、66.5 米北端悬挑及屋顶植物。 | [Safdie Architects](https://www.safdiearchitects.com/projects/marina-bay-sands-hotel-and-skypark)支持三塔、57 层、悬挑和 151 米泳池；[运营方](https://www.marinabaysands.com/guides/exceptional-experiences/marina-bay-sands-architecture.html)列塔高约 191 米、SkyPark 约 200 米。340 米甲板总长、塔楼曲率、分格和庭园布置为估计。 | 商场、会展、赌场、剧场和艺术科学博物馆，全部客房、服务交通及结构悬挑计算。 |
| 香港汇丰总行大厦 `hsbc-hong-kong` | 八组四管钢桅杆、三段悬挂楼体、外露桁架与吊杆、侧置服务核、开放底层、扶梯及选取的屋顶设施。 | [HSBC 历史资料](https://history.hsbc.com/exhibitions/queens-road-a-unique-proposition)支持八组桅杆、三塔式体系及五个竖向区；主体三段高度 138/180/153 米、约 76 × 58 米范围、层距和节点为估计。 | 全部办公空间、金库与地下层、原装配节点、完整机电、精确杆件体系及日光反射计算。 |
| 索尔克研究所 `salk-institute` | 对称实验楼、交替的实验与设备层、Vierendeel 构架、折角书房塔、带真实窗洞的柚木屏、石灰华庭院与中央水渠。 | [运营方建筑导览](https://www.salk.edu/about/visiting-salk/virtual-architecture-tour/)列实验层约 245 × 65 英尺，换算为 74.676 × 19.812 米；模型层位、书房数量和轮廓、庭院水渠及地形为估计。 | 后续扩建、完整地下层与设备层管线、逐间实验室设备和全部功能分隔。 |
| 法古斯工厂 `fagus-factory` | 三层主楼、连续玻璃转角、后退支撑与黄赭砖柱、细窗框、五层仓库、生产附房和烟囱。 | [UNESCO / ICOMOS 评估](https://whc.unesco.org/archive/advisory_body_evaluation/1368.pdf)支持主楼三层、仓库五层及玻璃与砖的构成；主楼约 63 × 17 × 12.9 米、分格、附房位置及烟囱高度为估计。 | 完整遗产地十栋建筑及历次扩建精确总图、全套生产机械与内部房间、施工节点和测绘级砖缝。 |

金沙泳池的来源存在口径差异：模型采用设计方正文重复出现的 151 米，运营方资料使用约 150 米，设计方页面另有冲突文本。来源 JSON 保留此情况；这些文字不能替代泳池的现状测量。

### C 组：医疗、宗教、体育、温室与公共组群

| 案例 / ID | 已建特征 | 公开参数与估计的界线 | 明显遗漏与范围 |
|---|---|---|---|
| 帕伊米奥疗养院 `paimio-sanatorium` | 七层病房翼及楼板、分段真实开窗、单侧走廊与估计隔墙、七层开放日光阳台、屋顶弧形雨盖、斜接公共翼、楼梯、入口和烟囱。 | [Aalto 基金会](https://www.alvaraalto.fi/en/architecture/paimio-sanatorium/)提供早期空间组织；[运营方](https://paimiosanatorium.com/experiences/architectural-path-6/)支持七层日光翼。病房翼 92 × 12 米、3.45 米层高和约 34° 公共翼夹角为估计。 | 采用 1933 年开放阳台阶段；后期封闭阳台、手术扩建、职工住宅、逐室测绘、完整家具和设备未包含。 |
| 莲花寺 `lotus-temple` | 27 片独立外瓣、18 片独立内穹顶壳、开放入口、祈祷厅地面和支承、座席、九池及径向台阶。 | [印度提交的 UNESCO 预备名单资料](https://whc.unesco.org/en/tentativelists/5921/)区分三组九片外瓣与两组九片内壳，并列九入口、九水池及高逾 34 米；模型内瓣峰高 34.3 米、壳面、厚度及场地轮廓为估计。 | 原结构放样、配筋和石材节点、附属办公/图书馆/博物馆；未作壳体受力、采光或环境性能计算。预备名单资料不等于已列入世界遗产。 |
| 国家体育场（鸟巢） `beijing-national-stadium` | 三层开放看台与环廊、比赛场地和跑道、24 组复合桁架柱、交织箱形构件、中央开口屋盖和透明填充。 | [北京市资料](https://www.beijing.gov.cn/renwen/rwzyd/qxdw/shaozhcqychy/gjtyc/202309/t20230921_3263702.html)列 333 × 296 米、最高 69 米、三层看台；[设计方](https://www.herzogdemeuron.com/projects/226-national-stadium/)支持 24 组主桁架柱。节点坐标、截面、局部起伏和 46 排模型看台为估计。 | 精确座席总数、原钢节点及结构计算模型、包厢、地下层和全部服务房间。 |
| 邱园棕榈温室 `kew-palm-house` | 高中央厅、低两翼和弧形端部、独立铁肋与透明玻璃、9 米高廊道、两部螺旋楼梯、内部路径、选取植物和前池。 | [Kew](https://www.kew.org/kew-gardens/whats-in-the-gardens/palm-house)现行资料列屋顶 19 米；申遗资料约 20 米并列名义长 108 米、最大宽 30 米，另有 9 米廊道记录。模型取 19 米，铁肋、玻璃分格和植物布置为估计。 | 原铁节点、全部玻璃片与历史改动、完整植物藏品清单；前池、花坛与植物种类数量没有测绘精度。 |
| 鹿特丹拱廊市场 `markthal-rotterdam` | 可穿行的马蹄形住宅拱体、楼板与选取隔墙、玻璃及实板分格、透明拉索端墙、96 组摊位、原创彩色内衬。 | [MVRDV](https://www.mvrdv.com/news/248/markthal-rotterdam-opens-today)公开约 120 × 70 × 40 米；[项目资料](https://www.mvrdv.com/projects/115/markthal)列 96 个摊位/商铺及 228 套住宅。内拱 48 × 29 米、10 层模型楼板、分隔和模块为估计。 | 228 套原始户型、地下停车、结构节点和租户装修；未复制 Cornucopia 壁画，内衬使用原创抽象色板。 |
| 哈利法塔 `burj-khalifa` | Y 形三翼、25 级模型退台、160 张可编辑楼板、中央核心、玻璃幕墙、竖向翼片、达到 828 米的塔尖及选取的基座水景。 | [SOM](https://www.som.com/projects/burj-khalifa/)公开建筑高 828 米及三翼旋转退台原则；其事实栏列 160 层，正文另列 162 层。模型采用 160 张楼板，层位、退台轮廓和幕墙模块仍是估计。 | 原精确退台标高、核心筒墙体和节点、逐间酒店/住宅/办公布局、完整裙房、地下层及周边城区。 |
| 罗马万神殿 `pantheon-rome` | 中空圆厅、真实开放天窗、双层穹顶表面、140 块凹入藻井、外部阶梯环、16 根前廊柱、山花、开启铜门、室内柱式与地面。 | [意大利文化部](https://direzionemuseiroma.cultura.gov.it/pantheon/cenni-storici/)列内径与理论内高 43.30 米、天窗约 9 米、前廊 16 柱及铜门约 7.53 × 4.90 米；外鼓半径、壁厚、柱头、藻井深度及 5 × 28 模型分格属估计。 | 七个礼拜堂未全部在墙体中掏空；历代祭坛、雕塑、题铭、精确石材图案和历史构造未完整复原。 |
| 新古尔纳公共建筑组群 `new-gourna` | 清真寺开放院落、祈祷厅穹顶、方形转八角宣礼塔、汗馆（Khan）天井与桶拱房间、真实门洞、露天剧场与土色墙体。 | [UNESCO](https://www.unesco.org/en/articles/safeguarding-hassan-fathys-architectural-legacy-new-gourna)支持清真寺、汗馆与剧场的建筑身份；没有可核定的逐栋尺寸。清真寺约 30 × 28 米、汗馆约 34 × 31 米、九排剧场看台及三者相对位置全部为估计。 | **范围严格限于三个公共建筑，不是整个新古尔纳村。**其余住宅、市场、后续改建及实测总平面未包含，土拱细部也未逐构件对照完整档案。 |

## 4. 从源文件重新建模与渲染

以下命令在仓库根目录执行，要求 `blender` 可从命令行启动。脚本使用 Blender 自带的 `bpy` 与 NumPy；实际 Blender 版本写入各案例清单。Node 相关命令使用仓库配置的 Node 运行环境。

以劳力士学习中心为例，直接生成可编辑场景、网页网格及两张正式视角的 PNG/JPG：

```bash
blender --background --factory-startup --threads 3 --python-exit-code 1 \
  --python scripts/blender/build_world_cases.py -- \
  --case rolex-learning-center \
  --output artifacts/world-buildings \
  --width 1280 --samples 64 --threads 3 \
  --views exterior,opposite
```

脚本按案例 ID 选择 `world_cases_a.py`、`world_cases_b.py` 或 `world_cases_c.py` 中的独立 builder。米制场景在保存前嵌入来源快照，并导出实际求值后的三角网格。`--build-only` 适合检查建模，记录状态为已建模；它没有完成渲染交付。已有场景需要补渲时可加 `--reuse`，但当前四份场景定义文件的组合哈希必须与原清单一致，发生源变更时必须重建。

要顺序处理全部 24 个案例，可从独立案例目录读取 ID，无需预先存在 `world-models.json`：

```bash
set -euo pipefail
node --input-type=module -e \
  "import {ARCHITECTURE_CASES} from './dist/core/architecture-cases.js'; process.stdout.write(ARCHITECTURE_CASES.map(c=>c.id).join('\n')+'\n');" |
while IFS= read -r WORLD_CASE_ID; do
  blender --background --factory-startup --threads 3 --python-exit-code 1 \
    --python scripts/blender/build_world_cases.py -- \
    --case "$WORLD_CASE_ID" --output artifacts/world-buildings \
    --width 1280 --samples 64 --threads 3 --views exterior,opposite

  blender --background --factory-startup --threads 2 --python-exit-code 1 \
    --python scripts/blender/validate_world_scene.py -- \
    --case "$WORLD_CASE_ID" --input "artifacts/world-buildings/$WORLD_CASE_ID" \
    --require-current-sources --require-two-views
done
```

## 5. 独立打开 `.blend` 复验

验证器重新打开磁盘上已保存的 `.blend`，不调用 builder 重建，不保存或改写该模型；输出写入同目录的 `validation.json`。正式验收参数要求当前源一致且具备两视角：

```bash
blender --background --factory-startup --threads 2 --python-exit-code 1 \
  --python scripts/blender/validate_world_scene.py -- \
  --case rolex-learning-center \
  --input artifacts/world-buildings/rolex-learning-center \
  --require-current-sources --require-two-views
```

正式发布目录保留相同的八个文件，可以直接复验：

```bash
blender --background --factory-startup --threads 2 --python-exit-code 1 \
  --python scripts/blender/validate_world_scene.py -- \
  --case rolex-learning-center \
  --input examples/world-buildings/rolex-learning-center \
  --require-current-sources --require-two-views
```

检查内容包括保存文件的长度与哈希、案例身份和米制单位、相机及 Cycles 设置、内嵌源快照、对象与特征清单、实际求值后的坐标及非空几何、模型包围盒、两张渲染图的文件与尺寸，以及网页网格与保存场景的三角形内容。网格比对包含位置、法线与 RGBA，位置按 0.1 毫米量化生成顺序无关签名；这个比对精度用于检验两个输出是否一致，并不表示建筑复原具有 0.1 毫米测绘精度。

部分案例还有实际几何检查，例如劳力士中心 14 个庭院的垂直射线是否穿透屋面和楼板、万神殿天窗是否开放、莲花寺内外壳片数量、仙台 13 组管束以及哈利法塔楼板层位和塔尖高度。特征标签还必须对应求值后有内容的对象，不能只凭文字声明通过。

开放表面、相交装配和曲面极点的局部零面积三角形允许作为研究模型的一部分存在。验证器统计并按导出规则排除局部退化三角形；非有限坐标、完全退化对象、丢失的关键特征或与场景不一致的网页网格会失败。此检查验证文件与几何交付的一致性，不能替代历史精度审查、结构受力、消防、无障碍、声学或机电校核。

归档模型可使用同一验证器检查其内嵌快照；去掉 `--require-current-sources` 后，仓库源变更仍会报告，但不要求与归档版本相同。正式发布流程保留两个 `--require-...` 参数，并以非零退出码阻止失败交付继续进入打包。

## 6. 打包、源哈希与 CI 门禁

`sceneDefinitionSHA256` 是每个案例场景定义的组合 SHA-256：依次连接 `world_common.py`、`build_world_cases.py`、该组的 `world_cases_<组>.py`、该组 `world-case-sources-<组>.json` 的原始字节后计算。`manifest.sourceFiles` 同时保存四个单文件 SHA-256，`.blend` 文本块保留对应内容。修改某组 builder 或来源记录会改变该组场景定义；修改公共模块或主建模脚本会影响全部案例。

`.blend`、网页网格、PNG、JPG及 JSON 文件还有各自的文件哈希。独立验证记录同时绑定 `blendSHA256`、`sceneDefinitionSHA256` 和 `validatorSHA256`，防止把旧验证记录挂到新模型上。验证器源改变需要重新执行验证；模型源改变需要重建模型及其交付。

实际打包步骤如下：

```bash
node scripts/package-world-models.mjs --input=artifacts/world-buildings
```

打包程序要求每个案例已有渲染清单与独立验证记录，校对当前场景定义、验证状态、两视角、文件长度及 SHA-256，然后复制八个文件到 `examples/world-buildings/<ID>/`，生成 `dist/world-models.json` 和 `docs/world-model-validation.json`。默认 `assetRevision` 为 `pending`，用于准备资产；该值不能通过正式 Worker 构建。

将公开资产提交到公共仓库后，再把目录绑定到**确实含有这些文件、且远端可读取的 40 位 Git 提交 SHA**。只有在当前 `HEAD` 已是该资产提交时，下面命令中的 `git rev-parse HEAD` 才适用：

```bash
WORLD_ASSET_REVISION="$(git rev-parse HEAD)"
node scripts/package-world-models.mjs \
  --input=artifacts/world-buildings \
  --asset-revision="$WORLD_ASSET_REVISION"
node scripts/check-world-models.mjs
node scripts/build-worker.mjs
```

`assetRevision` 固定远端文件版本；它和场景定义哈希、运行时代码哈希是不同的记录。后续应用提交可以引用先前已经发布的资产提交，避免跟随会移动的分支名。

[check-world-models.mjs](../scripts/check-world-models.mjs)是 CI 的快速证据门禁：校对案例目录完整性、文件哈希与大小、当前建模源、验证器版本、逐项独立检查、网页压缩网格的真实内容标记与计数、两视角图像的像素尺寸和采样记录，并要求各案例具有独立的模型和渲染资产。缺失文件、过期来源、错误哈希、缺少视角或不一致记录都会使命令失败。正式图还必须有 [逐图审阅记录](world-visual-review.json)：24 例、48 图全部覆盖，无未解决阻塞，审阅哈希与本次交付的两张 JPG 完全一致；旧图的审阅结论不能沿用到重渲染的新图。

[专项几何复查](world-geometry-fixes-validation.json)保留两处实际缺陷的修复证据：流水别墅客房的五个承托采样点与水面相交检查，以及 SESC 的 192 个穿孔墙单元、1,536 个外角。可使用 `blender -b -t 3 --python scripts/blender/validate_world_geometry_fixes.py -- --input examples/world-buildings --output docs/world-geometry-fixes-validation.json` 重跑；检查只读取成品，不重新保存模型。

CI 的这一步读取已保留的证据，**不会重新执行 Blender 渲染，也不会把旧记录说成刚完成的渲染**。浏览器交互另由 `docs/world-browser-qa.json` 记录，发布程序按运行时 `sourceContentSHA256` 与目录 `catalogueSHA256` 匹配其适用版本。模型解析及资产代理的独立边界单测可运行：

```bash
node --test tests/world-models.test.mjs
```

## 7. 公开资产代理与源码 ZIP

生产 Worker 从已构建的清单生成资源白名单。上游只允许 `https://raw.githubusercontent.com/cxs503/TensorArchitect/<40位提交SHA>/examples/world-buildings/...` 中已声明的文件，不接受浏览器指定的下载目标、可移动分支、URL 用户名密码或跳转后的目标。每次实际下载按声明长度限制响应流，核验 SHA-256 后才返回；配置检查也在 HEAD 和 ETag/304 分支之前执行。

代理仅获取随仓库发布的公开模型资产，不向 GitHub 转发访问者的 `Authorization`、Cookie、站点身份或设计服务凭据。它拒绝上游重定向，对超长、缺失或校验失败的响应返回不可缓存的错误。网页端加载网格时再次校验压缩文件的 SHA-256，限制解压后大小，并检查案例 ID、顶点数量、数值、包围盒和三角面记录。

[远端资源实取记录](world-remote-assets-validation.json)对固定资产提交的全部 192 个文件执行实际 GET，并核对完整响应的字节数与 SHA-256。HEAD 成功只证明路由元数据可用，不能代替资产已经成功下载的证据。该网络检查由 `scripts/verify-world-assets-get.py` 独立执行；常规离线构建不重复下载，也不冒称本次已重新检查远端。

[source-archive.py](../scripts/source-archive.py)生成的源码 ZIP 包含建模脚本、来源文档、验证脚本、测试和平台代码，**不包含 `examples/world-buildings/` 中 24 个案例的二进制交付，也不包含 `.blend` 文件**。这样避免把相同大文件重复塞进源码包和静态 Worker。模型通过每例页面的“下载 Blender 模型”取得；渲染与记录可按该例文件清单逐一下载。公共 GitHub 仓库中的资产本身是公开文件，站点的账号访问范围不会把这些仓库文件变成私有资产。

使用完整仓库并备齐正式资产后，可运行 `node scripts/devserver.mjs`，从本地服务打开 `/world.html`；开发服务器把 `/world-assets/` 映射到本地 `examples/world-buildings/`。只解压源码 ZIP 时，需先逐例补齐资产或从包含的脚本重新建模、渲染、验证并打包。
