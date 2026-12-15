import test from 'node:test';
import assert from 'node:assert/strict';
import {hashJSON} from '../../dist/core/production-data.js';
import {extractSimultaneousMemberDemands,buildReviewedCoupledMemberDemands} from '../../dist/core/structural/reviewed-coupled-member-demands.js';
const sha='a'.repeat(64), axes=[[1,0,0],[0,1,0],[0,0,1]];
function fixture(revision=1){
 const audit={sourceRevision:revision,projectSHA256:sha,topologyReviewClear:true,issues:[],
  nodes:[{id:'n0'},{id:'n1'}],members:[{id:'m',objectId:'beam',from:'n0',to:'n1',localY:[0,1,0]}]};
 const m=audit.members[0];
 const results=[['G',[10,2,3,4,5,6,-10,-2,-3,-4,-5,-6]],['Q',[5,9,3,1,12,2,-5,-9,-3,-1,-12,-2]]].map(([id,localEndForces])=>{
  const model={frame:{members:[{...m}]}},request={model,expectedModelSHA256:sha,expectedSourceRevision:revision,expectedSourceModelSHA256:sha};
  return {id,request,result:{format:'tensorarchitect-multi-surface-frame-result',schemaVersion:1,status:'candidate-static-full-contact',caseId:id,modelSHA256:sha,sourceRevision:revision,sourceModelSHA256:sha,engineeringApproved:false,readyForConstruction:false,execution:{freeBackwardError:0,forceResidual:0,momentResidual:0,energyResidual:0},frameMembers:[{...m,localAxes:axes,localEndForces}]}};
 });
 return {audit,combined:{format:'tensorarchitect-multi-surface-load-combinations-result',schemaVersion:1,sourceRevision:revision,sourceModelSHA256:sha,inputSHA256:sha,results}};
}
function purePositive(){
 const {audit,combined}=fixture(),r=extractSimultaneousMemberDemands(audit,combined);
 assert.equal(r.rows.length,4);assert.equal(r.controls.length,24);
 const control=k=>r.controls.find(v=>v.end==='from'&&v.kind==='max'&&v.component===k);
 assert.deepEqual(control('Fx').governingCombinationIds,['G']);
 assert.deepEqual(control('Fy').governingCombinationIds,['Q']);
 assert.deepEqual(control('Fz').governingCombinationIds,['G','Q']);
 assert.deepEqual(r.rows.find(v=>v.end==='from'&&v.combinationId==='G').localEndActions,[10,2,3,4,5,6]);
 assert.deepEqual(r.rows.find(v=>v.end==='to'&&v.combinationId==='Q').localEndActions,[-5,-9,-3,-1,-12,-2]);
}
function pureNegative(){
 const mutations=[
  c=>c.results.pop()&&c.results.push({...c.results[0]}),
  c=>c.results[1].result.frameMembers[0].objectId='wrong',
  c=>c.results[1].result.frameMembers[0].localEndForces.pop(),
  c=>c.results[1].result.execution.forceResidual=1e-5,
  c=>c.results[1].result.sourceRevision=2,
  c=>c.results[1].result.frameMembers[0].localAxes=[[0,1,0],[1,0,0],[0,0,1]],
  c=>c.results[1].request.model.frame.members[0].localY=[1,0,0],
  c=>c.results[1].result.caseId='wrong',
  c=>c.results[1].result.engineeringApproved=true
 ];
 for(const mutate of mutations){const {audit,combined}=fixture();mutate(combined);assert.throws(()=>extractSimultaneousMemberDemands(audit,combined));}
}
test('simultaneous local signed forces, distinct governing cases and ties',purePositive);
test('nine invalid mappings, revisions, force vectors or residuals fail closed',pureNegative);
async function bound(revision){
 const {audit,combined}=fixture(revision);
 for(const c of combined.results){c.request.expectedModelSHA256=await hashJSON(c.request.model);c.result.modelSHA256=c.request.expectedModelSHA256;}
 const current={projectSHA256:sha,sourceRevision:revision,auditSHA256:await hashJSON(audit),combinationInputSHA256:sha,combinationResultSHA256:await hashJSON(combined)};
 return {current,reviewed:{...current,format:'tensorarchitect-reviewed-floor-coupled-result',schemaVersion:1,stageCalculated:true,engineeringApproved:false,readyForConstruction:false,audit,combinations:combined}};
}
test('current digest binding and revised reference reject stale or edited results',async()=>{
 const a=await bound(1),b=await bound(2);
 const r=await buildReviewedCoupledMemberDemands(a.reviewed,a.current);
 assert.equal(r.rows.length,4);assert.equal(r.engineeringApproved,false);
 assert.equal((await buildReviewedCoupledMemberDemands(b.reviewed,b.current)).sourceRevision,2);
 await assert.rejects(()=>buildReviewedCoupledMemberDemands(a.reviewed,b.current),/Stale/);
 a.reviewed.combinations.results[0].result.frameMembers[0].localEndForces[0]++;
 await assert.rejects(()=>buildReviewedCoupledMemberDemands(a.reviewed,a.current),/Stale/);
});

