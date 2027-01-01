import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {runPreparedBimBuildingCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
import {replayBimEquipmentGravity} from '../../dist/core/structural/bim-equipment-gravity.js';
import {replayBimEquipmentFrameFromFreshGravity} from '../../dist/core/structural-detailing/bim-equipment-frame-replay.js';
const src='Independent synthetic fixture, not an engineering condition';
// Two different fully fixed-base two-storey buildings with explicit coupled slabs.
async function fixture({bays,width,depth,height,mass}){
 const project=createBimDemoProject({id:'SYN-GRAVITY-'+bays}),template=project.bim.elements.find(o=>o.category==='column');
 project.bim.elements=[];project.bim.assignments=[];project.walls=[];project.openings=[];project.spaces=[];project.levels[1].elevation=height;project.levels.forEach(l=>{l.height=height;l.slabThickness=.25;});
 project.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]};
 const members=[],nodes=[],plates=[],walls=[],nid=(x,y,z)=>`N${x}-${y}-${z}`,L=bays*width,B=bays+1;
 project.bim.authoring.nodes=[{id:'W-A',name:'A',buildingId:project.buildings[0].id,x:0,y:0},{id:'W-B',name:'B',buildingId:project.buildings[0].id,x:L,y:0}];
 const elem=(id,category,levelId,geometry,properties=[])=>project.bim.elements.push({...structuredClone(template),id,name:id,category,typeId:'TYPE-'+category.toUpperCase(),levelId,geometry,properties});
 const member=(id,category,levelId,a,b,from,to,localY)=>{elem('O-'+id,category,levelId,{kind:'segment',start:a,end:b,section:'rectangle',width:.4,height:.25,wallThickness:0});members.push({id,objectId:'O-'+id,from,to,localY,orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S'});};
 for(let z=0;z<3;z++)for(let y=0;y<2;y++)for(let x=0;x<B;x++)nodes.push({id:nid(x,y,z),restraints:Array(6).fill(z===0),supportSource:src});
 for(let z=1;z<=2;z++){
  const levelId=project.levels[z-1].id;
  for(let x=0;x<B;x++)nodes.push({id:`WT${x}-${z}`,restraints:Array(6).fill(false),supportSource:src});
  for(let y=0;y<2;y++)for(let x=0;x<B;x++){
   const a=[width*x,depth*y,0],b=[width*x,depth*y,height],id=`C${x}-${y}-${z}`;
   if(y===0){const top=[width*x,0,height-.25];member(id,'column',levelId,a,top,nid(x,y,z-1),`WT${x}-${z}`,[1,0,0]);member(id+'-stub','column',levelId,top,b,`WT${x}-${z}`,nid(x,y,z),[1,0,0]);}
   else member(id,'column',levelId,a,b,nid(x,y,z-1),nid(x,y,z),[1,0,0]);
   if(x)member(`BX${x}-${y}-${z}`,'beam',levelId,[width*(x-1),depth*y,height],b,nid(x-1,y,z),nid(x,y,z),[0,1,0]);
   if(y)member(`BY${x}-${y}-${z}`,'beam',levelId,[width*x,0,height],b,nid(x,0,z),nid(x,y,z),[-1,0,0]);
  }
  const objectId='SLAB-'+z;elem(objectId,'slab',levelId,{kind:'extrusion',profile:[[0,0],[L,0],[L,depth],[0,depth]],holes:[],z:height-.075,height:.15});
  const gridX=Array.from({length:B},(_,x)=>x/bays),gridY=[0,1],nodeConditions=[],connections=[];
  for(let y=0;y<2;y++)for(let x=0;x<B;x++){const id=`N${x}:${y}`;nodeConditions.push({id,fixed:[false,false,false],supportSource:src});connections.push({surfaceNodeId:id,frameNodeId:nid(x,y,z),source:src});}
  plates.push({id:'P'+z,objectId,source:src,connections,parameters:{gridX,gridY,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions,cellLoads:Array.from({length:bays},(_,x)=>({id:`E${x}:0`,pressurePa:1000,source:src}))}});
  const wallId='WALL-'+z,wn=[],wc=[];
  project.bim.authoring.walls.push({id:wallId,name:wallId,levelId,startNodeId:'W-A',endNodeId:'W-B',thickness:.15,heightMode:'fixed',height:height-.25,materialId:'MAT-CONCRETE',kind:'internal'});
  for(let j=0;j<2;j++)for(let i=0;i<B;i++){const id=`W${i}:${j}`;wn.push({id,fixed:[z===1&&j===0,z===1&&j===0],force:[0,0],supportSource:src,loadSource:src});wc.push({surfaceNodeId:id,frameNodeId:j===0?nid(i,0,z-1):`WT${i}-${z}`,source:src});}
  walls.push({id:'W'+z,objectId:wallId,source:src,connections:wc,parameters:{subdivisionsU:bays,subdivisionsV:1,EPa:30e9,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes:wn,openingSources:[]}});
 }
 const objectId='PIPE',a=nid(0,1,2),b=nid(bays,1,2),mounts=[a,b].map(frameNodeId=>({frameNodeId,supportObjectId:'SLAB-2',source:src}));
 elem(objectId,'pipe',project.levels[1].id,{kind:'segment',start:[0,depth,height],end:[L,depth,height],section:'circle',diameter:.1,wallThickness:.003},[{set:'TensorArchitectMassMount',name:'AttachmentsJSON',type:'text',value:JSON.stringify(mounts)}]);
 const normalized=normalizeBuildingProject(project),sha=await hashJSON(normalized);
 const g={project:normalized,expectedProjectSHA256:sha,partialScopeSource:src,frame:{modelId:'F-G',basis:{source:src},memberAssignments:members,nodeConditions:nodes,materials:[{id:'M',E:30e9,G:12.5e9,density:2400,source:src}],sections:[{id:'S',A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source:src}],loadCases:[{id:'G',source:src,nodalLoads:nodes.filter(n=>!n.restraints[0]&&n.id.startsWith('N')).map(n=>({nodeId:n.id,forces:[0,0,-500],moments:[0,0,0]}))}]},plates,walls,footings:[]};
 const input={expectedProjectSHA256:sha,cases:[{id:'G',source:src,input:g}],combinations:['C','U'].map(id=>({id,source:src,factors:[{caseId:'G',factor:1}]}))};
 const base=await runPreparedBimBuildingCombinations(input);assert.equal(base.report.status,'candidate-combinations-solved',JSON.stringify(base.report.gaps));
 const raw={combinationInput:input,expectedCombinationReportSHA256:base.reportSHA256,mass:{sourceModelSHA256:sha,sourceRevision:normalized.revision,entries:[{objectId,massKg:mass,source:src,attachments:[{nodeId:a,massKg:mass*.4},{nodeId:b,massKg:mass*.6}]}]},gravityAccelerationMPerS2:9.81,gravitySource:src,baselineExclusions:[{objectId,source:src}],caseId:'PIPE-WEIGHT',factors:[{combinationId:'C',factor:1.2,source:src},{combinationId:'U',factor:0,source:src}]};
 return {raw,base,L,depth,memberCount:members.length};
}
for(const cfg of [{bays:1,width:2,depth:3,height:3,mass:1000},{bays:2,width:3,depth:4,height:3.2,mass:730}])test('explicit BIM equipment gravity whole-building replay '+cfg.bays,async()=>{
 const {raw,base,L,depth,memberCount}=await fixture(cfg),snapshot=structuredClone(raw),out=await replayBimEquipmentGravity(raw);
 assert.equal(out.report.status,'candidate-gravity-replayed',JSON.stringify(out.report.gaps));assert.equal(out.report.engineeringApproved,false);assert.equal(out.reportSHA256,await hashJSON(JSON.parse(out.files['equipment-gravity-replay.json'])));assert.deepEqual(raw,snapshot);
 const origin=raw.combinationInput.cases[0].input.project.buildings[0],w=cfg.mass*9.81,expected=[0,0,-w,-(origin.y+depth)*w,(origin.x+L*.6)*w,0];
 assert.ok(expected.every((v,i)=>Math.abs(v-out.report.primitiveAppliedWrench[i])<1e-8));
 const before=base.report.independentWrenchAudits[0],after=out.combinationReport.independentWrenchAudits[0];
 const diffs=[...after.appliedForceN.map((v,i)=>v-before.appliedForceN[i]),...after.appliedMomentNm.map((v,i)=>v-before.appliedMomentNm[i])];
 assert.ok(diffs.every((v,i)=>Math.abs(v-expected[i]*1.2)<1e-6));assert.ok(Math.abs(after.reactionForceN[2]-before.reactionForceN[2]-w*1.2)<1e-6);assert.ok(Math.max(after.relativeForceError,after.relativeMomentError)<1e-8);
 const old=base.report.combinations.results[1].result,newer=out.combinationReport.combinations.results[1].result;assert.deepEqual(old.frameNodes,newer.frameNodes);assert.deepEqual(old.frameMembers,newer.frameMembers);assert.notDeepEqual(base.report.combinations.results[0].result.frameMembers,out.combinationReport.combinations.results[0].result.frameMembers);
 await assert.rejects(()=>replayBimEquipmentGravity({...raw,baselineExclusions:[]}),/exclusion coverage/);
 await assert.rejects(()=>replayBimEquipmentGravity({...raw,expectedCombinationReportSHA256:'0'.repeat(64)}),/Stale baseline/);
 await assert.rejects(()=>replayBimEquipmentGravity({...raw,combinationInput:out.combinationInput,expectedCombinationReportSHA256:out.report.revisedReportSHA256,caseId:'OTHER'}),/Existing explicit equipment gravity/);
 const wrong=structuredClone(raw);wrong.mass.entries[0].attachments[1].nodeId='N0-1-1';await assert.rejects(()=>replayBimEquipmentGravity(wrong),/mount coverage differs/);
 console.log('EQUIPMENT_GRAVITY',JSON.stringify({bays:cfg.bays,memberCount,massKg:cfg.mass,forceDeltaN:after.reactionForceN[2]-before.reactionForceN[2],expectedDeltaN:w*1.2,maxResidual:Math.max(after.relativeForceError,after.relativeMomentError),wrenchDelta:diffs,zeroFactorUnchanged:true}));
});

for(const cfg of [{bays:1,width:2,depth:3,height:3,mass:1000},{bays:2,width:3,depth:4,height:3.2,mass:730}])test('explicit BIM equipment gravity successful reroute '+cfg.bays,async()=>{
 const {raw,depth,memberCount}=await fixture(cfg),snapshot=structuredClone(raw),before=await replayBimEquipmentGravity(raw);
 const next=structuredClone(raw),p=next.combinationInput.cases[0].input.project,pipe=p.bim.elements.find(o=>o.id==='PIPE');
 p.revision++;pipe.geometry.start[1]=0;pipe.geometry.end[1]=0;
 const mounts=JSON.parse(pipe.properties[0].value).map(m=>({...m,frameNodeId:m.frameNodeId.replace('-1-2','-0-2')}));
 pipe.properties[0].value=JSON.stringify(mounts);
 const revised=normalizeBuildingProject(p),sha=await hashJSON(revised);
 next.combinationInput.expectedProjectSHA256=sha;
 for(const c of next.combinationInput.cases){c.input.project=revised;c.input.expectedProjectSHA256=sha;}
 const base=await runPreparedBimBuildingCombinations(next.combinationInput);
 await assert.rejects(()=>replayBimEquipmentGravity(next),/Stale baseline/);
 next.expectedCombinationReportSHA256=base.reportSHA256;
 await assert.rejects(()=>replayBimEquipmentGravity(next),/source|revision|digest|stale/i);
 next.mass.sourceModelSHA256=sha;next.mass.sourceRevision=revised.revision;
 await assert.rejects(()=>replayBimEquipmentGravity(next),/mount coverage differs/);
 next.mass.entries[0].attachments.forEach((a,i)=>{a.nodeId=mounts[i].frameNodeId;});
 const after=await replayBimEquipmentGravity(next);
 assert.equal(after.report.status,'candidate-gravity-replayed');assert.notEqual(before.reportSHA256,after.reportSHA256);
 assert.equal(after.report.sourceRevision,revised.revision);assert.equal(after.report.projectSHA256,sha);
 assert.deepEqual(raw,snapshot);assert.deepEqual(after.report.attachments.map(a=>a.frameNodeId),mounts.map(m=>m.frameNodeId));
 const b=before.combinationReport.independentWrenchAudits[0],a=after.combinationReport.independentWrenchAudits[0];
 const momentDelta=a.appliedMomentNm[0]-b.appliedMomentNm[0],expected=cfg.mass*9.81*depth*1.2;
 assert.ok(Math.abs(momentDelta-expected)<1e-6);assert.ok(a.appliedForceN.every((v,i)=>Math.abs(v-b.appliedForceN[i])<1e-6));
 assert.ok(Math.abs(a.appliedMomentNm[1]-b.appliedMomentNm[1])<1e-6);assert.ok(Math.abs(a.appliedMomentNm[2]-b.appliedMomentNm[2])<1e-6);
 assert.ok(Math.abs(a.reactionForceN[2]-b.reactionForceN[2])<1e-6);assert.ok(Math.max(a.relativeForceError,a.relativeMomentError)<1e-8);
 const old=before.combinationReport.combinations.results,newer=after.combinationReport.combinations.results;
 assert.equal(newer[0].result.frameMembers.length,memberCount);assert.notDeepEqual(old[0].result.frameMembers,newer[0].result.frameMembers);
 assert.deepEqual(old[1].result.frameNodes,newer[1].result.frameNodes);assert.deepEqual(old[1].result.frameMembers,newer[1].result.frameMembers);
 console.log('EQUIPMENT_GRAVITY_REROUTE',JSON.stringify({bays:cfg.bays,memberCount,massKg:cfg.mass,routeShiftM:depth,momentDeltaNm:momentDelta,expectedMomentDeltaNm:expected,forceDeltaN:a.reactionForceN[2]-b.reactionForceN[2],maxResidual:Math.max(a.relativeForceError,a.relativeMomentError),zeroFactorUnchanged:true,staleRejections:3}));
});


import {replayBimEquipmentCoupled} from '../../dist/core/structural/bim-equipment-coupled-replay.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,mass:1000},{bays:2,width:3,depth:4,height:3.2,mass:730}])test('joint equipment gravity and modal replay '+cfg.bays,async()=>{
 const {raw,base,memberCount}=await fixture(cfg),model=base.report.combinations.results[0].request.model;
 const settings={caseId:'C',source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src})),spectrumReview:{direction:'X',minimumModeledMassRatio:.01,spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:src,dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:1},{period:100,acceleration:1}]},driftPairs:[{id:'D',lowerNodeId:'N0-1-1',upperNodeId:'N0-1-2',source:src}]}};
 const input={gravity:raw,modalReview:settings},snapshot=structuredClone(input),before=await replayBimEquipmentCoupled(input);
 const revised=structuredClone(raw),p=revised.combinationInput.cases[0].input.project,pipe=p.bim.elements.find(o=>o.id==='PIPE');p.revision++;pipe.geometry.start[1]=0;pipe.geometry.end[1]=0;
 const mounts=JSON.parse(pipe.properties[0].value).map(m=>({...m,frameNodeId:m.frameNodeId.replace('-1-2','-0-2')}));pipe.properties[0].value=JSON.stringify(mounts);
 const n=normalizeBuildingProject(p),sha=await hashJSON(n);revised.combinationInput.expectedProjectSHA256=sha;for(const c of revised.combinationInput.cases){c.input.project=n;c.input.expectedProjectSHA256=sha;}
 revised.expectedCombinationReportSHA256=(await runPreparedBimBuildingCombinations(revised.combinationInput)).reportSHA256;
 await assert.rejects(()=>replayBimEquipmentCoupled({gravity:revised,modalReview:settings}),/stale|source|revision|digest/i);
 revised.mass.sourceModelSHA256=sha;revised.mass.sourceRevision=n.revision;revised.mass.entries[0].attachments.forEach((a,i)=>{a.nodeId=mounts[i].frameNodeId;});
 const after=await replayBimEquipmentCoupled({gravity:revised,modalReview:settings});
 for(const v of [before,after]){assert.equal(v.report.status,'candidate-coupled-replayed');assert.equal(v.report.engineeringApproved,false);assert.equal(v.reportSHA256,await hashJSON(JSON.parse(v.files['equipment-coupled-replay.json'])));assert.equal(v.modalReport.modal.result.additionalNodalMass.totalKg,cfg.mass);assert.equal(v.report.attachments.reduce((s,a)=>s+a.massKg,0),cfg.mass);assert.equal(v.report.combinationReportSHA256,v.modalReport.combinationReportSHA256);assert.equal(v.combinationReport.combinations.results[0].result.frameMembers.length,memberCount);assert.ok(v.modalReport.modal.spectrumReview.driftPairs[0].peakDriftRatio>0);}
 const b=before.combinationReport.independentWrenchAudits[0],a=after.combinationReport.independentWrenchAudits[0],delta=a.appliedMomentNm[0]-b.appliedMomentNm[0];assert.ok(Math.abs(delta-cfg.mass*9.81*cfg.depth*1.2)<1e-6);assert.ok(Math.abs(a.reactionForceN[2]-b.reactionForceN[2])<1e-6);assert.ok(Math.max(a.relativeForceError,a.relativeMomentError,b.relativeForceError,b.relativeMomentError)<1e-8);
 assert.notDeepEqual(before.report.attachments,after.report.attachments);assert.notEqual(before.reportSHA256,after.reportSHA256);assert.deepEqual(input,snapshot);
 assert.deepEqual(before.combinationReport.combinations.results[1].result.frameMembers,after.combinationReport.combinations.results[1].result.frameMembers);
 await assert.rejects(()=>replayBimEquipmentCoupled({gravity:raw,modalReview:{...settings,additionalNodalMass:raw.mass}}),/additionalNodalMass/);
 await assert.rejects(()=>replayBimEquipmentCoupled({gravity:raw,modalReview:{...settings,caseId:'U'}}),/nonzero/);
 console.log('COUPLED_EQUIPMENT',JSON.stringify({bays:cfg.bays,massKg:cfg.mass,memberCount,deltaMomentNm:delta,residual:Math.max(a.relativeForceError,a.relativeMomentError,b.relativeForceError,b.relativeMomentError),frequencyBefore:before.modalReport.modal.result.modes[0].frequencyHz,frequencyAfter:after.modalReport.modal.result.modes[0].frequencyHz,driftBefore:before.modalReport.modal.spectrumReview.driftPairs[0].peakDriftRatio,driftAfter:after.modalReport.modal.spectrumReview.driftPairs[0].peakDriftRatio}));
});

