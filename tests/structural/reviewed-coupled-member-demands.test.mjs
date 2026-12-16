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

import {checkRcReviewedCoupledMember} from '../../dist/core/structural-detailing/rc-reviewed-coupled-member-check.js';
async function reviewedForRc(audit,combined){
 const a={...audit,topologyReviewClear:true,issues:[]};
 const current={sourceRevision:a.sourceRevision,projectSHA256:a.projectSHA256,auditSHA256:await hashJSON(a),combinationInputSHA256:combined.inputSHA256,combinationResultSHA256:await hashJSON(combined)};
 return {current,reviewed:{...current,format:'tensorarchitect-reviewed-floor-coupled-result',schemaVersion:1,stageCalculated:true,engineeringApproved:false,readyForConstruction:false,audit:a,combinations:combined}};
}
function trial(memberId,objectId,top='+z'){
 const source='Explicit public synthetic trial, not code design';
 return {memberId,objectId,sectionId:'S',compressionTop:top,basis:source,section:{widthMm:400,depthMm:400,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},layers:[{id:'A',centerMm:50,thicknessMm:20,areaMm2:1000,source},{id:'B',centerMm:350,thicknessMm:20,areaMm2:1000,source}]}};
}
async function extendedFourStorey(height,revision,scale=1){
 const {audit,request}=await fourStorey(height,revision);
 const tip={id:'TIP',position:[5,3,height*4],restraints:Array(6).fill(false)};
 const member={id:'CANT',objectId:'OBJ-CANT',from:'N1_1_4',to:'TIP',materialId:'M',sectionId:'S',localY:[0,1,0]};
 const nodes=[...audit.nodes,tip],members=[...audit.members,member];
 const projectSHA256=await hashJSON({previous:audit.projectSHA256,nodes,members});
 for(const c of request.cases){
  const p=c.request,f=p.model.frame;
  f.nodes=nodes;f.members=members;f.sourceModelHash=projectSHA256;
  f.loadCases[0].nodalLoads.push({nodeId:'TIP',forces:[-300*scale,0,(c.id==='G'?-2000:-4000)*scale],moments:[0,0,0]});
  p.expectedSourceModelSHA256=projectSHA256;p.expectedModelSHA256=await hashJSON(p.model);
 }
 return {audit:{...audit,nodes,members,projectSHA256},request};
}
test('actual four-storey coupled cantilever trial RC: signed end equilibrium, revision and blocked scope',async()=>{
 let prior;
 for(const [height,revision] of [[3,1],[3.2,2]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request);
  const {reviewed,current}=await reviewedForRc(audit,combined),assignment=trial('CANT','OBJ-CANT');
  const result=await checkRcReviewedCoupledMember(reviewed,current,assignment);
  assert.equal(result.status,'partial-uniaxial-check');assert.equal(result.actions.length,4);assert.equal(result.engineeringApproved,false);
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);
  for(const x of result.actions){
   near(x.axialKN,.3);near(x.momentKNm,x.end==='from'?(x.combinationId==='Base'?-4:-6):0);
   near(Math.abs(x.frameActionsSI.Vz),x.combinationId==='Base'?2000:3000);
  }
  const wrong=structuredClone(assignment);wrong.section.widthMm=401;
  await assert.rejects(()=>checkRcReviewedCoupledMember(reviewed,current,wrong),/differs/);
  const other=await checkRcReviewedCoupledMember(reviewed,current,{...assignment,compressionTop:'+y'});
  assert.equal(other.status,'blocked-biaxial');assert.equal(other.sectionalCheck,null);
  const weak=structuredClone(assignment);weak.section.concrete.strengthMPa=1;weak.section.steel.yieldMPa=10;weak.section.layers.forEach(l=>l.areaMm2=1);
  const failed=await checkRcReviewedCoupledMember(reviewed,current,weak);
  assert.equal(failed.status,'requires-correction');assert.ok(failed.controllingAction);
  if(prior)await assert.rejects(()=>checkRcReviewedCoupledMember(prior,current,assignment),/Stale/);
  prior=reviewed;
  console.log('Coupled RC trial',JSON.stringify({revision,height,status:result.status,actions:result.actions.map(x=>({case:x.combinationId,end:x.end,N:x.axialKN,M:x.momentKNm,Vz:x.frameActionsSI.Vz})),failedStatus:failed.status,blockedStatus:other.status,controllingAction:result.controllingAction?.id,utilization:result.sectionalCheck.cases.map(x=>x.utilization)}));
 }
});
test('initial high eccentric tip load is not silently accepted by full contact footing solver',async()=>{
 const {request}=await extendedFourStorey(3,1,10);
 // Previous failed trial used 30 kN horizontal, 20/40 kN down; preserve actual failure.
 for(const c of request.cases){const p=c.request;p.model.frame.loadCases[0].nodalLoads.at(-1).forces[0]=-30000;p.expectedModelSHA256=await hashJSON(p.model);}
 await assert.rejects(()=>solveMultiSurfaceLoadCombinations(request),/Full footing contact not demonstrated/);
});

