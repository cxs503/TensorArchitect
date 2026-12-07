/** Frozen-brief, executable design missions for the canonical BIM kernel.
 * Model output is a bounded plan, never geometry or a claim that a check passed.
 * All functions are synchronous, serializable and independent of browser/server.
 */
import {normalizeBuildingProject,buildingProjectKey,generateBuildingLayout,analyzeBuildingProject} from './building-project.js';
import {BUILDING_AREA_POLICY,measureBuildingAreaQuality} from './building-area-policy.js';
import {inspectMissionExteriorWindows,inspectMissionConnectivity,repairMissionGeometry} from './design-mission-geometry.js';

export const MISSION_CORE_VERSION='1.0.0';
export const MISSION_STRATEGIES=Object.freeze(['horizontal','vertical','perimeter']);
export const MISSION_PLAN_SCHEMA=Object.freeze({
  type:'object',additionalProperties:false,required:['version','intent','candidates'],properties:{
    version:{const:1},intent:{type:'string',maxLength:3000},candidates:{type:'array',minItems:3,maxItems:3,items:{
      type:'object',additionalProperties:false,required:['id','name','summary','strategy','corridorWidth','programOrder','roomWeights'],properties:{
        id:{type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]*$',maxLength:60},name:{type:'string',minLength:1,maxLength:120},summary:{type:'string',maxLength:1000},strategy:{enum:[...MISSION_STRATEGIES]},corridorWidth:{type:'number',minimum:1.2,maximum:4.5},programOrder:{type:'array',maxItems:100,items:{type:'string'}},roomWeights:{type:'object',additionalProperties:{type:'number',minimum:.65,maximum:1.5}}
      }
    }}
  }
});
export const MISSION_FEEDBACK_SCHEMA=Object.freeze({type:'object',additionalProperties:false,required:['intent','changes'],properties:{intent:{type:'string',maxLength:3000},changes:{type:'object',additionalProperties:false,properties:{corridorWidth:{type:'number',minimum:1.2,maximum:4.5},programOrder:{type:'array',maxItems:100,items:{type:'string'}},roomWeights:{type:'object',additionalProperties:{type:'number',minimum:.65,maximum:1.5}}}}}});
const clone=v=>structuredClone(v),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),round=n=>Math.round(n*1e6)/1e6;
const collections=['buildings','levels','spaces','walls','openings'];
const controlled=['id','units','schemaVersion','site','buildings','levels','program','constraints','brief','designProfile','bim'];
function plain(v,label){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+' 必须是普通对象');return v;}
function keys(v,allowed,label){plain(v,label);for(const k of Object.keys(v))if(!allowed.includes(k))throw new TypeError(label+' 不允许字段 '+k);}
function text(v,label,max,empty=false){if(typeof v!=='string'||v.length>max||(!empty&&!v.trim()))throw new TypeError(label+' 文本无效');return v.trim();}
function num(v,label,min,max){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(label+' 必须在 '+min+'–'+max+' 范围内');return v;}
function deepFreeze(v){if(v&&typeof v==='object'){Object.freeze(v);for(const item of Object.values(v))deepFreeze(item);}return v;}
/** A deterministic change fingerprint, not an authentication/security signature. */
export function missionFingerprint(value){
  const canonical=v=>v===undefined?'null':v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
  const source=canonical(value);let a=2166136261,b=2246822519;for(let i=0;i<source.length;i++){a=Math.imul(a^source.charCodeAt(i),16777619);b=Math.imul(b^source.charCodeAt(i),3266489917);}return 'mission-v1:'+source.length+':'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}

export function normalizeMissionBrief(input=''){
  if(typeof input==='string')return {intent:text(input,'任务意图',6000,true)};
  keys(input,['intent'],'任务意图');return {intent:text(input.intent??'','任务意图',6000,true)};
}

function captureLocks(project){
  const buildings=new Set(project.buildings.filter(b=>b.locked).map(b=>b.id)),levels=new Set(project.levels.filter(l=>l.locked||buildings.has(l.buildingId)).map(l=>l.id)),walls=new Set(project.walls.filter(w=>w.locked||levels.has(w.levelId)).map(w=>w.id));
  const records=[];
  for(const collection of collections)for(const object of project[collection])if(object.locked||(collection==='levels'&&buildings.has(object.buildingId))||levels.has(object.levelId)||walls.has(object.wallId))records.push({collection,object:clone(object)});
  for(const opening of project.openings.filter(o=>o.locked)){const wall=project.walls.find(w=>w.id===opening.wallId);if(!records.some(v=>v.collection==='walls'&&v.object.id===wall.id))records.push({collection:'walls',object:clone(wall)});}
  return {records,buildingIds:[...buildings],levelIds:[...levels],wallIds:[...walls],ids:collections.flatMap(collection=>project[collection].map(object=>object.id))};
}

