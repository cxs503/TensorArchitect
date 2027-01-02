import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {solveMultiSurfaceLoadCombinations} from '../../dist/core/structural/multi-surface-load-combinations.js';
import {buildBimFootingScreenedReference} from '../../dist/core/structural-detailing/bim-footing-screened-reference.js';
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
test('native footing geometry binds full multi-storey combination and reference files; changed and missing conditions stay explicit',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args),before=await hashJSON(q),a=await buildBimFootingScreenedReference(q);
  assert.equal(await hashJSON(q),before);assert.equal(a.quantityRelease,false);assert.equal(a.engineeringApproved,false);
  const matched=a.coverage.filter(x=>x.status==='geometry-bound');assert.equal(matched.length,4);assert.ok(matched.every(x=>x.barCount===16&&x.cases.length===2&&x.cases.every(c=>c.status==='within-reference-limits')),JSON.stringify(matched));
  const partial=structuredClone(q);partial.conditions.pop();const b=await buildBimFootingScreenedReference(partial);assert.equal(b.coverage.flatMap(r=>r.cases).filter(c=>c.status==='missing-reviewed-strength-conditions').length,1);
  const p=structuredClone(q.project);p.revision++;p.bim.elements.find(e=>e.id==='BASE0').geometry.height=.5;const next=await bind(normalizeBuildingProject(p),structuredClone(q.combinationRequest));
  await assert.rejects(()=>buildBimFootingScreenedReference({...next,combinationRequest:q.combinationRequest}),/not current BIM/);
  const c=await buildBimFootingScreenedReference(next);assert.equal(c.coverage.find(x=>x.objectId==='BASE0').status,'geometry-blocked');assert.equal(c.coverage.find(x=>x.objectId==='BASE0').barCount,null);assert.equal(c.coverage.filter(x=>x.status==='geometry-bound').length,3);
  for(const id of ['BASE1','BASE2','BASE3'])assert.deepEqual(c.coverage.find(x=>x.objectId===id).cases.map(x=>x.status),a.coverage.find(x=>x.objectId===id).cases.map(x=>x.status));
  assert.notEqual(a.combinationSHA256,c.combinationSHA256);assert.equal(c.quantityRelease,false);
  const v=structuredClone(q.project);v.revision++;const f=v.bim.elements.find(e=>e.id==='BASE0');f.geometry.height=.45;f.geometry.z=-.45;
  const cr=structuredClone(q.combinationRequest);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;
  const valid=await bind(normalizeBuildingProject(v),cr,.45),d=await buildBimFootingScreenedReference(valid);
  assert.ok(d.coverage.every(x=>x.status==='geometry-bound'&&x.barCount===16&&x.cases.every(c=>c.status==='within-reference-limits')));
  const geom=(r,id)=>JSON.parse(r.reference.files.find(f=>f.name.endsWith('/geometry.json')&&JSON.parse(f.content)[0].objectId===id).content);
  assert.notDeepEqual(geom(a,'BASE0'),geom(d,'BASE0'));for(const id of ['BASE1','BASE2','BASE3'])assert.deepEqual(geom(a,id),geom(d,id));
  for(const row of d.coverage){const bars=geom(d,row.objectId),mass=bars.reduce((s,b)=>s+Math.PI*(b.diameterMm/2000)**2*Math.hypot(...b.endM.map((x,i)=>x-b.startM[i]))*7850,0);assert.ok(Math.abs(mass-d.reference.report.coverage.find(x=>x.objectId===row.objectId).nominalMassKg)<1e-8);}
  const stale=structuredClone(q);stale.conditions[0].caseModelSHA256='0'.repeat(64);await assert.rejects(()=>buildBimFootingScreenedReference(stale),/Stale or foreign/);
  assert.ok(d.coverageFile.content.includes(d.combinationSHA256)&&d.coverageFile.content.includes(d.projectSHA256)&&d.coverage.every(r=>r.cases.every(c=>d.coverageFile.content.includes(c.caseModelSHA256))));
  console.log('FOOTING_ROWS',JSON.stringify(d.coverage.map(r=>({objectId:r.objectId,levelId:r.levelId,status:r.status,barCount:r.barCount,cases:r.cases.map(c=>({caseId:c.caseId,status:c.status}))}))));
  console.log('FOOTING_NATIVE' ,JSON.stringify({storeys:args[0],matched:matched.length,all:a.coverage.length,bars:matched.reduce((s,x)=>s+x.barCount,0),files:a.reference.files.length,partial:b.coverage.flatMap(x=>x.cases).filter(x=>x.status==='missing-reviewed-strength-conditions').length,validChangedGeometry:1,unchangedOtherBarGeometry:3,changedBlocked:c.coverage.filter(x=>x.status==='geometry-blocked').length,otherGeometryBound:c.coverage.filter(x=>x.status==='geometry-bound').length}));
 }
});

import {prepareBimFootingNativeBars,checkedFootingBar} from '../../dist/core/structural-detailing/bim-footing-native-bars.js';
import {applyBimCommands,bimQuantities} from '../../dist/core/bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
test('native footing candidate bars follow actual combination revision and internal IFC roundtrip',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args);
  const selections=v=>v.trials.map(t=>({objectId:t.objectId,materialId:'STEEL',source:src,expectedCombinationSHA256:v.expectedCombinationSHA256}));
  const before=await hashJSON(q);
  const a=await prepareBimFootingNativeBars(q,selections(q));assert.equal(await hashJSON(q),before);
  assert.equal(a.elements.length,64,JSON.stringify(a.coverage));assert.equal(a.quantityRelease,false);
  const v=structuredClone(q.project);v.revision++;const f=v.bim.elements.find(e=>e.id==='BASE0');f.geometry.height=.45;f.geometry.z=-.45;
  const cr=structuredClone(q.combinationRequest);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;
  const next=await bind(normalizeBuildingProject(v),cr,.45);
  await assert.rejects(()=>prepareBimFootingNativeBars(next,selections(q)),/Stale or foreign/);
  const b=await prepareBimFootingNativeBars(next,selections(next));assert.equal(b.elements.length,64,JSON.stringify(b.coverage));
  const geometry=(r,host)=>r.elements.filter(e=>e.properties.some(p=>p.name==='HostId'&&p.value===host)).map(e=>e.geometry);
  assert.notDeepEqual(geometry(a,'BASE0'),geometry(b,'BASE0'));
  for(const host of ['BASE1','BASE2','BASE3'])assert.deepEqual(geometry(a,host),geometry(b,host));
  for(const [input,result] of [[q,a],[next,b]]){
   const preview=applyBimCommands(input.project,result.elements.map(value=>({op:'add',collection:'elements',value})),{expectedRevision:input.project.revision});
   const qty=bimQuantities(preview,{objectIds:result.elements.map(e=>e.id)});
   assert.equal(qty.totals.physicalCount,0);assert.equal(qty.reviewOnlyTotals.count,64);
   const ifc=exportBIMIFC(preview,{createdAt:'2000-01-01T00:00:00.000Z'}),round=importBIMIFC(ifc);
   assert.equal(round.validation.status,'passed',JSON.stringify(round.diagnostics));
   assert.equal((ifc.match(/=IFCREINFORCINGBAR\(/g)||[]).length,64);
   assert.deepEqual(round.project.bim.elements.filter(e=>result.elements.some(x=>x.id===e.id)),preview.bim.elements.filter(e=>result.elements.some(x=>x.id===e.id)));
  }
  const missing=await prepareBimFootingNativeBars(q,selections(q).slice(1));assert.equal(missing.elements.length,48);assert.equal(missing.coverage.find(c=>c.objectId==='BASE0').status,'missing-explicit-material-selection');
 }
});

