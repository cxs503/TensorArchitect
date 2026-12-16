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