/** This snapshot is independent of the LLM. Program targets can never be relaxed. */
export function createMissionRequirements(input,brief=''){
  const project=normalizeBuildingProject(input),instructional=project.program.filter(p=>/class|specialist|classroom|教室|教学班|专用教学|普通教学/.test(p.id+' '+p.name));
  const windowPrograms=instructional.length?instructional:project.program.filter(p=>!['service','storage','stair','lift','circulation'].includes(p.kind));
  const protectedInputs=Object.fromEntries(controlled.filter(k=>project[k]!==undefined).map(k=>[k,clone(project[k])]));
  const requirements={version:1,source:{projectId:project.id,revision:project.revision,key:buildingProjectKey(project)},brief:normalizeMissionBrief(brief),protectedInputs,locks:captureLocks(project),criteria:{directExteriorWindowProgramIds:windowPrograms.map(p=>p.id),indoorBuildingConnection:true,targetAreaTolerancePercent:BUILDING_AREA_POLICY.areaTolerancePercent},scope:{geometry:'rectangular canonical spaces, walls, openings and derived stairs',site:'project input; actual survey and planning approvals not established',directExteriorWindow:'A real hosted window with at least 0.2 m exposed horizontal opening; this is a topology check, not daylight or ventilation approval',indoorConnection:'A continuous graph of circulation/lobby/stair/lift spaces, hosted doors, matched doors at touching wings, and actually derived stairs',generalFeasibility:'Bounded orthogonal search; failure is not proof that architectural design is impossible'}};
  requirements.hash=missionFingerprint(requirements);return deepFreeze(requirements);
}
function validateRequirements(requirements){
  plain(requirements,'冻结要求');if(requirements.version!==1||!requirements.source||!requirements.protectedInputs||!requirements.criteria)throw new TypeError('冻结要求格式无效');
  const copy={...requirements};delete copy.hash;if(missionFingerprint(copy)!==requirements.hash)throw new RangeError('冻结任务书已被修改，须从明确确认的新需求重新建立任务');return requirements;
}
function parameterSet(input,project){
  keys(input,['strategy','corridorWidth','programOrder','roomWeights'],'候选参数');
  if(!MISSION_STRATEGIES.includes(input.strategy))throw new RangeError('仅支持 horizontal / vertical / perimeter 空间组织');
  const corridorWidth=num(input.corridorWidth,'走道净宽',Math.max(1.2,project.constraints.minCorridorWidth),4.5),programOrder=input.programOrder,roomWeights=input.roomWeights;
  if(!Array.isArray(programOrder)||programOrder.length!==project.program.length||new Set(programOrder).size!==project.program.length||programOrder.some(id=>!project.program.some(p=>p.id===id)))throw new RangeError('programOrder 必须恰好包含原任务书各 programId 一次');
  plain(roomWeights,'房间比例权重');for(const [id,value] of Object.entries(roomWeights)){if(!project.program.some(p=>p.id===id))throw new RangeError('未知空间需求 '+id);num(value,'房间比例权重',.65,1.5);}
  return {strategy:input.strategy,corridorWidth,programOrder:[...programOrder],roomWeights:{...roomWeights}};
}
export function normalizeMissionPlan(input,projectInput){
  const project=normalizeBuildingProject(projectInput);keys(input,['version','intent','candidates'],'设计规划');if(input.version!==1)throw new RangeError('设计规划版本必须为 1');
  if(!Array.isArray(input.candidates)||input.candidates.length!==3)throw new RangeError('本轮必须规划三个候选');
  const candidates=input.candidates.map(item=>{keys(item,['id','name','summary','strategy','corridorWidth','programOrder','roomWeights'],'候选规划');const id=text(item.id,'候选 ID',60);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(id))throw new TypeError('候选 ID 无效');return {id,name:text(item.name,'候选名称',120),summary:text(item.summary,'候选意图',1000,true),...parameterSet({strategy:item.strategy,corridorWidth:item.corridorWidth,programOrder:item.programOrder,roomWeights:item.roomWeights},project)};});
  if(new Set(candidates.map(v=>v.id)).size!==3||new Set(candidates.map(v=>v.strategy)).size!==3)throw new RangeError('候选 ID 必须唯一，并分别使用三种真实空间组织');
  return {version:1,intent:text(input.intent,'任务规划意图',3000,true),candidates};
}