for(const cfg of [{bays:1,width:2,depth:3,height:3,mass:1000},{bays:2,width:3,depth:4,height:3.2,mass:730}])test('fresh equipment gravity to frame section witnesses '+cfg.bays,async()=>{
 const {raw,base,memberCount}=await fixture(cfg),out=await replayBimEquipmentGravity(raw);
 assert.equal(out.report.status,'candidate-gravity-replayed');
 const section={widthMm:400,depthMm:250,patches:[-140,140].flatMap((x,i)=>[-65,65].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
 const members=out.combinationReport.combinationRequest.cases[0].request.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const input={expectedGravityReportSHA256:out.reportSHA256,members},result=await replayBimEquipmentFrameFromFreshGravity(out,input);
 assert.equal(result.report.memberCount,memberCount);assert.equal(result.report.omittedMemberIds.length,0);assert.equal(result.report.engineeringApproved,false);
 assert.equal(result.report.frameReplaySHA256,await hashJSON(result.replay));
 const loaded=out.combinationReport.combinations.results.find(v=>v.id==='C'),unloaded=out.combinationReport.combinations.results.find(v=>v.id==='U');
 const original=base.report.combinations.results.find(v=>v.id==='U');assert.deepEqual(unloaded.result.frameMembers,original.result.frameMembers);
 for(const m of result.replay.members)for(const a of m.actions){const c=a.caseId==='C'?loaded:unloaded,v=c.result.frameMembers.find(q=>q.id===m.memberId).localEndForces;assert.equal(a.frameActionsSI.N,a.station==='end-i'?-v[0]:v[6]);}
 const delta=out.combinationReport.independentWrenchAudits[0].reactionForceN[2]-base.report.independentWrenchAudits[0].reactionForceN[2];assert.ok(Math.abs(delta-cfg.mass*9.81*1.2)<1e-6);
 await assert.rejects(()=>replayBimEquipmentFrameFromFreshGravity(structuredClone(out),input),/fresh equipment gravity receipt/);
 await assert.rejects(()=>replayBimEquipmentFrameFromFreshGravity(out,{...input,expectedGravityReportSHA256:'0'.repeat(64)}),/Stale equipment/);
 out.report.attachments[0].weightN+=1;await assert.rejects(()=>replayBimEquipmentFrameFromFreshGravity(out,input),/fresh equipment gravity receipt/);
 console.log('EQUIPMENT_FRAME',JSON.stringify({bays:cfg.bays,members:memberCount,actions:result.replay.members.reduce((n,m)=>n+m.actions.length,0),unproven:result.report.unproven.length,delta,zeroFactorUnchanged:true}));
});

import {buildBimEquipmentCageNativeStraight,verifyBimEquipmentCageNativeStraight} from '../../dist/core/structural-detailing/rc-bim-cage-native-straight.js';
import {bimQuantities} from '../../dist/core/bim-model.js';
import {importBIMIFC} from '../../dist/core/bim-exchange.js';
import {buildBimEquipmentRcCageReference,verifyBimEquipmentRcCageReference} from '../../dist/core/structural-detailing/rc-bim-cage-reference.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,mass:1000},{bays:2,width:3,depth:4,height:3.2,mass:730}])test('fresh equipment gravity to BIM cage reference '+cfg.bays,async()=>{
 const {raw,base,memberCount}=await fixture(cfg),out=await replayBimEquipmentGravity(raw);
 const section={widthMm:400,depthMm:250,patches:[-140,140].flatMap((x,i)=>[-65,65].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
 const frame=out.combinationReport.combinationRequest.cases[0].request.model.frame,sectionSHA256=await hashJSON(section);
 const members=frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const hoopMembers=frame.members.map(m=>{const a=frame.nodes.find(n=>n.id===m.from).position,b=frame.nodes.find(n=>n.id===m.to).position,L=Math.round(Math.hypot(...a.map((v,i)=>v-b[i]))*1e6);return {memberId:m.id,objectId:m.objectId,sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:16,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:300,source:src},truss:{leverArmXmm:180,leverArmYmm:300,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:10000,firstCenterUm:40000,lastCenterUm:L-40000,source:src},candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P150',maximumPitchUm:150000,source:src}]};});
 const assignments=members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256,bars:section.patches.map(p=>({id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:Math.sqrt(4*p.widthMm*p.depthMm/Math.PI)})),geometry:{sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:8,geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:1}));
 const input={frameInput:{expectedGravityReportSHA256:out.reportSHA256,members},hoopMembers,assignments};
 const before=structuredClone(input),pkg=await buildBimEquipmentRcCageReference(out,input);assert.deepEqual(input,before);
 assert.equal(pkg.report.coverage.length,memberCount);assert.equal(pkg.report.gravityReportSHA256,out.reportSHA256);assert.equal(pkg.report.quantityRelease,false);assert.equal(pkg.report.engineeringApproved,false);
 const ok=pkg.report.coverage.filter(v=>v.status==='nominal-cage-reference');assert.equal(ok.length,memberCount,JSON.stringify(pkg.report.coverage));
 assert.equal(await hashJSON(pkg.manifest),pkg.manifestSHA256);assert.equal(await hashJSON(pkg.report),pkg.manifest.reportSHA256);assert.ok(pkg.files['equipment-frame-actions.csv']);
 let bars=0,rings=0,mass=0;
 for(const v of ok){const g=JSON.parse(pkg.files[v.files.find(n=>n.endsWith('/geometry.json'))]),b=JSON.parse(pkg.files[v.files.find(n=>n.endsWith('/binding.json'))]);assert.equal(b.binding.gravityReportSHA256,out.reportSHA256);assert.equal(await hashJSON(b.binding),v.bindingSHA256);assert.equal(await hashJSON(g),b.binding.geometrySHA256);assert.equal(v.files.filter(n=>n.endsWith('.dxf')).length,2);const straight=g.longitudinal.solids.reduce((s,q)=>s+Math.PI*q.diameterMm**2/4*q.lengthMm*7850/1e9,0);const ring=g.transverse.schedule.reduce((s,q)=>s+Math.PI*q.diameterMm**2/4*q.nominalLengthMm*7850/1e9,0);assert.ok(Math.abs(v.nominalCageMassKg-straight-ring)<1e-8);bars+=g.longitudinal.solids.length;rings+=g.transverse.rings.length;mass+=v.nominalCageMassKg;}
 for(const v of pkg.report.coverage.filter(v=>v.status!=='nominal-cage-reference'))assert.equal(v.nominalCageMassKg,null);
 const missing=await buildBimEquipmentRcCageReference(out,{...input,assignments:assignments.filter(a=>a.memberId!==ok[0].memberId)});assert.equal(missing.report.coverage.find(v=>v.memberId===ok[0].memberId).nominalCageMassKg,null);for(const v of ok.slice(1))assert.equal(missing.report.coverage.find(q=>q.memberId===v.memberId).bindingSHA256,v.bindingSHA256);
 await assert.rejects(()=>buildBimEquipmentRcCageReference(structuredClone(out),input),/fresh equipment gravity receipt/);
 await assert.rejects(()=>buildBimEquipmentRcCageReference(out,{...input,frameInput:{...input.frameInput,expectedGravityReportSHA256:'0'.repeat(64)}}),/Stale equipment/);
 const verified=await verifyBimEquipmentRcCageReference(out,input,pkg,pkg.manifestSHA256);assert.equal(verified.fileCount,Object.keys(pkg.files).length);
 const edited=structuredClone(pkg);edited.files[ok[0].files.find(n=>n.endsWith('.dxf'))]+='tamper';await assert.rejects(()=>verifyBimEquipmentRcCageReference(out,input,edited,pkg.manifestSHA256),/file mismatch/);
 const revised=structuredClone(raw),project=revised.combinationInput.cases[0].input.project;project.revision++;
 const normalized=normalizeBuildingProject(project),sha=await hashJSON(normalized);revised.combinationInput.expectedProjectSHA256=sha;for(const c of revised.combinationInput.cases){c.input.project=normalized;c.input.expectedProjectSHA256=sha;}
 revised.expectedCombinationReportSHA256=(await runPreparedBimBuildingCombinations(revised.combinationInput)).reportSHA256;revised.mass.sourceRevision=normalized.revision;revised.mass.sourceModelSHA256=sha;revised.mass.entries[0].massKg+=100;revised.mass.entries[0].attachments[0].massKg+=40;revised.mass.entries[0].attachments[1].massKg+=60;
 const newGravity=await replayBimEquipmentGravity(revised),newInput={...input,frameInput:{...input.frameInput,expectedGravityReportSHA256:newGravity.reportSHA256}};
 const changed=await buildBimEquipmentRcCageReference(newGravity,newInput);assert.notEqual(changed.manifestSHA256,pkg.manifestSHA256);assert.equal(changed.report.sourceRevision,normalized.revision);assert.equal(changed.report.coverage.filter(v=>v.status==='nominal-cage-reference').length,memberCount);
 const extra=newGravity.combinationReport.independentWrenchAudits[0].reactionForceN[2]-out.combinationReport.independentWrenchAudits[0].reactionForceN[2];assert.ok(Math.abs(extra-100*9.81*1.2)<1e-6);
 assert.deepEqual(newGravity.combinationReport.combinations.results[1].result.frameMembers,out.combinationReport.combinations.results[1].result.frameMembers);
 await assert.rejects(()=>verifyBimEquipmentRcCageReference(newGravity,newInput,pkg,pkg.manifestSHA256),/Stale or changed equipment cage replay/);
 const materials=members.map((m,i)=>({memberId:m.memberId,objectId:m.objectId,materialId:'MAT-STEEL',idPrefix:'SYN-BAR-'+i,source:src}));
 const nativeInput={cageRequest:input,cageReference:pkg,expectedCageManifestSHA256:pkg.manifestSHA256,materials,createdAt:'2027-01-01T00:00:00Z'};
 const native=await buildBimEquipmentCageNativeStraight(out,nativeInput);
 assert.equal(native.report.gravityReportSHA256,out.reportSHA256);assert.equal(native.report.bars.length,bars,JSON.stringify(native.report.coverage));assert.equal(native.report.quantityRelease,false);
 assert.equal(native.report.coverage.reduce((sum,v)=>sum+v.unexportedRingCount,0),rings);
 const read=importBIMIFC(native.files['candidate-model.ifc']);assert.equal(read.validation.status,'passed');assert.equal(await hashJSON(read.project),native.report.generatedProjectSHA256);
 const quantities=bimQuantities(read.project,{objectIds:native.report.bars.map(b=>b.id)});assert.equal(quantities.totals.physicalCount,0);assert.equal(quantities.totals.knownMass,0);
 for(const b of native.report.bars){assert.ok(Math.abs(b.massKg-Math.PI*b.diameterM**2/4*b.lengthM*7850)<1e-8);}
 const missingNative=await buildBimEquipmentCageNativeStraight(out,{...nativeInput,materials:materials.slice(1)});assert.equal(missingNative.report.coverage[0].status,'missing-native-material-mapping');assert.equal(missingNative.report.coverage[0].nominalStraightMassKg,null);assert.deepEqual(missingNative.report.bars,native.report.bars.filter(b=>b.memberId!==members[0].memberId));
 const receipt=await verifyBimEquipmentCageNativeStraight(out,nativeInput,native,native.manifestSHA256);assert.equal(receipt.exportedStraightCount,bars);
 const badNative=structuredClone(native);badNative.files['candidate-model.ifc']+='tamper';await assert.rejects(()=>verifyBimEquipmentCageNativeStraight(out,nativeInput,badNative,native.manifestSHA256),/file mismatch/);
 const newNativeInput={...nativeInput,cageRequest:newInput,cageReference:changed,expectedCageManifestSHA256:changed.manifestSHA256};
 const newNative=await buildBimEquipmentCageNativeStraight(newGravity,newNativeInput);assert.equal(newNative.report.bars.length,bars);assert.notEqual(newNative.manifestSHA256,native.manifestSHA256);
 await assert.rejects(()=>verifyBimEquipmentCageNativeStraight(newGravity,newNativeInput,native,native.manifestSHA256),/Stale or changed equipment native straight replay/);
 console.log('EQUIPMENT_NATIVE_STRAIGHT',JSON.stringify({bays:cfg.bays,exported:native.report.bars.length,unexportedRings:rings,nominalMassKg:native.report.bars.reduce((s,b)=>s+b.massKg,0),physicalCount:quantities.totals.physicalCount,unchanged:missingNative.report.bars.length,ifcBytes:Buffer.byteLength(native.files['candidate-model.ifc'])}));
 const delta=out.combinationReport.independentWrenchAudits[0].reactionForceN[2]-base.report.independentWrenchAudits[0].reactionForceN[2];assert.ok(Math.abs(delta-cfg.mass*9.81*1.2)<1e-6);
 console.log('EQUIPMENT_CAGE',JSON.stringify({bays:cfg.bays,memberCount,accepted:ok.length,bars,rings,mass,files:Object.keys(pkg.files).length,delta,extra,zeroFactorUnchanged:true,blocked:pkg.report.coverage.filter(v=>v.status!=='nominal-cage-reference').map(v=>({memberId:v.memberId,status:v.status,reason:v.reason}))}));
});

import {replayBimEquipmentOpeningRevision as jointRevision} from '../../dist/core/structural/bim-equipment-opening-revision.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,mass:1000},{bays:2,width:3,depth:4,height:3.2,mass:730}])test('joint authored opening and equipment load revision '+cfg.bays,async()=>{
 const {raw,L,memberCount}=await fixture(cfg),snapshot=structuredClone(raw);
 async function revise(source,openCells,massDelta){
  const out=structuredClone(source),input=out.combinationInput,p=input.cases[0].input.project;
  p.revision++;
  const nx=4*cfg.bays,ny=4,dx=L/nx,dy=(cfg.height-.25)/ny;
  p.bim.authoring.openings=[{id:'SYN-WINDOW',name:'Synthetic window',wallId:'WALL-1',kind:'window',anchor:'start',offset:dx,width:dx*openCells,height:dy,sill:dy,typeId:null,materialId:null}];
  const project=normalizeBuildingProject(p),sha=await hashJSON(project);input.expectedProjectSHA256=sha;
  for(const c of input.cases){c.input.project=project;c.input.expectedProjectSHA256=sha;
   const w=c.input.walls.find(w=>w.objectId==='WALL-1');w.parameters.subdivisionsU=nx;w.parameters.subdivisionsV=ny;w.parameters.nodes=[];w.connections=[];
   w.parameters.openingSources=[{objectId:'SYN-WINDOW',source:src}];
   for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const id=`W${i}:${j}`;w.parameters.nodes.push({id,fixed:[j===0,j===0],force:[0,0],supportSource:src,loadSource:src});
    if(i%4===0&&(j===0||j===ny))w.connections.push({surfaceNodeId:id,frameNodeId:j===0?`N${i/4}-0-0`:`WT${i/4}-1`,source:src});
   }
  }
  out.mass.sourceModelSHA256=sha;out.mass.sourceRevision=project.revision;out.mass.entries[0].massKg+=massDelta;out.mass.entries[0].attachments[0].massKg+=massDelta*.4;out.mass.entries[0].attachments[1].massKg+=massDelta*.6;
  const base=await runPreparedBimBuildingCombinations(input);assert.equal(base.report.status,'candidate-combinations-solved',JSON.stringify(base.report.gaps));out.expectedCombinationReportSHA256=base.reportSHA256;return out;
 }
 const before=await revise(raw,1,0),after=await revise(before,2,100),old=await replayBimEquipmentGravity(before);
 const request={before:{gravity:before},after:{gravity:after},expectedBeforeGravitySHA256:old.reportSHA256},out=await jointRevision(request);
 assert.deepEqual(raw,snapshot);assert.equal(out.report.cases.length,2);assert.equal(out.report.priorResultsReusable,false);assert.equal(out.report.quantityRelease,false);
 const impact=JSON.parse(out.files['opening-revision-impact.json']),expectedArea=L/(4*cfg.bays)*(cfg.height-.25)/4;
 assert.ok(Math.abs(impact.openingChanges[0].areaDeltaM2-expectedArea)<1e-10);
 for(const c of out.report.cases){assert.equal(c.members.length,memberCount);assert.ok(c.members.every(m=>m.reason===null&&m.delta.every((v,i)=>Math.abs(v-(m.after[i]-m.before[i]))<1e-12)));assert.ok(c.members.some(m=>m.delta.some(v=>Math.abs(v)>1e-6)));}
 const b=out.before.combinationReport.independentWrenchAudits[0],a=out.after.combinationReport.independentWrenchAudits[0];
 assert.ok(Math.abs(a.reactionForceN[2]-b.reactionForceN[2]-100*9.81*1.2)<1e-6);assert.ok(Math.max(a.relativeForceError,a.relativeMomentError,b.relativeForceError,b.relativeMomentError)<1e-8);
 await assert.rejects(()=>jointRevision({...request,expectedBeforeGravitySHA256:'0'.repeat(64)}),/Stale previous/);
 const missing=structuredClone(request);missing.after.gravity.combinationInput.cases[0].input.walls[0].parameters.openingSources=[];await assert.rejects(()=>jointRevision(missing),/Stale baseline|blocked|opening source/i);
 const {buildJointOpeningEquipmentCageRevision,verifyJointOpeningEquipmentCageRevision}=await import('../../dist/core/structural-detailing/rc-bim-joint-revision-cage.js');
 async function cageInput(out){
 const section={widthMm:400,depthMm:250,patches:[-140,140].flatMap((x,i)=>[-65,65].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
 const frame=out.combinationReport.combinationRequest.cases[0].request.model.frame,sectionSHA256=await hashJSON(section);
 const members=frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
 const hoopMembers=frame.members.map(m=>{const a=frame.nodes.find(n=>n.id===m.from).position,b=frame.nodes.find(n=>n.id===m.to).position,L=Math.round(Math.hypot(...a.map((v,i)=>v-b[i]))*1e6);return {memberId:m.id,objectId:m.objectId,sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:16,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:300,source:src},truss:{leverArmXmm:180,leverArmYmm:300,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:10000,firstCenterUm:40000,lastCenterUm:L-40000,source:src},candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P150',maximumPitchUm:150000,source:src}]};});
 const assignments=members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256,bars:section.patches.map(p=>({id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:Math.sqrt(4*p.widthMm*p.depthMm/Math.PI)})),geometry:{sideCoverMm:20,startCoverMm:20,endCoverMm:20,minimumGapMm:10,densityKgM3:7850,sides:8,geometrySource:src,densitySource:src,clearanceSource:src},minimumLinkGapMm:1}));
 return {frameInput:{expectedGravityReportSHA256:out.reportSHA256,members},hoopMembers,assignments};
 }
 const beforeCage=await cageInput(out.before),afterCage=await cageInput(out.after);
 const missingId=afterCage.assignments.shift().objectId;
 const cageRequest={jointRequest:request,expectedJointSHA256:out.reportSHA256,beforeCage,afterCage};
 const cageSnapshot=await hashJSON(cageRequest),cage=await buildJointOpeningEquipmentCageRevision(cageRequest);
 const reopened=JSON.parse(JSON.stringify(cage));
 // Persistence may reorder object keys without changing their canonical content.
 const reversedKeys=o=>Object.fromEntries(Object.entries(o).reverse());
 reopened.report=reversedKeys(reopened.report);reopened.report.rows=reopened.report.rows.map(reversedKeys);
 const {receiveJointCageBudgetReview}=await import('../../dist/core/structural-detailing/rc-bim-joint-cage-budget-review.js');
 const budgetReview=await receiveJointCageBudgetReview(cageRequest,reopened,cage.reportSHA256),checked=budgetReview.report.sourceReceipt;
 assert.equal(checked.fileCount,Object.keys(cage.files).length+Object.keys(cage.before.files).length+Object.keys(cage.after.files).length);assert.equal(checked.quantityRelease,false);
 assert.equal(budgetReview.report.rows.length,memberCount*2);
 assert.equal(budgetReview.report.budgetAmount,null);assert.equal(budgetReview.report.physicalAdmission,false);
 assert.equal(budgetReview.reviewSHA256,await hashJSON({report:budgetReview.report,file:budgetReview.file}));
 assert.equal(new Set(budgetReview.report.rows.map(r=>JSON.stringify([r.objectId,r.kind]))).size,memberCount*2);
 for(const r of budgetReview.report.rows){
  assert.equal(r.unit,'kg');assert.equal(r.physicalQuantity,null);assert.equal(r.unitRate,null);assert.equal(r.cost,null);
  for(const side of ['before','after']){
   const v=cage[side].report.coverage.find(v=>v.objectId===r.objectId);
   assert.equal(r[side+'LevelId'],v.levelId);assert.equal(r[side+'BindingSHA256'],v.bindingSHA256??null);
   const g=v.status==='nominal-cage-reference'?JSON.parse(cage[side].files[v.files.find(n=>n.endsWith('/geometry.json'))]):null;
   const expected=!g?null:r.kind==='straight-longitudinal'?g.longitudinal.solids.reduce((s,q)=>s+Math.PI*q.diameterMm**2/4*q.lengthMm*7850/1e9,0):g.transverse.schedule.reduce((s,q)=>s+Math.PI*q.diameterMm**2/4*q.nominalLengthMm*7850/1e9,0);
   if(expected===null)assert.equal(r[side+'NominalKg'],null);else assert.ok(Math.abs(r[side+'NominalKg']-expected)<1e-8);
  }
  if(r.objectId===missingId){assert.equal(r.afterNominalKg,null);assert.equal(r.deltaNominalKg,null);}else assert.ok(Math.abs(r.deltaNominalKg-(r.afterNominalKg-r.beforeNominalKg))<1e-8);
 }
 await assert.rejects(()=>receiveJointCageBudgetReview(cageRequest,cage,'0'.repeat(64)),/Stale or changed joint cage report/);
 console.log('CAGE_BUDGET_REVIEW',JSON.stringify({bays:cfg.bays,members:memberCount,rows:budgetReview.report.rows.length,missingRows:budgetReview.report.rows.filter(r=>r.afterNominalKg===null).length,comparableRows:budgetReview.report.rows.filter(r=>r.deltaNominalKg!==null).length,budgetAmount:null,reviewSHA256:budgetReview.reviewSHA256}));
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision(cageRequest,cage,'0'.repeat(64)),/Stale or changed joint cage report/);
 const edited=structuredClone(cage);edited.after.files[Object.keys(edited.after.files).find(n=>n.endsWith('.dxf'))]+='tamper';
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision(cageRequest,edited,cage.reportSHA256),/package or file mismatch/);
 // An invalid replay request proves these malformed archives fail before solving.
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision({},edited,cage.reportSHA256),/package or file mismatch/);
 const missingFile=structuredClone(cage);delete missingFile.before.files[Object.keys(missingFile.before.files)[0]];
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision({},missingFile,cage.reportSHA256),/package or file mismatch/);
 const extraFile=structuredClone(cage);extraFile.after.files['unlisted.txt']='unexpected';
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision({},extraFile,cage.reportSHA256),/package or file mismatch/);
 const badCSV=structuredClone(cage);badCSV.files['joint-cage-quantity-delta.csv']+='tamper';
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision({},badCSV,cage.reportSHA256),/package or file mismatch/);
 const badJSON=structuredClone(cage);badJSON.files['joint-cage-revision.json']='{';
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision({},badJSON,cage.reportSHA256),/package or file mismatch/);
 const forgedManifest=structuredClone(cage);forgedManifest.after.manifest.files[0].bytes++;
 forgedManifest.after.manifestSHA256=await hashJSON(forgedManifest.after.manifest);
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision({},forgedManifest,cage.reportSHA256),/package or file mismatch/);
 const changedRequest=structuredClone(cageRequest),target=changedRequest.afterCage.assignments.find(a=>!a.memberId.endsWith('stub'));
 changedRequest.afterCage.hoopMembers.find(m=>m.memberId===target.memberId).candidates=[{id:'P75',maximumPitchUm:75000,source:src}];
 const changed=await buildJointOpeningEquipmentCageRevision(changedRequest),row=changed.report.rows.find(v=>v.objectId===target.objectId);
 assert.equal(row.geometryUnchanged,false);assert.ok(row.deltaMassKg>0);
 assert.equal(changed.report.rows.find(v=>v.objectId===missingId).deltaMassKg,null);
 assert.equal(changed.report.rows.filter(v=>v.geometryUnchanged===true).length,memberCount-2);
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision(changedRequest,cage,cage.reportSHA256),/Stale or changed joint cage replay/);
 const forged=structuredClone(cage);forged.report.rows.find(v=>v.deltaMassKg!==null).deltaMassKg+=1;forged.reportSHA256=await hashJSON(forged.report);forged.files['joint-cage-revision.json']=JSON.stringify(forged.report,null,2)+'\n';
 forged.files['joint-cage-quantity-delta.csv']=csv([['objectId','beforeMemberId','afterMemberId','beforeStatus','afterStatus','beforeMassKg','afterMassKg','deltaMassKg','geometryUnchanged'],...forged.report.rows.map(r=>Object.values(r))]);
 await assert.rejects(()=>verifyJointOpeningEquipmentCageRevision(cageRequest,forged,forged.reportSHA256),/Stale or changed joint cage replay/);
 console.log('JOINT_RECEIVER',JSON.stringify({bays:cfg.bays,memberCount,files:checked.fileCount,changedMassKg:row.deltaMassKg,unchanged:memberCount-2,missing:1,staleRejected:true,tamperRejected:true,rehashedRejected:true}));

 // Calibrated synthetic threshold challenge: identical explicit screening inputs on both revisions.
 const thresholdRequest=structuredClone(cageRequest),options=[];
 for(const h of thresholdRequest.afterCage.hoopMembers){
  if(!thresholdRequest.afterCage.assignments.some(v=>v.memberId===h.memberId)||h.memberId.endsWith('stub'))continue;
  const {diameterMm:d,coverMm:cover,innerRadiusMm:ri,densityKgM3:rho}=h.geometry;
  const {widthMm,depthMm}=thresholdRequest.afterCage.frameInput.members.find(v=>v.memberId===h.memberId).section;
  const w=widthMm-2*cover-d,z=depthMm-2*cover-d,r=ri+d/2,A=w*z-(4-Math.PI)*r*r;
  const barArea=Math.PI*d*d/4,ringMass=barArea*(2*(w+z-4*r)+2*Math.PI*r)*rho/1e9;
  const demand=side=>Math.max(...out.report.cases.flatMap(c=>{
   const e=c.members.find(v=>v.objectId===h.objectId)[side];
   return [0,6].map(i=>(Math.max(Math.abs(e[i+1])/(2*h.truss.leverArmXmm),Math.abs(e[i+2])/(2*h.truss.leverArmYmm))+Math.abs(e[i+3])*1000/(2*A))/h.truss.cotTheta);
  }));
  const span=h.stations.lastCenterUm-h.stations.firstCenterUm,intervals=p=>Math.ceil(span/p);
  const pitch=p=>Math.max(Math.ceil(span/intervals(p)),2*h.stations.firstCenterUm,80000)/1000;
  const bDemand=demand('before'),aDemand=demand('after'),coarse=pitch(150000),fine=pitch(100000);
  const lo=Math.max(bDemand*coarse,aDemand*fine),hi=Math.min(aDemand*coarse,h.steel.yieldMPa*barArea);
  if(hi-lo>1e-5&&intervals(100000)>intervals(150000))options.push({memberId:h.memberId,objectId:h.objectId,bDemand,aDemand,coarse,fine,stress:(hi+lo)/2/barArea,margin:hi-lo,bCount:intervals(150000)+1,aCount:intervals(100000)+1,ringMass});
 }
 options.sort((x,y)=>y.margin-x.margin||x.memberId.localeCompare(y.memberId));
 assert.ok(options.length,'No load-driven threshold-crossing member in synthetic fixture');
 const t=options[0];
 for(const side of [thresholdRequest.beforeCage,thresholdRequest.afterCage])side.hoopMembers.find(v=>v.memberId===t.memberId).steel.effectiveStressMPa=t.stress;
 assert.deepEqual(thresholdRequest.beforeCage.hoopMembers,thresholdRequest.afterCage.hoopMembers);
 const threshold=await buildJointOpeningEquipmentCageRevision(thresholdRequest);
 const tr=threshold.report.rows.find(v=>v.objectId===t.objectId);
 const geometry=pkg=>{const v=pkg.report.coverage.find(x=>x.objectId===t.objectId);assert.equal(v.status,'nominal-cage-reference');return JSON.parse(pkg.files[v.files.find(n=>n.endsWith('/geometry.json'))]);};
 const gb=geometry(threshold.before),ga=geometry(threshold.after);
 assert.equal(gb.transverse.rings.length,t.bCount);assert.equal(ga.transverse.rings.length,t.aCount);
 assert.deepEqual(gb.longitudinal,ga.longitudinal);assert.equal(tr.geometryUnchanged,false);
 assert.ok(Math.abs(tr.deltaMassKg-(t.aCount-t.bCount)*t.ringMass)<1e-8);
 assert.equal(threshold.report.rows.filter(v=>v.geometryUnchanged===true).length,memberCount-2);
 assert.equal(threshold.report.rows.find(v=>v.objectId===missingId).deltaMassKg,null);
 assert.equal(threshold.report.quantityRelease,false);assert.equal(threshold.report.budgetAmount,null);
 console.log('JOINT_LOAD_THRESHOLD',JSON.stringify({bays:cfg.bays,memberCount,...t,deltaMassKg:tr.deltaMassKg,unchanged:memberCount-2,missing:1}));

 assert.equal(await hashJSON(cageRequest),cageSnapshot);assert.equal(cage.report.rows.length,memberCount);
 assert.equal(cage.reportSHA256,await hashJSON(cage.report));assert.equal(cage.report.quantityRelease,false);assert.equal(cage.report.budgetAmount,null);
 assert.equal(cage.report.beforeProjectSHA256,out.report.beforeProjectSHA256);assert.equal(cage.report.afterProjectSHA256,out.report.afterProjectSHA256);
 const omitted=cage.report.rows.find(v=>v.objectId===missingId);assert.equal(omitted.afterMassKg,null);assert.equal(omitted.deltaMassKg,null);assert.equal(omitted.geometryUnchanged,null);
 for(const pkg of [cage.before,cage.after])for(const v of pkg.report.coverage.filter(v=>v.status==='nominal-cage-reference')){
  const g=JSON.parse(pkg.files[v.files.find(n=>n.endsWith('/geometry.json'))]);
  const expected=g.longitudinal.solids.reduce((s,q)=>s+Math.PI*q.diameterMm**2/4*q.lengthMm*7850/1e9,0)+g.transverse.schedule.reduce((s,q)=>s+Math.PI*q.diameterMm**2/4*q.nominalLengthMm*7850/1e9,0);
  assert.ok(Math.abs(v.nominalCageMassKg-expected)<1e-8);
 }
 for(const v of cage.report.rows.filter(v=>v.deltaMassKg!==null))assert.ok(Math.abs(v.deltaMassKg-(v.afterMassKg-v.beforeMassKg))<1e-10);
 assert.equal(cage.report.rows.filter(v=>v.deltaMassKg!==null).length,memberCount-1);
 await assert.rejects(()=>buildJointOpeningEquipmentCageRevision({...cageRequest,afterCage:beforeCage}),/Stale equipment gravity report/);
 console.log('JOINT_CAGE_REVISION',JSON.stringify({bays:cfg.bays,memberCount,comparable:memberCount-1,missing:1,unchanged:cage.report.rows.filter(v=>v.geometryUnchanged===true).length,changed:cage.report.rows.filter(v=>v.geometryUnchanged===false).length,staleRejected:true}));
 console.log('JOINT_OPENING_EQUIPMENT',JSON.stringify({bays:cfg.bays,memberCount,areaDeltaM2:impact.openingChanges[0].areaDeltaM2,forceDeltaN:a.reactionForceN[2]-b.reactionForceN[2],relativeResidual:Math.max(a.relativeForceError,a.relativeMomentError,b.relativeForceError,b.relativeMomentError),staleRejected:true,missingOpeningSourceRejected:true}));
});
