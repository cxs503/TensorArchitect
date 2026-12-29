/** Candidate-only bridge from replayed native window evidence and current room
 * coordination to the existing one-side finish kernel. Caller independently
 * replays the pinned CAD and verifies both coordination archives; digests here
 * bind their bytes/JSON, not professional approval or source authenticity. */
import {canonicalJSON,checkJSON,hashJSON,plain} from '../production-data.js';
import {measureWallFinishDetail} from './wall-finish-detail.js';
import {resolvedUntypedHostOpenings,resolvedFinishHostWall,finishHostSheetSource} from './window-host-geometry.js';
const need=(ok,why)=>{if(!ok)throw new RangeError('Window finish: '+why);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8;
const digest=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
function one(rows,key,value){need(Array.isArray(rows),'missing rows');const m=rows.filter(x=>x[key]===value);need(m.length===1,'missing or ambiguous '+key+' '+value);return m[0];}
function span(s){need(Array.isArray(s)&&s.length===2&&s.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)),'finite planar span required');return s;}
function matchingSpan(a,b,offset){a=span(a).map(p=>p.map((v,i)=>v+offset[i]));b=span(b);const eq=(p,q)=>p.every((v,i)=>near(v,q[i]));return eq(a[0],b[0])&&eq(a[1],b[1])||eq(a[0],b[1])&&eq(a[1],b[0]);}


/** Bind a selected measurement convention to independently replayed native
 * metering evidence. This is a receipt consumer, not a CAD reader or approval.
 * Candidate calculations can continue with missing/unresolved evidence. */
// Both source and normalized room coordinates are compared in building-local metres,
// the same frame as the replayed opening segments. Equal area is insufficient.
// Allow cyclic ordering, reversal and redundant collinear subdivisions only.
// Native receipts describe planar simple rings in metres. An area checksum and
// equal before/after coordinates alone cannot prove valid polygon topology.
const RING_EPS=1e-8;
const ringSamePoint=(a,b)=>a.every((v,i)=>near(v,b[i]));
const openRing=r=>ringSamePoint(r[0],r[r.length-1])?r.slice(0,-1):r;
function signedLineDistance(a,b,p){
  const dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy);
  return (dx*(p[1]-a[1])-dy*(p[0]-a[0]))/L;
}
function onRingSegment(a,b,p){
  return p.every((v,i)=>v>=Math.min(a[i],b[i])-RING_EPS&&v<=Math.max(a[i],b[i])+RING_EPS)&&
    Math.abs(signedLineDistance(a,b,p))<=RING_EPS;
}
function ringSegmentsMeet(a,b,c,d){
  if([0,1].some(i=>Math.max(a[i],b[i])+RING_EPS<Math.min(c[i],d[i])||
    Math.max(c[i],d[i])+RING_EPS<Math.min(a[i],b[i])))return false;
  if(onRingSegment(a,b,c)||onRingSegment(a,b,d)||onRingSegment(c,d,a)||onRingSegment(c,d,b))return true;
  const x=signedLineDistance(a,b,c),y=signedLineDistance(a,b,d),
    u=signedLineDistance(c,d,a),v=signedLineDistance(c,d,b);
  const opposite=(m,n)=>(m>RING_EPS&&n< -RING_EPS)||(n>RING_EPS&&m< -RING_EPS);
  return opposite(x,y)&&opposite(u,v);
}
function simpleNativeRing(p){
  for(let i=0;i<p.length;i++){
    const a=p[(i+p.length-1)%p.length],b=p[i],c=p[(i+1)%p.length];
    // Adjacent edges may share the vertex, but must not double back.
    if(onRingSegment(a,b,c)||onRingSegment(b,c,a))return false;
    for(let j=i+1;j<p.length;j++){
      if(j===i+1||(i===0&&j===p.length-1))continue;
      if(ringSegmentsMeet(b,c,p[j],p[(j+1)%p.length]))return false;
    }
  }
  return true;
}
function ringBounds(p){return [0,1].map(i=>[Math.min(...p.map(v=>v[i])),Math.max(...p.map(v=>v[i]))]);}
function ringBoundsDisjoint(a,b){return a.some(([lo,hi],i)=>hi+RING_EPS<b[i][0]||b[i][1]+RING_EPS<lo);}
function ringBoundariesMeet(a,b){
  if(ringBoundsDisjoint(ringBounds(a),ringBounds(b)))return false;
  return a.some((p,i)=>b.some((q,j)=>ringSegmentsMeet(p,a[(i+1)%a.length],q,b[(j+1)%b.length])));
}
function strictlyInsideRing(p,r){
  let inside=false;
  for(let i=0;i<r.length;i++){
    const a=r[i],b=r[(i+1)%r.length];
    if(onRingSegment(a,b,p))return false;
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<a[0]+(p[1]-a[1])*(b[0]-a[0])/(b[1]-a[1]))inside=!inside;
  }
  return inside;
}