function check(code,title,status,message,objectIds=[],evidence){return {id:code+':'+objectIds.join(':'),code,title,status,message,objectIds,source:'design-mission',...(evidence===undefined?{}:{evidence})};}
function requirementDifferences(project,requirements){
  const differences=[];
  for(const field of controlled)if(!same(project[field],requirements.protectedInputs[field]))differences.push({field,reason:'frozen-control-changed'});
  for(const record of requirements.locks.records)if(!same(project[record.collection].find(v=>v.id===record.object.id),record.object))differences.push({field:record.collection,objectId:record.object.id,reason:'locked-object-changed'});
  const existing=new Set(requirements.locks.ids);
  for(const collection of collections)for(const object of project[collection])if(!existing.has(object.id)&&(requirements.locks.levelIds.includes(object.levelId)||requirements.locks.wallIds.includes(object.wallId)||(collection==='levels'&&requirements.locks.buildingIds.includes(object.buildingId))))differences.push({field:collection,objectId:object.id,reason:'addition-inside-locked-parent'});
  return differences;
}
function aggregate(evaluation){const counts={pass:0,fail:0,unknown:0};for(const item of evaluation.checks)counts[item.status]++;return {...evaluation,counts,status:counts.fail?'requires-review':'ready-for-review',engineeringApproved:false};}