// Integration regression: actual shared stage exporter/receiver, using the same
// independently specified specialist solver fixtures, not precomputed bars.
test('native footing stage attachment shares the frozen architectural and power delivery',async()=>{
 const {createDesignProduction,createProductionTask,createProductionDelivery,normalizeDesignProduction}=await import('../../dist/core/design-production.js');
 const {captureProductionBaseline}=await import('../../dist/core/project-delivery/production-baseline.js');
 const {receiveStageDelivery}=await import('../../dist/core/project-delivery/stage-receipt.js');
 const {readStageDeliveryMembers}=await import('../../dist/core/project-intake-archive.js');
 const {createDesignArchive}=await import('../../dist/core/bim-exchange.js');
 const {sha256,utf8}=await import('../../dist/core/production-data.js');
 const now='2026-12-31T00:00:00.000Z';
 async function setup(q,missing=false){
  const project=q.project,w=createDesignProduction({project});
  w.tasks=[createProductionTask('architecture.schedules',{taskId:'independent-0',project,example:true}),createProductionTask('plumbing.pump-input-power',{taskId:'independent-1',example:true})];
  const workspace=normalizeDesignProduction(w),model=workspace.project,revision=model.revision;
  const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:project.id,name:project.name,stage:'design',revision,createdAt:now,updatedAt:now,aliases:[{kind:'building',id:'model',scope:'local'}]};
  const raw=JSON.stringify(model),buildingRecord={id:'model',project:model,revision,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
  const snapshot={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:project.id,kind:'production',revision,createdAt:now,updatedAt:now,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}};
  const serialized=JSON.stringify(snapshot),productionRecord={...snapshot,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
  const {project:discard,...reference}=q,materialSelections=q.trials.map(t=>({objectId:t.objectId,materialId:'STEEL',source:src,expectedCombinationSHA256:q.expectedCombinationSHA256}));
  if(missing)materialSelections.shift();
  const footingStage={expectedWorkspaceSHA256:await hashJSON(workspace),reference,materialSelections};
  const projectBaseline=await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
  return {workspace,footingStage,projectBaseline};
 }
 const opts=v=>({createdAt:now,projectBaseline:v.projectBaseline,footingStage:v.footingStage});
 const read=(members,path)=>JSON.parse(new TextDecoder().decode(members.get(path)));
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args),original=await hashJSON(q.project),a=await setup(q);
  const before=await createProductionDelivery(a.workspace,opts(a)),receipt=await receiveStageDelivery(before.bytes,{expectedSHA256:before.zipSHA256});
  assert.equal(receipt.footingStage.reconstructed,true);assert.equal(receipt.footingStage.barCount,64);assert.equal(receipt.footingStage.physicalCount,0);assert.equal(receipt.footingStage.modelAdopted,false);
  assert.equal(receipt.footingStage.candidateHostCount,4);assert.equal(receipt.models.filter(m=>m.role==='unadopted-footing-candidate').length,2);assert.equal(receipt.professionalReceipt,false);
  const members=await readStageDeliveryMembers(before.bytes),candidate=read(members,'footing-stage/candidate.tensorarchitect-building.json');
  assert.equal(await hashJSON(candidate),receipt.footingStage.candidateModelSHA256);
  const p=structuredClone(q.project);p.revision++;const f=p.bim.elements.find(e=>e.id==='BASE0');f.geometry.height=.45;f.geometry.z=-.45;
  const cr=structuredClone(q.combinationRequest);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;
  const next=await bind(normalizeBuildingProject(p),cr,.45),b=await setup(next);
  await assert.rejects(()=>createProductionDelivery(b.workspace,{...opts(b),footingStage:a.footingStage}),/stale workspace/);
  const after=await createProductionDelivery(b.workspace,opts(b)),fresh=await receiveStageDelivery(after.bytes,{expectedSHA256:after.zipSHA256});
  assert.equal(fresh.footingStage.barCount,64);assert.notEqual(fresh.footingStage.candidateModelSHA256,receipt.footingStage.candidateModelSHA256);
  const nextMembers=await readStageDeliveryMembers(after.bytes),newCandidate=read(nextMembers,'footing-stage/candidate.tensorarchitect-building.json');
  const geometry=(v,host)=>v.bim.elements.filter(e=>e.category==='rebar'&&e.properties.some(x=>x.name==='HostId'&&x.value===host)).map(e=>e.geometry);
  assert.notDeepEqual(geometry(candidate,'BASE0'),geometry(newCandidate,'BASE0'));
  for(const host of ['BASE1','BASE2','BASE3'])assert.deepEqual(geometry(candidate,host),geometry(newCandidate,host));
  const pump=r=>r.tasks.find(t=>t.id==='independent-1');assert.equal(pump(before.report).resultSHA256,pump(after.report).resultSHA256);assert.ok(pump(after.report).result);
  await assert.rejects(()=>receiveStageDelivery(before.bytes,{expectedSHA256:after.zipSHA256}),/SHA-256/);
  // A coherent hash rewrite cannot replace the new candidate with old bytes.
  const path='footing-stage/candidate.ifc',index=read(nextMembers,'delivery-index.json'),manifest=read(nextMembers,'manifest.json');
  nextMembers.set(path,members.get(path));
  const rehash=async(rows,name)=>{const row=rows.find(x=>x.name===name);row.sha256=await sha256(nextMembers.get(name));row.bytes=nextMembers.get(name).length;};
  await rehash(index.files,path);await rehash(index.models,path);nextMembers.set('delivery-index.json',utf8.encode(JSON.stringify(index)));await rehash(manifest.files,path);await rehash(manifest.files,'delivery-index.json');nextMembers.set('manifest.json',utf8.encode(JSON.stringify(manifest)));
  await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...nextMembers].map(([name,content])=>({name,content})))),/Footing stage replay mismatch/);
  const missing=await setup(next,true),partial=await createProductionDelivery(missing.workspace,opts(missing));assert.equal(partial.deliveryIndex.footingStage.barCount,48);assert.equal(pump(partial.report).resultSHA256,pump(after.report).resultSHA256);assert.equal(await hashJSON(q.project),original);
  console.log('FOOTING_STAGE',JSON.stringify({storeys:args[0],beforeFiles:before.files.length,afterFiles:after.files.length,partialFiles:partial.files.length,barCount:64,changed:16,unchanged:48,partialBars:48,physicalCount:0,replayed:true}));
 }
});

import {prepareSurfaceFootingNativePreview} from '../../dist/core/structural-detailing/surface-footing-native-preview.js';
import {prepareSurfaceFootingBudgetReview} from '../../dist/core/structural-detailing/surface-footing-budget-review.js';
import {rcMultiSurfaceActionsCSV} from '../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js';
import {solveMultiSurfaceCombinationStability} from '../../dist/core/structural/coupled-frame-stability.js';
import {listBimObjects} from '../../dist/core/bim-model.js';
async function combinedPreviewRequest(f){
  const stabilityRequest={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:f.combinationRequest};
  const stability=await solveMultiSurfaceCombinationStability(stabilityRequest),model=f.combinationRequest.cases[0].request.model,candidates=[{id:'D8',diameterMm:8,maximumPitchMm:200,source:src}];
  const slab={leverArmMm:60,effectiveSteelStressMPa:300,minimumAreaMm2PerM:200,coverMm:16,clearGapMm:5,maximumPitchMm:250,densityKgM3:7850,geometrySource:src,steelSource:src,ruleSource:src};
  const wall={effectiveStressMPa:300,yieldMPa:400,minimumUAreaMm2PerM:200,minimumVAreaMm2PerM:200,coverMm:20,minimumGapMm:10,maximumPitchMm:250,densityKgM3:7850,steelSource:src,detailSource:src,modelSource:src,midplaneSource:src,densitySource:src};
  const slabDesigns=model.plates.map(v=>({surfaceId:v.id,objectId:v.objectId,design:slab,candidates})),wallDesigns=model.walls.map(v=>({surfaceId:v.id,objectId:v.objectId,design:wall,candidates}));
  const hostSelections=[...slabDesigns.map(v=>({objectId:v.objectId,kind:'slab'})),...wallDesigns.map(v=>({objectId:v.objectId,kind:'wall'}))].map(v=>({...v,materialId:'STEEL',source:src}));
  return {surfaceRequest:{project:f.project,expectedProjectSHA256:f.expectedProjectSHA256,designRequest:{format:'tensorarchitect-multi-surface-design-reference',schemaVersion:1,stabilityRequest,expectedStabilitySHA256:await hashJSON(stability),bearing:null,members:[],slabDesigns,wallDesigns},hostSelections},footingRequest:f,footingMaterialSelections:f.trials.map(t=>({objectId:t.objectId,materialId:'STEEL',source:src,expectedCombinationSHA256:f.expectedCombinationSHA256}))};
}
test('combined native surface and footing preview uses one actual combination basis and preserves omissions',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args),input=await combinedPreviewRequest(q),original=await hashJSON(input),ra=await prepareSurfaceFootingBudgetReview(input),a=ra.preview;
  assert.equal(await hashJSON(input),original);assert.equal(a.quantityRelease,false);
  const active=listBimObjects(q.project).filter(o=>['beam','column','wall','slab','foundation'].includes(o.category)&&o.phase!=='demolished');
  assert.deepEqual(a.coverage.map(r=>r.objectId).sort(),active.map(o=>o.id).sort());
  assert.equal(a.coverage.filter(r=>r.status==='native-review-candidates-prepared').length,2*args[0]+4,JSON.stringify(a.coverage));
  assert.equal(a.unmappedAnalysisObjects.filter(r=>r.kind==='frame-member').length,4*args[0]);
  const p=structuredClone(q.project);p.revision++;const base=p.bim.elements.find(e=>e.id==='BASE0');base.geometry.height=.45;base.geometry.z=-.45;
  const cr=structuredClone(q.combinationRequest);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;
  const next=await combinedPreviewRequest(await bind(normalizeBuildingProject(p),cr,.45)),rb=await prepareSurfaceFootingBudgetReview(next),b=rb.preview;
  await assert.rejects(()=>prepareSurfaceFootingNativePreview({...next,surfaceRequest:input.surfaceRequest}),/Mixed BIM source/);
  const mixed=structuredClone(input);mixed.footingRequest=structuredClone(mixed.footingRequest);mixed.footingRequest.combinationRequest.combinations[0].factors[0].factor=2;await assert.rejects(()=>prepareSurfaceFootingNativePreview(mixed),/Mixed combination input/);
  const missing=structuredClone(input);missing.footingMaterialSelections.shift();const rm=await prepareSurfaceFootingBudgetReview(missing),partial=rm.preview;assert.equal(partial.elements.length,a.elements.length-16);assert.deepEqual(partial.surface.elements,a.surface.elements);
  for(const review of [ra,rb,rm]){
   assert.equal(review.report.rows.length,review.preview.coverage.length);assert.equal(review.report.budgetAmount,null);assert.equal(review.report.quantityRelease,false);
   assert.equal(await hashJSON({report:review.report,file:review.file}),review.reviewSHA256);
   assert.equal(review.report.projectSHA256,review.preview.projectSHA256);
   for(const row of review.report.rows){
    const bars=review.preview.elements.filter(e=>e.properties.some(p=>p.name==='HostId'&&p.value===row.objectId));
    const mass=bars.reduce((n,e)=>n+Math.PI*e.geometry.diameter**2/4*Math.hypot(...e.geometry.end.map((x,i)=>x-e.geometry.start[i]))*7850,0);
    assert.equal(row.barCount,bars.length);assert.equal(row.physicalQuantity,null);assert.equal(row.cost,null);assert.equal(row.unitRate,null);
    if(bars.length)assert.ok(Math.abs(row.nominalKg-mass)<1e-8);else assert.equal(row.nominalKg,null);
   }
  }
  assert.notEqual(ra.reviewSHA256,rb.reviewSHA256);assert.equal(rm.report.rows.find(r=>r.objectId==='BASE0').nominalKg,null);
  for(const id of ['BASE1','BASE2','BASE3'])assert.equal(ra.report.rows.find(r=>r.objectId===id).nominalKg,rb.report.rows.find(r=>r.objectId===id).nominalKg);
  await assert.rejects(()=>prepareSurfaceFootingBudgetReview({...next,surfaceRequest:input.surfaceRequest}),/Mixed BIM source/);
  console.log('BUDGET_REVIEW',JSON.stringify({storeys:args[0],rows:ra.report.rows.length,ready:ra.report.rows.filter(r=>r.nominalKg!==null).length,missing:rm.report.rows.filter(r=>r.nominalKg===null).length,before:ra.reviewSHA256,after:rb.reviewSHA256}));
  const geom=(r,id)=>r.footing.elements.filter(e=>e.properties.some(p=>p.name==='HostId'&&p.value===id)).map(e=>e.geometry);
  assert.notDeepEqual(geom(a,'BASE0'),geom(b,'BASE0'));for(const id of ['BASE1','BASE2','BASE3'])assert.deepEqual(geom(a,id),geom(b,id));
  const records=[];
  for(const [v,r] of [[input,a],[next,b]]){
   let preview=v.footingRequest.project;for(let i=0;i<r.elements.length;i+=300)preview=applyBimCommands(preview,r.elements.slice(i,i+300).map(value=>({op:'add',collection:'elements',value})),{expectedRevision:preview.revision});
   const qty=bimQuantities(preview,{objectIds:r.elements.map(e=>e.id)});assert.equal(qty.totals.physicalCount,0);assert.equal(qty.reviewOnlyTotals.count,r.elements.length);
   const ifc=exportBIMIFC(preview,{createdAt:'2000-01-01T00:00:00.000Z'}),round=importBIMIFC(ifc);assert.equal(round.validation.status,'passed',JSON.stringify(round.diagnostics));
   assert.deepEqual(round.project.bim.elements.filter(e=>r.elements.some(x=>x.id===e.id)),preview.bim.elements.filter(e=>r.elements.some(x=>x.id===e.id)));
   records.push({sourceRevision:r.sourceRevision,projectSHA256:r.projectSHA256,combinationInputSHA256:r.combinationInputSHA256,combinationSHA256:r.combinationSHA256,coverage:r.coverage,unmappedAnalysisObjects:r.unmappedAnalysisObjects,bars:r.elements.length,ifcBytes:Buffer.byteLength(ifc),quantityRelease:r.quantityRelease});
  }
  console.log('COMBINED_PREVIEW',JSON.stringify({storeys:args[0],records,missingBars:16,unchangedFootings:3,staleRejected:true,mixedCombinationRejected:true}));
 }
});

