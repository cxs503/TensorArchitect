/** Model proposals execute through the same transactional kernels as human edits. */
import {normalizeBuildingProject, buildingProjectKey} from './building-project.js';
import {applyBimCommands, listBimObjects, bimQuantities, runBimChecks, compareBimProjects} from './bim-model.js';
import {applyAuthoringCommands} from './bim-authoring-commands.js';
import {applyEngineeringCommands, engineeringReport} from './bim-engineering.js';

const clone = value => structuredClone(value);
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype,null].includes(Object.getPrototypeOf(value));
const text = (value,name,max) => {if(typeof value !== 'string'||!value.trim()||value.length>max)throw new TypeError(name+' 无效');return value.trim();};
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export const BIM_AGENT_VERSION = '1.0.0';
export const BIM_AGENT_TOOLS = Object.freeze([
  {name:'model',description:'BIM 实体、材料、构件类型、系统和属性分配；沿用 applyBimCommands 的 add/update/remove 契约。',collections:['elements','materials','types','systems','assignments']},
  {name:'authoring',description:'轴网、节点、自由墙、宿主门窗、多边形空间和楼板；add/update/remove 或 setLevel。',collections:['grids','nodes','walls','openings','rooms','slabs']},
  {name:'engineering',description:'尚未配置的分析可建立明确输入；已有分析的荷载、边界、材料截面假设与来源记录受保护。施工任务和费用可使用 upsert/remove/replace。',collections:['mep.nodes','mep.edges','structure.nodes','structure.members','structure.materials','structure.sections','structure.loads','lifecycle.tasks','lifecycle.costItems','lifecycle.assets']},
]);

export function normalizeBimAgentActions(input) {
  if(!Array.isArray(input)||!input.length||input.length>60)throw new RangeError('一次设计修改需要 1–60 项工具操作');
  const bytes = new TextEncoder().encode(JSON.stringify(input)).byteLength;
  if(bytes>150000)throw new RangeError('设计修改超过 150 kB');
  return input.map((item,index)=>{
    if(!plain(item)||Object.keys(item).some(k=>!['tool','arguments','reason'].includes(k)))throw new TypeError('工具操作 '+index+' 字段无效');
    const spec=BIM_AGENT_TOOLS.find(t=>t.name===item.tool);if(!spec)throw new TypeError('未知 BIM 工具 '+item.tool);
    const args=typeof item.arguments==='string'?JSON.parse(item.arguments):clone(item.arguments);
    if(!plain(args))throw new TypeError('工具参数必须是 JSON 对象');
    if(args.changes&&Object.hasOwn(args.changes,'locked')||args.value&&args.value.locked===false&&args.op!=='add'&&item.tool!=='engineering')throw new RangeError('AI 不能改变对象锁定状态');
    if(args.changes?.phase==='demolished'||args.value?.phase==='demolished')throw new RangeError('AI 不得把对象设为拆除阶段来移出检查范围；请由操作者在手动面板明确处理');
    if(item.tool==='engineering'){
      if(!['upsert','remove','replace'].includes(args.op))throw new RangeError('不支持的专业工具操作');
      if(args.op==='replace'&&!['mep','structure','lifecycle'].includes(args.section))throw new RangeError('AI 不得修改信息验收规则');
      if(args.op!=='replace'&&!spec.collections.includes(args.collection))throw new RangeError('未知专业对象集合');
    } else if(item.tool==='authoring'&&args.op==='setLevel'){
      if(args.changes&&Object.keys(args.changes).some(k=>!['height','elevation','slabThickness'].includes(k)))throw new RangeError('楼层工具只能修改几何参数');
    } else if(!['add','update','remove'].includes(args.op)||!spec.collections.includes(args.collection))throw new RangeError('AI 不能修改验收阈值、锁定状态或问题结论');
    return {tool:spec.name,arguments:args,reason:text(item.reason,'修改理由',600)};
  });
}

