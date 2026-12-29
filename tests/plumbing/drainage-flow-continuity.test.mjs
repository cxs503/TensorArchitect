import test from 'node:test';
import assert from 'node:assert/strict';
import {assessDrainageContinuity,drainageContinuityCSV,drainageContinuityReviewFiles} from '../../dist/core/plumbing/drainage-flow-continuity.js';
function fixture(){
 const s='Public synthetic assumptions, not engineering acceptance';
 const project={buildings:[{id:'B',x:10,y:20}],levels:[{id:'L1',buildingId:'B',elevation:0},{id:'L2',buildingId:'B',elevation:3.6},{id:'L3',buildingId:'B',elevation:7.2},{id:'L4',buildingId:'B',elevation:10.8}],bim:{systems:[{id:'D',discipline:'plumbing'}],elements:[]}};
 const positions={A:[10,20,10.9],B:[10,24,10.9],J:[20,22,10.8],O:[30,22,10.7],C:[10,30,3.7],P:[20,30,3.6]};
 const mk=(objectId,from,to,levelId)=>{const z=project.levels.find(l=>l.id===levelId).elevation;const p=k=>positions[k].map((v,i)=>v-[10,20,z][i]);project.bim.elements.push({id:objectId,levelId,systemId:'D',category:'pipe',geometry:{kind:'segment',section:'circle',start:p(from),end:p(to),diameter:.22,wallThickness:.01}});return {objectId,from,to,direction:'start-to-end',geometrySource:s,serviceSource:s};};
 const pipes=[mk('P1','A','J','L4'),mk('P2','B','J','L3'),mk('P3','J','O','L2'),mk('P4','C','P','L1')];
 const topology={source:s,endpointToleranceM:1e-6,nodes:Object.entries(positions).map(([nodeId,positionM])=>({nodeId,positionM,buildingId:'B',kind:['O','P'].includes(nodeId)?'outlet':'junction',source:s})),pipes};
 const condition=(conditionId,a,b)=>({conditionId,conditionSource:s,inflows:Object.keys(positions).map(nodeId=>({nodeId,flowM3s:({A:a,B:b,C:.002})[nodeId]??0,source:s})),hydraulics:pipes.map(({objectId})=>({objectId,manningN:.013,roughnessSource:s,maxFillRatio:.5,fillLimitSource:s}))});
 return {project,topology,conditions:[condition('normal',.005,.006),condition('peak',.01,.01)]};
}
function checks(assess,makeCSV,check){
 const f=fixture(),run=x=>assess(x.project,x.topology,x.conditions),r=run(f),n=r.ledgers[0],p=r.ledgers[1];
 const q=(l,k)=>l.pipes.find(x=>x.objectId===k).designDemandM3s;
 const row=(i,k,v=r)=>v.batch.conditions[i].rows.find(x=>x.objectId===k);
 const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-10;
 const cap=Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013;
 check(near(q(n,'P3'),.011),'branch sum');check(near(n.totalLocalM3s,.013),'local sum');check(near(n.totalOutletM3s,.013),'outlets counted once');check(near(n.globalDemandResidualM3s,0),'mass ledger');check(near(row(0,'P3').capacityM3s,cap),'independent half-full capacity');check(row(0,'P3').status==='solved','normal trunk');check(near(q(p,'P3'),.02),'peak trunk demand');check(row(1,'P3').status==='capacity-exceeded'&&row(1,'P3').depthM===null,'peak no invented depth');
 const rev=fixture();rev.project.bim.elements[2].geometry.diameter=.26;const revised=run(rev);check(row(1,'P3',revised).status==='solved','diameter revision');check(near(row(1,'P3',revised).capacityM3s,cap*1.2**(8/3)),'capacity revision reference');
 const missing=fixture();missing.conditions[0].inflows=missing.conditions[0].inflows.filter(x=>x.nodeId!=='B');const m=run(missing);check(q(m.ledgers[0],'P2')===null&&q(m.ledgers[0],'P3')===null,'missing inflow propagates');check(near(q(m.ledgers[0],'P1'),.005)&&near(q(m.ledgers[0],'P4'),.002),'independent branches continue');check(m.ledgers[0].totalOutletM3s===null,'no partial discharge as complete');
 const shifted=fixture();shifted.project.bim.elements[0].geometry.end[0]+=.02;const g=run(shifted);check(g.ledgers[0].pipes.find(x=>x.objectId==='P1').geometryIssue==='endpoint-mismatch','geometry mismatch');check(q(g.ledgers[0],'P3')===null,'mismatch propagates');check(row(0,'P4',g).status==='solved','unrelated branch solved');
 const bad=fixture();bad.topology.pipes.push({...bad.topology.pipes[0],objectId:'P4'});let rejected=false;try{run(bad)}catch(e){rejected=true;}check(rejected,'duplicate/split rejection');
 const cycle=fixture();cycle.topology.nodes.find(n=>n.nodeId==='O').kind='junction';cycle.topology.pipes[3]={...cycle.topology.pipes[3],from:'O',to:'A'};cycle.topology.nodes=cycle.topology.nodes.filter(n=>!['C','P'].includes(n.nodeId));for(const c of cycle.conditions)c.inflows=c.inflows.filter(n=>!['C','P'].includes(n.nodeId));rejected=false;try{run(cycle)}catch(e){rejected=/cyclic/.test(e.message);}check(rejected,'cycle rejection');
 const receipt={association:{projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-reference-not-a-hash'},...r};const csv=makeCSV(receipt);check(csv.split('\r\n').length-2===12,'editable node ledger rows');check(r.readyForConstruction===false,'no approval');
 return {referenceCapacityM3s:cap,normalDemandM3s:q(n,'P3'),peakDemandM3s:q(p,'P3'),normalOutletM3s:n.totalOutletM3s,peakOutletM3s:p.totalOutletM3s,revisedCapacityM3s:row(1,'P3',revised).capacityM3s,fixture:f,result:r,missing:m,shifted:g,revised,CSV:csv};
}

test('explicit multi-floor gravity demand continuity and revision',()=>{checks(assessDrainageContinuity,drainageContinuityCSV,(ok,label)=>assert.ok(ok,label));});

/** Independent numeric CAD entity readback, not the producer's primitives. */
function dxfLines(content){
 const a=content.trimEnd().split('\n'),out=[];let cur=null;
 for(let i=0;i<a.length;i+=2){const k=a[i],v=a[i+1];if(k==='0'){if(cur)out.push(cur);cur=v==='LINE'?{}:null;}else if(cur)cur[k]=v;}
 if(cur)out.push(cur);return out;
}
function profileChecks(assess,review,check){
 const assoc={projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-reference-not-a-hash'};
 const run=f=>review({association:assoc,...assess(f.project,f.topology,f.conditions)});
 const f=fixture(),r=run(f),near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-8;
 const row=(x,c,p)=>x.register.find(v=>v.conditionId===c&&v.objectId===p);
 const o=r.index.find(x=>x.conditionId==='normal'&&x.outletId==='O');
 const lines=dxfLines(r.files.find(x=>x.name===o.name).content);
 const root=10,branch=Math.sqrt(104);
 check(r.files.length===5&&r.index.length===4,'four profiles and register');
 check(r.register.length===8,'each condition pipe counted once');
 check(o.plottedObjectIds.length===3&&lines.length===3,'three native centreline entities');
 check(near(row(r,'normal','P3').upstreamStationM,root)&&row(r,'normal','P3').downstreamStationM===0,'trunk distance to outlet');
 check(near(row(r,'normal','P1').upstreamStationM,root+branch),'independent branch path length');
 check(near(row(r,'normal','P2').downstreamStationM,root),'common junction station');
 const trunk=lines.find(x=>near(+x['10'],10000)&&near(+x['11'],0));
 check(trunk&&near(+trunk['20'],10800)&&near(+trunk['21'],10700),'native mm centreline elevations and station');
 check(lines.every(l=>+l['10']>+l['11']),'downstream flow direction');
 check(row(r,'peak','P3').calculationStatus==='capacity-exceeded','peak status retained');
 check(row(r,'peak','P3').demandM3s===.02,'peak design demand');
 const revised=fixture();revised.project.bim.elements[2].geometry.diameter=.26;const rev=run(revised);
 check(row(rev,'peak','P3').calculationStatus==='solved','revision recomputed');
 check(near(row(rev,'peak','P3').innerDiameterM,.24),'revised diameter retained');
 check(near(row(rev,'peak','P3').upstreamStationM,root),'diameter change preserves station');
 const missing=fixture();missing.project.bim.elements[0].geometry.end[0]+=.02;const bad=run(missing);
 check(row(bad,'normal','P1').profileStatus==='blocked-route'&&row(bad,'normal','P1').upstreamStationM===null,'geometry mismatch not plotted');
 check(row(bad,'normal','P2').profileStatus==='plotted'&&row(bad,'normal','P4').profileStatus==='plotted','independent geometry preserved');
 check(row(bad,'normal','P3').profileStatus==='plotted'&&row(bad,'normal','P3').demandM3s===null,'known geometry unknown flow');
 const bo=bad.index.find(x=>x.conditionId==='normal'&&x.outletId==='O');
 check(dxfLines(bad.files.find(x=>x.name===bo.name).content).length===2,'actual blocked geometry omitted');
 check(bad.files.every(x=>!x.content.includes('NaN')),'no invalid numeric output');
 check(r.readyForConstruction===false&&r.engineeringApproved===false,'not approval');
 return {baseline:r,revised:rev,shifted:bad,fixture:f};
}
test('outlet-relative 1:1 native CAD profiles and blocked-route register',()=>{profileChecks(assessDrainageContinuity,drainageContinuityReviewFiles,(ok,label)=>assert.ok(ok,label));});

import * as drainage from '../../dist/core/plumbing/drainage-flow-continuity.js';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
async function scopedFixture(){
 const s='Independent synthetic drainage system, not project approval';
 const project=createBuildingProject({floorCount:4});project.schemaVersion=2;project.bim=emptyBimData();
 for(const id of ['D-A','D-B','D-C'])project.bim.systems.push({id,name:id,discipline:'plumbing',description:s});
 const pipe=(id,systemId,levelId,start,end)=>{project.bim.elements.push({id,name:id,systemId,levelId,category:'pipe',geometry:{kind:'segment',section:'circle',start,end,diameter:.22,wallThickness:.01}});};
 const scopes=[];
 for(const [index,systemId] of ['D-A','D-B'].entries()){
  const prefix=index?'B':'A',levelId=index?'L01':'L03',elev=project.levels.find(l=>l.id===levelId).elevation,y=2+5*index;
  pipe(prefix+'-1',systemId,levelId,[0,y,.2],[10,y,.1]);
  pipe(prefix+'-2',systemId,levelId,[10,y,.1],[20,y,0]);
  const nodes=[['s',0,.2],['j',10,.1],['o',20,0]].map(([nodeId,x,z])=>({nodeId,buildingId:'B01',positionM:[12+x,12+y,elev+z],kind:nodeId==='o'?'outlet':'junction',source:s}));
  const pipes=[['s','j'],['j','o']].map(([from,to],i)=>({objectId:prefix+'-'+(i+1),from,to,direction:'start-to-end',geometrySource:s,serviceSource:s}));
  const conditions=[['normal',index?.003:.006],['peak',index?.004:.02]].map(([conditionId,q])=>({conditionId,conditionSource:s,inflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:n.nodeId==='s'?q:0,source:s})),hydraulics:pipes.map(p=>({objectId:p.objectId,manningN:.013,roughnessSource:s,maxFillRatio:.5,fillLimitSource:s}))}));
  scopes.push({systemId,topology:{source:s,endpointToleranceM:.002,nodes,pipes},conditions});
 }
 pipe('A-unmapped','D-A','L03',[0,8,.2],[10,8,.1]);pipe('C-unsubmitted','D-C','L02',[0,9,.2],[10,9,.1]);pipe('unassigned',null,'L04',[0,10,.2],[10,10,.1]);
 return {project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(project)),scopes};
}
test('scoped drainage reuses continuity with isolated node IDs, coverage and editable review files',async()=>{
 const raw=await scopedFixture(),original=JSON.stringify(raw),r=await drainage.buildScopedDrainageContinuity(raw);
 const a=r.scopes[0],b=r.scopes[1],q=(v,i=0)=>v.ledgers[i].totalOutletM3s,cap=Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013;
 const row=(v,cond,id)=>v.batch.conditions.find(c=>c.conditionId===cond).rows.find(p=>p.objectId===id);
 assert.equal(r.association.projectSHA256,raw.expectedProjectSHA256);assert.equal(r.association.inputSHA256,await hashJSON(raw));assert.equal(JSON.stringify(raw),original);
 assert.deepEqual(r.localNodeIdCollisions.map(x=>x.nodeId),['s','j','o']);
 assert.deepEqual(r.unsubmittedSystemIds,['D-C']);assert.deepEqual(r.unassignedPipeIds,['unassigned']);
 assert.deepEqual(r.unsubmittedPipeIds,['C-unsubmitted']);assert.equal(r.scopedPipeCount,5);assert.equal(r.expectedPipeCount,7);
 assert.deepEqual(a.batch.conditions[0].rows.map(x=>x.objectId),['A-1','A-2','A-unmapped']);assert.equal(row(a,'normal','A-unmapped').status,'blocked-service');
 assert.deepEqual(b.batch.conditions[0].rows.map(x=>x.objectId),['B-1','B-2']);
 assert.ok(Math.abs(q(a)-.006)<1e-12);assert.ok(Math.abs(q(b)-.003)<1e-12);assert.ok(Math.abs(q(a,1)-.02)<1e-12);assert.ok(Math.abs(q(b,1)-.004)<1e-12);
 assert.ok(Math.abs(row(a,'normal','A-2').capacityM3s-cap)<1e-12);assert.equal(row(a,'peak','A-2').status,'capacity-exceeded');assert.equal(row(b,'peak','B-2').status,'solved');
 assert.ok(r.scopes.every(x=>x.ledgers.every(l=>Math.abs(l.globalDemandResidualM3s)<1e-12)));
 const changed=structuredClone(raw);changed.scopes[0].conditions[0].inflows=changed.scopes[0].conditions[0].inflows.filter(x=>x.nodeId!=='s');
 const rr=await drainage.buildScopedDrainageContinuity(changed);assert.equal(q(rr.scopes[0]),null);assert.equal(row(rr.scopes[0],'normal','A-2').demandM3s,null);assert.deepEqual(rr.scopes[1],b);
 const rev=structuredClone(raw);rev.project.bim.elements.find(x=>x.id==='A-2').geometry.diameter=.26;rev.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(rev.project));
 const upgraded=await drainage.buildScopedDrainageContinuity(rev);assert.equal(row(upgraded.scopes[0],'peak','A-2').status,'solved');assert.ok(Math.abs(row(upgraded.scopes[0],'peak','A-2').capacityM3s-cap*1.2**(8/3))<1e-12);assert.deepEqual(upgraded.scopes[1].ledgers,b.ledgers);assert.deepEqual(upgraded.scopes[1].batch,b.batch);
 const review=await drainage.buildScopedDrainageReviewFiles(raw,r);assert.equal(review.files.length,7);assert.equal(new Set(review.files.map(f=>f.name)).size,7);
 for(const f of review.files)assert.equal(review.fileIndex.find(v=>v.name===f.name).sha256,await sha256(f.content));
 const profile=review.files.find(f=>f.name==='scope-1/condition-1-outlet-1.dxf');assert.equal(dxfLines(profile.content).length,2);assert.ok(dxfLines(profile.content).some(x=>+x['10']===20000&&+x['11']===10000));
 assert.ok(review.files.find(f=>f.name==='scope-coverage.csv').content.includes('C-unsubmitted'));assert.ok(review.files.find(f=>f.name==='scope-coverage.csv').content.includes('unassigned'));
 await assert.rejects(()=>drainage.buildScopedDrainageReviewFiles(rev,r),/stale|altered/);
 const fake=structuredClone(r);fake.scopes[0].ledgers[0].totalOutletM3s=0;await assert.rejects(()=>drainage.buildScopedDrainageReviewFiles(raw,fake),/stale|altered/);
 const foreign=structuredClone(raw);foreign.scopes[0].topology.pipes[0].objectId='B-1';await assert.rejects(()=>drainage.buildScopedDrainageContinuity(foreign),/foreign/);
 const other=structuredClone(raw);other.scopes[0].topology.otherServices=[{objectId:'B-1',source:'synthetic'}];await assert.rejects(()=>drainage.buildScopedDrainageContinuity(other),/foreign/);
 const duplicate=structuredClone(raw);duplicate.scopes.push(duplicate.scopes[0]);await assert.rejects(()=>drainage.buildScopedDrainageContinuity(duplicate),/duplicate/);
 const stale=structuredClone(rev);stale.expectedProjectSHA256=raw.expectedProjectSHA256;await assert.rejects(()=>drainage.buildScopedDrainageContinuity(stale),/stale/);
 assert.equal(review.readyForConstruction,false);assert.equal(r.engineeringApproved,false);
 console.log('scoped-drainage',JSON.stringify({pipeCount:r.expectedPipeCount,scoped:r.scopedPipeCount,unsubmitted:r.unsubmittedPipeIds,unassigned:r.unassignedPipeIds,localCollisions:r.localNodeIdCollisions.length,normal:[q(a),q(b)],peak:[q(a,1),q(b,1)],capacity:row(a,'normal','A-2').capacityM3s,revisedCapacity:row(upgraded.scopes[0],'peak','A-2').capacityM3s,referenceCapacity:cap,missingA:q(rr.scopes[0]),unchangedB:q(rr.scopes[1]),fileCount:review.files.length,files:review.fileIndex}));
});

