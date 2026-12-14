/**
 * Building Atlas: an extensible product taxonomy, NOT a statutory classification.
 * All dimensions, capacities and areas below are editable concept assumptions.
 * A rectangle, a room count or a recorded requirement is never an engineering approval.
 */
import {createBuildingProject, generateBuildingLayout, normalizeBuildingProject, analyzeBuildingProject} from './building-project.js';

export const BUILDING_TYPOLOGY_VERSION = '1.0.0';
export const CLASSIFICATION_SOURCES = Object.freeze([
  {id:'eurostat-cc',name:'Eurostat · Classification of types of construction (CC)',url:'https://ec.europa.eu/eurostat/statistics-explained/SEPDF/cache/3114.pdf',scope:'建筑与土木工程边界；建筑以主要用途分类。平台族与亚型为产品组织，不冒充 CC 编码。'},
  {id:'nbs-tables',name:'NBS · How to use the Uniclass tables',url:'https://www.thenbs.com/knowledge/uniclass-tables-explained',scope:'区分综合体、实体、活动、空间、系统和产品，避免把所有分类压进一个用途字段。'},
  {id:'nbs-entities',name:'NBS · Uniclass Entities',url:'https://uniclass.thenbs.com/Taxon/En',scope:'参考功能覆盖面；未复制或声明逐项映射官方分类代码。'}
]);

const clone = value => structuredClone(value);
const choices = values => values.map(([value,label])=>({value,label}));
const axis = (label,values) => ({label,options:choices(values)});
export const TYPOLOGY_AXES = Object.freeze({
  form:axis('空间与体量形态',[['bar','板式 / 条形'],['point','点式'],['courtyard','院落'],['atrium','中庭'],['tower','塔式'],['campus','组团 / 园区'],['hall','大跨厅堂'],['terraced','台阶 / 退台'],['freeform','自由曲面'],['underground','地下'],['floating','水上'],['mixed','复合形态']]),
  scale:axis('设计对象尺度',[['interior','室内空间'],['unit','单元'],['building','单体'],['block','街区'],['campus','园区'],['district','城市片区']]),
  structure:axis('结构体系',[['masonry','砌体'],['frame','框架'],['shear-wall','剪力墙'],['frame-core','框架核心筒'],['truss','桁架'],['shell','壳体'],['space-frame','网架 / 网壳'],['tensile','索膜'],['modular','模块化'],['hybrid','混合体系']]),
  material:axis('主要建造材料',[['concrete','混凝土'],['steel','钢'],['timber','木'],['masonry','砖石'],['earth','土'],['bamboo','竹'],['glass','玻璃围护'],['membrane','膜材'],['hybrid','复合材料']]),
  climate:axis('气候背景',[['hot-humid','炎热湿润'],['hot-dry','炎热干燥'],['temperate','温和'],['cold','寒冷'],['severe-cold','严寒'],['marine','海洋性'],['alpine','高山'],['mixed','复合 / 季节差异显著']]),
  site:axis('场地条件',[['urban','城市建成区'],['suburban','城郊'],['rural','乡村'],['brownfield','存量工业地'],['slope','坡地'],['coastal','滨海'],['waterfront','滨水'],['flood-risk','存在洪水风险'],['heritage','历史环境'],['remote','偏远地区']]),
  style:axis('设计语言',[['vernacular','地方建造传统'],['classical','古典秩序'],['modernism','现代主义'],['brutalism','粗野主义'],['high-tech','技术表达'],['postmodern','后现代'],['regionalism','地域主义'],['parametric','参数化表达'],['biophilic','亲自然'],['contemporary','当代综合'],['mixed','多种设计语言']]),
  era:axis('研究的历史时期',[['ancient','古代'],['medieval','中世纪'],['early-modern','近代早期'],['industrial','工业化时期'],['twentieth-century','20 世纪'],['contemporary','当代'],['multi-period','多时期叠加']]),
  lifecycle:axis('建设与更新方式',[['new-build','新建'],['extension','扩建'],['retrofit','性能改造'],['adaptive-reuse','适应性再利用'],['conservation','保护修缮'],['temporary','临时建设'],['deconstruction','拆解与再利用']]),
  stage:axis('项目阶段',[['brief','策划与任务书'],['concept','概念设计'],['schematic','方案设计'],['developed','深化与专业协同'],['technical','施工图'],['construction','建造配合'],['handover','交付'],['operation','运营']])
});

const number = (key,label,defaultValue,min=1,max=200,unit='',integer=true,help='示例设计输入，可修改；不代表规范阈值。') => ({key,label,type:'number',required:true,defaultValue,min,max,unit,integer,help});
const boolean = (key,label,defaultValue,help) => ({key,label,type:'boolean',required:true,defaultValue,help});
const select = (key,label,defaultValue,options,help='项目需求假设，需结合运营任务书复核。') => ({key,label,type:'select',required:true,defaultValue,options:choices(options),help});
const text = (key,label,defaultValue='',required=false,help='') => ({key,label,type:'text',required,defaultValue,maxLength:500,help});
const room = (key,name,kind,count,area) => ({key,name,kind,count,area});
const task = (id,title,discipline,appliesWhen=null) => ({id,title,discipline,status:'planned',implementation:'not-implemented',appliesWhen});
const defaultLimits = ['当前输出是轴对齐矩形空间、墙和洞口草案。','楼梯为预留空间，尚无真实梯段、竖井和楼板洞口。','容量、专业流线、消防、无障碍和结构安全均需独立复核。'];
const commonInputs = (geometry) => [
  number('floorCount','概念模型层数',geometry[0],1,40,'层'),
  number('width','概念包络宽度',geometry[1],12,500,'m',false),
  number('depth','概念包络进深',geometry[2],12,500,'m',false),
  number('floorHeight','概念层高',geometry[3],2.4,20,'m',false),
  text('jurisdiction','适用地区与规范版本','',true,'必须由项目团队填写；平台不自动认定适用法规。'),
  text('location','真实场地与资料来源','',false,'未填写时使用合成矩形场地，不能进行真实场地结论判断。')
];
const definition = (id,name,description,geometry,types,inputs,program,tasks,limitations=[],strategy='horizontal') => ({
  id,name,description,types:types.map(([slug,name,summary,defaults={},specialistTasks])=>({id:id+'.'+slug,name,summary,tags:[id,slug],defaults,...(specialistTasks?{specialistTasks}:{})})),
  inputs:[...commonInputs(geometry),...inputs],tasks,program,strategy,
  capability:{level:'concept',geometry:'rectangular-space-draft',engineeringApproved:false,limitations:[...limitations,...defaultLimits]}
});

