import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {psychrometricState} from '../../dist/core/hvac/psychrometrics.js';
import {buildRoomConditionBatch} from '../../dist/core/hvac/room-condition-batch.js';
import {buildRoomConditionConnectorHandoff} from '../../dist/core/hvac/room-condition-connector-handoff.js';
import {buildFanConnectorPowerHandoff as build,verifyFanConnectorPowerHandoff as verify} from '../../dist/core/electrical/fan-connector-power-handoff.js';
import {listMepSystemDesignTools} from '../../dist/core/mep-system-design.js';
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
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),a+' != '+b);
for(const floors of [2,4])test('verified connector fan to declared circuit '+floors+' floors',async()=>{
 const raw=await fixture(floors),receipt=await buildRoomConditionConnectorHandoff(raw),c=receipt.conditions[0],op=c.delivery.results.fan.operatingPoint,f=raw.connectorConditions[0].request.interfaceInput.loopInput.fan;
 const electricalInput=listMepSystemDesignTools().find(x=>x.id==='electrical.distribution-tree').inputExample;
 const single=floors===2;electricalInput.source.phase=single?'single-phase':'three-phase-balanced';electricalInput.source.voltageV=single?230:400;
 const l=electricalInput.circuits[1].loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=single?.82:.88;l.source=S;electricalInput.circuits[2].loads[0].installedRealPowerW=100;
 const motorEfficiency=single?.85:.9,driveEfficiency=single?.95:.97;
 const v={conditionId:c.conditionId,requestSHA256:c.requestSHA256,objectId:f.objectId,objectSHA256:f.objectSHA256,motorEfficiency,driveEfficiency,source:S,circuitId:electricalInput.circuits[1].id,loadId:l.id,electricalInput};
 const evidence={projectSHA256:receipt.association.projectSHA256,connectorReceiptSHA256:await hashJSON(receipt),conditions:[v]};
 const before=await hashJSON(evidence),a=await build(raw,receipt,evidence),row=a.rows[0],W=op.flowM3S*op.fanTotalPressurePa/op.totalEfficiency,Pin=W/motorEfficiency/driveEfficiency,I=Pin/(electricalInput.source.voltageV*l.powerFactor*(single?1:Math.sqrt(3)));
 near(row.shaftPowerW,W);near(row.inputPowerW,Pin);near(row.fanCurrentAtNominalVoltageA,I);near(row.motorLossW+row.driveLossW+W,Pin);near(row.electrical.results.circuits.find(x=>x.id===v.circuitId).currentA,I);near(row.electrical.results.source.realPowerW,Pin+100);
 assert.equal(a.coverage.calculatedConditions,1);assert.equal(a.rows[1].inputPowerW,null);assert.equal(a.rows[1].electrical,null);assert.equal(a.readyForConstruction,false);assert.equal(await hashJSON(evidence),before);
 const change=structuredClone(evidence);change.conditions[0].motorEfficiency*=.8;const b=await build(raw,receipt,change);assert.ok(b.rows[0].inputPowerW>Pin);assert.deepEqual(b.rows[1],a.rows[1]);await assert.rejects(()=>verify(raw,receipt,change,a),/stale or altered/);
 const altered=structuredClone(a);altered.rows[0].inputPowerW=0;await assert.rejects(()=>verify(raw,receipt,evidence,altered),/stale or altered/);
 const stale=structuredClone(evidence);stale.conditions[0].objectSHA256='0'.repeat(64);assert.equal((await build(raw,receipt,stale)).rows[0].electrical,null);
 const double=structuredClone(evidence);double.conditions[0].electricalInput.circuits[1].loads[0].installedRealPowerW=1;assert.equal((await build(raw,receipt,double)).rows[0].electrical,null);
 const low=structuredClone(evidence);low.conditions[0].electricalInput.source.capacityVA=1;assert.equal((await build(raw,receipt,low)).rows[0].status,'requires-electrical-correction');
 assert.equal(row.expectedRooms,c.roomRows.length);assert.equal(row.servicePassedRooms,c.servicePassedRooms);assert.equal(row.unservedRooms,c.roomRows.length-c.servicePassedRooms);near(row.actualSupplyM3S,c.actualFlowM3S);assert.equal(a.rows[1].roomServiceStatus,'not-calculated');assert.equal(a.rows[1].unservedRooms,null);assert.equal(a.rows[1].loadCalculatedRooms,c.roomRows.length-1);
 const Q=Pin*Math.sqrt(1-l.powerFactor*l.powerFactor)/l.powerFactor,volts=electricalInput.source.voltageV,mult=single?2:1,main=electricalInput.circuits[0],branch=electricalInput.circuits[1];
 near(row.electrical.results.source.reactivePowerVar,Q);near(row.electrical.results.source.apparentPowerVA,Math.hypot(Pin+100,Q));
 const voltageDrop=(main.cable.lengthM*main.cable.resistanceOhmPerKm*(Pin+100)+branch.cable.lengthM*branch.cable.resistanceOhmPerKm*Pin)*mult/(1000*volts);
 near(row.electrical.results.circuits.find(x=>x.id===v.circuitId).cumulativeVoltageDropV,voltageDrop);
 // One room changes demand; keep geometry and fan curve fixed, re-run rather than patch receipt.
 const revised=structuredClone(raw);revised.batchInput.conditions[0].rooms[0].internalSensibleW+=10000;revised.batchReceipt=await buildRoomConditionBatch(revised.batchInput);
 const revisedReceipt=await buildRoomConditionConnectorHandoff(revised),newEvidence=structuredClone(evidence);newEvidence.connectorReceiptSHA256=await hashJSON(revisedReceipt);
 const newReport=await build(revised,revisedReceipt,newEvidence),newRow=newReport.rows[0];
 near(newRow.inputPowerW,Pin);assert.equal(newRow.servicePassedRooms,c.servicePassedRooms-1);assert.equal(newRow.roomServiceStatus,'requires-room-service-correction');assert.equal(newRow.status,row.status);assert.deepEqual(newReport.rows[1],a.rows[1]);await assert.rejects(()=>verify(revised,revisedReceipt,newEvidence,a),/stale or altered/);
 const forged=structuredClone(newReport);forged.rows[0].servicePassedRooms=forged.rows[0].expectedRooms;await assert.rejects(()=>verify(revised,revisedReceipt,newEvidence,forged),/stale or altered/);
 console.log(JSON.stringify({roomCoverage:{floors,expected:row.expectedRooms,passedBefore:row.servicePassedRooms,passedAfter:newRow.servicePassedRooms,loadCalculatedMissing:a.rows[1].loadCalculatedRooms},reactiveVar:Q,voltageDropV:voltageDrop,inputPowerUnchangedW:Pin}));
 const pending=build(raw,receipt,evidence);v.motorEfficiency=.5;assert.deepEqual(await pending,a);
 console.log(JSON.stringify({floors,rooms:c.roomRows.length,shaftW:W,inputW:Pin,currentA:I,motorLossW:row.motorLossW,driveLossW:row.driveLossW,residualW:Pin-W-row.motorLossW-row.driveLossW,revisedInputW:b.rows[0].inputPowerW,missing:a.rows[1].status}));
});

