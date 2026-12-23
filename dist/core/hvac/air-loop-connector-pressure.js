/** Source-bound internal connector loss budget for the existing passive single fan loop.
 * Fixed sourced Darcy/local factors; does not qualify actual equipment ports or fittings. */
import {checkJSON,plain,rows,finite,text,hashJSON} from '../production-data.js';
import {buildAirLoopEquipmentInterface,buildSharedTreeEquipmentInterfaces} from './air-loop-equipment-interface.js';
import {prepareSupplyLoopAdapter} from './supply-loop-adapter.js';
import {prepareReturnLoopAdapter} from './return-loop-adapter.js';
import {prepareExternalLoopAdapter} from './external-loop-adapter.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
import {buildAirLoopThermalDutyWithConnectors} from './air-loop-thermal-duty.js';
import {psychrometricState,mixMoistAir} from './psychrometrics.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const withoutProject=({project,...rest})=>rest;
const massK=a=>a.reduce((s,x)=>s+x.lossK*x.specificVolumeM3PerKgDryAir**2,0);
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export async function buildAirLoopConnectorPressure(raw){return solveConnector(raw,null);}
/** Same operating point for connector losses and thermal duty, no separate ideal solve for duty. */
export async function buildAirLoopConnectorThermal(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['connectorPressureInput','coil'],'connector thermal');
 if(!raw.coil||typeof raw.coil!=='object'||Array.isArray(raw.coil))throw new TypeError('explicit coil capacity required');
 return solveConnector(raw.connectorPressureInput,raw);
}
async function solveConnector(raw,thermalInput){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['interfaceInput','interfaceInputSHA256','ductConditions'],'connector pressure');
 const input=raw.interfaceInput;
 if(await hashJSON(input)!==raw.interfaceInputSHA256)throw new RangeError('stale interface input');
 const diagnostic=await buildAirLoopEquipmentInterface(input),geometry=diagnostic.results.equipmentInterfaces;
 if(!geometry.allCenterlinesConnected||geometry.interfaces.some(x=>!x.segments.length))throw new RangeError('all six connector centerlines required');
 const c=input.combinedInput,ri=c.returnPressureInput.returnInput,service=ri.roomServiceInput;
 const supply=await prepareSupplyLoopAdapter({roomServiceInput:service,loopInput:c.loopInput});
 const ret=await prepareReturnLoopAdapter({returnPressureInput:c.returnPressureInput,loopInput:withoutProject(supply.loopInput)});
 const ext=await prepareExternalLoopAdapter({externalPressureInput:c.externalPressureInput,loopInput:withoutProject(ret.loopInput),passivePathSource:c.passivePathSource});
 const x=ext.loopInput;
 const room=service.rooms[0];if(!room||service.rooms.some(r=>r.temperatureC!==room.temperatureC||r.relativeHumidity!==room.relativeHumidity))throw new RangeError('uniform return state required');
 const pressurePa=service.supply.pressurePa,pressureSource=text(service.supply.sources.pressurePa,'pressure source');
 const air=(a,source)=>psychrometricState({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,pressurePa,sources:{temperatureC:source,relativeHumidity:source,pressurePa:pressureSource}});
 const returnAir=air(room,room.stateSource),outdoorRaw=c.externalPressureInput.routeInput.coilInput.outdoor,outdoor=air(outdoorRaw,outdoorRaw.source),supplyAir=psychrometricState(service.supply);
 const {receipt,mixed,fraction}=await prepareConnectorLosses(x,geometry,raw.ductConditions,{returnAir,outdoor,supplyAir,pressurePa,pressureSource});
 const stateInput=(a,source)=>({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,source});
 const solved=thermalInput?await buildAirLoopThermalDutyWithConnectors({loopInput:x,pressurePa,pressureSource,supply:stateInput(service.supply,[text(service.supply.sources.temperatureC,'supply temperature source'),text(service.supply.sources.relativeHumidity,'supply RH source')].join(' / ')),returnAir:stateInput(room,room.stateSource),outdoor:stateInput(outdoorRaw,outdoorRaw.source),coil:thermalInput.coil}):await buildSingleFanAirLoop(x),r=solved.results;
 if(r.conserved&&Math.abs(r.outdoorFraction-fraction)>1e-10)throw new RangeError('passive split mismatch');
 const s=supply.attach(solved),t=ret.attach(solved),e=ext.attach(solved),byId=new Map((r.components??[]).map(c=>[c.objectId,c]));
 const connectorRows=receipt.map(c=>({...c,flowM3S:byId.get(c.objectId)?.flowM3S??null,lossPa:byId.get(c.objectId)?.lossPa??null,withinRange:byId.get(c.objectId)?.withinRange??false}));
 const pressureBudgetCalculated=!!r.conserved&&connectorRows.every(q=>q.lossPa!==null),allRangesCovered=pressureBudgetCalculated&&connectorRows.every(q=>q.withinRange);
 return {...solved,toolId:thermalInput?'hvac.air-loop-connector-thermal.bim':'hvac.air-loop-connector-pressure.bim',status:'requires-correction',results:{...r,association:{...r.association,loopInputSHA256:r.association.loopInputSHA256??r.association.inputSHA256,interfaceInputSHA256:raw.interfaceInputSHA256,...(thermalInput?{thermalInputSHA256:r.association.inputSHA256,connectorPressureInputSHA256:await hashJSON(raw)}:{}),inputSHA256:await hashJSON(thermalInput??raw)},supplyAdapter:s.results.supplyAdapter,returnAdapter:t.results.returnAdapter,externalAdapter:e.results.externalAdapter,equipmentInterfaces:geometry,connectorPressure:{pressureBudgetCalculated,allRangesCovered,rows:connectorRows,outdoorFraction:fraction,mixedSpecificVolumeM3PerKgDryAir:mixed.specificVolumeM3PerKgDryAir,idealReferenceFlowM3S:diagnostic.results.fan.operatingPoint?.flowM3S??null}},tables:[...solved.tables,s.tables.at(-1),t.tables.at(-1),e.tables.at(-1),{id:'air-loop-connector-pressure',title:'Internal connector pressure losses',columns:[col('interfaceId','Interface'),col('objectId','Object'),col('lengthM','Length','m'),col('hydraulicDiameterM','Hydraulic diameter','m'),col('lossK','K','Pa/(m3/s)^2'),col('flowM3S','Flow','m3/s'),col('lossPa','Loss','Pa'),col('withinRange','Range covered'),col('source','Source')],rows:connectorRows}],diagrams:diagnostic.diagrams,issues:[...solved.issues,{id:'connector-installation-unverified',severity:'error',message:'Connector pressure budget does not qualify actual equipment port fit, junction/fitting losses, '+(thermalInput?'':'thermal process, ')+'leakage or installation.'}],limitations:[...solved.limitations,'All six source-bound centerline connections included as explicit serial quadratic resistance using fixed supplied Darcy/local factors and air states. No implicit zero connector loss; no independent manufacturer/fitting qualification, actual port orientation or installation acceptance.'+(thermalInput?' Thermal duty uses the same conserved operating point, not iterative thermal feedback.':' Thermal duty not recalculated.')],readyForConstruction:false};
}

