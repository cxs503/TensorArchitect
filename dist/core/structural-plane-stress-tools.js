/** Explicit membrane tools: independent mesh or one opening-free native BIM wall. */
import {solvePlaneStressCST,normalizePlaneStressCST,PLANE_STRESS_CST_LIMITATIONS,PLANE_STRESS_CST_SOURCES} from './structural-plane-stress.js';
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {createBimDemoProject,listBimObjects} from './bim-model.js';
import {checkJSON,plain,finite,text,id,clone,hashJSON} from './production-data.js';
const CST='structure.plane-stress.cst',WALL='structure.plane-stress.wall';
const fail=message=>{throw new RangeError(message);};
const table=(id,title,columns,rows)=>({id,title,columns:columns.map(([key,label,unit])=>({key,label,...(unit?{unit}:{})})),rows});
const integer=(v,name,min,max)=>{finite(v,name,min,max);if(!Number.isSafeInteger(v))fail(name+' 须为整数');return v;};

export function createPlaneStressExample(n=4){
 integer(n,'subdivisions',1,9);
 const model={format:'tensorarchitect-plane-stress-cst',schemaVersion:1,id:'SYNTHETIC-CST-'+n,name:'均匀牵引膜单元解析校核（合成）',units:{length:'m',force:'N',stress:'Pa'},source:'Synthetic 2 m × 1 m isotropic membrane; 1 MPa right-edge traction, integrated consistent nodal forces. Not a project wall design.',nodes:[],elements:[]};
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)model.nodes.push({id:'N'+i+':'+j,xy:[2*i/n,j/n],fixed:[i===0,j===0],force:[i===n?1e6*.1/n*(j===0||j===n?.5:1):0,0],loadSource:'Synthetic uniform 1 MPa right-edge traction × 0.1 m thickness × edge shape integral',supportSource:'Synthetic symmetry restraints: left ux=0, bottom uy=0'});
 for(let j=0;j<n;j++)for(let i=0;i<n;i++)for(const nodes of [['N'+i+':'+j,'N'+(i+1)+':'+j,'N'+(i+1)+':'+(j+1)],['N'+i+':'+j,'N'+(i+1)+':'+(j+1),'N'+i+':'+(j+1)]])model.elements.push({id:'T'+model.elements.length,nodes,E:200e9,nu:.25,thickness:.1,source:'Explicit synthetic E=200 GPa, nu=0.25, thickness=0.1 m'});
 return model;
}

