/** Explicit two-revision wall remesh and coupled static replay. No inferred
 * loads, restraints, ties or automatic approval. Axial authored walls only. */
import {reviewBuildingOpeningRevision} from './opening-revision-impact.js';
import {prepareBimWallModel} from './bim-wall-model-input.js';
import {runWholeBuildingStatic} from './whole-building-static.js';
import {checkJSON,plain,rows,unique,hashJSON,canonicalJSON} from '../production-data.js';

// Compare only identical physical member ends, axes and combination definitions.
// A matching ID alone does not justify comparing local signed components.
export function memberActionDelta(prior,current){
  const oldReview=JSON.parse(prior.files['review.json']).coupled,nextReview=JSON.parse(current.files['review.json']).coupled;
  const old=oldReview.combinations.results,next=nextReview.combinations.results;
  const index=(list,key)=>new Map(list.map(v=>[v[key],v]));
  const union=(a,b)=>[...new Set([...a.keys(),...b.keys()])].sort();
  const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
  const position=(c,id)=>c.request.model.frame.nodes.find(n=>n.id===id)?.position??null;
  const a=index(old,'id'),b=index(next,'id'),oldMembers=index(oldReview.audit.members,'objectId'),nextMembers=index(nextReview.audit.members,'objectId'),cases=[];
  for(const id of union(a,b)){
    const x=a.get(id),y=b.get(id),u=index(x?.result.frameMembers??[],'objectId'),v=index(y?.result.frameMembers??[],'objectId');
    const comparableCase=!!x&&!!y&&same(x.factors,y.factors)&&x.source===y.source;
    const members=[];
    for(const objectId of union(u,v)){
      const p=u.get(objectId),q=v.get(objectId),beforeLevelId=oldMembers.get(objectId)?.levelId??null,afterLevelId=nextMembers.get(objectId)?.levelId??null;
      let reason=null;
      if(!comparableCase)reason='combination-not-comparable';
      else if(!p||!q)reason='member-not-covered-on-both-revisions';
      else if(!beforeLevelId||beforeLevelId!==afterLevelId||p.id!==q.id||p.from!==q.from||p.to!==q.to||!same(p.localAxes,q.localAxes)||
        !same(position(x,p.from),position(y,q.from))||!same(position(x,p.to),position(y,q.to)))reason='member-end-or-axes-changed';
      const before=p?.localEndForces??null,after=q?.localEndForces??null;
      members.push({objectId,beforeLevelId,afterLevelId,beforeMemberId:p?.id??null,afterMemberId:q?.id??null,
        beforeEnds:p?[p.from,p.to]:null,afterEnds:q?[q.from,q.to]:null,beforeAxes:p?.localAxes??null,afterAxes:q?.localAxes??null,
        before,after,delta:reason?null:after.map((f,i)=>f-before[i]),reason});
    }
    cases.push({id,beforeModelSHA256:x?.result.modelSHA256??null,afterModelSHA256:y?.result.modelSHA256??null,
      beforeFactors:x?.factors??null,afterFactors:y?.factors??null,comparableCase,members});
  }
  return {format:'tensorarchitect-opening-member-action-delta',schemaVersion:1,projectId:current.report.projectId,
    beforeRevision:prior.report.sourceRevision,afterRevision:current.report.sourceRevision,
    beforeReportSHA256:prior.reportSHA256,afterReportSHA256:current.reportSHA256,
    beforeProjectSHA256:prior.report.projectSHA256,afterProjectSHA256:current.report.projectSHA256,
    components:['Fx','Fy','Fz','Mx','My','Mz'],units:['N','N','N','N m','N m','N m'],endOrder:['from','to'],cases,
    engineeringApproved:false,quantityRelease:false,priorCoupledResultsReusable:false,
    limitations:['Signed simultaneous local end actions only; no mixed envelopes or RC design.',
      'Differences compare complete reviewed revisions; other changed loads or properties may contribute.',
      'Null delta means not comparable, never zero. Unchanged demand is not permission to reuse old design.']};
}

