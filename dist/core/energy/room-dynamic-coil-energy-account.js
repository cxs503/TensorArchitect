/** WP-012: actual dedicated sensible and neutral-coil device electricity into the existing interval ledger. */
import {buildDynamicRoomCoilFeedbackWithJoint} from '../hvac/room-dynamic-moisture-service.js';
import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
import {checkJSON,plain,text,hashJSON,csv} from '../production-data.js';
import {buildSharedDeviceEnergyRows} from './shared-device-energy-rows.js';
import {buildDedicatedDeviceEnergyRows} from './dedicated-device-energy-rows.js';
const basis='selected-room-electricity-base-excludes-joined-devices-other-slot-reserved';
const exact=(x,keys,label)=>{plain(x,keys,label);if(keys.some(k=>!Object.hasOwn(x,k)))throw new TypeError(label+' missing fields');};
const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
// Bounded generated receipts can exceed raw input size; keep raw input guards unchanged.
const receiptLimits={maxBytes:64*1024*1024,maxItems:3000000};
const known=v=>Number.isFinite(v)&&v>=0;
const sum=vs=>vs.reduce((a,b)=>a+b,0);
const nullableSum=vs=>vs.length?sum(vs):null;
const completeSum=vs=>vs.every(known)?sum(vs):null;
export async function accountRoomDynamicCoilEnergy(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['basis','source','expectedProjectSHA256','coilInput','accounting'],'dynamic coil energy input');
 if(x.basis!==basis)throw new RangeError('explicit exclusive device electricity boundary required');text(x.source,'electricity boundary source');
 const {joint,coil}=await buildDynamicRoomCoilFeedbackWithJoint(x.coilInput),jointSHA256=await hashJSON(joint);
 if(joint.association.projectSHA256!==x.expectedProjectSHA256||coil.association.projectSHA256!==x.expectedProjectSHA256||coil.association.jointSHA256!==jointSHA256)throw new RangeError('different project or sensible state history');
 const a=normalizeOperationalEnergyInput(x.accounting),rooms=joint.rooms.filter(r=>r.zoneId!==null),area=sum(rooms.map(r=>r.areaM2)),n=joint.thermalCoverage.expectedHours;
 if(!close(a.boundary.floorAreaM2,area))throw new RangeError('ledger area must match selected current rooms');
 if(a.period.start!==joint.period.start||a.period.end!==joint.period.end||a.systems.heating.carrier!=='none'||a.systems.cooling.carrier!=='none')throw new RangeError('exact UTC period and direct-electric ledger without thermal reconversion required');
 const start=Date.parse(a.period.start),stamp=i=>new Date(start+i*3600000).toISOString(),base=new Map();
 for(const s of a.steps){const i=(Date.parse(s.start)-start)/3600000;if(!Number.isInteger(i)||i<0||i>=n||s.start!==stamp(i)||s.end!==stamp(i+1))throw new RangeError('exact hourly ledger intervals required');if(s.electricLoadsKW.other!==0)throw new RangeError('base other slot reserved for joined device electricity');base.set(i,s);}
 const byJoint=new Map(joint.hourly.map(h=>[h.hourUTC+'|'+h.zoneId,h])),byCoil=new Map(coil.hourly.map(h=>[h.hourUTC+'|'+h.zoneId,h]));
 const components=['heatingElectricKWh','coolingElectricKWh','latentElectricKWh'],roomRows=[],hourly=[],steps=[];
 for(let i=0;i<n;i++){
  const hourUTC=stamp(i),rr=rooms.map(r=>{const j=byJoint.get(hourUTC+'|'+r.zoneId),c=byCoil.get(hourUTC+'|'+r.zoneId),usable=j?.numericallyUsable===true;
   const heating=usable&&known(j.heatingElectricKWh)?j.heatingElectricKWh:null,cooling=usable&&known(j.coolingElectricKWh)?j.coolingElectricKWh:null,latent=known(c?.coil.totalElectricKWh)?c.coil.totalElectricKWh:null;
   if(latent!==null&&(![c.coil.unitElectricKWh,c.coil.reheatElectricKWh,c.coil.auxiliaryElectricKWh].every(known)||!close(latent,sum([c.coil.unitElectricKWh,c.coil.reheatElectricKWh,c.coil.auxiliaryElectricKWh]))))throw new RangeError('coil component electricity mismatch');
   const service=usable&&known(j.heatingUnmetHours)&&known(j.coolingUnmetHours)?j.heatingUnmetHours<=1e-9&&j.coolingUnmetHours<=1e-9:null;
   return {hourUTC,spaceId:r.spaceId,zoneId:r.zoneId,levelId:r.levelId,heatingObjectId:j?.heatingObjectId??null,coolingObjectId:j?.coolingObjectId??null,latentObjectId:c?.objectId??null,heatingElectricKWh:heating,coolingElectricKWh:cooling,latentElectricKWh:latent,deviceElectricKWh:completeSum([heating,cooling,latent]),sensibleServiceMet:service,humidityEndpointMet:c?.endpointServiceMet??null,condensateKg:c?.condensateKg??null};
  });roomRows.push(...rr);
  const s=base.get(i),deviceElectricKWh=completeSum(rr.map(r=>r.deviceElectricKWh)),accounted=!!s&&deviceElectricKWh!==null;
  if(accounted)steps.push({...s,electricLoadsKW:{...s.electricLoadsKW,other:deviceElectricKWh}});
  hourly.push({hourUTC,baseIntervalId:s?.id??null,accounted,reason:!s?'missing-base-hour':deviceElectricKWh===null?'unknown-device-electricity':null,deviceElectricKWh,knownDeviceElectricKWh:nullableSum(rr.flatMap(r=>components.map(k=>r[k])).filter(known)),gridImportKWh:null,operationalKgCO2e:null});
 }
 const ledger=steps.length?calculateOperationalEnergy({...a,steps}):null,byId=new Map((ledger?.results.steps??[]).map(s=>[s.id,s]));
 for(const r of hourly){if(!r.accounted)continue;const s=byId.get(r.baseIntervalId);if(!close(s.otherElectricityKWh,r.deviceElectricKWh))throw new RangeError('direct device electricity and ledger disagree');r.gridImportKWh=s.gridImportKWh;r.operationalKgCO2e=s.operationalKgCO2e;}
 const full=hourly.every(h=>h.accounted),completeDevices=roomRows.every(r=>r.deviceElectricKWh!==null),allSensible=roomRows.every(r=>r.sensibleServiceMet===true),allHumidity=roomRows.every(r=>r.humidityEndpointMet===true);
 const summary={expectedBuildingRooms:joint.thermalCoverage.expectedRooms,selectedRooms:rooms.length,selectedAreaM2:area,expectedRoomHours:rooms.length*n,knownDeviceRoomHours:roomRows.filter(r=>r.deviceElectricKWh!==null).length,accountedHours:steps.length,expectedHours:n,knownComponentElectricKWh:Object.fromEntries(components.map(k=>[k,nullableSum(roomRows.map(r=>r[k]).filter(known))])),completeSelectedDeviceElectricKWh:completeDevices?sum(roomRows.map(r=>r.deviceElectricKWh)):null,knownGridImportKWh:ledger?.results.totals.gridImportKWh??null,completeSelectedGridImportKWh:full?ledger.results.totals.gridImportKWh:null,knownOperationalKgCO2e:ledger?.results.totals.operationalKgCO2e??null,completeSelectedOperationalKgCO2e:full?ledger.results.totals.operationalKgCO2e:null,allSelectedSensibleServiceMet:allSensible,allSelectedHumidityEndpointsMet:allHumidity,knownUnmetSensibleRoomHours:roomRows.filter(r=>r.sensibleServiceMet===false).length,knownUnmetHumidityRoomHours:roomRows.filter(r=>r.humidityEndpointMet===false).length,unknownSensibleRoomHours:roomRows.filter(r=>r.sensibleServiceMet===null).length,unknownHumidityRoomHours:roomRows.filter(r=>r.humidityEndpointMet===null).length,completeCalendarYear:full&&ledger.coverage.periodStatus==='annual',buildingEnergyVerified:false,engineeringApproved:false};
 return {schema:'tensorarchitect.dynamic-room-coil-energy-account/1',association:{projectSHA256:x.expectedProjectSHA256,inputSHA256:await hashJSON(x),jointSHA256,coilSHA256:await hashJSON(coil)},period:joint.period,summary,hourly,roomRows,ledger,limitations:['Actual modelled device electricity is posted once in reserved other electricity; room-level end uses are separate. No thermal energy is converted again. Base fan/pump/light/equipment loads require explicit non-overlap and independent source; no equipment-level proof of their disjointness.','Selected room area, no whole-building acceptance. Missing device electricity or base hour excludes that interval from grid/carbon accounting; known independent components remain visible. No annualization.','Humidity endpoint and sensible service coverage are not complete comfort certification or equal-service savings. No shared plant, cycling, installed system or regulatory approval.'],engineeringApproved:false};
}
export async function verifyRoomDynamicCoilEnergy(raw,receipt){checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),r=await accountRoomDynamicCoilEnergy(raw);if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered dynamic coil energy receipt');return r;}
export async function buildRoomDynamicCoilEnergySchedule(raw,receipt){
 const r=await verifyRoomDynamicCoilEnergy(raw,receipt),fields=['hourUTC','spaceId','zoneId','levelId','heatingObjectId','coolingObjectId','latentObjectId','heatingElectricKWh','coolingElectricKWh','latentElectricKWh','deviceElectricKWh','sensibleServiceMet','humidityEndpointMet','condensateKg'],hours=['hourUTC','baseIntervalId','accounted','reason','deviceElectricKWh','knownDeviceElectricKWh','gridImportKWh','operationalKgCO2e'];
 const table=(fields,rows)=>csv([['projectSHA256','inputSHA256','coilSHA256',...fields],...rows.map(v=>[r.association.projectSHA256,r.association.inputSHA256,r.association.coilSHA256,...fields.map(k=>v[k])])]);return {association:r.association,summary:r.summary,roomCSV:table(fields,r.roomRows),hourlyCSV:table(hours,r.hourly),engineeringApproved:false};
}

