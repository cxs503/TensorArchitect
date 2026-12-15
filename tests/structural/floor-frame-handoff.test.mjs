import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction} from '../../dist/core/design-production.js';
import {previewStructuralWorkflow} from '../../dist/core/project-structural-workflow.js';
import {verifyAndAuditFloorConnectivity} from '../../dist/core/structural/floor-connectivity-audit.js';
import {runReviewedFloorFrame} from '../../dist/core/structural/floor-frame-handoff.js';
import {hashJSON} from '../../dist/core/production-data.js';

const E=200e9,A=.15, fixed=Array(6).fill(true),free=Array(6).fill(false);
const close=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),a+' vs '+b);
async function fixture(height=3,revision=1,{missingBeam=false,missingFree=false}={}){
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
 const workspace=createDesignProduction({project:normalizeBuildingProject(p)});
 const preview=await previewStructuralWorkflow(workspace,{objectIds}),groups=[];
 const building=workspace.project.buildings[0];
 for(let i=0;i<=4;i++)for(let j=0;j<2;j++)groups.push({nodeId:'N'+i+j,position:[building.x+2+j*4,building.y+3,i*height],endpointIds:[],source:'Explicit synthetic rigid joint'});
 for(const m of preview.geometryDraft.memberAssignments){const [a,b]=specs.get(m.objectId);groups.find(g=>g.nodeId===a).endpointIds.push(m.from);groups.find(g=>g.nodeId===b).endpointIds.push(m.to);}
 const supports=groups.filter(g=>!missingFree||g.nodeId!=='N40').map(g=>({nodeId:g.nodeId,restraints:g.nodeId.startsWith('N0')?fixed:free,source:'Explicit synthetic fixed base / free upper joint DOFs'}));
 const auditInput={expectedPreviewSHA256:preview.previewSHA256,expectedProjectSHA256:preview.project.sha256,toleranceM:1e-8,groups,supports,expectedBeams:p.levels.map((l,i)=>({levelId:l.id,from:'N'+(i+1)+'0',to:'N'+(i+1)+'1',source:'Explicit four-storey framing schedule'}))};
 const audit=await verifyAndAuditFloorConnectivity(preview,auditInput,preview.project.sha256);
 const load=(id,P)=>({id,name:id,source:'Public symmetric analytical nodal load',nodalLoads:['N40','N41'].map(nodeId=>({nodeId,forces:[0,0,-P],moments:[0,0,0]})),memberLoads:[]});
 const engineering={expectedAuditSHA256:await hashJSON(audit),modelId:'PUBLIC-FRAME',basis:{source:'Synthetic linear frame only'},memberProperties:objectIds.map(objectId=>({objectId,materialId:'MAT',sectionId:'SEC',source:'Explicit synthetic effective section and preview principal axes'})),materials:[{id:'MAT',E,G:80e9,density:7850,source:'Synthetic steel elastic constants'}],sections:[{id:'SEC',A,Iy:.003125,Iz:.001125,J:.001,source:'Synthetic effective section'}],loadCases:[load('G',10000),load('Q',4000)],combinations:[{id:'GQ',name:'Explicit synthetic combination',source:'Test factors, not a code combination',limitState:'other',factors:[{caseId:'G',factor:1.25},{caseId:'Q',factor:1.5}]}],zeroPrescribedSource:'All restrained DOFs explicitly zero in synthetic model'};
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
