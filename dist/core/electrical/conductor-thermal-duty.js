/** Bounded adiabatic conductor-duty screen over a sourced clearing-time envelope.
 * No tabulated material defaults, current-limiting data, or code compliance claim. */
const num=(v,lo,hi,p)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError(p+' out of range');return v;};
const txt=(v,p)=>{if(typeof v!=='string'||!v.trim()||v.length>2000)throw new TypeError(p+' source or text required');return v.trim();};
function obj(v,keys,p){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(p+' must be plain object');for(const k of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||!keys.includes(k)||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError(p+' invalid property '+String(k));}return v;}
const check=(actual,limit,source)=>({actual,limit,source,status:actual<=limit?'pass':'fail'});
export function checkConductorThermalDuty(raw){
  obj(raw,['circuitId','conductor','faultRange','device','rmsUpperBound'],'input');
  const c=obj(raw.conductor,['id','material','insulation','sectionMM2','kASqrtSPerMM2','initialTemperatureC','finalTemperatureC','maxAdiabaticDurationS','source'],'conductor');
  const initialTemperatureC=num(c.initialTemperatureC,-100,300,'initial temperature');
  const conductor={id:txt(c.id,'conductor id'),material:txt(c.material,'material'),insulation:txt(c.insulation,'insulation'),sectionMM2:num(c.sectionMM2,.001,1e5,'section'),kASqrtSPerMM2:num(c.kASqrtSPerMM2,.001,1e5,'k'),initialTemperatureC,finalTemperatureC:num(c.finalTemperatureC,initialTemperatureC+1e-6,1000,'final temperature'),maxAdiabaticDurationS:num(c.maxAdiabaticDurationS,1e-6,10,'explicit adiabatic duration (model limited to 10 s)'),source:txt(c.source,'conductor data')};
  const f=obj(raw.faultRange,['minimumCurrentA','maximumCurrentA','installationMaximumCurrentA','source','installationSource'],'fault range');
  const minimumCurrentA=num(f.minimumCurrentA,1e-3,1e8,'minimum current');
  const faultRange={minimumCurrentA,maximumCurrentA:num(f.maximumCurrentA,minimumCurrentA,1e8,'maximum current'),installationMaximumCurrentA:num(f.installationMaximumCurrentA,1e-3,1e8,'installation fault current'),source:txt(f.source,'fault current range'),installationSource:txt(f.installationSource,'installation current')};
  const b=obj(raw.rmsUpperBound,['factor','source'],'RMS upper bound');
  const rmsUpperBound={factor:num(b.factor,1,100,'RMS upper-bound factor'),source:txt(b.source,'RMS upper-bound basis')};
  const d=obj(raw.device,['id','basis','breakingCapacityA','maximumClearingTimeS','points','source','limitSource'],'device');
  if(d.basis!=='non-current-limiting-time-delay')throw new TypeError('only non-current-limiting time-delay devices supported');
  if(!Array.isArray(d.points)||d.points.length<2||d.points.length>100)throw new TypeError('2–100 curve points required');
  const points=[];
  for(let i=0;i<d.points.length;i++){
    if(!Object.hasOwn(d.points,i))throw new TypeError('sparse curve');
    const p=obj(d.points[i],['currentA','maximumClearingTimeS'],'curve point');
    const row={currentA:num(p.currentA,1e-3,1e8,'curve current'),maximumClearingTimeS:num(p.maximumClearingTimeS,1e-6,1e6,'curve time')};
    if(i&&(row.currentA<=points[i-1].currentA||row.maximumClearingTimeS>points[i-1].maximumClearingTimeS))throw new RangeError('curve currents must increase and times must not increase');
    points.push(row);
  }
  const device={id:txt(d.id,'device id'),basis:d.basis,breakingCapacityA:num(d.breakingCapacityA,1e-3,1e9,'breaking capacity'),maximumClearingTimeS:num(d.maximumClearingTimeS,1e-6,1e6,'allowed clearing time'),points,source:txt(d.source,'device data'),limitSource:txt(d.limitSource,'clearing limit')};
  const input={circuitId:txt(raw.circuitId,'circuit id'),conductor,faultRange,device,rmsUpperBound};
  const allowableI2tA2S=(conductor.kASqrtSPerMM2*conductor.sectionMM2)**2;
  const breakingCheck=check(faultRange.installationMaximumCurrentA,device.breakingCapacityA,device.source);
  const base={model:'bounded-adiabatic-rms-envelope',input,allowableI2tA2S,breakingCheck,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  if(faultRange.minimumCurrentA<points[0].currentA||faultRange.maximumCurrentA>points.at(-1).currentA)return {...base,status:'not-covered',reason:'fault-range-outside-protection-curve',candidates:[],governing:null,thermalCheck:null,clearingCheck:null,durationCheck:null};
  function at(i){const h=points.findIndex(p=>p.currentA>=i),p=points[h];if(h===0||i===p.currentA)return p.maximumClearingTimeS;const q=points[h-1],t=Math.log(i/q.currentA)/Math.log(p.currentA/q.currentA);return Math.exp(Math.log(q.maximumClearingTimeS)+t*Math.log(p.maximumClearingTimeS/q.maximumClearingTimeS));}
  const currents=[...new Set([faultRange.minimumCurrentA,...points.filter(p=>p.currentA>faultRange.minimumCurrentA&&p.currentA<faultRange.maximumCurrentA).map(p=>p.currentA),faultRange.maximumCurrentA])];
  // Each log-log segment gives I²t = constant * I^(2+slope); extrema lie at its endpoints, including flat segments.
  const candidates=currents.map(currentA=>{const maximumClearingTimeS=at(currentA),upperRmsCurrentA=currentA*rmsUpperBound.factor;return {currentA,maximumClearingTimeS,upperRmsCurrentA,upperI2tA2S:upperRmsCurrentA**2*maximumClearingTimeS};});
  const governing=candidates.reduce((a,v)=>v.upperI2tA2S>a.upperI2tA2S?v:a);
  const maximumClearingTimeS=Math.max(...candidates.map(p=>p.maximumClearingTimeS));
  const clearingCheck=check(maximumClearingTimeS,device.maximumClearingTimeS,device.limitSource);
  const durationCheck=check(maximumClearingTimeS,conductor.maxAdiabaticDurationS,conductor.source);
  const thermalCheck=durationCheck.status==='pass'?check(governing.upperI2tA2S,allowableI2tA2S,conductor.source):null;
  const requiredSectionMM2=thermalCheck?Math.sqrt(governing.upperI2tA2S)/conductor.kASqrtSPerMM2:null;
  const status=[breakingCheck,clearingCheck,durationCheck,thermalCheck].some(v=>v?.status==='fail')?'fail':'pass-given-inputs';
  return {...base,status,reason:durationCheck.status==='fail'?'outside-adiabatic-duration':status==='fail'?'specified-duty-limit-exceeded':null,candidates,governing,thermalCheck,clearingCheck,durationCheck,requiredSectionMM2,thermalUtilization:thermalCheck?governing.upperI2tA2S/allowableI2tA2S:null};
}
