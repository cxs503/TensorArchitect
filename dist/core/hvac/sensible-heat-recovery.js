import {psychrometricState,saturationPressurePa} from './psychrometrics.js';

// Counterflow, constant UA and heat capacities, no mass exchange or condensation.
function fields(x,ks){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit data fields required');}
function num(x,a,b){if(typeof x!=='number'||!Number.isFinite(x)||x<a||x>b)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');}
export function solveSensibleHeatRecovery(raw){
  fields(raw,['basis','supply','exhaust','uaWK','uaSource']);
  if(raw.basis!=='counterflow-sensible-no-mass-transfer')throw new TypeError('unsupported basis');
  const UA=num(raw.uaWK,0,1e8);source(raw.uaSource);
  function stream(x){
    fields(x,['temperatureC','relativeHumidity','pressurePa','dryAirKgS','source']);source(x.source);
    const m=num(x.dryAirKgS,1e-6,1e4);
    const air=psychrometricState({temperatureC:x.temperatureC,relativeHumidity:x.relativeHumidity,pressurePa:x.pressurePa,sources:{temperatureC:x.source,relativeHumidity:x.source,pressurePa:x.source}});
    return {air,m,C:m*(1006+1860*air.humidityRatio)};
  }
  const s=stream(raw.supply),e=stream(raw.exhaust),c=Math.min(s.C,e.C),cr=c/Math.max(s.C,e.C),ntu=UA/c;
  // expm1 and the exact equal-capacity limit avoid cancellation at Cr≈1.
  const d=1-cr,oneMinusExp=-Math.expm1(-ntu*d);
  const effectiveness=UA===0?0:d===0?ntu/(1+ntu):oneMinusExp/(d+cr*oneMinusExp);
  const heatToSupplyW=effectiveness*c*(e.air.temperatureC-s.air.temperatureC);
  const lo=Math.min(s.air.temperatureC,e.air.temperatureC),hi=Math.max(s.air.temperatureC,e.air.temperatureC);
  // Roundoff at a limiting effectiveness of one must not leave the inlet hull.
  const hull=t=>Math.max(lo,Math.min(hi,t));
  const ts=hull(s.air.temperatureC+heatToSupplyW/s.C),te=hull(e.air.temperatureC-heatToSupplyW/e.C);
  const margin=(x,t)=>1-x.air.vaporPressurePa/saturationPressurePa(Math.min(x.air.temperatureC,t));
  const margins={supply:margin(s,ts),exhaust:margin(e,te)};
  // Temperatures are monotone along the exchanger in this model; coldest
  // bulk temperature bounds saturation. This does NOT certify wall dryness.
  const minMargin=Math.min(margins.supply,margins.exhaust);
  const residual=s.C*(ts-s.air.temperatureC)+e.C*(te-e.air.temperatureC);
  const scale=1e-10*Math.max(1,Math.abs(heatToSupplyW));
  const balanced=Math.abs(residual)<=scale&&Math.abs(s.C*(ts-s.air.temperatureC)-heatToSupplyW)<=scale&&Math.abs(e.C*(te-e.air.temperatureC)+heatToSupplyW)<=scale;
  const status=!balanced?'numerical-failure':minMargin< -1e-12?'unsupported-condensation':minMargin<=1e-12?'requires-review':'pass-given-inputs';
  const out=(x,t)=>({temperatureC:t,humidityRatio:x.air.humidityRatio,relativeHumidity:x.air.vaporPressurePa/saturationPressurePa(t),dryAirKgS:x.m,pressurePa:x.air.pressurePa});
  const valid=status==='pass-given-inputs';
  return {model:raw.basis,input:structuredClone(raw),status,balanced,heatToSupplyW:valid?heatToSupplyW:null,supplyOutlet:valid?out(s,ts):null,exhaustOutlet:valid?out(e,te):null,diagnostics:{effectiveness,ntu,capacityRatio:cr,bulkSaturationMargins:margins,dryModelHeatToSupplyW:heatToSupplyW,dryModelSupplyC:ts,dryModelExhaustC:te,energyResidualW:residual,waterResidualKgS:0},wallCondensationChecked:false,fanEnergyChecked:false,annualSavingsVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
