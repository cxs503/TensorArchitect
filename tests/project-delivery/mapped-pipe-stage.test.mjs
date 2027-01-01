import test from 'node:test';
import {mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {checkOpeningHostReceipt} from './opening-host-receipt-check.mjs';
import {checkPipeProfileReceipt} from './pipe-profile-receipt-check.mjs';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {hashJSON,sha256,utf8} from '../../dist/core/production-data.js';
import {addMappedPipeStage,runMappedPipeProductionTool,MAPPED_PIPE_TOOL} from '../../dist/core/project-delivery/mapped-pipe-stage.js';
import {previewMappedPipeStage,readMappedPipeStageExportRequest,createProductionController,prepareMappedPipeProductionTask,mappedPipeRequestFromTask} from '../../dist/design-production-ui.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
const time='2026-12-28T00:00:00.000Z';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
async function prepare(request,revision){
 const project=request.raw.pressureInput.batchInput.project,w=createDesignProduction({project});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];
 const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time});request.expectedWorkspaceSHA256=report.workspaceSHA256;
 return {workspace,report,baseline:await capture(workspace,report,revision)};
}
async function capture(workspace,report,revision){
 const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'synthetic-stage',name:'synthetic stage',stage:'design',revision,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:'doc',scope:'local'}]},modelText=JSON.stringify(workspace.project),buildingRecord={id:'doc',project:workspace.project,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
 const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}},raw=JSON.stringify(record),productionRecord={...record,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
 return captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord});
}
for(const {floors,linked} of [{floors:2,linked:false},{floors:4,linked:false},{floors:2,linked:true},{floors:1,linked:true}])test('mapped pipe stage revision '+floors+' floors'+(linked?' linked review':''),async()=>{
 const {createBuildingProject,normalizeBuildingProject}=await import('../../dist/core/building-project.js'),{emptyBimData}=await import('../../dist/core/bim-schema.js'),{hashJSON}=await import('../../dist/core/production-data.js');
 const {psychrometricState,mixMoistAir}=await import('../../dist/core/hvac/psychrometrics.js'),{buildRoomConditionBatch}=await import('../../dist/core/hvac/room-condition-batch.js');
 const {buildRoomConditionZonedPressureHandoff:pressure,buildRoomConditionZonedPressureThermalHandoff:thermal}=await import('../../dist/core/hvac/room-condition-pressure-handoff.js');
 const {buildZonedSharedCooling:run,verifyZonedSharedCooling:verify}=await import('../../dist/core/energy/zoned-shared-cooling.js');
 const src='Independent synthetic design assumptions; not certified equipment',sources={temperatureC:src,relativeHumidity:src,pressurePa:src},p=createBuildingProject({floorCount:floors});p.schemaVersion=2;p.bim=emptyBimData();
 if(floors===1){p.id='synthetic-residential-pipe';p.name='Synthetic single-level residence';p.brief.use='residential';p.buildings[0].name='Synthetic residence';for(const s of p.spaces)if(['office','meeting'].includes(s.kind)){s.kind='residential';s.name='Residential '+s.id;}for(const s of p.program)if(['office','meeting'].includes(s.kind)){s.kind='residential';s.name='Residential '+s.id;}p.provenance.reference='Independent synthetic residential-purpose geometry';}
 const nz=floors===1?1:floors===2?2:3,zoneIds=Array.from({length:nz},(_,i)=>'zone-'+i),plantIds=floors<=2?['plant-A']:['plant-A','plant-B'];
 p.bim.systems=[...zoneIds,...plantIds].map(id=>({id,name:id,discipline:'mechanical',description:src}));
 const add=(id,systemId,category,properties=[])=>{p.bim.elements.push({id,name:id,category,levelId:p.levels[0].id,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:src,classification:null,properties,geometry:category==='duct'?{kind:'segment',start:[0,0,2],end:[1,0,2],section:'rectangle',width:.6,height:.4,wallThickness:.01}:{kind:'box',x:0,y:0,z:2,width:.4,depth:.4,height:.4,rotation:0}});return id;};
 for(const k of plantIds){add(k+'-unit',k,'equipment');add(k+'-pump',k,'equipment');}
 const supply={temperatureC:15,relativeHumidity:.6,pressurePa:101325,sources},air=psychrometricState(supply),outdoor={temperatureC:34,relativeHumidity:.65,source:src},oa=psychrometricState({...supply,temperatureC:34,relativeHumidity:.65});
 const systems=[],ext=[],roomInputs=[],ref=[];
 for(const [i,k] of zoneIds.entries()){
  const water=plantIds[i===2?1:0],ret=psychrometricState({...supply,temperatureC:26+i,relativeHumidity:.55}),stream=(v,m)=>({temperatureC:v.temperatureC,relativeHumidity:v.relativeHumidity,dryAirKgS:m,sources:{temperatureC:src,relativeHumidity:src,dryAirKgS:src}}),mix=mixMoistAir({pressurePa:101325,sources:{pressurePa:src},streams:[stream(oa,.4),stream(ret,.6)]}).outlet;
  const component=(name,loss,v,cat='duct',props=[])=>({objectId:add(k+'-'+name,k,cat,props),lossK:loss/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:10,source:src});
  const vs=air.specificVolumeM3PerKgDryAir,vr=ret.specificVolumeM3PerKgDryAir,vo=oa.specificVolumeM3PerKgDryAir,P=110+30*i,slope=2+i,Kb=50000+10000*i;
  const l={topologySource:src,fan:{objectId:add(k+'-fan',k,'equipment'),specificVolumeM3PerKgDryAir:vs,humidityRatio:air.humidityRatio,densityKgM3:(1+air.humidityRatio)/vs,densitySource:src,curveSource:src,curve:[{flowM3S:0,totalPressurePa:P,totalEfficiency:.5},{flowM3S:10,totalPressurePa:P-10*slope,totalEfficiency:.5}]},commonSupply:[component('cs',2,vs)],commonReturn:[component('cr',3,vr)],internal:[component('coil',4,mix.specificVolumeM3PerKgDryAir,'equipment',[{set:'TensorArchitectChilledWater',name:'SystemId',type:'text',value:water,unit:''}])],recirculation:[component('recirc',16,vr)],outdoor:[component('outside',15,vo)],exhaust:[component('exhaust',21,vr)],rooms:[]};
  const selected=p.spaces.filter(s=>Math.min(nz-1,Math.floor(p.levels.findIndex(v=>v.id===s.levelId)*nz/floors))===i);
  for(const [j,s] of selected.entries()){
   const t=component('terminal-'+j,.55*Kb,vs,'equipment'),r=component('return-'+j,.45*Kb,vr,'equipment');l.rooms.push({spaceId:s.id,supply:[t],return:[r],minimumSupplyM3S:.001,maximumSupplyM3S:1,minimumOutdoorDryAirKgS:0,source:src});
   roomInputs.push({spaceId:s.id,terminalId:t.objectId,temperatureC:26+i,relativeHumidity:.55,stateSource:src,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:src}],internalSensibleW:100,moistureKgS:.00001,loadSource:src,minimumSupplyM3S:0,minimumSupplySource:src,mappingSource:src});
  }
  const K=2+3+4+5.76+Kb/l.rooms.length**2,m=2*P/(slope*vs+Math.sqrt((slope*vs)**2+4*K*P));ref.push({m,ret});
  systems.push({systemId:k,spaceIds:selected.map(s=>s.id),source:src,loopInput:l});ext.push({systemId:k,outdoor,coil:{objectId:l.internal[0].objectId,minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:src}});
 }
 // Keep native discipline validation: pipe systems are plumbing, explicitly linked to a mechanical plant.
 for(const plant of plantIds)p.bim.systems.push({id:plant+'-water',name:plant+'-water',discipline:'plumbing',description:src});
 for(const [i,k] of zoneIds.entries()){
  const plant=plantIds[i===2?1:0],pid=add(k+'-water-pipe',plant+'-water','pipe',[{set:'TensorArchitectChilledWater',name:'SystemId',type:'text',value:plant,unit:''}]);
  p.bim.elements.find(e=>e.id===pid).geometry={kind:'segment',section:'circle',start:[0,i,2],end:[floors*5,i,2],diameter:.08,wallThickness:.004};
 }
 const unlinkedId=add('unlinked-water-pipe',plantIds[0]+'-water','pipe');
 p.bim.elements.find(e=>e.id===unlinkedId).geometry=structuredClone(p.bim.elements.find(e=>e.id===zoneIds[0]+'-water-pipe').geometry);
 let previous=null;
 for(const factor of [1,2]){
 const input=structuredClone(p);
 if(factor===2){input.revision++;input.bim.elements.find(e=>e.id===zoneIds[0]+'-water-pipe').geometry.end[0]*=2;}
 const project=normalizeBuildingProject(input),digest=await hashJSON(project),by=new Map(project.bim.elements.map(e=>[e.id,e])),replaySystems=structuredClone(systems);
 for(const {loopInput:l} of replaySystems){l.project=project;l.expectedProjectSHA256=digest;for(const c of [l.fan,...['commonSupply','commonReturn','internal','recirculation','outdoor','exhaust'].flatMap(k=>l[k]),...l.rooms.flatMap(r=>[...r.supply,...r.return])])c.objectSHA256=await hashJSON(by.get(c.objectId));}
 const batchInput={project,expectedProjectSHA256:digest,conditions:[{conditionId:'base',conditionSource:src,supply,rooms:roomInputs}]},pressureInput={batchInput,batchReceipt:await buildRoomConditionBatch(batchInput),systemConditions:[{conditionId:'base',systems:replaySystems}]},raw={pressureInput,pressureReceipt:await pressure(pressureInput),thermalConditions:[{conditionId:'base',systems:ext}]},receipt=await thermal(raw);
 assert.equal(receipt.conditions[0].completeRoomService,true,JSON.stringify(receipt.conditions[0].systems.map(z=>[z.status,z.reason,z.thermalDelivery?.issues])));
 const plants=[];for(const k of plantIds){const unit=k+'-unit',coils=[];for(const e of project.bim.elements.filter(e=>e.category==='equipment'&&e.properties.some(p=>p.set==='TensorArchitectChilledWater'&&p.name==='SystemId'&&p.value===k)))coils.push({airSystemId:e.systemId,coilObjectId:e.id,coilObjectSHA256:await hashJSON(e)});
  plants.push({systemId:k,equipmentObjectSHA256:await hashJSON(by.get(unit)),equipment:{id:unit,source:src,powerBoundary:'unit-running-electric-input',partLoadFractions:[.05,1],temperatureRows:[{ambientC:20,availableCoolingKW:120,cop:[4,4]},{ambientC:40,availableCoolingKW:100,cop:[3,3]}]},source:src,boundary:'unit-running-electric-input-excludes-fans-pumps-reheat-plus-explicit-separate-auxiliary',coils});}
 const basis={projectSHA256:digest,sourceRevision:project.revision,thermalReceiptSHA256:await hashJSON(receipt),plants,conditions:[{conditionId:'base',plants:plantIds.map(systemId=>({systemId,ambientC:30,auxiliaryKW:.2,source:src}))}]};
 const {buildZonedSharedHydronics:water,verifyZonedSharedHydronics:check}=await import('../../dist/core/energy/zoned-shared-hydronics.js');
 const cool=await run(raw,receipt,basis),fluid={densityKgM3:1000,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:src},waterPlants=[];
 for(const plant of plants){const systemId=plant.systemId,pumpId=systemId+'-pump';waterPlants.push({systemId,fluid,network:{basis:'closed-fixed-open-parallel-quadratic',commonCoefficient:1e5,branches:plant.coils.map(c=>({coilObjectId:c.coilObjectId,coefficient:1e6,source:src})),pumps:[{objectSHA256:await hashJSON(by.get(pumpId)),curve:{id:pumpId,enabled:true,shutoffHeadM:15,pumpCoefficient:2e5,branchCoefficient:1e5,minimumFlowM3S:0,maximumFlowM3S:.008,curveSource:src,branchSource:src,stateSource:src}}],source:src}});}
 const hb={projectSHA256:digest,sourceRevision:project.revision,coolingReceiptSHA256:await hashJSON(cool),conditions:[{conditionId:'base',plants:waterPlants}]};
 const geo=structuredClone(hb);
 for(const plant of geo.conditions[0].plants)for(let i=0;i<plant.network.branches.length;i++){
  const old=plant.network.branches[i],zone=old.coilObjectId.replace(/-coil$/,''),pipe=by.get(zone+'-water-pipe');
  plant.network.branches[i]={coilObjectId:old.coilObjectId,remainingCoefficient:1e6,source:src,pipeSegments:[{objectId:pipe.id,objectSHA256:await hashJSON(pipe),frictionFactor:.02,minorLossK:1,source:src}]};
 }
 const gh=await water(raw,receipt,basis,cool,geo);
 let request={raw,thermalReceipt:receipt,coolingBasis:basis,coolingReceipt:cool,hydronicBasis:geo,hydronicReceipt:gh,currency:'CNY',rates:gh.pipeQuantity.objects.map(v=>({objectId:v.objectId,objectSHA256:v.objectSHA256,unitRate:50,priceSource:'synthetic quote',priceDate:'2026-12-28'}))};const original=await hashJSON(request.raw.pressureInput.batchInput.project);let {workspace,report,baseline}=await prepare(request,factor);
 const asFile=v=>new File([JSON.stringify(v)],'mapped-pipe-request.json',{type:'application/json'});
 if(linked){
  const controller=createProductionController();
  if(previous){workspace.tasks.push(structuredClone(previous.task));workspace.reviews=structuredClone(previous.reviews);}
  controller.load(workspace);await controller.run({createdAt:time});request.expectedWorkspaceSHA256=controller.state().report.workspaceSHA256;
  if(previous){const before=await hashJSON(controller.state().workspace);assert.equal(controller.state().report.tasks.find(t=>t.id==='pipe-review').status,'stale');assert.equal((await prepareMappedPipeProductionTask(asFile(request),controller,{taskId:'pipe-review'})).discarded,true);assert.equal(await hashJSON(controller.state().workspace),before);}
  const adopted=await prepareMappedPipeProductionTask(asFile(request),controller,{taskId:'pipe-review',confirmReplace:async()=>true});assert.equal(adopted.objectCount,zoneIds.length);
  assert.equal(controller.state().report,null);await controller.run({createdAt:time});
  const r=controller.state().report,pipe=r.tasks.find(t=>t.id==='pipe-review');assert.equal(pipe.status,'calculated',pipe.error?.message);
  if(previous){assert.equal(r.reviews.filter(v=>v.taskId==='pipe-review'&&v.status==='stale-record').length,2);assert.equal(r.reviews.find(v=>v.taskId==='independent-pump').status,'current-record');assert.equal(pipe.id,previous.task.id);assert.notEqual(pipe.resultSHA256,previous.taskResult);}
  controller.edit(w=>{for(const role of ['checker','reviewer'])w.reviews.push({id:'pipe-'+factor+'-'+role,taskId:'pipe-review',role,reviewer:'Synthetic review fixture',date:time,decision:previous?'changes-requested':'accepted',resultSHA256:pipe.resultSHA256,note:'Software test; no professional signoff'});if(!previous)w.reviews.push({id:'pump-review',taskId:'independent-pump',role:'checker',reviewer:'Synthetic review fixture',date:time,decision:'accepted',resultSHA256:r.tasks.find(t=>t.id==='independent-pump').resultSHA256,note:''});});
  await controller.run({createdAt:time});const session=controller.session();controller.restore(session);await controller.run({createdAt:time});
  const final=controller.state();workspace=final.workspace;report=final.report;baseline=await capture(workspace,report,factor);request=await mappedPipeRequestFromTask(final,'pipe-review');
  assert.equal(report.reviews.filter(v=>v.taskId==='pipe-review'&&v.status==='current-record').length,2);assert.ok(report.reviews.every(v=>!v.professionalSignoff&&!v.identityVerified));
 }
 const state={workspace,report,canExport:true};
 const preview=await previewMappedPipeStage(asFile(request),state);
 assert.equal(preview.previewOnly,true);assert.equal(preview.liveWorkspaceVerified,false);assert.equal(preview.engineeringApproved,false);assert.equal(preview.fileCount,5);
 near(preview.binding.knownCost,50*floors*5*(zoneIds.length-1+factor));assert.equal(preview.binding.totalCost,null);
 assert.equal(await hashJSON(workspace),report.workspaceSHA256);
 if(previous){await assert.rejects(previewMappedPipeStage(asFile(previous.request),state),/版本不一致/);}
 await assert.rejects(readMappedPipeStageExportRequest(asFile(request),{...state,canExport:false}),/请先运行/);
 const opts={createdAt:time,projectBaseline:baseline,mappedPipeStage:request};
 const stage=await createProductionDelivery(workspace,opts),received=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256}),i=received.mappedPipeStage;
 assert.equal(i.reconstructed,true);assert.equal(i.fileCount,5);if(linked){assert.equal(i.productionTask.taskId,'pipe-review');assert.equal(i.productionTask.resultSHA256,report.tasks.find(t=>t.id==='pipe-review').resultSHA256);assert.equal(received.reviews.filter(v=>v.taskId==='pipe-review'&&v.status==='current-record').length,2);assert.ok(received.reviews.every(v=>!v.professionalSignoff&&!v.identityVerified));}assert.equal(i.totalCost,null);assert.equal(i.wholeNetworkQuantityComplete,false);near(i.knownCost,50*floors*5*(zoneIds.length-1+factor));
 const members=await readStageDeliveryMembers(stage.bytes),budget=readStageDeliveryJSON(members.get('mapped-pipe-stage/budget.json'),'budget.json');
 assert.deepEqual(preview.lines,budget.lines);assert.deepEqual(preview.binding,received.mappedPipeStage&&Object.fromEntries(Object.entries(received.mappedPipeStage).filter(([k])=>!['reconstructed','fileCount'].includes(k))));
 if(previous){near(i.knownCost-previous.index.knownCost,50*floors*5);assert.deepEqual(budget.lines.filter(r=>r.objectId!=='zone-0-water-pipe'),previous.budget.lines.filter(r=>r.objectId!=='zone-0-water-pipe'));assert.equal(report.tasks[0].resultSHA256,previous.pump);const old=structuredClone(previous.request);old.expectedWorkspaceSHA256=request.expectedWorkspaceSHA256;await assert.rejects(addMappedPipeStage(workspace,report,old,()=>{}),/foreign or stale model/);}
 if(factor===2){const missing=structuredClone(request);missing.rates.shift();if(linked){await assert.rejects(addMappedPipeStage(workspace,report,missing,()=>{}),/task replay mismatch/);delete missing.productionTaskId;} let reportBudget;const m=await addMappedPipeStage(workspace,report,missing,(n,c)=>{if(n.endsWith('/budget.json'))reportBudget=JSON.parse(c)});assert.equal(m.unpricedCount,1);assert.equal(m.totalCost,null);assert.equal(reportBudget.lines.filter(r=>r.amount===null).length,1);
 const partial=await previewMappedPipeStage(asFile(missing),state);assert.deepEqual(partial.binding,m);assert.deepEqual(partial.lines,reportBudget.lines);assert.equal(partial.binding.totalCost,null);
 const forged=structuredClone(request);forged.hydronicReceipt.pipeQuantity.knownLengthM++;await assert.rejects(addMappedPipeStage(workspace,report,forged,()=>{}),/stale or altered/);await assert.rejects(previewMappedPipeStage(asFile(forged),state),/stale or altered/);
 const stale=structuredClone(request);stale.rates[0].objectSHA256='0'.repeat(64);await assert.rejects(addMappedPipeStage(workspace,report,stale,()=>{}),/stale rate/);assert.equal(await hashJSON(request.raw.pressureInput.batchInput.project),original);}
 if(linked&&process.env.TA_PIPE_REVIEW_DIR){const dir=process.env.TA_PIPE_REVIEW_DIR;mkdirSync(dir,{recursive:true});writeFileSync(`${dir}/${floors}-${factor}.zip`,stage.bytes);}
 previous={index:i,budget,pump:report.tasks[0].resultSHA256,request,task:workspace.tasks.find(t=>t.id==='pipe-review'),reviews:workspace.reviews,taskResult:report.tasks.find(t=>t.id==='pipe-review')?.resultSHA256};console.log(JSON.stringify({floors,factor,cost:i.knownCost,mapped:i.mappedCount,members:received.memberCount,stageSHA256:stage.zipSHA256}));
 }
});

