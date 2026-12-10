/** Bounded plate calculation integrated with the existing production result contract. */
import {solveRectangularMindlinPlate} from './rectangular-mindlin-plate.js';
import {solveMeshMindlinPlate} from './mesh-mindlin-plate.js';
import {runBimMeshPlateAnalysis} from './bim-mesh-plate.js';
import {runBimRectangularPlateAnalysis} from './bim-rectangular-plate.js';
import {checkJSON,plain,clone,hashJSON} from '../production-data.js';

const DIRECT='structure.plate.rectangular', BIM='structure.plate.bim', MESH='structure.plate.mesh', BIM_MESH='structure.plate.bim-mesh';
const limits=['仅规则矩形均质小变形板；无洞口、面内力、邻接梁柱墙或整体耦合。','双向线性 Winkler 弹簧不代表地基承载力、接触脱离或沉降验算。','单元中心内力非设计包络；未执行配筋、冲切、抗震或规范合规校核。'];
const source='Synthetic explicit numerical example; not an engineering condition.';
const edge=fixed=>({fixed,source});
export function createPlateProductionExample(){
 return {format:'tensorarchitect-rectangular-mindlin-plate',schemaVersion:1,lengthM:4,widthM:3,thicknessM:.15,EPa:30e9,nu:.2,shearCorrection:5/6,subdivisionsX:4,subdivisionsY:4,pressurePa:1000,foundationModulusNPerM3:0,edgeRestraints:{left:edge([true,false,true]),right:edge([true,false,true]),bottom:edge([true,true,false]),top:edge([true,true,false])},sources:{geometry:source,material:source,pressure:source,foundation:source,shearCorrection:source}};
}
const meshLimits=['显式平面共形凸四边形网格；洞口由缺省单元明示，不自动从BIM或建筑轮廓推定。','统一各向同性线弹性板、逐单元均布压力、节点零约束和双向Winkler弹簧。','不包含膜/杆系耦合、接触脱离、构件设计、抗震或规范合规。'];
export function createMeshPlateProductionExample(){
 const nodes=[],elements=[],id=(i,j)=>'N'+(j*4+i);
 for(let j=0;j<=3;j++)for(let i=0;i<=3;i++){const b=i===0||i===3||j===0||j===3;nodes.push({id:id(i,j),xM:i,yM:j,fixed:[b,b,b],supportSource:source});}
 for(let j=0;j<3;j++)for(let i=0;i<3;i++)if(i!==1||j!==1)elements.push({id:'E'+(j*3+i),nodeIds:[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)],pressurePa:1000,source});
 return {format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes,elements,sources:{geometry:source,material:source,foundation:source,shearCorrection:source}};
}
const table=(id,title,columns,rows,full=false)=>({id,title,columns:columns.map(([key,label,unit])=>({key,label,...(unit?{unit}:{})})),rows,...(full?{drawingPolicy:'report-only',drawingReason:'完整数据保存于同任务 CSV 和计算书，图纸保留实际网格及摘要，不将中心采样冒充设计内力包络。'}:{})});
export function platePresentation(analysis,association){
 const nodes=new Map(analysis.nodes.map(n=>[n.id,n])),lines=[],seen=new Set();
 for(const e of analysis.elements)for(let i=0;i<4;i++){
  const a=e.nodeIds[i],b=e.nodeIds[(i+1)%4],key=JSON.stringify([a,b].sort());
  if(!seen.has(key)){seen.add(key);const p=nodes.get(a),q=nodes.get(b);lines.push({a:[p.xM,p.yM],b:[q.xM,q.yM]});}
 }
 const p=analysis.parameters,x=analysis.execution,isMesh=analysis.format==='tensorarchitect-mesh-mindlin-plate-result';
 const tables=[
  table('plate-summary','板分析几何、荷载及数值核验',[['metric','字段'],['value','数值'],['unit','单位']],[...(isMesh?[['areaM2',p.areaM2,'m²']]:[['lengthM',p.lengthM,'m'],['widthM',p.widthM,'m']]),['thicknessM',p.thicknessM,'m'],...(isMesh?[]:[['pressurePa',p.pressurePa,'Pa']]),['foundationModulusNPerM3',p.foundationModulusNPerM3,'N/m³'],['appliedForceN',x.appliedForceN,'N'],['edgeSupportForceN',x.edgeSupportForceN,'N'],['foundationResistingForceN',x.foundationResistingForceN,'N'],['maxFreeBackwardError',x.maxFreeBackwardError,'1'],['verticalForceRelativeResidual',x.verticalForceRelativeResidual,'1'],['energyRelativeResidual',x.energyRelativeResidual,'1'],['externalWorkJ',x.externalWorkJ,'J']].map(([metric,value,unit])=>({metric,value,unit}))),
  table('plate-nodes','全部板节点局部坐标、位移及约束反力',[['id','节点'],['x','U','m'],['y','V','m'],['w','向下位移','m'],['rx','斜率U','rad'],['ry','斜率V','rad'],['f','支座力','N'],['mx','广义反力U','N·m'],['my','广义反力V','N·m'],['fixed','约束自由度'] ],analysis.nodes.map(n=>({id:n.id,x:n.xM,y:n.yM,w:n.deflectionM,rx:n.slopeRotationRad[0],ry:n.slopeRotationRad[1],f:n.reaction[0],mx:n.reaction[1],my:n.reaction[2],fixed:n.fixed.join('/')})),true),
  table('plate-elements','全部单元中心结果（非内力包络）',[['id','单元'],['nodes','连接'],['w','中心位移','m'],['mu','M_U','N·m/m'],['mv','M_V','N·m/m'],['muv','M_UV','N·m/m'],['qu','Q_U','N/m'],['qv','Q_V','N/m']],analysis.elements.map(e=>({id:e.id,nodes:e.nodeIds.join('/'),w:e.centerDeflectionM,mu:e.bendingMomentPerWidthNmPerM[0],mv:e.bendingMomentPerWidthNmPerM[1],muv:e.bendingMomentPerWidthNmPerM[2],qu:e.transverseShearPerWidthNPerM[0],qv:e.transverseShearPerWidthNPerM[1]})),true)
 ];
 if(isMesh)tables.push(table('plate-element-loads','全部单元压力与几何来源',[['id','单元'],['areaM2','面积','m²'],['pressurePa','压力','Pa'],['source','来源']],analysis.elements.map(e=>({id:e.id,areaM2:e.areaM2,pressurePa:e.pressurePa,source:e.source})),true));
 if(association?.boundary)tables.push(table('plate-boundary','BIM外轮廓和洞口网格覆盖核查',[['metric','字段'],['value','数值']],Object.entries(association.boundary).map(([metric,value])=>({metric,value})),true));
 if(association)tables.push(table('plate-world-nodes','BIM对象与全部分析中面世界坐标',[['id','节点'],['object','BIM对象'],['x','X','m'],['y','Y','m'],['z','Z','m'],['zd','变形后Z','m']],association.nodes.map(n=>({id:n.id,object:n.objectId,x:n.position[0],y:n.position[1],z:n.position[2],zd:n.deflectedPosition[2]})),true));
 return {tables,diagrams:[{id:'plate-analysis-mesh',title:isMesh?'显式四边形板实际分析网格（局部坐标）':'矩形板实际分析网格（局部坐标）',kind:'geometry',units:'m',lines,notes:['原始中面 U/V 网格，非变形或配筋图。','完整节点、约束、内力及来源见同任务计算书和 CSV。',...(association?['BIM对象 '+association.objectId+'；完整世界坐标见 plate-world-nodes 表。']:[]),'未进行整体结构、配筋、地基接触和规范校核。']}]};
}
export async function runPlateProductionTool(toolId,input){
 checkJSON(input);
 let analysis,model,association=null;
 if(toolId===DIRECT){plain(input,['model'],'矩形板分析');model=clone(input.model);analysis=solveRectangularMindlinPlate(model);}
 else if(toolId===MESH){plain(input,['model'],'四边形板分析');model=clone(input.model);analysis=solveMeshMindlinPlate(model);}
 else if(toolId===BIM_MESH){({analysis,model,association}=await runBimMeshPlateAnalysis(input));}
 else if(toolId===BIM){({analysis,model,association}=await runBimRectangularPlateAnalysis(input));}
 else throw new RangeError('未知板工具 '+toolId);
 return {format:'tensorarchitect-plate-production-result',schemaVersion:1,toolId,discipline:'structure',version:'1.0.0',status:'calculated',results:{analysis,model,modelSHA256:await hashJSON(model),association},...platePresentation(analysis,association),issues:[],limitations:[...analysis.limitations,...([MESH,BIM_MESH].includes(toolId)?meshLimits:limits)],sources:[],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
const modelUnits={lengthM:'m',widthM:'m',thicknessM:'m',EPa:'Pa',nu:'1',shearCorrection:'1',subdivisionsX:'1',subdivisionsY:'1',pressurePa:'Pa',foundationModulusNPerM3:'N/m³'};
const outputUnits={'results.model':'rectangular-mindlin-plate-model','results.analysis.nodes.*.deflectionM':'m','results.analysis.nodes.*.slopeRotationRad.*':'rad','results.analysis.nodes.*.reaction.0':'N','results.analysis.nodes.*.reaction.1':'N·m','results.analysis.nodes.*.reaction.2':'N·m','results.analysis.elements.*.centerDeflectionM':'m','results.analysis.elements.*.bendingMomentPerWidthNmPerM.*':'N·m/m','results.analysis.elements.*.transverseShearPerWidthNPerM.*':'N/m','results.analysis.execution.appliedForceN':'N','results.analysis.execution.edgeSupportForceN':'N','results.analysis.execution.foundationResistingForceN':'N','results.association.areaM2':'m²','results.association.volumeM3':'m³','results.association.nodes.*.position.*':'m'};
export function listPlateProductionTools(){
 const model=createPlateProductionExample(),mesh=createMeshPlateProductionExample();
 return [
 {id:DIRECT,name:'矩形板及弹性地基板实际分析',discipline:'structure',description:'显式均质矩形板、荷载、地基和边界的 Mindlin/MITC4 分析；输出实际网格、中心内力及平衡。',inputExample:{model},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{model:'rectangular-mindlin-plate-model',...Object.fromEntries(Object.entries(modelUnits).map(([k,v])=>['model.'+k,v]))},outputUnits,limitations:limits,sources:[]},
 {id:MESH,name:'显式开洞/非规则四边形板分析',discipline:'structure',description:'显式共形Q4网格、逐单元压力与节点约束的Mindlin/MITC4求解；支持缺省单元表达洞口，保留完整网格、内力及荷载来源。',inputExample:{model:mesh},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{model:'mesh-mindlin-plate-model','model.thicknessM':'m','model.EPa':'Pa','model.nu':'1','model.shearCorrection':'1','model.foundationModulusNPerM3':'N/m³','model.nodes.*.xM':'m','model.nodes.*.yM':'m','model.elements.*.pressurePa':'Pa'},outputUnits:{...outputUnits,'results.model':'mesh-mindlin-plate-model','results.analysis.parameters.areaM2':'m²','results.analysis.elements.*.areaM2':'m²','results.analysis.elements.*.pressurePa':'Pa'},limitations:meshLimits,sources:[]},
 {id:BIM_MESH,name:'当前BIM开洞及非规则拉伸板分析',discipline:'structure',description:'明确项目对象及版本，网格U/V以归一化外轮廓首点为原点且沿建筑XY；完整匹配有向外边和洞口边、净面积与厚度后求解，不推定材料或支承。',inputExample:{project:null,objectId:null,expectedProjectSHA256:null,geometrySource:null,model:mesh},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{project:'project',model:'mesh-mindlin-plate-model','model.thicknessM':'m','model.EPa':'Pa','model.nu':'1','model.shearCorrection':'1','model.foundationModulusNPerM3':'N/m³','model.nodes.*.xM':'m','model.nodes.*.yM':'m','model.elements.*.pressurePa':'Pa'},outputUnits:{...outputUnits,'results.model':'mesh-mindlin-plate-model','results.analysis.parameters.areaM2':'m²','results.analysis.elements.*.areaM2':'m²','results.analysis.elements.*.pressurePa':'Pa'},limitations:meshLimits,sources:[]},
 {id:BIM,name:'当前显式 BIM 矩形板分析',discipline:'structure',description:'必须绑定当前项目、对象及经复核的完整项目 SHA-256；明确材料、压力、支座与地基，不自动认定条件。',inputExample:{project:null,objectId:null,expectedProjectSHA256:null,geometrySource:null,material:{EPa:null,nu:null,shearCorrection:null,source:null,shearCorrectionSource:null},mesh:{subdivisionsX:null,subdivisionsY:null},loading:{pressurePa:null,source:null},foundation:{modulusNPerM3:null,source:null},edgeRestraints:Object.fromEntries(Object.keys(model.edgeRestraints).map(k=>[k,{fixed:[null,null,null],source:null}]))},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{project:'project','material.EPa':'Pa','material.nu':'1','material.shearCorrection':'1','mesh.subdivisionsX':'1','mesh.subdivisionsY':'1','loading.pressurePa':'Pa','foundation.modulusNPerM3':'N/m³'},outputUnits,limitations:limits,sources:[]}
 ];
}