import {buildFanConnectorEnergyHandoff as energy,verifyFanConnectorEnergyHandoff as verifyEnergy} from '../../dist/core/electrical/fan-connector-power-handoff.js';
for(const floors of [2,4])test('fan duty to explicit interval energy '+floors+' floors',async()=>{
 const raw=await fixture(floors),receipt=await buildRoomConditionConnectorHandoff(raw),c=receipt.conditions[0],f=raw.connectorConditions[0].request.interfaceInput.loopInput.fan;
 const electricalInput=listMepSystemDesignTools().find(x=>x.id==='electrical.distribution-tree').inputExample,l=electricalInput.circuits[1].loads[0];l.installedRealPowerW=0;l.coincidentFactor=1;l.powerFactor=.85;l.source=S;
 const v={conditionId:c.conditionId,requestSHA256:c.requestSHA256,objectId:f.objectId,objectSHA256:f.objectSHA256,motorEfficiency:.85,driveEfficiency:.95,source:S,circuitId:electricalInput.circuits[1].id,loadId:l.id,electricalInput};
 const evidence={projectSHA256:receipt.association.projectSHA256,connectorReceiptSHA256:await hashJSON(receipt),conditions:[v]},power=await build(raw,receipt,evidence),Pin=power.rows[0].inputPowerW;
 const instant=h=>`2026-01-01T${String(h).padStart(2,'0')}:00:00Z`;
 const input={format:'tensorarchitect-operational-energy',schemaVersion:1,id:'synthetic-interval',name:'Synthetic interval',basis:{source:S},boundary:{floorAreaM2:100*floors,areaSource:S,weatherKey:'synthetic',weatherSource:S,useProfileKey:'explicit',useProfileSource:S,thermalServiceKey:'fan-duty',thermalServiceSource:S},period:{start:instant(0),end:instant(5)},systems:{heating:{carrier:'none',source:S},cooling:{carrier:'none',source:S},photovoltaic:{maximumExportKW:0,source:S}},steps:[[0,2],[2,3],[3,4],[4,5]].map(([a,b],i)=>({id:'s'+i,start:instant(a),end:instant(b),source:S,heatingDemandKW:0,coolingDemandKW:0,heatingPerformanceRatio:null,coolingPerformanceRatio:null,performanceSource:S,electricLoadsKW:{fans:0,pumps:0,lighting:.1,equipment:0,other:0},pvGenerationKW:0,gridCarbonKgCO2ePerKWh:.4,districtHeatCarbonKgCO2ePerKWh:0,carbonFactorSource:S}))};
 const schedule={projectSHA256:evidence.projectSHA256,powerReceiptSHA256:await hashJSON(power),energyInputSHA256:await hashJSON(input),fanObjectId:f.objectId,fanObjectSHA256:f.objectSHA256,steps:[{stepId:'s0',conditionId:'base',offPowerW:null,source:S},{stepId:'s1',conditionId:null,offPowerW:5,source:S},{stepId:'s2',conditionId:'missing',offPowerW:null,source:S}]};
 const a=await energy(raw,receipt,evidence,power,input,schedule),expected=2*Pin/1000+.005,t=a.accounting.results.totals;
 near(t.fansElectricityKWh,expected);near(t.gridImportKWh,expected+.3);near(t.operationalKgCO2e,.4*(expected+.3));near(a.accounting.results.balances.electricityResidualKWh,0);
 assert.equal(a.coverage.accountedHours,3);assert.equal(a.coverage.blockedSteps,2);assert.equal(a.accounting.coverage.missingHours,2);assert.equal(a.accounting.coverage.periodStatus,'partial-period');assert.equal(a.rows[1].roomServiceStatus,'not-calculated');assert.equal(a.rows[2].fanEnergyKWh,null);assert.equal(a.rows[3].fanEnergyKWh,null);assert.equal(a.wholeBuildingVerified,false);
 assert.deepEqual(await verifyEnergy(raw,receipt,evidence,power,input,schedule,a),a);
 assert.equal(a.schema,'tensorarchitect.fan-connector-energy-handoff/2');
 near(a.directElectricity.declaredNonFanKWh.lighting,.5);near(a.directElectricity.knownFanKWh,expected);near(a.directElectricity.knownDirectKWh,expected+.5);assert.equal(a.directElectricity.completeDirectKWh,null);
 assert.equal(a.directElectricity.missingFanHoursWithinTemplate,2);assert.equal(a.directElectricity.missingTemplateHours,0);near(a.rows[2].lightingElectricityKWh,.1);near(a.rows[3].lightingElectricityKWh,.1);assert.ok(a.table.csv.includes('lightingElectricityKWh'));
 const none=await energy(raw,receipt,evidence,power,input,{...schedule,steps:[]});assert.equal(none.accounting,null);near(none.directElectricity.knownDirectKWh,.5);assert.equal(none.directElectricity.completeDirectKWh,null);assert.equal(none.directElectricity.missingFanHoursWithinTemplate,5);
 const gapped=structuredClone(input);gapped.steps.pop();gapped.steps[2].electricLoadsKW.pumps=.2;gapped.steps[2].electricLoadsKW.equipment=.3;gapped.steps[2].electricLoadsKW.other=.4;
 const gapSchedule={...schedule,energyInputSHA256:await hashJSON(gapped)},g=await energy(raw,receipt,evidence,power,gapped,gapSchedule);near(g.directElectricity.declaredNonFanKWh.lighting,.4);near(g.directElectricity.declaredNonFanKWh.pumps,.2);near(g.directElectricity.knownDirectKWh,expected+1.3);assert.equal(g.directElectricity.missingTemplateHours,1);assert.equal(g.directElectricity.missingFanHoursWithinTemplate,1);assert.equal(g.directElectricity.completeDirectKWh,null);
 const complete=await energy(raw,receipt,evidence,power,input,{...schedule,steps:[...schedule.steps.slice(0,2),{stepId:'s2',conditionId:null,offPowerW:0,source:S},{stepId:'s3',conditionId:null,offPowerW:0,source:S}]});near(complete.directElectricity.completeDirectKWh,expected+.5);near(complete.accounting.results.totals.gridImportKWh,expected+.5);
 const old=structuredClone(a);old.schema='tensorarchitect.fan-connector-energy-handoff/1';delete old.directElectricity;await assert.rejects(()=>verifyEnergy(raw,receipt,evidence,power,input,schedule,old),/stale or altered/);
 const changedLighting=structuredClone(input);changedLighting.steps[2].electricLoadsKW.lighting=.25;await assert.rejects(()=>energy(raw,receipt,evidence,power,changedLighting,schedule),/stale fan interval binding/);const updated=await energy(raw,receipt,evidence,power,changedLighting,{...schedule,energyInputSHA256:await hashJSON(changedLighting)});near(updated.directElectricity.knownDirectKWh,a.directElectricity.knownDirectKWh+.15);assert.deepEqual(updated.accounting,a.accounting);assert.deepEqual(updated.rows.filter(v=>v.stepId!=='s2'),a.rows.filter(v=>v.stepId!=='s2'));
 console.log(JSON.stringify({partialDirect:{floors,knownFanKWh:expected,knownLightingKWh:a.directElectricity.declaredNonFanKWh.lighting,knownDirectKWh:a.directElectricity.knownDirectKWh,gridAccountedKWh:t.gridImportKWh,missingFanHours:a.directElectricity.missingFanHoursWithinTemplate,allFanMissingKnownKWh:none.directElectricity.knownDirectKWh,gappedKnownKWh:g.directElectricity.knownDirectKWh,missingTemplateHours:g.directElectricity.missingTemplateHours,changedKnownKWh:updated.directElectricity.knownDirectKWh}}));
 const forged=structuredClone(a);forged.rows[2].fanEnergyKWh=0;await assert.rejects(()=>verifyEnergy(raw,receipt,evidence,power,input,schedule,forged),/stale or altered/);
 const dup=structuredClone(schedule);dup.steps.push(dup.steps[0]);await assert.rejects(()=>energy(raw,receipt,evidence,power,input,dup),/duplicate/);
 const double=structuredClone(input);double.steps[0].electricLoadsKW.fans=1;const doubleSchedule={...schedule,energyInputSHA256:await hashJSON(double)};await assert.rejects(()=>energy(raw,receipt,evidence,power,double,doubleSchedule),/zero placeholder/);
 const changed=structuredClone(evidence);changed.conditions[0].motorEfficiency*=.8;const p2=await build(raw,receipt,changed);await assert.rejects(()=>energy(raw,receipt,changed,p2,input,schedule),/stale fan interval binding/);
 const s2={...schedule,powerReceiptSHA256:await hashJSON(p2)},b=await energy(raw,receipt,changed,p2,input,s2);near(b.accounting.results.totals.fansElectricityKWh,2*Pin/.8/1000+.005);assert.deepEqual(a.rows.slice(1),b.rows.slice(1));
 const pending=energy(raw,receipt,evidence,power,input,schedule);schedule.steps[1].offPowerW=20;assert.deepEqual(await pending,a);
 console.log(JSON.stringify({fanInterval:{floors,Pin,fanKWh:expected,gridKWh:t.gridImportKWh,carbonKg:t.operationalKgCO2e,accountedHours:3,missingHours:2,revisedFanKWh:b.accounting.results.totals.fansElectricityKWh}}));
});