for(const floors of [2,4])test('room drainage stage revision '+floors+' floors',async()=>{
 const {createBuildingProject,normalizeBuildingProject}=await import('../../dist/core/building-project.js'),{emptyBimData}=await import('../../dist/core/bim-schema.js');
 const {buildRoomDrainageDemandHandoff}=await import('../../dist/core/plumbing/room-drainage-demand-handoff.js'),{buildRoomDrainageQuantityHandoff}=await import('../../dist/core/plumbing/room-drainage-quantity-handoff.js');
 const p=createBuildingProject({floorCount:floors}),src='Explicit synthetic design and price basis; not approval';p.schemaVersion=2;p.bim=emptyBimData();
 if(floors===2){p.id='synthetic-residential-drainage';p.name='Synthetic residence';p.brief.use='residential';p.buildings[0].name=p.name;for(const s of [...p.spaces,...p.program])if(['office','meeting'].includes(s.kind)){s.kind='residential';s.name='Residential '+s.id;}}
 const b=p.buildings[0],L=p.levels[0],positions={A:[0,2,.3],O:[10,2,0],B:[0,8,.3],P:[10,8,0]};p.bim.systems.push({id:'D',name:'D',discipline:'plumbing',description:src});
 const edges=[['A1','A','O'],['B1','B','P']];for(const [id,from,to] of edges)p.bim.elements.push({id,name:id,systemId:'D',levelId:L.id,category:'pipe',geometry:{kind:'segment',section:'circle',start:positions[from],end:positions[to],diameter:.22,wallThickness:.01}});
 const nodes=Object.entries(positions).map(([nodeId,v])=>({nodeId,buildingId:b.id,positionM:[v[0]+b.x,v[1]+b.y,v[2]+L.elevation],kind:['O','P'].includes(nodeId)?'outlet':'junction',source:src})),pipes=edges.map(([objectId,from,to])=>({objectId,from,to,direction:'start-to-end',geometrySource:src,serviceSource:src}));
 const [a,c]=p.spaces.filter(s=>s.levelId===L.id);assert.ok(a&&c);
 const makeCondition=(conditionId,f)=>({conditionId,conditionSource:src,rooms:p.spaces.map(s=>({spaceId:s.id,levelId:s.levelId,applicability:[a.id,c.id].includes(s.id)?'required':'not-applicable',nodeId:s.id===a.id?'A':s.id===c.id?'B':null,flowM3s:s.id===a.id?.002*f:s.id===c.id?.001*f:null,confirmed:true,source:src})),otherInflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,confirmed:true,source:src})),hydraulics:pipes.map(x=>({objectId:x.objectId,manningN:.013,roughnessSource:src,maxFillRatio:.5,fillLimitSource:src}))});
 const initial={project:p,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p)),sourceRevision:'r1',topology:{source:src,endpointToleranceM:.002,nodes,pipes},conditions:[makeCondition('normal',1),makeCondition('peak',2)]},original=await hashJSON(initial);let previous;
 for(const revision of [1,2]){
  const raw=structuredClone(initial),dx=revision===1?0:floors+1;
  if(dx){raw.project.revision++;raw.sourceRevision='r2';raw.project.bim.elements[0].geometry.end[0]+=dx;raw.project.bim.elements[0].geometry.diameter=.26;raw.topology.nodes.find(n=>n.nodeId==='O').positionM[0]+=dx;raw.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(raw.project));}
  const drainageReceipt=await buildRoomDrainageDemandHandoff(raw),quantityReceipt=await buildRoomDrainageQuantityHandoff(raw,drainageReceipt),w=createDesignProduction({project:raw.project});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time}),baseline=await capture(workspace,report,revision);
  const rates=[{objectId:'A1',objectSHA256:await hashJSON(workspace.project.bim.elements[0]),unitRate:52,priceSource:src,priceDate:'2026-12-29'}],request={kind:'room-drainage',expectedWorkspaceSHA256:report.workspaceSHA256,raw,drainageReceipt,quantityReceipt,currency:'CNY',rates};const state={workspace,report,canExport:true},asFile=v=>new File([JSON.stringify(v)],'drainage.json',{type:'application/json'});
  const preview=await previewMappedPipeStage(asFile(request),state);near(preview.binding.knownCost,Math.hypot(10+dx,.3)*52);assert.equal(preview.binding.mappedCount,2);assert.equal(preview.binding.unpricedCount,1);assert.equal(preview.binding.totalCost,null);assert.equal(preview.lines.find(x=>x.objectId==='B1').amount,null);
  const stage=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,mappedPipeStage:request}),received=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256});assert.equal(received.mappedPipeStage.reconstructed,true);assert.equal(received.mappedPipeStage.kind,'room-drainage');assert.equal(received.mappedPipeStage.fileCount,12);assert.equal(received.mappedPipeStage.engineeringApproved,false);near(received.mappedPipeStage.knownCost,preview.binding.knownCost);
  if(previous){assert.deepEqual(preview.lines.find(x=>x.objectId==='B1'),previous.line);assert.equal(report.tasks[0].resultSHA256,previous.pump);await assert.rejects(addMappedPipeStage(workspace,report,{...previous.request,expectedWorkspaceSHA256:report.workspaceSHA256},()=>{}),/stale drainage model/);const wrong=structuredClone(request);wrong.quantityReceipt.quantityCSV+='forged';await assert.rejects(previewMappedPipeStage(asFile(wrong),state),/stale or altered/);const stale=structuredClone(request);stale.rates=previous.request.rates;await assert.rejects(previewMappedPipeStage(asFile(stale),state),/stale rate/);}
  const controller=createProductionController(),adoptionWorkspace=structuredClone(workspace);
  if(previous){const prior=structuredClone(previous.adoptedTask);prior.title=floors===2?'同版冷冻水管段水力复算与量价复核':'Project custom drainage title';adoptionWorkspace.tasks.push(prior);adoptionWorkspace.reviews=structuredClone(previous.adoptedReviews);}
  controller.load(adoptionWorkspace);await controller.run({createdAt:time});
  const fresh={...request,expectedWorkspaceSHA256:controller.state().report.workspaceSHA256};
  if(previous){assert.equal(controller.state().report.tasks.find(t=>t.id==='drainage-review').status,'stale');assert.equal((await prepareMappedPipeProductionTask(asFile(fresh),controller,{taskId:'drainage-review'})).discarded,true);}
  await prepareMappedPipeProductionTask(asFile(fresh),controller,{taskId:'drainage-review',confirmReplace:async()=>true});await controller.run({createdAt:time});
  const adopted=controller.state(),dr=adopted.report.tasks.find(t=>t.id==='drainage-review');
  assert.equal(adopted.workspace.tasks.find(t=>t.id===dr.id).title,previous&&floors===4?'Project custom drainage title':'同版排水管段水力复算与量价复核');
  assert.equal(dr.status,'requires-correction');assert.equal(adopted.workspace.tasks.find(t=>t.id===dr.id).spaceIds.length,p.spaces.length);
  if(previous){assert.equal(adopted.report.reviews.find(v=>v.taskId===dr.id).status,'stale-record');assert.equal(adopted.report.reviews.find(v=>v.taskId==='independent-pump').status,'current-record');}
  controller.edit(w=>{w.reviews.push({id:'drainage-review-'+revision,taskId:dr.id,role:'checker',reviewer:'Synthetic fixture',date:time,decision:'changes-requested',resultSHA256:dr.resultSHA256,note:'No signoff'});if(!previous)w.reviews.push({id:'independent-pump-review',taskId:'independent-pump',role:'checker',reviewer:'Synthetic fixture',date:time,decision:'changes-requested',resultSHA256:adopted.report.tasks.find(t=>t.id==='independent-pump').resultSHA256,note:'No signoff'});});await controller.run({createdAt:time});
  const final=controller.state(),bound=await mappedPipeRequestFromTask(final,dr.id);
  const issued=await createProductionDelivery(final.workspace,{createdAt:time,projectBaseline:await capture(final.workspace,final.report,revision),mappedPipeStage:bound}),boundReceipt=await receiveStageDelivery(issued.bytes,{expectedSHA256:issued.zipSHA256});
  assert.equal(boundReceipt.mappedPipeStage.productionTask.resultSHA256,dr.resultSHA256);
  assert.equal(boundReceipt.mappedPipeStage.productionTask.professionalSignoff,false);
  assert.equal(boundReceipt.mappedPipeStage.productionTask.spaceIds.length,p.spaces.length);
  assert.equal(boundReceipt.reviews.find(v=>v.id==='drainage-review-'+revision).status,'current-record');
  assert.ok(boundReceipt.reviews.every(v=>!v.professionalSignoff&&!v.identityVerified));
  // The frozen ledger must replay from the validated report even without an external ZIP pin.
  const {createDesignArchive}=await import('../../dist/core/bim-exchange.js');
  const ledgerName='missing-and-review.csv',originalMembers=await readStageDeliveryMembers(issued.bytes);
  for(const mutation of ['remove-review','alter-decision','alter-reviewed-digest']){
   const members=new Map(originalMembers),manifest=readStageDeliveryJSON(members.get('manifest.json'),'manifest.json'),index=readStageDeliveryJSON(members.get('delivery-index.json'),'delivery-index.json');
   let ledger=new TextDecoder('utf-8',{ignoreBOM:true}).decode(members.get(ledgerName));
   if(mutation==='remove-review')ledger=ledger.split('\r\n').filter(line=>!line.includes('"drainage-review-'+revision+'"')).join('\r\n');
   if(mutation==='alter-decision')ledger=ledger.replace('"changes-requested"','"accepted"');
   if(mutation==='alter-reviewed-digest')ledger=ledger.replace(dr.resultSHA256,'0'.repeat(64));
   const bytes=utf8.encode(ledger);
   assert.notEqual(await sha256(bytes),await sha256(members.get(ledgerName)));
   members.set(ledgerName,bytes);
   const updateRow=async(row,content)=>{row.bytes=content.length;row.sha256=await sha256(content);};
   await updateRow(index.files.find(row=>row.name===ledgerName),bytes);
   await updateRow(manifest.files.find(row=>row.name===ledgerName),bytes);
   const indexBytes=utf8.encode(JSON.stringify(index,null,2)+'\n');
   members.set('delivery-index.json',indexBytes);
   await updateRow(manifest.files.find(row=>row.name==='delivery-index.json'),indexBytes);
   members.set('manifest.json',utf8.encode(JSON.stringify(manifest,null,2)+'\n'));
   const repacked=createDesignArchive([...members].map(([name,content])=>({name,content})));
   await assert.rejects(receiveStageDelivery(repacked),/校审清单与生产报告不符/);
   await assert.rejects(receiveStageDelivery(repacked,{expectedSHA256:issued.zipSHA256}),/SHA-256/);
  }
  // Rehash the package and both indexes: the receiver must still bind quantities
  // to the verified task result, independently of an external issued digest.
  for(const variant of ['csv-value','table-index','task-index']){
   const m=new Map(originalMembers),read=n=>readStageDeliveryJSON(m.get(n),n),
     manifest=read('manifest.json'),index=read('delivery-index.json'),task=index.tasks.find(t=>t.id===dr.id),table=task.tables[0];
   const update=async(n,content)=>{m.set(n,content);for(const list of [manifest.files,index.files]){const row=list.find(x=>x.name===n);if(row){row.bytes=content.length;row.sha256=await sha256(content);}}};
   const encode=value=>utf8.encode(JSON.stringify(value,null,2)+'\n');
   if(variant==='csv-value'){
    const lines=new TextDecoder('utf-8',{ignoreBOM:true}).decode(m.get(table.name)).split('\r\n');
    const amount=dr.result.tables[0].rows[0].amount,token='"'+String(amount)+'"';
    assert.ok(Number.isFinite(amount)&&lines[1].includes(token));lines[1]=lines[1].replace(token,'"999999"');
    const b=utf8.encode(lines.join('\r\n'));assert.notEqual(await sha256(b),table.sha256);await update(table.name,b);table.bytes=b.length;table.sha256=await sha256(b);
   }else if(variant==='table-index'){
    const arr=read(task.tablesManifest);arr[0].rowCount+=1;await update(task.tablesManifest,encode(arr));
   }else table.rowCount+=1;
   await update('delivery-index.json',encode(index));m.set('manifest.json',encode(manifest));
   const altered=createDesignArchive([...m].map(([name,content])=>({name,content})));
   await assert.rejects(receiveStageDelivery(altered),/任务量表/);
   await assert.rejects(receiveStageDelivery(altered,{expectedSHA256:issued.zipSHA256}),/SHA-256/);
  }
  previous={request,line:preview.lines.find(x=>x.objectId==='B1'),pump:report.tasks[0].resultSHA256,adoptedTask:structuredClone(final.workspace.tasks.find(t=>t.id===dr.id)),adoptedReviews:structuredClone(final.workspace.reviews)};console.log(JSON.stringify({floors,revision,knownCost:preview.binding.knownCost,files:received.mappedPipeStage.fileCount,stageSHA256:stage.zipSHA256}));
  if(process.env.TA_DRAINAGE_STAGE_DIR){mkdirSync(process.env.TA_DRAINAGE_STAGE_DIR,{recursive:true});writeFileSync(`${process.env.TA_DRAINAGE_STAGE_DIR}/${floors}-${revision}.zip`,stage.bytes);}
 }
 assert.equal(await hashJSON(initial),original);
});