function profileMatch(native,model,offset,area){
  const valid=p=>Array.isArray(p)&&p.length>=3&&p.length<=256&&p.every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite));
  if(!valid(native)||!valid(model))return false;
  const equal=(a,b)=>a.every((v,i)=>near(v,b[i]));
  function simplify(raw){
    const p=raw.map(v=>v.slice());
    if(equal(p[0],p[p.length-1]))p.pop();
    if(p.length<3||p.some((a,i)=>equal(a,p[(i+1)%p.length])))return null;
    let changed=true;
    while(changed&&p.length>3){
      changed=false;
      for(let i=0;i<p.length;i++){
        const a=p[(i+p.length-1)%p.length],b=p[i],c=p[(i+1)%p.length];
        const dx=c[0]-a[0],dy=c[1]-a[1],l=Math.hypot(dx,dy);
        if(l<=1e-8)continue;
        const x=b[0]-a[0],y=b[1]-a[1],s=(x*dx+y*dy)/l;
        if(s>1e-8&&s<l-1e-8&&Math.abs(x*dy-y*dx)/l<=1e-8){p.splice(i,1);changed=true;break;}
      }
    }
    const [x,y]=p[0];
    const computed=Math.abs(p.reduce((sum,a,i)=>{const b=p[(i+1)%p.length];return sum+(a[0]-x)*(b[1]-y)-(a[1]-y)*(b[0]-x);},0))/2;
    if(!near(computed,area)||computed<=0)return null;
    if(p.some((a,i)=>p.slice(i+1).some(b=>equal(a,b)))||!simpleNativeRing(p))return null;
    return p;
  }
  const a=simplify(native.map(p=>p.map((v,i)=>v+offset[i]))),b=simplify(model);
  if(!a||!b||a.length!==b.length)return false;
  return b.some((_,j)=>[1,-1].some(direction=>a.every((p,i)=>equal(p,b[(j+direction*i+b.length)%b.length]))));
}

// Independently reconstruct the finite role unions; CAD roles are not physical faces.
function meteringRoles(c){
  const keys=['wallColumnOnly','openingFrameOnly','both','neither'];
  if(!c.rolePartitionLengthsM&&c.edges.every(e=>!e.rolePartition))return null;
  const totals=Object.fromEntries(keys.map(k=>[k,0]));
  const sum=a=>a.reduce((s,[lo,hi])=>s+hi-lo,0);
  const merge=a=>{const out=[];for(const [lo,hi] of a.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1])){const p=out[out.length-1];if(p&&lo<=p[1])p[1]=Math.max(p[1],hi);else out.push([lo,hi]);}return out;};
  const eq=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((p,i)=>Array.isArray(p)&&p.length===2&&near(p[0],b[i][0])&&near(p[1],b[i][1]));
  for(const e of c.edges){
    need(Array.isArray(e.witnesses)&&e.rolePartition&&e.byEvidence,'missing role partition evidence');
    const wall=[],opening=[];
    for(const w of e.witnesses){
      const p=w.intervalM;
      need(typeof w.handle==='string'&&w.handle.trim()&&['wall','column','opening','frame'].includes(w.role)&&Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=0&&p[1]>p[0]&&p[1]<=e.lengthM+1e-8,'invalid role witness');
      (['wall','column'].includes(w.role)?wall:opening).push(p);
    }
    const a=merge(wall),b=merge(opening);
    for(const [name,spans] of [['wallColumn',a],['openingFrame',b]]){
      const g=e.byEvidence[name];
      need(g&&eq(g.intervalsM,spans)&&near(g.coveredM,sum(spans)),'role union mismatch');
    }
    const points=[...new Set([0,e.lengthM,...a.flat(),...b.flat()])].sort((x,y)=>x-y),bins=Object.fromEntries(keys.map(k=>[k,[]]));
    for(let i=0;i<points.length-1;i++){
      const lo=points[i],hi=points[i+1],A=a.some(p=>p[0]<=lo&&p[1]>=hi),B=b.some(p=>p[0]<=lo&&p[1]>=hi);
      bins[A?(B?'both':'wallColumnOnly'):(B?'openingFrameOnly':'neither')].push([lo,hi]);
    }
    for(const k of keys){
      const expected=merge(bins[k]),actual=e.rolePartition[k],length=sum(expected);
      need(actual&&eq(actual.intervalsM,expected)&&near(actual.lengthM,length),'role partition mismatch');totals[k]+=length;
    }
    need(eq(e.coveredIntervalsM,merge([...a,...b]))&&eq(e.uncoveredIntervalsM,merge(bins.neither)),'role and total coverage mismatch');
  }
  need(c.rolePartitionLengthsM&&keys.every(k=>near(c.rolePartitionLengthsM[k],totals[k]))&&near(Object.values(totals).reduce((a,b)=>a+b,0),c.perimeterM),'role partition perimeter mismatch');
  return totals;
}

// Independent caller source receipt: no automatic physical interpretation.
// Only a full straight thickness-offset host face with explicit wall/column
// witness coverage is supported. Partial/mitered faces remain candidates.
function physicalFaceReceipt(entry,c,roles,host,offset){
  const p=entry.physicalBoundary,invalid=reason=>({state:'unresolved',reason});
  if(!p)return invalid('missing independent physical host and finished-face receipt');
  const sourced=x=>typeof x==='string'&&x.trim()&&x.length<=500;
  if(!roles||!c||!near(roles.openingFrameOnly,0)||!near(roles.neither,0))return invalid('physical boundary requires wall-column witnesses, not symbol-only coverage');
  if(p.reviewSHA256!==entry.expectedSHA256||p.projectSHA256!==host.projectSHA256||p.wallId!==host.wall.id||p.side!==host.side||!sourced(p.source))return invalid('stale or foreign physical boundary receipt');
  if(!Array.isArray(p.edges)||p.edges.length!==c.edges.length||!Number.isInteger(p.hostEdgeIndex)||p.hostEdgeIndex<0||p.hostEdgeIndex>=c.edges.length)return invalid('incomplete physical boundary receipt');
  for(let i=0;i<c.edges.length;i++){
    const e=c.edges[i],v=p.edges[i];
    if(!v||v.edgeIndex!==i||!sourced(v.source)||!Array.isArray(v.handles)||!v.handles.length||new Set(v.handles).size!==v.handles.length)return invalid('missing physical edge source');
    const hits=e.witnesses.filter(w=>['wall','column'].includes(w.role)&&v.handles.includes(w.handle));
    if(v.handles.some(h=>typeof h!=='string'||!hits.some(w=>w.handle===h)))return invalid('physical edge references a non-wall witness');
    let cursor=0;for(const [lo,hi] of hits.map(w=>w.intervalM).sort((a,b)=>a[0]-b[0])){if(lo>cursor)return invalid('physical edge witness gap');cursor=Math.max(cursor,hi);}
    if(!near(cursor,e.lengthM))return invalid('physical edge witness incomplete');
  }
  const {wall,n0,n1,side}=host,dx=n1.x-n0.x,dy=n1.y-n0.y,L=Math.hypot(dx,dy);
  if(!(Number.isFinite(wall.thickness)&&wall.thickness>0&&L>0))return invalid('missing physical host thickness');
  const d=wall.thickness/2*(side==='left'?1:-1),face=[n0,n1].map(v=>[v.x-dy/L*d,v.y+dx/L*d]),e=c.edges[p.hostEdgeIndex];
  if(!matchingSpan([e.startM,e.endM],face,offset))return invalid('selected finished face differs from authored host face');
  return {state:'caller-verified-source-receipt',receipt:p,hostFaceM:face,engineeringApproved:false};
}

