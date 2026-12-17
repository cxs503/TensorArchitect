import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction} from '../../dist/core/design-production.js';
import {previewStructuralWorkflow} from '../../dist/core/project-structural-workflow.js';
import {verifyAndAuditFloorConnectivity,buildFloorConnectionReceiving} from '../../dist/core/structural/floor-connectivity-audit.js';
import {runReviewedFloorFrame} from '../../dist/core/structural/floor-frame-handoff.js';
import {buildReviewedFloorSourceBarReference,buildReviewedFloorSourceBarBatch} from '../../dist/core/structural-detailing/rc-floor-source-bar-reference.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b)),a+' vs '+b);
async function fixture(height,revision,span,diameter,reviewMaterial=false){
 const p=createBimProject({id:'PUBLIC-BAR-REFERENCE',name:'Synthetic four-storey planar frame',floorCount:4,width:24,depth:20});
 p.revision=revision;p.levels.forEach((l,i)=>{l.elevation=i*height;l.height=height;});p.spaces=[];p.walls=[];p.openings=[];
 const objectIds=[],specs=new Map();
 const add=(id,category,i,a,b,from,to)=>{p.bim.elements.push({id,name:id,category,levelId:p.levels[i-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'Public synthetic frame',classification:null,properties:[],geometry:{kind:'segment',start:a,end:b,section:'rectangle',width:.3,height:.5,wallThickness:0}});objectIds.push(id);specs.set(id,[from,to]);};
 for(let i=1;i<=4;i++){for(let j=0;j<2;j++)add('C'+i+j,'column',i,[2+j*span,3,0],[2+j*span,3,height],'N'+(i-1)+j,'N'+i+j);add('B'+i,'beam',i,[2,3,height],[2+span,3,height],'N'+i+'0','N'+i+'1');}
 add('BRANCH','beam',2,[2+span/2,3,height],[2,3,2*height],'MID','N30');
 if(reviewMaterial)p.bim.materials.push({id:"STEEL-REVIEW",name:"Synthetic trial steel",color:"#777777",density:7850,unitCost:null,carbonFactor:null,description:"Public test material only"});
 const workspace=createDesignProduction({project:normalizeBuildingProject(p)}),preview=await previewStructuralWorkflow(workspace,{objectIds}),building=workspace.project.buildings[0],groups=[];
 for(let i=0;i<=4;i++)for(let j=0;j<2;j++)groups.push({nodeId:'N'+i+j,position:[building.x+2+j*span,building.y+3,i*height],endpointIds:[],source:'Explicit synthetic rigid joint'});
 groups.push({nodeId:'MID',position:[building.x+2+span/2,building.y+3,2*height],endpointIds:[],source:'Explicit synthetic branch endpoint'});
 for(const m of preview.geometryDraft.memberAssignments){const [a,b]=specs.get(m.objectId);groups.find(g=>g.nodeId===a).endpointIds.push(m.from);groups.find(g=>g.nodeId===b).endpointIds.push(m.to);}
 const auditInput={expectedPreviewSHA256:preview.previewSHA256,expectedProjectSHA256:preview.project.sha256,toleranceM:1e-8,groups,supports:groups.map(g=>({nodeId:g.nodeId,restraints:Array(6).fill(g.nodeId.startsWith('N0')),source:'Explicit synthetic restraints'})),expectedBeams:p.levels.map((l,i)=>({levelId:l.id,from:'N'+(i+1)+'0',to:'N'+(i+1)+'1',source:'Explicit synthetic beams'}))};
 const audit=await verifyAndAuditFloorConnectivity(preview,auditInput,preview.project.sha256),receiving=await buildFloorConnectionReceiving(preview,auditInput,preview.project.sha256),target=preview.geometryDraft.memberAssignments.find(m=>m.objectId==='B2');
 const review={objectIds,auditInput,interiorReview:{expectedReceivingSHA256:receiving.receivingSHA256,joints:[{targetMemberId:target.id,nodeId:'MID',source:'Explicit synthetic joint'}]}};
 const engineering={expectedAuditSHA256:await hashJSON(audit),modelId:'PUBLIC-FRAME',basis:{source:'Synthetic effective elastic stiffness'},memberProperties:objectIds.map(objectId=>({objectId,materialId:'MAT',sectionId:'SEC',source:'Explicit synthetic effective section'})),materials:[{id:'MAT',E:30e9,G:12e9,density:2500,source:'Synthetic elastic concrete'}],sections:[{id:'SEC',A:.15,Iy:.003125,Iz:.001125,J:.001,source:'Synthetic effective section'}],loadCases:[{id:'G',source:'Synthetic gravity-direction loads',nodalLoads:['N40','N41'].map(nodeId=>({nodeId,forces:[0,0,-10000],moments:[0,0,0]})),memberLoads:[{memberId:target.id,forcePerLength:[0,0,-1000],torsionPerLength:0}]}],combinations:[{id:'GQ',source:'Synthetic factor only',limitState:'other',factors:[{caseId:'G',factor:1.25}]}],zeroPrescribedSource:'Explicit zero base displacements'};
 const r=await runReviewedFloorFrame(workspace,review,engineering);
 const assignment={memberId:target.id,objectId:'B2',sectionId:'SEC',expectedProjectSHA256:r.projectSHA256,expectedCalculationSHA256:await hashJSON(r.calculation),compressionTop:'+z',basis:'Public hypothetical trial, no code approval',section:{widthMm:300,depthMm:500,source:'Synthetic dimensions',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:'Synthetic constitutive values'},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'Synthetic constitutive values'}},bars:[-90,90].flatMap((x,i)=>[60,440].map((depthMm,j)=>({id:'D'+i+j,xMm:x,depthMm,diameterMm:diameter}))),geometry:{sideCoverMm:35,startCoverMm:40,endCoverMm:40,minimumGapMm:25,densityKgM3:7850,sides:24,geometrySource:'Synthetic straight bars only',densitySource:'Synthetic steel density',clearanceSource:'Synthetic gap'}};
 return {workspace,review,engineering,assignment,r};
}
test('four-storey split source bar reference, actual RC replay, editable output and revision binding',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const f=await fixture(height,revision,span,diameter),{workspace,review,engineering,assignment,r}=f;
  const q=await buildReviewedFloorSourceBarReference(workspace,review,engineering,assignment);
  assert.equal(q.status,'editable-source-straight-bar-reference',JSON.stringify(q.children.map(c=>({status:c.status,reason:c.reason}))));
  assert.equal(q.children.length,2);assert.equal(q.schedule.length,4);assert.equal(q.files.length,4);assert.equal(q.readyForConstruction,false);
  assert.equal(q.children[0].endStationM,q.children[1].startStationM);close(q.geometry.lengthMm,span*1000);
  const expectedMass=4*Math.PI*diameter**2/4*(span*1000-80)*7850/1e9;
  close(q.geometry.totalMassKg,expectedMass);close(q.schedule.reduce((n,b)=>n+b.nominalMassKg,0),expectedMass);
  for(const child of q.children)for(const v of child.sourceActions){const segment=r.sourceStationDemands.cases.find(c=>c.id==='GQ'&&c.kind==='combination').objects.find(o=>o.objectId==='B2').segments.find(s=>s.memberId===child.memberId);const point=segment.criticalStations.find(p=>Math.abs(p.stationM-v.sourceStationM)<1e-8);assert.ok(point);for(const k of ['N','Vy','Vz','T','My','Mz'])close(v.frameActionsSI[k],point.resultants[k]);}
  assert.equal(await hashJSON(q.binding),q.bindingSHA256);for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);
  const d=q.files.find(f=>f.name==='section.dxf').content;assert.equal((d.match(/\nCIRCLE\r?\n/g)||[]).length,4);assert.ok(d.includes('NOT FOR CONSTRUCTION'));
  assert.ok(q.files.find(f=>f.name==='straight-cut-lengths.dxf').content.includes((span*1000-80).toFixed(3)));
  if(prior){assert.notEqual(q.bindingSHA256,prior.bindingSHA256);await assert.rejects(()=>buildReviewedFloorSourceBarReference(workspace,review,engineering,prior.assignment),/Stale/);}
  prior={bindingSHA256:q.bindingSHA256,assignment};
  const bad=structuredClone(assignment);bad.section.widthMm=350;await assert.rejects(()=>buildReviewedFloorSourceBarReference(workspace,review,engineering,bad),/differs from analysis/);
  const weak=structuredClone(assignment);weak.section.concrete.strengthMPa=1;weak.section.steel.yieldMPa=10;weak.bars.forEach(b=>b.diameterMm=1);
  const high=structuredClone(engineering);high.loadCases[0].memberLoads[0].forcePerLength[2]=-1e6;const highR=await runReviewedFloorFrame(workspace,review,high);weak.expectedCalculationSHA256=await hashJSON(highR.calculation);const blocked=await buildReviewedFloorSourceBarReference(workspace,review,high,weak);assert.equal(blocked.status,'blocked-source-candidate');assert.equal(blocked.files.length,0);assert.equal(blocked.schedule.length,0);
  const axial=structuredClone(engineering);axial.loadCases[0].memberLoads[0].forcePerLength[0]=100;const axialR=await runReviewedFloorFrame(workspace,review,axial);const axialA={...assignment,expectedCalculationSHA256:await hashJSON(axialR.calculation)};const axialBlocked=await buildReviewedFloorSourceBarReference(workspace,review,axial,axialA);assert.equal(axialBlocked.status,'blocked-source-candidate');assert.ok(axialBlocked.children.every(c=>c.reason?.startsWith('Variable axial force requires')));assert.equal(axialBlocked.files.length,0);
  const biaxial=structuredClone(engineering);biaxial.loadCases[0].memberLoads[0].forcePerLength[1]=100;const biaxialR=await runReviewedFloorFrame(workspace,review,biaxial);const biaxialA={...assignment,expectedCalculationSHA256:await hashJSON(biaxialR.calculation)};const biaxialBlocked=await buildReviewedFloorSourceBarReference(workspace,review,biaxial,biaxialA);assert.equal(biaxialBlocked.status,'blocked-source-candidate');assert.ok(biaxialBlocked.children.some(c=>c.reason?.startsWith('Biaxial bending outside')));assert.equal(biaxialBlocked.files.length,0);
  if(process.env.TA_SOURCE_BAR_OUTPUT_DIR){const dir=join(process.env.TA_SOURCE_BAR_OUTPUT_DIR,String(revision));await mkdir(dir,{recursive:true});for(const f of q.files)await writeFile(join(dir,f.name),f.content);}
  evidence.push({revision,sourceMembers:r.audit.members.length,analysisMembers:r.model.members.length,childChecks:q.children.length,actions:q.children.reduce((n,c)=>n+c.sourceActions.length,0),spanM:span,diameterMm:diameter,bars:q.schedule.length,actualMassKg:q.geometry.totalMassKg,referenceMassKg:expectedMass,files:q.files.map(f=>({name:f.name,sha256:f.sha256})),blocked:blocked.children.map(c=>c.status),variableAxialBlocked:axialBlocked.children.map(c=>c.status),biaxialBlocked:biaxialBlocked.children.map(c=>c.status)});
 }
 console.log('Source bar reference evidence',JSON.stringify(evidence));
});

