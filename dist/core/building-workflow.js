/** Design scope and acceptance contracts. Capability coverage is not project approval. */
export const WORKFLOW_SOURCES = Object.freeze({
  riba: 'https://www.riba.org/work/insights-and-resources/riba-plan-of-work/',
  depth: 'https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2016/art_17339_229701.html',
  ifc: 'https://standards.buildingsmart.org/IFC/RELEASE/IFC4_3/HTML/concepts/Object_Composition/Aggregation/Spatial_Composition/content.html',
});

const stage = (id, title, tasks) => ({ id, title, tasks: tasks.map(([key, name, implementation, input, output, acceptance]) => ({
  id: `${id}.${key}`, stage: id, title: name, implementation, input, output, acceptance,
})) });

export const DESIGN_TASK_CATALOG = Object.freeze([
  stage('brief', '任务书与空间需求', [
    ['intent', '用途、设计意图与保留条件', 'implemented', '项目用途、设计意图、场景来源', '可保存的项目任务书', '内容与来源可恢复；模型不得改写输入的保留条件'],
    ['program', '房间数量与净面积需求', 'implemented', '房间类型、数量、目标和最低净面积', '空间需求表及实际分配差额', '逐类数量与实际净面积可追溯，不以总面积掩盖单项缺口'],
    ['adjacency', '功能邻接与使用流线', 'partial', '空间、通道、门与墙', '门连接与交通几何检查', '完整业务邻接、使用人群分流和运营要求仍待定义'],
    ['budget', '投资、进度与设计责任', 'planned', '预算、工期、团队职责和交付约定', '设计执行计划与责任矩阵', '费用和工期均需依据明确；每项交付有责任方'],
  ]),
  stage('site', '场地与总图', [
    ['boundary', '场地边界与北向', 'partial', '矩形场地宽深、北向及建筑位置', '场地平面及统一米制坐标', '当前支持矩形边界；测绘坐标系、多边形红线与地形尚待接入'],
    ['setback', '退界与建筑布局', 'implemented', '用户给定各边退界、建筑外轮廓', '逐建筑退界检查', '检查实测几何与用户阈值，不自动把阈值称为法定规划条件'],
    ['indices', '占地、层面积与体量指标', 'implemented', '建筑轮廓、楼层与用户指标上限', '几何楼层面积、覆盖率与容积率代理', '几何量可复算；计容、半计、不计及地方建筑面积规则另行核定'],
    ['access', '道路、场地交通和室外系统', 'planned', '道路、出入口、停车、消防场地及市政接口', '总图系统与场地交通校核', '需真实道路几何、场地高差与适用规范，不能从退界检查推断通过'],
  ]),
  stage('massing', '体量与方案比选', [
    ['buildings', '多建筑与楼层标高', 'implemented', '建筑位置、宽深、楼层标高和层高', '统一项目树与三维体量', '对象引用稳定；单位、标高和楼层关系可验证'],
    ['alternatives', '参数化空间组织比选', 'implemented', '原始目标面积、走道宽度和形状偏好', '三套可采用的实际布局', '明确标为参数化生成；保留锁定对象和失败原因'],
    ['agent', '大模型规划与可执行设计', 'implemented', '任务书、项目与合法布局参数范围', '真实模型参数、设计理由、可编辑候选及调用记录', '模型先提参数，程序生成和检查；禁止模型自报计算通过'],
    ['forms', '复杂体量与自由形体', 'partial', '旋转箱体、带孔多边形轮廓和倾斜扫掠', 'BIM 可编辑闭合实体、解析数量和同源网格', '已支持凹轮廓与孔洞；自由曲面、通用布尔和任意场地仍待实现'],
  ]),
  stage('plan', '平面与空间组织', [
    ['rooms', '房间与交通空间编辑', 'implemented', '楼层、净空间尺寸、用途和锁定状态', '带稳定 ID 的房间与面积表', '净空间不重叠、不越界；修改后模型和统计同步'],
    ['walls', '墙体与门窗宿主', 'implemented', '墙中心线、厚度、高度及门窗偏移', '构件、洞口与受限内墙联动预览', '洞口不能超出宿主或互相重叠；支持相邻矩形净空间的内墙联动，锁定或几何歧义阻止应用，面积目标偏差继续显示'],
    ['cores', '楼梯与竖向核心空间', 'partial', '对齐净空间、实际门位、层间升高及几何设计假设', '受限直跑/折返梯段、平台、净空诊断及楼板洞；视图/OBJ/IFC同源', '实际楼梯才建立跨层连接；栏杆、结构构造、电梯和适用规范仍待设计'],
    ['egress', '完整疏散与无障碍路线', 'planned', '使用人数、门宽、疏散路径、楼梯与适用规则', '逐路径、逐条文的复核记录', '门连接图不等于疏散距离、出口能力或无障碍合规'],
  ]),
  stage('envelope', '立面与围护构件', [
    ['openings', '建筑外墙与门窗表达', 'implemented', '建筑、楼层、墙与真实开口', '带开孔的模型、立面及门窗表', '显示、IFC 和图纸均读取同一墙洞关系'],
    ['appearance', '比例、节奏与色材意向', 'implemented', '设计意图、构图与外观颜色', '可编辑外观与模型设计说明', '视觉意向有来源，不自动转换为物理材料性能'],
    ['facade', '立面遮阳专项研究', 'partial', '实际立面窗洞、地点、工况和遮阳', '单立面直射与天空几何分析', '沿用已验证专项；跨项目映射须保留来源并重新核对物理输入'],
    ['details', '围护构造与节点', 'planned', '墙身层次、防水保温、防火与连接要求', '构造做法、节点大样和规格', '材质名称或色块不能替代构造层与性能证明'],
  ]),
  stage('structure', '结构协同', [
    ['grid', '轴网与承重体系', 'partial', '楼层、柱梁基础实体、类型与材料', '可编辑结构 BIM 构件和数量', '已有柱梁基础建模；轴网、荷载、抗震及承重体系仍需专业设计'],
    ['analysis', '结构模型与受力验算', 'planned', '结构单元、荷载组合、连接及边界', '可重建分析模型与求解结果', '求解器须有独立 benchmark；不从建筑实体直接推断承载力'],
    ['coordination', '净空、洞口与结构碰撞', 'partial', '同版本建筑、结构和机电实体及显式洞口', '凸分解实体碰撞、包围盒净距候选与关联问题', '硬碰采用 SAT，圆截面离散；净距候选需复核，构造连接不自动当作错误设计'],
    ['deliverables', '结构图纸与专业签审', 'planned', '专业计算、构件和审核记录', '结构设计文件与审签', '须经适用专业审核流程；建筑几何校核不可替代'],
  ]),
  stage('mep', '机电与设备协同', [
    ['systems', '设备需求与系统分区', 'partial', '系统专业、构件归属、类型及属性', '可保存的给排水、通风、电气系统分组', '系统归属已有实现；负荷、能力、选型和专业方案尚未求解'],
    ['routes', '机房、管井与管线', 'partial', '空间、任意三维轴线、空心截面和设备尺寸', '可编辑管道、风管、桥架与设备实体', '物理几何可编辑；自动路由、管件连接与专业系统计算待实现'],
    ['clash', '跨专业空间协调', 'implemented', '建筑、结构与机电的同版本实体及容差', '硬碰与明确标识的净距候选、对象定位、问题和视点', '凸 SAT 检查真实网格并排除孔洞；检查预算截断必须报告，问题关闭不消除实际碰撞'],
    ['schedules', '设备表与专业图纸', 'partial', '带类型、材料和系统的同源构件', 'BIM 规格 CSV、数量 CSV、包含机电的几何图纸', '规格与图纸来自同一模型；专业系统原理图、节点和签审尚未实现'],
  ]),
  stage('performance', '性能分析与优化', [
    ['solar', '设计日太阳直射研究', 'partial', '立面专项的真实几何、位置和 DNI 假设', '逐窗直射与天空可见率', '保留已有方法边界，不能解释为全年能耗或室内采光达标'],
    ['daylight', '室内采光与日照', 'planned', '房间、玻璃光学参数、遮挡及天气', '照度、采光或日照时长的对应分析', '指标定义、采样、天气及独立参考一致'],
    ['energy', '全年热工与运行能耗', 'planned', '围护热工层、气象、使用和系统工况', '逐时负荷、能耗及敏感性', '需通过适用参考算例；不能把减少窗面积直接称为节能率'],
    ['environment', '风、声、碳与多目标权衡', 'planned', '物理边界、材料清单和目标权重', '有依据的环境分析与方案比较', '每项计算均有适用范围和误差证据，不以模型文案替代'],
  ]),
  stage('rules', '规范与专项复核', [
    ['user', '用户几何与规划阈值', 'implemented', '明确输入的高度、退界、面积及通道阈值', '带对象 ID 的逐项通过或失败', '显示阈值来源为用户输入，保留失败项'],
    ['packs', '规范包与适用性', 'planned', '地区、用途、设计阶段、版本和条文来源', '可追溯的适用规则集', '规范版本、适用条件和不适用理由均可核验'],
    ['specialist', '消防、无障碍及其他专项', 'planned', '完整空间/构件/人数和专项规则', '条文级证据及人工复核项', '缺输入或未实现条文必须显示未核验'],
    ['approval', '审查与专业签审', 'planned', '各专业成果、复核人及问题关闭证据', '阶段审查与正式批准记录', '自动测试和导出成功均不等于工程批准'],
  ]),
  stage('documents', '图纸与数量清单', [
    ['views', '总图、平面、立面与剖面', 'implemented', '同一项目模型、楼层、方向、切高及切面位置', '毫米制 DXF 与具有图幅和比例的 A3 SVG 图纸', 'CAD 单位、净轮廓、切面、标高、纸张比例及源对象 ID 由独立读取器核对；按方案协调深度验收'],
    ['schedules', '房间与门窗表', 'implemented', '实际空间、门窗、宿主墙、楼层及尺寸', '含净空间面积的房间 CSV 与门窗 CSV', '数量、ID、宿主、单位和模型一致；净空间几何面积按实际尺寸复算'],
    ['specification', '设计说明、材料规格与大样', 'partial', '任务书、实际模型和设计记录', '模型说明与设计意图', '施工做法、技术规格、节点及合同文件仍需补齐'],
    ['sheetset', '图册、索引与出图控制', 'partial', '图幅、首选比例、图号和模型修订', 'A3 可打印图册、图纸索引和同源交付包', '实际适配比例明确；关联尺寸、修订云线、专业图签和签审仍需补齐，尚未完成专业接收验收'],
  ]),
  stage('coordination', '版本与问题协同', [
    ['versions', '项目库、备份、方案与撤销', 'implemented', '项目 JSON、原始输入草稿和版本快照', '本机多项目库、不可变修订、原始备份和独立恢复副本', '事务提交后才显示已保存；刷新恢复草稿，跨标签旧修订不能覆盖新存档，恢复保留既有记录'],
    ['issues', '问题登记与对象定位', 'implemented', '碰撞或人工问题、责任人、优先级、状态和构件', '带评论、UTC 时间、视点和稳定对象关联的问题', '人工标记已处理不消除实际冲突；关联对象删除必须显式处理问题'],
    ['cde', '云端保存与并发协调', 'partial', '登录身份、项目快照和预期修订', '按用户隔离的云端项目、不可变历史及条件写入', '显式云端提交和冲突分支已实现；正式环境登录读写另行验收，跨用户共享、实时协作、专业审签和完整审计仍待实现'],
    ['bcf', 'BCF／IDS 与外部问题交换', 'partial', 'IFC GUID、正交视点、评论和问题状态', '真实 BCF 2.1 ZIP/XML 导入导出及未知对象诊断', 'BCF 使用官方 XSD 独立验证；IDS 信息要求和目标软件接收仍待实现'],
  ]),
  stage('delivery', '模型交换与工程交付', [
    ['ifc', 'IFC 语义模型与 OBJ', 'implemented', '建筑、结构、机电、类型、材料、分类及属性', 'IFC4 实体/关联/QTO、完整 OBJ 和受控 IFC 回读', '独立 EXPRESS/OCC 验证；受控回读逐实体比对，任意外来 IFC 不冒充可编辑导入'],
    ['package', '交付包与内容哈希', 'implemented', '当前项目、检查、图纸和清单', 'ZIP、原始模型及 SHA-256 清单', '逐文件校验与项目版本一致；草案状态不能被隐藏'],
    ['receipt', '真实项目与接收软件验收', 'planned', '真实测绘资料、接收端软件与约定误差', '导入、编辑、保存和复算回执', '实际项目和专业接收端未验证时明确保留未验收'],
    ['construction', '施工配合、竣工与使用反馈', 'planned', '设计变更、现场问题和竣工信息', '变更闭环、竣工交付与运行反馈', '版本关联和责任清晰，不能从方案模型直接生成竣工事实'],
  ]),
]);

export function evaluateDesignWorkflow(project, analysis) {
  const stages = DESIGN_TASK_CATALOG.map(item => {
    const tasks = item.tasks.map(task => ({ ...task, status: task.implementation, projectApproval: 'not-reviewed' }));
    return { id: item.id, title: item.title, tasks,
      implemented: tasks.filter(t => t.implementation === 'implemented').length,
      partial: tasks.filter(t => t.implementation === 'partial').length,
      planned: tasks.filter(t => t.implementation === 'planned').length };
  });
  return { stages, summary: {
    stages: stages.length, tasks: stages.reduce((n, s) => n + s.tasks.length, 0),
    implemented: stages.reduce((n, s) => n + s.implemented, 0),
    partial: stages.reduce((n, s) => n + s.partial, 0), planned: stages.reduce((n, s) => n + s.planned, 0),
    projectRevision: project.revision, openIssues: Array.isArray(analysis?.issues) ? analysis.issues.length : null,
  }, engineeringReady: false, approval: 'not-reviewed',
  note: '任务覆盖情况描述软件能力；用户阈值检查、软件测试与专业工程批准分别记录。', sources: WORKFLOW_SOURCES };
}
