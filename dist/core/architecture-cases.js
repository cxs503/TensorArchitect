/**
 * Researched architecture references and ORIGINAL parametric composition studies.
 * Facts describe the reference buildings. Demo dimensions are editable teaching
 * assumptions, never measurements, original CAD, an as-built model, or a BIM claim.
 * No third-party photographs, plans, meshes, or drawings are distributed here.
 */
export const ARCHITECTURE_CASES_VERSION = '0.5.0';
export const CASE_SOURCES_CHECKED_AT = '2026-12-06';
export const CASE_DEMO_STRATEGIES = Object.freeze([
  'courtyard', 'pilotis', 'terraces', 'cluster', 'stack', 'tower',
  'bridge', 'shells', 'atrium', 'shed', 'ring', 'bar',
]);
export const CASE_INTERPRETATION_NOTICE = '设计原则与拓展问题是平台的研究解读；参数模型为原创构成研究 demo，非原建筑 BIM。';

const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};
const source = (id, title, url, evidence, kind = 'operator') => ({
  id, title, url, kind, checkedAt: CASE_SOURCES_CHECKED_AT, evidence,
  scope: '原建筑名称、地点、作者、阶段及空间事实；不为 demo 尺寸提供依据',
});
const fact = (text, ...sourceIds) => ({text, sourceIds});
const parameters = (width, depth, height, levels, voidRatio, spacing, rotation = 0) => ({
  width, depth, height, levels, voidRatio, spacing, rotation,
});
const makeCase = ({strategy, parameters: values, demoNote, ...record}) => {
  const firstSource = record.sources[0].id;
  return {
    ...record,
    fieldSources: record.fieldSources ?? Object.fromEntries(
      ['name', 'location', 'architect', 'completed'].map(field => [field, [firstSource]]),
    ),
    interpretationLabel: '平台设计研究观点',
    demo: {
      kind: 'original-parametric-study',
      label: '原创构成研究 demo · 非原建筑 BIM',
      strategy,
      parameters: values,
      units: 'm',
      parameterSource: 'platform-teaching-assumptions',
      isOriginalBuildingModel: false,
      sourceDimensionsUsed: false,
      engineeringApproved: false,
      assumptions: [
        '宽度、进深、高度、层数、空隙比例、间距和转角均为可编辑的原创教学参数，未使用原建筑 CAD 或测绘尺寸。',
        demoNote,
        '模型用于比较体量、空隙与空间组织；结构、围护、设备、无障碍和消防需要项目专属设计与复核。',
      ],
    },
  };
};

