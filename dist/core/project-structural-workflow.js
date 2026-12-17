/** Source-bound project BIM -> existing structural production tools.
 * Geometry candidates are not engineering conditions. No materials, connections,
 * supports, loads, code combinations or torsional constants are inferred here.
 */
import {buildingProjectKey} from './building-project.js';
import {listBimObjects} from './bim-model.js';
import {normalizeDesignProduction,createProductionTask} from './design-production.js';
import {buildStructuralModelFromBim,isSolverExcludedSourceCandidate} from './structural-design.js';
import {checkJSON,plain,text,id,rows,unique,finite,clone,hashJSON} from './production-data.js';
import {buildFloorConnectionReceiving} from './structural/floor-connectivity-audit.js';

const FORMAT='tensorarchitect-project-structural-preview';
const CONDITION_FIELDS=Object.freeze([
  {key:'nodes',label:'分析节点、明确连接与六自由度支承',unit:'frame3d-nodes',kind:'json',max:80,min:2},
  {key:'memberAssignments',label:'构件、节点、材料和截面对应',unit:'frame3d-member-assignments',kind:'json',max:400,min:1},
  {key:'materials',label:'材料 E、G、密度及来源',unit:'frame3d-materials',kind:'json',max:100,min:1},
  {key:'sections',label:'有效截面 A、Iy、Iz、J 及来源',unit:'frame3d-sections',kind:'json',max:400,min:1},
  {key:'loadCases',label:'实际荷载工况与来源',unit:'frame3d-load-cases',kind:'json',max:16,min:1},
  {key:'combinations',label:'明确荷载组合；仅算工况时须明确填空数组',unit:'frame3d-combinations',kind:'json',max:24,min:0},
  {key:'toleranceM',label:'分析端点与 BIM 轴线核对容差',unit:'m',kind:'number'},
]);
const LIMITATIONS=Object.freeze([
  '本流程仅把当前模型中明确的直线梁柱接入已有三维小变形线弹性杆系；不是整栋建筑结构设计。',
  '节点连接、支座、材料、荷载、组合和有效截面须明确输入并保留来源；相同坐标的端点也不自动连接。',
  '截面候选只给出实际几何的面积和惯性矩，不认定有效刚度、材料、扭转常数或规范适用性。',
  '墙、板、屋面、基础和其他未支持对象单独列出，不能把其作用和刚度默认删除后认定整体通过。',
  '计算输出是当前声明范围的阶段成果；完整构件设计、配筋节点、抗震及规范核验仍需独立完成。',
]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(a,s)=>a.map(v=>v*s);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>scale(a,1/Math.hypot(...a));

/** Same axis and profile conventions as structural-design.js / elementGeometry. */
function candidateGeometry(object,project){
  const g=object.geometry,level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
  if(object.phase==='demolished'||!['beam','column'].includes(object.category)||!g||!level||!building)return null;
  const origin=[building.x,building.y,level.elevation];
  let start,end,localY,localZ,method,A,Iy,Iz,sectionFormula;
  if(g.kind==='segment'){
    start=add(origin,g.start);end=add(origin,g.end);method='explicit-segment-axis';
    const direction=unit(sub(g.end,g.start)),reference=Math.abs(direction[2])>.99?[0,1,0]:[0,0,1];
    localY=unit(cross(reference,direction));localZ=cross(direction,localY);
    if(g.section==='circle'){
      const outer=g.diameter,inner=g.wallThickness?outer-2*g.wallThickness:0;
      A=Math.PI*(outer**2-inner**2)/4;Iy=Iz=Math.PI*(outer**4-inner**4)/64;
      sectionFormula='A=pi*(D^2-d^2)/4; Iy=Iz=pi*(D^4-d^4)/64; geometric profile only';
    }else{
      const w=g.width,h=g.height,wi=g.wallThickness?w-2*g.wallThickness:0,hi=g.wallThickness?h-2*g.wallThickness:0;
      A=w*h-wi*hi;Iy=(w*h**3-wi*hi**3)/12;Iz=(h*w**3-hi*wi**3)/12;
      sectionFormula='A=b*h-bi*hi; Iy=(b*h^3-bi*hi^3)/12; Iz=(h*b^3-hi*bi^3)/12; y follows width, z follows height';
    }
  }else if(object.category==='column'&&g.kind==='box'){
    const r=g.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
    start=add(origin,[g.x+g.width/2*c-g.depth/2*s,g.y+g.width/2*s+g.depth/2*c,g.z]);
    end=add(start,[0,0,g.height]);localY=[c,s,0];localZ=[-s,c,0];method='vertical-box-column-centroid';
    A=g.width*g.depth;Iy=g.width*g.depth**3/12;Iz=g.depth*g.width**3/12;
    sectionFormula='A=b*d; Iy=b*d^3/12; Iz=d*b^3/12; y follows rotated width, z follows rotated depth';
  }else return null;
  return {axis:{start,end,method,lengthM:Math.hypot(...sub(end,start))},localY,localZ,
    geometricSection:{A,Iy,Iz,J:null,units:{A:'m²',Iy:'m⁴',Iz:'m⁴',J:'m⁴'},formula:sectionFormula,effectivePropertiesVerified:false},geometry:clone(g)};
}

function exclusion(object,reason){return {objectId:object.id,name:object.name,category:object.category,levelId:object.levelId,reason};}
function parameterId(prefix,key){return prefix+'-condition-'+key;}
function parameterFor(field,prefix,record){
  const missing=record===undefined;
  if(!missing)plain(record,['value','status','source','confirmedBy'],'结构条件 '+field.key);
  const value=missing?null:record.value,status=missing||value===null?'missing':record.status??'provisional';
  if(value===undefined)throw new TypeError('结构条件 '+field.key+' 须明确提供 value，缺失时填 null');
  if(!['missing','provisional','confirmed'].includes(status)||status==='missing'&&value!==null||value===null&&record?.status&&record.status!=='missing')throw new TypeError('结构条件 '+field.key+' 的值与状态不一致');
  const source=text(record?.source??'','结构条件来源',4000,true),confirmedBy=text(record?.confirmedBy??'','条件确认记录人',200,true);
  if(value!==null){
    if(!source)throw new TypeError('结构条件 '+field.key+' 必须填写实际来源');
    if(status==='confirmed'&&!confirmedBy)throw new TypeError('确认结构条件必须填写记录人');
    if(field.kind==='number')finite(value,'几何容差 m',0,.01);
    else if(rows(value,'结构条件 '+field.key,field.max).length<field.min)throw new TypeError('结构条件 '+field.key+' 数量不足');
  }
  return {id:parameterId(prefix,field.key),label:field.label,discipline:'structure',kind:field.kind,unit:field.unit,value:clone(value),status,source,confirmedBy,
    note:field.key==='sections'?'几何预览的 A/I 不能替代有效分析截面认定；J 不自动填入。':'缺项仅阻断本结构链；不得用示例条件替代当前项目条件。'};
}

/** Read-only actual-object preview. Independent endpoint IDs are not a topology. */
export async function previewStructuralWorkflow(workspace,options={}){
  checkJSON(options);plain(options,['objectIds'],'结构预览选项');
  const w=normalizeDesignProduction(workspace),p=w.project;
  if(!p)throw new TypeError('当前工程尚未关联 BIM 模型；先接入本项目的模型。');
  const objects=listBimObjects(p),lookup=new Map(objects.map(o=>[o.id,o]));
  const explicit=Object.hasOwn(options,'objectIds');
  const selected=explicit?unique(rows(options.objectIds,'选定构件',400).map(v=>id(v,'选定构件 ID')),'选定构件'):objects.filter(o=>['beam','column'].includes(o.category)&&o.phase!=='demolished').map(o=>o.id);
  selected.sort();for(const selectedId of selected)if(!lookup.has(selectedId))throw new TypeError('选定构件不属于当前模型 '+selectedId);
  const candidates=[],unsupported=[],excludedIds=new Set(),issues=[];
  const exclude=(o,reason)=>{if(!excludedIds.has(o.id)){unsupported.push(exclusion(o,reason));excludedIds.add(o.id);}};
  for(const selectedId of selected){
    const o=lookup.get(selectedId);
    if(isSolverExcludedSourceCandidate(o)){exclude(o,'来源候选明确不允许进入分析模型 (SolverEligible)；保留几何及来源，待独立确认。');continue;}
    if(o.geometry?.transverseBores){exclude(o,'横向开孔梁需要局部截面分析，未按等截面杆件提取。');continue;}
    const g=candidateGeometry(o,p);
    if(g)candidates.push({objectId:o.id,name:o.name,category:o.category,levelId:o.levelId,...g});
    else exclude(o,o.phase==='demolished'?'已拆除对象不进入当前分析。':'只支持显式 segment 梁柱和竖直 box 柱轴线；未从其他形状猜测分析对象。');
  }
  for(const o of objects){
    if(o.phase==='demolished')continue;
    if(['wall','slab','roof','foundation'].includes(o.category))exclude(o,'未纳入直杆模型；墙板、屋面和基础的承重属性、刚度及荷载传递需单独分析，未认定为可忽略。');
    else if(['beam','column'].includes(o.category)&&!selected.includes(o.id))exclude(o,'本次未选定的梁柱；不代表该构件可以从整体结构中忽略。');
  }
  unsupported.sort((a,b)=>a.objectId.localeCompare(b.objectId));
  if(!candidates.length)issues.push({severity:'error',message:'本次没有支持的实际梁柱；没有载入示例或创建替代结构。',objectIds:selected});
  if(candidates.length>400)issues.push({severity:'error',message:'选定梁柱超过既有杆系内核的 400 构件上限，请显式拆分分析范围。',objectIds:[]});
  if(unsupported.length)issues.push({severity:'warning',message:`${unsupported.length} 个对象未进入本次杆系分析，完整结构体系仍需补齐。`,objectIds:unsupported.map(o=>o.objectId)});
  issues.push({severity:'missing-condition',message:'材料、支座、连接、荷载、组合、有效截面及几何容差尚须显式输入；预览不自动填入工程条件。',objectIds:candidates.map(o=>o.objectId)});
  const projectSHA256=await hashJSON(p),scopeSHA256=await hashJSON({projectSHA256,objectIds:candidates.map(o=>o.objectId)}),prefix='project-structure-'+scopeSHA256.slice(0,24);
  const geometryDraft={nodes:[],memberAssignments:[],sections:[],coincidentEndpointGroups:[],connectivityConfirmed:false,engineeringConditionsComplete:false};
  const positions=new Map();
  candidates.forEach((c,i)=>{
    const n=String(i+1).padStart(3,'0'),from='PN-'+n+'-I',to='PN-'+n+'-J',sectionId='PS-'+n;
    for(const [nodeId,position] of [[from,c.axis.start],[to,c.axis.end]]){
      geometryDraft.nodes.push({id:nodeId,position:clone(position),restraints:null});
      const key=JSON.stringify(position);if(!positions.has(key))positions.set(key,[]);positions.get(key).push(nodeId);
    }
    geometryDraft.memberAssignments.push({id:'PM-'+n,objectId:c.objectId,from,to,materialId:null,sectionId,localY:clone(c.localY)});
    geometryDraft.sections.push({id:sectionId,A:c.geometricSection.A,Iy:c.geometricSection.Iy,Iz:c.geometricSection.Iz,J:null,
      source:`BIM ${p.id}/${c.objectId} 几何候选；${c.geometricSection.formula}；须核对有效截面，J 未确定。`});
  });
  for(const [position,nodeIds] of positions)if(nodeIds.length>1)geometryDraft.coincidentEndpointGroups.push({position:JSON.parse(position),endpointIds:nodeIds,merged:false});
  if(geometryDraft.coincidentEndpointGroups.length)issues.push({severity:'warning',message:'存在完全重合的候选端点；尚未合并，需明确节点连接，近邻端点也不会自动吸附。',objectIds:[]});
  const preview={format:FORMAT,schemaVersion:1,project:{id:p.id,name:p.name,revision:p.revision,key:buildingProjectKey(p),sha256:projectSHA256},selection:{objectIds:selected},candidates,unsupported,issues,geometryDraft,
    conditions:CONDITION_FIELDS.map(({key,label,unit,kind})=>({key,label,unit,kind,value:null,status:'missing',source:''})),
    taskIds:{build:prefix+'-build',solve:prefix+'-solve'},parameterPrefix:prefix,canApply:candidates.length>0&&!issues.some(i=>i.severity==='error'),
    scope:'explicit-bim-linear-frame-stage',limitations:[...LIMITATIONS],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
  return {...preview,previewSHA256:await hashJSON(preview)};
}

/** Add two existing, dependent tools without replacing any user tasks or inputs. */
export async function applyStructuralWorkflow(workspace,preview,{conditions={}}={}){
  checkJSON(preview);checkJSON(conditions);
  plain(preview,['format','schemaVersion','project','selection','candidates','unsupported','issues','geometryDraft','conditions','taskIds','parameterPrefix','canApply','scope','limitations','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','previewSHA256'],'结构预览');
  if(preview.format!==FORMAT||preview.schemaVersion!==1)throw new TypeError('结构预览格式或版本不支持');
  const {previewSHA256,...payload}=preview;
  if(typeof previewSHA256!=='string'||await hashJSON(payload)!==previewSHA256)throw new TypeError('结构预览内容已改变，请重新生成预览。');
  const w=normalizeDesignProduction(workspace),fresh=await previewStructuralWorkflow(w,{objectIds:preview.selection.objectIds});
  if(fresh.previewSHA256!==previewSHA256)throw new TypeError('结构预览已过期：当前模型或选定几何已改变，请重新预览。');
  if(!fresh.canApply)throw new TypeError('当前预览没有可以建立任务的实际梁柱范围。');
  const ids=Object.values(fresh.taskIds),prefix=fresh.parameterPrefix,sourceId=prefix+'-source';
  if(w.tasks.some(t=>ids.includes(t.id))||w.parameters.some(p=>CONDITION_FIELDS.some(f=>p.id===parameterId(prefix,f.key)))||w.sources.some(s=>s.id===sourceId))throw new TypeError('该模型版本和构件范围已有结构任务；重复应用已拒绝，原任务和条件保持不变。');
  if(w.tasks.length+2>64)throw new RangeError('新增结构链将超过现有 64 项任务上限，请明确拆分工作区。');
  plain(conditions,CONDITION_FIELDS.map(f=>f.key),'结构条件');
  const parameters=CONDITION_FIELDS.map(field=>parameterFor(field,prefix,conditions[field.key]));
  const values=Object.fromEntries(CONDITION_FIELDS.map((f,i)=>[f.key,parameters[i].value]));
  const objectIds=fresh.candidates.map(c=>c.objectId);
  if(values.memberAssignments!==null){
    const assigned=values.memberAssignments.map(m=>id(m?.objectId,'条件中的 BIM 构件 ID')).sort();
    if(JSON.stringify(assigned)!==JSON.stringify([...objectIds].sort()))throw new TypeError('条件中的构件对应必须恰好覆盖预览选定的实际梁柱，不得遗漏、重复或替换对象。');
  }
  const basis={source:`当前 BIM ${fresh.project.id} 第 ${fresh.project.revision} 版；模型 SHA-256 ${fresh.project.sha256}；预览 ${fresh.previewSHA256}。几何来自实际选定对象，分析条件逐项取自有来源的绑定参数，仅为本次直杆阶段分析。`};
  const build=createProductionTask('structure.model.from-bim',{taskId:fresh.taskIds.build,project:w.project});
  build.title='当前项目梁柱：建立有来源的分析模型';build.objectIds=[...objectIds];build.basis={status:'provisional',source:basis.source};
  build.input={project:null,modelId:prefix+'-analysis',name:w.project.name+' · 选定梁柱分析',basis,...Object.fromEntries(CONDITION_FIELDS.map(f=>[f.key,null])),assumptions:[...LIMITATIONS]};
  build.bindings.push(...CONDITION_FIELDS.map(f=>({targetPath:[f.key],source:{kind:'parameter',id:parameterId(prefix,f.key)},targetUnit:f.unit})));
  // Validate a fully specified model with the existing builder. Missing conditions
  // remain explicit and are handled by the existing dependency executor.
  if(parameters.every(p=>p.status!=='missing')){
    const checked=await buildStructuralModelFromBim({...build.input,...values,project:w.project});
    if(checked.status==='requires-correction')throw new TypeError('分析条件需要修正：'+checked.issues.filter(i=>i.severity==='error').map(i=>i.message).join('；'));
  }
  const solve=createProductionTask('structure.frame3d.combinations',{taskId:fresh.taskIds.solve,project:w.project});
  solve.title='当前项目梁柱：工况求解、内力与计算书';solve.objectIds=[...objectIds];solve.basis={...build.basis};solve.input={model:null};
  solve.dependsOn=[build.id];solve.bindings=[{targetPath:['model'],source:{kind:'task',id:build.id,path:['results','model'],unit:'frame3d-model'},targetUnit:'frame3d-model'}];
  w.parameters.push(...parameters);w.tasks.push(build,solve);
  w.sources.push({id:sourceId,name:'结构任务模型来源 · '+w.project.name,format:'tensorarchitect-building',version:String(w.project.revision),sha256:fresh.project.sha256,status:'selected',note:'本工作区当前 BIM 的完整摘要；只承诺预览中选定梁柱的轴线关联，未确定整个结构体系。'});
  if(!w.requiredDisciplines.includes('structure'))w.requiredDisciplines.push('structure');
  w.revision++;
  return normalizeDesignProduction(w);
}


/** Full live structural-object inventory bound to the exact project and preview.
 * This is an object/source map only: object presence never implies structural role,
 * expected framing, connectivity, support, load path, or engineering acceptance.
 */
export async function buildStructuralObjectMap(workspace,preview){
  checkJSON(preview);
  const w=normalizeDesignProduction(workspace),p=w.project;
  if(!p)throw new TypeError('当前工程尚未关联 BIM 模型；不能建立结构对象映射。');
  if(preview?.format!==FORMAT||preview.schemaVersion!==1||!preview.project||!preview.selection||
     !Array.isArray(preview.selection.objectIds)||!Array.isArray(preview.candidates)||!Array.isArray(preview.unsupported))
    throw new TypeError('结构预览格式无效；请重新生成预览。');
  const {previewSHA256,...payload}=preview;
  if(typeof previewSHA256!=='string'||await hashJSON(payload)!==previewSHA256)
    throw new TypeError('结构预览摘要不匹配；拒绝建立对象映射。');
  const fresh=await previewStructuralWorkflow(w,{objectIds:preview.selection.objectIds});
  if(fresh.previewSHA256!==previewSHA256||fresh.project.sha256!==preview.project.sha256||
     fresh.project.revision!==preview.project.revision)
    throw new TypeError('BIM 或结构预览已变更；请重建预览和对象映射。');
  const structuralCategories=new Set(['beam','column','wall','slab','roof','foundation']);
  const all=listBimObjects(p).filter(o=>structuralCategories.has(o.category));
  const candidates=new Map(preview.candidates.map(c=>[c.objectId,c]));
  const unsupported=new Map(preview.unsupported.map(o=>[o.objectId,o]));
  const memberIds=new Map();
  for(const m of preview.geometryDraft?.memberAssignments??[]){
    if(!memberIds.has(m.objectId))memberIds.set(m.objectId,[]);
    memberIds.get(m.objectId).push(m.id);
  }
  const selected=new Set(preview.selection.objectIds);
  const objects=[];
  for(const o of all){
    const candidate=candidates.get(o.id),excluded=unsupported.get(o.id);
    const demolished=o.phase==='demolished';
    const analysisStatus=demolished?'excluded-demolished':candidate?'candidate-geometry-only':
      (['beam','column'].includes(o.category)&&!selected.has(o.id))?'not-selected':
      excluded?'unsupported-or-excluded':selected.has(o.id)?'selected-without-supported-axis':'not-selected';
    const geometrySupported=!!candidate;
    objects.push({
      objectId:o.id,name:o.name,category:o.category,levelId:o.levelId,
      source:o.source,phase:o.phase,geometryKind:o.geometry?.kind??null,
      geometrySupported,analysisStatus,analysisMemberIds:(memberIds.get(o.id)??[]).slice().sort(),
      exclusionReason:excluded?.reason??(demolished?'对象已拆除':candidate?'':selected.has(o.id)?'选定对象未形成受支持的梁柱轴线':'本次未选定；不代表可从整体结构中忽略'),
      objectSHA256:await hashJSON({id:o.id,category:o.category,levelId:o.levelId,source:o.source,phase:o.phase,geometry:o.geometry??null,properties:o.properties??[]}),
      connectivityEvidence:'not-provided',supportEvidence:'not-provided'
    });
  }
  objects.sort((a,b)=>a.levelId.localeCompare(b.levelId)||a.category.localeCompare(b.category)||a.objectId.localeCompare(b.objectId));
  const floorIds=[...new Set([...p.levels.map(l=>l.id),...objects.map(o=>o.levelId)])].sort();
  const floors=floorIds.map(levelId=>{
    const rows=objects.filter(o=>o.levelId===levelId);
    return {levelId,objectIds:rows.map(o=>o.objectId),counts:Object.fromEntries([...structuralCategories].map(category=>[category,rows.filter(o=>o.category===category).length])),
      candidateObjectIds:rows.filter(o=>o.geometrySupported).map(o=>o.objectId),
      unresolvedObjectIds:rows.filter(o=>!o.geometrySupported&&o.phase!=='demolished').map(o=>o.objectId)};
  });
  const body={format:'tensorarchitect-bim-structural-object-map',schemaVersion:1,
    project:{id:p.id,revision:p.revision,sha256:preview.project.sha256},
    previewSHA256,selectionObjectIds:[...selected].sort(),floors,objects,
    coverage:{liveStructuralObjects:objects.filter(o=>o.phase!=='demolished').length,
      candidateGeometryObjects:objects.filter(o=>o.geometrySupported).length,
      unsupportedOrUnselectedObjects:objects.filter(o=>!o.geometrySupported&&o.phase!=='demolished').length,
      demolishedObjects:objects.filter(o=>o.phase==='demolished').length,
      byCategory:Object.fromEntries([...structuralCategories].map(category=>[category,objects.filter(o=>o.category===category).length]))},
    missingEvidence:{expectedBeamAxes:'not-provided',explicitConnections:'not-provided',supportDOFs:'not-provided',
      loadPath:'not-provided',materialAndEffectiveSection:'not-provided'},
    engineeringApproved:false,readyForSolver:false,readyForConstruction:false,
    limitations:[
      '该清单逐对象绑定当前 BIM，不代表对象的结构角色已获确认。',
      '没有来源明确的预期梁轴/网格时，不自动判定缺梁；没有显式连接和支承记录时，不推断连接、刚接或支承。',
      '墙、板、屋面和基础即使存在，也不据此认定其承重属性、刚度、荷载传递或分析覆盖。',
      '候选轴线仅复用现有预览能力；本回执不新增求解器、不替代 #334/#449 耦合分析，也不构成工程批准。'
    ]};
  return {...body,mapSHA256:await hashJSON(body)};
}

/** One immutable receipt for the same BIM inventory and explicit floor-topology review.
 * Reuses the existing audit; caller-supplied connections, supports and expected spans
 * remain mandatory evidence. No physical connection or missing member is inferred.
 */
export async function buildStructuralObjectConnectivityReview(workspace,preview,objectMap,auditInput){
  checkJSON(preview);checkJSON(objectMap);checkJSON(auditInput);
  plain(objectMap,['format','schemaVersion','project','previewSHA256','selectionObjectIds','floors','objects','coverage','missingEvidence','engineeringApproved','readyForSolver','readyForConstruction','limitations','mapSHA256'],'结构对象映射');
  const {mapSHA256,...mapPayload}=objectMap;
  if(objectMap.format!=='tensorarchitect-bim-structural-object-map'||objectMap.schemaVersion!==1||
     typeof mapSHA256!=='string'||await hashJSON(mapPayload)!==mapSHA256)
    throw new TypeError('结构对象映射摘要不匹配；拒绝生成联合审查。');
  const w=normalizeDesignProduction(workspace);
  const freshPreview=await previewStructuralWorkflow(w,{objectIds:preview?.selection?.objectIds});
  if(freshPreview.previewSHA256!==preview.previewSHA256)
    throw new TypeError('BIM 或结构预览已变更；请重建联合审查。');
  const freshMap=await buildStructuralObjectMap(w,freshPreview);
  if(freshMap.mapSHA256!==mapSHA256||freshMap.project.id!==objectMap.project.id||
     freshMap.project.revision!==objectMap.project.revision||freshMap.project.sha256!==objectMap.project.sha256)
    throw new TypeError('结构对象映射与当前 BIM 修订不一致；请重建联合审查。');
  const receiving=await buildFloorConnectionReceiving(freshPreview,auditInput,freshPreview.project.sha256);
  const byId=new Map(freshMap.objects.map(o=>[o.objectId,o]));
  for(const item of receiving.objects){
    const mapped=byId.get(item.objectId);
    if(!mapped||mapped.levelId!==item.levelId||mapped.category!==item.category)
      throw new TypeError('连接审查对象不属于同版 BIM 结构对象映射：'+item.objectId);
  }
  const body={
    format:'tensorarchitect-bim-structural-connectivity-review',
    schemaVersion:1,
    project:{...freshMap.project},
    previewSHA256:freshPreview.previewSHA256,
    objectMapSHA256:freshMap.mapSHA256,
    connectivityReceivingSHA256:receiving.receivingSHA256,
    floors:freshMap.floors,
    objects:freshMap.objects,
    connectivity:receiving,
    coverage:{...freshMap.coverage,reviewedMembers:receiving.objects.length,
      unresolvedDofs:receiving.unresolvedDofs.length,interiorContacts:receiving.interiorContacts.length,
      explicitExpectedBeamCount:auditInput.expectedBeams.length},
    engineeringApproved:false,readyForSolver:false,readyForConstruction:false,
    limitations:[
      '对象清单与拓扑审查绑定同一项目修订、模型摘要和预览摘要；任何变更均须重建。',
      '连接、支承自由度和预期梁轴只采用调用方显式来源；缺少预期集时不判定缺梁，缺少支承记录时保留未确认。',
      '该联合回执不证明墙板基础耦合、整体刚度/稳定、荷载路径、规范符合或真实工程接收。'
    ]
  };
  return {...body,reviewSHA256:await hashJSON(body)};
}
