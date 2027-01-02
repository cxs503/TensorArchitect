import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {solveMultiSurfaceLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';
const src='Independent synthetic native surface benchmark';
async function footingFixture(storeys,L,B,H,axis,change=0,nativeFrame=false){
 const p=createBimProject({id:'SYN-'+storeys,name:'Synthetic structure',floorCount:storeys,width:28,depth:18});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.brief.use=axis==='+X'?'office':'residential';p.revision=1+change;
 p.levels.forEach((l,i)=>{l.elevation=i*H;l.height=H+.25;l.slabThickness=.15;});
 p.bim.materials=[{id:'STEEL',name:'Synthetic steel',density:7850,color:'#aaaaaa',unitCost:1000,carbonFactor:1,description:src}];p.bim.authoring=emptyAuthoringData();
 const a=p.bim.authoring,b=p.buildings[0],x=2,y=2,xy=[[x,y],[x+L,y],[x+L,y+B],[x,y+B]].map(q=>[b.x+q[0],b.y+q[1]]),edge=axis==='+X'?1:3;
 a.nodes.push({id:'WA',buildingId:b.id,x,y},{id:'WB',buildingId:b.id,x:x+(axis==='+X'?L:0),y:y+(axis==='+Y'?B:0)});
 for(let j=1;j<=storeys;j++){
  a.walls.push({id:'WALL'+j,levelId:p.levels[j-1].id,startNodeId:'WA',endNodeId:'WB',thickness:.2,heightMode:'fixed',height:H,kind:'internal'});
  p.bim.elements.push({id:'SLAB'+j,name:'Slab '+j,category:'slab',levelId:p.levels[j-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x,y,z:H-.075,width:L,depth:B,height:.15,rotation:0}});
 }
 if(nativeFrame)for(let j=1;j<=storeys;j++){
  for(let i=0;i<4;i++)p.bim.elements.push({id:'OBJC'+j+'_'+i,name:'Column '+j+' '+i,category:'column',levelId:p.levels[j-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x:xy[i][0]-b.x-.2,y:xy[i][1]-b.y-.2,z:0,width:.4,depth:.4,height:H,rotation:0}});
  p.bim.elements.push({id:'OBJB'+j,name:'Beam '+j,category:'beam',levelId:p.levels[j-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'segment',start:[x,y,H],end:[x+L,y,H],section:'rectangle',width:.4,height:.4,wallThickness:0}});
 }
 for(let i=0;i<4;i++)p.bim.elements.push({id:'BASE'+i,name:'Foundation '+i,category:'foundation',levelId:p.levels[0].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x:xy[i][0]-b.x-.75,y:xy[i][1]-b.y-.75,z:-.4,width:1.5,depth:1.5,height:.4,rotation:0}});
 const project=normalizeBuildingProject(p),sha=await hashJSON(project),rev=project.revision,nodes=[],members=[],plates=[],walls=[],footings=[],nodalLoads=[],E=30e9;
 for(let j=0;j<=storeys;j++)for(let i=0;i<4;i++)nodes.push({id:'N'+j+'_'+i,position:[...xy[i],H*j],restraints:Array(6).fill(j===0)});
 for(let j=1;j<=storeys;j++){
  for(let i=0;i<4;i++){const id='C'+j+'_'+i;members.push({id,objectId:'OBJ'+id,from:'N'+(j-1)+'_'+i,to:'N'+j+'_'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});const f=0;nodalLoads.push({nodeId:'N'+j+'_'+i,forces:[axis==='+X'?f:0,axis==='+Y'?f:0,-4000],moments:[0,0,0]});}
  if(nativeFrame)members.push({id:'B'+j,objectId:'OBJB'+j,from:'N'+j+'_0',to:'N'+j+'_1',materialId:'M',sectionId:'S',localY:[0,0,1]});
  plates.push({id:'P'+j,objectId:'SLAB'+j,elevationM:H*j,elevationSource:src,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:1000,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({surfaceNodeId:'P'+i,frameNodeId:'N'+j+'_'+i,source:src}))});
  walls.push({id:'W'+j,objectId:'WALL'+j,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[...xy[0],H*(j-1)],lengthM:axis==='+X'?L:B,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.2,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[j===1&&i<2,j===1&&i<2],force:[0,0],supportSource:src,loadSource:src}))},connections:[[0,0],[0,1],[1,0],[1,1]].map(([h,i])=>({surfaceNodeId:'W'+i+':'+h,frameNodeId:'N'+(j-1+h)+'_'+(i?edge:0),source:src}))});
 }
 for(let i=0;i<4;i++){footings.push({id:'F'+i,objectId:'BASE'+i,nodeId:'N0_'+i,centerM:[...xy[i],0],lengthM:1.5,widthM:1.5,subgradeModulusNPerM3:1e9,source:src});nodalLoads.push({nodeId:'N0_'+i,forces:[0,0,-18000],moments:[0,0,0]});}
 const frame={id:'F',sourceModelHash:sha,sourceRevision:rev,units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.4*.4,Iy:.4**4/12,Iz:.4**4/12,J:.0036,source:src}],loadCases:[{id:'L',source:src,nodalLoads}]};
 const model={frame,plates,walls,footings},request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:rev,expectedSourceModelSHA256:sha,expectedModelSHA256:await hashJSON(model)};
 const combinationRequest={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request}],combinations:[{id:'G1',source:src,factors:[{caseId:'G',factor:1}]},{id:'G2',source:src,factors:[{caseId:'G',factor:1.5}]}]};
 return await bind(project,combinationRequest);
}
async function bind(project,combinationRequest,changedThickness=.4){
 const sha=await hashJSON(project);for(const c of combinationRequest.cases){const r=c.request;r.expectedSourceRevision=r.model.frame.sourceRevision=project.revision;r.expectedSourceModelSHA256=r.model.frame.sourceModelHash=sha;r.expectedModelSHA256=await hashJSON(r.model);}
 const combination=await solveMultiSurfaceLoadCombinations(combinationRequest),combinationSHA256=await hashJSON(combination),feet=combination.results[0].request.model.footings;
 const assignments=feet.map((f,i)=>({footingId:f.id,objectId:f.objectId,supportMemberId:'C1_'+i,faceOffsetsM:[-.2,.2,-.2,.2],source:src,combinationSHA256}));
 const trials=feet.map(f=>({footingId:f.id,objectId:f.objectId,combinationSHA256,source:src,topElevationM:0,thicknessMm:f.id==='F0'?changedThickness*1000:400,coverMm:40,interlayerGapMm:10,densityKgM3:7850,axes:{X:{count:8,diameterMm:16},Y:{count:8,diameterMm:16}},concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:src}}));
 const ledgers=combination.results.flatMap(c=>feet.map(f=>({footingId:f.id,objectId:f.objectId,caseId:c.id,caseModelSHA256:c.result.modelSHA256,combinationSHA256,thicknessM:f.id==='F0'?changedThickness:.4,unitWeightNPerM3:20000,selfWeightFactor:c.id==='G1'?1:1.5,otherUniformDownPa:0,shearOffsetsM:[-.4,.4,-.4,.4],punchingBoundsM:[-1,1,-1,1].map(v=>v*(.2+(f.id==='F0'?changedThickness:.4)-.074)),source:src})));
 for(const c of combination.results){const m=c.request.model,expected=-m.frame.loadCases[0].nodalLoads.reduce((sum,l)=>sum+l.forces[2],0)+m.plates.length*1000*(c.id==='G1'?1:1.5)*Math.abs((m.plates[0].model.nodes[1].xM-m.plates[0].model.nodes[0].xM)*(m.plates[0].model.nodes[3].yM-m.plates[0].model.nodes[0].yM));const actual=c.result.footings.reduce((sum,f)=>sum+f.centerReaction[0],0);assert.ok(Math.abs(expected-actual)<1e-7*Math.max(expected,1),JSON.stringify({expected,actual}));console.log('FOOTING_BALANCE',JSON.stringify({caseId:c.id,revision:project.revision,expected,actual,errorN:Math.abs(expected-actual)}));}
 const conditions=ledgers.map(l=>({footingId:l.footingId,objectId:l.objectId,caseId:l.caseId,caseModelSHA256:l.caseModelSHA256,combinationSHA256,ftDesignPa:1.4e6,fyDesignPa:360e6,shearWidthXM:1.5,shearWidthYM:1.5,loadBasis:'reviewed-basic-combination',source:src}));
 return {project,expectedProjectSHA256:sha,combinationRequest,expectedCombinationSHA256:combinationSHA256,assignments,ledgers,trials,conditions};
}
import {solveMultiSurfaceCombinationStability} from '../../dist/core/structural/coupled-frame-stability.js';
import {createDesignProduction,createProductionTask,createProductionDelivery,normalizeDesignProduction} from '../../dist/core/design-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {readStageDeliveryMembers} from '../../dist/core/project-intake-archive.js';
import {sha256,utf8} from '../../dist/core/production-data.js';
import {bimQuantities} from '../../dist/core/bim-model.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const now='2026-12-31T00:00:00.000Z';
 async function request(f){
  const stabilityRequest={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:f.combinationRequest};
  const stability=await solveMultiSurfaceCombinationStability(stabilityRequest),model=f.combinationRequest.cases[0].request.model,candidates=[{id:'D8',diameterMm:8,maximumPitchMm:200,source:src}];
  const slab={leverArmMm:60,effectiveSteelStressMPa:300,minimumAreaMm2PerM:200,coverMm:16,clearGapMm:5,maximumPitchMm:250,densityKgM3:7850,geometrySource:src,steelSource:src,ruleSource:src};
  const wall={effectiveStressMPa:300,yieldMPa:400,minimumUAreaMm2PerM:200,minimumVAreaMm2PerM:200,coverMm:20,minimumGapMm:10,maximumPitchMm:250,densityKgM3:7850,steelSource:src,detailSource:src,modelSource:src,midplaneSource:src,densitySource:src};
  const slabDesigns=model.plates.map(v=>({surfaceId:v.id,objectId:v.objectId,design:slab,candidates})),wallDesigns=model.walls.map(v=>({surfaceId:v.id,objectId:v.objectId,design:wall,candidates}));
  const hostSelections=[...slabDesigns.map(v=>({objectId:v.objectId,kind:'slab'})),...wallDesigns.map(v=>({objectId:v.objectId,kind:'wall'}))].map(v=>({...v,materialId:'STEEL',source:src}));
  return {surfaceRequest:{project:f.project,expectedProjectSHA256:f.expectedProjectSHA256,designRequest:{format:'tensorarchitect-multi-surface-design-reference',schemaVersion:1,stabilityRequest,expectedStabilitySHA256:await hashJSON(stability),bearing:null,members:model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:{widthMm:400,depthMm:400,patches:[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src}})),slabDesigns,wallDesigns},hostSelections},footingRequest:f,footingMaterialSelections:f.trials.map(t=>({objectId:t.objectId,materialId:'STEEL',source:src,expectedCombinationSHA256:f.expectedCombinationSHA256}))};
 }
 async function setup(q,surfaceReference,missing=false){
  const project=q.project,w=createDesignProduction({project});
  w.tasks=[createProductionTask('architecture.schedules',{taskId:'independent-0',project,example:true}),createProductionTask('plumbing.pump-input-power',{taskId:'independent-1',example:true})];
  const workspace=normalizeDesignProduction(w),model=workspace.project,revision=model.revision;
  const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:project.id,name:project.name,stage:'design',revision,createdAt:now,updatedAt:now,aliases:[{kind:'building',id:'model',scope:'local'}]};
  const raw=JSON.stringify(model),buildingRecord={id:'model',project:model,revision,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const snapshot={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:project.id,kind:'production',revision,createdAt:now,updatedAt:now,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}};
  const serialized=JSON.stringify(snapshot),productionRecord={...snapshot,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
  const {project:discard,...reference}=q,materialSelections=q.trials.map(t=>({objectId:t.objectId,materialId:'STEEL',source:src,expectedCombinationSHA256:q.expectedCombinationSHA256}));
  if(missing)materialSelections.shift();
  const footingStage={expectedWorkspaceSHA256:await hashJSON(workspace),reference,materialSelections,surfaceReference,steelBudgetReview:true};
  const projectBaseline=await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
  return {workspace,footingStage,projectBaseline};
 }
