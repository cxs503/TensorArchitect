/** Executable engineering workspaces. Computation, drawings and review remain distinct. */
import {normalizeBuildingProject, buildingProjectKey} from './building-project.js';
import {normalizeProjectDossier, planProjectDisciplines} from './project-dossier.js';
import {listBimObjects} from './bim-model.js';
import {createBimDrawingView, exportBimDrawingDXF, exportBimDrawingSVG} from './bim-drawings.js';
import {buildingDrawingFileId} from './building-drawings.js';
import {createDesignArchive} from './bim-exchange.js';
import {createConstructionPackage} from './construction-workflow.js';
import {listDesignCalculators, runDesignCalculation} from './design-calculations.js';

export const ENGINEERING_WORKSPACE_FORMAT = 'tensorarchitect-engineering-workspace';
export const ENGINEERING_WORKSPACE_MAX_BYTES = 16 * 1024 * 1024;
const frozen = rows => Object.freeze(rows.map(row => Object.freeze({...row, deliverables:Object.freeze(row.deliverables.map(([id,title])=>Object.freeze({id,title})))})));
export const ENGINEERING_DISCIPLINES = frozen([
  {id:'site',label:'总图',deliverables:[['site-position','总平定位与坐标'],['site-grading','竖向、道路与场地排水'],['site-utilities','室外综合管线']]},
  {id:'architecture',label:'建筑',deliverables:[['architecture-geometry','各层平面、立面与剖面'],['architecture-details','围护、防水、楼梯与门窗节点'],['architecture-access','防火疏散与无障碍设计']]},
  {id:'structure',label:'结构',deliverables:[['structure-static','荷载工况、组合与静力分析'],['structure-seismic','抗震、动力、稳定与整体指标'],['structure-foundation','基础、沉降与抗浮计算'],['structure-members','构件承载力、正常使用与配筋'],['structure-drawings','结构布置、配筋与节点施工图']]},
  {id:'hvac',label:'暖通',deliverables:[['hvac-loads','逐房间冬季热负荷与逐时冷负荷'],['hvac-systems','风水系统计算与设备选型'],['hvac-drawings','平面、系统、控制与安装节点']]},
  {id:'plumbing',label:'给排水',deliverables:[['plumbing-demand','生活、热水、污废雨水需求'],['plumbing-network','管网水力、泵及提升设计'],['plumbing-drawings','管线平面、系统与机房节点']]},
  {id:'fire',label:'消防',deliverables:[['fire-strategy','防火分区、疏散与消防通行'],['fire-systems','消防水、防排烟及报警联动'],['fire-drawings','消防专项图纸与联动矩阵']]},
  {id:'electrical',label:'强电',deliverables:[['electrical-loads','负荷、供电与回路电压降'],['electrical-protection','短路、保护配合、防雷接地'],['electrical-drawings','动力、照明、应急与系统图']]},
  {id:'intelligent',label:'弱电',deliverables:[['intelligent-topology','系统容量、网络拓扑及点表'],['intelligent-integration','安防、楼控及消防接口'],['intelligent-drawings','系统、布点、机柜与桥架图']]},
  {id:'interiors',label:'精装修',deliverables:[['interiors-finishes','房间材料性能与做法表'],['interiors-coordination','吊顶净高、末端与检修协调'],['interiors-drawings','地坪、吊顶、内立面与节点']]},
  {id:'energy',label:'节能与低碳',deliverables:[['energy-load-model','围护热工及动态负荷模型'],['energy-operational','同边界分项能源及运营碳'],['energy-renewables','可再生能源布置与性能'],['energy-targets','节能、绿建及低碳目标证据']]},
]);
const disciplineIds = ENGINEERING_DISCIPLINES.map(row=>row.id);
const commonTools = listDesignCalculators();
export const ENGINEERING_CALCULATION_TOOLS = Object.freeze([
  {id:'structure.frame3d.combinations',discipline:'structure',family:'structure-static',name:'三维框架工况与组合'},
  {id:'energy.operational.calculate',discipline:'energy',family:'energy-operational',name:'分时能源与运营碳'},
  {id:'energy.operational.compare',discipline:'energy',family:'energy-operational',name:'同服务边界方案比较'},
  ...commonTools.map(row=>({id:row.id,name:row.name,discipline:row.id.startsWith('hvac.')?'hvac':row.id.startsWith('electrical.')?'electrical':'plumbing',family:row.id.startsWith('hvac.')?'hvac-loads':row.id.startsWith('electrical.')?'electrical-loads':row.id.includes('rain')?'plumbing-demand':'plumbing-network'})),
].map(Object.freeze));
const toolsById = new Map(ENGINEERING_CALCULATION_TOOLS.map(row=>[row.id,row]));
const forbidden = new Set(['__proto__','prototype','constructor']);
const own = (object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const clone = value=>structuredClone(value);
const json = value=>JSON.stringify(value,null,2)+'\n';
const encode = new TextEncoder();
const escape = value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function plain(value,keys,label){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(label+' 必须为普通对象');
  for(const key of Object.keys(value))if(forbidden.has(key)||!keys.includes(key))throw new TypeError(label+' 含未知字段 '+key);
}
function text(value,label,max=2000,empty=false){if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new TypeError(label+' 文本无效');return value.trim();}
function id(value,label='ID'){const s=text(value,label,160);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||forbidden.has(s))throw new TypeError(label+' 无效');return s;}
function number(value,label){if(typeof value!=='number'||!Number.isFinite(value))throw new TypeError(label+' 须为有限数');return value;}
function rows(value,label,max){if(!Array.isArray(value)||value.length>max)throw new TypeError(label+' 数组无效或超限');return value;}
function unique(values,label){if(new Set(values).size!==values.length)throw new TypeError(label+' 重复');return values;}
function refs(value,label){return unique(rows(value??[],label,5000).map(v=>id(v,label)),label);}
function choice(value,choices,label){if(!choices.includes(value))throw new RangeError(label+' 不受支持');return value;}
function preflight(value){
  const seen=new Set();let count=0;
  function visit(v,depth){
    if(++count>1200000||depth>35)throw new RangeError('工程输入规模或嵌套层级超限');
    if(v===null||typeof v==='string'||typeof v==='boolean')return;
    if(typeof v==='number'){number(v,'工程输入');return;}
    if(typeof v!=='object'||seen.has(v))throw new TypeError('工程输入仅支持无循环的JSON数据');
    if(!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError('工程输入不支持自定义对象');
    seen.add(v);
    for(const key of Reflect.ownKeys(v)){
      if(Array.isArray(v)&&key==='length')continue;
      if(typeof key!=='string'||forbidden.has(key))throw new TypeError('工程输入包含危险字段');
      if(Array.isArray(v)&&(!/^(0|[1-9]\d*)$/.test(key)||Number(key)>=v.length))throw new TypeError('数组包含额外字段');
      const descriptor=Object.getOwnPropertyDescriptor(v,key);if(!own(descriptor,'value'))throw new TypeError('工程输入不支持访问器');visit(descriptor.value,depth+1);
    }
    if(Array.isArray(v))for(let i=0;i<v.length;i++)if(!own(v,i))throw new TypeError('工程输入不支持稀疏数组');
    seen.delete(v);
  }
  visit(value,0);if(encode.encode(JSON.stringify(value)).length>ENGINEERING_WORKSPACE_MAX_BYTES)throw new RangeError('工程工作区超过16 MiB；原始附件须独立保留');
}

export function createEngineeringWorkspace({project=null,dossier=null,name='工程计算与交付'}={}){
  const p=project===null?null:normalizeBuildingProject(project);
  return normalizeEngineeringWorkspace({format:ENGINEERING_WORKSPACE_FORMAT,schemaVersion:1,name,project:p,dossier,design:{id:'engineering-design',revision:1,projectKey:p?buildingProjectKey(p):null,basis:{status:'provisional',source:'',confirmedBy:''},requiredDisciplines:[...disciplineIds],jobs:[],numericChecks:[]}});
}

/** Restoring a workspace preserves its old binding. Loading must never silently rebind calculations. */
export function normalizeEngineeringWorkspace(input){
  preflight(input);plain(input,['format','schemaVersion','name','project','dossier','design'],'工程工作区');
  if(input.format!==ENGINEERING_WORKSPACE_FORMAT||input.schemaVersion!==1)throw new TypeError('工程工作区格式或版本不支持');
  const project=input.project==null?null:normalizeBuildingProject(input.project),dossier=input.dossier==null?null:normalizeProjectDossier(input.dossier),d=input.design;
  plain(d,['id','revision','projectKey','basis','requiredDisciplines','jobs','numericChecks'],'工程设计输入');
  if(!Number.isSafeInteger(d.revision)||d.revision<1)throw new TypeError('工程设计修订须为正整数');
  plain(d.basis,['status','source','confirmedBy'],'设计依据');
  const basis={status:choice(d.basis.status,['provisional','confirmed'],'依据状态'),source:text(d.basis.source,'依据来源',4000,true),confirmedBy:text(d.basis.confirmedBy,'依据确认人',200,true)};
  if(basis.status==='confirmed'&&(!basis.source||!basis.confirmedBy))throw new TypeError('确认设计依据须记录来源与确认人');
  const required=unique(rows(d.requiredDisciplines,'专业范围',disciplineIds.length).map(v=>choice(v,disciplineIds,'专业')),'专业');if(!required.length)throw new TypeError('至少选择一个专业');
  const jobs=rows(d.jobs,'计算任务',24).map(row=>{
    plain(row,['id','toolId','input','objectIds','spaceIds'],'计算任务');const toolId=text(row.toolId,'计算工具',160);if(!toolsById.has(toolId))throw new RangeError('不支持的工程计算工具 '+toolId);
    if(!row.input||typeof row.input!=='object'||Array.isArray(row.input))throw new TypeError('计算参数须为对象');
    return {id:id(row.id),toolId,input:clone(row.input),objectIds:refs(row.objectIds,'构件引用'),spaceIds:refs(row.spaceIds,'空间引用')};
  });unique(jobs.map(row=>row.id),'计算任务ID');const knownJobs=new Set(jobs.map(row=>row.id));
  const numericChecks=rows(d.numericChecks,'显式数值核对',500).map(row=>{
    plain(row,['id','title','jobId','discipline','resultPath','operator','limit','unit','standard'],'显式数值核对');
    const jobId=id(row.jobId);if(!knownJobs.has(jobId))throw new TypeError('数值核对引用不存在的任务');
    const path=rows(row.resultPath,'结果路径',16).map(v=>text(v,'结果字段',160));if(!path.length||path.some(v=>forbidden.has(v)))throw new TypeError('结果路径无效');
    plain(row.standard,['code','edition','clause','source'],'数值依据');
    const standard=Object.fromEntries(['code','edition','clause','source'].map(k=>[k,text(row.standard[k],'数值依据 '+k,k==='source'?4000:300)]));
    return {id:id(row.id),title:text(row.title,'核对名称',500),jobId,discipline:choice(row.discipline,disciplineIds,'核对专业'),resultPath:path,operator:choice(row.operator,['lte','gte','lt','gt','eq'],'比较运算'),limit:number(row.limit,'限值'),unit:text(row.unit,'比较单位',80),standard};
  });unique(numericChecks.map(row=>row.id),'核对ID');
  return {format:ENGINEERING_WORKSPACE_FORMAT,schemaVersion:1,name:text(input.name??project?.name??'工程计算与交付','工作区名称',500),project,dossier,design:{id:id(d.id),revision:d.revision,projectKey:d.projectKey===null?null:text(d.projectKey,'来源项目指纹',500),basis,requiredDisciplines:required,jobs,numericChecks}};
}

async function digest(value){const data=typeof value==='string'?encode.encode(value):value;return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',data))].map(v=>v.toString(16).padStart(2,'0')).join('');}
function associatedObjects(object,discipline){
  const properties=object.properties??[],tag=properties.find(p=>p.set==='TA_Engineering'&&p.name==='Discipline')?.value;
  // Weak-current/fire/interior scope must be explicit; a generic cable tray is not all three systems.
  if(disciplineIds.includes(tag))return tag===discipline;
  if(['intelligent','fire','interiors','site'].includes(discipline))return false;
  return {architecture:'architecture',structure:'structure',hvac:'mechanical',plumbing:'plumbing',electrical:'electrical'}[discipline]===object.discipline;
}
function atPath(object,path){let value=object;for(const key of path){if(!value||typeof value!=='object'||!own(value,key))return undefined;value=value[key];}return value;}

/** Only declared result metrics have a unit. Unknown paths cannot become a passing comparison. */
function metricUnit(toolId,path){
  const last=path.at(-1),atResults=path.length===2&&path[0]==='results';
  if(atResults){
    const unit={netSensibleW:'W',sensibleAdditionRequiredW:'W',sensibleRemovalRequiredW:'W',outdoorAirLS:'L/s',outdoorAirM3S:'m³/s',outdoorAirM3H:'m³/h',realPowerW:'W',reactivePowerVar:'var',apparentPowerVA:'VA',currentA:'A',approximateVoltageDropV:'V',approximateVoltageDropPercent:'%',conductorLossW:'W',dischargeLS:'L/s',dischargeM3S:'m³/s',dischargeM3H:'m³/h',hydraulicPowerW:'W',pumpShaftPowerW:'W',motorShaftPowerW:'W',electricalInputPowerW:'W'}[last];
    if(commonTools.some(row=>row.id===toolId))return unit??null;
  }
  if(toolId==='structure.frame3d.combinations'){
    const p=path.join('.'),root='(?:loadCases|combinations)\\.(?:0|[1-9]\\d*)';
    if(new RegExp('^'+root+'\\.(?:maxNodalDisplacement|maxSampledDisplacement)$').test(p))return 'm';
    if(new RegExp('^'+root+'\\.residuals\\.(?:relativeForce|relativeMoment|relativeGlobalForce|relativeGlobalMoment|tolerance)$').test(p))return '1';
    if(new RegExp('^'+root+'\\.(?:strainEnergy|nodalQuadraticEnergy)$').test(p))return 'J';
    if(new RegExp('^'+root+'\\.nodes\\.(?:0|[1-9]\\d*)\\.displacement\\.[0-2]$').test(p))return 'm';
    if(new RegExp('^'+root+'\\.nodes\\.(?:0|[1-9]\\d*)\\.rotation\\.[0-2]$').test(p))return 'rad';
    if(new RegExp('^'+root+'\\.nodes\\.(?:0|[1-9]\\d*)\\.reactionForces\\.[0-2]$').test(p))return 'N';
    if(new RegExp('^'+root+'\\.nodes\\.(?:0|[1-9]\\d*)\\.reactionMoments\\.[0-2]$').test(p))return 'N·m';
    if(new RegExp('^'+root+'\\.members\\.(?:0|[1-9]\\d*)\\.maxSampledDisplacement$').test(p))return 'm';
    const extrema=new RegExp('^'+root+'\\.members\\.(?:0|[1-9]\\d*)\\.sectionForceExtrema\\.(N|Vy|Vz|T|My|Mz)\\.(?:min|max)\\.value$').exec(p);
    if(extrema)return ['N','Vy','Vz'].includes(extrema[1])?'N':'N·m';
  }
  if(toolId==='energy.operational.compare'&&path.length===3&&path[0]==='metrics'&&['electricDemandKWh','gridImportKWh','districtHeatImportKWh','grossPurchasedFinalEnergyKWh','operationalKgCO2e'].includes(path[1])){
    if(path[2]==='reductionFraction')return '1';
    if(['baseline','design','reduction'].includes(path[2]))return path[1]==='operationalKgCO2e'?'kgCO2e':'kWh';
  }
  if(toolId==='energy.operational.calculate'||toolId==='energy.operational.compare'){
    const p=toolId==='energy.operational.compare'&&['baseline','design'].includes(path[0])?path.slice(1):path;
    if(p.length===3&&p[0]==='results'){
      const key=p[2];
      if(p[1]==='totals'){
        if(['deliveredHeatingKWh','deliveredCoolingKWh','heatingElectricityKWh','coolingElectricityKWh','fansElectricityKWh','pumpsElectricityKWh','lightingElectricityKWh','equipmentElectricityKWh','otherElectricityKWh','electricDemandKWh','districtHeatImportKWh','districtHeatLossKWh','pvAvailableKWh','pvSelfUseKWh','pvExportKWh','pvCurtailedKWh','gridImportKWh','grossPurchasedFinalEnergyKWh'].includes(key))return 'kWh';
        if(['gridElectricityKgCO2e','districtHeatKgCO2e','operationalKgCO2e'].includes(key))return 'kgCO2e';
      }
      if(p[1]==='eui'&&['electricDemandKWhM2','gridImportKWhM2','districtHeatImportKWhM2','grossPurchasedFinalEnergyKWhM2'].includes(key))return 'kWh/m²';
      if(p[1]==='eui'&&key==='annualKWhM2')return 'kWh/(m²·a)';
      if(p[1]==='carbon'&&['operationalKgCO2e','exportCreditKgCO2e'].includes(key))return 'kgCO2e';
      if(p[1]==='carbon'&&key==='kgCO2ePerM2')return 'kgCO2e/m²';
      if(p[1]==='photovoltaic'&&['selfConsumptionFraction','demandCoveredFraction'].includes(key))return '1';
      if(p[1]==='peaks'&&['electricDemandKW','gridImportKW','districtHeatKW'].includes(key))return 'kW';
      if(p[1]==='balances'&&['electricityResidualKWh','photovoltaicResidualKWh'].includes(key))return 'kWh';
    }
  }
  return null;
}

async function compute(job){
  if(job.toolId==='structure.frame3d.combinations'){const m=await import('./structural-frame3d.js');return m.runFrame3DLoadCombinations(job.input);}
  if(job.toolId==='energy.operational.calculate'){const m=await import('./operational-energy.js');return m.calculateOperationalEnergy(job.input);}
  if(job.toolId==='energy.operational.compare'){
    plain(job.input,['baseline','design'],'能源比较参数');const m=await import('./operational-energy.js');return m.compareOperationalEnergy(job.input.baseline,job.input.design);
  }
  return runDesignCalculation(job.toolId,job.input);
}

export async function runEngineeringWorkspace(input,{createdAt=new Date().toISOString()}={}){
  const workspace=normalizeEngineeringWorkspace(input),{project,design}=workspace;
  if(typeof createdAt!=='string'||!Number.isFinite(Date.parse(createdAt)))throw new TypeError('报告时间无效');
  const projectKey=project?buildingProjectKey(project):null,objects=project?listBimObjects(project):[],objectMap=new Map(objects.map(row=>[row.id,row]));
  const binding=projectKey===null?(design.projectKey===null?'independent':'stale'):design.projectKey===projectKey?'current':design.projectKey===null?'unbound':'stale';
  const jobs=[];
  for(const job of design.jobs){
    const invalidIds=[...job.objectIds,...job.spaceIds].filter(identifier=>!objectMap.has(identifier)),invalidSpaces=job.spaceIds.filter(identifier=>objectMap.has(identifier)&&objectMap.get(identifier).category!=='space');
    const association={status:binding==='current'&&!job.objectIds.length&&!job.spaceIds.length?'independent':binding,objectIds:job.objectIds,spaceIds:job.spaceIds,sourceProjectKey:design.projectKey,currentProjectKey:projectKey,geometryEquivalenceVerified:false};
    const base={id:job.id,toolId:job.toolId,discipline:toolsById.get(job.toolId).discipline,association,inputSHA256:await digest(json(job.input)),engineeringApproved:false,regulatoryComplianceChecked:false};
    if(binding==='stale'||binding==='unbound'){jobs.push({...base,status:'stale',result:null,error:{message:'项目已变化或未绑定当前模型；保留原计算输入，请核对并重新建立关联。'}});continue;}
    if(invalidIds.length||invalidSpaces.length){jobs.push({...base,status:'failed',result:null,error:{message:'构件或空间引用无效：'+[...invalidIds,...invalidSpaces].join(', ')}});continue;}
    if(job.toolId.startsWith('structure.frame3d.')){
      const mapped=(Array.isArray(job.input.members)?job.input.members:[]).map(row=>row?.objectId).filter(Boolean);
      if(mapped.some(identifier=>!job.objectIds.includes(identifier)||!objectMap.has(identifier))){jobs.push({...base,status:'failed',result:null,error:{message:'结构杆件的objectId必须存在于当前模型并列入该任务的构件引用；独立算例请省略objectId。'}});continue;}
    }
    try{
      const result=await compute(job);
      if(result?.status==='failed'||result?.converged===false)throw new Error('求解未收敛或执行失败');
      jobs.push({...base,status:'calculated',result});
    }catch(error){jobs.push({...base,status:'failed',result:null,error:{message:String(error.message),name:error.name}});}
  }
  const checks=[];
  for(const check of design.numericChecks){
    const job=jobs.find(row=>row.id===check.jobId),unit=metricUnit(job.toolId,check.resultPath),actual=atPath(job.result,check.resultPath);
    const block=job.status!=='calculated'?'关联计算没有当前可用结果':job.discipline!==check.discipline?'核对专业与计算任务专业不一致':unit===null?'该结果字段尚无已实现的单位映射':unit!==check.unit?'限值单位与计算结果单位不一致':typeof actual!=='number'||!Number.isFinite(actual)?'结果字段不是有限标量':null;
    const passed=!block&&({lte:()=>actual<=check.limit,gte:()=>actual>=check.limit,lt:()=>actual<check.limit,gt:()=>actual>check.limit,eq:()=>actual===check.limit}[check.operator]());
    checks.push({...check,actual:typeof actual==='number'&&Number.isFinite(actual)?actual:null,status:block?'blocked':passed?'pass':'fail',message:block??`${actual} ${check.unit} ${check.operator} ${check.limit} ${check.unit}：${passed?'满足':'不满足'}本项明示限值`,scope:'declared-numeric-comparison',standardApplicabilityVerified:false,regulatoryComplianceChecked:false});
  }
  const coverage=ENGINEERING_DISCIPLINES.filter(row=>design.requiredDisciplines.includes(row.id)).map(row=>{
    const physical=objects.filter(o=>o.category!=='space'&&!o.assembly&&o.phase!=='demolished'&&associatedObjects(o,row.id));
    const corresponding=jobs.filter(job=>job.status==='calculated'&&job.discipline===row.id),linked=corresponding.filter(job=>job.association.status==='current'&&(job.association.objectIds.length||job.association.spaceIds.length));
    const deliverables=row.deliverables.map(item=>{
      const hasCalc=linked.some(job=>toolsById.get(job.toolId).family===item.id),hasGeometry=(item.id.endsWith('drawings')||item.id==='architecture-geometry')&&physical.length>0;
      return {...item,status:hasCalc||hasGeometry?'partial':'missing',evidence:hasCalc?linked.filter(job=>toolsById.get(job.toolId).family===item.id).map(job=>job.id):[],note:hasCalc?'已运行所列受限计算；本成果族的其他计算和专业设计尚未完成':hasGeometry?'已建模的实体可生成专业参考投影；完整系统、构造和施工深度仍待设计':'当前无已生成且关联本项目的完整成果'};
    });
    const spaces=objects.filter(o=>o.category==='space'),served=new Set(linked.flatMap(job=>job.association.spaceIds));
    return {id:row.id,label:row.label,status:physical.length||linked.length?'partial':'missing',objectCount:physical.length,objectIds:physical.map(o=>o.id),calculatedJobIds:corresponding.map(job=>job.id),linkedJobIds:linked.map(job=>job.id),spaceCoverage:{modelSpaceCount:spaces.length,referencedSpaceCount:[...served].filter(id=>objectMap.get(id)?.category==='space').length,allApplicableRoomsVerified:false},deliverables};
  });
  const summary={jobCount:jobs.length,calculatedCount:jobs.filter(j=>j.status==='calculated').length,failedCount:jobs.filter(j=>j.status==='failed').length,staleCount:jobs.filter(j=>j.status==='stale').length,numericPassed:checks.filter(c=>c.status==='pass').length,numericFailed:checks.filter(c=>c.status==='fail').length,numericBlocked:checks.filter(c=>c.status==='blocked').length,missingDeliverableCount:coverage.flatMap(c=>c.deliverables).filter(d=>d.status!=='generated').length,physicalObjectCount:objects.filter(o=>o.category!=='space'&&!o.assembly&&o.phase!=='demolished').length,readyForConstruction:false};
  const report={format:'tensorarchitect-engineering-execution',schemaVersion:1,name:workspace.name,createdAt:new Date(createdAt).toISOString(),stage:'engineering-development',projectId:project?.id??null,projectKey,designRevision:design.revision,workspaceSHA256:await digest(json(workspace)),binding,basis:clone(design.basis),summary,jobs,checks,coverage,plan:workspace.dossier?planProjectDisciplines(workspace.dossier):null,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:[
    '计算任务在本次输入上实际执行；参数来源及确认人记录不证明工程真实性、审签或完整规范符合性。',
    '三维线弹性直杆计算不覆盖剪力墙/壳、抗震动力、二阶稳定、混凝土配筋或地基基础设计。',
    '分时能源计算对显式需求进行积分与能源分配，不生成建筑逐时冷热负荷，也不自动评价绿建等级。',
    '模型ID关联只验证对象存在与版本，未证明分析几何、材料及荷载与实体模型等价。',
    '分专业CAD只投影已存在的模型实体，不生成尚未设计的钢筋、机电系统原理、控制逻辑或装修节点。',
  ]};
  report.html=renderEngineeringReport(report);return report;
}

export function renderEngineeringReport(report){
  const table=(head,data)=>'<table><thead><tr>'+head.map(v=>'<th>'+escape(v)+'</th>').join('')+'</tr></thead><tbody>'+data.map(row=>'<tr>'+row.map(v=>'<td>'+escape(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+escape(report.name)+' · 工程执行报告</title><style>body{font:14px/1.6 system-ui,sans-serif;color:#22332e;max-width:1100px;margin:32px auto;padding:0 20px}h1,h2{color:#174c40}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{padding:8px;border:1px solid #ccd8d1;text-align:left;vertical-align:top}th{background:#edf4ef}.mono{overflow-wrap:anywhere;font-family:monospace}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f7f5;padding:12px}@media print{body{font-size:10pt;margin:0}tr{break-inside:avoid}h2{break-after:avoid}}</style><body><h1>'+escape(report.name)+'</h1><p>工程计算与交付开发版 · '+escape(report.createdAt)+' · 模型关联：'+escape(report.binding)+'</p><p>已运行 '+report.summary.calculatedCount+' / '+report.summary.jobCount+' 项计算；'+report.summary.missingDeliverableCount+' 个成果族尚未完整覆盖。当前不具备完整施工签发条件。</p><p class="mono">输入 SHA-256：'+escape(report.workspaceSHA256)+'</p><h2>实际计算任务</h2>'+table(['任务','工具','状态','模型关联','说明'],report.jobs.map(j=>[j.id,j.toolId,j.status,j.association.status,j.error?.message??j.result?.scope??'已按所列输入执行；详见任务结果JSON与计算书']))+'<h2>明示数值要求</h2>'+table(['项目','实际值','比较及限值','状态','依据'],report.checks.map(c=>[c.title,c.actual??'未知',c.operator+' '+c.limit+' '+c.unit,c.status,[c.standard.code,c.standard.edition,c.standard.clause,c.standard.source].join(' / ')]))+'<p>单项数值比较不等于已确认规范适用性或完整专业验算。未运行的计算和未知单位不能通过。</p><h2>全专业成果覆盖</h2>'+table(['专业','模型实体','成果族','状态'],report.coverage.flatMap(c=>c.deliverables.map(d=>[c.label,c.objectCount,d.title,d.status])))+'<h2>使用范围</h2><ul>'+report.limitations.map(s=>'<li>'+escape(s)+'</li>').join('')+'</ul></body></html>';
}

function csv(data){return '\ufeff'+data.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n';}
const mimeFor = name=>name.endsWith('.dxf')?'application/dxf':name.endsWith('.svg')?'image/svg+xml':name.endsWith('.html')?'text/html':name.endsWith('.csv')?'text/csv':name.endsWith('.ifc')?'application/x-step':'application/json';

/** Export independent discipline selections. It never duplicates the same mixed plan under other labels. */
export function createEngineeringDisciplineDrawings(project,required=disciplineIds){
  unique(rows(required,'出图专业',disciplineIds.length).map(v=>choice(v,disciplineIds,'出图专业')),'出图专业');
  const p=normalizeBuildingProject(project),objects=listBimObjects(p),files=[],sheets=[],diagnostics=[];
  for(const discipline of ENGINEERING_DISCIPLINES.filter(row=>required.includes(row.id))){
    const selected=objects.filter(o=>o.phase!=='demolished'&&associatedObjects(o,discipline.id));
    if(!selected.some(o=>o.category!=='space'&&!o.assembly))continue;
    for(const level of p.levels){
      // Keep every candidate in the building. The view evaluates spatial overlap,
      // so risers, multi-storey columns and arriving stairs survive level changes.
      const candidates=selected.filter(o=>o.buildingId===level.buildingId),objectIds=candidates.map(o=>o.id);if(!objectIds.length)continue;
      if(sheets.length>=100)throw new RangeError('分专业出图超过100张，须拆分建筑或交付范围');
      const options={kind:'plan',levelId:level.id,objectIds,scale:100,title:discipline.label+' · '+level.name+' · 已建模对象参考平面'};
      try{
        const view=createBimDrawingView(p,options),physicalIds=new Set(candidates.filter(o=>o.category!=='space'&&!o.assembly).map(o=>o.id));
        if(!view.objects.some(id=>physicalIds.has(id)))continue;
        const stem='disciplines/'+discipline.id+'/'+buildingDrawingFileId(level.id);
        files.push({name:stem+'.dxf',mime:'application/dxf',content:exportBimDrawingDXF(p,options)},{name:stem+'.svg',mime:'image/svg+xml',content:exportBimDrawingSVG(p,options)});
        sheets.push({id:discipline.id+'-'+level.id,discipline:discipline.id,levelId:level.id,title:view.title,dxf:stem+'.dxf',svg:stem+'.svg',objectIds:view.objects,sourceProjectKey:buildingProjectKey(p),scope:'existing-object-reference-projection',readyForConstruction:false});
      }catch(error){diagnostics.push({discipline:discipline.id,levelId:level.id,message:error.message});}
    }
  }
  return {files,sheets,diagnostics};
}

export async function createEngineeringDelivery(input,options={}){
  const workspace=normalizeEngineeringWorkspace(input),report=await runEngineeringWorkspace(workspace,options),files=[];
  const add=(name,content,mime=mimeFor(name))=>files.push({name,content,mime});
  add('engineering-workspace.json',json(workspace));
  const {html,...reportData}=report;add('engineering-report.json',json(reportData));add('engineering-report.html',html,'text/html');
  add('deliverable-coverage.csv',csv([['专业','成果族','状态','说明'],...report.coverage.flatMap(c=>c.deliverables.map(d=>[c.label,d.title,d.status,d.note]))]),'text/csv');
  for(const job of report.jobs){
    const request=workspace.design.jobs.find(row=>row.id===job.id),directory='calculations/'+buildingDrawingFileId(job.id);add(directory+'/input.json',json(request));add(directory+'/result.json',json(job));
    if(job.status!=='calculated')continue;
    if(job.toolId==='structure.frame3d.combinations'){
      const m=await import('./structural-frame3d.js');add(directory+'/calculation-book.html',m.exportFrame3DCalculationHTML(request.input),'text/html');
    }else if(job.toolId==='energy.operational.calculate'||job.toolId==='energy.operational.compare'){
      const m=await import('./operational-energy.js');add(directory+'/calculation-book.html',m.exportOperationalEnergyHTML(request.input),'text/html');
    }
  }
  let drawingIndex={sheets:[],diagnostics:[]};
  if(workspace.project){
    const base=await createConstructionPackage(workspace.project,{}, {createdAt:report.createdAt});
    for(const file of base.files)add('model-and-coordination/'+file.name,file.content,file.mime);
    const drawings=createEngineeringDisciplineDrawings(workspace.project,workspace.design.requiredDisciplines);
    for(const file of drawings.files)add(file.name,file.content,file.mime);drawingIndex={sheets:drawings.sheets,diagnostics:drawings.diagnostics};
  }
  add('discipline-drawing-index.json',json(drawingIndex));
  add('README.txt','TensorArchitect 工程计算与交付包\n\n本次按 engineering-workspace.json 重新执行计算并导出当前模型。计算书、图纸、IFC、结果JSON及来源由 manifest.json 的SHA-256对应。\n\n'+report.limitations.join('\n')+'\n\n独立算例不会被计为本工程设计完成；失败、过期与缺项按原状态保留。分专业DXF/SVG只是已建模对象的参考投影，不是全套施工图。DWG需调用scripts/cad-libredwg.py或受验收的本机引擎真实转换及回读，不通过改扩展名产生。\n\n先查看engineering-report.html、deliverable-coverage.csv和各calculation-book.html。没有生成不曾计算的配筋、基础或合规结论。\n','text/plain');
  unique(files.map(file=>file.name),'交付文件名');
  // Browser ZIPs need the same extraction safety as CLI writes on Windows/CAD hosts.
  unique(files.map(file=>file.name.toLowerCase()),'交付文件名（不区分大小写）');
  for(const file of files)if(file.name.split('/').some(part=>!part||part==='.'||part==='..'||/[\\\u0000-\u001f:*?"<>|]/.test(part)||/[. ]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw new RangeError('交付文件名无法在CAD工作站安全解压：'+file.name);
  let total=0;const manifest={format:'tensorarchitect-engineering-delivery',schemaVersion:1,createdAt:report.createdAt,workspaceSHA256:report.workspaceSHA256,projectKey:report.projectKey,stage:report.stage,summary:report.summary,readyForConstruction:false,engineeringApproved:false,files:[]};
  for(const file of files){const bytes=encode.encode(file.content);total+=bytes.length;if(total>128*1024*1024)throw new RangeError('工程交付包超过128 MiB，须拆分交付范围');manifest.files.push({name:file.name,mime:file.mime,bytes:bytes.length,sha256:await digest(bytes)});}
  add('manifest.json',json(manifest));const bytes=createDesignArchive(files);
  return {files,bytes,manifest,report,zipSHA256:await digest(bytes)};
}
