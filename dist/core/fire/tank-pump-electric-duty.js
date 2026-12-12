import {solveTankPumpDrawdown} from './tank-pump-drawdown.js';

/** Conditional steady-running electric duty along a supported drawdown trajectory.
 * Constant pump/motor efficiencies and auxiliary running load; no starts, standby,
 * battery chemistry, fault protection, NPSH or power-limited hydraulic dynamics. */
function record(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function num(v,lo,hi){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError('outside supported domain');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>2000||/[\x00-\x1f]/.test(v))throw new TypeError('explicit source required');}
const near=(a,b)=>Math.abs(a-b)<=64*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b),Number.MIN_VALUE);
const gate=(actual,limit)=>actual>limit?'fail':near(actual,limit)?'requires-review':'pass-given-inputs';
export function solveTankPumpElectricDuty(raw){
  record(raw,['drawdown','electric']);
  const e=raw.electric;
  record(e,['basis','densityKgM3','gravityMS2','fluidSource','pumpEfficiency','motorEfficiency','efficiencySource','auxiliaryRunningW','auxiliarySource','availableContinuousW','availableEnergyWh','supplySource']);
  if(e.basis!=='constant-efficiencies-running-only')throw new TypeError('unsupported electric duty basis');
  const rho=num(e.densityKgM3,1,2000),g=num(e.gravityMS2,1,20),ep=num(e.pumpEfficiency,.001,1),em=num(e.motorEfficiency,.001,1);
  const aux=num(e.auxiliaryRunningW,0,1e12),limitW=num(e.availableContinuousW,0,1e15),limitWh=num(e.availableEnergyWh,0,1e18);
  [e.fluidSource,e.efficiencySource,e.auxiliarySource,e.supplySource].forEach(source);
  const d=solveTankPumpDrawdown(raw.drawdown),a=d.operatingPoints[0],b=d.operatingPoints.at(-1),p=d.input.pump;
  const common={model:'conditional-tank-pump-electric-running-duty',drawdown:d,electricInput:structuredClone(e),activeDurationS:d.activeDurationS,unmodelledNonRunningDurationS:d.input.durationS-d.activeDurationS,startsAndStandbyChecked:false,npshChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  // Never pass unsupported curve extrapolation to a downstream energy budget.
  if(!d.balanced||(a&&!d.checks.pumpCurve))return {...common,energy:null,peak:null,capacityChecks:null,status:'unsupported-or-numerical-failure'};
  if(!a||d.activeDurationS===0)return {...common,energy:{hydraulicWh:0,shaftWh:0,motorInputWh:0,pumpLossWh:0,motorLossWh:0,auxiliaryWh:0,totalRunningWh:0,residualWh:0},peak:null,capacityChecks:null,status:'fail'};
  const t=d.activeDurationS,H=p.shutoffHeadM,Rp=p.coefficientMPerFlowSquared;
  // Q is linear in time and H(Q)=H0-Rp*Q^2. The exact mean of Q*H
  // equals mean(Q)*mean(endpoint H), avoiding subtraction of large integrals.
  const hydraulicWh=rho*g*d.deliveredM3*(a.pumpHeadM+b.pumpHeadM)/2/3600;
  const shaftWh=hydraulicWh/ep,motorInputWh=shaftWh/em,auxiliaryWh=aux*t/3600,totalRunningWh=motorInputWh+auxiliaryWh;
  const pumpLossWh=shaftWh-hydraulicWh,motorLossWh=motorInputWh-shaftWh;
  const residualWh=totalRunningWh-hydraulicWh-pumpLossWh-motorLossWh-auxiliaryWh;
  const energy={hydraulicWh,shaftWh,motorInputWh,pumpLossWh,motorLossWh,auxiliaryWh,totalRunningWh,residualWh};
  // Q*H is cubic, so test the interior stationary point, not merely the endpoints.
  const peakQ=Math.min(a.flowM3S,Math.max(b.flowM3S,Math.sqrt(H/(3*Rp))));
  const peakTimeS=peakQ===a.flowM3S?0:peakQ===b.flowM3S?t:t*(a.flowM3S-peakQ)/(a.flowM3S-b.flowM3S);
  const peakHeadM=H-Rp*peakQ*peakQ,hydraulicW=rho*g*peakQ*peakHeadM,shaftW=hydraulicW/ep,motorInputW=shaftW/em,totalRunningW=motorInputW+aux;
  const peak={timeS:peakTimeS,flowM3S:peakQ,pumpHeadM:peakHeadM,hydraulicW,shaftW,motorInputW,totalRunningW};
  const capacityChecks={continuousPower:gate(totalRunningW,limitW),runningEnergy:gate(totalRunningWh,limitWh)};
  const balanced=Math.abs(residualWh)<=1e-10*Math.max(1,totalRunningWh);
  const boundary=near(d.minimumFlowM3S,d.input.outlet.minimumFlowM3S)||near(d.minimumPressureHeadM??-1,d.input.outlet.minimumPressureHeadM)||near(a.flowM3S,p.maximumFlowM3S)||near(b.flowM3S,p.minimumFlowM3S)||near(d.input.durationS,d.stopTimeS)||near(d.deliveredM3,d.minimumDemandM3);
  const status=!balanced?'unsupported-or-numerical-failure':d.status!=='pass-given-inputs'||Object.values(capacityChecks).includes('fail')?'fail':boundary||Object.values(capacityChecks).includes('requires-review')?'requires-review':'pass-given-inputs';
  return {...common,energy:balanced?energy:null,peak:balanced?peak:null,capacityChecks:balanced?capacityChecks:null,status};
}
