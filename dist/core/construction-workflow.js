/** Multidisciplinary construction coordination, with explicit missing engineering scope. */
import {normalizeBuildingProject,buildingProjectKey,analyzeBuildingProject} from './building-project.js';
import {listBimObjects,bimQuantities,runBimChecks,exportBimQuantitiesCSV,exportBimScheduleCSV} from './bim-model.js';
import {engineeringReport,emptyBimEngineering} from './bim-engineering.js';
import {measureBimQuantities} from './bim-measurement.js';
import {createBuildingDrawingSet,serializeBuildingProject,exportBuildingIFC} from './building-io.js';
import {createBimDrawingSet} from './bim-drawings.js';
import {exportBIMIFC,createDesignArchive} from './bim-exchange.js';
import {normalizeConstructionBudget,calculateConstructionBudget,exportConstructionBudgetCSV,CONSTRUCTION_DISCIPLINE_IDS} from './construction-cost.js';
export {normalizeConstructionBudget,calculateConstructionBudget,exportConstructionBudgetCSV};

const definitions=[
  {id:'architecture',label:'建筑',implemented:['明确几何的平立剖与 DXF/SVG 图册','空间、门窗、楼层及自定义尺寸条件检查'],missing:['完整构造节点及材料做法设计','法定规划、消防及无障碍综合审查']},
  {id:'structure',label:'结构',implemented:['显式支座、荷载和材料输入的二维线弹性杆系计算','有限范围 BIM 杆件提取与分析结果关联'],missing:['整栋三维结构体系设计与优化','荷载组合、抗震、稳定和地基基础设计','承载力、配筋、节点与构件施工设计']},
  {id:'hvac',label:'暖通空调',implemented:['给定流体和边界条件的稳态不可压管网计算','管道与风管实体协调'],missing:['房间冷热负荷及新风设计','设备选型、系统控制、噪声与完整暖通设计']},
  {id:'electrical',label:'强电',implemented:['设备和桥架几何协调'],missing:['负荷计算、供配电系统设计','短路、电压降、保护配合、防雷接地与电缆设计']},
  {id:'low-voltage',label:'弱电',implemented:['明确几何对象的协调表达'],missing:['通信、网络、安防及智能化系统设计','容量、拓扑、可靠性及系统接口计算']},
  {id:'fire',label:'消防',implemented:['显式项目阈值下的有限空间路线检查','消防相关对象的信息要求检查'],missing:['防火分区与综合疏散设计','消防给水、报警联动、防排烟和消防供电设计','项目适用规范的完整专项审查']},
  {id:'plumbing',label:'给排水',implemented:['给定需求的稳态水力网络计算','管道端口提取与几何协调'],missing:['给排水需求、雨水与排水设计','水源、泵组、水池、器具选型及完整系统设计']},
  {id:'general',label:'综合与造价',implemented:['工程条件、规范来源、待决事项及版本登记','明确清单数量和报价的分专业预算与总额比较'],missing:['完整法定计量计价规则','全专业独立审查和正式工程签审']}
];
export const CONSTRUCTION_DISCIPLINES=Object.freeze(definitions.map(row=>Object.freeze({...row,implemented:Object.freeze(row.implemented),missing:Object.freeze(row.missing)})));
export const DEFAULT_CONSTRUCTION_DISCIPLINES=Object.freeze(CONSTRUCTION_DISCIPLINE_IDS.filter(id=>id!=='general'));
export const REQUIRED_CONSTRUCTION_CONDITIONS=Object.freeze([
  {id:'source-dimensions',name:'草图比例、关键尺寸与层高',discipline:'architecture'},
  {id:'project-location',name:'项目地区、场地与规划依据',discipline:'general'},
  {id:'project-use',name:'建筑用途、规模与人员使用条件',discipline:'architecture'},
  {id:'structural-system',name:'结构体系与材料方案',discipline:'structure'},
  {id:'geotechnical-data',name:'地勘、地基与基础条件',discipline:'structure'},
  {id:'design-actions',name:'荷载、设防与结构设计依据',discipline:'structure'},
  {id:'hvac-conditions',name:'室内外设计条件、热工与使用时段',discipline:'hvac'},
  {id:'electrical-supply',name:'用电需求、供电条件与可靠性要求',discipline:'electrical'},
  {id:'low-voltage-brief',name:'弱电系统需求与接口',discipline:'low-voltage'},
  {id:'fire-design-basis',name:'防火、疏散与消防系统设计条件',discipline:'fire'},
  {id:'plumbing-utilities',name:'给排水需求、市政接驳与水源条件',discipline:'plumbing'},
  {id:'cost-scope',name:'投资目标、计价时点及费用范围',discipline:'general'}
].map(row=>Object.freeze(row)));

