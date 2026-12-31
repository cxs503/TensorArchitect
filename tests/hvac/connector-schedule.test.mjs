import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {psychrometricState} from '../../dist/core/hvac/psychrometrics.js';
import {buildRoomConditionBatch} from '../../dist/core/hvac/room-condition-batch.js';
import {buildRoomConditionConnectorHandoff,verifyRoomConditionConnectorHandoff,buildRoomConditionConnectorSchedules,buildRoomConditionConnectorMassHandoff,verifyRoomConditionConnectorMassHandoff} from '../../dist/core/hvac/room-condition-connector-handoff.js';
import {readAdditionalNodalMass,applyAdditionalNodalMass} from '../../dist/core/structural/additional-nodal-mass.js';
const S='public synthetic independent engineering schedule reference';
async function fixture(floorCount,obstacle=false,configure=()=>{}){
 const p=createBuildingProject({floorCount});p.schemaVersion=2;p.bim=emptyBimData();
 const sys='shared-air';p.bim.systems=[{id:sys,name:sys,discipline:'mechanical',description:S}];
 const pressurePa=101325,state=(temperatureC,relativeHumidity)=>({temperatureC,relativeHumidity,source:S}),supply=state(15,.6),returnAir=state(26,.55),outdoor=state(34,.65);
 const moist=a=>psychrometricState({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,pressurePa,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}}),sa=moist(supply),vs=sa.specificVolumeM3PerKgDryAir,vr=moist(returnAir).specificVolumeM3PerKgDryAir,vo=moist(outdoor).specificVolumeM3PerKgDryAir;
 const coeff=new Map(),paths=[],reference=[],l=p.levels[0],b=p.buildings.find(v=>v.id===l.buildingId),origin=[b.x,b.y,l.elevation];
 const add=(id,category,k,v,geometry)=>{p.bim.elements.push({id,name:id,category,levelId:l.id,typeId:null,materialId:null,systemId:sys,phase:'new',locked:false,description:S,classification:null,properties:[],geometry:geometry??(category==='duct'?{kind:'segment',start:[0,0,2],end:[1,0,2],section:'rectangle',width:.6,height:.4,wallThickness:.01}:{kind:'box',x:0,y:0,z:2,width:.4,depth:.4,height:.4,rotation:0})});coeff.set(id,{k,v});return id;};
 const roles=['cr','exhaust','recirc','outside','mixer','coil','fan'],ks=[3,21,16,15,0,4,0],vols=[vr,vr,vr,vo,.85,.85,vs];
 roles.forEach((id,i)=>add(id,'equipment',ks[i],vols[i],{kind:'box',x:2*i,y:0,z:0,width:1,depth:1,height:1,rotation:0}));add('cs','duct',2,vs);
 for(let j=1;j<floorCount;j++){add('S-riser-'+j,'duct',.5+j*.2,vs);add('R-riser-'+j,'duct',.6+j*.15,vr);}
 for(const [f,l] of p.levels.entries())for(const r of p.spaces.filter(r=>r.levelId===l.id)){const i=paths.length;paths.push({spaceId:r.id,supply:Array.from({length:f},(_,k)=>'S-riser-'+(k+1)),return:Array.from({length:floorCount-1-f},(_,k)=>'R-riser-'+(k+1)).reverse()});reference.push(.04+.0003*i);}
 const flows=new Map();for(const [i,r] of paths.entries())for(const id of [...r.supply,...r.return])flows.set(id,(flows.get(id)??0)+reference[i]);
 for(const [i,r] of paths.entries()){const loss=[...r.supply,...r.return].reduce((s,k)=>s+coeff.get(k).k*flows.get(k)**2,0),terminal=(80-loss)/reference[i]**2;r.supply.push(add('S-terminal-'+i,'equipment',terminal*.55,vs));r.return.unshift(add('R-terminal-'+i,'equipment',terminal*.45,vr));}
 const pairs=[['collector-exhaust','cr','exhaust'],['collector-recirc','cr','recirc'],['recirc-mixer','recirc','mixer'],['outdoor-mixer','outside','mixer'],['mixer-coil','mixer','coil'],['coil-fan','coil','fan']],connections=[];
 for(const [j,[id,u,v]] of pairs.entries()){const center=j===3?.7:.1*(j+1),a=[2*roles.indexOf(u)+1,center,.5],z=[2*roles.indexOf(v),center,.5],objectId='ahu-connector-'+j;add(objectId,'duct',0,vs,{kind:'segment',start:a,end:z,...(floorCount===2?{section:'circle',diameter:.3}:{section:'rectangle',width:.3,height:.2}),wallThickness:.01});connections.push({id,from:{pointM:a.map((v,i)=>v+origin[i]),source:S},to:{pointM:z.map((v,i)=>v+origin[i]),source:S},ducts:[{objectId,objectContextSHA256:'pending',direction:'start-to-end',source:S}]});}
 if(obstacle){add('review-beam','beam',0,vs,{kind:'box',x:11.5,y:0,z:0,width:.3,depth:1,height:1,rotation:0});p.bim.elements.at(-1).systemId=null;}
 configure(p);
 const project=normalizeBuildingProject(p),by=new Map(project.bim.elements.map(e=>[e.id,e]));
 for(const c of connections){const d=c.ducts[0],object=by.get(d.objectId),level=project.levels.find(v=>v.id===object.levelId),building=project.buildings.find(v=>v.id===level.buildingId),system=project.bim.systems.find(v=>v.id===object.systemId);d.objectContextSHA256=await hashJSON({object,level,building,system});}
 const component=async objectId=>{const {k,v}=coeff.get(objectId);return {objectId,objectSHA256:await hashJSON(by.get(objectId)),lossK:k/v**2,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:10,source:S};};
 const group=ids=>Promise.all(ids.map(component)),m=reference.reduce((s,x)=>s+x,0),q=m*vs,P=80+(2+3+4+5.76)*m*m;
 const rooms=await Promise.all(paths.map(async r=>({...r,supply:await group(r.supply),return:await group(r.return),minimumSupplyM3S:.01,maximumSupplyM3S:1,minimumOutdoorDryAirKgS:.001,source:S})));
 const loopInput={sharedTree:true,project,expectedProjectSHA256:await hashJSON(project),topologySource:S,fan:{objectId:'fan',objectSHA256:await hashJSON(by.get('fan')),specificVolumeM3PerKgDryAir:vs,humidityRatio:sa.humidityRatio,densityKgM3:(1+sa.humidityRatio)/vs,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:P+q,totalEfficiency:.5},{flowM3S:10,totalPressurePa:P+q-10,totalEfficiency:.5}]},commonSupply:await group(['cs']),commonReturn:await group(['cr']),internal:await group(['coil']),recirculation:await group(['recirc']),outdoor:await group(['outside']),exhaust:await group(['exhaust']),rooms};
 const interfaceInput={loopInput,mixerObjectId:'mixer',connections},ductConditions=connections.flatMap(c=>c.ducts.map(d=>({objectId:d.objectId,objectContextSHA256:d.objectContextSHA256,darcyFactor:.02,localK:.1,minimumFlowM3S:0,maximumFlowM3S:10,maximumVelocityMS:100,source:S}))),request={interfaceInput,interfaceInputSHA256:await hashJSON(interfaceInput),ductConditions,pressurePa,pressureSource:S,supply,returnAir,outdoor,coil:{objectId:'coil',minimumTemperatureC:0,maximumCoolingW:1e7,maximumReheatW:1e7,maximumCondensateKgS:10,source:S}};
 const roomInput=rooms.map(x=>({spaceId:x.spaceId,terminalId:x.supply.at(-1).objectId,temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'wall',conductanceWK:10,temperatureC:30,source:S}],internalSensibleW:100,moistureKgS:.00001,loadSource:S,minimumSupplyM3S:0,minimumSupplySource:S,mappingSource:S}));
 const good={conditionId:'base',conditionSource:S,supply:{temperatureC:15,relativeHumidity:.6,pressurePa,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}},rooms:roomInput},missing=structuredClone(good);missing.conditionId='missing';delete missing.rooms[0].boundaries;
 const batchInput={project,expectedProjectSHA256:loopInput.expectedProjectSHA256,conditions:[good,missing]},batchReceipt=await buildRoomConditionBatch(batchInput);
 return {batchInput,batchReceipt,connectorConditions:[{conditionId:'base',request}]};
}
const parse=t=>{const [header,...body]=t.csv.trim().replace(/^\ufeff/,'').split('\r\n').map(line=>line.slice(1,-1).split('\",\"'));return body.map(a=>Object.fromEntries(header.map((k,i)=>[k,a[i]])));};
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),a+' != '+b);
for(const floors of [2,4])test('verified connector schedule '+floors+' floors',async()=>{
 const input=await fixture(floors),receipt=await buildRoomConditionConnectorHandoff(input),r=receipt.conditions[0].delivery?.results;
 assert.ok(r?.conserved,JSON.stringify(receipt.conditions.map(c=>c.reason)));assert.ok(r.thermalDuty?.capacityPassed);
 const out=await buildRoomConditionConnectorSchedules(input,receipt),q=parse(out.tables.ductGeometry),d=parse(out.tables.devices),c=parse(out.tables.components),project=input.batchInput.project;
 assert.equal(out.tables.summary.rowCount,2);assert.equal(c.length,r.components.length);assert.equal(new Set(c.map(x=>x.objectId)).size,c.length);assert.equal(new Set(d.map(x=>x.objectId)).size,d.length);assert.ok([...q,...d,...c].every(x=>x.conditionId==='base'&&x.projectSHA256===receipt.association.projectSHA256));
 for(const row of q){const g=project.bim.elements.find(e=>e.id===row.objectId).geometry,L=Math.hypot(...g.end.map((v,i)=>v-g.start[i]));near(+row.lengthM,L);near(+row.grossOuterLateralAreaM2,L*(g.section==='circle'?Math.PI*g.diameter:2*(g.width+g.height)));near(+row.innerAreaM2,g.section==='circle'?Math.PI*(g.diameter-2*g.wallThickness)**2/4:(g.width-2*g.wallThickness)*(g.height-2*g.wallThickness));}
 near(+d.find(x=>x.role==='fan').shaftPowerW,r.fan.operatingPoint.shaftPowerW);near(+d.find(x=>x.role==='coil').coolingW,r.thermalDuty.thermal.coolingW);assert.ok(d.every(x=>x.selectionStatus==='unselected'));assert.equal(out.readyForConstruction,false);
 const changed=structuredClone(input);changed.connectorConditions[0].request.ductConditions[0].localK+=10;await assert.rejects(()=>buildRoomConditionConnectorSchedules(changed,receipt),/stale or altered/);const revised=await buildRoomConditionConnectorHandoff(changed),out2=await buildRoomConditionConnectorSchedules(changed,revised);assert.notEqual(revised.conditions[0].actualFlowM3S,receipt.conditions[0].actualFlowM3S);assert.deepEqual(parse(out2.tables.ductGeometry).map(x=>[x.objectId,x.lengthM,x.innerAreaM2,x.grossOuterLateralAreaM2]),q.map(x=>[x.objectId,x.lengthM,x.innerAreaM2,x.grossOuterLateralAreaM2]));
 console.log(JSON.stringify({floors,rooms:r.roomRows.length,components:c.length,devices:d.length,ducts:q.length,areaM2:q.reduce((s,x)=>s+Number(x.grossOuterLateralAreaM2),0),flow:receipt.conditions[0].actualFlowM3S,revisedFlow:revised.conditions[0].actualFlowM3S,blocked:receipt.conditions[1].status}));
});

