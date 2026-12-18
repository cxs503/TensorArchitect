import test from 'node:test';
import assert from 'node:assert/strict';
import {assessDrainageCoordination,drainageCoordinationCSV} from '../../dist/core/plumbing/drainage-coordination-handoff.js';
function runChecks(assess,check){
 const source='public synthetic pair requirement',req=[{pipeId:'P1',otherId:'D1',minimumGapM:.15,source}];
 const fixture=()=>{
 const association={projectSHA256:'synthetic-not-hash',inputSHA256:'synthetic-drain-not-hash'};
 const rs=(status='solved')=>[{objectId:'P1',levelId:'L1',service:'gravity',status,demandM3s:.02,capacityM3s:.0164,issues:[]},{objectId:'P2',levelId:'L2',service:'gravity',status:'solved',demandM3s:.005,capacityM3s:.0164,issues:[]},{objectId:'P3',levelId:'L3',service:null,status:'blocked-service',issues:['missing:service']}];
 const drain={association,ledgers:['normal','peak'].map(conditionId=>({conditionId,pipes:[{objectId:'P1',geometryIssue:null},{objectId:'P2',geometryIssue:null}]})),batch:{conditions:[{conditionId:'normal',rows:rs()},{conditionId:'peak',rows:rs('capacity-exceeded')}]}};
 const obj=(objectId,category,levelId,minM,maxM)=>({objectId,category,levelId,buildingId:'B',minM,maxM,boundKind:'outer-conservative'});
 const space={association:{...association,inputSHA256:'synthetic-space-not-hash'},objects:[obj('P1','pipe','L1',[0,0,3],[3,.2,3.2]),obj('D1','duct','L2',[1,.1,3.1],[2,.3,3.3]),obj('P2','pipe','L2',[0,0,7],[3,.2,7.2]),obj('P3','pipe','L3',[0,0,10],[3,.2,10.2])],pairs:[{aId:'D1',bId:'P1',allowancesConfirmed:true}]};
 return {drain,space};
 };
 const f=fixture(),run=x=>assess(x.drain,x.space,req),a=run(f),row=(x,c='normal',p='P1')=>x.rows.find(r=>r.conditionId===c&&r.pipeId===p);
 check(a.rows.length===6&&a.conditions.every(c=>c.representedPipeCount===3),'all pipe conditions represented');
 check(row(a).status==='potential-contact-or-overlap'&&row(a).conservativeGapM===0,'cross-level overlap');
 check(row(a,'peak').hydraulicStatus==='capacity-exceeded','hydraulic failure retained');
 check(row(a,'normal','P2').status==='unpaired','unpaired never passed');
 check(row(a,'normal','P3').status==='blocked-service','unknown service retained');
 const rev=fixture();rev.space.objects[1].minM[2]=3.4;rev.space.objects[1].maxM[2]=3.6;const b=run(rev);
 check(Math.abs(row(b).conservativeGapM-.2)<1e-12,'independent axial gap');
 check(row(b).status==='separated-by-declared-bound-gap','explicit threshold met');
 check(row(b,'peak').hydraulicStatus==='capacity-exceeded','geometry cannot clear hydraulics');
 const close=fixture();close.space.objects[1].minM[2]=3.3;close.space.objects[1].maxM[2]=3.5;const c=run(close);
 check(row(c).status==='potential-insufficient-gap'&&Math.abs(row(c).conservativeGapM-.1)<1e-12,'positive gap below explicit requirement');
 const diagonal=fixture();diagonal.space.objects[1].minM=[3.3,.1,3.6];diagonal.space.objects[1].maxM=[4,.3,3.8];const d=run(diagonal);
 check(Math.abs(row(d).conservativeGapM-.5)<1e-12,'independent three-four-five diagonal gap');
 const missing=fixture();missing.space.objects[1].boundKind='bare-conservative';missing.space.pairs[0].allowancesConfirmed=false;missing.space.objects[1].minM[2]=3.4;missing.space.objects[1].maxM[2]=3.6;const e=run(missing);
 check(row(e).status==='blocked-allowance','missing allowance');
 check(row(assess(rev.drain,rev.space,[])).status==='blocked-clearance-requirement','missing requirement');
 const invalid=fixture();invalid.space.objects[1].minM=null;check(row(run(invalid)).status==='blocked-geometry','missing geometry');
 const broken=fixture();broken.drain.ledgers[0].pipes[0].geometryIssue='endpoint-mismatch';check(row(run(broken)).status==='blocked-topology','invalid connection isolated');
 const stale=fixture();stale.space.association.projectSHA256='different';let rejected=false;try{run(stale)}catch(e){rejected=/incompatible/.test(e.message)}check(rejected,'different project version rejected');
 rejected=false;try{assess(f.drain,f.space,[...req,...req])}catch(e){rejected=/duplicate/.test(e.message)}check(rejected,'duplicate requirement rejected');
 check(!b.readyForConstruction&&!b.engineeringApproved,'no approval');
 return {fixture:f,requirements:req,baseline:a,revised:b,close:c,diagonal:d,missing:e};
}
test('drainage coordination: independent gap, revision, missing inputs and hydraulic failure',()=>{const r=runChecks(assessDrainageCoordination,(ok,label)=>assert.ok(ok,label));const csv=drainageCoordinationCSV(r.baseline);assert.equal(csv.split('\r\n').length-2,6);assert.ok(csv.includes('capacity-exceeded'));assert.ok(csv.includes('blocked-service'));});