// Independent overlap replay for already validated, bounded simple rings.
 // Vertical slabs split at all vertex abscissae and proper cross-ring edge
 // intersections. Between cuts the overlap width is affine, so midpoint
 // integration is exact in real arithmetic. No polygon repair or area fitting.
function replayProfileDifference(a,b){
  const origin=a.verticesM[0];
  const rings=[a,b].map(r=>openRing(r.verticesM).map(p=>p.map((v,i)=>v-origin[i])));
  if(rings.some(r=>r.some(p=>p.some(v=>!Number.isFinite(v)))))return null;
  const edges=r=>r.map((p,i)=>[p,r[(i+1)%r.length]]).filter(([p,q])=>p[0]!==q[0]).map(([p,q])=>p[0]<q[0]?[p,q]:[q,p]);
  const [A,B]=rings.map(edges),cuts=new Set(rings.flat().map(p=>p[0]));
  const yAt=([p,q],x)=>p[1]+(q[1]-p[1])*((x-p[0])/(q[0]-p[0]));
  for(const e of A)for(const f of B){
    const lo=Math.max(e[0][0],f[0][0]),hi=Math.min(e[1][0],f[1][0]);
    if(!(hi>lo))continue;
    const u=yAt(e,lo)-yAt(f,lo),v=yAt(e,hi)-yAt(f,hi);
    if(!Number.isFinite(u)||!Number.isFinite(v))return null;
    if((u<0&&v>0)||(u>0&&v<0)){
      const t=Math.abs(u)/(Math.abs(u)+Math.abs(v)),x=lo+(hi-lo)*t;
      if(!Number.isFinite(x)||!(x>lo&&x<hi))return null;
      cuts.add(x);
    }
  }
  const xs=[...cuts].sort((p,q)=>p-q);
  const section=(es,x)=>es.filter(e=>e[0][0]<x&&x<e[1][0]).map(e=>yAt(e,x)).sort((p,q)=>p-q);
  let common=0;
  for(let k=1;k<xs.length;k++){
    const lo=xs[k-1],hi=xs[k],x=lo+(hi-lo)/2;
    if(!(x>lo&&x<hi))return null;
    const s=section(A,x),t=section(B,x);
    if(s.length%2||t.length%2||[...s,...t].some(v=>!Number.isFinite(v)))return null;
    let i=0,j=0,width=0;
    while(i<s.length&&j<t.length){
      width+=Math.max(0,Math.min(s[i+1],t[j+1])-Math.max(s[i],t[j]));
      if(s[i+1]<t[j+1])i+=2;else j+=2;
    }
    common+=width*(hi-lo);
  }
  if(!Number.isFinite(common)||common<0||common>Math.min(a.areaM2,b.areaM2)+RING_EPS)return null;
  common=Math.min(common,a.areaM2,b.areaM2);
  const innerOnly=a.areaM2-common,returnOnly=b.areaM2-common;
  return {commonAreaM2:common,innerOnlyAreaM2:innerOnly,returnOnlyAreaM2:returnOnly,
    symmetricDifferenceM2:innerOnly+returnOnly,signedAreaDeltaM2:b.areaM2-a.areaM2};
}

