/** Structural analysis exchange and bounded section design. All design assumptions are explicit. */
import {normalizeBuildingProject} from './building-project.js';
import {listBimObjects,createBimProject} from './bim-model.js';
import {normalizeFrame3D,normalizeCoupledStaticFrame} from './structural-frame3d.js';

const VERSION='1.0.0';
const FRAME_UNITS=Object.freeze({length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'});
const RESULT_UNITS=Object.freeze({...FRAME_UNITS,moment:'N·m'});
const RC_UNITS=Object.freeze({length:'mm',stress:'MPa',moment:'kN·m',area:'mm²'});
const EXTERNAL_SCOPES=Object.freeze(['static-frame','modal','response-spectrum','shell','second-order','member-design','foundation']);
const COMMON_LIMITATIONS=Object.freeze([
  '输入、版本和文件摘要核对不证明来源真实性，也不代表工程签审。',
  '本模块不自动选择中国规范的材料设计值、荷载组合、抗震等级或构造限值；完整工程设计仍须覆盖全部适用要求。',
]);
const SOURCES=Object.freeze([
  {title:'住房城乡建设部公告 2024 年第 62 号',url:'https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2024/art_17339_778180.html',use:'标准版本元数据：GB/T 50010-2010，2024 年修订；公告未作为公式或参数全文实现。'},
  {title:'FHWA, PSC Girder Example — Design Step 4.8',url:'https://www.fhwa.dot.gov/Bridge/lrfd/pscus04.cfm',use:'单筋矩形截面合力平衡和受弯力臂的力学推导；不移用该算例的美国规范系数。'},
  {title:'OpenSees Elastic Beam Column Element',url:'https://opensees.github.io/OpenSeesDocumentation/user/manual/model/elements/elasticBeamColumn.html',use:'三维线弹性杆系的 A/E/G/J/Iy/Iz 参数及适用范围；没有声称执行了该外部软件。'},
]);
const clone=v=>structuredClone(v);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function fail(path,message,code='invalid_input'){throw Object.assign(new RangeError(path+'：'+message),{path,code});}
function object(v,path,keys){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail(path,'须为普通 JSON 对象');for(const k of Object.keys(v))if(!keys.includes(k))fail(path+'.'+k,'未知字段');return v;}
function text(v,path,max=4000){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))fail(path,'须为非空且有界的文本');return v.trim();}
function id(v,path){const s=text(v,path,160);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||['__proto__','constructor','prototype'].includes(s))fail(path,'稳定 ID 无效');return s;}
function number(v,path,min=-1e15,max=1e15){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(path,'须为范围内有限数字');return Object.is(v,-0)?0:v;}
function integer(v,path,min,max){number(v,path,min,max);if(!Number.isSafeInteger(v))fail(path,'须为整数');return v;}
function choice(v,path,values){if(!values.includes(v))fail(path,'须为 '+values.join(' / '));return v;}
function array(v,path,max,min=0){if(!Array.isArray(v)||v.length<min||v.length>max)fail(path,`数组长度须为 ${min}–${max}`);for(let i=0;i<v.length;i++)if(!own(v,i))fail(path+'.'+i,'不支持稀疏数组');return v;}
function unique(rows,path,key='id'){const seen=new Set();for(const r of rows){if(seen.has(r[key]))fail(path,'重复 '+key+' '+r[key]);seen.add(r[key]);}return rows;}
function vector(v,path,n=3){return array(v,path,n,n).map((x,i)=>number(x,path+'.'+i));}
function hashText(v,path){if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))fail(path,'须为小写 SHA-256');return v;}
function units(v,expected,path){object(v,path,Object.keys(expected));for(const [k,want] of Object.entries(expected))if(v[k]!==want)fail(path+'.'+k,'须明确为 '+want);return {...expected};}
function date(v,path){const s=text(v,path,40);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,19)!==s.slice(0,19))fail(path,'须为真实 UTC ISO 时刻');return new Date(s).toISOString();}
function preflight(value){
  const active=new Set();let visits=0;
  function walk(v,path,depth){
    if(++visits>1000000||depth>40)fail(path,'输入过大或过深');
    if(v===null||typeof v==='boolean')return;
    if(typeof v==='number'){number(v,path,-1e18,1e18);return;}
    if(typeof v==='string'){if(v.length>12*1024*1024)fail(path,'文本过大');return;}
    if(!v||typeof v!=='object'||active.has(v))fail(path,'输入须为无循环的 JSON');
    if(Array.isArray(v)?Object.getPrototypeOf(v)!==Array.prototype:![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail(path,'输入须为普通 JSON 对象或数组');
    active.add(v);const descriptors=Object.getOwnPropertyDescriptors(v);
    if(Array.isArray(v))array(v,path,1000000);
    for(const k of Reflect.ownKeys(descriptors)){
      if(typeof k!=='string'||['__proto__','constructor','prototype'].includes(k))fail(path,'不支持原型或符号字段');
      if(Array.isArray(v)&&k==='length')continue;
      if(Array.isArray(v)&&(!/^(?:0|[1-9]\d*)$/.test(k)||Number(k)>=v.length))fail(path,'数组含额外属性');
      if(!('value'in descriptors[k])||!descriptors[k].enumerable)fail(path+'.'+k,'不支持访问器或隐藏属性');
      walk(descriptors[k].value,path+'.'+k,depth+1);
    }
    active.delete(v);
  }
  walk(value,'input',0);if(new TextEncoder().encode(JSON.stringify(value)).length>24*1024*1024)fail('input','输入超过 24 MiB');
}
function canonical(v){if(v===null||typeof v!=='object')return JSON.stringify(v);if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';}
async function sha(v){const bytes=typeof v==='string'?new TextEncoder().encode(v):v;return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');}
const shaJSON=v=>sha(canonical(v));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const scale=(a,s)=>a.map(v=>v*s);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>Math.hypot(...a);
const unit=a=>scale(a,1/norm(a));
const distance=(a,b)=>norm(sub(a,b));
const toGlobal=(axes,a)=>[0,1,2].map(j=>axes.reduce((s,v,i)=>s+v[j]*a[i],0));
const issue=(id,severity,message,objectIds=[])=>({id,severity,message,objectIds});
function table(id,title,columns,rows){return {id,title,columns:columns.map(c=>typeof c==='string'?{key:c,label:c}:c),rows};}
function report(toolId,status,inputs,results,tables=[],diagrams=[],issues=[],limitations=[]){return {format:'tensorarchitect-structural-design-result',schemaVersion:1,toolId,version:VERSION,discipline:'structure',status,inputs:clone(inputs),results,quantities:[],tables,diagrams,issues,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:[...limitations,...COMMON_LIMITATIONS],sources:clone(SOURCES)};}

/** An explicit source-candidate exclusion is not a solver input, even with complete analysis parameters.
 * Missing legacy markers keep the existing contract; true does not imply professional approval. */
export function isSolverExcludedSourceCandidate(object){
  return object.properties?.some(p=>p.set==='TA_SourceCandidate'&&p.name==='SolverEligible'&&p.value!==true)??false;
}

/** Only explicit axis primitives; no mesh fitting or box-axis guessing for beams. */
function axisFor(object,project){
  if(!['beam','column'].includes(object.category)||object.phase==='demolished')return null;
  const g=object.geometry,level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
  if(!g||!level||!building)return null;
  const origin=[building.x,building.y,level.elevation];
  if(g.kind==='segment')return {start:add(origin,g.start),end:add(origin,g.end),method:'explicit-segment-axis'};
  if(object.category==='column'&&g.kind==='box'){
    const r=g.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r),base=add(origin,[g.x+g.width/2*c-g.depth/2*s,g.y+g.width/2*s+g.depth/2*c,g.z]);
    return {start:base,end:add(base,[0,0,g.height]),method:'vertical-box-column-centroid'};
  }
  return null;
}

function verifyAxes(project,model,toleranceM){
  const objects=listBimObjects(project),lookup=new Map(objects.map(o=>[o.id,o])),nodes=new Map(model.nodes.map(n=>[n.id,n]));
  const mapping=model.members.map(member=>{
    if(!member.objectId)fail('model.members.'+member.id,'必须明确关联 BIM objectId');
    const object=lookup.get(member.objectId);if(!object)fail('model.members.'+member.id,'引用的 BIM 构件不存在');
    if(isSolverExcludedSourceCandidate(object))fail('model.members.'+member.id,'来源候选明确不允许进入分析模型 (SolverEligible)','source_candidate_excluded');
    if(object.geometry?.transverseBores)fail('model.members.'+member.id,'横向开孔梁的局部截面不适用等截面杆件设计流程');
    const axis=axisFor(object,project);if(!axis)fail('model.members.'+member.id,'仅支持显式 segment 梁/柱及竖直 box 柱的轴线');
    const a=nodes.get(member.from).position,b=nodes.get(member.to).position;
    const forward=Math.max(distance(a,axis.start),distance(b,axis.end)),reverse=Math.max(distance(a,axis.end),distance(b,axis.start)),deviationM=Math.min(forward,reverse);
    if(deviationM>toleranceM)fail('model.members.'+member.id,`分析节点与 BIM 世界轴线不符，最大偏差 ${deviationM} m`,'geometry_mismatch');
    return {memberId:member.id,objectId:member.objectId,category:object.category,levelId:object.levelId,from:member.from,to:member.to,method:axis.method,orientation:forward<=reverse?'forward':'reverse',axisDeviationM:deviationM,lengthM:distance(a,b),materialId:member.materialId,sectionId:member.sectionId};
  });
  unique(mapping,'model mapping','objectId');
  return {objects,mapping};
}

export async function buildStructuralModelFromBim(input){
  return buildBoundFrameModel(input,normalizeFrame3D);
}
// Used only for the same axis, topology and material checks before a coupled
// static solve. It does not change the external analysis exchange contract.
export async function buildCoupledStaticModelFromBim(input,method){
  return buildBoundFrameModel(input,model=>normalizeCoupledStaticFrame(model,method));
}
async function buildBoundFrameModel(input,normalize){
  preflight(input);object(input,'input',['project','modelId','name','basis','toleranceM','nodes','memberAssignments','materials','sections','loadCases','combinations','assumptions']);
  const project=normalizeBuildingProject(input.project),toleranceM=number(input.toleranceM,'toleranceM',0,.01),projectSHA256=await shaJSON(project);
  const members=array(input.memberAssignments,'memberAssignments',400,1).map((r,i)=>{object(r,'memberAssignments.'+i,['id','objectId','from','to','materialId','sectionId','localY']);return clone(r);});
  for(const [i,m] of array(input.materials,'materials',100,1).entries())if(m.density==null)fail('materials.'+i+'.density','建模须明确材料密度，不按材料名称推定');
  const model=normalize({format:'tensorarchitect-frame3d',schemaVersion:1,id:id(input.modelId,'modelId'),name:input.name??input.modelId,units:{...FRAME_UNITS},basis:input.basis,nodes:input.nodes,materials:input.materials,sections:input.sections,members,loadCases:input.loadCases,combinations:input.combinations??[],sourceRevision:project.revision,sourceModelHash:projectSHA256,assumptions:input.assumptions??[]});
  const {objects,mapping}=verifyAxes(project,model,toleranceM),usedNodes=new Set(model.members.flatMap(m=>[m.from,m.to]));
  for(const n of model.nodes)if(!usedNodes.has(n.id))fail('nodes.'+n.id,'节点未被任何杆件使用');
  const issues=[];
  for(let i=0;i<model.nodes.length;i++)for(let j=i+1;j<model.nodes.length;j++)if(distance(model.nodes[i].position,model.nodes[j].position)<=Math.max(toleranceM,1e-9))issues.push(issue('coincident-'+i+'-'+j,'error','不同 ID 的分析节点相邻或重合，尚未确定连接；程序没有合并它们。',[model.nodes[i].id,model.nodes[j].id]));
  const assigned=new Set(mapping.map(m=>m.objectId)),unassigned=objects.filter(o=>['beam','column'].includes(o.category)&&o.phase!=='demolished'&&!assigned.has(o.id)),unsupported=objects.filter(o=>o.phase!=='demolished'&&(['slab','roof','foundation'].includes(o.category)||o.category==='wall'&&(o.discipline==='structure'||o.properties.some(p=>p.set==='Pset_WallCommon'&&p.name==='LoadBearing'&&p.value===true||p.set==='TA_Engineering'&&p.name==='Discipline'&&p.value==='structure'))));
  if(unassigned.length)issues.push(issue('unassigned-frame-members','warning',`${unassigned.length} 个梁柱没有纳入本次分析模型。`,unassigned.map(o=>o.id)));
  if(unsupported.length)issues.push(issue('non-frame-objects','warning',`${unsupported.length} 个板、屋面、基础或结构墙未转换为杆单元，须由相应分析模块处理。`,unsupported.map(o=>o.id)));
  const connections=new Map(model.nodes.map(n=>[n.id,[]]));for(const m of model.members){connections.get(m.from).push(m.to);connections.get(m.to).push(m.from);}
  const components=[],seen=new Set();for(const n of model.nodes){if(seen.has(n.id))continue;const component=[],queue=[n.id];seen.add(n.id);while(queue.length){const current=queue.pop();component.push(current);for(const next of connections.get(current))if(!seen.has(next)){seen.add(next);queue.push(next);}}components.push(component);}
  if(components.length>1)issues.push(issue('disconnected-components','warning',`模型包含 ${components.length} 个独立连接分量；需分别核对支承和作用。`));
  const fatal=issues.some(i=>i.severity==='error');
  return report('structure.model.from-bim',fatal?'requires-correction':issues.length?'requires-review':'prepared',input,{model:fatal?null:model,project:{id:project.id,revision:project.revision,sha256:projectSHA256},mapping,components,coverage:{mappedMembers:mapping.length,unassignedObjectIds:unassigned.map(o=>o.id),unsupportedObjectIds:unsupported.map(o=>o.id)},verification:{axisEndpointsVerified:true,toleranceM,materialPhysicalPropertiesVerified:false,sectionPhysicalPropertiesVerified:false,loadsAndSupportsVerified:false,completeStructuralSystemVerified:false},analysisSHA256:await shaJSON(model)},[
    table('member-map','BIM 与杆件映射',[{key:'memberId',label:'杆件'},{key:'objectId',label:'BIM 对象'},{key:'from',label:'I 节点'},{key:'to',label:'J 节点'},{key:'lengthM',label:'长度',unit:'m'},{key:'axisDeviationM',label:'轴端偏差',unit:'m'},{key:'materialId',label:'材料'},{key:'sectionId',label:'截面'}],mapping),
  ],[{id:'frame-connectivity',title:'显式节点连接图（拓扑示意）',nodes:model.nodes.map(n=>({id:n.id,label:n.id+' ['+n.position.join(', ')+'] m'})),edges:model.members.map(m=>({from:m.from,to:m.to,label:m.id}))}],issues,['仅验证已支持实体的轴线端点，不将轴线对应等同于材料、有效截面、刚域、荷载或体系一致。','只接受明确节点和连接；墙、板及基础不会被静默替换为杆件。']);
}

function normalizedSolver(input,path='solver'){object(input,path,['name','version']);return {name:text(input.name,path+'.name',120),version:text(input.version,path+'.version',120)};}
function normalizedScopes(input){const scopes=array(input,'requestedScopes',EXTERNAL_SCOPES.length,1).map((s,i)=>choice(s,'requestedScopes.'+i,EXTERNAL_SCOPES));if(new Set(scopes).size!==scopes.length)fail('requestedScopes','范围重复');return scopes;}
async function taskContent(input){
  object(input,'input',['project','model','requestedScopes','solver','taskId','toleranceM','equilibriumRelativeTolerance']);
  const project=normalizeBuildingProject(input.project),projectSHA256=await shaJSON(project),raw=normalizeFrame3D(input.model);
  if(raw.sourceRevision!==null&&raw.sourceRevision!==project.revision||raw.sourceModelHash!==null&&raw.sourceModelHash!==projectSHA256)fail('model','模型来源版本或摘要已过期','stale_input');
  const model=normalizeFrame3D({...raw,sourceRevision:project.revision,sourceModelHash:projectSHA256}),toleranceM=number(input.toleranceM,'toleranceM',0,.01),{mapping}=verifyAxes(project,model,toleranceM);
  const requestedScopes=normalizedScopes(input.requestedScopes);
  const unsupportedInputScopes=requestedScopes.filter(s=>s!=='static-frame');
  return {format:'tensorarchitect-structural-task',schemaVersion:1,taskId:id(input.taskId,'taskId'),project:{id:project.id,revision:project.revision,sha256:projectSHA256},analysisSHA256:await shaJSON(model),model,mapping,requestedScopes,solver:normalizedSolver(input.solver),units:{...RESULT_UNITS},axisToleranceM:toleranceM,equilibriumRelativeTolerance:number(input.equilibriumRelativeTolerance,'equilibriumRelativeTolerance',1e-10,1e-3),unsupportedInputScopes,inputScope:'3d-prismatic-frame-explicit-static-loads',requirements:['响应必须引用本任务及模型的 SHA-256。','静力结果须逐工况/组合覆盖全部节点、全部杆件，采用本契约的全局反力和局部端力符号。','非杆系输入范围只作为外部待补任务记录；须由外部工具补充并单独签审模型。','所有声明完成的范围须附实际报告内容及 SHA-256，不接受仅有报告文件名或摘要。']};
}

export async function prepareExternalStructuralTask(input){
  preflight(input);const task=await taskContent(input);task.taskSHA256=await shaJSON(task);
  const issues=task.unsupportedInputScopes.map(s=>issue('external-input-'+s,'warning',`已登记 ${s} 外部任务，但当前导出的杆系输入不足以完成该范围，需补充相应专业模型。`));
  return report('structure.external.prepare','awaiting-external',input,{task,taskSHA256:task.taskSHA256,responseFormat:'tensorarchitect-structural-response',externalSolverExecuted:false,acceptedNativeFormats:['contract JSON'],nativeSolverAdapterAvailable:false},[
    table('external-scopes','外部分析任务',[{key:'scope',label:'分析范围'},{key:'inputState',label:'已提供输入'},{key:'state',label:'执行状态'}],task.requestedScopes.map(scope=>({scope,inputState:scope==='static-frame'?'显式杆系静力输入':'专业模型待补',state:'待外部执行'}))),
  ],[],issues,['本工具生成可校验的 JSON 交换契约；没有连接或执行 YJK、PKPM、ETABS、SAP2000 或其他商业求解器。','外部范围标签只用于编排，不补造板壳、质量、地震或地基模型。']);
}

function caseActions(model,caseId){
  const loadCase=model.loadCases.find(c=>c.id===caseId),combination=model.combinations.find(c=>c.id===caseId);
  if(!loadCase&&!combination)fail('response.cases','未知工况/组合 '+caseId);
  const factors=loadCase?[{caseId,factor:1}]:combination.factors,byNode=new Map(model.nodes.map(n=>[n.id,n])),byMaterial=new Map(model.materials.map(m=>[m.id,m])),bySection=new Map(model.sections.map(s=>[s.id,s])),origin=model.nodes[0].position;
  let force=[0,0,0],moment=[0,0,0],forceScale=0,momentScale=0;
  const at=(p,f,m)=>{force=add(force,f);const mm=add(cross(sub(p,origin),f),m);moment=add(moment,mm);forceScale+=norm(f);momentScale+=norm(mm);};
  for(const f of factors){const c=model.loadCases.find(c=>c.id===f.caseId);for(const l of c.nodalLoads)at(byNode.get(l.nodeId).position,scale(l.forces,f.factor),scale(l.moments,f.factor));
    for(const member of model.members){const a=byNode.get(member.from).position,b=byNode.get(member.to).position,x=unit(sub(b,a)),y=unit(sub(member.localY,scale(x,dot(x,member.localY)))),axes=[x,y,cross(x,y)],L=distance(a,b),load=c.memberLoads.find(l=>l.memberId===member.id);let q=load?toGlobal(axes,load.forcePerLength):[0,0,0];
      if(c.gravity)q=add(q,scale(c.gravity.acceleration,byMaterial.get(member.materialId).density*bySection.get(member.sectionId).A));
      at(scale(add(a,b),.5),scale(q,L*f.factor),scale(x,(load?.torsionPerLength??0)*L*f.factor));
    }
  }
  return {force,moment,forceScale,momentScale,origin};
}
function checkEquilibrium(model,result,tolerance){
  const loads=caseActions(model,result.id),nodes=new Map(model.nodes.map(n=>[n.id,n]));let force=[...loads.force],moment=[...loads.moment],forceScale=loads.forceScale,momentScale=loads.momentScale;
  for(const n of result.nodes){force=add(force,n.reactionN);const m=add(n.reactionNm,cross(sub(nodes.get(n.id).position,loads.origin),n.reactionN));moment=add(moment,m);forceScale+=norm(n.reactionN);momentScale+=norm(m);}
  const relativeForce=norm(force)/Math.max(1,forceScale),relativeMoment=norm(moment)/Math.max(1,momentScale);
  return {caseId:result.id,forceResidualN:force,momentResidualNm:moment,relativeForce,relativeMoment,tolerance,passed:relativeForce<=tolerance&&relativeMoment<=tolerance,momentOriginM:loads.origin};
}
async function attachment(row,index){
  const p='response.attachments.'+index;object(row,p,['id','name','mediaType','encoding','content','sha256']);
  const name=text(row.name,p+'.name',200);if(/[\\/\u0000-\u001f]/.test(name)||name==='.'||name==='..')fail(p+'.name','须为不含路径的文件名');
  choice(row.mediaType,p+'.mediaType',['application/json','text/plain','text/html','application/pdf']);choice(row.encoding,p+'.encoding',['utf-8','base64']);
  if(typeof row.content!=='string'||row.content.length>12*1024*1024)fail(p+'.content','内容超过上限或不是文本');
  let bytes;if(row.encoding==='utf-8'){if(row.mediaType==='application/pdf')fail(p,'PDF 必须是 base64');bytes=new TextEncoder().encode(row.content);}else{
    if(row.content.length%4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(row.content))fail(p+'.content','base64 编码无效');
    const raw=atob(row.content);bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  }
  if(!bytes.length||bytes.length>8*1024*1024)fail(p+'.content','附件须为 1 B–8 MiB');
  const digest=await sha(bytes);if(hashText(row.sha256,p+'.sha256')!==digest)fail(p+'.sha256','附件内容摘要不符','attachment_mismatch');
  if(row.mediaType==='application/pdf'&&!new TextDecoder().decode(bytes.slice(0,5)).startsWith('%PDF-'))fail(p+'.content','PDF 文件头无效');
  if(row.mediaType==='application/json'){try{preflight(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));}catch{fail(p+'.content','JSON 附件不可解析');}}
  return {id:id(row.id,p+'.id'),name,mediaType:row.mediaType,encoding:row.encoding,content:row.content,sha256:digest,byteLength:bytes.length};
}

export async function importExternalStructuralResponse(input){
  preflight(input);object(input,'input',['project','task','response']);
  const project=normalizeBuildingProject(input.project),task=input.task;
  object(task,'task',['format','schemaVersion','taskId','project','analysisSHA256','model','mapping','requestedScopes','solver','units','axisToleranceM','equilibriumRelativeTolerance','unsupportedInputScopes','inputScope','requirements','taskSHA256']);
  if(task.format!=='tensorarchitect-structural-task'||task.schemaVersion!==1)fail('task','任务格式不支持');
  hashText(task.taskSHA256,'task.taskSHA256');const {taskSHA256,...unsigned}=task;if(await shaJSON(unsigned)!==taskSHA256)fail('task','任务内容摘要不符','task_mismatch');
  const regenerated=await taskContent({project,model:task.model,requestedScopes:task.requestedScopes,solver:task.solver,taskId:task.taskId,toleranceM:task.axisToleranceM,equilibriumRelativeTolerance:task.equilibriumRelativeTolerance});
  if(canonical(regenerated)!==canonical(unsigned))fail('task','任务与当前项目、映射或版本不一致','stale_input');
  const r=input.response;object(r,'response',['format','schemaVersion','taskId','taskSHA256','projectSHA256','analysisSHA256','solver','runId','executedAt','units','cases','scopeResults','attachments']);
  if(r.format!=='tensorarchitect-structural-response'||r.schemaVersion!==1)fail('response','响应格式不支持');
  for(const [field,expected] of [['taskId',task.taskId],['taskSHA256',task.taskSHA256],['projectSHA256',task.project.sha256],['analysisSHA256',task.analysisSHA256]])if(r[field]!==expected)fail('response.'+field,'与已发出任务不一致','response_mismatch');
  if(canonical(normalizedSolver(r.solver))!==canonical(task.solver))fail('response.solver','与请求的软件名称/版本不符');
  const provenance={solver:normalizedSolver(r.solver),runId:text(r.runId,'response.runId',200),executedAt:date(r.executedAt,'response.executedAt'),claimedByExternalProducer:true,externalExecutionIndependentlyVerified:false};
  units(r.units,RESULT_UNITS,'response.units');
  const attachments=unique(await Promise.all(array(r.attachments,'response.attachments',20).map(attachment)),'attachments');
  if(attachments.reduce((s,a)=>s+a.byteLength,0)>12*1024*1024)fail('response.attachments','附件累计超过 12 MiB');
  const attachmentHashes=new Set(attachments.map(a=>a.sha256));
  const scopeResults=unique(array(r.scopeResults,'response.scopeResults',EXTERNAL_SCOPES.length,1).map((s,i)=>{
    const p='response.scopeResults.'+i;object(s,p,['scope','status','reportSha256','summary']);
    choice(s.scope,p+'.scope',task.requestedScopes);choice(s.status,p+'.status',['completed','failed','not-run']);
    const reportSha256=s.reportSha256==null?null:hashText(s.reportSha256,p+'.reportSha256');
    if(s.status==='completed'&&(!reportSha256||!attachmentHashes.has(reportSha256)))fail(p+'.reportSha256','已完成的范围必须对应实际附件内容');
    if(reportSha256&&!attachmentHashes.has(reportSha256))fail(p+'.reportSha256','报告附件未提供');
    return {scope:s.scope,status:s.status,reportSha256,summary:text(s.summary,p+'.summary')};
  }),'scopeResults','scope');
  if(scopeResults.length!==task.requestedScopes.length)fail('scopeResults','每项请求范围均须明确返回完成/失败/未执行状态');
  const model=task.model,staticDone=scopeResults.some(s=>s.scope==='static-frame'&&s.status==='completed'),caseIds=[...model.loadCases,...model.combinations].map(c=>c.id),nodeIds=new Set(model.nodes.map(n=>n.id)),members=new Map(model.members.map(m=>[m.id,m]));
  const cases=unique(array(r.cases,'response.cases',40).map((c,i)=>{
    const p='response.cases.'+i;object(c,p,['id','nodes','members']);choice(c.id,p+'.id',caseIds);
    const nodes=unique(array(c.nodes,p+'.nodes',80,1).map((n,j)=>{const q=p+'.nodes.'+j;object(n,q,['id','displacementM','rotationRad','reactionN','reactionNm']);if(!nodeIds.has(n.id))fail(q+'.id','未映射的节点');return {id:n.id,displacementM:vector(n.displacementM,q+'.displacementM'),rotationRad:vector(n.rotationRad,q+'.rotationRad'),reactionN:vector(n.reactionN,q+'.reactionN'),reactionNm:vector(n.reactionNm,q+'.reactionNm')};}),p+'.nodes');
    const elementResults=unique(array(c.members,p+'.members',400,1).map((m,j)=>{const q=p+'.members.'+j;object(m,q,['id','objectId','localEndForces']);const original=members.get(m.id);if(!original||original.objectId!==m.objectId)fail(q,'未映射的杆件或 BIM ID');return {id:m.id,objectId:m.objectId,localEndForces:vector(m.localEndForces,q+'.localEndForces',12)};}),p+'.members');
    if(nodes.length!==model.nodes.length||elementResults.length!==model.members.length)fail(p,'静力工况须覆盖全部节点及杆件');
    return {id:c.id,nodes,members:elementResults};
  }),'cases');
  if(staticDone&&cases.length!==caseIds.length)fail('response.cases','完成的静力范围须覆盖所有原工况及组合');
  if(!staticDone&&cases.length)fail('response.cases','未完成静力范围不得提交静力结果');
  const equilibrium=cases.map(c=>checkEquilibrium(model,c,task.equilibriumRelativeTolerance)),issues=[];
  for(const e of equilibrium)if(!e.passed)issues.push(issue('equilibrium-'+e.caseId,'error',e.caseId+' 外部静力结果不满足独立整体力/力矩平衡。'));
  for(const s of scopeResults){if(s.status!=='completed')issues.push(issue('scope-'+s.scope,'warning',s.scope+' 外部状态为 '+s.status+'。'));else if(s.scope!=='static-frame')issues.push(issue('unverified-scope-'+s.scope,'warning',s.scope+' 仅接收外部报告；此平台没有复算该范围或验证完整专业模型。'));}
  const importChecksPassed=!issues.some(i=>i.severity==='error');
  return report('structure.external.import',importChecksPassed?'imported':'requires-correction',input,{taskId:task.taskId,taskSHA256:task.taskSHA256,analysisSHA256:task.analysisSHA256,provenance,scopeResults,cases,attachments,equilibrium,verification:{inputBindingVerified:true,unitsVerified:true,allStaticNodesAndMembersPresent:staticDone,attachmentContentsVerified:true,staticGlobalEquilibriumPassed:staticDone&&equilibrium.every(e=>e.passed),memberConstitutiveEquationsVerified:false,regulatoryChecksVerified:false,importChecksPassed}},[
    table('external-equilibrium','外部静力整体平衡',[{key:'caseId',label:'工况/组合'},{key:'relativeForce',label:'力相对残差'},{key:'relativeMoment',label:'力矩相对残差'},{key:'tolerance',label:'输入容差'},{key:'passed',label:'数值核对'}],equilibrium),
    table('external-reports','外部报告追溯',[{key:'scope',label:'范围'},{key:'status',label:'外部状态'},{key:'summary',label:'报告说明'}],scopeResults),
  ],[],issues,['完整 SHA-256 绑定证明输入/附件内容对应关系，不是外部软件运行证明或电子签章。','仅复核静力的整体力和力矩平衡，不替代位移、构件本构、内力、模态、抗震、配筋或地基复算。']);
}

export function designRectangularConcreteFlexure(input){
  preflight(input);object(input,'input',['basis','units','memberId','objectId','momentDesignKNm','tensionFace','section','material','bars']);units(input.units,RC_UNITS,'units');
  object(input.basis,'basis',['source','standard','edition','clause']);const basis={source:text(input.basis.source,'basis.source'),standard:text(input.basis.standard,'basis.standard',200),edition:text(input.basis.edition,'basis.edition',100),clause:text(input.basis.clause,'basis.clause',200)};
  const memberId=id(input.memberId,'memberId'),objectId=input.objectId==null?null:id(input.objectId,'objectId'),momentDesignKNm=number(input.momentDesignKNm,'momentDesignKNm',0,1e8),tensionFace=choice(input.tensionFace,'tensionFace',['bottom','top']);
  const s=input.section;object(s,'section',['widthMm','heightMm','coverMm','stirrupDiameterMm','minClearSpacingMm','minClearToDiameterFactor','source']);
  const widthMm=number(s.widthMm,'section.widthMm',10,1e5),heightMm=number(s.heightMm,'section.heightMm',10,1e5),coverMm=number(s.coverMm,'section.coverMm',0,1e4),stirrupDiameterMm=number(s.stirrupDiameterMm,'section.stirrupDiameterMm',0,200),minClearSpacingMm=number(s.minClearSpacingMm,'section.minClearSpacingMm',0,1e4),minClearToDiameterFactor=number(s.minClearToDiameterFactor,'section.minClearToDiameterFactor',0,10);text(s.source,'section.source');
  if(2*(coverMm+stirrupDiameterMm)>=Math.min(widthMm,heightMm))fail('section','保护层及箍筋占满截面');
  const m=input.material;object(m,'material',['fcDesignMPa','fyDesignMPa','alpha1','xiLimit','rhoMin','minimumRatioBasis','source']);
  const fc=number(m.fcDesignMPa,'material.fcDesignMPa',1e-6,1000),fy=number(m.fyDesignMPa,'material.fyDesignMPa',1e-6,10000),alpha1=number(m.alpha1,'material.alpha1',1e-6,1.5),xiLimit=number(m.xiLimit,'material.xiLimit',1e-6,.999999),rhoMin=number(m.rhoMin,'material.rhoMin',0,.1),minimumRatioBasis=choice(m.minimumRatioBasis,'material.minimumRatioBasis',['gross','effective']);text(m.source,'material.source');
  const bars=input.bars;object(bars,'bars',['diametersMm','minCount','maxCount','provided','source']);text(bars.source,'bars.source');
  const diameters=array(bars.diametersMm,'bars.diametersMm',30,1).map((d,i)=>number(d,'bars.diametersMm.'+i,1,200));if(new Set(diameters).size!==diameters.length)fail('bars.diametersMm','直径重复');
  const minCount=integer(bars.minCount,'bars.minCount',2,100),maxCount=integer(bars.maxCount,'bars.maxCount',minCount,100),momentNmm=momentDesignKNm*1e6;
  const evaluate=(diameterMm,count)=>{
    const d=heightMm-coverMm-stirrupDiameterMm-diameterMm/2,innerWidth=widthMm-2*(coverMm+stirrupDiameterMm),clearSpacingMm=(innerWidth-count*diameterMm)/(count-1),requiredClearSpacingMm=Math.max(minClearSpacingMm,minClearToDiameterFactor*diameterMm),As=count*Math.PI*diameterMm**2/4;
    const x=fy*As/(alpha1*fc*widthMm),xi=d>0?x/d:null,minAs=minimumRatioBasis==='gross'?rhoMin*widthMm*heightMm:d>0?rhoMin*widthMm*d:null,discriminant=d>0?d*d-2*momentNmm/(alpha1*fc*widthMm):null;
    // Stable smaller root avoids loss of accuracy for small design moments.
    const requiredX=discriminant!==null&&discriminant>=0?2*momentNmm/(alpha1*fc*widthMm)/(d+Math.sqrt(discriminant)):null;
    const requiredAs=requiredX===null?null:Math.max(alpha1*fc*widthMm*requiredX/fy,minAs),fits=d>0&&clearSpacingMm>=requiredClearSpacingMm-1e-9&&diameterMm<=innerWidth&&diameterMm<=heightMm-2*(coverMm+stirrupDiameterMm);
    const underReinforced=d>0&&xi<=xiLimit+1e-12,capacityKNm=underReinforced?fy*As*(d-x/2)/1e6:null,minimumSteelPassed=minAs!==null&&As>=minAs-1e-9,strengthPassed=capacityKNm!==null&&capacityKNm>=momentDesignKNm-1e-9;
    return {diameterMm,count,effectiveDepthMm:d,steelAreaMm2:As,minimumSteelAreaMm2:minAs,requiredSteelAreaMm2:requiredAs,compressionBlockMm:x,xi,xiLimit,capacityKNm,clearSpacingMm,requiredClearSpacingMm,layoutFits:fits,minimumSteelPassed,compressionDepthPassed:underReinforced,strengthPassed,passed:fits&&minimumSteelPassed&&underReinforced&&strengthPassed};
  };
  const candidates=[];for(const diameter of diameters)for(let count=minCount;count<=maxCount;count++)candidates.push(evaluate(diameter,count));
  const feasible=candidates.filter(c=>c.passed).sort((a,b)=>a.steelAreaMm2-b.steelAreaMm2||a.count-b.count||a.diameterMm-b.diameterMm),recommended=feasible[0]??null;
  let provided=null;if(bars.provided!=null){object(bars.provided,'bars.provided',['diameterMm','count']);const d=number(bars.provided.diameterMm,'bars.provided.diameterMm',1,200),n=integer(bars.provided.count,'bars.provided.count',2,100);provided=evaluate(d,n);}
  const selected=provided??recommended,issues=[];
  if(!recommended)issues.push(issue('no-feasible-single-layer',provided?.passed?'warning':'error','候选直径/根数组合中没有同时满足受弯、压区限制、最小配筋和单层净距的方案；给定钢筋另行核对。'));
  if(provided&&!provided.passed)issues.push(issue('provided-reinforcement-fails','error','给定钢筋未满足本次显式要求；具体失败项保留在结果中。'));
  const positions=selected&&selected.layoutFits?Array.from({length:selected.count},(_,i)=>({bar:i+1,xMm:coverMm+stirrupDiameterMm+selected.diameterMm/2+i*(selected.diameterMm+selected.clearSpacingMm),yMm:tensionFace==='bottom'?coverMm+stirrupDiameterMm+selected.diameterMm/2:heightMm-coverMm-stirrupDiameterMm-selected.diameterMm/2,diameterMm:selected.diameterMm})):[];
  return report('structure.rc.rectangular-flexure',issues.some(i=>i.severity==='error')?'requires-correction':'calculated',input,{memberId,objectId,basis,momentDesignKNm,tensionFace,scope:'singly-reinforced-rectangular-pure-flexure-single-layer',formula:{force:'alpha1 * fc * b * x = fy * As',moment:'M = fy * As * (d - x/2)',effectiveDepth:'d = h - cover - stirrupDiameter - barDiameter/2',minimumRatioDenominator:minimumRatioBasis==='gross'?'b*h':'b*d'},recommended,provided,selected,candidateCount:candidates.length,feasibleCandidateCount:feasible.length,candidates,barPositions:positions,coefficientApplicabilityVerified:false,missingDesignChecks:['axial-force-and-biaxial-interaction','shear-and-torsion','crack-width-and-deflection','anchorage-and-laps','seismic-detailing','durability-and-fire','whole-member-force-envelope']},[
    table('reinforcement-candidates','满足显式要求的单层受拉钢筋（按面积排序）',[{key:'diameterMm',label:'直径',unit:'mm'},{key:'count',label:'根数'},{key:'steelAreaMm2',label:'面积',unit:'mm²'},{key:'effectiveDepthMm',label:'有效高度',unit:'mm'},{key:'capacityKNm',label:'本范围抗弯值',unit:'kN·m'},{key:'clearSpacingMm',label:'净距',unit:'mm'},{key:'xi',label:'相对压区高度'},{key:'passed',label:'显式要求满足'}],feasible),
    ...(provided?[table('provided-reinforcement','给定配筋核对',[{key:'diameterMm',label:'直径',unit:'mm'},{key:'count',label:'根数'},{key:'capacityKNm',label:'本范围抗弯值',unit:'kN·m'},{key:'layoutFits',label:'净距'},{key:'minimumSteelPassed',label:'最小配筋'},{key:'compressionDepthPassed',label:'压区限制'},{key:'strengthPassed',label:'受弯'},{key:'passed',label:'显式要求满足'}],[provided])]:[]),
  ],[{id:'rc-resultants',title:'截面合力关系（力学示意）',nodes:[{id:'compression',label:'C = alpha1 · fc · b · x'},{id:'tension',label:'T = fy · As'},{id:'moment',label:'M = T · (d − x/2)'}],edges:[{from:'compression',to:'tension',label:'C = T'},{from:'tension',to:'moment',label:'力臂 d − x/2'}]}],issues,['仅适用于无轴力、无预应力、无受压钢筋贡献的单筋矩形正截面受弯，采用显式等效矩形压区及屈服拉力假设。','xiLimit 和最小配筋率须由有适用依据的工程输入提供；输入数值被满足不等于法规适用性已经核验。','超过相对压区限制时不继续将钢筋视为已屈服，抗弯值返回 null；不自动套用超筋截面公式。','只布置同直径单层受拉钢筋，不计算箍筋、锚固、搭接、裂缝、抗震或整根梁的钢筋构造。']);
}

const RC_EXAMPLE={basis:{source:'合成力学验算例；非实际项目材料或规范系数',standard:'SYNTHETIC-TEST',edition:'1',clause:'explicit-section-equilibrium'},units:{...RC_UNITS},memberId:'SYNTHETIC-RC-1',objectId:null,momentDesignKNm:100,tensionFace:'bottom',section:{widthMm:300,heightMm:500,coverMm:25,stirrupDiameterMm:8,minClearSpacingMm:25,minClearToDiameterFactor:1,source:'合成几何及净距输入'},material:{fcDesignMPa:14.3,fyDesignMPa:360,alpha1:1,xiLimit:.518,rhoMin:.002,minimumRatioBasis:'gross',source:'合成明确参数；未进行项目适用性判断'},bars:{diametersMm:[16,18,20,22,25],minCount:2,maxCount:8,provided:{diameterMm:20,count:4},source:'合成候选清单及已给定配筋'}};
const MODEL_EXAMPLE={project:null,modelId:'ANALYSIS-1',basis:{source:'请提供结构建模依据'},toleranceM:.001,nodes:[],memberAssignments:[],materials:[],sections:[],loadCases:[],combinations:[],assumptions:[]};
const RC_OUTPUT_UNITS=Object.fromEntries(['results.recommended','results.provided','results.selected','results.candidates.*'].flatMap(prefix=>[
  ...['diameterMm','effectiveDepthMm','compressionBlockMm','clearSpacingMm','requiredClearSpacingMm'].map(key=>[prefix+'.'+key,'mm']),
  ...['steelAreaMm2','minimumSteelAreaMm2','requiredSteelAreaMm2'].map(key=>[prefix+'.'+key,'mm²']),
  ...['count','xi','xiLimit'].map(key=>[prefix+'.'+key,'1']),[prefix+'.capacityKNm','kN·m'],
]));
const EXTERNAL_OUTPUT_UNITS=Object.fromEntries([
  ...[['displacementM','m'],['rotationRad','rad'],['reactionN','N'],['reactionNm','N·m']].map(([key,unit])=>['results.cases.*.nodes.*.'+key+'.*',unit]),
  ...Array.from({length:12},(_,i)=>['results.cases.*.members.*.localEndForces.'+i,i%6<3?'N':'N·m']),
  ['results.equilibrium.*.relativeForce','1'],['results.equilibrium.*.relativeMoment','1'],
]);
const MODEL_INPUT_UNITS={project:'project',toleranceM:'m',nodes:'frame3d-nodes',materials:'frame3d-materials',sections:'frame3d-sections',memberAssignments:'frame3d-member-assignments',loadCases:'frame3d-load-cases',combinations:'frame3d-combinations',
  'nodes.*.position.*':'m','materials.*.E':'Pa','materials.*.G':'Pa','materials.*.density':'kg/m³','sections.*.A':'m²','sections.*.Iy':'m⁴','sections.*.Iz':'m⁴','sections.*.J':'m⁴','memberAssignments.*.localY.*':'1',
  ...Object.fromEntries(Array.from({length:6},(_,i)=>['nodes.*.prescribed.'+i,i<3?'m':'rad'])),
  'loadCases.*.nodalLoads.*.forces.*':'N','loadCases.*.nodalLoads.*.moments.*':'N·m','loadCases.*.memberLoads.*.forcePerLength.*':'N/m','loadCases.*.memberLoads.*.torsionPerLength':'N·m/m','loadCases.*.gravity.acceleration.*':'m/s²','combinations.*.factors.*.factor':'1'};
const RC_INPUT_UNITS={'momentDesignKNm':'kN·m',...Object.fromEntries(['widthMm','heightMm','coverMm','stirrupDiameterMm','minClearSpacingMm'].map(k=>['section.'+k,'mm'])),
  'section.minClearToDiameterFactor':'1','material.fcDesignMPa':'MPa','material.fyDesignMPa':'MPa','material.alpha1':'1','material.xiLimit':'1','material.rhoMin':'1','bars.diametersMm.*':'mm','bars.minCount':'1','bars.maxCount':'1','bars.provided.diameterMm':'mm','bars.provided.count':'1'};
const DEFINITIONS=[
  {id:'structure.model.from-bim',name:'BIM 梁柱分析模型',description:'将显式轴线和节点、材料、截面、荷载关联为可求解三维杆系模型。',inputExample:MODEL_EXAMPLE,inputUnits:FRAME_UNITS,outputUnits:{'results.model':'frame3d-model','results.mapping.*.lengthM':'m','results.mapping.*.axisDeviationM':'m'},requiredFields:['project','modelId','basis','toleranceM','nodes','memberAssignments','materials','sections','loadCases'],limitations:['仅支持 segment 梁柱和 box 柱；不从名称推测材料、支承或荷载。']},
  {id:'structure.external.prepare',name:'导出外部结构计算任务',description:'生成与源项目、模型、工况和软件版本绑定的 SHA-256 交换契约。',inputExample:{project:null,model:null,requestedScopes:['static-frame'],solver:{name:'请填写实际外部求解器',version:'请填写实际版本'},taskId:'EXTERNAL-1',toleranceM:.001,equilibriumRelativeTolerance:1e-6},inputUnits:RESULT_UNITS,outputUnits:{'results.task':'structural-external-task','results.task.model':'frame3d-model'},requiredFields:['project','model','requestedScopes','solver','taskId','toleranceM','equilibriumRelativeTolerance'],limitations:['创建 JSON 交换任务，不执行外部软件；非杆系专业模型仍须补充。']},
  {id:'structure.external.import',name:'导入外部结构计算结果',description:'验证任务绑定、单位、节点构件覆盖、实际报告摘要和静力整体平衡。',inputExample:{project:null,task:null,response:null},inputUnits:RESULT_UNITS,outputUnits:EXTERNAL_OUTPUT_UNITS,requiredFields:['project','task','response'],limitations:['外部执行真实性及专业规范结论仍需独立审核。']},
  {id:'structure.rc.rectangular-flexure',name:'矩形单筋受弯与排筋',description:'按显式材料设计值和限制计算截面受弯及单层受拉钢筋净距、配筋表。',inputExample:RC_EXAMPLE,inputUnits:RC_UNITS,outputUnits:{...RC_OUTPUT_UNITS,'results.momentDesignKNm':'kN·m','results.barPositions.*.xMm':'mm','results.barPositions.*.yMm':'mm','results.barPositions.*.diameterMm':'mm'},requiredFields:['basis','units','memberId','momentDesignKNm','tensionFace','section','material','bars'],limitations:['不覆盖压弯、剪扭、裂缝、锚固、抗震构造及完整钢筋施工图。']},
].map(d=>({...d,version:VERSION,discipline:'structure',sources:clone(SOURCES)}));
const INPUT_PATH_UNITS={'structure.model.from-bim':MODEL_INPUT_UNITS,'structure.external.prepare':{project:'project',model:'frame3d-model',toleranceM:'m',equilibriumRelativeTolerance:'1'},'structure.external.import':{project:'project',task:'structural-external-task',response:'structural-external-response'},'structure.rc.rectangular-flexure':RC_INPUT_UNITS};
for(const descriptor of DEFINITIONS)descriptor.inputPathUnits=INPUT_PATH_UNITS[descriptor.id];
export function listStructuralDesignTools(){return clone(DEFINITIONS);}
export async function runStructuralDesignTool(toolId,input){
  if(toolId==='structure.model.from-bim')return buildStructuralModelFromBim(input);
  if(toolId==='structure.external.prepare')return prepareExternalStructuralTask(input);
  if(toolId==='structure.external.import')return importExternalStructuralResponse(input);
  if(toolId==='structure.rc.rectangular-flexure')return designRectangularConcreteFlexure(input);
  fail('toolId','未知结构设计工具 '+toolId);
}

export const STRUCTURAL_EXTERNAL_SCOPES=EXTERNAL_SCOPES;

/** Explicit synthetic geometry and physics; called only after the user selects a software example. */
export function createStructuralDesignExample(){
  const project=createBimProject({id:'SYNTHETIC-STRUCTURAL-PRODUCTION',name:'合成一柱一梁结构建模验证',floorCount:1,width:32,depth:24}),level=project.levels[0],building=project.buildings[0];
  const make=(objectId,category,geometry)=>({id:objectId,name:'合成 '+objectId,category,levelId:level.id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'明确选择后载入的软件验证模型，非实际工程条件',classification:null,properties:[],geometry});
  project.bim.elements.push(make('SYNTH-COLUMN','column',{kind:'box',x:1,y:2,z:0,width:.4,depth:.6,height:3,rotation:0}),make('SYNTH-BEAM','beam',{kind:'segment',start:[1.2,2.3,3],end:[5.2,2.3,3],section:'rectangle',width:.2,height:.1,wallThickness:0}));
  const p=normalizeBuildingProject(project),origin=[building.x,building.y,level.elevation],at=v=>add(origin,v);
  const builderInput={project:p,modelId:'SYNTHETIC-ANALYSIS',name:'合成一柱一梁显式杆系',basis:{source:'软件验证：显式支承、节点、材料和荷载，不用于实际工程。'},toleranceM:1e-8,
    nodes:[{id:'N1',position:at([1.2,2.3,0]),restraints:[true,true,true,true,true,true]},{id:'N2',position:at([1.2,2.3,3]),restraints:[false,false,false,false,false,false]},{id:'N3',position:at([5.2,2.3,3]),restraints:[false,false,false,false,false,false]}],
    memberAssignments:[{id:'COLUMN',objectId:'SYNTH-COLUMN',from:'N1',to:'N2',materialId:'SYNTH-MAT',sectionId:'COLUMN-SECTION',localY:[1,0,0]},{id:'BEAM',objectId:'SYNTH-BEAM',from:'N2',to:'N3',materialId:'SYNTH-MAT',sectionId:'BEAM-SECTION',localY:[0,1,0]}],
    materials:[{id:'SYNTH-MAT',E:200e9,G:80e9,density:7850,source:'合成线弹性参数，非工程材料确认'}],
    sections:[{id:'COLUMN-SECTION',A:.24,Iy:.0072,Iz:.0032,J:.007,source:'明确的合成截面：A/I 为矩形几何值，J 为独立测试输入'},{id:'BEAM-SECTION',A:.02,Iy:1/60000,Iz:1/15000,J:.0000458,source:'明确的合成截面：A/I 为矩形几何值，J 为独立测试输入'}],
    loadCases:[{id:'P',name:'独立解析端力',source:'合成1000 N竖向端载',nodalLoads:[{nodeId:'N3',forces:[0,0,-1000],moments:[0,0,0]}],memberLoads:[]},{id:'G',name:'显式自重',source:'合成密度及重力',nodalLoads:[],memberLoads:[],gravity:{acceleration:[0,0,-9.81],source:'明确测试向量'}}],
    combinations:[{id:'C',name:'系数算术检验',source:'1.2/1.4 仅为软件组合验证，未作规范选择',limitState:'other',factors:[{caseId:'G',factor:1.2},{caseId:'P',factor:1.4}]}],assumptions:['一柱一梁合成模型，小变形线弹性；未执行整体工程设计。']};
  return {project:p,builderInput,frameOptions:{samplesPerMember:12},externalRequestSettings:{requestedScopes:['static-frame'],solver:{name:'尚未配置实际外部求解器',version:'尚未配置'},taskId:'SYNTHETIC-EXTERNAL-1',toleranceM:1e-8,equilibriumRelativeTolerance:1e-8},analyticCheck:{caseId:'P',nodeId:'N3',displacementM:[.000028125,0,-.0064750625],rotationRad:[0,.00241875,0],source:'独立静力：柱端矩转角/位移 + 柱轴向缩短 + 悬臂梁端力挠度。'},synthetic:true,externalSolverExecuted:false};
}
