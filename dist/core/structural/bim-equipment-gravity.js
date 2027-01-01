/** WP-010: explicit equipment weight replay through the existing BIM combinations.
 * SI, candidate only. Baseline exclusion is an author assertion, not a physical audit. */
import {checkJSON,plain,rows,id,text,finite,unique,hashJSON} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {runPreparedBimBuildingCombinations,freshBimBuildingCombination} from './bim-building-load-combinations.js';
import {readAdditionalNodalMass} from './additional-nodal-mass.js';
import {reviewBimMassAttachments} from './bim-nodal-mass-attachment.js';
const fail=m=>{throw new RangeError(m);};
const casePrefix='explicit-equipment-gravity:';
const freshEquipmentReplays=new WeakMap();
/** Same-process handoff for downstream discrete member checks. */
export async function freshBimEquipmentCombination(receipt){
 const binding=freshEquipmentReplays.get(receipt);
 if(!binding||receipt.reportSHA256!==binding.sha||await hashJSON(receipt.report)!==binding.sha||await hashJSON(receipt.combinationReport)!==receipt.report.revisedReportSHA256||await hashJSON(receipt.combinationInput)!==receipt.combinationReport.inputSHA256)fail('Expected unmodified fresh equipment gravity receipt');
 return freshBimBuildingCombination(binding.replay);
}
export async function replayBimEquipmentGravity(raw){
 const p=plain(structuredClone(checkJSON(raw)),['combinationInput','expectedCombinationReportSHA256','mass','gravityAccelerationMPerS2','gravitySource','baselineExclusions','caseId','factors'],'equipment gravity replay');
 const g=finite(p.gravityAccelerationMPerS2,'explicit gravity acceleration m/s2',1e-9,100),source=text(p.gravitySource,'gravity source',4000),caseId=casePrefix+id(p.caseId,'equipment gravity case');id(caseId);
 const input=p.combinationInput;
 if(!Array.isArray(input?.cases)||input.cases.some(c=>c.id.startsWith(casePrefix)))fail('Existing explicit equipment gravity case; replay from original baseline');
 const base=await runPreparedBimBuildingCombinations(input),r=base.report;
 if(base.reportSHA256!==p.expectedCombinationReportSHA256)fail('Stale baseline combination report');
 if(!r.combinations)fail('Baseline combination blocked');
 const mass=readAdditionalNodalMass(p.mass,r.projectSHA256,r.sourceRevision),objectIds=new Set(mass.entries.map(e=>e.objectId));
 const exclusions=rows(p.baselineExclusions,'explicit baseline load exclusions',500).map(e=>{
  plain(e,['objectId','source'],'baseline load exclusion');return {objectId:id(e.objectId),source:text(e.source,'baseline exclusion source',4000)};
 });
 unique(exclusions.map(e=>e.objectId),'baseline exclusion objects');
 if(exclusions.length!==objectIds.size||exclusions.some(e=>!objectIds.has(e.objectId)))fail('Exact baseline load exclusion coverage required');
 const factors=rows(p.factors,'gravity combination factors',20).map(e=>{
  plain(e,['combinationId','factor','source'],'gravity combination factor');return {combinationId:id(e.combinationId),factor:finite(e.factor,'gravity factor',-100,100),source:text(e.source,'gravity factor source',4000)};
 });
 unique(factors.map(e=>e.combinationId),'gravity combination IDs');
 const byId=new Map(factors.map(e=>[e.combinationId,e]));
 if(factors.length!==input.combinations.length||input.combinations.some(c=>!byId.has(c.id))||factors.every(e=>e.factor===0))fail('Exact gravity factor coverage including zero required');
 const selected=r.combinations.results[0],project=normalizeBuildingProject(input.cases[0].input.project),review=reviewBimMassAttachments(project,selected,mass);
 if(!review.spectrumCandidateEligible)fail('Explicit modeled support evidence required for gravity transfer');
 const byNode=new Map(),wrench=Array(6).fill(0);
 const attachments=review.entries.map(e=>{
  const weightN=finite(e.massKg*g,'equipment weight N'),[x,y]=e.frameNodePositionM;
  byNode.set(e.frameNodeId,(byNode.get(e.frameNodeId)??0)-weightN);
  wrench[2]-=weightN;wrench[3]-=y*weightN;wrench[4]+=x*weightN;
  return {...e,weightN};
 });
 const next=structuredClone(input),primitive=structuredClone(next.cases[0]);
 primitive.id=caseId;primitive.source=source;
 const load=primitive.input.frame.loadCases[0];load.id=caseId;load.name=caseId;load.source=source;
 load.nodalLoads=[...byNode].map(([nodeId,fz])=>({nodeId,forces:[0,0,fz],moments:[0,0,0]}));
 // The combination solver supports only explicit nodal/plate/wall loads. Do not
 // silently copy any other primitive load representation into this new case.
 if(load.gravity||load.memberLoads?.length)fail('Unsupported baseline gravity or member loads');
 for(const plate of primitive.input.plates)for(const cell of plate.parameters.cellLoads)cell.pressurePa=0;
 for(const wall of primitive.input.walls)for(const node of wall.parameters.nodes)node.force=[0,0];
 next.cases.push(primitive);
 for(const c of next.combinations)c.factors.push({caseId,factor:byId.get(c.id).factor});
 const replay=await runPreparedBimBuildingCombinations(next);
 const report={format:'tensorarchitect-bim-equipment-gravity-replay',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,baselineReportSHA256:base.reportSHA256,caseId,gravityAccelerationMPerS2:g,gravitySource:source,baselineExclusions:exclusions,factors,attachments,primitiveAppliedWrench:wrench,revisedReportSHA256:replay.reportSHA256,status:replay.report.combinations?'candidate-gravity-replayed':'blocked',gaps:replay.report.gaps,engineeringApproved:false,readyForConstruction:false,limitations:['Baseline exclusions are author assertions, not independent proof that aggregated loads exclude equipment.','Modeled support consistency is not verification of physical load path, attachment strength or eccentricity.','Existing primitive and combination equilibrium gates apply; no inferred gravity or design factors.']};
 const receipt={report,reportSHA256:await hashJSON(report),combinationInput:next,combinationReport:replay.report,files:{...replay.files,'equipment-gravity-replay.json':JSON.stringify(report,null,2)+'\n'}};
 if(report.status==='candidate-gravity-replayed')freshEquipmentReplays.set(receipt,{sha:receipt.reportSHA256,replay});
 return receipt;
}