import {buildReviewedCoupledLongitudinalCandidate} from '../../dist/core/structural-detailing/rc-reviewed-coupled-longitudinal.js';
function explicitBars(diameter=20){
 const {section,...a}=trial('CANT','OBJ-CANT'),{layers,...material}=section;
 const source='Public synthetic explicit circular bars, not adopted';
 return {...a,section:material,bars:[{id:'A1',xMm:-100,depthMm:50,diameterMm:diameter},{id:'A2',xMm:100,depthMm:50,diameterMm:diameter},{id:'B1',xMm:-100,depthMm:350,diameterMm:diameter},{id:'B2',xMm:100,depthMm:350,diameterMm:diameter}],geometry:{sideCoverMm:30,startCoverMm:40,endCoverMm:60,minimumGapMm:25,densityKgM3:7850,sides:32,geometrySource:source,densitySource:source,clearanceSource:source}};
}
test('actual coupled RC circular candidate: same layers, closed bar geometry, quantities and revised input',async()=>{
 let prior=null;
 for(const [height,revision,diameter] of [[3,1,20],[3.2,2,16]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request),{reviewed,current}=await reviewedForRc(audit,combined);
  const input=explicitBars(diameter),r=await buildReviewedCoupledLongitudinalCandidate(reviewed,current,input);
  assert.equal(r.status,'candidate-straight-bars-partial-uniaxial');assert.equal(r.schedule.length,4);assert.equal(r.engineeringApproved,false);
  const area=Math.PI*diameter**2/4,mass=4*area*1900/1e9*7850;
  const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
  close(r.geometry.totalMassKg,mass);close(r.schedule.reduce((s,v)=>s+v.nominalMassKg,0),mass);
  for(const layer of r.layerMapping){close(layer.areaMm2,2*area);assert.equal(layer.barIds.length,2);}
  for(const bar of r.geometry.solids){
   close(bar.startMm[0],3040);close(bar.endMm[0],4940);close(bar.lengthMm,1900);
   const v=bar.mesh.verticesMm,edges=new Map();let volume=0;
   for(const [i,j,k] of bar.mesh.triangles){
    const p=v[i].map((x,n)=>x-bar.startMm[n]),q=v[j].map((x,n)=>x-bar.startMm[n]),t=v[k].map((x,n)=>x-bar.startMm[n]);
    volume+=(p[0]*(q[1]*t[2]-q[2]*t[1])+p[1]*(q[2]*t[0]-q[0]*t[2])+p[2]*(q[0]*t[1]-q[1]*t[0]))/6;
    for(const [a,b] of [[i,j],[j,k],[k,i]]){const key=[Math.min(a,b),Math.max(a,b)].join(':');const e=edges.get(key)??[0,0];e[0]++;e[1]+=a<b?1:-1;edges.set(key,e);}
   }
   for(const e of edges.values())assert.deepEqual(e,[2,0]);
   close(volume/1e9,bar.meshVolumeM3);assert.ok(bar.meshVolumeM3<bar.volumeM3);
   const expectedDepth=bar.id.startsWith('A')?50:350;
   close(bar.startMm[2],4*height*1000+200-expectedDepth);
  }
  assert.equal(r.geometrySHA256,await hashJSON(r.geometry));assert.equal(r.scheduleSHA256,await hashJSON(r.schedule));
  const overlap=structuredClone(input);overlap.bars[1].xMm=overlap.bars[0].xMm;
  await assert.rejects(()=>buildReviewedCoupledLongitudinalCandidate(reviewed,current,overlap),/clearance/);
  const mixed=structuredClone(input);mixed.bars[1].diameterMm=diameter+1;
  await assert.rejects(()=>buildReviewedCoupledLongitudinalCandidate(reviewed,current,mixed),/Mixed diameter/);
  const blocked=await buildReviewedCoupledLongitudinalCandidate(reviewed,current,{...input,compressionTop:'+y'});
  assert.equal(blocked.status,'blocked-biaxial');assert.equal(blocked.geometry,null);assert.deepEqual(blocked.schedule,[]);
  const weak=structuredClone(input);weak.section.concrete.strengthMPa=1;weak.section.steel.yieldMPa=10;weak.bars.forEach(v=>v.diameterMm=2);
  const fail=await buildReviewedCoupledLongitudinalCandidate(reviewed,current,weak);assert.equal(fail.status,'requires-correction');assert.equal(fail.geometry,null);
  if(prior){await assert.rejects(()=>buildReviewedCoupledLongitudinalCandidate(prior.reviewed,current,input),/Stale/);assert.notEqual(r.candidateInputSHA256,prior.result.candidateInputSHA256);assert.notEqual(r.geometrySHA256,prior.result.geometrySHA256);}
  prior={reviewed,result:r};
  console.log('Longitudinal candidate',JSON.stringify({revision,height,diameter,barCount:r.schedule.length,totalMassKg:r.geometry.totalMassKg,areaPerBand:r.layerMapping[0].areaMm2,geometrySHA256:r.geometrySHA256,scheduleSHA256:r.scheduleSHA256,controllingAction:r.sectionCheck.controllingAction.id,utilization:r.sectionCheck.sectionalCheck.cases.map(v=>v.utilization)}));
 }
});