import {auditNativeFrameAxes} from '../../dist/core/structural/bim-frame-model-input.js';
test('native frame axis audit distinguishes present IDs from current analytical bindings across multi-storey combinations',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),f=q.combinationRequest.cases[0].request.model.frame,initial=await hashJSON(q);
  const a=await auditNativeFrameAxes(q.project,f);assert.equal(a.rows.length,args[0]*5);assert.ok(a.rows.every(r=>r.status==='native-axis-matched'&&r.axisErrorM<=1e-8),JSON.stringify(a.rows));
  assert.equal(a.physicalConnectionVerified,false);assert.equal(a.sectionPhysicalPropertiesVerified,false);assert.equal(a.engineeringApproved,false);
  const preview=await prepareSurfaceFootingNativePreview(await combinedPreviewRequest(q));
  assert.deepEqual(preview.frameAxisAudit,a);assert.equal(preview.unmappedAnalysisObjects.filter(r=>r.kind==='frame-member').length,0);
  assert.equal(Object.hasOwn(preview,'frameActionFile'),false);
  const direct=await solveMultiSurfaceLoadCombinations(q.combinationRequest);
  assert.equal(preview.combinationSHA256,await hashJSON(direct));
  const native=preview.coverage.filter(r=>['beam','column'].includes(r.kind));
  assert.equal(native.length,args[0]*5);
  for(const row of native){
   assert.equal(row.cases.length,direct.results.length);
   for(const c of direct.results){
    const got=row.cases.find(v=>v.caseId===c.id),expected=c.result.frameMembers.find(v=>v.objectId===row.objectId);
    assert.ok(got&&expected);assert.equal(got.caseModelSHA256,c.result.modelSHA256);
    assert.equal(got.memberId,expected.id);assert.equal(got.actionStatus,'static-end-actions-recovered');
    assert.equal(got.status,'missing-explicit-section-mapping');assert.equal(got.sectionActionCount,0);
    assert.deepEqual(got.localEndForces,expected.localEndForces);assert.deepEqual(got.localAxes,expected.localAxes);
    assert.equal(got.from,expected.from);assert.equal(got.to,expected.to);
    // Independent local axial equilibrium for the supported nodal-only element.
    assert.ok(Math.abs(got.localEndForces[0]+got.localEndForces[6])<=1e-8*Math.max(1,Math.abs(got.localEndForces[0]),Math.abs(got.localEndForces[6])));
   }
  }
  console.log('NATIVE_FRAME_CASE_COVERAGE',JSON.stringify({storeys:args[0],hosts:native.length,caseRows:native.reduce((n,r)=>n+r.cases.length,0),sectionStatus:'missing-explicit-section-mapping',independentReplay:true}));
  assert.equal(preview.coverage.filter(r=>['column','beam'].includes(r.kind)&&r.barCount===0&&r.reason.includes('separate current member detailing')).length,args[0]*5);
  assert.equal(preview.quantityRelease,false);assert.equal(preview.engineeringApproved,false);assert.equal(await hashJSON(q),initial);
  const p=structuredClone(q.project);p.revision++;p.bim.elements.find(e=>e.id==='OBJC1_0').geometry.x+=.1;
  const cr=structuredClone(q.combinationRequest),next=await bind(normalizeBuildingProject(p),cr),nf=next.combinationRequest.cases[0].request.model.frame;
  await assert.rejects(()=>auditNativeFrameAxes(next.project,f),/Stale native frame axis audit/);
  const b=await auditNativeFrameAxes(next.project,nf),bad=b.rows.filter(r=>r.status!=='native-axis-matched');
  assert.equal(bad.length,1);assert.equal(bad[0].objectId,'OBJC1_0');assert.equal(bad[0].status,'analysis-native-axis-mismatch');assert.ok(Math.abs(bad[0].axisErrorM-.1)<1e-10);
  assert.deepEqual(b.rows.filter(r=>r.objectId!=='OBJC1_0'),a.rows.filter(r=>r.objectId!=='OBJC1_0'));
  const staleInput=await combinedPreviewRequest(next);
  await assert.rejects(()=>prepareSurfaceFootingNativePreview(staleInput),e=>e.message.includes('blocked dependent coupled preview')&&e.frameAxisAudit.rows.filter(r=>r.status!=='native-axis-matched').length===1&&e.frameAxisAudit.rows.find(r=>r.objectId==='OBJC1_0').status==='analysis-native-axis-mismatch');
  const reverse=structuredClone(f);[reverse.members[0].from,reverse.members[0].to]=[reverse.members[0].to,reverse.members[0].from];assert.equal((await auditNativeFrameAxes(q.project,reverse)).rows[0].orientation,'reverse');
  const dup=structuredClone(f);dup.members.push({...dup.members[0],id:'duplicate'});assert.equal((await auditNativeFrameAxes(q.project,dup)).rows.filter(r=>r.status==='duplicate-native-frame-binding').length,2);
  const missing=structuredClone(f);missing.members[0].objectId='nonexistent';assert.equal((await auditNativeFrameAxes(q.project,missing)).rows[0].status,'missing-native-frame-object');
  console.log('NATIVE_FRAME_AXIS_AUDIT',JSON.stringify({storeys:args[0],matched:a.rows.length,columns:args[0]*4,beams:args[0],maxAxisErrorM:Math.max(...a.rows.map(r=>r.axisErrorM)),shiftedObject:bad[0],unchanged:b.rows.length-1,previewRejectedMapping:true,reviewOnly:true,staleRejected:true,duplicateRejected:2,missingRejected:1}));
 }
});