// Keep both independently identified source rings. Verify actual overlap as
// well as scalar conservation; never infer a physical boundary from either.
// Distinct plausible profiles never establish adoption by text-area proximity.
function pairedMeteringProfiles(m,d){
  const get=handle=>{
    const r=m.rings?.[handle];
    if(!r)return null;
    return {handle,verticesM:r.verticesM??null,areaM2:r.areaM2??null,
      perimeterM:r.perimeterM??null,layer:r.layer??null};
  };
  const inner=get(d.innerHandle),ret=get(d.returnHandle),g=d.geometricDifference;
  const valid=r=>r&&Number.isFinite(r.areaM2)&&r.areaM2>0&&
    Number.isFinite(r.perimeterM)&&r.perimeterM>0&&
    profileMatch(r.verticesM,r.verticesM,[0,0],r.areaM2)&&
    near(r.perimeterM,r.verticesM.reduce((sum,p,i)=>{
      const q=r.verticesM[(i+1)%r.verticesM.length];
      return sum+Math.hypot(q[0]-p[0],q[1]-p[1]);
    },0));
  const both=!!(valid(inner)&&valid(ret));
  const areaDeltaM2=both?ret.areaM2-inner.areaM2:null;
  const perimeterDeltaM=both?ret.perimeterM-inner.perimeterM:null;
  // A coordinate-wise match is not a bound on accumulated area error.
  // Even near-coincident rings require independent geometric replay.
  const recomputedDifference=both?replayProfileDifference(inner,ret):null;
  const equivalent=!!(both&&recomputedDifference&&near(recomputedDifference.symmetricDifferenceM2,0)&&
    near(inner.areaM2,ret.areaM2)&&profileMatch(inner.verticesM,ret.verticesM,[0,0],inner.areaM2));
  const values=[g?.commonAreaM2,g?.innerOnlyAreaM2,g?.returnOnlyAreaM2,g?.symmetricDifferenceM2];
  const consistent=!!(both&&g?.state==='candidate-only'&&g.candidateOnly!==false&&g.quantityEligible!==true&&
    recomputedDifference&&['commonAreaM2','innerOnlyAreaM2','returnOnlyAreaM2','symmetricDifferenceM2'].every(k=>near(g[k],recomputedDifference[k]))&&
    values.every(v=>Number.isFinite(v)&&v>=0)&&
    near(g.commonAreaM2+g.innerOnlyAreaM2,inner.areaM2)&&
    near(g.commonAreaM2+g.returnOnlyAreaM2,ret.areaM2)&&
    near(g.innerOnlyAreaM2+g.returnOnlyAreaM2,g.symmetricDifferenceM2)&&
    (d.areaDeltaM2===undefined||near(d.areaDeltaM2,areaDeltaM2))&&
    (d.perimeterDeltaM===undefined||near(d.perimeterDeltaM,perimeterDeltaM))&&
    (equivalent?near(g.symmetricDifferenceM2,0):g.symmetricDifferenceM2>1e-8));
  return {state:!both||!consistent?'missing-or-conflicting':equivalent?'equivalent-candidate':'distinct-unresolved',
    sourceSHA256:m.sourceSHA256,inner,return:ret,areaDeltaM2,perimeterDeltaM,
    differenceReceiptConsistent:consistent,recomputedDifference,geometricDifference:g??null,candidateOnly:true,quantityEligible:false};
}

// Consume the existing native scope receipt rather than losing the provenance
// at the finish/budget boundary. Legacy or incomplete diagnostics cannot confirm
// quantities; candidate geometry and independent arithmetic remain available.
function meteringProfileScope(m,d){
  const diagnostic=m.profileScopeDiagnostics;
  const unresolved=(reason,records=[],texts=[])=>({state:'unresolved',reason,records,texts,candidateOnly:true,quantityEligible:false});
  if(!diagnostic)return unresolved('missing native profile scope diagnostics');
  const records=diagnostic.records;
  if(diagnostic.candidateOnly!==true||diagnostic.quantityEligible!==false||diagnostic.engineeringApproved!==false||!records||typeof records!=='object'||Array.isArray(records))return unresolved('invalid native profile scope diagnostics');
  const selected=[d.innerHandle,d.returnHandle],related=new Set(selected);
  const handles=a=>Array.isArray(a)&&a.every(h=>typeof h==='string'&&h.trim())&&new Set(a).size===a.length;
  const sameHandles=(a,b)=>handles(a)&&handles(b)&&same([...a].sort(),[...b].sort());
  for(const h of selected){
    const r=records[h];
    if(!r||!handles(r.containingProfileHandles)||!handles(r.containedProfileHandles))return unresolved('missing native profile scope lineage');
    for(const k of [...r.containingProfileHandles,...r.containedProfileHandles])related.add(k);
  }
  const evidence=[...related].map(h=>records[h]).filter(Boolean);
  const textIds=new Set(evidence.flatMap(r=>[...(handles(r.interiorTextHandles)?r.interiorTextHandles:[]),...(handles(r.boundaryTextHandles)?r.boundaryTextHandles:[])]));
  const texts=[...textIds].sort().filter(h=>m.texts?.[h]).map(h=>({handle:h,text:m.texts[h].text,questionMark:m.texts[h].questionMark}));
  const reject=reason=>unresolved(reason,evidence,texts);
  if(diagnostic.state!=='candidate-only'||diagnostic.nestingComplete!==true)return reject('native profile nesting unresolved');
  for(const h of selected){
    const r=records[h],ring=m.rings[h];
    if(!ring||r.sourceHandle!==h||typeof r.sourceOwnerHandle!=='string'||!r.sourceOwnerHandle.trim()||!same(r.handlePath,[h])||r.sourceScope!=='direct-modelspace'||r.blockNestingDepth!==0||r.sourceClosed!==true||r.candidateOnly!==true||r.quantityEligible!==false||r.engineeringApproved!==false||!near(r.areaM2,ring.areaM2)||r.layer!==ring.layer||!sameHandles(r.interiorTextHandles,ring.interiorTextHandles)||!sameHandles(r.boundaryTextHandles,ring.boundaryTextHandles)||!sameHandles(r.selectedTextHandles,m.selectedTextHandles.filter(k=>ring.interiorTextHandles.includes(k))))return reject('native profile scope disagrees with selected ring');
    for(const [field,reverse] of [['containingProfileHandles','containedProfileHandles'],['containedProfileHandles','containingProfileHandles']]){
      if(r[field].some(k=>k===h||records[k]?.sourceHandle!==k||!handles(records[k]?.[reverse])||!records[k][reverse].includes(h)))return reject('native profile scope nesting lineage mismatch');
    }
    if(r.scopeClass!=='selected-label-outline-candidate'||r.selectedTextHandles.length!==1||r.interiorTextHandles.length!==1||r.boundaryTextHandles.length!==0)return reject('selected native profile scope ambiguous');
  }
  if(texts.length!==textIds.size||texts.some(t=>typeof t.text!=='string'||typeof t.questionMark!=='boolean'))return reject('missing native profile scope label evidence');
  return {state:'candidate-evidence-complete',records:evidence,texts,candidateOnly:true,quantityEligible:false};
}

