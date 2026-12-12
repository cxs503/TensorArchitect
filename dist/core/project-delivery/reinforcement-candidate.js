/** A calculated straight-bar result is not a saved design. Assemble an explicitly
 * source-bound, additive coordination candidate without changing the current model. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {applyBimCommands,listBimObjects} from '../bim-model.js';
import {hashJSON,clone} from '../production-data.js';

const TOOL='structure.rc.detailing.straight';
const property=(bar,name)=>bar.properties.find(p=>p.set==='TA_Reinforcement'&&p.name===name)?.value;
const reject=(message)=>{throw new RangeError(message);};

/** Input report must be the freshly executed report from the same workspace.
 * Replay only the exact additive model change, not arbitrary generated projects. */
export async function assembleStraightRebarCandidate(workspace,report){
 const tasks=report.tasks.filter(t=>t.toolId===TOOL);
 if(!tasks.length||!workspace.project)return null;
 const base=normalizeBuildingProject(workspace.project),baseSHA256=await hashJSON(base),baseKey=buildingProjectKey(base);
 if(report.projectKey!==baseKey||report.workspaceSHA256!==await hashJSON(workspace))reject('钢筋协调候选的工作区来源已变化');
 const receipt={format:'tensorarchitect-straight-rebar-coordination-candidate',schemaVersion:1,scope:'additive-unapproved-straight-bar-reference-only',sourceProjectId:base.id,sourceProjectRevision:base.revision,sourceProjectKey:baseKey,sourceProjectSHA256:baseSHA256,workspaceSHA256:report.workspaceSHA256,createdAt:report.createdAt,modelAdopted:false,engineeringApproved:false,readyForConstruction:false,status:'no-eligible-task',accepted:[],excluded:[],candidateProjectSHA256:null,candidateProjectKey:null,candidateRevision:null};
 const existing=new Set(listBimObjects(base).map(o=>o.id)),existingHosts=new Set(base.bim?.elements.filter(e=>e.category==='rebar').map(e=>property(e,'HostId'))??[]),candidates=[];
 for(const t of tasks){
  const exclude=reason=>receipt.excluded.push({taskId:t.id,status:t.status,reason});
  if(t.status!=='calculated'){exclude('not-current-calculated');continue;}
  const source=workspace.tasks.find(x=>x.id===t.id),r=t.result?.results;
  if(t.association!=='current-reference'||!source||source.projectKey!==baseKey||!source.bindings.some(b=>b.source.kind==='project'&&b.targetPath.join('.')==='project')||source.objectIds.length!==1||source.objectIds[0]!==r?.hostId||source.spaceIds.length){exclude('explicit-current-host-binding-required');continue;}
  if(!base.bim||!r?.generatedProject||!Array.isArray(r.bars)||!r.bars.length||r.sourceProjectKey!==baseKey||t.input?.hostId!==r.hostId||await hashJSON(normalizeBuildingProject(t.input.project))!==baseSHA256||r.calculationSHA256!==await hashJSON(t.input.calculation)||t.resultSHA256!==await hashJSON({inputSHA256:t.inputSHA256,result:t.result})){exclude('source-or-result-digest-mismatch');continue;}
  if(existingHosts.has(r.hostId)){exclude('host-already-has-modelled-reinforcement');continue;}
  const generated=normalizeBuildingProject(r.generatedProject),bars=r.bars.map(b=>generated.bim?.elements.find(e=>e.id===b.id));
  if(new Set(r.bars.map(b=>b.id)).size!==r.bars.length||bars.some((b,i)=>!b||b.category!=='rebar'||existing.has(b.id)||property(b,'HostId')!==r.hostId||r.bars[i].hostId!==r.hostId||property(b,'CalculationInputSHA256')!==r.calculationSHA256||property(b,'SourceProjectKey')!==baseKey)){exclude('invalid-additive-bar-identity');continue;}
  const replay=applyBimCommands(base,bars.map(value=>({op:'add',collection:'elements',value})),{expectedRevision:base.revision});
  if(await hashJSON(replay)!==await hashJSON(generated)||r.generatedProjectKey!==buildingProjectKey(replay)){exclude('generated-model-not-exact-additive-replay');continue;}
  candidates.push({task:t,hostId:r.hostId,bars,calculationSHA256:r.calculationSHA256});
 }
 // Multiple alternatives for the same host or colliding IDs are never selected
 // by task order. Reject all ambiguous candidates, retaining unrelated hosts.
 const hostCounts=new Map(),barCounts=new Map();
 for(const c of candidates){hostCounts.set(c.hostId,(hostCounts.get(c.hostId)??0)+1);for(const b of c.bars)barCounts.set(b.id,(barCounts.get(b.id)??0)+1);}
 const eligible=candidates.filter(c=>{const reason=hostCounts.get(c.hostId)>1?'ambiguous-host-alternatives':c.bars.some(b=>barCounts.get(b.id)>1)?'duplicate-generated-bar-id':null;if(reason)receipt.excluded.push({taskId:c.task.id,status:c.task.status,reason});return !reason;});
 if(!eligible.length)return {project:null,receipt};
 const additions=eligible.flatMap(c=>c.bars);
 // Native model command limit also bounds this projection; never truncate.
 if(additions.length>300){receipt.status='candidate-limit-exceeded';receipt.excluded.push(...eligible.map(c=>({taskId:c.task.id,status:c.task.status,reason:'more-than-300-additive-commands'})));return {project:null,receipt};}
 const project=applyBimCommands(base,additions.map(value=>({op:'add',collection:'elements',value})),{expectedRevision:base.revision});
 receipt.status='reference-candidate-generated';receipt.candidateProjectSHA256=await hashJSON(project);receipt.candidateProjectKey=buildingProjectKey(project);receipt.candidateRevision=project.revision;
 receipt.accepted=eligible.map(c=>({taskId:c.task.id,hostId:c.hostId,inputSHA256:c.task.inputSHA256,resultSHA256:c.task.resultSHA256,calculationSHA256:c.calculationSHA256,barIds:c.bars.map(b=>b.id)}));
 return {project:clone(project),receipt};
}
