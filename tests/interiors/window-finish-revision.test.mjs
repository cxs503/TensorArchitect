import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {compareWindowFinishRevision as compare} from '../../dist/core/interiors/window-finish-revision.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`),source='independent synthetic adapter inputs';
const quote=value=>({value,source,region:'synthetic region',date:'2026-12-20'});
async function pin(x){x.expectedNativeReviewSHA256=await hashJSON(x.nativeReview);x.expectedBeforeCoordinationSHA256=await hashJSON(x.beforeCoordination);x.expectedAfterCoordinationSHA256=await hashJSON(x.afterCoordination);return x;}
async function fixture(){
 const beforeProject={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:1,buildings:[{id:'B',x:0,y:0}],levels:[{id:'L',buildingId:'B',elevation:0}],walls:[],openings:[],bim:{assignments:[],authoring:{nodes:[{id:'N0',buildingId:'B',x:0,y:0},{id:'N1',buildingId:'B',x:6,y:0}],walls:[{id:'W',levelId:'L',startNodeId:'N0',endNodeId:'N1',heightMode:'fixed',height:3,thickness:.2}],rooms:[{id:'R',levelId:'L',profile:[[0,0],[6,0],[6,4],[0,4]],holes:[],boundary:[{wallId:'W',reverse:false}]}],openings:[{id:'F',wallId:'W',kind:'window',anchor:'start',offset:2,width:1,sill:1,height:1.2},{id:'D',wallId:'W',kind:'door',anchor:'start',offset:.5,width:.8,sill:0,height:2}]}}};
 const afterProject=structuredClone(beforeProject);afterProject.revision=2;afterProject.bim.authoring.openings[0].width=1.5;
 const c=async p=>({format:'tensorarchitect-room-opening-coordination/1',stage:'review-only',engineeringApproved:false,readyForConstruction:false,projectId:p.id,projectRevision:p.revision,projectSHA256:await hashJSON(p),rooms:[{spaceId:'R',levelId:'L',areaM2:24,geometryStatus:'provisional',apertures:p.bim.authoring.openings.map(o=>({openingId:o.id,wallId:o.wallId,kind:o.kind,widthM:o.width,heightM:o.height,offsetM:o.offset,segmentM:[[o.offset,0],[o.offset+o.width,0]]}))}]});
 const side=(p,d)=>({sourceSHA256:d.repeat(64),handlePath:['A'],widthM:p.bim.authoring.openings[0].width,segmentM:[[2,.1],[2+p.bim.authoring.openings[0].width,.1]],netAreaM2:24,issues:[]});
 // These are explicit synthetic interface inputs, NOT receipts of a CAD or coordination execution.
 const nativeReview={kind:'window-revision-review/1',projectId:'P',levelId:'L',roomId:'R',openingId:'F',frameId:'frame',units:'m',sourceReplayVerified:true,twoEndedRoomSupport:true,candidateOnly:true,engineeringApproved:false,height:{state:'confirmed',valueM:1.2,source},previousSourceSHA256:'a'.repeat(64),before:side(beforeProject,'a'),after:side(afterProject,'b')};
 const finish={wallId:'W',side:'left',bottomM:0,topM:2.8,skirtingHeightM:.1,measurementSource:source,currency:'CNY',revealDetails:[{openingId:'F',depthM:{start:.06,end:.06,head:.06,sill:.06},source},{openingId:'D',depthM:{start:.08,end:.08,head:.08,sill:0},source}],rates:{wall:quote(50),skirting:quote(100),reveal:null}};
 return pin({beforeProject,afterProject,beforeCoordination:await c(beforeProject),afterCoordination:await c(afterProject),nativeReview,nativeToModelOffsetM:[0,-.1],frameSource:source,finish});
}
function area(p){const [a,b,,d]=p.vertices,u=b.map((x,i)=>x-a[i]),v=d.map((x,i)=>x-a[i]);return Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);}
test('actual model save/reopen and one width edit recompute finish polygons, quantities, missing rate',async()=>{const x=await fixture(),dir=mkdtempSync(join(tmpdir(),'ta-finish-revision-'));try{for(const k of ['beforeProject','afterProject']){const p=join(dir,k+'.json');writeFileSync(p,JSON.stringify(x[k]));x[k]=JSON.parse(readFileSync(p,'utf8'));}const saved=JSON.stringify(x),r=await compare(x);close(r.openingDeductionDeltaM2,.5*1.2);close(r.netFaceDeltaM2,-.6);const q=Object.fromEntries(r.quantities.map(q=>[q.role,q]));close(q.wall.deltaM2,-.6);close(q.skirting.deltaM2,0);close(q.reveal.deltaM2,2*.5*.06);close(r.candidateBudget.knownSubtotalDelta,-30);assert.equal(r.candidateBudget.totalDelta,null);assert.deepEqual(r.candidateBudget.unknownRoles,['reveal']);assert.equal(r.budget.knownSubtotalDelta,null);assert.equal(r.budget.totalDelta,null);assert.deepEqual(r.budget.unknownRoles,['wall','skirting','reveal']);for(const s of [r.before,r.after])for(const p of s.finish.patches)close(area(p),p.areaM2);assert.deepEqual(r.before.finish.patches.filter(p=>p.openingId==='D'),r.after.finish.patches.filter(p=>p.openingId==='D'));assert.equal(r.before.roomAreaM2,r.after.roomAreaM2);assert.equal(r.quantityEligible,false);assert.equal(JSON.stringify(x),saved);}finally{rmSync(dir,{recursive:true,force:true});}});
test('explicit fixed rates produce a bounded delta rather than unknown total',async()=>{const x=await fixture();x.finish.rates.reveal=quote(200);const r=await compare(x);close(r.candidateBudget.totalDelta,-30+12);assert.equal(r.budget.totalDelta,null);});
test('stale receipt, foreign project, unsupported native, changed other opening, wrong span and typed host reject',async()=>{for(const [mutate,rePin] of [[x=>x.nativeReview.after.widthM=1.6,false],[x=>x.afterCoordination.projectId='foreign',true],[x=>x.nativeReview.twoEndedRoomSupport=false,true],[x=>x.afterProject.bim.authoring.openings[1].width=.9,true],[x=>x.nativeToModelOffsetM=[0,0],true],[x=>{x.beforeProject.bim.authoring.walls[0].typeId='T';x.afterProject.bim.authoring.walls[0].typeId='T';},true],[x=>x.nativeReview.height.state='provisional',true],[x=>x.nativeReview.previousSourceSHA256='b'.repeat(64),true],[x=>x.finish.side='right',true],[x=>x.afterCoordination.rooms[0].apertures.pop(),true],[x=>x.afterCoordination.rooms[0].apertures[0].segmentM=[[3,0],[4.5,0]],true],[x=>x.nativeReview.before.issues.push('ambiguous'),true],[x=>x.afterCoordination.readyForConstruction=true,true]]){const x=await fixture();mutate(x);if(rePin){x.beforeCoordination.projectSHA256=await hashJSON(x.beforeProject);x.afterCoordination.projectSHA256=await hashJSON(x.afterProject);await pin(x);}await assert.rejects(compare(x));}});
test('clipped finish band uses actual clipped cut, not full native rectangle',async()=>{const x=await fixture();x.finish.topM=1.6;x.finish.revealDetails[0].depthM.head=0;x.finish.revealDetails[1].depthM.head=0;const r=await compare(x);close(r.openingDeductionDeltaM2,.5*.6);close(r.netFaceDeltaM2,-.3);close(r.quantities.find(q=>q.role==='reveal').deltaM2,.5*.06);});