/** A curated reference collection, not an exhaustive or ranked architectural canon. */
export const ARCHITECTURE_CASES = deepFreeze([
  makeCase({
    id: 'villa-savoye', name: '萨伏伊别墅', englishName: 'Villa Savoye',
    location: '法国 · 普瓦西', country: '法国', region: '欧洲',
    architect: 'Le Corbusier、Pierre Jeanneret', completed: '1931 年夏交付', year: 1931,
    familyId: 'housing', typeId: 'housing.detached',
    tags: ['独立住宅', '现代主义', '底层架空', '建筑漫游', '屋顶花园'],
    summary: '以架空体量与连续游览路径研究住宅、地面和屋顶的关系。',
    facts: [
      fact('位于普瓦西，由 Le Corbusier 与 Pierre Jeanneret 设计；基金会记录住宅于 1931 年夏交付。', 'savoye-foundation'),
      fact('中央坡道与楼梯共同组织建筑漫游，场地最初用于业主一家周末居住。', 'savoye-foundation', 'savoye-cmn'),
    ],
    lessons: ['把地面公共性与上部居住私密性分层组织。', '把移动中的视线与空间转换作为设计对象。', '分别研究结构网格、围护开口和屋顶活动，而非只复制白色外观。'],
    designPrompts: ['换成湿热气候，架空层与遮阳如何共同工作？', '坡道的空间体验如何满足实际无障碍坡度及场地长度？', '屋顶花园的使用、排水和维护如何写进任务书？'],
    sources: [
      source('savoye-foundation', 'Fondation Le Corbusier · Villa Savoye, 1928–1931', 'https://www.fondationlecorbusier.fr/en/work-architecture/achievements-villa-savoye-and-gardeners-lodge-poissy-france-1928-1931/', '标题列两位作者、普瓦西及阶段；正文说明 1931 年夏交付和坡道组织。', 'architect-foundation'),
      source('savoye-cmn', 'Centre des monuments nationaux · History of the Villa Savoye', 'https://www.villa-savoye.fr/en/discover/history-of-the-villa-savoye', '运营方记录周末住宅委托、地点与 Pierre Jeanneret 的参与。'),
    ],
    strategy: 'pilotis', parameters: parameters(36, 30, 12, 3, .28, 6),
    demoNote: '抽象为架空支撑、上部盒体与屋顶空隙；不复原原建筑平面、坡道或柱网。',
  }),
  makeCase({
    id: 'fallingwater', name: '流水别墅', englishName: 'Fallingwater',
    location: '美国 · 宾夕法尼亚州 Mill Run', country: '美国', region: '北美洲',
    architect: 'Frank Lloyd Wright', completed: '主屋 1936–1938 年施工；客房 1939 年', year: 1938,
    familyId: 'housing', typeId: 'housing.detached',
    tags: ['独立住宅', '有机建筑', '叠台', '场地关系', '悬挑'],
    summary: '用水平平台与垂直支点之间的张力，研究住宅怎样回应自然场地。',
    facts: [
      fact('Wright 于 1935 年为 Kaufmann 家族设计周末住宅；运营方将主屋施工记为 1936–1938 年，客房为 1939 年。', 'fallingwater-facts'),
      fact('建筑位于 Mill Run 的 Bear Run 环境中；运营方记录 2002 年进行了悬挑结构加固。', 'fallingwater-facts'),
    ],
    lessons: ['先识别地形、水体与保留自然要素，再布置可居住平台。', '让水平展开和垂直支撑形成可读的空间秩序。', '悬挑意图必须同时转化为结构变形、耐久性和维护问题。'],
    designPrompts: ['场地敏感边界如何约束露台与基础的位置？', '减少悬挑长度后能否保留同样的空间层次？', '如何在维护成本与景观视野之间比较方案？'],
    sources: [source('fallingwater-facts', 'Western Pennsylvania Conservancy · Fallingwater Facts', 'https://fallingwater.org/media-resources/fallingwater-facts/', '列出作者、设计年、主屋与客房施工阶段、所在地及 2002 年加固。')],
    strategy: 'terraces', parameters: parameters(48, 36, 16, 4, .22, 5, -8),
    demoNote: '叠台与退让属于原创组合；不包含原址瀑布测绘，也不表示悬挑已经完成结构计算。',
  }),
  makeCase({
    id: 'unite-marseille', name: '马赛居住单元', englishName: "Unité d’Habitation, Marseille",
    location: '法国 · 马赛', country: '法国', region: '欧洲',
    architect: 'Le Corbusier 工作室、André Wogenscky、ATBAT 团队', completed: '1952 年 10 月 14 日启用', year: 1952,
    familyId: 'housing', typeId: 'housing.apartment',
    tags: ['集合住宅', '混合用途', '空中街道', '公共屋顶', '现代主义'],
    summary: '以重复居住单元与共享服务的叠合，研究高密度社区的公共生活。',
    facts: [
      fact('基金会记录该项目由 Le Corbusier、André Wogenscky 领导的工作室及 ATBAT 设计，于 1952 年 10 月 14 日启用。', 'unite-foundation'),
      fact('居住单元结合内部街道、商业和酒店餐饮，并在屋顶安排集体活动设施。', 'unite-foundation'),
    ],
    lessons: ['同时处理单户独立性、邻里交往和整栋共享服务。', '用可重复单元建立秩序，再给公共功能留出例外。', '把屋顶与架空地面纳入完整的公共空间系统。'],
    designPrompts: ['哪些共享服务真正符合目标居民的日常需求？', '复式单元与无障碍单元怎样在同一结构中组合？', '公共活动层如何处理声学、安防和独立疏散？'],
    sources: [source('unite-foundation', 'Fondation Le Corbusier · Unité d’habitation, Marseille', 'https://www.fondationlecorbusier.fr/oeuvre-architecture/realisations-unite-dhabitation-marseille-france-1945-1952/', '说明项目团队、1952 年启用与居住、商业、屋顶公共功能。', 'architect-foundation')],
    strategy: 'stack', parameters: parameters(84, 30, 48, 12, .2, 5),
    demoNote: '重复层与公共空隙是原创构成；不复刻原建筑套型、内部街道层位或实际层数。',
  }),
  makeCase({
    id: 'sesc-pompeia', name: 'SESC 庞培亚文化体育中心', englishName: 'SESC Pompéia',
    location: '巴西 · 圣保罗', country: '巴西', region: '南美洲',
    architect: 'Lina Bo Bardi 及其团队', completed: '1982 年文化区启用；1986 年体育区启用', year: 1986,
    familyId: 'civic', typeId: 'civic.community',
    tags: ['社区中心', '工业遗产', '适应性改造', '体育', '连桥', '公共文化'],
    summary: '把既有工厂、新增体量与开放的社区活动组织成可共同使用的场所。',
    facts: [
      fact('Lina Bo Bardi 团队将旧工厂更新为文化设施，第一阶段于 1982 年启用。', 'sesc-origin'),
      fact('体育区于 1982 年开工、1986 年启用；混凝土块体之间以多层步桥连接。', 'sesc-sport'),
    ],
    fieldSources: {name: ['sesc-origin'], location: ['sesc-origin', 'sesc-sport'], architect: ['sesc-origin'], completed: ['sesc-origin', 'sesc-sport']},
    lessons: ['把已有结构和使用痕迹视为设计资源。', '通过连桥与共享地面把分散功能编成公共网络。', '让文化、运动和日常相遇互相支持，而非依靠单一展厅。'],
    designPrompts: ['现有厂房中哪些构件应保留、修复或替换？', '新旧建筑之间如何安排清晰的无障碍路径？', '夜间开放的体育部分如何独立运行？'],
    sources: [
      source('sesc-origin', 'Sesc São Paulo · Você conhece a origem do Sesc Pompeia?', 'https://www.sescsp.org.br/voce-conhece-a-origem-do-sesc-pompeia/', '运营方说明 Lina Bo Bardi 将旧厂房于 1982 年更新为文化中心。'),
      source('sesc-sport', 'Sesc São Paulo · A história do Conjunto Esportivo', 'https://portal.sescsp.org.br/online/artigo/13465_A%2BHISTORIA%2BDO%2BCONJUNTO%2BESPORTIVO%2BDO%2BSESC%2BPOMPEIA', '运营方记录体育区 1982–1986 年施工、两块体及多层步桥。'),
    ],
    strategy: 'bridge', parameters: parameters(72, 48, 32, 8, .35, 10),
    demoNote: '块体与连桥是新的参数化练习；未导入旧厂房结构、桥梁节点或现状测绘。',
  }),
  makeCase({
    id: 'centre-pompidou', name: '蓬皮杜中心', englishName: 'Centre Pompidou',
    location: '法国 · 巴黎', country: '法国', region: '欧洲',
    architect: 'Renzo Piano、Richard Rogers、Gianfranco Franchini；Ove Arup 工程团队',
    completed: '1977 年 2 月 2 日向公众开放', year: 1977,
    familyId: 'culture', typeId: 'culture.museum',
    tags: ['文化综合体', '高技派', '灵活展厅', '公共广场', '外置系统'],
    summary: '以开放楼层、外部服务体系和城市前场，研究文化设施的可变性。',
    facts: [
      fact('1971 年竞赛获胜团队包含 Piano、Rogers、Franchini；工程协作包括 Ove Arup & Partners。', 'pompidou-team'),
      fact('巴黎中心于 1977 年 2 月 2 日向公众开放。', 'pompidou-history'),
    ],
    fieldSources: {name: ['pompidou-history'], location: ['pompidou-history'], architect: ['pompidou-team'], completed: ['pompidou-history']},
    lessons: ['将长寿命结构与可变化的展陈系统区分。', '把服务、交通和展览空间的关系显露为可讨论的设计。', '同时设计馆内活动与进入建筑之前的城市公共空间。'],
    designPrompts: ['展厅净跨与机电可替换性需要怎样的结构策略？', '公共交通流线是否能独立于售票展区开放？', '外露设备如何处理维护、噪声和气候作用？'],
    sources: [
      source('pompidou-team', 'Centre Pompidou · Architectes et ingénieurs', 'https://www.centrepompidou.fr/fr/offre-aux-professionnels/enseignants/dossiers-ressources-sur-lart/larchitecture-du-centre-pompidou/architectes-et-ingenieurs', '馆方列出三位建筑师及国际工程协作。'),
      source('pompidou-history', 'Centre Pompidou · Histoire du projet architectural', 'https://www.centrepompidou.fr/fr/pompidou-plus/magazine/article/de-pompidou-a-beaubourg-lhistoire-secrete-du-projet-de-renzo-piano-et-richard-rogers', '馆方记录 1977 年 2 月 2 日开馆及竞赛、设计团队。'),
    ],
    strategy: 'bar', parameters: parameters(96, 48, 28, 7, .18, 6),
    demoNote: '长条展览块体用于研究服务带与公共前场；没有重建原建筑外露管线和钢结构。',
  }),
  makeCase({
    id: 'sydney-opera-house', name: '悉尼歌剧院', englishName: 'Sydney Opera House',
    location: '澳大利亚 · 悉尼', country: '澳大利亚', region: '大洋洲',
    architect: 'Jørn Utzon；Hall、Todd & Littlemore 完成后续阶段，Peter Hall 负责设计',
    completed: '1973 年开放；第三阶段 1966–1973 年', year: 1973,
    familyId: 'culture', typeId: 'culture.theatre',
    tags: ['表演艺术', '壳体', '滨水地标', '公共基座', '几何构成'],
    summary: '将屋顶群、承载表演功能的基座和滨水步行空间一起研究。',
    facts: [
      fact('主体概念由丹麦建筑师 Jørn Utzon 设计，场馆于 1973 年开放；屋顶几何发展出球面生成原则。', 'sydney-story'),
      fact('Utzon 离任后，Hall、Todd & Littlemore 接手第三阶段；1966–1973 年完成相关内部与玻璃墙工程。', 'sydney-heritage'),
    ],
    fieldSources: {name: ['sydney-story'], location: ['sydney-story'], architect: ['sydney-story', 'sydney-heritage'], completed: ['sydney-story', 'sydney-heritage']},
    lessons: ['用共同的几何规则约束复杂屋顶群。', '使基座同时承载功能组织和公共到达体验。', '把建筑形象、声学空间和后台物流分别落实为需求。'],
    designPrompts: ['外部壳形如何与独立声学内厅协调？', '多个剧场的观众、演员和货运流线怎样分离？', '滨水前场的公众通行如何保持连续？'],
    sources: [
      source('sydney-story', 'Sydney Opera House · Our story', 'https://www.sydneyoperahouse.com/our-story', '运营方说明 Utzon、1973 年开放、球面方案及 Peter Hall 的完成工作。'),
      source('sydney-heritage', 'Sydney Opera House · Heritage Action Plan 2022', 'https://www.sydneyoperahouse.com/sites/default/files/collaborodam_assets/heritage-action-plan-2022-e-text.pdf', '官方遗产计划区分 Utzon 与 Hall、Todd & Littlemore 的工作阶段。'),
    ],
    strategy: 'shells', parameters: parameters(108, 72, 32, 3, .28, 9),
    demoNote: '壳形是平台原创的示意屋顶群；并非 Utzon 球面分割复原，不具备壳体受力与声学结果。',
  }),
  makeCase({
    id: 'guggenheim-bilbao', name: '毕尔巴鄂古根海姆博物馆', englishName: 'Guggenheim Museum Bilbao',
    location: '西班牙 · 毕尔巴鄂', country: '西班牙', region: '欧洲',
    architect: 'Frank O. Gehry 及协作团队', completed: '1993 年 10 月至 1997 年 10 月建造', year: 1997,
    familyId: 'culture', typeId: 'culture.museum',
    tags: ['博物馆', '城市更新', '滨水', '聚落体量', '数字建造'],
    summary: '研究不同尺度的展览体量如何聚合，并与滨水公共空间建立联系。',
    facts: [
      fact('博物馆由 Gehry 设计，1993 年 10 月至 1997 年 10 月建造，位于 Nervión 河畔原港口工业用地。', 'bilbao-construction'),
      fact('馆方说明设计使用 CATIA 协助复杂形体向结构和建造转化，外部结合钛、石灰石和玻璃。', 'bilbao-construction'),
    ],
    lessons: ['先形成展厅尺度和相邻关系，再比较外部体量。', '把材料反射、曲率和城市视角作为共同的美学变量。', '复杂形体需要可追踪的数字几何与制造协作。'],
    designPrompts: ['规则展厅与自由体量如何共享同一交通骨架？', '艺术品运输与公共参观能否保持独立？', '减少曲面种类后能否保留体量节奏？'],
    sources: [source('bilbao-construction', 'Guggenheim Museum Bilbao · The construction', 'https://www.guggenheim-bilbao.eus/en/the-building/the-construction', '馆方记录作者、1993–1997 建造阶段、场地、材料和 CATIA 使用。')],
    strategy: 'cluster', parameters: parameters(90, 66, 28, 4, .3, 8, 12),
    demoNote: '以原创多块体聚合代替原建筑复杂曲面；不复用受保护的外壳网格、构件数据或展厅图纸。',
  }),
  makeCase({
    id: 'sendai-mediatheque', name: '仙台媒体中心', englishName: 'Sendai Mediatheque',
    location: '日本 · 仙台', country: '日本', region: '亚洲',
    architect: '伊东丰雄建筑设计事务所', completed: '2000 年 8 月竣工；2001 年 1 月开馆', year: 2001,
    familyId: 'culture', typeId: 'culture.library',
    tags: ['图书馆', '媒体中心', '开放楼层', '结构与空间', '公共文化'],
    summary: '通过水平楼板和贯穿楼层的组织要素，研究可变化的公共文化空间。',
    facts: [
      fact('官方历程记录伊东丰雄事务所于 1995 年赢得竞赛，建筑于 2000 年 8 月竣工，设施于 2001 年 1 月开馆。', 'sendai-timeline'),
      fact('MoMA 收藏说明将该设计描述为管状结构、楼板和表皮的组合，可容纳不同媒体与文化活动。', 'sendai-moma'),
    ],
    fieldSources: {name: ['sendai-timeline'], location: ['sendai-moma'], architect: ['sendai-timeline'], completed: ['sendai-timeline']},
    lessons: ['使结构、服务与空间边界形成协调而可辨认的层次。', '开放平面仍需组织安静、交流、展览和服务之间的关系。', '把未来媒体和运营变化作为初始设计条件。'],
    designPrompts: ['哪些空间必须声学隔离，哪些可保持开放？', '贯穿楼层的构件怎样兼顾结构和设备维护？', '图书、展览和活动流线如何允许独立开放？'],
    sources: [
      source('sendai-timeline', 'せんだいメディアテーク · 開館までの歩み', 'https://www.smt.jp/sp/info/about/step/', '运营方记录竞赛作者、2000 年竣工和 2001 年开馆，分别列出。'),
      source('sendai-moma', 'MoMA · Toyo Ito, Mediatheque, Sendai, 1995–2001', 'https://www.moma.org/collection/works/1034', '馆藏模型记录地点、作者及楼板、管状结构、表皮的设计组织。', 'museum'),
    ],
    strategy: 'stack', parameters: parameters(48, 48, 28, 7, .22, 6),
    demoNote: '堆叠楼板研究不复原原建筑结构管束；结构与机电路径仍需独立设计。',
  }),
  makeCase({
    id: 'rolex-learning-center', name: '劳力士学习中心', englishName: 'Rolex Learning Center',
    location: '瑞士 · 洛桑地区 EPFL 校园', country: '瑞士', region: '欧洲',
    architect: 'SANAA（妹岛和世、西泽立卫）', completed: '2010 年 2 月 22 日开放', year: 2010,
    familyId: 'education', typeId: 'education.university',
    tags: ['高等教育', '学习中心', '庭院', '连续空间', '公共图书馆'],
    summary: '以内部庭院和连续学习场所，研究安静学习、交流和公共服务的共存。',
    facts: [
      fact('EPFL 宣布 SANAA 设计的学习中心于 2010 年 2 月 22 日开放，结合图书馆、学习和文化功能。', 'rolex-opening'),
      fact('校园档案确认 SANAA 的妹岛和世、西泽立卫为作者；项目以起伏空间围绕内部庭院。', 'rolex-archives', 'rolex-opening'),
    ],
    fieldSources: {name: ['rolex-opening'], location: ['rolex-opening'], architect: ['rolex-archives'], completed: ['rolex-opening']},
    lessons: ['用庭院、光线和地形变化划分活动，而非只依赖隔墙。', '连续空间仍应保留声学和注意力的梯度。', '把公共可达性与校园专用需求同时纳入运营策略。'],
    designPrompts: ['平整无障碍路径如何穿过有高差的空间？', '不同学习方式需要多大程度的声学分隔？', '庭院位置如何兼顾采光、导向和可使用室外空间？'],
    sources: [
      source('rolex-opening', 'EPFL · Le Rolex Learning Center conçu par SANAA ouvre ses portes', 'https://actu.epfl.ch/news/le-rolex-learning-center-concu-par-sanaa-ouvre-ses/', '校方记录开放日期、设计机构、功能以及庭院和起伏空间。'),
      source('rolex-archives', 'EPFL Living Archives · Higher Knowledge', 'https://livingarchives.epfl.ch/projects/6110/higher-knowledge-sanaas-rolex-learning-center-at-epfl-since-2010/', '校方档案明确 SANAA 两位建筑师及 2010 年开放。'),
    ],
    strategy: 'courtyard', parameters: parameters(96, 72, 12, 2, .42, 8),
    demoNote: '以平直体量中的庭院进行原创练习；没有复原原建筑起伏楼板或曲面结构。',
  }),
  makeCase({
    id: 'twa-flight-center', name: 'TWA 航空中心', englishName: 'TWA Flight Center',
    location: '美国 · 纽约 JFK 机场', country: '美国', region: '北美洲',
    architect: 'Eero Saarinen（原航空中心）', completed: '原航空中心 1962 年；2019 年酒店阶段开放', year: 1962,
    familyId: 'transport', typeId: 'transport.airport',
    tags: ['机场', '交通建筑', '壳体', '适应性改造', '酒店公共空间'],
    summary: '用跨越空间的屋顶与汇聚流线，研究交通建筑的到达感及改造潜力。',
    facts: [
      fact('运营方将现有酒店核心描述为由 Eero Saarinen 设计、1962 年建成的 JFK 航空中心，酒店客房翼位于其后方。', 'twa-overview'),
      fact('酒店官方资料记录 2019 年 5 月 15 日为酒店阶段开放日期。', 'twa-opening'),
    ],
    fieldSources: {name: ['twa-overview'], location: ['twa-overview'], architect: ['twa-overview'], completed: ['twa-overview', 'twa-opening']},
    lessons: ['让路径汇聚和分流成为空间构成的出发点。', '把历史空间的识别性与新增功能的适应性区分处理。', '对大空间同时检验导向、声环境和运营边界。'],
    designPrompts: ['原有大厅转成公共接待空间后，哪些路径需要改变？', '新增客房体量怎样控制对历史主体的影响？', '屋顶形态如何兼顾排水、检修和维护？'],
    sources: [
      source('twa-overview', 'TWA Hotel · Hotel overview', 'https://www.twahotel.com/hotel', '运营方注明原航空中心作者、1962 年、JFK 地点与酒店改造关系。'),
      source('twa-opening', 'TWA Hotel · Connie Visits Times Square', 'https://www.twahotel.com/connie-airplane/times-square', '运营方当年记录酒店开放日期为 2019 年 5 月 15 日。'),
    ],
    strategy: 'shells', parameters: parameters(84, 60, 24, 2, .3, 8, -6),
    demoNote: '仅研究屋顶覆盖与路径汇聚；不模拟当前机场流程，也不复原 Saarinen 的壳体。',
  }),
  makeCase({
    id: 'therme-vals', name: '瓦尔斯温泉浴场', englishName: 'Therme Vals / 7132 Therme',
    location: '瑞士 · 瓦尔斯', country: '瑞士', region: '欧洲',
    architect: 'Peter Zumthor', completed: '1996 年完成', year: 1996,
    familyId: 'hospitality', typeId: 'hospitality.resort',
    tags: ['温泉', '休闲康养', '材料体验', '光线', '空间序列'],
    summary: '围绕石、水和受控制的光线，研究身体尺度下的空间序列。',
    facts: [
      fact('运营方记录温泉浴场由 Peter Zumthor 设计并于 1996 年完成，使用当地 Vals 石英岩。', 'vals-brochure'),
      fact('狭窄开口和接缝引入光线，组织沐浴与安静停留的空间。', 'vals-brochure'),
    ],
    lessons: ['用材料触感、光线和声响建立可体验的空间差异。', '围绕移动、停留和私密程度安排房间序列。', '材料美学需要与潮湿环境的耐久性一起设计。'],
    designPrompts: ['明暗变化是否保留清晰、安全的导向？', '公共浴池与私密休息空间如何形成合理梯度？', '防水、清洁和设备检修如何融入材料细部？'],
    sources: [source('vals-brochure', '7132 · Therme official brochure', 'https://7132.com/media/rqvnkqir/7132-broschuere-spa.pdf', '运营方记录 Zumthor、1996 年完成、当地石材与光线组织。')],
    strategy: 'cluster', parameters: parameters(54, 42, 10, 1, .24, 4),
    demoNote: '独立块体和间隙形成原创空间序列；未复原浴池尺寸、原址地形或防水构造。',
  }),
  makeCase({
    id: 'bibliotheca-alexandrina', name: '亚历山大图书馆', englishName: 'Bibliotheca Alexandrina',
    location: '埃及 · 亚历山大', country: '埃及', region: '非洲',
    architect: 'Snøhetta–Hamza Consortium', completed: '2002 年 10 月完成', year: 2002,
    familyId: 'culture', typeId: 'culture.library',
    tags: ['图书馆', '知识公共性', '环形组织', '文化地标', '大空间'],
    summary: '围绕共享知识场所与整体几何秩序，研究大型图书馆的空间辨识性。',
    facts: [
      fact('图书馆公布的项目资料列明地点为埃及亚历山大、作者为 Snøhetta–Hamza Consortium，2002 年 10 月完成。', 'alex-library'),
      fact('该项目既是图书馆，也面向学习、交流及数字时代的知识服务。', 'alex-library'),
    ],
    lessons: ['为复杂知识服务建立容易识别的公共核心。', '整体形体应与阅览空间、光线和人流协同。', '让文化象征对应实际可进入、可使用的公共服务。'],
    designPrompts: ['馆藏、阅览、活动和后勤怎样分区而保持联系？', '大体量深处如何获得合适的采光与眩光控制？', '公共活动增加时，安静学习空间如何不受干扰？'],
    sources: [source('alex-library', 'Bibliotheca Alexandrina · Architecture for a Changing World', 'https://www.bibalex.org/Attachments/Publications/Files/Architecture_for__a_Change_World.pdf', '馆方托管项目资料列出团队、地点、2002 年 10 月及知识服务定位。')],
    strategy: 'ring', parameters: parameters(90, 90, 28, 4, .25, 8),
    demoNote: '原创环形示意只研究集中与环绕关系；不重建原建筑倾斜圆盘、阅览厅或外墙文字。',
  }),
  makeCase({
    id: 'marina-bay-sands', name: '滨海湾金沙酒店与空中花园', englishName: 'Marina Bay Sands Hotel and SkyPark',
    location: '新加坡 · 滨海湾', country: '新加坡', region: '亚洲',
    architect: 'Safdie Architects；Aedas 执行建筑师',
    completed: '酒店与 SkyPark 2010 年；综合体资料列 2011 年', year: 2010,
    familyId: 'hospitality', typeId: 'hospitality.hotel',
    tags: ['酒店', '混合用途', '多塔楼', '空中连桥', '公共网络'],
    summary: '以地面网络、多个塔楼和高位共享空间研究综合体的连接关系。',
    facts: [
      fact('Safdie 项目页将酒店与 SkyPark 标为新加坡 2010 年建成，并列 Aedas 为执行建筑师。', 'mbs-hotel'),
      fact('整体综合体项目页另标为 2011 年，包含酒店、文化、会展、商业与步行公共空间；两个阶段在此分开记录。', 'mbs-resort'),
    ],
    fieldSources: {name: ['mbs-hotel'], location: ['mbs-hotel'], architect: ['mbs-hotel'], completed: ['mbs-hotel', 'mbs-resort']},
    lessons: ['把高位公共空间与地面公共通路一起规划。', '通过清楚的交通骨架组织复杂混合功能。', '多塔连接必须同时考虑结构位移、疏散与独立运营。'],
    designPrompts: ['空中公共层面向哪些人群，如何管理进入？', '塔楼之间是否需要允许独立位移的连接？', '酒店、会展和商业客流在高峰时怎样分配？'],
    sources: [
      source('mbs-hotel', 'Safdie Architects · Marina Bay Sands — Hotel and SkyPark', 'https://www.safdiearchitects.com/projects/marina-bay-sands-hotel-and-skypark', '设计方记录 2010 年酒店及空中花园、塔楼连接和 Aedas 协作。', 'architect'),
      source('mbs-resort', 'Safdie Architects · Marina Bay Sands Integrated Resort', 'https://www.safdiearchitects.com/projects/marina-bay-sands-integrated-resort', '设计方将整体综合体单独列为 2011 年，并列混合功能及步行网络。', 'architect'),
    ],
    strategy: 'bridge', parameters: parameters(108, 48, 80, 20, .4, 12),
    demoNote: '三维连桥练习使用原创高度、塔间距和平台尺度，不采用原项目塔楼层数或 SkyPark 尺寸。',
  }),
  makeCase({
    id: 'hsbc-hong-kong', name: '香港汇丰总行大厦', englishName: 'HSBC Main Building, Hong Kong',
    location: '中国 · 香港中环', country: '中国', region: '亚洲',
    architect: 'Norman Foster 及其团队', completed: '1986 年正式开放', year: 1986,
    familyId: 'workplace', typeId: 'workplace.headquarters',
    tags: ['总部办公', '高技派', '中庭', '外显结构', '公共地面'],
    summary: '用中庭、外显承重体系和公共地面研究办公建筑的开放性。',
    facts: [
      fact('汇丰官方回顾确认香港皇后大道中 1 号总行由 Norman Foster 设计，于 1986 年开放。', 'hsbc-owner'),
      fact('MoMA 的建筑师图纸馆藏说明将外显钢桅杆与桁架作为该建筑的主要结构表达。', 'hsbc-moma'),
    ],
    lessons: ['将采光、公共交通与办公楼层组织成连续空间。', '让结构与服务系统支持楼层的长期灵活使用。', '把地面开放性转换为具体的城市通行和运营安排。'],
    designPrompts: ['中庭对采光、烟控和声学分别提出什么要求？', '办公层怎样允许分租与未来调整？', '公共地面与安保控制线应在哪里相交？'],
    sources: [
      source('hsbc-owner', 'HSBC · Norman Foster revisits our Hong Kong HQ', 'https://www.hsbc.com/news-and-views/news/hsbc-news-archive/back-to-the-future', '业主回顾列出作者、香港地址和 1986 年开放。'),
      source('hsbc-moma', 'MoMA · Norman Foster, Hong Kong and Shanghai Bank', 'https://www.moma.org/collection/works/361', '建筑师捐赠图纸的馆藏说明解释桅杆、桁架与结构表达。', 'museum'),
    ],
    strategy: 'atrium', parameters: parameters(60, 48, 72, 18, .3, 8),
    demoNote: '中庭块体是原创组织研究；不复原悬挂结构、银行工艺或安保系统。',
  }),
  makeCase({
    id: 'salk-institute', name: '索尔克研究所', englishName: 'Salk Institute for Biological Studies',
    location: '美国 · 加利福尼亚州拉霍亚', country: '美国', region: '北美洲',
    architect: 'Louis I. Kahn', completed: '1965 年开放', year: 1965,
    familyId: 'research', typeId: 'research.laboratory',
    tags: ['科研', '实验室', '庭院', '服务空间', '材料与光'],
    summary: '通过成对实验楼与中央开放空间，研究精密科研和共同场所的关系。',
    facts: [
      fact('研究所官方导览说明 Louis Kahn 设计的拉霍亚建筑于 1965 年开放。', 'salk-tour'),
      fact('两侧实验与办公体量围绕中央庭院；实验层与设备服务层分开安排，以回应科研变化。', 'salk-architecture'),
    ],
    fieldSources: {name: ['salk-tour'], location: ['salk-tour'], architect: ['salk-tour'], completed: ['salk-tour']},
    lessons: ['在实验空间与服务基础设施之间建立可维护的关系。', '让共享外部空间成为专业工作之外的交流场所。', '以克制的材料和比例组织视觉焦点与远景。'],
    designPrompts: ['实验室分级、设备和污染控制怎样决定平面？', '设备检修是否可以避免打断实验活动？', '共享庭院如何回应当地日照、风和使用时间？'],
    sources: [
      source('salk-tour', 'Salk Institute · Virtual Architecture Tour', 'https://www.salk.edu/about/visiting-salk/virtual-architecture-tour/', '研究所记录作者、1965 年开放、拉霍亚地点及中央庭院。'),
      source('salk-architecture', 'Salk Institute · About Salk Architecture', 'https://www.salk.edu/about/about-salk-architecture/', '研究所说明实验空间、设备服务层和成对楼体的组织。'),
    ],
    strategy: 'courtyard', parameters: parameters(96, 72, 24, 6, .4, 10),
    demoNote: '原创围合示意不等于原建筑两翼布局；没有生物安全级别或实验室工艺设计。',
  }),
  makeCase({
    id: 'fagus-factory', name: '法古斯工厂', englishName: 'Fagus Factory in Alfeld',
    location: '德国 · 阿尔费尔德', country: '德国', region: '欧洲',
    architect: 'Walter Gropius、Adolf Meyer；承接 Eduard Werner 初始布局',
    completed: '1911–1913 年首期；后续建设至 1925 年', year: 1925,
    familyId: 'industry', typeId: 'industry.factory',
    tags: ['工业厂房', '工业遗产', '采光', '生产流程', '现代主义'],
    summary: '从生产、仓储和运输的关系出发，研究工业建筑的秩序与日光。',
    facts: [
      fact('UNESCO 评估记录 Gropius 于 1911 年接手 Werner 的初始方案，与 Adolf Meyer 调整体量和整体建筑表达。', 'fagus-evaluation'),
      fact('首期工业设施建于 1911–1913 年，最后的入口相关建设为 1925 年；厂区位于阿尔费尔德。', 'fagus-evaluation'),
    ],
    lessons: ['将生产流程转化为清晰的功能相邻与运输关系。', '日光与工作环境品质可成为工业建筑的美学基础。', '把未来工艺变化和已有建筑保护一起纳入设计。'],
    designPrompts: ['人流、原料、成品和废料怎样避免交叉？', '采光策略怎样同时控制眩光与热负荷？', '设备更新时哪些结构与空间需要保留余量？'],
    sources: [source('fagus-evaluation', 'UNESCO / ICOMOS · Fagus Factory evaluation', 'https://whc.unesco.org/archive/advisory_body_evaluation/1368.pdf', '遗产评估区分 Werner、Gropius、Meyer 的贡献，记录 1911–1925 分期。', 'heritage-authority')],
    strategy: 'shed', parameters: parameters(108, 60, 16, 2, .18, 6),
    demoNote: '生产跨与采光屋顶是原创厂房练习；不声称原工厂采用本 demo 的屋顶类型或柱距。',
  }),
  makeCase({
    id: 'paimio-sanatorium', name: '帕伊米奥疗养院', englishName: 'Paimio Sanatorium',
    location: '芬兰 · 帕伊米奥', country: '芬兰', region: '欧洲',
    architect: 'Alvar Aalto、Aino Aalto', completed: '1933 年完成', year: 1933,
    familyId: 'healthcare', typeId: 'healthcare.rehabilitation',
    tags: ['医疗', '疗养', '人本设计', '功能分翼', '现代主义'],
    summary: '以使用者的感官和日常活动为起点，研究医疗空间从总体到细部的连续设计。',
    facts: [
      fact('Aalto 基金会将该项目归于 Alvar 与 Aino Aalto，记录 1929 年竞赛和 1933 年完成。', 'paimio-foundation'),
      fact('原项目为结核病疗养院，按使用功能分成不同建筑部分；其后曾改为综合医院。', 'paimio-foundation'),
    ],
    lessons: ['从卧床、行走和停留的真实视角检验空间品质。', '功能分翼要同时支持照护、后勤和安静休养。', '颜色、光线和家具应与建筑组织形成整体。'],
    designPrompts: ['当代患者与照护流程要求哪些重新设计？', '医患、洁污和后勤路径怎样组织？', '房间声学、眩光与可维护表面如何共同优化？'],
    sources: [source('paimio-foundation', 'Alvar Aalto Foundation · Paimio Sanatorium', 'https://www.alvaraalto.fi/en/architecture/paimio-sanatorium/', '基金会列两位作者、1933 年完成、结核疗养用途和后续变化。', 'architect-foundation')],
    strategy: 'bar', parameters: parameters(96, 36, 24, 6, .2, 8, -8),
    demoNote: '长条与分翼意图用于原创练习；历史疗养院不是当代医院规范或感染控制模板。',
  }),
  makeCase({
    id: 'lotus-temple', name: '莲花寺（巴哈伊灵曦堂）', englishName: 'Lotus Temple / Bahá’í House of Worship',
    location: '印度 · 新德里', country: '印度', region: '亚洲',
    architect: 'Fariborz Sahba', completed: '1987 年 1 月 1 日向公众开放', year: 1987,
    familyId: 'sacred', typeId: 'sacred.temple',
    tags: ['宗教', '礼拜', '壳体', '中心空间', '象征形式'],
    summary: '以围绕共享中心的屋顶群，研究宗教空间的集合、象征与安静。',
    facts: [
      fact('巴哈伊官方新闻记录建筑师及项目负责人为 Fariborz Sahba，1980 年 4 月开工，1987 年 1 月 1 日向公众开放。', 'lotus-bwns'),
      fact('位于新德里的灵曦堂以莲花形态表达其精神内涵。', 'lotus-bwns'),
    ],
    lessons: ['使象征形式对应实际的集会、进入和安静体验。', '通过重复单元的变化建立整体秩序。', '共享中心应同时回应声学、气候与人群组织。'],
    designPrompts: ['到达礼拜空间之前需要怎样的过渡序列？', '中心大空间如何平衡自然通风和声学？', '宗教与地方文化的含义如何由使用者共同定义？'],
    sources: [source('lotus-bwns', 'Bahá’í World News Service · In the shadow of the lotus', 'https://news.bahai.org/story/611/in-shadow-lotus-peace-calm-prevail', '宗教组织官方新闻列作者、施工起点和 1987 年公众开放日期。')],
    strategy: 'shells', parameters: parameters(66, 66, 30, 2, .28, 6),
    demoNote: '原创屋顶群不复刻莲花花瓣数量、几何或礼拜仪轨；需由真实使用群体定义空间要求。',
  }),
  makeCase({
    id: 'beijing-national-stadium', name: '国家体育场（鸟巢）', englishName: 'Beijing National Stadium',
    location: '中国 · 北京', country: '中国', region: '亚洲',
    architect: 'Herzog & de Meuron、中国建筑设计研究院、Arup 设计联合体',
    completed: '2003–2008 年建设', year: 2008,
    familyId: 'sport', typeId: 'sport.stadium',
    tags: ['体育场', '大型集会', '环形组织', '城市公共空间', '结构表达'],
    summary: '围绕看台、外部环带和赛后城市生活，研究大型体育建筑的公共性。',
    facts: [
      fact('设计方项目页记录北京国家体育场建设期为 2003–2008 年，列出 Herzog & de Meuron、Arup 与中国建筑设计研究院联合体。', 'stadium-hdm'),
      fact('项目说明把奥运会之后的持续使用和城市公共生活作为设计目标。', 'stadium-hdm'),
    ],
    lessons: ['把赛时容量与日常城市使用放在同一任务书中。', '分别组织比赛核心、看台、环廊与外围集散。', '结构表达需要与可建造的构件体系及节点协调。'],
    designPrompts: ['大型活动前后的人群峰值如何被场地承接？', '日常开放哪些区域能支持持续运营？', '环廊宽度、无障碍席位和疏散分区怎样确定？'],
    sources: [source('stadium-hdm', 'Herzog & de Meuron · 226 National Stadium', 'https://www.herzogdemeuron.com/projects/226-national-stadium/', '设计方列地点、2003–2008 建设期、联合体及赛后公共使用意图。', 'architect')],
    strategy: 'ring', parameters: parameters(120, 96, 32, 4, .44, 10),
    demoNote: '环形体量仅研究围合与外部集散；没有复原钢结构编织，也不含看台视线和人群疏散计算。',
  }),
  makeCase({
    id: 'kew-palm-house', name: '邱园棕榈温室', englishName: 'Palm House, Kew',
    location: '英国 · 伦敦邱园', country: '英国', region: '欧洲',
    architect: 'Decimus Burton（建筑设计）、Richard Turner（铁构工程与建造）',
    completed: '1844–1848 年建造；1848 年开放', year: 1848,
    familyId: 'agriculture', typeId: 'agriculture.greenhouse',
    tags: ['温室', '植物保育', '玻璃与铁', '环境控制', '工业化建造'],
    summary: '从植物、光线和环境控制的需求出发，研究轻质大空间的建筑表达。',
    facts: [
      fact('邱园记录棕榈温室由 Decimus Burton 与铁构专家 Richard Turner 于 1844–1848 年建造，1848 年开放。', 'kew-palm'),
      fact('该铁与玻璃温室借鉴造船技术，用于热带植物的保护与研究。', 'kew-palm'),
    ],
    lessons: ['让生物需求决定围护、内部高度和环境分区。', '结构重复单元可以同时形成施工秩序和视觉节奏。', '把游客体验与研究、养护动线协调起来。'],
    designPrompts: ['目标植物群落需要哪些温湿度与光照分区？', '温室夏季过热与冬季热损失怎样平衡？', '结构和玻璃维护是否可以避开敏感种植区？'],
    sources: [source('kew-palm', 'Royal Botanic Gardens, Kew · Palm House', 'https://www.kew.org/kew-gardens/whats-in-the-gardens/palm-house', '运营方记录设计与铁构团队、1844–1848 建造、植物研究及建造技术。')],
    strategy: 'shed', parameters: parameters(90, 36, 20, 1, .15, 6),
    demoNote: '以原创重复跨与采光屋面研究温室；形体不还原原建筑曲线，环境参数须另行输入。',
  }),
  makeCase({
    id: 'markthal-rotterdam', name: '鹿特丹拱廊市场', englishName: 'Markthal Rotterdam',
    location: '荷兰 · 鹿特丹', country: '荷兰', region: '欧洲',
    architect: 'MVRDV（Winy Maas、Jacob van Rijs、Nathalie de Vries）',
    completed: '项目阶段 2004–2014 年；2014 年建成', year: 2014,
    familyId: 'retail', typeId: 'retail.market',
    tags: ['市场', '混合用途', '居住', '公共大厅', '拱形组织'],
    summary: '通过市场大厅与外围居住体量的相互嵌合，研究商业和城市日常生活。',
    facts: [
      fact('MVRDV 项目资料将鹿特丹 Markthal 列为 2004–2014 年项目，结合市场、餐饮、住宅和停车。', 'markthal-mvrdv', 'markthal-portfolio'),
      fact('住宅组成大拱形，在下方形成有覆盖的公共市场空间。', 'markthal-mvrdv'),
    ],
    lessons: ['用共享公共空间组织混合功能的协同关系。', '将商业活力与住宅私密、安静需求同时验证。', '连接街道的大厅应具有明确的开放时间和管理方式。'],
    designPrompts: ['餐饮排气、配送与住宅入口怎样避免干扰？', '市场结束营业后，公共通路是否继续开放？', '住宅采光和私密性如何在大空间外围得到保证？'],
    sources: [
      source('markthal-mvrdv', 'MVRDV · Markthal', 'https://www.mvrdv.com/projects/115/markthal', '设计方列作者团队、鹿特丹、2004–2014 年及住宅拱与市场组合。', 'architect'),
      source('markthal-portfolio', 'MVRDV · General Portfolio, Markthal', 'https://mvrdv.com/media/uploads/MVRDV_Portfolio_General_LQ.pdf', '设计方公开作品集复核鹿特丹地点、2014 年建成及混合用途，补充动态项目网页。', 'architect'),
    ],
    strategy: 'atrium', parameters: parameters(96, 66, 36, 9, .42, 8),
    demoNote: '原创中庭块体研究市场与居住关系；不复原拱形住宅结构、艺术壁画或市场摊位。',
  }),
  makeCase({
    id: 'burj-khalifa', name: '哈利法塔', englishName: 'Burj Khalifa',
    location: '阿联酋 · 迪拜', country: '阿联酋', region: '亚洲',
    architect: 'SOM；Adrian Smith 为设计合伙人', completed: '2010 年完成', year: 2010,
    familyId: 'workplace', typeId: 'workplace.tower',
    tags: ['超高层', '混合用途', '竖向交通', '退台', '结构与风'],
    summary: '以逐级收分的塔楼研究超高层的竖向组织和形体变化。',
    facts: [
      fact('SOM 项目页记录迪拜哈利法塔完成于 2010 年，服务组合包括商业、酒店和居住。', 'burj-som'),
      fact('Adrian Smith 的事务所项目档案说明其在 SOM 任设计合伙人时参与该项目。', 'burj-smith'),
    ],
    fieldSources: {name: ['burj-som'], location: ['burj-som'], architect: ['burj-som', 'burj-smith'], completed: ['burj-som']},
    lessons: ['把高度变化与竖向交通、设备分区及结构需求共同研究。', '收分与体量节奏应服务于可验证的性能假设。', '混合功能需要明确的垂直分区和独立运营接口。'],
    designPrompts: ['不同功能的电梯组与转换层怎样划分？', '形体变化需要哪些风环境与结构分析来验证？', '塔楼与城市地面的公共关系怎样建立？'],
    sources: [
      source('burj-som', 'SOM · Burj Khalifa', 'https://www.som.com/projects/burj-khalifa/', '设计方列迪拜地点、2010 年完成及混合用途。', 'architect'),
      source('burj-smith', 'Adrian Smith + Gordon Gill Architecture · Burj Khalifa', 'https://www.smithgill.com/work/burj_khalifa/', '建筑师档案明确 Adrian Smith 在 SOM 的设计合伙人角色。', 'architect'),
    ],
    strategy: 'tower', parameters: parameters(48, 42, 96, 24, .18, 6, 8),
    demoNote: '96 米教学塔楼是原创参数练习，绝非原塔高度、平面或结构模型；不具有超高层性能验证。',
  }),
  makeCase({
    id: 'pantheon-rome', name: '罗马万神殿', englishName: 'Pantheon / Basilica of Santa Maria ad Martyres',
    location: '意大利 · 罗马', country: '意大利', region: '欧洲',
    architect: '所引官方资料未具名；现存主体属哈德良时期重建',
    completed: '现存主体约公元 118–125 年重建；609 年转为教堂', year: 125,
    familyId: 'sacred', typeId: 'sacred.church',
    tags: ['古典建筑', '宗教', '圆形空间', '穹顶', '遗产延续'],
    summary: '通过门廊、圆形主体和顶部采光，研究纪念性空间的进入与集中。',
    facts: [
      fact('意大利官方博物馆资料将现存建筑的重建阶段记为公元 118–125 年，并记录 609 年改作 Santa Maria ad Martyres 教堂。', 'pantheon-state'),
      fact('官方历史说明记录圆形大厅、穹顶顶端开口和前部门廊；该页面未列出可确认的设计建筑师。', 'pantheon-state'),
    ],
    lessons: ['通过尺度与明暗转换组织进入大型中心空间的体验。', '以少量几何关系建立完整而可辨识的空间秩序。', '长期存续的建筑需要承载不同阶段的使用与修护。'],
    designPrompts: ['单一中心空间如何适应多种当代公共活动？', '顶部开口的光线、降雨和维护怎样一同考虑？', '新增功能如何保持历史空间的可读性？'],
    sources: [source('pantheon-state', 'Italian Ministry of Culture · Pantheon historical background', 'https://direzionemuseiroma.cultura.gov.it/en/pantheon/historical-background/', '国家博物馆记录 118–125 年重建、609 年转用及大厅、穹顶和门廊；未具名建筑师。', 'heritage-authority')],
    strategy: 'ring', parameters: parameters(54, 54, 30, 2, .35, 6),
    demoNote: '环形示意只提取中心与外围的关系，不复制古罗马穹顶，也不使用原建筑直径或高度。',
  }),
  makeCase({
    id: 'new-gourna', name: '新古尔纳村', englishName: 'New Gourna Village',
    location: '埃及 · 卢克索尼罗河西岸', country: '埃及', region: '非洲',
    architect: 'Hassan Fathy', completed: 'UNESCO 记录设计与建设阶段为 1946–1952 年', year: 1952,
    familyId: 'housing', typeId: 'housing.courtyard',
    tags: ['聚落', '庭院住宅', '乡土建造', '地方材料', '气候响应'],
    summary: '从地方建造知识、气候与社区生活出发，研究住宅群落的组织。',
    facts: [
      fact('UNESCO 记载新古尔纳村位于卢克索尼罗河西岸，由 Hassan Fathy 在 1946–1952 年间设计和建设。', 'gourna-unesco'),
      fact('该保护项目资料强调地方材料、传统建造技术及气候适应；本目录不把这一阶段表述为总体规划全部实现。', 'gourna-unesco'),
    ],
    lessons: ['把地方工艺和社区日常活动视为设计输入。', '结合单户庭院、邻里路径与共享设施研究聚落。', '气候策略应通过当地数据与住户使用方式验证。'],
    designPrompts: ['居民是否参与户型、公共空间和施工方式选择？', '土建筑技术怎样适应当地雨水、地基和维护条件？', '小规模试建怎样检验通风、舒适和可施工性？'],
    sources: [source('gourna-unesco', 'UNESCO · Safeguarding Hassan Fathy’s New Gourna Village', 'https://whc.unesco.org/en/activities/637/', 'UNESCO 列地点、建筑师、1946–1952 阶段和地方材料、气候原则。', 'heritage-authority')],
    strategy: 'courtyard', parameters: parameters(72, 60, 12, 3, .38, 8, 6),
    demoNote: '庭院住区是原创设计练习；没有复原村落地籍、住户分配、原始穹顶或实际施工范围。',
  }),
]);