import {buildReviewedCoupledCandidateDrawing} from '../../dist/core/structural-detailing/rc-reviewed-coupled-candidate-drawing.js';
import {sha256} from '../../dist/core/production-data.js';
import {inspectCadBytes} from '../../dist/core/cad-delivery.js';
function readCandidateEntities(dxf){
 const lines=dxf.trimEnd().split('\n'),entities=[];let active=false,e=null;
 for(let i=0;i<lines.length;i+=2){const k=Number(lines[i]),v=lines[i+1];if(k===2&&v==='ENTITIES'){active=true;continue;}if(!active)continue;if(k===0){if(v==='ENDSEC')break;e={type:v};entities.push(e);}else if(e)e[k]=v;}
 return entities;
}
test('coupled editable reference files and revised receiving coordinates',async()=>{
 let prior;
 for(const [height,revision,diameter] of [[3,1,20],[3.2,2,16]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request),{reviewed,current}=await reviewedForRc(audit,combined);
  const input=explicitBars(diameter),r=await buildReviewedCoupledCandidateDrawing(reviewed,current,input);
  assert.equal(r.status,'editable-reference-candidate');assert.equal(r.engineeringApproved,false);assert.equal(r.files.length,4);
  assert.equal(r.bindingSHA256,await hashJSON(r.binding));
  for(const f of r.files)assert.equal(f.sha256,await sha256(f.content));
  const file=n=>r.files.find(f=>f.name===n).content;
  const circles=readCandidateEntities(file('section.dxf')).filter(e=>e.type==='CIRCLE');assert.equal(circles.length,4);
  circles.forEach((e,i)=>{const b=input.bars[i];assert.equal(+e[10],b.xMm);assert.equal(+e[20],200-b.depthMm);assert.equal(+e[40],diameter/2);});
  const cuts=readCandidateEntities(file('straight-cut-lengths.dxf')).filter(e=>e.type==='LINE');assert.equal(cuts.length,4);
  for(const e of cuts)assert.equal(Math.hypot(+e[11]-+e[10],+e[21]-+e[20]),1900);
  for(const n of ['section.dxf','straight-cut-lengths.dxf'])assert.equal(inspectCadBytes({name:n,bytes:new TextEncoder().encode(file(n))}).units,'mm');
  assert.ok(file('section.dxf').includes(r.bindingSHA256));assert.ok(file('bar-schedule.csv').includes(r.bindingSHA256));
  if(prior){assert.notEqual(r.bindingSHA256,prior.binding);await assert.rejects(()=>buildReviewedCoupledCandidateDrawing(prior.reviewed,current,input),/Stale/);}
  const blocked=await buildReviewedCoupledCandidateDrawing(reviewed,current,{...input,compressionTop:'+y'});
  assert.equal(blocked.status,'blocked-biaxial');assert.deepEqual(blocked.files,[]);prior={reviewed,binding:r.bindingSHA256};
 }
});

