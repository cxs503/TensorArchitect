/** WP-012: verified room heating / electric plant duty into the existing hourly ledger.
 * Calendar repetition of declared steady states only; no dynamic thermal simulation. */
import {verifyRoomAirAnnualCoolingAccount} from './room-air-cooling-duty.js';
import {verifyRoomHydronicHeatingHandoff} from './room-hydronic-heating-handoff.js';
import {verifyRoomConditionAnnualFanAccount} from '../hvac/room-condition-fan-handoff.js';
import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
import {checkJSON,plain,text,finite,hashJSON,csv,json,sha256,utf8,validateFileNames} from '../production-data.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing field');};
const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
export async function accountRoomHeatingAnnualCarbon(raw){
 checkJSON(raw);const x=structuredClone(raw);
 const joint=Object.hasOwn(x,'fanDuty'),cool=Object.hasOwn(x,'coolingDuty');
 if(cool&&!joint)throw new RangeError('cooling requires the same verified fan duty');
 const keys=['basis','boundarySource','expectedProjectSHA256','handoffInput','handoffReceipt','yearUTC','scheduleSource','conditionIdsByHour','accounting'];
 exact(x,[...keys,...(joint?['fanDuty']:[]),...(cool?['coolingDuty']:[])],'annual heating carbon');
 if(x.basis!==(cool?'base-excludes-all-current-heating-pump-fan-cooling-reheat-and-auxiliary-electricity':joint?'base-excludes-all-current-heating-pump-and-fan-electricity':'base-excludes-all-current-heating-and-pump-electricity'))throw new TypeError('exclusive heating and pump boundary required (including fans in joint mode)');
 const boundarySource=text(x.boundarySource,'energy boundary source'),scheduleSource=text(x.scheduleSource,'schedule source');
 const year=finite(x.yearUTC,'UTC year',1900,2199);if(!Number.isInteger(year))throw new RangeError('integer UTC year required');
 const start=Date.UTC(year,0,1),end=Date.UTC(year+1,0,1),n=(end-start)/3600000,stamp=i=>new Date(start+i*3600000).toISOString();
 if(!Array.isArray(x.conditionIdsByHour)||x.conditionIdsByHour.length!==n)throw new RangeError('exact calendar slots required, null for unknown');
 const h=await verifyRoomHydronicHeatingHandoff(x.handoffInput,x.handoffReceipt);
 if(h.association.projectSHA256!==x.expectedProjectSHA256)throw new RangeError('different model revision');
 let fan=null;
 if(joint){
  exact(x.fanDuty,['annualInput','annualReceipt'],'joint fan duty');
  fan=await verifyRoomConditionAnnualFanAccount(x.fanDuty.annualInput,x.fanDuty.annualReceipt);
  if(fan.association.projectSHA256!==h.association.projectSHA256)throw new RangeError('fan and heating model revision differ');
  if(fan.yearUTC!==year||fan.hourly.length!==n||fan.hourly.some((r,i)=>r.startUTC!==stamp(i)))throw new RangeError('fan and heating UTC calendar differ');
  if(h.association.deviceIds.includes(fan.association.fanObjectId))throw new RangeError('fan overlaps a heating device; no double counting');
 }
 let cooling=null;
 if(cool){
  exact(x.coolingDuty,['annualInput','annualReceipt'],'joint cooling duty');
  cooling=await verifyRoomAirAnnualCoolingAccount(x.coolingDuty.annualInput,x.coolingDuty.annualReceipt);
  const c=cooling.association;
  if(c.projectSHA256!==h.association.projectSHA256||c.fanObjectId!==fan.association.fanObjectId||c.airSystemId!==fan.association.systemId)throw new RangeError('cooling model/fan binding differs');
  if(await hashJSON(x.coolingDuty.annualInput.airHandoffInput.fanHandoffInput)!==fan.association.handoffInputSHA256)throw new RangeError('cooling and fan condition input differs');
  if(cooling.yearUTC!==year||cooling.hourly.length!==n||cooling.hourly.some((r,i)=>r.hourUTC!==stamp(i)))throw new RangeError('cooling UTC calendar differs');
  if([c.coolingObjectId,c.reheatObjectId].some(id=>h.association.deviceIds.includes(id)))throw new RangeError('cooling overlaps heating device; no double counting');
 }
 const a=normalizeOperationalEnergyInput(x.accounting);
 if(cool&&a.systems.cooling.carrier!=='electricity')throw new RangeError('electric cooling ledger required');
 if(a.period.start!==stamp(0)||a.period.end!==stamp(n)||a.systems.heating.carrier!=='electricity')throw new RangeError('exact UTC year and electric heating ledger required');
 const base=new Map();for(const s of a.steps){const i=(Date.parse(s.start)-start)/3600000;
  if(!Number.isInteger(i)||s.start!==stamp(i)||s.end!==stamp(i+1))throw new RangeError('exact hourly ledger intervals required');
  if(s.heatingDemandKW!==0||s.electricLoadsKW.pumps!==0||(joint&&s.electricLoadsKW.fans!==0)||(cool&&s.coolingDemandKW!==0))throw new RangeError('base heating, pump, joined fan and joined cooling slots must be zero; no double counting');base.set(i,s);
 }
 const profiles=new Map(h.conditions.map(c=>{
  const d=c.duty?.ledger,seconds=c.duty?.durationS;
  // Scale the computed interval mean, not the interval energy, to one UTC hour.
  if(c.status!=='calculated'||!d||!Number.isFinite(seconds)||seconds<=0)return [c.conditionId,{status:'unknown',reason:c.status,airHeatKWh:null,sourceHeatKWh:null,pumpKWh:null,heatPumpKWh:null,assignedHours:0}];
  const scale=3600/seconds,air=d.airHeatKWh*scale,source=d.heatPumpHeatKWh*scale,pump=d.pumpElectricKWh*scale,hp=d.heatPumpElectricKWh*scale;
  if(![air,source,pump,hp].every(v=>Number.isFinite(v)&&v>=0)||!close(pump+hp,d.electricKWh*scale))throw new RangeError('invalid plant energy balance');
  const ratio=air>0?air/hp:null;
  // Existing ledger models useful space heat / effective electric input; source
  // heat and water-side losses remain separate in the specialist row. Off-state
  // heat-pump consumption is real electricity, but must not invent useful heat.
  const compatible=air===0||(Number.isFinite(ratio)&&ratio>0&&ratio<=100);
  return [c.conditionId,{status:compatible?'calculated':'ledger-ratio-unsupported',reason:compatible?null:'effective-useful-heat-ratio-outside-ledger-domain',airHeatKWh:air,sourceHeatKWh:source,pumpKWh:pump,heatPumpKWh:hp,effectiveRatio:Number.isFinite(ratio)?ratio:null,assignedHours:0}];
 }));
 const steps=[],rows=x.conditionIdsByHour.map((key,i)=>{
  if(key!==null&&(typeof key!=='string'||!profiles.has(key)))throw new RangeError('unknown condition at UTC hour '+i);
  const p=key===null?null:profiles.get(key),s=base.get(i);if(p)p.assignedHours++;
  const f=joint?fan.hourly[i]:null,fanKnown=!joint||f.fanKWh!==null;
  const issues=[...(!s?['missing-base-hour']:[]),...(p?.status!=='calculated'?[p?.reason??'missing-hour-condition']:[]),...(!fanKnown?['unknown-fan-duty']:[])];
  const c=cool?cooling.hourly[i]:null;
  const cKnown=cool&&[c.deliveredCoolingKWh,c.coolingElectricKWh,c.reheatElectricKWh,c.auxiliaryKWh,c.totalElectricKWh].every(v=>Number.isFinite(v)&&v>=0);
  const cRatio=cKnown&&c.deliveredCoolingKWh>0?c.deliveredCoolingKWh/c.coolingElectricKWh:null;
  if(cKnown&&!close(c.totalElectricKWh,c.coolingElectricKWh+c.reheatElectricKWh+c.auxiliaryKWh))throw new RangeError('cooling component energy balance differs');
  if(cool){
   if(!cKnown)issues.push('unknown-cooling-duty');
   if(c.conditionId!==f.conditionId)issues.push('cooling-fan-hour-condition-differs');
   if(cKnown&&c.deliveredCoolingKWh>0&&!(Number.isFinite(cRatio)&&cRatio>0&&cRatio<=100))issues.push('cooling-ledger-ratio-unsupported');
  }
  const accounted=issues.length===0,reason=issues[0]??null;
  if(accounted)steps.push({...s,heatingDemandKW:p.airHeatKWh,heatingPerformanceRatio:p.effectiveRatio??s.heatingPerformanceRatio,...(cool?{coolingDemandKW:c.deliveredCoolingKWh,coolingPerformanceRatio:cRatio??s.coolingPerformanceRatio}:{}),electricLoadsKW:{...s.electricLoadsKW,pumps:p.pumpKWh,other:s.electricLoadsKW.other+(p.airHeatKWh===0?p.heatPumpKWh:0)+(cool?c.reheatElectricKWh+c.auxiliaryKWh+(c.deliveredCoolingKWh===0?c.coolingElectricKWh:0):0),...(joint?{fans:f.fanKWh}:{})}});
  return {hourUTC:stamp(i),conditionId:key,status:p?.status??'unknown',reason,airHeatKWh:p?.airHeatKWh??null,sourceHeatKWh:p?.sourceHeatKWh??null,pumpKWh:p?.pumpKWh??null,heatPumpKWh:p?.heatPumpKWh??null,baseIntervalId:s?.id??null,accounted,gridImportKWh:null,operationalKgCO2e:null,...(joint?{fanConditionId:f.conditionId,fanStatus:f.status,fanReason:f.reason,fanKWh:f.fanKWh,ledgerIssues:issues}:{}),...(cool?{coolingConditionId:c.conditionId,coolingStatus:c.status,coolingReason:c.reason,coilCoolingKWh:c.deliveredCoolingKWh,coolingElectricKWh:c.coolingElectricKWh,reheatElectricKWh:c.reheatElectricKWh,coolingAuxiliaryKWh:c.auxiliaryKWh,coolingTotalKWh:c.totalElectricKWh}:{})};
 });
 const ledger=steps.length?calculateOperationalEnergy({...a,steps}):null,byId=new Map((ledger?.results.steps??[]).map(s=>[s.id,s]));
 for(const r of rows){if(!r.accounted)continue;const s=byId.get(r.baseIntervalId),b=base.get((Date.parse(r.hourUTC)-start)/3600000);
  // Validate the actual underlying ledger against the supplied device energy.
  const standby=r.airHeatKWh===0?r.heatPumpKWh:0,extra=cool?r.reheatElectricKWh+r.coolingAuxiliaryKWh+(r.coilCoolingKWh===0?r.coolingElectricKWh:0):0;
  if(!close(s.deliveredHeatingKWh,r.airHeatKWh)||!close(s.pumpsElectricityKWh,r.pumpKWh)||!close(s.heatingElectricityKWh+standby,r.heatPumpKWh)||!close(s.otherElectricityKWh,b.electricLoadsKW.other+standby+extra))throw new RangeError('plant and energy ledger disagree');
  if(cool&&(!close(s.deliveredCoolingKWh,r.coilCoolingKWh)||!close(s.coolingElectricityKWh+(r.coilCoolingKWh===0?r.coolingElectricKWh:0),r.coolingElectricKWh)))throw new RangeError('cooling and energy ledger disagree');
  if(joint&&!close(s.fansElectricityKWh,r.fanKWh))throw new RangeError('fan and energy ledger disagree');
  r.gridImportKWh=s.gridImportKWh;r.operationalKgCO2e=s.operationalKgCO2e;
 }
 const known=rows.filter(r=>r.pumpKWh!==null&&r.heatPumpKWh!==null),subtotal=rs=>rs.length?Object.fromEntries(['airHeatKWh','sourceHeatKWh','pumpKWh','heatPumpKWh'].map(k=>[k,rs.reduce((v,r)=>v+r[k],0)])):null;
 const complete=steps.length===n,summary={schema:'tensorarchitect.room-heating-annual-carbon/1',association:{...h.association,annualInputSHA256:await hashJSON(x)},yearUTC:year,boundarySource,scheduleSource,coverage:{expectedHours:n,knownPlantHours:known.length,unknownPlantHours:n-known.length,accountedHours:steps.length,missingBaseHours:rows.filter(r=>r.baseIntervalId===null).length},knownPlantTotals:subtotal(known),annualPlantTotals:known.length===n?subtotal(known):null,coveredTotals:ledger?.results.totals??null,annualTotals:complete?ledger.results.totals:null,complete,annualBuildingEnergyVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['One explicitly declared recirculation-only heating group; calendar repetition of verified steady conditions, not dynamic thermal, moisture or ventilation simulation.','Useful air heat and source heat kept separate. Heat pump standby without useful heat is counted in other electricity; all base heating and pump slots must be zero. Other loads, including fans, are declared and independently unverified.','No inferred off states, annualization, export carbon credit or approval.']};
 if(joint){
  Object.assign(summary.association,{fanObjectId:fan.association.fanObjectId,fanSystemId:fan.association.systemId,fanAnnualInputSHA256:fan.association.annualInputSHA256});
  Object.assign(summary,{fanCoverage:fan.coverage,knownFanKWh:fan.knownKWh,annualFanKWh:fan.annualKWh,allAccountedFanServiceMet:complete&&fan.coverage.unmetHours===0,thermalServiceCouplingVerified:false});
  summary.limitations[1]='Useful air heat and source heat kept separate; standby counted in other electricity; all base heating, pump and fan slots must be zero. Other loads and exclusive accounting boundary are declared, independently unverified.';
  summary.limitations.push('Fan and heating have the same BIM revision and UTC calendar but independent steady schedules. Simultaneous thermal service compatibility, physical ports, airflow/heat coupling and whole-building approval are not verified. Known fan unmet-service electricity remains included.');
 }
 if(cool){
  Object.assign(summary.association,{coolingObjectId:cooling.association.coolingObjectId,reheatObjectId:cooling.association.reheatObjectId,coolingAnnualInputSHA256:cooling.association.annualInputSHA256});
  Object.assign(summary,{coolingCoverage:cooling.coverage,coolingComponentTotals:cooling.totals,allAccountedCoolingServiceMet:complete&&cooling.coverage.metHours===n,allAccountedFanCoolingConditionsAligned:rows.every(r=>r.fanConditionId===r.coolingConditionId&&r.fanConditionId!==null)});
  summary.limitations.push('Cooling ledger thermal quantity is coil cooling, not useful room cooling. Resistance reheat, cooling auxiliary and any zero-duty compressor electricity are in other electricity with separate rows. All base cooling and joined equipment electricity must be excluded by declared boundary; other loads remain unverified. The fan input and scheduled condition must match cooling; heating remains independent, no heat recovery or thermal coupling/whole-building approval inferred.');
 }
 return {summary,rows,ledger};
}
export async function buildRoomHeatingAnnualCarbonPackage(input){
 const {summary,rows}=await accountRoomHeatingAnnualCarbon(input),a=summary.association;
 const joint=Object.hasOwn(a,'fanObjectId'),cool=Object.hasOwn(a,'coolingObjectId');
 const files=[{name:'hourly-room-heating-carbon.csv',content:csv([['projectSHA256','annualInputSHA256','coilId','pumpId','heatPumpId','hourUTC','conditionId','status','reason','airHeatKWh','sourceHeatKWh','pumpKWh','heatPumpKWh','baseIntervalId','accounted','gridImportKWh','operationalKgCO2e',...(joint?['fanObjectId','fanAnnualInputSHA256','fanConditionId','fanStatus','fanReason','fanKWh','ledgerIssues']:[]),...(cool?['coolingObjectId','reheatObjectId','coolingAnnualInputSHA256','coolingConditionId','coolingStatus','coolingReason','coilCoolingKWh','coolingElectricKWh','reheatElectricKWh','coolingAuxiliaryKWh','coolingTotalKWh']:[])],...rows.map(r=>[a.projectSHA256,a.annualInputSHA256,...a.deviceIds,r.hourUTC,r.conditionId,r.status,r.reason,r.airHeatKWh,r.sourceHeatKWh,r.pumpKWh,r.heatPumpKWh,r.baseIntervalId,r.accounted,r.gridImportKWh,r.operationalKgCO2e,...(joint?[a.fanObjectId,a.fanAnnualInputSHA256,r.fanConditionId,r.fanStatus,r.fanReason,r.fanKWh,r.ledgerIssues.join('; ')]:[]),...(cool?[a.coolingObjectId,a.reheatObjectId,a.coolingAnnualInputSHA256,r.coolingConditionId,r.coolingStatus,r.coolingReason,r.coilCoolingKWh,r.coolingElectricKWh,r.reheatElectricKWh,r.coolingAuxiliaryKWh,r.coolingTotalKWh]:[])])])},{name:'summary.json',content:json(summary)}];
 const manifest={schema:'tensorarchitect.room-heating-annual-carbon-package/1',association:a,files:await Promise.all(files.map(async f=>({name:f.name,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false};
 files.push({name:'manifest.json',content:json(manifest)});return {manifest,files};
}
export async function verifyRoomHeatingAnnualCarbonPackage({input,files}){
 checkJSON(files);files=structuredClone(files);if(!Array.isArray(files))throw new TypeError('files array required');
 for(const f of files){exact(f,['name','content'],'received file');if(typeof f.name!=='string'||typeof f.content!=='string')throw new TypeError('text file required');}
 validateFileNames(files);const got=new Map(files.map(f=>[f.name,f.content])),expected=await buildRoomHeatingAnnualCarbonPackage(input);
 if(got.size!==expected.files.length||expected.files.some(f=>got.get(f.name)!==f.content))throw new RangeError('heating carbon package differs from exact replay');
 return {status:'verified-exact-replay',association:expected.manifest.association,fileCount:got.size,engineeringApproved:false};
}