import {solveMultiSurfaceFrameStability} from '../../dist/core/structural/coupled-frame-stability.js';
test('combination stability fresh static reuse matches separate per-case solve and rejects stale binding',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const f=await footingFixture(...args),request={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:f.combinationRequest};
  const originalInput=await hashJSON(request),result=await solveMultiSurfaceCombinationStability(request);
  assert.equal(await hashJSON(request),originalInput);
  assert.deepEqual(result.combinationResult,await solveMultiSurfaceLoadCombinations(request.combinationRequest));
  for(const c of result.combinationResult.results){
   const directRequest={format:'tensorarchitect-multi-surface-frame-stability',schemaVersion:1,staticRequest:c.request,referenceSource:c.source,maxLoadFactor:100};
   assert.deepEqual(result.stabilityReviews.find(v=>v.id===c.id).stability,await solveMultiSurfaceFrameStability(directRequest));
   await assert.rejects(()=>solveMultiSurfaceFrameStability({...directRequest,staticRequest:{...c.request,expectedModelSHA256:'0'.repeat(64)}}));
  }
  const stale=structuredClone(request);stale.combinationRequest.cases[0].request.expectedModelSHA256='0'.repeat(64);
  await assert.rejects(()=>solveMultiSurfaceCombinationStability(stale),/Stale primitive model binding/);
  assert.equal(result.engineeringApproved,false);
  console.log('STABILITY_REUSE',JSON.stringify({storeys:args[0],cases:result.stabilityReviews.length,resultSHA256:await hashJSON(result),freeDofs:result.stabilityReviews.map(x=>x.stability.execution.freeDofs),stable:result.stableAtAllReferences}));
 }
});

import {prepareRcBiaxialCircularBars} from '../../dist/core/structural-detailing/rc-biaxial-circular-bars.js';
import {evaluateRcBiaxialStrain,prepareRcBiaxialCircularEvaluator} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
import {solveRcBiaxialDemand} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
test('prepared circular RC section preserves trial limits, direct strain witnesses and private snapshot',async()=>{
 for(const [widthMm,depthMm,d] of [[400,500,20],[1000,400,16]]){
  const circularBars=[[-1,-1],[1,-1],[-1,1],[1,1]].map(([x,y],i)=>({id:'B'+i,xMm:x*(widthMm/2-50),depthMm:depthMm/2+y*(depthMm/2-50),diameterMm:d}));
  const section={widthMm,depthMm,patches:prepareRcBiaxialCircularBars(widthMm,depthMm,circularBars,src).patches,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:src},source:src};
  const direct=strain=>evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,circularBars,strain});
  const prepared=prepareRcBiaxialCircularEvaluator(section,circularBars),demands=[];
  for(const [center,gradientXPerMm,gradientYPerMm] of [[0,0,0],[.0004,2e-6,-3e-6],[-.0003,1.5e-6,2e-6],[-1e-9,1e-11,-1e-11],[.001,1e-6,1e-6]]){
   const strain={center,gradientXPerMm,gradientYPerMm,source:src},a=direct(strain);
   assert.deepEqual(prepared(strain),a);
   demands.push({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'M',objectId:'O',sourceResultSHA256:'1'.repeat(64),section,circularBars,demand:{axialKN:a.axialKN,momentXKNm:a.momentXKNm,momentYKNm:a.momentYKNm,source:src}});
  }
  demands.push({...demands[0],demand:{axialKN:1e8,momentXKNm:1e8,momentYKNm:1e8,source:src}});
  for(const [i,input] of demands.entries()){
   const hash=await hashJSON(input),result=await solveRcBiaxialDemand(input);
   assert.equal(await hashJSON(input),hash);assert.equal(result.converged,i<5);assert.equal(result.engineeringApproved,false);
   assert.deepEqual(result.bestAdmissibleTrial,direct(result.bestAdmissibleTrial.strain));
   if(result.converged)assert.ok(result.maxScaledResidual<=1e-8);else assert.equal(result.witness,null);
  }
  const zero={center:0,gradientXPerMm:0,gradientYPerMm:0,source:src},mutable=structuredClone(section),mutableBars=structuredClone(circularBars),owned=prepareRcBiaxialCircularEvaluator(mutable,mutableBars);
  mutable.concrete.strengthMPa=2;mutableBars[0].diameterMm=80;assert.deepEqual(owned(zero),direct(zero));
  for(const strain of [{...zero,center:.1},{...zero,gradientXPerMm:.01},{...zero,center:NaN}]){assert.throws(()=>prepared(strain));assert.throws(()=>direct(strain));}
  for(const bad of [circularBars.map((x,i)=>i===1?{...x,xMm:circularBars[0].xMm,depthMm:circularBars[0].depthMm}:x),circularBars.map((x,i)=>i===0?{...x,xMm:widthMm/2}:x),circularBars.map((x,i)=>i===0?{...x,diameterMm:30}:x)]){
   assert.throws(()=>prepareRcBiaxialCircularEvaluator(section,bad));await assert.rejects(()=>solveRcBiaxialDemand({...demands[0],circularBars:bad}));
  }
 }
});

// Actual multi-storey RC end-station witnesses must survive the native preview.
test('native combined preview retains explicit RC witnesses and isolates invalid section mappings',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),input=await combinedPreviewRequest(q),d=input.surfaceRequest.designRequest;
  const section={widthMm:400,depthMm:400,patches:[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
  d.members=q.combinationRequest.cases[0].request.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  const original=await hashJSON(input),a=await prepareSurfaceFootingNativePreview(input),rc=a.surface.frameSectionReference;
  assert.equal(await hashJSON(input),original);assert.equal(rc.combinationResultSHA256,a.combinationSHA256);
  assert.equal(rc.members.length,5*args[0]);assert.equal(rc.members.flatMap(m=>m.actions).length,20*args[0]);
  const checkLedger=async(result,replay,expectedRows)=>{
   const file=result.frameActionFile;assert.equal(file.name,'native-frame-actions.csv');
   assert.equal(file.content,rcMultiSurfaceActionsCSV(replay));assert.equal(file.bytes,Buffer.byteLength(file.content));assert.equal(file.sha256,await sha256(file.content));
   const lines=file.content.replace(/^\ufeff/,'').trimEnd().split('\r\n');assert.equal(lines.length,expectedRows+1);
   assert.ok(lines[0].includes('N_N')&&lines[0].includes('RcN_kN')&&lines[0].includes('maxScaledResidual'));
   for(const member of replay.members)for(const action of member.actions){const prefix=[replay.sourceRevision,replay.sourceModelSHA256,replay.combinationResultSHA256,member.memberId,member.objectId,member.sectionId,member.materialId,member.sectionSHA256,action.caseId,action.caseModelSHA256,action.station].map(v=>'"'+String(v)+'"').join(',');assert.equal(lines.filter(line=>line.startsWith(prefix+',')).length,1);}
  };
  await checkLedger(a,rc,20*args[0]);
  const cases=a.coverage.filter(r=>['beam','column'].includes(r.kind)).flatMap(r=>r.cases);
  assert.equal(cases.length,10*args[0]);
  let residual=0;
  for(const row of cases){
   const m=rc.members.find(v=>v.memberId===row.memberId),actions=m.actions.filter(v=>v.caseId===row.caseId);
   assert.equal(row.sectionSHA256,await hashJSON(section));assert.equal(row.sectionActionCount,2);assert.equal(row.sectionStations.length,2);
   assert.equal(row.sectionStatus,actions.every(v=>v.sectionalCheck.converged)?'discrete-equilibrium-witnesses':'section-equilibrium-not-demonstrated');
   for(const v of actions){assert.equal(v.caseModelSHA256,row.caseModelSHA256);assert.ok(Math.abs(v.demand.axialKN-(v.station==='end-i'?row.localEndForces[0]:-row.localEndForces[6])/1000)<1e-10);const check=row.sectionStations.find(s=>s.station===v.station);assert.equal(check.converged,v.sectionalCheck.converged);assert.equal(check.maxScaledResidual,v.sectionalCheck.maxScaledResidual);if(check.converged)assert.ok(check.maxScaledResidual<=1e-8);residual=Math.max(residual,check.maxScaledResidual);}
  }
  const partial=structuredClone(input),pd=partial.surfaceRequest.designRequest,missing=pd.members.pop(),blocked=pd.members[0];blocked.section.widthMm=410;pd.invalidSectionPolicy='isolate-explicit-section';
  const b=await prepareSurfaceFootingNativePreview(partial),br=b.surface.frameSectionReference,byId=id=>b.coverage.find(r=>r.objectId===id);
  assert.equal(br.blockedMembers.length,1);assert.equal(br.blockedMembers[0].memberId,blocked.memberId);
  await checkLedger(b,br,20*args[0]-8);assert.notEqual(b.frameActionFile.sha256,a.frameActionFile.sha256);
  assert.ok(b.coverageFile.content.includes('blocked-invalid-section-mapping')&&b.coverageFile.content.includes('missing-explicit-section-mapping'));
  assert.ok(byId(blocked.objectId).cases.every(c=>c.sectionStatus==='blocked-invalid-section-mapping'&&c.sectionActionCount===0&&c.sectionReason));
  assert.ok(byId(missing.objectId).cases.every(c=>c.sectionStatus==='missing-explicit-section-mapping'&&c.sectionActionCount===0));
  for(const m of br.members)assert.deepEqual(m,rc.members.find(v=>v.memberId===m.memberId));
  // Design provenance must change even if independent wall/slab/footing geometry does not.
  assert.deepEqual(b.elements.map(e=>[e.id,e.geometry]),a.elements.map(e=>[e.id,e.geometry]));assert.notEqual(b.surface.designSHA256,a.surface.designSHA256);assert.equal(b.combinationSHA256,a.combinationSHA256);
  assert.equal(b.engineeringApproved,false);assert.equal(b.quantityRelease,false);assert.equal(br.fullLengthVerified,false);
  const strict=structuredClone(partial);delete strict.surfaceRequest.designRequest.invalidSectionPolicy;await assert.rejects(()=>prepareSurfaceFootingNativePreview(strict),/gross rectangular geometry/);
  const foreign=structuredClone(partial);foreign.surfaceRequest.designRequest.members[0].objectId='wrong';await assert.rejects(()=>prepareSurfaceFootingNativePreview(foreign),/identity mismatch/);
  console.log('NATIVE_RC_WITNESS',JSON.stringify({storeys:args[0],hosts:rc.members.length,stations:rc.members.flatMap(m=>m.actions).length,unproven:rc.unproven.length,maxScaledResidual:residual,blocked:br.blockedMembers.length,missing:1,unchanged:br.members.length,barsUnchanged:true}));
 }
});


