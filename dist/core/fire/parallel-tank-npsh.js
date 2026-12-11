import {solveParallelTankDrawdown} from './parallel-tank-drawdown.js';
import {checkPumpSuctionEnvelope} from '../plumbing/pump-suction-envelope.js';

// All enabled pumps are identical, with equal branch losses and suction datum.
// Fixed-speed, fixed combination, no refill, no cavitation dynamics or transients.
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
export function checkParallelTankNpsh(raw){
  fields(raw,['drawdown','suction']);
  const d=solveParallelTankDrawdown(raw.drawdown),s=raw.suction;
  fields(s,['densityKgM3','gravityMS2','fluidSource','curveSource','curve','extraMarginM','marginSource','pumpDatumM','elevationSource','surfaceAbsolutePressurePa','vapourPressurePa','pressureSource']);
  const {tank,pumpType:p,commonLine:l,outlet:o,pumps}=d.input,n=d.enabledPumpCount,n2=n*n;
  const ids=pumps.filter(x=>x.enabled).map(x=>x.id);
  const {pumpDatumM,elevationSource,surfaceAbsolutePressurePa,vapourPressurePa,pressureSource,...common}=s;
  const check=cases=>checkPumpSuctionEnvelope({basis:'steady-single-pump-total-suction-head',...common,cases});
  const point=(q,z,loss)=>({flowM3S:q,flowSource:'analytic per-pump parallel drawdown',liquidLevelM:z,pumpDatumM,elevationSource,surfaceAbsolutePressurePa,vapourPressurePa,pressureSource,suctionLossM:loss,lossSource:'common total-flow and identical branch losses from drawdown input'});
  // Validation-only probe; never expose it as an operating point.
  const curve=check([point(1e-12,tank.initialLevelM,0)]).curve;
  const first=d.operatingPoints[0],last=d.operatingPoints.at(-1),hi=first?.totalFlowM3S/n||0,lo=last?.totalFlowM3S/n||0;
  const lower=Math.max(lo,1e-12),B=p.branchSuctionCoefficient+n2*l.suctionCoefficient;
  const K=p.coefficientMPerFlowSquared+p.branchDeliveryCoefficient+n2*(l.deliveryCoefficient+o.coefficientMPerFlowSquared),R=K+B;
  const qs=new Set();
  if(first&&hi>=lower){
    qs.add(hi);qs.add(lower);
    for(const x of curve)if(x.flowM3S>=lower&&x.flowM3S<=hi)qs.add(x.flowM3S);
    // NPSHa = constant + K*q^2, with q the INDIVIDUAL pump flow.
    // Include the minimum on each linear NPSHr segment, not just endpoints.
    for(let i=1;i<curve.length;i++){
      const a=curve[i-1],b=curve[i],left=Math.max(lower,a.flowM3S),right=Math.min(hi,b.flowM3S);
      const stationary=(b.requiredNpshM-a.requiredNpshM)/(b.flowM3S-a.flowM3S)/(2*K);
      if(stationary>left&&stationary<right)qs.add(stationary);
    }
  }
  const flows=[...qs].sort((a,b)=>b-a);
  const rows=flows.length?check(flows.map(q=>point(q,q===hi?first.levelM:q===lo?last.levelM:first.levelM+R*(q-hi)*(q+hi),l.suctionCoefficient*(n*q)**2+p.branchSuctionCoefficient*q*q))).rows.map(r=>{
    const q=r.input.flowM3S;
    return {...r,timeS:q===hi?0:q===lo?d.activeDurationS:2*tank.areaM2*R*(hi-q)/n,totalFlowM3S:n*q,commonSuctionLossM:l.suctionCoefficient*(n*q)**2,branchSuctionLossM:p.branchSuctionCoefficient*q*q,enabledPumpIds:[...ids]};
  }):[];
  const covered=!!first&&lo>=1e-12&&lo>=curve[0].flowM3S&&hi<=curve.at(-1).flowM3S;
  const worst=rows.filter(x=>x.marginM!==null).reduce((a,b)=>a===null||b.marginM<a.marginM?b:a,null);
  const failed=rows.some(x=>x.status.startsWith('fail-'));
  const suctionStatus=failed?'fail':covered&&rows.length&&rows.every(x=>x.status==='pass-given-inputs')?'pass-given-inputs':'requires-review';
  const status=d.status==='numerical-failure'?'numerical-failure':d.status==='fail'||failed?'fail':d.status==='requires-review'?'requires-review':suctionStatus;
  return {model:'continuous-quasi-steady-identical-parallel-tank-npsh',drawdown:d,suctionInput:structuredClone(s),enabledPumpIds:ids,candidateRows:rows,activeFlowCurveCovered:covered,minimumEvaluatedMargin:worst,continuousMarginEstablished:covered&&rows.length>0,suctionStatus,status,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
