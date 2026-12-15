/** Source-bound, bounded single-fan supply network; geometric evidence is not port certification. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {checkJSON,plain,id,text,choice,rows,unique,finite,hashJSON} from '../production-data.js';
import {solveFanSupplyTree} from '../hvac/fan-supply-tree.js';
export const FAN_TREE_TOOL='hvac.fan-supply-tree.bim';
const TOL=.002;
const limits=['单定速风机、同密度、共同总压基准、无偏置径向二次阻力送风系统；阻力系数与适用流量范围由来源提供，不从尺寸猜测。','仅选定完整 BIM 系统内直线空心风管和盒状设备；明确端口与中心线几何位置筛查不证明实际接口、法兰、接头、气密或安装。','不含环网、漏风、静压换算、调速、自动设备选型、电机能耗、热舒适或规范审批；图纸仅为模型定位。'];
const example={project:null,expectedProjectSHA256:null,systemId:null,geometrySource:null,topologySource:null,fan:{objectId:null,portM:null,portSource:null,basis:null,densityKgM3:null,densitySource:null,curveSource:null,curve:[]},ducts:[{id:null,parentId:null,direction:null,lossK:null,minFlowM3S:null,maxFlowM3S:null,source:null,lossEvidence:null}],terminals:[{id:null,ductId:null,portM:null,portSource:null,lossK:null,minFlowM3S:null,maxFlowM3S:null,requiredFlowM3S:null,source:null,limitSource:null}]};
export function listFanTreeProductionTools(){return [{id:FAN_TREE_TOOL,name:'当前 BIM 送风系统风机与管网联算',discipline:'hvac',description:'显式绑定当前系统、风机、风管与末端，校验有向中心线与声明端口后联合求解；计算书、管段表与中心线图同源。',inputExample:example,inputUnits:{length:'m',flow:'m³/s',pressure:'Pa'},inputPathUnits:{'fan.densityKgM3':'kg/m³','fan.curve.*.flowM3S':'m³/s','fan.curve.*.totalPressurePa':'Pa','fan.curve.*.totalEfficiency':'1','ducts.*.lossK':'Pa/(m³/s)²','ducts.*.minFlowM3S':'m³/s','ducts.*.maxFlowM3S':'m³/s','terminals.*.lossK':'Pa/(m³/s)²','terminals.*.minFlowM3S':'m³/s','terminals.*.maxFlowM3S':'m³/s','terminals.*.requiredFlowM3S':'m³/s'},outputUnits:{'results.analysis.fan.operatingPoint.flowM3S':'m³/s','results.analysis.fan.operatingPoint.fanTotalPressurePa':'Pa','results.analysis.fan.operatingPoint.shaftPowerW':'W','results.analysis.network.terminals.*.flowM3S':'m³/s','results.analysis.network.ducts.*.flowM3S':'m³/s'},limitations:limits,sources:[]}];}
function exact(v,keys,label){plain(v,keys,label);if(keys.some(k=>!Object.hasOwn(v,k)))throw new TypeError(label+' 缺字段');return v;}
function point(v,label){if(!Array.isArray(v)||v.length!==3)throw new TypeError(label+' 需三维米制坐标');return v.map(x=>finite(x,label,-100000,100000));}
const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
function projectObject(project,systemId,objectId,category,kind){
 const object=project.bim.elements.find(e=>e.id===objectId);
 if(!object||object.category!==category||object.geometry.kind!==kind||object.phase==='demolished'||object.systemId!==systemId)throw new RangeError('所选系统对象类型、几何或状态不符: '+objectId);
 const level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
 return {object,level,building,origin:[building.x,building.y,level.elevation]};
}
const world=(p,origin)=>p.map((x,i)=>x+origin[i]);
// Draft a hash for review; this does not confirm the coefficient or its source.
async function ductLossDigest(project,systemId,d,fanDensity){
 const ref=projectObject(project,systemId,id(d.id),'duct','segment'),o=ref.object;
 return hashJSON({format:'fan-duct-loss-basis-v1',projectId:project.id,systemId,objectId:o.id,levelId:o.levelId,origin:ref.origin,geometry:o.geometry,
  type:project.bim.types.find(x=>x.id===o.typeId)??null,material:project.bim.materials.find(x=>x.id===o.materialId)??null,
  parentId:d.parentId,direction:d.direction,lossK:d.lossK,minFlowM3S:d.minFlowM3S,maxFlowM3S:d.maxFlowM3S,lossSource:d.source,density:fanDensity});
}
export async function draftFanDuctLossEvidence(raw){
 checkJSON(raw);const project=normalizeBuildingProject(raw.project),systemId=id(raw.systemId,'系统ID');
 return Promise.all(rows(raw.ducts,'风管',300).map(async d=>({id:d.id,basisSHA256:await ductLossDigest(project,systemId,d,raw.fan.densityKgM3)})));
}
function equipmentPort(project,systemId,objectId,portM,portSource){
 const ref=projectObject(project,systemId,objectId,'equipment','box'),g=ref.object.geometry,p=point(portM,'声明端口'),a=g.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a),x=p[0]-ref.origin[0]-g.x,y=p[1]-ref.origin[1]-g.y,z=p[2]-ref.origin[2]-g.z;
 const local=[c*x+s*y,-s*x+c*y,z],sizes=[g.width,g.depth,g.height];
 if(local.some((v,i)=>v< -TOL||v>sizes[i]+TOL)||Math.min(...local.flatMap((v,i)=>[Math.abs(v),Math.abs(v-sizes[i])]))>TOL)throw new RangeError('声明端口未落在设备盒体表面容差内: '+objectId);
 return {objectId,portM:p,portSource:text(portSource,'端口依据'),ref};
}
function join(a,b,label){const gap=dist(a,b);if(gap>TOL)throw new RangeError('有向端点不连续 '+label+'; gap='+gap+' m');return gap;}
function col(key,label,unit){return {key,label,...(unit?{unit}:{})};}
export async function runFanTreeProductionTool(toolId,raw){
 if(toolId!==FAN_TREE_TOOL)throw new RangeError('未知风系统工具');checkJSON(raw);exact(raw,Object.keys(example),'风系统输入');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project),systemId=id(raw.systemId,'系统ID');
 if(raw.expectedProjectSHA256!==projectSHA256)throw new RangeError('当前BIM内容SHA-256不匹配；须复核并重新绑定');
 const system=project.bim.systems.find(s=>s.id===systemId);if(system?.discipline!=='mechanical')throw new RangeError('必须指定机械系统');
 const geometrySource=text(raw.geometrySource,'几何来源'),topologySource=text(raw.topologySource,'拓扑和流向来源');
 const f=exact(raw.fan,Object.keys(example.fan),'风机'),rootId=id(f.objectId),fan=equipmentPort(project,systemId,rootId,f.portM,f.portSource);
 const ductRefs=rows(raw.ducts,'风管',300).map(d=>{
  exact(d,Object.keys(example.ducts[0]),'风管');const key=id(d.id),parentId=id(d.parentId),direction=choice(d.direction,['start-to-end','end-to-start'],'风向'),ref=projectObject(project,systemId,key,'duct','segment'),g=ref.object.geometry;
  if(!(g.wallThickness>0))throw new RangeError('须为明确空心风管 '+key);
  const [start,end]=[g.start,g.end].map(p=>world(p,ref.origin)),[up,down]=direction==='start-to-end'?[start,end]:[end,start],innerAreaM2=g.section==='circle'?Math.PI*(g.diameter-2*g.wallThickness)**2/4:(g.width-2*g.wallThickness)*(g.height-2*g.wallThickness);
  return {key,parentId,direction,up,down,lengthM:dist(up,down),innerAreaM2,ref,kernel:{id:key,parentId,lossK:d.lossK,minFlowM3S:d.minFlowM3S,maxFlowM3S:d.maxFlowM3S,source:d.source}};
 });
 const submittedLossEvidence=await Promise.all(ductRefs.map(async (ref,i)=>{
  const d=raw.ducts[i],ev=d.lossEvidence;
  exact(ev,['kind','basisSHA256','reviewRecord'],'风管阻力适用依据 '+ref.key);
  const kind=choice(ev.kind,['geometry-dependent','measured','external-prescription'],'风管阻力来源类型');
  const reviewRecord=text(ev.reviewRecord,'本版阻力与风量范围复核记录',2000);
  const expected=await ductLossDigest(project,systemId,d,f.densityKgM3);
  if(ev.basisSHA256!==expected)throw new RangeError('风管阻力依据已过期: '+ref.key+'；重新核对确切几何、系数来源和适用风量范围');
  return {objectId:ref.key,kind,reviewRecord,basisSHA256:expected,lossK:d.lossK,source:d.source,sourceIndependentlyVerified:false};
 }));
 const terminalRefs=rows(raw.terminals,'末端',300).map(t=>{
  exact(t,Object.keys(example.terminals[0]),'末端');const key=id(t.id),ductId=id(t.ductId),port=equipmentPort(project,systemId,key,t.portM,t.portSource);
  return {...port,ductId,kernel:{id:key,ductId,lossK:t.lossK,minFlowM3S:t.minFlowM3S,maxFlowM3S:t.maxFlowM3S,requiredFlowM3S:t.requiredFlowM3S,source:t.source,limitSource:t.limitSource}};
 });
 const objectIds=unique([rootId,...ductRefs.map(d=>d.key),...terminalRefs.map(t=>t.objectId)],'风系统对象');
 const members=project.bim.elements.filter(e=>e.systemId===systemId&&e.phase!=='demolished');
 if(members.length!==objectIds.length||members.some(e=>!objectIds.includes(e.id))||project.bim.assignments.some(a=>a.systemId===systemId&&a.phase!=='demolished'))throw new RangeError('选定系统含未建模、未选或不支持的对象；不签发完整系统结果');
 const byId=new Map(ductRefs.map(d=>[d.key,d]));const connections=[];
 for(const d of ductRefs){const upstream=d.parentId===rootId?fan.portM:byId.get(d.parentId)?.down;if(!upstream)throw new RangeError('未知上游对象 '+d.parentId);connections.push({from:d.parentId,to:d.key,gapM:join(upstream,d.up,d.key)});}
 for(const t of terminalRefs){const d=byId.get(t.ductId);if(!d)throw new RangeError('末端没有明确风管 '+t.objectId);connections.push({from:t.ductId,to:t.objectId,gapM:join(d.down,t.portM,t.objectId)});}
 const analysis=solveFanSupplyTree({basis:f.basis,densityKgM3:f.densityKgM3,densitySource:f.densitySource,curveSource:f.curveSource,curve:f.curve,rootId,ducts:ductRefs.map(d=>d.kernel),terminals:terminalRefs.map(t=>t.kernel)});
 const refs=[fan.ref,...ductRefs.map(d=>d.ref),...terminalRefs.map(t=>t.ref)];
 const objectHashes=await Promise.all(refs.map(async r=>({objectId:r.object.id,sha256:await hashJSON({object:r.object,level:r.level,building:r.building,system})})));
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,systemId,objectIds,objectHashes,ductLossEvidence:submittedLossEvidence,geometrySource,topologySource,connectionToleranceM:TOL,connections,fan:{objectId:rootId,portM:fan.portM,portSource:fan.portSource},terminals:terminalRefs.map(t=>({objectId:t.objectId,ductId:t.ductId,portM:t.portM,portSource:t.portSource})),geometrySourceVerified:false,engineeringConditionsVerified:false};
 const byFlow=new Map((analysis.network?.ducts??[]).map(d=>[d.id,d]));
 const segments=ductRefs.map(d=>{const r=byFlow.get(d.key);return {objectId:d.key,parentId:d.parentId,direction:d.direction,levelId:d.ref.level.id,upM:d.up,downM:d.down,lengthM:d.lengthM,innerAreaM2:d.innerAreaM2,flowM3S:r?.flowM3S??null,velocityMS:r?r.flowM3S/d.innerAreaM2:null,lossPa:r?.totalPressureLossPa??null};});
 const p=analysis.fan.operatingPoint,summary=[['状态',analysis.status,''],['总风量',p?.flowM3S??null,'m³/s'],['总压',p?.fanTotalPressurePa??null,'Pa'],['空气功率',p?.airPowerW??null,'W'],['轴功率',p?.shaftPowerW??null,'W'],['接口最大归一残差',analysis.interfaceResiduals?.maxNormalized??null,'1']];
 const tables=[{id:'fan-tree-summary',title:'风机与管网联算',columns:[col('metric','字段'),col('value','结果'),col('unit','单位')],rows:summary.map(([metric,value,unit])=>({metric,value,unit}))},{id:'fan-tree-ducts',title:'实际风管几何及计算结果',columns:[col('objectId','对象'),col('parentId','上游对象'),col('levelId','楼层'),col('lengthM','实际长度','m'),col('innerAreaM2','净截面','m²'),col('flowM3S','风量','m³/s'),col('velocityMS','平均流速','m/s'),col('lossPa','总压损失','Pa'),...['up','down'].flatMap(k=>['X','Y','Z'].map(a=>col(k+a,k+' '+a,'m')))],rows:segments.map(({upM,downM,...d})=>({...d,upX:upM[0],upY:upM[1],upZ:upM[2],downX:downM[0],downY:downM[1],downZ:downM[2]}))},{id:'fan-tree-terminals',title:'末端服务与来源',columns:[col('id','末端'),col('ductId','风管'),col('requiredFlowM3S','需求','m³/s'),col('flowM3S','实际','m³/s'),col('servicePassed','需求通过'),col('withinCoefficientRange','系数范围'),col('limitSource','需求依据')],rows:terminalRefs.map(t=>{const r=analysis.network?.terminals.find(x=>x.id===t.objectId);return {id:t.objectId,ductId:t.ductId,requiredFlowM3S:t.kernel.requiredFlowM3S,flowM3S:r?.flowM3S??null,servicePassed:r?.servicePassed??null,withinCoefficientRange:r?.withinCoefficientRange??null,limitSource:t.kernel.limitSource};})}];
 tables.push({id:'fan-tree-duct-loss-evidence',title:'风管阻力适用依据与版本核对',columns:[col('objectId','实际风管'),col('kind','来源类型'),col('lossK','阻力系数','Pa/(m³/s)²'),col('basisSHA256','适用输入摘要'),col('reviewRecord','提交的适用性复核记录')],rows:submittedLossEvidence,drawingPolicy:'report-only',drawingReason:'完整摘要随计算书/CSV保留；不等同专业审签。'});
 const diagrams=[[0,1,'plan','XY平面'],[0,2,'xz','XZ立面'],[1,2,'yz','YZ立面']].flatMap(([i,j,key,label])=>{const lines=segments.map(d=>({a:[d.upM[i],d.upM[j]],b:[d.downM[i],d.downM[j]]})).filter(l=>dist(l.a,l.b)>1e-9);return lines.length?[{id:'fan-tree-'+key,title:'风管中心线'+label,kind:'geometry',units:'m',lines,notes:['仅当前模型实际中心线投影，非安装施工图；垂直于投影面的管段见三维坐标表。']}]:[];});
 return {toolId,discipline:'hvac',version:'1.0.0',status:analysis.serviceComplete?'calculated':'requires-correction',results:{analysis,association,segments},tables,diagrams,issues:analysis.serviceComplete?[]:[{id:'fan-tree-correction',severity:'error',message:'给定风机/末端服务或适用范围未通过；保留诊断但阻断下游。'}],limitations:limits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