// The exact same freshly solved combination may be consumed in-process, but not a copied or edited receipt.
test('fresh multi-storey RC replay matches standalone solver and rejects untrusted receipts',async()=>{
 const {replayRcMultiSurfaceFrame,replayRcMultiSurfaceFrameFromFreshCombination}=await import('../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js');
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),fresh=await solveMultiSurfaceLoadCombinations(q.combinationRequest);
  const section={widthMm:400,depthMm:400,patches:[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
  const members=q.combinationRequest.cases[0].request.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  const request={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q.combinationRequest,expectedCombinationInputSHA256:await hashJSON(q.combinationRequest),expectedCombinationResultSHA256:await hashJSON(fresh),members};
  const before=await hashJSON(request),baseline=await replayRcMultiSurfaceFrame(request),reused=await replayRcMultiSurfaceFrameFromFreshCombination(request,fresh);
  assert.deepEqual(reused,baseline);assert.equal(await hashJSON(request),before);assert.equal(await hashJSON(fresh),request.expectedCombinationResultSHA256);
  assert.equal(reused.members.length,5*args[0]);assert.equal(reused.members.flatMap(m=>m.actions).length,20*args[0]);
  await assert.rejects(()=>replayRcMultiSurfaceFrameFromFreshCombination(request,structuredClone(fresh)),/same-process fresh/);
  await assert.rejects(()=>replayRcMultiSurfaceFrameFromFreshCombination({...request,expectedCombinationResultSHA256:'0'.repeat(64)},fresh),/Stale combination result/);
  fresh.results[0].result.frameMembers[0].localEndForces[0]+=1;
  const edited={...request,expectedCombinationResultSHA256:await hashJSON(fresh)};
  await assert.rejects(()=>replayRcMultiSurfaceFrameFromFreshCombination(edited,fresh),/was modified/);
  console.log('FRESH_RC_REPLAY_PARITY',JSON.stringify({storeys:args[0],members:reused.members.length,stations:reused.members.flatMap(m=>m.actions).length,digest:await hashJSON(reused)}));
 }
});

test('fresh footing screening and native bars equal standalone outputs and reject untrusted receipts',async()=>{
 const {buildBimFootingScreenedReferenceFromFreshCombination}=await import('../../dist/core/structural-detailing/bim-footing-screened-reference.js');
 const {prepareBimFootingNativeBarsFromFreshCombination}=await import('../../dist/core/structural-detailing/bim-footing-native-bars.js');
 const {prepareMultiSurfaceNativeBarsWithFreshCombination}=await import('../../dist/core/structural-detailing/multi-surface-native-bars.js');
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args),input=await combinedPreviewRequest(q),before=await hashJSON(input);
  const {preview,combination}=await prepareMultiSurfaceNativeBarsWithFreshCombination(input.surfaceRequest);
  const f=input.footingRequest,materials=input.footingMaterialSelections,digest=await hashJSON(combination);
  assert.equal(preview.combinationSHA256,digest);
  const baseline=await buildBimFootingScreenedReference(f),reused=await buildBimFootingScreenedReferenceFromFreshCombination(f,combination);
  assert.deepEqual(reused,baseline);
  const expectedBars=await prepareBimFootingNativeBars(f,materials),actualBars=await prepareBimFootingNativeBarsFromFreshCombination(f,materials,combination);
  assert.deepEqual(actualBars,expectedBars);assert.equal(actualBars.coverage.length,4);
  assert.equal(await hashJSON(input),before);assert.equal(await hashJSON(combination),digest);
  await assert.rejects(()=>buildBimFootingScreenedReferenceFromFreshCombination(f,structuredClone(combination)),/same-process fresh/);
  const stale=structuredClone(f);stale.combinationRequest.combinations[0].factors[0].factor+=1;
  await assert.rejects(()=>buildBimFootingScreenedReferenceFromFreshCombination(stale,combination),/Stale combination input/);
  await assert.rejects(()=>buildBimFootingScreenedReferenceFromFreshCombination({...f,expectedCombinationSHA256:'0'.repeat(64)},combination),/Stale combination result/);
  combination.results[0].result.frameMembers[0].localEndForces[0]+=1;
  await assert.rejects(async()=>buildBimFootingScreenedReferenceFromFreshCombination({...f,expectedCombinationSHA256:await hashJSON(combination)},combination),/was modified/);
  console.log('FRESH_FOOTING_PARITY',JSON.stringify({storeys:args[0],coverage:actualBars.coverage.length,bars:actualBars.elements.length,digest:await hashJSON(actualBars)}));
 }
});

