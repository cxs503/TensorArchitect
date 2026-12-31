import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject,applyBimCommands,bimQuantities,listBimObjects} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {solveMultiSurfaceCombinationStability} from '../../dist/core/structural/coupled-frame-stability.js';
import {prepareMultiSurfaceNativeBars} from '../../dist/core/structural-detailing/multi-surface-native-bars.js';
const src='Independent synthetic native surface benchmark';
async function nativeSurfaceFixture(storeys,L,B,H,axis,change=0){
 const p=createBimProject({id:'SYN-'+storeys,name:'Synthetic structure',floorCount:storeys,width:28,depth:18});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.brief.use=axis==='+X'?'office':'residential';p.revision=1+change;
 p.levels.forEach((l,i)=>{l.elevation=i*H;l.height=H+.25;l.slabThickness=.15;});
 p.bim.materials=[{id:'STEEL',name:'Synthetic steel',density:7850,color:'#aaaaaa',unitCost:1000,carbonFactor:1,description:src}];p.bim.authoring=emptyAuthoringData();
 const a=p.bim.authoring,b=p.buildings[0],x=2,y=2,xy=[[x,y],[x+L,y],[x+L,y+B],[x,y+B]].map(q=>[b.x+q[0],b.y+q[1]]),edge=axis==='+X'?1:3;
 a.nodes.push({id:'WA',buildingId:b.id,x,y},{id:'WB',buildingId:b.id,x:x+(axis==='+X'?L:0),y:y+(axis==='+Y'?B:0)});
 for(let j=1;j<=storeys;j++){
  a.walls.push({id:'WALL'+j,levelId:p.levels[j-1].id,startNodeId:'WA',endNodeId:'WB',thickness:.2,heightMode:'fixed',height:H,kind:'internal'});
  p.bim.elements.push({id:'SLAB'+j,name:'Slab '+j,category:'slab',levelId:p.levels[j-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x,y,z:H-.075,width:L,depth:B,height:.15,rotation:0}});
 }
 const project=normalizeBuildingProject(p),sha=await hashJSON(project),rev=project.revision,nodes=[],members=[],plates=[],walls=[],footings=[],nodalLoads=[],E=30e9;
 for(let j=0;j<=storeys;j++)for(let i=0;i<4;i++)nodes.push({id:'N'+j+'_'+i,position:[...xy[i],H*j],restraints:Array(6).fill(j===0)});
 for(let j=1;j<=storeys;j++){
  for(let i=0;i<4;i++){const id='C'+j+'_'+i;members.push({id,objectId:'OBJ'+id,from:'N'+(j-1)+'_'+i,to:'N'+j+'_'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});const f=j===storeys&&i===0?3000:0;nodalLoads.push({nodeId:'N'+j+'_'+i,forces:[axis==='+X'?f:0,axis==='+Y'?f:0,-40000],moments:[0,0,0]});}
  plates.push({id:'P'+j,objectId:'SLAB'+j,elevationM:H*j,elevationSource:src,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:1000,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({surfaceNodeId:'P'+i,frameNodeId:'N'+j+'_'+i,source:src}))});
  walls.push({id:'W'+j,objectId:'WALL'+j,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[...xy[0],H*(j-1)],lengthM:axis==='+X'?L:B,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.2,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[j===1&&i<2,j===1&&i<2],force:[0,0],supportSource:src,loadSource:src}))},connections:[[0,0],[0,1],[1,0],[1,1]].map(([h,i])=>({surfaceNodeId:'W'+i+':'+h,frameNodeId:'N'+(j-1+h)+'_'+(i?edge:0),source:src}))});
 }
 for(let i=0;i<4;i++){footings.push({id:'F'+i,objectId:'BASE'+i,nodeId:'N0_'+i,centerM:[...xy[i],0],lengthM:1.5,widthM:1.5,subgradeModulusNPerM3:1e9,source:src});nodalLoads.push({nodeId:'N0_'+i,forces:[0,0,-22500],moments:[0,0,0]});}
 const frame={id:'F',sourceModelHash:sha,sourceRevision:rev,units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.4*.4,Iy:.4**4/12,Iz:.4**4/12,J:.0036,source:src}],loadCases:[{id:'L',source:src,nodalLoads}]};
 const model={frame,plates,walls,footings},request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:rev,expectedSourceModelSHA256:sha,expectedModelSHA256:await hashJSON(model)};
 const stabilityRequest={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:{format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request}],combinations:[{id:'characteristic',source:src,factors:[{caseId:'G',factor:1}]},{id:'strength',source:src,factors:[{caseId:'G',factor:2}]}]}};
 const s=await solveMultiSurfaceCombinationStability(stabilityRequest),candidates=[{id:'D8',diameterMm:8,maximumPitchMm:200,source:src}];
 const wallDesign={effectiveStressMPa:300,yieldMPa:400,minimumUAreaMm2PerM:200,minimumVAreaMm2PerM:200,coverMm:20,minimumGapMm:10,maximumPitchMm:250,densityKgM3:7850,steelSource:src,detailSource:src,modelSource:src,midplaneSource:src,densitySource:src};
 const slabDesign={leverArmMm:60,effectiveSteelStressMPa:300,minimumAreaMm2PerM:200,coverMm:16,clearGapMm:5,maximumPitchMm:250,densityKgM3:7850,geometrySource:src,steelSource:src,ruleSource:src};
 const designRequest={format:'tensorarchitect-multi-surface-design-reference',schemaVersion:1,stabilityRequest,expectedStabilitySHA256:await hashJSON(s),bearing:null,members:[],slabDesigns:[{surfaceId:'P1',objectId:'SLAB1',design:slabDesign,candidates}],wallDesigns:[{surfaceId:'W1',objectId:'WALL1',design:wallDesign,candidates}]};
 return {project,expectedProjectSHA256:sha,designRequest,hostSelections:[{objectId:'SLAB1',kind:'slab',materialId:'STEEL',source:src},{objectId:'WALL1',kind:'wall',materialId:'STEEL',source:src},{objectId:'SLAB2',kind:'slab',materialId:'STEEL',source:src}]};
}
test('fresh multi-storey surface candidates become review-only editable native bars and roundtrip IFC',async()=>{
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const input=await nativeSurfaceFixture(...args),r=await prepareMultiSurfaceNativeBars(input);
  assert.deepEqual(r.reviews.map(v=>v.status),['native-review-candidates-prepared','native-review-candidates-prepared','missing-explicit-candidate']);assert.equal(r.quantityRelease,false);assert.equal(r.physicalBIMWriteback,false);assert.equal(r.wholeBuildingBIMVerified,false);assert.equal(await hashJSON(input.project),input.expectedProjectSHA256);
  const preview=applyBimCommands(input.project,r.elements.map(value=>({op:'add',collection:'elements',value})),{expectedRevision:input.project.revision});
  const quantities=bimQuantities(preview,{objectIds:r.elements.map(e=>e.id)});assert.equal(quantities.totals.physicalCount,0);assert.equal(quantities.totals.knownCost,0);assert.equal(quantities.totals.netVolume,0);assert.equal(quantities.reviewOnlyTotals.count,r.elements.length);
  const objects=listBimObjects(preview),native=objects.filter(o=>r.elements.some(e=>e.id===o.id));assert.equal(native.length,r.elements.length);
  for(const rec of r.reviews.filter(v=>v.quantity)){const host=objects.find(o=>o.id===rec.objectId),bars=native.filter(o=>rec.elementIds.includes(o.id));let vol=0,len=0;for(const o of bars){const g=o.geometry,L=Math.hypot(...g.end.map((x,i)=>x-g.start[i])),v=Math.PI*g.diameter**2/4*L;vol+=v;len+=L;assert.ok(Math.abs(o.quantities.netVolume-v)<1e-10);assert.ok(o.bounds.min.every((x,i)=>x>=host.bounds.min[i]-1e-8)&&o.bounds.max.every((x,i)=>x<=host.bounds.max[i]+1e-8));}assert.ok(Math.abs(vol-rec.quantity.volumeM3)<1e-10);assert.ok(Math.abs(vol*7850-rec.quantity.massKg)<1e-8);assert.ok(Math.abs(len-rec.quantity.lengthM)<1e-8);}
  const ifc=exportBIMIFC(preview,{createdAt:'2000-01-01T00:00:00.000Z'}),round=importBIMIFC(ifc);assert.equal(round.validation.status,'passed',JSON.stringify(round.diagnostics));assert.equal((ifc.match(/=IFCREINFORCINGBAR\(/g)||[]).length,r.elements.length);assert.deepEqual(round.project.bim.elements.filter(e=>r.elements.some(b=>b.id===e.id)),preview.bim.elements.filter(e=>r.elements.some(b=>b.id===e.id)));
  const bad=structuredClone(input);bad.hostSelections[0].materialId='MISSING';const isolated=await prepareMultiSurfaceNativeBars(bad);assert.equal(isolated.reviews[0].status,'requires-correction');assert.deepEqual(isolated.elements,r.elements.filter(e=>r.reviews[1].elementIds.includes(e.id)));
  const next=await nativeSurfaceFixture(args[0],args[1]+.5,...args.slice(2),1);await assert.rejects(()=>prepareMultiSurfaceNativeBars({...next,designRequest:input.designRequest}),/not current BIM/);const replay=await prepareMultiSurfaceNativeBars(next);assert.notEqual(replay.designSHA256,r.designSHA256);assert.notEqual(replay.elementsSHA256,r.elementsSHA256);assert.equal(replay.sourceRevision,input.project.revision+1);
  if(args[0]===2){
   const invalid=structuredClone(input);invalid.project.bim.elements.find(e=>e.id==='SLAB1').geometry.width+=.1;invalid.project.bim.authoring.openings.push({id:'OPEN1',wallId:'WALL1',kind:'window',offset:1,width:1,height:1,sill:.8});invalid.project.revision++;invalid.project=normalizeBuildingProject(invalid.project);invalid.expectedProjectSHA256=await hashJSON(invalid.project);
   const sr=invalid.designRequest.stabilityRequest;for(const e of sr.combinationRequest.cases){e.request.expectedSourceRevision=invalid.project.revision;e.request.expectedSourceModelSHA256=invalid.expectedProjectSHA256;e.request.model.frame.sourceRevision=invalid.project.revision;e.request.model.frame.sourceModelHash=invalid.expectedProjectSHA256;e.request.expectedModelSHA256=await hashJSON(e.request.model);}invalid.designRequest.expectedStabilitySHA256=await hashJSON(await solveMultiSurfaceCombinationStability(sr));
   const blocked=await prepareMultiSurfaceNativeBars(invalid);assert.equal(blocked.elements.length,0);assert.match(blocked.reviews[0].reason,/dimensions or midplane/);assert.match(blocked.reviews[1].reason,/without openings/);
   console.log('NATIVE_MISMATCH',JSON.stringify(blocked.reviews.map(v=>({status:v.status,reason:v.reason??null}))));
  }
  console.log('NATIVE_RESULT',JSON.stringify({storeys:args[0],axis:args[4],bars:r.elements.length,quantities:r.reviews.map(x=>x.quantity),ifcBytes:Buffer.byteLength(ifc),ifcRoundtrip:round.validation.status,changedBars:replay.elements.length,quantityRelease:r.quantityRelease}));
 }
});

