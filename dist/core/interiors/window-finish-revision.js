/** Candidate-only bridge from replayed native window evidence and current room
 * coordination to the existing one-side finish kernel. Caller independently
 * replays the pinned CAD and verifies both coordination archives; digests here
 * bind their bytes/JSON, not professional approval or source authenticity. */
import {canonicalJSON,checkJSON,hashJSON,plain} from '../production-data.js';
import {measureWallFinishDetail} from './wall-finish-detail.js';
const need=(ok,why)=>{if(!ok)throw new RangeError('Window finish: '+why);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8;
const digest=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
function one(rows,key,value){need(Array.isArray(rows),'missing rows');const m=rows.filter(x=>x[key]===value);need(m.length===1,'missing or ambiguous '+key+' '+value);return m[0];}
function span(s){need(Array.isArray(s)&&s.length===2&&s.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)),'finite planar span required');return s;}
function matchingSpan(a,b,offset){a=span(a).map(p=>p.map((v,i)=>v+offset[i]));b=span(b);const eq=(p,q)=>p.every((v,i)=>near(v,q[i]));return eq(a[0],b[0])&&eq(a[1],b[1])||eq(a[0],b[1])&&eq(a[1],b[0]);}

/** Separate candidate estimates from a caller-verified, exact-version evidence
 * subset. Sources are assertions supplied by the integration receiver, not
 * authenticated signatures or professional approval. Missing is never zero. */
async function applyBudgetEvidence(rows,input){
  const confirmations=input.confirmations??[];
  need(Array.isArray(confirmations)&&confirmations.length<=6,'invalid budget confirmations');
  const byBasis=new Map();
  for(const e of confirmations){
    plain(e,['basisSHA256','quantity','rate'],'budget confirmation');
    need(digest(e.basisSHA256)&&!byBasis.has(e.basisSHA256),'invalid or duplicate budget basis');
    for(const k of ['quantity','rate']){
      if(e[k]===null)continue;
      plain(e[k],['state','source'],'budget '+k);
      need(e[k].state==='confirmed'&&typeof e[k].source==='string'&&e[k].source.trim()&&e[k].source.length<=500,'explicit confirmation source required');
    }
    byBasis.set(e.basisSHA256,e);
  }
  for(const row of rows){
    const f=row.finish, raw=structuredClone(f);
    const gated=[];
    for(const q of raw.quantities){
      const basisSHA256=await hashJSON({kind:'window-finish-budget-basis/1',projectSHA256:row.projectSHA256,coordinationSHA256:row.coordinationSHA256,sourceSHA256:row.sourceSHA256,geometryStatus:row.geometryStatus,nativeReviewSHA256:input.expectedNativeReviewSHA256,frameSource:input.frameSource,offsetM:input.nativeToModelOffsetM,finish:raw,role:q.role});
      const e=byBasis.get(basisSHA256);
      if(e)byBasis.delete(basisSHA256);
      const quantityEvidence=e?.quantity??null,rateEvidence=e?.rate??null;
      need(!quantityEvidence||row.geometryStatus==='source-confirmed','quantity confirmation conflicts with provisional geometry');
      need(!rateEvidence||q.rate!==null,'cannot confirm missing rate');
      const amount=quantityEvidence&&rateEvidence?q.areaM2*q.rate.value:null;
      gated.push({role:q.role,wallId:q.wallId,unit:q.unit,areaM2:q.areaM2,rate:q.rate,basisSHA256,quantityEvidence,rateEvidence,candidateAmount:q.amount,amount});
    }
    f.candidateBudget=raw.budget;
    f.quantities=gated;
    const priced=gated.filter(q=>q.amount!==null),unknownRoles=gated.filter(q=>q.amount===null).map(q=>q.role);
    const knownSubtotal=priced.length?priced.reduce((sum,q)=>sum+q.amount,0):null;
    f.budget={currency:raw.budget.currency,knownSubtotal,total:unknownRoles.length?null:knownSubtotal,unknownRoles,scope:'caller-confirmed selected-side subset; not signed or approved'};
    f.candidateOnly=true;
  }
  need(byBasis.size===0,'stale or foreign budget confirmation');
}

