/** WP-012: equivalent hourly neutral recirculating coil duty, not dynamic coil feedback. */
import {buildDynamicRoomMoistureService} from '../hvac/room-dynamic-moisture-service.js';
import {saturationPressurePa} from '../hvac/psychrometrics.js';
import {solveSupplyAirDehumidificationReheat} from '../hvac/supply-air-dehumidification-reheat.js';
import {evaluateCoolingPerformancePoint} from './cooling-performance.js';
import {checkJSON,plain,text,finite,rows,hashJSON,csv} from '../production-data.js';
const exact=(v,k,l)=>{plain(v,k,l);if(k.some(s=>!Object.hasOwn(v,s)))throw new TypeError(l+' missing fields');};
const rh=(t,w,p)=>p*w/(.621945+w)/saturationPressurePa(t);
const meanRatio=(start,end,a)=>start+(end-start)*(a<1e-4?.5+a/12:-1/Math.expm1(-a)-1/a);
const basis='hour-mean-equivalent-recirculation-at-end-room-temperature-electric-reheat';
export async function buildRoomDynamicLatentDuty(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['moistureInput','basis','source','devices'],'latent duty input');
 if(x.basis!==basis)throw new RangeError('explicit equivalent recirculation boundary required');
 const source=text(x.source,'equivalent state source'),bindings=new Map(x.moistureInput.rooms.map(b=>[b.objectId,b])),devices=new Map();
 for(const d of rows(x.devices,'latent equipment',32)){
  exact(d,['objectId','source','dryAirKgS','minimumCoilTemperatureC','maximumReheatKW','reheatEfficiency','runningAuxiliaryKW','offKW','equipment'],'latent equipment');
  if(!bindings.has(d.objectId)||devices.has(d.objectId))throw new RangeError('unique bound moisture equipment required');text(d.source,'equipment source');
  for(const [k,lo,hi] of [['dryAirKgS',1e-6,1e4],['minimumCoilTemperatureC',0,60],['maximumReheatKW',0,1e9],['reheatEfficiency',1e-6,1],['runningAuxiliaryKW',0,1e9],['offKW',0,1e9]])if(d[k]!==null)finite(d[k],k,lo,hi);
  if(d.equipment!==null){if(d.equipment.id!==d.objectId)throw new RangeError('latent performance identity mismatch');evaluateCoolingPerformancePoint({equipment:d.equipment,demandKW:0,ambientC:0});}
  devices.set(d.objectId,d);
 }
 const m=await buildDynamicRoomMoistureService(x.moistureInput),moistureRows=new Map(m.hourly.map(v=>[v.hourUTC+'|'+v.objectId,v])),hourly=[];
 for(const [i,w] of x.moistureInput.weather.entries())for(const [objectId,b] of bindings){
  const h=moistureRows.get(w.hourUTC+'|'+objectId),d=devices.get(objectId),ambientC=x.moistureInput.jointInput.dynamicInput.weather.records[i].temperatureC;
  const row={objectId,spaceId:b.spaceId,zoneId:b.zoneId,hourUTC:w.hourUTC,condensateDemandKg:h?.condensateKg??null,meanHumidityRatio:null,coilTemperatureC:null,coolingDemandKW:null,reheatDemandKW:null,condensateCalculatedKg:null,waterResidualKg:null,energyResidualW:null,unitElectricKWh:null,reheatElectricKWh:null,auxiliaryElectricKWh:null,totalElectricKWh:null,endpointServiceMet:h?.endpointServiceMet??null,status:'unknown',reason:null};hourly.push(row);
  const stop=reason=>{row.reason=reason;};
  if(!h){stop('moisture-state-unavailable');continue;}
  if(!d){stop('missing-device-binding');continue;}
  if(h.condensateKg===0){row.coolingDemandKW=0;row.reheatDemandKW=0;row.condensateCalculatedKg=0;row.unitElectricKWh=0;row.reheatElectricKWh=0;row.auxiliaryElectricKWh=d.offKW;row.totalElectricKWh=d.offKW;row.status=d.offKW===null?'unknown':'met-duty';row.reason=d.offKW===null?'missing-off-power':null;continue;}
  if(d.dryAirKgS===null||d.minimumCoilTemperatureC===null){stop('missing-coil-boundary');continue;}
  const a=h.outdoorDryAirKgH/b.dryAirMassKg,wi=meanRatio(h.startHumidityRatio,h.endHumidityRatio,a),t=h.endTemperatureC,p=w.pressurePa,wo=wi-h.condensateKg/(3600*d.dryAirKgS);row.meanHumidityRatio=wi;
  if(wo<0||d.minimumCoilTemperatureC>t||rh(t,wi,p)>1){row.status='unmet-duty';stop('equivalent-inlet-or-water-removal-infeasible');continue;}
  const target=rh(t,wo,p),inletRH=rh(t,wi,p);
  const v=solveSupplyAirDehumidificationReheat({basis:'ideal-full-contact-cooling-sensible-reheat',pressurePa:p,inlet:{temperatureC:t,relativeHumidity:inletRH,dryAirKgS:d.dryAirKgS,sources:{temperatureC:source,relativeHumidity:source,dryAirKgS:d.source}},target:{temperatureC:t,minimumRelativeHumidity:0,maximumRelativeHumidity:target,source},minimumCoilTemperatureC:d.minimumCoilTemperatureC,sources:{pressurePa:w.source,minimumCoilTemperatureC:d.source}});
  if(v.status!=='calculated-given-inputs'||!v.balanced){row.status='unmet-duty';stop(v.reason??'coil-balance-failed');continue;}
  const kg=v.condensateKgS*3600;row.waterResidualKg=kg-h.condensateKg;row.energyResidualW=v.energyResidualW;
  if(Math.abs(row.waterResidualKg)>1e-8*Math.max(1,h.condensateKg)){row.status='unmet-duty';stop('condensate-duty-mismatch');continue;}
  Object.assign(row,{coilTemperatureC:v.coilTemperatureC,coolingDemandKW:v.coolingW/1000,reheatDemandKW:v.reheatW/1000,condensateCalculatedKg:kg});
  if(d.maximumReheatKW!==null&&row.reheatDemandKW>d.maximumReheatKW){row.status='unmet-duty';stop('reheat-capacity-limited');continue;}
  if(d.equipment===null||ambientC===null){stop('missing-cooling-performance');continue;}
  const perf=evaluateCoolingPerformancePoint({equipment:d.equipment,demandKW:row.coolingDemandKW,ambientC});
  if(perf.capacityKW!==null&&row.coolingDemandKW>perf.capacityKW){row.status='unmet-duty';stop('cooling-capacity-limited');continue;}
  if(perf.status!=='served'&&perf.status!=='off'){stop(perf.status);continue;}
  row.unitElectricKWh=perf.electricInputKW;
  if(d.maximumReheatKW===null||d.reheatEfficiency===null||d.runningAuxiliaryKW===null){stop('missing-reheat-or-auxiliary-condition');continue;}
  row.reheatElectricKWh=row.reheatDemandKW/d.reheatEfficiency;row.auxiliaryElectricKWh=d.runningAuxiliaryKW;row.totalElectricKWh=row.unitElectricKWh+row.reheatElectricKWh+row.auxiliaryElectricKWh;row.status='met-duty';
 }
 const valid=hourly.filter(h=>h.totalElectricKWh!==null),known=valid.length?valid.reduce((s,h)=>s+h.totalElectricKWh,0):null,complete=valid.length===hourly.length,latent=complete?known:null;
 const sensible=m.summary.sensibleElectricKWh,combined=latent!==null&&sensible!==null&&m.coverage.boundMoistureRooms===m.coverage.boundSensibleRooms?latent+sensible:null;
 return {schema:'tensorarchitect.room-dynamic-latent-duty/1',association:{projectSHA256:m.association.projectSHA256,inputSHA256:await hashJSON(x),moistureSHA256:await hashJSON(m)},period:m.period,coverage:{...m.coverage,knownElectricRoomHours:valid.length,unknownElectricRoomHours:hourly.length-valid.length,unmetDutyRoomHours:hourly.filter(h=>h.status==='unmet-duty').length},hourly,summary:{knownLatentElectricKWh:known,completeSelectedLatentElectricKWh:latent,combinedSelectedElectricKWh:combined,allSelectedMoistureEndpointsAndEquivalentDutyMet:complete&&m.summary.allSelectedEndpointsMet},engineeringApproved:false,buildingEnergyVerified:false,limitations:['Hour-mean humidity from source history, end-room temperature as explicit representative, ideal full contact and sensible reheat to same temperature. No actual dynamic coil feedback or proof of within-hour achievable service.','Condensate is requested duty, not delivered by an undersized or unknown coil. Failed capacity does not revise the underlying isolated moisture state. No fan heat, cycling, manufacturer qualification, installation or whole-building claim.','Separate dedicated latent unit running input plus electric resistance reheat and explicit auxiliary/off power; no heat recovery or common plant. Combined selected electricity is a conditional accounting result, not an equal-comfort comparison.']};
}
export async function buildRoomDynamicLatentDutySchedule(raw,receipt){
 checkJSON(receipt);const saved=structuredClone(receipt),r=await buildRoomDynamicLatentDuty(raw);if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered latent duty receipt');
 const fields=['objectId','spaceId','zoneId','hourUTC','condensateDemandKg','meanHumidityRatio','coilTemperatureC','coolingDemandKW','reheatDemandKW','condensateCalculatedKg','waterResidualKg','energyResidualW','unitElectricKWh','reheatElectricKWh','auxiliaryElectricKWh','totalElectricKWh','endpointServiceMet','status','reason'];return {association:r.association,coverage:r.coverage,summary:r.summary,hourlyCSV:csv([['projectSHA256','inputSHA256','moistureSHA256',...fields],...r.hourly.map(h=>[r.association.projectSHA256,r.association.inputSHA256,r.association.moistureSHA256,...fields.map(k=>h[k])])]),engineeringApproved:false};
}