import {assembleReviewedClosedCage,buildReviewedCoupledCage} from '../../dist/core/structural-detailing/rc-reviewed-coupled-cage.js';
import {createRcLongitudinalBarSolids as cageStraightGeometry} from '../../dist/core/structural-detailing/rc-longitudinal-bar-solids.js';
function cageHoopInput(pitch=200){
 const source='Public synthetic explicit trial dimensions';
 return {diameterMm:10,coverMm:20,innerRadiusMm:20,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:16,geometrySource:source,densitySource:source,minimumBarGapMm:5,clearanceSource:source,stations:{endCoverUm:30000,minimumClearGapUm:10000,firstCenterUm:100000,lastCenterUm:1900000,spacingSource:source,zones:[{id:'whole',startUm:100000,endUm:1900000,maxPitchUm:pitch*1000,source}]}};
}
function cageFixture(diameter=20,x=100){
 const p=explicitBars(diameter);
 return cageStraightGeometry({...p.geometry,hostId:'SYNTHETIC-CAGE',originMm:[3000,500,12000],endMm:[5000,500,12000],sectionX:[0,1,0],widthMm:400,heightMm:400,bars:p.bars.map(b=>({id:b.id,xMm:Math.sign(b.xMm)*x,yMm:200-b.depthMm,diameterMm:b.diameterMm}))});
}
test('nominal cage geometry: independent length mass and oriented world station, revision and refusal',()=>{
 const first=assembleReviewedClosedCage(cageFixture(),cageHoopInput()),second=assembleReviewedClosedCage(cageFixture(16),cageHoopInput(150));
 assert.equal(first.status,'nominal-cage-geometry-candidate');assert.equal(second.status,first.status);
 assert.equal(first.rings.length,10);assert.equal(second.rings.length,13);
 const L=2*(350+350-4*25)+2*Math.PI*25, mass=Math.PI*25*L*7850/1e9;
 for(const q of [first,second]){assert.ok(Math.abs(q.hoopMassKg-q.rings.length*mass)<1e-9);for(const ring of q.rings){assert.ok(Math.abs(ring.nominalLengthMm-L)<1e-9);for(const v of ring.centerlineMm)assert.equal(v[0],3000+ring.stationMm);const edges=new Map();for(const tri of ring.mesh.triangles)for(let i=0;i<3;i++){const a=tri[i],b=tri[(i+1)%3],k=[Math.min(a,b),Math.max(a,b)].join(':');const e=edges.get(k)??[0,0];e[0]++;e[1]+=a<b?1:-1;edges.set(k,e);}for(const e of edges.values())assert.deepEqual(e,[2,0]);}}
 const outside=structuredClone(cageHoopInput());outside.coverMm=55;
 const b=assembleReviewedClosedCage(cageFixture(),outside);assert.equal(b.reason,'bar-not-enclosed-with-clearance');assert.deepEqual(b.rings,[]);
 const end=structuredClone(cageHoopInput());end.stations.firstCenterUm=35000;end.stations.zones[0].startUm=35000;
 const e=assembleReviewedClosedCage(cageFixture(),end);assert.equal(e.reason,'link-bar-clearance-not-demonstrated');assert.deepEqual(e.schedule,[]);
 const tight=cageHoopInput(10);assert.equal(assembleReviewedClosedCage(cageFixture(),tight).reason,'station-spacing');
});
test('actual coupled candidate cage regenerated with revised building and steel, stale results refused',async()=>{
 let prior;
 for(const [height,revision,diameter,pitch] of [[3,1,20,200],[3.2,2,16,150]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request),{reviewed,current}=await reviewedForRc(audit,combined);
  const input={longitudinal:explicitBars(diameter),hoops:cageHoopInput(pitch)},q=await buildReviewedCoupledCage(reviewed,current,input);
  assert.equal(q.status,'nominal-cage-geometry-candidate');assert.equal(q.sourceRevision,revision);assert.equal(q.cage.rings.length,pitch===200?10:13);
  assert.equal(q.bindingSHA256,await hashJSON(q.binding));assert.ok(q.scheduleCSV.includes(q.bindingSHA256));
  if(prior){assert.notEqual(q.bindingSHA256,prior.binding);await assert.rejects(()=>buildReviewedCoupledCage(prior.reviewed,current,input),/Stale/);}
  const blocked=await buildReviewedCoupledCage(reviewed,current,{...input,longitudinal:{...input.longitudinal,compressionTop:'+y'}});
  assert.equal(blocked.status,'blocked-biaxial');assert.equal(blocked.cage,null);prior={reviewed,binding:q.bindingSHA256};
 }
});