test('fresh frame replay supplies hoop screening from current multi-storey solve',async()=>{
 const {replayRcMultiSurfaceFrameFromFreshCombination}=await import('../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js');
 const {selectRcMultiSurfaceHoops,selectRcMultiSurfaceHoopsFromFreshReplay,prepareRcMultiSurfaceHoopReviewQuantities,verifyRcMultiSurfaceHoopReviewQuantities}=await import('../../dist/core/structural-detailing/rc-multi-surface-hoop-candidate.js');
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),fresh=await solveMultiSurfaceLoadCombinations(q.combinationRequest);
  const section={widthMm:400,depthMm:400,patches:[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
  const members=q.combinationRequest.cases[0].request.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q.combinationRequest,expectedCombinationInputSHA256:await hashJSON(q.combinationRequest),expectedCombinationResultSHA256:await hashJSON(fresh),members};
  const direct=await replayRcMultiSurfaceFrameFromFreshCombination(replayRequest,fresh);
  const input=await combinedPreviewRequest(q);input.surfaceRequest.designRequest.members=members;
  const preview=await prepareSurfaceFootingNativePreview(input),replay=preview.surface.frameSectionReference;assert.deepEqual(replay,direct);
  const mappings=replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:12,coverMm:30,innerRadiusMm:24,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:300,source:src},truss:{leverArmXmm:280,leverArmYmm:280,cotTheta:1,source:src},stations:{endCoverUm:30000,minimumClearGapUm:20000,firstCenterUm:50000,lastCenterUm:Math.round(m.lengthM*1e6)-50000,source:src},candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P150',maximumPitchUm:150000,source:src}]}));
  const request={format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,replayRequest,expectedReplaySHA256:await hashJSON(replay),members:mappings,coverageMode:'selected-members-only',invalidHoopPolicy:'isolate-explicit-hoop'};
  const before=await hashJSON(request),standalone=await selectRcMultiSurfaceHoops(request),quantity=await prepareRcMultiSurfaceHoopReviewQuantities(request,replay),reused=quantity.screening;
  const {report,file,reviewSHA256}=quantity;
  assert.equal(reviewSHA256,await hashJSON({screening:reused,report,file}));
  assert.equal(file.sha256,await sha256(file.content));assert.equal(file.byteCount,new TextEncoder().encode(file.content).length);
  assert.equal(report.inventoryMemberCount,5*args[0]);assert.equal(report.candidateMemberCount,5*args[0]);assert.equal(report.blockedOrMissingMemberCount,0);
  assert.equal(report.quantityRelease,false);assert.equal(report.physicalQuantity,null);assert.equal(report.budgetAmount,null);
  assert.equal(report.candidateSubtotalScope,'complete-inventory');assert.ok(file.content.includes('candidateSubtotalScope'));
  assert.equal(report.sourceModelSHA256,reused.sourceModelSHA256);assert.equal(report.screeningSHA256,await hashJSON(reused));
  let length=0,mass=0;
  for(const r of report.coverage){
   const m=reused.members.find(v=>v.memberId===r.memberId),g=m.ring,d=g.diameterMm,R=g.innerRadiusMm+d/2;
   const perRingM=(2*(g.outerWidthMm+g.outerHeightMm-2*d-4*R)+2*Math.PI*R)/1000;
   const kg=perRingM*Math.PI*(d/2000)**2*g.densityKgM3;
   assert.equal(r.objectId,m.objectId);assert.equal(r.nominalRingCount,m.rings.length);assert.equal(r.physicalAdmission,false);
   assert.ok(Math.abs(r.nominalLengthM-perRingM*m.rings.length)<1e-9);
   assert.ok(Math.abs(r.nominalMassKg-kg*m.rings.length)<1e-9);
   length+=perRingM*m.rings.length;mass+=kg*m.rings.length;
  }
  assert.ok(Math.abs(report.candidateSubtotal.nominalLengthM-length)<1e-8);assert.ok(Math.abs(report.candidateSubtotal.nominalMassKg-mass)<1e-8);
  const changed=structuredClone(request);changed.members[0].geometry.coverMm=35;
  const changedQuantity=await prepareRcMultiSurfaceHoopReviewQuantities(changed,replay);
  assert.notEqual(changedQuantity.report.coverage[0].nominalLengthM,report.coverage[0].nominalLengthM);
  assert.deepEqual(changedQuantity.report.coverage.slice(1),report.coverage.slice(1));
  assert.notEqual(changedQuantity.reviewSHA256,reviewSHA256);
  assert.deepEqual(reused,standalone);assert.equal(await hashJSON(request),before);assert.equal(await hashJSON(replay),request.expectedReplaySHA256);
  assert.equal(reused.members.length,5*args[0]);assert.equal(reused.engineeringApproved,false);assert.equal(reused.quantityRelease,false);
  let cases=0,rings=0,maxError=0;
  for(const m of reused.members){assert.equal(m.status,'conditional-nominal-candidate');const s=m.screened;const orig=replay.members.find(v=>v.memberId===m.memberId);rings+=m.rings.length;
   assert.equal(s.cases.length,orig.actions.length);assert.ok(m.rings.length>0);
   for(const [i,c] of s.cases.entries()){const a=orig.actions[i].frameActionsSI;const x=a.Vy/560,y=a.Vz/560,t=1000*a.T/(2*s.model.effectiveCellAreaMm2);const expected=Math.max(Math.abs(x+t),Math.abs(x-t),Math.abs(y+t),Math.abs(y-t));const error=Math.abs(expected-c.governingDemandNPerMm);assert.ok(error<=1e-10);maxError=Math.max(maxError,error);cases++;}
  }
  const partial=structuredClone(request);partial.members[0].geometry.coverMm=250;const blockedQuantity=await prepareRcMultiSurfaceHoopReviewQuantities(partial,replay),blocked=blockedQuantity.screening;
  assert.equal(blockedQuantity.report.coverage[0].nominalMassKg,null);assert.equal(blockedQuantity.report.blockedOrMissingMemberCount,1);
  assert.deepEqual(blockedQuantity.report.coverage.slice(1),report.coverage.slice(1));
  assert.equal(blockedQuantity.report.candidateSubtotalScope,'partial-inventory');
  assert.ok(Math.abs(blockedQuantity.report.candidateSubtotal.nominalMassKg-(report.candidateSubtotal.nominalMassKg-report.coverage[0].nominalMassKg))<1e-8);
  const allBlocked=structuredClone(request);for(const m of allBlocked.members)m.geometry.coverMm=250;
  const noQuantity=await prepareRcMultiSurfaceHoopReviewQuantities(allBlocked,replay);
  assert.equal(noQuantity.report.candidateSubtotalScope,'no-candidate');assert.equal(noQuantity.report.candidateSubtotal,null);
  assert.equal(noQuantity.report.blockedOrMissingMemberCount,report.inventoryMemberCount);
  assert.ok(noQuantity.report.coverage.every(r=>r.nominalMassKg===null));
  const duplicate=structuredClone(q.combinationRequest);for(const c of duplicate.cases){const model=c.request.model;model.frame.members[1].objectId=model.frame.members[0].objectId;c.request.expectedModelSHA256=await hashJSON(model);}
  await assert.rejects(()=>solveMultiSurfaceLoadCombinations(duplicate),/frame object IDs/i);
  console.log('HOOP_SUBTOTAL_SCOPE',JSON.stringify({storeys:args[0],complete:report.inventoryMemberCount,partial:blockedQuantity.report.candidateMemberCount,allBlocked:noQuantity.report.blockedOrMissingMemberCount,subtotal:null,duplicateRejected:true}));
  const omittedRequest=structuredClone(request);omittedRequest.replayRequest.members.shift();omittedRequest.members.shift();
  const omittedReplay=await replayRcMultiSurfaceFrameFromFreshCombination(omittedRequest.replayRequest,fresh);
  omittedRequest.expectedReplaySHA256=await hashJSON(omittedReplay);
  const omittedQuantity=await prepareRcMultiSurfaceHoopReviewQuantities(omittedRequest,omittedReplay);
  assert.equal(omittedQuantity.report.inventoryMemberCount,report.inventoryMemberCount);
  const missing=omittedQuantity.report.coverage.find(r=>r.memberId===request.members[0].memberId);
  assert.equal(missing.status,'missing-section-mapping');assert.equal(missing.nominalRingCount,null);assert.equal(missing.nominalMassKg,null);
  await assert.rejects(()=>prepareRcMultiSurfaceHoopReviewQuantities(request,omittedReplay),/Stale replay input/);
  assert.equal(blocked.members[0].status,'blocked-invalid-hoop-mapping');assert.equal(blocked.members[0].rings.length,0);assert.deepEqual(blocked.members.slice(1),reused.members.slice(1));
  await assert.rejects(()=>selectRcMultiSurfaceHoopsFromFreshReplay(request,structuredClone(replay)),/same-process fresh RC/);
  const stale=structuredClone(request);stale.replayRequest.members[0].basis+=' changed';await assert.rejects(()=>selectRcMultiSurfaceHoopsFromFreshReplay(stale,replay),/Stale replay input/);
  await assert.rejects(()=>selectRcMultiSurfaceHoopsFromFreshReplay({...request,expectedReplaySHA256:'0'.repeat(64)},replay),/Stale replay result/);
  assert.deepEqual(await verifyRcMultiSurfaceHoopReviewQuantities(request,replay,quantity),quantity);
  const forged=structuredClone(quantity);forged.report.coverage[0].nominalMassKg+=1;
  forged.reviewSHA256=await hashJSON({screening:forged.screening,report:forged.report,file:forged.file});
  await assert.rejects(()=>verifyRcMultiSurfaceHoopReviewQuantities(request,replay,forged),/Stale or mismatched/);
  await assert.rejects(()=>verifyRcMultiSurfaceHoopReviewQuantities(changed,replay,quantity),/Stale or mismatched/);
  // New source revision with an explicit additional synthetic equipment nodal load.
  // This checks a genuine global load change, not an automatic MEP-to-node mapper.
  const revisedProject=structuredClone(q.project);revisedProject.revision++;
  const revisedInput=structuredClone(q.combinationRequest),addedN=1000;
  revisedInput.cases[0].request.model.frame.loadCases[0].nodalLoads[0].forces[2]-=addedN;
  const revision=await bind(normalizeBuildingProject(revisedProject),revisedInput);
  const revisedFresh=await solveMultiSurfaceLoadCombinations(revision.combinationRequest);
  for(const [i,c] of revisedFresh.results.entries()){
   const sum=result=>result.footings.reduce((total,f)=>total+f.centerReaction[0],0);
   const expected=addedN*revision.combinationRequest.combinations[i].factors[0].factor;
   assert.ok(Math.abs(sum(c.result)-sum(fresh.results[i].result)-expected)<1e-6);
  }
  const revisedReplayRequest={...replayRequest,combinationRequest:revision.combinationRequest,expectedCombinationInputSHA256:await hashJSON(revision.combinationRequest),expectedCombinationResultSHA256:await hashJSON(revisedFresh)};
  const revisedReplay=await replayRcMultiSurfaceFrameFromFreshCombination(revisedReplayRequest,revisedFresh);
  const revisedRequest={...request,replayRequest:revisedReplayRequest,expectedReplaySHA256:await hashJSON(revisedReplay)};
  const revisedQuantity=await prepareRcMultiSurfaceHoopReviewQuantities(revisedRequest,revisedReplay);
  assert.notEqual(revisedQuantity.report.sourceRevision,report.sourceRevision);
  assert.notEqual(revisedQuantity.report.combinationResultSHA256,report.combinationResultSHA256);
  assert.equal(revisedQuantity.report.inventoryMemberCount,report.inventoryMemberCount);
  assert.ok(revisedReplay.members.some((m,i)=>m.actions.some((a,j)=>a.frameActionsSI.N!==replay.members[i].actions[j].frameActionsSI.N)));
  await assert.rejects(()=>verifyRcMultiSurfaceHoopReviewQuantities(revisedRequest,revisedReplay,quantity),/Stale or mismatched/);
  assert.deepEqual(await verifyRcMultiSurfaceHoopReviewQuantities(revisedRequest,revisedReplay,revisedQuantity),revisedQuantity);
  assert.equal(await hashJSON(request),before);
  console.log('HOOP_QUANTITY_RECEIVER_REVISION',JSON.stringify({storeys:args[0],members:revisedQuantity.report.inventoryMemberCount,addedN,caseCount:revisedFresh.results.length,oldReceiptRejected:true,forgedReceiptRejected:true}));
  replay.members[0].actions[0].frameActionsSI.Vy+=1;await assert.rejects(async()=>selectRcMultiSurfaceHoopsFromFreshReplay({...request,expectedReplaySHA256:await hashJSON(replay)},replay),/was modified/);
  console.log('FRESH_FRAME_HOOPS',JSON.stringify({storeys:args[0],members:reused.members.length,cases,rings,maxError,unchanged:blocked.members.length-1,nominalLengthM:length,nominalMassKg:mass,quantityReviewOnly:true}));
 }
});

