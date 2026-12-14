import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createBuildingProject,normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {emptyBimData} from '../../../dist/core/bim-schema.js';
import {hashJSON,csv} from '../../../dist/core/production-data.js';
import {buildRoomAirReturnRoute} from '../../../dist/core/hvac/room-air-return-route.js';
import {buildOutdoorExhaustRoute} from '../../../dist/core/hvac/outdoor-exhaust-route.js';
import {buildAirLoopConnectorThermal} from '../../../dist/core/hvac/air-loop-connector-pressure.js';
import {psychrometricState} from '../../../dist/core/hvac/psychrometrics.js';
import {createProductionSheets,productionSheetFiles} from '../../../dist/core/production-drawings.js';
const S='Public synthetic geometry and conditions; not manufacturer or statutory data';
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
const air=(temperatureC,relativeHumidity)=>psychrometricState({temperatureC,relativeHumidity,pressurePa:101325,sources:supply.sources});
const sa=air(14,.65),ra=air(26,.55),oa=air(32,.65),density=a=>(1+a.humidityRatio)/a.specificVolumeM3PerKgDryAir;
// Reproduce the public specialist fixture geometry, not a new system solver. Baseline input reproduced with coil-fan candidate reroute only.
async function fixture(name,pressure,width=.35,height=.35){
 const p=createBuildingProject({floorCount:2});p.schemaVersion=2;p.bim=emptyBimData();
 const l=p.levels[0],top=p.levels[1],b=p.buildings[0],spaces=p.spaces.filter(s=>s.levelId===l.id&&s.kind==='office').slice(0,2);assert.equal(spaces.length,2);
 const addSystem=id=>p.bim.systems.push({id,name:id,discipline:'mechanical',description:S});
 for(const id of ['SYS-AIR','SYS-RETURN','SYS-OA','SYS-EA','SYS-AHU'])addSystem(id);
 const add=(id,category,geometry,systemId='SYS-AIR',levelId=l.id)=>p.bim.elements.push({id,name:id,category,geometry,levelId,systemId,typeId:null,materialId:null,phase:'new',locked:false,description:S,classification:null,properties:[]});
 const box=(x,y,z=2,rotation=0)=>({kind:'box',x,y,z,width:.4,depth:.4,height:.4,rotation});
 const seg=(id,start,end,sys='SYS-AIR',width=.6,height=.4)=>add(id,'duct',{kind:'segment',start,end,section:'rectangle',width,height,wallThickness:.01},sys);
 const world=(a,level=l)=>[a[0]+b.x,a[1]+b.y,a[2]+level.elevation];
 const j=[1.5,.7,2.2],start=[.9,.7,2.2];add('fan','equipment',box(.5,.5));seg('trunk',start,j);
 const ducts=[{id:'trunk',parentId:'fan',direction:'start-to-end',lossK:5,minFlowM3S:0,maxFlowM3S:10,source:S}],terminals=[],rooms=[];
 const q=[.105,.11],common=5*(q[0]+q[1])**2;
 for(let i=0;i<2;i++){const s=spaces[i],x=s.x+s.width/2-.2,y=s.y+s.depth/2-.2,port=[x,y+.2,2.2],k=i?2.5:10;add('t'+i,'equipment',box(x,y));seg('d'+i,j,port);ducts.push({id:'d'+i,parentId:'trunk',direction:'start-to-end',lossK:k,minFlowM3S:0,maxFlowM3S:10,source:S});terminals.push({id:'t'+i,ductId:'d'+i,portM:world(port),portSource:S,lossK:(1-common)/q[i]**2-k,minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.01,source:S,limitSource:S});rooms.push({spaceId:s.id,terminalId:'t'+i,temperatureC:26,relativeHumidity:.55,sensibleW:name==='ROOM-OVERLOAD'&&i===1?1000:100,moistureKgS:.00001,minimumSupplyM3S:.01,stateSource:S,loadSource:S,minimumSupplySource:S,mappingSource:S});}
 add('return-box','equipment',box(.5,.5),'SYS-RETURN',top.id);seg('r-trunk',j,[.9,.7,top.elevation-l.elevation+2.2],'SYS-RETURN');
 const rd=[{id:'r-trunk',downstreamId:'return-box',direction:'start-to-end',maximumVelocityMS:10,source:S}],returns=[];
 for(let i=0;i<2;i++){const s=spaces[i],x=s.x+s.width/2-.2,y=s.y+s.depth/2-.2-.5,port=[x,y+.2,2.2];add('r-t'+i,'equipment',box(x,y),'SYS-RETURN');seg('r-d'+i,port,j,'SYS-RETURN');rd.push({id:'r-d'+i,downstreamId:'r-trunk',direction:'start-to-end',maximumVelocityMS:10,source:S});returns.push({spaceId:s.id,objectId:'r-t'+i,ductId:'r-d'+i,portM:world(port),portSource:S,mappingSource:S});}
 const route=(kind,y)=>{const sys='SYS-'+kind;add(kind+'-boundary','equipment',box(1,y),sys);add(kind+'-device','equipment',box(4,y),sys);const a=[1.4,y+.2,2.2],jj=[2,y+.2,2.2],z=[4,y+.2,2.2];seg(kind+'-1',a,jj,sys,.4,.3);add(kind+'-2','duct',{kind:'segment',start:jj,end:z,section:'circle',diameter:.3,wallThickness:.01},sys);const ds=[1,2].map(i=>({id:kind+'-'+i,direction:kind==='OA'?'start-to-end':'end-to-start',maximumVelocityMS:10,source:S}));return {systemId:sys,boundary:{objectId:kind+'-boundary',portM:world(a),source:S},device:{objectId:kind+'-device',portM:world(z),source:S},ducts:kind==='OA'?ds:ds.reverse(),collectorObjectId:'return-box',associationSource:S};};
 const outdoorRoute=route('OA',3),exhaustRoute=route('EA',4);add('coil','equipment',box(3,1),'SYS-AHU');add('recirc','equipment',box(2,2,2,90),'SYS-AHU');add('mixer','equipment',box(3,2),'SYS-AHU');
 const pt=(id,x,y,z)=>{const e=p.bim.elements.find(v=>v.id===id),g=e.geometry,ll=p.levels.find(v=>v.id===e.levelId),t=g.rotation*Math.PI/180;return world([g.x+Math.cos(t)*x-Math.sin(t)*y,g.y+Math.sin(t)*x+Math.cos(t)*y,g.z+z],ll);};
 const pairs=[['collector-exhaust',pt('return-box',.2,0,.2),pt('EA-device',.4,.2,.2)],['collector-recirc',pt('return-box',0,.2,.2),pt('recirc',0,.2,.2)],['recirc-mixer',pt('recirc',.4,.2,.2),pt('mixer',0,.2,.2)],['outdoor-mixer',pt('OA-device',.4,.2,.2),pt('mixer',.4,.2,.2)],['mixer-coil',pt('mixer',.2,0,.2),pt('coil',.2,.4,.2)],['coil-fan',pt('coil',0,.2,.2),pt('fan',0,.2,.2)]];
 // Candidate route uses new top-face ports and three explicit 90 degree turn allowances.
 // This is a synthetic changed input, not approved manufacturer port placement.
 pairs[5]=['coil-fan',pt('coil',.2,.2,.4),pt('fan',.2,.2,.4)];
 // Synthetic replacement port centers, with outward normals on unused faces.
 if(name!=='BASELINE') {
 pairs[2]=['recirc-mixer',pt('recirc',.2,0,.2),pt('mixer',0,.2,.2)];
 pairs[3]=['outdoor-mixer',pt('OA-device',.2,.2,.4),pt('mixer',.2,.2,.4)];
 }
 const connections=pairs.map(([id,from,to],i)=>{const objectId='interface-duct-'+i,origin=[b.x,b.y,l.elevation];
 const points=i===5?[from,[from[0],from[1],l.elevation+2.95],[to[0],from[1],l.elevation+2.95],[to[0],to[1],l.elevation+2.95],to]:i===3&&name!=='BASELINE'?(name==='BAD-ORDER'?[from,[from[0],from[1],2.95],[to[0],from[1],2.95],[to[0],to[1],2.95],to]:[from,[from[0],from[1],2.95],[from[0],to[1],2.95],[to[0],to[1],2.95],to]):[from,to];
 const ds=points.slice(1).map((end,k)=>{const oid=k?objectId+'-r'+k:objectId;seg(oid,points[k].map((v,j)=>v-origin[j]),end.map((v,j)=>v-origin[j]),'SYS-AHU',i===5?width:.3,i===5?height:.2);return {objectId:oid,objectContextSHA256:'pending',direction:'start-to-end',source:S};});
 return {id,from:{pointM:from,source:S},to:{pointM:to,source:S},ducts:ds};});
 const project=normalizeBuildingProject(p),expectedProjectSHA256=await hashJSON(project),by=new Map(project.bim.elements.map(e=>[e.id,e]));
 const fanInput={project,expectedProjectSHA256,systemId:'SYS-AIR',geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:density(sa),densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:pressure,totalEfficiency:.5},{flowM3S:1,totalPressurePa:pressure,totalEfficiency:.5}]},ducts,terminals};
 const roomServiceInput={conditionId:'summer-01',conditionSource:S,supply,rooms,fanInput};
 const ri={roomServiceInput,returnSystemId:'SYS-RETURN',collector:{objectId:'return-box',portM:world([.9,.7,2.2],top),portSource:S},ducts:rd,returns,outdoorFraction:.35,fractionSource:S,geometrySource:S};
 const coilInput={roomServiceInput,outdoor:{temperatureC:32,relativeHumidity:.65,source:S},outdoorFraction:.35,outdoorFractionSource:S,roomOutdoorLimits:rooms.map(r=>({spaceId:r.spaceId,minimumOutdoorDryAirKgS:.005,source:S})),minimumCoilTemperatureC:0,minimumCoilTemperatureSource:S,capacityCandidates:[{id:'ample',fanObjectId:'fan',maximumCoolingW:100000,maximumReheatW:100000,maximumCondensateKgS:1,source:S}]};
 const routeInput={returnInput:ri,coilInput,outdoorRoute,exhaustRoute};
 const r=(await buildOutdoorExhaustRoute(routeInput)).results,rr=(await buildRoomAirReturnRoute(ri)).results,h=new Map(r.association.routeObjectHashes.map(x=>[x.objectId,x.sha256])),rh=new Map(rr.association.returnObjectHashes.map(x=>[x.objectId,x.sha256]));
 const comp=async(objectId,lossK,v)=>({objectId,objectSHA256:await hashJSON(by.get(objectId)),lossK,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:2,source:S});
 const pathConditions=r.ports.map(port=>({kind:port.kind,routeInputSHA256:r.association.inputSHA256,deviceObjectId:port.device.objectId,deviceSHA256:h.get(port.device.objectId),boundaryOffsetPa:0,boundarySource:S,componentResistance:{lossK:100,minFlowM3S:0,maxFlowM3S:2,source:S},ductConditions:r.segments.filter(s=>s.kind===port.kind).map(s=>({id:s.id,objectSHA256:h.get(s.id),darcyFactor:.02,localK:.3,minFlowM3S:0,maxFlowM3S:2,source:S})),fan:{densityKgM3:port.kind==='outdoor'?density(oa):density(ra),densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:15,totalEfficiency:.6},{flowM3S:2,totalPressurePa:0,totalEfficiency:.6}]}}));
 const ductConditions=rr.segments.map((s,j)=>({id:s.id,objectSHA256:rh.get(s.id),minFlowM3S:0,maxFlowM3S:2,darcyFactor:.02,localK:.5+j*.1,source:S})),terminalConditions=rr.roomRows.map((s,j)=>({id:s.objectId,objectSHA256:rh.get(s.objectId),minFlowM3S:0,maxFlowM3S:2,resistancePaPerM6S2:100+j*50,source:S}));
 const loopInput={expectedProjectSHA256,topologySource:S,internal:[await comp('coil',4,.85)],recirculation:[await comp('recirc',1000,ra.specificVolumeM3PerKgDryAir)],rooms:returns.map(t=>({spaceId:t.spaceId,minimumSupplyM3S:0,maximumSupplyM3S:2,minimumOutdoorDryAirKgS:0,source:S}))};
 const combinedInput={returnPressureInput:{returnInput:ri,returnInputSHA256:rr.association.inputSHA256,ductConditions,terminalConditions,availablePressurePa:20,pressureSource:S},externalPressureInput:{routeInput,pathConditions},loopInput,passivePathSource:S};
 for(const conn of connections)for(const d of conn.ducts){const object=by.get(d.objectId),level=project.levels.find(e=>e.id===object.levelId),building=project.buildings.find(e=>e.id===level.buildingId),system=project.bim.systems.find(e=>e.id===object.systemId);d.objectContextSHA256=await hashJSON({object,level,building,system});}
 const interfaceInput={combinedInput,mixerObjectId:'mixer',connections},connectorPressureInput={interfaceInput,interfaceInputSHA256:await hashJSON(interfaceInput),ductConditions:connections.flatMap((x,i)=>x.ducts.map((d,k)=>({objectId:d.objectId,objectContextSHA256:d.objectContextSHA256,darcyFactor:.02,localK:k===0?.15+.1*i:.6,minimumFlowM3S:0,maximumFlowM3S:2,maximumVelocityMS:10,source:S})))};
 return {connectorPressureInput,coil:{objectId:'coil',minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S}};
}
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
// Receipt adapter: calculate service from the exact same final coupled flow, not the earlier independent supply trial.
export async function receive(raw){
 const x=raw.thermalInput,service=x.connectorPressureInput.interfaceInput.combinedInput.returnPressureInput.returnInput.roomServiceInput;
 if(raw.thermalInputSHA256!==await hashJSON(x))throw new RangeError('stale thermal input');
 if(Object.keys(raw).sort().join(',')!=='thermalInput,thermalInputSHA256')throw new RangeError('unexpected receipt fields');
 const limits=x.connectorPressureInput.interfaceInput.combinedInput.externalPressureInput.routeInput.coilInput.roomOutdoorLimits;
 if(new Set(service.rooms.map(d=>d.spaceId)).size!==service.rooms.length||limits.length!==service.rooms.length||new Set(limits.map(d=>d.spaceId)).size!==limits.length)throw new RangeError('missing or duplicate demand');
 const y=await buildAirLoopConnectorThermal(x),r=y.results;
 if(r.association.inputSHA256!==raw.thermalInputSHA256||!r.conserved||!r.thermalDuty||r.connectorPressure.rows.length!==x.connectorPressureInput.ductConditions.length)throw new RangeError('unresolved same-point calculation');
 const s=psychrometricState(service.supply),rows=service.rooms.map(d=>{const room=service.rooms.find(v=>v.spaceId===d.spaceId),q=r.roomRows.find(v=>v.spaceId===d.spaceId);const limit=limits.find(l=>l.spaceId===d.spaceId);if(!q||!limit)throw new RangeError('unserved demand');const a=air(room.temperatureC,room.relativeHumidity),sensibleW=q.dryAirKgS*(1006+1860*s.humidityRatio)*(a.temperatureC-s.temperatureC),moistureKgS=q.dryAirKgS*(a.humidityRatio-s.humidityRatio);return {spaceId:d.spaceId,terminalId:room.terminalId,dryAirKgS:q.dryAirKgS,supplyM3S:q.supplyFlowM3S,requiredSensibleW:d.sensibleW,potentialSensibleW:sensibleW,requiredMoistureKgS:d.moistureKgS,potentialMoistureKgS:moistureKgS,localServicePassed:q.servicePassed&&q.supplyFlowM3S>=room.minimumSupplyM3S&&q.outdoorDryAirKgS>=limit.minimumOutdoorDryAirKgS&&sensibleW>=d.sensibleW&&moistureKgS>=d.moistureKgS,coilCapacityPassed:r.thermalDuty.capacityPassed,source:d.loadSource};});
 for(const row of rows){row.receiptStatus=!row.coilCapacityPassed?'blocked-coil':!r.connectorPressure.allRangesCovered?'blocked-connector':r.components.some(c=>!c.withinRange)?'blocked-pressure-range':row.localServicePassed?'candidate':'failed-room';row.screenedSensibleW=row.receiptStatus.startsWith('blocked')?null:row.potentialSensibleW;row.screenedMoistureKgS=row.receiptStatus.startsWith('blocked')?null:row.potentialMoistureKgS;}
 const receiptStatus=rows.every(q=>q.receiptStatus==='candidate')?'CANDIDATE':'FAILED'; for(const row of rows){row.installationServiceW=null;row.installationStatus='blocked-other-ports-and-unverified-fitting-and-clearance';}
 const columns=[col('spaceId','Room'),col('terminalId','Terminal'),col('dryAirKgS','Dry air','kg/s'),col('supplyM3S','Supply','m3/s'),col('requiredSensibleW','Required sensible','W'),col('potentialSensibleW','Potential sensible','W'),col('requiredMoistureKgS','Required moisture','kg/s'),col('potentialMoistureKgS','Potential moisture','kg/s'),col('screenedSensibleW','Screened sensible','W'),col('screenedMoistureKgS','Screened moisture','kg/s'),col('localServicePassed','Local capacity'),col('coilCapacityPassed','Coil capacity'),col('receiptStatus','Status'),col('source','Source'),col('installationServiceW','Installed service','W'),col('installationStatus','Install gate')];
 const inputSHA256=await hashJSON(raw),table={id:'same-point-room-duty',title:'Room service at connector-inclusive operating point',columns,rows};
 const model=service.fanInput.project,by=new Map(model.bim.elements.map(e=>[e.id,e])),routes=[];
 for(const c of r.components){const e=by.get(c.objectId);if(e.category!=='duct')continue;const g=e.geometry,l=model.levels.find(v=>v.id===e.levelId),b=model.buildings.find(v=>v.id===l.buildingId),origin=[b.x,b.y,l.elevation],a=g.start.map((v,i)=>v+origin[i]),z=g.end.map((v,i)=>v+origin[i]);routes.push({objectId:e.id,path:c.path,levelId:l.id,section:g.section,widthM:g.width??null,heightM:g.height??null,diameterM:g.diameter??null,lengthM:Math.hypot(...z.map((v,i)=>v-a[i])),flowM3S:c.flowM3S,fromM:a,toM:z});}
 const routeTable={id:'whole-loop-duct-quantity',title:'All solved duct centerlines - not installed quantities',columns:[col('objectId','Duct'),col('path','Path'),col('levelId','Level'),col('section','Section'),col('widthM','Width','m'),col('heightM','Height','m'),col('diameterM','Diameter','m'),col('lengthM','Centerline','m'),col('flowM3S','Flow','m3/s')],rows:routes};
 const diagrams=[[0,1,'xy'],[0,2,'xz'],[1,2,'yz']].map(([i,j,k])=>({id:'whole-loop-'+k,title:'Complete solved duct routes '+k.toUpperCase(),kind:'geometry',units:'m',lines:routes.filter(q=>q.fromM[i]!==q.toM[i]||q.fromM[j]!==q.toM[j]).map(q=>({a:[q.fromM[i],q.fromM[j]],b:[q.toM[i],q.toM[j]]})),notes:['All solved synthetic duct axes; projected overlaps possible.','Not physical fittings, floor opening or approved construction.']}));
 return {...y,results:{...r,receipt:{inputSHA256,thermalInputSHA256:raw.thermalInputSHA256,status:receiptStatus,rows,routes}},tables:[...y.tables,table,routeTable],diagrams:[...y.diagrams,...diagrams],readyForConstruction:false};
}


