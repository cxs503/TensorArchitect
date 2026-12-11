import {solveTankPumpDrawdown} from './tank-pump-drawdown.js';
import {checkPumpSuctionEnvelope} from '../plumbing/pump-suction-envelope.js';

/** Continuous NPSH screening on the exact monotone, quasi-steady drawdown path.
 * Fixed liquid/ambient pressures, pump datum and same-speed piecewise-linear NPSHr.
 * No interpolation of time samples, no extrapolation or cavitation dynamics. */
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
export function checkTankPumpNpsh(raw){
  fields(raw,['drawdown','suction']);
  const d=solveTankPumpDrawdown(raw.drawdown),s=raw.suction;
  fields(s,['densityKgM3','gravityMS2','fluidSource','curveSource','curve','extraMarginM','marginSource','pumpDatumM','elevationSource','surfaceAbsolutePressurePa','vapourPressurePa','pressureSource']);
  const {tank,pump,line,outlet}=d.input;
  const a=d.operatingPoints[0],b=d.operatingPoints.at(-1),hi=a?.flowM3S??0,lo=b?.flowM3S??0;
  const K=pump.coefficientMPerFlowSquared+line.deliveryCoefficient+outlet.coefficientMPerFlowSquared;
  const R=K+line.suctionCoefficient;
  const {pumpDatumM,elevationSource,surfaceAbsolutePressurePa,vapourPressurePa,pressureSource,...common}=s;
  const point=q=>({flowM3S:q,flowSource:'analytic drawdown operating point',liquidLevelM:q===hi?tank.initialLevelM:q===lo?d.finalLevelM:tank.initialLevelM+R*(q-hi)*(q+hi),pumpDatumM,elevationSource,surfaceAbsolutePressurePa,vapourPressurePa,pressureSource,suctionLossM:line.suctionCoefficient*q*q,lossSource:line.source});
  const check=cases=>checkPumpSuctionEnvelope({basis:'steady-single-pump-total-suction-head',...common,cases});
  // Validate all supplied suction data even when there is no supported operating
  // flow. The validation-only probe is never returned as physical evidence.
  const validated=check([point(Math.max(hi,1e-12))]);
  const curve=validated.curve,lower=Math.max(lo,1e-12);
  const qs=new Set();
  if(hi>=lower){
    qs.add(hi);qs.add(lower);
    for(const p of curve)if(p.flowM3S>=lower&&p.flowM3S<=hi)qs.add(p.flowM3S);
    // z=constant+R*q²; NPSHa=constant+K*q². On a linear
    // NPSHr segment, margin'=2*K*q-slope; include its interior zero.
    for(let i=1;i<curve.length;i++){
      const x=curve[i-1],y=curve[i],left=Math.max(lower,x.flowM3S),right=Math.min(hi,y.flowM3S);
      const stationary=(y.requiredNpshM-x.requiredNpshM)/(y.flowM3S-x.flowM3S)/(2*K);
      if(stationary>left&&stationary<right)qs.add(stationary);
    }
  }
  const flows=[...qs].sort((x,y)=>y-x);
  const rows=flows.length?check(flows.map(point)).rows.map(row=>({...row,timeS:row.input.flowM3S===hi?0:row.input.flowM3S===lo?d.activeDurationS:2*tank.areaM2*R*(hi-row.input.flowM3S)})):[];
  const covered=!!a&&lo>=1e-12&&lo>=curve[0].flowM3S&&hi<=curve.at(-1).flowM3S;
  const worst=rows.filter(x=>x.marginM!==null).reduce((x,y)=>x===null||y.marginM<x.marginM?y:x,null);
  const failed=rows.some(x=>x.status.startsWith('fail-'));
  const suctionStatus=failed?'fail':covered&&rows.every(x=>x.status==='pass-given-inputs')?'pass-given-inputs':'requires-review';
  return {model:'continuous-quasi-steady-tank-pump-npsh',drawdown:d,suctionInput:structuredClone(s),candidateRows:rows,activeFlowCurveCovered:covered,minimumEvaluatedMargin:worst,suctionStatus,status:d.status==='fail'||failed?'fail':suctionStatus,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
