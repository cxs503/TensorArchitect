import {solveTankPumpDrawdown} from './tank-pump-drawdown.js';

// Specified instantaneous switching, identical fixed-speed pumps, one tank and
// one terminal. A zero-pump interval requires explicit hydraulic isolation.
// No refill, transient pressure, automatic controller or regulatory approval.
function record(x,keys){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function dense(x,min,max){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<min||x.length>max||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense array required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function number(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
const near=(a,b)=>Math.abs(a-b)<=64*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b),Number.MIN_VALUE);
export function solveStagedPumpSwitch(raw){
  record(raw,['basis','tank','pump','branch','line','outlet','pumpIds','stages']);
  if(raw.basis!=='identical-pumps-scheduled-instant-switch-isolated-off')throw new TypeError('unsupported basis');
  const ids=dense(raw.pumpIds,1,32), known=new Set(ids);
  if(known.size!==ids.length||ids.some(x=>typeof x!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(x)))throw new TypeError('invalid pump identity');
  record(raw.branch,['suctionCoefficient','deliveryCoefficient','source']);
  const bs=number(raw.branch.suctionCoefficient,0,1e12),bd=number(raw.branch.deliveryCoefficient,0,1e12);source(raw.branch.source);
  const stages=dense(raw.stages,1,1024).map(s=>{record(s,['durationS','activeIds','isolated','source']);number(s.durationS,1e-6,604800);source(s.source);const a=dense(s.activeIds,0,ids.length);if(new Set(a).size!==a.length||a.some(x=>!known.has(x))||s.isolated!==(a.length===0))throw new TypeError('explicit valid switching and isolation required');return s;});
  const durationS=stages.reduce((a,s)=>a+s.durationS,0);number(durationS,1e-6,604800);
  // The existing kernel validates every static field, including exact shape,
  // source and physical curve domain; unsupported mathematical range is rejected.
  const basis='atmospheric-prismatic-no-refill-quasi-steady';
  const base={basis,tank:raw.tank,pump:raw.pump,line:raw.line,outlet:raw.outlet,durationS:1,durationSource:stages[0].source};
  solveTankPumpDrawdown(base);
  const p=raw.pump,l=raw.line,t=raw.tank,o=raw.outlet;
  const config=n=>({pump:{...p,coefficientMPerFlowSquared:p.coefficientMPerFlowSquared/n**2,minimumFlowM3S:p.minimumFlowM3S*n,maximumFlowM3S:p.maximumFlowM3S*n},line:{...l,suctionCoefficient:l.suctionCoefficient+bs/n**2,deliveryCoefficient:l.deliveryCoefficient+bd/n**2}});
  // Validate all combinations even if an earlier stage later blocks execution.
  for(const n of new Set(stages.map(s=>s.activeIds.length).filter(Boolean)))solveTankPumpDrawdown({...base,...config(n),tank:{...t,initialLevelM:t.minimumLevelM}});
  let z=t.initialLevelM,time=0,total=0,blocked=false,failed=false,review=false,shortage=0;const rows=[];
  const initialUsableM3=t.areaM2*(z-t.minimumLevelM);
  for(const s of stages){
    const n=s.activeIds.length,startS=time;time+=s.durationS;
    const row={startS,endS:time,activeIds:[...s.activeIds],isolated:s.isolated,source:s.source};
    if(blocked){rows.push({...row,status:'blocked-upstream',initialLevelM:null,finalLevelM:null,deliveredM3:null});continue;}
    const initialLevelM=z;
    if(n===0){failed=true;shortage+=s.durationS;rows.push({...row,status:'fail',initialLevelM,finalLevelM:z,deliveredM3:0,minimumFlowM3S:0,minimumPressureHeadM:null,shortageDurationS:s.durationS,operatingPoints:[]});continue;}
    const d=solveTankPumpDrawdown({...base,...config(n),tank:{...t,initialLevelM:z},durationS:s.durationS,durationSource:s.source});
    if(!d.balanced||(d.operatingPoints.length>0&&!d.checks.pumpCurve)){
      blocked=true;rows.push({...row,status:d.balanced?'unsupported-curve':'numerical-failure',initialLevelM,finalLevelM:null,deliveredM3:null,diagnostic:d});continue;
    }
    const points=d.operatingPoints.map(x=>({...x,timeS:x.timeS+startS,perPumpFlowM3S:x.flowM3S/n}));
    // In each supported interval Q falls linearly with time. Both flow and
    // pressure thresholds reduce to a single minimum Q; use analytic crossing.
    const qRequired=Math.max(o.minimumFlowM3S,Math.sqrt(Math.max(0,o.minimumPressureHeadM-o.thresholdHeadM)/o.coefficientMPerFlowSquared));
    const q0=points[0]?.flowM3S??0,q1=points.at(-1)?.flowM3S??0;
    const R=config(n).pump.coefficientMPerFlowSquared+config(n).line.suctionCoefficient+config(n).line.deliveryCoefficient+o.coefficientMPerFlowSquared;
    const good=q0<qRequired?0:q1>=qRequired?d.activeDurationS:Math.min(d.activeDurationS,Math.max(0,2*t.areaM2*R*(q0-qRequired)));
    const short=s.durationS-good;
    const boundary=points.length>0&&(near(q0/n,p.maximumFlowM3S)||near(q1/n,p.minimumFlowM3S)||near(d.minimumFlowM3S,o.minimumFlowM3S)||near(d.minimumPressureHeadM??-1,o.minimumPressureHeadM)||near(s.durationS,d.stopTimeS)||near(d.deliveredM3,d.minimumDemandM3));
    const status=d.status!=='pass-given-inputs'?'fail':boundary?'requires-review':'pass-given-inputs';
    failed ||= status==='fail';review ||= status==='requires-review';
    z=d.finalLevelM;total+=d.deliveredM3;shortage+=short;
    rows.push({...row,status,initialLevelM,finalLevelM:z,deliveredM3:d.deliveredM3,minimumFlowM3S:d.minimumFlowM3S,minimumPressureHeadM:d.minimumPressureHeadM,shortageDurationS:short,operatingPoints:points});
  }
  const finalUsableM3=t.areaM2*(z-t.minimumLevelM),massResidualM3=initialUsableM3-total-finalUsableM3;
  const balanced=!blocked&&Math.abs(massResidualM3)<=1e-8*Math.max(1,initialUsableM3,total);
  return {model:raw.basis,input:structuredClone(raw),durationS,initialUsableM3,finalUsableM3:balanced?finalUsableM3:null,deliveredM3:balanced?total:null,shortageDurationS:balanced?shortage:null,massResidualM3:balanced?massResidualM3:null,balanced,stages:rows,status:blocked?'unsupported-or-numerical-failure':!balanced?'numerical-failure':failed?'fail':review?'requires-review':'pass-given-inputs',npshChecked:false,transientsChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