const root=process.argv[2]??'run';
const target=.037986768;
for(const name of ['BASELINE','CANDIDATE','BAD-ORDER','ROOM-OVERLOAD','COIL-FAIL']){
 const make=async pressure=>{const thermalInput=await fixture(name,pressure);if(name==='COIL-FAIL')thermalInput.coil.maximumCoolingW=0;const raw={thermalInput,thermalInputSHA256:await hashJSON(thermalInput)};return {raw,result:await receive(raw)}};
 // Pressure setpoints obtained by completed bisection of BASELINE and CANDIDATE, then replayed for each geometry/load variant.
 const pressure=name==='BASELINE'?0.8940257411450148:1.0098560098558664,{raw,result}=await make(pressure),r=result.results,dir=root+'/'+name;
 assert.ok(Math.abs(r.fan.operatingPoint.flowM3S-target)<1e-8);assert.equal(result.readyForConstruction,false);
 const model=raw.thermalInput.connectorPressureInput.interfaceInput.combinedInput.returnPressureInput.returnInput.roomServiceInput.fanInput.project;
 mkdirSync(dir,{recursive:true});const wr=(f,v)=>writeFileSync(dir+'/'+f,v);const json=(f,v)=>wr(f,JSON.stringify(v,null,2)+'\n');
 json('input.json',raw);json('model.json',model);json('calculation.json',result);
 const rec={name,pressurePa:pressure,flowM3S:r.fan.operatingPoint.flowM3S,shaftPowerW:r.fan.operatingPoint.shaftPowerW,outdoorFraction:r.outdoorFraction,coolingW:r.thermalDuty.thermal.coolingW,lossByConnector:Object.fromEntries(r.equipmentInterfaces.interfaces.map(x=>[x.id,r.connectorPressure.rows.filter(q=>q.interfaceId===x.id).reduce((a,q)=>a+q.lossPa,0)])),status:name==='BAD-ORDER'?'FAILED-ROUTE':r.receipt.status,installationApproved:false,installationServiceW:null,inputSHA256:r.receipt.inputSHA256};
 json('route-receipt.json',rec);wr('calculation-book.md',`# Synthetic ${name} — ${rec.status}\n\n${JSON.stringify(rec,null,2)}\n\nFixed target flow, synthetic K; no installed service, actual equipment or full building approval. Geometry screen separately audited.\n`);
 for(const t of result.tables)wr(t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));
 const sheets=createProductionSheets(result,{projectName:rec.status+' '+name+' - synthetic',discipline:'hvac',taskId:'mixer-port-route',revision:1,inputSHA256:r.receipt.inputSHA256});json('sheet-index.json',sheets.map(({primitives,...s})=>s));for(const f of productionSheetFiles(sheets))wr(f.name.split('/').at(-1),f.content);
 console.log(JSON.stringify(rec));const stale=structuredClone(raw);stale.thermalInputSHA256='stale';await assert.rejects(()=>receive(stale));
}