const protectedInputs = project => ({id:project.id,site:project.site,brief:project.brief,program:project.program,constraints:project.constraints,designProfile:project.designProfile,
  clashSettings:project.bim?.settings,rules:project.bim?.engineering?.rules??[],spatial:project.bim?.engineering?.spatial??null,authoringConstraints:project.bim?.authoring?.constraints??[]});

const rows = (values,keys) => (values??[]).map(value=>Object.fromEntries(keys.map(key=>[key,value[key]??null]))).sort((a,b)=>a.id.localeCompare(b.id));
const configured = (value,kind) => kind==='mep'?!!(value?.nodes?.length||value?.edges?.length):!!(value?.nodes?.length||value?.members?.length||value?.loads?.length);
function analysisControls(value,kind){
  if(!value)return null;
  const source={sourceGeometryHash:value.sourceGeometryHash??null,sourceAnalysisHash:value.sourceAnalysisHash??null,assumptions:value.assumptions??[]};
  return kind==='mep'?{...source,fluid:value.fluid,nodes:rows(value.nodes,['id','pressure','demand']),edges:rows(value.edges,['id','model','resistance','roughness','minorLoss','frictionFactor','pumpPressure','enabled'])}:
    {...source,plane:value.plane,nodes:rows(value.nodes,['id','restraints','prescribed']),members:rows(value.members,['id','materialId','sectionId','uniformLoad']),materials:rows(value.materials,['id','E','density']),sections:rows(value.sections,['id','A','I','depth']),loads:rows(value.loads,['id','nodeId','fx','fy','moment'])};
}

function protectExistingModel(before,after){
  const prior=listBimObjects(before),next=new Map(listBimObjects(after).map(o=>[o.id,o]));
  for(const object of prior){const candidate=next.get(object.id);if(!candidate)throw new RangeError('AI 不得移除已有模型对象 '+object.id+'；请由操作者在手动面板明确删除');if(object.phase!=='demolished'&&candidate.phase==='demolished')throw new RangeError('AI 不得通过拆除阶段移出既有对象 '+object.id);}
  for(const kind of ['mep','structure'])if(configured(before.bim?.engineering?.[kind],kind)){
    if(!configured(after.bim?.engineering?.[kind],kind))throw new RangeError('AI 不得清空已配置的 '+kind+' 分析来减少检查');
    if(!equal(analysisControls(before.bim.engineering[kind],kind),analysisControls(after.bim?.engineering?.[kind],kind)))throw new RangeError('AI 不得改写既有 '+kind+' 荷载、支承/压力边界、材料截面假设、阻力输入或来源记录；请由操作者在手动专业面板明确修改');
  }
}

