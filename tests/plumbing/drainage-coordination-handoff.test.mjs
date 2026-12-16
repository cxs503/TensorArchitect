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