/** Product families are deliberately finer than a single statistical main-use code. */
export const BUILDING_FAMILIES = [
  definition('housing','居住建筑','从独户住宅到集合居住，组织私密性、共同生活与住户单元。',[2,42,24,3.3],[
    ['detached','独户住宅','单一家庭的日常生活与室内外关系。',{units:1,floorCount:1,width:32,depth:20}],
    ['courtyard','院落住宅','围绕院落组织生活；当前仅生成房间草案。'],
    ['rowhouse','联排住宅','连续住户单元与分户边界。'],
    ['apartment','集合住宅','共享交通与独立住户单元。'],
    ['cohousing','合作居住','独立单元与共享起居、照护设施。',{sharedRooms:3}],
    ['dormitory','宿舍','多人居住与共享服务空间。',{peoplePerUnit:4}],
    ['student','学生公寓','学习、居住与集体生活的组合。'],
    ['live-work','居住工作单元','可与办公、零售类型组合的生活工作空间。']
  ],[number('units','居住单元数',6,1,100,'户 / 间'),number('peoplePerUnit','每单元计划人数',3,1,12,'人'),number('unitArea','单元目标净面积',60,15,400,'㎡',false),number('sharedRooms','共享活动空间数',1,0,12,'间'),boolean('stepFree','要求连续无障碍路径',true,'记录目标；尚未计算轮椅转弯和高差。')],
  [room('units','居住单元','residential','units','unitArea'),room('shared','共享起居','meeting','sharedRooms',48),room('entry','入户共享前厅','lobby',1,32),room('utility','家政与设备','service',1,26)],
  [task('privacy','分户私密性、采光与生活流线','建筑'),task('daylight','日照与采光计算','环境'),task('step-free','户型与公共空间无障碍','无障碍',{key:'stepFree',equals:true})],['整户作为空间单元；内部卧室、厨卫、阳台和分户构造需深化。']),

  definition('workplace','办公与商务','从团队工作空间到总部园区，协同工作与访客接待分层组织。',[2,48,26,3.6],[
    ['office','办公楼','工作组、会议和共享支持。'],['headquarters','企业总部','公共接待与企业协作空间。',{meetingRooms:3}],
    ['coworking','共享办公','可变团队规模与公共服务。',{workGroups:6}],['tower','高层办公','核心筒、垂直交通与高层结构协同；当前只建选定楼层草案。'],
    ['business-park','商务园区','多建筑与室外公共空间的协同。'],['professional','专业服务办公','咨询、会见与保密工作。'],['public-office','公共行政办公','公众办事与内部办公边界。']
  ],[number('workGroups','工作组空间数',4,1,80,'组'),number('seatsPerGroup','每组计划席位',12,1,80,'席'),number('groupArea','工作组目标净面积',84,15,800,'㎡',false),number('meetingRooms','会议空间数',2,0,20,'间'),boolean('publicReception','对公众开放接待',true,'开放接待会增加访客流线专项任务。')],
  [room('groups','团队工作区','office','workGroups','groupArea'),room('meeting','协作会议','meeting','meetingRooms',48),room('reception','访客接待','lobby',1,50),room('support','打印与茶水支持','service',1,32)],
  [task('workplace','家具席位、声学与灵活分隔','室内'),task('visitor','公众与员工流线分区','建筑',{key:'publicReception',equals:true}),task('vertical','电梯运力与垂直交通','交通')]),

  definition('retail','商业与零售','商户、顾客、货物和售后服务的空间组织。',[2,48,28,4.2],[
    ['shop','独立商店','销售与后场支持。'],['market','市场','摊位组织、清洁和物流。',{tenants:8,unitArea:42}],['mall','购物中心','多业态与公共商业动线。'],
    ['department','百货商店','连续销售楼面和服务节点。'],['outlet','奥特莱斯','店铺组团与室外步行环境。'],['showroom','品牌展销','产品展示与客户体验。'],['street','商业街建筑','街道界面、连续店铺和后勤。']
  ],[number('tenants','营业单元数',6,1,100,'个'),number('unitArea','营业单元目标净面积',65,10,1000,'㎡',false),number('storageRooms','后场储存单元数',2,1,20,'间'),boolean('foodRetail','含食品销售',false,'食品卫生与湿作业条件需另行设计。')],
  [room('retail','营业单元','other','tenants','unitArea'),room('storage','商业后场储存','storage','storageRooms',45),room('service','员工服务','service',1,32),room('entry','顾客服务节点','lobby',1,55)],
  [task('goods','客货分流与卸货组织','交通'),task('customer','商业动线与人流仿真','建筑'),task('food','食品销售卫生分区','工艺',{key:'foodRetail',equals:true})]),

  definition('hospitality','住宿与旅游服务','客房、公共活动与客房运营服务共同构成住宿产品。',[2,44,26,3.5],[
    ['hotel','酒店','客房与公共配套。'],['resort','度假酒店','景观、休闲和住宿组团。'],['hostel','青年旅舍','共享住宿与公共活动。',{guestsPerRoom:4}],
    ['guesthouse','民宿与客栈','地方生活方式与小规模住宿。',{guestRooms:4}],['conference','会议酒店','住宿与会务组合。'],['serviced','服务式公寓','长期居住与酒店服务。'],['visitor-centre','旅游接待中心','信息、休憩与到达服务。',{guestRooms:0,foodService:false}]
  ],[number('guestRooms','客房单元数',8,0,120,'间'),number('guestsPerRoom','每间计划住客',2,1,12,'人'),number('roomArea','客房目标净面积',38,12,200,'㎡',false),number('amenityRooms','公共活动空间数',2,1,16,'间'),boolean('foodService','含餐饮服务',true,'餐饮流程、排油烟和卫生需专项设计。')],
  [room('guest','客房单元','residential','guestRooms','roomArea'),room('amenity','住客公共活动','meeting','amenityRooms',55),room('arrival','到达与前台','lobby',1,55),room('linen','布草与家政','service',1,32)],
  [task('guest-service','住客、员工与布草物流','运营'),task('privacy','客房隔声、私密性与室内标准','室内'),task('kitchen','餐饮工艺与排烟','机电',{key:'foodService',equals:true})]),

  definition('dining','餐饮与休闲娱乐','就餐、食品处理、观演或休闲活动的专门场景。',[1,50,26,4.2],[
    ['restaurant','餐厅','就餐与厨务流程。'],['cafe','咖啡馆','轻餐饮与社交。'],['foodhall','美食广场','多厨房与公共就餐。'],['banquet','宴会中心','可变活动规模与集中后勤。'],
    ['club','休闲会所','预约活动、接待和服务。'],['cinema','电影院','放映、观众与后台设备。',{hotKitchen:false}],['entertainment','室内娱乐中心','多活动空间与体验流程。']
  ],[number('activityRooms','就餐 / 活动厅数',3,1,24,'厅'),number('peoplePerRoom','每厅计划人数',36,1,1000,'人'),number('hallArea','每厅目标净面积',100,20,2000,'㎡',false),number('supportRooms','后场处理空间数',2,1,20,'间'),boolean('hotKitchen','需要热加工厨房',true,'油烟、燃气、隔油与卫生分流未求解。')],
  [room('hall','就餐或活动厅','other','activityRooms','hallArea'),room('process','后场处理','service','supportRooms',70),room('storage','储藏与收货','storage',1,50),room('arrival','等候与接待','lobby',1,50)],
  [task('patron','人数、家具布置与营业流线','建筑'),task('acoustic','声学、视线与邻里噪声','声学'),task('food-process','厨房卫生与排油烟工艺','机电',{key:'hotKitchen',equals:true})]),

  definition('education','教育与学习','教学组织、学习支持、年龄差异和校园活动共同驱动空间。',[2,48,28,3.8],[
    ['kindergarten','幼儿园','幼龄活动、休息和接送。',{learnersPerClass:20}],['primary','小学','基础教学与户外活动。'],['secondary','中学','学科教学和共享学习。'],
    ['vocational','职业学校','教学与实训工艺。'],['university','高等教育','专业教学、研究与校园生活。'],['special','特殊教育','多样能力与个别化教学。',{learnersPerClass:10}],['training','继续教育中心','短期课程和灵活授课。']
  ],[number('classrooms','教学班空间数',6,1,80,'间'),number('learnersPerClass','每班计划学习人数',28,1,100,'人'),number('classArea','教室目标净面积',68,20,400,'㎡',false),number('specialistRooms','专用教学空间数',2,0,20,'间'),boolean('playSpaceRequired','要求室外活动空间',true,'当前矩形建筑模型不生成或验证操场。')],
  [room('class','教学班空间','other','classrooms','classArea'),room('specialist','专用教学空间','other','specialistRooms',90),room('staff','教师支持','office',1,48),room('service','卫生与教学储藏','service',1,40)],
  [task('learning','年龄适配、家具与课程活动','建筑'),task('safeguarding','接送、安全管理与师生流线','运营'),task('play','室外活动容量与校园总图','景观',{key:'playSpaceRequired',equals:true})]),

  definition('healthcare','医疗与公共卫生','患者、医护、物品与设备流程决定功能和专业协同。',[2,50,28,4],[
    ['hospital','综合医院','多科室与诊疗支持。',{careMode:'inpatient'}],['clinic','门诊诊所','诊室、等候与基础诊疗。'],['emergency','急救中心','急救、转运与处置协同。',{careMode:'emergency'}],
    ['medical-dental-clinic','综合门诊与口腔诊所','普通门诊与口腔诊疗共用公共服务空间。',{careMode:'outpatient'},[
      task('shared-triage','共用等候、分诊与无障碍路线核对','建筑与医疗工艺'),
      task('dental-services','牙椅给排水、气源及吸引接口与设备表核对','给排水与医疗设备'),
      task('instrument-route','器械回收、清洗与洁净物品路线核对','医疗工艺')
    ]],
    ['rehabilitation','康复医疗','康复训练与治疗。'],['dental','口腔诊疗','诊疗单元与器械处理。'],['public-health','公共卫生机构','健康服务与检测支持。'],['infectious','传染病医疗','感染控制与隔离系统。',{isolationRequired:true}]
  ],[number('clinicalRooms','诊疗空间数',6,1,80,'间'),number('roomArea','诊疗空间目标净面积',42,15,300,'㎡',false),number('supportRooms','医护与物品支持空间数',3,1,24,'间'),select('careMode','诊疗模式','outpatient',[['outpatient','门诊'],['inpatient','住院'],['emergency','急救']]),boolean('isolationRequired','需要感染隔离',false,'只记录需求；不生成感染隔离、压差或洁污验证结论。')],
  [room('clinical','诊疗空间','other','clinicalRooms','roomArea'),room('support','临床支持','service','supportRooms',45),room('waiting','患者等候','lobby',1,72),room('staff','医护工作','office',1,48)],
  [task('clinical-flow','患者、工作人员与洁污物流','医疗工艺'),task('medical-systems','医疗设备与机电接口','机电'),task('isolation','隔离、压差与感染控制验证','感染控制',{key:'isolationRequired',equals:true})],['矩形诊疗房间不构成可运行医院设计；医疗设备、病区和临床流程需专业建模。']),

  definition('care','养老与社会照护','居住、照料、康复和日常活动围绕使用者能力组织。',[2,46,28,3.5],[
    ['independent','长者自主生活','独立居住与共享服务。'],['assisted','辅助生活','日常生活协助与照料。'],['nursing','护理机构','连续照护与护理支持。'],
    ['daycare','日间照料','日间活动、就餐和服务。'],['hospice','安宁照护','舒适、陪伴和专业支持。'],['disability','残障支持居住','个性化支持与无障碍。'],['child-welfare','儿童福利设施','生活、成长和照料。']
  ],[number('livingRooms','生活 / 居住单元数',8,1,100,'间'),number('residentsPerRoom','每单元计划使用人数',2,1,8,'人'),number('roomArea','生活单元目标净面积',40,15,160,'㎡',false),number('careStations','照护支持空间数',2,1,12,'处'),boolean('assistedMovement','需要辅助转移与卧床照护',true,'床位转移和护理操作尺度尚未验证。')],
  [room('living','生活单元','residential','livingRooms','roomArea'),room('care','照护支持','service','careStations',48),room('activity','共同生活与活动','meeting',2,68),room('family','家庭探访','lobby',1,42)],
  [task('daily-living','日常生活、辨识与陪伴环境','建筑'),task('care-flow','照护运营与响应路径','照护工艺'),task('transfer','辅助转移与床位疏散','无障碍',{key:'assistedMovement',equals:true})]),

  definition('culture','文化、展览与表演','以收藏、知识、艺术或演出为核心的公共空间。',[2,54,30,4.8],[
    ['museum','博物馆','展陈、藏品与公众教育。'],['gallery','美术馆','艺术展示与收藏支持。'],['library','图书馆','阅读、文献与公共学习。',{collectionRooms:3}],
    ['archive','档案馆','保存、查阅和移交。',{collectionRooms:4}],['theatre','剧场','舞台、观众与后台。',{environmentControl:'acoustic'}],['concert','音乐厅','演出、听众与声学。',{environmentControl:'acoustic'}],['opera','歌剧院','大型表演与舞台系统。',{environmentControl:'acoustic'}],['centre','文化活动中心','社区文化活动和多功能使用。',{environmentControl:'general'}]
  ],[number('publicHalls','展阅 / 表演空间数',3,1,24,'厅'),number('hallArea','主空间目标净面积',160,30,2500,'㎡',false),number('collectionRooms','收藏 / 后台空间数',2,1,20,'间'),select('environmentControl','环境控制任务','collection',[['collection','藏品保存'],['acoustic','演出声学'],['general','一般公共环境']]),boolean('publicEducation','包含公共教育活动',true,'教育空间可预留；运营和布展仍需深化。')],
  [room('public','展阅或表演空间','other','publicHalls','hallArea'),room('collection','收藏或后台支持','storage','collectionRooms',80),room('learning','公众交流','meeting',1,65),room('arrival','公共前厅','lobby',1,80)],
  [task('narrative','展陈叙事、参观序列与艺术体验','策展'),task('environment','藏品环境或演出声学专项','环境'),task('backstage','公众、藏品与后台独立流线','建筑')],['看台、舞台机械、真实声场、曲面和大跨屋盖不在矩形生成器内。']),

  definition('sport','体育与健身','运动场地、训练、观众与赛事服务各有独立尺度与流线。',[1,72,44,6],[
    ['stadium','体育场','室外运动、看台和赛事配套。'],['arena','室内体育馆','大跨比赛场馆。'],['pool','游泳馆','水池、湿区与水处理。',{wetActivity:true}],
    ['gym','健身中心','器械、课程与更衣。'],['training','训练基地','专项训练与运动服务。'],['ice','冰雪运动馆','低温场地与制冷系统。'],['community','社区运动中心','日常运动与邻里共享。']
  ],[number('activityZones','运动 / 训练空间数',2,1,12,'处'),number('zoneArea','运动空间目标净面积',360,30,3500,'㎡',false),number('changingRooms','更衣服务空间数',2,1,20,'间'),number('spectators','计划观众人数',120,0,50000,'人'),boolean('wetActivity','包含湿区或水上活动',false,'水池几何、水处理和湿区防滑未实现。')],
  [room('activity','运动空间预留','other','activityZones','zoneArea'),room('changing','更衣与运动服务','service','changingRooms',100),room('equipment','器材储藏','storage',1,90),room('arrival','赛事到达空间','lobby',1,120)],
  [task('sports-field','专项场地尺寸、净高与器材边界','体育工艺'),task('spectators','观众视线、人群与赛事疏散','建筑'),task('wet','水处理、防水与湿区环境','机电',{key:'wetActivity',equals:true})],['默认草案只表达功能预留；没有运动场线、看台、泳池实体或大跨结构。']),

  definition('research','科研与实验','实验流程、设备、危险源和支持系统需要专门协同。',[2,50,28,4.2],[
    ['laboratory','通用实验楼','实验、样品与分析支持。'],['biological','生命科学实验','生物实验与环境控制。',{controlledEnvironment:true}],['chemical','化学实验','试剂、排风与实验工艺。'],
    ['physics','物理与工程实验','设备、振动和场地条件。'],['animal','实验动物设施','动物照护与科研工艺。'],['pilot','中试研究','试制、测试与工程放大。'],['observatory','天文观测设施','观测条件和专用设备。']
  ],[number('labs','实验单元数',5,1,60,'间'),number('labArea','实验单元目标净面积',80,20,1000,'㎡',false),number('supportRooms','实验支持空间数',3,1,24,'间'),select('hazardReview','危险源调查状态','unassessed',[['unassessed','尚未完成'],['documented','已有调查资料待复核']]),boolean('controlledEnvironment','需要受控环境',false,'未求解洁净、压差、排风或生物安全等级。')],
  [room('lab','实验单元','other','labs','labArea'),room('support','实验支持','service','supportRooms',55),room('analysis','数据与分析','office',1,55),room('sample','样品储存','storage',1,45)],
  [task('hazard','危险源、实验活动与许可边界确认','实验工艺'),task('equipment','仪器布局、设备荷载与振动','结构'),task('environment','受控环境与污染控制','机电',{key:'controlledEnvironment',equals:true})],['不推断实验安全等级，不生成专业工艺系统。']),

  definition('industry','工业与生产','由生产工艺、物料、设备和人员决定建筑组织。',[1,68,38,6],[
    ['factory','生产厂房','一般生产与物料支持。'],['workshop','加工车间','工位、设备与维修。'],['assembly','装配工厂','装配流程和零部件配送。'],
    ['food','食品加工','清洁工艺与卫生分区。',{cleanProduction:true}],['clean','洁净生产','受控生产环境。',{cleanProduction:true}],['process','流程工业建筑','设备工艺与生产辅助。'],['repair','维修设施','检修、备件和服务。']
  ],[number('productionZones','生产区段数',3,1,24,'区'),number('zoneArea','区段目标净面积',240,30,4000,'㎡',false),number('supportRooms','生产支持空间数',2,1,20,'间'),number('shiftWorkers','每班计划人员',60,1,5000,'人'),boolean('cleanProduction','需要洁净或卫生生产',false,'洁净系统、危险物品和工艺排放尚需专项设计。')],
  [room('production','生产区段','other','productionZones','zoneArea'),room('support','工艺与维护支持','service','supportRooms',100),room('material','在制品暂存','storage',1,140),room('staff','班组支持','office',1,80)],
  [task('process','生产流程与物料搬运','工业工艺'),task('equipment','设备基础、吊装与维护空间','结构'),task('clean','卫生或洁净生产分区','机电',{key:'cleanProduction',equals:true})],['未提供真实设备、柱网、吊车、危险分区和排放计算。']),

  definition('logistics','仓储与物流','货物、储存制度、车辆和作业流线驱动空间。',[1,68,38,6],[
    ['warehouse','普通仓库','存储与收发。'],['distribution','配送中心','拆分、分拣与配送。'],['fulfilment','电商履约中心','拣选、包装和退货。'],
    ['cold','冷链仓库','温区和冷链连续性。',{coldChain:true}],['hazardous','特殊货物仓储','需确定货物危险属性与专业许可。'],['self-storage','自助仓储','分租储存单元和用户访问。'],['freight','货运作业建筑','转运、检查与作业支持。']
  ],[number('storageZones','储存 / 分拣区数',3,1,30,'区'),number('zoneArea','区段目标净面积',260,30,4000,'㎡',false),number('dockZones','收发作业预留数',2,1,24,'处'),select('goodsReview','货物属性资料','unassessed',[['unassessed','未完成调查'],['documented','已有清单待复核']]),boolean('coldChain','包含冷链温区',false,'制冷负荷、围护防结露与温区连续性未计算。')],
  [room('storage','储存或分拣区','storage','storageZones','zoneArea'),room('dock','收发作业预留','other','dockZones',110),room('office','物流运营','office',1,65),room('service','作业服务','service',1,55)],
  [task('logistics','车辆、货架、叉车与人员路径','物流工艺'),task('goods','货物属性与消防策略','消防'),task('cold','冷链负荷与温区连续性','机电',{key:'coldChain',equals:true})],['收发预留不是已验证货车月台；货架、车辆扫掠和高位消防尚未实现。']),

  definition('transport','交通与出行建筑','旅客、运营人员、车辆与行李的交汇和换乘。',[2,58,34,4.5],[
    ['airport','航空航站楼','旅客、行李与空陆侧接口。'],['rail','铁路客站','候车、站台与城市接驳。'],['metro','轨道交通车站','地下或地面进出与换乘。'],
    ['bus','公交客运站','车辆组织与旅客服务。'],['port','港口客运建筑','水陆换乘与旅客组织。'],['parking','停车建筑','停放、寻车与车辆运行。'],['interchange','综合换乘建筑','多模式交通与公共空间。']
  ],[number('passengerZones','旅客服务区数',3,1,24,'区'),number('zoneArea','服务区目标净面积',180,30,3000,'㎡',false),number('peakPassengers','计划峰值旅客 / 用户',300,1,100000,'人 / 时'),number('supportRooms','运营支持空间数',3,1,24,'间'),boolean('controlledZones','存在受控运营边界',true,'具体边界、设备、查验与运营要求必须由专业方定义。')],
  [room('passenger','旅客服务预留','lobby','passengerZones','zoneArea'),room('support','运营支持','service','supportRooms',70),room('office','运营管理','office',1,65),room('service','旅客配套','other',1,90)],
  [task('transport','交通设施接口与换乘链路','交通'),task('crowd','峰值客流、排队与疏散模拟','人流'),task('boundary','受控区边界与运营分区','运营',{key:'controlledZones',equals:true})],['不生成跑道、轨道、站台、停车坡道或车辆运动模型。']),

  definition('civic','公共服务与治理','面向公众的办事、治理和应急服务设施。',[2,46,28,3.8],[
    ['cityhall','市政与政务建筑','公众办事、议事和行政协同。'],['court','司法建筑','不同参与者与司法程序空间。'],['police','公共安全服务建筑','公众服务与内部运营支持。'],
    ['fire','消防救援站','值守、训练和装备支持。'],['community','社区服务中心','综合社区活动和服务。'],['post','邮政与政务网点','受理、处理和配送。'],['assembly','公共议事建筑','议事、公众参与和行政配套。']
  ],[number('serviceRooms','公众服务空间数',5,1,60,'间'),number('roomArea','服务空间目标净面积',70,15,600,'㎡',false),number('staffRooms','内部支持空间数',3,1,24,'间'),number('dailyVisitors','计划日到访人数',180,1,100000,'人'),boolean('separateAccess','要求不同人员分流',true,'路径和运营安全边界尚未验证。')],
  [room('service','公共服务空间','other','serviceRooms','roomArea'),room('staff','工作人员支持','office','staffRooms',48),room('arrival','公众到达与等候','lobby',1,75),room('support','运营设备','service',1,40)],
  [task('public-service','服务流程、等候与公共可达性','建筑'),task('operational','专业运营、车辆与设备接口','运营'),task('separation','不同使用人群的独立路径','建筑',{key:'separateAccess',equals:true})]),

  definition('sacred','宗教、纪念与殡葬','信仰仪式、纪念体验和日常社区活动。',[1,54,30,5.4],[
    ['temple','寺庙与传统宗教建筑','仪式序列、院落与修行。'],['church','教堂','礼拜、聚会与社区活动。'],['mosque','清真寺','礼拜与社区生活。'],
    ['synagogue','犹太会堂','礼拜、学习与共同生活。'],['shrine','神社与祠堂','祭祀、纪念与地方传统。'],['memorial','纪念建筑','纪念叙事与公共体验。'],['funerary','殡葬服务建筑','告别、仪式与后勤服务。']
  ],[number('ritualHalls','仪式 / 纪念空间数',2,1,12,'处'),number('hallArea','主空间目标净面积',220,20,3000,'㎡',false),number('participants','计划活动人数',160,1,10000,'人'),number('supportRooms','配套空间数',3,1,24,'间'),boolean('ritualOrientation','存在特定朝向或仪式要求',true,'具体习俗由项目委托方提供，不由平台推断。')],
  [room('ritual','仪式或纪念空间','other','ritualHalls','hallArea'),room('support','仪式配套','service','supportRooms',65),room('community','共同学习与交流','meeting',1,85),room('arrival','到达与过渡','lobby',1,80)],
  [task('ritual','文化语境、仪式序列与社区协商','建筑'),task('gathering','集会家具、声学与人流','建筑'),task('orientation','项目特定朝向与仪式条件','文化顾问',{key:'ritualOrientation',equals:true})],['当前不生成宗教形式、历史细部、墓园总图或专用殡葬工艺。']),

  definition('agriculture','农业与乡村生产','种植、养殖、农产品处理和乡村服务空间。',[1,60,32,4.8],[
    ['greenhouse','温室与种植设施','种植环境和农事作业。'],['barn','农用库房','农机、农具与收存。'],['livestock','畜禽养殖建筑','动物、人员与生产卫生。',{animalUse:true}],
    ['agristorage','农产品储藏','农产品收储和环境控制。'],['processing','农产品加工','初加工与物料流。'],['aquaculture','水产设施建筑','水体工艺与辅助建筑。'],['visitor','农业访客中心','展示、教育与乡村服务。']
  ],[number('productionRooms','生产 / 种植空间数',3,1,24,'区'),number('zoneArea','生产区目标净面积',180,20,3000,'㎡',false),number('supportRooms','农事支持空间数',2,1,20,'间'),select('resourceFocus','重点资源管理','water',[['water','水资源'],['climate','环境控制'],['storage','收储与冷链']]),boolean('animalUse','涉及动物养殖',false,'动物福利、卫生与生物安全需按项目验证。')],
  [room('production','农事生产预留','other','productionRooms','zoneArea'),room('support','农事服务','service','supportRooms',85),room('storage','农用储藏','storage',1,100),room('staff','生产管理','office',1,60)],
  [task('agricultural','生产季节、机械作业与农事流程','农业工艺'),task('resources','水、能耗、环境与排放','环境'),task('animals','动物福利与生产卫生','农业工艺',{key:'animalUse',equals:true})],['温室围护、动物栏位、水产池和室外农业系统未建模。']),

  definition('utilities','能源与市政设施建筑','服务城市运行的设备建筑和人员辅助设施。',[1,64,34,5.5],[
    ['power','能源生产辅助建筑','设备工艺与运行支持。'],['substation','变配电建筑','供配电设备与维护。'],['pump','泵站建筑','输送设备与维护。'],
    ['water','水处理建筑','水处理过程及辅助设施。'],['wastewater','污水处理建筑','处理工艺与运营支持。'],['recycling','资源回收建筑','收运、分选与环境控制。'],['energy-centre','区域能源中心','热、冷与能源设备。']
  ],[number('plantZones','设备 / 工艺区数',3,1,24,'区'),number('zoneArea','设备区目标净面积',180,20,4000,'㎡',false),number('supportRooms','运行支持空间数',2,1,20,'间'),select('operatingMode','运行任务','continuous',[['continuous','连续运行'],['intermittent','间歇运行']]),boolean('environmentalPermit','涉及环境许可要求',true,'只标记所需工作；没有许可或排放符合性判断。')],
  [room('plant','设备区预留','other','plantZones','zoneArea'),room('support','维护与备品','service','supportRooms',100),room('control','运行值守','office',1,75),room('storage','物料与工具','storage',1,85)],
  [task('utility','工艺图、设备与维护路径','市政工艺'),task('resilience','运行连续性、设备隔离与冗余','机电'),task('environment','排放、噪声与环境许可','环境',{key:'environmentalPermit',equals:true})],['管网、池体、堤坝、发电结构和电力保护系统属于独立工程领域。']),

  definition('digital','数字与通信基础设施','机房、通信、广播和控制系统的建筑承载。',[2,50,28,4.2],[
    ['datacenter','数据中心','计算设备与连续运行支持。'],['edge','边缘计算设施','小型计算与网络节点。'],['telecom','通信枢纽','传输设备与运维。'],
    ['broadcast','广播电视制作','制作、演播与技术支持。'],['control','运营控制中心','监控、协作与连续运行。'],['server','企业机房','建筑内的信息技术设备。'],['network','网络交换设施','连接设备与运行保障。']
  ],[number('technicalRooms','技术空间数',4,1,40,'间'),number('roomArea','技术空间目标净面积',120,15,1500,'㎡',false),number('supportRooms','支持机房数',3,1,24,'间'),number('plannedPower','计划技术负荷',250,1,100000,'kW',false),boolean('redundancyRequired','要求冗余与连续运行',true,'容量、冗余等级、PUE 与供冷可靠性均未计算。')],
  [room('technical','技术设备空间','other','technicalRooms','roomArea'),room('support','技术支持机房','service','supportRooms',85),room('operations','运维协作','office',1,60),room('staging','设备暂存','storage',1,55)],
  [task('load','设备布置、供配电和冷却负荷','机电'),task('technical','声学、屏蔽与技术接口','专项'),task('redundancy','供电、供冷与信息系统冗余','机电',{key:'redundancyRequired',equals:true})],['未提供机架布局、机电网络、负荷计算或连续运行等级认证。']),

  definition('special','临时、应急与其他专用建筑','为特殊运营任务保留扩展入口，并记录专用设计能力边界。',[1,52,28,3.6],[
    ['shelter','应急安置建筑','短期安置与基本生活服务。'],['temporary','临时与可移动建筑','快速部署与可拆解。'],['exhibition','临时展亭','短期展示和公共活动。'],
    ['remote-station','极地与野外驻站','特殊环境中的生活工作。'],['correctional','矫正与监管设施','由专门团队定义的运营、生活和支持空间。'],['defence','国防用途建筑','仅记录用途与通用空间需求，专用设施另行设计。'],['custom','其他与自定义专用建筑','未收录用途的需求占位，须补充专用任务书。']
  ],[number('functionalZones','功能单元数',4,1,40,'个'),number('zoneArea','功能单元目标净面积',100,15,2000,'㎡',false),number('supportRooms','支持空间数',2,1,20,'间'),number('users','计划使用人数',80,1,50000,'人'),boolean('relocatable','要求拆装与迁移',true,'运输、连接、安装和重复使用寿命尚未验证。')],
  [room('function','专用功能预留','other','functionalZones','zoneArea'),room('support','基础服务','service','supportRooms',65),room('coordination','运营协作','office',1,60),room('storage','物资储存','storage',1,75)],
  [task('special-brief','专用运营任务书与适用领域边界','业主 / 专业顾问'),task('environment','特殊环境、能源与生活保障','机电'),task('deployment','运输、搭建、拆卸与再利用','建造',{key:'relocatable',equals:true})],['特殊场地、专用安全系统、监管或国防工艺不由通用模板生成。'])
];

