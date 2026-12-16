import test from 'node:test';
import assert from 'node:assert/strict';
import {solveGravityDrainage} from '../../dist/core/plumbing/gravity-drainage.js';
const fixture={diameterM:0.2,slope:0.01,manningN:0.013,maxFillRatio:0.8,demandM3s:0.005,sources:{diameterM:'synthetic geometry',slope:'synthetic invert difference',manningN:'synthetic roughness',maxFillRatio:'synthetic design limit',demandM3s:'synthetic demand'}};
const solve=(v={})=>solveGravityDrainage({...fixture,...v});
function near(a,b,tol=1e-10){assert.ok(Math.abs(a-b)<=Math.abs(b)*tol,`${a} vs ${b}`);}
// Independent integration of horizontal strip widths and both side arc lengths.
// Substitution y=h*t^2 removes the invert square-root singularity.
function independent(d,fill,s,n){
  const h=d*fill, count=8192;
  let area=0,perimeter=0;
  for(let i=0;i<=count;i++){
    const t=i/count,y=h*t*t,weight=i===0||i===count?1:i%2?4:2;
    area+=weight*4*h*t*Math.sqrt(y*(d-y));
    perimeter+=weight*2*d*Math.sqrt(h)/Math.sqrt(d-y);
  }
  area/=3*count;perimeter/=3*count;
  return {area,perimeter,q:area*(area/perimeter)**(2/3)*Math.sqrt(s)/n};
}
test('half-full exact geometry and Manning discharge, then inverse',()=>{
  const {diameterM:d,slope:s,manningN:n}=fixture;
  const area=Math.PI*d*d/8, perimeter=Math.PI*d/2, q=area*(d/4)**(2/3)*Math.sqrt(s)/n;
  const r=solve({maxFillRatio:0.5,demandM3s:q*(1-1e-12)});
  assert.equal(r.status,'solved');near(r.capacity.areaM2,area);near(r.capacity.wettedPerimeterM,perimeter);near(r.capacity.flowM3s,q);near(r.operating.fillRatio,0.5,1e-8);near(r.operating.flowM3s,q,1e-8);
  assert.equal(r.engineeringApproval,false);assert.deepEqual(r.input.sources,fixture.sources);
});
test('independent strip integration at shallow and deep sections',()=>{
  for(const fill of [0.0001,0.01,0.18,0.62,0.9]){
    const ref=independent(fixture.diameterM,fill,fixture.slope,fixture.manningN);
    const r=solve({maxFillRatio:fill,demandM3s:ref.q*0.55});
    assert.equal(r.status,'solved');near(r.capacity.areaM2,ref.area,1e-5);near(r.capacity.wettedPerimeterM,ref.perimeter,1e-5);near(r.capacity.flowM3s,ref.q,1e-5);
    near(r.operating.flowM3s,ref.q*0.55,1e-8);near(r.operating.areaM2*r.operating.velocityMs,r.operating.flowM3s);
    near(independent(fixture.diameterM,r.operating.fillRatio,fixture.slope,fixture.manningN).q,ref.q*0.55,1e-5);
  }
});
test('capacity exceedance and dry pipe are explicit; never invent a depth',()=>{
  const cap=solve({demandM3s:0});assert.equal(cap.status,'dry');assert.equal(cap.operating.depthM,0);assert.equal(cap.operating.velocityMs,0);
  const q=cap.capacity.flowM3s;
  assert.equal(solve({demandM3s:q}).operating.fillRatio,fixture.maxFillRatio);
  const exceeded=solve({demandM3s:q*(1+1e-9)});assert.equal(exceeded.status,'capacity-exceeded');assert.equal(exceeded.operating,null);assert.equal(exceeded.flowResidualM3s,null);assert.equal(exceeded.engineeringApproval,false);
});
test('monotone branch and dimensional scaling',()=>{
  let prev=0;for(let i=1;i<=90;i++){const r=solve({maxFillRatio:i/100,demandM3s:0});assert.ok(r.capacity.flowM3s>prev);prev=r.capacity.flowM3s;}
  const q=solve({demandM3s:0}).capacity.flowM3s;
  near(solve({diameterM:0.4,demandM3s:0}).capacity.flowM3s/q,2**(8/3));
  near(solve({slope:0.04,demandM3s:0}).capacity.flowM3s/q,2);
  near(solve({manningN:0.026,demandM3s:0}).capacity.flowM3s/q,0.5);
});
test('unsupported boundaries, absent provenance and unsafe values reject',()=>{
  for(const v of [{maxFillRatio:1},{maxFillRatio:0.91},{maxFillRatio:0},{slope:0},{slope:-0.01},{diameterM:0},{manningN:0},{demandM3s:-1},{demandM3s:Infinity},{diameterM:NaN},{demandM3s:'0.005'},{demandM3s:1e-30},{sources:null},{sources:{...fixture.sources,slope:''}},{sources:{...fixture.sources,extra:'unknown'}},{extra:'unknown'}]) assert.throws(()=>solve(v));
  const accessor={...fixture};Object.defineProperty(accessor,'slope',{get(){throw new Error('must not execute');}});
  assert.throws(()=>solveGravityDrainage(accessor),/exact data fields/);
});


