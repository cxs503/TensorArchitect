/** Bounded plate calculation integrated with the existing production result contract. */
import {solveRectangularMindlinPlate} from './rectangular-mindlin-plate.js';
import {runBimRectangularPlateAnalysis} from './bim-rectangular-plate.js';
import {checkJSON,plain,clone,hashJSON} from '../production-data.js';

const DIRECT='structure.plate.rectangular', BIM='structure.plate.bim';
const limits=['仅规则矩形均质小变形板；无洞口、面内力、邻接梁柱墙或整体耦合。','双向线性 Winkler 弹簧不代表地基承载力、接触脱离或沉降验算。','单元中心内力非设计包络；未执行配筋、冲切、抗震或规范合规校核。'];
const source='Synthetic explicit numerical example; not an engineering condition.';
const edge=fixed=>({fixed,source});
export function createPlateProductionExample(){
 return {format:'tensorarchitect-rectangular-mindlin-plate',schemaVersion:1,lengthM:4,widthM:3,thicknessM:.15,EPa:30e9,nu:.2,shearCorrection:5/6,subdivisionsX:4,subdivisionsY:4,pressurePa:1000,foundationModulusNPerM3:0,edgeRestraints:{left:edge([true,false,true]),right:edge([true,false,true]),bottom:edge([true,true,false]),top:edge([true,true,false])},sources:{geometry:source,material:source,pressure:source,foundation:source,shearCorrection:source}};
}
const table=(id,title,columns,rows,full=false)=>({id,title,columns:columns.map(([key,label,unit])=>({key,label,...(unit?{unit}:{})})),rows,...(full?{drawingPolicy:'report-only',drawingReason:'完整数据保存于同任务 CSV 和计算书，图纸保留实际网格及摘要，不将中心采样冒充设计内力包络。'}:{})});
export function platePresentation(analysis,association){
 const nodes=new Map(analysis.nodes.map(n=>[n.id,n])),lines=[],seen=new Set();
 for(const e of analysis.elements)for(let i=0;i<4;i++){
  const a=e.nodeIds[i],b=e.nodeIds[(i+1)%4],key=JSON.stringify([a,b].sort());
  if(!seen.has(key)){seen.add(key);const p=nodes.get(a),q=nodes.get(b);lines.push({a:[p.xM,p.yM],b:[q.xM,q.yM]});}
 }
 const p=analysis.parameters,x=analysis.execution;
 const tables=[
  table('plate-summary','板分析几何、荷载及数值核验',[['metric','字段'],['value','数值'],['unit','单位']],[['lengthM',p.lengthM,'m'],['widthM',p.widthM,'m'],['thicknessM',p.thicknessM,'m'],['pressurePa',p.pressurePa,'Pa'],['foundationModulusNPerM3',p.foundationModulusNPerM3,'N/m³'],['appliedForceN',x.appliedForceN,'N'],['edgeSupportForceN',x.edgeSupportForceN,'N'],['foundationResistingForceN',x.foundationResistingForceN,'N'],['maxFreeBackwardError',x.maxFreeBackwardError,'1'],['verticalForceRelativeResidual',x.verticalForceRelativeResidual,'1'],['energyRelativeResidual',x.energyRelativeResidual,'1'],['externalWorkJ',x.externalWorkJ,'J']].map(([metric,value,unit])=>({metric,value,unit}))),
  table('plate-nodes','全部板节点局部坐标、位移及约束反力',[['id','节点'],['x','U','m'],['y','V','m'],['w','向下位移','m'],['rx','斜率U','rad'],['ry','斜率V','rad'],['f','支座力','N'],['mx','广义反力U','N·m'],['my','广义反力V','N·m'],['fixed','约束自由度'] ],analysis.nodes.map(n=>({id:n.id,x:n.xM,y:n.yM,w:n.deflectionM,rx:n.slopeRotationRad[0],ry:n.slopeRotationRad[1],f:n.reaction[0],mx:n.reaction[1],my:n.reaction[2],fixed:n.fixed.join('/')})),true),
  table('plate-elements','全部单元中心结果（非内力包络）',[['id','单元'],['nodes','连接'],['w','中心位移','m'],['mu','M_U','N·m/m'],['mv','M_V','N·m/m'],['muv','M_UV','N·m/m'],['qu','Q_U','N/m'],['qv','Q_V','N/m']],analysis.elements.map(e=>({id:e.id,nodes:e.nodeIds.join('/'),w:e.centerDeflectionM,mu:e.bendingMomentPerWidthNmPerM[0],mv:e.bendingMomentPerWidthNmPerM[1],muv:e.bendingMomentPerWidthNmPerM[2],qu:e.transverseShearPerWidthNPerM[0],qv:e.transverseShearPerWidthNPerM[1]})),true)
 ];
 if(association)tables.push(table('plate-world-nodes','BIM对象与全部分析中面世界坐标',[['id','节点'],['object','BIM对象'],['x','X','m'],['y','Y','m'],['z','Z','m'],['zd','变形后Z','m']],association.nodes.map(n=>({id:n.id,object:n.objectId,x:n.position[0],y:n.position[1],z:n.position[2],zd:n.deflectedPosition[2]})),true));
 return {tables,diagrams:[{id:'plate-analysis-mesh',title:'矩形板实际分析网格（局部坐标）',kind:'geometry',units:'m',lines,notes:['原始中面 U/V 网格，非变形或配筋图。','完整节点、约束、内力及来源见同任务计算书和 CSV。',...(association?['BIM对象 '+association.objectId+'；完整世界坐标见 plate-world-nodes 表。']:[]),'未进行整体结构、配筋、地基接触和规范校核。']}]};
}
export async function runPlateProductionTool(toolId,input){
 checkJSON(input);
 let analysis,model,association=null;
 if(toolId===DIRECT){plain(input,['model'],'矩形板分析');model=clone(input.model);analysis=solveRectangularMindlinPlate(model);}
 else if(toolId===BIM){({analysis,model,association}=await runBimRectangularPlateAnalysis(input));}
 else throw new RangeError('未知板工具 '+toolId);
 return {format:'tensorarchitect-plate-production-result',schemaVersion:1,toolId,discipline:'structure',version:'1.0.0',status:'calculated',results:{analysis,model,modelSHA256:await hashJSON(model),association},...platePresentation(analysis,association),issues:[],limitations:[...analysis.limitations,...limits],sources:[],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
const modelUnits={lengthM:'m',widthM:'m',thicknessM:'m',EPa:'Pa',nu:'1',shearCorrection:'1',subdivisionsX:'1',subdivisionsY:'1',pressurePa:'Pa',foundationModulusNPerM3:'N/m³'};
const outputUnits={'results.model':'rectangular-mindlin-plate-model','results.analysis.nodes.*.deflectionM':'m','results.analysis.nodes.*.slopeRotationRad.*':'rad','results.analysis.nodes.*.reaction.0':'N','results.analysis.nodes.*.reaction.1':'N·m','results.analysis.nodes.*.reaction.2':'N·m','results.analysis.elements.*.centerDeflectionM':'m','results.analysis.elements.*.bendingMomentPerWidthNmPerM.*':'N·m/m','results.analysis.elements.*.transverseShearPerWidthNPerM.*':'N/m','results.analysis.execution.appliedForceN':'N','results.analysis.execution.edgeSupportForceN':'N','results.analysis.execution.foundationResistingForceN':'N','results.association.areaM2':'m²','results.association.volumeM3':'m³','results.association.nodes.*.position.*':'m'};
export function listPlateProductionTools(){
 const model=createPlateProductionExample();
 return [
 {id:DIRECT,name:'矩形板及弹性地基板实际分析',discipline:'structure',description:'显式均质矩形板、荷载、地基和边界的 Mindlin/MITC4 分析；输出实际网格、中心内力及平衡。',inputExample:{model},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{model:'rectangular-mindlin-plate-model',...Object.fromEntries(Object.entries(modelUnits).map(([k,v])=>['model.'+k,v]))},outputUnits,limitations:limits,sources:[]},
 {id:BIM,name:'当前显式 BIM 矩形板分析',discipline:'structure',description:'必须绑定当前项目、对象及经复核的完整项目 SHA-256；明确材料、压力、支座与地基，不自动认定条件。',inputExample:{project:null,objectId:null,expectedProjectSHA256:null,geometrySource:null,material:{EPa:null,nu:null,shearCorrection:null,source:null,shearCorrectionSource:null},mesh:{subdivisionsX:null,subdivisionsY:null},loading:{pressurePa:null,source:null},foundation:{modulusNPerM3:null,source:null},edgeRestraints:Object.fromEntries(Object.keys(model.edgeRestraints).map(k=>[k,{fixed:[null,null,null],source:null}]))},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{project:'project','material.EPa':'Pa','material.nu':'1','material.shearCorrection':'1','mesh.subdivisionsX':'1','mesh.subdivisionsY':'1','loading.pressurePa':'Pa','foundation.modulusNPerM3':'N/m³'},outputUnits,limitations:limits,sources:[]}
 ];
}
