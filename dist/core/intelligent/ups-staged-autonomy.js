// Synthetic energy-budget model; no battery chemistry, transient or overload response.
function rec(x,keys){
  if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('invalid record');
}
function num(x,min,max){if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw new RangeError('outside supported domain');return x;}
function src(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');return x;}
function stages(x){
  if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<1||x.length>10000||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('invalid stages');
  return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid stage');return d.value;});
}
/** Given usable DC energy at the declared duty, no charging, piecewise constant
 * AC loads and DC auxiliary draw. Energy-only coverage is conditional on UPS
 * being capable of the requested load; overload behavior is NOT predicted. */
export function accountStagedUpsAutonomy(raw){
  rec(raw,['basis','usableBatteryWh','batterySource','ratedPowerW','ratedVA','ratingSource','stages']);
  if(raw.basis!=='specified-usable-dc-energy-no-recharge')throw new TypeError('unsupported basis');
  const capacity=num(raw.usableBatteryWh,0,1e12),batterySource=src(raw.batterySource),ratedPowerW=num(raw.ratedPowerW,0.001,1e9),ratedVA=num(raw.ratedVA,ratedPowerW,1e9),ratingSource=src(raw.ratingSource);
  let elapsedH=0,remainingWh=capacity,requiredDcWh=0,coveredDcWh=0,uncoveredAcWh=0,firstEnergyShortfallH=null,firstRatingViolationH=null;
  const rows=[];
  for(const [i,s] of stages(raw.stages).entries()){
    rec(s,['durationH','loadW','loadVA','inverterEfficiency','auxiliaryDcW','source']);
    const durationH=num(s.durationH,1e-6,8760),loadW=num(s.loadW,0,1e9),loadVA=num(s.loadVA,loadW,1e9),eta=num(s.inverterEfficiency,.001,1),auxiliaryDcW=num(s.auxiliaryDcW,0,1e9),source=src(s.source);
    const dcW=loadW/eta+auxiliaryDcW,need=dcW*durationH,used=Math.min(remainingWh,need),shortfall=need-used;
    const energyCoveredH=shortfall===0?durationH:used/dcW;
    const ratingPass=loadW<=ratedPowerW&&loadVA<=ratedVA;
    if(!ratingPass&&firstRatingViolationH===null)firstRatingViolationH=elapsedH;
    if(shortfall>0&&firstEnergyShortfallH===null)firstEnergyShortfallH=elapsedH+energyCoveredH;
    // Use the uncovered DC fraction, not a subtraction of nearly equal hours.
    const acMissing=dcW===0?0:shortfall*(loadW/dcW);
    const before=remainingWh;remainingWh-=used;requiredDcWh+=need;coveredDcWh+=used;uncoveredAcWh+=acMissing;
    rows.push({index:i,startH:elapsedH,durationH,source,loadW,loadVA,dcW,requiredDcWh:need,coveredDcWh:used,uncoveredDcWh:shortfall,energyCoveredH,energyOnlyUncoveredAcWh:acMissing,startBatteryWh:before,endBatteryWh:remainingWh,ratingPass,energyPass:shortfall===0});
    elapsedH+=durationH;
  }
  const serviceComplete=firstEnergyShortfallH===null&&firstRatingViolationH===null;
  return {model:raw.basis,batterySource,ratingSource,durationH:elapsedH,usableBatteryWh:capacity,remainingWh,requiredDcWh,coveredDcWh,energyOnlyUncoveredAcWh:uncoveredAcWh,firstEnergyShortfallH,firstRatingViolationH,energyBalanceResidualWh:capacity-remainingWh-coveredDcWh,rows,serviceComplete,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
