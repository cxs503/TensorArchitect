/** Atomic engineering edits and actual computations, sharing the canonical BIM project. */
import {normalizeBuildingProject} from './building-project.js';
import {emptyBimEngineering,normalizeBimEngineering,engineeringKeys,engineeringId} from './bim-engineering-schema.js';
import {solveMepNetwork,buildMepNetworkFromElements} from './bim-mep.js';
import {solveLinearFrame2D,createStructuralAnalysisFromElements,createTensorSolverJob} from './bim-structural.js';
import {validateInformationRequirements,exportInformationIDS,importInformationIDS} from './bim-rules.js';
import {analyzeLifecycle,exportLifecycleCSV} from './bim-lifecycle.js';
import {engineeringGeometryFingerprint,engineeringModelAssociation,engineeringAnalyticalGeometryFingerprint} from './bim-engineering-math.js';
import {buildSpatialRoutes,checkSpatialRequirements,createSpatialRequirements} from './bim-rules-spatial.js';
export {emptyBimEngineering,normalizeBimEngineering,solveMepNetwork,buildMepNetworkFromElements,solveLinearFrame2D,createStructuralAnalysisFromElements,createTensorSolverJob,validateInformationRequirements,exportInformationIDS,importInformationIDS,analyzeLifecycle,exportLifecycleCSV};
export {buildSpatialRoutes,checkSpatialRequirements,createSpatialRequirements};

export const ENGINEERING_COLLECTIONS=Object.freeze(['mep.nodes','mep.edges','structure.nodes','structure.members','structure.materials','structure.sections','structure.loads','rules','spatial.requirements','spatial.nodes','spatial.edges','lifecycle.tasks','lifecycle.costItems','lifecycle.assets']);
function collectionAt(data,path){if(!ENGINEERING_COLLECTIONS.includes(path))throw new RangeError('工程命令集合不受支持 '+path);return path.split('.').reduce((value,key)=>value[key],data);}
export function applyEngineeringCommands(input,commands,{expectedRevision}={}){
  const original=normalizeBuildingProject(input);if(!original.bim)throw new RangeError('请先启用 BIM 工程数据');if(expectedRevision!==undefined&&expectedRevision!==original.revision)throw new RangeError('工程修改起点已过期');if(!Array.isArray(commands)||!commands.length||commands.length>300)throw new RangeError('工程命令须为 1–300 项数组');
  const next=structuredClone(original);let data=structuredClone(next.bim.engineering??emptyBimEngineering());
  for(const command of commands){engineeringKeys(command,['op','section','collection','id','value'],'工程命令');
    if(command.op==='replace-all'){data=structuredClone(command.value);continue;}
    if(command.op==='replace'){if(!['mep','structure','rules','spatial','lifecycle'].includes(command.section))throw new RangeError('工程数据分区不受支持');data[command.section]=structuredClone(command.value);continue;}
    const collection=collectionAt(data,command.collection),id=engineeringId(command.id??command.value?.id,'工程对象 ID'),index=collection.findIndex(v=>v.id===id);
    if(command.op==='upsert'){if(command.value?.id!==id)throw new RangeError('更新对象 ID 不一致');if(index<0)collection.push(structuredClone(command.value));else collection[index]=structuredClone(command.value);}
    else if(command.op==='remove'){if(index<0)throw new RangeError('待删除工程对象不存在 '+id);collection.splice(index,1);}
    else throw new RangeError('工程命令不受支持 '+command.op);
  }
  next.bim.engineering=normalizeBimEngineering(data,next);next.revision=original.revision+1;return normalizeBuildingProject(next);
}

const computation=(task,scope)=>{try{return task();}catch(error){return {status:'invalid',converged:false,engineeringApproved:false,scope,diagnostics:[error.message],error:{name:error.name,message:error.message}};}};
function associatedComputation(project,model,kind,task){
  const association=engineeringModelAssociation(project,model,kind);if(association.status==='stale')return {status:'stale',converged:false,engineeringApproved:false,modelAssociation:association,nodes:[],edges:[],members:[],diagnostics:['源 BIM 几何、定位或材料关联已变化。请重新提取并复核分析模型；旧分析结果未作为当前模型结果展示。']};
  const report=computation(task,kind);report.modelAssociation=association;report.assumptions=model.assumptions;if(['unverified-association','analytical-overrides'].includes(association.status)&&report.converged){report.status='requires-review';report.diagnostics=[...(report.diagnostics??[]),association.status==='analytical-overrides'?'分析节点、连接或截面已被手动修改；结果属于当前分析输入，不能视为源 BIM 几何自动一致性验证。':'分析模型有关联构件，但没有完整记录来源与提取后分析几何指纹；当前几何一致性尚未核实。'];}return report;
}
export function engineeringReport(input,objects=[],options={}){
  const project=normalizeBuildingProject(input),data=normalizeBimEngineering(project.bim?.engineering??emptyBimEngineering(),project);
  return {format:'tensorarchitect-engineering-report',schemaVersion:1,projectId:project.id,projectRevision:project.revision,engineeringApproved:false,
    mep:associatedComputation(project,data.mep,'mep',()=>solveMepNetwork(data.mep,options.mep)),
    structure:associatedComputation(project,data.structure,'structure',()=>solveLinearFrame2D(data.structure,options.structure)),
    information:validateInformationRequirements(objects,data.rules),
    spatial:computation(()=>checkSpatialRequirements(project,{spatial:data.spatial}),'project-spatial-requirements'),
    lifecycle:computation(()=>analyzeLifecycle(data.lifecycle,objects,{date:options.date,atDay:options.atDay}),'calendar-cpm-cost-assets')};
}