async function meteringBasis(entry,w,side,room,authoredRoom,offset,host){
  if(entry===undefined||entry===null)return {state:'missing',confirmationBlocked:true,reasons:['missing native metering receipt']};
  plain(entry,['review','expectedSHA256','roomId','levelId','frameId','convention','selectionSource','physicalBoundary'],'metering basis');
  const m=entry.review,d=m?.profileDifference;
  need(digest(entry.expectedSHA256)&&await hashJSON(m)===entry.expectedSHA256,'stale metering receipt');
  need(entry.roomId===w.roomId&&entry.levelId===w.levelId&&entry.frameId===w.frameId&&typeof entry.selectionSource==='string'&&entry.selectionSource.trim()&&entry.selectionSource.length<=500,'foreign metering scope or missing convention source');
  need(m.kind==='native-metering-review/1'&&m.units==='m'&&m.sourceSHA256===side.sourceSHA256&&m.candidateOnly===true&&m.quantityEligible===false&&m.engineeringApproved===false,'foreign or invalid metering receipt');
  need(['inner','return'].includes(entry.convention)&&d&&typeof d.innerHandle==='string'&&typeof d.returnHandle==='string'&&d.innerHandle!==d.returnHandle,'explicit metering convention required');
  const profileHandle=entry.convention==='inner'?d.innerHandle:d.returnHandle;
  const ring=m.rings?.[profileHandle],coverage=m.edgeCoverage?.profiles?.[profileHandle];
  need(ring&&Number.isFinite(ring.areaM2)&&ring.areaM2>0&&Number.isFinite(ring.perimeterM)&&ring.perimeterM>0&&Array.isArray(ring.verticesM)&&ring.verticesM.length>=3,'invalid selected metering ring');
  need(Array.isArray(m.selectedTextHandles)&&m.selectedTextHandles.length>0&&new Set(m.selectedTextHandles).size===m.selectedTextHandles.length&&Array.isArray(d.competingTextHandles),'invalid metering text evidence');
  const texts=m.selectedTextHandles.map(h=>{const t=m.texts?.[h];need(t&&typeof t.text==='string'&&typeof t.questionMark==='boolean','missing selected text evidence');return {handle:h,text:t.text,questionMark:t.questionMark};});
  const reasons=[];
  const profilePair=pairedMeteringProfiles(m,d);
  const profileScope=meteringProfileScope(m,d);
  if(profileScope.state!=='candidate-evidence-complete')reasons.push(profileScope.reason);
  if(profilePair.state==='missing-or-conflicting')reasons.push('missing or conflicting paired metering geometry');
  if(profilePair.state==='distinct-unresolved')reasons.push('distinct metering profiles require boundary-role confirmation');
  if(texts.some(t=>t.questionMark||/[?？]/.test(t.text)))reasons.push('question-mark text');
  if(d.state!=='candidate-only'||d.competingTextHandles.length||texts.length!==1)reasons.push('ambiguous space evidence');
  if(!near(ring.areaM2,room.areaM2))reasons.push('selected area differs from coordinated room');
  const noHoles=Array.isArray(authoredRoom.holes)&&authoredRoom.holes.length===0&&
    (!authoredRoom.holeBoundaries||authoredRoom.holeBoundaries.length===0)&&(!authoredRoom.extraHoles||authoredRoom.extraHoles.length===0);
  const profileMatched=noHoles&&profileMatch(ring.verticesM,authoredRoom.profile,offset,room.areaM2);
  if(!profileMatched)reasons.push('selected profile not matched to authored room geometry');
  if(d.geometricDifference?.state!=='candidate-only')reasons.push('unresolved geometric difference');
  if(m.edgeCoverage?.state==='unresolved')reasons.push('unresolved block coverage');
  const insert=m.edgeCoverage?.insertWitnesses;
  if(insert){
    need(insert.sourceSHA256===side.sourceSHA256&&insert.levelId===w.levelId&&insert.frameId===w.frameId&&same(insert.offsetM,[0,0])&&insert.candidateOnly===true&&insert.quantityEligible===false&&Array.isArray(insert.selections),'foreign metering block receipt');
    if(insert.selections.some(s=>s.state!=='candidate-only'))reasons.push('unresolved block selection');
  }
  let roleLengthsM=null;
  if(!coverage)reasons.push('missing selected edge coverage');
  else{
    need(coverage.candidateOnly===true&&coverage.quantityEligible===false&&Array.isArray(coverage.edges)&&coverage.edges.length===ring.verticesM.length&&near(coverage.perimeterM,ring.perimeterM),'invalid selected edge coverage');
    let covered=0,gap=0;
    for(let i=0;i<coverage.edges.length;i++){
      const e=coverage.edges[i],a=ring.verticesM[i],b=ring.verticesM[(i+1)%ring.verticesM.length];
      need(e.edgeIndex===i&&same(e.startM,a)&&same(e.endM,b)&&span([a,b])&&near(e.lengthM,Math.hypot(b[0]-a[0],b[1]-a[1]))&&e.lengthM>0,'metering edge geometry mismatch');
      const intervals=(v)=>{need(Array.isArray(v),'invalid coverage intervals');let end=0,sum=0;for(const p of v){need(Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=end&&p[1]>p[0]&&p[1]<=e.lengthM+1e-8,'invalid finite coverage interval');sum+=p[1]-p[0];end=p[1];}return sum;};
      need(near(intervals(e.coveredIntervalsM),e.coveredM)&&near(intervals(e.uncoveredIntervalsM),e.uncoveredM)&&near(e.coveredM+e.uncoveredM,e.lengthM),'metering interval conservation mismatch');
      // Verify covered and uncovered intervals partition the edge, not just sum to its length.
      let cursor=0;for(const p of [...e.coveredIntervalsM,...e.uncoveredIntervalsM].sort((a,b)=>a[0]-b[0])){need(near(p[0],cursor),'overlapping or missing coverage partition');cursor=p[1];}need(near(cursor,e.lengthM),'incomplete coverage partition');
      covered+=e.coveredM;gap+=e.uncoveredM;
    }
    need(near(covered,coverage.coveredM)&&near(gap,coverage.uncoveredM)&&near(covered+gap,ring.perimeterM),'metering perimeter conservation mismatch');
    if(gap>1e-8)reasons.push('uncovered selected boundary');
    roleLengthsM=meteringRoles(coverage);
    if(!roleLengthsM)reasons.push('missing native role partition');
    else if(roleLengthsM.openingFrameOnly>1e-8)reasons.push('symbol-only boundary coverage');
  }
  const physicalBoundary=physicalFaceReceipt(entry,coverage,roleLengthsM,host,offset);
  if(physicalBoundary.state==='unresolved')reasons.push(physicalBoundary.reason);
  // Equal scalar areas do not establish a common physical boundary. The
  // explicit replay ring must agree with the selected metering ring before
  // caller-confirmed quantities can be associated with it. Legacy receipts
  // without explicit geometry keep their existing interface-only behavior.
  if(near(room.areaM2,side.netAreaM2)&&side.roomRingM!==undefined&&
    (!Array.isArray(side.holes)||side.holes.length!==0||
      !profileMatch(side.roomRingM,ring.verticesM,[0,0],room.areaM2)))
    reasons.push('equal-area native window and selected metering profiles differ');
  // The window replay ring and BIM clear-area ring need not be the same
  // measurement convention. Never infer the other ring from the area delta.
  // Require actual coordinate matches to both pinned native profiles and
  // conservation of the explicitly replayed difference. This path authorizes
  // only a candidate finish calculation; a role mapping remains unconfirmed.
  let distinctAreaBasis;
  if(!near(room.areaM2,side.netAreaM2)){
    const alternateHandle=entry.convention==='inner'?d.returnHandle:d.innerHandle;
    const alternate=m.rings?.[alternateHandle],g=d.geometricDifference;
    const inner=m.rings?.[d.innerHandle],ret=m.rings?.[d.returnHandle];
    const areas=[g?.commonAreaM2,g?.innerOnlyAreaM2,g?.returnOnlyAreaM2,g?.symmetricDifferenceM2];
    need(profilePair.differenceReceiptConsistent&&profileMatched&&Array.isArray(side.holes)&&side.holes.length===0&&
      alternate&&near(alternate.areaM2,side.netAreaM2)&&profileMatch(alternate.verticesM,side.roomRingM,[0,0],side.netAreaM2)&&
      g?.state==='candidate-only'&&g.candidateOnly===true&&g.quantityEligible===false&&
      areas.every(v=>Number.isFinite(v)&&v>=0)&&near(g.commonAreaM2+g.innerOnlyAreaM2,inner?.areaM2)&&
      near(g.commonAreaM2+g.returnOnlyAreaM2,ret?.areaM2)&&near(g.innerOnlyAreaM2+g.returnOnlyAreaM2,g.symmetricDifferenceM2),
      'room area evidence mismatch: independently matched distinct source profiles required');
    distinctAreaBasis={state:'distinct-matched-candidate-profiles',nativeWindowProfileHandle:alternateHandle,
      selectedNetProfileHandle:profileHandle,nativeWindowAreaM2:side.netAreaM2,authoredNetAreaM2:room.areaM2,
      netMinusNativeM2:room.areaM2-side.netAreaM2,candidateOnly:true,quantityEligible:false};
    reasons.push('distinct native window and authored net area profiles require boundary-role confirmation');
  }
  return {state:reasons.length?'unresolved':'candidate-evidence-complete',confirmationBlocked:reasons.length>0,reasons,reviewSHA256:entry.expectedSHA256,sourceSHA256:m.sourceSHA256,levelId:entry.levelId,frameId:entry.frameId,roomId:entry.roomId,convention:entry.convention,selectionSource:entry.selectionSource,profileHandle,profileMatched,profilePair,profileScope,roleLengthsM,physicalBoundary,areaM2:ring.areaM2,perimeterM:ring.perimeterM,coveredM:coverage?.coveredM??null,uncoveredM:coverage?.uncoveredM??null,texts,competingTextHandles:d.competingTextHandles,geometricDifference:d.geometricDifference??null,...(distinctAreaBasis?{distinctAreaBasis}:{}),candidateOnly:true,quantityEligible:false};
}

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
      const basisSHA256=await hashJSON({kind:'window-finish-budget-basis/1',projectSHA256:row.projectSHA256,coordinationSHA256:row.coordinationSHA256,sourceSHA256:row.sourceSHA256,geometryStatus:row.geometryStatus,metering:row.metering,nativeReviewSHA256:input.expectedNativeReviewSHA256,frameSource:input.frameSource,offsetM:input.nativeToModelOffsetM,finish:raw,role:q.role});
      const e=byBasis.get(basisSHA256);
      if(e)byBasis.delete(basisSHA256);
      const quantityEvidence=e?.quantity??null,rateEvidence=e?.rate??null;
      need(!quantityEvidence||row.geometryStatus==='source-confirmed','quantity confirmation conflicts with provisional geometry');
      need(!quantityEvidence||!row.metering.confirmationBlocked,'quantity confirmation requires resolved metering evidence');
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