import {buildRoomDrainageDemandHandoff,verifyRoomDrainageDemandHandoff} from '../../dist/core/plumbing/room-drainage-demand-handoff.js';
test('explicit room discharge feeds existing gravity solver and revision guard',async()=>{
 for(const floorCount of [2,4]){
  const project=createBuildingProject({floorCount});project.schemaVersion=2;project.bim=emptyBimData();
  const s='Synthetic explicit coincident design demand';
  project.bim.systems.push({id:'D',name:'D',discipline:'plumbing',description:s});
  const positions={A:[0,2,.2],J:[10,2,.1],O:[20,2,0],B:[0,8,.2],P:[10,8,.1]};
  const edges=[['A1','A','J'],['A2','J','O'],['B1','B','P']];
  for(const [id,from,to] of edges)project.bim.elements.push({id,name:id,systemId:'D',levelId:'L01',category:'pipe',geometry:{kind:'segment',section:'circle',start:positions[from],end:positions[to],diameter:id==='A1'?.27:.22,wallThickness:.01}});
  const nodes=Object.entries(positions).map(([nodeId,p])=>({nodeId,buildingId:'B01',positionM:[p[0]+12,p[1]+12,p[2]],kind:['O','P'].includes(nodeId)?'outlet':'junction',source:s}));
  const pipes=edges.map(([objectId,from,to])=>({objectId,from,to,direction:'start-to-end',geometrySource:s,serviceSource:s}));
  const rooms=project.spaces.map((r,i)=>({spaceId:r.id,levelId:r.levelId,applicability:i<2?'required':'not-applicable',nodeId:i===0?'A':i===1?'B':null,flowM3s:i===0?.02:i===1?.003:null,confirmed:true,source:s}));
  const raw={project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(project)),sourceRevision:'synthetic-1',topology:{source:s,endpointToleranceM:.002,nodes,pipes},conditions:[{conditionId:'peak',conditionSource:s,rooms,otherInflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,confirmed:true,source:s})),hydraulics:pipes.map(p=>({objectId:p.objectId,manningN:.013,roughnessSource:s,maxFillRatio:.5,fillLimitSource:s}))}]};
  const original=JSON.stringify(raw),first=await buildRoomDrainageDemandHandoff(raw),ledger=x=>x.continuity.ledgers[0],row=(x,k)=>x.continuity.batch.conditions[0].rows.find(r=>r.objectId===k);
  assert.equal(first.allRoomAllocationsKnown,true);assert.ok(Math.abs(ledger(first).totalOutletM3s-.023)<1e-12);assert.equal(row(first,'A2').status,'capacity-exceeded');assert.ok(first.roomCSV.includes(rooms[0].spaceId));assert.equal(first.wholeBuildingDrainageVerified,false);
  const revised=structuredClone(raw);revised.project.bim.elements.find(e=>e.id==='A2').geometry.diameter=.27;revised.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(revised.project));revised.sourceRevision='synthetic-2';
  const after=await buildRoomDrainageDemandHandoff(revised);assert.equal(row(after,'A2').status,'solved');assert.deepEqual(row(first,'B1'),row(after,'B1'));
  assert.ok(Math.abs(row(after,'A2').capacityM3s-Math.PI*.25**2/8*(.25/4)**(2/3)*Math.sqrt(.01)/.013)<1e-12);
  await assert.rejects(()=>verifyRoomDrainageDemandHandoff(revised,first),/stale|altered/);await verifyRoomDrainageDemandHandoff(raw,first);
  const missing=structuredClone(raw);missing.conditions[0].rooms[0].flowM3s=null;const partial=await buildRoomDrainageDemandHandoff(missing);
  assert.equal(partial.allRoomAllocationsKnown,false);assert.equal(ledger(partial).totalOutletM3s,null);assert.deepEqual(row(partial,'B1'),row(first,'B1'));
  const wrong=structuredClone(raw);wrong.conditions[0].rooms[0].nodeId='O';await assert.rejects(()=>buildRoomDrainageDemandHandoff(wrong),/receiving node/);

  const multi=structuredClone(raw);multi.conditions.push({...structuredClone(multi.conditions[0]),conditionId:'normal'});
  const mr=await buildRoomDrainageDemandHandoff(multi),q=await buildRoomDrainageQuantityHandoff(multi,mr);
  assert.equal(q.rows.length,3);assert.equal(q.knownPipeCount,3);assert.equal(q.conditionIds.length,2);
  assert.ok(Math.abs(q.knownMappedLengthM-3*Math.hypot(10,.1))<1e-12);
  const moved=structuredClone(multi);moved.project.bim.elements.find(e=>e.id==='A2').geometry.end[0]+=5;
  moved.project.bim.elements.find(e=>e.id==='A2').geometry.diameter=.27;
  moved.topology.nodes.find(n=>n.nodeId==='O').positionM[0]+=5;
  moved.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(moved.project));moved.sourceRevision='synthetic-quantity-2';
  const movedReceipt=await buildRoomDrainageDemandHandoff(moved),mq=await buildRoomDrainageQuantityHandoff(moved,movedReceipt);
  assert.ok(Math.abs(mq.knownMappedLengthM-(2*Math.hypot(10,.1)+Math.hypot(15,.1)))<1e-12);
  assert.ok(Math.abs(mq.rows.find(x=>x.objectId==='A2').materialVolumeM3-Math.PI*.01*.26*Math.hypot(15,.1))<1e-12);
  assert.deepEqual(q.rows.find(x=>x.objectId==='B1'),mq.rows.find(x=>x.objectId==='B1'));
  await verifyRoomDrainageQuantityHandoff(multi,mr,q);
  await assert.rejects(()=>verifyRoomDrainageQuantityHandoff(moved,movedReceipt,q),/stale|altered/);
  const tamper=structuredClone(mq);tamper.rows[0].lengthM=0;await assert.rejects(()=>verifyRoomDrainageQuantityHandoff(moved,movedReceipt,tamper),/stale|altered/);
  const noFlow=structuredClone(moved);noFlow.conditions[0].rooms[0].flowM3s=null;
  const noFlowReceipt=await buildRoomDrainageDemandHandoff(noFlow),nq=await buildRoomDrainageQuantityHandoff(noFlow,noFlowReceipt);
  assert.equal(nq.knownMappedLengthM,mq.knownMappedLengthM);
  const mismatch=structuredClone(moved);mismatch.topology.nodes.find(n=>n.nodeId==='O').positionM[0]+=.02;
  const mismatchReceipt=await buildRoomDrainageDemandHandoff(mismatch),badQ=await buildRoomDrainageQuantityHandoff(mismatch,mismatchReceipt);
  assert.equal(badQ.completeMappedLengthM,null);assert.deepEqual(badQ.blockedMappedPipeIds,['A2']);
  const makeLimits=(input)=>({expectedProjectSHA256:input.expectedProjectSHA256,sourceRevision:input.sourceRevision,limits:['A2','B1'].map(objectId=>({objectId,lowerZ:-.125,upperZ:1,clearanceBelowM:.01,clearanceAboveM:.02,confirmed:true,source:s}))});
  const limits=makeLimits(multi),installation=await buildRoomDrainageInstallationHandoff(multi,mr,q,limits);
  const installed=await buildRoomDrainageInstallationHandoff(moved,movedReceipt,mq,makeLimits(moved));
  const inst=(x,id)=>x.rows.find(v=>v.objectId===id);
  assert.equal(inst(installation,'A2').status,'within-declared-band');
  assert.equal(inst(installed,'A2').status,'outside-declared-band');
  assert.equal(inst(installation,'A1').status,'missing-installation-condition');
  assert.deepEqual(inst(installation,'B1'),inst(installed,'B1'));
  assert.ok(Math.abs(inst(installed,'A2').bottomZ+.27/2*Math.cos(Math.atan(.1/15)))<1e-12);
  assert.equal(installed.wholeBuildingInstallationVerified,false);
  await verifyRoomDrainageInstallationHandoff(multi,mr,q,limits,installation);
  const obstacleScope={expectedProjectSHA256:multi.expectedProjectSHA256,sourceRevision:multi.sourceRevision,obstacleIds:['absent-structure'],source:s,confirmed:true,clearanceM:.02,maxPairs:10};
  const obstacle=await buildRoomDrainageObstacleHandoff(multi,mr,q,limits,installation,obstacleScope);
  assert.deepEqual(obstacle.missingObstacleIds,['absent-structure']);assert.equal(obstacle.declaredScanComplete,false);
  await verifyRoomDrainageObstacleHandoff(multi,mr,q,limits,installation,obstacleScope,obstacle);
  await assert.rejects(()=>buildRoomDrainageObstacleHandoff(moved,movedReceipt,mq,makeLimits(moved),installed,obstacleScope),/stale/);
  const corruptObstacle=structuredClone(obstacle);corruptObstacle.declaredScanComplete=true;
  await assert.rejects(()=>verifyRoomDrainageObstacleHandoff(multi,mr,q,limits,installation,obstacleScope,corruptObstacle),/stale|altered/);

  await assert.rejects(()=>buildRoomDrainageInstallationHandoff(moved,movedReceipt,mq,limits),/stale/);
  await assert.rejects(()=>verifyRoomDrainageInstallationHandoff(moved,movedReceipt,mq,makeLimits(moved),installation),/stale|altered/);
  const altered=structuredClone(installed);altered.rows[0].bottomZ=999;
  await assert.rejects(()=>verifyRoomDrainageInstallationHandoff(moved,movedReceipt,mq,makeLimits(moved),altered),/stale|altered/);
  const blocked=await buildRoomDrainageInstallationHandoff(mismatch,mismatchReceipt,badQ,makeLimits(mismatch));
  assert.equal(inst(blocked,'A2').status,'blocked-pipe-geometry');
  assert.deepEqual(inst(blocked,'B1'),inst(installed,'B1'));
  assert.equal(mq.wholeBuildingQuantityVerified,false);assert.equal(mq.engineeringApproved,false);
  assert.equal(JSON.stringify(raw),original);
 }
});