import {assessDrainageContinuity} from '../../dist/core/plumbing/drainage-flow-continuity.js';
import {assessCrossService} from '../../dist/core/hvac/cross-service-envelope.js';
function continuityFixture(){
 const s='Public synthetic assumptions, not engineering acceptance';
 const project={buildings:[{id:'B',x:10,y:20}],levels:[{id:'L1',buildingId:'B',elevation:0},{id:'L2',buildingId:'B',elevation:3.6},{id:'L3',buildingId:'B',elevation:7.2},{id:'L4',buildingId:'B',elevation:10.8}],bim:{systems:[{id:'D',discipline:'plumbing'}],elements:[]}};
 const positions={A:[10,20,10.9],B:[10,24,10.9],J:[20,22,10.8],O:[30,22,10.7],C:[10,30,3.7],P:[20,30,3.6]};
 const mk=(objectId,from,to,levelId)=>{const z=project.levels.find(l=>l.id===levelId).elevation;const p=k=>positions[k].map((v,i)=>v-[10,20,z][i]);project.bim.elements.push({id:objectId,levelId,systemId:'D',category:'pipe',geometry:{kind:'segment',section:'circle',start:p(from),end:p(to),diameter:.22,wallThickness:.01}});return {objectId,from,to,direction:'start-to-end',geometrySource:s,serviceSource:s};};
 const pipes=[mk('P1','A','J','L4'),mk('P2','B','J','L3'),mk('P3','J','O','L2'),mk('P4','C','P','L1')];
 const topology={source:s,endpointToleranceM:1e-6,nodes:Object.entries(positions).map(([nodeId,positionM])=>({nodeId,positionM,buildingId:'B',kind:['O','P'].includes(nodeId)?'outlet':'junction',source:s})),pipes};
 const condition=(conditionId,a,b)=>({conditionId,conditionSource:s,inflows:Object.keys(positions).map(nodeId=>({nodeId,flowM3s:({A:a,B:b,C:.002})[nodeId]??0,source:s})),hydraulics:pipes.map(({objectId})=>({objectId,manningN:.013,roughnessSource:s,maxFillRatio:.5,fillLimitSource:s}))});
 return {project,topology,conditions:[condition('normal',.005,.006),condition('peak',.01,.01)]};
}