/** Bounded composition only: independently sourced partitions, one shared electricity/PV ledger. */
function partitionEnergyProjection(p,r){
 return {association:r.association,roomIds:p.coilInput.moistureInput.jointInput.dynamicInput.roomBindings.map(b=>b.spaceId),summary:r.summary,hourly:r.hourly.map(h=>({hourUTC:h.hourUTC,deviceElectricKWh:h.deviceElectricKWh,knownDeviceElectricKWh:h.knownDeviceElectricKWh}))};
}
async function accountIndependentDynamicPartitionsCore(raw,excludeShared,onPartition,loadPartition){
 checkJSON(raw);const x=structuredClone(raw),streamed=loadPartition!==undefined;exact(x,['basis','source','expectedProjectSHA256',streamed?'partitionSHA256s':'partitions','accounting'],'independent dynamic partitions');
 if(x.basis!=='declared-independent-thermal-partitions-disjoint-devices-one-shared-ledger')throw new RangeError('explicit independent partition boundary required');text(x.source,'partition independence source');
 const inventory=streamed?x.partitionSHA256s:x.partitions;
 if(!Array.isArray(inventory)||!inventory.length||inventory.length>64)throw new RangeError('bounded partition count required');
 if(streamed&&(typeof loadPartition!=='function'||inventory.some(h=>typeof h!=='string'||!(/^[a-f0-9]{64}$/).test(h))||new Set(inventory).size!==inventory.length))throw new RangeError('unique ordered partition SHA256 manifest and loader required');
 const a=normalizeOperationalEnergyInput(x.accounting);if(a.systems.heating.carrier!=='none'||a.systems.cooling.carrier!=='none')throw new RangeError('direct electricity only');
 const start=Date.parse(a.period.start),n=(Date.parse(a.period.end)-start)/3600000,stamp=i=>new Date(start+i*3600000).toISOString();
 if(!Number.isInteger(n)||n<1||n>8784||a.period.start!==stamp(0))throw new RangeError('exact UTC hourly period required');
 const base=new Map();for(const s of a.steps){const i=(Date.parse(s.start)-start)/3600000;if(!Number.isInteger(i)||i<0||i>=n||s.start!==stamp(i)||s.end!==stamp(i+1)||s.electricLoadsKW.other!==0)throw new RangeError('exact hourly base; other electricity reserved');base.set(i,s);}
 // A blocked shared ledger is not a zero-load ledger. Validate its declared template, then omit every shared interval.
 if(excludeShared)base.clear();
 const ids=new Set(),devices=new Set(),parts=[];let expected=null,area=0;
 for(const [index,entry] of inventory.entries()){
  let p=entry;
  if(streamed){const supplied=await loadPartition(index,entry);checkJSON(supplied);p=structuredClone(supplied);if(await hashJSON(p)!==entry)throw new RangeError('partition input digest differs from manifest');}
  const m=p.coilInput.moistureInput,j=m.jointInput,d=j.dynamicInput;
  for(const b of d.roomBindings){if(ids.has(b.spaceId))throw new RangeError('duplicate partition room');ids.add(b.spaceId);}
  for(const id of [...j.heatingTerminals.map(v=>v.objectId),...j.coolingTerminals.map(v=>v.equipment.id),...m.rooms.map(v=>v.objectId)]){if(devices.has(id))throw new RangeError('duplicate partition device');devices.add(id);}
  if(p.expectedProjectSHA256!==x.expectedProjectSHA256)throw new RangeError('partition project revision differs');
  if(p.accounting.steps.some(s=>s.pvGenerationKW!==0||Object.values(s.electricLoadsKW).some(v=>v!==0)))throw new RangeError('partition ledger cannot own shared loads or PV');
  const r=await accountRoomDynamicCoilEnergy(p);
  if(r.period.start!==a.period.start||r.period.end!==a.period.end)throw new RangeError('partition period differs');
  if(expected!==null&&expected!==r.summary.expectedBuildingRooms)throw new RangeError('partition inventory differs');expected=r.summary.expectedBuildingRooms;area+=r.summary.selectedAreaM2;
  parts.push(partitionEnergyProjection(p,r));
  if(onPartition)await onPartition(p,r,index);
 }
 const allRooms=ids.size===expected;if(allRooms&&!close(a.boundary.floorAreaM2,area))throw new RangeError('whole inventory area differs');
 const steps=[],hourly=Array.from({length:n},(_,i)=>{const s=base.get(i),v=parts.map(p=>p.hourly[i]);if(v.some(h=>h.hourUTC!==stamp(i)))throw new RangeError('partition hour differs');const deviceElectricKWh=allRooms?completeSum(v.map(h=>h.deviceElectricKWh)):null,accounted=!!s&&deviceElectricKWh!==null;if(accounted)steps.push({...s,electricLoadsKW:{...s.electricLoadsKW,other:deviceElectricKWh}});return {hourUTC:stamp(i),baseIntervalId:s?.id??null,accounted,reason:!allRooms?'incomplete-room-inventory':!s?'missing-base-hour':deviceElectricKWh===null?'unknown-device-electricity':null,deviceElectricKWh,knownDeviceElectricKWh:nullableSum(v.map(h=>h.knownDeviceElectricKWh).filter(known)),gridImportKWh:null,operationalKgCO2e:null};});
 const ledger=steps.length?calculateOperationalEnergy({...a,steps}):null,byId=new Map((ledger?.results.steps??[]).map(s=>[s.id,s]));for(const h of hourly){if(!h.accounted)continue;const s=byId.get(h.baseIntervalId);if(!close(s.otherElectricityKWh,h.deviceElectricKWh))throw new RangeError('partition electricity and shared ledger differ');h.gridImportKWh=s.gridImportKWh;h.operationalKgCO2e=s.operationalKgCO2e;}
 // Preserve independent declared shared electrical uses even if a thermal partition is absent.
 const uses=['fans','pumps','lighting','equipment'];
 const checkedSum=values=>{const result=nullableSum(values.filter(known));if(result!==null&&!known(result))throw new RangeError('nonfinite direct electricity subtotal');return result;};
 for(const [i,h] of hourly.entries()){
  const s=base.get(i);h.sharedElectricitySource=s?.source??null;
  h.sharedElectricityKWh=Object.fromEntries(uses.map(k=>[k,s?s.electricLoadsKW[k]:null])); // exact one-hour intervals above
  h.knownSharedElectricKWh=checkedSum(Object.values(h.sharedElectricityKWh));
  h.knownDirectElectricKWh=checkedSum([h.knownSharedElectricKWh,h.knownDeviceElectricKWh]);
  h.completeDirectElectricKWh=h.accounted?checkedSum([h.knownSharedElectricKWh,h.deviceElectricKWh]):null;
 }
 const directElectricity={scope:'declared-shared-uses-and-known-dedicated-devices',declaredHours:n,sharedSuppliedHours:base.size,missingSharedHours:n-base.size,deviceCompleteHours:hourly.filter(h=>h.deviceElectricKWh!==null).length,completeDirectHours:steps.length,knownSharedByUseKWh:Object.fromEntries(uses.map(k=>[k,checkedSum(hourly.map(h=>h.sharedElectricityKWh[k]))])),knownSharedKWh:checkedSum(hourly.map(h=>h.knownSharedElectricKWh)),knownDeviceKWh:checkedSum(hourly.map(h=>h.knownDeviceElectricKWh)),knownDirectKWh:checkedSum(hourly.map(h=>h.knownDirectElectricKWh)),completeDirectKWh:steps.length===n?checkedSum(hourly.map(h=>h.completeDirectElectricKWh)):null};
 const complete=steps.length===n;return {schema:streamed?'tensorarchitect.streamed-independent-dynamic-partition-energy/1':'tensorarchitect.independent-dynamic-partition-energy/2',association:{projectSHA256:x.expectedProjectSHA256,inputSHA256:await hashJSON(x)},summary:{expectedRooms:expected,boundRooms:ids.size,selectedAreaM2:area,expectedHours:n,accountedHours:steps.length,completeRoomInventory:allRooms,completePeriod:complete,completeCalendarYear:complete&&ledger.coverage.periodStatus==='annual',completeTotals:complete?ledger.results.totals:null,knownTotals:ledger?.results.totals??null,thermalCouplingVerified:false,buildingEnergyVerified:false,engineeringApproved:false},partitions:parts,hourly,ledger,directElectricity,limitations:['Independent thermal partitions and disjoint electrical boundaries are declared by source, not inferred or independently verified; no inter-partition heat transfer or shared plant coupling. Shared fan/pump/lighting/equipment loads remain explicitly supplied, not independently verified. Known direct electricity includes independent known shared loads and dedicated components even when coupled accounting is unavailable; it is not complete demand unless every declared room and hour is accounted. No annualization, no capacity limit relaxation, no engineering approval.']};
}
export async function accountIndependentDynamicPartitions(raw){return accountIndependentDynamicPartitionsCore(raw,false);}
/** Opt-in bounded sequential input; the manifest commits to each independently guarded partition.
 * The loader is a local execution dependency, not part of the JSON or an authorization to fetch URLs.
 * No inter-partition heat transfer, shared plant or equipment-level shared-load proof is implied.
 */