const clone=value=>structuredClone(value);
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const plain=(value,label)=>{if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+' 必须为普通对象');return value;};
const allowed=(value,keys,label)=>{plain(value,label);for(const key of Object.keys(value))if(!keys.includes(key))throw new TypeError(label+' 含未知字段 '+key);};
const text=(value,label,max=2000,empty=true)=>{if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new TypeError(label+' 文本无效');return value.trim();};
const id=value=>{const valueText=text(value,'ID',160,false);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(valueText)||['__proto__','constructor','prototype'].includes(valueText))throw new TypeError('ID 无效');return valueText;};
const choice=(value,values,label)=>{if(!values.includes(value))throw new RangeError(label+' 不在支持范围');return value;};
const array=(value,label,max=500)=>{if(!Array.isArray(value)||value.length>max)throw new RangeError(label+' 超出数组范围');return value;};
const unique=(rows,label)=>{if(new Set(rows.map(row=>row.id)).size!==rows.length)throw new RangeError(label+' ID 重复');return rows;};
const refs=value=>{const rows=array(value??[],'构件引用',500).map(id);if(new Set(rows).size!==rows.length)throw new RangeError('构件引用重复');return rows;};
const projectKey=value=>value==null?null:text(value,'项目指纹',500,false);
function date(value,label){if(value==null||value==='')return null;if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new RangeError(label+' 须为有效 YYYY-MM-DD 日期');return value;}
function instant(value){if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw new RangeError('生成时间无效');return new Date(value).toISOString();}
const discipline=value=>choice(value??'general',CONSTRUCTION_DISCIPLINE_IDS,'专业');
const checked=(task,scope)=>{try{return task();}catch(error){return {status:'failed',scope,engineeringApproved:false,diagnostics:[String(error.message)],error:{name:error.name,message:String(error.message)}};}};
const json=value=>JSON.stringify(value,null,2)+'\n';
const csv=rows=>'\ufeff'+rows.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n';

