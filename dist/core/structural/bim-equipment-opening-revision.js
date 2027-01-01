/** WP-010: jointly replay explicit wall-opening and equipment-gravity revisions.
 * Candidate only; no inferred wall supports, mesh coordinates, load or approval. */
import {checkJSON,plain,hashJSON,canonicalJSON,csv} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {reviewBuildingOpeningRevision} from './opening-revision-impact.js';
import {replayBimEquipmentGravity} from './bim-equipment-gravity.js';
const fail=m=>{throw new RangeError(m);};
const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
const index=(a,k)=>new Map(a.map(v=>[v[k],v]));
const union=(a,b)=>[...new Set([...a.keys(),...b.keys()])].sort();
export async function replayBimEquipmentOpeningRevision(raw){
 const p=plain(structuredClone(checkJSON(raw)),['before','after','expectedBeforeGravitySHA256'],'joint opening equipment revision');
 const sides=[];
 for(const s of [p.before,p.after]){
  plain(s,['gravity','roomLinks'],'joint revision side');
  const g=s.gravity,project=normalizeBuildingProject(g.combinationInput.cases[0].input.project),sha=await hashJSON(project);
  if(sha!==g.combinationInput.expectedProjectSHA256||sha!==g.mass.sourceModelSHA256||project.revision!==g.mass.sourceRevision)fail('Stale joint revision input');
  sides.push({project,expectedProjectSHA256:sha,roomLinks:s.roomLinks??[]});
 }
 const impact=await reviewBuildingOpeningRevision({before:sides[0],after:sides[1]});
 if(!impact.result.openingChanges.length)fail('Explicit opening change required');
 const changes=impact.result.openingChanges;
 const hosts=[...new Set(changes.flatMap(c=>c.hosts.map(h=>h.objectId)))].sort();
 if(changes.some(c=>c.hosts.length!==1||c.hosts.some(h=>!h.beforeDependencySHA256||!h.afterDependencySHA256)||[c.before,c.after].filter(Boolean).some(o=>o.source!=='authoring')))fail('Retained authored wall host required');
 for(const side of [p.before,p.after])for(const c of side.gravity.combinationInput.cases)for(const host of hosts){
  if(c.input.walls.filter(w=>w.objectId===host).length!==1)fail('Exact changed wall coverage required in each primitive case: '+host);
 }
 const before=await replayBimEquipmentGravity(p.before.gravity);
 if(before.reportSHA256!==p.expectedBeforeGravitySHA256)fail('Stale previous gravity receipt');
 const after=await replayBimEquipmentGravity(p.after.gravity);
 if([before,after].some(s=>s.report.status!=='candidate-gravity-replayed'||!s.combinationReport.combinations))fail('Joint revision solve blocked');
 const old=index(before.combinationReport.combinations.results,'id'),next=index(after.combinationReport.combinations.results,'id'),cases=[];
 for(const id of union(old,next)){
  const a=old.get(id),b=next.get(id),u=index(a?.result.frameMembers??[],'objectId'),v=index(b?.result.frameMembers??[],'objectId');
  const comparableCase=!!a&&!!b&&same(a.factors,b.factors)&&a.source===b.source;
  const position=(c,n)=>c.request.model.frame.nodes.find(x=>x.id===n)?.position??null;
  const members=union(u,v).map(objectId=>{
   const x=u.get(objectId),y=v.get(objectId);
   const reason=!comparableCase?'combination-not-comparable':!x||!y?'member-not-covered':x.id!==y.id||x.from!==y.from||x.to!==y.to||!same(x.localAxes,y.localAxes)||!same(position(a,x.from),position(b,y.from))||!same(position(a,x.to),position(b,y.to))?'member-end-or-axes-changed':null;
   return {objectId,beforeMemberId:x?.id??null,afterMemberId:y?.id??null,before:x?.localEndForces??null,after:y?.localEndForces??null,delta:reason?null:y.localEndForces.map((f,i)=>f-x.localEndForces[i]),reason};
  });
  cases.push({id,comparableCase,beforeModelSHA256:a?.result.modelSHA256??null,afterModelSHA256:b?.result.modelSHA256??null,members});
 }
 const report={format:'tensorarchitect-bim-equipment-opening-revision',schemaVersion:1,projectId:sides[0].project.id,beforeRevision:before.report.sourceRevision,afterRevision:after.report.sourceRevision,beforeProjectSHA256:before.report.projectSHA256,afterProjectSHA256:after.report.projectSHA256,beforeGravitySHA256:before.reportSHA256,afterGravitySHA256:after.reportSHA256,openingImpactSHA256:impact.resultSHA256,changedHostIds:hosts,cases,components:['Fx','Fy','Fz','Mx','My','Mz'],units:['N','N','N','N m','N m','N m'],endOrder:['from','to'],priorResultsReusable:false,engineeringApproved:false,quantityRelease:false,wholeBuildingVerified:false,limitations:['Complete reviewed revision differences include all changed loads and geometry. Null is not zero. No inferred lintels, physical supports, material or code approval.']};
 const reportSHA256=await hashJSON(report);
 return {report,reportSHA256,before,after,files:{...impact.files,'joint-opening-equipment-revision.json':JSON.stringify(report,null,2)+'\n','joint-opening-equipment-actions.csv':csv([['beforeProjectSHA256','afterProjectSHA256','caseId','objectId','component','unit','before','after','delta','reason'],...cases.flatMap(c=>c.members.flatMap(m=>Array.from({length:12},(_,i)=>[report.beforeProjectSHA256,report.afterProjectSHA256,c.id,m.objectId,report.components[i%6]+(i<6?'1':'2'),report.units[i%6],m.before?.[i]??null,m.after?.[i]??null,m.delta?.[i]??null,m.reason])))])}};
}