for(const floors of [2,4])test('connector handoff isolates in-flight revisions '+floors+' floors',async()=>{
 const input=await fixture(floors),original=structuredClone(input),baseline=await buildRoomConditionConnectorHandoff(original);
 assert.ok(baseline.conditions[0].delivery?.results?.conserved);
 const pending=buildRoomConditionConnectorHandoff(input);
 input.connectorConditions[0].request.ductConditions[0].localK+=10;
 const next=await buildRoomConditionConnectorHandoff(input);
 assert.notEqual(next.conditions[0].actualFlowM3S,baseline.conditions[0].actualFlowM3S);
 assert.equal(baseline.association.connectorHandoffInputSHA256,await hashJSON(original));
 assert.deepEqual(await pending,baseline);
 const candidate=structuredClone(baseline),replayInput=structuredClone(original);
 const verification=verifyRoomConditionConnectorHandoff(replayInput,candidate);
 replayInput.connectorConditions[0].request.ductConditions[0].localK+=10;
 candidate.conditions[0].actualFlowM3S=0;
 assert.deepEqual(await verification,baseline);
 await assert.rejects(()=>verifyRoomConditionConnectorHandoff(input,baseline),/stale or altered/);
 await assert.rejects(()=>verifyRoomConditionConnectorHandoff(original,candidate),/stale or altered/);
 const a=await buildRoomConditionConnectorSchedules(original,baseline),b=await buildRoomConditionConnectorSchedules(input,next);
 assert.deepEqual(parse(a.tables.ductGeometry).map(x=>[x.objectId,x.lengthM,x.innerAreaM2]),parse(b.tables.ductGeometry).map(x=>[x.objectId,x.lengthM,x.innerAreaM2]));
 assert.equal(next.conditions[1].status,'blocked-room-coverage');
 console.log(JSON.stringify({floors,baselineFlowM3S:baseline.conditions[0].actualFlowM3S,revisedFlowM3S:next.conditions[0].actualFlowM3S,baselineInputSHA256:baseline.association.connectorHandoffInputSHA256,revisedInputSHA256:next.association.connectorHandoffInputSHA256}));
});

import {buildRoomConditionConnectorInstallation,verifyRoomConditionConnectorInstallation} from '../../dist/core/hvac/room-condition-connector-handoff.js';
import {buildSharedTreeEquipmentInterfaces} from '../../dist/core/hvac/air-loop-equipment-interface.js';
for(const floors of [2,4])test('connector duty and installation same-version handoff '+floors+' floors',async()=>{
 const input=await fixture(floors),receipt=await buildRoomConditionConnectorHandoff(input),request=input.connectorConditions[0].request;
 assert.ok(receipt.conditions[0].delivery?.results?.conserved);
 const g=(await buildSharedTreeEquipmentInterfaces(request.interfaceInput)).geometry;
 const fan=g.equipment.find(e=>e.objectId==='fan'),clearances=[{objectId:'fan',objectContextSHA256:fan.objectContextSHA256,marginsM:[0,0,0,0,0,0],source:S}];
 const connection=g.interfaces.find(e=>e.id==='coil-fan'),coil=g.equipment.find(e=>e.objectId==='coil'),opening={normalM:[1,0,0],source:S,...(floors===2?{section:'circle',diameterM:.28}:{section:'rectangle',widthM:.28,heightM:.18,widthAxisM:[0,1,0],ductWidthAxisM:[0,1,0]})};
 const ports=[{interfaceId:connection.id,side:'from',objectContextSHA256:coil.objectContextSHA256,ductContextSHA256:connection.segments[0].contextSHA256,opening}];
 const c=[{conditionId:'base',interfaceInputSHA256:request.interfaceInputSHA256,ports,clearances}];
 const a=await buildRoomConditionConnectorInstallation(input,receipt,c),r=a.conditions[0];
 assert.equal(r.actualFlowM3S,receipt.conditions[0].actualFlowM3S);assert.equal(r.clearance.portCoverage.expectedPorts,12);assert.equal(r.clearance.portCoverage.fitCount,1);assert.equal(r.clearance.coverage.clearanceChecked,1);assert.equal(r.clearance.coverage.blocked,6);assert.equal(r.structure.coverage.authoredStructuralObjects,0);assert.equal(r.structure.coverage.equipmentWithoutObstacles.length,7);assert.equal(a.conditions[1].status,'blocked-room-coverage');assert.equal(a.readyForConstruction,false);
 const revised=structuredClone(c);revised[0].clearances[0].marginsM[0]=1.1;
 const b=await buildRoomConditionConnectorInstallation(input,receipt,revised);assert.equal(b.conditions[0].actualFlowM3S,r.actualFlowM3S);assert.deepEqual(b.conditions[0].clearance.rows.find(v=>v.objectId==='fan').maintenanceConflicts,['coil']);assert.notEqual(a.association.installationInputSHA256,b.association.installationInputSHA256);
 await assert.rejects(()=>verifyRoomConditionConnectorInstallation(input,receipt,revised,a),/stale or altered/);
 const stale=structuredClone(c);stale[0].interfaceInputSHA256='0'.repeat(64);assert.equal((await buildRoomConditionConnectorInstallation(input,receipt,stale)).conditions[0].status,'blocked-stale-installation');
 assert.equal((await buildRoomConditionConnectorInstallation(input,receipt,[])).conditions[0].status,'blocked-installation-input');
 console.log(JSON.stringify({floors,flowM3S:r.actualFlowM3S,portCoverage:r.clearance.portCoverage,clearanceCoverage:r.clearance.coverage,revisedFanConflicts:b.conditions[0].clearance.rows.find(v=>v.objectId==='fan').maintenanceConflicts,structuralCoverage:r.structure.coverage}));
});

import {buildRoomConditionConnectorInstallationSchedules} from '../../dist/core/hvac/room-condition-connector-handoff.js';
for(const floors of [2,4])test('installation detail schedules preserve structural candidates '+floors+' floors',async()=>{
 const input=await fixture(floors,true),receipt=await buildRoomConditionConnectorHandoff(input),request=input.connectorConditions[0].request;
 const g=(await buildSharedTreeEquipmentInterfaces(request.interfaceInput)).geometry,fan=g.equipment.find(e=>e.objectId==='fan');
 const conditions=[{conditionId:'base',interfaceInputSHA256:request.interfaceInputSHA256,ports:[],clearances:[{objectId:'fan',objectContextSHA256:fan.objectContextSHA256,marginsM:[0,0,0,0,0,0],source:S}]}];
 const first=await buildRoomConditionConnectorInstallation(input,receipt,conditions),a=await buildRoomConditionConnectorInstallationSchedules(input,receipt,conditions,first);
 assert.equal(a.summary.rowCount,2);assert.equal(a.tables.equipment.rowCount,7);assert.equal(a.tables.ports.rowCount,12);assert.equal(a.tables.structure.rowCount,7);
 assert.ok(parse(a.tables.equipment).every(r=>r.structuralObstacleScope==='authored-candidates-only'));
 assert.ok(parse(a.tables.ports).every(r=>r.status==='blocked-missing-port'));
 const beam=first.conditions[0].structure.rows.find(r=>r.equipmentObjectId==='fan');assert.equal(beam.bodyStatus,'separated-outer-bound');near(beam.bodyAxisOverlapM,-.2);
 const revised=structuredClone(conditions);revised[0].clearances[0].marginsM[0]=.4;
 const next=await buildRoomConditionConnectorInstallation(input,receipt,revised),b=await buildRoomConditionConnectorInstallationSchedules(input,receipt,revised,next),r=next.conditions[0].structure.rows.find(r=>r.equipmentObjectId==='fan');
 assert.equal(r.maintenanceStatus,'potential-contact-or-overlap');near(r.maintenanceAxisOverlapM,.2);assert.equal(r.bodyStatus,beam.bodyStatus);assert.equal(next.conditions[0].actualFlowM3S,first.conditions[0].actualFlowM3S);
 assert.ok(parse(b.tables.structure).every(row=>row.installationInputSHA256===b.association.installationInputSHA256));assert.ok(parse(b.tables.structure).some(row=>row.equipmentObjectId==='fan'&&row.maintenanceStatus==='potential-contact-or-overlap'));
 await assert.rejects(()=>buildRoomConditionConnectorInstallationSchedules(input,receipt,revised,first),/stale or altered/);
 const tampered=structuredClone(next);tampered.conditions[0].structure.rows[0].bodyStatus='separated-outer-bound';tampered.conditions[0].structure.rows[0].bodyAxisOverlapM=99;
 await assert.rejects(()=>buildRoomConditionConnectorInstallationSchedules(input,receipt,revised,tampered),/stale or altered/);
 const empty=await buildRoomConditionConnectorInstallation(input,receipt,[]),noDetails=await buildRoomConditionConnectorInstallationSchedules(input,receipt,[],empty);assert.equal(noDetails.tables.structure.rowCount,0);assert.equal(noDetails.summary.rowCount,2);assert.equal(noDetails.readyForConstruction,false);
 console.log(JSON.stringify({floors,flowM3S:next.conditions[0].actualFlowM3S,bodyAxisOverlapM:beam.bodyAxisOverlapM,maintenanceAxisOverlapM:r.maintenanceAxisOverlapM,rows:Object.fromEntries(Object.entries(b.tables).map(([k,v])=>[k,v.rowCount]))}));
});

import {buildSharedTreePortFit,buildSharedTreePortFitSchedule} from '../../dist/core/hvac/equipment-port-fit.js';
import {buildSharedTreeEquipmentClearance,buildSharedTreeEquipmentClearanceSchedule} from '../../dist/core/hvac/equipment-clearance.js';
import {buildSharedTreeEquipmentStructureCoordination,buildSharedTreeEquipmentStructureSchedule} from '../../dist/core/hvac/equipment-structure-coordination.js';
for(const floors of [2,4])test('standalone installation tools isolate in-flight revisions '+floors+' floors',async()=>{
 const {request}=(await fixture(floors,true)).connectorConditions[0];
 const g=(await buildSharedTreeEquipmentInterfaces(request.interfaceInput)).geometry;
 const fan=g.equipment.find(e=>e.objectId==='fan'),coil=g.equipment.find(e=>e.objectId==='coil'),link=g.interfaces.find(e=>e.id==='coil-fan');
 const opening={normalM:[1,0,0],source:S,...(floors===2?{section:'circle',diameterM:.28}:{section:'rectangle',widthM:.28,heightM:.18,widthAxisM:[0,1,0],ductWidthAxisM:[0,1,0]})};
 const portInput={interfaceInput:request.interfaceInput,interfaceInputSHA256:request.interfaceInputSHA256,ports:[{interfaceId:link.id,side:'from',objectContextSHA256:coil.objectContextSHA256,ductContextSHA256:link.segments[0].contextSHA256,opening}]};
 const clearInput={portFitInput:portInput,portFitInputSHA256:await hashJSON(portInput),clearances:[{objectId:'fan',objectContextSHA256:fan.objectContextSHA256,marginsM:[0,0,0,0,0,0],source:S}]};
 const structuralInput={clearanceInput:clearInput,clearanceInputSHA256:await hashJSON(clearInput)};
 const cases=[
  [buildSharedTreePortFit,buildSharedTreePortFitSchedule,portInput,x=>x.ports.splice(0,1),x=>x.rows[0].status='altered','portFitInputSHA256'],
  [buildSharedTreeEquipmentClearance,buildSharedTreeEquipmentClearanceSchedule,clearInput,x=>x.clearances[0].marginsM[0]=.4,x=>x.rows[0].status='altered','clearanceInputSHA256'],
  [buildSharedTreeEquipmentStructureCoordination,buildSharedTreeEquipmentStructureSchedule,structuralInput,x=>x.clearanceInput.clearances[0].marginsM[0]=.4,x=>x.rows[0].bodyStatus='altered','structureCoordinationInputSHA256']];
 for(const [build,schedule,original,edit,tamper,digest] of cases){
  const base=await build(original),expected=await schedule(original,base),input=structuredClone(original),receipt=structuredClone(base);
  assert.equal(base.association[digest],await hashJSON(original));
  const pending=build(input);edit(input);assert.deepEqual(await pending,base);
  const exportInput=structuredClone(original),exporting=schedule(exportInput,receipt);edit(exportInput);tamper(receipt);assert.deepEqual(await exporting,expected);
  await assert.rejects(()=>schedule(original,receipt),/stale or altered/);
  await assert.rejects(()=>schedule(input,base),/stale/);
 }
 const revised=structuredClone(structuralInput);revised.clearanceInput.clearances[0].marginsM[0]=.4;revised.clearanceInputSHA256=await hashJSON(revised.clearanceInput);
 const a=await buildSharedTreeEquipmentStructureCoordination(structuralInput),b=await buildSharedTreeEquipmentStructureCoordination(revised),r=x=>x.rows.find(v=>v.equipmentObjectId==='fan');
 assert.ok(Math.abs(r(a).maintenanceAxisOverlapM+.2)<1e-9);assert.ok(Math.abs(r(b).maintenanceAxisOverlapM-.2)<1e-9);
 assert.equal(r(a).bodyAxisOverlapM,r(b).bodyAxisOverlapM);assert.equal(b.readyForConstruction,false);
 console.log(JSON.stringify({floors,oldOverlapM:r(a).maintenanceAxisOverlapM,newOverlapM:r(b).maintenanceAxisOverlapM,standaloneTools:cases.length}));
});

