/** Explicit current-BIM frame/footing geometry -> existing discrete RC section witnesses. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {buildStructuralModelFromBim} from '../structural-design.js';
import {replayRcFootingBiaxial} from '../structural-detailing/rc-footing-biaxial-replay.js';
import {checkJSON,plain,hashJSON,unique} from '../production-data.js';
export const FOOTING_RC_TOOL='structure.rc.footing-biaxial.bim';
const example={project:null,replay:null},TOL=1e-8;
const limits=['仅一个明确静态工况，所有声明杆件轴线和轴对齐矩形基础顶面参考位置与当前 BIM 核对；板墙实体对应尚未验证。','仅已选竖直矩形柱的截面几何尺寸与方向、两端及中点同时轴力双轴弯矩平衡见证；剪扭保留但未验算。','有效刚度、钢筋布置、材料本构、荷载和土体参数均由显式来源输入，未验证真实材料/地勘；基础顶面不是实际土体接触面。','不是完整结构体系、连续长度、承载力、配筋施工设计或规范批准。'];
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const fail=m=>{throw new RangeError(m);};
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export function listFootingRcProductionTools(){return [{id:FOOTING_RC_TOOL,name:'当前 BIM 地基耦合柱截面平衡见证',discipline:'structure',description:'重放明确静态地基耦合计算，核对当前框架轴线、基础几何和选定柱截面，保留同时六分量作用与三处截面见证。',inputExample:example,inputUnits:{length:'m'},limitations:limits,sources:[]}];}
export function footingRcObjectIds(raw){const q=raw.replay?.recoveryInput?.feedbackInput;return [...(Array.isArray(q?.model?.frame?.members)?q.model.frame.members.map(m=>m?.objectId):[]),...(Array.isArray(q?.footings)?q.footings.map(f=>f?.objectId):[])];}
export async function runFootingRcProductionTool(toolId,raw){
 if(toolId!==FOOTING_RC_TOOL)fail('未知地基截面工具');checkJSON(raw);plain(raw,Object.keys(example),'地基截面输入');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project),p=raw.replay,q=p?.recoveryInput?.feedbackInput,frame=q?.model?.frame;
 if(project.schemaVersion!==2||p?.expectedSourceModelSHA256!==projectSHA256||p?.expectedSourceRevision!==project.revision||q?.expectedSourceModelSHA256!==projectSHA256||q?.expectedSourceRevision!==project.revision||frame?.sourceModelHash!==projectSHA256||frame?.sourceRevision!==project.revision)fail('当前完整BIM摘要或修订不符');
 const objectIds=unique(footingRcObjectIds(raw),'完整杆件及基础对象');
 const mapped=await buildStructuralModelFromBim({project,modelId:frame.id,name:frame.name,basis:frame.basis,toleranceM:TOL,nodes:frame.nodes,memberAssignments:frame.members,materials:frame.materials,sections:frame.sections,loadCases:frame.loadCases,combinations:frame.combinations,assumptions:frame.assumptions});
 if(!mapped.results.model)fail('框架轴线或节点映射未通过');
 const objects=new Map(listBimObjects(project).map(o=>[o.id,o])),selected=objects.get(p.objectId),member=frame.members.find(m=>m.id===p.memberId);
 if(!selected||selected.category!=='column'||selected.source!=='bim'||selected.phase==='demolished'||selected.geometry?.kind!=='box'||member?.objectId!==selected.id)fail('仅支持选定当前竖直矩形柱');
 const buildingId=selected.buildingId,feet=q.footings.map(f=>{const o=objects.get(f.objectId),g=o?.geometry,level=project.levels.find(l=>l.id===o?.levelId),b=project.buildings.find(b=>b.id===level?.buildingId);if(!o||o.category!=='foundation'||o.phase==='demolished'||o.source!=='bim'||g?.kind!=='box'||!b||b.id!==buildingId||g.rotation%360!==0)fail('仅支持同楼栋轴对齐矩形基础');const center=[b.x+g.x+g.width/2,b.y+g.y+g.depth/2,level.elevation+g.z+g.height];if(dist(center,f.centerM)>TOL||Math.abs(g.width-f.lengthM)>TOL||Math.abs(g.depth-f.widthM)>TOL)fail('基础顶面参考坐标或平面尺寸不符');return {objectId:o.id,nodeId:f.nodeId,centerM:center,lengthM:g.width,widthM:g.depth,source:f.source};});
 if(frame.members.some(m=>objects.get(m.objectId)?.buildingId!==buildingId))fail('声明框架须同一楼栋');
 const analysis=await replayRcFootingBiaxial(p),g=selected.geometry,r=g.rotation*Math.PI/180,widthAxis=[Math.cos(r),Math.sin(r),0],depthAxis=[-Math.sin(r),Math.cos(r),0];
 const dimensions=axis=>{const v=analysis.localAxes[axis[1]==='y'?1:2].map(x=>axis[0]==='-'?-x:x);if(Math.abs(Math.abs(dot(v,widthAxis))-1)<=TOL&&Math.abs(dot(v,depthAxis))<=TOL&&Math.abs(v[2])<=TOL)return g.width;if(Math.abs(Math.abs(dot(v,depthAxis))-1)<=TOL&&Math.abs(dot(v,widthAxis))<=TOL&&Math.abs(v[2])<=TOL)return g.depth;fail('截面轴与矩形柱物理方向不符');};
 if(Math.abs(p.section.widthMm/1000-dimensions(p.sectionAxes.x))>TOL||Math.abs(p.section.depthMm/1000-dimensions(p.sectionAxes.y))>TOL)fail('截面尺寸与当前柱不符');
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,buildingId,objectIds,selectedObjectId:selected.id,objectHashes:await Promise.all(objectIds.map(async objectId=>{const o=objects.get(objectId),level=project.levels.find(l=>l.id===o.levelId);return {objectId,sha256:await hashJSON({object:project.bim.elements.find(e=>e.id===objectId)??null,level,building:project.buildings.find(b=>b.id===level.buildingId),category:o.category,source:o.source,geometry:o.geometry,typeId:o.typeId,materialId:o.materialId})};})),frameAxisToleranceM:TOL,plateWallPhysicalMappingVerified:false,engineeringConditionsVerified:false};
 const stationRows=analysis.actions.map(a=>({station:a.station,xM:a.xM,...a.frameActionsSI,...a.demand,residual:a.sectionalCheck.maxScaledResidual,status:a.sectionalCheck.status}));
 const tables=[{id:'footing-rc-stations',title:'同时六分量截面作用（非设计包络）',columns:[col('station','位置'),col('xM','轴距','m'),...['N','Vy','Vz','T','My','Mz'].map(k=>col(k,k,['N','Vy','Vz'].includes(k)?'N':'N·m'))],rows:stationRows},{id:'footing-rc-witnesses',title:'三处轴力与双轴弯矩平衡见证',columns:[col('station','位置'),col('axialKN','轴压','kN'),col('momentXKNm','Mx','kN·m'),col('momentYKNm','My','kN·m'),col('residual','残差'),col('status','状态')],rows:stationRows},{id:'footing-rc-frame-map',title:'当前BIM框架轴线映射',drawingPolicy:'report-only',drawingReason:'保留全部实际杆件轴线核对，不声称板墙实体或配筋已完成。',columns:[col('memberId','杆件'),col('objectId','对象'),col('lengthM','长度','m'),col('axisDeviationM','轴线偏差','m')],rows:mapped.results.mapping},{id:'footing-rc-foundations',title:'基础顶面参考几何及来源',columns:[col('objectId','对象'),col('nodeId','节点'),col('centerM','中心','m'),col('lengthM','长度','m'),col('widthM','宽度','m'),col('source','来源')],rows:feet}];
 const nodes=new Map(frame.nodes.map(n=>[n.id,n.position])),a=nodes.get(member.from),b=nodes.get(member.to),diagrams=[[0,2,'xz'],[1,2,'yz']].map(([i,j,k])=>({id:'footing-rc-'+k,title:'已核对柱轴线 '+k,kind:'geometry',units:'m',lines:[{a:[a[i],a[j]],b:[b[i],b[j]]}],notes:['仅分析轴线定位，不是结构配筋施工图。']}));
 const passed=analysis.status==='discrete-equilibrium-witnesses';return {toolId,discipline:'structure',version:'1.0.0',status:passed?'calculated':'requires-correction',results:{analysis,association,frameMapping:mapped.results.mapping,coverage:mapped.results.coverage,footings:feet},tables,diagrams,issues:passed?[]:[{id:'footing-rc-unproven',severity:'error',message:'一处或多处截面平衡见证未能建立，阻断后续任务。'}],limitations:limits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