test('source bar batch: two four-storey revisions, all identities, partial quantities and failure isolation',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment,r}=await fixture(height,revision,span,diameter);
  const make=objectId=>({...structuredClone(assignment),objectId,memberId:r.audit.members.find(m=>m.objectId===objectId).id});
  const b1=make('B1'),b2=make('B2'),b3=make('B3');
  // Deliberately inadequate B2 trial; independent B1/B3 keep their output.
  b2.section.concrete.strengthMPa=1;b2.section.steel.yieldMPa=10;b2.bars.forEach(b=>b.diameterMm=1);
  const input=[b3,b2,b1];
  const q=await buildReviewedFloorSourceBarBatch(workspace,review,engineering,input);
  assert.deepEqual(q.counts,{sourceMembers:13,assigned:3,editable:2,blocked:1,missing:10});
  assert.equal(q.status,'partial-source-straight-bar-references');assert.equal(q.readyForConstruction,false);
  assert.equal(q.members.flatMap(v=>v.childIds).length,14);assert.equal(q.schedule.length,8);assert.equal(q.files.length,10);
  const blocked=q.members.find(v=>v.objectId==='B2');assert.equal(blocked.status,'blocked-source-candidate');assert.equal(blocked.fileRefs.length,0);assert.equal(blocked.candidate.geometry,null);
  assert.ok(q.members.filter(v=>v.status==='missing-source-assignment').every(v=>v.candidate===null&&v.fileRefs.length===0));
  const expectedMass=8*Math.PI*diameter**2/4*(span*1000-80)*7850/1e9;close(q.totalNominalMassKg,expectedMass);
  for(const a of [b1,b3]){const single=await buildReviewedFloorSourceBarReference(workspace,review,engineering,a);const row=q.members.find(v=>v.objectId===a.objectId);assert.equal(row.candidate.bindingSHA256,single.bindingSHA256);assert.deepEqual(row.candidate.schedule,single.schedule);}
  assert.equal(new Set(q.files.map(v=>v.name.toLowerCase())).size,q.files.length);
  for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);
  const c=JSON.parse(q.files.find(v=>v.name==='coverage.json').content);assert.equal(await hashJSON(c.coverage),q.binding.coverageSHA256);assert.equal(await hashJSON(q.schedule),q.binding.scheduleSHA256);assert.equal(await hashJSON(q.binding),q.bindingSHA256);
  const reversed=await buildReviewedFloorSourceBarBatch(workspace,review,engineering,[...input].reverse());assert.equal(reversed.bindingSHA256,q.bindingSHA256);
  await assert.rejects(()=>buildReviewedFloorSourceBarBatch(workspace,review,engineering,[b1,b1]),/Duplicate/);
  await assert.rejects(()=>buildReviewedFloorSourceBarBatch(workspace,review,engineering,[{...b1,objectId:'UNKNOWN'}]),/Unknown or mismatched/);
  if(prior){assert.notEqual(q.bindingSHA256,prior.bindingSHA256);await assert.rejects(()=>buildReviewedFloorSourceBarBatch(workspace,review,engineering,prior.input),/Stale/);}
  prior={bindingSHA256:q.bindingSHA256,input};
  if(process.env.TA_SOURCE_BAR_BATCH_OUTPUT_DIR){const dir=join(process.env.TA_SOURCE_BAR_BATCH_OUTPUT_DIR,String(revision));for(const f of q.files){const path=join(dir,f.name);await mkdir(path.slice(0,path.lastIndexOf('/')),{recursive:true});await writeFile(path,f.content);}}
  evidence.push({revision,spanM:span,diameterMm:diameter,counts:q.counts,actualMassKg:q.totalNominalMassKg,referenceMassKg:expectedMass,files:q.files.length,bindingSHA256:q.bindingSHA256});
 }
 console.log('Source bar batch evidence',JSON.stringify(evidence));
});

import {buildReviewedFloorSourceCageBatch} from '../../dist/core/structural-detailing/rc-floor-source-bar-reference.js';
test('source ideal-ring batch: split member once, explicit hoops, revision and isolated clearance failure',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment,r}=await fixture(height,revision,span,diameter);
  const make=objectId=>({...structuredClone(assignment),objectId,memberId:r.audit.members.find(m=>m.objectId===objectId).id});
  const b1=make('B1'),b2=make('B2'),b3=make('B3'),b4=make('B4');
  const first=60000,last=span*1000000-first,maxPitch=200000;
  const makeHoop=a=>({memberId:a.memberId,objectId:a.objectId,expectedProjectSHA256:a.expectedProjectSHA256,expectedCalculationSHA256:a.expectedCalculationSHA256,hoops:{diameterMm:8,coverMm:30,innerRadiusMm:8,densityKgM3:7850,surfaceChordToleranceMm:.2,radialSides:12,geometrySource:'Synthetic ideal ring only',densitySource:'Synthetic density',minimumBarGapMm:2,clearanceSource:'Synthetic clearance',stations:{endCoverUm:40000,minimumClearGapUm:20000,firstCenterUm:first,lastCenterUm:last,zones:[{id:'uniform',startUm:first,endUm:last,maxPitchUm:maxPitch,source:'Explicit synthetic spacing'}],spacingSource:'Synthetic spacing, no normative claim'}}});
  const h1=makeHoop(b1),h2=makeHoop(b2),h3=makeHoop(b3);h3.hoops.coverMm=48;
  const input=[b1,b2,b3,b4],hoops=[h3,h2,h1],q=await buildReviewedFloorSourceCageBatch(workspace,review,engineering,input,hoops);
  assert.deepEqual(q.counts,{sourceMembers:13,editable:2,missingHoops:1,blockedHoops:1,blockedOrMissingStraight:9});
  assert.equal(q.status,'partial-source-ideal-ring-references');assert.equal(q.readyForConstruction,false);assert.equal(q.engineeringApproved,false);
  const n=Math.ceil((last-first)/maxPitch)+1,ringLength=2*(232+432-4*12)+2*Math.PI*12,ringMass=Math.PI*4**2*ringLength*7850/1e9;
  const straightMass=4*Math.PI*diameter**2/4*(span*1000-80)*7850/1e9;
  close(q.totalNominalMassKg,2*(straightMass+n*ringMass));assert.equal(q.schedule.length,2*(4+n));assert.equal(q.files.length,8);
  for(const objectId of ['B1','B2']){const row=q.members.find(m=>m.objectId===objectId);assert.equal(row.status,'editable-source-ideal-ring-reference');assert.equal(row.longitudinalGeometry.solids.length,4);close(row.longitudinalGeometry.totalMassKg,straightMass);assert.equal(row.cage.rings.length,n);assert.equal(row.cage.layout.stationsUm[0],first);assert.equal(row.cage.layout.stationsUm.at(-1),last);assert.ok(row.cage.layout.stationsUm.slice(1).every((v,i)=>v-row.cage.layout.stationsUm[i]<=maxPitch));for(const ring of row.cage.rings){close(ring.nominalLengthMm,ringLength);close(ring.nominalMassKg,ringMass);}assert.equal(await hashJSON(row.binding),row.bindingSHA256);assert.equal(await hashJSON(row.cage),row.binding.cageSHA256);}
  assert.equal(q.members.find(m=>m.objectId==='B2').childIds.length,2);
  assert.equal(q.members.find(m=>m.objectId==='B3').reason,'bar-not-enclosed-with-clearance');assert.ok(q.members.filter(m=>m.status!=='editable-source-ideal-ring-reference').every(m=>m.fileRefs.length===0&&m.cage===null&&m.longitudinalGeometry===null));
  assert.ok(q.schedule.every(v=>['B1','B2'].includes(v.objectId)));assert.equal(new Set(q.files.map(f=>f.name)).size,q.files.length);for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);
  assert.equal(await hashJSON(q.binding),q.bindingSHA256);assert.equal(await hashJSON(q.schedule),q.binding.cageScheduleSHA256);
  await assert.rejects(()=>buildReviewedFloorSourceCageBatch(workspace,review,engineering,input,[h1,h1]),/Duplicate source hoop/);
  await assert.rejects(()=>buildReviewedFloorSourceCageBatch(workspace,review,engineering,input,[{...h1,objectId:'UNKNOWN'}]),/Unknown or mismatched/);
  if(prior){assert.notEqual(q.bindingSHA256,prior.bindingSHA256);await assert.rejects(()=>buildReviewedFloorSourceCageBatch(workspace,review,engineering,input,prior.hoops),/Stale source hoop/);}
  prior={bindingSHA256:q.bindingSHA256,hoops};
  if(process.env.TA_SOURCE_CAGE_OUTPUT_DIR){const dir=join(process.env.TA_SOURCE_CAGE_OUTPUT_DIR,String(revision));for(const f of q.files){const path=join(dir,f.name);await mkdir(path.slice(0,path.lastIndexOf('/')),{recursive:true});await writeFile(path,f.content);}}
  evidence.push({revision,spanM:span,diameterMm:diameter,counts:q.counts,ringsPerMember:n,ringLengthMm:ringLength,ringMassKg:ringMass,actualMassKg:q.totalNominalMassKg,referenceMassKg:2*(straightMass+n*ringMass),files:q.files.length,bindingSHA256:q.bindingSHA256});
 }
 console.log('Source cage reference evidence',JSON.stringify(evidence));
});