import {screenReviewedHoopPitch,buildReviewedCoupledScreenedCage} from '../../dist/core/structural-detailing/rc-reviewed-coupled-hoop-screen.js';
function screenedHoopInputs(){
 const source='Public synthetic explicit ideal model',hoops=cageHoopInput();
 delete hoops.stations.zones;
 return {hoops,mechanics:{effectiveCellAreaMm2:100000,leverArmXmm:300,leverArmYmm:300,steelYieldMPa:400,effectiveSteelStressMPa:200,cotTheta:1,geometrySource:source,steelSource:source,applicabilitySource:source},candidates:[400,250,200,150].map(p=>({id:'P'+p,maximumPitchUm:p*1000,source}))};
}
test('same-case signed hoop screening selects actual pitch and preserves end-distance refusal',()=>{
 const g=cageFixture(),{hoops,mechanics,candidates}=screenedHoopInputs(),digest='a'.repeat(64);
 const check=(V,compressionTop='+z')=>({objectId:g.hostId,status:'partial-uniaxial-check',compressionTop,actions:[{id:'a',combinationId:'G',end:'from',nodeId:'n1',frameActionsSI:{Vy:V,Vz:0,T:2000}},{id:'b',combinationId:'Q',end:'to',nodeId:'n2',frameActionsSI:{Vy:0,Vz:-V/2,T:-1000}}]});
 const run=(v,top='+z',m=mechanics,h=hoops)=>screenReviewedHoopPitch(g,check(v,top),h,m,candidates,digest);
 const a=run(40000),b=run(30000),q=run(40000,'+y'),bad=run(100000);
 assert.equal(a.selectedCandidateId,'P200');assert.equal(b.selectedCandidateId,'P250');
 assert.ok(Math.abs(a.pitchLimitMm-Math.PI*25*200/(40000/600+10))<1e-9);
 assert.deepEqual([q.cases[0].VxN,q.cases[0].VyN,q.cases[0].torqueNmm],[0,40000,2000000]);
 for(const [axis,xy] of [['-z',[-40000,0]],['-y',[0,-40000]]]){const k=run(40000,axis);assert.deepEqual([k.cases[0].VxN,k.cases[0].VyN],xy);}
 assert.equal(bad.selectedCandidateId,null);assert.ok(bad.trials.every(v=>v.effectivePitchUm>=200000));
 assert.throws(()=>run(40000,'+z',{...mechanics,effectiveCellAreaMm2:130000}),/exceeds/);
 assert.throws(()=>run(40000,'+z',{...mechanics,leverArmXmm:351}),/exceeds/);
 assert.throws(()=>run(40000,'+z',mechanics,cageHoopInput()),/station zones/);
});
test('actual coupled member and selected cage have identical screened station layout and revision',async()=>{
 let prior;
 for(const [height,revision,diameter] of [[3,1,20],[3.2,2,16]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request),{reviewed,current}=await reviewedForRc(audit,combined);
  const input={longitudinal:explicitBars(diameter),...screenedHoopInputs()},q=await buildReviewedCoupledScreenedCage(reviewed,current,input);
  assert.equal(q.status,'conditional-screened-cage-candidate');assert.equal(q.engineeringApproved,false);assert.equal(q.sourceRevision,revision);
  const trial=q.screen.trials.find(t=>t.id===q.screen.selectedCandidateId);
  assert.deepEqual(q.cage.layout.stationsUm,trial.layout.stationsUm);assert.equal(q.screen.cases.length,q.longitudinal.sectionCheck.actions.length);
  assert.equal(q.bindingSHA256,await hashJSON(q.binding));assert.ok(q.scheduleCSV.includes(q.bindingSHA256));
  if(prior){assert.notEqual(q.bindingSHA256,prior.binding);await assert.rejects(()=>buildReviewedCoupledScreenedCage(prior.reviewed,current,input),/Stale/);}
  const impossible=structuredClone(input);impossible.mechanics.effectiveSteelStressMPa=.001;
  const blocked=await buildReviewedCoupledScreenedCage(reviewed,current,impossible);
  assert.equal(blocked.status,'no-demonstrated-hoop-candidate');assert.equal(blocked.cage,null);assert.deepEqual(blocked.schedule,[]);
  prior={reviewed,binding:q.bindingSHA256};
 }
});

import {renderScreenedCageReference,buildReviewedScreenedCageDrawings} from '../../dist/core/structural-detailing/rc-reviewed-screened-cage-drawing.js';
test('nominal cage DXF preserves bar diameters and actual hoop stations',()=>{
 for(const [diameter,pitch] of [[20,200],[16,150]]){
  const g=cageFixture(diameter),c=assembleReviewedClosedCage(g,cageHoopInput(pitch)),d=renderScreenedCageReference(g,c,'SYNTHETIC');
  const circles=readCandidateEntities(d.sectionDxf).filter(e=>e.type==='CIRCLE');
  assert.equal(circles.length,4);assert.ok(circles.every(e=>+e[40]===diameter/2));
  const lines=readCandidateEntities(d.elevationDxf).filter(e=>e.type==='LINE'&&+e[10]===+e[11]&&+e[10]>0&&+e[10]<g.lengthMm);
  assert.equal(lines.length,c.rings.length);lines.forEach((e,i)=>assert.ok(Math.abs(+e[10]-c.rings[i].stationMm)<1e-7));
  const bad=structuredClone(c);bad.rings[0].stationMm+=1;assert.throws(()=>renderScreenedCageReference(g,bad,'SYNTHETIC'),/station mismatch/);
 }
});
test('reviewed screened cage reference files bind coupled input and refuse stale revision',async()=>{
 let prior;
 for(const [height,revision,diameter] of [[3,1,20],[3.2,2,16]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request),{reviewed,current}=await reviewedForRc(audit,combined);
  const input={longitudinal:explicitBars(diameter),...screenedHoopInputs()},q=await buildReviewedScreenedCageDrawings(reviewed,current,input);
  assert.equal(q.status,'editable-screened-cage-reference');assert.equal(q.files.length,4);
  assert.ok(q.files.find(f=>f.name==='elevation.dxf').content.includes(q.bindingSHA256));
  assert.ok(q.files.find(f=>f.name==='cage-schedule.csv').content.includes(q.bindingSHA256));
  if(prior){assert.notEqual(q.bindingSHA256,prior.binding);await assert.rejects(()=>buildReviewedScreenedCageDrawings(prior.reviewed,current,input),/Stale/);}
  const blocked=structuredClone(input);blocked.mechanics.effectiveSteelStressMPa=.001;assert.deepEqual((await buildReviewedScreenedCageDrawings(reviewed,current,blocked)).files,[]);
  prior={reviewed,binding:q.bindingSHA256};
 }
});


