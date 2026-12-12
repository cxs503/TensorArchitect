/** Fixed-speed parallel pumps with ideal nonreturn valves and a common head datum.
 * Each supplied pump curve is H0 - a*q^2; branch loss is b*q^2.
 * The downstream load is staticHead + k*Q^2. SI units, no extrapolation. */
function record(x,keys){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit record required');}
function num(x,lo,hi,name){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError(name+' outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');return x;}
function dense(x){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<1||x.length>32||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense pump list required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid pump row');return d.value;});}
export function solveParallelPumpDuty(raw){
  record(raw,['basis','pumps','system','minimumFlowM3S','minimumHeaderHeadM','dutySource']);
  if(raw.basis!=='fixed-speed-parallel-quadratic-ideal-check-valves')throw new TypeError('unsupported basis');
  record(raw.system,['staticHeadM','coefficient','source']);
  const s=raw.system,Hs=num(s.staticHeadM,0,1e4,'static head'),K=num(s.coefficient,1e-6,1e12,'system coefficient');
  const demand=num(raw.minimumFlowM3S,1e-12,3200,'minimum flow'),requiredHead=num(raw.minimumHeaderHeadM,0,1e4,'minimum header head');
  source(s.source);source(raw.dutySource);
  const seen=new Set(),pumps=dense(raw.pumps).map(p=>{
    record(p,['id','enabled','shutoffHeadM','pumpCoefficient','branchCoefficient','minimumFlowM3S','maximumFlowM3S','curveSource','branchSource','stateSource']);
    if(typeof p.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(p.id)||seen.has(p.id)||typeof p.enabled!=='boolean')throw new TypeError('invalid pump identity or state');
    seen.add(p.id);[p.curveSource,p.branchSource,p.stateSource].forEach(source);
    const H=num(p.shutoffHeadM,1e-6,1e4,'shutoff head'),a=num(p.pumpCoefficient,1e-6,1e12,'pump coefficient'),b=num(p.branchCoefficient,0,1e12,'branch coefficient');
    const min=num(p.minimumFlowM3S,0,100,'minimum pump flow'),max=num(p.maximumFlowM3S,1e-12,100,'maximum pump flow');
    if(min>=max||H-a*max*max<0)throw new RangeError('invalid pump curve range');
    return {...p,H,a,b,min,max,lowerHead:H-(a+b)*max*max};
  });
  const active=pumps.filter(p=>p.enabled),base={model:raw.basis,input:structuredClone(raw),sourceEvidenceVerified:false,npshChecked:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const unresolved=status=>({...base,status,operatingPoint:null});
  if(!active.length)return unresolved('no-enabled-pumps');
  const highest=Math.max(...active.map(p=>p.H));
  if(Hs>=highest)return unresolved('no-positive-flow');
  // Solve in the available head difference d=highest-header, not the absolute
  // head. Near shutoff, a physically significant flow can correspond to less
  // than one floating-point increment of absolute head.
  const available=highest-Hs;
  const gap=p=>highest-p.H;
  const upper=Math.min(available,...active.map(p=>gap(p)+(p.a+p.b)*p.max*p.max));
  const flow=(p,d)=>!p.enabled||d<=gap(p)?0:Math.min(p.max,Math.sqrt((d-gap(p))/(p.a+p.b)));
  const total=d=>pumps.reduce((q,p)=>q+flow(p,d),0),load=q=>Hs+K*q*q;
  const residual=d=>d+K*total(d)**2-available;
  if(residual(upper)<0)return unresolved('outside-upper-flow-coverage');
  let lo=0,hi=upper;
  for(let i=0;i<128;i++){const mid=lo+(hi-lo)/2;if(mid===lo||mid===hi)break;if(residual(mid)>0)hi=mid;else lo=mid;}
  const d=Math.abs(residual(lo))<=Math.abs(residual(hi))?lo:hi,h=highest-d;
  const rows=pumps.map(p=>{
    const q=flow(p,d),conducting=q>0,pumpHeadM=conducting?p.H-p.a*q*q:null,branchLossM=conducting?p.b*q*q:null;
    const energyResidualM=conducting?(d-gap(p))-(p.a+p.b)*q*q:null;
    const normalizedResidual=conducting?Math.abs(energyResidualM)/Math.max(1,p.H,Math.abs(h),branchLossM):0;
    const state=!p.enabled?'disabled':!conducting?'check-valve-closed':q<p.min?'below-minimum-flow':'conducting';
    return {id:p.id,enabled:p.enabled,state,flowM3S:q,pumpHeadM,branchLossM,energyResidualM,normalizedResidual};
  });
  const Q=rows.reduce((q,p)=>q+p.flowM3S,0),systemHeadM=load(Q),systemResidualM=available-d-K*Q*Q;
  const normalizedResidual=Math.max(Math.abs(systemResidualM)/available,...rows.map(p=>p.normalizedResidual));
  const checks={positiveFlow:Q>0,minimumFlow:Q>=demand,minimumHeaderHead:d<=highest-requiredHead,allEnabledPumpsConduct:rows.every(p=>!p.enabled||p.state==='conducting'),balanced:normalizedResidual<=1e-10};
  return {...base,status:!checks.balanced?'numerical-failure':Object.values(checks).every(Boolean)?'pass-given-inputs':'fail',operatingPoint:{totalFlowM3S:Q,headerHeadM:h,systemHeadM,systemResidualM,normalizedResidual,pumps:rows,checks}};
}