import {buildReviewedFloorSourceScreenedCageBatch} from '../../dist/core/structural-detailing/rc-floor-source-bar-reference.js';
test('screen original-source cage with actual simultaneous endpoint actions and explicit ideal steel',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment,r}=await fixture(height,revision,span,diameter);
  const first=60000,last=span*1000000-first;
  const h={memberId:assignment.memberId,objectId:assignment.objectId,expectedProjectSHA256:assignment.expectedProjectSHA256,expectedCalculationSHA256:assignment.expectedCalculationSHA256,hoops:{diameterMm:8,coverMm:30,innerRadiusMm:8,densityKgM3:7850,surfaceChordToleranceMm:.2,radialSides:12,geometrySource:'Synthetic ideal ring',densitySource:'Synthetic density',minimumBarGapMm:2,clearanceSource:'Synthetic clearance',stations:{endCoverUm:40000,minimumClearGapUm:20000,firstCenterUm:first,lastCenterUm:last,zones:[{id:'uniform',startUm:first,endUm:last,maxPitchUm:200000,source:'Explicit synthetic pitch'}],spacingSource:'Synthetic spacing'}}};
  const a={memberId:h.memberId,objectId:h.objectId,expectedProjectSHA256:h.expectedProjectSHA256,expectedCalculationSHA256:h.expectedCalculationSHA256,model:{effectiveCellAreaMm2:100000,leverArmXmm:200,leverArmYmm:400,diameterUm:8000,steelYieldMPa:400,effectiveSteelStressMPa:200,cotTheta:1,geometrySource:'Synthetic explicit cell dimensions',steelSource:'Synthetic stress',applicabilitySource:'Hypothetical ideal truss only'}};
  const q=await buildReviewedFloorSourceScreenedCageBatch(workspace,review,engineering,[assignment],[h],[a]);
  assert.deepEqual(q.counts,{sourceMembers:13,editable:1});assert.equal(q.readyForConstruction,false);
  const row=q.members.find(v=>v.objectId==='B2');assert.equal(row.witnesses.length,4);assert.equal(row.status,'editable-source-ideal-steel-screened-reference');
  const n=Math.ceil((last-first)/200000)+1,ringLength=2*(232+432-4*12)+2*Math.PI*12;
  close(q.totalNominalMassKg,4*Math.PI*diameter**2/4*(span*1000-80)*7850/1e9+n*Math.PI*4**2*ringLength*7850/1e9);
  const p=row.screen.trials[0].effectivePitchUm/1000,legForce=Math.PI*4**2*200;
  let max=0;for(const w of row.witnesses){const o=r.sourceStationDemands.cases.find(c=>c.id===w.caseId&&c.kind==='combination').objects.find(o=>o.objectId==='B2'),point=o.segments.find(s=>s.memberId===w.childId).criticalStations.find(v=>v.side===w.side);assert.deepEqual(w.frameActionsSI,point.resultants);close(w.VxN,point.resultants.Vy);close(w.VyN,point.resultants.Vz);close(w.torqueNmm,point.resultants.T*1000);const t=w.torqueNmm/200000,x=w.VxN/400,y=w.VyN/800;max=Math.max(max,...[x+t,x-t,y+t,y-t].map(v=>Math.abs(v)*p/legForce));}
  close(row.screen.trials[0].maxUtilization,max);assert.ok(max>0&&max<1);assert.equal(await hashJSON(row.binding),row.bindingSHA256);assert.equal(await hashJSON(row.witnesses),row.binding.sourceActionSHA256);assert.equal(await hashJSON(q.schedule),q.binding.scheduleSHA256);
  assert.equal(q.files.length,6);for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);assert.ok(q.schedule.every(v=>v.screenBindingSHA256===row.bindingSHA256));
  const weak={...a,model:{...a.model,effectiveSteelStressMPa:.001}},blocked=await buildReviewedFloorSourceScreenedCageBatch(workspace,review,engineering,[assignment],[h],[weak]);assert.equal(blocked.members.find(v=>v.objectId==='B2').status,'blocked-ideal-steel-screen');assert.equal(blocked.schedule.length,0);assert.equal(blocked.files.length,2);assert.equal(blocked.members.find(v=>v.objectId==='B2').cage,null);
  const missing=await buildReviewedFloorSourceScreenedCageBatch(workspace,review,engineering,[assignment],[h],[]);assert.equal(missing.members.find(v=>v.objectId==='B2').status,'missing-steel-screen');assert.equal(missing.schedule.length,0);
  if(prior)await assert.rejects(()=>buildReviewedFloorSourceScreenedCageBatch(workspace,review,engineering,[assignment],[h],[prior]),/Stale source steel screen/);prior=a;
  evidence.push({revision,spanM:span,endpointCount:row.witnesses.length,maxUtilization:row.screen.trials[0].maxUtilization,independentMaxUtilization:max,weakUtilization:blocked.members.find(v=>v.objectId==='B2').screen.trials[0].maxUtilization,ringCount:n,nominalMassKg:q.totalNominalMassKg,files:q.files.length,bindingSHA256:q.bindingSHA256});
 }
 console.log('Source ideal steel screen evidence',JSON.stringify(evidence));
});

