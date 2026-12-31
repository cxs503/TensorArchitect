/** Discoverable tools are a capability base, not the set of permitted tasks.
 * Missing capability should create a development task in the agent runtime.
 * Adapter presence never implies that an external service is connected.
 */
import {normalizeAgentScene,analyzeAgentScene,agentSceneMesh,exportAgentSceneSVG,exportAgentSceneOBJ} from './agent-scene.js';
import {listDesignCalculators,runDesignCalculation} from './design-calculations.js';
import {listNewProfessionalTools,runProductionTool} from './production-tools.js';
import {createProjectDossier,normalizeProjectDossier,setActiveProjectModel,analyzeProjectDossier,planProjectDisciplines,updateProjectDossierInfo,addProjectDocument,setProjectCondition,addProjectRequirement,addProjectStandard,addProjectDecision,addProjectReference,addProjectReview,updateProjectRequirement,updateProjectStandard,updateProjectDecision,updateProjectReference} from './project-dossier.js';
import {extractBriefRequirements} from './project-documents.js';
import {normalizeSketchUpExchange,analyzeSketchUpExchange,exportSketchUpOBJ,exportSketchUpSVG} from './sketchup-exchange.js';
import {analyzeCadContract,inspectCadBytes} from './cad-delivery.js';
import {exportAgentSceneBlender} from './agent-blender.js';
import {createPhotoStairProject,normalizePhotoStairProject,buildPhotoStairModel,photoStairReview,exportPhotoStairSVG,exportPhotoStairDXF,exportPhotoStairOBJ,exportPhotoStairDAE} from './photo-reconstruction.js';
import {buildPhotoDrawingSet,exportPhotoDrawingDXF} from './photo-drawing-set.js';