const caseById = new Map(ARCHITECTURE_CASES.map(record => [record.id, record]));

/** Read-only canonical reference. Clone demo.parameters before editing a study. */
export function getArchitectureCase(id) {
  return typeof id === 'string' ? caseById.get(id) ?? null : null;
}

const normalizeQuery = value => String(value ?? '').normalize('NFKD')
  .replace(/\p{M}/gu, '').toLocaleLowerCase('en').replace(/ø/g, 'o').replace(/[’‘]/g, "'").trim();
const searchable = new Map(ARCHITECTURE_CASES.map(record => [record.id, normalizeQuery([
  record.id, record.name, record.englishName, record.location, record.country,
  record.region, record.architect, record.completed, record.familyId, record.typeId,
  ...record.tags, record.summary, ...record.lessons, record.demo.strategy,
].join(' '))]));

/** Accent-insensitive AND search; empty query returns a new array of all references. */
export function searchArchitectureCases(query = '', {familyId, region, typeId} = {}) {
  const terms = normalizeQuery(query).split(/\s+/u).filter(Boolean);
  return ARCHITECTURE_CASES.filter(record =>
    (!familyId || record.familyId === familyId) &&
    (!region || record.region === region) &&
    (!typeId || record.typeId === typeId) &&
    terms.every(term => searchable.get(record.id).includes(term)),
  );
}