test('screened source cage rejects impossible ideal cell geometry without dropping valid peers',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter,cover] of [[3,1,4,20,30],[3.2,2,5,16,32]]){
  const {workspace,review,engineering,assignment,r}=await fixture(height,revision,span,diameter);
  const peer={...assignment,objectId:'B1',memberId:r.audit.members.find(v=>v.objectId==='B1').id};
  const first=60000,last=span*1000000-first;
  const ids=a=>({memberId:a.memberId,objectId:a.objectId,expectedProjectSHA256:a.expectedProjectSHA256,expectedCalculationSHA256:a.expectedCalculationSHA256});
  const hoop=a=>({...ids(a),hoops:{diameterMm:8,coverMm:cover,innerRadiusMm:8,densityKgM3:7850,surfaceChordToleranceMm:.2,radialSides:12,geometrySource:'Synthetic ideal ring',densitySource:'Synthetic density',minimumBarGapMm:2,clearanceSource:'Synthetic clearance',stations:{endCoverUm:40000,minimumClearGapUm:20000,firstCenterUm:first,lastCenterUm:last,zones:[{id:'uniform',startUm:first,endUm:last,maxPitchUm:200000,source:'Synthetic pitch'}],spacingSource:'Synthetic spacing'}}});
  const w=300-2*cover-8,h=500-2*cover-8,area=w*h-(4-Math.PI)*12**2;
  const caps={effectiveCellAreaMm2:area,leverArmXmm:w,leverArmYmm:h};
  const screen=a=>({...ids(a),model:{effectiveCellAreaMm2:area*.9,leverArmXmm:w*.9,leverArmYmm:h*.9,diameterUm:8000,steelYieldMPa:400,effectiveSteelStressMPa:200,cotTheta:1,geometrySource:'Explicit synthetic effective cell',steelSource:'Synthetic stress',applicabilitySource:'Hypothetical ideal truss only'}});
  const assignments=[assignment,peer],hoops=assignments.map(hoop),a=screen(assignment),b=screen(peer);
  const run=(screens)=>buildReviewedFloorSourceScreenedCageBatch(workspace,review,engineering,assignments,hoops,screens);
  const q=await run([a,b]),row=q.members.find(v=>v.objectId==='B2');
  assert.equal(q.counts.editable,2);assert.equal(row.geometryCheck.pass,true);assert.deepEqual(row.geometryCheck.exceeded,[]);
  for(const k of Object.keys(caps))close(row.geometryCheck.caps[k],caps[k]);
  assert.equal(await hashJSON(row.geometryCheck),row.binding.geometryCheckSHA256);
  const receipt=JSON.parse(q.files.find(f=>f.name===row.fileRefs.at(-1).name).content);assert.deepEqual(receipt.geometryCheck,row.geometryCheck);
  const rejected=[];
  for(const k of Object.keys(caps)){
   const bad={...a,model:{...a.model,[k]:caps[k]*1.01}},v=await run([bad,b]),o=v.members.find(m=>m.objectId==='B2');
   assert.equal(o.status,'blocked-screen-geometry-bounds');assert.deepEqual(o.geometryCheck.exceeded,[k]);assert.equal(o.geometryCheck.pass,false);assert.equal(o.screen,null);assert.equal(o.cage,null);assert.equal(o.longitudinalGeometry,null);assert.equal(o.fileRefs.length,0);assert.equal(v.counts.editable,1);assert.ok(v.schedule.every(s=>s.objectId==='B1'));
   const coverage=JSON.parse(v.files.find(f=>f.name==='screened-cage-coverage.json').content);assert.deepEqual(coverage.coverage.find(m=>m.objectId==='B2').geometryCheck,o.geometryCheck);assert.equal(await hashJSON(coverage.coverage),v.binding.coverageSHA256);
   for(const f of v.files)assert.equal(await sha256(f.content),f.sha256);
   rejected.push({key:k,status:o.status,peerEditable:v.counts.editable,peerMassKg:v.totalNominalMassKg});
  }
  const exact=await run([{...a,model:{...a.model,...caps}},b]);assert.equal(exact.counts.editable,2);
  if(prior)await assert.rejects(()=>run([prior,b]),/Stale source steel screen/);prior=a;
  evidence.push({revision,spanM:span,coverMm:cover,caps,accepted:q.counts.editable,acceptedMassKg:q.totalNominalMassKg,rejected,bindingSHA256:q.bindingSHA256});
 }
 console.log('Source screen geometry evidence',JSON.stringify(evidence));
});

test('invalid ideal steel model isolates one source without dropping a valid peer or relaxing binding',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment,r}=await fixture(height,revision,span,diameter);
  const peer={...assignment,objectId:'B1',memberId:r.audit.members.find(v=>v.objectId==='B1').id};
  const first=60000,last=span*1000000-first;
  const ids=a=>({memberId:a.memberId,objectId:a.objectId,expectedProjectSHA256:a.expectedProjectSHA256,expectedCalculationSHA256:a.expectedCalculationSHA256});
  const hoop=a=>({...ids(a),hoops:{diameterMm:8,coverMm:30,innerRadiusMm:8,densityKgM3:7850,surfaceChordToleranceMm:.2,radialSides:12,geometrySource:'Synthetic ideal ring',densitySource:'Synthetic density',minimumBarGapMm:2,clearanceSource:'Synthetic clearance',stations:{endCoverUm:40000,minimumClearGapUm:20000,firstCenterUm:first,lastCenterUm:last,zones:[{id:'uniform',startUm:first,endUm:last,maxPitchUm:200000,source:'Explicit synthetic pitch'}],spacingSource:'Synthetic spacing'}}});
  const screen=a=>({...ids(a),model:{effectiveCellAreaMm2:90000,leverArmXmm:200,leverArmYmm:400,diameterUm:8000,steelYieldMPa:400,effectiveSteelStressMPa:200,cotTheta:1,geometrySource:'Explicit synthetic effective cell',steelSource:'Synthetic stress',applicabilitySource:'Hypothetical ideal truss only'}});
  const assignments=[assignment,peer],hoops=assignments.map(hoop),a=screen(assignment),b=screen(peer);
  const run=screens=>buildReviewedFloorSourceScreenedCageBatch(workspace,review,engineering,assignments,hoops,screens);
  const control=await run([a,b]);assert.equal(control.counts.editable,2);
  const goodPeer=control.members.find(m=>m.objectId==='B1'),peerMass=control.schedule.filter(v=>v.objectId==='B1').reduce((n,v)=>n+v.nominalMassKg,0);
  const invalid=[['diameter-mismatch',{...a.model,diameterUm:10000},'Steel screen diameter differs from cage'],['missing-model',null,'model'],['invalid-area',{...a.model,effectiveCellAreaMm2:0},'effective cell area'],['invalid-stress',{...a.model,effectiveSteelStressMPa:401},'effective stress'],['invalid-source',{...a.model,steelSource:''},'steelSource'],['unknown-field',{...a.model,unrecognized:true},'model']];
  const rejected=[];
  for(const [kind,model,reason] of invalid){
   const bad={...a,model},q=await run([bad,b]),row=q.members.find(v=>v.objectId==='B2');
   assert.equal(row.status,'blocked-invalid-steel-model');assert.equal(row.reason,reason);assert.equal(row.screenAssignmentSHA256,await hashJSON(bad));
   assert.equal(row.cage,null);assert.equal(row.longitudinalGeometry,null);assert.equal(row.screen,null);assert.equal(row.binding,null);assert.equal(row.fileRefs.length,0);
   assert.equal(q.counts.editable,1);assert.ok(q.schedule.every(v=>v.objectId==='B1'));close(q.totalNominalMassKg,peerMass);
   assert.equal(q.members.find(v=>v.objectId==='B1').bindingSHA256,goodPeer.bindingSHA256);assert.deepEqual(q.members.find(v=>v.objectId==='B1').fileRefs,goodPeer.fileRefs);
   const coverage=JSON.parse(q.files.find(f=>f.name==='screened-cage-coverage.json').content);assert.equal(coverage.coverage.find(v=>v.objectId==='B2').reason,reason);assert.equal(coverage.coverage.find(v=>v.objectId==='B2').screenAssignmentSHA256,await hashJSON(bad));assert.equal(await hashJSON(coverage.coverage),q.binding.coverageSHA256);assert.equal(await hashJSON(q.schedule),q.binding.scheduleSHA256);
   for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);
   rejected.push({kind,reason,editable:q.counts.editable,peerMassKg:q.totalNominalMassKg});
  }
  await assert.rejects(()=>run([a,a]),/duplicate source steel screen/);await assert.rejects(()=>run([{...a,objectId:'UNKNOWN'},b]),/mismatched/);
  if(prior)await assert.rejects(()=>run([prior,b]),/Stale source steel screen/);prior=a;
  evidence.push({revision,spanM:span,controlEditable:control.counts.editable,peerMassKg:peerMass,rejected});
 }
 console.log('Source invalid steel model isolation evidence',JSON.stringify(evidence));
});

import {buildReviewedFloorSourceBiaxialCalculation} from '../../dist/core/structural-detailing/rc-floor-source-biaxial-calculation.js';
test('four-storey source biaxial calculation, simultaneous actions, both split sides and editable revision ledger',async()=>{
 const evidence=[];let prior;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),{geometry,...sectionAssignment}=assignment;
  const make=objectId=>({...structuredClone(sectionAssignment),objectId,memberId:r.audit.members.find(v=>v.objectId===objectId).id,expectedCalculationSHA256:null});
  const calcSHA=await hashJSON(r.calculation),a=make('B2'),peer=make('C20'),bad=make('B3');
  for(const v of [a,peer,bad])v.expectedCalculationSHA256=calcSHA;
  bad.section.widthMm=350;
  const run=assignments=>buildReviewedFloorSourceBiaxialCalculation(workspace,review,engineering,assignments);
  const q=await run([a,peer,bad]);assert.equal(q.counts.sourceMembers,13);assert.equal(q.counts.assigned,3);assert.equal(q.counts.discreteWitnessMembers,2);assert.equal(q.counts.witnessStations,q.counts.stations);
  assert.equal(q.members.find(v=>v.objectId==='B3').status,'blocked-section-mapping');assert.equal(q.members.filter(v=>v.status==='missing-section-assignment').length,10);
  assert.equal(q.members.flatMap(v=>v.childIds).length,14);assert.equal(q.fullLengthVerified,false);assert.equal(q.readyForConstruction,false);
  const b2=q.members.find(v=>v.objectId==='B2');assert.equal(b2.children.length,2);assert.ok(q.ledger.some(v=>v.objectId==='B2'&&Math.abs(v.momentXKNm)>1e-8&&Math.abs(v.momentYKNm)>1e-8));
  const split=q.ledger.filter(v=>v.objectId==='B2'&&Math.abs(v.sourceStationM-span/2)<1e-8);assert.deepEqual(split.map(v=>v.side),['end-j','end-i']);
  let maxResidual=0;
  for(const m of [b2,q.members.find(v=>v.objectId==='C20')])for(const child of m.children)for(const v of child.result.actions){
   const s=r.sourceStationDemands.cases.find(c=>c.kind==='combination'&&c.id===v.selection.id).objects.find(o=>o.objectId===m.objectId).segments.find(x=>x.memberId===child.result.memberId);
   const point=[...s.samples,...s.criticalStations].find(x=>Math.abs(x.childStationM-v.xM)<1e-8);assert.ok(point);
   for(const k of ['N','Vy','Vz','T','My','Mz'])close(v.frameActionsSI[k],point.resultants[k]);
   close(v.demand.axialKN,-point.resultants.N/1000);close(v.demand.momentXKNm,-point.resultants.My/1000);close(v.demand.momentYKNm,point.resultants.Mz/1000);
   const w=v.sectionalCheck.witness;assert.ok(w);assert.ok(w.physicalCircularStrain.maximumAbsoluteStrain<=w.physicalCircularStrain.steelUltimateStrain+1e-12);for(const k of ['axialKN','momentXKNm','momentYKNm'])close(w[k],v.demand[k]);
   maxResidual=Math.max(maxResidual,v.sectionalCheck.maxScaledResidual);
  }
  assert.equal(await hashJSON(q.members),q.binding.membersSHA256);assert.equal(await hashJSON(q.ledger),q.binding.ledgerSHA256);assert.equal(await hashJSON(q.binding),q.bindingSHA256);
  assert.equal(q.files.length,2);for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);
  const csv=q.files.find(f=>f.name==='biaxial-stations.csv').content;assert.equal(csv.trim().split(/\r?\n/).length,q.ledger.length+1);
  if(prior)await assert.rejects(()=>run([prior]),/Stale/);prior=a;
  if(process.env.TA_BIAXIAL_OUTPUT_DIR){const dir=join(process.env.TA_BIAXIAL_OUTPUT_DIR,String(revision));await mkdir(dir,{recursive:true});for(const f of q.files)await writeFile(join(dir,f.name),f.content);}
  evidence.push({revision,span,counts:q.counts,splitSides:split.map(v=>v.side),maxResidual,maxAbsB2MomentsKNm:['momentXKNm','momentYKNm'].map(k=>Math.max(...q.ledger.filter(v=>v.objectId==='B2').map(v=>Math.abs(v[k])))),files:q.files.map(f=>({name:f.name,sha256:f.sha256}))});
 }
 console.log('Source biaxial calculation receiving evidence',JSON.stringify(evidence));
});

