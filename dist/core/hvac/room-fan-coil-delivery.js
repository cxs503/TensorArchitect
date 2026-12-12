/** One-condition, common supply-air AHU duty and outdoor-air mass screen.
 * Room return states are prescribed, not an equilibrium or return-route solution. */
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {buildRoomFanServiceDelivery} from './room-fan-service-delivery.js';
import {psychrometricState,mixMoistAir} from './psychrometrics.js';
import {solveSupplyAirDehumidificationReheat} from './supply-air-dehumidification-reheat.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');return o;};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export async function buildRoomFanCoilDelivery(raw){
 checkJSON(raw);exact(raw,['roomServiceInput','outdoor','outdoorFraction','outdoorFractionSource','roomOutdoorLimits','minimumCoilTemperatureC','minimumCoilTemperatureSource','capacityCandidates'],'room fan coil delivery');
 const service=await buildRoomFanServiceDelivery(raw.roomServiceInput),r=service.results,supply=r.supply,fanId=raw.roomServiceInput.fanInput.fan.objectId,p=supply.pressurePa;
 exact(raw.outdoor,['temperatureC','relativeHumidity','source'],'outdoor state');
 const os=text(raw.outdoor.source,'outdoor state source'),fs=text(raw.outdoorFractionSource,'outdoor fraction source'),cs=text(raw.minimumCoilTemperatureSource,'coil contact temperature source');
 const air=(temperatureC,relativeHumidity,source)=>psychrometricState({temperatureC,relativeHumidity,pressurePa:p,sources:{temperatureC:source,relativeHumidity:source,pressurePa:supply.sources.pressurePa}});
 const outside=air(raw.outdoor.temperatureC,raw.outdoor.relativeHumidity,os),fraction=finite(raw.outdoorFraction,'outdoor dry-air mass fraction',0,1),minCoil=finite(raw.minimumCoilTemperatureC,'minimum contact temperature',0,60);
 const limits=new Map(),roomIds=new Set(r.roomRows.map(v=>v.spaceId));
 for(const v of rows(raw.roomOutdoorLimits,'room outdoor limits',300)){
  exact(v,['spaceId','minimumOutdoorDryAirKgS','source'],'room outdoor limit');const k=id(v.spaceId);
  if(!roomIds.has(k)||limits.has(k))throw new RangeError('unknown or duplicate outdoor limit room');
  limits.set(k,{minimumOutdoorDryAirKgS:finite(v.minimumOutdoorDryAirKgS,'minimum outdoor dry-air mass',0,1e4),source:text(v.source,'outdoor limit source')});
 }
 if(limits.size!==roomIds.size)throw new RangeError('every served room requires explicit outdoor mass limit');
 const seen=new Set(),candidates=rows(raw.capacityCandidates,'capacity candidates',100).map(v=>{
  exact(v,['id','fanObjectId','maximumCoolingW','maximumReheatW','maximumCondensateKgS','source'],'capacity candidate');const k=id(v.id);
  if(seen.has(k)||v.fanObjectId!==fanId)throw new RangeError('duplicate candidate or different fan object');seen.add(k);
  return {id:k,fanObjectId:fanId,maximumCoolingW:finite(v.maximumCoolingW,'cooling capacity',0,1e12),maximumReheatW:finite(v.maximumReheatW,'reheat capacity',0,1e12),maximumCondensateKgS:finite(v.maximumCondensateKgS,'condensate capacity',0,1e4),source:text(v.source,'capacity source')};
 });
 if(!candidates.length)throw new RangeError('explicit capacity candidate required');
 const issues=[...service.issues],issue=(id,message)=>issues.push({id,severity:'error',message});
 const roomRows=r.roomRows.map(v=>{const lim=limits.get(v.spaceId),m=v.actualFlowM3S===null?null:v.actualFlowM3S/supply.specificVolumeM3PerKgDryAir,oa=m===null?null:fraction*m,status=oa!==null&&oa>=lim.minimumOutdoorDryAirKgS?'pass-given-inputs':'not-demonstrated';
  if(status!=='pass-given-inputs')issue('outdoor-air-'+v.spaceId,'Declared room outdoor dry-air mass requirement not demonstrated.');
  return {spaceId:v.spaceId,terminalId:v.terminalId,levelId:v.levelId,supplyFlowM3S:v.actualFlowM3S,supplyDryAirKgS:m,outdoorDryAirKgS:oa,...lim,status};});
 const stream=(s,m,source)=>({temperatureC:s.temperatureC,relativeHumidity:s.relativeHumidity,dryAirKgS:m,sources:{temperatureC:source,relativeHumidity:source,dryAirKgS:'derived from solved supply flow and explicit outdoor fraction'}});
 const mix=ss=>{for(const s of ss)finite(s.dryAirKgS,'positive mixed stream mass',1e-6,1e4);return ss.length===1?air(ss[0].temperatureC,ss[0].relativeHumidity,ss[0].sources.temperatureC):mixMoistAir({pressurePa:p,streams:ss,sources:{pressurePa:supply.sources.pressurePa}}).outlet;};
 let duty=null;
 if(roomRows.every(v=>v.supplyDryAirKgS!==null&&v.supplyDryAirKgS>0)){
  const m=finite(roomRows.reduce((s,v)=>s+v.supplyDryAirKgS,0),'total dry-air mass',1e-6,1e4),outdoorDryAirKgS=fraction*m,recirculatedDryAirKgS=m-outdoorDryAirKgS;
  try{
   // At this declared steady boundary, all supply dry air returns; a uniform
   // fraction is exhausted before recirculation. No leakage or transfer air.
   const returns=roomRows.map(v=>{const b=r.association.bindings.find(b=>b.spaceId===v.spaceId);return stream(b.roomAir,v.supplyDryAirKgS,b.stateSource);});
   const returnAir=mix(returns),mixedAir=mix([...(outdoorDryAirKgS>0?[stream(outside,outdoorDryAirKgS,os)]:[]),...(recirculatedDryAirKgS>0?[stream(returnAir,recirculatedDryAirKgS,'prescribed room states, dry-mass weighted return')]:[])]);
   const massResidualKgS=m-outdoorDryAirKgS-recirculatedDryAirKgS,waterMixResidualKgS=outdoorDryAirKgS*outside.humidityRatio+recirculatedDryAirKgS*returnAir.humidityRatio-m*mixedAir.humidityRatio,energyMixResidualW=outdoorDryAirKgS*outside.enthalpyJPerKgDryAir+recirculatedDryAirKgS*returnAir.enthalpyJPerKgDryAir-m*mixedAir.enthalpyJPerKgDryAir;
   if(minCoil>mixedAir.temperatureC)throw new RangeError('minimum coil temperature exceeds mixed inlet temperature');
   const targetRH=supply.relativeHumidity,coil=solveSupplyAirDehumidificationReheat({basis:'ideal-full-contact-cooling-sensible-reheat',pressurePa:p,inlet:stream(mixedAir,m,'mixed outdoor and prescribed return state'),target:{temperatureC:supply.temperatureC,minimumRelativeHumidity:Math.max(0,targetRH-1e-10),maximumRelativeHumidity:Math.min(1,targetRH+1e-10),source:'same declared terminal supply state'},minimumCoilTemperatureC:minCoil,sources:{pressurePa:supply.sources.pressurePa,minimumCoilTemperatureC:cs}});
   const stateMatches=coil.status==='calculated-given-inputs'&&Math.abs(coil.supply.humidityRatio-supply.humidityRatio)<=1e-9&&Math.abs(coil.supply.temperatureC-supply.temperatureC)<=1e-9;
   const balanced=Math.abs(massResidualKgS)<=1e-10*Math.max(1,m)&&Math.abs(waterMixResidualKgS)<=1e-10*Math.max(1,m*mixedAir.humidityRatio)&&Math.abs(energyMixResidualW)<=1e-10*Math.max(1,m*Math.abs(mixedAir.enthalpyJPerKgDryAir));
   duty={m,outdoorDryAirKgS,recirculatedDryAirKgS,exhaustDryAirKgS:outdoorDryAirKgS,outside,returnAir,mixedAir,coil,stateMatches,balanced,massResidualKgS,waterMixResidualKgS,energyMixResidualW};
   if(!stateMatches||!balanced)issue('coil-supply-state','Ideal cooling/reheat does not demonstrate the declared supply state and mass/energy balance.');
  }catch(e){if(!(e instanceof RangeError))throw e;issue('unsupported-air-process',String(e.message));}
 }else issue('unresolved-supply-flow','No positive solved flow for every declared room.');
 const trials=candidates.map(v=>{const c=duty?.coil,valid=duty?.stateMatches&&duty?.balanced,status=valid&&c.coolingW<=v.maximumCoolingW&&c.reheatW<=v.maximumReheatW&&c.condensateKgS<=v.maximumCondensateKgS?'pass-given-inputs':'not-demonstrated';return {...v,requiredCoolingW:valid?c.coolingW:null,requiredReheatW:valid?c.reheatW:null,requiredCondensateKgS:valid?c.condensateKgS:null,status};});
 if(!trials.some(t=>t.status==='pass-given-inputs'))issue('coil-capacity','No supplied capacity envelope demonstrates all declared thermal and condensate duties.');
 const ventilation={id:'room-outdoor-air',title:'Room outdoor dry-air mass (declared fraction)',columns:[col('spaceId','Room'),col('terminalId','Terminal'),col('levelId','Level'),col('supplyFlowM3S','Supply','m3/s'),col('supplyDryAirKgS','Supply dry air','kg/s'),col('outdoorDryAirKgS','Outdoor dry air','kg/s'),col('minimumOutdoorDryAirKgS','Minimum outdoor dry air','kg/s'),col('source','Limit source'),col('status','Status')],rows:roomRows};
 const capacity={id:'ahu-duty-candidates',title:'Ideal AHU duty vs supplied capacity envelopes',columns:[col('id','Candidate'),col('fanObjectId','Fan object'),col('requiredCoolingW','Cooling duty','W'),col('maximumCoolingW','Cooling capacity','W'),col('requiredReheatW','Reheat duty','W'),col('maximumReheatW','Reheat capacity','W'),col('requiredCondensateKgS','Condensate duty','kg/s'),col('maximumCondensateKgS','Condensate capacity','kg/s'),col('source','Capacity source'),col('status','Status')],rows:trials};
 return {toolId:'hvac.room-fan-coil.bim',discipline:'hvac',version:'1.0.0',status:issues.length?'requires-correction':'calculated',results:{association:{...r.association,inputSHA256:await hashJSON(raw),roomServiceInputSHA256:r.association.inputSHA256},service:r,roomRows,duty,trials,uncoveredSpaceIds:r.uncoveredSpaceIds,uncoveredAuthoredRoomIds:r.uncoveredAuthoredRoomIds,allProjectRoomObjectsMapped:r.allProjectRoomObjectsMapped},tables:[...service.tables,ventilation,capacity],diagrams:service.diagrams,issues,limitations:[...service.limitations,'One common supply state, uniform outdoor dry-air fraction, prescribed room return states, ideal mixing and full-contact cooling/sensible reheat. Equal dry-air exhaust and outdoor mass; no infiltration, transfer, return-duct losses, fan heat, heat recovery or room equilibrium. Capacity envelopes are supplied, not manufacturer qualification, physical coil geometry, energy consumption or code compliance.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
