/** Current-BIM bound single static coupled solve, through the existing production contract. */
import {runBimBoundMultiSurfaceWalls} from '../structural/bim-bound-multi-surface-walls.js';
import {checkJSON,plain,rows,id,unique,hashJSON} from '../production-data.js';
export const MULTI_SURFACE_BIM_TOOL='structure.multi-surface.bim';
const inputExample={project:null,staticRequest:null,plateSources:[],footingSources:[],wallSources:[]};
const limits=['显式当前BIM：直线梁柱、水平板、正向轴线均质墙及矩形基础顶面；仅有明确来源的分析条件。','沿用已有多面耦合模型的80框架节点、650组装自由度限制；单一静力工况、完整接触线性Winkler。不是外部全局稀疏执行入口。','不推断构件连接、荷载、有效刚度、材料、地勘；未覆盖对象保持可见。模型绑定与数值平衡不等于整体结构设计、规范校核、配筋或施工批准。'];
export function multiSurfaceBimRefs(raw){
 const m=raw?.staticRequest?.model;
 if(!m)return [];
 return [m.frame?.members,m.plates,m.walls,m.footings].flatMap(a=>Array.isArray(a)?a.map(v=>v?.objectId):[]);
}
export function listMultiSurfaceBimTools(){return [{id:MULTI_SURFACE_BIM_TOOL,name:'当前 BIM 梁柱板墙基础耦合静力',discipline:'structure',description:'复用已有几何绑定和联合求解，输出同版对象绑定、节点、杆端作用、板墙结果和基础反力、分析几何。',inputExample,inputUnits:{length:'m',force:'N',moment:'N·m'},limitations:limits,sources:[]}];}
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const table=(id,title,columns,rows,summary=false)=>({id,title,columns,rows,...(summary?{}:{drawingPolicy:'report-only',drawingReason:'完整逐行数值在同任务CSV和计算书内；CAD只绘制实际分析几何及摘要，不是施工图。'})});
const vectorColumns=(keys,unit)=>keys.map((k,i)=>col(k,k,typeof unit==='string'?unit:unit[i]));
const vectorRecord=(keys,v)=>Object.fromEntries(keys.map((k,i)=>[k,v[i]]));
export async function runMultiSurfaceBimTool(toolId,raw){
 if(toolId!==MULTI_SURFACE_BIM_TOOL)throw new RangeError('unknown multi-surface tool');
 checkJSON(raw);plain(raw,Object.keys(inputExample),'耦合静力输入');
 const refs=unique(rows(multiSurfaceBimRefs(raw),'耦合对象',570).map(x=>id(x,'耦合对象ID')),'耦合对象ID');
 if(!refs.length)throw new RangeError('耦合分析须明确当前BIM对象');
 const receipt=await runBimBoundMultiSurfaceWalls(raw),r=receipt.result;
 const bindings=[...receipt.memberBindings.map(b=>({kind:'frame',analysisId:b.memberId,...b})),...receipt.plateBindings.map(b=>({kind:'plate',analysisId:b.plateId,...b})),...receipt.wallBindings.map(b=>({kind:'wall',analysisId:b.wallId,...b})),...receipt.footingBindings.map(b=>({kind:'footing',analysisId:b.footingId,...b}))];
 if(bindings.length!==refs.length||new Set(bindings.map(b=>b.objectId)).size!==refs.length||refs.some(x=>!bindings.some(b=>b.objectId===x)))throw new RangeError('耦合分析对象绑定覆盖不一致');
 const common={caseId:r.caseId,projectSHA256:receipt.projectSHA256,sourceRevision:receipt.sourceRevision,modelSHA256:receipt.modelSHA256};
 const baseCols=[col('caseId','工况'),col('projectSHA256','BIM SHA-256'),col('sourceRevision','模型修订'),col('modelSHA256','分析 SHA-256')];
 const u=['ux','uy','uz','rx','ry','rz'],forces=['Fx','Fy','Fz','Mx','My','Mz'],ends=['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'],fUnits=['N','N','N','N·m','N·m','N·m'];
 const tables=[table('multi-surface-summary','耦合静力范围（非施工批准）',[col('metric','项目'),col('value','数值')],Object.entries({...r.scope,...r.execution,engineeringApproved:false}).map(([metric,value])=>({metric,value})),true),
 table('multi-surface-bindings','当前对象及分析绑定',[...baseCols,col('kind','分析类型'),col('analysisId','分析ID'),col('objectId','BIM对象'),col('objectSHA256','对象SHA-256')],bindings.map(b=>({...common,kind:b.kind,analysisId:b.analysisId,objectId:b.objectId,objectSHA256:b.objectSHA256}))),
 table('multi-surface-omissions','当前模型未覆盖或未验证对象',[...baseCols,col('objectId','对象'),col('category','类别'),col('source','来源')],receipt.coverage.unrepresentedOrUnverifiedObjects.map(o=>({...common,...o}))),
 table('multi-surface-nodes','框架节点位移与反力',[...baseCols,col('nodeId','节点'),...vectorColumns(['x','y','z'],'m'),...vectorColumns(u,['m','m','m','rad','rad','rad']),...vectorColumns(forces,fUnits)],r.frameNodes.map(n=>({...common,nodeId:n.id,...vectorRecord(['x','y','z'],n.position),...vectorRecord(u,n.displacement),...vectorRecord(forces,n.reaction)}))),
 table('multi-surface-member-ends','同工况杆件12分量局部杆端作用',[...baseCols,col('memberId','杆件'),col('objectId','BIM对象'),col('from','起点'),col('to','终点'),...vectorColumns(ends,[...fUnits,...fUnits])],r.frameMembers.map(m=>({...common,memberId:m.id,objectId:m.objectId,from:m.from,to:m.to,...vectorRecord(ends,m.localEndForces)}))),
 table('multi-surface-elements','板墙单元实际结果（不同物理量分列）',[...baseCols,col('surfaceId','面'),col('objectId','BIM对象'),col('type','类型'),col('elementId','单元'),col('nodeIds','节点'),col('stress','膜应力','Pa'),col('bending','弯矩/宽度','N·m/m'),col('shear','剪力/宽度','N/m'),col('deflection','中心挠度','m')],r.surfaces.flatMap(s=>s.elements.map(e=>({...common,surfaceId:s.id,objectId:s.objectId,type:s.type,elementId:e.id,nodeIds:e.nodeIds,stress:e.stress??null,bending:e.bendingMomentPerWidthNmPerM??null,shear:e.transverseShearPerWidthNPerM??null,deflection:e.centerDeflectionM??null})))),
 table('multi-surface-footings','基础顶面反力及接触压力',[...baseCols,col('footingId','基础'),col('objectId','BIM对象'),col('centerReaction','Fz,Mx,My (N,N·m,N·m)'),col('pressurePa','四角压力','Pa')],r.footings.map(f=>({...common,footingId:f.id,objectId:f.objectId,centerReaction:f.centerReaction,pressurePa:f.pressurePa})))];
 const nodeMap=new Map(r.frameNodes.map(n=>[n.id,n.position])),segments=r.frameMembers.map(m=>[nodeMap.get(m.from),nodeMap.get(m.to)]);
 for(const s of r.surfaces){const map=new Map(s.nodes.map(n=>[n.id,n.position]));for(const e of s.elements)for(let i=0;i<e.nodeIds.length;i++)segments.push([map.get(e.nodeIds[i]),map.get(e.nodeIds[(i+1)%e.nodeIds.length])]);}
 const diagrams=[['xy',0,1],['xz',0,2],['yz',1,2]].map(([view,i,j])=>{const seen=new Set(),lines=[];for(const [a,b] of segments){const x=[a[i],a[j]],y=[b[i],b[j]];if(Math.hypot(x[0]-y[0],x[1]-y[1])<=1e-9)continue;const key=[JSON.stringify(x),JSON.stringify(y)].sort().join('|');if(!seen.has(key)){seen.add(key);lines.push({a:x,b:y});}}return {id:'multi-surface-'+view,kind:'geometry',units:'m',title:'当前BIM耦合分析 '+view.toUpperCase()+' 投影（待审）',lines,notes:['实际杆件与面单元边界；重合投影去重，未绘制基础详图、变形及施工节点。','模型 SHA-256 '+receipt.modelSHA256]};});
 return {toolId,version:'1.0.0',discipline:'structure',status:'calculated',results:{...receipt,analysisResultSHA256:await hashJSON(r),objectIds:refs},tables,diagrams,issues:[{id:'multi-surface-stage',severity:'warning',message:'仅声明范围单工况静力阶段；未覆盖对象、连接、材料及规范验收不能由此关闭。'}],limitations:[...limits,...receipt.limitations],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