function integrationChecks(fixture,assessDrainageContinuity,assessCrossService,assessDrainageCoordination,drainageCoordinationCSV,check){
 const source='Public synthetic clearance threshold; not a code requirement';
 const build=()=>{const x=fixture();x.project.bim.systems.push({id:'H',discipline:'mechanical'});x.project.bim.elements.push({id:'D1',levelId:'L4',systemId:'H',category:'duct',geometry:{kind:'segment',section:'circle',start:[12,2,0],end:[18,2,0],diameter:.2}});return x;};
 const requirements=[{pipeId:'P3',otherId:'D1',minimumGapM:.15,source}];
 const run=(x,missing=false)=>{
  const association={projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-drain-not-a-hash'};
  const drain={association,...assessDrainageContinuity(x.project,x.topology,x.conditions)};
  const allowances=x.project.bim.elements.filter(e=>!missing||e.id!=='D1').map(e=>({objectId:e.id,contextCurrent:true,radialAllowanceM:0,source}));
  const space={association:{...association,inputSHA256:'synthetic-space-not-a-hash'},...assessCrossService(x.project,allowances)};
  const out=assessDrainageCoordination(drain,space,requirements);
  return {out,CSV:drainageCoordinationCSV(out),drain,space};
 };
 const x=build(),a=run(x),row=(v,c='normal',p='P3')=>v.out.rows.find(r=>r.conditionId===c&&r.pipeId===p&&r.otherId==='D1');
 const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-10;
 const cap=Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013;
 check(a.out.rows.length===8&&a.out.conditions.every(c=>c.representedPipeCount===4),'actual four-pipe two-condition coverage');
 check(a.space.coverage.expectedPairs===4,'actual producer enumerates all four pairs');
 check(row(a).status==='potential-contact-or-overlap','actual overlap at cross-floor pipe P3');
 check(near(row(a).demandM3s,.011)&&near(row(a).capacityM3s,cap),'actual drainage continuity and independent Manning capacity');
 check(row(a,'peak').hydraulicStatus==='capacity-exceeded'&&near(row(a,'peak').demandM3s,.02),'actual peak hydraulic failure');
 const revised=build();revised.project.bim.elements.find(e=>e.id==='D1').geometry.start[2]=.6;revised.project.bim.elements.find(e=>e.id==='D1').geometry.end[2]=.6;
 const b=run(revised),refGap=.6-.1-.11*10/Math.hypot(10,.1);
 check(near(row(b).conservativeGapM,refGap),'independent sloped cylinder outer bound gap');
 check(row(b).status==='separated-by-declared-bound-gap','actual design revision meets synthetic gap');
 check(row(b,'peak').hydraulicStatus==='capacity-exceeded','actual unchanged hydraulic failure');
 const c=run(revised,true);
 check(row(c).status==='blocked-allowance','actual missing allowance isolated');
 check(c.out.rows.length===8,'missing allowance preserves complete row coverage');
 check(b.CSV.split('\r\n').length-2===8&&b.CSV.includes('capacity-exceeded')&&b.CSV.includes('separated-by-declared-bound-gap'),'actual CSV producer 8 rows and separate statuses');
 check(!b.out.readyForConstruction&&!b.out.engineeringApproved,'no approval');
 return {input:x,revisedInput:revised,requirements,baseline:a,revised:b,missing:c,referenceGapM:refGap,referenceCapacityM3s:cap};
}
test('actual drainage and cross-service producers on one four-floor synthetic model',()=>{integrationChecks(continuityFixture,assessDrainageContinuity,assessCrossService,assessDrainageCoordination,drainageCoordinationCSV,(ok,label)=>assert.ok(ok,label));});


test('CSV receiving preserves ordinary IDs and neutralizes formula-like strings without mutating receipt',()=>{
 const cases=[["trial-alpha","trial-alpha"],["normal","normal"],["safe-id","safe-id"],["room-1","room-1"],["=1+1","'=1+1"],[" =1+1","' =1+1"],["\t=1+1","'\t=1+1"],["+1","'+1"],["-1","'-1"],["@SUM(1)","'@SUM(1)"],["\rtext","'\rtext"],["\ntext","'\ntext"],["ordinary,\"quoted\"","ordinary,\"quoted\""]];
 const parse=s=>[...s.matchAll(/"((?:[^"]|"")*)"(?:,|\r\n)/g)].map(m=>m[1].replace(/""/g,'"'));
 for(const [input,expected] of cases){
  const raw={association:{projectSHA256:'public-synthetic',drainageInputSHA256:'public-synthetic',spaceInputSHA256:'public-synthetic'},rows:[{conditionId:input,clearanceSource:input,demandM3s:-.01,hydraulicIssues:[input]}]};
  const snapshot=JSON.stringify(raw),cells=parse(drainageCoordinationCSV(raw));
  assert.equal(cells.length,36,'header plus one 18-column record');
  const cell=k=>cells[18+cells.indexOf(k)];
  for(const k of ['conditionId','clearanceSource','hydraulicIssues'])assert.equal(cell(k),expected,k+': '+JSON.stringify(input));
  assert.equal(cell('demandM3s'),'-0.01','signed numeric value preserved');
  assert.equal(JSON.stringify(raw),snapshot,'raw receipt unchanged');
 }
});