// Compare the same priced roles on both revisions. A subtotal with no
// comparable role is unknown, not a numeric zero. Genuine zero amounts
// (zero quantity or explicitly sourced zero price) remain comparable.
function candidateBudgetDifference(b,a){
  const pairs=a.quantities.map(q=>{
    const prev=one(b.quantities,'role',q.role);
    return {role:q.role,delta:prev.amount===null||q.amount===null?null:q.amount-prev.amount};
  });
  const comparable=pairs.filter(q=>q.delta!==null);
  const unknownRoles=pairs.filter(q=>q.delta===null).map(q=>q.role);
  const knownSubtotalDelta=comparable.length?comparable.reduce((sum,q)=>sum+q.delta,0):null;
  return {currency:a.budget.currency,knownSubtotalDelta,totalDelta:unknownRoles.length?null:knownSubtotalDelta,unknownRoles,candidateOnly:true};
}

// The native producer already proves simple rings and containment. Recheck the
// downstream receipt's geometry and net area, not just its declared scalar.
// Hole rings may be reordered/reversed; never equate distinct equal-area holes.
function nativeProfileLineage(before,after){
  const present=s=>s.roomRingM!==undefined||s.holes!==undefined;
  if(!present(before)&&!present(after))return; // legacy interface-only candidate inputs
  function area(r){
    need(Array.isArray(r)&&r.length>=3&&r.length<=256&&r.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)),'invalid native room profile');
    const [x,y]=r[0],a=Math.abs(r.reduce((sum,p,i)=>{const q=r[(i+1)%r.length];return sum+(p[0]-x)*(q[1]-y)-(p[1]-y)*(q[0]-x);},0))/2;
    need(profileMatch(r,r,[0,0],a),'invalid native room profile');return a;
  }
  function inspect(s){
    need(Array.isArray(s.holes)&&s.holes.length<=256,'missing or invalid native room holes');
    const gross=area(s.roomRingM),holes=s.holes.map(r=>({ring:r,area:area(r)}));
    const outer=openRing(s.roomRingM),rings=holes.map(h=>openRing(h.ring));
    for(let i=0;i<rings.length;i++){
      const h=rings[i];
      need(!ringBoundariesMeet(outer,h)&&strictlyInsideRing(h[0],outer),'native room hole outside or touching outer profile');
      for(let j=0;j<i;j++){
        const q=rings[j];
        need(!ringBoundariesMeet(q,h)&&!strictlyInsideRing(h[0],q)&&!strictlyInsideRing(q[0],h),'native room holes overlap, touch or nest');
      }
    }
    need(near(gross-holes.reduce((sum,h)=>sum+h.area,0),s.netAreaM2),'native room profile net area mismatch');
    return {gross,holes};
  }
  const b=inspect(before),a=inspect(after);
  need(near(b.gross,a.gross)&&profileMatch(before.roomRingM,after.roomRingM,[0,0],b.gross)&&b.holes.length===a.holes.length,'native room profile changed across window-only revision');
  const remaining=a.holes.slice();
  for(const h of b.holes){
    const i=remaining.findIndex(q=>near(h.area,q.area)&&profileMatch(h.ring,q.ring,[0,0],h.area));
    need(i>=0,'native room hole changed across window-only revision');remaining.splice(i,1);
  }
}

