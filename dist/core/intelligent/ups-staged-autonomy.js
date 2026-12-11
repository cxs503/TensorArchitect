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
// Exact ledger arithmetic for the shortest round-trip decimal of each finite
// input Number. Output Numbers are rounded for reporting, not used as gates.
const zero={n:0n,d:1n};
function gcd(a,b){while(b!==0n){const r=a%b;a=b;b=r;}return a;}
function decimal(x){
  if(x===0)return zero;
  const [mantissa,exp='0']=x.toString().split('e'),[whole,fraction='']=mantissa.split('.');
  const n=BigInt(whole+fraction),e=Number(exp)-fraction.length;
  if(e>=0)return {n:n*10n**BigInt(e),d:1n};
  const d=10n**BigInt(-e),g=gcd(n,d);return {n:n/g,d:d/g};
}
function sum(a,b,subtract=false){
  if(b.n===0n)return a;
  const g=gcd(a.d,b.d),ad=a.d/g,bd=b.d/g;
  const n=a.n*bd+(subtract?-b.n:b.n)*ad;
  if(n<0n)throw new RangeError('negative exact energy ledger');
  if(n===0n)return zero;
  const h=gcd(n,g);return {n:n/h,d:ad*(b.d/h)};
}
function product(a,b){
  if(a.n===0n||b.n===0n)return zero;
  const g=gcd(a.n,b.d),h=gcd(b.n,a.d);
  return {n:(a.n/g)*(b.n/h),d:(a.d/h)*(b.d/g)};
}
function quotient(a,b){if(b.n===0n)throw new RangeError('zero exact divisor');return product(a,{n:b.d,d:b.n});}
function atLeast(a,b){return a.n*b.d>=b.n*a.d;}
function report(a){
  if(a.n===0n)return 0;
  const n=Number(a.n),d=Number(a.d);
  if(Number.isFinite(n)&&Number.isFinite(d))return n/d;
  // Bound conversion intermediates even for very large reduced denominators.
  const ns=Math.max(0,a.n.toString(2).length-54),ds=Math.max(0,a.d.toString(2).length-54);
  const m=Number(a.n>>BigInt(ns))/Number(a.d>>BigInt(ds)),e=ns-ds;
  return e< -1022?(m*2**(e+1074))*Number.MIN_VALUE:m*2**e;
}
/** Given usable DC energy at the declared duty, no charging, piecewise constant
 * AC loads and DC auxiliary draw. Energy-only coverage is conditional on UPS
 * being capable of the requested load; overload behavior is NOT predicted. */
export function accountStagedUpsAutonomy(raw){
  rec(raw,['basis','usableBatteryWh','batterySource','ratedPowerW','ratedVA','ratingSource','stages']);
  if(raw.basis!=='specified-usable-dc-energy-no-recharge')throw new TypeError('unsupported basis');
  const capacity=num(raw.usableBatteryWh,0,1e12),batterySource=src(raw.batterySource),ratedPowerW=num(raw.ratedPowerW,0.001,1e9),ratedVA=num(raw.ratedVA,ratedPowerW,1e9),ratingSource=src(raw.ratingSource);
  const cap=decimal(capacity);
  let elapsedH=0,remaining=cap,required=zero,covered=zero,uncoveredAc=zero,firstEnergyShortfallH=null,firstRatingViolationH=null;
  const rows=[];
  for(const [i,s] of stages(raw.stages).entries()){
    rec(s,['durationH','loadW','loadVA','inverterEfficiency','auxiliaryDcW','source']);
    const durationH=num(s.durationH,1e-6,8760),loadW=num(s.loadW,0,1e9),loadVA=num(s.loadVA,loadW,1e9),eta=num(s.inverterEfficiency,.001,1),auxiliaryDcW=num(s.auxiliaryDcW,0,1e9),source=src(s.source);
    const load=decimal(loadW),dc=sum(quotient(load,decimal(eta)),decimal(auxiliaryDcW));
    const need=product(dc,decimal(durationH)),used=atLeast(remaining,need)?need:remaining,shortfall=sum(need,used,true);
    const energyPass=shortfall.n===0n,energyCoveredH=energyPass?durationH:report(quotient(used,dc));
    const ratingPass=loadW<=ratedPowerW&&loadVA<=ratedVA;
    if(!ratingPass&&firstRatingViolationH===null)firstRatingViolationH=elapsedH;
    if(!energyPass&&firstEnergyShortfallH===null)firstEnergyShortfallH=elapsedH+energyCoveredH;
    const acMissing=energyPass?zero:product(shortfall,quotient(load,dc));
    const before=remaining;remaining=sum(remaining,used,true);required=sum(required,need);covered=sum(covered,used);uncoveredAc=sum(uncoveredAc,acMissing);
    rows.push({index:i,startH:elapsedH,durationH,source,loadW,loadVA,dcW:report(dc),requiredDcWh:report(need),coveredDcWh:report(used),uncoveredDcWh:report(shortfall),energyCoveredH,energyOnlyUncoveredAcWh:report(acMissing),startBatteryWh:report(before),endBatteryWh:report(remaining),ratingPass,energyPass});
    elapsedH+=durationH;
  }
  const serviceComplete=firstEnergyShortfallH===null&&firstRatingViolationH===null;
  return {model:raw.basis,batterySource,ratingSource,durationH:elapsedH,usableBatteryWh:capacity,remainingWh:report(remaining),requiredDcWh:report(required),coveredDcWh:report(covered),energyOnlyUncoveredAcWh:report(uncoveredAc),firstEnergyShortfallH,firstRatingViolationH,energyBalanceResidualWh:report(sum(sum(cap,remaining,true),covered,true)),rows,serviceComplete,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
