/** WP-012: bounded equivalent neutral coil duty, without assumed cycling. */
import {saturationPressurePa} from './psychrometrics.js';
import {solveSupplyAirDehumidificationReheat} from './supply-air-dehumidification-reheat.js';
import {evaluateCoolingPerformancePoint} from '../energy/cooling-performance.js';
import {plain,text,finite,rows} from '../production-data.js';
export function neutralCoilDevices(input,bindings){
 const result=new Map(),ids=new Set(bindings.map(b=>b.objectId));
 const keys=['objectId','source','dryAirKgS','minimumCoilTemperatureC','maximumReheatKW','reheatEfficiency','runningAuxiliaryKW','offKW','equipment'];
 for(const d of rows(input,'neutral coil equipment',32)){
  plain(d,keys,'neutral coil equipment');if(keys.some(k=>!Object.hasOwn(d,k)))throw new TypeError('missing coil field');
  if(!ids.has(d.objectId)||result.has(d.objectId))throw new RangeError('unique bound moisture equipment required');text(d.source,'coil source');
  for(const [k,lo,hi] of [['dryAirKgS',1e-6,1e4],['minimumCoilTemperatureC',0,60],['maximumReheatKW',0,1e9],['reheatEfficiency',1e-6,1],['runningAuxiliaryKW',0,1e9],['offKW',0,1e9]])if(d[k]!==null)finite(d[k],k,lo,hi);
  if(d.equipment!==null){if(d.equipment.id!==d.objectId)throw new RangeError('coil performance identity mismatch');evaluateCoolingPerformancePoint({equipment:d.equipment,demandKW:0,ambientC:0});}
  result.set(d.objectId,d);
 }return result;
}
// q is kg per one-hour interval. mean(q) is from that SAME trial moisture balance.
export function selectNeutralCoilRemoval({device:d,requestedKg,mean,temperatureC:t,pressurePa:p,ambientC,source,weatherSource}){
 if(!d)return {blocked:'missing-device-binding'};
 const off={removedKg:0,coilTemperatureC:null,coolingKW:0,reheatKW:0,waterResidualKg:0,energyResidualW:0,unitElectricKWh:0,reheatElectricKWh:0,auxiliaryElectricKWh:d.offKW,totalElectricKWh:d.offKW};
 if(requestedKg===0)return {...off,status:'off'};
 if([d.dryAirKgS,d.minimumCoilTemperatureC,d.maximumReheatKW,d.equipment,ambientC].some(v=>v===null))return {blocked:'missing-coil-capacity-condition'};
 const cap=evaluateCoolingPerformancePoint({equipment:d.equipment,demandKW:0,ambientC}).capacityKW;
 if(cap===null)return {blocked:'coil-temperature-not-covered'};
 const rh=w=>p*w/(.621945+w)/saturationPressurePa(t);
 function trial(q){
  if(q===0)return off;
  const wi=mean(q),wo=wi-q/(3600*d.dryAirKgS);
  if(wo<0||wi<0||rh(wi)>1||d.minimumCoilTemperatureC>t)return null;
  const v=solveSupplyAirDehumidificationReheat({basis:'ideal-full-contact-cooling-sensible-reheat',pressurePa:p,inlet:{temperatureC:t,relativeHumidity:rh(wi),dryAirKgS:d.dryAirKgS,sources:{temperatureC:source,relativeHumidity:source,dryAirKgS:d.source}},target:{temperatureC:t,minimumRelativeHumidity:0,maximumRelativeHumidity:rh(wo),source},minimumCoilTemperatureC:d.minimumCoilTemperatureC,sources:{pressurePa:weatherSource,minimumCoilTemperatureC:d.source}});
  if(v.status!=='calculated-given-inputs'||!v.balanced||Math.abs(v.condensateKgS*3600-q)>1e-8*Math.max(1,q)||v.coolingW/1000>cap||v.reheatW/1000>d.maximumReheatKW)return null;
  const perf=evaluateCoolingPerformancePoint({equipment:d.equipment,demandKW:v.coolingW/1000,ambientC});
  const reheat=d.reheatEfficiency===null?null:v.reheatW/1000/d.reheatEfficiency,unit=perf.electricInputKW,aux=d.runningAuxiliaryKW;
  return {removedKg:q,coilTemperatureC:v.coilTemperatureC,coolingKW:v.coolingW/1000,reheatKW:v.reheatW/1000,waterResidualKg:v.condensateKgS*3600-q,energyResidualW:v.energyResidualW,unitElectricKWh:unit,reheatElectricKWh:reheat,auxiliaryElectricKWh:aux,totalElectricKWh:[unit,reheat,aux].some(x=>x===null)?null:unit+reheat+aux};
 }
 const full=trial(requestedKg);if(full)return {...full,status:'requested-duty-served'};
 // Retain only explicitly feasible points; zero is an off state, not a cycling model.
 let lo=0,hi=requestedKg,best=off;
 for(let i=0;i<42&&hi-lo>1e-10;i++){const q=(lo+hi)/2,v=trial(q);if(v){lo=q;best=v;}else hi=q;}
 return {...best,status:'bounded-duty-limited'};
}