const TYPE_INDEX = new Map(BUILDING_FAMILIES.flatMap(f=>f.types.map(t=>[t.id,{family:f,type:t}])));
const MAX_MIXED_USES = 8;
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype,null].includes(Object.getPrototypeOf(value));
function assertObject(value,label){if(!isObject(value))throw new TypeError(label+' 必须为普通对象');}
function assertKeys(value,allowed,label){assertObject(value,label);for(const key of Object.keys(value))if(!allowed.includes(key))throw new TypeError(label+' 含未知字段 '+key);}
function getEntry(typeId){const entry=TYPE_INDEX.get(typeId);if(!entry)throw new RangeError('未知建筑类型：'+String(typeId));return entry;}

/** Returned copies prevent one project's form from changing global type defaults. */
export function getBuildingType(typeId){
  const {family,type}=getEntry(typeId);
  return clone({...type,familyId:family.id,familyName:family.name,description:type.summary,inputs:family.inputs.map(field=>({...field,defaultValue:type.defaults[field.key]??field.defaultValue})),tasks:[...family.tasks,...(type.specialistTasks??[])],capability:family.capability,strategy:family.strategy});
}

function validateInputs(typeId,input={}){
  const type=getBuildingType(typeId);assertObject(input,'类型需求');
  assertKeys(input,type.inputs.map(f=>f.key),'类型 '+type.name+' 的需求');
  const output={};
  for(const field of type.inputs){
    const value=input[field.key]===undefined?field.defaultValue:input[field.key];
    if(field.type==='number'){
      if(typeof value!=='number'||!Number.isFinite(value))throw new TypeError(field.label+' 必须是有限数字');
      if(value<field.min||value>field.max||(field.integer&&!Number.isInteger(value)))throw new RangeError(field.label+' 应在 '+field.min+'–'+field.max+(field.integer?' 的整数范围':' 范围'));
    }else if(field.type==='boolean'){
      if(typeof value!=='boolean')throw new TypeError(field.label+' 必须明确为是或否');
    }else if(field.type==='select'){
      if(!field.options.some(o=>o.value===value))throw new RangeError(field.label+' 不是已定义的选项');
    }else if(typeof value!=='string'||value.length>(field.maxLength??500))throw new TypeError(field.label+' 必须为不超过 '+(field.maxLength??500)+' 字符的文本');
    output[field.key]=typeof value==='string'?value.trim():value;
  }
  return output;
}

