// Explicit interval-mean condenser heat recovery and electric reheat comparison.
// Only previously served cooling, with unchanged running electric input, is credited.
function fields(x,keys){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function num(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
function series(x){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<1||x.length>20000||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense interval array required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
export function compareReheatRecovery(raw){
  fields(raw,['basis','heater','recovery','intervals']);
  if(raw.basis!=='same-served-cooling-and-reheat-explicit-recovery')throw new TypeError('unsupported basis');
  const h=raw.heater,r=raw.recovery;
  fields(h,['efficiency','capacityKW','source']);fields(r,['recoverableFraction','capacityKW','extraElectricKWPerRecoveredKW','source']);
  num(h.efficiency,.01,1);num(h.capacityKW,0,1e6);num(r.recoverableFraction,0,1);num(r.capacityKW,0,1e6);num(r.extraElectricKWPerRecoveredKW,0,100);source(h.source);source(r.source);
  let time=0;const ids=new Set(),rows=[];
  for(const s of series(raw.intervals)){
    fields(s,['id','startS','endS','requestedCoolingKW','deliveredCoolingKW','electricInputKW','requiredReheatKW','source']);
    source(s.source);if(typeof s.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(s.id)||ids.has(s.id))throw new TypeError('unique interval id required');ids.add(s.id);
    if(!Number.isSafeInteger(s.startS)||!Number.isSafeInteger(s.endS)||s.startS!==time||s.endS<=time||s.endS>31622400)throw new RangeError('continuous elapsed seconds required');time=s.endS;
    const d=num(s.requestedCoolingKW,0,1e6),c=num(s.deliveredCoolingKW,0,d),p=num(s.electricInputKW,0,1e6),q=num(s.requiredReheatKW,0,1e6);
    if((c===0)!==(p===0))throw new RangeError('positive running input iff positive delivered cooling');
    if(c!==d||q>h.capacityKW){rows.push({...s,status:c!==d?'unserved-cooling':'baseline-reheat-capacity-insufficient',comparison:null});continue;}
    const rejected=c+p,recovered=Math.min(q,r.capacityKW,r.recoverableFraction*rejected),supplemental=q-recovered;
    const baselineKW=p+q/h.efficiency,recoveryKW=p+supplemental/h.efficiency+recovered*r.extraElectricKWPerRecoveredKW;
    const remainingRejectedKW=rejected-recovered,thermalResidualKW=q-recovered-supplemental,rejectionResidualKW=rejected-recovered-remainingRejectedKW;
    const hours=(s.endS-s.startS)/3600;
    rows.push({...s,status:'served',comparison:{rejectedHeatKW:rejected,recoveredHeatKW:recovered,supplementalReheatKW:supplemental,remainingRejectedKW,thermalResidualKW,rejectionResidualKW,baselineElectricKW:baselineKW,recoveryElectricKW:recoveryKW,baselineKWh:baselineKW*hours,recoveryKWh:recoveryKW*hours,savedKWh:(baselineKW-recoveryKW)*hours,recoveredHeatKWh:recovered*hours}});
  }
  const complete=rows.every(x=>x.status==='served');let totals=null;
  if(complete){totals={baselineKWh:0,recoveryKWh:0,savedKWh:0,recoveredHeatKWh:0};for(const x of rows)for(const k of Object.keys(totals))totals[k]+=x.comparison[k];}
  return {model:raw.basis,heater:structuredClone(h),recovery:structuredClone(r),durationS:time,rows,totals,status:complete?'calculated':'requires-correction',allServiceMatched:complete,temperatureCompatibilityVerified:false,sourceEvidenceVerified:false,annualBuildingEnergyVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
