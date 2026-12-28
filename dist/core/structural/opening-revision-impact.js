/** WP-010: inventory preflight for an explicit opening change between pinned
 * revisions. Local geometry equality never authorizes reuse of a coupled solve.
 * No room, load, support or lintel is inferred from projection. */
import {buildBuildingReview} from './building-review.js';
import {checkJSON,plain,hashJSON,canonicalJSON} from '../production-data.js';

const byId=rows=>new Map(rows.map(v=>[v.objectId,v]));
const keys=(a,b)=>[...new Set([...a.keys(),...b.keys()])].sort();
const live=v=>v.phase!=='demolished';
const definition=v=>v?Object.fromEntries(['objectId','source','phase','levelId','category','hostId','offsetM','sillM','widthM','heightM','areaM2'].map(k=>[k,v[k]])):null;
const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
async function review(side){
  plain(side,['project','expectedProjectSHA256','roomLinks'],'opening revision side');
  const r=await buildBuildingReview(side.project,{roomLinks:side.roomLinks??[]});
  if(r.project.sha256!==side.expectedProjectSHA256)throw new RangeError('Stale opening revision project');
  return r;
}
function roomEvidence(r,opening){
  if(!opening)return [];
  return r.rooms.flatMap(room=>{
    const explicitBoundary=room.boundaryOpeningIds.includes(opening.objectId);
    const declared=room.associations.filter(a=>[opening.objectId,opening.hostId].includes(a.objectId));
    if(!explicitBoundary&&!declared.length)return [];
    return [{roomId:room.roomId,levelId:room.levelId,explicitBoundary,declared,loadTransferVerified:false}];
  });
}
export async function reviewBuildingOpeningRevision(input){
  input=structuredClone(checkJSON(input));plain(input,['before','after'],'opening revision comparison');
  const before=await review(input.before),after=await review(input.after);
  if(before.project.id!==after.project.id||after.project.revision<=before.project.revision)
    throw new RangeError('Foreign or non-increasing opening revision');
  const a=byId(before.openings.filter(live)),b=byId(after.openings.filter(live));
  const oldObjects=byId(before.structuralObjects.filter(live)),newObjects=byId(after.structuralObjects.filter(live));
  const openingChanges=[];
  for(const objectId of keys(a,b)){
    const old=definition(a.get(objectId)),current=definition(b.get(objectId));
    if(same(old,current))continue;
    const hostIds=[...new Set([old?.hostId,current?.hostId].filter(Boolean))].sort();
    openingChanges.push({objectId,change:!old?'added':!current?'removed':'modified',before:old,after:current,
      areaDeltaM2:(current?.areaM2??0)-(old?.areaM2??0),
      hosts:hostIds.map(id=>({objectId:id,beforeDependencySHA256:oldObjects.get(id)?.dependencySHA256??null,
        afterDependencySHA256:newObjects.get(id)?.dependencySHA256??null})),
      roomsBefore:roomEvidence(before,old),roomsAfter:roomEvidence(after,current),
      requiredReviews:['wall-mesh','lintel-and-jambs','load-transfer','coupled-combinations','member-checks','drawings-and-quantities']});
  }
  const changedLocalObjectIds=[],unchangedLocalObjectIds=[];
  for(const id of keys(oldObjects,newObjects)){
    const x=oldObjects.get(id),y=newObjects.get(id);
    (x&&y&&x.dependencySHA256===y.dependencySHA256?unchangedLocalObjectIds:changedLocalObjectIds).push(id);
  }
  const result={format:'tensorarchitect-opening-revision-impact',schemaVersion:1,
    before:before.project,after:after.project,beforeReviewSHA256:before.reviewSHA256,afterReviewSHA256:after.reviewSHA256,
    openingChanges,changedLocalObjectIds,unchangedLocalObjectIds,
    priorCoupledResultsReusable:false,requiresCurrentWholeBuildingReplay:true,
    engineeringApproved:false,quantityRelease:false,loadTransferVerified:false,
    limitations:['Inventory dependency equality is not an analysis or load equality proof.',
      'Only explicit boundary or declared room associations are reported. Missing associations require review.',
      'No automatic mesh, load, connection, reinforcement or quantity replacement.']};
  return {result,resultSHA256:await hashJSON(result),files:{'opening-revision-impact.json':canonicalJSON(result)+'\n'}};
}