import {assessDrainageBatch,drainageBatchCSV,buildDrainageBatch,buildDrainageBatchSchedules} from '../../dist/core/plumbing/drainage-batch-schedule.js';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
const BS='Public synthetic assumptions, not code limits';
function batchFixture(){
 const project={buildings:[{id:'B',x:10,y:20}],levels:Array.from({length:4},(_,i)=>({id:'L0'+(i+1),buildingId:'B',elevation:i*3.6})),bim:{systems:[{id:'D',discipline:'plumbing'},{id:'H',discipline:'hvac'}],elements:[]}};
 for(let i=0;i<4;i++)project.bim.elements.push({id:'P'+(i+1),levelId:'L0'+(i+1),systemId:'D',category:'pipe',geometry:{kind:'segment',section:'circle',start:[0,0,2],end:[10,0,1.9],diameter:.22,wallThickness:.01}});
 project.bim.elements.push({...project.bim.elements[0],id:'HV',systemId:'H'});
 const services=[{objectId:'P1',kind:'gravity',source:BS},{objectId:'P2',kind:'gravity',source:BS},{objectId:'P3',kind:'other',source:BS}];
 const record=(objectId,demandM3s)=>({objectId,demandM3s,direction:'start-to-end',geometrySource:BS,demandSource:BS,manningN:.013,roughnessSource:BS,maxFillRatio:.5,fillLimitSource:BS});
 const conditions=[{conditionId:'normal',conditionSource:BS,records:[record('P1',.005),record('P2',.005)]},{conditionId:'peak',conditionSource:BS,records:[record('P1',.02),{...record('P2',.005),manningN:null}]}];
 return {project,services,conditions};
}
function batchChecks(){
 const x=batchFixture(),y=assessDrainageBatch(x.project,x.services,x.conditions),a=y.conditions[0],b=y.conditions[1];
 const ref=Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(.01)/.013;
 assert.equal(a.coverage.expectedPipeObjects,4);assert.equal(a.coverage.calculated,2);assert.equal(a.coverage.excludedOther,1);assert.equal(a.coverage.unknownService,1);
 assert.equal(b.coverage.capacityExceeded,1);assert.equal(b.coverage.calculated,0);assert.equal(b.coverage.blocked,2);assert.equal(b.rows[0].depthM,null);
 assert.ok(b.rows[1].issues.includes('missing:manningN'));assert.equal(b.rows[1].capacityM3s,null);assert.equal(a.rows[2].status,'excluded-other');assert.equal(a.rows[3].service,null);
 near(a.rows[0].capacityM3s,ref);near(a.rows[0].depthM,.05278070065833162,1e-8);assert.deepEqual(a.rows[0].upstreamCenterM,[10,20,2]);near(a.rows[1].upstreamCenterM[2],5.6);assert.deepEqual(y.outsideScopePipeIds,['HV']);
 const revised=batchFixture();revised.project.bim.elements[0].geometry.diameter=.26;const z=assessDrainageBatch(revised.project,revised.services,revised.conditions);assert.equal(z.conditions[1].rows[0].status,'solved');near(z.conditions[1].rows[0].capacityM3s/ref,(.24/.2)**(8/3));
 const assoc={projectSHA256:'synthetic-reference-not-a-hash',inputSHA256:'synthetic-reference-not-a-hash'};
 const f=drainageBatchCSV({...y,association:assoc});assert.equal(f.pipeCSV.split('\r\n').length-2,8);assert.equal(f.levelCSV.split('\r\n').length-2,10);assert.ok(f.pipeCSV.includes('missing:manningN'));assert.ok(f.pipeCSV.includes('excluded-other'));
 const bad=batchFixture();bad.conditions[0].records.push(bad.conditions[0].records[0]);assert.throws(()=>assessDrainageBatch(bad.project,bad.services,bad.conditions),/duplicate/);
 const bad2=batchFixture();bad2.conditions[0].records[0].direction='end-to-start';assert.ok(assessDrainageBatch(bad2.project,bad2.services,bad2.conditions).conditions[0].rows[0].issues.includes('invalid:downhill-direction'));
 assert.equal(y.readyForConstruction,false);
 return {referenceCapacityM3s:ref,normal:a.coverage,peak:b.coverage,normalDepthM:a.rows[0].depthM,peakCapacityM3s:b.rows[0].capacityM3s,revisedCapacityM3s:z.conditions[1].rows[0].capacityM3s,revisedDepthM:z.conditions[1].rows[0].depthM,fixture:x,receipt:y,revisedReceipt:z};
}
test('four floors: explicit service scope, partial conditions, half-full reference and diameter revision',()=>{batchChecks();});
test('batch version binding and editable CSV reject stale or forged results',async()=>{
 const x=batchFixture(),project=createBuildingProject({floorCount:4});project.schemaVersion=2;project.bim=emptyBimData();
 project.bim.systems.push({id:'D',name:'Synthetic drainage',discipline:'plumbing',description:BS},{id:'H',name:'Synthetic HVAC',discipline:'mechanical',description:BS});
 project.bim.elements.push(...x.project.bim.elements.map(e=>({...e,name:e.id,...(e.id==='HV'?{category:'duct'}:{})})));
 // The canonical BIM schema excludes HVAC ducts from drainage; it must still reject misclassified pipes.
 const wrongDiscipline=structuredClone(project);wrongDiscipline.bim.systems[1].discipline='hvac';
 assert.throws(()=>normalizeBuildingProject(wrongDiscipline),/系统专业/);
 const wrongCategory=structuredClone(project);wrongCategory.bim.elements.find(e=>e.id==='HV').category='pipe';
 assert.throws(()=>normalizeBuildingProject(wrongCategory),/构件与系统专业/);
 const raw={project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(project)),services:x.services,conditions:x.conditions};
 const y=await buildDrainageBatch(raw),s=await buildDrainageBatchSchedules(raw,y);assert.equal(y.conditions[0].coverage.calculated,2);assert.equal(y.conditions[0].coverage.expectedPipeObjects,4);assert.ok(y.conditions.every(c=>c.rows.every(r=>r.objectId!=='HV')));assert.equal(s.pipeCSV.split('\r\n').length-2,8);
 const forged=structuredClone(y);forged.conditions[0].rows[0].capacityM3s=0;await assert.rejects(()=>buildDrainageBatchSchedules(raw,forged),/altered/);
 raw.conditions[0].records[0].demandM3s=.006;await assert.rejects(()=>buildDrainageBatchSchedules(raw,y),/stale/);
 raw.project.bim.elements[0].geometry.diameter=.26;await assert.rejects(()=>buildDrainageBatch(raw),/stale project/);
 raw.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(raw.project));const z=await buildDrainageBatch(raw);assert.equal(z.conditions[1].rows[0].status,'solved');
});