/**
 * mixedUses is a whole-project allocation, not a statutory area classification.
 * A secondary-only list is expanded with the remaining share of the primary use.
 * Each use keeps its own brief; shares never silently reduce rooms or capacities.
 */
export function resolveBuildingProfile(options={}){
  assertKeys(options,['typeId','inputs','mixedUses','axes','sourceCaseId'],'建筑类型配置');
  const typeId=options.typeId??'workplace.office';getEntry(typeId);
  const inputs=validateInputs(typeId,options.inputs??{}),axes=options.axes??{};
  assertKeys(axes,Object.keys(TYPOLOGY_AXES),'建筑独立维度');
  for(const [key,value] of Object.entries(axes))if(!TYPOLOGY_AXES[key].options.some(o=>o.value===value))throw new RangeError(TYPOLOGY_AXES[key].label+' 不是已定义的选项');
  const sourceCaseId=options.sourceCaseId??null;
  if(sourceCaseId!==null&&(typeof sourceCaseId!=='string'||sourceCaseId.length>80||!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(sourceCaseId)))throw new TypeError('案例来源 ID 必须是有效的稳定 ID');
  const raw=options.mixedUses??[];
  if(!Array.isArray(raw)||raw.length>MAX_MIXED_USES)throw new RangeError('混合用途最多 '+MAX_MIXED_USES+' 项');
  const seen=new Set();
  const mixedUses=raw.map(item=>{
    assertKeys(item,['typeId','share','inputs'],'混合用途');getEntry(item.typeId);
    if(seen.has(item.typeId))throw new RangeError('混合用途不得重复 '+item.typeId);seen.add(item.typeId);
    if(typeof item.share!=='number'||!Number.isFinite(item.share)||item.share<=0||item.share>1)throw new RangeError('用途份额必须大于 0 且不超过 1');
    const ownInputs=item.typeId===typeId?inputs:validateInputs(item.typeId,item.inputs??{});
    if(item.typeId===typeId&&item.inputs!==undefined){
      assertObject(item.inputs,'混合用途中的主用途需求');
      if(JSON.stringify(validateInputs(typeId,{...inputs,...item.inputs}))!==JSON.stringify(inputs))throw new RangeError('主用途的需求必须与主配置一致');
    }
    return {typeId:item.typeId,share:item.share,inputs:clone(ownInputs)};
  });
  let total=mixedUses.reduce((sum,use)=>sum+use.share,0);
  if(mixedUses.length&&!seen.has(typeId)){
    if(total>=1-1e-9||mixedUses.length>=MAX_MIXED_USES)throw new RangeError('混合用途必须为主用途保留正份额');
    mixedUses.unshift({typeId,share:Math.round((1-total)*1e9)/1e9,inputs:clone(inputs)});total=1;
  }
  if(mixedUses.length&&Math.abs(total-1)>1e-8)throw new RangeError('混合用途全部份额之和必须等于 1');
  return {typeId,inputs,mixedUses,axes:clone(axes),sourceCaseId};
}