/** Each result comes from current geometry; no model-provided score is trusted. */
export function evaluateMissionCandidate(candidateOrProject,requirements){
  validateRequirements(requirements);
  const input=candidateOrProject?.format?candidateOrProject:candidateOrProject?.project;
  if(!input)return {status:'blocked',executed:false,engineeringApproved:false,sourceKey:null,checks:[check('generation-unavailable','候选尚未生成','unknown',candidateOrProject?.blockedReason??'没有可验证的项目模型')],metrics:null,counts:{pass:0,fail:0,unknown:1},requirementsHash:requirements.hash};
  let project;
  try{project=normalizeBuildingProject(input);}catch(error){return {status:'blocked',executed:true,engineeringApproved:false,sourceKey:null,checks:[check('canonical-model','项目模型有效性','fail',error.message)],metrics:null,counts:{pass:0,fail:1,unknown:0},requirementsHash:requirements.hash};}
  const differences=requirementDifferences(project,requirements),native=analyzeBuildingProject(project),windows=inspectMissionExteriorWindows(project,requirements.criteria.directExteriorWindowProgramIds),connectivity=inspectMissionConnectivity(project),areaQuality=measureBuildingAreaQuality(project);
  const checks=[check('frozen-requirements','原任务书与锁定对象保持',differences.length?'fail':'pass',differences.length?'候选改变冻结控制输入或锁定对象':'场地、建筑包络、楼层、数量、目标与最低面积、阈值和锁定对象均保持',differences.map(v=>v.objectId??v.field),differences)];
  if(candidateOrProject?.project&&candidateOrProject.source&&(candidateOrProject.source.key!==requirements.source.key||candidateOrProject.source.revision!==requirements.source.revision||candidateOrProject.source.requirementsHash!==requirements.hash))checks.push(check('candidate-lineage','候选源版本','fail','候选来源与当前冻结任务书不一致，不能沿用旧结果'));
  checks.push(...native.checks.map(v=>({...v,status:v.status==='pass'||v.status==='fail'?v.status:'unknown',originalStatus:v.status})));
  for(const result of windows)checks.push(check('direct-exterior-window','教学空间直接外窗',result.status,result.status==='pass'?'存在贴合该房间边界、未被邻翼遮挡的真实窗洞；未证明采光或通风达标':'未找到通向室外的实际窗洞；标为 external 的墙或被邻翼封堵的窗不能作为通过依据',[result.spaceId],result));
  checks.push(check('indoor-wing-connection','教学翼室内连通',connectivity.connectedBuildingCount===project.buildings.length?'pass':'fail',connectivity.connectedBuildingCount===project.buildings.length?'全部楼栋通过已建模公共空间、门洞与楼梯形成室内通路；未核算消防疏散':'最大公共通行连通分量覆盖 '+connectivity.connectedBuildingCount+' / '+project.buildings.length+' 栋；贴邻轮廓和室外路径不能代替室内连接',project.buildings.map(b=>b.id),{components:connectivity.components,pairedPortals:connectivity.pairedPortals}));
  checks.push(check('actual-exterior-access','真实室外出入口可达性',connectivity.inaccessibleProgramSpaceIds.length?'fail':'pass',connectivity.inaccessibleProgramSpaceIds.length?'部分需求空间没有经真实门洞和楼梯到达室外的路径；被邻翼封堵的外门未计作出口':'所有需求空间都可经实际门洞和已派生楼梯到达室外；未核算疏散距离、消防或无障碍',connectivity.inaccessibleProgramSpaceIds,{blockedExteriorDoors:connectivity.blockedExteriorDoors,exteriorExitSpaceIds:connectivity.exteriorExitSpaceIds}));
  checks.push(check('quantitative-daylight','定量采光与日照','unknown','尚未执行带气象、朝向、遮挡、玻璃参数和室内传感点的定量计算；外窗检查不代表采光合规'));
  checks.push(check('simulation-energy','能耗与热环境','unknown','尚未提交天气、使用时段、围护构造、设备与热环境求解任务'));
  const programs=native.programs??areaQuality.programs;
  const metrics={...native.summary,programCount:project.spaces.filter(s=>s.programId).length,requiredProgramCount:requirements.protectedInputs.program.reduce((n,p)=>n+p.count,0),teachingRoomCount:windows.length,requiredTeachingRoomCount:requirements.protectedInputs.program.filter(p=>requirements.criteria.directExteriorWindowProgramIds.includes(p.id)).reduce((n,p)=>n+p.count,0),missingExteriorWindowCount:windows.filter(v=>v.status==='fail').length,connectedBuildingCount:connectivity.connectedBuildingCount,requiredBuildingCount:project.buildings.length,inaccessibleProgramSpaceCount:connectivity.inaccessibleProgramSpaceIds.length,unassignedArea:round(areaQuality.unassignedAreaM2),reserveArea:round(areaQuality.reserveAreaM2),stairConnectionCount:connectivity.stairConnectionCount,programs,units:{area:'m2',length:'m'}};
  return aggregate({executed:true,sourceKey:buildingProjectKey(project),requirementsHash:requirements.hash,checks,metrics,evidence:{windows,connectivity,areaQuality},scope:clone(requirements.scope)});
}

function changeSummary(before,after){
  const result={};for(const collection of collections){const a=new Map(before[collection].map(v=>[v.id,v])),b=new Map(after[collection].map(v=>[v.id,v]));result[collection]={added:[...b.keys()].filter(id=>!a.has(id)),removed:[...a.keys()].filter(id=>!b.has(id)),modified:[...b.keys()].filter(id=>a.has(id)&&!same(a.get(id),b.get(id)))};}return result;
}
function evaluated(candidate,requirements){const evaluation=evaluateMissionCandidate(candidate,requirements);return {...candidate,status:evaluation.status,checks:evaluation.checks,metrics:evaluation.metrics,evaluation};}
function executionRecord(candidate,project,record){
  // The candidate retains complete history even if the existing project already
  // uses all 30 portable run slots; existing evidence is never truncated.
  const {sourceKey:inputProjectKey,...details}=record;
  if(project.designRuns.length<30)project.designRuns.push({kind:'design-mission',kernelVersion:MISSION_CORE_VERSION,candidateId:candidate.id,sourceRevision:candidate.source.revision,sourceKey:candidate.source.key,inputProjectKey:inputProjectKey??candidate.source.key,requirementsHash:candidate.source.requirementsHash,planner:clone(candidate.source.planner),...details});
  return normalizeBuildingProject(project);
}