import {prepareRcBiaxialCircularBars} from '../../dist/core/structural-detailing/rc-biaxial-circular-bars.js';
import {evaluateRcBiaxialStrain as evaluateCircularGeometryStrain} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
test('physical circle geometry rejects admissible equivalent-patch false positives',()=>{
 const evidence=[];
 for(const [b,h,d] of [[300,500,20],[350,550,16]]){
  const bar=(id,xMm,depthMm)=>({id,xMm,depthMm,diameterMm:d});
  const section={widthMm:b,depthMm:h,source:'Public synthetic dimensions',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:'Synthetic concrete'},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'Synthetic steel'}};
  const evaluate=patches=>evaluateCircularGeometryStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:{...section,patches},strain:{center:0,gradientXPerMm:0,gradientYPerMm:0,source:'Geometry-only validation'}});
  const old=bars=>evaluate(bars.map(v=>({id:v.id,xMm:v.xMm,yMm:h/2-v.depthMm,widthMm:d*Math.sqrt(Math.PI)/2,depthMm:d*Math.sqrt(Math.PI)/2,source:'Synthetic equivalent patch'})));
  const invalid=[[bar('A',b/2-d/2+.04*d,h/2)],[bar('A',b/2-d/2,h/2)],[bar('A',0,d/2-.04*d)],[bar('A',0,h/2),bar('B',.95*d,h/2)],[bar('A',0,h/2),bar('B',d,h/2)]];
  for(const bars of invalid){assert.equal(old(bars).axialKN,0);assert.throws(()=>prepareRcBiaxialCircularBars(b,h,bars,'Synthetic basis'),/Circular bar/);}
  const good=[bar('A',-d,h/2),bar('B',d,h/2)],q=prepareRcBiaxialCircularBars(b,h,good,'Synthetic basis');
  assert.equal(q.minimumPairClearanceMm,d);assert.equal(q.minimumBoundaryClearanceMm,b/2-1.5*d);
  assert.ok(Math.abs(evaluate(q.patches).steelAreaMm2-2*Math.PI*d*d/4)<1e-10);assert.deepEqual(evaluate(q.patches),evaluate(q.patches));
  const single=prepareRcBiaxialCircularBars(b,h,[good[0]],'Synthetic basis');assert.equal(single.minimumPairClearanceMm,null);
  evidence.push({b,h,d,oldAccepted:invalid.length,newRejected:invalid.length,minimumPairClearanceMm:q.minimumPairClearanceMm,minimumBoundaryClearanceMm:q.minimumBoundaryClearanceMm});
 }
 console.log('Physical circle geometry evidence',JSON.stringify(evidence));
});
test('four-storey biaxial ledger isolates physically invalid circular bars and retains valid peer',async()=>{
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),{geometry,...sectionAssignment}=assignment,calcSHA=await hashJSON(r.calculation);
  const make=objectId=>({...structuredClone(sectionAssignment),objectId,memberId:r.audit.members.find(v=>v.objectId===objectId).id,expectedCalculationSHA256:calcSHA});
  const a=make('B2'),peer=make('C20'),run=assignments=>buildReviewedFloorSourceBiaxialCalculation(workspace,review,engineering,assignments);
  const q=await run([a,peer]);assert.equal(q.counts.discreteWitnessMembers,2);
  const good=q.members.find(v=>v.objectId==='C20');
  assert.equal(good.barGeometry.bars.length,4);assert.ok(good.barGeometry.minimumBoundaryClearanceMm>0);assert.ok(good.barGeometry.minimumPairClearanceMm>0);
  const bad=structuredClone(a);bad.bars[0].xMm=150-diameter/2+.04*diameter;
  const p=await run([bad,peer]),row=p.members.find(v=>v.objectId==='B2');
  assert.equal(row.status,'blocked-invalid-section');assert.match(row.reason,/Circular bar/);assert.equal(row.barGeometry,null);assert.equal(row.children.length,0);
  assert.deepEqual(p.members.find(v=>v.objectId==='C20'),good);
  assert.ok(!p.ledger.some(v=>v.objectId==='B2'));assert.equal(p.counts.discreteWitnessMembers,1);
  assert.equal(p.readyForConstruction,false);assert.equal(p.fullLengthVerified,false);
  assert.equal(await hashJSON(p.members),p.binding.membersSHA256);
 }
});

import {createRcBiaxialCircularStrainGuard} from '../../dist/core/structural-detailing/rc-biaxial-circular-bars.js';
import {solveRcBiaxialDemand as solvePhysicalCircleDemand} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
test('actual circular strain extrema guard every biaxial demand trial without changing patch integration',async()=>{
 const evidence=[];
 for(const [b,h,d] of [[300,500,20],[350,550,16]]){
  const steel={yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'Public synthetic steel'};
  const base={widthMm:b,depthMm:h,source:'Public synthetic section',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:'Public synthetic concrete'},steel};
  const bars=[{id:'A',xMm:0,depthMm:h/2,diameterMm:d}];
  const section={...base,patches:prepareRcBiaxialCircularBars(b,h,bars,base.source).patches};
  const evaluate=(section,strain)=>evaluateCircularGeometryStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,strain});
  const guard=createRcBiaxialCircularStrainGuard(section,bars),invalid=[];
  for(const [gx,gy] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const strain={center:-.0195,gradientXPerMm:gx*.0011/d,gradientYPerMm:gy*.0011/d,source:'Public synthetic strain'};
   assert.ok(Number.isFinite(evaluate(section,strain).axialKN));
   assert.throws(()=>guard(strain),/Physical circular steel strain limit exceeded/);
   invalid.push({gx,gy,physicalMax:.02005,patchMax:.0195+.0011*Math.sqrt(Math.PI)/4});
  }
  const goodBars=[{id:'A',xMm:-b/4,depthMm:h/4,diameterMm:d},{id:'B',xMm:b/4,depthMm:h/4,diameterMm:d},{id:'C',xMm:-b/4,depthMm:3*h/4,diameterMm:d},{id:'D',xMm:b/4,depthMm:3*h/4,diameterMm:d}];
  const goodSection={...base,patches:prepareRcBiaxialCircularBars(b,h,goodBars,base.source).patches};
  const strain={center:.0003,gradientXPerMm:2e-6,gradientYPerMm:-1e-6,source:'Synthetic elastic strain'};
  const value=evaluate(goodSection,strain),demand={axialKN:value.axialKN,momentXKNm:value.momentXKNm,momentYKNm:value.momentYKNm,source:'Independent prescribed strain target'};
  const input={format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'B',objectId:'B',sourceResultSHA256:'a'.repeat(64),section:goodSection,demand,circularBars:goodBars};
  const result=await solvePhysicalCircleDemand(input);assert.ok(result.converged);
  const w=result.witness,field=w.strain,physical=w.physicalCircularStrain;
  // Independent boundary points aligned with the actual strain gradient.
  let reference=0;const theta=Math.atan2(field.gradientYPerMm,field.gradientXPerMm);
  for(const bar of goodBars)for(const a of [theta,theta+Math.PI]){
   const x=bar.xMm+d/2*Math.cos(a),y=h/2-bar.depthMm+d/2*Math.sin(a);
   reference=Math.max(reference,Math.abs(field.center+field.gradientXPerMm*x+field.gradientYPerMm*y));
  }
  assert.ok(Math.abs(reference-physical.maximumAbsoluteStrain)<1e-14);assert.ok(physical.maximumAbsoluteStrain<=steel.ultimateStrain);
  assert.ok(result.maxScaledResidual<=1e-8);assert.equal(result.readyForConstruction,false);
  const tampered=structuredClone(input);tampered.circularBars[0].xMm+=1;
  await assert.rejects(()=>solvePhysicalCircleDemand(tampered),/mapping mismatch/);
  evidence.push({b,h,d,invalid,reference,physical,residual:result.maxScaledResidual});
 }
 console.log('Physical circular strain receiving evidence',JSON.stringify(evidence));
});

