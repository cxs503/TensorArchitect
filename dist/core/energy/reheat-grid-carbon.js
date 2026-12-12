import {compareReheatRecovery} from './reheat-recovery-duty.js';
import {calculateOperationalEnergy,normalizeOperationalEnergyInput} from '../operational-energy.js';

// Explicit equal cooling/reheat service comparison; the base ledger excludes
// ALL reheat and heat-recovery auxiliary electricity and reheat thermal demand.
// Cooling electricity is already present in the base ledger and is never added twice.
function fields(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('explicit fields required');}
function dense(v,n){if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length!==n||Reflect.ownKeys(v).length!==n+1)throw new TypeError('exact dense service intervals required');return Array.from({length:n},(_,i)=>{const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('dense data required');return d.value;});}
function utc(s){const t=Date.parse(s)/1000;if(!s.endsWith('Z')||!Number.isSafeInteger(t))throw new RangeError('integer UTC seconds required');return t;}
const metric=(a,b)=>({baseline:a,recovery:b,reduction:a-b,reductionFraction:a===0?null:(a-b)/a});
export function compareReheatGridCarbon(raw){
  fields(raw,['basis','boundarySource','accounting','heater','recovery','service']);
  if(raw.basis!=='base-ledger-excludes-reheat-thermal-and-electric-and-recovery-auxiliary')throw new TypeError('explicit non-overlap boundary required');
  if(typeof raw.boundarySource!=='string'||!raw.boundarySource.trim()||raw.boundarySource.length>2000||/[\x00-\x1f]/.test(raw.boundarySource))throw new TypeError('boundary source required');
  const a=normalizeOperationalEnergyInput(raw.accounting),start=utc(a.period.start),end=utc(a.period.end),service=dense(raw.service,a.steps.length);
  let cursor=start,continuous=true;
  const intervals=a.steps.map((s,i)=>{const v=service[i];fields(v,['id','start','end','deliveredCoolingKW','requiredReheatKW','source']);if(v.id!==s.id||v.start!==s.start||v.end!==s.end)throw new TypeError('exact service interval identity required');const from=utc(s.start),to=utc(s.end);if(from!==cursor)continuous=false;cursor=to;
    if(typeof v.deliveredCoolingKW!=='number'||!Number.isFinite(v.deliveredCoolingKW)||v.deliveredCoolingKW<0||v.deliveredCoolingKW>s.coolingDemandKW||typeof v.requiredReheatKW!=='number'||!Number.isFinite(v.requiredReheatKW)||v.requiredReheatKW<0||v.requiredReheatKW>1e6||typeof v.source!=='string'||!v.source.trim()||v.source.length>2000||/[\x00-\x1f]/.test(v.source))throw new RangeError('explicit bounded service and source required');
    const p=a.systems.cooling.carrier==='electricity'?v.deliveredCoolingKW/s.coolingPerformanceRatio:0;
    return {id:s.id,startS:from-start,endS:to-start,requestedCoolingKW:s.coolingDemandKW,deliveredCoolingKW:v.deliveredCoolingKW,electricInputKW:p,requiredReheatKW:v.requiredReheatKW,source:v.source};});
  const common={model:raw.basis,boundarySource:raw.boundarySource,baseAccounting:a,service:structuredClone(service),sourceEvidenceVerified:false,temperatureCompatibilityVerified:false,annualBuildingEnergyVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
  if(!continuous||cursor!==end)return {...common,status:'incomplete-time-coverage',reheat:null,baseline:null,recovery:null,metrics:null,annualCoverage:false};
  const r=compareReheatRecovery({basis:'same-served-cooling-and-reheat-explicit-recovery',heater:raw.heater,recovery:raw.recovery,intervals});
  if(!r.allServiceMatched)return {...common,status:'unserved',reheat:r,baseline:null,recovery:null,metrics:null,annualCoverage:false};
  // Compute incremental powers directly, avoiding cancellation from subtracting
  // large cooling powers. All unrelated base inputs remain byte-equivalent values.
  const ledger=useRecovery=>calculateOperationalEnergy({...a,steps:a.steps.map((s,i)=>{const row=r.rows[i],c=row.comparison,extra=useRecovery?c.supplementalReheatKW/raw.heater.efficiency+c.recoveredHeatKW*raw.recovery.extraElectricKWPerRecoveredKW:row.requiredReheatKW/raw.heater.efficiency;return {...s,electricLoadsKW:{...s.electricLoadsKW,other:s.electricLoadsKW.other+extra}};})});
  const baseline=ledger(false),recovery=ledger(true),b=baseline.results.totals,d=recovery.results.totals;
  const metrics=Object.fromEntries(['electricDemandKWh','gridImportKWh','pvSelfUseKWh','pvExportKWh','pvCurtailedKWh','grossPurchasedFinalEnergyKWh','operationalKgCO2e'].map(k=>[k,metric(b[k],d[k])]));
  return {...common,status:'calculated',reheat:r,baseline,recovery,metrics,annualCoverage:baseline.coverage.periodStatus==='annual'&&recovery.coverage.periodStatus==='annual',allServiceMatched:true,limitations:['Explicit equal cooling/reheat service, fixed base loads and generation; not a general comparison of changed demand.','Reheat thermal service is retained in the specialist record, not counted as space heating in the ledger.','No export emission credit, no annualization, no inferred humidity or condenser temperature feasibility.']};
}