test('reviewed hoop coordinate maps canonicalize exact signed zero without changing signed nonzero actions',()=>{
 const g=cageFixture(),{hoops,mechanics,candidates}=screenedHoopInputs(),digest='b'.repeat(64);
 const run=(axis,Vy,Vz,T)=>screenReviewedHoopPitch(g,{objectId:g.hostId,status:'partial-uniaxial-check',compressionTop:axis,actions:[{id:'signed',combinationId:'G',end:'from',nodeId:'n1',frameActionsSI:{Vy,Vz,T}}]},hoops,mechanics,candidates,digest);
 const cases=[
  ['+z',[-13,7],[-13,7],[-13,0],[0,7]],
  ['-z',[-13,7],[13,-7],[13,0],[0,-7]],
  ['+y',[-13,7],[-7,-13],[0,-13],[-7,0]],
  ['-y',[-13,7],[7,13],[0,13],[7,0]]
 ];
 const force=q=>[q.cases[0].VxN,q.cases[0].VyN,q.cases[0].torqueNmm];
 for(const [axis,xy,nonzero,onlyY,onlyZ] of cases){
  for(const y of [0,-0])for(const z of [0,-0])for(const torque of [0,-0])assert.deepEqual(force(run(axis,y,z,torque)),[0,0,0]);
  assert.deepEqual(force(run(axis,...xy,-2)),[...nonzero,-2000]);
  assert.deepEqual(force(run(axis,-13,0,0)),[...onlyY,0]);
  assert.deepEqual(force(run(axis,0,7,0)),[...onlyZ,0]);
  for(const invalid of [NaN,Infinity,-Infinity,'0',null]){
   assert.throws(()=>run(axis,invalid,0,0),/Non-finite/);
   assert.throws(()=>run(axis,0,invalid,0),/Non-finite/);
   assert.throws(()=>run(axis,0,0,invalid),/Non-finite/);
  }
 }
});