test('all active surface hosts are accounted for and mapped hosts selected on both model revisions',async()=>{
 function allHosts(input){
  const d=input.designRequest,model=d.stabilityRequest.combinationRequest.cases[0].request.model;
  d.slabDesigns=model.plates.map(p=>({...d.slabDesigns[0],surfaceId:p.id,objectId:p.objectId}));
  d.wallDesigns=model.walls.map(p=>({...d.wallDesigns[0],surfaceId:p.id,objectId:p.objectId}));
  input.hostSelections=[...d.slabDesigns.map(p=>({objectId:p.objectId,kind:'slab'})),...d.wallDesigns.map(p=>({objectId:p.objectId,kind:'wall'}))].map(p=>({...p,materialId:'STEEL',source:src}));return input;
 }
 for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
  const partial=await nativeSurfaceFixture(...args),old=await prepareMultiSurfaceNativeBars(partial);
  const active=listBimObjects(partial.project).filter(o=>['wall','slab'].includes(o.category)&&o.phase!=='demolished');assert.deepEqual(old.surfaceCoverage.map(x=>x.objectId).sort(),active.map(x=>x.id).sort());assert.equal(old.surfaceCoverage.filter(x=>x.selectionStatus==='not-selected').length,active.length-3);
  const input=allHosts(partial),original=await hashJSON(input.project),r=await prepareMultiSurfaceNativeBars(input);
  const next=allHosts(await nativeSurfaceFixture(args[0],args[1]+.5,...args.slice(2),1));
  await assert.rejects(()=>prepareMultiSurfaceNativeBars({...next,designRequest:input.designRequest}),/not current BIM/);
  const replay=await prepareMultiSurfaceNativeBars(next);assert.notEqual(replay.elementsSHA256,r.elementsSHA256);
  const records=[];
  for(const [request,result] of [[input,r],[next,replay]]){
   assert.equal(result.quantityRelease,false);assert.equal(result.engineeringApproved,false);
   const cover=result.surfaceCoverage,selected=cover.filter(x=>x.selectionStatus==='selected'),omitted=cover.filter(x=>x.selectionStatus!=='selected');
   assert.deepEqual(cover.map(x=>x.objectId).sort(),listBimObjects(request.project).filter(o=>['wall','slab'].includes(o.category)&&o.phase!=='demolished').map(o=>o.id).sort());
   assert.equal(selected.length,2*args[0]);assert.ok(selected.every(x=>x.status==='native-review-candidates-prepared'&&x.cases.length===2&&x.cases.every(c=>c.status==='sampled-actions-recovered'&&c.elementCount>0)),JSON.stringify(cover));
   assert.ok(omitted.length>0&&omitted.every(x=>x.status==='missing-explicit-host-selection'&&x.barCount===0&&x.cases.every(c=>c.status==='missing-analysis-object')),JSON.stringify(omitted));
   assert.equal(cover.reduce((s,x)=>s+x.barCount,0),result.elements.length);
   let preview=request.project;for(let i=0;i<result.elements.length;i+=300)preview=applyBimCommands(preview,result.elements.slice(i,i+300).map(value=>({op:'add',collection:'elements',value})),{expectedRevision:preview.revision});
   const q=bimQuantities(preview,{objectIds:result.elements.map(e=>e.id)});assert.equal(q.totals.physicalCount,0);assert.equal(q.reviewOnlyTotals.count,result.elements.length);
   let maxMassErrorKg=0;for(const row of result.reviews){const mass=result.elements.filter(e=>row.elementIds.includes(e.id)).reduce((s,e)=>s+Math.PI*e.geometry.diameter**2/4*Math.hypot(...e.geometry.end.map((x,i)=>x-e.geometry.start[i]))*7850,0);maxMassErrorKg=Math.max(maxMassErrorKg,Math.abs(mass-row.quantity.massKg));}assert.ok(maxMassErrorKg<1e-8);
   const ifc=exportBIMIFC(preview,{createdAt:'2000-01-01T00:00:00.000Z'}),round=importBIMIFC(ifc);assert.equal(round.validation.status,'passed',JSON.stringify(round.diagnostics));assert.equal((ifc.match(/=IFCREINFORCINGBAR\(/g)||[]).length,result.elements.length);
   assert.deepEqual(round.project.bim.elements.filter(e=>result.elements.some(b=>b.id===e.id)),preview.bim.elements.filter(e=>result.elements.some(b=>b.id===e.id)));
   records.push({sourceRevision:result.sourceRevision,projectSHA256:result.projectSHA256,designSHA256:result.designSHA256,elementsSHA256:result.elementsSHA256,coverage:cover,barCount:result.elements.length,maxMassErrorKg,ifcBytes:Buffer.byteLength(ifc),ifcRoundtrip:round.validation.status,quantityRelease:result.quantityRelease});
  }
  assert.equal(await hashJSON(input.project),original);
  console.log('FULL_SURFACE_COVERAGE',JSON.stringify({storeys:args[0],use:args[4]==='+X'?'office':'residential',partial:old.surfaceCoverage,records,staleRejected:true}));
 }
});