// Fixture derived from the existing #898 independently specified benchmark;
// separate integration test avoids editing the active specialist #899 path.
for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']])test('combined frozen surface footing stage '+args[0]+' storeys',async()=>{
 const q=await footingFixture(...args,0,true),original=await hashJSON(q.project),r=await request(q),{project:unused,...surfaceReference}=r.surfaceRequest;
 const a=await setup(q,surfaceReference),opts=v=>({createdAt:now,projectBaseline:v.projectBaseline,footingStage:v.footingStage});
 const before=await createProductionDelivery(a.workspace,opts(a)),receipt=await receiveStageDelivery(before.bytes,{expectedSHA256:before.zipSHA256}),idx=receipt.footingStage;
 assert.equal(idx.scope,'surface-and-footing');assert.equal(idx.reconstructed,true);assert.ok(idx.barCount>300);assert.equal(idx.physicalCount,0);assert.equal(idx.modelAdopted,false);assert.equal(idx.batches.reduce((s,b)=>s+b.count,0),idx.barCount);assert.ok(idx.batches.every(b=>b.count>0&&b.count<=300&&b.toRevision===b.fromRevision+1));assert.equal(idx.batches[0].fromRevision,q.project.revision);assert.equal(receipt.models.filter(m=>m.role==='unadopted-surface-footing-candidate').length,2);assert.equal(receipt.professionalReceipt,false);
 const members=await readStageDeliveryMembers(before.bytes),read=(m,name)=>JSON.parse(new TextDecoder().decode(m.get(name))),candidate=read(members,'footing-stage/combined-candidate.tensorarchitect-building.json'),result=read(members,'footing-stage/candidate-result.json');
 const steelPath='footing-stage/steel-budget-review.json',steel=read(members,steelPath);
 assert.equal(idx.steelBudgetReview.rowCount,steel.rows.length);assert.equal(steel.projectSHA256,await hashJSON(q.project));assert.equal(steel.budgetAmount,null);
 assert.ok(steel.rows.every(r=>r.physicalQuantity===null&&r.cost===null&&r.unitRate===null));
 assert.equal(steel.rows.filter(r=>r.kind.startsWith('frame-')).length,10*args[0]);
 assert.ok(steel.rows.filter(r=>r.kind.startsWith('frame-')).every(r=>r.nominalKg===null));
 const actionPath='footing-stage/native-frame-actions.csv',actionBytes=members.get(actionPath),frame=result.surface.frameSectionReference;
 assert.equal(idx.frameActions.stationCount,20*args[0]);assert.equal(idx.frameActions.memberCount,5*args[0]);assert.equal(idx.frameActions.sha256,await sha256(actionBytes));assert.equal(idx.frameActions.bytes,actionBytes.length);assert.equal(idx.frameActions.referenceOnly,true);assert.equal(idx.frameActions.omittedCount,0);
 assert.equal(new TextDecoder().decode(actionBytes),new TextDecoder().decode(utf8.encode(result.frameActionFile.content)));assert.equal(frame.engineeringApproved,false);assert.ok(frame.members.every(m=>m.actions.every(a=>a.sectionalCheck.converged&&a.sectionalCheck.maxScaledResidual<=1e-8)));
 assert.equal(await hashJSON(candidate),idx.candidateModelSHA256);assert.equal(bimQuantities(candidate,{objectIds:result.elements.map(e=>e.id)}).totals.physicalCount,0);assert.deepEqual(result.elements.map(e=>e.id).sort(),candidate.bim.elements.filter(e=>e.category==='rebar').map(e=>e.id).sort());
 const p=structuredClone(q.project);p.revision++;const f=p.bim.elements.find(e=>e.id==='BASE0');f.geometry.height=.45;f.geometry.z=-.45;
 const cr=structuredClone(q.combinationRequest);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;
 const next=await bind(normalizeBuildingProject(p),cr,.45),nr=await request(next),{project:discard,...nextSurface}=nr.surfaceRequest,b=await setup(next,nextSurface);
 await assert.rejects(()=>createProductionDelivery(b.workspace,{...opts(b),footingStage:a.footingStage}),/stale workspace/);
 const after=await createProductionDelivery(b.workspace,opts(b)),fresh=await receiveStageDelivery(after.bytes,{expectedSHA256:after.zipSHA256});
 assert.equal(fresh.footingStage.barCount,idx.barCount);assert.notEqual(fresh.footingStage.candidateModelSHA256,idx.candidateModelSHA256);
 const nm=await readStageDeliveryMembers(after.bytes),nc=read(nm,'footing-stage/combined-candidate.tensorarchitect-building.json'),geom=(v,h)=>v.bim.elements.filter(e=>e.category==='rebar'&&e.properties.some(x=>x.name==='HostId'&&x.value===h)).map(e=>e.geometry);
 assert.notDeepEqual(geom(candidate,'BASE0'),geom(nc,'BASE0'));for(const h of ['BASE1','BASE2','BASE3'])assert.deepEqual(geom(candidate,h),geom(nc,h));
 const nextSteel=read(nm,steelPath);assert.notEqual(fresh.footingStage.steelBudgetReview.reviewSHA256,idx.steelBudgetReview.reviewSHA256);
 for(const host of ['BASE1','BASE2','BASE3'])assert.deepEqual(nextSteel.rows.filter(r=>r.objectId===host),steel.rows.filter(r=>r.objectId===host));
 const pump=v=>v.report.tasks.find(t=>t.id==='independent-1');assert.equal(pump(before).resultSHA256,pump(after).resultSHA256);
 await assert.rejects(()=>receiveStageDelivery(before.bytes,{expectedSHA256:after.zipSHA256}),/SHA-256/);
 const mixed=structuredClone(b.footingStage);mixed.reference=structuredClone(mixed.reference);mixed.reference.combinationRequest.combinations[0].factors[0].factor=2;await assert.rejects(()=>createProductionDelivery(b.workspace,{...opts(b),footingStage:mixed}),/Mixed combination input/);
 const partialReference=structuredClone(nextSurface);partialReference.designRequest.members.pop();partialReference.designRequest.members[0].section.widthMm=410;partialReference.designRequest.invalidSectionPolicy='isolate-explicit-section';
 const partial=await setup(next,partialReference,true),part=await createProductionDelivery(partial.workspace,opts(partial));assert.equal(part.deliveryIndex.footingStage.barCount,idx.barCount-16);assert.equal(part.deliveryIndex.footingStage.frameActions.stationCount,20*args[0]-8);assert.equal(part.deliveryIndex.footingStage.frameActions.blockedCount,1);assert.equal(part.deliveryIndex.footingStage.frameActions.omittedCount,2);assert.equal(pump(part).resultSHA256,pump(after).resultSHA256);
 if(args[0]===2){
  const oldSteel=new Map(nm),si=read(nm,'delivery-index.json'),sm=read(nm,'manifest.json');oldSteel.set(steelPath,members.get(steelPath));
 for(const rows of [si.files,sm.files]){const row=rows.find(x=>x.name===steelPath);row.sha256=await sha256(oldSteel.get(steelPath));row.bytes=oldSteel.get(steelPath).length;}
 oldSteel.set('delivery-index.json',utf8.encode(JSON.stringify(si)));const sr=sm.files.find(x=>x.name==='delivery-index.json');sr.sha256=await sha256(oldSteel.get('delivery-index.json'));sr.bytes=oldSteel.get('delivery-index.json').length;oldSteel.set('manifest.json',utf8.encode(JSON.stringify(sm)));
 await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...oldSteel].map(([name,content])=>({name,content})))),/Footing stage replay mismatch/);
 const actionTampered=new Map(nm),ai=read(nm,'delivery-index.json'),am=read(nm,'manifest.json');actionTampered.set(actionPath,actionBytes);
  const actionHash=await sha256(actionBytes);for(const rows of [ai.files,am.files]){const row=rows.find(x=>x.name===actionPath);row.sha256=actionHash;row.bytes=actionBytes.length;}
  actionTampered.set('delivery-index.json',utf8.encode(JSON.stringify(ai)));const ar=am.files.find(x=>x.name==='delivery-index.json');ar.sha256=await sha256(actionTampered.get('delivery-index.json'));ar.bytes=actionTampered.get('delivery-index.json').length;actionTampered.set('manifest.json',utf8.encode(JSON.stringify(am)));
  await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...actionTampered].map(([name,content])=>({name,content})))),/Footing stage replay mismatch/);
  // Even a coherently rehashed old candidate must fail the actual frozen replay.
  const path='footing-stage/combined-candidate.ifc',index=read(nm,'delivery-index.json'),manifest=read(nm,'manifest.json');nm.set(path,members.get(path));
  const rehash=async(rows,name)=>{const row=rows.find(x=>x.name===name);row.sha256=await sha256(nm.get(name));row.bytes=nm.get(name).length;};
  await rehash(index.files,path);await rehash(index.models,path);nm.set('delivery-index.json',utf8.encode(JSON.stringify(index)));await rehash(manifest.files,path);await rehash(manifest.files,'delivery-index.json');nm.set('manifest.json',utf8.encode(JSON.stringify(manifest)));
  await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...nm].map(([name,content])=>({name,content})))),/Footing stage replay mismatch/);
 }
 {
  const partialReceipt=await receiveStageDelivery(part.bytes,{expectedSHA256:part.zipSHA256});assert.equal(partialReceipt.footingStage.barCount,idx.barCount-16);
  assert.equal(partialReceipt.footingStage.frameActions.stationCount,20*args[0]-8);assert.equal(partialReceipt.footingStage.frameActions.blockedCount,1);assert.equal(partialReceipt.footingStage.frameActions.omittedCount,2);assert.equal(partialReceipt.footingStage.physicalCount,0);
  const quantityPath='bim-and-coordination/model-and-coordination/quantities.json',budgetPath='bim-and-coordination/model-and-coordination/budget.json';
  for(const [archive,volume,revision] of [[members,.9,q.project.revision],[await readStageDeliveryMembers(after.bytes),1.0125,next.project.revision],[await readStageDeliveryMembers(part.bytes),1.0125,next.project.revision]]){
   const quantities=read(archive,quantityPath),budget=read(archive,budgetPath);
   assert.equal(new Set(quantities.rows.map(v=>v.id)).size,quantities.rows.length);assert.ok(quantities.rows.every(v=>v.category!=='rebar'));
   assert.ok(Math.abs(quantities.rows.find(v=>v.id==='BASE0').netVolume-volume)<1e-8);
   for(const id of ['BASE1','BASE2','BASE3'])assert.ok(Math.abs(quantities.rows.find(v=>v.id===id).netVolume-.9)<1e-8);
   assert.equal(budget.projectRevision,revision);assert.equal(budget.totalCost,null);assert.equal(budget.complete,false);assert.equal(budget.scopeDeclaredComplete,false);
  }
 }
 assert.equal(await hashJSON(q.project),original);
 if(process.env.TA_COMBINED_STAGE_EVIDENCE_DIR){const dir=process.env.TA_COMBINED_STAGE_EVIDENCE_DIR;await mkdir(dir,{recursive:true});for(const [label,v] of [['before',before],['after',after],['missing-material',part]])await writeFile(join(dir,args[0]+'-storeys-'+label+'.zip'),v.bytes);}
 console.log('COMBINED_STAGE',JSON.stringify({storeys:args[0],bars:idx.barCount,hosts:idx.candidateHostCount,totalHosts:idx.hostCount,batches:idx.batches.map(b=>b.count),unmappedAnalysis:idx.unmappedAnalysisCount,beforeBytes:before.bytes.length,afterBytes:after.bytes.length,partialBars:idx.barCount-16,frameMembers:idx.frameActions.memberCount,frameStations:idx.frameActions.stationCount,partialStations:part.deliveryIndex.footingStage.frameActions.stationCount,steelRows:steel.rows.length,steelMissing:idx.steelBudgetReview.missingCount,physicalCount:0,unrelated:3,oldRejected:true,stageReplay:true}));
});
