/** Integrate one replayed fan with the existing object-bound partition ledger, without filling missing duty. */
import {deriveConnectorPumpHourlySharedDevices} from '../hvac/connector-chilled-water-pump.js';
import {buildFanHourlySharedDevice} from '../electrical/fan-connector-power-handoff.js';
import {accountObjectBoundDynamicPartitions,accountStreamedObjectBoundDynamicPartitions} from './room-dynamic-coil-energy-account.js';
import {normalizeBuildingProject} from '../building-project.js';
import {normalizeOperationalEnergyInput} from '../operational-energy.js';
import {checkJSON,plain,hashJSON,finite,csv,sha256,utf8} from '../production-data.js';
const exact=(v,keys,label)=>{plain(v,keys,label);if(keys.some(k=>!Object.hasOwn(v,k)))throw new TypeError(label+' missing fields');};
const knownSum=values=>{const known=values.filter(v=>v!==null);return known.length?finite(known.reduce((a,b)=>a+b,0),'known direct energy',0):null;};
const receiptLimits={maxBytes:64*1024*1024,maxItems:3000000};
async function buildFanPartitionProductionCore(raw,loadPartition,withPump=false){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['partitionInput','otherSharedDevices','fan',...(withPump?['pump']:[])],'fan partition production input');
 exact(x.fan,['raw','receipt','evidence','powerReport','energyInput','schedule','report'],'fan replay input');
 const p=x.partitionInput,fan=x.fan,a=normalizeOperationalEnergyInput(p.accounting);
 if(!Array.isArray(x.otherSharedDevices)||x.otherSharedDevices.some(d=>d.use==='fans'))throw new RangeError('exclusive fan slot; other shared devices must exclude fans');
 const bridge=await buildFanHourlySharedDevice(fan.raw,fan.receipt,fan.evidence,fan.powerReport,fan.energyInput,fan.schedule,fan.report,{projectSHA256:p.expectedProjectSHA256,accounting:p.accounting});
 const fanId=fan.schedule.fanObjectId,streamed=loadPartition!==undefined,project=streamed?normalizeBuildingProject(fan.raw.batchInput.project):p.partitions?.[0]?.coilInput?.moistureInput?.jointInput?.dynamicInput?.project;
 if(streamed&&await hashJSON(project)!==p.expectedProjectSHA256)throw new RangeError('different fan partition project');
 const account=streamed?value=>accountStreamedObjectBoundDynamicPartitions(value,loadPartition):accountObjectBoundDynamicPartitions;
 if(!project)throw new RangeError('partition project required');
 const fanObject=project.bim?.elements?.find(e=>e.id===fanId);
 if(fanObject?.category!=='equipment'||fanObject.phase==='demolished'||x.otherSharedDevices.some(d=>d.objectId===fanId))throw new RangeError('fan must be unique active shared equipment');
 for(const part of streamed?[]:p.partitions){const m=part.coilInput.moistureInput,j=m.jointInput;if([...j.heatingTerminals.map(v=>v.objectId),...j.coolingTerminals.map(v=>v.equipment.id),...m.rooms.map(v=>v.objectId)].includes(fanId))throw new RangeError('fan cannot be dedicated partition equipment');}
 // Fan slot is explicitly excluded from this independent direct subtotal. Never expose its hypothetical grid/carbon result.
 const independent=await account({partitionInput:p,sharedDevices:x.otherSharedDevices});
 if(independent.equipmentCoverage.dedicatedEquipmentIds.includes(fanId))throw new RangeError('fan cannot be dedicated partition equipment');
 let pumpBridge=null,pumpHours=new Map(),pumpDevices=[];
 if(withPump){
  const d=x.pump;exact(d,['raw','receipt','basis','pumpReceipt','electricBasis','electricReceipt','schedule'],'pump replay input');
  if(x.otherSharedDevices.some(v=>v.use==='pumps')||a.steps.some(s=>s.electricLoadsKW.pumps!==0))throw new RangeError('exclusive zero pump slot required');
  pumpBridge=await deriveConnectorPumpHourlySharedDevices(d.raw,d.receipt,d.basis,d.pumpReceipt,d.electricBasis,d.electricReceipt,p.accounting,d.schedule);
  if(pumpBridge.association.projectSHA256!==p.expectedProjectSHA256)throw new RangeError('different pump partition project');
  const excluded=new Set([fanId,...independent.equipmentCoverage.dedicatedEquipmentIds,...x.otherSharedDevices.map(v=>v.objectId)]);
  pumpDevices=pumpBridge.sharedDevices;
  if(pumpDevices.some(v=>excluded.has(v.objectId)))throw new RangeError('pump cannot overlap dedicated or shared equipment');
  pumpHours=new Map(pumpBridge.hourly.map(h=>[h.hourUTC,h]));
 }
 const known=new Map(bridge.knownHourly.map(h=>[h.hourUTC,h.powerKW]));
 const selected=a.steps.filter(s=>{const h=new Date(Date.parse(s.start)).toISOString();return known.has(h)&&(!withPump||pumpHours.get(h)?.complete);}).map(s=>{const h=new Date(Date.parse(s.start)).toISOString();return {...s,start:h,end:new Date(Date.parse(s.end)).toISOString(),electricLoadsKW:{...s.electricLoadsKW,fans:known.get(h),...(withPump?{pumps:pumpHours.get(h).knownPumpKW}:{})}};});
 const device={objectId:fanId,use:'fans',source:'replayed fan energy receipt '+bridge.association.fanEnergyReceiptSHA256,hourly:bridge.knownHourly};
 const selectedHours=new Set(selected.map(s=>s.start));
 const coupled=selected.length?await account({partitionInput:{...p,accounting:{...a,period:{start:new Date(Date.parse(a.period.start)).toISOString(),end:new Date(Date.parse(a.period.end)).toISOString()},steps:selected}},sharedDevices:[device,...pumpDevices,...x.otherSharedDevices].map(d=>({...d,hourly:d.hourly.filter(h=>selectedHours.has(h.hourUTC))}))}):null;
 const coupledHours=new Map((coupled?.partition.hourly??[]).map(h=>[h.hourUTC,h]));
 const hourly=independent.partition.hourly.map(h=>{const fanKWh=known.get(h.hourUTC)??null,pumpHour=pumpHours.get(h.hourUTC),pumpKWh=pumpHour?(pumpHour.missingDeviceIds.length===pumpDevices.length?null:pumpHour.knownPumpKW):null,other=h.knownSharedElectricKWh,deviceKWh=h.knownDeviceElectricKWh,c=coupledHours.get(h.hourUTC);return {hourUTC:h.hourUTC,fanKWh,knownNonFanSharedKWh:other,knownDedicatedKWh:deviceKWh,knownDirectKWh:knownSum([fanKWh,other,deviceKWh,pumpKWh]),...(withPump?{knownPumpKWh:pumpKWh,pumpComplete:pumpHour?.complete===true}:{}),completeDirectKWh:c?.completeDirectElectricKWh??null,gridImportKWh:c?.gridImportKWh??null,operationalKgCO2e:c?.operationalKgCO2e??null,accounted:c?.accounted===true,reason:fanKWh===null?(bridge.missingBaseHours.includes(h.hourUTC)?'missing-base-hour':'missing-fan-duty'):withPump&&!pumpHour?.complete?'missing-pump-duty':(c?.reason??null)};});
 const summary={knownFanKWh:knownSum(hourly.map(h=>h.fanKWh)),knownNonFanSharedKWh:knownSum(hourly.map(h=>h.knownNonFanSharedKWh)),...(withPump?{knownPumpKWh:knownSum(hourly.map(h=>h.knownPumpKWh))}:{}),knownDedicatedKWh:knownSum(hourly.map(h=>h.knownDedicatedKWh)),knownDirectKWh:knownSum(hourly.map(h=>h.knownDirectKWh)),completeDirectKWh:hourly.every(h=>h.accounted)?knownSum(hourly.map(h=>h.completeDirectKWh)):null,accountedHours:hourly.filter(h=>h.accounted).length,declaredHours:hourly.length};
 // Coverage is independent of the existence of a complete coupled hour. Never infer
 // per-device thermal duty from a partition-level aggregate or classify unbound equipment.
 const association={projectSHA256:p.expectedProjectSHA256,inputSHA256:await hashJSON(x),fanEnergyReceiptSHA256:bridge.association.fanEnergyReceiptSHA256};
 let equipmentDutyCoverage;
 if(withPump){
  const {dedicatedEquipmentIds,sharedEquipmentIds,unboundActiveEquipmentIds,activeEquipmentCount}=independent.equipmentCoverage;
  const observed=new Map([[fanId,{role:'fan',knownHours:bridge.knownHourly.length}],...pumpDevices.map(d=>[d.objectId,{role:'pump',knownHours:d.hourly.length}]),...x.otherSharedDevices.map(d=>[d.objectId,{role:d.use,knownHours:d.hourly.length}])]);
  const ids=[...dedicatedEquipmentIds,...sharedEquipmentIds,...unboundActiveEquipmentIds].sort();
  if(ids.length!==activeEquipmentCount||new Set(ids).size!==ids.length||[...observed.keys()].some(id=>!ids.includes(id)))throw new RangeError('equipment duty inventory differs');
  const dedicated=new Set(dedicatedEquipmentIds),declaredHours=hourly.length;
  const rows=ids.map(objectId=>{const o=observed.get(objectId),role=o?.role??(dedicated.has(objectId)?'dedicated-thermal':'unknown'),knownHours=o?.knownHours??null;
   return {objectId,role,status:o?(knownHours===declaredHours?'complete-hourly-power':knownHours?'partial-hourly-power':'no-known-hourly-power'):dedicated.has(objectId)?'bound-aggregate-only':'unbound-applicability-unknown',knownHours,missingHours:knownHours===null?null:declaredHours-knownHours};});
  const fields=['objectId','role','status','knownHours','missingHours'];
  const content=csv([['projectSHA256','sourceRevision','inputSHA256','declaredHours',...fields],...rows.map(r=>[association.projectSHA256,project.revision,association.inputSHA256,declaredHours,...fields.map(k=>r[k])])]);
  equipmentDutyCoverage={projectSHA256:association.projectSHA256,sourceRevision:project.revision,inputSHA256:association.inputSHA256,declaredHours,activeEquipmentCount,rows,coverageFile:{name:'equipment-duty-coverage.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},engineeringApproved:false};
 }
 return {schema:withPump?'tensorarchitect.streamed-fan-pump-partition-production/1':streamed?'tensorarchitect.streamed-fan-partition-production/1':'tensorarchitect.fan-partition-production/1',association,fanObjectId:fanId,...(withPump?{pumpBridge,equipmentDutyCoverage}:{}),missingDutyHours:bridge.missingDutyHours,missingBaseHours:bridge.missingBaseHours,summary,hourly,coupled,engineeringApproved:false,readyForConstruction:false,limitations:[...(withPump?['One consistent replayed chilled-water pump inventory, exclusive zero pump slot, incomplete pump hours excluded from grid and carbon. Known pump subtotal is separate from nonfan shared electricity. No plant/room thermal coupling or installation approval.']:[]),'One replayed fan with an exclusive fan slot. Independent nonfan shared and dedicated direct electricity remains visible; unknown fan hours are excluded from coupled grid and carbon. Declared independent thermal partitions only, not whole-building certification or annualization.']};
}
export async function buildFanPartitionProduction(raw){return buildFanPartitionProductionCore(raw);}
/** The manifest binds ordered raw partitions; every loader invocation is digest-checked by the existing solver. */
export async function buildStreamedFanPartitionProduction(raw,loadPartition){
 if(typeof loadPartition!=='function')throw new TypeError('partition loader required');
 const result=await buildFanPartitionProductionCore(raw,loadPartition);checkJSON(result,receiptLimits);return result;
}
export async function verifyStreamedFanPartitionProduction(raw,loadPartition,receipt){
 checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),current=await buildStreamedFanPartitionProduction(raw,loadPartition);if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered streamed fan partition production receipt');return current;
}
export async function verifyFanPartitionProduction(raw,receipt){checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),current=await buildFanPartitionProduction(raw);if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered fan partition production receipt');return current;}

/** Replays both connector duties and only posts complete common hours into the existing streamed ledger. */
export async function buildStreamedFanPumpPartitionProduction(raw,loadPartition){
 if(typeof loadPartition!=='function')throw new TypeError('partition loader required');
 const result=await buildFanPartitionProductionCore(raw,loadPartition,true);checkJSON(result,receiptLimits);return result;
}
export async function verifyStreamedFanPumpPartitionProduction(raw,loadPartition,receipt){
 checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),current=await buildStreamedFanPumpPartitionProduction(raw,loadPartition);if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered streamed fan pump partition production receipt');return current;
}