for(const floors of [2,4])test('installation schedules retain numerical aperture evidence '+floors+' floors',async()=>{
 const input=await fixture(floors,true),receipt=await buildRoomConditionConnectorHandoff(input),request=input.connectorConditions[0].request;
 const g=(await buildSharedTreeEquipmentInterfaces(request.interfaceInput)).geometry,coil=g.equipment.find(e=>e.objectId==='coil'),link=g.interfaces.find(e=>e.id==='coil-fan');
 const opening={normalM:[1,0,0],source:S,...(floors===2?{section:'circle',diameterM:.28}:{section:'rectangle',widthM:.28,heightM:.18,widthAxisM:[0,1,0],ductWidthAxisM:[0,1,0]})};
 const conditions=[{conditionId:'base',interfaceInputSHA256:request.interfaceInputSHA256,ports:[{interfaceId:link.id,side:'from',objectContextSHA256:coil.objectContextSHA256,ductContextSHA256:link.segments[0].contextSHA256,opening}],clearances:[]}];
 const first=await buildRoomConditionConnectorInstallation(input,receipt,conditions),s=await buildRoomConditionConnectorInstallationSchedules(input,receipt,conditions,first);
 const rows=parse(s.tables.ports),port=rows.find(r=>r.interfaceId===link.id&&r.side==='from'),area=floors===2?Math.PI*.28**2/4:.28*.18;
 assert.equal(rows.length,12);assert.equal(port.status,'clear-opening-fit');assert.equal(port.source,S);near(+port.openingAreaM2,area);near(+port.ductAreaM2,area);near(+port.minFaceEdgeClearanceM,.26);near(+port.normalDot,1);
 assert.ok(rows.filter(r=>r.status==='blocked-missing-port').every(r=>['openingAreaM2','ductAreaM2','minFaceEdgeClearanceM','normalDot','source'].every(k=>r[k]==='')));
 const revised=structuredClone(conditions),o=revised[0].ports[0].opening;if(floors===2)o.diameterM=.26;else o.widthM=.26;
 const next=await buildRoomConditionConnectorInstallation(input,receipt,revised),t=await buildRoomConditionConnectorInstallationSchedules(input,receipt,revised,next),p=parse(t.tables.ports).find(r=>r.interfaceId===link.id&&r.side==='from');
 assert.equal(p.status,'requires-correction');near(+p.openingAreaM2,floors===2?Math.PI*.26**2/4:.26*.18);near(+p.ductAreaM2,area);assert.equal(next.conditions[0].actualFlowM3S,first.conditions[0].actualFlowM3S);
 await assert.rejects(()=>buildRoomConditionConnectorInstallationSchedules(input,receipt,revised,first),/stale or altered/);
 const tampered=structuredClone(next);tampered.conditions[0].clearance.rows.find(r=>r.objectId==='coil').portChecks.find(r=>r.interfaceId===link.id&&r.side==='from').ductAreaM2=99;
 await assert.rejects(()=>buildRoomConditionConnectorInstallationSchedules(input,receipt,revised,tampered),/stale or altered/);
 console.log(JSON.stringify({floors,openingAreaM2:+port.openingAreaM2,revisedOpeningAreaM2:+p.openingAreaM2,ductAreaM2:+p.ductAreaM2,edgeClearanceM:+port.minFaceEdgeClearanceM,normalDot:+port.normalDot,flowM3S:next.conditions[0].actualFlowM3S}));
});

for(const floors of [2,4])test('connector mass handoff preserves candidate subset and structural inertia contract '+floors+' floors',async()=>{
 const configure=p=>{const e=p.bim.elements.find(e=>e.id==='fan');e.properties=[{set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:'review-beam'},{set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:'mount-node'}];};
 const input=await fixture(floors,true,configure),receipt=await buildRoomConditionConnectorHandoff(input),project=input.batchInput.project;
 assert.ok(receipt.conditions[0].delivery?.results?.conserved);
 const record=async(objectId,massKg)=>({objectId,objectSHA256:await hashJSON(project.bim.elements.find(e=>e.id===objectId)),massKg,source:S});
 const evidence={projectSHA256:receipt.association.projectSHA256,sourceRevision:project.revision,equipment:[await record('fan',120),await record('coil',80)]};
 const first=await buildRoomConditionConnectorMassHandoff(input,receipt,evidence),expected=project.bim.elements.filter(e=>e.category==='equipment').length;
 assert.equal(first.coverage.expectedEquipment,expected);assert.equal(first.coverage.knownMassEquipment,2);assert.equal(first.coverage.knownMassKg,200);assert.equal(first.coverage.candidateEquipment,1);assert.equal(first.coverage.candidateMassKg,120);assert.equal(first.coverage.blockedConditions,1);assert.equal(first.table.rowCount,expected);
 assert.equal(first.rows.find(v=>v.objectId==='coil').status,'blocked-missing-mount');assert.equal(first.rows.filter(v=>v.status==='blocked-missing-mass').length,expected-2);assert.equal(first.readyForConstruction,false);assert.equal(first.wholeBuildingVerified,false);
 const payload=first.candidateAdditionalNodalMass;assert.deepEqual(payload.entries,[{objectId:'fan',nodeId:'mount-node',massKg:120,source:S}]);
 const assemble=handoff=>{const b=readAdditionalNodalMass(handoff.candidateAdditionalNodalMass,evidence.projectSHA256,evidence.sourceRevision),M=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>i===j?100:0));const result=applyAdditionalNodalMass(M,[{id:'mount-node',position:[0,0,0]}],['review-beam'],b);return {diagonal:M.map((r,i)=>r[i]),totalKg:result.totalKg};};
 assert.deepEqual(assemble(first),{diagonal:[220,220,220,100,100,100],totalKg:120});
 const changed=structuredClone(evidence);changed.equipment[0].massKg=150;const next=await buildRoomConditionConnectorMassHandoff(input,receipt,changed);assert.equal(next.coverage.knownMassKg,230);assert.equal(next.coverage.candidateMassKg,150);assert.deepEqual(assemble(next),{diagonal:[250,250,250,100,100,100],totalKg:150});
 assert.deepEqual(first.rows.filter(v=>v.objectId!=='fan'),next.rows.filter(v=>v.objectId!=='fan'));assert.deepEqual(first.conditions,next.conditions);
 await assert.rejects(()=>verifyRoomConditionConnectorMassHandoff(input,receipt,changed,first),/stale or altered/);
 const altered=structuredClone(next);altered.candidateAdditionalNodalMass.entries[0].massKg=151;await assert.rejects(()=>verifyRoomConditionConnectorMassHandoff(input,receipt,changed,altered),/stale or altered/);
 const pending=buildRoomConditionConnectorMassHandoff(input,receipt,changed);changed.equipment[0].massKg=160;assert.deepEqual(await pending,next);
 const stale=structuredClone(evidence);stale.sourceRevision++;await assert.rejects(()=>buildRoomConditionConnectorMassHandoff(input,receipt,stale),/stale equipment mass project binding/);
 const staleObject=structuredClone(evidence);staleObject.equipment[0].objectSHA256='0'.repeat(64);const isolated=await buildRoomConditionConnectorMassHandoff(input,receipt,staleObject);assert.equal(isolated.rows.find(v=>v.objectId==='fan').status,'blocked-stale-mass');assert.equal(isolated.coverage.knownMassKg,80);assert.equal(isolated.candidateAdditionalNodalMass,null);
 const duplicate=structuredClone(evidence);duplicate.equipment.push(duplicate.equipment[0]);await assert.rejects(()=>buildRoomConditionConnectorMassHandoff(input,receipt,duplicate),/duplicate operating equipment/);
 const malformed=structuredClone(evidence);delete malformed.equipment[0].source;const missing=await buildRoomConditionConnectorMassHandoff(input,receipt,malformed);assert.equal(missing.rows.find(v=>v.objectId==='fan').status,'blocked-mass-evidence');assert.equal(missing.candidateAdditionalNodalMass,null);
 const revisedInput=await fixture(floors,true,p=>{configure(p);p.revision++;p.bim.elements.find(e=>e.id==='fan').properties[0].value='missing-support';}),revisedReceipt=await buildRoomConditionConnectorHandoff(revisedInput);
 await assert.rejects(()=>buildRoomConditionConnectorMassHandoff(revisedInput,revisedReceipt,evidence),/stale equipment mass project binding/);
 const currentEvidence={projectSHA256:revisedReceipt.association.projectSHA256,sourceRevision:revisedInput.batchInput.project.revision,equipment:[{...evidence.equipment[0],objectSHA256:await hashJSON(revisedInput.batchInput.project.bim.elements.find(e=>e.id==='fan'))}]};
 const invalidMount=await buildRoomConditionConnectorMassHandoff(revisedInput,revisedReceipt,currentEvidence);assert.equal(invalidMount.rows.find(v=>v.objectId==='fan').status,'blocked-invalid-mount');assert.equal(invalidMount.candidateAdditionalNodalMass,null);
 console.log(JSON.stringify({floors,scope:expected,knownMassKg:first.coverage.knownMassKg,candidateMassKg:first.coverage.candidateMassKg,revisedCandidateMassKg:next.coverage.candidateMassKg,diagonal:assemble(next).diagonal,blockedConditions:first.coverage.blockedConditions,flow:receipt.conditions[0].actualFlowM3S}));
});