// Explicit circles now use physical stress integration; legacy rectangular API remains available.
const verifyPhysicalCircleStress=async function(assert,evaluate,prepare,solve){
 const evidence=[];
 for(const [b,h,d] of [[300,500,20],[350,550,16]]){
  const base={widthMm:b,depthMm:h,source:'Public synthetic section',concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:'Synthetic concrete'},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:'Synthetic steel'}};
  const bars=[{id:'A',xMm:0,depthMm:h/2,diameterMm:d}],section={...base,patches:prepare(b,h,bars,base.source).patches};
  const call=(f,physical=true,s=section,bs=bars)=>evaluate({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:s,strain:{...f,source:'Synthetic prescribed field'},...(physical?{circularBars:bs}:{})});
  const r=d/2,A=Math.PI*r*r,I=Math.PI*r**4/4,E=base.steel.modulusMPa,fy=base.steel.yieldMPa,fc=base.concrete.strengthMPa,ep=base.concrete.peakStrain;
  const close=(x,y)=>assert.ok(Math.abs(x-y)<=2e-10*Math.max(1,Math.abs(y)),x+' vs '+y);
  const verify=(v,ref)=>{close(v.axialKN,ref[0]);close(v.momentXKNm,ref[1]);close(v.momentYKNm,ref[2]);close(v.steelAreaMm2,A);};
  const elastic={center:-.001,gradientXPerMm:1e-6,gradientYPerMm:-2e-6},v=call(elastic),old=call(elastic,false);
  const ref=[E*elastic.center*A/1000,E*elastic.gradientYPerMm*I/1e6,E*elastic.gradientXPerMm*I/1e6];
  verify(v,ref);assert.ok(Math.abs(v.momentYKNm-old.momentYKNm)>1e-8);
  assert.equal(v.stressIntegration,'material-band circular slice Gauss-Legendre 16');
  const g=2e-6,yielded=call({center:-fy/E,gradientXPerMm:g,gradientYPerMm:0});
  const yieldRef=[(-fy*A+E*g*2*r**3/3)/1000,0,E*g*I/2/1e6];
  verify(yielded,yieldRef);
  const f={center:.001,gradientXPerMm:1e-6,gradientYPerMm:-1e-6};
  const gross=b*h,Ix=h*b**3/12,Iy=b*h**3/12,c=fc*(2*f.center/ep-(f.center/ep)**2),slope=2*fc/ep*(1-f.center/ep),curvature=fc/ep**2;
  const compRef=[(c*(gross-A)-curvature*(f.gradientXPerMm**2*(Ix-I)+f.gradientYPerMm**2*(Iy-I))+E*f.center*A)/1000,(slope*f.gradientYPerMm*(Iy-I)+E*f.gradientYPerMm*I)/1e6,(slope*f.gradientXPerMm*(Ix-I)+E*f.gradientXPerMm*I)/1e6];
  const comp=call(f);verify(comp,compRef);
  const diag={center:-.0195,gradientXPerMm:.0006/d,gradientYPerMm:.0006/d};
  assert.throws(()=>call(diag,false),/Steel strain limit exceeded/);
  assert.ok(call(diag).physicalCircularStrain.maximumAbsoluteStrain<base.steel.ultimateStrain);
  assert.throws(()=>call({center:-.0195,gradientXPerMm:.0011/d,gradientYPerMm:0}),/Physical circular steel strain limit exceeded/);
  const near=[{id:'A',xMm:0,depthMm:h/2,diameterMm:d},{id:'B',xMm:.72*d,depthMm:h/2-.72*d,diameterMm:d}],nearSection={...base,patches:prepare(b,h,near,base.source).patches},zero={center:0,gradientXPerMm:0,gradientYPerMm:0};
  assert.throws(()=>call(zero,false,nearSection,near),/Overlapping steel patches/);
  close(call(zero,true,nearSection,near).steelAreaMm2,2*A);
  const target={axialKN:comp.axialKN,momentXKNm:comp.momentXKNm,momentYKNm:comp.momentYKNm,source:'Independent parabolic compression target'};
  const demand={format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'B',objectId:'B',sourceResultSHA256:'a'.repeat(64),section,circularBars:bars,demand:target};
  const result=await solve(demand);assert.ok(result.converged);assert.ok(result.maxScaledResidual<=1e-8);
  assert.equal(result.witness.stressIntegration,v.stressIntegration);assert.equal(result.readyForConstruction,false);
  const tampered=structuredClone(demand);tampered.circularBars[0].xMm+=1;await assert.rejects(()=>solve(tampered),/mapping mismatch/);
  const resultVector=q=>[q.axialKN,q.momentXKNm,q.momentYKNm];
  evidence.push({b,h,d,elastic:resultVector(v),elasticReference:ref,legacyElastic:resultVector(old),yielded:resultVector(yielded),yieldReference:yieldRef,compression:resultVector(comp),compressionReference:compRef,diagonalPhysicalMaximum:call(diag).physicalCircularStrain.maximumAbsoluteStrain,nearCircleClearanceMm:prepare(b,h,near,base.source).minimumPairClearanceMm,solverResidual:result.maxScaledResidual});
 }
 console.log('Physical circular stress integration evidence',JSON.stringify(evidence));return evidence;
};
test('physical circular steel and displaced concrete integration with demand inversion',()=>verifyPhysicalCircleStress(assert,evaluateCircularGeometryStrain,prepareRcBiaxialCircularBars,solvePhysicalCircleDemand));

import {buildReviewedFloorSourceBiaxialPreview} from '../../dist/core/structural-detailing/rc-floor-source-biaxial-preview.js';
test('four-storey physical biaxial review-only previews, source axes, revision and failure isolation',async()=>{
 const evidence=[];let previous;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),expectedCalculationSHA256=await hashJSON(r.calculation);
  const all=r.audit.members.map(m=>({...structuredClone(assignment),memberId:m.id,objectId:m.objectId,expectedCalculationSHA256}));
  const run=a=>buildReviewedFloorSourceBiaxialPreview(workspace,review,engineering,a);
  const q=await run(all);assert.deepEqual(q.counts,{sourceMembers:13,editable:13});assert.equal(q.files.length,27);
  for(const k of ['fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease'])assert.equal(q[k],false);
  assert.equal(q.reviewOnly,true);assert.equal(q.members.flatMap(m=>m.childIds).length,14);
  let actualMass=0,referenceMass=0;
  for(const m of q.members){
   const source=r.audit.members.find(v=>v.id===m.memberId),from=r.audit.nodes.find(v=>v.id===source.from).position,to=r.audit.nodes.find(v=>v.id===source.to).position;
   const delta=to.map((v,j)=>v-from[j]),length=Math.hypot(...delta)*1000;
   assert.equal(m.calculationStatus,'discrete-witnesses');assert.equal(m.geometry.solids.length,4);assert.equal(m.fileRefs.length,2);close(m.geometry.lengthMm,length);
   const expected=4*Math.PI*diameter**2/4*(length-80)*7850/1e9;close(m.geometry.totalMassKg,expected);actualMass+=m.geometry.totalMassKg;referenceMass+=expected;
   for(const b of m.geometry.solids)for(let j=0;j<3;j++)close(b.endMm[j]-b.startMm[j],delta[j]*1000*(length-80)/length);
   assert.equal(await hashJSON(m.geometry),m.binding.geometrySHA256);assert.equal(await hashJSON(m.binding),m.bindingSHA256);
  }
  const b2=q.members.find(m=>m.objectId==='B2');assert.equal(b2.childIds.length,2);close(b2.geometry.lengthMm,span*1000);
  for(const f of q.files){assert.equal(await sha256(f.content),f.sha256);if(f.name.endsWith('.dxf'))assert.ok(f.content.includes('REVIEW ONLY SHA256'));}
  assert.equal(await hashJSON(q.binding),q.bindingSHA256);assert.equal(await hashJSON(JSON.parse(q.files.at(-1).content).coverage),q.binding.coverageSHA256);
  assert.ok(!q.files.some(f=>/schedule|\.ifc$/.test(f.name)));
  const bad=all.map(a=>structuredClone(a));bad.find(a=>a.objectId==='B2').geometry.sideCoverMm=100;delete bad.find(a=>a.objectId==='B3').geometry;
  const p=await run(bad);assert.equal(p.counts.editable,11);assert.equal(p.files.length,23);
  for(const [id,status] of [['B2','blocked-preview-geometry'],['B3','missing-preview-geometry']]){const m=p.members.find(v=>v.objectId===id);assert.equal(m.status,status);assert.equal(m.geometry,null);assert.equal(m.fileRefs.length,0);}
  assert.deepEqual(p.members.find(m=>m.objectId==='B1').geometry,q.members.find(m=>m.objectId==='B1').geometry);
  const invalid=structuredClone(all.find(a=>a.objectId==='B2'));invalid.section.widthMm=350;
  const blocked=await run([invalid]);assert.equal(blocked.counts.editable,0);assert.equal(blocked.files.length,1);assert.equal(blocked.members.find(m=>m.objectId==='B2').status,'blocked-section-mapping');
  if(previous)await assert.rejects(()=>run(previous),/Stale/);previous=all;
  if(process.env.TA_BIAXIAL_PREVIEW_DIR){for(const f of q.files){const path=join(process.env.TA_BIAXIAL_PREVIEW_DIR,String(revision),f.name);await mkdir(join(path,'..'),{recursive:true});await writeFile(path,f.content);}}
  evidence.push({revision,span,counts:q.counts,actualMass,referenceMass,files:q.files.length,blockedPreview:p.counts.editable,splitChildren:b2.childIds.length});
 }
 console.log('Biaxial review-only preview evidence',JSON.stringify(evidence));
});