const confirmation=q=>({basisSHA256:q.basisSHA256,quantity:{state:'confirmed',source},rate:{state:'confirmed',source}});

// Explicit synthetic witnesses and source receipt, not native replay or approval.
function edgeRoles(e,wallEnd=e.lengthM,frameEnd=0){
 const L=e.lengthM,I=(a,b)=>b>a?[[a,b]]:[],a=I(0,wallEnd),b=I(0,frameEnd),covered=Math.max(wallEnd,frameEnd);
 const bins={wallColumnOnly:I(frameEnd,wallEnd),openingFrameOnly:I(wallEnd,frameEnd),both:I(0,Math.min(wallEnd,frameEnd)),neither:I(covered,L)};
 Object.assign(e,{coveredIntervalsM:I(0,covered),uncoveredIntervalsM:I(covered,L),coveredM:covered,uncoveredM:L-covered,
 witnesses:[...(wallEnd?[{handle:'L'+e.edgeIndex,role:'wall',intervalM:[0,wallEnd]}]:[]),...(frameEnd?[{handle:'F'+e.edgeIndex,role:'frame',intervalM:[0,frameEnd]}]:[])],
 byEvidence:{wallColumn:{intervalsM:a,coveredM:wallEnd},openingFrame:{intervalsM:b,coveredM:frameEnd}},
 rolePartition:Object.fromEntries(Object.entries(bins).map(([k,v])=>[k,{intervalsM:v,lengthM:v.reduce((s,[a,b])=>s+b-a,0)}]))});
}
function summarizeRoles(c){
 c.rolePartitionLengthsM=Object.fromEntries(['wallColumnOnly','openingFrameOnly','both','neither'].map(k=>[k,c.edges.reduce((s,e)=>s+e.rolePartition[k].lengthM,0)]));
 c.coveredM=c.edges.reduce((s,e)=>s+e.coveredM,0);c.uncoveredM=c.edges.reduce((s,e)=>s+e.uncoveredM,0);
}
async function attachMetering(x){
  // Independent synthetic receipt-shaped data; not proof of native replay.
  const make=async (side,project)=>{
    const verticesM=[[0,.2],[6,.2],[6,4.2],[0,4.2]],edges=verticesM.map((a,i)=>{const b=verticesM[(i+1)%4],L=Math.hypot(b[0]-a[0],b[1]-a[1]);return {edgeIndex:i,startM:a,endM:b,lengthM:L,coveredIntervalsM:[[0,L]],uncoveredIntervalsM:[],coveredM:L,uncoveredM:0};});
    const ring={verticesM,areaM2:24,perimeterM:20},review={kind:'native-metering-review/1',sourceSHA256:side.sourceSHA256,units:'m',candidateOnly:true,quantityEligible:false,engineeringApproved:false,selectedTextHandles:['T'],texts:{T:{text:'SYNTHETIC ROOM',questionMark:false}},rings:{I:ring,R:structuredClone(ring)},profileDifference:{innerHandle:'I',returnHandle:'R',state:'candidate-only',competingTextHandles:[],geometricDifference:{state:'candidate-only',commonAreaM2:24,innerOnlyAreaM2:0,returnOnlyAreaM2:0,symmetricDifferenceM2:0}},edgeCoverage:{profiles:{I:{edges,perimeterM:20,coveredM:20,uncoveredM:0,candidateOnly:true,quantityEligible:false}}}};
    // Explicit interface-only provenance fixture for the current native reader.
    for(const r of Object.values(review.rings))Object.assign(r,{layer:'SYNTHETIC',interiorTextHandles:['T'],boundaryTextHandles:[]});
    review.profileScopeDiagnostics={state:'candidate-only',nestingComplete:true,candidateOnly:true,quantityEligible:false,engineeringApproved:false,records:Object.fromEntries(Object.entries(review.rings).map(([h,r])=>[h,{sourceHandle:h,sourceOwnerHandle:'OWNER',handlePath:[h],sourceScope:'direct-modelspace',blockNestingDepth:0,sourceClosed:true,layer:r.layer,areaM2:r.areaM2,interiorTextHandles:['T'],boundaryTextHandles:[],selectedTextHandles:['T'],containingProfileHandles:[],containedProfileHandles:[],scopeClass:'selected-label-outline-candidate',candidateOnly:true,quantityEligible:false,engineeringApproved:false}]))};
    const coverage=review.edgeCoverage.profiles.I;edges.forEach(e=>edgeRoles(e));summarizeRoles(coverage);
    const expectedSHA256=await hashJSON(review);
    return {review,expectedSHA256,roomId:'R',levelId:'L',frameId:'frame',convention:'inner',selectionSource:source,physicalBoundary:{reviewSHA256:expectedSHA256,projectSHA256:await hashJSON(project),wallId:'W',side:'left',hostEdgeIndex:0,source,edges:edges.map(e=>({edgeIndex:e.edgeIndex,handles:['L'+e.edgeIndex],source}))}};
  };
  x.metering={before:await make(x.nativeReview.before,x.beforeProject),after:await make(x.nativeReview.after,x.afterProject)};
  return x;
}

async function confirmedFixture(){const x=await fixture();x.finish.rates.reveal=quote(200);
 // Axis y=0 and actual left face y=0.1; original aperture span unchanged.
 for(const [p,c] of [[x.beforeProject,x.beforeCoordination],[x.afterProject,x.afterCoordination]]){
   p.bim.authoring.rooms[0].profile=p.bim.authoring.rooms[0].profile.map(([u,v])=>[u,v+.1]);c.projectSHA256=await hashJSON(p);c.rooms[0].geometryStatus='source-confirmed';
 }
 await attachMetering(x);return pin(x);}