for(const floors of [2,4])test('room drainage stage isolates missing demand, blocked geometry and rates '+floors+' floors',async()=>{
 const {createBuildingProject,normalizeBuildingProject}=await import('../../dist/core/building-project.js'),{emptyBimData}=await import('../../dist/core/bim-schema.js');
 const {buildRoomDrainageDemandHandoff}=await import('../../dist/core/plumbing/room-drainage-demand-handoff.js'),{buildRoomDrainageQuantityHandoff}=await import('../../dist/core/plumbing/room-drainage-quantity-handoff.js');
 const p=createBuildingProject({floorCount:floors}),src='Explicit synthetic regression basis';p.schemaVersion=2;p.bim=emptyBimData();
 if(floors===2){p.id='synthetic-residential-drainage-isolation';p.brief.use='residential';for(const s of [...p.spaces,...p.program])if(['office','meeting'].includes(s.kind))s.kind='residential';}
 const b=p.buildings[0],L=p.levels[0],positions={A:[0,2,.2],J:[10,2,.1],O:[20,2,0],B:[0,8,.2],P:[10,8,.1]},edges=[['A1','A','J'],['A2','J','O'],['B1','B','P']];
 p.bim.systems.push({id:'D',name:'D',discipline:'plumbing',description:src});for(const [id,from,to] of edges)p.bim.elements.push({id,name:id,systemId:'D',levelId:L.id,category:'pipe',geometry:{kind:'segment',section:'circle',start:positions[from],end:positions[to],diameter:.22,wallThickness:.01}});
 const nodes=Object.entries(positions).map(([nodeId,v])=>({nodeId,buildingId:b.id,positionM:[v[0]+b.x,v[1]+b.y,v[2]+L.elevation],kind:['O','P'].includes(nodeId)?'outlet':'junction',source:src})),pipes=edges.map(([objectId,from,to])=>({objectId,from,to,direction:'start-to-end',geometrySource:src,serviceSource:src}));
 const [a,c]=p.spaces.filter(s=>s.levelId===L.id);assert.ok(a&&c);
 const makeCondition=(conditionId,f)=>({conditionId,conditionSource:src,rooms:p.spaces.map(s=>({spaceId:s.id,levelId:s.levelId,applicability:[a.id,c.id].includes(s.id)?'required':'not-applicable',nodeId:s.id===a.id?'A':s.id===c.id?'B':null,flowM3s:s.id===a.id?.002*f:s.id===c.id?.001*f:null,confirmed:true,source:src})),otherInflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,confirmed:true,source:src})),hydraulics:pipes.map(x=>({objectId:x.objectId,manningN:.013,roughnessSource:src,maxFillRatio:.5,fillLimitSource:src}))});
 const raw={project:p,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p)),sourceRevision:'synthetic-isolation',topology:{source:src,endpointToleranceM:.002,nodes,pipes},conditions:[makeCondition('normal',1),makeCondition('peak',2)]},original=await hashJSON(raw);
 const w=createDesignProduction({project:p});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})];const workspace=normalizeDesignProduction(w),report=await runDesignProduction(workspace,{createdAt:time});
 const allRates=await Promise.all(edges.map(async([objectId])=>({objectId,objectSHA256:await hashJSON(workspace.project.bim.elements.find(o=>o.id===objectId)),unitRate:37,priceSource:src,priceDate:'2026-12-29'})));
 const replay=async(input,rates=allRates)=>{const drainageReceipt=await buildRoomDrainageDemandHandoff(input),quantityReceipt=await buildRoomDrainageQuantityHandoff(input,drainageReceipt),request={kind:'room-drainage',expectedWorkspaceSHA256:report.workspaceSHA256,raw:input,drainageReceipt,quantityReceipt,currency:'CNY',rates};let budget;const index=await addMappedPipeStage(workspace,report,request,(n,c)=>{if(n.endsWith('/budget.json'))budget=JSON.parse(c);});return {index,budget,request};};
 const full=await replay(raw),one=37*Math.hypot(10,.1);near(full.index.knownCost,3*one);assert.equal(full.index.mappedCount,3);assert.equal(full.index.unpricedCount,0);assert.equal(full.index.totalCost,null);
 // A caller editing a price while an asynchronous replay is running must not change the submitted snapshot.
 const {expectedWorkspaceSHA256,...taskRequest}=full.request;
 const direct={project:workspace.project,request:structuredClone(taskRequest)};
 const reference=await runMappedPipeProductionTool(MAPPED_PIPE_TOOL,direct);
 const badDirect=structuredClone(direct);badDirect.request.rates[0].unitRate=-1;
 const badDirectRun=runMappedPipeProductionTool(MAPPED_PIPE_TOOL,badDirect);badDirect.request.rates[0].unitRate=37;
 await assert.rejects(badDirectRun,/rate/);
 const mutableDirect=structuredClone(direct),directRun=runMappedPipeProductionTool(MAPPED_PIPE_TOOL,mutableDirect);
 mutableDirect.request.rates[0].unitRate=99;assert.deepEqual(await directRun,reference);
 const badStage=structuredClone(full.request);badStage.rates[0].unitRate=-1;
 const rejectedFiles=[],badStageRun=addMappedPipeStage(workspace,report,badStage,(...f)=>rejectedFiles.push(f));badStage.rates[0].unitRate=37;
 await assert.rejects(badStageRun,/rate/);assert.equal(rejectedFiles.length,0);
 const mutableStage=structuredClone(full.request),stageFiles=new Map(),stageRun=addMappedPipeStage(workspace,report,mutableStage,(n,c)=>stageFiles.set(n,c));
 mutableStage.rates[0].unitRate=99;const snapIndex=await stageRun;
 assert.deepEqual(snapIndex,full.index);assert.deepEqual(JSON.parse(stageFiles.get('mapped-pipe-stage/request.json')),full.request);
 assert.deepEqual(JSON.parse(stageFiles.get('mapped-pipe-stage/budget.json')),full.budget);

 const missing=structuredClone(raw);missing.conditions[0].rooms.find(r=>r.spaceId===a.id).flowM3s=null;const partial=await replay(missing);assert.equal(partial.index.allRoomAllocationsKnown,false);near(partial.index.knownCost,full.index.knownCost);assert.equal(partial.index.engineeringApproved,false);
 const mismatch=structuredClone(raw);mismatch.topology.nodes.find(n=>n.nodeId==='O').positionM[0]+=.02;const bad=await replay(mismatch);assert.deepEqual(bad.index.blockedMappedPipeIds,['A2']);near(bad.index.knownCost,2*one);const blocked=bad.budget.lines.find(r=>r.objectId==='A2');assert.equal(blocked.quantityM,null);assert.equal(blocked.amount,null);assert.equal(blocked.status,'blocked-quantity');assert.deepEqual(bad.budget.lines.find(r=>r.objectId==='B1'),full.budget.lines.find(r=>r.objectId==='B1'));
 const noPrice=await replay(raw,[]);assert.equal(noPrice.index.unpricedCount,3);assert.equal(noPrice.index.totalCost,null);assert.ok(noPrice.budget.lines.every(r=>r.amount===null));
 const allBad=structuredClone(raw);for(const n of allBad.topology.nodes)n.positionM[0]+=.02;const none=await replay(allBad);assert.equal(none.index.knownCost,null);assert.equal(none.index.blockedMappedPipeIds.length,3);assert.ok(none.budget.lines.every(r=>r.amount===null));
 await assert.rejects(addMappedPipeStage(workspace,report,{...full.request,productionTaskId:'not-adopted'},()=>{}),/missing current mapped pipe production task/);
 assert.equal(await hashJSON(raw),original);assert.equal(await hashJSON(workspace),report.workspaceSHA256);assert.equal(report.tasks[0].status,'calculated');
 console.log(JSON.stringify({floors,rooms:p.spaces.length,conditions:raw.conditions.length,fullSubtotal:full.index.knownCost,missingDemandSubtotal:partial.index.knownCost,invalidGeometrySubtotal:bad.index.knownCost,allBlockedSubtotal:none.index.knownCost,noPriceCount:noPrice.index.unpricedCount,independentPumpSHA:report.tasks[0].resultSHA256}));
});

