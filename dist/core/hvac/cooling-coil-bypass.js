import {psychrometricState,coolMoistAir,saturationPressurePa} from './psychrometrics.js';
// Ideal adiabatic mixing of an untreated bypass and a full-contact cooled branch.
// Explicit dry-air fraction, not a fitted manufacturer coil bypass factor.
const EPS=.621945,CPDA=1006,CPV=1860,HFG=2501000,CPL=4180;
function record(x,keys){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit data fields required');}
function number(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');}
export function solveCoolingCoilBypass(raw){
  record(raw,['basis','pressurePa','inlet','contactTemperatureC','bypassFraction','sources']);
  if(raw.basis!=='ideal-full-contact-and-adiabatic-bypass')throw new TypeError('unsupported basis');
  record(raw.sources,['pressurePa','contactTemperatureC','bypassFraction']);Object.values(raw.sources).forEach(source);
  const p=number(raw.pressurePa,60000,110000),b=number(raw.bypassFraction,0,1),f=1-b;
  const i=raw.inlet;record(i,['temperatureC','relativeHumidity','dryAirKgS','sources']);record(i.sources,['temperatureC','relativeHumidity','dryAirKgS']);Object.values(i.sources).forEach(source);
  const m=number(i.dryAirKgS,1e-6,1e4),ti=number(i.temperatureC,0,60),tc=number(raw.contactTemperatureC,0,ti);
  const air=psychrometricState({temperatureC:ti,relativeHumidity:i.relativeHumidity,pressurePa:p,sources:{temperatureC:i.sources.temperatureC,relativeHumidity:i.sources.relativeHumidity,pressurePa:raw.sources.pressurePa}});
  // Evaluate the contact process per kg dry air, then scale by actual branch flow.
  // The existing branch solver's nonzero mass bound must not reject tiny fractions.
  const c=f===0?null:coolMoistAir({pressurePa:p,inlet:{...i,dryAirKgS:1},outletTemperatureC:tc,sources:{pressurePa:raw.sources.pressurePa,outletTemperatureC:raw.sources.contactTemperatureC}});
  const w0=air.humidityRatio,wc=c?.outlet.humidityRatio??w0;
  const condensateKgS=m*f*(w0-wc),w=w0-f*(w0-wc);
  const ci=CPDA+CPV*w0,cc=CPDA+CPV*wc;
  const t=b===1?ti:b===0?tc:tc+(ti-tc)*(b*ci)/(b*ci+f*cc);
  const rh=(p*w/(EPS+w))/saturationPressurePa(t);
  const coolingW=m*f*(c?.coolingW??0),condensateEnthalpyW=condensateKgS*CPL*tc;
  const waterResidualKgS=m*(w0-w)-condensateKgS;
  // Independent air enthalpy ledger, retaining the condensate energy at contact T.
  const energyResidualW=m*(air.enthalpyJPerKgDryAir-(CPDA*t+w*(HFG+CPV*t)))-condensateEnthalpyW-coolingW;
  const balanced=Math.abs(waterResidualKgS)<=1e-10*Math.max(1,m*w0,condensateKgS)&&Math.abs(energyResidualW)<=1e-10*Math.max(1,coolingW,condensateEnthalpyW);
  const mixed=b>0&&b<1&&tc<ti;
  const status=!balanced?'numerical-failure':mixed&&rh>1+1e-12?'unsupported-fog':mixed&&rh>=1-1e-12?'requires-review':'calculated';
  const usable=status==='calculated';
  const outlet=usable?(b===1?air:b===0?c.outlet:tc===ti?air:psychrometricState({temperatureC:t,relativeHumidity:rh,pressurePa:p,sources:{temperatureC:'adiabatic sensible enthalpy balance',relativeHumidity:'dry-air water balance',pressurePa:raw.sources.pressurePa}})):null;
  return {model:raw.basis,input:structuredClone(raw),inlet:air,contactOutlet:c?.outlet??null,bypassDryAirKgS:m*b,contactDryAirKgS:m*f,outlet,coolingW:usable?coolingW:null,condensateKgS:usable?condensateKgS:null,condensateEnthalpyW:usable?condensateEnthalpyW:null,waterResidualKgS,energyResidualW,balanced,status,diagnostic:usable?null:{temperatureC:t,humidityRatio:w,relativeHumidity:rh,coolingW,condensateKgS},sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