test('confirmed budget uses only matching evidence-bound role pairs, never unlike subsets',async()=>{
 const x=await confirmedFixture(),initial=await compare(x);
 assert.equal(initial.budget.knownSubtotalDelta,null);
 const b=initial.before.finish.quantities,a=initial.after.finish.quantities;
 x.confirmations=[confirmation(b[0]),confirmation(a[1])];
 const unmatched=await compare(x);assert.equal(unmatched.budget.knownSubtotalDelta,null);assert.equal(unmatched.budget.totalDelta,null);
 x.confirmations.push(confirmation(a[0]));
 const partial=await compare(x);close(partial.budget.knownSubtotalDelta,-30);assert.equal(partial.budget.totalDelta,null);assert.deepEqual(partial.budget.unknownRoles,['skirting','reveal']);
 x.confirmations=[...b,...a].map(confirmation);
 const complete=await compare(x);close(complete.budget.totalDelta,-18);assert.equal(complete.quantityEligible,false);assert.equal(complete.engineeringApproved,false);
 assert.deepEqual(complete.budget.unknownRoles,[]);
});
test('candidate quantity, absent rate, stale or duplicate evidence never becomes confirmed cost',async()=>{
 const x=await confirmedFixture(),r=await compare(x),q=r.before.finish.quantities[0];
 x.confirmations=[{...confirmation(q),rate:null}];assert.equal((await compare(x)).before.finish.quantities[0].amount,null);
 x.confirmations=[confirmation(q),confirmation(q)];await assert.rejects(compare(x),/duplicate/);
 x.confirmations=[confirmation(q)];x.finish.rates.wall=quote(51);await assert.rejects(compare(x),/stale or foreign/);
 const p=await fixture(),s=await compare(p);p.confirmations=[confirmation(s.before.finish.quantities[0])];await assert.rejects(compare(p),/provisional geometry/);
 const m=await confirmedFixture();m.finish.rates.reveal=null;const n=await compare(m);m.confirmations=[confirmation(n.before.finish.quantities[2])];await assert.rejects(compare(m),/missing rate/);
});

test('metering evidence is bound to exact native revision and convention without promoting candidate geometry',async()=>{
 const x=await confirmedFixture(),r=await compare(x);
 assert.equal(r.before.metering.state,'candidate-evidence-complete');assert.equal(r.before.metering.quantityEligible,false);assert.equal(r.budget.totalDelta,null);
 x.confirmations=[...r.before.finish.quantities,...r.after.finish.quantities].map(confirmation);close((await compare(x)).budget.totalDelta,-18);
 x.metering.after.selectionSource='another source';await assert.rejects(compare(x),/stale or foreign budget/);
 const y=await confirmedFixture();y.metering.after.review.texts.T.text='SYNTHETIC?';await assert.rejects(compare(y),/stale metering/);
 y.metering.after.expectedSHA256=await hashJSON(y.metering.after.review);const z=await compare(y);assert.equal(z.after.metering.confirmationBlocked,true);assert.ok(z.after.metering.reasons.includes('question-mark text'));
 y.confirmations=[confirmation(z.after.finish.quantities[0])];await assert.rejects(compare(y),/resolved metering/);
});
test('missing, uncovered, mixed-frame or mixed-convention metering cannot silently confirm quantity',async()=>{
 const x=await confirmedFixture();delete x.metering;const r=await compare(x);assert.equal(r.after.metering.state,'missing');close(r.netFaceDeltaM2,-.6);
 x.confirmations=[confirmation(r.after.finish.quantities[0])];await assert.rejects(compare(x),/resolved metering/);
 const y=await confirmedFixture(),c=y.metering.after.review.edgeCoverage.profiles.I,e=c.edges[0];edgeRoles(e,5,0);summarizeRoles(c);y.metering.after.expectedSHA256=await hashJSON(y.metering.after.review);
 const gap=await compare(y);assert.equal(gap.after.metering.uncoveredM,1);assert.equal(gap.after.metering.confirmationBlocked,true);
 y.confirmations=[confirmation(gap.after.finish.quantities[0])];await assert.rejects(compare(y),/resolved metering/);
 for(const mutate of [v=>v.metering.after.frameId='wrong',v=>v.metering.after.convention='return',v=>v.metering.after.review.sourceSHA256=v.nativeReview.before.sourceSHA256,v=>{const e=v.metering.after.review.edgeCoverage.profiles.I.edges[0];e.coveredIntervalsM=[[0,5]];e.uncoveredIntervalsM=[[4,5]];e.coveredM=5;e.uncoveredM=1;}]){const v=await confirmedFixture();mutate(v);v.metering.after.expectedSHA256=await hashJSON(v.metering.after.review);await assert.rejects(compare(v));}
});

test('equal-area displaced native profile cannot confirm current room quantities',async()=>{
 const x=await confirmedFixture(),entry=x.metering.after,review=entry.review;
 const ring=review.rings.I,coverage=review.edgeCoverage.profiles.I;
 ring.verticesM=ring.verticesM.map(([u,v])=>[u+.5,v]);
 coverage.edges.forEach((e,i)=>{e.startM=ring.verticesM[i];e.endM=ring.verticesM[(i+1)%ring.verticesM.length];});
 entry.expectedSHA256=await hashJSON(review);
 const r=await compare(x);assert.equal(r.after.metering.profileMatched,false);assert.equal(r.after.metering.confirmationBlocked,true);
 close(r.after.metering.areaM2,r.after.roomAreaM2);close(r.netFaceDeltaM2,-.6);
 x.confirmations=[confirmation(r.after.finish.quantities[0])];await assert.rejects(compare(x),/resolved metering/);
});
test('authored profile cyclic reversal and collinear split preserve identity; missing or holed geometry blocks confirmation',async()=>{
 for(const kind of ['equivalent','missing','hole','wrong-shape']){
   const x=await confirmedFixture();
   for(const p of [x.beforeProject,x.afterProject]){
     const r=p.bim.authoring.rooms[0];
     if(kind==='equivalent')r.profile=[[6,4.1],[6,.1],[3,.1],[0,.1],[0,4.1]];
     if(kind==='missing')delete r.profile;
     if(kind==='hole')r.holes=[[[1,1],[2,1],[2,2],[1,2]]];
     if(kind==='wrong-shape')r.profile=[[0,0],[8,0],[8,3],[0,3]];
   }
   x.beforeCoordination.projectSHA256=await hashJSON(x.beforeProject);x.afterCoordination.projectSHA256=await hashJSON(x.afterProject);await pin(x);
   if(kind==='equivalent'){x.metering.before.physicalBoundary.projectSHA256=x.beforeCoordination.projectSHA256;x.metering.after.physicalBoundary.projectSHA256=x.afterCoordination.projectSHA256;}
   const r=await compare(x);assert.equal(r.before.metering.profileMatched,kind==='equivalent');assert.equal(r.after.metering.confirmationBlocked,kind!=='equivalent');
   close(r.netFaceDeltaM2,-.6);
   x.confirmations=[...r.before.finish.quantities,...r.after.finish.quantities].map(confirmation);
   if(kind==='equivalent')close((await compare(x)).budget.totalDelta,-18);
   else await assert.rejects(compare(x),/resolved metering/);
 }
});