for(const floors of [2,4])test('joint window and drainage revision '+floors+' floors',async()=>{
 const {createBuildingProject,normalizeBuildingProject}=await import('../../dist/core/building-project.js'),{emptyBimData}=await import('../../dist/core/bim-schema.js');
 const {buildRoomDrainageDemandHandoff}=await import('../../dist/core/plumbing/room-drainage-demand-handoff.js'),{buildRoomDrainageQuantityHandoff}=await import('../../dist/core/plumbing/room-drainage-quantity-handoff.js');
 const p=createBuildingProject({floorCount:floors}),src='Explicit synthetic regression basis';p.schemaVersion=2;p.bim=emptyBimData();
 if(floors===2){p.id='synthetic-residential-joint';p.brief.use='residential';for(const s of [...p.spaces,...p.program])if(['office','meeting'].includes(s.kind))s.kind='residential';}
 const b=p.buildings[0],L=p.levels[0],positions={A:[0,2,.2],J:[10,2,.1],O:[20,2,0],B:[0,8,.2],P:[10,8,.1]},edges=[['A1','A','J'],['A2','J','O'],['B1','B','P']];
 p.bim.systems.push({id:'D',name:'D',discipline:'plumbing',description:src});for(const [id,from,to] of edges)p.bim.elements.push({id,name:id,systemId:'D',levelId:L.id,category:'pipe',geometry:{kind:'segment',section:'circle',start:positions[from],end:positions[to],diameter:.22,wallThickness:.01}});
 const nodes=Object.entries(positions).map(([nodeId,v])=>({nodeId,buildingId:b.id,positionM:[v[0]+b.x,v[1]+b.y,v[2]+L.elevation],kind:['O','P'].includes(nodeId)?'outlet':'junction',source:src})),pipes=edges.map(([objectId,from,to])=>({objectId,from,to,direction:'start-to-end',geometrySource:src,serviceSource:src}));
 const [a,c]=p.spaces.filter(s=>s.levelId===L.id);assert.ok(a&&c);
 const makeCondition=(conditionId,f)=>({conditionId,conditionSource:src,rooms:p.spaces.map(s=>({spaceId:s.id,levelId:s.levelId,applicability:[a.id,c.id].includes(s.id)?'required':'not-applicable',nodeId:s.id===a.id?'A':s.id===c.id?'B':null,flowM3s:s.id===a.id?.002*f:s.id===c.id?.001*f:null,confirmed:true,source:src})),otherInflows:nodes.map(n=>({nodeId:n.nodeId,flowM3s:0,confirmed:true,source:src})),hydraulics:pipes.map(x=>({objectId:x.objectId,manningN:.013,roughnessSource:src,maxFillRatio:.5,fillLimitSource:src}))});
 const raw={project:p,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p)),sourceRevision:'synthetic-isolation',topology:{source:src,endpointToleranceM:.002,nodes,pipes},conditions:[makeCondition('normal',1),makeCondition('peak',2)]},original=await hashJSON(raw);

 const {rebindCurrentProductionModel}=await import('../../dist/design-production-ui.js');
 const {reviewProductionDelivery,compareDeliveryReviews}=await import('../../dist/core/project/delivery-review.js');
 const asFile=x=>new File([JSON.stringify(x)],'request.json',{type:'application/json'});
 const request=async input=>{
  input=structuredClone(input);input.project=normalizeBuildingProject(input.project);input.expectedProjectSHA256=await hashJSON(input.project);
  const drainageReceipt=await buildRoomDrainageDemandHandoff(input),quantityReceipt=await buildRoomDrainageQuantityHandoff(input,drainageReceipt);
  const rates=await Promise.all(input.topology.pipes.filter(x=>x.objectId!=='B1').map(async x=>({objectId:x.objectId,objectSHA256:await hashJSON(input.project.bim.elements.find(o=>o.id===x.objectId)),unitRate:37,priceSource:src,priceDate:'2026-12-30'})));
  return {kind:'room-drainage',raw:input,drainageReceipt,quantityReceipt,currency:'CNY',rates};
 };
 const before=await request(raw),project=before.raw.project,win=project.openings.find(o=>o.kind==='window'),dw=floors===2?.2:.3,dp=floors===2?2:4;assert.ok(win);
 const revised=structuredClone(before.raw);revised.project.revision++;revised.sourceRevision='synthetic-joint-revision';revised.project.openings.find(o=>o.id===win.id).width+=dw;revised.project.bim.elements.find(o=>o.id==='A2').geometry.end[0]+=dp;revised.topology.nodes.find(o=>o.nodeId==='O').positionM[0]+=dp;const after=await request(revised);
 const workspace=createDesignProduction({project}),schedule=createProductionTask('architecture.schedules',{taskId:'window-schedule',project,example:true});schedule.objectIds=project.openings.map(o=>o.id);schedule.spaceIds=project.spaces.map(o=>o.id);workspace.tasks=[schedule,createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];
 const controller=createProductionController();controller.load(workspace,{isSynthetic:true});await controller.run({createdAt:time});
 await prepareMappedPipeProductionTask(asFile({...before,expectedWorkspaceSHA256:controller.state().report.workspaceSHA256}),controller,{taskId:'drainage'});await controller.run({createdAt:time});
 const find=(r,id)=>r.tasks.find(t=>t.id===id),review=(r,id,tag)=>({id:tag+'-'+id,taskId:id,role:'checker',reviewer:'Synthetic regression witness',date:time,decision:'changes-requested',resultSHA256:find(r,id).resultSHA256,note:'Test record only; not signoff'});
 let old=controller.state().report;controller.edit(w=>w.reviews.push(...['window-schedule','drainage','pump'].map(id=>review(old,id,'old'))));old=(await controller.run({createdAt:time})).report;assert.ok(old.reviews.every(x=>x.status==='current-record'&&!x.professionalSignoff));
 const issue=async(c,r,req)=>{const w=c.state().workspace,baseline=await capture(w,r,w.revision),delivery=await createProductionDelivery(w,{createdAt:time,projectBaseline:baseline,mappedPipeStage:{...req,expectedWorkspaceSHA256:r.workspaceSHA256,productionTaskId:'drainage'}}),receipt=await receiveStageDelivery(delivery.bytes,{expectedSHA256:delivery.zipSHA256});assert.equal(receipt.mappedPipeStage.reconstructed,true);assert.equal(receipt.mappedPipeStage.productionTask.professionalSignoff,false);assert.deepEqual(receipt.reviews,r.reviews);assert.equal(receipt.mappedPipeStage.totalCost,null);
 const members=await readStageDeliveryMembers(delivery.bytes),prefix='bim-and-coordination/model-and-coordination/';
 const model=readStageDeliveryJSON(members.get(prefix+'project.tensorarchitect-building.json'),'native delivered model');
 const quantities=readStageDeliveryJSON(members.get(prefix+'quantities.json'),'native delivered quantities');
 assert.equal(model.id,w.project.id);assert.equal(model.revision,w.project.revision);
 assert.deepEqual(model.openings,w.project.openings);
 const counts=checkOpeningHostReceipt(model,quantities);assert.equal(counts.openings,w.project.openings.length);assert.ok(counts.hosts>0);
 const badHost=structuredClone(quantities),badOpening=structuredClone(quantities);
 badHost.rows.find(row=>row.id===model.openings[0].wallId).netVolume+=.01;
 badOpening.rows.find(row=>row.id===model.openings[0].id).area+=.01;
 assert.throws(()=>checkOpeningHostReceipt(model,badHost));
 assert.throws(()=>checkOpeningHostReceipt(model,badOpening));
 const deliveredRequest=readStageDeliveryJSON(members.get('mapped-pipe-stage/request.json'),'delivered pipe profile request');
 const profileCounts=checkPipeProfileReceipt(model,deliveredRequest,members);
 assert.equal(profileCounts.profiles,2*deliveredRequest.raw.conditions.length);
 assert.equal(profileCounts.lines,deliveredRequest.raw.topology.pipes.length*deliveredRequest.raw.conditions.length);
 const profileName=[...members.keys()].find(n=>n.startsWith('mapped-pipe-stage/profiles/')&&n.endsWith('.dxf'));
 const profileText=new TextDecoder().decode(members.get(profileName));
 const wrongStation=profileText.replace(/(\n0\nLINE\n8\nTA_SYSTEM\n10\n)([^\n]+)/,(_,prefix,value)=>prefix+(Number(value)+1));
 const wrongUnits=profileText.replace(/(\n9\n\$INSUNITS\n70\n)4\n/,(_,prefix)=>prefix+'6\n');
 assert.notEqual(wrongStation,profileText);assert.notEqual(wrongUnits,profileText);
 for(const altered of [wrongStation,wrongUnits]){
  const modified=new Map(members);modified.set(profileName,utf8.encode(altered));
  assert.throws(()=>checkPipeProfileReceipt(model,deliveredRequest,modified));
 }
 const missingProfile=new Map(members);missingProfile.delete(profileName);
 assert.throws(()=>checkPipeProfileReceipt(model,deliveredRequest,missingProfile));
 return {receipt,review:await reviewProductionDelivery(delivery.bytes,{expectedSHA256:delivery.zipSHA256})};};
 const oldIssued=await issue(controller,old,before),oldReceipt=oldIssued.receipt;
 const np=after.raw.project,serialized=JSON.stringify(np),record={id:'doc',project:np,revision:2,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length},args={readSelection:()=>({projectId:'synthetic-stage',buildingDocumentId:'doc'}),loadProjectModel:async()=>record};
 const preview=await rebindCurrentProductionModel(controller,{...args,previewOnly:true});assert.ok(preview.impact.changes.some(c=>c.id===win.id));assert.ok(preview.impact.changes.some(c=>c.id==='A2'));
 await rebindCurrentProductionModel(controller,{...args,taskIds:['window-schedule','drainage'],reviewedPreview:preview});const pending=(await controller.run({createdAt:time})).report;assert.equal(pending.reviews.find(x=>x.taskId==='window-schedule').status,'stale-record');assert.equal(pending.reviews.find(x=>x.taskId==='drainage').status,'stale-record');assert.equal(pending.reviews.find(x=>x.taskId==='pump').status,'current-record');assert.notEqual(find(pending,'drainage').status,'calculated');
 await assert.rejects(()=>prepareMappedPipeProductionTask(asFile({...before,expectedWorkspaceSHA256:pending.workspaceSHA256}),controller,{taskId:'drainage',confirmReplace:async()=>true}),/stale|变|版本不一致/);
 const fresh={...after,expectedWorkspaceSHA256:controller.state().report.workspaceSHA256};assert.equal((await prepareMappedPipeProductionTask(asFile(fresh),controller,{taskId:'drainage'})).discarded,true);
 await prepareMappedPipeProductionTask(asFile(fresh),controller,{taskId:'drainage',confirmReplace:async()=>true});const current=(await controller.run({createdAt:time})).report;
 const oo=find(old,'window-schedule').result.results.openings,no=find(current,'window-schedule').result.results.openings;near(no.find(x=>x.id===win.id).widthM,win.width+dw);near(no.find(x=>x.id===win.id).openingAreaM2-oo.find(x=>x.id===win.id).openingAreaM2,dw*win.height);assert.deepEqual(oo.filter(x=>x.id!==win.id),no.filter(x=>x.id!==win.id));assert.equal(find(current,'pump').resultSHA256,find(old,'pump').resultSHA256);assert.ok(find(current,'window-schedule').result.results.rooms.every(x=>x.occupants===null));
 controller.edit(w=>w.reviews.push(...['window-schedule','drainage'].map(id=>review(current,id,'new'))));const rr=(await controller.run({createdAt:time})).report;assert.equal(rr.reviews.filter(x=>x.status==='stale-record').length,2);assert.equal(rr.reviews.filter(x=>x.status==='current-record').length,3);assert.ok(rr.reviews.every(x=>!x.professionalSignoff&&!x.identityVerified));
 const restored=createProductionController();restored.restore(JSON.parse(JSON.stringify(controller.session())));const reopened=(await restored.run({createdAt:time})).report;assert.deepEqual(reopened.reviews,rr.reviews);const issued=await issue(restored,reopened,after),receipt=issued.receipt;near(oldReceipt.mappedPipeStage.knownCost,74*Math.hypot(10,.1));near(receipt.mappedPipeStage.knownCost,37*(Math.hypot(10,.1)+Math.hypot(10+dp,.1)));assert.equal(await hashJSON(raw),original);
 const diff=compareDeliveryReviews(oldIssued.review,issued.review).mappedPipeComparison;
 assert.equal(diff.comparable,true);near(diff.knownSubtotalDelta,37*(Math.hypot(10+dp,.1)-Math.hypot(10,.1)));
 assert.equal(diff.wholeProjectBudgetDelta,null);assert.equal(diff.engineeringApproved,false);
 const row=id=>diff.rows.find(x=>x.objectId===id);
 near(row('A2').quantityDeltaM,Math.hypot(10+dp,.1)-Math.hypot(10,.1));near(row('A2').amountDelta,37*row('A2').quantityDeltaM);
 assert.equal(row('A1').amountDelta,0);assert.equal(row('B1').change,'unchanged');assert.equal(row('B1').amountDelta,null);assert.equal(row('B1').quantityDeltaM,0);
 assert.ok(Object.isFrozen(issued.review.mappedPipeBudget.lines[0]));
 const w=restored.state().workspace,baseline=await capture(w,reopened,w.revision);
 for(const missing of [false,true]){
  const alternate=structuredClone(after);
  if(missing)alternate.rates=alternate.rates.filter(x=>x.objectId!=='A2');else alternate.rates.find(x=>x.objectId==='A2').unitRate+=1;
  const d=await createProductionDelivery(w,{createdAt:time,projectBaseline:baseline,mappedPipeStage:{...alternate,expectedWorkspaceSHA256:reopened.workspaceSHA256}});
  const v=await reviewProductionDelivery(d.bytes,{expectedSHA256:d.zipSHA256});
  const bad=compareDeliveryReviews(oldIssued.review,v).mappedPipeComparison;
  assert.equal(bad.comparable,false);assert.ok(bad.reasons.includes('different-price-basis'));assert.equal(bad.knownSubtotalDelta,null);assert.equal(bad.rows.find(x=>x.objectId==='A2').amountDelta,null);
  if(missing)assert.ok(bad.reasons.includes('different-known-coverage'));
 }

 console.log(JSON.stringify({floors,pipeQuantityDeltaM:row('A2').quantityDeltaM,knownSubtotalDelta:diff.knownSubtotalDelta,unknownPricePreserved:row('B1').amountDelta===null}));
});