function usesOf(profile){return profile.mixedUses.length?profile.mixedUses:[{typeId:profile.typeId,share:1,inputs:profile.inputs}];}
function programsFor(profile){
  return usesOf(profile).flatMap(use=>{
    const {family,type}=getEntry(use.typeId);
    return family.program.map(spec=>{
      const count=typeof spec.count==='string'?use.inputs[spec.count]:spec.count;
      const area=typeof spec.area==='string'?use.inputs[spec.area]:spec.area;
      return {id:'P-'+use.typeId.replaceAll('.','-')+'-'+spec.key,name:type.name+' · '+spec.name,kind:spec.kind,count,targetArea:area,minArea:area};
    });
  });
}

export function buildTypeBrief(input){
  const profile=resolveBuildingProfile(input),type=getBuildingType(profile.typeId);
  const lines=[type.name+' · 类型化概念任务书','所有容量、面积与尺寸是示例或用户设计输入，不代表法规阈值。'];
  for(const use of usesOf(profile)){
    const t=getBuildingType(use.typeId),details=t.inputs.filter(f=>!['floorCount','width','depth','floorHeight','jurisdiction','location'].includes(f.key)).map(f=>{
      const v=use.inputs[f.key],display=f.options?.find(o=>o.value===v)?.label??(typeof v==='boolean'?(v?'是':'否'):v);
      return f.label+'：'+display+(f.unit?' '+f.unit:'');
    });
    lines.push(t.name+'；意向用途份额 '+Math.round(use.share*10000)/100+'%；'+details.join('；'));
  }
  const axes=Object.entries(profile.axes).map(([key,value])=>TYPOLOGY_AXES[key].label+'：'+TYPOLOGY_AXES[key].options.find(o=>o.value===value).label);
  if(axes.length)lines.push(axes.join('；'));
  lines.push('场地：'+(profile.inputs.location||'合成矩形场地，待提供真实测绘资料。'));
  lines.push('适用地区与规范：'+(profile.inputs.jurisdiction||'尚未确认。'));
  if(profile.sourceCaseId)lines.push('参考案例：'+profile.sourceCaseId+'。仅用于设计研究；当前草案不是该案例的测绘、复刻或工程模型。');
  lines.push('专业任务：'+usesOf(profile).flatMap(u=>getBuildingType(u.typeId).tasks.filter(t=>!t.appliesWhen||u.inputs[t.appliesWhen.key]===t.appliesWhen.equals).map(t=>t.title)).join('；'));
  lines.push('当前矩形空间草案不验证特殊流线、设备、曲面、结构、消防、无障碍或专业签审。');
  return lines.join('\n');
}

