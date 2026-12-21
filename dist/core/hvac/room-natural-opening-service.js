/** WP-012. Sourced operable windows and one design-condition natural ventilation screening. */
import {psychrometricState} from './psychrometrics.js';
export function assessNaturalOpeningService(context,request) {
 const {windows,inventoryComplete,geometryConfirmed,conditionId,period,indoorC,outdoorC,minimumOutdoorM3S,indoorRelativeHumidity}=context;
 const num=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
 const sourced=x=>x?.confirmed===true&&typeof x.source==='string'&&x.source.trim().length>0&&x.source.length<=500&&!/[\x00-\x1f\x7f]/.test(x.source);
 const same=x=>conditionId!=null&&period!=null&&x?.conditionId===conditionId&&x?.period===period;
 const near=(a,b)=>num(a,0,1e5)&&num(b,0,1e5)&&Math.abs(a-b)<=1e-8;
 const fields=(x,keys,name)=>{if(x==null)return {};if(typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))throw new TypeError('invalid '+name+' fields');return x;};
 const r=fields(request,['confirmed','source','strategy','conditionId','period','windows','flow','directExchange'],'ventilation');
 const issues=[];
 const issue=(objectId,field,code,owner='HVAC')=>issues.push({objectId,field,code,owner});
 const conceptual=['natural','mixed','mechanical'].includes(r.strategy)&&typeof r.source==='string'&&r.source.trim().length>0&&r.source.length<=500&&!/[\x00-\x1f\x7f]/.test(r.source);
 const strategy=sourced(r)&&same(r)&&conceptual?r.strategy:null;
 const strategyEvidence=conceptual?{strategy:r.strategy,source:r.source,confirmed:r.confirmed===true,conditionId:typeof r.conditionId==='string'?r.conditionId:null,period:typeof r.period==='string'?r.period:null,conditionMatches:same(r),geometryConfirmed:geometryConfirmed===true}:null;
 if(strategy===null)issue(null,'ventilation.strategy','missing-or-unconfirmed');
 if(!Array.isArray(windows)||new Set(windows.map(w=>w.openingId)).size!==windows.length)throw new TypeError('invalid hosted window inventory');
 const current=new Map(windows.map(w=>[w.openingId,w]));
 const records=r.windows??[];
 if(!Array.isArray(records)||records.length>300)throw new RangeError('ventilation window evidence limit');
 const indexed=new Map();
 for(const entry of records){
  fields(entry,['openingId','geometry','operation'],'window evidence');
  if(!current.has(entry.openingId)||indexed.has(entry.openingId))throw new RangeError('foreign or duplicate ventilation opening');
  indexed.set(entry.openingId,entry);
 }
 const apertures=windows.map(w=>{
  const e=indexed.get(w.openingId),g=fields(e?.geometry,['confirmed','source','widthM','heightM','operableSashCount','clearAreaM2','openingLimitFraction','effectiveOpeningMethod'],'sash geometry');
  const o=fields(e?.operation,['confirmed','source','conditionId','period','openingFraction'],'sash operation');
  let count=null,clear=null,fraction=null,effective=null,limit=null,method=null;
  if(!geometryConfirmed||!num(w.widthM,Number.MIN_VALUE,1e4)||!num(w.heightM,Number.MIN_VALUE,1e4))issue(w.openingId,'ventilation.geometry','missing-current-opening-dimensions','architecture');
  else if(!sourced(g))issue(w.openingId,'ventilation.geometry','unconfirmed-operable-sash','architecture');
  else if(!near(g.widthM,w.widthM)||!near(g.heightM,w.heightM))issue(w.openingId,'ventilation.geometry','stale-opening-dimensions','architecture');
  else if(!Number.isInteger(g.operableSashCount)||!num(g.operableSashCount,0,1000))issue(w.openingId,'ventilation.operableSashCount','missing-or-invalid','architecture');
  else {
   count=g.operableSashCount;
   // Geometric clear area is the available aperture before operation; a closed or limited sash uses a zero fraction.
   if(num(g.clearAreaM2,0,w.widthM*w.heightM)&&(count===0?g.clearAreaM2===0:g.clearAreaM2>0))clear=g.clearAreaM2;
   else issue(w.openingId,'ventilation.clearAreaM2','missing-or-invalid','architecture');
  }
  if(count!==null&&count>0){
   if(num(g.openingLimitFraction,0,1))limit=g.openingLimitFraction;
   else issue(w.openingId,'ventilation.openingLimitFraction','missing-or-invalid-opening-limit','architecture');
   if(g.effectiveOpeningMethod==='clear-area-times-opening-fraction')method=g.effectiveOpeningMethod;
   else issue(w.openingId,'ventilation.effectiveOpeningMethod','missing-or-unsupported-effective-opening-method','architecture');
  }
  if(count===0&&clear===0){
   // A current sourced operation contradicting fixed geometry is not a confirmed zero.
   if(sourced(o)&&same(o)){
    if(num(o.openingFraction,0,1))fraction=o.openingFraction;
    if(fraction!==0)issue(w.openingId,'ventilation.operation','fixed-sash-operation-conflict','operator');
    else effective=0;
   }else effective=0;
  }
  else if(sourced(o)&&same(o)&&num(o.openingFraction,0,1)){
   fraction=o.openingFraction;
   if(limit!==null&&fraction>limit)issue(w.openingId,'ventilation.operation','opening-fraction-exceeds-confirmed-limit','operator');
   else if(clear!==null&&limit!==null&&method!==null)effective=clear*fraction;
  }else issue(w.openingId,'ventilation.operation','missing-or-unconfirmed-opening-fraction','operator');
  if(strategy===null)effective=null;
  return {openingId:w.openingId,widthM:w.widthM??null,heightM:w.heightM??null,operableSashCount:count,clearAreaM2:clear,openingFraction:fraction,openingLimitFraction:limit,effectiveOpeningMethod:method,effectiveOpeningAreaM2:effective,geometrySource:count===null?null:g.source,operationSource:fraction===null?null:o.source};
 });
 const complete=inventoryComplete===true&&geometryConfirmed===true;
 if(!complete)issue(null,'ventilation.inventory','unconfirmed-exterior-window-inventory','architecture');
 const total=k=>complete&&apertures.every(a=>a[k]!==null)?apertures.reduce((s,a)=>s+a[k],0):null;
 const effectiveOpeningAreaM2=strategy===null?null:total('effectiveOpeningAreaM2'),operableSashCount=total('operableSashCount'),clearAreaM2=total('clearAreaM2');
 let windFlowM3S=null,stackFlowM3S=null,naturalFlowM3S=null;
 const f=fields(r.flow,['confirmed','source','conditionId','period','basis','windSpeedMS','windEffectiveness','dischargeCoefficient','neutralHeightM'],'natural flow');
 if(strategy==='natural'||strategy==='mixed'){
  if(effectiveOpeningAreaM2===0)windFlowM3S=stackFlowM3S=naturalFlowM3S=0;
  else if(effectiveOpeningAreaM2!==null){
   if(sourced(f)&&same(f)&&f.basis==='single-zone-wind-stack-screening'&&num(f.windSpeedMS,0,100)&&num(f.windEffectiveness,0,1)&&num(f.dischargeCoefficient,0,1)&&num(f.neutralHeightM,0,1000)&&num(indoorC,-80,80)&&num(outdoorC,-80,80)){
    windFlowM3S=f.windEffectiveness*effectiveOpeningAreaM2*f.windSpeedMS;
    stackFlowM3S=f.dischargeCoefficient*effectiveOpeningAreaM2*Math.sqrt(2*9.80665*f.neutralHeightM*Math.abs(indoorC-outdoorC)/(indoorC+273.15));
    naturalFlowM3S=Math.hypot(windFlowM3S,stackFlowM3S);
   }else issue(null,'ventilation.flow','missing-or-unconfirmed-wind-stack-boundary');
  }
 }
 const knownMinimum=num(minimumOutdoorM3S,0,1e6)?minimumOutdoorM3S:null;
 if(strategy==='natural'&&naturalFlowM3S!==null&&knownMinimum!==null&&naturalFlowM3S<knownMinimum)issue(null,'ventilation.flow','window-screening-shortfall');
 const directExchange=Object.hasOwn(r,'directExchange')?assessDirectExchange(r.directExchange):null;
 return {strategy,strategyEvidence,strategySource:strategy===null?null:r.source,outdoorAirCreditM3S:null,thermalLoadCreditW:null,directExchange,conditionId:conditionId??null,period:period??null,apertures,operableSashCount,clearAreaM2,effectiveOpeningAreaM2,knownEffectiveOpeningAreaM2:apertures.some(a=>a.effectiveOpeningAreaM2!==null)?apertures.reduce((s,a)=>s+(a.effectiveOpeningAreaM2??0),0):null,windFlowM3S,stackFlowM3S,naturalFlowM3S,minimumOutdoorM3S:knownMinimum,screeningShortfallM3S:naturalFlowM3S===null||knownMinimum===null?null:Math.max(0,knownMinimum-naturalFlowM3S),flowSource:naturalFlowM3S===null||effectiveOpeningAreaM2===0?null:f.source,issues,ventilationVerified:false,engineeringApproved:false,limitations:['Clear usable operable area is a source quantity, not nominal aperture area. Opening fraction is an explicitly sourced effective free-area fraction (not sash angle or travel), bounded by the confirmed geometry limit; unsupported methods and missing evidence block effective area.','Single-zone wind/stack screening only; no pressure network, cross-ventilation, air quality, regulation or installed performance proof. No credit against mechanical outdoor air or thermal load without a separate verified system strategy.','Optional direct untreated outdoor exchange uses a separate explicit mass-flow witness, not the wind/stack screening estimate.']};

 function assessDirectExchange(raw){
  const x=fields(raw,['confirmed','source','conditionId','period','basis','dryAirKgS','outdoorRelativeHumidity','pressurePa','indoorC','outdoorC','indoorRelativeHumidity','windows'],'direct outdoor exchange');
  const out={status:'blocked',source:null,dryAirKgS:null,sensibleW:null,moistureKgS:null,latentEnthalpyW:null,totalEnthalpyW:null,energyResidualW:null,moistureResidualKgS:null};
  const block=code=>{issue(null,'ventilation.directExchange',code);return out;};
  if(!['natural','mixed'].includes(strategy)||effectiveOpeningAreaM2===null||!sourced(x)||!same(x)||x.basis!=='untreated-direct-room-exchange-not-in-other-loads')return block('missing-or-unconfirmed-exchange-basis');
  if(!num(indoorC,0,60)||!num(outdoorC,-80,80)||!num(indoorRelativeHumidity,0,1)||x.indoorC!==indoorC||x.outdoorC!==outdoorC||x.indoorRelativeHumidity!==indoorRelativeHumidity)return block('stale-or-missing-exchange-temperature-humidity');
  if(!Array.isArray(x.windows)||x.windows.length!==apertures.length)return block('missing-current-window-witnesses');
  const seen=new Set();
  for(const w of x.windows){
   fields(w,['openingId','widthM','heightM','effectiveOpeningAreaM2'],'exchange window witness');
   const a=apertures.find(a=>a.openingId===w.openingId);
   if(!a||seen.has(w.openingId)||!near(w.widthM,a.widthM)||!near(w.heightM,a.heightM)||!near(w.effectiveOpeningAreaM2,a.effectiveOpeningAreaM2))return block('stale-or-duplicate-exchange-window');
   seen.add(w.openingId);
  }
  if(!num(x.dryAirKgS,0,1000)||!num(x.outdoorRelativeHumidity,0,1)||!num(indoorRelativeHumidity,0,1)||!num(x.pressurePa,60000,110000))return block('missing-or-invalid-exchange-state');
  // Explicit window-driven exchange must not silently assign positive flow to a closed aperture.
  if(effectiveOpeningAreaM2===0&&x.dryAirKgS!==0)return block('positive-exchange-with-zero-effective-opening');
  // A sourced, matched zero mass flow has exactly zero transport, even outside the air-state model range.
  // Do not evaluate or extrapolate psychrometrics; positive flow still requires a supported air state.
  if(x.dryAirKgS===0)return {status:'candidate-direct-exchange',source:x.source,dryAirKgS:0,sensibleW:0,moistureKgS:0,latentEnthalpyW:0,totalEnthalpyW:0,energyResidualW:0,moistureResidualKgS:0};
  try{
   const s={temperatureC:x.source,relativeHumidity:x.source,pressurePa:x.source};
   const i=psychrometricState({temperatureC:indoorC,relativeHumidity:indoorRelativeHumidity,pressurePa:x.pressurePa,sources:s});
   const o=psychrometricState({temperatureC:outdoorC,relativeHumidity:x.outdoorRelativeHumidity,pressurePa:x.pressurePa,sources:s});
   const m=x.dryAirKgS, sensibleW=m*(1006+1860*o.humidityRatio)*(outdoorC-indoorC),moistureKgS=m*(o.humidityRatio-i.humidityRatio),latentEnthalpyW=moistureKgS*(2501000+1860*indoorC),totalEnthalpyW=m*(o.enthalpyJPerKgDryAir-i.enthalpyJPerKgDryAir);
   return {status:'candidate-direct-exchange',source:x.source,dryAirKgS:m,sensibleW,moistureKgS,latentEnthalpyW,totalEnthalpyW,energyResidualW:totalEnthalpyW-sensibleW-latentEnthalpyW,moistureResidualKgS:m*o.humidityRatio-m*i.humidityRatio-moistureKgS};
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;return block('unsupported-exchange-air-state');}
 }
}