async function distinctFixture(){
 const x=await confirmedFixture();
 for(const side of ['before','after']){
   const verticesM=[[0,.2],[7,.2],[7,4.2],[0,4.2]],m=x.metering[side].review;
   Object.assign(x.nativeReview[side],{netAreaM2:28,roomRingM:[...verticesM,verticesM[0]],holes:[]});
   m.rings.R={verticesM,areaM2:28,perimeterM:22};
   m.profileDifference.geometricDifference={state:'candidate-only',candidateOnly:true,quantityEligible:false,commonAreaM2:24,innerOnlyAreaM2:0,returnOnlyAreaM2:4,symmetricDifferenceM2:4};
   x.metering[side].expectedSHA256=await hashJSON(m);
 }
 return pin(x);
}
test('distinct source-paired area conventions allow candidate finish only, never quantity confirmation',async()=>{
 const x=await distinctFixture(),r=await compare(x);
 for(const s of [r.before,r.after]){assert.equal(s.metering.profileMatched,true);assert.equal(s.metering.confirmationBlocked,true);close(s.metering.distinctAreaBasis.netMinusNativeM2,-4);}
 close(r.netFaceDeltaM2,-.6);assert.equal(r.budget.totalDelta,null);assert.equal(r.engineeringApproved,false);
 x.confirmations=[confirmation(r.after.finish.quantities[0])];await assert.rejects(compare(x),/resolved metering/);
});
test('distinct area convention rejects missing, shifted, holed, nonconserving or mixed revision evidence',async()=>{
 for(const mutate of [
   x=>{delete x.metering;},
   x=>{x.metering.after.review.rings.R.verticesM=x.metering.after.review.rings.R.verticesM.map(([a,b])=>[a+1,b]);},
   x=>{x.nativeReview.after.roomRingM=x.nativeReview.after.roomRingM.map(([a,b])=>[a+1,b]);},
   x=>{x.nativeReview.after.holes=[[[1,1],[2,1],[2,2],[1,2]]];},
   x=>{x.metering.after.review.profileDifference.geometricDifference.commonAreaM2=23;},
   x=>{x.nativeReview.after.netAreaM2=24;},
   x=>{const r=x.metering.after.review.rings.R;r.verticesM=r.verticesM.map(([a,b])=>[a+1,b]);x.nativeReview.after.roomRingM=[...r.verticesM,r.verticesM[0]];}
 ]){const x=await distinctFixture();mutate(x);if(x.metering)for(const side of ['before','after'])x.metering[side].expectedSHA256=await hashJSON(x.metering[side].review);await pin(x);await assert.rejects(compare(x),/room area evidence mismatch|distinct native room profile changed/);}
});

test('candidate delta is unknown with no comparable priced roles; explicit zero is distinct from missing',async()=>{
 const x=await fixture();x.finish.rates={wall:null,skirting:null,reveal:null};
 const r=await compare(x);
 assert.ok(r.before.finish.quantities.every(q=>q.areaM2>0));
 assert.ok(r.after.finish.quantities.every(q=>q.areaM2>0));
 assert.equal(r.candidateBudget.knownSubtotalDelta,null);
 assert.equal(r.candidateBudget.totalDelta,null);
 assert.deepEqual(r.candidateBudget.unknownRoles,['wall','skirting','reveal']);
 assert.ok(r.quantities.every(q=>q.candidateAmountDelta===null));
 close(r.netFaceDeltaM2,-.6);
 x.finish.rates.wall=quote(0);
 const z=await compare(x);
 assert.equal(z.candidateBudget.knownSubtotalDelta,0);
 assert.equal(z.candidateBudget.totalDelta,null);
 assert.deepEqual(z.candidateBudget.unknownRoles,['skirting','reveal']);
 x.finish.rates.wall=quote(50);
 const p=await compare(x);close(p.candidateBudget.knownSubtotalDelta,-30);
 assert.equal(p.candidateBudget.totalDelta,null);
 assert.deepEqual(p.candidateBudget.unknownRoles,['skirting','reveal']);
 assert.equal(p.budget.totalDelta,null);
});

test('replayed roles do not allow a fully covered symbol-only edge to confirm quantity',async()=>{
 const x=await confirmedFixture(),m=x.metering.after,c=m.review.edgeCoverage.profiles.I,e=c.edges[0];
 edgeRoles(e,0,e.lengthM);summarizeRoles(c);m.expectedSHA256=await hashJSON(m.review);m.physicalBoundary.reviewSHA256=m.expectedSHA256;
 const r=await compare(x);close(r.after.metering.coveredM,20);close(r.after.metering.roleLengthsM.openingFrameOnly,6);assert.equal(r.after.metering.confirmationBlocked,true);close(r.netFaceDeltaM2,-.6);
 x.confirmations=[confirmation(r.after.finish.quantities[0])];await assert.rejects(compare(x),/resolved metering/);
 delete x.confirmations;e.rolePartition.openingFrameOnly.lengthM=5;m.expectedSHA256=await hashJSON(m.review);await assert.rejects(compare(x),/role partition mismatch/);
});
test('complete candidate wall roles need a pinned physical face receipt',async()=>{
 for(const kind of ['missing','stale','wrong-host','wrong-side','wrong-edge','wrong-handle','legacy']){
  const x=await confirmedFixture(),m=x.metering.after;
  if(kind==='missing')delete m.physicalBoundary;
  if(kind==='stale')m.physicalBoundary.projectSHA256='0'.repeat(64);
  if(kind==='wrong-host')m.physicalBoundary.wallId='foreign';
  if(kind==='wrong-side')m.physicalBoundary.side='right';
  if(kind==='wrong-edge')m.physicalBoundary.hostEdgeIndex=1;
  if(kind==='wrong-handle')m.physicalBoundary.edges[0].handles=['fake'];
  if(kind==='legacy'){const c=m.review.edgeCoverage.profiles.I;delete c.rolePartitionLengthsM;c.edges.forEach(e=>delete e.rolePartition);m.expectedSHA256=await hashJSON(m.review);}
  const r=await compare(x);assert.equal(r.after.metering.confirmationBlocked,true);close(r.netFaceDeltaM2,-.6);
  x.confirmations=[confirmation(r.after.finish.quantities[0])];await assert.rejects(compare(x),/resolved metering/);
 }
 const x=await confirmedFixture(),r=await compare(x);assert.equal(r.before.metering.physicalBoundary.state,'caller-verified-source-receipt');assert.deepEqual(r.before.metering.physicalBoundary.hostFaceM,[[0,.1],[6,.1]]);
});