test('connector mass receiving matrix preserves independent multi-support energy and rejects mixed versions',()=>{
const h='a'.repeat(64),rev=4,source='independent synthetic input';
const layouts=[{name:'plant-room-two-supports',base:[90,130],entries:[['fan-a','A',120],['pump-a','A',80],['ahu-b','B',310]],v:[[1,2,3],[2,0,-1]]},{name:'distributed-commercial-floor',base:[110,180,150],entries:[['fan-c','A',65],['ahu-d','B',240],['pump-d','C',95],['fan-e','C',70]],v:[[0,2,0],[1,1,1],[3,-1,2]]}];
for(const c of layouts){
 const nodes=c.base.map((_,i)=>({id:'ABC'[i],position:[i*3,0,i*4]}));const fresh=()=>Array.from({length:6*nodes.length},(_,i)=>Array.from({length:6*nodes.length},(_,j)=>i===j?c.base[Math.floor(i/6)]:0));
 const p={sourceModelSHA256:h,sourceRevision:rev,entries:c.entries.map(([objectId,nodeId,massKg])=>({objectId,nodeId,massKg,source}))};
 const apply=q=>{const M=fresh(),r=applyAdditionalNodalMass(M,nodes,['structural-beam'],readAdditionalNodalMass(q,h,rev));return {M,r};};
 const verify=q=>{const {M,r}=apply(q),b=fresh(),by=nodes.map(n=>q.entries.filter(e=>e.nodeId===n.id).reduce((s,e)=>s+e.massKg,0));
 for(let i=0;i<M.length;i++)for(let j=0;j<M.length;j++)assert.equal(M[i][j],b[i][j]+(i===j&&i%6<3?by[Math.floor(i/6)]:0));
 const v=c.v.flatMap(x=>[...x,0,0,0]);const energy=.5*v.reduce((s,x,i)=>s+x*(M[i][i]-b[i][i])*x,0);const ref=.5*q.entries.reduce((s,e)=>s+e.massKg*c.v[nodes.findIndex(n=>n.id===e.nodeId)].reduce((a,x)=>a+x*x,0),0);assert.equal(energy,ref);assert.equal(r.totalKg,by.reduce((s,x)=>s+x,0));return {massKg:r.totalKg,energyJ:energy,nodeMassKg:by,M};};
 const a=verify(p),q=structuredClone(p);q.entries[0].massKg+=25;const b=verify(q);assert.equal(b.massKg-a.massKg,25);assert.deepEqual(a.M.slice(6),b.M.slice(6));
 const invalid=structuredClone(p);invalid.entries.at(-1).nodeId='missing';const M=fresh();assert.throws(()=>applyAdditionalNodalMass(M,nodes,[],readAdditionalNodalMass(invalid,h,rev)),/Unknown additional mass frame node/);assert.deepEqual(M,fresh());
 assert.throws(()=>readAdditionalNodalMass(p,h,rev+1),/Stale/);const dup=structuredClone(p);dup.entries.push(dup.entries[0]);assert.throws(()=>readAdditionalNodalMass(dup,h,rev),/duplicate|重复/i);
 console.log(JSON.stringify({name:c.name,nodes:nodes.length,objects:p.entries.length,before:{massKg:a.massKg,energyJ:a.energyJ,nodeMassKg:a.nodeMassKg},after:{massKg:b.massKg,energyJ:b.energyJ,nodeMassKg:b.nodeMassKg},negativeCases:3,unchangedOtherNodes:true}));
}
});

for(const floors of [2,4])test('connector gravity review retains explicit unfactored weight and rejects mixed revisions '+floors+' floors',async()=>{
 const {buildRoomConditionConnectorGravityReview,verifyRoomConditionConnectorGravityReview}=await import('../../dist/core/hvac/room-condition-connector-handoff.js');
 const input=await fixture(floors,true,p=>{p.bim.elements.find(e=>e.id==='fan').properties=[{set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:'review-beam'},{set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:'mount-node'}];});
 const receipt=await buildRoomConditionConnectorHandoff(input),p=input.batchInput.project;
 const evidence={projectSHA256:receipt.association.projectSHA256,sourceRevision:p.revision,equipment:await Promise.all([['fan',120],['coil',80]].map(async ([objectId,massKg])=>({objectId,massKg,objectSHA256:await hashJSON(p.bim.elements.find(e=>e.id===objectId)),source:S})))};
 const firstMass=await buildRoomConditionConnectorMassHandoff(input,receipt,evidence),bind=async m=>({projectSHA256:evidence.projectSHA256,sourceRevision:p.revision,massReceiptSHA256:await hashJSON(m),accelerationMS2:9.81,source:S});
 const basis=await bind(firstMass),first=await buildRoomConditionConnectorGravityReview(input,receipt,evidence,firstMass,basis);
 const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
 approx(first.coverage.knownVerticalWeightN,-1962);approx(first.coverage.candidateVerticalWeightN,-1177.2);
 assert.equal(first.rows.find(v=>v.objectId==='coil').structuralReviewEligible,false);approx(first.rows.find(v=>v.objectId==='coil').verticalWeightN,-784.8);
 assert.equal(first.rows.filter(v=>v.verticalWeightN===null).length,first.coverage.expectedEquipment-2);assert.equal(first.table.rowCount,first.coverage.expectedEquipment);assert.equal(first.readyForConstruction,false);
 const changed=structuredClone(evidence);changed.equipment[0].massKg=150;const nextMass=await buildRoomConditionConnectorMassHandoff(input,receipt,changed),nextBasis=await bind(nextMass),next=await buildRoomConditionConnectorGravityReview(input,receipt,changed,nextMass,nextBasis);
 approx(next.coverage.knownVerticalWeightN,-2256.3);approx(next.coverage.candidateVerticalWeightN,-1471.5);approx(next.coverage.knownVerticalWeightN-first.coverage.knownVerticalWeightN,-294.3);
 assert.deepEqual(first.rows.filter(v=>v.objectId!=='fan'),next.rows.filter(v=>v.objectId!=='fan'));
 await assert.rejects(()=>buildRoomConditionConnectorGravityReview(input,receipt,changed,nextMass,basis),/stale gravity review binding/);
 await assert.rejects(()=>verifyRoomConditionConnectorGravityReview(input,receipt,changed,nextMass,nextBasis,first),/stale or altered gravity review/);
 const altered=structuredClone(next);altered.rows.find(v=>v.objectId==='fan').verticalWeightN=0;await assert.rejects(()=>verifyRoomConditionConnectorGravityReview(input,receipt,changed,nextMass,nextBasis,altered),/stale or altered gravity review/);
 for(const bad of [{...basis,accelerationMS2:0},{...basis,source:''}])await assert.rejects(()=>buildRoomConditionConnectorGravityReview(input,receipt,evidence,firstMass,bad));
 const pending=buildRoomConditionConnectorGravityReview(input,receipt,changed,nextMass,nextBasis);nextBasis.accelerationMS2=10;assert.deepEqual(await pending,next);
 console.log(JSON.stringify({floors,scope:first.coverage.expectedEquipment,knownBeforeN:first.coverage.knownVerticalWeightN,knownAfterN:next.coverage.knownVerticalWeightN,candidateBeforeN:first.coverage.candidateVerticalWeightN,candidateAfterN:next.coverage.candidateVerticalWeightN,unweighted:first.coverage.expectedEquipment-2}));
});


test('declared two-support reaction equilibrium on independent layouts and invalid range',async()=>{
 const {computeDeclaredTwoSupportVerticalReactions:solve}=await import('../../dist/core/hvac/room-condition-connector-handoff.js');
 for(const [weight,span,station,left,right] of [[-1177.2,4,1,882.9,294.3],[-2943,6,4,981,1962],[-500,2,2,0,500]]){
  const r=solve(weight,span,station);near(r.leftReactionN,left);near(r.rightReactionN,right);near(r.leftReactionN+r.rightReactionN,-weight);near(r.rightReactionN*span,-weight*station);near(r.forceResidualN,0);near(r.momentResidualNM,0);
 }
 for(const args of [[-10,0,0],[-10,2,3],[-10,2,-1],[10,2,1],[-10,Infinity,1]])assert.throws(()=>solve(...args),RangeError);
});
for(const floors of [2,4])test('version-bound two-support candidate reactions isolate missing evidence '+floors+' floors',async()=>{
 const {buildRoomConditionConnectorGravityReview,buildRoomConditionConnectorSupportReview:build,verifyRoomConditionConnectorSupportReview:verify}=await import('../../dist/core/hvac/room-condition-connector-handoff.js');
 const input=await fixture(floors,true,p=>{p.bim.elements.find(e=>e.id==='fan').properties=[{set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:'review-beam'},{set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:'mount-node'}];});
 const receipt=await buildRoomConditionConnectorHandoff(input),p=input.batchInput.project;
 const evidence={projectSHA256:receipt.association.projectSHA256,sourceRevision:p.revision,equipment:await Promise.all([['fan',120],['coil',80]].map(async ([objectId,massKg])=>({objectId,massKg,objectSHA256:await hashJSON(p.bim.elements.find(e=>e.id===objectId)),source:S})))};
 const mass=await buildRoomConditionConnectorMassHandoff(input,receipt,evidence);
 const gravityInput={projectSHA256:evidence.projectSHA256,sourceRevision:p.revision,massReceiptSHA256:await hashJSON(mass),accelerationMS2:9.81,source:S};
 const gravity=await buildRoomConditionConnectorGravityReview(input,receipt,evidence,mass,gravityInput),args=[input,receipt,evidence,mass,gravityInput,gravity];
 const q={projectSHA256:evidence.projectSHA256,sourceRevision:p.revision,gravityReceiptSHA256:await hashJSON(gravity),equipment:[{objectId:'fan',objectSHA256:evidence.equipment[0].objectSHA256,supportObjectId:'review-beam',leftNodeId:'left',rightNodeId:'right',spanM:4,stationM:1,idealization:'horizontal-simple-two-support-point-load',source:S}]};
 const first=await build(...args,q),f=first.rows.find(v=>v.objectId==='fan');
 assert.equal(f.status,'candidate-two-support-review');near(f.leftReactionN,882.9);near(f.rightReactionN,294.3);near(first.coverage.candidateTransferredActionN,-1177.2);assert.equal(first.coverage.candidateSupportEquipment,1);assert.equal(first.readyForConstruction,false);
 assert.equal(first.rows.find(v=>v.objectId==='coil').status,'blocked-weight-or-mount');assert.equal(first.rows.find(v=>v.objectId==='coil').leftReactionN,null);
 const revised=structuredClone(q);revised.equipment[0].stationM=3;
 const next=await build(...args,revised),n=next.rows.find(v=>v.objectId==='fan');near(n.leftReactionN,294.3);near(n.rightReactionN,882.9);assert.deepEqual(first.rows.filter(v=>v.objectId!=='fan'),next.rows.filter(v=>v.objectId!=='fan'));
 await assert.rejects(()=>verify(...args,revised,first),/stale or altered/);const tampered=structuredClone(next);tampered.rows.find(v=>v.objectId==='fan').leftReactionN=0;await assert.rejects(()=>verify(...args,revised,tampered),/stale or altered/);
 const old={...q,sourceRevision:p.revision+1};await assert.rejects(()=>build(...args,old),/stale support review binding/);
 const missing=await build(...args,{...q,equipment:[]});assert.equal(missing.rows.find(v=>v.objectId==='fan').status,'blocked-missing-support-evidence');
 const invalid=structuredClone(q);invalid.equipment[0].rightNodeId='left';assert.equal((await build(...args,invalid)).rows.find(v=>v.objectId==='fan').status,'blocked-invalid-support-evidence');
 const stale=structuredClone(q);stale.equipment[0].objectSHA256='0'.repeat(64);assert.equal((await build(...args,stale)).rows.find(v=>v.objectId==='fan').status,'blocked-stale-support-evidence');
 const pending=build(...args,revised);revised.equipment[0].stationM=2;assert.deepEqual(await pending,next);
 console.log(JSON.stringify({floors,scope:first.rows.length,leftBeforeN:f.leftReactionN,rightBeforeN:f.rightReactionN,leftAfterN:n.leftReactionN,rightAfterN:n.rightReactionN,forceResidualN:n.forceResidualN,momentResidualNM:n.momentResidualNM}));
});