import {buildRoomDrainageQuantityHandoff,verifyRoomDrainageQuantityHandoff} from '../../dist/core/plumbing/room-drainage-quantity-handoff.js';

import {buildRoomDrainageInstallationHandoff,verifyRoomDrainageInstallationHandoff} from '../../dist/core/plumbing/drainage-installation-envelope.js';

import {scanDrainageObstacles,buildRoomDrainageObstacleHandoff,verifyRoomDrainageObstacleHandoff} from '../../dist/core/plumbing/drainage-obstacle-handoff.js';

function obstacleChecks(check){
 const output=[];
 for(const [L,R,y,z,bx,by,elevation] of [[8,.1,.09,.09,12,18,3.2],[13,.16,.15,.14,-7,5,10.5]]){
  const project={levels:[{id:'L',buildingId:'B',elevation}],buildings:[{id:'B',x:bx,y:by}],bim:{elements:[]}};
  const add=(id,category,geometry)=>project.bim.elements.push({id,category,levelId:'L',geometry});
  add('pipe','pipe',{kind:'segment',section:'circle',start:[0,0,0],end:[L,0,0],diameter:2*R,wallThickness:.01});
  add('host','beam',{kind:'box',x:L/2,y,z,width:.3,depth:.2,height:.2,rotation:0});
  add('far','slab',{kind:'box',x:0,y:3,z:0,width:L,depth:.2,height:.2,rotation:0});
  const scope={obstacleIds:['host','far'],clearanceM:.02,maxPairs:2,confirmed:true,source:'explicit synthetic obstacle inventory'},rows=[{objectId:'pipe',status:'within-declared-band'}];
  const before=scanDrainageObstacles(project,rows,scope);
  check(before.declaredScanComplete&&before.pairs[0].status==='clearance-candidate'&&before.pairs[1].status==='no-engine-candidate','AABB candidate not hard clash');
  check(Math.hypot(y,z)-R>.02,'independent analytical gap exceeds declared threshold');
  const changed=JSON.parse(JSON.stringify(project));changed.bim.elements[0].geometry.diameter=2*(Math.hypot(y,z)+.03);
  const after=scanDrainageObstacles(changed,rows,scope);
  check(after.declaredScanComplete&&after.hardClashCount===1&&after.pairs[0].status==='faceted-hard-clash','diameter change hard clash');
  check(JSON.stringify(before.pairs[1])===JSON.stringify(after.pairs[1]),'unrelated obstacle unchanged');
  check(project.bim.elements[0].geometry.diameter===2*R,'original geometry preserved');
  const missing=scanDrainageObstacles(project,rows,{...scope,obstacleIds:['host','far','absent']});
  check(!missing.declaredScanComplete&&missing.missingObstacleIds.includes('absent')&&missing.pairs[2].status==='blocked-obstacle-geometry','missing obstacle blocks completeness');
  const omitted=scanDrainageObstacles(project,rows,{...scope,obstacleIds:['host']});
  check(!omitted.declaredScanComplete&&omitted.omittedStructuralIds.includes('far'),'omitted modeled structural object blocks completeness');
  const limited=scanDrainageObstacles(project,rows,{...scope,maxPairs:1});
  check(!limited.declaredScanComplete&&limited.pairs[1].status==='not-scanned-budget','scan budget blocks completeness');
  check(!scanDrainageObstacles(project,rows,{...scope,confirmed:false}).declaredScanComplete,'unconfirmed scope not complete');
  check(!after.engineeringApproved&&!after.readyForConstruction&&!after.wholeBuildingCoordinationVerified,'candidate only');
  output.push({lengthM:L,analyticGapBeforeM:Math.hypot(y,z)-R,analyticGapAfterM:-.03,before:before.pairs.map(p=>p.status),after:after.pairs.map(p=>p.status),missing:missing.missingObstacleIds,omitted:omitted.omittedStructuralIds,limited:limited.pairs.map(p=>p.status)});
 }
 return output;
}

test('declared drainage obstacle inventory distinguishes native SAT and candidate clearance',()=>{obstacleChecks((ok,label)=>assert.ok(ok,label));});