import {buildReviewedCageBatch} from '../../dist/core/structural-detailing/rc-reviewed-cage-batch.js';
test('four-storey frame candidate batch enumerates all members and isolates blocked/missing candidates',async()=>{
 let prior;
 for(const [height,revision,diameter] of [[3,1,20],[3.2,2,16]]){
  const {audit,request}=await extendedFourStorey(height,revision),combined=await solveMultiSurfaceLoadCombinations(request),{reviewed,current}=await reviewedForRc(audit,combined);
  const assignments=audit.members.filter(m=>m.id!=='CN0_0_1').map(m=>{
   const a=explicitBars(diameter),h=screenedHoopInputs(),from=audit.nodes.find(n=>n.id===m.from),to=audit.nodes.find(n=>n.id===m.to),L=Math.round(Math.hypot(...to.position.map((x,i)=>x-from.position[i]))*1e6);
   h.hoops.stations.lastCenterUm=L-100000;
   return {longitudinal:{...a,memberId:m.id,objectId:m.objectId},...h};
  });
  const q=await buildReviewedCageBatch(reviewed,current,assignments),r=q.report;
  assert.equal(r.frameMemberCount,33);assert.equal(r.assignedMemberCount,32);assert.equal(r.coverage.length,33);assert.equal(r.engineeringApproved,false);
  assert.equal(r.coverage.find(v=>v.memberId==='CN0_0_1').status,'missing-explicit-candidate');
  assert.ok(r.coverage.some(v=>v.status==='blocked-biaxial'));
  const diagnostics=r.coverage.filter(v=>v.status==='blocked-biaxial').map(v=>v.biaxialDiagnostic);
  assert.equal(diagnostics.length,31);assert.ok(diagnostics.every(Boolean));
  for(const d of diagnostics){
   assert.equal(d.actionCount,4);assert.equal(d.binding.sourceRevision,revision);assert.equal(d.bindingSHA256,await hashJSON(d.binding));
   assert.equal(d.binding.actionSHA256,await hashJSON(d.actions));assert.equal(d.engineeringApproved,false);
   for(const a of d.actions){
    assert.equal(a.demand.axialKN,-a.frameActionsSI.N/1000);assert.equal(a.demand.momentXKNm,-a.frameActionsSI.My/1000||0);assert.equal(a.demand.momentYKNm,a.frameActionsSI.Mz/1000||0);
    if(a.result.converged){const w=a.result.witness;for(const k of ['axialKN','momentXKNm','momentYKNm'])assert.ok(Math.abs(w[k]-a.demand[k])<=1.01e-8*Math.max(1,Math.abs(a.demand[k])));}
   }
  }
  console.log('Biaxial diagnostic',JSON.stringify({revision,members:diagnostics.length,actions:diagnostics.reduce((n,v)=>n+v.actionCount,0),witnesses:diagnostics.reduce((n,v)=>n+v.witnessCount,0),complete:diagnostics.filter(v=>v.witnessCount===v.actionCount).length,maxResidual:Math.max(...diagnostics.flatMap(v=>v.actions.map(a=>a.result.maxScaledResidual)))}));
  const successes=r.coverage.filter(v=>v.status==='editable-screened-cage-reference'),cant=successes.find(v=>v.memberId==='CANT');
  assert.ok(cant);assert.equal(cant.barCount,4);assert.equal(r.referenceMemberCount,successes.length);assert.equal(r.coverage.reduce((n,v)=>n+v.actionCount,0),132);
  assert.equal(q.files.length,5*successes.length+2);assert.equal(q.manifestSHA256,await hashJSON(q.manifest));
  for(const f of q.files){assert.equal(f.sha256,await sha256(f.content));assert.equal(f.bytes,new TextEncoder().encode(f.content).length);}
  for(const v of r.coverage){if(v.status!=='editable-screened-cage-reference'){assert.equal(v.nominalMassKg,null);assert.deepEqual(v.fileNames,[]);}}
  const mass=successes.reduce((n,v)=>n+v.nominalMassKg,0);assert.ok(Math.abs(r.nominalMassKg-mass)<1e-9);
  const expected=4*Math.PI*diameter**2/4*1900/1e9*7850+6*Math.PI*25*(2*(350+350-4*25)+2*Math.PI*25)/1e9*7850;assert.ok(Math.abs(cant.nominalMassKg-expected)<1e-9);
  const dx=q.files.find(f=>f.name===cant.fileNames.find(n=>n.endsWith('section.dxf')));assert.equal(readCandidateEntities(dx.content).filter(e=>e.type==='CIRCLE').length,4);
  const invalid=structuredClone(assignments.find(a=>a.longitudinal.memberId==='CANT'));invalid.longitudinal.section.widthMm=401;const isolated=await buildReviewedCageBatch(reviewed,current,[invalid]);assert.equal(isolated.report.coverage.find(v=>v.memberId==='CANT').status,'execution-error');assert.equal(isolated.files.length,2);
  const cf=q.files.find(f=>f.name===cant.fileNames.find(n=>n.endsWith('calculation.json'))),calc=JSON.parse(cf.content);assert.equal(calc.bindingSHA256,cant.bindingSHA256);assert.equal(calc.sectionCheck.actions.length,4);
  await assert.rejects(()=>buildReviewedCageBatch(reviewed,current,[assignments[0],assignments[0]]),/Duplicate/);
  const wrong=structuredClone(assignments[0]);wrong.longitudinal.objectId='wrong';await assert.rejects(()=>buildReviewedCageBatch(reviewed,current,[wrong]),/Unknown/);
  if(prior){assert.notEqual(q.manifestSHA256,prior.manifest);await assert.rejects(()=>buildReviewedCageBatch(prior.reviewed,current,assignments),/Stale/);}
  console.log('Four-storey cage batch',JSON.stringify({revision,height,diameter,memberCount:r.frameMemberCount,assigned:r.assignedMemberCount,counts:Object.fromEntries([...new Set(r.coverage.map(v=>v.status))].map(s=>[s,r.coverage.filter(v=>v.status===s).length])),massKg:r.nominalMassKg,files:q.files.length,manifestSHA256:q.manifestSHA256,cant:{massKg:cant.nominalMassKg,barCount:cant.barCount,hoopCount:cant.hoopCount}}));
  prior={reviewed,manifest:q.manifestSHA256};
 }
});