for(const floors of [2,4])test('replayed connector coil candidate review '+floors+' floors',async()=>{
 const {buildRoomConditionConnectorCoilReview:build,verifyRoomConditionConnectorCoilReview:verify}=await import('../../dist/core/hvac/room-condition-connector-handoff.js');
 const input=await fixture(floors),receipt=await buildRoomConditionConnectorHandoff(input),c=receipt.conditions[0],r=c.delivery.results,d=r.thermalDuty,t=d.thermal,m=d.totalDryAirKgS;
 assert.ok(r.conserved&&d.matches&&d.balanced&&r.connectorPressure.allRangesCovered);
 const a=d.mixed.outlet,b=t.supply,pressureLossPa=r.components.find(x=>x.objectId===d.coilObjectId).lossPa;
 const point={dryAirKgS:m,pressurePa:a.pressurePa,inletTemperatureC:a.temperatureC,inletHumidityRatio:a.humidityRatio,supplyTemperatureC:b.temperatureC,supplyHumidityRatio:b.humidityRatio,pressureLossPa};
 const h=(T,w)=>1006*T+w*(2501000+1860*T),wc=b.humidityRatio,tc=t.coilTemperatureC;
 const cooling=m*(h(a.temperatureC,a.humidityRatio)-h(tc,wc)-(a.humidityRatio-wc)*4180*tc),reheat=m*(1006+1860*wc)*(b.temperatureC-tc),water=m*(a.humidityRatio-wc);
 near(cooling,t.coolingW);near(reheat,t.reheatW);near(water,t.condensateKgS);near(pressureLossPa,4*(m*a.specificVolumeM3PerKgDryAir/.85)**2);near(t.energyResidualW,0);near(t.waterResidualKgS,0);
 const candidate={conditionId:c.conditionId,candidateId:'matching',requestSHA256:c.requestSHA256,objectId:d.coilObjectId,objectSHA256:d.coilObjectSHA256,model:'Synthetic rating A',catalogRevision:'synthetic-r1',source:S,point,capacities:{maximumCoolingW:cooling+500,maximumReheatW:reheat+100,maximumCondensateKgS:water+.001,minimumCoilTemperatureC:0}};
 const low=structuredClone(candidate);low.candidateId='low';low.capacities.maximumCoolingW=cooling-100;
 const loss=structuredClone(candidate);loss.candidateId='different-loss';loss.point.pressureLossPa+=1;
 const stale=structuredClone(candidate);stale.candidateId='stale';stale.objectSHA256='0'.repeat(64);
 const invalid=structuredClone(candidate);invalid.candidateId='invalid';delete invalid.source;
 const evidence={projectSHA256:receipt.association.projectSHA256,sourceRevision:input.batchInput.project.revision,connectorReceiptSHA256:await hashJSON(receipt),candidates:[candidate,low,loss,stale,invalid]};
 const first=await build(input,receipt,evidence),row=k=>first.rows.find(x=>x.candidateId===k);
 assert.equal(row('matching').status,'candidate-duty-match');near(row('matching').margins.coolingW,500);near(row('matching').margins.reheatW,100);near(row('matching').margins.condensateKgS,.001);
 assert.equal(row('low').status,'requires-capacity-correction');near(row('low').margins.coolingW,-100);
 assert.equal(row('different-loss').status,'requires-point-requalification');assert.equal(row('stale').status,'blocked-stale-candidate');assert.equal(row('invalid').status,'blocked-invalid-candidate');assert.equal(first.rows.at(-1).status,'blocked-unsolved-duty');
 assert.deepEqual(first.coverage,{expectedConditions:2,conditionsWithCandidate:1,submittedCandidates:5,matchingCandidates:1});assert.equal(first.table.rowCount,6);assert.equal(first.readyForConstruction,false);assert.equal(first.sourceEvidenceVerified,false);
 const revised=structuredClone(evidence);revised.candidates[0].capacities.maximumCoolingW=cooling-50;const next=await build(input,receipt,revised);assert.equal(next.coverage.matchingCandidates,0);assert.deepEqual(first.rows.slice(1),next.rows.slice(1));
 await assert.rejects(()=>verify(input,receipt,revised,first),/stale or altered/);const tampered=structuredClone(first);tampered.rows[0].margins.coolingW=999;await assert.rejects(()=>verify(input,receipt,evidence,tampered),/stale or altered/);
 const pending=build(input,receipt,evidence);const pendingCopy=structuredClone(evidence);evidence.candidates[0].point.dryAirKgS+=1;assert.deepEqual(await pending,first);
 const empty=await build(input,receipt,{...pendingCopy,candidates:[]});assert.equal(empty.rows[0].status,'blocked-missing-candidate');assert.equal(empty.rows[1].status,'blocked-unsolved-duty');
 await assert.rejects(()=>build(input,receipt,{...pendingCopy,candidates:[candidate,candidate]}),/duplicate/);
 const changed=structuredClone(input);changed.connectorConditions[0].request.ductConditions[0].localK+=10;const rr=await buildRoomConditionConnectorHandoff(changed);await assert.rejects(()=>build(changed,rr,pendingCopy),/stale coil candidate binding/);
 console.log(JSON.stringify({floors,rooms:r.roomRows.length,dryAirKgS:m,coolingW:cooling,reheatW:reheat,condensateKgS:water,pressureLossPa,coolingMarginW:row('matching').margins.coolingW,revisedMatching:next.coverage.matchingCandidates,blockedConditions:1}));
});

for(const floors of [2,4])test('replay alternative fan duty and service '+floors+' floors',async()=>{
 const {buildRoomConditionConnectorFanReview:build,verifyRoomConditionConnectorFanReview:verify}=await import('../../dist/core/hvac/room-condition-connector-handoff.js');
 const input=await fixture(floors),receipt=await buildRoomConditionConnectorHandoff(input),c=receipt.conditions[0],r=c.delivery.results,f=input.connectorConditions[0].request.interfaceInput.loopInput.fan;
 assert.ok(r.conserved);const inputDigest=await hashJSON(input),K=r.fan.input.system.resistancePaPerM6S2,P=f.curve[0].totalPressurePa*1.5;
 const candidate={conditionId:c.conditionId,candidateId:'alternate',requestSHA256:c.requestSHA256,objectId:f.objectId,objectSHA256:f.objectSHA256,model:'Synthetic fan A',catalogRevision:'r1',source:S,densityKgM3:f.densityKgM3,curve:[{flowM3S:0,totalPressurePa:P,totalEfficiency:.6},{flowM3S:10,totalPressurePa:P-20,totalEfficiency:.6}]};
 const bad=structuredClone(candidate);bad.candidateId='density';bad.densityKgM3+=.05;
 const stale=structuredClone(candidate);stale.candidateId='stale';stale.objectSHA256='0'.repeat(64);
 const absent=structuredClone(candidate);absent.candidateId='absent';delete absent.source;
 const weak=structuredClone(candidate);weak.candidateId='weak';weak.curve=[{flowM3S:0,totalPressurePa:.01,totalEfficiency:.5},{flowM3S:10,totalPressurePa:0,totalEfficiency:.5}];
 const evidence={projectSHA256:receipt.association.projectSHA256,sourceRevision:input.batchInput.project.revision,connectorReceiptSHA256:await hashJSON(receipt),candidates:[candidate,bad,stale,absent,weak]};
 const first=await build(input,receipt,evidence),row=first.rows[0],op=row.operatingPoint;
 const q=2*P/(2+Math.sqrt(4+4*K*P));near(op.flowM3S,q);near(op.fanTotalPressurePa,K*q*q);near(op.shaftPowerW,q*K*q*q/.6);assert.ok(row.massResidualKgS<=1e-10*Math.max(1,row.roomRows.reduce((a,x)=>a+x.actualDryAirKgS,0)));assert.ok(row.maxPressureResidualPa<=1e-10*Math.max(1,op.fanTotalPressurePa));
 assert.ok(op.flowM3S>c.actualFlowM3S);assert.equal(row.roomRows.length,r.roomRows.length);near(row.roomRows.reduce((a,x)=>a+x.actualFlowM3S,0),q);
 const d=r.thermalDuty,t=d.thermal,m=d.totalDryAirKgS*q/c.actualFlowM3S,a=d.mixed.outlet,b=t.supply,tc=t.coilTemperatureC,w=b.humidityRatio,h=(T,w)=>1006*T+w*(2501000+1860*T);
 near(row.coolingW,m*(h(a.temperatureC,a.humidityRatio)-h(tc,w)-(a.humidityRatio-w)*4180*tc));near(row.reheatW,m*(1006+1860*w)*(b.temperatureC-tc));near(row.condensateKgS,m*(a.humidityRatio-w));
 assert.equal(row.servicePassedRooms,row.roomRows.filter(x=>x.servicePassed).length);assert.equal(row.status,row.servicePassedRooms===row.expectedRooms&&row.connectorRangesCovered&&row.componentRangesCovered&&row.coilCapacityPassed?'candidate-service-match':'requires-service-correction');
 assert.equal(first.rows[1].status,'requires-density-requalification');assert.equal(first.rows[2].status,'blocked-stale-candidate');assert.equal(first.rows[3].status,'blocked-invalid-candidate');assert.equal(first.rows[4].status,'requires-service-correction');assert.ok(first.rows[4].servicePassedRooms<row.expectedRooms);assert.equal(first.rows.at(-1).status,'blocked-unsolved-baseline');
 const replayInput=structuredClone(input),request=replayInput.connectorConditions[0].request;request.interfaceInput.loopInput.fan=row.revisedFan;request.interfaceInputSHA256=row.revisedInterfaceInputSHA256;
 assert.equal(await hashJSON(request),row.revisedRequestSHA256);const replay=await buildRoomConditionConnectorHandoff(replayInput);assert.equal(await hashJSON(replay),row.revisedHandoffSHA256);assert.deepEqual(replay.conditions[1],receipt.conditions[1]);
 const revised=structuredClone(evidence);revised.candidates[0].curve[0].totalPressurePa+=10;revised.candidates[0].curve[1].totalPressurePa+=10;const next=await build(input,receipt,revised);assert.ok(next.rows[0].operatingPoint.flowM3S>op.flowM3S);assert.deepEqual(first.rows.slice(1),next.rows.slice(1));
 await assert.rejects(()=>verify(input,receipt,revised,first),/stale or altered/);const changed=structuredClone(first);changed.rows[0].operatingPoint.shaftPowerW=0;await assert.rejects(()=>verify(input,receipt,evidence,changed),/stale or altered/);
 const pending=build(input,receipt,evidence);evidence.candidates[0].curve[0].totalPressurePa=0;assert.deepEqual(await pending,first);assert.equal(await hashJSON(input),inputDigest);assert.equal(first.readyForConstruction,false);
 console.log(JSON.stringify({floors,rooms:r.roomRows.length,baselineFlowM3S:c.actualFlowM3S,alternateFlowM3S:q,pressurePa:op.fanTotalPressurePa,shaftPowerW:op.shaftPowerW,coolingW:row.coolingW,reheatW:row.reheatW,condensateKgS:row.condensateKgS,served:row.servicePassedRooms,weakServed:first.rows[4].servicePassedRooms,alternateStatus:row.status,massResidualKgS:row.massResidualKgS,maxPressureResidualPa:row.maxPressureResidualPa}));
});