import {receiveSurfaceFootingBudgetRevision} from '../../dist/core/structural-detailing/surface-footing-budget-review.js';
test('paired surface footing budget revision replays actual multi-storey quantities and refuses stale evidence',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args),input=await combinedPreviewRequest(q),original=await hashJSON(input),a=await prepareSurfaceFootingBudgetReview(input);
  const p=structuredClone(q.project);p.revision++;const base=p.bim.elements.find(e=>e.id==='BASE0');base.geometry.height=.45;base.geometry.z=-.45;
  const cr=structuredClone(q.combinationRequest);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;
  const next=await combinedPreviewRequest(await bind(normalizeBuildingProject(p),cr,.45));next.footingMaterialSelections=next.footingMaterialSelections.filter(v=>v.objectId!=='BASE1');next.footingRequest.trials.find(v=>v.objectId==='BASE0').axes.X.count=9;
  const b=await prepareSurfaceFootingBudgetReview(next),pins={beforeReviewSHA256:a.reviewSHA256,afterReviewSHA256:b.reviewSHA256};
  const saved=r=>({report:r.report,file:r.file,reviewSHA256:r.reviewSHA256});
  const revision=await receiveSurfaceFootingBudgetRevision(input,next,saved(a),saved(b),pins),rows=revision.report.rows;
  assert.equal(await hashJSON(input),original);assert.equal(await hashJSON({report:revision.report,file:revision.file}),revision.revisionSHA256);
  assert.equal(rows.length,a.report.rows.length);assert.equal(new Set(rows.map(r=>r.objectId)).size,rows.length);
  const get=id=>rows.find(r=>r.objectId===id);assert.equal(get('BASE0').geometryUnchanged,false);assert.ok(get('BASE0').deltaNominalKg>0);assert.equal(get('BASE1').afterNominalKg,null);assert.equal(get('BASE1').deltaNominalKg,null);
  for(const id of ['BASE2','BASE3']){assert.equal(get(id).deltaNominalKg,0);assert.equal(get(id).geometryUnchanged,true);}
  const mass=(r,id)=>r.preview.elements.filter(e=>e.properties.some(p=>p.name==='HostId'&&p.value===id)).reduce((n,e)=>n+Math.PI*e.geometry.diameter**2/4*Math.hypot(...e.geometry.end.map((x,i)=>x-e.geometry.start[i]))*7850,0);
  for(const row of rows){assert.equal(row.cost,null);assert.equal(row.physicalQuantity,null);if(row.deltaNominalKg!==null)assert.ok(Math.abs(row.deltaNominalKg-(mass(b,row.objectId)-mass(a,row.objectId)))<1e-8);}
  await assert.rejects(()=>receiveSurfaceFootingBudgetRevision(input,next,saved(a),saved(a),pins),/Stale or changed surface budget review/);
  await assert.rejects(()=>receiveSurfaceFootingBudgetRevision(next,input,saved(b),saved(a),{beforeReviewSHA256:b.reviewSHA256,afterReviewSHA256:a.reviewSHA256}),/Expected newer revision/);
  const forged=structuredClone(saved(b));forged.report.rows.find(r=>r.nominalKg!==null).nominalKg+=1;forged.reviewSHA256=await hashJSON({report:forged.report,file:forged.file});
  await assert.rejects(()=>receiveSurfaceFootingBudgetRevision(input,next,saved(a),forged,{...pins,afterReviewSHA256:forged.reviewSHA256}),/Stale or changed surface budget replay/);
  console.log('PAIRED_SURFACE_BUDGET',JSON.stringify({storeys:args[0],rows:rows.length,comparable:rows.filter(r=>r.deltaNominalKg!==null).length,unchanged:rows.filter(r=>r.geometryUnchanged===true).length,revisionSHA256:revision.revisionSHA256,base0Delta:get('BASE0').deltaNominalKg}));
 }
});

test('coupled steel budget review uses same solved frame and native surface inventory',async()=>{
 const {replayRcMultiSurfaceFrameFromFreshCombination}=await import('../../dist/core/structural-detailing/rc-multi-surface-frame-replay.js');
 const {prepareCoupledSteelBudgetReview}=await import('../../dist/core/structural-detailing/coupled-steel-budget-review.js');
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),fresh=await solveMultiSurfaceLoadCombinations(q.combinationRequest);
  const section={widthMm:400,depthMm:400,patches:[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
  const members=q.combinationRequest.cases[0].request.model.frame.members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q.combinationRequest,expectedCombinationInputSHA256:await hashJSON(q.combinationRequest),expectedCombinationResultSHA256:await hashJSON(fresh),members};
  const direct=await replayRcMultiSurfaceFrameFromFreshCombination(replayRequest,fresh);
  const input=await combinedPreviewRequest(q);input.surfaceRequest.designRequest.members=members;
  const preview=await prepareSurfaceFootingNativePreview(input),replay=preview.surface.frameSectionReference;assert.deepEqual(replay,direct);
  const mappings=replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:12,coverMm:30,innerRadiusMm:24,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:300,source:src},truss:{leverArmXmm:280,leverArmYmm:280,cotTheta:1,source:src},stations:{endCoverUm:30000,minimumClearGapUm:20000,firstCenterUm:50000,lastCenterUm:Math.round(m.lengthM*1e6)-50000,source:src},candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P150',maximumPitchUm:150000,source:src}]}));
  const request={format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,replayRequest,expectedReplaySHA256:await hashJSON(replay),members:mappings,coverageMode:'selected-members-only',invalidHoopPolicy:'isolate-explicit-hoop'};
  const pin=await hashJSON(input),review=await prepareCoupledSteelBudgetReview(input,request),r=review.report;
  assert.equal(await hashJSON(input),pin);assert.equal(r.combinationSHA256,await hashJSON(fresh));assert.equal(r.budgetAmount,null);assert.equal(r.quantityRelease,false);
  assert.equal(r.rows.length,review.surface.report.rows.length+5*args[0]);assert.equal(r.rows.filter(v=>v.kind==='frame-longitudinal'&&v.nominalKg===null).length,5*args[0]);
  for(const v of r.rows){assert.equal(v.physicalQuantity,null);assert.equal(v.cost,null);assert.equal(v.unitRate,null);
   if(v.kind==='frame-ideal-ring'){const m=review.hoops.screening.members.find(x=>x.objectId===v.objectId),g=m.ring,d=g.diameterMm,R=g.innerRadiusMm+d/2;const L=(2*(g.outerWidthMm+g.outerHeightMm-2*d-4*R)+2*Math.PI*R)/1000;assert.ok(Math.abs(v.nominalKg-m.rings.length*L*Math.PI*(d/2000)**2*g.densityKgM3)<1e-8);}
   if(v.kind==='surface-footing-straight'&&v.nominalKg!==null){const bars=review.surface.preview.elements.filter(e=>e.properties.some(p=>p.name==='HostId'&&p.value===v.objectId));assert.ok(Math.abs(v.nominalKg-bars.reduce((n,e)=>n+Math.PI*e.geometry.diameter**2/4*Math.hypot(...e.geometry.end.map((x,i)=>x-e.geometry.start[i]))*7850,0))<1e-8);}
  }
  const changed=structuredClone(request);changed.members[0].geometry.coverMm=35;const next=await prepareCoupledSteelBudgetReview(input,changed);const key=changed.members[0].objectId;
  assert.notEqual(next.report.rows.find(v=>v.objectId===key&&v.kind==='frame-ideal-ring').nominalKg,r.rows.find(v=>v.objectId===key&&v.kind==='frame-ideal-ring').nominalKg);
  assert.deepEqual(next.report.rows.filter(v=>v.objectId!==key),r.rows.filter(v=>v.objectId!==key));
  const missing=await prepareCoupledSteelBudgetReview(input,null);assert.ok(missing.report.rows.filter(v=>v.kind==='frame-ideal-ring').every(v=>v.nominalKg===null));
  const stale=structuredClone(request);stale.expectedReplaySHA256='0'.repeat(64);await assert.rejects(()=>prepareCoupledSteelBudgetReview(input,stale),/Stale replay result/);
  assert.equal(review.reviewSHA256,await hashJSON({report:r,file:review.file}));
  console.log('COUPLED_STEEL_REVIEW',JSON.stringify({storeys:args[0],rows:r.rows.length,ready:r.rows.filter(v=>v.nominalKg!==null).length,missing:r.rows.filter(v=>v.nominalKg===null).length,unchanged:r.rows.filter(v=>v.objectId!==key).length,sha:review.reviewSHA256}));
 }
});