import {solveMultiSurfaceLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';

// Explicit public synthetic 4-storey numerical fixture, NOT a BIM geometry replay.
// Same conventions as continuous-coupled-fixture.mjs, smaller 2x2 grid.
async function fourStorey(height,revision){
 const source='Public synthetic four-storey explicit analysis; not normative or approved';
 const nodes=[],members=[],plates=[],walls=[],footings=[],materials=[{id:'M',E:30e9,G:12.5e9,density:2500,source}],sections=[{id:'S',A:.16,Iy:.0021333333333333334,Iz:.0021333333333333334,J:.0036,source}];
 const nid=(x,y,z)=>'N'+x+'_'+y+'_'+z;
 const member=(id,from,to,localY)=>members.push({id,objectId:'OBJ'+id,from,to,materialId:'M',sectionId:'S',localY});
 for(let z=0;z<=4;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
  const id=nid(x,y,z);
  nodes.push({id,position:[3*x,3*y,height*z],restraints:Array(6).fill(z===0)});
  if(z)member('C'+id,nid(x,y,z-1),id,[1,0,0]);
  if(z&&x)member('X'+id,nid(x-1,y,z),id,[0,0,1]);
  if(z&&y)member('Y'+id,nid(x,y-1,z),id,[0,0,1]);
  if(!z)footings.push({id:'F'+id,objectId:'BASE'+id,nodeId:id,centerM:[3*x,3*y,0],lengthM:2,widthM:2,subgradeModulusNPerM3:40e6,source});
 }
 for(let z=1;z<=4;z++){
  const pn=[],connections=[];
  for(let y=0;y<2;y++)for(let x=0;x<2;x++){
   const id='P'+x+'_'+y;pn.push({id,xM:3*x,yM:3*y,fixed:[false,false,false],supportSource:source});
   connections.push({surfaceNodeId:id,frameNodeId:nid(x,y,z),source});
  }
  plates.push({id:'P'+z,objectId:'SLAB'+z,elevationM:height*z,elevationSource:source,connections,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:pn,elements:[{id:'Q',nodeIds:['P0_0','P1_0','P1_1','P0_1'],pressurePa:2000,source}],sources:{geometry:source,material:source,foundation:source,shearCorrection:source}}});
 }
 for(const axis of ['+X','+Y']){
  const wn=[],connections=[],id=axis==='+X'?'WX':'WY';
  for(let z=0;z<=4;z++)for(let i=0;i<2;i++){
   const s='W'+i+':'+z;wn.push({id:s,fixed:[z===0,z===0],force:[0,0],supportSource:source,loadSource:source});
   connections.push({surfaceNodeId:s,frameNodeId:axis==='+X'?nid(i,0,z):nid(0,i,z),source});
  }
  walls.push({id,objectId:'WALL'+id,connections,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[0,0,0],lengthM:3,heightM:4*height,subdivisionsU:1,subdivisionsV:4,EPa:30e9,nu:.2,thicknessM:.15,sources:{geometry:source,material:source,mesh:source},nodes:wn}});
 }
 const projectSHA256=await hashJSON({revision,nodes,members,materials,sections,plates,walls,footings});
 const cases=[];
 for(const id of ['G','GX']){
  const nodalLoads=nodes.filter(n=>!n.restraints[0]).map(n=>({nodeId:n.id,forces:[id==='GX'&&n.id===nid(1,1,4)?1000:0,0,-10000],moments:[0,0,0]}));
  const p=structuredClone(plates);
  if(id==='GX')for(const v of p)v.model.elements[0].pressurePa=3000;
  const frame={id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source},nodes,members,materials,sections,loadCases:[{id,source,nodalLoads}],sourceModelHash:projectSHA256,sourceRevision:revision};
  const model={frame,plates:p,walls,footings};
  cases.push({id,source,request:{format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceModelSHA256:projectSHA256,expectedSourceRevision:revision,expectedModelSHA256:await hashJSON(model)}});
 }
 const request={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases,combinations:[{id:'Base',source,factors:[{caseId:'G',factor:1},{caseId:'GX',factor:0}]},{id:'Half',source,factors:[{caseId:'G',factor:.5},{caseId:'GX',factor:.5}]}]};
 return {audit:{sourceRevision:revision,projectSHA256,nodes,members},request};
}