async function chilledWaterFixture(floors,link=true,configure=()=>{}){
 const input=await fixture(floors,false,p=>{
  p.bim.systems.push({id:'chilled-water',name:'Synthetic closed chilled water',discipline:'mechanical',description:S});
  if(link)p.bim.elements.find(e=>e.id==='coil').properties.push({set:'TensorArchitectChilledWater',name:'SystemId',type:'text',value:'chilled-water'});
  for(const [i,id] of ['pump-a','pump-b'].entries())p.bim.elements.push({...structuredClone(p.bim.elements.find(e=>e.id==='fan')),id,name:id,systemId:'chilled-water',geometry:{kind:'box',x:20+i*2,y:0,z:0,width:1,depth:1,height:1,rotation:0}});
  configure(p);
 });
 input.batchInput.conditions.push({...structuredClone(input.batchInput.conditions[0]),conditionId:'independent'});
 input.batchReceipt=await buildRoomConditionBatch(input.batchInput);
 input.connectorConditions.push({...structuredClone(input.connectorConditions[0]),conditionId:'independent'});
 const receipt=await buildRoomConditionConnectorHandoff(input),r=receipt.conditions[0].delivery.results,d=r.thermalDuty,t=d.thermal;
 const fluid={densityKgM3:998,cpJKgK:4180,temperatureRiseK:5,gravityMS2:9.81,source:S},plant={waterSystemId:'chilled-water',coefficient:1e5*floors,minimumHeaderHeadM:1,source:S,pumps:[]};
 for(const id of ['pump-a','pump-b'])plant.pumps.push({objectSHA256:await hashJSON(input.batchInput.project.bim.elements.find(e=>e.id===id)),curve:{id,enabled:true,shutoffHeadM:16+2*floors,pumpCoefficient:1e6,branchCoefficient:1e5,minimumFlowM3S:.0001,maximumFlowM3S:.004,curveSource:S,branchSource:S,stateSource:S}});
 const basis={projectSHA256:receipt.association.projectSHA256,sourceRevision:input.batchInput.project.revision,connectorReceiptSHA256:await hashJSON(receipt),conditions:['base','independent'].map(conditionId=>({conditionId,fluid:structuredClone(fluid),plant:structuredClone(plant)}))};
 return {input,receipt,basis,r,d,t};
}
for(const floors of [2,4])test('connector chilled water pump '+floors+' floors',async()=>{
 const {buildConnectorChilledWaterPump:build,verifyConnectorChilledWaterPump:verify}=await import('../../dist/core/hvac/connector-chilled-water-pump.js');
 const {input,receipt,basis,r,d,t}=await chilledWaterFixture(floors);
 const first=await build(input,receipt,basis),c=first.conditions[0],op=c.pumpResult.operatingPoint;
 const a=d.mixed.outlet,b=t.supply,tc=t.coilTemperatureC,w=b.humidityRatio,h=(T,w)=>1006*T+w*(2501000+1860*T),cooling=d.totalDryAirKgS*(h(a.temperatureC,a.humidityRatio)-h(tc,w)-(a.humidityRatio-w)*4180*tc);
 const H0=16+2*floors,K=1e5*floors,q=Math.sqrt(H0/(1e6+1e5+4*K)),H=K*(2*q)**2,power=2*998*9.81*q*(H0-1e6*q*q);
 near(c.coolingW,cooling);near(c.requiredMassFlowKgS,cooling/(4180*5));near(c.requiredFlowM3S,cooling/(4180*5*998));near(c.designWaterBalanceResidualW,0);near(op.totalFlowM3S,2*q);near(op.headerHeadM,H);near(c.hydraulicPowerW,power);near(op.systemResidualM,0);for(const p of op.pumps)near(p.energyResidualM,0);
 assert.equal(c.status,'candidate-design-duty',JSON.stringify({status:c.status,checks:op.checks,air:receipt.conditions[0].servicePassedRooms}));assert.equal(first.conditions[1].status,'blocked-coil-duty');assert.equal(first.conditions[2].status,'candidate-design-duty');assert.equal(first.readyForConstruction,false);
 const table=parse(first.table);assert.equal(table.length,3);near(Number(table[0].requiredFlowM3S),c.requiredFlowM3S);near(Number(table[0].hydraulicPowerW),power);assert.equal(table[1].requiredFlowM3S,'');assert.equal(table[0].projectSHA256,basis.projectSHA256);
 const gap=structuredClone(basis);gap.conditions[0].plant=null;const missing=await build(input,receipt,gap);assert.equal(missing.conditions[0].status,'blocked-plant');near(missing.conditions[0].requiredFlowM3S,c.requiredFlowM3S);assert.equal(missing.conditions[0].hydraulicPowerW,null);assert.deepEqual(missing.conditions.slice(1),first.conditions.slice(1));
 const changed=structuredClone(basis);changed.conditions[0].fluid.temperatureRiseK=1;const next=await build(input,receipt,changed);assert.equal(next.conditions[0].status,'requires-correction');assert.equal(next.conditions[0].pumpResult.operatingPoint.checks.minimumFlow,false);near(next.conditions[0].requiredFlowM3S,5*c.requiredFlowM3S);assert.deepEqual(next.conditions.slice(1),first.conditions.slice(1));
 const stale=structuredClone(basis);stale.conditions[0].plant.pumps[0].objectSHA256='0'.repeat(64);assert.equal((await build(input,receipt,stale)).conditions[0].status,'blocked-plant');
 await verify(input,receipt,basis,first);await assert.rejects(verify(input,receipt,changed,first),/stale or altered/);
 const forged=structuredClone(first);forged.conditions[0].hydraulicPowerW=0;await assert.rejects(verify(input,receipt,basis,forged),/stale or altered/);
 const old=structuredClone(basis);old.sourceRevision++;await assert.rejects(build(input,receipt,old),/stale chilled water binding/);
 console.log(JSON.stringify({connectorChilledWater:{floors,rooms:r.roomRows.length,coolingW:cooling,requiredFlowM3S:c.requiredFlowM3S,actualFlowM3S:op.totalFlowM3S,headerHeadM:op.headerHeadM,hydraulicPowerW:c.hydraulicPowerW,waterBalanceW:c.designWaterBalanceResidualW,headResidualM:op.systemResidualM,revisedRequiredFlowM3S:next.conditions[0].requiredFlowM3S,revisedStatus:next.conditions[0].status,missingKnownFlowM3S:missing.conditions[0].requiredFlowM3S}}));
});

test('connector chilled water pump unlinked coil must not pass',async()=>{
 const {buildConnectorChilledWaterPump:build}=await import('../../dist/core/hvac/connector-chilled-water-pump.js');
 const {input,receipt,basis}=await chilledWaterFixture(2,false),result=await build(input,receipt,basis),row=result.conditions[0];
 assert.equal(row.status,'blocked-plant');assert.match(row.reason,/modeled coil water system/);assert.ok(row.requiredFlowM3S>0);assert.equal(row.pumpResult,null);
});

for(const floors of [2,4])test('connector chilled water pump electric '+floors+' floors',async()=>{
 const {buildConnectorChilledWaterPump:build,buildConnectorChilledWaterPumpElectric:run,verifyConnectorChilledWaterPumpElectric:verify}=await import('../../dist/core/hvac/connector-chilled-water-pump.js');
 const {input,receipt,basis}=await chilledWaterFixture(floors),pump=await build(input,receipt,basis);
 const make=async(p,b)=>({projectSHA256:p.association.projectSHA256,sourceRevision:p.association.sourceRevision,pumpReceiptSHA256:await hashJSON(p),conditions:p.conditions.filter(c=>c.pumpResult?.operatingPoint).map(c=>({conditionId:c.conditionId,durationS:7200,durationSource:S,pumps:c.pumpResult.operatingPoint.pumps.map((x,i)=>({pumpId:x.id,objectSHA256:b.conditions.find(v=>v.conditionId===c.conditionId).plant.pumps.find(v=>v.curve.id===x.id).objectSHA256,mode:x.enabled?'conducting':'disabled-standby',flowM3S:x.flowM3S,headM:x.pumpHeadM,wireToWaterEfficiency:x.enabled?(.6+i*.15):null,auxiliaryW:10+i*5,availableElectricW:2000,source:S}))}))});
 const e=await make(pump,basis),first=await run(input,receipt,basis,pump,e),c=first.conditions[0];
 const H0=16+2*floors,K=1e5*floors,q=Math.sqrt(H0/(1e6+1e5+4*K)),hyd=998*9.81*q*(H0-1e6*q*q),a=hyd/.6+10,b=hyd/.75+15;
 near(c.pumps[0].hydraulicW,hyd);near(c.pumps[1].hydraulicW,hyd);near(c.pumps[0].electricW,a);near(c.pumps[1].electricW,b);near(c.completeElectricW,a+b);near(c.completeElectricWh,2*(a+b));near(c.completeLossW,a+b-2*hyd);near(c.electricBalanceResidualW,0);assert.equal(c.status,'candidate-electric-duty');assert.equal(first.conditions[1].status,'blocked-hydraulic-duty');assert.equal(first.engineeringApproved,false);
 const table=parse({csv:first.summaryCSV});near(Number(table[0].completeElectricW),a+b);assert.equal(table[1].completeElectricW,'');const pr=parse({csv:first.pumpCSV});assert.equal(pr.length,4);near(Number(pr[0].electricW),a);
 const gap=structuredClone(e);gap.conditions[0].pumps.pop();const g=await run(input,receipt,basis,pump,gap);near(g.conditions[0].knownElectricW,a);assert.equal(g.conditions[0].completeElectricW,null);assert.equal(g.conditions[0].pumps[1].electricW,null);assert.deepEqual(g.conditions[2],first.conditions[2]);
 const duration=structuredClone(e);duration.conditions[0].durationS=null;duration.conditions[0].durationSource=null;const d=await run(input,receipt,basis,pump,duration);near(d.conditions[0].completeElectricW,a+b);assert.equal(d.conditions[0].completeElectricWh,null);assert.equal(d.conditions[0].status,'power-only');
 const low=structuredClone(e);low.conditions[0].pumps[0].availableElectricW=1;const l=await run(input,receipt,basis,pump,low);assert.equal(l.conditions[0].status,'requires-correction');near(l.conditions[0].completeElectricW,a+b);
 const wrong=structuredClone(e);wrong.conditions[0].pumps[0].flowM3S*=1.1;const w=await run(input,receipt,basis,pump,wrong);assert.equal(w.conditions[0].pumps[0].electricW,null);near(w.conditions[0].knownElectricW,b);
 const stale=structuredClone(e);stale.conditions[0].pumps[0].objectSHA256='0'.repeat(64);assert.equal((await run(input,receipt,basis,pump,stale)).conditions[0].completeElectricW,null);
 const dup=structuredClone(e);dup.conditions[0].pumps.push(dup.conditions[0].pumps[0]);await assert.rejects(run(input,receipt,basis,pump,dup),/duplicate or unknown electric pump/);
 await verify(input,receipt,basis,pump,e,first);await assert.rejects(verify(input,receipt,basis,pump,gap,first),/stale or altered/);const forged=structuredClone(first);forged.conditions[0].completeElectricW=0;await assert.rejects(verify(input,receipt,basis,pump,e,forged),/stale or altered/);
 const disabled=structuredClone(basis);disabled.conditions[0].plant.pumps[1].curve.enabled=false;const dp=await build(input,receipt,disabled),de=await make(dp,disabled);await assert.rejects(run(input,receipt,disabled,dp,e),/stale pump electric binding/);const ds=await run(input,receipt,disabled,dp,de);assert.equal(ds.conditions[0].pumps[1].hydraulicState,'disabled');near(ds.conditions[0].pumps[1].electricW,15);assert.deepEqual(ds.conditions[2],first.conditions[2]);de.conditions[0].pumps.pop();const dg=await run(input,receipt,disabled,dp,de);assert.equal(dg.conditions[0].completeElectricW,null);
 console.log(JSON.stringify({connectorPumpElectric:{floors,hydraulicW:2*hyd,pumpAW:a,pumpBW:b,electricW:c.completeElectricW,electricWh:c.completeElectricWh,lossW:c.completeLossW,residualW:c.electricBalanceResidualW,gapKnownW:g.conditions[0].knownElectricW,disabledStandbyW:ds.conditions[0].pumps[1].electricW}}));
});