export async function replayReviewedOpeningRevision(input){
  input=structuredClone(checkJSON(input));
  plain(input,['before','after','wallOpeningSources'],'reviewed opening replay');
  const {before,after}=input;
  for(const s of [before,after]){
    plain(s,['project','expectedProjectSHA256','packet'],'reviewed opening replay side');
    if(s.packet?.review?.auditInput?.expectedProjectSHA256!==s.expectedProjectSHA256||!s.packet?.conditions?.cases?.length)
      throw new RangeError('Current explicit reviewed topology and conditions required');
  }
  const side=s=>({project:s.project,expectedProjectSHA256:s.expectedProjectSHA256,roomLinks:s.packet.roomLinks??[]});
  const impact=await reviewBuildingOpeningRevision({before:side(before),after:side(after)});
  const changes=impact.result.openingChanges;
  // An absent opening is valid on exactly one revision, but both host walls
  // must exist and be explicitly represented. Rehosting and phase-only removal
  // are not inferred as mesh edits.
  if(!changes.length||changes.some(c=>{
    const a=c.before,b=c.after,host=a?.hostId??b?.hostId;
    const supported=(c.change==='modified'&&a&&b&&a.hostId===b.hostId&&a.levelId===b.levelId)
      ||(c.change==='added'&&!a&&b)||(c.change==='removed'&&a&&!b);
    return !supported||!host||[a,b].filter(Boolean).some(o=>o.source!=='authoring')
      ||c.hosts.length!==1||c.hosts[0].objectId!==host
      ||!c.hosts[0].beforeDependencySHA256||!c.hosts[0].afterDependencySHA256;
  }))throw new RangeError('Supported replay requires added, removed or modified authored opening on a retained host');
  const hosts=[...new Set(changes.map(c=>(c.after??c.before).hostId))].sort();
  for(const side of [before,after])for(const c of side.packet.conditions.cases)for(const objectId of hosts){
    if(c.walls.filter(w=>w.objectId===objectId).length!==1)
      throw new RangeError('Exact changed wall coverage in every load case required');
  }
  const sources=rows(input.wallOpeningSources,'current wall opening sources',400);
  for(const s of sources)plain(s,['objectId','openingSources'],'current wall opening source');
  unique(sources.map(s=>s.objectId),'wall source host');
  if(canonicalJSON(sources.map(s=>s.objectId).sort())!==canonicalJSON(hosts))throw new RangeError('Exact changed host source coverage required');
  const prepared=[];
  for(const c of after.packet.conditions.cases)for(const objectId of hosts){
    const matches=c.walls.filter(w=>w.objectId===objectId);
    if(matches.length!==1)throw new RangeError('Exact changed wall coverage in every load case required');
    const w=matches[0],v=w.model;
    const p=await prepareBimWallModel({project:after.project,expectedProjectSHA256:after.expectedProjectSHA256,objectId,
      subdivisionsU:v.subdivisionsU,subdivisionsV:v.subdivisionsV,EPa:v.EPa,nu:v.nu,sources:v.sources,nodes:v.nodes,
      openingSources:sources.find(s=>s.objectId===objectId).openingSources});
    w.model=p.model;
    prepared.push({caseId:c.id,objectId,modelSHA256:p.modelSHA256,areaM2:p.areaM2,volumeM3:p.volumeM3});
  }
  const prior=await runWholeBuildingStatic(before.project,before.packet),current=await runWholeBuildingStatic(after.project,after.packet);
  for(const [s,out] of [[before,prior],[after,current]]){
    if(out.report.projectSHA256!==s.expectedProjectSHA256||!out.report.cases.length)throw new RangeError('Reviewed replay not calculated');
    const r=JSON.parse(out.files['review.json']);
    for(const c of changes){
      const expected=s===before?c.before:c.after;
      const actual=r.openings.filter(o=>o.objectId===c.objectId&&o.phase!=='demolished');
      if(expected?(actual.length!==1||!actual[0].meshMatched||actual[0].hostId!==expected.hostId):actual.length!==0)
        throw new RangeError('Changed opening presence or absence not matched to solved mesh');
    }
  }
  const actionDelta=memberActionDelta(prior,current);
  const result={format:'tensorarchitect-reviewed-opening-replay',schemaVersion:1,impactSHA256:impact.resultSHA256,
    beforeReportSHA256:prior.reportSHA256,afterReportSHA256:current.reportSHA256,prepared,memberActionDeltaSHA256:await hashJSON(actionDelta),
    beforeStatus:prior.report.status,afterStatus:current.report.status,priorCoupledResultsReusable:false,
    engineeringApproved:false,quantityRelease:false,wholeBuildingVerified:false};
  return {result,resultSHA256:await hashJSON(result),files:{...impact.files,'opening-reviewed-replay.json':canonicalJSON(result)+'\n','opening-member-action-delta.json':canonicalJSON(actionDelta)+'\n'},before:prior,after:current};
}