/**
 * Size an explicitly synthetic site for a newly created type study. This factory
 * has no surveyed site input: a location string is not a boundary. Keep the
 * building, programme and project controls unchanged; imported or saved projects
 * never pass through this helper. Centimetre rounding is upward so that a site
 * exactly sized to the coverage/FAR bound is not undersized by serialization.
 */
function syntheticTypeSite(project, inputs){
  const building=project.buildings[0],setbacks=project.site.setbacks;
  const baseWidth=Math.max(60,inputs.width+24,building.x+inputs.width+setbacks.east);
  const baseDepth=Math.max(44,inputs.depth+24,building.y+inputs.depth+setbacks.north);
  const footprint=inputs.width*inputs.depth,grossFloorArea=footprint*inputs.floorCount;
  const requiredArea=Math.max(baseWidth*baseDepth,footprint/project.constraints.maxCoverage,grossFloorArea/project.constraints.maxFloorAreaRatio);
  const scale=Math.sqrt(requiredArea/(baseWidth*baseDepth));
  const width=Math.ceil(baseWidth*scale*100)/100,depth=Math.ceil(baseDepth*scale*100)/100;
  return {width,depth,note:'合成场地假设：'+width+' m × '+depth+' m；由建筑包络、退界和既定项目覆盖率/容积率上限推导足够面积，未改变建筑尺寸、空间需求或控制阈值。该场地不是测绘、真实地块或规划许可；地点文字也不能替代真实边界。'};
}