function edgeIndices(edge,nx,ny){
 if(!['left','right','bottom','top'].includes(edge))fail('边须明确为 left/right/bottom/top');
 return edge==='left'||edge==='right'?Array.from({length:ny+1},(_,j)=>j*(nx+1)+(edge==='left'?0:nx)):Array.from({length:nx+1},(_,i)=>(edge==='bottom'?0:ny)*(nx+1)+i);
}
export async function createWallPlaneStressModel(raw){
 checkJSON(raw);plain(raw,['project','wallId','mesh','material','supports','tractions','source'],'墙面内分析');
 const project=normalizeBuildingProject(raw.project),wallId=id(raw.wallId,'墙 ID'),wall=project.walls.find(w=>w.id===wallId);
 const object=listBimObjects(project).find(o=>o.id===wallId);
 if(!wall||!object||object.category!=='wall'||object.phase==='demolished')fail('仅支持当前模型中未拆除的原生直墙；创作墙及外部参考墙须另建明确分析模型');
 if(project.openings.some(o=>o.wallId===wallId))fail('当前墙膜映射不支持门窗洞口，不能将洞口填实计算');
 const source=text(raw.source,'分析依据',4000);plain(raw.mesh,['along','height'],'网格');
 const nx=integer(raw.mesh.along,'沿墙划分',1,30),ny=integer(raw.mesh.height,'沿高划分',1,30);
 if((nx+1)*(ny+1)>120||2*nx*ny>500)fail('墙膜网格超过120节点/500单元范围');
 plain(raw.material,['E','nu','source'],'面内材料');
 const E=finite(raw.material.E,'E Pa',1e-8,1e15),nu=finite(raw.material.nu,'nu',-1,.5),materialSource=text(raw.material.source,'材料依据',4000);
 if(nu<=-1||nu>=.5)fail('泊松比须大于-1且小于0.5');
 const length=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1),height=wall.height,thickness=wall.thickness;
 const level=project.levels.find(l=>l.id===wall.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
 const worldOrigin=[building.x+wall.x1,building.y+wall.y1,level.elevation],axisU=[(wall.x2-wall.x1)/length,(wall.y2-wall.y1)/length,0],axisV=[0,0,1];
 const model={format:'tensorarchitect-plane-stress-cst',schemaVersion:1,id:'CST-'+wallId,name:wall.name+' 面内膜分析',units:{length:'m',force:'N',stress:'Pa'},source,nodes:[],elements:[]};
 for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)model.nodes.push({id:'N'+i+':'+j,xy:[length*i/nx,height*j/ny],fixed:[false,false],force:[0,0],loadSource:null,supportSource:null});
 if(!Array.isArray(raw.supports)||!raw.supports.length||raw.supports.length>8)fail('须明确提供1–8项零位移边界');
 for(const s of raw.supports){plain(s,['edge','fixed','source'],'支承边界');const src=text(s.source,'支承来源',4000);
  if(!Array.isArray(s.fixed)||s.fixed.length!==2||s.fixed.some(v=>typeof v!=='boolean')||!s.fixed.some(Boolean))fail('支承须明确两个面内自由度且至少约束一个');
  for(const index of edgeIndices(s.edge,nx,ny)){const node=model.nodes[index];node.fixed=node.fixed.map((v,i)=>v||s.fixed[i]);node.supportSource=[node.supportSource,src].filter(Boolean).join('; ');}
 }
 if(!Array.isArray(raw.tractions)||raw.tractions.length>16)fail('牵引须为最多16项数组，空数组表示显式无牵引');
 const appliedLoads=[];
 for(const load of raw.tractions){plain(load,['edge','tractionPa','source'],'边牵引');const src=text(load.source,'边牵引来源',4000);
  if(!Array.isArray(load.tractionPa)||load.tractionPa.length!==2)fail('牵引须明确面内 U/V 两分量 Pa');
  const traction=load.tractionPa.map(v=>finite(v,'牵引 Pa',-1e12,1e12)),indices=edgeIndices(load.edge,nx,ny),edgeLength=['left','right'].includes(load.edge)?height:length,segmentLength=edgeLength/(indices.length-1);
  for(let k=0;k<indices.length;k++){const node=model.nodes[indices[k]],factor=thickness*segmentLength*(k===0||k===indices.length-1?.5:1);node.force=node.force.map((v,j)=>v+traction[j]*factor);node.loadSource=[node.loadSource,src+'; constant edge traction integrated with linear shape functions'].filter(Boolean).join('; ');}
  appliedLoads.push({edge:load.edge,tractionPa:traction,source:src,edgeLengthM:edgeLength,resultantN:traction.map(v=>v*thickness*edgeLength)});
 }
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)for(const nodes of [['N'+i+':'+j,'N'+(i+1)+':'+j,'N'+(i+1)+':'+(j+1)],['N'+i+':'+j,'N'+(i+1)+':'+(j+1),'N'+i+':'+(j+1)]])model.elements.push({id:'T'+model.elements.length,nodes,E,nu,thickness,source:materialSource+'; thickness from current wall '+wallId});
 const normalized=normalizePlaneStressCST(model),projectSHA256=await hashJSON(project);
 return {model:normalized,association:{kind:'opening-free-native-wall-mid-surface',wallId,sourceProjectKey:buildingProjectKey(project),projectSHA256,sourceRevision:project.revision,worldFrame:{origin:worldOrigin,u:axisU,v:axisV,normal:[axisU[1],-axisU[0],0]},lengthM:length,heightM:height,thicknessM:thickness,areaM2:length*height,volumeM3:length*height*thickness,nodes:normalized.nodes.map(n=>({id:n.id,position:worldOrigin.map((v,k)=>v+n.xy[0]*axisU[k]+n.xy[1]*axisV[k])})),elements:normalized.elements.map(e=>({id:e.id,objectId:wallId})),appliedLoads,verification:{nativeGeometryAndThicknessUsed:true,openingsAbsent:true,materialAssignmentVerified:false,supportsAndLoadsProfessionallyVerified:false,adjacentStructureInteractionModelled:false,completeWallDesign:false}}};
}

