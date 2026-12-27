/** Integrate one replayed fan with the existing object-bound partition ledger, without filling missing duty. */
import {buildFanHourlySharedDevice} from '../electrical/fan-connector-power-handoff.js';
import {accountObjectBoundDynamicPartitions} from './room-dynamic-coil-energy-account.js';
import {normalizeOperationalEnergyInput} from '../operational-energy.js';
import {checkJSON,plain,hashJSON,finite} from '../production-data.js';
const exact=(v,keys,label)=>{plain(v,keys,label);if(keys.some(k=>!Object.hasOwn(v,k)))throw new TypeError(label+' missing fields');};
const knownSum=values=>{const known=values.filter(v=>v!==null);return known.length?finite(known.reduce((a,b)=>a+b,0),'known direct energy',0):null;};
const receiptLimits={maxBytes:64*1024*1024,maxItems:3000000};
export async function buildFanPartitionProduction(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['partitionInput','otherSharedDevices','fan'],'fan partition production input');
 exact(x.fan,['raw','receipt','evidence','powerReport','energyInput','schedule','report'],'fan replay input');
 const p=x.partitionInput,fan=x.fan,a=normalizeOperationalEnergyInput(p.accounting);
 if(!Array.isArray(x.otherSharedDevices)||x.otherSharedDevices.some(d=>d.use==='fans'))throw new RangeError('exclusive fan slot; other shared devices must exclude fans');
 const bridge=await buildFanHourlySharedDevice(fan.raw,fan.receipt,fan.evidence,fan.powerReport,fan.energyInput,fan.schedule,fan.report,{projectSHA256:p.expectedProjectSHA256,accounting:p.accounting});
 const fanId=fan.schedule.fanObjectId,project=p.partitions?.[0]?.coilInput?.moistureInput?.jointInput?.dynamicInput?.project;
 if(!project)throw new RangeError('partition project required');
 const fanObject=project.bim?.elements?.find(e=>e.id===fanId);
 if(fanObject?.category!=='equipment'||fanObject.phase==='demolished'||x.otherSharedDevices.some(d=>d.objectId===fanId))throw new RangeError('fan must be unique active shared equipment');
 for(const part of p.partitions){const m=part.coilInput.moistureInput,j=m.jointInput;if([...j.heatingTerminals.map(v=>v.objectId),...j.coolingTerminals.map(v=>v.equipment.id),...m.rooms.map(v=>v.objectId)].includes(fanId))throw new RangeError('fan cannot be dedicated partition equipment');}
 // Fan slot is explicitly excluded from this independent direct subtotal. Never expose its hypothetical grid/carbon result.
 const independent=await accountObjectBoundDynamicPartitions({partitionInput:p,sharedDevices:x.otherSharedDevices});
 const known=new Map(bridge.knownHourly.map(h=>[h.hourUTC,h.powerKW]));
 const selected=a.steps.filter(s=>known.has(new Date(Date.parse(s.start)).toISOString())).map(s=>({...s,start:new Date(Date.parse(s.start)).toISOString(),end:new Date(Date.parse(s.end)).toISOString(),electricLoadsKW:{...s.electricLoadsKW,fans:known.get(new Date(Date.parse(s.start)).toISOString())}}));
 const device={objectId:fanId,use:'fans',source:'replayed fan energy receipt '+bridge.association.fanEnergyReceiptSHA256,hourly:bridge.knownHourly};
 const coupled=selected.length?await accountObjectBoundDynamicPartitions({partitionInput:{...p,accounting:{...a,period:{start:new Date(Date.parse(a.period.start)).toISOString(),end:new Date(Date.parse(a.period.end)).toISOString()},steps:selected}},sharedDevices:[device,...x.otherSharedDevices.map(d=>({...d,hourly:d.hourly.filter(h=>known.has(h.hourUTC))}))]}):null;
 const coupledHours=new Map((coupled?.partition.hourly??[]).map(h=>[h.hourUTC,h]));
 const hourly=independent.partition.hourly.map(h=>{const fanKWh=known.get(h.hourUTC)??null,other= h.knownSharedElectricKWh,deviceKWh=h.knownDeviceElectricKWh,c=coupledHours.get(h.hourUTC);return {hourUTC:h.hourUTC,fanKWh,knownNonFanSharedKWh:other,knownDedicatedKWh:deviceKWh,knownDirectKWh:knownSum([fanKWh,other,deviceKWh]),completeDirectKWh:c?.completeDirectElectricKWh??null,gridImportKWh:c?.gridImportKWh??null,operationalKgCO2e:c?.operationalKgCO2e??null,accounted:c?.accounted===true,reason:fanKWh===null?(bridge.missingBaseHours.includes(h.hourUTC)?'missing-base-hour':'missing-fan-duty'):(c?.reason??null)};});
 const summary={knownFanKWh:knownSum(hourly.map(h=>h.fanKWh)),knownNonFanSharedKWh:knownSum(hourly.map(h=>h.knownNonFanSharedKWh)),knownDedicatedKWh:knownSum(hourly.map(h=>h.knownDedicatedKWh)),knownDirectKWh:knownSum(hourly.map(h=>h.knownDirectKWh)),completeDirectKWh:hourly.every(h=>h.accounted)?knownSum(hourly.map(h=>h.completeDirectKWh)):null,accountedHours:hourly.filter(h=>h.accounted).length,declaredHours:hourly.length};
 return {schema:'tensorarchitect.fan-partition-production/1',association:{projectSHA256:p.expectedProjectSHA256,inputSHA256:await hashJSON(x),fanEnergyReceiptSHA256:bridge.association.fanEnergyReceiptSHA256},fanObjectId:fanId,missingDutyHours:bridge.missingDutyHours,missingBaseHours:bridge.missingBaseHours,summary,hourly,coupled,engineeringApproved:false,readyForConstruction:false,limitations:['One replayed fan with an exclusive fan slot. Independent nonfan shared and dedicated direct electricity remains visible; unknown fan hours are excluded from coupled grid and carbon. Declared independent thermal partitions only, not whole-building certification or annualization.']};
}
export async function verifyFanPartitionProduction(raw,receipt){checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),current=await buildFanPartitionProduction(raw);if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered fan partition production receipt');return current;}