/** Example loads and supports are explicitly demonstrator assumptions, linked to actual BIM objects. */
export function createEngineeringDemo(project,{startDate='2026-12-06',spatial}={}){
  const data=emptyBimEngineering(),elements=project.bim?.elements??[],pipe=elements.find(e=>e.category==='pipe'&&e.geometry?.kind==='segment');
  if(pipe){const extracted=buildMepNetworkFromElements(project,{objectIds:[pipe.id]});data.mep=extracted.network;data.mep.nodes[0].pressure=200000;data.mep.nodes[0].kind='boundary';data.mep.nodes[1].demand=.001;data.mep.nodes[1].kind='terminal';data.mep.assumptions.push('演示边界：进口表压 200 kPa、末端需求 1 L/s；不代表真实工程设计条件。');}
  const beam=elements.find(e=>e.category==='beam'&&e.geometry?.kind==='segment'&&e.geometry.section==='rectangle'&&!e.geometry.wallThickness&&!e.geometry.transverseBores&&Math.abs(e.geometry.end[2]-e.geometry.start[2])<1e-8);
  if(beam){const g=beam.geometry,length=Math.hypot(...g.end.map((v,i)=>v-g.start[i]));data.structure={plane:'XZ',nodes:[{id:'ANA-A',name:'演示固定端',x:0,y:0,restraints:[true,true,true],prescribed:[0,0,0]},{id:'ANA-B',name:'演示自由端',x:length,y:0,restraints:[false,false,false],prescribed:[0,0,0]}],members:[{id:'ANA-BEAM',name:beam.name+' · 演示悬臂边界',from:'ANA-A',to:'ANA-B',materialId:'ANA-MAT',sectionId:'ANA-SECTION',objectId:beam.id,uniformLoad:[0,0]}],materials:[{id:'ANA-MAT',name:'线弹性演示假设 E=30 GPa',E:30e9,density:null}],sections:[{id:'ANA-SECTION',name:'与 BIM 实体一致的矩形截面',A:g.width*g.height,I:g.width*g.height**3/12,depth:g.height}],loads:[{id:'ANA-LOAD',nodeId:'ANA-B',fx:0,fy:-1000,moment:0}],sourceRevision:project.revision,sourceGeometryHash:engineeringGeometryFingerprint(project,[beam.id]),assumptions:['单根实际 BIM 梁的长度和截面用于演示；分析坐标采用局部轴线。','悬臂固定端、1 kN 端荷载和 E=30 GPa 均为演示假设，未按建筑真实连接或荷载设计。']};}
  data.rules=[{id:'INFO-IDENTITY',name:'梁柱具有设计状态',description:'项目自定义信息完整性示例；不表示结构或法规合格。',applicability:{categories:[],ifcClasses:['IFCBEAM','IFCCOLUMN'],objectIds:[]},requirements:[{facet:'property',name:'DesignStatus',propertySet:'TA_Identity',operator:'exists',value:null,cardinality:'required'}],minOccurs:0,source:'TensorArchitect example requirement'}];
  const ids=category=>elements.filter(e=>category.includes(e.category)).map(e=>e.id);
  data.lifecycle={startDate,tasks:[{id:'TASK-FOUNDATION',name:'基础施工 · 演示计划',durationDays:7,dependencies:[],objectIds:ids(['foundation']),percentComplete:100},{id:'TASK-FRAME',name:'主体结构 · 演示计划',durationDays:14,dependencies:[{taskId:'TASK-FOUNDATION',lagDays:1}],objectIds:ids(['column','beam']),percentComplete:30},{id:'TASK-MEP',name:'机电安装 · 演示计划',durationDays:10,dependencies:[{taskId:'TASK-FRAME',lagDays:0}],objectIds:ids(['pipe','duct','cabletray','equipment']),percentComplete:0}],costItems:[{id:'COST-STRUCTURE',name:'结构实体材料 · 单价待录入',objectIds:ids(['column','beam','foundation']),unit:'m³',quantity:null,unitRate:null,currency:'CNY',kind:'material',quantitySource:'netVolume',factor:1},{id:'COST-INSTALL',name:'设备安装人工 · 数量与单价待录入',objectIds:ids(['equipment']),unit:'工日',quantity:null,unitRate:null,currency:'CNY',kind:'labor',quantitySource:'manual',factor:1}],assets:elements.filter(e=>e.category==='equipment').map((e,i)=>({id:'ASSET-'+(i+1),name:e.name,objectId:e.id,equipmentTag:'EQ-'+String(i+1).padStart(3,'0'),manufacturer:'',model:'',serial:'',commissionDate:null,maintenanceIntervalDays:90,lastServiceDate:null,records:[]}))};
  const spatialOptions=spatial??(project.provenance?.kind==='integrated-engineering-acceptance'?{exitDoorIds:['A0-D0'],thresholds:{source:'软件验收示例阈值；人为测试输入，不引用法定限值',region:'庭院教学中心示例项目',effectiveDate:startDate,minDoorWidth:.9,minCorridorWidth:1.2,maxTravelDistance:30,minStairWidth:1.2,minStairHeadroom:2,maxRiserHeight:.175,minTreadDepth:.28}}:null);
  if(spatialOptions)data.spatial=buildSpatialRoutes(project,spatialOptions);
  const normalized=normalizeBimEngineering(data,project);if(normalized.structure.members.length)normalized.structure.sourceAnalysisHash=engineeringAnalyticalGeometryFingerprint(normalized.structure,'structure');return normalized;
}