import {buildFloorBiaxialReviewBook} from '../../dist/core/structural-detailing/rc-floor-biaxial-review-book.js';
test('four-storey review book groups actual physical previews by source level and binds editable section sheets',async()=>{
 let previous;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),expectedCalculationSHA256=await hashJSON(r.calculation);
  const all=r.audit.members.map(m=>({...structuredClone(assignment),memberId:m.id,objectId:m.objectId,expectedCalculationSHA256}));
  delete all.find(a=>a.objectId==='B3').geometry;
  const preview=await buildReviewedFloorSourceBiaxialPreview(workspace,review,engineering,all),q=await buildFloorBiaxialReviewBook(preview,preview.bindingSHA256);
  assert.equal(q.counts.sourceMembers,13);assert.equal(q.counts.editable,12);
  assert.equal(q.counts.levels,new Set(preview.members.map(m=>m.levelId)).size);
  assert.equal(q.files.length,q.counts.sheets+1);
  const entries=q.levels.flatMap(l=>l.pages.flatMap(p=>p.entries.map(e=>({...e,levelId:l.levelId}))));
  assert.equal(entries.length,13);assert.equal(entries.find(e=>e.objectId==='B2').childIds.length,2);
  assert.equal(entries.find(e=>e.objectId==='B3').sectionCenterMm,null);
  for(const e of entries)assert.equal(e.levelId,preview.members.find(m=>m.memberId===e.memberId).levelId);
  for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);
  assert.equal(await hashJSON(q.levels),q.binding.levelsSHA256);
  assert.equal(q.quantityRelease,false);assert.equal(q.readyForConstruction,false);
  const bad=structuredClone(preview);bad.files[0].content+='x';
  await assert.rejects(()=>buildFloorBiaxialReviewBook(bad,preview.bindingSHA256),/file digest/);
  if(previous)await assert.rejects(()=>buildFloorBiaxialReviewBook(preview,previous),/Stale/);
  previous=preview.bindingSHA256;
 }
});

import {buildFloorBiaxialSpatialReview} from '../../dist/core/structural-detailing/rc-floor-biaxial-spatial-review.js';
test('four-storey spatial review keeps actual world XYZ, projected axes and blocked coverage across revisions',async()=>{
 let previous;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),expectedCalculationSHA256=await hashJSON(r.calculation);
  const all=r.audit.members.map(m=>({...structuredClone(assignment),memberId:m.id,objectId:m.objectId,expectedCalculationSHA256}));
  delete all.find(a=>a.objectId==='B3').geometry;
  const p=await buildReviewedFloorSourceBiaxialPreview(workspace,review,engineering,all),q=await buildFloorBiaxialSpatialReview(p,p.bindingSHA256);
  assert.equal(q.counts.sourceMembers,13);assert.equal(q.counts.located,12);assert.equal(q.counts.unlocated,1);
  let pointCount=0;
  for(const l of q.levels){
   const f=q.files.find(v=>v.name===l.name);assert.equal(await sha256(f.content),l.sha256);assert.ok(f.content.includes('WORLD XY mm 1:1'));
   let lines=0;
   for(const e of l.entries){
    const m=p.members.find(v=>v.memberId===e.memberId);
    assert.equal(m.levelId,l.levelId);
    if(!m.geometry){assert.equal(e.axis,null);assert.equal(e.bars.length,0);continue;}
    const source=r.audit.members.find(v=>v.id===e.memberId);
    assert.deepEqual(e.axis.startMm,r.audit.nodes.find(v=>v.id===source.from).position.map(x=>x*1000));
    assert.deepEqual(e.axis.endMm,r.audit.nodes.find(v=>v.id===source.to).position.map(x=>x*1000));
    for(const [v,a,b] of [[e.axis,m.geometry.originMm,m.geometry.endMm],...e.bars.map((v,i)=>[v,m.geometry.solids[i].startMm,m.geometry.solids[i].endMm])]){
     assert.deepEqual(v.startMm,a);assert.deepEqual(v.endMm,b);
     close(v.lengthXYMm,Math.sqrt((b[0]-a[0])**2+(b[1]-a[1])**2));
     if(v.kind==='point-symbol'){pointCount++;lines+=2;}else lines++;
    }
   }
   assert.equal(f.content.match(/\n0\nLINE\n/g)?.length??0,lines);
  }
  assert.ok(pointCount>0);assert.equal(q.readyForConstruction,false);assert.equal(q.quantityRelease,false);
  assert.equal(await hashJSON(q.levels),q.binding.levelsSHA256);
  const tampered=structuredClone(p);tampered.files[0].content+='x';
  await assert.rejects(()=>buildFloorBiaxialSpatialReview(tampered,p.bindingSHA256),/file digest/);
  if(previous)await assert.rejects(()=>buildFloorBiaxialSpatialReview(p,previous),/Stale/);
  previous=p.bindingSHA256;
 }
});

import {buildFloorBiaxialReviewPackage} from '../../dist/core/structural-detailing/rc-floor-biaxial-review-package.js';
test('four-storey same-version biaxial review package with missing geometry and editable receiving',async()=>{
 let previous;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),expectedCalculationSHA256=await hashJSON(r.calculation);
  const all=r.audit.members.map(m=>({...structuredClone(assignment),memberId:m.id,objectId:m.objectId,expectedCalculationSHA256}));
  delete all.find(a=>a.objectId==='B3').geometry;
  const run=a=>buildFloorBiaxialReviewPackage(workspace,review,engineering,a),q=await run(all);
  assert.equal(q.counts.sourceMembers,13);assert.equal(q.counts.discreteWitnessMembers,13);assert.equal(q.counts.editableMembers,12);assert.equal(q.counts.stations,q.counts.witnessStations);
  assert.equal(q.members.find(m=>m.objectId==='B2').childIds.length,2);
  const missing=q.members.find(m=>m.objectId==='B3');assert.equal(missing.previewStatus,'missing-preview-geometry');assert.equal(missing.editableGeometry,false);assert.equal(missing.memberDrawings.length,0);assert.equal(missing.sectionSheet.located,false);assert.equal(missing.spatialSheet.located,false);
  for(const m of q.members.filter(m=>m.editableGeometry)){assert.equal(m.memberDrawings.length,2);assert.equal(m.sectionSheet.located,true);assert.equal(m.spatialSheet.located,true);}
  for(const k of ['fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease'])assert.equal(q[k],false);
  assert.equal(q.reviewOnly,true);assert.equal(q.binding.sourceRevision,r.sourceRevision);assert.equal(q.binding.projectSHA256,r.projectSHA256);assert.equal(q.binding.sourceCalculationSHA256,expectedCalculationSHA256);assert.equal(await hashJSON(q.binding),q.bindingSHA256);assert.equal(await hashJSON(q.members),q.binding.membersSHA256);assert.equal(await hashJSON(q.fileRefs),q.binding.filesSHA256);assert.equal(q.files.length,q.counts.files+1);
  const files=new Map(q.files.map(f=>[f.name,f]));for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);for(const f of q.fileRefs)assert.equal(files.get(f.name).sha256,f.sha256);
  for(const m of q.members)for(const f of [...m.memberDrawings,m.sectionSheet,m.spatialSheet])assert.equal(files.get(f.name).sha256,f.sha256);
  const calc=JSON.parse(files.get('calculation/biaxial-calculation.json').content),book=JSON.parse(files.get('section/review-book-index.json').content),spatial=JSON.parse(files.get('spatial/spatial-review-index.json').content);
  assert.equal(calc.bindingSHA256,q.binding.calculationBindingSHA256);assert.equal(book.bindingSHA256,q.binding.reviewBookBindingSHA256);assert.equal(spatial.bindingSHA256,q.binding.spatialBindingSHA256);
  if(previous)await assert.rejects(()=>run(previous),/Stale/);previous=all;
  if(process.env.TA_BIAXIAL_PACKAGE_DIR){for(const f of q.files){const path=join(process.env.TA_BIAXIAL_PACKAGE_DIR,String(revision),f.name);await mkdir(join(path,'..'),{recursive:true});await writeFile(path,f.content);}}
  console.log('Biaxial review package evidence',JSON.stringify({revision,counts:q.counts,bindingSHA256:q.bindingSHA256,calculationBindingSHA256:q.binding.calculationBindingSHA256}));
 }
});

