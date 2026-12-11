import {accountHourlyTerminalFanDuty} from './hourly-terminal-fan-duty.js';

/** Independent hourly steady-mode selection, with unchanged terminal demands.
 * No inter-hour constraints, transition costs, speed interpolation or passive flow.
 * Unknown modes are excluded from selection, not assumed infeasible. */
export function optimizeHourlyTerminalFanModes(raw) {
  const baseline=accountHourlyTerminalFanDuty(raw);
  const unknownModes=baseline.modes.filter(m=>m.flows===null).map(m=>({modeId:m.modeId,status:m.status}));
  const known=baseline.modes.filter(m=>m.flows!==null).sort((a,b)=>a.electricPowerW-b.electricPowerW||(a.modeId<b.modeId?-1:a.modeId>b.modeId?1:0));
  let infeasibleHours=0,unknownHours=0,knownEnergyKWh=0,pairedSavingsKWh=0;
  const rows=baseline.rows.map(h=>{
    const chosen=known.find(m=>h.requiredFlowsM3S.every((q,j)=>m.flows[j]>=q));
    const common={hourIndex:h.hourIndex,demandSource:h.demandSource,requiredFlowsM3S:h.requiredFlowsM3S,baselineModeId:h.modeId,baselineStatus:h.status,baselineEnergyKWh:h.energyKWh};
    if(!chosen){
      const status=unknownModes.length?'unknown':'infeasible';
      if(status==='unknown')unknownHours++;else infeasibleHours++;
      return {...common,status,modeId:null,deliveredFlowsM3S:null,electricPowerW:null,energyKWh:null};
    }
    const energyKWh=chosen.electricPowerW/1000;
    knownEnergyKWh+=energyKWh;
    if(h.status==='met')pairedSavingsKWh+=h.energyKWh-energyKWh;
    return {...common,status:'met',modeId:chosen.modeId,deliveredFlowsM3S:[...chosen.flows],electricPowerW:chosen.electricPowerW,energyKWh};
  });
  const serviceComplete=unknownHours===0&&infeasibleHours===0;
  const comparable=serviceComplete&&baseline.serviceComplete;
  const annualEnergyKWh=serviceComplete?knownEnergyKWh:null;
  const savingsKWh=comparable?pairedSavingsKWh:null;
  return {model:'independent-hourly-terminal-fan-mode-selection',fanId:baseline.fanId,yearUTC:baseline.yearUTC,terminalOrder:baseline.terminalOrder,
    modeResults:baseline.modes,unknownModes,rows,unknownHours,infeasibleHours,knownEnergyKWh,annualEnergyKWh,serviceComplete,
    optimalAmongKnownModes:serviceComplete,optimalAmongAllSuppliedModes:serviceComplete&&unknownModes.length===0,
    baselineServiceComplete:baseline.serviceComplete,baselineAnnualEnergyKWh:baseline.annualEnergyKWh,
    comparable,savingsKWh,savingsFraction:comparable&&baseline.annualEnergyKWh>0?savingsKWh/baseline.annualEnergyKWh:null,
    regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
