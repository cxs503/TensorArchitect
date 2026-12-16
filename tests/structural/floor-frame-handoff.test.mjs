import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction} from '../../dist/core/design-production.js';
import {previewStructuralWorkflow} from '../../dist/core/project-structural-workflow.js';
import {verifyAndAuditFloorConnectivity,buildFloorConnectionReceiving} from '../../dist/core/structural/floor-connectivity-audit.js';
import {runReviewedFloorFrame,collectFloorSourceStationDemands} from '../../dist/core/structural/floor-frame-handoff.js';
import {normalizeFrame3D,runFrame3DLoadCombinations} from '../../dist/core/structural-frame3d.js';
import {hashJSON} from '../../dist/core/production-data.js';

const E=200e9,A=.15, fixed=Array(6).fill(true),free=Array(6).fill(false);
const close=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),a+' vs '+b);
async function fixture(height=3,revision=1,{missingBeam=false,missingFree=false,interior=false,offset=0}={}){
 const p=createBimProject({id:'PUBLIC-FLOOR-HANDOFF',name:'Public four-storey frame',floorCount:4,width:24,depth:20});
 p.revision=revision;
 p.levels.forEach((l,i)=>{l.elevation=i*height;l.height=height;});
 // Clear unrelated layout geometry: this fixture tests only an explicit frame stage.
 p.spaces=[];p.walls=[];p.openings=[];
 const objectIds=[],specs=new Map();
 const add=(id,category,i,j0,j1)=>{
   const a=category==='column'?[j0*4+2,3,0]:[2,3,height],b=category==='column'?[j0*4+2,3,height]:[6,3,height];
   p.bim.elements.push({id,name:id,category,levelId:p.levels[i-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'Public synthetic frame',classification:null,properties:[],geometry:{kind:'segment',start:a,end:b,section:'rectangle',width:.3,height:.5,wallThickness:0}});
   objectIds.push(id);specs.set(id,category==='column'?['N'+(i-1)+j0,'N'+i+j0]:['N'+i+j0,'N'+i+j1]);
 };
 for(let i=1;i<=4;i++){add('C'+i+'0','column',i,0,0);add('C'+i+'1','column',i,1,1);if(!(missingBeam&&i===2))add('B'+i,'beam',i,0,1);}
 if(interior){
   p.bim.elements.push({id:'BRANCH',name:'BRANCH',category:'beam',levelId:p.levels[1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'Public synthetic sloping branch',classification:null,properties:[],geometry:{kind:'segment',start:[4,3+offset,height],end:[2,3,2*height],section:'rectangle',width:.3,height:.5,wallThickness:0}});
   objectIds.push('BRANCH');specs.set('BRANCH',['MID','N30']);
 }
 const workspace=createDesignProduction({project:normalizeBuildingProject(p)});
 const preview=await previewStructuralWorkflow(workspace,{objectIds}),groups=[];
 const building=workspace.project.buildings[0];
 for(let i=0;i<=4;i++)for(let j=0;j<2;j++)groups.push({nodeId:'N'+i+j,position:[building.x+2+j*4,building.y+3,i*height],endpointIds:[],source:'Explicit synthetic rigid joint'});
 if(interior)groups.push({nodeId:'MID',position:[building.x+4,building.y+3+offset,2*height],endpointIds:[],source:'Explicit synthetic branch endpoint'});
 for(const m of preview.geometryDraft.memberAssignments){const [a,b]=specs.get(m.objectId);groups.find(g=>g.nodeId===a).endpointIds.push(m.from);groups.find(g=>g.nodeId===b).endpointIds.push(m.to);}
 const supports=groups.filter(g=>!missingFree||g.nodeId!=='N40').map(g=>({nodeId:g.nodeId,restraints:g.nodeId.startsWith('N0')?fixed:free,source:'Explicit synthetic fixed base / free upper joint DOFs'}));
 const auditInput={expectedPreviewSHA256:preview.previewSHA256,expectedProjectSHA256:preview.project.sha256,toleranceM:1e-8,groups,supports,expectedBeams:p.levels.map((l,i)=>({levelId:l.id,from:'N'+(i+1)+'0',to:'N'+(i+1)+'1',source:'Explicit four-storey framing schedule'}))};
 const audit=await verifyAndAuditFloorConnectivity(preview,auditInput,preview.project.sha256);
 const load=(id,P)=>({id,name:id,source:'Public symmetric analytical nodal load',nodalLoads:['N40','N41'].map(nodeId=>({nodeId,forces:[0,0,-P],moments:[0,0,0]})),memberLoads:[]});
 const engineering={expectedAuditSHA256:await hashJSON(audit),modelId:'PUBLIC-FRAME',basis:{source:'Synthetic linear frame only'},memberProperties:objectIds.map(objectId=>({objectId,materialId:'MAT',sectionId:'SEC',source:'Explicit synthetic effective section and preview principal axes'})),materials:[{id:'MAT',E,G:80e9,density:7850,source:'Synthetic steel elastic constants'}],sections:[{id:'SEC',A,Iy:.003125,Iz:.001125,J:.001,source:'Synthetic effective section'}],loadCases:[load('G',10000),load('Q',4000)],combinations:[{id:'GQ',name:'Explicit synthetic combination',source:'Test factors, not a code combination',limitState:'other',factors:[{caseId:'G',factor:1.25},{caseId:'Q',factor:1.5}]}],zeroPrescribedSource:'All restrained DOFs explicitly zero in synthetic model'};
 if(interior){
   const receiving=await buildFloorConnectionReceiving(preview,auditInput,preview.project.sha256);
   const target=preview.geometryDraft.memberAssignments.find(m=>m.objectId==='B2');
   engineering.loadCases[0].memberLoads.push({memberId:target.id,forcePerLength:[0,0,-1000],torsionPerLength:0});
   return {workspace,review:{objectIds,auditInput},engineering,receiving,target};
 }
 return {workspace,review:{objectIds,auditInput},engineering};
}
test('current four-storey BIM to reviewed frame, actual cases, combined reactions, analytic displacement, report and revised calculation',async()=>{
 const f=await fixture(),before=structuredClone(f),r=await runReviewedFloorFrame(f.workspace,f.review,f.engineering);
 assert.deepEqual(f,before);assert.equal(r.stageCalculated,true);assert.equal(r.wholeBuildingVerified,false);assert.equal(r.readyForConstruction,false);
 assert.equal(r.model.nodes.length,10);assert.equal(r.model.members.length,12);
 assert.equal(r.calculation.loadCases.length,2);assert.equal(r.calculation.combinations.length,1);
 const c=r.calculation.combinations[0],P=18500;
 close(c.nodes.reduce((s,n)=>s+n.reactionForces[2],0),2*P);
 close(c.nodes.find(n=>n.id==='N40').displacement[2],-P*12/(E*A),1e-12);
 for(const k of ['relativeForce','relativeMoment','relativeGlobalForce','relativeGlobalMoment'])assert.ok(c.residuals[k]<=1e-8);
 assert.equal(c.members.length,12);assert.ok(r.calculationHTML.includes('PUBLIC-FRAME')&&r.calculationHTML.includes('GQ'));
 const revised=await fixture(3.2,2),next=await runReviewedFloorFrame(revised.workspace,revised.review,revised.engineering);
 assert.notEqual(next.analysisSHA256,r.analysisSHA256);close(next.calculation.combinations[0].nodes.find(n=>n.id==='N40').displacement[2],-P*12.8/(E*A),1e-12);
 await assert.rejects(()=>runReviewedFloorFrame(revised.workspace,f.review,f.engineering),/Stale/);
});
test('missing beam, implicit free DOF, tampered review and missing properties fail before stage solve',async()=>{
 for(const [opts,rx] of [[{missingBeam:true},/Unresolved floor topology/],[{missingFree:true},/Explicit free or restrained DOFs/]]){
  const f=await fixture(3,1,opts);await assert.rejects(()=>runReviewedFloorFrame(f.workspace,f.review,f.engineering),rx);
 }
 const f=await fixture();f.review.auditInput.groups[0].source='Changed connection evidence';
 await assert.rejects(()=>runReviewedFloorFrame(f.workspace,f.review,f.engineering),/audit digest mismatch/);
 const g=await fixture();g.engineering.memberProperties.pop();
 await assert.rejects(()=>runReviewedFloorFrame(g.workspace,g.review,g.engineering),/Exact member properties/);
});


test('explicit reviewed interior joint subdivides actual BIM member and preserves uniform loads in both revisions',async()=>{
 const results=[];
 for(const [height,revision] of [[3,1],[3.2,2]]){
  const f=await fixture(height,revision,{interior:true});
  assert.equal(f.receiving.interiorContacts.length,1);
  await assert.rejects(()=>runReviewedFloorFrame(f.workspace,f.review,f.engineering),/Unresolved interior contact/);
  f.review.interiorReview={expectedReceivingSHA256:f.receiving.receivingSHA256,joints:[{targetMemberId:f.target.id,nodeId:'MID',source:'Explicit public rigid subdivision review'}]};
  const before=structuredClone(f),r=await runReviewedFloorFrame(f.workspace,f.review,f.engineering);
  assert.deepEqual(f,before);assert.equal(r.stageCalculated,true);assert.equal(r.wholeBuildingVerified,false);assert.equal(r.readyForConstruction,false);
  assert.equal(r.model.nodes.length,11);assert.equal(r.model.members.length,14);assert.equal(r.segmentMap.length,1);assert.equal(r.sourceStationDemands.objects.length,13);assert.equal(r.sourceStationDemands.cases.length,3);
  const map=r.segmentMap[0];assert.equal(map.objectId,'B2');assert.equal(map.sourceLengthM,4);assert.equal(map.segments.length,2);
  assert.deepEqual(map.segments.map(s=>[s.startStationM,s.endStationM]),[[0,2],[2,4]]);
  assert.equal(map.segments[0].to,'MID');assert.equal(map.segments[1].from,'MID');
  assert.equal(r.model.loadCases[0].memberLoads.length,2);assert.ok(r.model.loadCases[0].memberLoads.every(l=>l.forcePerLength[2]===-1000));
  assert.notEqual(r.analysisSHA256,r.sourceAnalysisSHA256);assert.equal(r.analysisSHA256,await hashJSON(r.model));
  const c=r.calculation.combinations[0];
  // Local z of horizontal B2 is vertical: 4 m * 1000 N/m * 1.25 plus 2 * 18500 N.
  close(c.nodes.reduce((s,n)=>s+n.reactionForces[2],0),42000,1e-9);
  for(const k of ['relativeForce','relativeMoment','relativeGlobalForce','relativeGlobalMoment'])assert.ok(c.residuals[k]<=1e-8);
  assert.ok(r.calculationHTML.includes(map.segments[0].memberId));
  results.push({height,revision,analysisSHA256:r.analysisSHA256,sourceAnalysisSHA256:r.sourceAnalysisSHA256,receivingSHA256:r.receivingSHA256,members:r.model.members.length,nodes:r.model.nodes.length,segments:map.segments,verticalReactionN:c.nodes.reduce((s,n)=>s+n.reactionForces[2],0),residuals:c.residuals});
  const stale=structuredClone(f.review);stale.interiorReview.expectedReceivingSHA256='0'.repeat(64);await assert.rejects(()=>runReviewedFloorFrame(f.workspace,stale,f.engineering),/Stale interior/);
  const empty=structuredClone(f.review);empty.interiorReview.joints=[];await assert.rejects(()=>runReviewedFloorFrame(f.workspace,empty,f.engineering),/Every interior/);
 }
 assert.notEqual(results[0].analysisSHA256,results[1].analysisSHA256);
 const off=await fixture(3,1,{interior:true,offset:5e-9});off.review.interiorReview={expectedReceivingSHA256:off.receiving.receivingSHA256,joints:[{targetMemberId:off.target.id,nodeId:'MID',source:'Explicit but off-axis'}]};
 await assert.rejects(()=>runReviewedFloorFrame(off.workspace,off.review,off.engineering),/off-axis/);
 console.log('Reviewed interior subdivision',JSON.stringify(results));
});

test('source station receiving preserves simultaneous resultants and both joint sides in actual frame solve',()=>{
 const fixed=Array(6).fill(true),free=Array(6).fill(false),results=[];
 for(const [L,P,Q,revision] of [[2,1000,2000,1],[3,1500,2500,2]]){
  const model=normalizeFrame3D({id:'PUBLIC-STATION',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:'Public analytic cantilever'},sourceRevision:revision,nodes:[{id:'A',position:[0,0,0],restraints:fixed},{id:'B',position:[L,0,0],restraints:free},{id:'C',position:[2*L,0,0],restraints:free}],materials:[{id:'M',E:200e9,G:80e9,source:'Synthetic'}],sections:[{id:'S',A:.15,Iy:.003,Iz:.002,J:.001,source:'Synthetic'}],members:[{id:'S1',objectId:'BEAM',from:'A',to:'B',materialId:'M',sectionId:'S',localY:[0,1,0]},{id:'S2',objectId:'BEAM',from:'B',to:'C',materialId:'M',sectionId:'S',localY:[0,1,0]}],loadCases:[{id:'G',source:'Synthetic midpoint load',nodalLoads:[{nodeId:'B',forces:[0,0,-P],moments:[0,0,0]}]},{id:'Q',source:'Synthetic tip load',nodalLoads:[{nodeId:'C',forces:[0,0,-Q],moments:[0,0,0]}]}],combinations:[{id:'GQ',source:'Synthetic factors',limitState:'other',factors:[{caseId:'G',factor:1.25},{caseId:'Q',factor:1.5}]}]});
  const audit={members:[{id:'SOURCE',objectId:'BEAM',from:'A',to:'C',levelId:'L1',category:'beam'}]};
  const map=[{sourceMemberId:'SOURCE',objectId:'BEAM',sourceLengthM:2*L,segments:[{memberId:'S1',from:'A',to:'B',startStationM:0,endStationM:L},{memberId:'S2',from:'B',to:'C',startStationM:L,endStationM:2*L}]}];
  const calc=runFrame3DLoadCombinations(model),report=collectFloorSourceStationDemands(model,audit,map,calc);
  assert.equal(report.cases.length,3);assert.equal(report.sourceRevision,revision);assert.equal(report.engineeringApproved,false);
  const c=report.cases.find(c=>c.id==='GQ'),[a,b]=c.objects[0].segments,left=a.samples.at(-1),right=b.samples[0],root=a.samples[0];
  assert.equal(left.stationM,L);assert.equal(right.stationM,L);assert.equal(left.side,'child-end');assert.equal(right.side,'child-start');
  close(Math.abs(left.resultants.Vz-right.resultants.Vz),1.25*P);close(Math.abs(right.resultants.Vz),1.5*Q);close(Math.abs(root.resultants.My),1.25*P*L+1.5*Q*2*L);close(left.resultants.My,right.resultants.My);
  for(const [i,segment] of [a,b].entries())for(const [j,row] of segment.samples.entries())for(const k of ['N','Vy','Vz','T','My','Mz'])assert.equal(row.resultants[k],calc.combinations[0].members[i].samples[j][k]);
  const bad=structuredClone(map);bad[0].segments[1].startStationM+=.1;assert.throws(()=>collectFloorSourceStationDemands(model,audit,bad,calc),/partition/);
  const missing=structuredClone(calc);missing.combinations[0].members.pop();assert.throws(()=>collectFloorSourceStationDemands(model,audit,map,missing),/coverage/);
  const stale=structuredClone(calc);stale.input.sourceRevision++;assert.throws(()=>collectFloorSourceStationDemands(model,audit,map,stale),/mismatched/);
  const noEnd=structuredClone(calc);noEnd.combinations[0].members[0].samples.pop();assert.throws(()=>collectFloorSourceStationDemands(model,audit,map,noEnd),/end station/);
  results.push({revision,sourceLengthM:2*L,jointShearJumpN:Math.abs(left.resultants.Vz-right.resultants.Vz),rootMomentNm:Math.abs(root.resultants.My),samples:a.samples.length+b.samples.length,referenceJumpN:1.25*P,referenceMomentNm:1.25*P*L+1.5*Q*2*L});
 }
 console.log('Source station receiving',JSON.stringify(results));
});

test('source station receiving includes exact off-grid biaxial bending extrema and full vectors for two split frame revisions',()=>{
 const results=[];
 for(const [L,P,Q,revision] of [[2,1300,600,1],[3,1700,850,2]]){
  const fixed=Array(6).fill(true),free=Array(6).fill(false),qz=1000,qy=-700;
  const model=normalizeFrame3D({id:'PUBLIC-CRITICAL',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:'Synthetic split cantilever with opposed distributed and tip loads'},sourceRevision:revision,nodes:[{id:'A',position:[0,0,0],restraints:fixed},{id:'B',position:[L,0,0],restraints:free},{id:'C',position:[2*L,0,0],restraints:free}],materials:[{id:'M',E:200e9,G:80e9,source:'Synthetic'}],sections:[{id:'S',A:.15,Iy:.003,Iz:.002,J:.001,source:'Synthetic'}],members:[{id:'S1',objectId:'BEAM',from:'A',to:'B',materialId:'M',sectionId:'S',localY:[0,1,0]},{id:'S2',objectId:'BEAM',from:'B',to:'C',materialId:'M',sectionId:'S',localY:[0,1,0]}],loadCases:[{id:'G',source:'Synthetic tip and uniform loads',nodalLoads:[{nodeId:'C',forces:[800,Q,-P],moments:[100,0,0]}],memberLoads:[{memberId:'S2',forcePerLength:[200,qy,qz],torsionPerLength:30}]}],combinations:[{id:'GQ',source:'Synthetic factor',limitState:'other',factors:[{caseId:'G',factor:1.25}]}]});
  const audit={members:[{id:'SOURCE',objectId:'BEAM',from:'A',to:'C',levelId:'L1',category:'beam'}]};
  const map=[{sourceMemberId:'SOURCE',objectId:'BEAM',sourceLengthM:2*L,segments:[{memberId:'S1',from:'A',to:'B',startStationM:0,endStationM:L},{memberId:'S2',from:'B',to:'C',startStationM:L,endStationM:2*L}]}];
  const calc=runFrame3DLoadCombinations(model),report=collectFloorSourceStationDemands(model,audit,map,calc);
  const [a,b]=report.cases.find(c=>c.id==='GQ').objects[0].segments, f=1.25;
  const yz=b.criticalStations.filter(v=>v.side==='interior');
  assert.equal(yz.length,2);
  const y=yz.find(v=>Math.abs(v.resultants.Vy)<1e-7),z=yz.find(v=>Math.abs(v.resultants.Vz)<1e-7);
  assert.ok(y&&z);
  close(z.stationM,2*L-P/qz);close(y.stationM,2*L+Q/qy);
  close(Math.abs(z.resultants.My),f*P*P/(2*qz));
  close(Math.abs(y.resultants.Mz),f*Q*Q/(2*Math.abs(qy)));
  for(const row of yz){
   const remaining=2*L-row.stationM;
   close(row.resultants.N,f*(800+200*remaining));
   close(row.resultants.T,f*(100+30*remaining));
   close(Math.abs(row.resultants.Vy),f*Math.abs(Q+qy*remaining));
   close(Math.abs(row.resultants.Vz),f*Math.abs(-P+qz*remaining));
   close(Math.abs(row.resultants.My),f*Math.abs(-P*remaining+qz*remaining**2/2));
   close(Math.abs(row.resultants.Mz),f*Math.abs(Q*remaining+qy*remaining**2/2));
   assert.ok(b.samples.every(p=>Math.abs(p.stationM-row.stationM)>1e-8));
  }
  assert.equal(a.criticalStations.at(-1).side,'child-end');assert.equal(b.criticalStations[0].side,'child-start');assert.equal(a.criticalStations.at(-1).stationM,b.criticalStations[0].stationM);
  assert.equal(report.readyForConstruction,false);
  const changed=structuredClone(calc);changed.combinations[0].members[1].sectionForceExtrema.My.min.value+=100;assert.throws(()=>collectFloorSourceStationDemands(model,audit,map,changed),/extrema contradict/);
  const corrupt=structuredClone(calc);corrupt.combinations[0].members[1].samples[4].My+=100;assert.throws(()=>collectFloorSourceStationDemands(model,audit,map,corrupt),/sample contradicts/);
  results.push({revision,sourceLengthM:2*L,MyStationM:z.stationM,MyNm:z.resultants.My,MzStationM:y.stationM,MzNm:y.resultants.Mz,offGrid:true,criticalStations:b.criticalStations.length,referenceMyNm:f*P*P/(2*qz),referenceMzNm:f*Q*Q/(2*Math.abs(qy))});
 }
 console.log('Exact source critical stations',JSON.stringify(results));
});

import './rc-floor-source-bar-reference.test.mjs';
