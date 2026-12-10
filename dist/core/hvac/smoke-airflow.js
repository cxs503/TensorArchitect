/** Single-zone, steady isothermal smoke-control airflow. Explicit gauge-pressure
 * boundaries, fan curves and effective openings; no smoke-layer or code model. */
const FLOW_TOL = 1e-8, PRESSURE_TOL = 1e-7, ENERGY_TOL = 1e-8;
const sum = values => values.reduce((a,b)=>a+b,0);
function number(v,lo,hi,p){if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)throw new RangeError(p+' out of range');return v;}
function text(v,p){if(typeof v!=='string'||!v.trim()||v.length>2000)throw new TypeError(p+' requires explicit text/source');return v.trim();}
function id(v,p){const s=text(v,p);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(s)||['constructor','prototype','__proto__'].includes(s))throw new TypeError(p+' invalid id');return s;}
function object(v,keys,p){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(p+' must be a plain object');for(const k of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||!keys.includes(k)||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError(p+' unsupported property '+String(k));}return v;}
function rows(v,min,max,p){if(!Array.isArray(v)||v.length<min||v.length>max)throw new RangeError(p+' invalid count');for(let i=0;i<v.length;i++)if(!Object.hasOwn(v,i))throw new TypeError(p+' sparse array');return v;}
const check=(actual,min,max,source)=>({actual,min,max,source,status:actual>=min&&actual<=max?'pass':'fail'});
const pressure=(v,p)=>number(v,-5000,5000,p);
function normalize(raw){
  object(raw,['scenarioId','zoneId','pressureReference','source','densityKgM3','densitySource','pressureLimits','fans','openings'],'input');
  const limits=object(raw.pressureLimits,['minPa','maxPa','source'],'pressure limits');
  const minPa=pressure(limits.minPa,'minimum zone pressure'),maxPa=number(limits.maxPa,minPa,5000,'maximum zone pressure');
  const fans=rows(raw.fans,1,20,'fans').map(f=>{
    object(f,['id','direction','boundaryPressurePa','shutoffPa','fanK','ductK','minFlowM3S','maxFlowM3S','requiredFlowM3S','source','limitSource'],'fan');
    if(!['supply','exhaust'].includes(f.direction))throw new TypeError('unsupported fan direction');
    const fan={id:id(f.id,'fan id'),direction:f.direction,boundaryPressurePa:pressure(f.boundaryPressurePa,'fan boundary pressure'),shutoffPa:number(f.shutoffPa,1,50000,'shutoff pressure'),fanK:number(f.fanK,0,1e8,'fan coefficient Pa/(m3/s)^2'),ductK:number(f.ductK,0,1e8,'duct coefficient Pa/(m3/s)^2'),minFlowM3S:number(f.minFlowM3S,0,1000,'curve minimum flow'),maxFlowM3S:number(f.maxFlowM3S,1e-6,1000,'curve maximum flow'),requiredFlowM3S:number(f.requiredFlowM3S,0,1000,'required flow'),source:text(f.source,'fan curve/duct/boundary'),limitSource:text(f.limitSource,'fan flow limit')};
    const k=fan.fanK+fan.ductK;
    if(fan.maxFlowM3S<=fan.minFlowM3S||k<=0||k*fan.maxFlowM3S**2>100000||fan.fanK*fan.maxFlowM3S**2>fan.shutoffPa)throw new RangeError('invalid fan curve interval or negative fan rise');
    return fan;
  });
  const openings=rows(raw.openings,1,100,'openings').map(o=>{
    object(o,['id','boundaryPressurePa','areaM2','dischargeCoefficient','minInwardFlowM3S','maxInwardFlowM3S','source','limitSource'],'opening');
    const minInwardFlowM3S=number(o.minInwardFlowM3S,-1e5,1e5,'opening minimum signed flow');
    return {id:id(o.id,'opening id'),boundaryPressurePa:pressure(o.boundaryPressurePa,'opening boundary pressure'),areaM2:number(o.areaM2,1e-6,1000,'opening area'),dischargeCoefficient:number(o.dischargeCoefficient,.01,1,'discharge coefficient'),minInwardFlowM3S,maxInwardFlowM3S:number(o.maxInwardFlowM3S,minInwardFlowM3S,1e5,'opening maximum signed flow'),source:text(o.source,'opening geometry and boundary'),limitSource:text(o.limitSource,'opening flow limits')};
  });
  const ids=[...fans,...openings].map(x=>x.id);if(new Set(ids).size!==ids.length)throw new TypeError('duplicate component id');
  return {scenarioId:id(raw.scenarioId,'scenario id'),zoneId:id(raw.zoneId,'zone id'),pressureReference:text(raw.pressureReference,'gauge pressure reference'),source:text(raw.source,'scenario operating state'),densityKgM3:number(raw.densityKgM3,.5,2,'constant air density'),densitySource:text(raw.densitySource,'air density'),pressureLimits:{minPa,maxPa,source:text(limits.source,'pressure limits')},fans,openings};
}
function fanDomain(f){
  const k=f.fanK+f.ductK,s=f.direction==='supply'?1:-1;
  const at=q=>f.boundaryPressurePa+s*(f.shutoffPa-k*q*q);
  const a=at(f.minFlowM3S),b=at(f.maxFlowM3S),lo=Math.min(a,b),hi=Math.max(a,b);
  if(!(hi>lo))throw new RangeError('fan pressure interval not numerically resolvable');
  return {...f,k,s,lo,hi};
}
/** Positive opening flows enter the zone. A fan is an explicitly running device;
 * inactive paths must be represented separately as openings or omitted if sealed. */