import {json,sha256,utf8} from '../../dist/core/production-data.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {buildWindowFinishDelivery} from '../../dist/core/interiors/window-finish-delivery.js';

/** Interface-level public fixture using the actual production ZIP writer; not
 * a native source replay. The existing WP-015 Python replay separately runs the
 * real createProductionDelivery entry before calling the same adapter. */
async function archiveFixture(c,project){
 const workspace={revision:c.projectRevision,project},workspaceSHA256=await hashJSON(workspace),request={expectedWorkspaceSHA256:workspaceSHA256,mechanical:{expectedProjectSHA256:c.projectSHA256,sourceRevision:'public fixture',rooms:c.rooms.map(r=>({spaceId:r.spaceId}))}};
 c.wholeBuildingVerified=false;
 Object.assign(c,{workspaceSHA256,requestSHA256:await hashJSON(request)});
 // Explicit synthetic discipline receipts following the existing producer contract.
 // No structural calculation or service design is claimed by this fixture.
 const structure={format:'tensorarchitect-building-structural-review',schemaVersion:1,project:{id:project.id,revision:project.revision,sha256:c.projectSHA256},
   packetSHA256:await hashJSON({}),stage:'inventory',coverage:{active:1},wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
 structure.reviewSHA256=await hashJSON(structure);
 Object.assign(c,{structuralReviewSHA256:structure.reviewSHA256,structuralStage:structure.stage,coverage:structure.coverage});
 const association={projectId:project.id,revision:project.revision,projectSHA256:c.projectSHA256,inputSHA256:await hashJSON({...request.mechanical,project})};
 const mechanical={schema:'tensorarchitect.room-opening-delivery/1',association,condition:null,parameters:request.mechanical.rooms,rooms:[],engineeringApproved:false,readyForConstruction:false};
 for(const [i,selected] of c.rooms.entries()){
   const row={spaceId:selected.spaceId,levelId:selected.levelId,areaM2:selected.areaM2,geometryStatus:selected.geometryStatus,wallBinding:null,sensibleW:null,requiredFlowM3S:null,issues:[{code:'synthetic missing condition'}]};
   row.dependencySHA256=await hashJSON({condition:null,parameters:mechanical.parameters[i],room:row});
   mechanical.rooms.push(row);
   Object.assign(selected,{wallBinding:row.wallBinding,sensibleW:row.sensibleW,requiredFlowM3S:row.requiredFlowM3S,mechanicalIssueCount:row.issues.length,mechanicalDependencySHA256:row.dependencySHA256});
 }
 c.mechanicalInputSHA256=association.inputSHA256;
 const names=['index.json','request.json','structure.json','mechanical.json','equipment.csv','room-1/plan.svg','room-1/system.svg'];
 const files=names.map((name,i)=>({name:'room-coordination/'+name,mime:'application/json',content:i===0?json(c):i===1?json(request):i===2?json(structure):i===3?json(mechanical):json({publicSyntheticFixture:true,name})}));
 files.push({name:'design-production.json',mime:'application/json',content:json(workspace)});
 const manifest={format:'tensorarchitect-production-delivery',schemaVersion:1,workspaceSHA256,engineeringApproved:false,readyForConstruction:false,files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})))};
 files.push({name:'manifest.json',mime:'application/json',content:json(manifest)});
 const bytes=createDesignArchive(files);
 return {roomCoordination:c,manifest,files,bytes,zipSHA256:await sha256(bytes)};
}
async function deliveryFixture(){
 const input=await fixture(),before=await archiveFixture(input.beforeCoordination,input.beforeProject),after=await archiveFixture(input.afterCoordination,input.afterProject);
 await pin(input);
 return {input,archives:{before,after,expectedBeforeZIP:before.zipSHA256,expectedAfterZIP:after.zipSHA256}};
}
test('finish delivery binds current production ZIP inventory and preserves unknown budget',async()=>{
 const {input,archives}=await deliveryFixture(),before=archives.before.bytes.slice(),after=archives.after.bytes.slice();
 const d=await buildWindowFinishDelivery(input,archives);
 close(d.revision.netFaceDeltaM2,-.6);close(d.revision.candidateBudget.knownSubtotalDelta,-30);
 assert.equal(d.revision.candidateBudget.totalDelta,null);assert.equal(d.binding.engineeringApproved,false);
 assert.equal(d.binding.before.zipSHA256,archives.expectedBeforeZIP);assert.equal(d.binding.after.zipSHA256,archives.expectedAfterZIP);
 assert.equal(d.files.length,3);for(const f of d.binding.files)assert.equal(f.sha256,await sha256(d.files.find(x=>x.name===f.name).content));
 assert.deepEqual(archives.before.bytes,before);assert.deepEqual(archives.after.bytes,after);
});
test('finish delivery rejects tampered bytes, detached manifest, repacked stale index and mixed revision',async()=>{
 for(const kind of ['zip','file','manifest','repack','mix','missing']){
  const {input,archives}=await deliveryFixture(),a=archives.after;
  if(kind==='zip')a.bytes[0]^=1;
  if(kind==='file')a.files[0].content+=' ';
  if(kind==='manifest')a.manifest.workspaceSHA256='0'.repeat(64);
  if(kind==='repack'){a.bytes=createDesignArchive(a.files.slice().reverse());a.zipSHA256=archives.expectedAfterZIP=await sha256(a.bytes);}
  if(kind==='mix'){archives.after=archives.before;archives.expectedAfterZIP=archives.expectedBeforeZIP;}
  if(kind==='missing'){a.files.pop();}
  await assert.rejects(buildWindowFinishDelivery(input,archives),/Window finish archive/);
 }
});