import {buildFloorBiaxialReviewIfc} from '../../dist/core/structural-detailing/rc-floor-biaxial-review-ifc.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
import {applyBimCommands} from '../../dist/core/bim-model.js';
test('four-storey biaxial native IFC review copy: actual bars, material omissions and version binding',async()=>{
 let previous;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter,true);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),expectedCalculationSHA256=await hashJSON(r.calculation),before=await hashJSON(workspace.project);
  const all=r.audit.members.map(m=>({...structuredClone(assignment),memberId:m.id,objectId:m.objectId,expectedCalculationSHA256}));
  delete all.find(a=>a.objectId==='B3').geometry;
  const materials=all.filter(a=>a.objectId!=='B4').map(a=>({objectId:a.objectId,materialId:'STEEL-REVIEW',source:'Explicit synthetic steel only'}));
  const run=(a=all,s=materials)=>buildFloorBiaxialReviewIfc(workspace,review,engineering,a,s),q=await run();
  assert.equal(q.counts.sourceMembers,13);assert.equal(q.counts.exportedMembers,11,JSON.stringify(q.members.map(m=>[m.objectId,m.status])));assert.equal(q.counts.bars,44);
  assert.equal(q.members.find(m=>m.objectId==='B3').status,'missing-preview-geometry');assert.equal(q.members.find(m=>m.objectId==='B4').status,'blocked-ifc-material');
  assert.equal(q.members.find(m=>m.objectId==='B2').childIds.length,2);assert.equal(q.members.find(m=>m.objectId==='B2').barIds.length,4);
  assert.equal(await hashJSON(workspace.project),before);assert.equal(q.binding.projectSHA256,before);assert.equal(await hashJSON(q.binding),q.bindingSHA256);
  for(const k of ['engineeringApproved','readyForConstruction','quantityRelease','physicalBIMWriteback','fullLengthVerified','regulatoryComplianceChecked'])assert.equal(q[k],false);
  const f=q.files.find(f=>f.name.endsWith('.ifc'));assert.equal(await sha256(f.content),f.sha256);
  assert.equal((f.content.match(/=IFCREINFORCINGBAR\(/g)||[]).length,44);assert.equal((f.content.match(/=IFCRELASSIGNSTOPRODUCT\(/g)||[]).length,44);
  const received=importBIMIFC(f.content);assert.equal(received.validation.status,'passed');assert.equal(await hashJSON(received.project),q.binding.reviewModelSHA256);
  const bars=received.project.bim.elements.filter(e=>e.category==='rebar');assert.equal(bars.length,44);assert.equal(await hashJSON(bars),q.binding.candidatesSHA256);
  for(const m of q.members){const host=workspace.project.bim.elements.find(e=>e.id===m.objectId);for(const barId of m.barIds){const b=bars.find(e=>e.id===barId);assert.equal(b.levelId,host.levelId);assert.equal(b.materialId,'STEEL-REVIEW');assert.equal(b.properties.find(p=>p.name==='HostId').value,host.id);assert.equal(b.properties.find(p=>p.name==='QuantityEligible').value,false);assert.equal(b.geometry.section,'circle');close(b.geometry.diameter,diameter/1000);const norm=v=>Math.hypot(...v);close(norm(b.geometry.end.map((x,i)=>x-b.geometry.start[i])),norm(host.geometry.end.map((x,i)=>x-host.geometry.start[i]))-.08);}}
  const first=bars[0],edited=applyBimCommands(received.project,[{op:'update',collection:'elements',id:first.id,changes:{name:'Synthetic editable review bar'}}],{expectedRevision:received.project.revision});
  const reopened=importBIMIFC(exportBIMIFC(edited,{createdAt:'2000-01-01T00:00:00.000Z'}));assert.equal(reopened.validation.status,'passed');assert.equal(reopened.project.bim.elements.find(e=>e.id===first.id).name,'Synthetic editable review bar');
  const forged=f.content.replace(/(=IFCREINFORCINGBAR\([^\n]+),\.NOTDEFINED\.,\$\);/,'$1,.MAIN.,$);');assert.notEqual(forged,f.content);assert.equal(importBIMIFC(forged).validation.status,'rejected');
  if(previous)await assert.rejects(()=>run(previous),/Stale/);previous=all;
  await assert.rejects(()=>run(all,[...materials,materials[0]]),/Duplicate/);
  if(process.env.TA_BIAXIAL_IFC_DIR){const dir=join(process.env.TA_BIAXIAL_IFC_DIR,String(revision));await mkdir(dir,{recursive:true});for(const v of q.files)await writeFile(join(dir,v.name),v.content);}
  console.log('Biaxial IFC review evidence',JSON.stringify({revision,counts:q.counts,ifcBytes:Buffer.byteLength(f.content),entities:received.validation.entities,sha256:f.sha256,bindingSHA256:q.bindingSHA256,reviewModelSHA256:q.binding.reviewModelSHA256}));
 }
});

import {buildFloorBiaxialUnifiedReview} from '../../dist/core/structural-detailing/rc-floor-biaxial-unified-review.js';
test('four-storey unified review binds actual CAD and IFC to one revision with isolated omissions',async()=>{
 let previous;
 for(const [height,revision,span,diameter] of [[3,1,4,20],[3.2,2,5,16]]){
  const {workspace,review,engineering,assignment}=await fixture(height,revision,span,diameter,true);
  engineering.loadCases[0].memberLoads[0].forcePerLength=[100,200,-1000];
  const r=await runReviewedFloorFrame(workspace,review,engineering),expectedCalculationSHA256=await hashJSON(r.calculation),before=await hashJSON(workspace.project);
  const all=r.audit.members.map(m=>({...structuredClone(assignment),memberId:m.id,objectId:m.objectId,expectedCalculationSHA256}));delete all.find(a=>a.objectId==='B3').geometry;
  const materials=all.filter(a=>a.objectId!=='B4').map(a=>({objectId:a.objectId,materialId:'STEEL-REVIEW',source:'Explicit synthetic steel only'}));
  const run=(a=all,s=materials)=>buildFloorBiaxialUnifiedReview(workspace,review,engineering,a,s),q=await run();
  assert.equal(q.counts.sourceMembers,13);assert.equal(q.counts.editableMembers,12);assert.equal(q.counts.ifcMembers,11);assert.equal(q.counts.bars,44);assert.equal(q.counts.stations,q.counts.witnessStations);
  assert.equal(q.members.find(m=>m.objectId==='B3').ifcStatus,'missing-preview-geometry');const b4=q.members.find(m=>m.objectId==='B4');assert.equal(b4.ifcStatus,'blocked-ifc-material');assert.equal(b4.editableGeometry,true);assert.deepEqual(b4.ifcBarIds,[]);
  const b2=q.members.find(m=>m.objectId==='B2');assert.equal(b2.childIds.length,2);assert.equal(b2.ifcBarIds.length,4);assert.equal(new Set(q.members.flatMap(m=>m.ifcBarIds)).size,44);
  assert.equal(await hashJSON(workspace.project),before);assert.equal(q.binding.projectSHA256,before);assert.equal(q.binding.sourceRevision,revision);assert.equal(q.binding.sourceCalculationSHA256,expectedCalculationSHA256);assert.equal(await hashJSON(q.binding),q.bindingSHA256);assert.equal(await hashJSON(q.members),q.binding.membersSHA256);assert.equal(await hashJSON(q.fileRefs),q.binding.filesSHA256);
  for(const k of ['fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease','physicalBIMWriteback'])assert.equal(q[k],false);
  const files=new Map(q.files.map(f=>[f.name,f]));assert.equal(q.files.length,q.counts.files+1);for(const f of q.files)assert.equal(await sha256(f.content),f.sha256);for(const f of q.fileRefs)assert.equal(files.get(f.name).sha256,f.sha256);
  const cad=JSON.parse(files.get('review/review-package-index.json').content),ifc=JSON.parse(files.get('ifc/structural-rebar-review-index.json').content);assert.equal(cad.bindingSHA256,q.binding.reviewPackageBindingSHA256);assert.equal(ifc.bindingSHA256,q.binding.ifcBindingSHA256);assert.equal(cad.binding.previewBindingSHA256,ifc.binding.previewBindingSHA256);assert.equal((files.get('ifc/structural-rebar-review.ifc').content.match(/=IFCREINFORCINGBAR\(/g)||[]).length,44);
  for(const m of q.members)for(const f of [...m.memberDrawings,m.sectionSheet,m.spatialSheet])assert.equal(files.get('review/'+f.name).sha256,f.sha256);
  if(previous)await assert.rejects(()=>run(previous),/Stale/);previous=all;
  if(process.env.TA_UNIFIED_REVIEW_DIR){for(const f of q.files){const path=join(process.env.TA_UNIFIED_REVIEW_DIR,String(revision),f.name);await mkdir(join(path,'..'),{recursive:true});await writeFile(path,f.content);}}
  console.log('Unified review evidence',JSON.stringify({revision,counts:q.counts,bindingSHA256:q.bindingSHA256,calculationBindingSHA256:q.binding.calculationBindingSHA256}));
 }
});