import {boundProportionalBiaxialDemand} from '../../dist/core/structural-detailing/rc-reviewed-coupled-biaxial.js';
import {evaluateRcBiaxialStrain as boundForward} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
test('biaxial stress caps bound independent forward fields and reject impossible axial demand',()=>{
 const section={widthMm:400,depthMm:500,source:'synthetic',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:'synthetic'},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'synthetic'},patches:[{id:'a',xMm:-100,yMm:-170,widthMm:20,depthMm:20,source:'synthetic'},{id:'b',xMm:110,yMm:160,widthMm:20,depthMm:20,source:'synthetic'}]};
 const run=(axialKN,momentXKNm=0,momentYKNm=0)=>boundProportionalBiaxialDemand(section,{axialKN,momentXKNm,momentYKNm});
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b)));
 const caps=run(0).caps;
 near(caps.compressionKN,6296);near(caps.tensionKN,320);
 near(caps.momentXKNm,427.8);near(caps.momentYKNm,333.6);
 assert.equal(run(0).upperFactor,null);assert.equal(run(Number.MIN_VALUE).upperFactor,null);assert.equal(run(-400).necessaryBoundExceeded,true);near(run(-400).upperFactor,.8);
 assert.equal(run(7000).necessaryBoundExceeded,true);assert.equal(run(300).necessaryBoundExceeded,false);
 assert.equal(run(0,1000).necessaryBoundExceeded,true);assert.equal(run(0,-1000).necessaryBoundExceeded,true);
 assert.throws(()=>run(NaN));assert.throws(()=>run('2'));
 let n=0;
 for(const center of [-.003,-.001,0,.001,.0025])for(const gx of [-.000001,0,.000001])for(const gy of [-.000001,0,.000001]){
  const w=boundForward({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain:{center,gradientXPerMm:gx,gradientYPerMm:gy,source:'independent prescribed strain'}});
  const b=run(w.axialKN,w.momentXKNm,w.momentYKNm);assert.equal(b.necessaryBoundExceeded,false);assert.ok(b.upperFactor===null||b.upperFactor>=1-1e-10);n++;
 }
 assert.equal(n,45);
 const changed=structuredClone(section);changed.patches[0].widthMm=10;
 near(boundProportionalBiaxialDemand(changed,{axialKN:-400,momentXKNm:0,momentYKNm:0}).upperFactor,.6);
});


import {probeProportionalBiaxialDemand} from '../../dist/core/structural-detailing/rc-reviewed-coupled-biaxial.js';
test('proportional biaxial probes demonstrate discrete witnesses without releasing blocked designs',async()=>{
 const section={widthMm:400,depthMm:500,source:'synthetic',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:'synthetic'},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'synthetic'},patches:[{id:'a',xMm:-100,yMm:-170,widthMm:20,depthMm:20,source:'synthetic'},{id:'b',xMm:100,yMm:170,widthMm:20,depthMm:20,source:'synthetic'}]};
 const input={format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'synthetic',objectId:'synthetic',sourceResultSHA256:'a'.repeat(64),section,demand:{axialKN:-200,momentXKNm:0,momentYKNm:0,source:'synthetic analytical tension'}};
 const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(b)));
 const r=await probeProportionalBiaxialDemand(input,[1,1.25,1.5,2]);
 assert.equal(r.baseResult.converged,true);near(r.baseResult.witness.strain.center,-.00125);
 assert.equal(r.largestDemonstratedFactor,1.5);near(r.stressBound.upperFactor,1.6);
 assert.equal(r.trials[2].status,'excluded-by-necessary-bound');assert.equal(r.trials[2].result,null);
 for(const t of r.trials.slice(0,2)){assert.equal(t.result.converged,true);near(t.result.witness.strain.center,-.00125*t.factor);assert.equal(t.result.engineeringApproved,false);}
 const changed=structuredClone(input);changed.section.patches.forEach(p=>p.widthMm=15);
 const c=await probeProportionalBiaxialDemand(changed,[1,1.25,1.5,2]);near(c.stressBound.upperFactor,1.2);assert.equal(c.largestDemonstratedFactor,1);assert.equal(c.trials[0].status,'excluded-by-necessary-bound');
 assert.notEqual(c.baseResult.inputSHA256,r.baseResult.inputSHA256);
 const zero=structuredClone(input);zero.demand.axialKN=0;
 const z=await probeProportionalBiaxialDemand(zero);assert.equal(z.zeroDemand,true);assert.equal(z.largestDemonstratedFactor,null);assert.equal(z.trials.length,0);
 const w=boundForward({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain:{center:.0004,gradientXPerMm:.000001,gradientYPerMm:-.000001,source:'synthetic prescribed field'}});
 const biax=structuredClone(input);Object.assign(biax.demand,{axialKN:w.axialKN/1.25,momentXKNm:w.momentXKNm/1.25,momentYKNm:w.momentYKNm/1.25});
 const b=await probeProportionalBiaxialDemand(biax);assert.equal(b.largestDemonstratedFactor,1.25);
 const trial=b.trials[0];assert.equal(trial.result.converged,true);
 for(const k of ['axialKN','momentXKNm','momentYKNm'])near(trial.result.witness[k],w[k]);
 assert.equal(b.engineeringApproved,false);assert.equal(b.readyForConstruction,false);
 for(const factors of [[],[1,1],[1,0.5],[1,5],[1,NaN],[1,'2'],[2]])await assert.rejects(()=>probeProportionalBiaxialDemand(input,factors));
 console.log('Discrete ray witnesses',JSON.stringify({original:{max:r.largestDemonstratedFactor,upper:r.stressBound.upperFactor,trialStatuses:r.trials.map(t=>t.status)},modified:{max:c.largestDemonstratedFactor,upper:c.stressBound.upperFactor},biaxial:{factor:b.largestDemonstratedFactor,residual:trial.result.maxScaledResidual,demand:trial.demand},zero:z.zeroDemand}));
});