import {normalizeBuildingProject} from '../building-project.js';

/** Prepare the same six directed serial loss paths for legacy and shared-tree callers.
 * The caller must obtain geometry from a current source-bound interface check. */
async function prepareConnectorLosses(x,geometry,ductConditions,{returnAir,outdoor,supplyAir,pressurePa,pressureSource}){
 if(!geometry.allCenterlinesConnected||geometry.interfaces.some(i=>!i.segments.length))throw new RangeError('all six connector centerlines required');
 const objects=new Map(x.project.bim.elements.map(e=>[e.id,e])),conditions=new Map(),receipt=[];
 for(const q of rows(ductConditions,'connector conditions',600)){
  exact(q,['objectId','objectContextSHA256','darcyFactor','localK','minimumFlowM3S','maximumFlowM3S','maximumVelocityMS','source'],'connector condition');
  if(conditions.has(q.objectId))throw new RangeError('duplicate connector condition');conditions.set(q.objectId,q);
 }
 const path=Object.fromEntries(geometry.interfaces.map(i=>[i.id,i]));
 async function group(key,state){const result=[];for(const s of path[key].segments){
  const q=conditions.get(s.objectId);if(!q||q.objectContextSHA256!==s.contextSHA256)throw new RangeError('missing or stale connector condition '+s.objectId);conditions.delete(s.objectId);
  const e=objects.get(s.objectId),g=e.geometry,w=g.wallThickness,a=g.width-2*w,b=g.height-2*w,D=g.section==='circle'?g.diameter-2*w:2*a*b/(a+b),A=s.innerAreaM2;
  if(!(Number.isFinite(D)&&D>0&&A>0))throw new RangeError('invalid net section');
  const f=finite(q.darcyFactor,'Darcy factor',.001,.2),k=finite(q.localK,'local K',0,1000),v=state.specificVolumeM3PerKgDryAir,rho=(1+state.humidityRatio)/v,min=finite(q.minimumFlowM3S,'min flow',0,1000),max=Math.min(finite(q.maximumFlowM3S,'max flow',min,1000),finite(q.maximumVelocityMS,'velocity limit',.001,100)*A);
  if(max<min)throw new RangeError('inconsistent connector flow envelope');
  const component={objectId:s.objectId,objectSHA256:await hashJSON(e),lossK:finite((f*s.lengthM/D+k)*rho/(2*A*A),'connector quadratic coefficient',0,1e6),specificVolumeM3PerKgDryAir:v,minFlowM3S:min,maxFlowM3S:max,source:text(q.source,'connector loss source')};
  receipt.push({...component,interfaceId:key,contextSHA256:s.contextSHA256,conditionSHA256:await hashJSON(q),lengthM:s.lengthM,innerAreaM2:A,hydraulicDiameterM:D,moistDensityKgM3:rho,darcyFactor:f,localK:k});result.push(component);
 }return result;}
 // Place each connection in its directed mass-flow path, not in a common-flow sum.
 x.exhaust=[...await group('collector-exhaust',returnAir),...x.exhaust];
 x.recirculation=[...await group('collector-recirc',returnAir),...x.recirculation,...await group('recirc-mixer',returnAir)];
 x.outdoor=[...x.outdoor,...await group('outdoor-mixer',outdoor)];
 const ke=massK(x.outdoor)+massK(x.exhaust),kr=massK(x.recirculation);
 if(!(Number.isFinite(ke)&&Number.isFinite(kr)&&ke>0&&kr>0))throw new RangeError('positive passive resistance required');
 const fraction=Math.sqrt(kr)/(Math.sqrt(kr)+Math.sqrt(ke));
 const stream=(a,m)=>({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,dryAirKgS:m,sources:{temperatureC:a.sources.temperatureC,relativeHumidity:a.sources.relativeHumidity,dryAirKgS:'normalized passive pressure split'}});
 const mixed=mixMoistAir({pressurePa,sources:{pressurePa:pressureSource},streams:[stream(outdoor,fraction),stream(returnAir,1-fraction)]}).outlet;
 x.internal[0].specificVolumeM3PerKgDryAir=mixed.specificVolumeM3PerKgDryAir;
 x.internal=[...await group('mixer-coil',mixed),...x.internal,...await group('coil-fan',supplyAir)];
 if(conditions.size)throw new RangeError('unmapped connector condition');
 return {receipt,mixed,fraction};
}