async function repinWorkspaceArchive(input,archives,kind){
 const a=archives.after,idx=a.roomCoordination;
 const w=a.files.find(f=>f.name==='design-production.json');
 if(kind==='missing')a.files=a.files.filter(f=>f!==w);
 else {
  const workspace=JSON.parse(w.content);
  workspace.project.bim.authoring.openings[0].width+=.25;
  w.content=json(workspace);
  if(kind==='foreign-project'){
   idx.workspaceSHA256=await hashJSON(workspace);
   const request=JSON.parse(a.files.find(f=>f.name==='room-coordination/request.json').content);request.expectedWorkspaceSHA256=idx.workspaceSHA256;
   idx.requestSHA256=await hashJSON(request);
   a.manifest.workspaceSHA256=idx.workspaceSHA256;
   a.files.find(f=>f.name==='room-coordination/index.json').content=json(idx);
   a.files.find(f=>f.name==='room-coordination/request.json').content=json(request);
   await pin(input);
  }
 }
 a.manifest.files=await Promise.all(a.files.filter(f=>f.name!=='manifest.json').map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})));
 a.files.find(f=>f.name==='manifest.json').content=json(a.manifest);
 a.bytes=createDesignArchive(a.files);
 a.zipSHA256=archives.expectedAfterZIP=await sha256(a.bytes);
}
test('fresh ZIP digest cannot hide missing, stale or foreign archived editable model',async()=>{
 for(const [kind,error] of [['missing',/missing archived workspace/],['stale',/archived workspace digest mismatch/],['foreign-project',/archived project differs from coordination/]]){
  const {input,archives}=await deliveryFixture();
  await repinWorkspaceArchive(input,archives,kind);
  await assert.rejects(buildWindowFinishDelivery(input,archives),error);
 }
});

async function repinScopeArchive(input,archives,kind){
 const a=archives.after,idx=a.roomCoordination,f=a.files.find(f=>f.name==='room-coordination/request.json'),request=JSON.parse(f.content);
 if(kind==='whole')idx.wholeBuildingVerified=true;
 if(kind==='missing')delete request.mechanical;
 if(kind==='wrong')request.mechanical.rooms[0].spaceId='OTHER';
 if(kind==='duplicate'){idx.rooms.push(structuredClone(idx.rooms[0]));request.mechanical.rooms.push(structuredClone(request.mechanical.rooms[0]));}
 if(kind==='changed'){idx.rooms.push({...structuredClone(idx.rooms[0]),spaceId:'OTHER'});request.mechanical.rooms.push({spaceId:'OTHER'});}
 idx.requestSHA256=await hashJSON(request);f.content=json(request);
 a.files.find(f=>f.name==='room-coordination/index.json').content=json(idx);
 if(kind==='duplicate'||kind==='changed')for(const suffix of ['plan.svg','system.svg'])a.files.push({name:'room-coordination/room-2/'+suffix,mime:'image/svg+xml',content:'<svg/>'});
 a.manifest.files=await Promise.all(a.files.filter(f=>f.name!=='manifest.json').map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})));
 a.files.find(f=>f.name==='manifest.json').content=json(a.manifest);
 a.bytes=createDesignArchive(a.files);a.zipSHA256=archives.expectedAfterZIP=await sha256(a.bytes);await pin(input);
}
test('repinned archive cannot widen or contradict selected coordination scope',async()=>{
 for(const [kind,error] of [['whole',/not review-only/],['missing',/missing declared room scope/],['wrong',/scope mismatch/],['duplicate',/scope mismatch/],['changed',/changed coordination room scope/]]){
  const {input,archives}=await deliveryFixture();await repinScopeArchive(input,archives,kind);
  await assert.rejects(buildWindowFinishDelivery(input,archives),error);
 }
});
test('detached finish table and binding preserve narrow scope and missing source quantity gate',async()=>{
 const {input,archives}=await deliveryFixture(),d=await buildWindowFinishDelivery(input,archives);
 assert.deepEqual(d.binding.scope,{kind:'single-window-host-wall-finish',projectId:'P',levelId:'L',roomId:'R',wallId:'W',openingId:'F',wholeBuildingVerified:false});
 assert.deepEqual(d.binding.before.scope.selectedRooms,[{spaceId:'R',levelId:'L'}]);
 assert.equal(d.binding.quantityGate.before.confirmationBlocked,true);assert.equal(d.binding.quantityGate.after.confirmationBlocked,true);
 assert.equal(d.binding.quantityGate.after.reviewSHA256,null);assert.equal(d.revision.budget.totalDelta,null);
 const [header,...lines]=d.files.find(f=>f.name.endsWith('quantities.csv')).content.trim().split(/\r?\n/);
 const parse=line=>line.split(',').map(v=>v.replace(/^"|"$/g,''));
 const keys=parse(header);assert.equal(lines.length,3);
 for(const line of lines){const q=Object.fromEntries(parse(line).map((v,i)=>[keys[i],v]));assert.equal(q.scope,d.binding.scope.kind);assert.equal(q.room_id,'R');assert.equal(q.after_source_sha256,input.nativeReview.after.sourceSHA256);assert.equal(q.after_confirmation_blocked,'true');assert.equal(q.whole_building_verified,'false');assert.equal(q.engineering_approved,'false');assert.equal(q.confirmed_subset_amount_delta,'');}
});

test('fresh ZIP and manifest pins cannot substitute stale structural or mechanical receipts',async()=>{
 for(const [kind,error] of [['old-structure',/structural receipt digest/],['structure-rehash',/structural receipt digest/],['old-mechanical',/mechanical receipt association/],['room-modified',/mechanical room receipt digest/],['room-rehash',/mechanical room receipt digest/],['parameters',/mechanical receipt association/]]){
  const {input,archives}=await deliveryFixture(),a=archives.after;
  const name='room-coordination/'+(kind.includes('structure')?'structure.json':'mechanical.json'),f=a.files.find(x=>x.name===name),body=JSON.parse(f.content);
  if(kind.startsWith('old-'))f.content=archives.before.files.find(x=>x.name===name).content;
  else {
   if(kind==='structure-rehash'){body.stage='topology-review';delete body.reviewSHA256;body.reviewSHA256=await hashJSON(body);}
   if(kind==='room-modified'||kind==='room-rehash'){const row=body.rooms[0];row.sensibleW=200;if(kind==='room-rehash'){delete row.dependencySHA256;row.dependencySHA256=await hashJSON({condition:body.condition,parameters:body.parameters[0],room:row});}}
   if(kind==='parameters')body.parameters[0].spaceId='OTHER';
   f.content=json(body);
  }
  a.manifest.files=await Promise.all(a.files.filter(x=>x.name!=='manifest.json').map(x=>({name:x.name,mime:x.mime,bytes:utf8.encode(x.content).length,sha256:null})));
  for(const item of a.manifest.files)item.sha256=await sha256(a.files.find(x=>x.name===item.name).content);
  a.files.find(x=>x.name==='manifest.json').content=json(a.manifest);
  a.bytes=createDesignArchive(a.files);a.zipSHA256=archives.expectedAfterZIP=await sha256(a.bytes);
  await assert.rejects(buildWindowFinishDelivery(input,archives),error);
 }
});
test('finish binding preserves current discipline receipt hashes without claiming approval',async()=>{
 const {input,archives}=await deliveryFixture(),d=await buildWindowFinishDelivery(input,archives);
 assert.equal(d.binding.after.disciplineReceipts.structuralReviewSHA256,input.afterCoordination.structuralReviewSHA256);
 assert.equal(d.binding.after.disciplineReceipts.mechanicalInputSHA256,input.afterCoordination.mechanicalInputSHA256);
 assert.deepEqual(d.binding.after.disciplineReceipts.mechanicalRoomDependencies,[{spaceId:'R',levelId:'L',sha256:input.afterCoordination.rooms[0].mechanicalDependencySHA256}]);
 assert.equal(d.binding.engineeringApproved,false);close(d.revision.netFaceDeltaM2,-.6);
});