/** A complete editable room/wall/opening draft, with source and approval gates intact. */
export function createProjectForType(input){
  const profile=resolveBuildingProfile(input),type=getBuildingType(profile.typeId),i=profile.inputs;
  if(i.floorCount*i.floorHeight>500)throw new RangeError('概念模型总高度超过当前 500 m 数据范围，请拆分研究范围；层数或层高未被截断。');
  let project=createBuildingProject({name:type.name+' · 类型化设计草案'});
  project.program=programsFor(profile);
  if(project.program.reduce((sum,p)=>sum+p.count,0)>350)throw new RangeError('组合需求超过当前 350 个房间执行上限；请拆成楼栋或分期，需求未被截断。');
  project.spaces=[];project.walls=[];project.openings=[];
  const syntheticSite=syntheticTypeSite(project,i);
  project.site.width=syntheticSite.width;project.site.depth=syntheticSite.depth;
  project.buildings[0].width=i.width;project.buildings[0].depth=i.depth;
  project.brief={use:profile.typeId,intent:buildTypeBrief(profile),location:i.location||'合成矩形场地；待补真实测绘和规划条件。'};
  if(project.brief.intent.length>6000)throw new RangeError('混合任务书超过当前 6000 字符范围，请拆分项目。');
  project.buildings[0].name=type.name+' · 概念包络';
  project.site.name='类型模板合成场地 · 非真实项目边界';
  project.levels=Array.from({length:i.floorCount},(_,index)=>({id:'L'+String(index+1).padStart(2,'0'),buildingId:project.buildings[0].id,name:(index+1)+'层',elevation:index*i.floorHeight,height:i.floorHeight,slabThickness:.25,locked:false}));
  // Factory limits remain explicitly synthetic project controls. Do not widen them
  // to turn checks green when the user's envelope or floors conflict with them.
  project.provenance={kind:'typology-concept',reference:profile.sourceCaseId?'案例研究 '+profile.sourceCaseId:'建筑谱系 '+profile.typeId,note:'所有面积、尺寸和容量是示例或用户假设。矩形草案不是参考案例的真实模型；规划阈值沿用软件示例输入，须替换为项目条件。'+syntheticSite.note,geometryReviewed:false};
  project.issues=[{id:'TYPE-REVIEW',title:'类型专业需求待设计与复核',discipline:'建筑 / 专业协同',status:'open',note:type.capability.limitations.join(' '),objectIds:[]}];
  project=generateBuildingLayout(normalizeBuildingProject(project),{strategy:type.strategy,corridorWidth:2.4});
  project.designProfile=clone(profile);
  return normalizeBuildingProject(project);
}