function prepareGeneration(input,planInput,requirements){
  const project=normalizeBuildingProject(input),frozen=requirements??createMissionRequirements(project,planInput?.intent??'');validateRequirements(frozen);
  if(frozen.source.key!==buildingProjectKey(project)||frozen.source.revision!==project.revision)throw new RangeError('设计任务起点已过期，请使用冻结的源版本重新建立任务');
  const plan=normalizeMissionPlan(planInput,project),planHash=missionFingerprint(plan);
  return {project,frozen,plan,planHash};
}
function generateOne({project,frozen,planHash},item,planner){
    const {id,name,summary,...parameters}=item;
    const candidate={id,name,summary,strategy:parameters.strategy,parameters,project:null,status:'blocked',source:{projectId:project.id,revision:project.revision,key:frozen.source.key,requirementsHash:frozen.hash,planner:planner?clone(planner):{kind:'bounded-executor',modelCallRecorded:false},planHash},changes:[],history:[]};
    try{
      if(project.bim?.authoring&&['spaces','walls','openings','slabs','roofs'].some(k=>(project.bim.authoring[k]?.length??0)>0))throw new RangeError('当前任务执行器只重构正交空间模型；含自由平面实体的项目需要保留宿主关系的专用规划执行器，未清除或替换原实体');
      const output=generateBuildingLayout(project,parameters),changes=changeSummary(project,output);
      candidate.changes.push({op:'generate-layout',executor:'orthogonal-target-fit-v1',parameters:clone(parameters),objects:changes});
      candidate.history.push({step:'generate',executed:true,sourceKey:candidate.source.key,outputRevision:output.revision,operations:clone(candidate.changes)});
      candidate.project=executionRecord(candidate,output,{operation:'generate-layout',executed:true,parameters:clone(parameters),planHash});
      return evaluated(candidate,frozen);
    }catch(error){candidate.blockedReason=error.message;candidate.history.push({step:'generate',executed:true,status:'failed',error:error.message,diagnostics:clone(error.diagnostics??[])});return evaluated(candidate,frozen);}
}

export function createMissionCandidates(input,planInput,{requirements,planner}={}){
  const prepared=prepareGeneration(input,planInput,requirements);
  return prepared.plan.candidates.map(item=>generateOne(prepared,item,planner));
}

/** A durable workflow can checkpoint each actual candidate independently. */
export function createMissionCandidate(input,planInput,candidateId,{requirements,planner}={}){
  const prepared=prepareGeneration(input,planInput,requirements),item=prepared.plan.candidates.find(v=>v.id===candidateId);
  if(!item)throw new RangeError('候选规划不存在 '+candidateId);
  return generateOne(prepared,item,planner);
}

function assertCandidate(candidate,requirements,expectedSourceKey){
  validateRequirements(requirements);plain(candidate,'候选');
  if(candidate.source?.key!==requirements.source.key||candidate.source?.revision!==requirements.source.revision||candidate.source?.requirementsHash!==requirements.hash)throw new RangeError('候选不是当前冻结任务书与源版本的产物');
  if(expectedSourceKey!==undefined&&expectedSourceKey!==candidate.source.key)throw new RangeError('任务源版本已经变化，拒绝应用过期候选');
  if(!candidate.project)throw new RangeError('候选没有可编辑的模型：'+(candidate.blockedReason??'生成尚未完成'));
  const project=normalizeBuildingProject(candidate.project);if(requirementDifferences(project,requirements).length)throw new RangeError('候选已修改原任务书或锁定对象，拒绝继续');
  return project;
}
function failureVector(evaluation){return [evaluation.checks.filter(v=>v.status==='fail'&&!['direct-exterior-window','indoor-wing-connection','actual-exterior-access'].includes(v.code)).length,evaluation.metrics?.inaccessibleProgramSpaceCount??1e9,evaluation.metrics?.missingExteriorWindowCount??1e9,(evaluation.metrics?.requiredBuildingCount??0)-(evaluation.metrics?.connectedBuildingCount??0)];}
function better(a,b){const av=failureVector(a),bv=failureVector(b);for(let i=0;i<av.length;i++){if(av[i]<bv[i])return true;if(av[i]>bv[i])return false;}return false;}

