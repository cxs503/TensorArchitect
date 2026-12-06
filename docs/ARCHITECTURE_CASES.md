# 世界建筑案例与原创构成研究目录

版本：TensorArchitect v0.7.0（保留 v0.5 原创构成参数）。原建筑资料核查日期：2026-12-06。

本目录提供 24 个可继续设计的研究入口，覆盖六大洲、14 个主要功能族和 12 种构成策略。它是供任务书与方案探索使用的精选样本，不代表完整建筑史、建筑优劣排名，也不意味着 24 个案例能够覆盖平台的全部建筑类型。建筑类型完整谱系由 building-types.js 单独维护。

## 案例事实、构成练习与实体复原

1. **原建筑事实**：名称、地点、设计者、完成或使用阶段来自原运营方、建筑师或其基金会、国家文化机构、UNESCO、博物馆等直接来源。每条事实带 sourceIds；四个核心展示字段另以 fieldSources 绑定证据。sources 记录链接、来源性质、证据摘要和 checkedAt。
2. **设计研究解读**：summary、lessons、designPrompts 是平台提出的研究方向，不是建筑师的直接引语或已验证的性能结论。主 typeId 是平台为教学入口选定的功能索引；历史转用和混合功能通过事实与 tags 说明，不能据此推定原建筑面积配比。
3. **原创教学模型**：demo.parameters 全部是平台可编辑的教学假设。没有原 CAD、测绘、扫描或原结构模型；sourceDimensionsUsed 与 isOriginalBuildingModel 均为 false。外部来源只证明原建筑事实，不证明这些示意参数。

上述 `demo` 继续显示为 **原创构成研究 demo · 非原建筑 BIM**。每个案例同时链接新增的 [Blender 建筑研究复原](WORLD_BUILDING_MODELS.md)：具有独立可编辑场景、同源网页网格和两张实际渲染，逐项标明公开参数、估计部分与遗漏。构成练习的 `sourceDimensionsUsed: false` 不用于描述新的研究复原资产；后者以自己的来源记录和成品清单为准。目录不附带或再发布第三方照片、平面图、剖面图、原始网格和壁画，避免把参考研究混同为授权重建。

## 资料规则与日期处理

每个案例保留 1–2 个直接来源，当前共 36 个来源记录。checkedAt 表示本次查阅日期，不保证页面之后不会更新。重要事实分歧优先保留阶段与口径，不把设计、竣工、开放和修复日期合并成一个年份。year 只供排序，代表相关阶段的参考年，不能替代 completed 的完整表述。

- 流水别墅依运营方事实页记主屋施工 1936–1938 年、客房 1939 年，不用一个 1937 年代替所有建设阶段。
- SESC 庞培亚保留文化区 1982 年与体育区 1986 年；官方旧页面之间的具体月日不一致，本目录只采用可相互支持的阶段年份。
- 仙台媒体中心保留 2000 年 8 月竣工与 2001 年 1 月开馆。
- 悉尼歌剧院分别列 Utzon 与后续 Hall、Todd & Littlemore 团队的贡献。
- 滨海湾金沙以酒店与 SkyPark 为入口，保留设计方单项 2010 年与综合体 2011 年两个口径。
- 罗马万神殿采用意大利国家博物馆记录的约公元 118–125 年重建阶段；引用资料没有具名设计建筑师，不能把委建者哈德良直接填成建筑师。
- 新古尔纳的 1946–1952 年是 UNESCO 记录的设计与建设阶段，不表示总体规划全部实现。

## 案例索引与直接来源