export function runSmokeAirflowScenario(raw){
  const input=normalize(raw),fans=input.fans.map(fanDomain);
  const lo=Math.max(...fans.map(f=>f.lo)),hi=Math.min(...fans.map(f=>f.hi));
  const domain={minimumPressurePa:lo,maximumPressurePa:hi};
  const base={model:'single-zone-steady-isothermal-fan-opening-balance',input,domain,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  const blocked=(reason,diagnostics={})=>({...base,status:'fail',converged:false,reason,operatingPoint:null,diagnostics});
  if(lo>hi)return blocked('no-common-fan-curve-domain');
  function evaluate(p){
    const fs=fans.map(f=>{
      const t=f.s===1?(f.hi-p)/(f.hi-f.lo):(p-f.lo)/(f.hi-f.lo);
      const q=Math.sqrt((1-t)*f.minFlowM3S**2+t*f.maxFlowM3S**2);
      const rise=f.shutoffPa-f.fanK*q*q,loss=f.ductK*q*q;
      return {id:f.id,direction:f.direction,flowM3S:q,inwardFlowM3S:f.s*q,boundaryPressurePa:f.boundaryPressurePa,fanRisePa:rise,ductLossPa:loss,pressureResidualPa:p-f.boundaryPressurePa-f.s*(rise-loss),fanAirPowerW:q*rise,ductDissipationW:q*loss,flowCheck:check(q,f.requiredFlowM3S,f.maxFlowM3S,f.limitSource)};
    });
    const os=input.openings.map(o=>{
      const dp=o.boundaryPressurePa-p,q=o.dischargeCoefficient*o.areaM2*Math.sign(dp)*Math.sqrt(2*Math.abs(dp)/input.densityKgM3);
      return {id:o.id,boundaryPressurePa:o.boundaryPressurePa,inwardFlowM3S:q,signedVelocityMS:q/o.areaM2,pressureDifferencePa:dp,dissipationW:q*dp,flowCheck:check(q,o.minInwardFlowM3S,o.maxInwardFlowM3S,o.limitSource)};
    });
    return {pressurePa:p,fans:fs,openings:os,flowResidualM3S:sum([...fs,...os].map(v=>v.inwardFlowM3S))};
  }
  let left=evaluate(lo),right=evaluate(hi);
  const bracket={lowResidualM3S:left.flowResidualM3S,highResidualM3S:right.flowResidualM3S};
  // The balance is monotonically decreasing in zone pressure on the common domain.
  if(left.flowResidualM3S<-FLOW_TOL||right.flowResidualM3S>FLOW_TOL)return blocked('no-balanced-point-within-fan-curves',bracket);
  let point=Math.abs(left.flowResidualM3S)<Math.abs(right.flowResidualM3S)?left:right;
  for(let i=0;i<160;i++){
    const p=left.pressurePa+(right.pressurePa-left.pressurePa)/2;
    if(p===left.pressurePa||p===right.pressurePa)break;
    const mid=evaluate(p);if(Math.abs(mid.flowResidualM3S)<Math.abs(point.flowResidualM3S))point=mid;
    if(mid.flowResidualM3S===0)break;
    if(mid.flowResidualM3S>0)left=mid;else right=mid;
  }
  const fs=point.fans,os=point.openings;
  const boundaryPowerW=sum([...fs,...os].map(v=>v.boundaryPressurePa*v.inwardFlowM3S));
  const fanAirPowerW=sum(fs.map(f=>f.fanAirPowerW)),ductDissipationW=sum(fs.map(f=>f.ductDissipationW)),openingDissipationW=sum(os.map(o=>o.dissipationW));
  const energyResidualW=boundaryPowerW+fanAirPowerW-ductDissipationW-openingDissipationW;
  const energyScaleW=Math.max(1,sum([...fs,...os].map(v=>Math.abs(v.boundaryPressurePa*v.inwardFlowM3S)))+fanAirPowerW+ductDissipationW+openingDissipationW);
  const normalizedEnergyResidual=Math.abs(energyResidualW)/energyScaleW,maxPressureResidualPa=Math.max(...fs.map(f=>Math.abs(f.pressureResidualPa)));
  const converged=Math.abs(point.flowResidualM3S)<=FLOW_TOL&&maxPressureResidualPa<=PRESSURE_TOL&&normalizedEnergyResidual<=ENERGY_TOL;
  const pressureCheck=check(point.pressurePa,input.pressureLimits.minPa,input.pressureLimits.maxPa,input.pressureLimits.source);
  const diagnostics={...bracket,flowResidualM3S:point.flowResidualM3S,massResidualKgS:point.flowResidualM3S*input.densityKgM3,maxPressureResidualPa,boundaryPowerW,fanAirPowerW,ductDissipationW,openingDissipationW,energyResidualW,normalizedEnergyResidual};
  if(!converged)return blocked('numerical-balance-not-converged',diagnostics);
  const status=[pressureCheck,...fs.map(f=>f.flowCheck),...os.map(o=>o.flowCheck)].some(c=>c.status==='fail')?'fail':'pass-given-inputs';
  return {...base,status,converged:true,reason:status==='fail'?'specified-service-limits-not-met':null,operatingPoint:{...point,pressureCheck,totalSupplyM3S:sum(fs.filter(f=>f.direction==='supply').map(f=>f.flowM3S)),totalExhaustM3S:sum(fs.filter(f=>f.direction==='exhaust').map(f=>f.flowM3S))},diagnostics};
}
