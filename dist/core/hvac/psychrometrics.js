/** Bounded ideal humid-air processes; SI, per kg dry air, liquid water above freezing. */
// Alduchov–Eskridge Magnus equation; constant heat capacities, no moist-air enhancement.
const VERSION='1.0.0',EPS=.621945,CPDA=1006,CPV=1860,HFG=2501000,CPL=4180;
function exact(value,keys,label){
  if(!value||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(`${label}: plain record required`);
  const d=Object.getOwnPropertyDescriptors(value);
  if(Reflect.ownKeys(d).length!==keys.length||keys.some(k=>!Object.hasOwn(d,k)||!Object.hasOwn(d[k],'value')))throw new TypeError(`${label}: exact data fields required`);
  return Object.fromEntries(keys.map(k=>[k,d[k].value]));
}
function finite(x,lo,hi,label){
  if(!Number.isFinite(x)||x<lo||x>hi)throw new RangeError(`${label}: range [${lo},${hi}]`);
  return x;
}
function sources(v,keys){
  const s=exact(v,keys,'sources');
  for(const k of keys)if(typeof s[k]!=='string'||!s[k].trim()||s[k].length>2000)throw new TypeError(`${k}: source required`);
  return s;
}
export function saturationPressurePa(temperatureC){
  const t=finite(temperatureC,0,60,'temperatureC');
  return 610.94*Math.exp(17.625*t/(243.04+t));
}
function saturationRatio(t,p){
  const s=saturationPressurePa(t);
  return EPS*s/(p-s);
}
function enthalpy(t,w){return CPDA*t+w*(HFG+CPV*t);}
function state(t,w,p){
  finite(t,0,60,'temperatureC');finite(p,60000,110000,'pressurePa');
  finite(w,0,1,'humidityRatio');
  const ws=saturationRatio(t,p);
  if(w>ws*(1+1e-12))throw new RangeError('supersaturation outside single-phase air model');
  const vaporPressurePa=p*w/(EPS+w);
  const rh=vaporPressurePa/saturationPressurePa(t);
  let dewPointC=null,dewPointStatus='below-liquid-water-range';
  if(w===0)dewPointStatus='dry';
  else if(vaporPressurePa>=610.94){
    const l=Math.log(vaporPressurePa/610.94);
    dewPointC=243.04*l/(17.625-l);dewPointStatus='solved';
  }
  return {temperatureC:t,humidityRatio:w,pressurePa:p,vaporPressurePa,relativeHumidity:rh,dewPointC,dewPointStatus,enthalpyJPerKgDryAir:enthalpy(t,w),specificVolumeM3PerKgDryAir:287.055*(t+273.15)*(1+w/EPS)/p};
}
export function psychrometricState(raw){
  const a=exact(raw,['temperatureC','relativeHumidity','pressurePa','sources'],'state');
  const t=finite(a.temperatureC,0,60,'temperatureC'),p=finite(a.pressurePa,60000,110000,'pressurePa'),rh=finite(a.relativeHumidity,0,1,'relativeHumidity');
  const s=sources(a.sources,['temperatureC','relativeHumidity','pressurePa']);
  const pv=rh*saturationPressurePa(t);
  return {...state(t,EPS*pv/(p-pv),p),sources:s};
}
function stream(raw,p){
  const a=exact(raw,['temperatureC','relativeHumidity','dryAirKgS','sources'],'stream');
  const s=sources(a.sources,['temperatureC','relativeHumidity','dryAirKgS']);
  const air=psychrometricState({temperatureC:a.temperatureC,relativeHumidity:a.relativeHumidity,pressurePa:p,sources:{temperatureC:s.temperatureC,relativeHumidity:s.relativeHumidity,pressurePa:'common explicit process pressure'}});
  return {air,dryAirKgS:finite(a.dryAirKgS,1e-6,1e4,'dryAirKgS'),sources:s};
}
export function mixMoistAir(raw){
  const a=exact(raw,['pressurePa','streams','sources'],'mix');
  const p=finite(a.pressurePa,60000,110000,'pressurePa'),s=sources(a.sources,['pressurePa']);
  if(!Array.isArray(a.streams)||a.streams.length<2||a.streams.length>100)throw new RangeError('2–100 streams required');
  const inlet=a.streams.map(x=>stream(x,p));
  const m=inlet.reduce((v,x)=>v+x.dryAirKgS,0);
  const water=inlet.reduce((v,x)=>v+x.dryAirKgS*x.air.humidityRatio,0);
  const energy=inlet.reduce((v,x)=>v+x.dryAirKgS*x.air.enthalpyJPerKgDryAir,0);
  const w=water/m;
  // Eliminate the latent enthalpy term analytically rather than subtracting
  // two large nearly equal terms. Positive sensible-heat weights make the
  // mixed temperature a convex combination of the validated inlet states.
  const lo=Math.min(...inlet.map(x=>x.air.temperatureC)),hi=Math.max(...inlet.map(x=>x.air.temperatureC));
  let weight=0,weightedFraction=0;
  for(const x of inlet){
    const c=x.dryAirKgS*(CPDA+CPV*x.air.humidityRatio);
    weight+=c;
    if(hi!==lo)weightedFraction+=c*((x.air.temperatureC-lo)/(hi-lo));
  }
  const fraction=weightedFraction/weight;
  if(!Number.isFinite(fraction)||fraction<0||fraction>1)throw new RangeError('Invalid sensible mixing weights');
  // Only constrain the final arithmetic to the already validated inlet hull.
  // No raw temperature or relative-humidity bound is relaxed.
  const t=hi===lo?lo:Math.min(hi,Math.max(lo,lo+(hi-lo)*fraction));
  const outlet=state(t,w,p);
  return {version:VERSION,method:'adiabatic-dry-air-mass-mixing',inlet,outlet,dryAirKgS:m,sources:s,waterResidualKgS:water-m*w,energyResidualW:energy-m*outlet.enthalpyJPerKgDryAir,engineeringApproval:false};
}
export function coolMoistAir(raw){
  const a=exact(raw,['pressurePa','inlet','outletTemperatureC','sources'],'cool');
  const p=finite(a.pressurePa,60000,110000,'pressurePa'),s=sources(a.sources,['pressurePa','outletTemperatureC']);
  const inlet=stream(a.inlet,p),i=inlet.air,m=inlet.dryAirKgS,t=finite(a.outletTemperatureC,0,i.temperatureC,'outletTemperatureC');
  const w=Math.min(i.humidityRatio,saturationRatio(t,p)),outlet=state(t,w,p);
  const condensateKgS=m*(i.humidityRatio-w);
  const condensateEnthalpyW=condensateKgS*CPL*t;
  const sensibleCoolingW=m*(CPDA+i.humidityRatio*CPV)*(i.temperatureC-t);
  const condensationCoolingW=condensateKgS*(HFG+CPV*t-CPL*t);
  const coolingW=sensibleCoolingW+condensationCoolingW;
  return {version:VERSION,method:'ideal-full-contact-cooling-with-liquid-condensate',inlet,outlet,dryAirKgS:m,condensateKgS,condensateEnthalpyW,sensibleCoolingW,condensationCoolingW,coolingW,waterResidualKgS:m*i.humidityRatio-m*w-condensateKgS,energyResidualW:m*(i.enthalpyJPerKgDryAir-outlet.enthalpyJPerKgDryAir)-condensateEnthalpyW-coolingW,sources:s,engineeringApproval:false,limitations:['Idealized leaving temperature, no coil bypass, frost, fan, compressor, equipment capacity or regulatory acceptance.','Constant heat capacities; liquid condensate leaves at outlet temperature.']};
}
