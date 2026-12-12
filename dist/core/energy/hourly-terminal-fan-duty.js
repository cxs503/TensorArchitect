import {solveFanSupplyTree} from '../hvac/fan-supply-tree.js';

function record(x, keys) {
  if (!x || ![Object.prototype,null].includes(Object.getPrototypeOf(x)) || Reflect.ownKeys(x).length !== keys.length || keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');})) throw new TypeError('invalid record');
}
function dense(x,min,max) {
  if (!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<min||x.length>max||Reflect.ownKeys(x).length!==x.length+1) throw new TypeError('invalid array');
  return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid array element');return d.value;});
}
function num(x,min,max){if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('explicit source required');return x;}
function id(x){if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(source(x)))throw new TypeError('invalid id');return x;}
const leap=y=>y%4===0&&(y%100!==0||y%400===0);

/** One fan and one fixed radial tree, hourly steady modes. Demand vectors are
 * ordered exactly as terminals; demand is independent of the selected mode.
 * Off means zero delivered air and explicit electrical draw. No passive flow. */
export function accountHourlyTerminalFanDuty(raw) {
  record(raw,['basis','yearUTC','fanId','densityKgM3','densitySource','rootId','ducts','terminals','off','modes','hours']);
  if(raw.basis!=='single-fan-fixed-tree-hourly-no-passive-off-flow')throw new TypeError('unsupported basis');
  const year=num(raw.yearUTC,1900,9998);if(!Number.isInteger(year))throw new TypeError('integer year required');
  const fanId=id(raw.fanId),densitySource=source(raw.densitySource),n=leap(year)?8784:8760;
  const terminals=dense(raw.terminals,1,100).map(t=>{record(t,['id','ductId','lossK','minFlowM3S','maxFlowM3S','source']);return {...t,requiredFlowM3S:0,limitSource:'hourly demand evaluated separately'};});
  const terminalOrder=terminals.map(t=>id(t.id));
  record(raw.off,['electricPowerW','source']);
  const off={modeId:'off',electricPowerW:num(raw.off.electricPowerW,0,1e9),source:source(raw.off.source),status:'off-no-passive-flow',flows:terminalOrder.map(()=>0),airPowerW:0,shaftPowerW:0};
  const modes=new Map([['off',off]]);
  for(const m of dense(raw.modes,1,256)){
    record(m,['id','curve','curveSource','driveEfficiency','driveSource']);const modeId=id(m.id);
    if(modes.has(modeId))throw new TypeError('duplicate/reserved mode');
    const driveEfficiency=num(m.driveEfficiency,.001,1),driveSource=source(m.driveSource);
    const result=solveFanSupplyTree({basis:'fixed-speed-common-total-pressure',densityKgM3:raw.densityKgM3,densitySource,rootId:raw.rootId,ducts:raw.ducts,terminals,curve:m.curve,curveSource:source(m.curveSource)});
    const valid=result.status==='pass-given-inputs',p=result.fan.operatingPoint;
    const byId=new Map(result.network?.terminals.map(t=>[t.id,t.flowM3S])??[]);
    modes.set(modeId,{modeId,driveEfficiency,driveSource,result,status:result.status,flows:valid?terminalOrder.map(k=>byId.get(k)):null,airPowerW:valid?p.airPowerW:null,shaftPowerW:valid?p.shaftPowerW:null,electricPowerW:valid?p.shaftPowerW/driveEfficiency:null});
  }
  const rows=[];let unknownHours=0,unmetHours=0,knownEnergyKWh=0;
  const terminalSummary=terminalOrder.map(id=>({id,unknownHours:0,unmetHours:0,knownDeficitM3:0}));
  for(const [i,h] of dense(raw.hours,n,n).entries()){
    record(h,['hourIndex','modeId','requiredFlowsM3S','demandSource']);
    if(h.hourIndex!==i||!modes.has(h.modeId))throw new TypeError('noncontiguous hour or unknown mode');
    const demandSource=source(h.demandSource),required=dense(h.requiredFlowsM3S,terminalOrder.length,terminalOrder.length).map(v=>num(v,0,1000));
    const mode=modes.get(h.modeId),known=mode.flows!==null;
    const deficits=known?required.map((v,j)=>Math.max(0,v-mode.flows[j])):null;
    const status=!known?'unknown':deficits.some(v=>v>0)?'unmet':'met';
    if(!known)unknownHours++;else if(status==='unmet')unmetHours++;
    for(const [j,s] of terminalSummary.entries()){
      if(!known)s.unknownHours++;else if(deficits[j]>0){s.unmetHours++;s.knownDeficitM3+=deficits[j]*3600;}
    }
    const energyKWh=known?mode.electricPowerW/1000:null;if(known)knownEnergyKWh+=energyKWh;
    rows.push({hourIndex:i,modeId:h.modeId,demandSource,requiredFlowsM3S:required,deliveredFlowsM3S:known?[...mode.flows]:null,deficitsM3S:deficits,status,modeStatus:mode.status,airPowerW:mode.airPowerW,shaftPowerW:mode.shaftPowerW,electricPowerW:mode.electricPowerW,energyKWh});
  }
  const serviceComplete=unknownHours===0&&unmetHours===0;
  return {model:raw.basis,fanId,yearUTC:year,terminalOrder,modes:[...modes.values()],rows,terminalSummary,unknownHours,unmetHours,knownEnergyKWh,annualEnergyKWh:unknownHours===0?knownEnergyKWh:null,serviceCompleteAnnualEnergyKWh:serviceComplete?knownEnergyKWh:null,serviceComplete,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