for(const floors of [2,4])test('connector pump distribution '+floors+' floors',async()=>{
 const {buildConnectorChilledWaterPump:hyd,buildConnectorChilledWaterPumpElectric:elec,buildConnectorPumpDistribution:build,verifyConnectorPumpDistribution:verify}=await import('../../dist/core/hvac/connector-chilled-water-pump.js');
 const {listMepSystemDesignTools}=await import('../../dist/core/mep-system-design.js');
 const {input,receipt,basis}=await chilledWaterFixture(floors),pump=await hyd(input,receipt,basis);
 const eb={projectSHA256:pump.association.projectSHA256,sourceRevision:pump.association.sourceRevision,pumpReceiptSHA256:await hashJSON(pump),conditions:pump.conditions.filter(c=>c.pumpResult?.operatingPoint).map(c=>({conditionId:c.conditionId,durationS:7200,durationSource:S,pumps:c.pumpResult.operatingPoint.pumps.map((p,i)=>({pumpId:p.id,objectSHA256:basis.conditions.find(b=>b.conditionId===c.conditionId).plant.pumps.find(x=>x.curve.id===p.id).objectSHA256,mode:'conducting',flowM3S:p.flowM3S,headM:p.pumpHeadM,wireToWaterEfficiency:.6+i*.15,auxiliaryW:10+i*5,availableElectricW:2000,source:S}))}))};
 const er=await elec(input,receipt,basis,pump,eb),template=listMepSystemDesignTools().find(x=>x.id==='electrical.distribution-tree').inputExample;
 template.source.phase=floors===2?'single-phase':'three-phase-balanced';template.source.voltageV=floors===2?230:400;
 const pf=[.8,.9];for(let i=0;i<2;i++){const l=template.circuits[i+1].loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=pf[i];l.reactiveMode='lagging';l.source=S;}
 const db={projectSHA256:eb.projectSHA256,sourceRevision:eb.sourceRevision,electricReceiptSHA256:await hashJSON(er),conditions:er.conditions.filter(c=>c.completeElectricW!==null).map(c=>({conditionId:c.conditionId,source:S,electricalInput:structuredClone(template),slots:c.pumps.map((p,i)=>({pumpId:p.pumpId,objectSHA256:p.objectSHA256,circuitId:template.circuits[i+1].id,loadId:template.circuits[i+1].loads[0].id}))}))};
 const first=await build(input,receipt,basis,pump,eb,er,db),c=first.conditions[0],e=c.electrical.results,V=template.source.voltageV,factor=floors===2?1:Math.sqrt(3),P=er.conditions[0].pumps.map(p=>p.electricW),Q=P.map((p,i)=>p*Math.sqrt(1-pf[i]**2)/pf[i]),total=P[0]+P[1],reactive=Q[0]+Q[1];
 near(e.source.realPowerW,total);near(e.source.reactivePowerVar,reactive);near(e.source.currentA,Math.hypot(total,reactive)/(factor*V));
 const drop=(c,p,q)=>(floors===2?2:1)*(p*c.cable.resistanceOhmPerKm+q*c.cable.reactanceOhmPerKm)*c.cable.lengthM/(1000*V);
 for(let i=0;i<2;i++){const branch=e.circuits.find(c=>c.id===template.circuits[i+1].id);near(branch.currentA,P[i]/(factor*V*pf[i]));near(branch.cumulativeVoltageDropV,drop(template.circuits[0],total,reactive)+drop(template.circuits[i+1],P[i],Q[i]));}
 assert.equal(c.status,'candidate-running-distribution');assert.equal(first.conditions[1].electrical,null);assert.equal(first.readyForConstruction,false);
 const low=structuredClone(db);low.conditions[0].electricalInput.source.capacityVA=1;const changed=await build(input,receipt,basis,pump,eb,er,low);assert.equal(changed.conditions[0].status,'requires-correction');assert.deepEqual(changed.conditions[2],first.conditions[2]);
 const dup=structuredClone(db);dup.conditions[0].slots[1].loadId=dup.conditions[0].slots[0].loadId;assert.equal((await build(input,receipt,basis,pump,eb,er,dup)).conditions[0].electrical,null);
 const absent=structuredClone(db);absent.conditions[0].slots.pop();assert.equal((await build(input,receipt,basis,pump,eb,er,absent)).conditions[0].electrical,null);
 const occupied=structuredClone(db);occupied.conditions[0].electricalInput.circuits[1].loads[0].installedRealPowerW=1;assert.equal((await build(input,receipt,basis,pump,eb,er,occupied)).conditions[0].electrical,null);
 const gap=structuredClone(eb);gap.conditions[0].pumps.pop();const ge=await elec(input,receipt,basis,pump,gap);const g=await build(input,receipt,basis,pump,gap,ge,{...db,electricReceiptSHA256:await hashJSON(ge)});near(g.conditions[0].knownPumpW,P[0]);assert.equal(g.conditions[0].completePumpW,null);assert.equal(g.conditions[0].electrical,null);assert.deepEqual(g.conditions[2],first.conditions[2]);
 await verify(input,receipt,basis,pump,eb,er,db,first);await assert.rejects(verify(input,receipt,basis,pump,eb,er,low,first),/stale or altered/);await assert.rejects(build(input,receipt,basis,pump,gap,ge,db),/stale pump distribution binding/);
 const forged=structuredClone(first);forged.conditions[0].electrical.results.source.realPowerW=0;await assert.rejects(verify(input,receipt,basis,pump,eb,er,db,forged),/stale or altered/);
 console.log(JSON.stringify({pumpDistribution:{floors,realW:total,reactiveVar:reactive,sourceA:e.source.currentA,branchA:e.circuits.slice(1).map(x=>x.currentA),dropV:e.circuits.slice(1).map(x=>x.cumulativeVoltageDropV),knownPartialW:g.conditions[0].knownPumpW}}));
});

for(const floors of [2,4])test('connector pump hourly shared ledger '+floors+' floors',async()=>{
 const {buildConnectorChilledWaterPump:hyd,buildConnectorChilledWaterPumpElectric:elec,buildConnectorPumpHourlySharedDevices:build,verifyConnectorPumpHourlySharedDevices:verify}=await import('../../dist/core/hvac/connector-chilled-water-pump.js');
 const {buildFanConnectorPowerHandoff:fanPower,buildFanConnectorEnergyHandoff:fanEnergy,accountFanBoundDynamicPartitions:join}=await import('../../dist/core/electrical/fan-connector-power-handoff.js');
 const {listMepSystemDesignTools}=await import('../../dist/core/mep-system-design.js'),{fixture:partitionFixture}=await import('../energy/dynamic-partition-fixture.mjs');
 const {input,receipt,basis}=await chilledWaterFixture(floors,true,p=>{for(const [i,s] of p.spaces.entries())for(const k of ['h','c','l']){const e=p.bim.elements.find(v=>v.category==='equipment');p.bim.elements.push({...structuredClone(e),id:`partition-${k}-${i}`,name:`partition-${k}-${i}`,levelId:s.levelId});}}),pump=await hyd(input,receipt,basis);
 const eb={projectSHA256:pump.association.projectSHA256,sourceRevision:pump.association.sourceRevision,pumpReceiptSHA256:await hashJSON(pump),conditions:pump.conditions.filter(c=>c.pumpResult?.operatingPoint).map(c=>({conditionId:c.conditionId,durationS:null,durationSource:null,pumps:c.pumpResult.operatingPoint.pumps.map((p,i)=>({pumpId:p.id,objectSHA256:basis.conditions.find(b=>b.conditionId===c.conditionId).plant.pumps.find(x=>x.curve.id===p.id).objectSHA256,mode:'conducting',flowM3S:p.flowM3S,headM:p.pumpHeadM,wireToWaterEfficiency:.6+i*.15,auxiliaryW:10+i*5,availableElectricW:2000,source:S}))}))},er=await elec(input,receipt,basis,pump,eb);
 const H0=16+2*floors,K=1e5*floors,q=Math.sqrt(H0/(1e6+1e5+4*K)),power=998*9.81*q*(H0-1e6*q*q),A=(power/.6+10)/1000,B=(power/.75+15)/1000,total=A+B;
 const p=await partitionFixture(floors,input.batchInput.project);for(const s of p.accounting.steps){s.electricLoadsKW.fans=0;s.electricLoadsKW.lighting=0;s.electricLoadsKW.pumps=total;}
 const target=p.accounting,schedule={projectSHA256:eb.projectSHA256,sourceRevision:eb.sourceRevision,electricReceiptSHA256:await hashJSON(er),accountingSHA256:await hashJSON(target),steps:target.steps.map((s,i)=>({stepId:s.id,conditionId:i<2?'base':'independent',source:S}))};
 const first=await build(input,receipt,basis,pump,eb,er,target,schedule);assert.equal(first.completePeriod,true);assert.equal(first.engineeringApproved,false);near(first.completePumpKWh,4*total);near(first.sharedDevices[0].hourly[0].powerKW,A);near(first.sharedDevices[1].hourly[0].powerKW,B);
 const c=receipt.conditions[0],f=input.connectorConditions[0].request.interfaceInput.loopInput.fan,electricalInput=listMepSystemDesignTools().find(x=>x.id==='electrical.distribution-tree').inputExample,l=electricalInput.circuits[1].loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=.85;l.source=S;
 const evidence={projectSHA256:eb.projectSHA256,connectorReceiptSHA256:await hashJSON(receipt),conditions:[{conditionId:c.conditionId,requestSHA256:c.requestSHA256,objectId:f.objectId,objectSHA256:f.objectSHA256,motorEfficiency:.85,driveEfficiency:.95,source:S,circuitId:electricalInput.circuits[1].id,loadId:l.id,electricalInput}]},powerReport=await fanPower(input,receipt,evidence),fanSchedule={projectSHA256:eb.projectSHA256,powerReceiptSHA256:await hashJSON(powerReport),energyInputSHA256:await hashJSON(target),fanObjectId:f.objectId,fanObjectSHA256:f.objectSHA256,steps:target.steps.map(s=>({stepId:s.id,conditionId:'base',offPowerW:null,source:S}))},fanReport=await fanEnergy(input,receipt,evidence,powerReport,target,fanSchedule),fanSources=[{raw:input,receipt,evidence,powerReport,energyInput:target,schedule:fanSchedule,report:fanReport}];
 const joined=await join({partitionInput:p,fanSources,sharedDevices:first.sharedDevices});assert.equal(joined.completePeriod,true);near(joined.partition.partition.ledger.results.totals.pumpsElectricityKWh,4*total);near(joined.partition.partition.ledger.results.balances.electricityResidualKWh,0);
 const gap=structuredClone(eb);gap.conditions.find(c=>c.conditionId==='independent').pumps.pop();const ge=await elec(input,receipt,basis,pump,gap),gs={...schedule,electricReceiptSHA256:await hashJSON(ge)},g=await build(input,receipt,basis,pump,gap,ge,target,gs);assert.equal(g.completePumpKWh,null);near(g.knownPumpKWh,4*A+2*B);assert.deepEqual(g.hourly.slice(0,2),first.hourly.slice(0,2));assert.deepEqual(g.hourly[2].missingDeviceIds,['pump-b']);
 const gj=await join({partitionInput:p,fanSources,sharedDevices:g.sharedDevices});assert.equal(gj.completePeriod,false);assert.equal(gj.completeDirectKWh,null);assert.equal(gj.partition.partition.summary.accountedHours,2);near(gj.knownSharedKWh,4*powerReport.rows[0].inputPowerW/1000+g.knownPumpKWh);near(gj.knownDedicatedKWh,joined.knownDedicatedKWh);await assert.rejects(join({partitionInput:p,fanSources,sharedDevices:[...first.sharedDevices,first.sharedDevices[0]]}),/duplicate shared device/);
 const low=structuredClone(target);low.steps[2].electricLoadsKW.pumps=A/2;await assert.rejects(build(input,receipt,basis,pump,gap,ge,low,{...gs,accountingSHA256:await hashJSON(low)}),/does not reconcile/);
 const high=structuredClone(target);high.steps[0].electricLoadsKW.pumps=total+1;await assert.rejects(build(input,receipt,basis,pump,eb,er,high,{...schedule,accountingSHA256:await hashJSON(high)}),/does not reconcile/);
 const missing=structuredClone(target);missing.steps.pop();const ms={...schedule,accountingSHA256:await hashJSON(missing),steps:schedule.steps.slice(0,3)},m=await build(input,receipt,basis,pump,eb,er,missing,ms);assert.equal(m.completePeriod,false);assert.equal(m.missingBaseHours.length,1);near(m.knownPumpKWh,3*total);
 const omitted={...schedule,steps:schedule.steps.slice(0,3)},o=await build(input,receipt,basis,pump,eb,er,target,omitted);assert.equal(o.missingDutyHours.length,1);near(o.knownPumpKWh,3*total);assert.equal(o.completePumpKWh,null);
 await verify(input,receipt,basis,pump,eb,er,target,schedule,first);await assert.rejects(verify(input,receipt,basis,pump,gap,ge,target,gs,first),/stale or altered/);await assert.rejects(build(input,receipt,basis,pump,gap,ge,target,schedule),/stale pump hourly binding/);await assert.rejects(build(input,receipt,basis,pump,eb,er,target,{...schedule,steps:[...schedule.steps,schedule.steps[0]]}),/duplicate/);
 const forged=structuredClone(first);forged.sharedDevices[0].hourly[0].powerKW=0;await assert.rejects(verify(input,receipt,basis,pump,eb,er,target,schedule,forged),/stale or altered/);
 console.log(JSON.stringify({pumpHourly:{floors,rooms:floors*11,expectedPumpKWh:4*total,actualPumpKWh:joined.partition.partition.ledger.results.totals.pumpsElectricityKWh,knownGapPumpKWh:g.knownPumpKWh,gapAccountedHours:gj.partition.partition.summary.accountedHours,knownDedicatedKWh:gj.knownDedicatedKWh,balanceKWh:joined.partition.partition.ledger.results.balances.electricityResidualKWh,missingBaseKnownPumpKWh:m.knownPumpKWh}}));
});