test('explicit native profiles remain geometrically identical through a window-only edit, even with equal net area',async()=>{
  async function explicit(withHole=false){
    const x=await fixture(),outer=withHole?[[0,0],[7,0],[7,4],[0,4],[0,0]]:[[0,0],[6,0],[6,4],[0,4],[0,0]];
    for(const side of ['before','after']){
      x.nativeReview[side].roomRingM=structuredClone(outer);
      x.nativeReview[side].holes=withHole?[[[1,1],[3,1],[3,3],[1,3],[1,1]]]:[];
    }
    return pin(x);
  }
  for(const withHole of [false,true]){
    const x=await explicit(withHole);
    x.nativeReview.after.roomRingM.reverse();
    for(const h of x.nativeReview.after.holes)h.reverse();
    await pin(x);
    const result=await compare(x);close(result.netFaceDeltaM2,-.6);assert.equal(result.quantityEligible,false);
  }
  for(const [withHole,mutate] of [
    [false,x=>{x.nativeReview.after.roomRingM=x.nativeReview.after.roomRingM.map(([a,b])=>[a+1,b]);}],
    [false,x=>{delete x.nativeReview.after.roomRingM;}],
    [false,x=>{x.nativeReview.after.roomRingM=[[0,0],[7,0],[7,4],[0,4],[0,0]];}],
    [true,x=>{x.nativeReview.after.holes[0]=x.nativeReview.after.holes[0].map(([a,b])=>[a+1,b]);}],
    [true,x=>{x.nativeReview.after.holes=[];}],
  ]){
    const x=await explicit(withHole);mutate(x);await pin(x);
    await assert.rejects(compare(x),/native room (profile|hole)/);
  }
});

test('equal-area explicit native window and metering rings must match for caller-confirmed quantities',async()=>{
 for(const kind of ['matched','reversed','shifted']){
   const x=await confirmedFixture();
   for(const s of ['before','after']){
     const selected=x.metering[s].review.rings.I.verticesM;
     const ring=selected.map(([u,v])=>[u+(kind==='shifted'?.5:0),v]);
     x.nativeReview[s].roomRingM=kind==='reversed'?ring.reverse():ring;
     x.nativeReview[s].holes=[];
   }
   await pin(x);const r=await compare(x);
   close(r.netFaceDeltaM2,-.6);
   assert.equal(r.after.metering.profileMatched,true);
   assert.equal(r.after.metering.confirmationBlocked,kind==='shifted');
   x.confirmations=[...r.before.finish.quantities,...r.after.finish.quantities].map(confirmation);
   if(kind==='shifted'){
     assert.ok(r.after.metering.reasons.includes('equal-area native window and selected metering profiles differ'));
     await assert.rejects(compare(x),/resolved metering/);
   }else close((await compare(x)).budget.totalDelta,-18);
 }
});

async function dualProfileFixture(kind){
 const x=await confirmedFixture();
 for(const s of ['before','after']){
   const entry=x.metering[s],m=entry.review,d=m.profileDifference,selected=m.rings.I;
   x.nativeReview[s].roomRingM=structuredClone(selected.verticesM);x.nativeReview[s].holes=[];
   if(kind==='missing')delete m.rings.R;
   else if(kind==='shifted'||kind==='forged-zero'){
     // Independent parallel candidate faces 0.1 m apart, equal 6 x 4 m areas.
     // Analytic overlap 6 x 3.9 = 23.4 m²; each exclusive strip 0.6 m².
     m.rings.R.verticesM=selected.verticesM.map(([u,v])=>[u,v+.1]);
     m.rings.R.layer='alternate-synthetic-face';m.rings.I.layer='selected-synthetic-face';
     if(kind==='shifted')d.geometricDifference={state:'candidate-only',candidateOnly:true,quantityEligible:false,
       commonAreaM2:23.4,innerOnlyAreaM2:.6,returnOnlyAreaM2:.6,symmetricDifferenceM2:1.2};
   }else if(kind==='bad-perimeter')m.rings.R.perimeterM=21;
   else if(kind==='reversed')m.rings.R.verticesM.reverse();
   d.areaDeltaM2=0;d.perimeterDeltaM=0;
   entry.expectedSHA256=await hashJSON(m);entry.physicalBoundary.reviewSHA256=entry.expectedSHA256;
 }
 return pin(x);
}
test('paired source-ring evidence retains equal-area alternate geometry and blocks unresolved adoption',async()=>{
 for(const kind of ['equivalent','reversed','shifted','forged-zero','missing','bad-perimeter']){
   const x=await dualProfileFixture(kind),r=await compare(x),pair=r.after.metering.profilePair;
   const accepted=['equivalent','reversed'].includes(kind);
   assert.equal(r.after.metering.profileMatched,true);close(r.netFaceDeltaM2,-.6);
   assert.equal(pair.inner.handle,'I');assert.equal(pair.return?.handle??null,kind==='missing'?null:'R');
   assert.equal(pair.state,accepted?'equivalent-candidate':kind==='shifted'?'distinct-unresolved':'missing-or-conflicting');
   assert.equal(r.after.metering.confirmationBlocked,!accepted);
   if(kind==='shifted'){close(pair.areaDeltaM2,0);close(pair.geometricDifference.symmetricDifferenceM2,1.2);
     assert.notDeepEqual(pair.inner.verticesM,pair.return.verticesM);}
   x.confirmations=[...r.before.finish.quantities,...r.after.finish.quantities].map(confirmation);
   if(accepted)close((await compare(x)).budget.totalDelta,-18);
   else await assert.rejects(compare(x),/resolved metering/);
 }
});