/** Repair attempts are accepted only after fresh checks improve actual failures. */
export function repairMissionCandidate(candidateInput,requirements,{expectedSourceKey,maxPasses=1}={}){
  num(maxPasses,'修复轮次',1,3);if(!Number.isInteger(maxPasses))throw new RangeError('修复轮次须为整数');
  const source=assertCandidate(candidateInput,requirements,expectedSourceKey);let candidate=evaluated(clone(candidateInput),requirements),project=source;
  for(let pass=0;pass<maxPasses;pass++){
    const before=candidate.evaluation,beforeKey=buildingProjectKey(project),repair=repairMissionGeometry(project,requirements.criteria.directExteriorWindowProgramIds);
    const after=evaluateMissionCandidate(repair.project,requirements),accepted=repair.operations.length>0&&better(after,before)&&!after.checks.some(v=>v.code==='frozen-requirements'&&v.status==='fail');
    const history={step:'repair',pass:pass+1,executed:true,sourceKey:beforeKey,sourceRevision:project.revision,operationCount:repair.operations.length,accepted,operations:clone(repair.operations),unresolved:repair.unresolved,before:{counts:before.counts,metrics:before.metrics},after:{counts:after.counts,metrics:after.metrics},status:accepted?'improved':repair.operations.length?'rejected-no-improvement':'no-applicable-local-repair'};
    candidate.history.push(history);
    if(!accepted)break;
    project=executionRecord(candidate,repair.project,{operation:'repair',executed:true,accepted:true,sourceKey:beforeKey,inputProjectRevision:project.revision,operations:clone(repair.operations),remainingFailedChecks:after.counts.fail});
    candidate.project=project;candidate.changes.push(...repair.operations);candidate=evaluated(candidate,requirements);
    if(!candidate.evaluation.counts.fail)break;
  }
  candidate=evaluated(candidate,requirements);candidate.repair={executed:true,accepted: candidate.history.some(v=>v.step==='repair'&&v.accepted),remainingFailedChecks:candidate.evaluation.counts.fail,remainingUnknownChecks:candidate.evaluation.counts.unknown,scope:'Only add genuine hosted exterior windows or paired same-level circulation doors; no room count, area, envelope, threshold or lock is relaxed'};
  return candidate;
}

/** A model translates feedback to these typed adjustments; plain text is not
 * interpreted by guessed keyword rules or treated as an executed AI operation. */
export function applyMissionFeedback(candidateInput,feedback,requirements,{expectedSourceKey}={}){
  const before=assertCandidate(candidateInput,requirements,expectedSourceKey);keys(feedback,['intent','changes'],'反馈');text(feedback.intent,'反馈意图',3000,true);keys(feedback.changes,['corridorWidth','programOrder','roomWeights'],'反馈参数');
  if(!Object.keys(feedback.changes).length)throw new RangeError('反馈没有可执行的受限参数调整');
  const parameters=parameterSet({...candidateInput.parameters,...feedback.changes},before),candidate=clone(candidateInput),sourceKey=buildingProjectKey(before);
  try{
    const project=generateBuildingLayout(before,parameters),objects=changeSummary(before,project);candidate.parameters=parameters;
    candidate.changes.push({op:'feedback-layout',intent:feedback.intent,parameters:clone(parameters),objects});
    candidate.history.push({step:'feedback',executed:true,status:'generated',sourceKey,sourceRevision:before.revision,feedback:clone(feedback),outputRevision:project.revision});
    candidate.project=executionRecord(candidate,project,{operation:'feedback-layout',executed:true,sourceKey,inputProjectRevision:before.revision,intent:feedback.intent,parameters:clone(parameters)});
    return evaluated(candidate,requirements);
  }catch(error){candidate.history.push({step:'feedback',executed:true,status:'failed',sourceKey,feedback:clone(feedback),error:error.message});candidate.feedbackError=error.message;return evaluated(candidate,requirements);}
}

/** The editable candidate can be inspected with failures, but adoption requires
 * actual pilot criteria to pass and an unchanged source. Unknown professional
 * checks remain visible and engineeringApproved is never inferred. */
export function adoptMissionCandidate(sourceInput,candidate,requirements){
  const source=normalizeBuildingProject(sourceInput),key=buildingProjectKey(source);if(key!==requirements.source.key||source.revision!==requirements.source.revision)throw new RangeError('源项目已变化，候选已经过期；请基于当前版本重新规划');
  const output=assertCandidate(candidate,requirements,key),evaluation=evaluateMissionCandidate(output,requirements);if(evaluation.counts.fail)throw new RangeError('候选仍有 '+evaluation.counts.fail+' 项实际失败检查，不能作为已验收方案采纳');
  output.revision=Math.max(source.revision,output.revision)+1;output.provenance.geometryReviewed=false;return normalizeBuildingProject(output);
}
