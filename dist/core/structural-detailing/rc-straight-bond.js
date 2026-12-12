// Constant effective bond stress, straight parallel circular bars only. mm, MPa, kN.
const fail=m=>{throw new RangeError(m);};
const num=(x,n,min,max)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)fail(n);return x;};
const source=(x,n)=>{if(typeof x!=='string'||!x.trim())fail(n);return x;};
const interval=(x,n)=>{if(!Array.isArray(x)||x.length!==2)fail(n);const a=num(x[0],n,-1e7,1e7),b=num(x[1],n,-1e7,1e7);if(!(b>a))fail(n);return [a,b];};
function bar(b){
 if(!b||typeof b!=='object')fail('bar');
 return {id:source(b.id,'bar id'),rangeMm:interval(b.rangeMm,'bar range'),diameterMm:num(b.diameterMm,'diameter',0.1,200),axisMm:[num(b.axisMm?.[0],'axis x',-1e7,1e7),num(b.axisMm?.[1],'axis y',-1e7,1e7)],source:source(b.source,'bar source')};
}
function limits(v){
 if(!v||typeof v!=='object')fail('limits');
 return {bondMPa:num(v.bondMPa,'bond stress',1e-6,100),steelMPa:num(v.steelMPa,'steel stress',1e-6,3000),minimumLengthMm:num(v.minimumLengthMm,'minimum length',0,1e7),source:source(v.source,'reviewed limit source')};
}
function check(b,l,length,N){
 const area=Math.PI*b.diameterMm**2/4, perimeter=Math.PI*b.diameterMm;
 const requiredLengthMm=Math.max(l.minimumLengthMm,N*1000/(perimeter*l.bondMPa));
 const bondCapacityKN=perimeter*l.bondMPa*length/1000,steelCapacityKN=area*l.steelMPa/1000;
 return {barId:b.id,availableLengthMm:length,requiredLengthMm,bondCapacityKN,steelCapacityKN,capacityKN:Math.min(bondCapacityKN,steelCapacityKN),steelStressMPa:N*1000/area,lengthPass:length>=requiredLengthMm,steelPass:N<=steelCapacityKN,pass:length>=requiredLengthMm&&N<=steelCapacityKN};
}
export function checkRcStraightBond(input){
 if(!input||typeof input!=='object')fail('input');
 const mode=input.mode,N=num(input.forceKN,'force magnitude',0,1e9),concrete=interval(input.concreteRangeMm,'effective concrete range');
 const basis=source(input.basis,'geometry and demand source'),a=bar(input.bar),la=limits(input.limits);
 let effectiveRangeMm,checks,clearSpacingMm=null,spacingPass=null;
 if(mode==='anchorage'){
  const s=num(input.loadedStationMm,'loaded station',-1e7,1e7),d=input.direction;
  if(d!==1&&d!==-1)fail('direction');
  if(s<a.rangeMm[0]||s>a.rangeMm[1]||s<concrete[0]||s>concrete[1])fail('loaded station outside effective bar/concrete');
  effectiveRangeMm=d===1?[s,Math.min(a.rangeMm[1],concrete[1])]:[Math.max(a.rangeMm[0],concrete[0]),s];
  checks=[check(a,la,effectiveRangeMm[1]-effectiveRangeMm[0],N)];
 }else if(mode==='lap'){
  const b=bar(input.otherBar),lb=limits(input.otherLimits);
  if(a.id===b.id)fail('duplicate bar');
  const max=num(input.maximumClearSpacingMm,'maximum clear spacing',0,1e7),min=num(input.minimumClearSpacingMm,'minimum clear spacing',0,max);
  source(input.spacingSource,'spacing source');
  clearSpacingMm=Math.hypot(a.axisMm[0]-b.axisMm[0],a.axisMm[1]-b.axisMm[1])-(a.diameterMm+b.diameterMm)/2;
  if(clearSpacingMm<0)fail('overlapping bar cross sections');
  spacingPass=clearSpacingMm>=min&&clearSpacingMm<=max;
  const lo=Math.max(a.rangeMm[0],b.rangeMm[0],concrete[0]),hi=Math.min(a.rangeMm[1],b.rangeMm[1],concrete[1]);
  const length=Math.max(0,hi-lo);effectiveRangeMm=length>0?[lo,hi]:null;
  checks=[check(a,la,length,N),check(b,lb,length,N)];
 }else fail('mode');
 return {mode,basis,forceKN:N,effectiveRangeMm,checks,clearSpacingMm,spacingPass,pass:checks.every(x=>x.pass&&x.availableLengthMm>0)&&spacingPass!==false,scope:'straight uniform effective bond; supplied limits only',regulatoryComplianceChecked:false,engineeringApproved:false};
}