test('window-only replay rejects impossible native topology even when net area and revision rings agree',async()=>{
 const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
 const cases=[
  ['simple',rect(0,0,7,4),[rect(1,1,2,2)],true],
  ['disjoint',rect(0,0,8,4),[rect(1,1,2,2),rect(5,1,2,2)],true],
  ['collinear',[[0,0],[3,0],[6,0],[6,4],[0,4],[0,0]],[],true],
  ['crossed',[[0,0],[6,6],[0,6],[14,0]],[],false],
  ['outside',rect(0,0,7,4),[rect(8,1,2,2)],false],
  ['touch',rect(0,0,7,4),[rect(0,1,2,2)],false],
  ['overlap',rect(0,0,8,4),[rect(1,1,2,2),rect(2,1,2,2)],false],
  ['hole-touch',rect(0,0,8,4),[rect(1,1,2,2),rect(3,1,2,2)],false],
  ['nested',rect(0,0,7.25,4),[rect(1,1,2,2),rect(1.5,1.5,1,1)],false],
 ];
 for(const [name,outer,holes,valid] of cases){
  const x=await fixture();
  Object.assign(x.nativeReview.before,{roomRingM:outer,holes});
  Object.assign(x.nativeReview.after,{roomRingM:outer.slice().reverse(),holes:holes.map(h=>h.slice().reverse()).reverse()});
  await pin(x);
  if(valid){const result=await compare(x);close(result.netFaceDeltaM2,-.6);assert.equal(result.quantityEligible,false);}
  else await assert.rejects(compare(x),/native room (profile|hole)/,name);
 }
});

test('actual paired geometry difference rejects false but scalar-conserved overlap',async()=>{
 for(const [kind,common,vertices] of [
   ['shifted',23.4,null],
   ['false-shifted',22,null],
   ['disjoint',0,[[8,.2],[14,.2],[14,4.2],[8,4.2]]],
   ['false-disjoint',5,[[8,.2],[14,.2],[14,4.2],[8,4.2]]],
 ]){
   const x=await dualProfileFixture('shifted');
   for(const s of ['before','after']){
     const e=x.metering[s],m=e.review;
     if(vertices)m.rings.R.verticesM=structuredClone(vertices);
     m.profileDifference.geometricDifference={state:'candidate-only',candidateOnly:true,quantityEligible:false,commonAreaM2:common,innerOnlyAreaM2:24-common,returnOnlyAreaM2:24-common,symmetricDifferenceM2:48-2*common};
     e.expectedSHA256=await hashJSON(m);e.physicalBoundary.reviewSHA256=e.expectedSHA256;
   }
   const r=await compare(x),p=r.after.metering.profilePair;
   close(p.recomputedDifference.commonAreaM2,kind.includes('disjoint')?0:23.4);
   close(p.recomputedDifference.signedAreaDeltaM2,0);
   assert.equal(p.state,kind.startsWith('false')?'missing-or-conflicting':'distinct-unresolved');
   assert.equal(r.after.metering.confirmationBlocked,true);close(r.netFaceDeltaM2,-.6);
 }
 const x=await distinctFixture();
 for(const s of ['before','after']){
   const e=x.metering[s];
   Object.assign(e.review.profileDifference.geometricDifference,{commonAreaM2:23,innerOnlyAreaM2:1,returnOnlyAreaM2:5,symmetricDifferenceM2:6});
   e.expectedSHA256=await hashJSON(e.review);
 }
 await assert.rejects(compare(x),/room area evidence mismatch/);
});


test('coordinate proximity cannot bypass independent paired area replay or confirm a false zero difference',async()=>{
 const dy=5e-9,area=24,exclusive=6*dy;
 for(const [kind,shift,declared,state] of [
   ['same',0,0,'equivalent-candidate'],
   ['honest-thin-offset',dy,exclusive,'distinct-unresolved'],
   ['false-zero',dy,0,'missing-or-conflicting'],
 ]){
   const x=await dualProfileFixture('equivalent');
   for(const s of ['before','after']){
     const e=x.metering[s],m=e.review;
     m.rings.R.verticesM=m.rings.I.verticesM.map(([u,v])=>[u,v+shift]);
     m.profileDifference.geometricDifference={state:'candidate-only',candidateOnly:true,quantityEligible:false,
       commonAreaM2:area-declared,innerOnlyAreaM2:declared,returnOnlyAreaM2:declared,symmetricDifferenceM2:2*declared};
     e.expectedSHA256=await hashJSON(m);e.physicalBoundary.reviewSHA256=e.expectedSHA256;
   }
   const r=await compare(x),p=r.after.metering.profilePair;
   assert.equal(p.state,state,kind);close(p.recomputedDifference.symmetricDifferenceM2,12*shift);
   close(p.recomputedDifference.commonAreaM2,area-6*shift);close(r.netFaceDeltaM2,-.6);
   assert.equal(r.after.metering.confirmationBlocked,shift!==0);
   x.confirmations=[...r.before.finish.quantities,...r.after.finish.quantities].map(confirmation);
   if(shift)await assert.rejects(compare(x),/resolved metering/);
   else close((await compare(x)).budget.totalDelta,-18);
 }
});

// New native scope evidence is independently pinned; repinning an ambiguous or
// incomplete receipt must not turn candidate quantities into confirmed amounts.
test('native scope lineage reaches quantity gate; missing, ambiguous and incomplete scope block only confirmation',async()=>{
  for(const variant of ['complete','missing','incomplete','open','foreign','competing','broken-link']){
    const x=await confirmedFixture(),entry=x.metering.after,m=entry.review,d=m.profileScopeDiagnostics;
    if(variant==='missing')delete m.profileScopeDiagnostics;
    if(variant==='incomplete'){d.state='unresolved';d.nestingComplete=false;}
    if(variant==='open')d.records.I.sourceClosed=false;
    if(variant==='foreign')d.records.I.handlePath=['OTHER'];
    if(variant==='competing')d.records.I.scopeClass='enclosing-multiple-labelled-outlines';
    if(variant==='broken-link')d.records.I.containingProfileHandles=['OTHER'];
    entry.expectedSHA256=await hashJSON(m);entry.physicalBoundary.reviewSHA256=entry.expectedSHA256;
    const r=await compare(x);close(r.netFaceDeltaM2,-.6);
    assert.equal(r.after.metering.profileScope.state,variant==='complete'?'candidate-evidence-complete':'unresolved');
    assert.equal(r.after.metering.confirmationBlocked,variant!=='complete');
    assert.equal(r.budget.totalDelta,null);
    x.confirmations=[confirmation(r.after.finish.quantities[0])];
    if(variant==='complete')assert.notEqual((await compare(x)).after.finish.quantities[0].amount,null);
    else await assert.rejects(compare(x),/resolved metering/);
  }
});