export async function compareWindowFinishRevision(input){
  input=structuredClone(checkJSON(input));plain(input,['beforeProject','afterProject','beforeCoordination','afterCoordination','nativeReview','expectedNativeReviewSHA256','expectedBeforeCoordinationSHA256','expectedAfterCoordinationSHA256','nativeToModelOffsetM','frameSource','finish','confirmations','metering'],'window finish revision');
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
  if(input.metering!==undefined){plain(input.metering,['before','after'],'metering pair');need(input.metering.before&&input.metering.after&&input.metering.before.convention===input.metering.after.convention,'both metering revisions and unchanged convention required');}
  const rows=[];
  for(const [p,c,side,expected,entry] of [[p0,c0,w.before,input.expectedBeforeCoordinationSHA256,input.metering?.before],[p1,c1,w.after,input.expectedAfterCoordinationSHA256,input.metering?.after]]){
    const projectSHA256=await hashJSON(p);
    need(digest(expected)&&await hashJSON(c)===expected&&c.format==='tensorarchitect-room-opening-coordination/1'&&c.stage==='review-only'&&c.engineeringApproved===false&&c.readyForConstruction===false&&c.projectId===p.id&&c.projectRevision===p.revision&&c.projectSHA256===projectSHA256,'stale or foreign coordination');
    const room=one(c.rooms,'spaceId',w.roomId),auth=p.bim.authoring,wall=resolvedFinishHostWall(p,one(auth.walls,'id',f.wallId)),hosted=resolvedUntypedHostOpenings(p,wall),o=one(hosted,'id',openingId),a=one(room.apertures,'openingId',openingId);
    need(room.levelId===w.levelId&&wall.levelId===w.levelId&&a.wallId===wall.id&&a.kind==='window'&&near(o.width,a.widthM)&&near(o.height,a.heightM)&&near(o.offset,a.offsetM)&&near(o.width,side.widthM)&&near(o.height,w.height.valueM)&&matchingSpan(side.segmentM,a.segmentM,offset),'window, level or finite span mismatch');
    need(['source-confirmed','provisional'].includes(room.geometryStatus)&&Number.isFinite(room.areaM2)&&room.areaM2>0&&Number.isFinite(side.netAreaM2)&&side.netAreaM2>0,'room area evidence mismatch');
    // Narrow adapter: fixed-height, axis-aligned authored wall; explicit wall layers, untyped openings.
    // Convert actual endpoints/hosted openings to the existing base kernel, not a new takeoff algorithm.
    const authoredRoom=one(auth.rooms,'id',w.roomId),edge=one(authoredRoom.boundary,'wallId',wall.id);
    need(authoredRoom.levelId===wall.levelId&&typeof edge.reverse==='boolean'&&f.side===(edge.reverse?'right':'left'),'finish side differs from authored room boundary');
    const level=one(p.levels,'id',wall.levelId),n0=one(auth.nodes,'id',wall.startNodeId),n1=one(auth.nodes,'id',wall.endNodeId);
    need(wall.heightMode==='fixed'&&n0.buildingId===level.buildingId&&n1.buildingId===level.buildingId&&[n0.x,n0.y,n1.x,n1.y].every(Number.isFinite),'fixed wall and same-building endpoints required');
    const length=Math.hypot(n1.x-n0.x,n1.y-n0.y);need(length>.05,'invalid wall length');
    // The wall and hosted openings have been checked by the shared finish adapters.
    const hostApertures=room.apertures.filter(x=>x.wallId===wall.id);need(hostApertures.length===hosted.length,'incomplete hosted aperture inventory');
    for(const h of hosted){
      const r=one(hostApertures,'openingId',h.id),point=d=>[n0.x+d*(n1.x-n0.x)/length,n0.y+d*(n1.y-n0.y)/length];
      need(r.kind===h.kind&&near(h.width,r.widthM)&&near(h.height,r.heightM)&&near(h.offset,r.offsetM)&&matchingSpan([point(h.offset),point(h.offset+h.width)],r.segmentM,[0,0]),'authored aperture geometry mismatch');
    }
    const projected={format:p.format,schemaVersion:p.schemaVersion,units:p.units,id:p.id,revision:p.revision,buildings:p.buildings,levels:p.levels,walls:[{id:wall.id,levelId:wall.levelId,x1:n0.x,y1:n0.y,x2:n1.x,y2:n1.y,height:wall.height,thickness:wall.thickness}],openings:hosted.map(h=>({id:h.id,wallId:h.wallId,kind:h.kind,offset:h.offset,width:h.width,height:h.height,sill:h.sill}))};
    const result=measureWallFinishDetail(projected,{...f,expectedRevision:p.revision,sourceProjectKey:projectSHA256});
    if(wall.constructionLayers.length){
      const netHostAreaM2=length*wall.height-hosted.reduce((sum,h)=>sum+h.width*h.height,0);
      need(Number.isFinite(netHostAreaM2)&&netHostAreaM2>=0,'invalid full host layer area');
      result.hostConstruction={netHostAreaM2,layers:wall.constructionLayers.map(l=>({...l,netVolumeM3:netHostAreaM2*l.thickness})),scope:'whole rough host; not installed material or budget',candidateOnly:true,quantityEligible:false};
    }
    const metering=await meteringBasis(entry,w,side,room,authoredRoom,offset,{projectSHA256,wall,n0,n1,side:f.side});
    need(near(room.areaM2,side.netAreaM2)||metering.distinctAreaBasis?.state==='distinct-matched-candidate-profiles','room area evidence mismatch');
    const building=one(p.buildings,'id',level.buildingId);
    rows.push({projectSHA256,coordinationSHA256:expected,sourceSHA256:side.sourceSHA256,geometryStatus:room.geometryStatus,roomAreaM2:room.areaM2,metering,finish:result,
      hostSheetSource:finishHostSheetSource(wall,hosted,n0,n1,level,building)});
  }
  const [before,after]=rows,b=before.finish,a=after.finish;
  if(before.metering.distinctAreaBasis||after.metering.distinctAreaBasis){
    need(before.metering.distinctAreaBasis&&after.metering.distinctAreaBasis&&near(w.before.netAreaM2,w.after.netAreaM2)&&profileMatch(w.before.roomRingM,w.after.roomRingM,[0,0],w.before.netAreaM2),'distinct native room profile changed across window-only revision');
  }
  nativeProfileLineage(w.before,w.after);
  need(near(before.roomAreaM2,after.roomAreaM2)&&near(b.grossFaceM2,a.grossFaceM2),'window-only gross face or room area changed');
  const candidateBudget=candidateBudgetDifference(b,a);
  await applyBudgetEvidence(rows,input);
  const quantities=a.quantities.map(q=>{const prev=one(b.quantities,'role',q.role);return {role:q.role,unit:q.unit,beforeM2:prev.areaM2,afterM2:q.areaM2,deltaM2:q.areaM2-prev.areaM2,candidateAmountDelta:prev.candidateAmount===null||q.candidateAmount===null?null:q.candidateAmount-prev.candidateAmount,amountDelta:prev.amount===null||q.amount===null?null:q.amount-prev.amount};});
  const comparable=quantities.filter(q=>q.amountDelta!==null),unknownRoles=quantities.filter(q=>q.amountDelta===null).map(q=>q.role);
  const knownSubtotalDelta=comparable.length?comparable.reduce((sum,q)=>sum+q.amountDelta,0):null;
  return {kind:'window-finish-revision/1',projectId:p0.id,levelId:w.levelId,roomId:w.roomId,openingId,wallId:f.wallId,frameId:w.frameId,frameSource:input.frameSource,nativeToModelOffsetM:offset,nativeReviewSHA256:input.expectedNativeReviewSHA256,before,after,quantities,
    openingDeductionDeltaM2:a.openingDeductionM2-b.openingDeductionM2,netFaceDeltaM2:a.netFaceM2-b.netFaceM2,
    candidateBudget,budget:{currency:a.budget.currency,knownSubtotalDelta,totalDelta:unknownRoles.length?null:knownSubtotalDelta,unknownRoles,scope:'matched caller-confirmed role pairs only; no professional approval'},
    obsoleteForNewRevision:['old-window-detail','old-wall-finish-patches','old-wall-finish-quantities','old-wall-finish-budget'],candidateOnly:true,engineeringApproved:false,quantityEligible:false,readyForConstruction:false};
}
