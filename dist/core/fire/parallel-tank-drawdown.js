import {solveTankPumpDrawdown} from './tank-pump-drawdown.js';

/** Fixed, identical parallel pumps and branches feeding one pressure-dependent
 * outlet from one prismatic atmospheric tank. Common losses use total flow;
 * branch losses and pump curves use each pump's flow. No refill or switching. */
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function num(v,min,max){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError('unsupported pump group domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('explicit source required');return v;}
const near=(a,b)=>Math.abs(a-b)<=64*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b),Number.MIN_VALUE);
export function solveParallelTankDrawdown(raw){
  fields(raw,['basis','tank','pumpType','pumps','commonLine','outlet','durationS','durationSource']);
  if(raw.basis!=='identical-parallel-prismatic-no-refill-fixed-combination')throw new TypeError('unsupported basis');
  const p=raw.pumpType,l=raw.commonLine;
  fields(p,['shutoffHeadM','coefficientMPerFlowSquared','minimumFlowM3S','maximumFlowM3S','branchSuctionCoefficient','branchDeliveryCoefficient','curveSource','branchSource']);
  fields(l,['suctionCoefficient','deliveryCoefficient','source']);
  const H=num(p.shutoffHeadM,1e-6,1e4),a=num(p.coefficientMPerFlowSquared,1e-6,1e12),bS=num(p.branchSuctionCoefficient,0,1e12),bD=num(p.branchDeliveryCoefficient,0,1e12),qmin=num(p.minimumFlowM3S,0,100),qmax=num(p.maximumFlowM3S,1e-12,100),cS=num(l.suctionCoefficient,0,1e12),cD=num(l.deliveryCoefficient,0,1e12);
  if(qmin>=qmax||H-a*qmax*qmax<0)throw new RangeError('invalid per-pump curve');
  [p.curveSource,p.branchSource,l.source].forEach(source);
  if(!Array.isArray(raw.pumps)||Object.getPrototypeOf(raw.pumps)!==Array.prototype||raw.pumps.length<1||raw.pumps.length>32||Reflect.ownKeys(raw.pumps).length!==raw.pumps.length+1)throw new TypeError('dense pump group required');
  const ids=new Set(),pumps=Array.from({length:raw.pumps.length},(_,i)=>{
    const d=Object.getOwnPropertyDescriptor(raw.pumps,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid pump row');
    const x=d.value;fields(x,['id','enabled','stateSource']);
    if(typeof x.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(x.id)||ids.has(x.id)||typeof x.enabled!=='boolean')throw new TypeError('invalid pump identity or state');
    ids.add(x.id);source(x.stateSource);return x;
  });
  const n=pumps.filter(x=>x.enabled).length;
  if(n===0)throw new RangeError('no enabled pump; outside fixed positive combination domain');
  const n2=n*n;
  // Equivalent pump uses the total flow Q=n*q. Retain the original source
  // records and report actual per-pump flows and losses below.
  const d=solveTankPumpDrawdown({basis:'atmospheric-prismatic-no-refill-quasi-steady',tank:raw.tank,pump:{shutoffHeadM:H,coefficientMPerFlowSquared:a/n2,minimumFlowM3S:n*qmin,maximumFlowM3S:n*qmax,source:p.curveSource},line:{suctionCoefficient:cS+bS/n2,deliveryCoefficient:cD+bD/n2,source:l.source},outlet:raw.outlet,durationS:raw.durationS,durationSource:raw.durationSource});
  const points=d.operatingPoints.map(x=>{
    const Q=x.flowM3S,q=Q/n,pumpHeadM=H-a*q*q,branchSuctionLossM=bS*q*q,branchDeliveryLossM=bD*q*q,commonSuctionLossM=cS*Q*Q,commonDeliveryLossM=cD*Q*Q;
    const energyResidualM=x.levelM+pumpHeadM-branchSuctionLossM-branchDeliveryLossM-commonSuctionLossM-commonDeliveryLossM-raw.outlet.elevationM-x.outletPressureHeadM;
    const rows=pumps.map(y=>({id:y.id,enabled:y.enabled,flowM3S:y.enabled?q:0,pumpHeadM:y.enabled?pumpHeadM:null,branchSuctionLossM:y.enabled?branchSuctionLossM:null,branchDeliveryLossM:y.enabled?branchDeliveryLossM:null}));
    return {timeS:x.timeS,levelM:x.levelM,totalFlowM3S:Q,commonSuctionLossM,commonDeliveryLossM,outletPressureHeadM:x.outletPressureHeadM,energyResidualM,flowResidualM3S:rows.reduce((sum,y)=>sum+y.flowM3S,0)-Q,curveCovered:q>=qmin&&q<=qmax&&pumpHeadM>=0,pumps:rows};
  });
  const scale=Math.max(1,H,Math.abs(raw.tank.initialLevelM),Math.abs(raw.tank.minimumLevelM),Math.abs(raw.outlet.elevationM),raw.outlet.thresholdHeadM);
  const balanced=d.balanced&&points.every(x=>Math.abs(x.energyResidualM)<=1e-8*scale&&Math.abs(x.flowResidualM3S)<=1e-10*Math.max(x.totalFlowM3S,Number.MIN_VALUE));
  const curveCovered=points.length>0&&d.checks.pumpCurve&&points.every(x=>x.curveCovered);
  // An inherited rounded endpoint exactly at a limit is not proof of margin.
  const last=points.at(-1),first=points[0];
  const boundaryReview=!!last&&(near(first.totalFlowM3S/n,qmax)||near(last.totalFlowM3S/n,qmin)||near(d.minimumFlowM3S,raw.outlet.minimumFlowM3S)||near(d.minimumPressureHeadM??-1,raw.outlet.minimumPressureHeadM)||near(raw.durationS,d.stopTimeS)||near(d.deliveredM3,d.minimumDemandM3)||[first,last].some(x=>Math.abs(x.levelM-(raw.outlet.elevationM+raw.outlet.thresholdHeadM-H))<=64*Number.EPSILON*scale));
  const status=!balanced?'numerical-failure':d.status!=='pass-given-inputs'||!curveCovered?'fail':boundaryReview?'requires-review':'pass-given-inputs';
  const supported=balanced&&(curveCovered||points.length===0);
  const quantities={finalUsableM3:d.finalUsableM3,finalLevelM:d.finalLevelM,deliveredM3:d.deliveredM3,activeDurationS:d.activeDurationS,stopTimeS:d.stopTimeS,minimumFlowM3S:d.minimumFlowM3S,minimumPressureHeadM:d.minimumPressureHeadM};
  return {model:raw.basis,input:structuredClone(raw),enabledPumpCount:n,status,balanced,curveCovered,boundaryReview,initialUsableM3:d.initialUsableM3,...(supported?quantities:Object.fromEntries(Object.keys(quantities).map(k=>[k,null]))),minimumDemandM3:d.minimumDemandM3,massResidualM3:d.massResidualM3,boundary:supported?d.boundary:null,checks:d.checks,operatingPoints:supported?points:[],outOfCurveDiagnostics:supported?null:{...quantities,boundary:d.boundary,points},npshChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
