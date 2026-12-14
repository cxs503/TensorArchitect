import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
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

const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const dir=process.argv[2]??'.',out=dir+'/'+(process.argv[3]??'supply-input');const read=n=>JSON.parse(readFileSync(dir+'/'+n));
const raw=read('vertical-input/input.json'),original=read('vertical-input/model.json'),candidate=read('supply-candidate.json');
const cp=raw.thermalInput.connectorPressureInput,ci=cp.interfaceInput.combinedInput,ri=ci.returnPressureInput.returnInput,fi=ri.roomServiceInput.fanInput;
const p=structuredClone(original);for(const [id,obj] of Object.entries(candidate)){const ix=p.bim.elements.findIndex(e=>e.id===id);if(ix<0)p.bim.elements.push(obj);else p.bim.elements[ix]=obj;}
fi.project=normalizeBuildingProject(p);fi.expectedProjectSHA256=await hashJSON(fi.project);ci.loopInput.expectedProjectSHA256=fi.expectedProjectSHA256;
const trunk=fi.ducts.find(d=>d.id==='trunk');fi.ducts.push({...trunk,id:'trunk-tee-feed',parentId:'trunk'});for(const d of fi.ducts){if(['d0','d1'].includes(d.id))d.parentId='trunk-tee-feed';}
for(const t of fi.terminals){const g=candidate[t.id].geometry;t.portM=[12+g.x+(t.id==='t0'?g.width:0),12+g.y+g.depth/2,g.z+g.height/2];}
const factors={trunk:0,'trunk-tee-feed':.6,d0:.3,d1:.3};const darcy=.02,rho=fi.fan.densityKgM3,coefs=[];
for(const d of fi.ducts){const g=candidate[d.id].geometry,L=Math.hypot(...g.end.map((x,i)=>x-g.start[i])),w=g.width-2*g.wallThickness,h=g.height-2*g.wallThickness,A=w*h,D=2*A/(w+h),localK=factors[d.id];d.lossK=(darcy*L/D+localK)*rho/(2*A*A);d.source='Public synthetic Darcy f=0.02; declared elbow 0.6 or tee branch 0.3; unqualified product data';coefs.push({id:d.id,lengthM:L,innerAreaM2:A,hydraulicDiameterM:D,darcyFactor:darcy,localK,lossK:d.lossK,densityKgM3:rho});}
ri.roomServiceInput.fanInput=fi;ci.returnPressureInput.returnInputSHA256=await hashJSON(ri);
const ctx=async id=>{const object=fi.project.bim.elements.find(e=>e.id===id),level=fi.project.levels.find(e=>e.id===object.levelId),building=fi.project.buildings.find(e=>e.id===level.buildingId),system=fi.project.bim.systems.find(e=>e.id===object.systemId);return hashJSON({object,level,building,system});};
for(const a of [...ci.returnPressureInput.ductConditions,...ci.returnPressureInput.terminalConditions])a.objectSHA256=await ctx(a.id);
const er=ci.externalPressureInput.routeInput;er.returnInput=structuredClone(ri);er.coilInput.roomServiceInput=structuredClone(ri.roomServiceInput);for(const a of ci.externalPressureInput.pathConditions)a.routeInputSHA256=await hashJSON(er);
cp.interfaceInputSHA256=await hashJSON(cp.interfaceInput);raw.thermalInputSHA256=await hashJSON(raw.thermalInput);
const result=await receive(raw);const r=result.results;mkdirSync(out,{recursive:true});const save=(n,v)=>writeFileSync(out+'/'+n,JSON.stringify(v,null,2)+'\n');save('model.json',fi.project);save('input.json',raw);save('calculation.json',result);save('supply-coefficients.json',coefs);save('cross-receipt.json',{thermalInputSHA256:raw.thermalInputSHA256,modelSHA256:fi.expectedProjectSHA256,installationStatus:'BLOCKED-INSTALLATION',installationApproved:false});save('opening-requests.json',read('vertical-input/opening-requests.json'));
for(const t of result.tables)writeFileSync(out+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));
console.log(JSON.stringify({flow:r.fan.operatingPoint,oa:r.outdoorFraction,cooling:r.thermalDuty.thermal.coolingW,rooms:r.receipt.rows,coefs},null,2));
const stale=structuredClone(raw);stale.thermalInput.connectorPressureInput.interfaceInput.combinedInput.returnPressureInput.returnInput.roomServiceInput.fanInput.project.bim.elements.find(e=>e.id==='trunk').geometry.end[0]+=.005;await assert.rejects(()=>receive(stale),/stale/);console.log('stale geometry rejected');
