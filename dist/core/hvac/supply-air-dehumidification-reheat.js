import {psychrometricState, coolMoistAir} from './psychrometrics.js';

// Ideal full-contact cooling, liquid condensate and sensible reheat. No fan,
// humidifier, equipment capacity or COP is implied by this thermal balance.
function fields(x,keys){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit data fields required');}
function number(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');}
const close=(a,b)=>Math.abs(a-b)<=64*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b),Number.MIN_VALUE);
export function solveSupplyAirDehumidificationReheat(raw){
  fields(raw,['basis','pressurePa','inlet','target','minimumCoilTemperatureC','sources']);
  if(raw.basis!=='ideal-full-contact-cooling-sensible-reheat')throw new TypeError('unsupported basis');
  fields(raw.inlet,['temperatureC','relativeHumidity','dryAirKgS','sources']);
  fields(raw.inlet.sources,['temperatureC','relativeHumidity','dryAirKgS']);
  fields(raw.target,['temperatureC','minimumRelativeHumidity','maximumRelativeHumidity','source']);
  fields(raw.sources,['pressurePa','minimumCoilTemperatureC']);
  const p=number(raw.pressurePa,60000,110000),i=raw.inlet,t=raw.target;
  const m=number(i.dryAirKgS,1e-6,1e4),ti=number(i.temperatureC,0,60),ts=number(t.temperatureC,0,60);
  number(i.relativeHumidity,0,1);number(t.minimumRelativeHumidity,0,1);number(t.maximumRelativeHumidity,t.minimumRelativeHumidity,1);
  const low=number(raw.minimumCoilTemperatureC,0,ti);
  [...Object.values(i.sources),...Object.values(raw.sources),t.source].forEach(source);
  const air=(temperatureC,relativeHumidity)=>psychrometricState({temperatureC,relativeHumidity,pressurePa:p,sources:{temperatureC:t.source,relativeHumidity:t.source,pressurePa:raw.sources.pressurePa}});
  const inlet=psychrometricState({temperatureC:ti,relativeHumidity:i.relativeHumidity,pressurePa:p,sources:{temperatureC:i.sources.temperatureC,relativeHumidity:i.sources.relativeHumidity,pressurePa:raw.sources.pressurePa}});
  const wmin=air(ts,t.minimumRelativeHumidity).humidityRatio,wmax=air(ts,t.maximumRelativeHumidity).humidityRatio;
  const sat=x=>air(x,1).humidityRatio;
  const base={model:raw.basis,input:structuredClone(raw),inlet,minimumHumidityRatio:wmin,maximumHumidityRatio:wmax,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const block=(reason,diagnostic={})=>({...base,status:'requires-correction',reason,diagnostic,coilTemperatureC:null,supply:null,coolingW:null,reheatW:null,condensateKgS:null,netAirEnthalpyReductionW:null});
  if(inlet.humidityRatio<wmin&&!close(inlet.humidityRatio,wmin))return block('humidification-required');
  let hi=Math.min(ti,ts),lo=low;
  if(hi<lo)return block('minimum-coil-temperature');
  // Select highest feasible contact temperature. Bisection always retains the
  // feasible lower endpoint; no extrapolation below the liquid-water domain.
  if(Math.min(inlet.humidityRatio,sat(hi))>wmax){
    if(sat(lo)>wmax)return block('minimum-coil-temperature');
    for(let j=0;j<80;j++){const mid=lo+(hi-lo)/2;if(mid===lo||mid===hi)break;if(sat(mid)<=wmax)lo=mid;else hi=mid;}
    hi=lo;
  }
  const coil=coolMoistAir({pressurePa:p,inlet:i,outletTemperatureC:hi,sources:{pressurePa:raw.sources.pressurePa,outletTemperatureC:'inverse ideal contact temperature from '+t.source.slice(0,1900)}});
  const w=coil.outlet.humidityRatio;
  if((w<wmin&&!close(w,wmin))||(w>wmax&&!close(w,wmax)))return block('humidity-band-unreachable',{coilTemperatureC:hi,humidityRatio:w});
  // The target temperature is not a humidity reset: retain coil moisture.
  const rh=(p*w/(.621945+w))/(air(ts,1).vaporPressurePa);
  if(rh>1&&!close(rh,1))return block('supersaturated-supply');
  const supply=air(ts,Math.min(rh,1)),reheatW=m*(1006+1860*w)*(ts-hi);
  const net=m*(inlet.enthalpyJPerKgDryAir-supply.enthalpyJPerKgDryAir);
  const waterResidualKgS=m*(inlet.humidityRatio-supply.humidityRatio)-coil.condensateKgS;
  const energyResidualW=net-coil.condensateEnthalpyW-coil.coolingW+reheatW;
  const balanced=Math.abs(waterResidualKgS)<=1e-10*Math.max(1,m*inlet.humidityRatio,coil.condensateKgS)&&Math.abs(energyResidualW)<=1e-10*Math.max(1,Math.abs(net),coil.coolingW,reheatW,coil.condensateEnthalpyW)&&Math.abs(coil.energyResidualW)<=1e-10*Math.max(1,coil.coolingW,coil.condensateEnthalpyW);
  if(!balanced)return block('numerical-balance',{waterResidualKgS,energyResidualW,coilResidualW:coil.energyResidualW});
  return {...base,status:'calculated-given-inputs',coilTemperatureC:hi,coil,supply,coolingW:coil.coolingW,reheatW,condensateKgS:coil.condensateKgS,condensateEnthalpyW:coil.condensateEnthalpyW,netAirEnthalpyReductionW:net,waterResidualKgS,energyResidualW,balanced};
}
