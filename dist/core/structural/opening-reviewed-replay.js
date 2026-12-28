/** Explicit two-revision wall remesh and coupled static replay. No inferred
 * loads, restraints, ties or automatic approval. Axial authored walls only. */
import {reviewBuildingOpeningRevision} from './opening-revision-impact.js';
import {prepareBimWallModel} from './bim-wall-model-input.js';
import {runWholeBuildingStatic} from './whole-building-static.js';
import {checkJSON,plain,rows,unique,hashJSON,canonicalJSON} from '../production-data.js';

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
  if(!changes.length||changes.some(c=>c.change!=='modified'||c.before.source!=='authoring'||c.after.source!=='authoring'||c.before.hostId!==c.after.hostId))
    throw new RangeError('Supported replay requires modified authored opening with unchanged host');
  const hosts=[...new Set(changes.map(c=>c.after.hostId))].sort();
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
    for(const c of changes)if(!r.openings.some(o=>o.objectId===c.objectId&&o.meshMatched))throw new RangeError('Changed opening not matched to solved mesh');
  }
  const result={format:'tensorarchitect-reviewed-opening-replay',schemaVersion:1,impactSHA256:impact.resultSHA256,
    beforeReportSHA256:prior.reportSHA256,afterReportSHA256:current.reportSHA256,prepared,
    beforeStatus:prior.report.status,afterStatus:current.report.status,priorCoupledResultsReusable:false,
    engineeringApproved:false,quantityRelease:false,wholeBuildingVerified:false};
  return {result,resultSHA256:await hashJSON(result),files:{...impact.files,'opening-reviewed-replay.json':canonicalJSON(result)+'\n'},before:prior,after:current};
}