/** Compare actual deterministic reports; existing negative findings stay visible. */
export function bimAgentEngineeringBlockers(before,after){
  if(!after)return [];
  const blockers=[],badAnalysis=new Set(['invalid','failed','not-converged','stale','outdated']);
  for(const kind of ['mep','structure']){
    const previous=before?.[kind],current=after[kind];if(!current)continue;
    if(badAnalysis.has(current.status))blockers.push('修改后的 '+kind+' 分析无效、未收敛或已过期，需要人工复核。');
    if(previous?.converged&&current.status==='not-configured')blockers.push('修改清空了已有 '+kind+' 分析。');
    if(['analytical-overrides','unverified-association'].includes(current.modelAssociation?.status)&&previous?.modelAssociation?.status!==current.modelAssociation.status)blockers.push('修改后的 '+kind+' 分析与源 BIM 几何一致性尚未核实。');
  }
  const infoKey=row=>JSON.stringify([row.ruleId,row.objectId??null,row.requirementIndex??null]);
  const previousInformation=before?.information,information=after.information;
  if(information){
    const oldFailures=new Set((previousInformation?.results??[]).filter(r=>r.status==='fail').map(infoKey)),newFailures=(information.results??[]).filter(r=>r.status==='fail'&&!oldFailures.has(infoKey(r)));
    if(newFailures.length)blockers.push('出现 '+newFailures.length+' 项新的信息要求不通过结果。');
    const covered=new Set((information.results??[]).filter(r=>r.objectId!==null&&r.objectId!==undefined&&r.status!=='not-applicable').map(infoKey));
    if((previousInformation?.results??[]).some(r=>r.objectId!==null&&r.objectId!==undefined&&r.status!=='not-applicable'&&!covered.has(infoKey(r))))blockers.push('既有构件被移出了原信息要求的适用范围。');
  }
  const previousSpatial=before?.spatial,spatial=after.spatial;
  if(spatial){
    if(['stale','invalid','outdated'].includes(spatial.status))blockers.push('空间/疏散路线已过期或无效，须按原项目要求重新构建并复核。');
    const key=row=>JSON.stringify([row.requirementId,row.objectId??null,row.edgeId??null,row.startId??null]),oldFailures=new Set((previousSpatial?.results??[]).filter(r=>r.status==='fail').map(key));
    if((spatial.results??[]).some(r=>r.status==='fail'&&!oldFailures.has(key(r))))blockers.push('空间/疏散检查出现新的不通过项。');
    const diagnosticKey=d=>JSON.stringify([d.code,[...(d.objectIds??[])].sort()]),oldErrors=new Set((previousSpatial?.diagnostics??[]).filter(d=>d?.severity==='error').map(diagnosticKey));
    if((spatial.diagnostics??[]).some(d=>d?.severity==='error'&&!oldErrors.has(diagnosticKey(d))))blockers.push('空间/疏散几何出现新的错误诊断。');
    const starts=new Map((spatial.routes??[]).map(r=>[r.startId,r]));
    if((previousSpatial?.routes??[]).some(r=>!starts.has(r.startId)||r.reachable&&!starts.get(r.startId).reachable))blockers.push('既有空间检查起点被移除或失去出口连接。');
  }
  return [...new Set(blockers)];
}

function lockedObjects(project) {
  return listBimObjects(project).filter(o=>o.locked).map(o=>({id:o.id,category:o.category,levelId:o.levelId,geometry:o.faces.map(f=>f.points),properties:o.properties,material:o.material,typeId:o.typeId,systemId:o.systemId}));
}

function execute(input,actions) {
  const original=normalizeBuildingProject(input), protectedBefore=protectedInputs(original), locked=lockedObjects(original);
  let result=clone(original);
  // Consecutive operations in one domain form a single atomic kernel transaction;
  // they may introduce mutually referenced nodes and members together.
  for(let i=0;i<actions.length;){
    const tool=actions[i].tool, commands=[];
    do{commands.push(actions[i++].arguments);}while(i<actions.length&&actions[i].tool===tool);
    if(tool==='model')result=applyBimCommands(result,commands,{expectedRevision:result.revision,allowUnlock:false});
    else if(tool==='authoring')result=applyAuthoringCommands(result,commands,{expectedRevision:result.revision,allowUnlock:false});
    else result=applyEngineeringCommands(result,commands,{expectedRevision:result.revision});
    result=normalizeBuildingProject(result);
  }
  if(!equal(protectedBefore,protectedInputs(result)))throw new RangeError('设计修改改变了原始任务书、阈值或检查规则');
  protectExistingModel(original,result);
  const resultLocked=new Map(lockedObjects(result).map(o=>[o.id,o]));
  for(const object of locked)if(!equal(object,resultLocked.get(object.id)))throw new RangeError('设计修改影响了锁定对象 '+object.id);
  return result;
}