const sceneEvidence=['tests/agent-scene.test.mjs'];
const sceneScope='有限坐标下的场景格式、几何拓扑、边界、显式数量/面积/路径检查；不证明美学、完整功能、法规或工程合格。';
const built=(id,name,description,outputs)=>({id,version:'1.0.0',name,description,availability:'builtin',inputFormat:'tensorarchitect-agent-scene',outputFormats:outputs,source:'dist/core/agent-scene.js',verification:{scope:sceneScope,evidenceFiles:sceneEvidence}});
const catalog=[
  {id:'scene.import.park-gis',version:'1.0.0',name:'项目公园边界与步道导入',description:'按资料版本和原件摘要读取选定的 Esri 投影场地边界与步道，将设计宽度和中心线带入米制场景。',availability:'builtin',inputFormat:'{dossier,projectId,sourceRevision,boundary:{documentId,text,objectIds},trails:{documentId,text,objectIds},widthM}',outputFormats:['tensorarchitect-park-gis-intake'],source:'dist/core/agent-park-gis.js',verification:{scope:'EPSG:2926/26910 二维单环边界和单段折线，宽度为显式方案条件。',evidenceFiles:['tests/agent-park-gis.test.mjs']}},
  built('scene.validate','场景几何校验','规范化通用多边形、路径、体块、圆柱与球体；自由语义类别，无预设项目类型。',['tensorarchitect-agent-scene']),
  built('scene.analyze','场景指标与要求检查','计算真实几何、场地范围与有明确输入的要求；未计算项目保持 unknown。',['application/json']),
  built('scene.mesh','实际场景网格','把同一场景转成三角面与可定位对象，供查看和渲染使用。',['indexed-triangle-mesh']),
  built('scene.export.svg','总平面 SVG','从实际场景投影产生可查看的矢量平面，不替代施工图。',['image/svg+xml']),
  built('scene.export.obj','场景 OBJ','导出同源、米制、Z 向上的三角网格，保留对象 ID。',['model/obj']),
  {...built('scene.export.blender','同源 Blender 脚本','把实际三角网格封装为安全载荷；脚本可在 Blender 中保存可编辑场景、真实渲染并记录来源哈希。脚本导出本身不等于已经渲染。',['text/x-python']),source:'dist/core/agent-blender.js',verification:{scope:'生成脚本的安全载荷、同源网格和独立可信样例的实际 CPU 渲染/场景回读；不证明公网渲染执行器已连接。',evidenceFiles:['tests/agent-blender.test.mjs','docs/validation/agent-scene/render-evidence.json','docs/validation/agent-scene/readback-evidence.json']}},
  {id:'building.layout',version:'1.0.0',name:'既定建筑平面布局',description:'在已有建筑包络和空间需求内生成正交房间；三种走道策略是此专项工具的适用范围。',availability:'builtin',inputFormat:'tensorarchitect-building-project + layout parameters',outputFormats:['tensorarchitect-building-project'],source:'dist/core/building-project.js',verification:{scope:'冻结需求的正交建筑空间布局；不适用于任意场地或景观任务。',evidenceFiles:['tests/design-mission.test.mjs','tests/building-project.test.mjs']}},
  {id:'building.windows',version:'1.0.0',name:'实际外窗检查',description:'检查指定空间需求是否存在实际暴露到室外的窗洞。',availability:'builtin',inputFormat:'building project + programIds',outputFormats:['application/json'],source:'dist/core/design-mission-geometry.js',verification:{scope:'窗洞与遮挡拓扑；不代表采光、通风或规范通过。',evidenceFiles:['tests/design-mission.test.mjs']}},
  {id:'building.connectivity',version:'1.0.0',name:'建筑交通连通检查',description:'从实际空间、门洞及楼梯形成连接图。',availability:'builtin',inputFormat:'tensorarchitect-building-project',outputFormats:['application/json'],source:'dist/core/design-mission-geometry.js',verification:{scope:'已建模的公共空间与真实开口连通性；不证明完整疏散和无障碍。',evidenceFiles:['tests/design-mission.test.mjs']}},
  {id:'building.export.ifc',version:'1.0.0',name:'建筑 IFC4 交付',description:'从规范建筑项目导出 IFC4；通用场景需要单独的语义转换模块。',availability:'builtin',inputFormat:'tensorarchitect-building-project',outputFormats:['application/x-step'],source:'dist/core/building-io.js',verification:{scope:'现有建筑实体与关联关系的导出范围；并非任意几何的无损 BIM 转换。',evidenceFiles:['tests/building-io.test.mjs','docs/building-engineering-delivery-validation.json']}},
  {id:'sketch.import.dxf',version:'1.0.0',name:'草图 DXF 线段导入',description:'读取有界 ASCII DXF 的平面 LINE/LWPOLYLINE，保留原坐标与图层；未选线段不会被当作墙。',availability:'builtin',inputFormat:'{text,name?,unit?}',outputFormats:['tensorarchitect-sketch-candidate'],source:'dist/core/sketch-intake.js',verification:{scope:'受支持的直线实体、单位与来源摘要；曲线、块、三维实体须另行处理。',evidenceFiles:['tests/sketch-intake.test.mjs']}},
  {id:'sketch.building',version:'1.0.0',name:'经确认草图生成原生 BIM',description:'按已确认的墙线、比例、层高、墙厚与板厚生成 BIM，保留斜墙和多边形；缺少确认不生成模型。',availability:'builtin',inputFormat:'{candidate,options:{calibration,levelHeight,wallThickness,slabThickness,geometryConfirmed,...}}',outputFormats:['tensorarchitect-building-project'],source:'dist/core/sketch-intake.js',verification:{scope:'来源对应的已确认几何转换；不推断结构体系、荷载、配筋或机电方案。',evidenceFiles:['tests/sketch-intake.test.mjs']}},
  {id:'construction.review',version:'1.0.0',name:'多专业深化与预算核对',description:'汇总同源几何、已有计算、工程量、各专业缺项及预算。未知价格、过期输入与未实现验算分别列出。',availability:'builtin',inputFormat:'{project,context?}',outputFormats:['tensorarchitect-construction-review'],source:'dist/core/construction-workflow.js',verification:{scope:'当前已实现能力与缺项的可追溯核对；成本达标不等于工程合规。图纸和完整ZIP由工程工作台从同一版本导出。',evidenceFiles:['tests/construction-workflow.test.mjs']}},
  {id:'sketch.recognize',version:'1.0.0',name:'草图视觉识别适配',description:'通过 /api/sketch/recognize 识别实际 PNG/JPEG 像素，须单独配置视觉模型并提交来源摘要；本工具目录不执行网络推理。',availability:'external-adapter',inputFormat:'{image:{name,mime,base64,sha256},brief?}',outputFormats:['tensorarchitect-sketch-candidate'],source:'server/sketch-service.js',verification:{scope:'图像容器、输入边界、返回候选与来源绑定；模型输出必须叠加检查和人工定标。',evidenceFiles:['tests/sketch-service.test.mjs','tests/sketch-gateway.test.mjs']}},
  {id:'blender.render',version:'1.0.0',name:'Blender 实体建模与渲染适配',description:'可对接真实 Blender 执行服务；运行时必须另行确认连接、输入和返回证据。',availability:'external-adapter',inputFormat:'executor-specific project or scene',outputFormats:['application/x-blender','image/png','image/jpeg'],source:'server/mission-executors.js',verification:{scope:'已有独立 Blender 场景执行证据；本目录不证明持续服务已配置或本次任务已运行。',evidenceFiles:['docs/mission-blender-validation.json','tests/mission-executors.test.mjs']}},
  {id:'tensorfem.solve',version:'1.0.0',name:'TensorFEM 分析适配',description:'对明确的结构模型、材料、边界与荷载提交计算；需实际执行器。',availability:'external-adapter',inputFormat:'confirmed structural analysis model',outputFormats:['application/json'],source:'server/mission-executors.js',verification:{scope:'独立二维框架数值算例；不代表任意新建筑的完整结构验算。',evidenceFiles:['docs/mission-tensorfem-validation.json','tests/mission-tensor-result.test.mjs']}},
];
const preparationTool=(id,name,description,inputFormat,source,evidenceFiles,scope)=>({id,name,description,version:'1.0.0',availability:'builtin',inputFormat,outputFormats:[id==='sketchup.export.obj'?'model/obj':id==='sketchup.export.svg'?'image/svg+xml':'application/json'],source:id==='project.brief.extract'?'dist/core/project-documents.js':source,verification:{scope,evidenceFiles}});
for(const [id,name,description] of [
 ['project.dossier.create','建立真实项目档案','建立有版本的项目输入和专业范围。'],
 ['project.dossier.analyze','检查项目资料与条件','检查实际登记的输入来源、缺项、对标覆盖和历史复核。'],
 ['project.dossier.plan','编排专业设计任务','逐项列出前置依赖、图纸与计算成果，以及未具备的专业能力。'],
 ['project.dossier.update','更新项目记录','以明确 operation 调用相同严格接口；变更自动使旧复核过期。'],
 ['project.brief.extract','提取原文需求','保留任务书原文与行号，形成待确认条目；不推测未提供条件。']
])catalog.push(preparationTool(id,name,description,'project dossier or documented operation','dist/core/project-dossier.js',['tests/project-dossier.test.mjs','tests/project-intake-files.test.mjs'],'项目输入记录、依赖与验收证据；不代替专业计算或施工批准。'));
for(const [id,name,description] of [
 ['sketchup.validate','SketchUp 交换校验','校验 Desktop 导出的米制实例、变换、材质与实际三角形。'],
 ['sketchup.analyze','SketchUp 实际几何检查','计算交换模型包围尺寸与逐面面积，保留来源和缺项。'],
 ['sketchup.export.obj','SketchUp 同源 OBJ','从真实交换几何导出可查看网格。'],
 ['sketchup.export.svg','SketchUp 参考投影','从真实交换几何产生轴测或俯视参考图。']
])catalog.push(preparationTool(id,name,description,'tensorarchitect-sketchup-exchange','dist/core/sketchup-exchange.js',['tests/sketchup-exchange.test.mjs'],'参考几何，不原生解析 SKP、不自动重建工程 BIM、不证明施工设计。'));
for(const calculator of listDesignCalculators())catalog.push({...preparationTool(calculator.id,calculator.name,calculator.description,'explicit SI inputs with source evidence','dist/core/design-calculations.js',['tests/design-calculations.test.mjs'],calculator.scope),inputExample:calculator.inputExample,inputUnits:calculator.inputUnits,limitations:calculator.limitations,sources:calculator.sources});
catalog.push(preparationTool('cad.contract','CAD 接收条件检查','检查接收软件、DWG 版本、单位、图层、字体、图框与打印约定。','CAD contract','dist/core/cad-delivery.js',['tests/project-intake-files.test.mjs'],'交付约定完整性；不代表原生 CAD 已完成验收。'));
catalog.push(preparationTool('cad.inspect','CAD 文件内容初检','检查实际 DWG 文件头或 ASCII DXF 结构、单位与实体；原生回读另行执行。字节数组或 Base64 二选一，本地上限 2 MiB；HTTP 请求仍有 1 MiB 总体限制。','{name,base64:string} or {name,bytes:[0..255]}','dist/core/cad-delivery.js',['tests/project-intake-files.test.mjs'],'有界文件识别及 DXF 语法初检，不等于图纸内容或完整原生文件验证。'));
catalog.push({id:'cad.dwg.convert',version:'1.0.0',name:'原生 DWG 转换与回读',description:'通过已配置的本机 ODA 引擎真实转换 DXF 并回读；未配置时保留 requires-executor。',availability:'external-adapter',inputFormat:'local DXF file + receiving contract',outputFormats:['application/acad','application/json'],source:'scripts/cad-delivery.py',verification:{scope:'本机 ezdxf 实际 DXF 审计及执行器配置测试；原生 DWG 转换须另有实际执行证据。',evidenceFiles:['tests/test_cad_delivery.py','docs/CAD_DELIVERY.md']}});
const freeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child);}return value;};
for(const [id,name,format] of [['project.review.report','项目深化审阅报告与摘要','application/json'],['project.review.export.html','可打印的项目深化审阅报告','text/html']])catalog.push({
  id,name,version:'1.0.0',availability:'builtin',
  description:'从当前档案与实际保存的计算记录整理资料来源、专业任务、历史状态及 CAD 交付要求；不调用模型，不补造计算或审签。HTTP 仍受既有 1 MiB 请求和 16 MiB 代理响应上限约束，大型报告可在工作台本机生成。',
  inputFormat:'{dossier,calculations?,exchange?,cad?}',outputFormats:[format],source:'dist/core/project-review-report.js',
  verification:{scope:'有界离线报告、安全转义及实际记录时效；不证明输入真实性、原件存在或工程符合性。',evidenceFiles:['tests/project-review-report.test.mjs','tests/project-review-tools.test.mjs']},
});
for(const [id,name,format] of [
  ['photo.stair.create','创建照片楼梯复测项目','tensorarchitect-photo-stair'],
  ['photo.stair.validate','校验楼梯参数及证据引用','tensorarchitect-photo-stair'],
  ['photo.stair.mesh','生成同源楼梯与栏杆实体','indexed-triangle-mesh'],
  ['photo.stair.review','检查复测尺寸与深化缺项','application/json'],
  ['photo.stair.export.svg','照片楼梯平立剖与详图','image/svg+xml'],
  ['photo.stair.export.dxf','照片楼梯毫米制二维DXF','application/dxf'],
  ['photo.stair.export.obj','照片楼梯语义分组OBJ','model/obj'],
  ['photo.stair.export.dae','照片楼梯SketchUp导入DAE','model/vnd.collada+xml'],
])catalog.push({id,name,version:'1.0.0',availability:'builtin',inputFormat:'tensorarchitect-photo-stair or {project,view?}',outputFormats:[format],source:'dist/core/photo-reconstruction.js',
  description:'双跑折返楼梯专项工具；输入具有来源状态的显式参数，生成同源可编辑实体与复测图。创建项目仅使用标记为假设的初值，不表示识别了图片。',
  verification:{scope:'几何、证据引用、单位与同源出图；不包含自动摄影测量、隐蔽构造、结构验算或施工审签。',evidenceFiles:['tests/photo-reconstruction.test.mjs','tests/photo-reconstruction-integration.test.mjs']}});