export async function accountStreamedIndependentDynamicPartitions(manifest,loadPartition){
 if(typeof loadPartition!=='function')throw new TypeError('partition loader required');
 const r=await accountIndependentDynamicPartitionsCore(manifest,false,undefined,loadPartition);
 checkJSON(r,receiptLimits);return r;
}
export async function verifyStreamedIndependentDynamicPartitions(manifest,loadPartition,receipt){
 checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),r=await accountStreamedIndependentDynamicPartitions(manifest,loadPartition);
 if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered streamed partition energy receipt');return r;
}
export async function buildStreamedIndependentDynamicPartitionEnergySchedule(manifest,loadPartition,receipt){
 return partitionEnergyScheduleFromVerifiedReceipt(await verifyStreamedIndependentDynamicPartitions(manifest,loadPartition,receipt));
}

/** Dedicated room results only; never issue a combined grid/carbon ledger when all shared duty is unknown. */
export async function accountDedicatedDynamicPartitions(raw){
 const r=await accountIndependentDynamicPartitionsCore(raw,true),d=r.directElectricity,s=r.summary;
 return {schema:'tensorarchitect.dedicated-dynamic-partitions/1',association:{...r.association,scope:'dedicated-only-no-shared-ledger'},summary:{expectedRooms:s.expectedRooms,boundRooms:s.boundRooms,selectedAreaM2:s.selectedAreaM2,expectedHours:s.expectedHours,completeRoomInventory:s.completeRoomInventory,deviceCompleteHours:d.deviceCompleteHours,knownDeviceKWh:d.knownDeviceKWh,engineeringApproved:false},partitions:r.partitions.map(p=>({association:p.association,roomIds:p.roomIds,knownComponentElectricKWh:p.summary.knownComponentElectricKWh,knownDeviceRoomHours:p.summary.knownDeviceRoomHours,expectedRoomHours:p.summary.expectedRoomHours,hourly:p.hourly})),hourly:r.hourly.map(h=>({hourUTC:h.hourUTC,deviceElectricKWh:h.deviceElectricKWh,knownDeviceElectricKWh:h.knownDeviceElectricKWh})),limitations:['Dedicated independent room electricity only; shared duty, combined grid import, PV and carbon are not evaluated. No whole-building or engineering approval.']};
}
export async function verifyIndependentDynamicPartitionEnergy(raw,receipt){checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),r=await accountIndependentDynamicPartitions(raw);if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered partition energy receipt');return r;}
export async function buildIndependentDynamicPartitionEnergySchedule(raw,receipt){
 return partitionEnergyScheduleFromVerifiedReceipt(await verifyIndependentDynamicPartitionEnergy(raw,receipt));
}
// Serialize one replay-verified partition receipt for both public delivery entry points.
function partitionEnergyScheduleFromVerifiedReceipt(r){
 const a=r.association,fields=['hourUTC','baseIntervalId','accounted','reason','deviceElectricKWh','knownDeviceElectricKWh','gridImportKWh','operationalKgCO2e','sharedElectricitySource','sharedElectricityKWh','knownSharedElectricKWh','knownDirectElectricKWh','completeDirectElectricKWh'];
 return {association:a,summary:r.summary,directElectricity:r.directElectricity,hourlyCSV:csv([['projectSHA256','inputSHA256',...fields],...r.hourly.map(h=>[a.projectSHA256,a.inputSHA256,...fields.map(k=>k==='sharedElectricityKWh'?JSON.stringify(h[k]):k==='sharedElectricitySource'&&typeof h[k]==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(h[k])?"'"+h[k]:h[k])])]),partitionCSV:csv([['projectSHA256','inputSHA256','partitionInputSHA256','roomIds','hourUTC','deviceElectricKWh','knownDeviceElectricKWh'],...r.partitions.flatMap(p=>p.hourly.map(h=>[a.projectSHA256,a.inputSHA256,p.association.inputSHA256,p.roomIds.join(';'),h.hourUTC,h.deviceElectricKWh,h.knownDeviceElectricKWh]))]),engineeringApproved:false};
}