function presentation(analysis){
 const model=analysis.input,lookup=new Map(model.nodes.map(n=>[n.id,n])),lines=[],seen=new Set();
 for(const e of model.elements)for(let i=0;i<3;i++){const a=e.nodes[i],b=e.nodes[(i+1)%3],key=JSON.stringify([a,b].sort());if(!seen.has(key)){seen.add(key);lines.push({a:lookup.get(a).xy,b:lookup.get(b).xy});}}
 const tables=[
  table('cst-model-nodes','面内网格节点、约束与实际等效载荷',[['id','节点'],['x','U坐标','m'],['y','V坐标','m'],['fixedU','U固定'],['fixedV','V固定'],['forceU','U力','N'],['forceV','V力','N']],model.nodes.map(n=>({id:n.id,x:n.xy[0],y:n.xy[1],fixedU:n.fixed[0],fixedV:n.fixed[1],forceU:n.force[0],forceV:n.force[1]}))),
  table('cst-model-elements','三角形连接及显式材料',[['id','单元'],['nodes','节点连接'],['E','弹性模量','Pa'],['nu','泊松比','1'],['thickness','厚度','m']],model.elements.map(e=>({...e,nodes:e.nodes.join(' / ')}))),
  table('cst-displacements','面内位移与受约束自由度反力',[['id','节点'],['ux','U位移','m'],['uy','V位移','m'],['rx','U反力','N'],['ry','V反力','N']],analysis.nodes.map(n=>({id:n.id,ux:n.displacement[0],uy:n.displacement[1],rx:n.reaction[0],ry:n.reaction[1]}))),
  table('cst-stresses','单元常应力（未进行材料强度设计）',[['id','单元'],['sx','σU','Pa'],['sy','σV','Pa'],['txy','τUV','Pa'],['principal1','主应力1','Pa'],['principal2','主应力2','Pa'],['vonMises','von Mises','Pa']],analysis.elements.map(e=>({id:e.id,sx:e.stress[0],sy:e.stress[1],txy:e.stress[2],principal1:e.principalStress[0],principal2:e.principalStress[1],vonMises:e.vonMisesStress}))),
  table('cst-strains','单元常应变与能量',[['id','单元'],['ex','εU','1'],['ey','εV','1'],['gxy','工程γUV','1'],['area','面积','m²'],['volume','体积','m³'],['energy','应变能','J']],analysis.elements.map(e=>({id:e.id,ex:e.strain[0],ey:e.strain[1],gxy:e.strain[2],area:e.area,volume:e.volume,energy:e.strainEnergy}))),
  table('cst-equilibrium','实际残差与整体平衡',[['free','自由度相对残差','1'],['force','整体力相对残差','1'],['moment','整体矩相对残差','1'],['energy','相对能量残差','1'],['U','应变能','J'],['tolerance','固定数值限值','1']],[{free:analysis.checks.relativeFreeResidual,force:analysis.checks.relativeForceBalance,moment:analysis.checks.relativeMomentBalance,energy:analysis.checks.relativeEnergyResidual,U:analysis.checks.strainEnergy,tolerance:analysis.checks.tolerance}]),
 ];
 return {tables,diagrams:[{id:'cst-mesh',title:'面内分析三角形网格（原始几何）',kind:'geometry',units:'m',lines,notes:['二维面内 U/V；节点、约束、载荷及连接见相应明细表。','本图不包含板弯曲、配筋、节点或完整墙体施工设计。','应力为单元常值，未平滑成虚假的节点连续应力。']}]};
}
export async function runPlaneStressTool(toolId,input){
 checkJSON(input);let model,association=null;
 if(toolId===CST){plain(input,['model'],'膜分析输入');model=normalizePlaneStressCST(input.model);}
 else if(toolId===WALL)({model,association}=await createWallPlaneStressModel(input));
 else fail('未知膜分析工具 '+toolId);
 const analysis=solvePlaneStressCST(model),views=presentation(analysis);
 if(association)views.tables.push(table('cst-bim-world-nodes','当前墙中面与分析节点世界坐标',[['id','分析节点'],['x','世界X','m'],['y','世界Y','m'],['z','世界Z','m'],['wallId','BIM墙ID']],association.nodes.map(n=>({id:n.id,x:n.position[0],y:n.position[1],z:n.position[2],wallId:association.wallId}))));
 return {format:'tensorarchitect-plane-stress-tool-result',schemaVersion:1,toolId,discipline:'structure',version:'1.0.0',status:analysis.status,results:{analysis,model,modelSHA256:await hashJSON(model),association},...views,issues:clone(analysis.issues),limitations:[...PLANE_STRESS_CST_LIMITATIONS,...(association?['当前仅映射一面无洞原生直墙；材料、支座和相邻结构作用并未从 BIM 自动认定。']:[])],sources:clone(PLANE_STRESS_CST_SOURCES),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
const modelUnits={'model.nodes.*.xy.*':'m','model.nodes.*.force.*':'N','model.elements.*.E':'Pa','model.elements.*.nu':'1','model.elements.*.thickness':'m'};
const outputUnits={'results.model':'plane-stress-cst-model','results.analysis.nodes.*.displacement.*':'m','results.analysis.nodes.*.reaction.*':'N','results.analysis.elements.*.stress.*':'Pa','results.analysis.elements.*.principalStress.*':'Pa','results.analysis.elements.*.vonMisesStress':'Pa','results.analysis.elements.*.strain.*':'1','results.analysis.elements.*.strainEnergy':'J','results.analysis.checks.strainEnergy':'J','results.analysis.checks.momentBalance':'N·m','results.analysis.checks.forceBalance.*':'N'};
const wallExample={project:createBimDemoProject({id:'SYNTHETIC-CST-WALL-EXAMPLE'}),wallId:'L01-W-CORE-A',mesh:{along:4,height:4},material:{E:30e9,nu:.2,source:'Synthetic homogeneous isotropic elasticity; not the actual masonry material assignment.'},supports:[{edge:'bottom',fixed:[true,true],source:'Synthetic fixed bottom edge; adjacent slabs and foundations not modelled.'}],tractions:[{edge:'top',tractionPa:[10000,-20000],source:'Synthetic in-plane shear/compression; not a code load combination.'}],source:'Explicit synthetic single-wall membrane verification, no openings, no whole-building design claim.'};
export function listPlaneStressTools(){return [
 {id:CST,name:'二维三角形面内膜分析',discipline:'structure',description:'对明确的三角形、材料、零位移支座及节点力实际求解面内位移、反力、应力和能量平衡。',inputExample:{model:createPlaneStressExample(2)},inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{model:'plane-stress-cst-model',...modelUnits},outputUnits,limitations:clone(PLANE_STRESS_CST_LIMITATIONS),sources:clone(PLANE_STRESS_CST_SOURCES)},
 {id:WALL,name:'原生无洞直墙 BIM 面内分析',discipline:'structure',description:'从当前无洞直墙生成中面网格、世界坐标映射和厚度，积分明示边牵引后进行面内膜计算。',inputExample:clone(wallExample),inputUnits:{length:'m',force:'N',stress:'Pa'},inputPathUnits:{project:'project','material.E':'Pa','material.nu':'1','tractions.*.tractionPa.*':'Pa','mesh.along':'1','mesh.height':'1'},outputUnits,limitations:[...PLANE_STRESS_CST_LIMITATIONS,'仅一面无洞原生直墙；未模拟邻接结构、材料非线性或完整剪力墙设计。'],sources:clone(PLANE_STRESS_CST_SOURCES)}
];}