for(const [id,name,format] of [['photo.stair.drawing-set','生成可重复出图的A3建筑施工图初稿','application/json'],['photo.stair.export.drawing-dxf','导出当前版施工图初稿DXF','application/dxf']])catalog.push({id,name,version:'1.0.0',availability:'builtin',inputFormat:'{project,settings?}',outputFormats:[format],source:'dist/core/photo-drawing-set.js',description:'按同一参数快照生成图号、版次、实际比例和尺寸状态完整的建筑图册；暂定尺寸可以直接出图，修改后可重新生成。',verification:{scope:'尺寸、几何、图册比例与版本信息的一致性；隐蔽构造及工程签发仍待专业深化。',evidenceFiles:['tests/photo-drawing-set.test.mjs','tests/photo-drawing-export.test.mjs']}});
catalog.push({id:'photo.recognize',name:'多照片视觉观察与尺寸候选',version:'1.0.0',availability:'external-adapter',inputFormat:'images with source SHA256 and optional brief',outputFormats:['application/json'],source:'server/photo-reconstruction-service.js',
  description:'经 /api/photo-reconstruction/recognize 调用已配置的视觉模型，最多6张照片。返回来源绑定的待审阅观察和可读尺寸候选；不自动覆盖模型，不从典型尺寸补数。',
  verification:{scope:'受限图像输入、实际字节摘要、候选字段与引用校验；单元测试为明确夹具，云端推理须单独记录。',evidenceFiles:['tests/photo-reconstruction-service.test.mjs']}});