/** This is a sidecar. It does not extend or silently modify the canonical building schema. */
export function normalizeConstructionContext(input={},project){
  const p=normalizeBuildingProject(project);
  allowed(input,['format','schemaVersion','projectId','sourceProjectKey','location','requiredDisciplines','conditions','standards','decisions','budget','measurement'],'施工深化条件');
  if(input.format!==undefined&&input.format!=='tensorarchitect-construction-context'||input.schemaVersion!==undefined&&input.schemaVersion!==1)throw new RangeError('施工深化条件格式或版本不支持');
  if(input.projectId!==undefined&&input.projectId!==p.id)throw new RangeError('施工深化条件属于其他项目');
  const sourceProjectKey=own(input,'sourceProjectKey')?projectKey(input.sourceProjectKey):buildingProjectKey(p);
  const required=array(input.requiredDisciplines??[...DEFAULT_CONSTRUCTION_DISCIPLINES],'要求专业',8).map(discipline);
  if(new Set(required).size!==required.length)throw new RangeError('要求专业重复');
  const conditionInput=input.conditions??REQUIRED_CONSTRUCTION_CONDITIONS.filter(row=>row.discipline==='general'||required.includes(row.discipline)).map(row=>({...row,value:row.id==='project-location'?input.location??p.brief.location:row.id==='project-use'?p.brief.use:'',unit:'',source:'',status:'unconfirmed',confirmedBy:'',objectIds:[]}));
  const conditions=unique(array(conditionInput,'工程输入条件',200).map(value=>{
    allowed(value,['id','name','discipline','value','unit','source','status','confirmedBy','objectIds'],'工程输入条件');
    const scalar=value.value??'';if(!['string','number','boolean'].includes(typeof scalar)||typeof scalar==='number'&&!Number.isFinite(scalar))throw new TypeError('输入条件值须为有限标量');
    return {id:id(value.id),name:text(value.name??value.id,'条件名称',240,false),discipline:discipline(value.discipline),value:typeof scalar==='string'?text(scalar,'条件值',6000):scalar,unit:text(value.unit??'','条件单位',80),source:text(value.source??'','条件来源',4000),status:choice(value.status??'unconfirmed',['unconfirmed','confirmed'],'条件确认状态'),confirmedBy:text(value.confirmedBy??'','条件确认人',200),objectIds:refs(value.objectIds)};
  }),'工程输入条件');
  const standards=unique(array(input.standards??[],'设计依据',200).map(value=>{
    allowed(value,['id','title','code','version','region','effectiveDate','source','discipline','applicability','confirmedBy'],'设计依据');
    return {id:id(value.id),title:text(value.title,'依据名称',500,false),code:text(value.code??'','标准编号',160),version:text(value.version??'','标准版本',160),region:text(value.region??'','适用地区',300),effectiveDate:date(value.effectiveDate,'依据日期'),source:text(value.source??'','依据来源',4000),discipline:discipline(value.discipline),applicability:choice(value.applicability??'unconfirmed',['unconfirmed','applicable','not-applicable'],'依据适用状态'),confirmedBy:text(value.confirmedBy??'','适用性确认人',200)};
  }),'设计依据');
  const decisions=unique(array(input.decisions??[],'待决事项',300).map(value=>{
    allowed(value,['id','title','discipline','status','note','decidedBy','objectIds','sourceProjectKey'],'待决事项');
    return {id:id(value.id),title:text(value.title,'事项标题',500,false),discipline:discipline(value.discipline),status:choice(value.status??'open',['open','resolved'],'事项状态'),note:text(value.note??'','决策依据',6000),decidedBy:text(value.decidedBy??'','决策人',200),objectIds:refs(value.objectIds),sourceProjectKey:own(value,'sourceProjectKey')?projectKey(value.sourceProjectKey):sourceProjectKey};
  }),'待决事项');
  const measurement=input.measurement??null;
  if(measurement!==null){allowed(measurement,['priority','objectPriority','rule','tolerance','maxObjects','maxPairs','maxOperations','maxPieces','maxEvidence'],'工程计量选项');}
  return {format:'tensorarchitect-construction-context',schemaVersion:1,projectId:p.id,sourceProjectKey,location:text(input.location??p.brief.location??'','项目地区',500),requiredDisciplines:required,conditions,standards,decisions,budget:normalizeConstructionBudget(input.budget??{},p,{sourceProjectKey}),measurement:clone(measurement)};
}

export function createConstructionContext(project,input={}){return normalizeConstructionContext(input,project);}

function drawingSet(project,options={}){
  if(project.bim){const result=createBimDrawingSet(project,{...options,allowEmptyViews:true});return {...result,sheets:result.sheets.map(sheet=>({...sheet,filename:sheet.svg,dxfFilename:sheet.dxf,svg:result.files.find(file=>file.name===sheet.svg).content,dxf:result.files.find(file=>file.name===sheet.dxf).content}))};}
  const result=createBuildingDrawingSet(project,options),files=[];
  for(const sheet of result.sheets)files.push({name:sheet.filename,content:sheet.svg},{name:sheet.dxfFilename,content:sheet.dxf});
  files.push({name:'drawing-index.json',content:json(result.index)},{name:'drawing-book.html',content:result.html});
  return {...result,files};
}