| 案例 | 地点 | 设计者或团队 | 完成 / 阶段 | 主类型 | 原创策略 | 来源 |
|---|---|---|---|---|---|---|
| 萨伏伊别墅 / Villa Savoye | 法国 · 普瓦西 | Le Corbusier、Pierre Jeanneret | 1931 年夏交付 | `housing.detached` | `pilotis` | [1 · Fondation Le Corbusier · Villa Savoye, 1928–1931](https://www.fondationlecorbusier.fr/en/work-architecture/achievements-villa-savoye-and-gardeners-lodge-poissy-france-1928-1931/)；[2 · Centre des monuments nationaux · History of the Villa Savoye](https://www.villa-savoye.fr/en/discover/history-of-the-villa-savoye) |
| 流水别墅 / Fallingwater | 美国 · 宾夕法尼亚州 Mill Run | Frank Lloyd Wright | 主屋 1936–1938 年施工；客房 1939 年 | `housing.detached` | `terraces` | [1 · Western Pennsylvania Conservancy · Fallingwater Facts](https://fallingwater.org/media-resources/fallingwater-facts/) |
| 马赛居住单元 / Unité d’Habitation, Marseille | 法国 · 马赛 | Le Corbusier 工作室、André Wogenscky、ATBAT 团队 | 1952 年 10 月 14 日启用 | `housing.apartment` | `stack` | [1 · Fondation Le Corbusier · Unité d’habitation, Marseille](https://www.fondationlecorbusier.fr/oeuvre-architecture/realisations-unite-dhabitation-marseille-france-1945-1952/) |
| SESC 庞培亚文化体育中心 / SESC Pompéia | 巴西 · 圣保罗 | Lina Bo Bardi 及其团队 | 1982 年文化区启用；1986 年体育区启用 | `civic.community` | `bridge` | [1 · Sesc São Paulo · Você conhece a origem do Sesc Pompeia?](https://www.sescsp.org.br/voce-conhece-a-origem-do-sesc-pompeia/)；[2 · Sesc São Paulo · A história do Conjunto Esportivo](https://portal.sescsp.org.br/online/artigo/13465_A%2BHISTORIA%2BDO%2BCONJUNTO%2BESPORTIVO%2BDO%2BSESC%2BPOMPEIA) |
| 蓬皮杜中心 / Centre Pompidou | 法国 · 巴黎 | Renzo Piano、Richard Rogers、Gianfranco Franchini；Ove Arup 工程团队 | 1977 年 2 月 2 日向公众开放 | `culture.museum` | `bar` | [1 · Centre Pompidou · Architectes et ingénieurs](https://www.centrepompidou.fr/fr/offre-aux-professionnels/enseignants/dossiers-ressources-sur-lart/larchitecture-du-centre-pompidou/architectes-et-ingenieurs)；[2 · Centre Pompidou · Histoire du projet architectural](https://www.centrepompidou.fr/fr/pompidou-plus/magazine/article/de-pompidou-a-beaubourg-lhistoire-secrete-du-projet-de-renzo-piano-et-richard-rogers) |
| 悉尼歌剧院 / Sydney Opera House | 澳大利亚 · 悉尼 | Jørn Utzon；Hall、Todd & Littlemore 完成后续阶段，Peter Hall 负责设计 | 1973 年开放；第三阶段 1966–1973 年 | `culture.theatre` | `shells` | [1 · Sydney Opera House · Our story](https://www.sydneyoperahouse.com/our-story)；[2 · Sydney Opera House · Heritage Action Plan 2022](https://www.sydneyoperahouse.com/sites/default/files/collaborodam_assets/heritage-action-plan-2022-e-text.pdf) |
| 毕尔巴鄂古根海姆博物馆 / Guggenheim Museum Bilbao | 西班牙 · 毕尔巴鄂 | Frank O. Gehry 及协作团队 | 1993 年 10 月至 1997 年 10 月建造 | `culture.museum` | `cluster` | [1 · Guggenheim Museum Bilbao · The construction](https://www.guggenheim-bilbao.eus/en/the-building/the-construction) |
| 仙台媒体中心 / Sendai Mediatheque | 日本 · 仙台 | 伊东丰雄建筑设计事务所 | 2000 年 8 月竣工；2001 年 1 月开馆 | `culture.library` | `stack` | [1 · せんだいメディアテーク · 開館までの歩み](https://www.smt.jp/sp/info/about/step/)；[2 · MoMA · Toyo Ito, Mediatheque, Sendai, 1995–2001](https://www.moma.org/collection/works/1034) |
| 劳力士学习中心 / Rolex Learning Center | 瑞士 · 洛桑地区 EPFL 校园 | SANAA（妹岛和世、西泽立卫） | 2010 年 2 月 22 日开放 | `education.university` | `courtyard` | [1 · EPFL · Le Rolex Learning Center conçu par SANAA ouvre ses portes](https://actu.epfl.ch/news/le-rolex-learning-center-concu-par-sanaa-ouvre-ses/)；[2 · EPFL Living Archives · Higher Knowledge](https://livingarchives.epfl.ch/projects/6110/higher-knowledge-sanaas-rolex-learning-center-at-epfl-since-2010/) |
| TWA 航空中心 / TWA Flight Center | 美国 · 纽约 JFK 机场 | Eero Saarinen（原航空中心） | 原航空中心 1962 年；2019 年酒店阶段开放 | `transport.airport` | `shells` | [1 · TWA Hotel · Hotel overview](https://www.twahotel.com/hotel)；[2 · TWA Hotel · Connie Visits Times Square](https://www.twahotel.com/connie-airplane/times-square) |
| 瓦尔斯温泉浴场 / Therme Vals / 7132 Therme | 瑞士 · 瓦尔斯 | Peter Zumthor | 1996 年完成 | `hospitality.resort` | `cluster` | [1 · 7132 · Therme official brochure](https://7132.com/media/rqvnkqir/7132-broschuere-spa.pdf) |
| 亚历山大图书馆 / Bibliotheca Alexandrina | 埃及 · 亚历山大 | Snøhetta–Hamza Consortium | 2002 年 10 月完成 | `culture.library` | `ring` | [1 · Bibliotheca Alexandrina · Architecture for a Changing World](https://www.bibalex.org/Attachments/Publications/Files/Architecture_for__a_Change_World.pdf) |
| 滨海湾金沙酒店与空中花园 / Marina Bay Sands Hotel and SkyPark | 新加坡 · 滨海湾 | Safdie Architects；Aedas 执行建筑师 | 酒店与 SkyPark 2010 年；综合体资料列 2011 年 | `hospitality.hotel` | `bridge` | [1 · Safdie Architects · Marina Bay Sands — Hotel and SkyPark](https://www.safdiearchitects.com/projects/marina-bay-sands-hotel-and-skypark)；[2 · Safdie Architects · Marina Bay Sands Integrated Resort](https://www.safdiearchitects.com/projects/marina-bay-sands-integrated-resort) |
| 香港汇丰总行大厦 / HSBC Main Building, Hong Kong | 中国 · 香港中环 | Norman Foster 及其团队 | 1986 年正式开放 | `workplace.headquarters` | `atrium` | [1 · HSBC · Norman Foster revisits our Hong Kong HQ](https://www.hsbc.com/news-and-views/news/hsbc-news-archive/back-to-the-future)；[2 · MoMA · Norman Foster, Hong Kong and Shanghai Bank](https://www.moma.org/collection/works/361) |
| 索尔克研究所 / Salk Institute for Biological Studies | 美国 · 加利福尼亚州拉霍亚 | Louis I. Kahn | 1965 年开放 | `research.laboratory` | `courtyard` | [1 · Salk Institute · Virtual Architecture Tour](https://www.salk.edu/about/visiting-salk/virtual-architecture-tour/)；[2 · Salk Institute · About Salk Architecture](https://www.salk.edu/about/about-salk-architecture/) |
| 法古斯工厂 / Fagus Factory in Alfeld | 德国 · 阿尔费尔德 | Walter Gropius、Adolf Meyer；承接 Eduard Werner 初始布局 | 1911–1913 年首期；后续建设至 1925 年 | `industry.factory` | `shed` | [1 · UNESCO / ICOMOS · Fagus Factory evaluation](https://whc.unesco.org/archive/advisory_body_evaluation/1368.pdf) |
| 帕伊米奥疗养院 / Paimio Sanatorium | 芬兰 · 帕伊米奥 | Alvar Aalto、Aino Aalto | 1933 年完成 | `healthcare.rehabilitation` | `bar` | [1 · Alvar Aalto Foundation · Paimio Sanatorium](https://www.alvaraalto.fi/en/architecture/paimio-sanatorium/) |
| 莲花寺（巴哈伊灵曦堂） / Lotus Temple / Bahá’í House of Worship | 印度 · 新德里 | Fariborz Sahba | 1987 年 1 月 1 日向公众开放 | `sacred.temple` | `shells` | [1 · Bahá’í World News Service · In the shadow of the lotus](https://news.bahai.org/story/611/in-shadow-lotus-peace-calm-prevail) |
| 国家体育场（鸟巢） / Beijing National Stadium | 中国 · 北京 | Herzog & de Meuron、中国建筑设计研究院、Arup 设计联合体 | 2003–2008 年建设 | `sport.stadium` | `ring` | [1 · Herzog & de Meuron · 226 National Stadium](https://www.herzogdemeuron.com/projects/226-national-stadium/) |
| 邱园棕榈温室 / Palm House, Kew | 英国 · 伦敦邱园 | Decimus Burton（建筑设计）、Richard Turner（铁构工程与建造） | 1844–1848 年建造；1848 年开放 | `agriculture.greenhouse` | `shed` | [1 · Royal Botanic Gardens, Kew · Palm House](https://www.kew.org/kew-gardens/whats-in-the-gardens/palm-house) |
| 鹿特丹拱廊市场 / Markthal Rotterdam | 荷兰 · 鹿特丹 | MVRDV（Winy Maas、Jacob van Rijs、Nathalie de Vries） | 项目阶段 2004–2014 年；2014 年建成 | `retail.market` | `atrium` | [1 · MVRDV · Markthal](https://www.mvrdv.com/projects/115/markthal)；[2 · MVRDV · General Portfolio, Markthal](https://mvrdv.com/media/uploads/MVRDV_Portfolio_General_LQ.pdf) |
| 哈利法塔 / Burj Khalifa | 阿联酋 · 迪拜 | SOM；Adrian Smith 为设计合伙人 | 2010 年完成 | `workplace.tower` | `tower` | [1 · SOM · Burj Khalifa](https://www.som.com/projects/burj-khalifa/)；[2 · Adrian Smith + Gordon Gill Architecture · Burj Khalifa](https://www.smithgill.com/work/burj_khalifa/) |
| 罗马万神殿 / Pantheon / Basilica of Santa Maria ad Martyres | 意大利 · 罗马 | 所引官方资料未具名；现存主体属哈德良时期重建 | 现存主体约公元 118–125 年重建；609 年转为教堂 | `sacred.church` | `ring` | [1 · Italian Ministry of Culture · Pantheon historical background](https://direzionemuseiroma.cultura.gov.it/en/pantheon/historical-background/) |
| 新古尔纳村 / New Gourna Village | 埃及 · 卢克索尼罗河西岸 | Hassan Fathy | UNESCO 记录设计与建设阶段为 1946–1952 年 | `housing.courtyard` | `courtyard` | [1 · UNESCO · Safeguarding Hassan Fathy’s New Gourna Village](https://whc.unesco.org/en/activities/637/) |

## 12 种教学策略

策略指平台生成的原创构成练习，不是对原建筑准确形态、结构类型或实际屋顶类型的认定。例如 Fagus 与邱园使用 shed 练习重复跨，并不声称原建筑采用本示意的锯齿屋面。

| 稳定策略 ID | 教学构成 | 可比较的设计问题 |
|---|---|---|
| `courtyard` | 庭院围合 | 比较内外、共享与私密、采光与通行 |
| `pilotis` | 底层架空 | 比较地面连续性、支撑和上部体量 |
| `terraces` | 叠台退让 | 比较不同高度的室外平台与体量退让 |
| `cluster` | 多块体聚合 | 比较不同尺度的功能块与间隙 |
| `stack` | 楼层叠合 | 比较重复、错动与共享层 |
| `tower` | 塔楼收分 | 比较基座、竖向组织与顶部变化 |
| `bridge` | 体量连桥 | 比较分散功能之间的高位连接 |
| `shells` | 屋顶群 | 比较大空间覆盖与共享基座 |
| `atrium` | 有顶中庭 | 比较内部共享空间与外围功能 |
| `shed` | 重复生产跨 | 比较工业或温室的重复跨与采光 |
| `ring` | 环形组织 | 比较中心、外围环带和集中空间 |
| `bar` | 平行长条 | 比较线性功能、分翼和横向联系 |

## 参数与继续设计

所有案例共用七个参数，尺寸单位为米；rotation 单位为度；levels 是教学层数；voidRatio 是策略使用的相对空隙参数，不能当作通用实际空隙面积比。spacing 的意义随策略变化。具体生成器对各参数的使用由 architecture-massing.js 说明。

| 参数 | 含义与边界 |
|---|---|
| width / depth / height | 原创研究体量的宽、深、高；与原建筑没有尺寸对应关系。 |
| levels | 用于研究叠层或构成密度，不能直接推导法定建筑面积、原建筑楼层数或容量。 |
| voidRatio | 庭院、环带、退让等形体的相对参数，不等于已经验算的采光率或通风率。 |
| spacing | 元素间距的研究参数，不是结构柱距、抗震缝或消防间距结论。 |
| rotation | 相对研究坐标的转角，不是原址测量方位。 |

建议流程：选择建筑类型与真实需求 → 查看案例事实和设计解读 → 新建独立构成研究 → 编辑参数并比较方案 → 保存研究记录 → 按任务书转换为可编辑空间草案 → 继续处理场地、房间、墙门窗及工程校核。原始案例数据深冻结；所有修改必须进入新的研究或项目，不能覆写引文与历史事实。

当前“转建筑草案”按研究体量的矩形外包络生成空间草案。环形、壳形、退台、架空和连桥关系不会因此自动变成同形 BIM；原构成研究应同时保留。外包络面积不是建筑面积，几何示意不包含真实结构、机电、消防、声学、无障碍或法定指标审查。

## 每个入口可继续提出什么问题

### 萨伏伊别墅 — villa-savoye

以架空体量与连续游览路径研究住宅、地面和屋顶的关系。

**可学习原则（平台解读）**

- 把地面公共性与上部居住私密性分层组织。
- 把移动中的视线与空间转换作为设计对象。
- 分别研究结构网格、围护开口和屋顶活动，而非只复制白色外观。

**拓展任务**

- 换成湿热气候，架空层与遮阳如何共同工作？
- 坡道的空间体验如何满足实际无障碍坡度及场地长度？
- 屋顶花园的使用、排水和维护如何写进任务书？

**示意参数**：`{"width":36,"depth":30,"height":12,"levels":3,"voidRatio":0.28,"spacing":6,"rotation":0}`。抽象为架空支撑、上部盒体与屋顶空隙；不复原原建筑平面、坡道或柱网。

### 流水别墅 — fallingwater

用水平平台与垂直支点之间的张力，研究住宅怎样回应自然场地。

**可学习原则（平台解读）**

- 先识别地形、水体与保留自然要素，再布置可居住平台。
- 让水平展开和垂直支撑形成可读的空间秩序。
- 悬挑意图必须同时转化为结构变形、耐久性和维护问题。

**拓展任务**

- 场地敏感边界如何约束露台与基础的位置？
- 减少悬挑长度后能否保留同样的空间层次？
- 如何在维护成本与景观视野之间比较方案？

**示意参数**：`{"width":48,"depth":36,"height":16,"levels":4,"voidRatio":0.22,"spacing":5,"rotation":-8}`。叠台与退让属于原创组合；不包含原址瀑布测绘，也不表示悬挑已经完成结构计算。

### 马赛居住单元 — unite-marseille

以重复居住单元与共享服务的叠合，研究高密度社区的公共生活。

**可学习原则（平台解读）**

- 同时处理单户独立性、邻里交往和整栋共享服务。
- 用可重复单元建立秩序，再给公共功能留出例外。
- 把屋顶与架空地面纳入完整的公共空间系统。

**拓展任务**

- 哪些共享服务真正符合目标居民的日常需求？
- 复式单元与无障碍单元怎样在同一结构中组合？
- 公共活动层如何处理声学、安防和独立疏散？

**示意参数**：`{"width":84,"depth":30,"height":48,"levels":12,"voidRatio":0.2,"spacing":5,"rotation":0}`。重复层与公共空隙是原创构成；不复刻原建筑套型、内部街道层位或实际层数。

### SESC 庞培亚文化体育中心 — sesc-pompeia

把既有工厂、新增体量与开放的社区活动组织成可共同使用的场所。

**可学习原则（平台解读）**

- 把已有结构和使用痕迹视为设计资源。
- 通过连桥与共享地面把分散功能编成公共网络。
- 让文化、运动和日常相遇互相支持，而非依靠单一展厅。

**拓展任务**

- 现有厂房中哪些构件应保留、修复或替换？
- 新旧建筑之间如何安排清晰的无障碍路径？
- 夜间开放的体育部分如何独立运行？

**示意参数**：`{"width":72,"depth":48,"height":32,"levels":8,"voidRatio":0.35,"spacing":10,"rotation":0}`。块体与连桥是新的参数化练习；未导入旧厂房结构、桥梁节点或现状测绘。

### 蓬皮杜中心 — centre-pompidou

以开放楼层、外部服务体系和城市前场，研究文化设施的可变性。

**可学习原则（平台解读）**

- 将长寿命结构与可变化的展陈系统区分。
- 把服务、交通和展览空间的关系显露为可讨论的设计。
- 同时设计馆内活动与进入建筑之前的城市公共空间。

**拓展任务**

- 展厅净跨与机电可替换性需要怎样的结构策略？
- 公共交通流线是否能独立于售票展区开放？
- 外露设备如何处理维护、噪声和气候作用？

**示意参数**：`{"width":96,"depth":48,"height":28,"levels":7,"voidRatio":0.18,"spacing":6,"rotation":0}`。长条展览块体用于研究服务带与公共前场；没有重建原建筑外露管线和钢结构。

### 悉尼歌剧院 — sydney-opera-house

将屋顶群、承载表演功能的基座和滨水步行空间一起研究。

**可学习原则（平台解读）**

- 用共同的几何规则约束复杂屋顶群。
- 使基座同时承载功能组织和公共到达体验。
- 把建筑形象、声学空间和后台物流分别落实为需求。

**拓展任务**

- 外部壳形如何与独立声学内厅协调？
- 多个剧场的观众、演员和货运流线怎样分离？
- 滨水前场的公众通行如何保持连续？

**示意参数**：`{"width":108,"depth":72,"height":32,"levels":3,"voidRatio":0.28,"spacing":9,"rotation":0}`。壳形是平台原创的示意屋顶群；并非 Utzon 球面分割复原，不具备壳体受力与声学结果。

### 毕尔巴鄂古根海姆博物馆 — guggenheim-bilbao

研究不同尺度的展览体量如何聚合，并与滨水公共空间建立联系。

**可学习原则（平台解读）**

- 先形成展厅尺度和相邻关系，再比较外部体量。
- 把材料反射、曲率和城市视角作为共同的美学变量。
- 复杂形体需要可追踪的数字几何与制造协作。

**拓展任务**

- 规则展厅与自由体量如何共享同一交通骨架？
- 艺术品运输与公共参观能否保持独立？
- 减少曲面种类后能否保留体量节奏？

**示意参数**：`{"width":90,"depth":66,"height":28,"levels":4,"voidRatio":0.3,"spacing":8,"rotation":12}`。以原创多块体聚合代替原建筑复杂曲面；不复用受保护的外壳网格、构件数据或展厅图纸。

### 仙台媒体中心 — sendai-mediatheque

通过水平楼板和贯穿楼层的组织要素，研究可变化的公共文化空间。

**可学习原则（平台解读）**

- 使结构、服务与空间边界形成协调而可辨认的层次。
- 开放平面仍需组织安静、交流、展览和服务之间的关系。
- 把未来媒体和运营变化作为初始设计条件。

**拓展任务**

- 哪些空间必须声学隔离，哪些可保持开放？
- 贯穿楼层的构件怎样兼顾结构和设备维护？
- 图书、展览和活动流线如何允许独立开放？

**示意参数**：`{"width":48,"depth":48,"height":28,"levels":7,"voidRatio":0.22,"spacing":6,"rotation":0}`。堆叠楼板研究不复原原建筑结构管束；结构与机电路径仍需独立设计。

### 劳力士学习中心 — rolex-learning-center

以内部庭院和连续学习场所，研究安静学习、交流和公共服务的共存。

**可学习原则（平台解读）**

- 用庭院、光线和地形变化划分活动，而非只依赖隔墙。
- 连续空间仍应保留声学和注意力的梯度。
- 把公共可达性与校园专用需求同时纳入运营策略。

**拓展任务**

- 平整无障碍路径如何穿过有高差的空间？
- 不同学习方式需要多大程度的声学分隔？
- 庭院位置如何兼顾采光、导向和可使用室外空间？

**示意参数**：`{"width":96,"depth":72,"height":12,"levels":2,"voidRatio":0.42,"spacing":8,"rotation":0}`。以平直体量中的庭院进行原创练习；没有复原原建筑起伏楼板或曲面结构。

### TWA 航空中心 — twa-flight-center

用跨越空间的屋顶与汇聚流线，研究交通建筑的到达感及改造潜力。

**可学习原则（平台解读）**

- 让路径汇聚和分流成为空间构成的出发点。
- 把历史空间的识别性与新增功能的适应性区分处理。
- 对大空间同时检验导向、声环境和运营边界。

**拓展任务**

- 原有大厅转成公共接待空间后，哪些路径需要改变？
- 新增客房体量怎样控制对历史主体的影响？
- 屋顶形态如何兼顾排水、检修和维护？

**示意参数**：`{"width":84,"depth":60,"height":24,"levels":2,"voidRatio":0.3,"spacing":8,"rotation":-6}`。仅研究屋顶覆盖与路径汇聚；不模拟当前机场流程，也不复原 Saarinen 的壳体。

### 瓦尔斯温泉浴场 — therme-vals

围绕石、水和受控制的光线，研究身体尺度下的空间序列。

**可学习原则（平台解读）**

- 用材料触感、光线和声响建立可体验的空间差异。
- 围绕移动、停留和私密程度安排房间序列。
- 材料美学需要与潮湿环境的耐久性一起设计。

**拓展任务**

- 明暗变化是否保留清晰、安全的导向？
- 公共浴池与私密休息空间如何形成合理梯度？
- 防水、清洁和设备检修如何融入材料细部？

**示意参数**：`{"width":54,"depth":42,"height":10,"levels":1,"voidRatio":0.24,"spacing":4,"rotation":0}`。独立块体和间隙形成原创空间序列；未复原浴池尺寸、原址地形或防水构造。

### 亚历山大图书馆 — bibliotheca-alexandrina

围绕共享知识场所与整体几何秩序，研究大型图书馆的空间辨识性。

**可学习原则（平台解读）**

- 为复杂知识服务建立容易识别的公共核心。
- 整体形体应与阅览空间、光线和人流协同。
- 让文化象征对应实际可进入、可使用的公共服务。

**拓展任务**

- 馆藏、阅览、活动和后勤怎样分区而保持联系？
- 大体量深处如何获得合适的采光与眩光控制？
- 公共活动增加时，安静学习空间如何不受干扰？

**示意参数**：`{"width":90,"depth":90,"height":28,"levels":4,"voidRatio":0.25,"spacing":8,"rotation":0}`。原创环形示意只研究集中与环绕关系；不重建原建筑倾斜圆盘、阅览厅或外墙文字。

### 滨海湾金沙酒店与空中花园 — marina-bay-sands

以地面网络、多个塔楼和高位共享空间研究综合体的连接关系。

**可学习原则（平台解读）**

- 把高位公共空间与地面公共通路一起规划。
- 通过清楚的交通骨架组织复杂混合功能。
- 多塔连接必须同时考虑结构位移、疏散与独立运营。

**拓展任务**

- 空中公共层面向哪些人群，如何管理进入？
- 塔楼之间是否需要允许独立位移的连接？
- 酒店、会展和商业客流在高峰时怎样分配？

**示意参数**：`{"width":108,"depth":48,"height":80,"levels":20,"voidRatio":0.4,"spacing":12,"rotation":0}`。三维连桥练习使用原创高度、塔间距和平台尺度，不采用原项目塔楼层数或 SkyPark 尺寸。

### 香港汇丰总行大厦 — hsbc-hong-kong

用中庭、外显承重体系和公共地面研究办公建筑的开放性。

**可学习原则（平台解读）**

- 将采光、公共交通与办公楼层组织成连续空间。
- 让结构与服务系统支持楼层的长期灵活使用。
- 把地面开放性转换为具体的城市通行和运营安排。

**拓展任务**

- 中庭对采光、烟控和声学分别提出什么要求？
- 办公层怎样允许分租与未来调整？
- 公共地面与安保控制线应在哪里相交？

**示意参数**：`{"width":60,"depth":48,"height":72,"levels":18,"voidRatio":0.3,"spacing":8,"rotation":0}`。中庭块体是原创组织研究；不复原悬挂结构、银行工艺或安保系统。

### 索尔克研究所 — salk-institute

通过成对实验楼与中央开放空间，研究精密科研和共同场所的关系。

**可学习原则（平台解读）**

- 在实验空间与服务基础设施之间建立可维护的关系。
- 让共享外部空间成为专业工作之外的交流场所。
- 以克制的材料和比例组织视觉焦点与远景。

**拓展任务**

- 实验室分级、设备和污染控制怎样决定平面？
- 设备检修是否可以避免打断实验活动？
- 共享庭院如何回应当地日照、风和使用时间？

**示意参数**：`{"width":96,"depth":72,"height":24,"levels":6,"voidRatio":0.4,"spacing":10,"rotation":0}`。原创围合示意不等于原建筑两翼布局；没有生物安全级别或实验室工艺设计。

### 法古斯工厂 — fagus-factory

从生产、仓储和运输的关系出发，研究工业建筑的秩序与日光。

**可学习原则（平台解读）**

- 将生产流程转化为清晰的功能相邻与运输关系。
- 日光与工作环境品质可成为工业建筑的美学基础。
- 把未来工艺变化和已有建筑保护一起纳入设计。

**拓展任务**

- 人流、原料、成品和废料怎样避免交叉？
- 采光策略怎样同时控制眩光与热负荷？
- 设备更新时哪些结构与空间需要保留余量？

**示意参数**：`{"width":108,"depth":60,"height":16,"levels":2,"voidRatio":0.18,"spacing":6,"rotation":0}`。生产跨与采光屋顶是原创厂房练习；不声称原工厂采用本 demo 的屋顶类型或柱距。

### 帕伊米奥疗养院 — paimio-sanatorium

以使用者的感官和日常活动为起点，研究医疗空间从总体到细部的连续设计。

**可学习原则（平台解读）**

- 从卧床、行走和停留的真实视角检验空间品质。
- 功能分翼要同时支持照护、后勤和安静休养。
- 颜色、光线和家具应与建筑组织形成整体。

**拓展任务**

- 当代患者与照护流程要求哪些重新设计？
- 医患、洁污和后勤路径怎样组织？
- 房间声学、眩光与可维护表面如何共同优化？

**示意参数**：`{"width":96,"depth":36,"height":24,"levels":6,"voidRatio":0.2,"spacing":8,"rotation":-8}`。长条与分翼意图用于原创练习；历史疗养院不是当代医院规范或感染控制模板。

### 莲花寺（巴哈伊灵曦堂） — lotus-temple

以围绕共享中心的屋顶群，研究宗教空间的集合、象征与安静。

**可学习原则（平台解读）**

- 使象征形式对应实际的集会、进入和安静体验。
- 通过重复单元的变化建立整体秩序。
- 共享中心应同时回应声学、气候与人群组织。

**拓展任务**

- 到达礼拜空间之前需要怎样的过渡序列？
- 中心大空间如何平衡自然通风和声学？
- 宗教与地方文化的含义如何由使用者共同定义？

**示意参数**：`{"width":66,"depth":66,"height":30,"levels":2,"voidRatio":0.28,"spacing":6,"rotation":0}`。原创屋顶群不复刻莲花花瓣数量、几何或礼拜仪轨；需由真实使用群体定义空间要求。

### 国家体育场（鸟巢） — beijing-national-stadium

围绕看台、外部环带和赛后城市生活，研究大型体育建筑的公共性。

**可学习原则（平台解读）**

- 把赛时容量与日常城市使用放在同一任务书中。
- 分别组织比赛核心、看台、环廊与外围集散。
- 结构表达需要与可建造的构件体系及节点协调。

**拓展任务**

- 大型活动前后的人群峰值如何被场地承接？
- 日常开放哪些区域能支持持续运营？
- 环廊宽度、无障碍席位和疏散分区怎样确定？

**示意参数**：`{"width":120,"depth":96,"height":32,"levels":4,"voidRatio":0.44,"spacing":10,"rotation":0}`。环形体量仅研究围合与外部集散；没有复原钢结构编织，也不含看台视线和人群疏散计算。

### 邱园棕榈温室 — kew-palm-house

从植物、光线和环境控制的需求出发，研究轻质大空间的建筑表达。

**可学习原则（平台解读）**

- 让生物需求决定围护、内部高度和环境分区。
- 结构重复单元可以同时形成施工秩序和视觉节奏。
- 把游客体验与研究、养护动线协调起来。

**拓展任务**

- 目标植物群落需要哪些温湿度与光照分区？
- 温室夏季过热与冬季热损失怎样平衡？
- 结构和玻璃维护是否可以避开敏感种植区？

**示意参数**：`{"width":90,"depth":36,"height":20,"levels":1,"voidRatio":0.15,"spacing":6,"rotation":0}`。以原创重复跨与采光屋面研究温室；形体不还原原建筑曲线，环境参数须另行输入。

### 鹿特丹拱廊市场 — markthal-rotterdam

通过市场大厅与外围居住体量的相互嵌合，研究商业和城市日常生活。

**可学习原则（平台解读）**

- 用共享公共空间组织混合功能的协同关系。
- 将商业活力与住宅私密、安静需求同时验证。
- 连接街道的大厅应具有明确的开放时间和管理方式。

**拓展任务**

- 餐饮排气、配送与住宅入口怎样避免干扰？
- 市场结束营业后，公共通路是否继续开放？
- 住宅采光和私密性如何在大空间外围得到保证？

**示意参数**：`{"width":96,"depth":66,"height":36,"levels":9,"voidRatio":0.42,"spacing":8,"rotation":0}`。原创中庭块体研究市场与居住关系；不复原拱形住宅结构、艺术壁画或市场摊位。

### 哈利法塔 — burj-khalifa

以逐级收分的塔楼研究超高层的竖向组织和形体变化。

**可学习原则（平台解读）**

- 把高度变化与竖向交通、设备分区及结构需求共同研究。
- 收分与体量节奏应服务于可验证的性能假设。
- 混合功能需要明确的垂直分区和独立运营接口。

**拓展任务**

- 不同功能的电梯组与转换层怎样划分？
- 形体变化需要哪些风环境与结构分析来验证？
- 塔楼与城市地面的公共关系怎样建立？

**示意参数**：`{"width":48,"depth":42,"height":96,"levels":24,"voidRatio":0.18,"spacing":6,"rotation":8}`。96 米教学塔楼是原创参数练习，绝非原塔高度、平面或结构模型；不具有超高层性能验证。

### 罗马万神殿 — pantheon-rome

通过门廊、圆形主体和顶部采光，研究纪念性空间的进入与集中。

**可学习原则（平台解读）**

- 通过尺度与明暗转换组织进入大型中心空间的体验。
- 以少量几何关系建立完整而可辨识的空间秩序。
- 长期存续的建筑需要承载不同阶段的使用与修护。

**拓展任务**

- 单一中心空间如何适应多种当代公共活动？
- 顶部开口的光线、降雨和维护怎样一同考虑？
- 新增功能如何保持历史空间的可读性？

**示意参数**：`{"width":54,"depth":54,"height":30,"levels":2,"voidRatio":0.35,"spacing":6,"rotation":0}`。环形示意只提取中心与外围的关系，不复制古罗马穹顶，也不使用原建筑直径或高度。

### 新古尔纳村 — new-gourna

从地方建造知识、气候与社区生活出发，研究住宅群落的组织。

**可学习原则（平台解读）**

- 把地方工艺和社区日常活动视为设计输入。
- 结合单户庭院、邻里路径与共享设施研究聚落。
- 气候策略应通过当地数据与住户使用方式验证。

**拓展任务**

- 居民是否参与户型、公共空间和施工方式选择？
- 土建筑技术怎样适应当地雨水、地基和维护条件？
- 小规模试建怎样检验通风、舒适和可施工性？

**示意参数**：`{"width":72,"depth":60,"height":12,"levels":3,"voidRatio":0.38,"spacing":8,"rotation":6}`。庭院住区是原创设计练习；没有复原村落地籍、住户分配、原始穹顶或实际施工范围。

## 数据 API

```js
import { ARCHITECTURE_CASES, getArchitectureCase, searchArchitectureCases } from './core/architecture-cases.js';

const reference = getArchitectureCase('villa-savoye'); // 冻结对象；不存在时为 null
const housingInAfrica = searchArchitectureCases('', {familyId: 'housing', region: '非洲'});
const latinName = searchArchitectureCases('unite marseille'); // 大小写、重音及全角兼容
const draftParameters = structuredClone(reference.demo.parameters);
```

搜索在名称、英文名、地点、作者、阶段、类型、标签与设计原则中匹配；空格分隔词执行 AND 匹配。familyId、typeId、region 筛选同时生效。函数返回新数组，其中案例仍是只读对象。

## 扩展边界与待补充谱系

当前有实例的主要功能族为：`housing`、`civic`、`culture`、`education`、`transport`、`hospitality`、`workplace`、`research`、`industry`、`healthcare`、`sacred`、`sport`、`agriculture`、`retail`。类型库中的餐饮、长期照护、物流仓储、市政公用设施、数字基础设施及特殊临时建筑等仍需独立的案例专题；这些族的缺例不代表可以用文化建筑的任务书替代其工程需求。

下一批可增加不同气候下的普通住宅、非地标学校和医院、生产物流设施、基础设施与灾后临时建筑，并引入使用后评价。新增案例仍须有直接事实来源、准确角色与阶段、独立的原创参数声明，并通过同一来源绑定和类型引用检查。

## 验证

`node --test tests/architecture-cases.test.mjs` 检查 24 个案例的 ID 与类型引用、来源绑定、六大洲与策略覆盖、搜索组合、历史阶段保留、只读保护及全部案例参数进入构成生成器后的有限几何。另逐一验证 24 个默认研究均可继续转换为保留来源与类型的矩形空间草案，且没有几何失败项。测试不把网页内容抓取或历史事实真实性冒充为自动化已证明事项。
