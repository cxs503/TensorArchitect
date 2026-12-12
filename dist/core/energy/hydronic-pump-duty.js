/** Closed-loop interval-mean duty screening. Curve describes duty-qualified
 * regulated operation at required differential pressure, not a fixed-speed
 * head curve, affinity law, or automatic pump/network selection. SI units. */
function fields(x,ks){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==ks.length||ks.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function list(x,lo,hi){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<lo||x.length>hi||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense list required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function n(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');}
const near=(x,y)=>Math.abs(x-y)<=64*Number.EPSILON*Math.max(Math.abs(x),Math.abs(y),Number.MIN_VALUE);
export function accountHydronicPumpDuty(raw){
  fields(raw,['basis','densityKgM3','fluidSource','network','equipment','intervals']);
  if(raw.basis!=='closed-loop-regulated-explicit-duty')throw new TypeError('unsupported basis');
  const rho=n(raw.densityKgM3,500,2000);source(raw.fluidSource);
  const l=raw.network,e=raw.equipment;
  fields(l,['terminalDifferentialPa','quadraticPaPerFlowSquared','source']);
  n(l.terminalDifferentialPa,0,1e7);n(l.quadraticPaPerFlowSquared,0,1e15);source(l.source);
  fields(e,['curve','curveSource','runningAuxiliaryW','offStandbyW','availableElectricW','electricSource']);
  source(e.curveSource);source(e.electricSource);n(e.runningAuxiliaryW,0,1e8);n(e.offStandbyW,0,1e8);n(e.availableElectricW,0,1e10);
  const curve=list(e.curve,2,1000).map(p=>{fields(p,['flowM3S','maximumDifferentialPa','wireToWaterEfficiencyAtRequiredDuty']);n(p.flowM3S,1e-9,10);n(p.maximumDifferentialPa,1e-6,1e8);n(p.wireToWaterEfficiencyAtRequiredDuty,1e-6,1);return p;});
  for(let i=1;i<curve.length;i++)if(curve[i].flowM3S<=curve[i-1].flowM3S)throw new RangeError('strictly increasing flow required');
  const intervals=list(raw.intervals,1,20000).map(s=>{fields(s,['id','startS','durationS','massFlowKgS','source']);source(s.id);source(s.source);n(s.startS,0,31622400);n(s.durationS,1,31622400);if(!Number.isSafeInteger(s.startS)||!Number.isSafeInteger(s.durationS))throw new RangeError('integer seconds required');n(s.massFlowKgS,0,20000);return s;});
  let end=0;const ids=new Set();for(const s of intervals){if(ids.has(s.id)||s.startS!==end)throw new RangeError('unique contiguous interval identities required');ids.add(s.id);end+=s.durationS;n(end,1,31622400);}
  const rows=intervals.map(s=>{
    const q=s.massFlowKgS/rho,base={...s,flowM3S:q,endS:s.startS+s.durationS};
    const missing=status=>({...base,status,requiredDifferentialPa:null,availableDifferentialPa:null,hydraulicW:null,electricW:null,hydraulicWh:null,electricWh:null,lossWh:null});
    if(s.massFlowKgS===0){const w=e.offStandbyW,wh=w*s.durationS/3600;return {...base,status:w>e.availableElectricW?'electric-capacity-limited':w>0&&near(w,e.availableElectricW)?'requires-review':'served',requiredDifferentialPa:0,availableDifferentialPa:null,hydraulicW:0,electricW:w,hydraulicWh:0,electricWh:wh,lossWh:wh};}
    if(q<curve[0].flowM3S||q>curve.at(-1).flowM3S)return missing('flow-not-covered');
    const j=curve.findIndex(p=>p.flowM3S>=q),a=curve[Math.max(0,j-1)],b=curve[j];
    // Keep exact tabulated endpoints; interpolate positive values without subtracting unlike magnitudes.
    const lerp=(x,y)=>q===b.flowM3S?y:q===a.flowM3S||x===y?x:x*((b.flowM3S-q)/(b.flowM3S-a.flowM3S))+y*((q-a.flowM3S)/(b.flowM3S-a.flowM3S));
    const availableDifferentialPa=lerp(a.maximumDifferentialPa,b.maximumDifferentialPa),eff=lerp(a.wireToWaterEfficiencyAtRequiredDuty,b.wireToWaterEfficiencyAtRequiredDuty),requiredDifferentialPa=l.terminalDifferentialPa+l.quadraticPaPerFlowSquared*q*q;
    if(requiredDifferentialPa===0)return missing('zero-required-head-not-characterized');
    if(requiredDifferentialPa>availableDifferentialPa)return {...missing('pressure-capacity-limited'),requiredDifferentialPa,availableDifferentialPa};
    const hydraulicW=q*requiredDifferentialPa,electricW=hydraulicW/eff+e.runningAuxiliaryW,hydraulicWh=hydraulicW*s.durationS/3600,electricWh=electricW*s.durationS/3600,lossWh=(hydraulicW*(1-eff)/eff+e.runningAuxiliaryW)*s.durationS/3600;
    const balanced=Math.abs(electricWh-hydraulicWh-lossWh)<=1e-10*Math.max(1,electricWh);
    const status=!balanced?'numerical-failure':electricW>e.availableElectricW?'electric-capacity-limited':near(electricW,e.availableElectricW)||near(requiredDifferentialPa,availableDifferentialPa)?'requires-review':'served';
    return {...base,status,requiredDifferentialPa,availableDifferentialPa,wireToWaterEfficiency:eff,hydraulicW,electricW,hydraulicWh,electricWh,lossWh};
  });
  const allServed=rows.every(r=>r.status==='served'),sum=k=>rows.reduce((a,r)=>a+r[k],0);
  const ledger=allServed?{hydraulicWh:sum('hydraulicWh'),electricWh:sum('electricWh'),lossWh:sum('lossWh'),peakElectricW:Math.max(...rows.map(r=>r.electricW))}:null;
  return {model:raw.basis,input:structuredClone(raw),durationS:end,allServed,status:allServed?'calculated':'requires-correction',rows,ledger,annualCoverageVerified:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