/** Pure checks against current geometry and inputs; cannot approve engineering. */
export function evaluateTypeRequirements(input,project=null){
  const profile=resolveBuildingProfile(input),checks=[],missingInputs=[];
  const add=(id,title,discipline,status,message,evidence=null)=>checks.push({id,title,discipline,status,message,...(evidence?{evidence}:{} )});
  for(const use of usesOf(profile)){
    const type=getBuildingType(use.typeId);
    for(const field of type.inputs){
      if(field.required&&typeof use.inputs[field.key]==='string'&&!use.inputs[field.key]){
        missingInputs.push({key:field.key,label:field.label,typeId:use.typeId});
        add(use.typeId+'.input.'+field.key,type.name+' · '+field.label,'任务书','pending','未提供必需的项目资料。');
      }
    }
    for(const t of type.tasks){
      const applicable=!t.appliesWhen||use.inputs[t.appliesWhen.key]===t.appliesWhen.equals;
      add(use.typeId+'.task.'+t.id,type.name+' · '+t.title,t.discipline,applicable?'pending':'not-applicable',applicable?'已识别专门任务；当前未实现专业求解和复核。':'本需求条件未启用；不代表其他相关义务自动豁免。');
    }
  }
  let analysis=null,normalized=null;
  if(project){
    try{normalized=normalizeBuildingProject(project);analysis=analyzeBuildingProject(normalized);}
    catch(error){add('project.schema','项目数据有效性','数据','fail',error.message);}
  }
  const expected=programsFor(profile);
  for(const requirement of expected){
    const spaces=normalized?.spaces.filter(s=>s.programId===requirement.id)??[];
    const countOK=spaces.length>=requirement.count;
    add('program.'+requirement.id,requirement.name+' · 数量预留','任务书',normalized?(countOK?'pass':'fail'):'pending',normalized?'需求 '+requirement.count+' 个；当前模型 '+spaces.length+' 个。仅比较空间单元数。':'尚未生成项目，无法验证空间预留。',{required:requirement.count,provided:spaces.length});
    if(normalized&&requirement.count>0){
      const undersized=spaces.filter(s=>s.width*s.depth+1e-6<requirement.targetArea);
      add('area.'+requirement.id,requirement.name+' · 目标净面积','建筑',countOK&&!undersized.length?'pass':'fail','目标 '+requirement.targetArea+' ㎡/个（示例或用户输入）；'+undersized.length+' 个已建空间不足。未折减面积要求。',{targetArea:requirement.targetArea,undersizedIds:undersized.map(s=>s.id)});
    }
  }
  if(normalized){
    add('project.geometry','矩形几何一致性','几何',analysis.summary.geometryValid?'pass':'fail',analysis.summary.geometryValid?'当前模型通过几何检查；该结果不验证用途专业适配。':'当前几何存在冲突，请查看工作台诊断。');
    const actual=normalized.designProfile;
    const matches=actual&&JSON.stringify(resolveBuildingProfile(actual))===JSON.stringify(profile);
    add('project.profile','任务书与模型类型绑定','数据',matches?'pass':'fail',matches?'当前模型保存了此类型需求。':'当前模型未绑定此需求，或类型需求已经发生变化。');
    // An explicitly preserved orthogonal study has several real buildings.
    // Its type brief describes their combined footprint envelope and maximum
    // storeys per building, not the first block or the sum of all storeys.
    // Existing single-envelope projects keep their original semantics.
    const multiBlock=normalized.provenance.kind==='massing-orthogonal-blocks';
    const perBuilding=multiBlock?normalized.buildings.map(building=>{
      const levels=normalized.levels.filter(level=>level.buildingId===building.id);
      const top=levels.length?Math.max(...levels.map(level=>level.elevation+level.height)):null;
      const bottom=levels.length?Math.min(0,...levels.map(level=>level.elevation)):null;
      return {buildingId:building.id,floorCount:levels.length,topElevation:top,height:levels.length?top-bottom:null};
    }):null;
    const bounds=multiBlock?{
      width:Math.max(...normalized.buildings.map(b=>b.x+b.width))-Math.min(...normalized.buildings.map(b=>b.x)),
      depth:Math.max(...normalized.buildings.map(b=>b.y+b.depth))-Math.min(...normalized.buildings.map(b=>b.y)),
      floorCount:Math.max(...perBuilding.map(building=>building.floorCount))
    }:null;
    for(const key of ['floorCount','width','depth','floorHeight']){
      const actualValue=key==='floorHeight'?null:multiBlock?bounds[key]:key==='floorCount'?normalized.levels.length:normalized.buildings[0]?.[key];
      const matchesGeometry=key==='floorHeight'?normalized.levels.every(l=>Math.abs(l.height-profile.inputs.floorHeight)<1e-8):Math.abs(actualValue-profile.inputs[key])<1e-8;
      const evidence=multiBlock?{semantics:'all-building-bounds-and-maximum-storeys',expected:profile.inputs[key],actual:key==='floorHeight'?[...new Set(normalized.levels.map(level=>level.height))]:actualValue,buildingCount:normalized.buildings.length,maximumTopElevation:Math.max(...perBuilding.filter(building=>building.topElevation!==null).map(building=>building.topElevation)),perBuilding}:null;
      add('envelope.'+key,'概念包络 · '+getBuildingType(profile.typeId).inputs.find(f=>f.key===key).label,'任务书',matchesGeometry?'pass':'fail',matchesGeometry?(multiBlock?'类型宽深对应所有楼栋的总外包络，层数对应单栋最大层数；逐层层高仍按原任务书核对。':'当前几何与类型需求一致。'):'模型控制参数与类型需求不一致；需明确选择保留哪一方。',evidence);
    }
  }
  if(profile.mixedUses.length>1){
    const targetTotals=usesOf(profile).map(use=>({typeId:use.typeId,share:use.share,targetNetArea:expected.filter(p=>p.id.startsWith('P-'+use.typeId.replaceAll('.','-')+'-')).reduce((sum,p)=>sum+p.targetArea*p.count,0)}));
    add('mixed.allocations','混合用途份额与面积分配','任务书','pending','份额表示整个项目的意向用途分配；各类房间需求独立保留。尚未求解楼层分区、共享交通和总建筑面积配额。',{uses:targetTotals});
    add('mixed.interfaces','复合用途的界面与运营分流','建筑 / 消防','pending','需要设计各用途的到达、垂直交通、后勤、防火和运营界面。');
  }
  for(const [key,value] of Object.entries(profile.axes)){
    const a=TYPOLOGY_AXES[key],label=a.options.find(o=>o.value===value).label;
    add('axis.'+key,a.label+' · '+label,'类型研究','pending','已记录设计背景；此维度尚未驱动专门几何或工程求解。');
  }
  add('source.review','源资料与参考案例复核','输入','pending',profile.sourceCaseId?'参考案例只提供研究背景，当前草案不拥有该建筑的测绘精度或授权模型。':'场地、测绘、规划条件和业主任务书需项目团队确认。');
  add('engineering.approval','专业设计与工程交付签审','交付','pending','本模块没有授权签审、专业计算结果或规范符合性证明。');
  const counts={pass:0,fail:0,pending:0,notApplicable:0};for(const check of checks)counts[check.status==='not-applicable'?'notApplicable':check.status]++;
  return {checks,missingInputs,summary:{...counts,geometryValid:analysis?.summary.geometryValid??false,engineeringApproved:false},engineeringApproved:false};
}

export function searchBuildingTypes(query=''){
  if(typeof query!=='string'||query.length>300)throw new TypeError('检索词必须为不超过 300 字符的文本');
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return BUILDING_FAMILIES.flatMap(f=>f.types.map(t=>({...t,familyId:f.id,familyName:f.name}))).filter(t=>terms.every(term=>[t.id,t.name,t.summary,t.familyName,...t.tags].join(' ').toLowerCase().includes(term))).map(clone);
}

// A frozen catalog prevents UI form edits from mutating defaults in future projects.
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
BUILDING_FAMILIES.forEach(freeze);Object.freeze(BUILDING_FAMILIES);
Object.values(TYPOLOGY_AXES).forEach(freeze);