/** Every analysis is recomputed for this project; old confirmations remain visibly stale. */
export function analyzeConstructionWorkflow(project,input={},options={}){
  const p=normalizeBuildingProject(project),context=normalizeConstructionContext(input,p),currentKey=buildingProjectKey(p);
  const createdAt=instant(options.createdAt??new Date().toISOString()),binding=context.sourceProjectKey===null?'unbound':context.sourceProjectKey===currentKey?'current':'stale';
  const objects=listBimObjects(p),objectIds=new Set(objects.map(object=>object.id));
  const geometry=analyzeBuildingProject(p),coordination=checked(()=>runBimChecks(p,options.coordination??{}),'geometry-coordination');
  const engineering=engineeringReport(p,objects,{date:createdAt.slice(0,10),...(options.engineering??{})});
  const quantities=bimQuantities(p);
  const measurement=context.measurement!==null||context.budget.measurementMode==='project-deduction'?checked(()=>measureBimQuantities(p,context.measurement??{}),'project-quantity-deduction'):{status:'not-configured',scope:'project-quantity-deduction'};
  const budget=calculateConstructionBudget(p,context.budget,{objects,requiredDisciplines:context.requiredDisciplines,sourceProjectKey:context.sourceProjectKey,measurement});
  const drawings=drawingSet(p,options.drawingOptions??{}),checks=[];
  const add=(identifier,owner,title,status,message,ids=[],source='construction-workflow')=>checks.push({id:identifier,discipline:owner,title,status,message,objectIds:ids,source});
  for(const [index,view] of (drawings.index.omittedViews??[]).entries()){
    const type={plan:'平面',section:'剖面',elevation:'立面'}[view.kind];
    add('empty-drawing-'+index,'general','核对'+type+'出图范围','pending',
      view.levelId+' '+(view.axis??'')+' '+view.position+' m 的预设视图未截取到实体，需调整视图范围。',[],'bim-drawings');
  }
  if(binding!=='current')add('context-association','general','工程条件版本绑定',binding==='stale'?'stale':'pending',binding==='stale'?'工程项目已变化，原条件确认和已解决事项需重新核对。':'工程条件尚未绑定项目版本。');
  for(const [index,check] of geometry.checks.entries())add('geometry-'+index,'architecture',check.title,check.status,check.message,check.objectIds,check.source);
  if(coordination.status==='failed')add('coordination-failed','general','几何协调检查','fail',coordination.diagnostics.join('；'));
  else for(const [index,check] of coordination.checks.filter(row=>row.code.startsWith('bim-')).entries())add('coordination-'+index,'general',check.title,check.status,check.message,check.objectIds,'bim-coordination');
  const requiredConditions=REQUIRED_CONSTRUCTION_CONDITIONS.filter(row=>row.discipline==='general'||context.requiredDisciplines.includes(row.discipline));
  for(const condition of requiredConditions)if(!context.conditions.some(row=>row.id===condition.id))add('condition-missing-'+condition.id,condition.discipline,condition.name,'pending','尚未提供此项工程输入条件。');
  for(const condition of context.conditions){
    const complete=condition.status==='confirmed'&&condition.value!==''&&condition.source&&condition.confirmedBy;
    const missing=condition.objectIds.filter(identifier=>!objectIds.has(identifier));
    const status=missing.length?'fail':condition.status==='confirmed'&&binding!=='current'?'stale':complete?'pass':'pending';
    add('condition-'+condition.id,condition.discipline,condition.name,status,missing.length?'条件引用了不存在的工程对象：'+missing.join(', '):status==='stale'?'原版本中的条件确认需在当前版本重新核对。':complete?'已记录条件、来源及确认人；记录不代替专业真实性核验。':'需补充条件值、来源及确认人，并明确确认状态。',condition.objectIds,'recorded-project-condition');
  }
  if(!context.standards.length)add('standards-missing','general','项目适用规范与设计依据','pending','尚未登记项目适用的规范版本、地区、来源及适用性确认。');
  for(const standard of context.standards){
    const complete=standard.applicability!=='unconfirmed'&&standard.version&&standard.source&&standard.region&&standard.confirmedBy;
    const stale=complete&&binding!=='current';
    add('standard-'+standard.id,standard.discipline,standard.title,stale?'stale':complete?'pass':'pending',stale?'项目已变化，原规范适用性确认需重新核对。':complete?'已记录版本与适用性；此记录不表示条文已全部实现或检查通过。':'需明确版本、来源、地区及适用性确认人。',[],'standard-register');
  }
  for(const decision of context.decisions){
    const missing=decision.objectIds.filter(identifier=>!objectIds.has(identifier)),stale=decision.status==='resolved'&&decision.sourceProjectKey!==currentKey;
    add('decision-'+decision.id,decision.discipline,decision.title,missing.length?'fail':stale?'stale':decision.status==='resolved'&&decision.note&&decision.decidedBy?'pass':'pending',missing.length?'事项引用的对象不存在。':stale?'项目已改变，原决策待重新核对。':decision.status==='resolved'&&decision.note&&decision.decidedBy?decision.note:'事项尚未解决，或未提供决策依据与决策人。',decision.objectIds,'recorded-human-decision');
  }
  for(const kind of ['structure','mep']){
    const result=engineering[kind],owner=kind==='structure'?'structure':'plumbing';
    const status=result.status==='stale'?'stale':['invalid','failed','not-converged'].includes(result.status)?'fail':result.converged&&result.status!=='requires-review'?'pass':result.status==='requires-review'?'warning':'pending';
    add('analysis-'+kind,owner,kind==='structure'?'二维线弹性杆系计算':'给定条件的稳态管网计算',status,(result.diagnostics??[]).join('；')||'当前结果范围：'+result.scope,[],kind);
  }
  if(engineering.information.status==='failed')add('information-checks','general','模型信息要求','fail','存在未满足的显式模型信息要求。',[],'information-rules');
  if(engineering.spatial.status==='failed')add('spatial-checks','fire','显式空间条件检查','fail','存在未通过的项目空间阈值或路线检查。',[],'project-spatial-requirements');
  if(measurement.status==='failed')add('measurement-failed','general','构件扣减计量','fail',measurement.diagnostics.join('；'));
  else if(measurement.rows&&(!measurement.rule.confirmed||!measurement.totals.complete))add('measurement-review','general','构件扣减计量','pending','项目扣减规则未确认或存在不支持计量的对象，未视为完整法定工程量。');
  for(const [index,item] of budget.missing.entries())add('budget-missing-'+index,item.discipline??'general','预算待补：'+(item.itemId??item.code),item.code.includes('stale')?'stale':'pending',item.message,[],'explicit-budget');
  if(budget.status==='over-budget')add('budget-limit','general','总体造价目标','fail','本币种已计算金额已超过上限 '+budget.knownOverrun+' '+budget.currency+'；其他未知费用仍保留待补。',[],'explicit-budget');
  else if(budget.status==='within-budget')add('budget-limit','general','总体造价目标','pass','完整声明范围内的明示清单未超出预算上限；该结论不表示工程合规。',[],'explicit-budget');
  else if(budget.limit===null)add('budget-limit','general','总体造价目标','pending','尚未提供总体造价上限。',[],'explicit-budget');
  const disciplines=CONSTRUCTION_DISCIPLINES.map(item=>{
    const required=item.id==='general'||context.requiredDisciplines.includes(item.id);
    const calculationStatus=item.id==='architecture'?(geometry.summary.geometryValid?'geometry-calculated':'geometry-invalid'):item.id==='structure'?engineering.structure.status:['hvac','plumbing'].includes(item.id)?engineering.mep.status:item.id==='fire'?engineering.spatial.status:item.id==='general'?budget.status:'not-implemented';
    if(required)add('scope-'+item.id,item.id,item.label+'完整施工设计','unsupported','尚缺：'+item.missing.join('；'),[],'capability-coverage');
    return {...clone(item),required,status:required?'partial':'not-required',calculationStatus,engineeringApproved:false};
  });
  const pendingItems=checks.filter(check=>check.status!=='pass');
  const summary={blockingCount:checks.filter(check=>['fail','stale'].includes(check.status)).length,pendingCount:checks.filter(check=>['pending','unsupported'].includes(check.status)).length,warningCount:checks.filter(check=>check.status==='warning').length,drawingSheetCount:drawings.sheets.length,budgetStatus:budget.status,readyForConstruction:false,engineeringApproved:false,regulatoryComplianceChecked:false};
  return {format:'tensorarchitect-construction-review',schemaVersion:1,projectId:p.id,projectRevision:p.revision,projectKey:currentKey,createdAt,stage:'coordination-draft',engineeringApproved:false,regulatoryComplianceChecked:false,association:{status:binding,sourceProjectKey:context.sourceProjectKey,currentProjectKey:currentKey},context,summary,disciplines,checks,pendingItems,geometry,coordination,engineering,quantities,measurement,budget,drawings,limitations:['自动生成的是当前输入对应的施工深化协调草案，完整结构、机电、消防与法定审查仍按能力清单列为待完成。','二维杆系求解不等于整栋结构设计；稳态管网计算不等于空调、给排水、电气或消防系统设计。','规范来源登记与人工确认记录不等于已实现全部规范校核，也不构成签章或身份认证。','成本达标、几何一致、计算收敛和工程合规分别记录。','图纸、工程量和计算只覆盖当前支持的原生模型；外部参考模型及缺失构件需另行处理。']};
}