import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {buildDrainageReviewPackage,verifyDrainageReviewPackage} from '../../dist/core/plumbing/drainage-review-package.js';
import {buildDrainageCoordinationHandoff,buildDrainageCoordinationSchedule} from '../../dist/core/plumbing/drainage-coordination-handoff.js';

test('current four-floor BIM drainage and clearance receipt: stale inputs, two revisions and CSV readback',async()=>{
 const f=continuityFixture(),source='Public synthetic four-floor revision; not a code or project requirement';
 // Reuse the existing manufactured world-space geometry, but bind it to canonical BIM.
 const p=createBuildingProject({floorCount:4});p.schemaVersion=2;p.bim=emptyBimData();
 const b=p.buildings[0],levels=p.levels.filter(l=>l.buildingId===b.id).sort((a,z)=>a.elevation-z.elevation);
 assert.equal(levels.length,4);
 const legacyLevels=f.project.levels;
 const levelMap=new Map(legacyLevels.map((l,i)=>[l.id,levels[i]]));
 const sys=(id,discipline)=>({id,name:id,discipline,description:source});
 p.bim.systems=[sys('D','plumbing'),sys('H','mechanical')];
 const local=(world,l)=>[world[0]-b.x,world[1]-b.y,world[2]-l.elevation];
 const add=(id,category,levelId,systemId,start,end,diameter,wallThickness)=>p.bim.elements.push({
  id,name:id,category,levelId,systemId,typeId:null,materialId:null,phase:'new',locked:false,description:source,classification:null,properties:[],
  geometry:{kind:'segment',section:'circle',start,end,diameter,wallThickness}
 });
 for(const e of f.project.bim.elements){
  const l=levelMap.get(e.levelId),old=legacyLevels.find(v=>v.id===e.levelId),g=e.geometry;
  const world=v=>[v[0]+10,v[1]+20,v[2]+old.elevation];
  add(e.id,'pipe',l.id,'D',local(world(g.start),l),local(world(g.end),l),g.diameter,g.wallThickness);
 }
 add('D1','duct',levels[3].id,'H',local([22,22,10.8],levels[3]),local([28,22,10.8],levels[3]),.2,.01);
 for(const n of f.topology.nodes)n.buildingId=b.id;
 const project=normalizeBuildingProject(p);
 const context=async(pr,id)=>{
  const object=pr.bim.elements.find(e=>e.id===id),level=pr.levels.find(l=>l.id===object.levelId),building=pr.buildings.find(v=>v.id===level.buildingId),system=pr.bim.systems.find(s=>s.id===object.systemId);
  return hashJSON({object,level,building,system});
 };
 const projectSHA256=await hashJSON(project);
 const allowances=await Promise.all(project.bim.elements.map(async e=>({objectId:e.id,objectContextSHA256:await context(project,e.id),radialAllowanceM:0,source})));
 const raw={drainageInput:{project,expectedProjectSHA256:projectSHA256,topology:f.topology,conditions:f.conditions},spaceInput:{project,expectedProjectSHA256:projectSHA256,allowances},clearanceRequirements:[{pipeId:'P3',otherId:'D1',minimumGapM:.15,source}]};
 const build=buildDrainageCoordinationHandoff,schedule=buildDrainageCoordinationSchedule;
 const row=(r,condition='normal',pipe='P3')=>r.rows.find(x=>x.conditionId===condition&&x.pipeId===pipe&&x.otherId==='D1');
 const near=(actual,expected)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-10,actual+' != '+expected);
 const cap=d=>Math.PI*d*d/8*(d/4)**(2/3)*Math.sqrt(.01)/.013;
 const gap=outerDiameter=>.6-.1-outerDiameter/2*10/Math.hypot(10,.1);
 const baseline=await build(raw);
 assert.equal(baseline.rows.length,8);assert.equal(row(baseline).status,'potential-contact-or-overlap');
 near(row(baseline).demandM3s,.011);near(row(baseline).capacityM3s,cap(.2));
 assert.equal(row(baseline,'peak').hydraulicStatus,'capacity-exceeded');
 assert.equal(baseline.association.projectSHA256,projectSHA256);
 assert.equal(baseline.association.inputSHA256,await hashJSON(raw));
 const before=await schedule(raw,baseline);
 const revise=async(input,change)=>{
  const next=structuredClone(input),candidate=structuredClone(input.drainageInput.project);
  change(candidate);const current=normalizeBuildingProject(candidate),sha=await hashJSON(current);
  next.drainageInput.project=current;next.spaceInput.project=current;
  next.drainageInput.expectedProjectSHA256=sha;next.spaceInput.expectedProjectSHA256=sha;
  return next;
 };
 const move=await revise(raw,pr=>{const g=pr.bim.elements.find(e=>e.id==='D1').geometry;g.start[2]+=.6;g.end[2]+=.6;});
 const staleProject=structuredClone(move);staleProject.spaceInput.expectedProjectSHA256=projectSHA256;
 await assert.rejects(()=>build(staleProject),/stale project/);
 const mixed=structuredClone(move);mixed.spaceInput=structuredClone(raw.spaceInput);
 await assert.rejects(()=>build(mixed),/incompatible project associations/);
 const stale=await build(move);
 assert.equal(row(stale).status,'blocked-allowance');
 assert.equal(row(stale,'peak').hydraulicStatus,'capacity-exceeded');
 const refresh=async(input,id)=>{input.spaceInput.allowances.find(a=>a.objectId===id).objectContextSHA256=await context(input.spaceInput.project,id);};
 await refresh(move,'D1');
 const moved=await build(move);
 near(row(moved).conservativeGapM,gap(.22));near(row(moved).capacityM3s,cap(.2));
 assert.equal(row(moved).status,'separated-by-declared-bound-gap');
 assert.equal(row(moved,'peak').hydraulicStatus,'capacity-exceeded');
 await assert.rejects(()=>schedule(move,baseline),/stale or altered drainage coordination receipt/);
 const resized=await revise(move,pr=>{pr.bim.elements.find(e=>e.id==='P3').geometry.diameter=.26;});
 assert.equal(row(await build(resized)).status,'blocked-allowance');
 await refresh(resized,'P3');
 const final=await build(resized);
 near(row(final).conservativeGapM,gap(.26));near(row(final,'peak').capacityM3s,cap(.24));near(row(final,'peak').demandM3s,.02);
 assert.equal(row(final,'peak').hydraulicStatus,'solved');
 assert.equal(row(final,'peak').status,'separated-by-declared-bound-gap');
 assert.equal(final.rows.length,8);
 const missing=structuredClone(resized);
 missing.drainageInput.conditions[0].inflows=missing.drainageInput.conditions[0].inflows.filter(n=>n.nodeId!=='B');
 const incomplete=await build(missing);
 assert.equal(incomplete.rows.length,8);assert.equal(row(incomplete).demandM3s,null);
 assert.equal(row(incomplete,'normal','P2').demandM3s,null);
 near(row(incomplete,'normal','P1').demandM3s,.005);near(row(incomplete,'normal','P4').demandM3s,.002);
 assert.equal(row(incomplete,'normal','P4').hydraulicStatus,'solved');
 assert.equal(row(incomplete,'peak').hydraulicStatus,'solved');
 await assert.rejects(()=>schedule(missing,final),/stale or altered drainage coordination receipt/);
 const forged=structuredClone(final);row(forged).conservativeGapM+=.01;
 await assert.rejects(()=>schedule(resized,forged),/stale or altered drainage coordination receipt/);
 const current=await schedule(resized,final),table=current.CSV;
 const parsed=[...table.matchAll(/"((?:[^"]|"")*)"(?:,|\r\n)/g)].map(m=>m[1].replace(/""/g,'"'));
 const columns=parsed.slice(0,18),records=Array.from({length:8},(_,i)=>Object.fromEntries(columns.map((k,j)=>[k,parsed[(i+1)*18+j]])));
 assert.equal(parsed.length,9*18);
 for(const r of records){
  for(const key of ['projectSHA256','drainageInputSHA256','spaceInputSHA256','inputSHA256'])assert.equal(r[key],final.association[key]);
  assert.notEqual(r.projectSHA256,baseline.association.projectSHA256);
 }

 // Reuse this actual canonical project and same conditions for editable review artifacts.
 const packageInput={...structuredClone(resized),cuts:[{buildingId:b.id,axis:'x',positionM:25},{buildingId:b.id,axis:'x',positionM:100}]};
 const originalInput={...structuredClone(raw),cuts:structuredClone(packageInput.cuts)};
 const originalPackage=await buildDrainageReviewPackage(originalInput);
 const review=await buildDrainageReviewPackage(packageInput);
 assert.equal(review.association.inputSHA256,await hashJSON(packageInput));
 assert.equal(review.association.projectSHA256,final.association.projectSHA256);
 assert.equal(review.rows.length,8);
 assert.equal(review.files.filter(f=>f.name.endsWith('.dxf')).length,6);
 const manifest=JSON.parse(review.files.find(f=>f.name==='review-manifest.json').content);
 assert.deepEqual(manifest.association,review.association);
 assert.equal(manifest.fileIndex.length,review.files.length-1);
 for(const f of manifest.fileIndex){
  const actual=review.files.find(x=>x.name===f.name);
  assert.ok(actual);assert.equal(actual.mime,f.mime);
  assert.equal(f.sha256,await sha256(actual.content));
 }
 const packet={input:packageInput,files:review.files};
 const received=await verifyDrainageReviewPackage(packet);
 assert.equal(received.fileCount,review.files.length);
 assert.equal(received.byteCount,review.files.reduce((n,f)=>n+Buffer.byteLength(f.content,'utf8'),0));
 assert.equal(received.byteIdentityVerified,true);
 assert.equal(received.engineeringApproved,false);assert.equal(received.readyForConstruction,false);
 await assert.rejects(()=>verifyDrainageReviewPackage({input:packageInput,files:originalPackage.files}),/drainage receiving file mismatch/);
 for(const change of [
  p=>p.files.find(f=>f.name.endsWith('.dxf')).content+=' ',
  p=>p.files.find(f=>f.name==='review-manifest.json').content+=' ',
  p=>p.files.pop(),
  p=>p.files.push({...p.files[0],name:'extra.dxf'}),
  p=>p.files[0].mime='text/plain'
 ]){
  const altered=structuredClone(packet);change(altered);
  await assert.rejects(()=>verifyDrainageReviewPackage(altered),/drainage receiving file mismatch/);
 }
 const mutable=structuredClone(packageInput),pending=buildDrainageReviewPackage(mutable);
 mutable.cuts[0].positionM=1000;
 mutable.drainageInput.project.bim.elements.find(e=>e.id==='P3').geometry.diameter=.18;
 assert.deepEqual(await pending,review,'producer owns snapshot before async digest');
 const mutablePacket=structuredClone(packet),pendingRead=verifyDrainageReviewPackage(mutablePacket);
 mutablePacket.files[0].content+=' ';
 mutablePacket.input.cuts[0].positionM=1000;
 assert.deepEqual(await pendingRead,received,'receiver owns snapshot before async digest');
 console.log('drainage review native receiving',JSON.stringify({fileCount:received.fileCount,byteCount:received.byteCount,rows:review.rows.length,manifestFiles:manifest.fileIndex.length,revision:review.association.projectSHA256,approved:received.engineeringApproved}));

 const peak=records.find(r=>r.conditionId==='peak'&&r.pipeId==='P3');
 near(Number(peak.capacityM3s),cap(.24));near(Number(peak.conservativeGapM),gap(.26));
 assert.equal(peak.hydraulicStatus,'solved');assert.equal(peak.status,'separated-by-declared-bound-gap');
 assert.notEqual(before.association.inputSHA256,current.association.inputSHA256);
 for(const receipt of [baseline,stale,moved,final,incomplete,current]){assert.equal(receipt.engineeringApproved,false);assert.equal(receipt.readyForConstruction,false);}
 console.log('drainage coordination version revision',JSON.stringify({baseline:{capacity:row(baseline).capacityM3s,gap:row(baseline).conservativeGapM,peak:row(baseline,'peak').hydraulicStatus},moved:{gap:row(moved).conservativeGapM,peak:row(moved,'peak').hydraulicStatus},resized:{gap:row(final).conservativeGapM,capacity:row(final,'peak').capacityM3s,peak:row(final,'peak').hydraulicStatus},missing:{blockedTrunk:row(incomplete).demandM3s,unaffectedBranch:row(incomplete,'normal','P4').demandM3s},rows:records.length}));
});