test('four-storey explicit coupled solve and revised height preserve actual simultaneous member actions',async()=>{
 let prior=null;
 for(const [height,revision] of [[3,1],[3.2,2]]){
  const {audit,request}=await fourStorey(height,revision);
  const combined=await solveMultiSurfaceLoadCombinations(request);
  const demands=extractSimultaneousMemberDemands(audit,combined);
  assert.equal(demands.memberCount,32);assert.equal(demands.combinationCount,2);assert.equal(demands.rows.length,128);
  assert.equal(demands.controls.length,768);
  const receipt=[];
  for(const [i,c] of combined.results.entries()){
   const s=c.result,vertical=s.footings.reduce((a,f)=>a+f.centerReaction[0],0);
   // 16 applied 10 kN nodal loads plus four 9 m² slabs.
   const expected=160000+36*(i===0?2000:2500);
   assert.ok(Math.abs(vertical-expected)<1e-6);
   assert.equal(s.scope.frameNodes,20);assert.equal(s.scope.frameMembers,32);
   assert.equal(s.scope.plateComponents,4);assert.equal(s.scope.wallComponents,2);assert.equal(s.scope.footings,4);
   assert.ok(s.footings.every(f=>f.pressurePa.every(p=>p>0)));
   const maxResidual=Math.max(...['freeBackwardError','forceResidual','momentResidual','energyResidual'].map(k=>s.execution[k]));
   assert.ok(maxResidual<=1e-8);assert.equal(s.engineeringApproved,false);
   for(const m of s.frameMembers)for(const [j,end] of ['from','to'].entries()){
    const row=demands.rows.find(v=>v.memberId===m.id&&v.end===end&&v.combinationId===c.id);
    assert.deepEqual(row.localEndActions,m.localEndForces.slice(j*6,j*6+6));
   }
   receipt.push({caseId:c.id,verticalN:vertical,expectedN:expected,maxResidual,roof:s.frameNodes.find(n=>n.id==='N1_1_4').displacement});
  }
  if(prior){
   assert.throws(()=>extractSimultaneousMemberDemands(prior.audit,combined),/stale/);
   assert.notEqual(audit.projectSHA256,prior.audit.projectSHA256);
   assert.notEqual(receipt[1].roof[0],prior.receipt[1].roof[0]);
  }
  prior={audit,receipt};
  console.log('Four-storey explicit analysis',JSON.stringify({height,revision,rows:demands.rows.length,receipt}));
 }
});