catalog.push({id:'photo.stair.export.rhino',name:'原生Rhino模型本机导出',version:'1.0.0',availability:'external-adapter',inputFormat:'local tensorarchitect-photo-stair JSON',outputFormats:['model/vnd.rhino','application/pdf'],source:'scripts/export-photo-reconstruction.py',
  description:'本机执行器从同一JS参数快照写入毫米制3DM封闭Extrusion/BRep、回读并形成复测PDF；浏览器导出或工具登记本身不证明该执行器已连接。',
  verification:{scope:'本机rhino3dm、ezdxf、pycollada独立文件回读；Rhino/SketchUp桌面端验收另行记录。',evidenceFiles:['docs/PHOTO_RECONSTRUCTION.md']}});
for(const [id,name,format,source,scope,evidence] of [
  ['structure.frame3d.solve','三维直杆线弹性静力计算','application/json','structural-frame3d.js','6自由度空间直杆、显式材料截面与局部坐标、荷载及支座；未实现抗震、壳墙、稳定或配筋设计。','structural-frame3d'],
  ['structure.frame3d.combinations','三维结构工况、组合与包络','application/json','structural-frame3d.js','显式组合系数、多工况实际求解与数值平衡；不自动选择规范组合系数或证明结构整体合规。','structural-frame3d'],
  ['structure.frame3d.report','结构静力计算书','text/html','structural-frame3d.js','从同一输入重新计算，输出可打印输入、方法、反力、位移与杆端力记录；不是完整法定结构计算书。','structural-frame3d'],
  ['energy.operational.calculate','分时能源与运营碳计算','application/json','operational-energy.js','对显式负荷、效率、光伏及排放因子积分；区分完整公历年与部分时段，不生成动态冷热负荷。','operational-energy'],
  ['energy.operational.compare','同服务边界能源方案比较','application/json','operational-energy.js','严格相同需求、时段、面积、气象和排放因子下比较供能技术；不把降低服务水平当节能。','operational-energy'],
  ['energy.operational.report','能源与运营碳计算书','text/html','operational-energy.js','从输入重算的分项能源、光伏自用/外送与碳核算；未证明规范、绿建等级或低碳认证。','operational-energy'],
  ['engineering.workspace.create','建立全专业工程工作区','application/json','engineering-delivery.js','统一项目、档案、设计版本及计算任务；总图、结构、机电、精装修与节能的成果覆盖明确登记。','engineering-delivery'],
  ['engineering.workspace.run','执行工程计算与成果覆盖检查','application/json','engineering-delivery.js','重新执行真实计算，检查模型版本、对象引用、数值要求与专业缺项；不继承用户传入的通过标记。','engineering-delivery'],
  ['engineering.delivery.prepare','生成同源工程计算与CAD/BIM交付包','application/json','engineering-delivery.js','从同一快照生成计算书、已建模对象专业投影、IFC与SHA-256清单；完整施工深度仍按缺项保存。','engineering-delivery'],
])catalog.push({id,name,version:'1.0.0',availability:'builtin',inputFormat:id.startsWith('engineering.')?'tensorarchitect-engineering-workspace or create options':id.startsWith('structure.')?'tensorarchitect-frame3d or {model,options?}':'tensorarchitect-operational-energy or {baseline,design}',outputFormats:[format],source:'dist/core/'+source,description:scope+' HTTP仍有现有请求与响应大小限制；大项目可在本机工作台或CLI执行。',verification:{scope,evidenceFiles:['tests/'+evidence+'.test.mjs']}});
function productionEvidence(id){
 if(id==='plumbing.mapped-hydronic-pipe-budget.bim')return {source:'project-delivery/mapped-pipe-stage.js',evidenceFiles:['tests/project-delivery/mapped-pipe-stage.test.mjs']};
 if(id==='hvac.cross-service-envelope.bim')return {source:'project-tasks/cross-service-production.js',evidenceFiles:['tests/project-tasks/cross-service-production.test.mjs','tests/hvac/room-condition-fan-handoff.test.mjs']};
 if(['structure.plate-frame.coupled','structure.wall-plate-frame.coupled'].includes(id))return {source:'structural/coupled-production-tools.js',evidenceFiles:['tests/project-tasks/coupled-production.test.mjs','tests/structural/plate-frame-coupling.test.mjs','tests/structural/wall-plate-frame.test.mjs','docs/work-packages/WP-004/coupled-production-20261210/validation.json']};
 if(id==='structure.rc.footing-closed-cage.bim')return {source:'project-tasks/footing-rc-production.js',evidenceFiles:['tests/project-tasks/footing-rc-production.test.mjs','tests/structural-detailing/rc-footing-closed-cage.test.mjs']};
 if(id==='structure.rc.footing-u-link-shear-pitch.bim')return {source:'project-tasks/footing-rc-production.js',evidenceFiles:['tests/project-tasks/footing-rc-production.test.mjs','tests/structural-detailing/rc-footing-u-link-shear-pitch.test.mjs']};
 if(id==='structure.rc.footing-open-cage.bim')return {source:'project-tasks/footing-rc-production.js',evidenceFiles:['tests/project-tasks/footing-rc-production.test.mjs','tests/structural-detailing/rc-footing-selected-open-cage.test.mjs']};
 if(id==='structure.rc.footing-longitudinal.bim')return {source:'project-tasks/footing-rc-production.js',evidenceFiles:['tests/project-tasks/footing-rc-production.test.mjs','tests/structural-detailing/rc-footing-longitudinal-selection.test.mjs']};
 if(id==='structure.rc.footing-biaxial.bim')return {source:'project-tasks/footing-rc-production.js',evidenceFiles:['tests/project-tasks/footing-rc-production.test.mjs','tests/structural-detailing/rc-footing-biaxial-replay.test.mjs']};
 if(id==='interiors.finish-budget-options.bim')return {source:'project-tasks/finish-budget-production.js',evidenceFiles:['tests/project-tasks/finish-budget-production.test.mjs','tests/cost/finish-budget-options.test.mjs']};
 if(id==='interiors.finish-material-variation.bim')return {source:'project-tasks/finish-variation-production.js',evidenceFiles:['tests/project-tasks/finish-variation-production.test.mjs','tests/cost/finish-material-variation.test.mjs']};
 if(id==='interiors.mixed-maintenance.bim')return {source:'project-tasks/mixed-maintenance-production.js',evidenceFiles:['tests/production-advanced-integration.test.mjs','tests/mep-layout/authored-ceiling-round-maintenance.test.mjs']};
 if(id==='interiors.ceiling-opening-equipment.bim')return {source:'project-tasks/ceiling-opening-production.js',evidenceFiles:['tests/project-tasks/ceiling-opening-production.test.mjs','tests/mep-layout/ceiling-opening-equipment.test.mjs']};
 if(id==='plumbing.parallel-pump-duty.bim')return {source:'project-tasks/parallel-pump-production.js',evidenceFiles:['tests/project-tasks/parallel-pump-production.test.mjs','tests/plumbing/parallel-pump-duty.test.mjs']};
 if(id==='fire.parallel-tank-npsh.bim')return {source:'project-tasks/tank-pump-production.js',evidenceFiles:['tests/project-tasks/tank-pump-production.test.mjs','tests/fire/parallel-tank-npsh.test.mjs']};
 if(id==='fire.tank-pump-electric-npsh.bim')return {source:'project-tasks/tank-pump-production.js',evidenceFiles:['tests/project-tasks/tank-pump-production.test.mjs','tests/fire/tank-pump-electric-duty.test.mjs','tests/fire/tank-pump-npsh.test.mjs']};
 if(id==='fire.tank-pump-npsh.bim')return {source:'project-tasks/tank-pump-production.js',evidenceFiles:['tests/project-tasks/tank-pump-production.test.mjs','tests/fire/tank-pump-drawdown.test.mjs','tests/fire/tank-pump-npsh.test.mjs']};
 if(id==='electrical.radial-load-route-delivery.bim')return {source:'project-tasks/radial-load-production.js',evidenceFiles:['tests/project-tasks/radial-load-production.test.mjs','tests/electrical/radial-load-route-delivery.test.mjs','docs/work-packages/WP-004/radial-load-production-20261212.json']};
 if(id==='plumbing.room-mep-coverage.bim')return {source:'project-tasks/room-mep-production.js',evidenceFiles:['tests/design-production.test.mjs','tests/plumbing/room-mep-coverage.test.mjs']};
 if(id==='hvac.room-air-system.bim')return {source:'project-tasks/room-air-system-production.js',evidenceFiles:['tests/project-tasks/fan-tree-production.test.mjs','tests/hvac/room-fan-coil-delivery.test.mjs','tests/hvac/room-air-return-route.test.mjs','docs/work-packages/WP-004/room-air-system-production-20261212.json']};
 if(id==='hvac.room-fan-service.bim')return {source:'project-tasks/room-fan-production.js',evidenceFiles:['tests/project-tasks/fan-tree-production.test.mjs','tests/hvac/room-fan-service-delivery.test.mjs','docs/work-packages/WP-004/room-fan-production-20261212.json']};
 if(id==='hvac.fan-supply-tree.bim')return {source:'project-tasks/fan-tree-production.js',evidenceFiles:['tests/project-tasks/fan-tree-production.test.mjs','tests/hvac/pressure-driven-supply-tree.test.mjs','docs/work-packages/WP-004/fan-tree-production-20261211.json']};
 if(id==='plumbing.gravity-drainage.bim')return {source:'project-tasks/gravity-drainage-production.js',evidenceFiles:['tests/project-tasks/gravity-drainage-production.test.mjs','tests/plumbing/gravity-drainage.test.mjs','docs/work-packages/WP-013/gravity-drainage-20261210.json','docs/work-packages/WP-004/gravity-drainage-integration-20261210.json']};
 if(id==='structure.plate.bim-mesh')return {source:'structural/plate-production-tools.js',evidenceFiles:['tests/structural/bim-mesh-plate.test.mjs','docs/work-packages/WP-010/bim-mesh-plate-20261210.json']};
 if(id==='structure.plate.mesh')return {source:'structural/plate-production-tools.js',evidenceFiles:['tests/structural/mesh-mindlin-plate.test.mjs','tests/production-advanced-integration.test.mjs','docs/work-packages/WP-010/mesh-mindlin-plate-20261210.json']};
 if(id.startsWith('structure.plate.'))return {source:'structural/plate-production-tools.js',evidenceFiles:['tests/production-advanced-integration.test.mjs','tests/structural/bim-rectangular-plate.test.mjs','docs/work-packages/WP-010/rectangular-mindlin-plate-v8-20261210.json']};
 if(id==='structure.rc.detailing.straight')return {source:'reinforcement-design.js',evidenceFiles:['tests/reinforcement-design.test.mjs','docs/reinforcement-independent-validation.json']};
 if(['structure.frame3d.modal','structure.frame3d.response-spectrum','structure.frame3d.buckling'].includes(id))return {source:'structural-advanced-tools.js',evidenceFiles:['tests/structural-advanced.test.mjs','tests/structural-advanced-production.test.mjs','docs/structural-advanced-independent-validation.json']};
 if(['plumbing.hydraulic-network','electrical.short-circuit-coordination'].includes(id))return {source:'mep-advanced-tools.js',evidenceFiles:['tests/mep-advanced-tools.test.mjs','docs/mep-advanced-independent-validation.json']};
 if(id.startsWith('hvac.building-thermal.')||id.startsWith('energy.building-thermal.'))return {source:'building-thermal-tools.js',evidenceFiles:['tests/building-thermal.test.mjs','docs/validation/building-thermal-independent-v020.json','scripts/validate-building-thermal-annual-delivery.mjs']};
 if(id.startsWith('structure.'))return {source:'structural-design.js',evidenceFiles:['tests/structural-design.test.mjs']};
 if(id.startsWith('architecture.')||id.startsWith('site.')||id.startsWith('interiors.'))return {source:'architectural-design.js',evidenceFiles:['tests/architectural-design.test.mjs']};
 return {source:'mep-system-design.js',evidenceFiles:['tests/mep-system-design.test.mjs']};
}
for(const t of listNewProfessionalTools()){const evidence=productionEvidence(t.id);catalog.push({...t,version:'1.0.0',availability:'builtin',inputFormat:'explicit professional design input',outputFormats:['application/json'],source:'dist/core/'+evidence.source,verification:{scope:t.description,evidenceFiles:evidence.evidenceFiles}});}
for(const [id,name] of [['production.workspace.create','创建全专业设计生产工作区'],['production.workspace.run','按依赖执行专业设计与补录检查'],['production.task.create','创建专业任务参数模板'],['production.tools.list','列出专业设计工具与输入输出单位'],['production.delivery.prepare','生成全专业设计生产阶段交付包']])catalog.push({id,name,description:'版本绑定的专业任务、真实计算、图纸与待补资料；未知项目条件保留待补，不授予施工批准。',version:'1.0.0',availability:'builtin',inputFormat:'documented design production input',outputFormats:['application/json'],source:'dist/core/design-production.js',verification:{scope:'实际任务编排、数据传递、A3专业表图与同源模型交付',evidenceFiles:['tests/design-production.test.mjs','tests/production-drawings.test.mjs']}});
export const AGENT_TOOL_CATALOG=freeze(catalog);
export function listAgentTools(query='') { const q=typeof query==='string'?query:query?.query??'';if(typeof q!=='string'||q.length>1000)throw new TypeError('工具检索文字无效');const terms=q.toLowerCase().trim().split(/\s+/).filter(Boolean);return structuredClone(catalog.filter(item=>terms.every(term=>JSON.stringify(item).toLowerCase().includes(term)))); }
export function getAgentTool(id) { const item=catalog.find(tool=>tool.id===id);return item?structuredClone(item):null; }
export async function executeAgentTool(id,input) {
  const tool=getAgentTool(id);if(!tool)throw new RangeError('未发现工具 '+id+'；需要检索、组合或开发能力。');
  if(tool.availability==='external-adapter')return {executed:false,status:'requires-executor',toolId:id,message:'存在适配代码，须由运行时绑定和核验真实执行器；未进行本次计算。'};
  if(listNewProfessionalTools().some(t=>t.id===id))return runProductionTool(id,input);
  if(id.startsWith('production.')){
    const m=await import('./design-production.js');
    if(id==='production.tools.list')return m.listProductionTools();
    if(id==='production.workspace.create')return m.createDesignProduction(input);
    if(id==='production.task.create')return m.createProductionTask(input.toolId,input.options??{});
    if(id==='production.workspace.run')return m.runDesignProduction(input?.workspace??input,input?.workspace?input.options??{}:{});
    const {files,manifest,report,zipSHA256,bytes}=await m.createProductionDelivery(input?.workspace??input,input?.workspace?input.options??{}:{});return {files,manifest,summary:report.summary,zipSHA256,zipByteLength:bytes.length};
  }
  if(id.startsWith('structure.frame3d.')){
    const m=await import('./structural-frame3d.js'),model=input?.model??input,options=input?.model?input.options??{}:{};
    if(id==='structure.frame3d.solve')return m.solveLinearFrame3D(model,options);
    if(id==='structure.frame3d.combinations')return m.runFrame3DLoadCombinations(model,options);
    return m.exportFrame3DCalculationHTML(model,options);
  }
  if(id.startsWith('energy.operational.')){
    const m=await import('./operational-energy.js');
    if(id==='energy.operational.calculate')return m.calculateOperationalEnergy(input);
    if(id==='energy.operational.compare')return m.compareOperationalEnergy(input?.baseline,input?.design);
    return m.exportOperationalEnergyHTML(input);
  }
  if(id.startsWith('engineering.')){
    const m=await import('./engineering-delivery.js');
    if(id==='engineering.workspace.create')return m.createEngineeringWorkspace(input);
    if(id==='engineering.workspace.run')return m.runEngineeringWorkspace(input?.workspace??input,input?.workspace?input.options??{}:{});
    const {files,manifest,report,zipSHA256,bytes}=await m.createEngineeringDelivery(input?.workspace??input,input?.workspace?input.options??{}:{});
    return {files,manifest,summary:report.summary,zipSHA256,zipByteLength:bytes.length};
  }
  if(id==='photo.stair.create')return createPhotoStairProject();
  if(id==='photo.stair.validate')return normalizePhotoStairProject(input?.project??input);
  if(id==='photo.stair.mesh')return buildPhotoStairModel(input?.project??input);
  if(id==='photo.stair.review')return photoStairReview(input?.project??input);
  if(id==='photo.stair.export.svg')return exportPhotoStairSVG(input?.project??input,input?.view??'plan');
  if(id==='photo.stair.export.dxf')return exportPhotoStairDXF(input?.project??input);
  if(id==='photo.stair.export.obj')return exportPhotoStairOBJ(input?.project??input);
  if(id==='photo.stair.export.dae')return exportPhotoStairDAE(input?.project??input);
  if(id==='photo.stair.drawing-set')return buildPhotoDrawingSet(input?.project??input,input?.settings);
  if(id==='photo.stair.export.drawing-dxf')return exportPhotoDrawingDXF(input?.project??input,input?.settings);
  if(id==='project.dossier.create')return createProjectDossier(input);
  if(id==='project.dossier.analyze')return analyzeProjectDossier(input?.dossier??input);
  if(id==='project.dossier.plan')return planProjectDisciplines(input?.dossier??input);
  if(id==='project.review.report'||id==='project.review.export.html'){
    const {createProjectReviewReport}=await import('./project-review-report.js');
    const report=createProjectReviewReport(input);return id==='project.review.export.html'?report.html:report;
  }
  if(id==='project.brief.extract')return {requirements:extractBriefRequirements(input.text,{source:input.source}),engineeringApproved:false};
  if(id==='project.dossier.update'){
    const operations={'model.select':d=>setActiveProjectModel(d,input.id??null),info:d=>updateProjectDossierInfo(d,input.changes),document:d=>addProjectDocument(d,input.record),condition:d=>setProjectCondition(d,input.id,input.record),requirement:d=>addProjectRequirement(d,input.record),standard:d=>addProjectStandard(d,input.record),decision:d=>addProjectDecision(d,input.record),reference:d=>addProjectReference(d,input.record),review:d=>addProjectReview(d,input.record),'requirement.update':d=>updateProjectRequirement(d,input.id,input.changes),'standard.update':d=>updateProjectStandard(d,input.id,input.changes),'decision.update':d=>updateProjectDecision(d,input.id,input.changes),'reference.update':d=>updateProjectReference(d,input.id,input.changes)};
    if(!Object.hasOwn(operations,input?.operation))throw new RangeError('项目档案 operation 无效。');return operations[input.operation](normalizeProjectDossier(input.dossier));
  }
  if(id==='sketchup.validate')return normalizeSketchUpExchange(input?.model??input);
  if(id==='sketchup.analyze')return analyzeSketchUpExchange(input?.model??input);
  if(id==='sketchup.export.obj')return exportSketchUpOBJ(input?.model??input);
  if(id==='sketchup.export.svg')return exportSketchUpSVG(input?.model??input,input?.options??{});
  if(listDesignCalculators().some(tool=>tool.id===id))return runDesignCalculation(id,input);
  if(id==='cad.contract')return analyzeCadContract(input);
  if(id==='cad.inspect'){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['name','bytes','base64'].includes(k)))throw new TypeError('CAD 输入仅支持 name 和 bytes / base64。');
    const hasBytes=Object.hasOwn(input,'bytes'),hasBase64=Object.hasOwn(input,'base64');
    if(hasBytes===hasBase64)throw new TypeError('CAD 文件须且仅须提供 bytes 或 base64。');
    let bytes;
    if(hasBytes){if(!Array.isArray(input.bytes)||input.bytes.length>2*1024*1024||input.bytes.some(n=>!Number.isInteger(n)||n<0||n>255))throw new RangeError('CAD 工具字节须为最多 2 MiB 的整数数组。');bytes=new Uint8Array(input.bytes);}
    else {const encoded=input.base64;if(typeof encoded!=='string'||encoded.length>2796204||!encoded.length||encoded.length%4!==0||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))throw new TypeError('CAD base64 须为标准、含正确填充的 Base64 字符串。');const decoded=atob(encoded);if(btoa(decoded)!==encoded||decoded.length>2*1024*1024)throw new RangeError('CAD base64 内容无效或超过 2 MiB。');bytes=Uint8Array.from(decoded,c=>c.charCodeAt(0));}
    return inspectCadBytes({name:input.name,bytes});
  }
  if(id==='scene.import.park-gis'){const {importParkGIS}=await import('./agent-park-gis.js');return importParkGIS(input);}
  const scene=input?.scene??input;
  if(id==='scene.validate')return normalizeAgentScene(scene);
  if(id==='scene.analyze')return analyzeAgentScene(scene,input?.requirements??{});
  if(id==='scene.mesh')return agentSceneMesh(scene);
  if(id==='scene.export.svg')return exportAgentSceneSVG(scene);
  if(id==='scene.export.obj')return exportAgentSceneOBJ(scene);
  if(id==='scene.export.blender')return exportAgentSceneBlender(scene,{sourceHash:input?.sourceHash??input?.report?.sceneHash});
  if(id==='building.layout'){const {generateBuildingLayout}=await import('./building-project.js');return generateBuildingLayout(input.project,input.parameters??{});}
  if(id==='building.windows'){const {inspectMissionExteriorWindows}=await import('./design-mission-geometry.js');return inspectMissionExteriorWindows(input.project,input.programIds??[]);}
  if(id==='building.connectivity'){const {inspectMissionConnectivity}=await import('./design-mission-geometry.js');return inspectMissionConnectivity(input?.project??input);}
  if(id==='building.export.ifc'){const {exportBuildingIFC}=await import('./building-io.js');return exportBuildingIFC(input?.project??input);}
  if(id==='sketch.import.dxf'){const {parseSketchDXF,sketchSHA256}=await import('./sketch-intake.js');return parseSketchDXF(input.text,{name:input.name??'sketch.dxf',unit:input.unit,sha256:await sketchSHA256(input.text)});}
  if(id==='sketch.building'){const {createBuildingFromSketch}=await import('./sketch-intake.js');return createBuildingFromSketch(input.candidate,input.options);}
  if(id==='construction.review'){const {analyzeConstructionWorkflow}=await import('./construction-workflow.js');const {drawings,...report}=analyzeConstructionWorkflow(input?.project??input,input?.context??{});return {...report,drawings:{index:drawings.index,sheetCount:drawings.sheets.length}};}
  throw new RangeError('工具尚无执行入口：'+id);
}