/** Current shared-tree six-interface pressure and ideal coil solve.
 * Source-bound geometry and loss conditions, explicit air states. No installation approval. */
export async function buildSharedTreeConnectorThermal(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['interfaceInput','interfaceInputSHA256','ductConditions','pressurePa','pressureSource','supply','returnAir','outdoor','coil'],'shared-tree connector thermal');
 const input=raw.interfaceInput;
 if(await hashJSON(input)!==raw.interfaceInputSHA256)throw new RangeError('stale interface input');
 const diagnostic=await buildSharedTreeEquipmentInterfaces(input),geometry=diagnostic.geometry;
 const x=JSON.parse(JSON.stringify(input.loopInput));x.project=normalizeBuildingProject(x.project);
 const pressurePa=raw.pressurePa,pressureSource=text(raw.pressureSource,'pressure source');
 const air=a=>{exact(a,['temperatureC','relativeHumidity','source'],'air state');const source=text(a.source,'state source');return psychrometricState({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,pressurePa,sources:{temperatureC:source,relativeHumidity:source,pressurePa:pressureSource}});};
 const returnAir=air(raw.returnAir),outdoor=air(raw.outdoor),supplyAir=air(raw.supply);
 const {receipt,mixed,fraction}=await prepareConnectorLosses(x,geometry,raw.ductConditions,{returnAir,outdoor,supplyAir,pressurePa,pressureSource});
 const thermalInput={loopInput:x,pressurePa,pressureSource,supply:raw.supply,returnAir:raw.returnAir,outdoor:raw.outdoor,coil:raw.coil};
 const solved=await buildAirLoopThermalDutyWithConnectors(thermalInput),r=solved.results;
 if(r.association.projectSHA256!==diagnostic.association.projectSHA256||r.association.loopInputSHA256!==await hashJSON(x)||r.association.inputSHA256!==await hashJSON(thermalInput))throw new RangeError('connector thermal version mismatch');
 if(r.conserved&&Math.abs(r.outdoorFraction-fraction)>1e-10)throw new RangeError('passive split mismatch');
 const byId=new Map((r.components??[]).map(c=>[c.objectId,c])),connectorRows=receipt.map(c=>({...c,flowM3S:byId.get(c.objectId)?.flowM3S??null,dryAirKgS:byId.get(c.objectId)?.dryAirKgS??null,lossPa:byId.get(c.objectId)?.lossPa??null,withinRange:byId.get(c.objectId)?.withinRange??false}));
 const pressureBudgetCalculated=r.conserved===true&&connectorRows.every(q=>q.lossPa!==null),allRangesCovered=pressureBudgetCalculated&&connectorRows.every(q=>q.withinRange);
 return {...solved,toolId:'hvac.shared-tree-connector-thermal.bim',status:'requires-correction',results:{...r,association:{...r.association,idealLoopInputSHA256:diagnostic.association.loopInputSHA256,interfaceInputSHA256:raw.interfaceInputSHA256,thermalInputSHA256:r.association.inputSHA256,inputSHA256:await hashJSON(raw)},equipmentInterfaces:geometry,connectorPressure:{pressureBudgetCalculated,allRangesCovered,rows:connectorRows,outdoorFraction:fraction,mixedSpecificVolumeM3PerKgDryAir:mixed.specificVolumeM3PerKgDryAir}},tables:[...solved.tables,{id:'shared-tree-connector-pressure',title:'Shared-tree equipment connector losses',columns:[col('interfaceId','Interface'),col('objectId','Object'),col('lengthM','Length','m'),col('hydraulicDiameterM','Hydraulic diameter','m'),col('flowM3S','Flow','m3/s'),col('lossPa','Loss','Pa'),col('withinRange','Range covered'),col('source','Source')],rows:connectorRows}],issues:[...solved.issues,{id:'connector-installation-unverified',severity:'error',message:'Physical port fit, fittings, leakage and installation remain unverified.'}],limitations:[...solved.limitations,'Six centerline paths with sourced fixed Darcy/local factors; no actual port section/normal, installation, control or manufacturer qualification.'],engineeringApproved:false,readyForConstruction:false};
}