test('coupled longitudinal candidate shares the native whole-building solve and isolates explicit geometry failures',async()=>{
 const {prepareCoupledSteelBudgetReview}=await import('../../dist/core/structural-detailing/coupled-steel-budget-review.js');
 const {prepareRcBiaxialCircularBars}=await import('../../dist/core/structural-detailing/rc-biaxial-circular-bars.js');
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),input=await combinedPreviewRequest(q);
  const bars=[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,depthMm:200-y,diameterMm:16})));
  const section={widthMm:400,depthMm:400,patches:prepareRcBiaxialCircularBars(400,400,bars,src).patches,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
  const members=q.combinationRequest.cases[0].request.model.frame.members.map((m,i)=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:i%2?{x:'-z',y:'-y'}:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  input.surfaceRequest.designRequest.members=members;
  const preview=await prepareSurfaceFootingNativePreview(input),replay=preview.surface.frameSectionReference;
  const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q.combinationRequest,expectedCombinationInputSHA256:await hashJSON(q.combinationRequest),expectedCombinationResultSHA256:q.expectedCombinationSHA256,members};
  const mappings=replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,bars:structuredClone(bars),geometry:{sideCoverMm:30,startCoverMm:30,endCoverMm:30,minimumGapMm:20,densityKgM3:7850,sides:12,geometrySource:src,densitySource:src,clearanceSource:src}}));
  const request={replayRequest,expectedReplaySHA256:await hashJSON(replay),members:mappings};
  const pin=await hashJSON({input,request}),review=await prepareCoupledSteelBudgetReview(input,null,request);
  assert.equal(review.report.longitudinalReviewSHA256,review.longitudinal.reviewSHA256);assert.equal(review.report.combinationSHA256,q.expectedCombinationSHA256);
  const candidates=review.report.rows.filter(r=>r.kind==='frame-longitudinal');assert.equal(candidates.length,5*args[0]);assert.ok(candidates.every(r=>r.nominalKg>0&&r.count===4),JSON.stringify(candidates));
  let maxResidual=0;
  for(const r of candidates){const v=review.longitudinal.report.members.find(m=>m.objectId===r.objectId),m=replay.members.find(m=>m.objectId===r.objectId);assert.ok(v.checks.every(c=>c.check.converged));maxResidual=Math.max(maxResidual,...v.checks.map(c=>c.check.maxScaledResidual));assert.ok(Math.abs(r.nominalKg-4*Math.PI*(.016/2)**2*(m.lengthM-.06)*7850)<1e-8);for(const b of v.geometry.solids)assert.ok(Math.abs(Math.hypot(...b.endMm.map((x,i)=>x-b.startMm[i]))/1000-(m.lengthM-.06))<1e-9);}
  const changed=structuredClone(request);changed.members[0].geometry.startCoverMm=50;changed.members[1].bars[0].diameterMm=20;changed.members.pop();
  const next=await prepareCoupledSteelBudgetReview(input,null,changed),keys=r=>JSON.stringify([r.objectId,r.kind]),nextRows=new Map(next.report.rows.map(r=>[keys(r),r]));
  const changedIds=new Set([mappings[0].objectId,mappings[1].objectId,mappings.at(-1).objectId]);
  let unchanged=0;for(const r of review.report.rows){const n=nextRows.get(keys(r));if(r.kind!=='frame-longitudinal'||!changedIds.has(r.objectId)){assert.deepEqual(n,r);unchanged++;}}
  const get=id=>next.report.rows.find(r=>r.objectId===id&&r.kind==='frame-longitudinal');
  assert.ok(Math.abs(candidates.find(r=>r.objectId===mappings[0].objectId).nominalKg-get(mappings[0].objectId).nominalKg-4*Math.PI*(.016/2)**2*.02*7850)<1e-8);
  assert.equal(get(mappings[1].objectId).status,'blocked-invalid-longitudinal-mapping');assert.equal(get(mappings[1].objectId).nominalKg,null);assert.equal(get(mappings.at(-1).objectId).nominalKg,null);
  await assert.rejects(()=>prepareCoupledSteelBudgetReview(input,null,{...request,expectedReplaySHA256:'0'.repeat(64)}),/Stale longitudinal replay/);
  assert.equal(await hashJSON({input,request}),pin);assert.ok(next.report.rows.every(r=>r.physicalQuantity===null&&r.unitRate===null&&r.cost===null));
  console.log('COUPLED_LONGITUDINAL',JSON.stringify({storeys:args[0],members:candidates.length,rows:review.report.rows.length,unchanged,maxResidual,deltaKg:4*Math.PI*(.016/2)**2*.02*7850,missing:2}));
 }
});

test('coupled steel joint cage uses actual same-source longitudinal and hoop candidates',async()=>{
 const {prepareCoupledSteelBudgetReview}=await import('../../dist/core/structural-detailing/coupled-steel-budget-review.js');
 const {prepareRcBiaxialCircularBars}=await import('../../dist/core/structural-detailing/rc-biaxial-circular-bars.js');
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const q=await footingFixture(...args,0,true),input=await combinedPreviewRequest(q);
  const bars=[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,depthMm:200-y,diameterMm:16})));
  const section={widthMm:400,depthMm:400,patches:prepareRcBiaxialCircularBars(400,400,bars,src).patches,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
  const members=q.combinationRequest.cases[0].request.model.frame.members.map((m,i)=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:i%2?{x:'-z',y:'-y'}:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}));
  input.surfaceRequest.designRequest.members=members;
  const preview=await prepareSurfaceFootingNativePreview(input),replay=preview.surface.frameSectionReference;
  const replayRequest={format:'tensorarchitect-rc-multi-surface-frame-replay',schemaVersion:1,combinationRequest:q.combinationRequest,expectedCombinationInputSHA256:await hashJSON(q.combinationRequest),expectedCombinationResultSHA256:q.expectedCombinationSHA256,members};
  const expectedReplaySHA256=await hashJSON(replay),identity=m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256});
  const longitudinal={replayRequest,expectedReplaySHA256,members:replay.members.map(m=>({...identity(m),bars:structuredClone(bars),geometry:{sideCoverMm:30,startCoverMm:30,endCoverMm:30,minimumGapMm:20,densityKgM3:7850,sides:12,geometrySource:src,densitySource:src,clearanceSource:src}}))};
  const hoop={format:'tensorarchitect-rc-multi-surface-hoop-candidate',schemaVersion:1,replayRequest,expectedReplaySHA256,members:replay.members.map(m=>({...identity(m),geometry:{diameterMm:12,coverMm:30,innerRadiusMm:24,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:300,source:src},truss:{leverArmXmm:280,leverArmYmm:280,cotTheta:1,source:src},stations:{endCoverUm:30000,minimumClearGapUm:20000,firstCenterUm:50000,lastCenterUm:Math.round(m.lengthM*1e6)-50000,source:src},candidates:[{id:'P100',maximumPitchUm:100000,source:src},{id:'P150',maximumPitchUm:150000,source:src}]})),coverageMode:'selected-members-only',invalidHoopPolicy:'isolate-explicit-hoop'};
  const cage={members:replay.members.slice(0,3).map(m=>({memberId:m.memberId,objectId:m.objectId,minimumLinkGapMm:2,clearanceSource:src}))};
  const inputPin=await hashJSON({input,hoop,longitudinal,cage}),review=await prepareCoupledSteelBudgetReview(input,hoop,longitudinal,cage);
  assert.equal(review.report.cageReviewSHA256,review.cage.reviewSHA256);assert.equal(review.cage.report.combinationSHA256,q.expectedCombinationSHA256);
  const accepted=review.cage.report.coverage.filter(v=>v.status==='nominal-cage-reference');assert.equal(accepted.length,3,JSON.stringify(review.cage.report.coverage));
  assert.equal(review.cage.files.length,15);
  for(const a of accepted){const m=replay.members.find(v=>v.memberId===a.memberId),g=JSON.parse(review.cage.files.find(f=>f.name===a.files[0]).content);const L=(2*(340+340-24-4*30)+2*Math.PI*30)/1000;
   assert.ok(Math.abs(a.nominalMassKg-7850*(4*Math.PI*.008**2*(m.lengthM-.06)+a.ringCount*Math.PI*.006**2*L))<1e-8);
   assert.equal(g.transverse.rings.length,a.ringCount);assert.equal(g.longitudinal.solids.length,4);assert.ok(g.transverse.enclosure.every(b=>b.pass));assert.ok(g.transverse.clearance.pass);
   assert.equal(review.report.rows.filter(r=>r.objectId===a.objectId).reduce((s,r)=>s+r.nominalKg,0),a.nominalMassKg);
  }
  for(const f of review.cage.files){assert.equal(await sha256(f.content),f.sha256);assert.equal(new TextEncoder().encode(f.content).length,f.byteCount);if(f.name.endsWith('.dxf'))assert.match(f.content,/ENTITIES/);}
  const changed=structuredClone(cage);changed.members[0].minimumLinkGapMm=20;delete changed.members[1].minimumLinkGapMm;
  const next=await prepareCoupledSteelBudgetReview(input,hoop,longitudinal,changed),key=new Set(changed.members.slice(0,2).map(m=>m.objectId));
  assert.equal(next.cage.report.coverage.find(r=>r.objectId===changed.members[0].objectId).reason,'bar-not-enclosed-with-clearance');
  assert.equal(next.cage.report.coverage.find(r=>r.objectId===changed.members[1].objectId).status,'blocked-cage-input');
  assert.ok(next.report.rows.filter(r=>key.has(r.objectId)).every(r=>r.nominalKg===null));
  assert.deepEqual(next.report.rows.filter(r=>!key.has(r.objectId)),review.report.rows.filter(r=>!key.has(r.objectId)));
  assert.equal(next.cage.files.length,5);assert.ok(next.report.rows.every(r=>r.physicalQuantity===null&&r.unitRate===null&&r.cost===null));
  await assert.rejects(()=>prepareCoupledSteelBudgetReview(input,hoop,{...longitudinal,expectedReplaySHA256:'0'.repeat(64)},cage),/Stale longitudinal replay/);
  assert.equal(await hashJSON({input,hoop,longitudinal,cage}),inputPin);
  console.log('COUPLED_JOINT_CAGE',JSON.stringify({storeys:args[0],frameInventory:replay.members.length,accepted:accepted.length,rings:accepted.reduce((n,r)=>n+r.ringCount,0),bars:12,files:review.cage.files.length,blockedAfter:2,unchanged:next.report.rows.filter(r=>!key.has(r.objectId)).length,maxCageKg:Math.max(...accepted.map(r=>r.nominalMassKg)),reviewSHA256:review.cage.reviewSHA256}));
 }
});
