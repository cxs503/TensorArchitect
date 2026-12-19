/** WP-012: same-revision room/air coil duty to electric cooling and resistance reheat.
 * Repeated explicitly assigned steady conditions, not a dynamic building simulation. */
import {normalizeBuildingProject} from '../building-project.js';
import {verifyRoomConditionAirHandoff} from '../hvac/room-condition-air-handoff.js';
import {evaluateCoolingPerformancePoint} from './cooling-performance.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const exact=(o,k,label)=>{plain(o,k,label);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(label+' missing field');};
const keys=['airHandoffInput','airHandoffReceipt','binding','equipment','reheat','conditions','yearUTC','scheduleSource','conditionIdsByHour'];
const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
export async function buildRoomAirAnnualCoolingAccount(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,keys,'room air annual cooling');
 const b=x.binding;exact(b,['airSystemId','fanObjectId','plantSystemId','coolingObjectId','reheatObjectId','boundary','source'],'cooling binding');
 const source=text(b.source,'binding source');
 if(b.boundary!=='air-cooled-unit-running-input-plus-explicit-auxiliary-and-resistance-reheat-excludes-air-system-fans-and-space-heating')throw new RangeError('explicit exclusive cooling plant boundary required');
 const [airSystemId,fanObjectId,plantSystemId,coolingObjectId,reheatObjectId]=[b.airSystemId,b.fanObjectId,b.plantSystemId,b.coolingObjectId,b.reheatObjectId].map(v=>id(v));
 if(airSystemId===plantSystemId||new Set([fanObjectId,coolingObjectId,reheatObjectId]).size!==3)throw new RangeError('distinct air and plant systems and equipment required');
 if(x.equipment?.id!==coolingObjectId)throw new RangeError('performance table must identify the bound cooling equipment');
 const reheat=x.reheat;exact(reheat,['objectId','maximumUsefulKW','efficiency','source'],'electric resistance reheat');
 if(reheat.objectId!==reheatObjectId)throw new RangeError('reheat equipment mismatch');
 const reheatCapacity=finite(reheat.maximumUsefulKW,'reheat capacity',0,1e9),reheatEfficiency=finite(reheat.efficiency,'reheat efficiency',1e-6,1);text(reheat.source,'reheat source');
 // Validate the entire performance table even if all conditions are unavailable.
 evaluateCoolingPerformancePoint({equipment:x.equipment,demandKW:0,ambientC:0});
 const year=finite(x.yearUTC,'UTC year',1900,2199);if(!Number.isInteger(year))throw new RangeError('integer UTC year required');
 const start=Date.UTC(year,0,1),n=(Date.UTC(year+1,0,1)-start)/3600000,scheduleSource=text(x.scheduleSource,'schedule source');
 if(!Array.isArray(x.conditionIdsByHour)||x.conditionIdsByHour.length!==n)throw new RangeError('exact UTC calendar slots required; null for unknown');
 const h=await verifyRoomConditionAirHandoff(x.airHandoffInput,x.airHandoffReceipt);
 const fan=x.airHandoffInput.fanHandoffInput,project=normalizeBuildingProject(fan.batchInput.project);
 if(await hashJSON(project)!==h.association.projectSHA256)throw new RangeError('different model revision');
 for(const k of [airSystemId,plantSystemId])if(!project.bim.systems.some(s=>s.id===k&&s.discipline==='mechanical'))throw new RangeError('current mechanical system required: '+k);
 for(const [k,s] of [[fanObjectId,airSystemId],[coolingObjectId,plantSystemId],[reheatObjectId,plantSystemId]]){
  const e=project.bim.elements.find(e=>e.id===k);if(e?.category!=='equipment'||e.phase==='demolished'||e.systemId!==s)throw new RangeError('current BIM equipment binding required: '+k);
 }
 for(const f of fan.fanConditions)if(f.fanInput.systemId!==airSystemId||f.fanInput.fan.objectId!==fanObjectId)throw new RangeError('air conditions belong to different fan or system');
 const byId=new Map();for(const d of rows(x.conditions,'cooling operating conditions',50)){
  exact(d,['conditionId','auxiliaryKW','source'],'cooling operating condition');const k=id(d.conditionId);
  if(byId.has(k)||!h.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown condition');
  byId.set(k,{auxiliaryKW:finite(d.auxiliaryKW,'separately metered auxiliary power',0,1e9),source:text(d.source,'auxiliary source')});
 }
 const profiles=new Map();for(const c of h.conditions){
  const d=c.airDelivery?.results?.coilDuty,declared=byId.get(c.conditionId),extra=x.airHandoffInput.airConditions.find(v=>v.conditionId===c.conditionId)?.airInput;
  const base={conditionId:c.conditionId,coverage:c.coverage,airStatus:c.status,airInputSHA256:c.airInputSHA256,assignedHours:0,ambientC:null,ambientSource:null,coolingDemandKW:null,reheatDemandKW:null,condensateKgS:null,performance:null,coolingElectricKW:null,reheatElectricKW:null,auxiliaryKW:declared?.auxiliaryKW??null,auxiliarySource:declared?.source??null,totalElectricKW:null};
  if(c.status!=='calculated'||!d?.stateMatches||!d.balanced||!extra){profiles.set(c.conditionId,{...base,status:'unknown',reason:'air-service-not-demonstrated'});continue;}
  const coolingDemandKW=finite(d.coil.coolingW,'coil cooling duty',0,1e12)/1000,reheatDemandKW=finite(d.coil.reheatW,'coil reheat duty',0,1e12)/1000,condensateKgS=finite(d.coil.condensateKgS,'condensate',0,1e4);
  const ambientC=finite(extra.outdoor.temperatureC,'air-cooled ambient',-100,100),ambientSource=text(extra.outdoor.source,'ambient source');
  if(!close(ambientC,d.outside.temperatureC))throw new RangeError('outdoor state differs from air receipt');
  const p=evaluateCoolingPerformancePoint({equipment:x.equipment,demandKW:coolingDemandKW,ambientC}),served=p.status==='served'||p.status==='off';
  const reheatElectricKW=served&&reheatDemandKW<=reheatCapacity?reheatDemandKW/reheatEfficiency:null;
  const known=[p.electricInputKW,reheatElectricKW,base.auxiliaryKW].every(v=>Number.isFinite(v)&&v>=0);
  const status=!served?(p.status==='capacity-limited'?'unmet':'unknown'):reheatElectricKW===null?'unmet':known?'met':'unknown';
  const reason=!served?p.status:reheatElectricKW===null?'reheat-capacity-limited':!known?'missing-auxiliary-duty':null;
  profiles.set(c.conditionId,{...base,ambientC,ambientSource,coolingDemandKW,reheatDemandKW,condensateKgS,performance:p,coolingElectricKW:p.electricInputKW,reheatElectricKW,totalElectricKW:known?p.electricInputKW+reheatElectricKW+base.auxiliaryKW:null,status,reason});
 }
 const hourly=x.conditionIdsByHour.map((key,i)=>{
  if(key!==null&&(typeof key!=='string'||!profiles.has(key)))throw new RangeError('unknown scheduled condition at UTC hour '+i);
  const p=key===null?null:profiles.get(key);if(p)p.assignedHours++;
  return {hourUTC:new Date(start+i*3600000).toISOString(),conditionId:key,status:p?.status??'unknown',reason:p?.reason??(p?null:'missing-hour-condition'),coolingDemandKWh:p?.coolingDemandKW??null,deliveredCoolingKWh:p?.performance?.deliveredCoolingKW??null,unmetCoolingKWh:p?.performance?.unmetCoolingKW??null,reheatDemandKWh:p?.reheatDemandKW??null,condensateDemandKg:p?.condensateKgS==null?null:p.condensateKgS*3600,coolingElectricKWh:p?.coolingElectricKW??null,reheatElectricKWh:p?.reheatElectricKW??null,auxiliaryKWh:p?.auxiliaryKW??null,totalElectricKWh:p?.totalElectricKW??null};
 });
 const totals=Object.fromEntries(['coolingElectricKWh','reheatElectricKWh','auxiliaryKWh','totalElectricKWh'].map(k=>{const known=hourly.filter(r=>r[k]!==null),subtotal=known.length?known.reduce((s,r)=>s+r[k],0):null;return [k,{knownHours:known.length,knownSubtotalKWh:subtotal,annualKWh:known.length===n?subtotal:null}];}));
 const metHours=hourly.filter(r=>r.status==='met').length,unmetHours=hourly.filter(r=>r.status==='unmet').length;
 return {schema:'tensorarchitect.room-air-annual-cooling-account/1',association:{projectSHA256:h.association.projectSHA256,airHandoffInputSHA256:h.association.airHandoffInputSHA256,annualInputSHA256:await hashJSON(x),airSystemId,fanObjectId,plantSystemId,coolingObjectId,reheatObjectId},yearUTC:year,scheduleSource,boundarySource:source,conditions:[...profiles.values()],hourly,totals,coverage:{expectedHours:n,metHours,unmetHours,unknownHours:n-metHours-unmetHours},serviceQualifiedAnnualKWh:metHours===n?totals.totalElectricKWh.annualKWh:null,engineeringApproved:false,readyForConstruction:false,limitations:['Calendar repetition of verified steady ideal air conditions, prescribed outdoor state and room return; no dynamic load, humidity equilibrium, cycling, manufacturer qualification or installation approval.','Separate air-cooled plant and air network BIM identities, not proof of physical connections. Table includes unit running input only; explicit separately metered auxiliaries and resistance reheat, no heat recovery or fan/space-heating electricity.','Capacity-limited compressor operation is a calculated bounded candidate; retain its input and unmet thermal duty but do not infer achievable supply humidity, reheat or condensate. No inferred off-hours or building-level carbon ledger.']};
}
export async function verifyRoomAirAnnualCoolingAccount(raw,receipt){
 checkJSON(receipt);const expected=structuredClone(receipt),current=await buildRoomAirAnnualCoolingAccount(raw);if(await hashJSON(current)!==await hashJSON(expected))throw new RangeError('stale or altered room air annual cooling account');return current;
}
export async function buildRoomAirAnnualCoolingSchedules(raw,receipt){
 const r=await verifyRoomAirAnnualCoolingAccount(raw,receipt),a=r.association,fields=['hourUTC','conditionId','status','reason','coolingDemandKWh','deliveredCoolingKWh','unmetCoolingKWh','reheatDemandKWh','condensateDemandKg','coolingElectricKWh','reheatElectricKWh','auxiliaryKWh','totalElectricKWh'];
 return {association:a,hourlyCSV:csv([['projectSHA256','annualInputSHA256','coolingObjectId','reheatObjectId',...fields],...r.hourly.map(v=>[a.projectSHA256,a.annualInputSHA256,a.coolingObjectId,a.reheatObjectId,...fields.map(k=>v[k])])]),engineeringApproved:false};
}
