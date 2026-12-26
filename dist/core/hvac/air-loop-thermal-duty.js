/** Thermal duty at the solved fixed-state single-fan operating point; no thermal/pressure iteration. */
import {checkJSON,plain,text,finite,hashJSON} from '../production-data.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
import {psychrometricState,mixMoistAir} from './psychrometrics.js';
import {solveSupplyAirDehumidificationReheat} from './supply-air-dehumidification-reheat.js';
const exact=(x,k,l)=>{plain(x,k,l);if(k.some(v=>!Object.hasOwn(x,v)))throw new TypeError(l+' missing fields');};
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export async function buildAirLoopThermalDuty(raw){return solveThermal(raw,false);}
/** Used only after source-bound connector preparation; validates serial states. */
export async function buildAirLoopThermalDutyWithConnectors(raw){return solveThermal(raw,true);}
async function solveThermal(raw,allowConnectors){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['loopInput','pressurePa','pressureSource','supply','returnAir','outdoor','coil'],'loop thermal duty');
 const x=raw.loopInput,p=raw.pressurePa,ps=text(raw.pressureSource,'pressure source');
 const air=a=>{exact(a,['temperatureC','relativeHumidity','source'],'air state');const s=text(a.source,'state source');return psychrometricState({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,pressurePa:p,sources:{temperatureC:s,relativeHumidity:s,pressurePa:ps}});};
 const supply=air(raw.supply),ret=air(raw.returnAir),oa=air(raw.outdoor),c=raw.coil;
 exact(c,['objectId','minimumTemperatureC','maximumCoolingW','maximumReheatW','maximumCondensateKgS','source'],'coil capacity');
 const cs=text(c.source,'coil source'),lo=finite(c.minimumTemperatureC,'minimum coil temperature',0,60),cap=finite(c.maximumCoolingW,'cooling capacity',0,1e12),heat=finite(c.maximumReheatW,'reheat capacity',0,1e12),water=finite(c.maximumCondensateKgS,'condensate capacity',0,1e4);
 const coilIndex=x.internal.findIndex(a=>a.objectId===c.objectId),elements=new Map(x.project.bim.elements.map(e=>[e.id,e]));
 if(coilIndex<0||elements.get(c.objectId)?.category!=='equipment'||(!allowConnectors&&x.internal.length!==1)||x.internal.some((a,i)=>i!==coilIndex&&elements.get(a.objectId)?.category!=='duct'))throw new RangeError('one explicit lumped internal coil equipment required');
 const coil=x.internal[coilIndex],upstream=x.internal.slice(0,coilIndex+1),downstream=x.internal.slice(coilIndex+1);
 const state=(g,a)=>{if(g.some(v=>!close(v.specificVolumeM3PerKgDryAir,a.specificVolumeM3PerKgDryAir)))throw new RangeError('thermal and pressure air states disagree');};
 state([x.fan,...x.commonSupply,...x.rooms.flatMap(r=>r.supply)],supply);state([...x.commonReturn,...x.recirculation,...x.exhaust,...x.rooms.flatMap(r=>r.return)],ret);state(x.outdoor,oa);state(downstream,supply);
 if(!close(x.fan.humidityRatio,supply.humidityRatio))throw new RangeError('fan humidity differs from thermal supply');
 const loop=await buildSingleFanAirLoop(x),r=loop.results,issues=[...loop.issues],issue=(id,message)=>issues.push({id,severity:'error',message});
 let duty=null;
 if(r.conserved&&r.totalDryAirKgS>0){
  const m=r.totalDryAirKgS,mo=r.outdoorDryAirKgS,mr=r.recirculatedDryAirKgS;
  const stream=(a,m)=>({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,dryAirKgS:m,sources:{temperatureC:a.sources.temperatureC,relativeHumidity:a.sources.relativeHumidity,dryAirKgS:'recomputed single-fan operating point'}});
  try{
   const mixed=mixMoistAir({pressurePa:p,streams:[stream(oa,mo),stream(ret,mr)],sources:{pressurePa:ps}});
   state(upstream,mixed.outlet);
   const thermal=solveSupplyAirDehumidificationReheat({basis:'ideal-full-contact-cooling-sensible-reheat',pressurePa:p,inlet:stream({...mixed.outlet,sources:{temperatureC:'solved mass-weighted mixed state',relativeHumidity:'solved water balance'}},m),target:{temperatureC:supply.temperatureC,minimumRelativeHumidity:Math.max(0,supply.relativeHumidity-1e-10),maximumRelativeHumidity:Math.min(1,supply.relativeHumidity+1e-10),source:raw.supply.source},minimumCoilTemperatureC:lo,sources:{pressurePa:ps,minimumCoilTemperatureC:cs}});
   const matches=thermal.status==='calculated-given-inputs'&&thermal.balanced&&Math.abs(thermal.supply.humidityRatio-supply.humidityRatio)<=1e-9&&close(thermal.supply.temperatureC,supply.temperatureC);
   const balanced=close(mo+mr,m)&&close(mixed.waterResidualKgS,0)&&Math.abs(mixed.energyResidualW)<=1e-10*Math.max(1,m*Math.abs(mixed.outlet.enthalpyJPerKgDryAir));
   const capacityPassed=matches&&balanced&&thermal.coolingW<=cap&&thermal.reheatW<=heat&&thermal.condensateKgS<=water;
   duty={coilObjectId:c.objectId,coilObjectSHA256:coil.objectSHA256,source:cs,totalDryAirKgS:m,outdoorDryAirKgS:mo,recirculatedDryAirKgS:mr,outdoorFraction:mo/m,mixed,thermal,matches,balanced,capacityPassed};
   if(!capacityPassed)issue('thermal-duty','Target state, balance or supplied capacity not demonstrated.');
  }catch(e){if(!(e instanceof RangeError))throw e;issue('thermal-process',e.message);}
 }else issue('unresolved-flow','No conserved positive operating point.');
 const table={id:'air-loop-thermal-duty',title:'Thermal duty at solved air-loop operating point',columns:[{key:'coilObjectId',label:'Coil'},{key:'outdoorFraction',label:'Outdoor dry-air fraction'},{key:'coolingW',label:'Cooling',unit:'W'},{key:'reheatW',label:'Reheat',unit:'W'},{key:'condensateKgS',label:'Condensate',unit:'kg/s'},{key:'capacityPassed',label:'Capacity passed'},{key:'source',label:'Source'}],rows:duty?[{coilObjectId:c.objectId,outdoorFraction:duty.outdoorFraction,coolingW:duty.thermal.coolingW,reheatW:duty.thermal.reheatW,condensateKgS:duty.thermal.condensateKgS,capacityPassed:duty.capacityPassed,source:cs}]:[]};
 return {...loop,toolId:'hvac.air-loop-thermal-duty.bim',status:issues.length?'requires-correction':'calculated',issues,results:{...r,association:{...r.association,loopInputSHA256:r.association.inputSHA256,inputSHA256:await hashJSON(raw)},thermalDuty:duty},tables:[...loop.tables,table],limitations:[...loop.limitations,'Ideal mixing and full-contact cooling/reheat at solved fixed-state flow; one lumped coil resistance at mixed inlet volume; any explicit serial upstream/downstream ducts use their respective air states. No physical port verification, fan heat, thermal feedback iteration, manufacturer qualification or annual energy.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
