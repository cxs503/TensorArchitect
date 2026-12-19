import {solveHydronicHeatingCoil} from '../hvac/hydronic-heating-coil.js';
import {accountHydronicPumpDuty} from './hydronic-pump-duty.js';
import {accountHeatingPerformance} from './heating-performance.js';

/** One sensible heating coil, regulated single water circuit, electric heat pump.
 * Net additional water-side demand is supplied AFTER accounting for distribution
 * loss and pump heat. Source return uses the same steady flow and constant cp; no mixing.
 * Electrical component boundaries must be disjoint. Neither
 * air-side fan electricity, pressure safety, control transients nor building-wide
 * service are established here. Relative, contiguous intervals, SI inputs. */
function fields(x,keys){if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function list(x){if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<1||x.length>20000||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense interval list required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function num(x,lo,hi){if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside supported domain');return x;}
function source(x){if(typeof x!=='string'||!x.trim()||x.length>2000||/[\x00-\x1f]/.test(x))throw new TypeError('source required');}
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
function summarizeKnown(rows){
  const known=rows.filter(r=>r.status==='served'&&Number.isFinite(r.electricKWh));
  const knownSeconds=known.reduce((a,r)=>a+r.interval.durationS,0),duration=rows.reduce((a,r)=>a+r.interval.durationS,0);
  return {coverage:{knownIntervals:known.length,unknownIntervals:rows.length-known.length,knownSeconds,unknownSeconds:duration-knownSeconds},knownElectricKWh:known.length?known.reduce((a,r)=>a+r.electricKWh,0):null};
}
export function accountHydronicHeatingSystemDuty(raw){
  fields(raw,['basis','coil','fluid','pump','heatPump','boundary','intervals']);
  if(raw.basis!=='single-coil-regulated-loop-electric-heat-pump')throw new TypeError('unsupported basis');
  const c=raw.coil,f=raw.fluid,p=raw.pump,b=raw.boundary;
  fields(c,['airCpJKgK','waterCpJKgK','maxWaterMassFlowKgS','uaWK','airSource','waterSource','uaSource']);
  fields(f,['densityKgM3','source']);fields(p,['network','equipment']);fields(b,['basis','source']);
  if(b.basis!=='net-additional-water-heat-after-pump-heat-disjoint-electric-boundaries')throw new TypeError('explicit thermal and electric boundary required');
  [c.airSource,c.waterSource,c.uaSource,f.source,b.source].forEach(source);
  num(f.densityKgM3,500,2000);
  const seen=new Set();let end=0;
  const stages=list(raw.intervals).map(s=>{fields(s,['id','startS','durationS','airMassFlowKgS','airInletC','targetAirC','supplyWaterC','ambientC','netAdditionalHeatW','source','additionalHeatSource']);[s.id,s.source,s.additionalHeatSource].forEach(source);
    if(seen.has(s.id)||s.startS!==end||!Number.isSafeInteger(s.startS)||!Number.isSafeInteger(s.durationS))throw new RangeError('unique contiguous integer-second intervals required');seen.add(s.id);end+=num(s.durationS,1,86400);num(end,1,31622400);num(s.ambientC,-60,60);num(s.netAdditionalHeatW,0,1e9);
    const coil=solveHydronicHeatingCoil({basis:'counterflow-fixed-ua-sensible-heating',air:{massFlowKgS:s.airMassFlowKgS,cpJKgK:c.airCpJKgK,inletC:s.airInletC,source:c.airSource},water:{maxMassFlowKgS:c.maxWaterMassFlowKgS,cpJKgK:c.waterCpJKgK,inletC:s.supplyWaterC,source:c.waterSource},uaWK:c.uaWK,uaSource:c.uaSource,targetAirC:s.targetAirC,targetSource:s.source});
    const d=coil.solution,off=s.targetAirC===s.airInletC;
    if(off&&s.netAdditionalHeatW!==0)throw new RangeError('off interval must have zero additional water heat');
    let status=coil.status;
    let heatDemandKW=null,heatPumpReturnC=null,diagnosticReturnC=null;
    if(off&&status==='off')heatDemandKW=0;
    else if(status==='pass-given-inputs'&&d&&d.heatW>0&&d.waterMassFlowKgS>0&&(d.waterMassFlowKgS/f.densityKgM3)>0&&coil.demandW>0){
      heatDemandKW=(d.heatW+s.netAdditionalHeatW)/1000;
      if(!Number.isFinite(heatDemandKW)||heatDemandKW<=0||heatDemandKW>1e6||!close(heatDemandKW*1000,d.heatW+s.netAdditionalHeatW)){status='unrepresentable-heat-duty';heatDemandKW=null;}
      else {
        // The same steady mass flow and liquid cp serve the source and coil.
        // The declared net added loss is not a second independently sized flow.
        const cw=d.waterMassFlowKgS*c.waterCpJKgK,delta=(d.heatW+s.netAdditionalHeatW)/cw,ret=s.supplyWaterC-delta;
        const guard=64*Number.EPSILON*Math.max(1,Math.abs(s.supplyWaterC),Math.abs(delta));
        diagnosticReturnC=Number.isFinite(ret)?ret:null;
        if(!Number.isFinite(ret)||!close(cw*(s.supplyWaterC-ret),d.heatW+s.netAdditionalHeatW)){status='unrepresentable-source-return';heatDemandKW=null;}
        else if(ret<1-guard){status='source-return-temperature-outside-supported-domain';heatDemandKW=null;}
        else if(ret<=1+guard){status='source-return-temperature-requires-review';heatDemandKW=null;}
        else heatPumpReturnC=ret;
      }
    }else if(status==='off'||status==='pass-given-inputs')status='unrepresentable-positive-duty';
    return {interval:s,coil,coilStatus:status,heatDemandKW,heatPumpReturnC,diagnosticReturnC};
  });
  const pumpInput=intervals=>({basis:'closed-loop-regulated-explicit-duty',densityKgM3:f.densityKgM3,fluidSource:f.source,network:p.network,equipment:p.equipment,intervals});
  const heatInput=intervals=>({basis:'electric-heat-pump-explicit-interval-duty',equipment:raw.heatPump,intervals});
  const base={model:raw.basis,input:structuredClone(raw),durationS:end,annualCoverageVerified:false,pressureSafetyChecked:false,sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  // Validate the two equipment declarations even when a coil cannot be solved.
  // A zero-duty validation probe is not a simulation result and is never returned.
  if(stages.some(s=>s.heatDemandKW===null)){
    const s=stages[0].interval;
    accountHydronicPumpDuty(pumpInput([{id:s.id,startS:0,durationS:1,massFlowKgS:0,source:s.source}]));
    accountHeatingPerformance(heatInput([{startS:0,durationS:1,ambientC:s.ambientC,waterC:s.supplyWaterC,demandKW:0,source:s.source}]));
    // Independent steady intervals have no state transfer across a blocked interval.
    // Reuse the complete solver for each valid contiguous segment; restore original
    // times in every nested device record. Never sum segments into a complete ledger.
    const partial=[];
    for(let i=0;i<stages.length;){
      if(stages[i].heatDemandKW===null){partial.push({...stages[i],pump:null,heatPump:null,status:'coil-blocked',electricKWh:null});i++;continue;}
      let j=i+1;while(j<stages.length&&stages[j].heatDemandKW!==null)j++;
      const offset=stages[i].interval.startS;
      const segment=accountHydronicHeatingSystemDuty({...raw,intervals:stages.slice(i,j).map(({interval:s})=>({...s,startS:s.startS-offset}))});
      const restore=r=>r?{...r,startS:r.startS+offset,endS:r.endS+offset}:null;
      for(let k=0;k<segment.rows.length;k++){
        const r=segment.rows[k];partial.push({...r,...stages[i+k],pump:restore(r.pump),heatPump:restore(r.heatPump)});
      }
      i=j;
    }
    return {...base,status:'requires-correction',serviceComplete:false,ledger:null,rows:partial,...summarizeKnown(partial)};
  }
  const pd=accountHydronicPumpDuty(pumpInput(stages.map(({interval:s,coil})=>({id:s.id,startS:s.startS,durationS:s.durationS,massFlowKgS:coil.solution.waterMassFlowKgS,source:s.source}))));
  const hp=accountHeatingPerformance(heatInput(stages.map(({interval:s,heatDemandKW})=>({startS:s.startS,durationS:s.durationS,ambientC:s.ambientC,waterC:s.supplyWaterC,demandKW:heatDemandKW,source:s.source}))));
  const rows=stages.map((stage,i)=>{const {interval:s,coil,heatDemandKW}=stage,pr=pd.rows[i],hr=hp.rows[i];
    const served=pr.status==='served'&&['served','off'].includes(hr.status);
    if(!served)return {...stage,pump:pr,heatPump:hr,status:'equipment-blocked',electricKWh:null};
    const h=s.durationS/3600,airHeatKWh=coil.solution.heatW/1000*h,additionalHeatKWh=s.netAdditionalHeatW/1000*h,heatPumpHeatKWh=hr.deliveredKW*h,pumpElectricKWh=pr.electricWh/1000,heatPumpElectricKWh=hr.electricKWh,electricKWh=pumpElectricKWh+heatPumpElectricKWh,thermalResidualKWh=heatPumpHeatKWh-airHeatKWh-additionalHeatKWh;
    const balanced=[airHeatKWh,additionalHeatKWh,heatPumpHeatKWh,pumpElectricKWh,heatPumpElectricKWh,electricKWh,thermalResidualKWh].every(Number.isFinite)&&close(heatPumpHeatKWh,airHeatKWh+additionalHeatKWh)&&close(hr.deliveredKW,heatDemandKW)&&pr.massFlowKgS===coil.solution.waterMassFlowKgS&&pr.startS===s.startS&&hr.startS===s.startS&&pr.endS===hr.endS&&pr.endS===s.startS+s.durationS;
    return {...stage,pump:pr,heatPump:hr,status:balanced?'served':'numerical-failure',airHeatKWh,additionalHeatKWh,heatPumpHeatKWh,pumpElectricKWh,heatPumpElectricKWh,thermalResidualKWh,electricKWh:balanced?electricKWh:null};
  });
  const complete=pd.allServed&&hp.serviceComplete&&rows.every(r=>r.status==='served');
  const sum=k=>rows.reduce((a,r)=>a+r[k],0);
  let ledger=null;
  if(complete){const totals=Object.fromEntries(['airHeatKWh','additionalHeatKWh','heatPumpHeatKWh','pumpElectricKWh','heatPumpElectricKWh','electricKWh'].map(k=>[k,sum(k)]));const thermalResidualKWh=totals.heatPumpHeatKWh-totals.airHeatKWh-totals.additionalHeatKWh,electricResidualKWh=totals.electricKWh-totals.pumpElectricKWh-totals.heatPumpElectricKWh;
    if(Object.values(totals).every(Number.isFinite)&&close(totals.heatPumpHeatKWh,totals.airHeatKWh+totals.additionalHeatKWh)&&close(totals.electricKWh,totals.pumpElectricKWh+totals.heatPumpElectricKWh)&&close(totals.pumpElectricKWh,pd.ledger.electricWh/1000)&&close(totals.heatPumpElectricKWh,hp.electricKWh))ledger={...totals,thermalResidualKWh,electricResidualKWh};}
  return {...base,status:ledger?'calculated':'requires-correction',serviceComplete:ledger!==null,rows,ledger,...summarizeKnown(rows)};
}
