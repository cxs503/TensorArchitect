/** Exact quasi-steady drawdown: atmospheric prismatic tank, fixed-speed pump,
 * series quadratic losses and one square-root terminal; no refill or transients. */
function record(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function num(v,lo,hi,k){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError(k+' outside supported domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('explicit source required');return v;}
export function solveTankPumpDrawdown(raw){
  record(raw,['basis','tank','pump','line','outlet','durationS','durationSource']);
  if(raw.basis!=='atmospheric-prismatic-no-refill-quasi-steady')throw new TypeError('unsupported basis');
  const t=raw.tank,p=raw.pump,l=raw.line,o=raw.outlet;
  record(t,['areaM2','initialLevelM','minimumLevelM','source']);
  record(p,['shutoffHeadM','coefficientMPerFlowSquared','minimumFlowM3S','maximumFlowM3S','source']);
  record(l,['suctionCoefficient','deliveryCoefficient','source']);
  record(o,['elevationM','thresholdHeadM','coefficientMPerFlowSquared','minimumFlowM3S','minimumPressureHeadM','source']);
  const A=num(t.areaM2,.01,1e6,'tank area'),z0=num(t.initialLevelM,-1000,1000,'initial level'),zmin=num(t.minimumLevelM,-1000,z0,'minimum level');
  const H=num(p.shutoffHeadM,1e-6,1e4,'shutoff head'),Rp=num(p.coefficientMPerFlowSquared,1e-6,1e12,'pump coefficient');
  const qmin=num(p.minimumFlowM3S,0,100,'pump min flow'),qmax=num(p.maximumFlowM3S,1e-12,100,'pump max flow');
  if(qmax<=qmin||H-Rp*qmax*qmax<0)throw new RangeError('invalid nonnegative pump curve domain');
  const Rs=num(l.suctionCoefficient,0,1e12,'suction coefficient'),Rd=num(l.deliveryCoefficient,0,1e12,'delivery coefficient');
  const ze=num(o.elevationM,-1000,1000,'outlet elevation'),ht=num(o.thresholdHeadM,0,1e4,'threshold head'),Ro=num(o.coefficientMPerFlowSquared,1e-6,1e12,'outlet coefficient');
  const qreq=num(o.minimumFlowM3S,1e-12,100,'required flow'),hreq=num(o.minimumPressureHeadM,0,1e4,'required pressure head');
  const T=num(raw.durationS,1e-6,604800,'duration');
  [t.source,p.source,l.source,o.source,raw.durationSource].forEach(source);
  const R=Rp+Rs+Rd+Ro,stall=ze+ht-H,stopLevel=Math.max(zmin,stall);
  const initialUsableM3=A*(z0-zmin),canFlow=z0>stopLevel;
  const q0=canFlow?Math.sqrt((z0-stall)/R):0;
  if(q0>100)throw new RangeError('mathematical flow exceeds supported numerical domain');
  const qFloor=canFlow?Math.sqrt(Math.max(0,(stopLevel-stall)/R)):0;
  // Rationalized time-to-boundary avoids subtracting nearly equal square roots.
  const stopTimeS=canFlow?2*A*(z0-stopLevel)/(q0+qFloor):0;
  const activeDurationS=Math.min(T,stopTimeS),reachedBoundary=T>=stopTimeS;
  const q1=canFlow?(reachedBoundary?qFloor:Math.max(qFloor,q0-activeDurationS/(2*A*R))):0;
  const deliveredM3=(q0+q1)*activeDurationS/2;
  const finalLevelM=canFlow&&reachedBoundary?stopLevel:z0-deliveredM3/A;
  const finalUsableM3=A*(finalLevelM-zmin);
  const massResidualM3=initialUsableM3-deliveredM3-finalUsableM3;
  const sample=(timeS,levelM,q)=>{
    const pumpHeadM=H-Rp*q*q,suctionLossM=Rs*q*q,deliveryLossM=Rd*q*q,outletPressureHeadM=ht+Ro*q*q;
    return {timeS,levelM,flowM3S:q,pumpHeadM,suctionLossM,deliveryLossM,outletPressureHeadM,energyResidualM:levelM+pumpHeadM-suctionLossM-deliveryLossM-ze-outletPressureHeadM};
  };
  const operatingPoints=canFlow?[sample(0,z0,q0),sample(activeDurationS,finalLevelM,q1)]:[];
  const minimumFlowM3S=T>stopTimeS?0:q1;
  const minimumPressureHeadM=T>stopTimeS?null:operatingPoints.at(-1)?.outletPressureHeadM??null;
  const checks={duration:canFlow&&T<=stopTimeS,flow:minimumFlowM3S>=qreq,pressure:minimumPressureHeadM!==null&&minimumPressureHeadM>=hreq,pumpCurve:canFlow&&q0<=qmax&&q1>=qmin&&operatingPoints.every(x=>x.pumpHeadM>=0),volume:deliveredM3>=qreq*T};
  const balanced=Math.abs(massResidualM3)<=1e-8*Math.max(1,initialUsableM3,deliveredM3)&&operatingPoints.every(x=>Math.abs(x.energyResidualM)<=1e-8*Math.max(1,Math.abs(x.levelM),H,Math.abs(ze),ht));
  const boundary=reachedBoundary?(z0<=zmin||zmin>=stall?'usable-volume-exhausted':'driving-head-exhausted'):null;
  return {model:raw.basis,input:structuredClone(raw),initialUsableM3,finalUsableM3,finalLevelM,deliveredM3,minimumDemandM3:qreq*T,massResidualM3,balanced,activeDurationS,stopTimeS,boundary,operatingPoints,minimumFlowM3S,minimumPressureHeadM,checks,status:balanced&&Object.values(checks).every(Boolean)?'pass-given-inputs':'fail',npshChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