export function bimAgentContext(input) {
  const p=normalizeBuildingProject(input), objects=listBimObjects(p);
  if(objects.length>1000)throw new RangeError('本轮 AI 设计上下文最多 1000 个对象；请按建筑或专业拆分任务');
  return {version:BIM_AGENT_VERSION,baseKey:buildingProjectKey(p),units:p.units,brief:p.brief,site:p.site,buildings:p.buildings,levels:p.levels,program:p.program,
    protectedInputs:protectedInputs(p),tools:BIM_AGENT_TOOLS,
    objects:objects.map(o=>({id:o.id,name:o.name,category:o.category,source:o.source,levelId:o.levelId,locked:o.locked,typeId:o.typeId,materialId:o.materialId,systemId:o.systemId,geometry:o.geometry,bounds:o.bounds})),
    bim:{materials:p.bim?.materials,types:p.bim?.types,systems:p.bim?.systems,authoring:p.bim?.authoring,engineering:p.bim?.engineering},
    limitations:['不得修改验收阈值、路线检查输入或锁定状态。','不得删除已有模型对象、设为拆除阶段或改写既有分析的荷载、支承、压力边界与材料截面假设；这些操作由操作者在手动专业面板处理。','模型输出只作为操作建议；计算结果由执行器生成。','专业检查仅覆盖已实现并明确标注的范围。']};
}

export function previewBimAgentActions(input,rawActions,{requireNoNewHardClashes=true,now=new Date().toISOString()}={}) {
  const original=normalizeBuildingProject(input),actions=normalizeBimAgentActions(rawActions),candidate=execute(original,actions);
  const before=runBimChecks(original,{maxPairs:250000}),after=runBimChecks(candidate,{maxPairs:250000});
  const existing=new Set(before.clashes.filter(c=>c.kind==='hard').map(c=>c.id));
  const newHardClashes=after.clashes.filter(c=>c.kind==='hard'&&!existing.has(c.id));
  const objects=listBimObjects(candidate), engineering=candidate.bim?.engineering?engineeringReport(candidate,objects,{date:now.slice(0,10)}):null;
  const beforeQuantities=bimQuantities(original),afterQuantities=bimQuantities(candidate);
  const blockers=[];
  if(after.summary.truncated)blockers.push('碰撞检查未完成全部对象，不能自动采纳。');
  if(requireNoNewHardClashes&&newHardClashes.length)blockers.push('出现 '+newHardClashes.length+' 项新的硬碰撞，需修改方案。');
  if(engineering){
    const previous=original.bim?.engineering?engineeringReport(original,listBimObjects(original),{date:now.slice(0,10)}):null;
    blockers.push(...bimAgentEngineeringBlockers(previous,engineering));
  }
  return {format:'tensorarchitect-bim-proposal',version:1,baseKey:buildingProjectKey(original),createdAt:now,actions,candidate,
    applicable:blockers.length===0,blockers,diff:compareBimProjects(original,candidate),
    evidence:{source:'deterministic-kernels',before:before.summary,after:after.summary,newHardClashes,
      quantities:{before:beforeQuantities.totals,after:afterQuantities.totals},engineering,engineeringApproved:false},
    policy:{requireNoNewHardClashes}};
}

export function adoptBimAgentProposal(input,proposal,{now=new Date().toISOString()}={}) {
  const p=normalizeBuildingProject(input);
  if(!plain(proposal)||proposal.format!=='tensorarchitect-bim-proposal'||proposal.version!==1)throw new TypeError('设计建议格式无效');
  if(proposal.baseKey!==buildingProjectKey(p))throw new RangeError('设计建议的基础版本已过期，请在当前模型上重新计算');
  // Re-execute the actions instead of trusting a returned candidate or pass flag.
  const verified=previewBimAgentActions(p,proposal.actions,{requireNoNewHardClashes:true,now});
  if(!verified.applicable)throw new RangeError(verified.blockers.join('；'));
  if(p.designRuns.length>=30)throw new RangeError('设计运行记录已达 30 条；请导出并另存项目后继续，不自动删除记录');
  const candidate=verified.candidate;
  candidate.designRuns.push({id:'bim-agent-'+(globalThis.crypto?.randomUUID?.()??Date.now().toString(36)),role:'bim-agent',version:BIM_AGENT_VERSION,
    baseKey:proposal.baseKey,completedAt:now,actions:verified.actions,summary:verified.evidence.after,execution:'validated-bim-transaction',engineeringApproved:false});
  return normalizeBuildingProject(candidate);
}