/** Opt-in reconciliation of declared shared electricity against named current BIM objects. */
async function accountObjectBoundDynamicPartitionsCore(raw,onPartition,loadPartition){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['partitionInput','sharedDevices'],'object-bound partition input');
 const p=x.partitionInput,uses=['fans','pumps','lighting','equipment'],dedicated=new Set();let project;
 const r=await accountIndependentDynamicPartitionsCore(p,false,(part,solved,index)=>{
  const m=part.coilInput.moistureInput,j=m.jointInput;
  project??=j.dynamicInput.project;
  for(const id of [...j.heatingTerminals.map(v=>v.objectId),...j.coolingTerminals.map(v=>v.equipment.id),...m.rooms.map(v=>v.objectId)])dedicated.add(id);
  if(onPartition)return onPartition(part,solved,index);
 },loadPartition);
 const objects=new Map(project.bim.elements.map(e=>[e.id,e])),seen=new Set(),hours=new Map(p.accounting.steps.map(s=>[s.start,s]));
 if(!Array.isArray(x.sharedDevices))throw new TypeError('shared device inventory required');
 const sums=new Map([...hours.keys()].map(h=>[h,Object.fromEntries(uses.map(k=>[k,0]))]));
 for(const d of x.sharedDevices){exact(d,['objectId','use','source','hourly'],'shared device');text(d.source,'shared device source');
  if(!objects.has(d.objectId)||dedicated.has(d.objectId)||seen.has(d.objectId))throw new RangeError('unknown, dedicated or duplicate shared device');
  const object=objects.get(d.objectId);if(object.category!=='equipment'||object.phase==='demolished')throw new RangeError('shared device must be active BIM equipment');seen.add(d.objectId);
  if(!uses.includes(d.use)||!Array.isArray(d.hourly))throw new RangeError('shared device use and hourly input required');const supplied=new Set();
  for(const h of d.hourly){exact(h,['hourUTC','powerKW'],'shared device hour');if(!hours.has(h.hourUTC)||supplied.has(h.hourUTC)||!known(h.powerKW))throw new RangeError('invalid or duplicate shared device hour');supplied.add(h.hourUTC);sums.get(h.hourUTC)[d.use]+=h.powerKW;}
  if(supplied.size!==hours.size)throw new RangeError('missing shared device hour');
 }
 for(const [hour,s] of hours)for(const k of uses){const v=sums.get(hour)[k];if(!known(v)||!close(v,s.electricLoadsKW[k]))throw new RangeError('shared device electricity does not reconcile');}
 const activeEquipmentIds=[...objects.values()].filter(o=>o.category==='equipment'&&o.phase!=='demolished').map(o=>o.id).sort();
 const dedicatedEquipmentIds=activeEquipmentIds.filter(id=>dedicated.has(id)),sharedEquipmentIds=activeEquipmentIds.filter(id=>seen.has(id)),unboundActiveEquipmentIds=activeEquipmentIds.filter(id=>!dedicated.has(id)&&!seen.has(id));
 const equipmentCoverage={activeEquipmentCount:activeEquipmentIds.length,dedicatedEquipmentIds,sharedEquipmentIds,unboundActiveEquipmentIds,allActiveEquipmentBound:unboundActiveEquipmentIds.length===0,completeCalendarYear:r.summary.completeCalendarYear,scope:'active-authored-BIM-equipment-membership-only; unbound applicability and energy unknown'};
 return {schema:loadPartition?'tensorarchitect.streamed-object-bound-dynamic-partition-energy/1':'tensorarchitect.object-bound-dynamic-partition-energy/1',association:{projectSHA256:p.expectedProjectSHA256,inputSHA256:await hashJSON(x)},sharedDevices:x.sharedDevices,sharedDeviceCount:seen.size,equipmentCoverage,reconciledSharedHours:hours.size,missingSharedHours:r.directElectricity.missingSharedHours,partition:r,limitations:['Declared active BIM equipment identities and hourly powers reconcile to the supplied shared ledger; device subtype, meter measurement, complete BIM equipment inventory, installed system and shared plant are not verified.'],engineeringApproved:false};
}
export async function accountObjectBoundDynamicPartitions(raw){return accountObjectBoundDynamicPartitionsCore(raw);}
async function verifyObjectBoundDynamicPartitionsCore(raw,receipt,onPartition,loadPartition){checkJSON(receipt,receiptLimits);const saved=structuredClone(receipt),r=await accountObjectBoundDynamicPartitionsCore(raw,onPartition,loadPartition);if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered object-bound partition receipt');return r;}

export async function verifyObjectBoundDynamicPartitions(raw,receipt){return verifyObjectBoundDynamicPartitionsCore(raw,receipt);}
/** Replay-verified active equipment delivery; retain actual dedicated components during replay. */
async function buildObjectBoundScheduleCore(raw,receipt,loadPartition){
 const dedicated=new Map();
 const r=await verifyObjectBoundDynamicPartitionsCore(raw,receipt,(p,solved)=>{for(const row of buildDedicatedDeviceEnergyRows(p,solved)){if(dedicated.has(row.objectId))throw new RangeError('duplicate dedicated delivery object');dedicated.set(row.objectId,row);}},loadPartition),a=r.association;
 const expected=r.equipmentCoverage.dedicatedEquipmentIds;
 if(expected.length!==dedicated.size||expected.some(id=>!dedicated.has(id)))throw new RangeError('dedicated delivery inventory differs');
 const rows=buildSharedDeviceEnergyRows(r).map(row=>row.membership==='dedicated'?dedicated.get(row.objectId):row);
 const fields=['objectId','membership','use','source','expectedHours','knownHours','knownElectricKWh','completePeriodElectricKWh'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return {association:a,equipmentCoverage:r.equipmentCoverage,partitionDelivery:partitionEnergyScheduleFromVerifiedReceipt(r.partition),rows,equipmentCSV:csv([['projectSHA256','inputSHA256',...fields],...rows.map(v=>[a.projectSHA256,a.inputSHA256,...fields.map(k=>safe(v[k]))])]),engineeringApproved:false};
}

export async function buildObjectBoundDynamicPartitionEnergySchedule(raw,receipt){return buildObjectBoundScheduleCore(raw,receipt);}
/** Reconcile shared equipment and deliver dedicated rows without loading all raw partitions at once. */
export async function accountStreamedObjectBoundDynamicPartitions(raw,loadPartition){
 if(typeof loadPartition!=='function')throw new TypeError('partition loader required');
 const r=await accountObjectBoundDynamicPartitionsCore(raw,undefined,loadPartition);
 checkJSON(r,receiptLimits);return r;
}
export async function verifyStreamedObjectBoundDynamicPartitions(raw,loadPartition,receipt){
 if(typeof loadPartition!=='function')throw new TypeError('partition loader required');
 return verifyObjectBoundDynamicPartitionsCore(raw,receipt,undefined,loadPartition);
}
export async function buildStreamedObjectBoundDynamicPartitionEnergySchedule(raw,loadPartition,receipt){
 if(typeof loadPartition!=='function')throw new TypeError('partition loader required');
 return buildObjectBoundScheduleCore(raw,receipt,loadPartition);
}

/** Emit isolated candidate partition receipts to an awaited storage consumer.
 * Progress is bound to the exact joint manifest, not a final building receipt.
 * A stored partition must still be replay-verified; hashes alone do not authorize reuse.
 * Callback failure aborts the run; only the returned final receipt is aggregated. */
export async function accountStreamedObjectBoundDynamicPartitionsWithProgress(raw,loadPartition,onProgress){
 if(typeof loadPartition!=='function'||typeof onProgress!=='function')throw new TypeError('partition loader and progress consumer required');
 checkJSON(raw);const snapshot=structuredClone(raw),manifestInputSHA256=await hashJSON(snapshot);
 const r=await accountObjectBoundDynamicPartitionsCore(snapshot,async (part,solved,index)=>{
  checkJSON(solved,receiptLimits);
  await onProgress({schema:'tensorarchitect.streamed-object-bound-partition-progress/1',manifestInputSHA256,index,partitionInputSHA256:solved.association.inputSHA256,partitionReceiptSHA256:await hashJSON(solved),partitionReceipt:structuredClone(solved),engineeringApproved:false});
 },loadPartition);
 checkJSON(r,receiptLimits);return r;
}
/** Replay a single stored candidate against the exact current manifest and raw partition.
 * This does not attest the remaining partitions, aggregate inventory, or shared duty. */
export async function verifyStreamedObjectBoundPartitionProgress(raw,index,partition,progress){
 checkJSON(raw);checkJSON(partition);checkJSON(progress,receiptLimits);
 const x=structuredClone(raw),p=structuredClone(partition),saved=structuredClone(progress);
 exact(x,['partitionInput','sharedDevices'],'object-bound partition input');
 const manifest=x.partitionInput,inventory=manifest.partitionSHA256s;
 exact(saved,['schema','manifestInputSHA256','index','partitionInputSHA256','partitionReceiptSHA256','partitionReceipt','engineeringApproved'],'partition progress');
 if(!Array.isArray(inventory)||!inventory.length||inventory.length>64||new Set(inventory).size!==inventory.length||inventory.some(h=>typeof h!=='string'||!(/^[a-f0-9]{64}$/).test(h))||!Number.isInteger(index)||index<0||index>=inventory.length||saved.index!==index||saved.schema!=='tensorarchitect.streamed-object-bound-partition-progress/1'||saved.engineeringApproved!==false)throw new RangeError('invalid partition progress identity');
 if(saved.manifestInputSHA256!==await hashJSON(x)||saved.partitionInputSHA256!==inventory[index]||await hashJSON(p)!==inventory[index]||p.expectedProjectSHA256!==manifest.expectedProjectSHA256||p.accounting.period.start!==manifest.accounting.period.start||p.accounting.period.end!==manifest.accounting.period.end)throw new RangeError('stale partition progress or manifest');
 if(saved.partitionReceiptSHA256!==await hashJSON(saved.partitionReceipt))throw new RangeError('altered partition progress receipt');
 return verifyRoomDynamicCoilEnergy(p,saved.partitionReceipt);
}

/** Compact aggregate-only progress: independently replayable, not a detailed room receipt or a trusted resume token. */
export async function accountStreamedObjectBoundDynamicPartitionsWithCompactProgress(raw,loadPartition,onProgress){
 if(typeof loadPartition!=='function'||typeof onProgress!=='function')throw new TypeError('partition loader and progress consumer required');
 checkJSON(raw);const snapshot=structuredClone(raw),manifestInputSHA256=await hashJSON(snapshot);
 const r=await accountObjectBoundDynamicPartitionsCore(snapshot,async(part,solved,index)=>{
  const projection=partitionEnergyProjection(part,solved);checkJSON(projection,receiptLimits);
  await onProgress({schema:'tensorarchitect.streamed-object-bound-compact-partition-progress/1',manifestInputSHA256,index,partitionInputSHA256:solved.association.inputSHA256,projectionSHA256:await hashJSON(projection),projection:structuredClone(projection),engineeringApproved:false});
 },loadPartition);
 checkJSON(r,receiptLimits);return r;
}
/** Recompute the actual solver result, then compare only the declared compact projection. */
export async function verifyStreamedObjectBoundCompactPartitionProgress(raw,index,partition,progress){
 checkJSON(raw);checkJSON(partition);checkJSON(progress,receiptLimits);
 const x=structuredClone(raw),p=structuredClone(partition),saved=structuredClone(progress);
 exact(x,['partitionInput','sharedDevices'],'object-bound partition input');
 const manifest=x.partitionInput,inventory=manifest.partitionSHA256s;
 exact(saved,['schema','manifestInputSHA256','index','partitionInputSHA256','projectionSHA256','projection','engineeringApproved'],'compact partition progress');
 if(!Array.isArray(inventory)||!inventory.length||inventory.length>64||new Set(inventory).size!==inventory.length||inventory.some(h=>typeof h!=='string'||!(/^[a-f0-9]{64}$/).test(h))||!Number.isInteger(index)||index<0||index>=inventory.length||saved.index!==index||saved.schema!=='tensorarchitect.streamed-object-bound-compact-partition-progress/1'||saved.engineeringApproved!==false)throw new RangeError('invalid compact partition progress identity');
 if(saved.manifestInputSHA256!==await hashJSON(x)||saved.partitionInputSHA256!==inventory[index]||await hashJSON(p)!==inventory[index]||p.expectedProjectSHA256!==manifest.expectedProjectSHA256||p.accounting.period.start!==manifest.accounting.period.start||p.accounting.period.end!==manifest.accounting.period.end)throw new RangeError('stale compact partition progress or manifest');
 if(saved.projectionSHA256!==await hashJSON(saved.projection))throw new RangeError('altered compact partition projection');
 const actual=partitionEnergyProjection(p,await accountRoomDynamicCoilEnergy(p));
 if(saved.projectionSHA256!==await hashJSON(actual))throw new RangeError('stale or altered compact partition projection');
 return actual;
}