async function sha256(content){const bytes=typeof content==='string'?new TextEncoder().encode(content):content;return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');}

/** The ZIP is rebuilt atomically from one normalized project and one context. */
export async function createConstructionPackage(project,input={},options={}){
  const p=normalizeBuildingProject(project),report=analyzeConstructionWorkflow(p,input,options),projectText=serializeBuildingProject(p),contextText=json(report.context);
  const {drawings,...compactReport}=report;
  const files=[
    {name:'project.tensorarchitect-building.json',mime:'application/json',content:projectText},
    {name:'construction-context.json',mime:'application/json',content:contextText},
    {name:'construction-review.json',mime:'application/json',content:json({...compactReport,drawings:{index:drawings.index}})},
    {name:'engineering-inputs.json',mime:'application/json',content:json(p.bim?.engineering??emptyBimEngineering())},
    {name:'engineering-report.json',mime:'application/json',content:json(report.engineering)},
    {name:'checks.json',mime:'application/json',content:json(report.checks)},
    {name:'budget.json',mime:'application/json',content:json(report.budget)},
    {name:'budget.csv',mime:'text/csv',content:exportConstructionBudgetCSV(report.budget)},
    {name:'quantities.json',mime:'application/json',content:json(report.quantities)},
    {name:'quantities.csv',mime:'text/csv',content:exportBimQuantitiesCSV(p)},
    {name:'object-schedule.csv',mime:'text/csv',content:exportBimScheduleCSV(p)},
    {name:'standards-register.json',mime:'application/json',content:json(report.context.standards)},
    {name:'pending-items.csv',mime:'text/csv',content:csv([['事项ID','专业','标题','状态','说明','关联对象'],...report.pendingItems.map(item=>[item.id,item.discipline,item.title,item.status,item.message,item.objectIds.join(';')])])},
    {name:'model.ifc',mime:'application/x-step',content:p.bim?exportBIMIFC(p,{createdAt:report.createdAt}):exportBuildingIFC(p,{createdAt:report.createdAt})},
    ...drawings.files.map(file=>({...file,mime:file.name.endsWith('.svg')?'image/svg+xml':file.name.endsWith('.dxf')?'application/dxf':file.name.endsWith('.html')?'text/html':'application/json'}))
  ];
  if(report.measurement.rows)files.push({name:'measurement.json',mime:'application/json',content:json(report.measurement)});
  files.push({name:'README.txt',mime:'text/plain',content:'TensorArchitect 施工深化协调包\n\n'+p.name+'\n项目版本：'+p.revision+'\n生成时间：'+report.createdAt+'\n\n'+report.limitations.map(item=>'- '+item).join('\n')+'\n\n项目 JSON 可恢复原生模型；construction-context.json 保存独立的工程条件、规范来源、人工待决及预算输入。修改模型后旧条件与人工数量须重新核对。engineering-inputs.json 和 engineering-report.json 对应本次实际执行的受限计算；not-configured、failed、stale 等状态原样保留。\n\n图册 HTML 可打印为 PDF；SVG 为当前模型的可查看图页，DXF 为毫米模型空间几何。所有图纸均保留既有出图范围限制，尚未生成完整结构配筋、机电系统图或经签审节点。IFC 为原生模型交换，专业软件打开与审查需记录实际验收。\n\nbudget.csv 和 budget.json 只使用明确清单、数量和单价。knownCost 是已计算小计；totalCost=null 表示范围或价格尚不完整。预算达标不代表工程合规。缺失税费、措施、设备或其他费用应明确新增清单，未自动补零。\n\nmanifest.json 绑定本包每个文件的 SHA-256 和项目版本；摘要不是专业签审。请先查看 pending-items.csv 和 construction-review.json 中的完整能力缺口。\n'});
  if(new Set(files.map(file=>file.name)).size!==files.length)throw new RangeError('交付文件名重复');
  const encoder=new TextEncoder(),manifest={kind:'tensorarchitect-construction-coordination-package',schemaVersion:1,stage:'coordination-draft',createdAt:report.createdAt,projectId:p.id,projectRevision:p.revision,projectKey:report.projectKey,projectSHA256:await sha256(projectText),contextSHA256:await sha256(contextText),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,budgetStatus:report.budget.status,summary:report.summary,files:[]};
  for(const file of files)manifest.files.push({name:file.name,mime:file.mime,sizeBytes:encoder.encode(file.content).byteLength,sha256:await sha256(file.content),projectRevision:p.revision});
  files.push({name:'manifest.json',mime:'application/json',content:json(manifest)});
  const bytes=createDesignArchive(files);
  return {bytes,zip:bytes,files,manifest,report,zipSHA256:await sha256(bytes)};
}