export async function compareWindowFinishRevision(input){
  input=structuredClone(checkJSON(input));plain(input,['beforeProject','afterProject','beforeCoordination','afterCoordination','nativeReview','expectedNativeReviewSHA256','expectedBeforeCoordinationSHA256','expectedAfterCoordinationSHA256','nativeToModelOffsetM','frameSource','finish','confirmations'],'window finish revision');
  const {beforeProject:p0,afterProject:p1,beforeCoordination:c0,afterCoordination:c1,nativeReview:w,finish:f,nativeToModelOffsetM:offset}=input;
  plain(f,['wallId','side','bottomM','topM','skirtingHeightM','revealDetails','measurementSource','currency','rates'],'finish options');
  need(typeof w?.frameId==='string'&&w.frameId.trim(),'native frame identity required');
  need(Array.isArray(offset)&&offset.length===2&&offset.every(Number.isFinite)&&typeof input.frameSource==='string'&&input.frameSource.trim(),'explicit common frame translation required');
  need(w?.kind==='window-revision-review/1'&&w.units==='m'&&w.sourceReplayVerified===true&&w.twoEndedRoomSupport===true&&w.candidateOnly===true&&w.engineeringApproved===false&&w.height?.state==='confirmed'&&typeof w.height.source==='string'&&w.height.source.trim()&&Number.isFinite(w.height.valueM)&&w.height.valueM>0,'replayed supported window and confirmed height required');
  need(digest(w.before?.sourceSHA256)&&digest(w.after?.sourceSHA256)&&w.before.sourceSHA256!==w.after.sourceSHA256&&w.previousSourceSHA256===w.before.sourceSHA256&&same(w.before.handlePath,w.after.handlePath)&&Array.isArray(w.before.handlePath)&&w.before.handlePath.length>0&&w.before.handlePath.every(v=>typeof v==='string'&&v.trim())&&[w.before,w.after].every(v=>Array.isArray(v.issues)&&v.issues.length===0),'native revision lineage');
  need(digest(input.expectedNativeReviewSHA256)&&await hashJSON(w)===input.expectedNativeReviewSHA256,'stale native review');
  need(p0.id===p1.id&&p0.id===w.projectId&&Number.isSafeInteger(p0.revision)&&Number.isSafeInteger(p1.revision)&&p1.revision>p0.revision,'project revision lineage');
  const openingId=w.openingId,old=one(p0.bim?.authoring?.openings,'id',openingId),next=one(p1.bim?.authoring?.openings,'id',openingId);
  need(old.kind==='window'&&next.kind==='window'&&old.wallId===next.wallId&&f.wallId===old.wallId&&Math.abs(next.width-old.width)>1e-8,'single window width change required');
  // All other project data must remain identical, including other openings and type definitions.
  const restored=structuredClone(p1);restored.revision=p0.revision;const target=one(restored.bim.authoring.openings,'id',openingId);target.width=old.width;target.offset=old.offset;
  if(p0.provenance?.geometryReviewed===true&&p1.provenance?.geometryReviewed===false)restored.provenance.geometryReviewed=true;
  need(same(restored,p0),'unrelated project edit');
  const rows=[];
  for(const [p,c,side,expected] of [[p0,c0,w.before,input.expectedBeforeCoordinationSHA256],[p1,c1,w.after,input.expectedAfterCoordinationSHA256]]){
    const projectSHA256=await hashJSON(p);
    need(digest(expected)&&await hashJSON(c)===expected&&c.format==='tensorarchitect-room-opening-coordination/1'&&c.stage==='review-only'&&c.engineeringApproved===false&&c.readyForConstruction===false&&c.projectId===p.id&&c.projectRevision===p.revision&&c.projectSHA256===projectSHA256,'stale or foreign coordination');
    const room=one(c.rooms,'spaceId',w.roomId),auth=p.bim.authoring,wall=one(auth.walls,'id',f.wallId),o=one(auth.openings,'id',openingId),a=one(room.apertures,'openingId',openingId);
    need(room.levelId===w.levelId&&wall.levelId===w.levelId&&a.wallId===wall.id&&a.kind==='window'&&near(o.width,a.widthM)&&near(o.height,a.heightM)&&near(o.offset,a.offsetM)&&near(o.width,side.widthM)&&near(o.height,w.height.valueM)&&matchingSpan(side.segmentM,a.segmentM,offset),'window, level or finite span mismatch');
    need(['source-confirmed','provisional'].includes(room.geometryStatus)&&room.areaM2>0&&near(room.areaM2,side.netAreaM2),'room area evidence mismatch');
    // Narrow adapter: fixed-height, untyped, start-anchored authored wall only.
    // Convert actual endpoints/hosted openings to the existing base kernel, not a new takeoff algorithm.
    const authoredRoom=one(auth.rooms,'id',w.roomId),edge=one(authoredRoom.boundary,'wallId',wall.id);
    need(authoredRoom.levelId===wall.levelId&&typeof edge.reverse==='boolean'&&f.side===(edge.reverse?'right':'left'),'finish side differs from authored room boundary');
    const level=one(p.levels,'id',wall.levelId),n0=one(auth.nodes,'id',wall.startNodeId),n1=one(auth.nodes,'id',wall.endNodeId),hosted=auth.openings.filter(x=>x.wallId===wall.id);
    need(wall.heightMode==='fixed'&&n0.buildingId===level.buildingId&&n1.buildingId===level.buildingId&&[n0.x,n0.y,n1.x,n1.y].every(Number.isFinite),'fixed wall and same-building endpoints required');
    const length=Math.hypot(n1.x-n0.x,n1.y-n0.y);need(length>.05,'invalid wall length');
    const hostIds=new Set([wall.id,...hosted.map(x=>x.id)]);
    need(!p.bim.assignments?.some(x=>hostIds.has(x.objectId)&&(x.typeId||x.phase==='demolished'))&&![wall,...hosted].some(x=>x.typeId||x.phase==='demolished'),'typed or demolished host/opening unsupported');
    const hostApertures=room.apertures.filter(x=>x.wallId===wall.id);need(hostApertures.length===hosted.length,'incomplete hosted aperture inventory');
    for(const h of hosted){
      const r=one(hostApertures,'openingId',h.id),point=d=>[n0.x+d*(n1.x-n0.x)/length,n0.y+d*(n1.y-n0.y)/length];
      need(h.anchor==='start'&&r.kind===h.kind&&near(h.width,r.widthM)&&near(h.height,r.heightM)&&near(h.offset,r.offsetM)&&matchingSpan([point(h.offset),point(h.offset+h.width)],r.segmentM,[0,0]),'authored aperture geometry mismatch');
    }
    const projected={format:p.format,schemaVersion:p.schemaVersion,units:p.units,id:p.id,revision:p.revision,buildings:p.buildings,levels:p.levels,walls:[{id:wall.id,levelId:wall.levelId,x1:n0.x,y1:n0.y,x2:n1.x,y2:n1.y,height:wall.height,thickness:wall.thickness}],openings:hosted.map(h=>({id:h.id,wallId:h.wallId,kind:h.kind,offset:h.offset,width:h.width,height:h.height,sill:h.sill}))};
    const result=measureWallFinishDetail(projected,{...f,expectedRevision:p.revision,sourceProjectKey:projectSHA256});
    rows.push({projectSHA256,coordinationSHA256:expected,sourceSHA256:side.sourceSHA256,geometryStatus:room.geometryStatus,roomAreaM2:room.areaM2,finish:result});
  }
  const [before,after]=rows,b=before.finish,a=after.finish;
  need(near(before.roomAreaM2,after.roomAreaM2)&&near(b.grossFaceM2,a.grossFaceM2),'window-only gross face or room area changed');
  const candidateBudget={currency:a.budget.currency,knownSubtotalDelta:a.budget.knownSubtotal-b.budget.knownSubtotal,totalDelta:b.budget.total===null||a.budget.total===null?null:a.budget.total-b.budget.total,unknownRoles:[...new Set([...b.budget.unknownRoles,...a.budget.unknownRoles])],candidateOnly:true};
  await applyBudgetEvidence(rows,input);
  const quantities=a.quantities.map(q=>{const prev=one(b.quantities,'role',q.role);return {role:q.role,unit:q.unit,beforeM2:prev.areaM2,afterM2:q.areaM2,deltaM2:q.areaM2-prev.areaM2,candidateAmountDelta:prev.candidateAmount===null||q.candidateAmount===null?null:q.candidateAmount-prev.candidateAmount,amountDelta:prev.amount===null||q.amount===null?null:q.amount-prev.amount};});
  const comparable=quantities.filter(q=>q.amountDelta!==null),unknownRoles=quantities.filter(q=>q.amountDelta===null).map(q=>q.role);
  const knownSubtotalDelta=comparable.length?comparable.reduce((sum,q)=>sum+q.amountDelta,0):null;
  return {kind:'window-finish-revision/1',projectId:p0.id,levelId:w.levelId,roomId:w.roomId,openingId,wallId:f.wallId,frameId:w.frameId,frameSource:input.frameSource,nativeToModelOffsetM:offset,nativeReviewSHA256:input.expectedNativeReviewSHA256,before,after,quantities,
    openingDeductionDeltaM2:a.openingDeductionM2-b.openingDeductionM2,netFaceDeltaM2:a.netFaceM2-b.netFaceM2,
    candidateBudget,budget:{currency:a.budget.currency,knownSubtotalDelta,totalDelta:unknownRoles.length?null:knownSubtotalDelta,unknownRoles,scope:'matched caller-confirmed role pairs only; no professional approval'},
    obsoleteForNewRevision:['old-window-detail','old-wall-finish-patches','old-wall-finish-quantities','old-wall-finish-budget'],candidateOnly:true,engineeringApproved:false,quantityEligible:false,readyForConstruction:false};
}