for(const floors of [2,4])test('derived streamed fan pump ledger '+floors+' floors',async()=>{
 const {buildConnectorChilledWaterPump:hyd,buildConnectorChilledWaterPumpElectric:elec,buildConnectorPumpHourlySharedDevices:build,verifyConnectorPumpHourlySharedDevices:verify}=await import('../../dist/core/hvac/connector-chilled-water-pump.js');
 const {buildFanConnectorPowerHandoff:fanPower,buildFanConnectorEnergyHandoff:fanEnergy,accountFanBoundDynamicPartitions:join}=await import('../../dist/core/electrical/fan-connector-power-handoff.js');
 const {listMepSystemDesignTools}=await import('../../dist/core/mep-system-design.js'),{fixture:partitionFixture}=await import('../energy/dynamic-partition-fixture.mjs');
 const {input,receipt,basis}=await chilledWaterFixture(floors,true,p=>{for(const [i,s] of p.spaces.entries())for(const k of ['h','c','l']){const e=p.bim.elements.find(v=>v.category==='equipment');p.bim.elements.push({...structuredClone(e),id:`partition-${k}-${i}`,name:`partition-${k}-${i}`,levelId:s.levelId});}}),pump=await hyd(input,receipt,basis);
 const eb={projectSHA256:pump.association.projectSHA256,sourceRevision:pump.association.sourceRevision,pumpReceiptSHA256:await hashJSON(pump),conditions:pump.conditions.filter(c=>c.pumpResult?.operatingPoint).map(c=>({conditionId:c.conditionId,durationS:null,durationSource:null,pumps:c.pumpResult.operatingPoint.pumps.map((p,i)=>({pumpId:p.id,objectSHA256:basis.conditions.find(b=>b.conditionId===c.conditionId).plant.pumps.find(x=>x.curve.id===p.id).objectSHA256,mode:'conducting',flowM3S:p.flowM3S,headM:p.pumpHeadM,wireToWaterEfficiency:.6+i*.15,auxiliaryW:10+i*5,availableElectricW:2000,source:S}))}))},er=await elec(input,receipt,basis,pump,eb);
 const H0=16+2*floors,K=1e5*floors,q=Math.sqrt(H0/(1e6+1e5+4*K)),power=998*9.81*q*(H0-1e6*q*q),A=(power/.6+10)/1000,B=(power/.75+15)/1000,total=A+B;
 const p=await partitionFixture(floors,input.batchInput.project);for(const s of p.accounting.steps){s.electricLoadsKW.fans=0;s.electricLoadsKW.lighting=0;s.electricLoadsKW.pumps=0;}
 const target=p.accounting,schedule={projectSHA256:eb.projectSHA256,sourceRevision:eb.sourceRevision,electricReceiptSHA256:await hashJSON(er),accountingSHA256:await hashJSON(target),steps:target.steps.map((s,i)=>({stepId:s.id,conditionId:i<2?'base':'independent',source:S}))};
 const c=receipt.conditions[0],f=input.connectorConditions[0].request.interfaceInput.loopInput.fan,electricalInput=listMepSystemDesignTools().find(x=>x.id==='electrical.distribution-tree').inputExample,l=electricalInput.circuits[1].loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=.85;l.source=S;
 const evidence={projectSHA256:eb.projectSHA256,connectorReceiptSHA256:await hashJSON(receipt),conditions:[{conditionId:c.conditionId,requestSHA256:c.requestSHA256,objectId:f.objectId,objectSHA256:f.objectSHA256,motorEfficiency:.85,driveEfficiency:.95,source:S,circuitId:electricalInput.circuits[1].id,loadId:l.id,electricalInput}]},powerReport=await fanPower(input,receipt,evidence),fanSchedule={projectSHA256:eb.projectSHA256,powerReceiptSHA256:await hashJSON(powerReport),energyInputSHA256:await hashJSON(target),fanObjectId:f.objectId,fanObjectSHA256:f.objectSHA256,steps:target.steps.map(s=>({stepId:s.id,conditionId:'base',offPowerW:null,source:S}))},fanReport=await fanEnergy(input,receipt,evidence,powerReport,target,fanSchedule),fanSources=[{raw:input,receipt,evidence,powerReport,energyInput:target,schedule:fanSchedule,report:fanReport}];
 const {buildStreamedFanPumpPartitionProduction:produce,verifyStreamedFanPumpPartitionProduction:verifyProduction}=await import('../../dist/core/energy/fan-partition-production.js');
 const {partitions,...manifest}=p;manifest.partitionSHA256s=await Promise.all(partitions.map(hashJSON));
 const load=async(i,digest)=>{assert.equal(digest,manifest.partitionSHA256s[i]);return partitions[i];};
 const source={raw:input,receipt,basis,pumpReceipt:pump,electricBasis:eb,electricReceipt:er,schedule};
 const raw={partitionInput:manifest,otherSharedDevices:[],fan:fanSources[0],pump:source},original=await hashJSON(raw);
 const result=await produce(raw,load);assert.equal(result.engineeringApproved,false);assert.equal(result.summary.accountedHours,4);near(result.summary.knownPumpKWh,4*total);near(result.coupled.partition.ledger.results.totals.pumpsElectricityKWh,4*total);near(result.coupled.partition.ledger.results.balances.electricityResidualKWh,0);assert.equal(result.coupled.partition.summary.boundRooms,input.batchInput.project.spaces.length);
 const coverage=result.equipmentDutyCoverage,byId=(r,id)=>r.equipmentDutyCoverage.rows.find(v=>v.objectId===id);
 assert.equal(coverage.rows.length,coverage.activeEquipmentCount);assert.equal(coverage.activeEquipmentCount,result.coupled.equipmentCoverage.activeEquipmentCount);
 assert.equal(coverage.rows.filter(v=>v.status==='unbound-applicability-unknown').length,result.coupled.equipmentCoverage.unboundActiveEquipmentIds.length);
 assert.equal(coverage.rows.filter(v=>v.status==='bound-aggregate-only').length,floors*11*3);assert.ok(coverage.rows.filter(v=>v.status==='bound-aggregate-only').every(v=>v.knownHours===null&&v.missingHours===null));
 assert.equal(coverage.rows.filter(v=>v.status==='complete-hourly-power').length,3);assert.equal(coverage.projectSHA256,result.association.projectSHA256);assert.equal(coverage.inputSHA256,result.association.inputSHA256);
 const {sha256}=await import('../../dist/core/production-data.js');assert.equal(coverage.coverageFile.sha256,await sha256(coverage.coverageFile.content));assert.equal(coverage.coverageFile.bytes,Buffer.byteLength(coverage.coverageFile.content));assert.equal(coverage.coverageFile.content.trimEnd().split('\r\n').length,coverage.activeEquipmentCount+1);
 const noDuty={...raw,pump:{...source,schedule:{...schedule,steps:[]}}},none=await produce(noDuty,load);
 assert.equal(none.coupled,null);assert.equal(none.summary.accountedHours,0);assert.equal(none.summary.completeDirectKWh,null);assert.equal(none.equipmentDutyCoverage.activeEquipmentCount,coverage.activeEquipmentCount);assert.equal(byId(none,f.objectId).knownHours,4);assert.equal(byId(none,'pump-a').status,'no-known-hourly-power');assert.equal(byId(none,'pump-b').missingHours,4);near(none.summary.knownDedicatedKWh,result.summary.knownDedicatedKWh);assert.notEqual(none.equipmentDutyCoverage.coverageFile.sha256,coverage.coverageFile.sha256);
 const forged=structuredClone(none);forged.equipmentDutyCoverage.rows.find(v=>v.objectId==='pump-b').knownHours=4;await assert.rejects(()=>verifyProduction(noDuty,load,forged),/stale or altered/);
 const gap=structuredClone(eb);gap.conditions.find(c=>c.conditionId==='independent').pumps.pop();const ge=await elec(input,receipt,basis,pump,gap),gs={...schedule,electricReceiptSHA256:await hashJSON(ge)},missing={...raw,pump:{...source,electricBasis:gap,electricReceipt:ge,schedule:gs}},g=await produce(missing,load);assert.equal(g.summary.completeDirectKWh,null);near(g.summary.knownPumpKWh,4*A+2*B);near(g.summary.knownDedicatedKWh,result.summary.knownDedicatedKWh);near(g.summary.knownFanKWh,result.summary.knownFanKWh);assert.equal(g.summary.accountedHours,2);assert.deepEqual(g.hourly.slice(0,2),result.hourly.slice(0,2));assert.equal(g.hourly[2].gridImportKWh,null);assert.equal(g.hourly[2].operationalKgCO2e,null);assert.equal(g.hourly[2].reason,'missing-pump-duty');assert.equal(byId(g,'pump-b').knownHours,2);assert.equal(byId(g,'pump-b').status,'partial-hourly-power');assert.deepEqual(byId(g,f.objectId),byId(result,f.objectId));
 const changed=structuredClone(eb);changed.conditions.find(c=>c.conditionId==='independent').pumps[0].wireToWaterEfficiency=.5;const ce=await elec(input,receipt,basis,pump,changed),cs={...schedule,electricReceiptSHA256:await hashJSON(ce)},rev={...raw,pump:{...source,electricBasis:changed,electricReceipt:ce,schedule:cs}},r=await produce(rev,load);near(r.summary.knownPumpKWh-result.summary.knownPumpKWh,2*power*(1/.5-1/.6)/1000);near(r.summary.knownDedicatedKWh,result.summary.knownDedicatedKWh);assert.deepEqual(r.hourly.slice(0,2),result.hourly.slice(0,2));
 await assert.rejects(()=>verifyProduction(rev,load,result),/stale or altered/);await assert.rejects(()=>produce({...raw,pump:{...source,schedule:{...schedule,accountingSHA256:'0'.repeat(64)}}},load),/stale pump hourly/);assert.equal(await hashJSON(raw),original);
 console.log(JSON.stringify({derivedStreamedPump:{floors,rooms:input.batchInput.project.spaces.length,activeEquipment:result.coupled.equipmentCoverage.activeEquipmentCount,unbound:result.coupled.equipmentCoverage.unboundActiveEquipmentIds.length,hydraulicW:2*power,pumpKWh:result.summary.knownPumpKWh,fanKWh:result.summary.knownFanKWh,completeKWh:result.summary.completeDirectKWh,revisedKWh:r.summary.completeDirectKWh,gapPumpKWh:g.summary.knownPumpKWh,gapAccountedHours:g.summary.accountedHours,coverageRows:coverage.rows.length,aggregateOnly:coverage.rows.filter(v=>v.status==='bound-aggregate-only').length,completeDeviceHours:coverage.rows.filter(v=>v.status==='complete-hourly-power').length,noDutyAccountedHours:none.summary.accountedHours,noDutyCoverageRows:none.equipmentDutyCoverage.rows.length,gapPumpBKnownHours:byId(g,'pump-b').knownHours,balanceKWh:result.coupled.partition.ledger.results.balances.electricityResidualKWh}}));
});
