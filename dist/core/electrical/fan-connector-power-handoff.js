/** WP-012/014: replayed connector fan shaft duty to a declared electrical load slot. */
import {verifyRoomConditionConnectorHandoff} from '../hvac/room-condition-connector-handoff.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
import {checkJSON,plain,id,rows,text,finite,hashJSON,csv} from '../production-data.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function buildFanConnectorPowerHandoff(raw,receipt,evidence){
 checkJSON(raw);checkJSON(receipt);checkJSON(evidence);raw=structuredClone(raw);receipt=structuredClone(receipt);evidence=structuredClone(evidence);
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),connectorReceiptSHA256=await hashJSON(y),projectSHA256=y.association.projectSHA256;
 exact(evidence,['projectSHA256','connectorReceiptSHA256','conditions'],'power evidence');
 if(evidence.projectSHA256!==projectSHA256||evidence.connectorReceiptSHA256!==connectorReceiptSHA256)throw new RangeError('stale power evidence');
 const by=new Map();for(const v of rows(evidence.conditions,'power conditions',50)){
  const k=id(v.conditionId);if(by.has(k)||!y.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown power condition');by.set(k,v);
 }
 const ledger=[];
 for(const c of y.conditions){
  const f=raw.connectorConditions.find(v=>v.conditionId===c.conditionId)?.request?.interfaceInput?.loopInput?.fan,v=by.get(c.conditionId),r=c.delivery?.results,op=r?.fan?.operatingPoint;
  const expectedRooms=c.coverage.expectedRooms,servicePassedRooms=c.servicePassedRooms;
  const roomServiceStatus=servicePassedRooms===null?'not-calculated':servicePassedRooms===expectedRooms?'all-declared-rooms-served':'requires-room-service-correction';
  const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,expectedRooms,servicePassedRooms,unservedRooms:servicePassedRooms===null?null:expectedRooms-servicePassedRooms,loadCalculatedRooms:c.coverage.loadCalculated,actualSupplyM3S:c.actualFlowM3S,roomServiceStatus,objectId:f?.objectId??null,objectSHA256:f?.objectSHA256??null,shaftPowerW:null,motorEfficiency:null,driveEfficiency:null,motorLossW:null,driveLossW:null,inputPowerW:null,fanCurrentAtNominalVoltageA:null,circuitId:null,loadId:null,source:null,electrical:null,status:'blocked',reason:null};
  if(c.actualFlowM3S===null||!r?.conserved||!f||!Number.isFinite(op?.shaftPowerW)||op.shaftPowerW<0){ledger.push({...base,reason:'No conserved numeric fan duty'});continue;}
  base.shaftPowerW=op.shaftPowerW;
  try{
   exact(v,['conditionId','requestSHA256','objectId','objectSHA256','motorEfficiency','driveEfficiency','source','circuitId','loadId','electricalInput'],'condition power evidence');
   if(v.requestSHA256!==c.requestSHA256||v.objectId!==f.objectId||v.objectSHA256!==f.objectSHA256)throw new RangeError('stale fan binding');
   const motorEfficiency=finite(v.motorEfficiency,'motor efficiency',.001,1),driveEfficiency=finite(v.driveEfficiency,'drive efficiency',.001,1),source=text(v.source,'efficiency and connection source');
   const circuitId=id(v.circuitId),loadId=id(v.loadId),input=structuredClone(v.electricalInput);
   const slots=input.circuits.flatMap(c=>c.loads.map(l=>({c,l}))).filter(x=>x.l.id===loadId);
   if(slots.length!==1||slots[0].c.id!==circuitId)throw new RangeError('unique dedicated load slot required');
   const l=slots[0].l;if(l.installedRealPowerW!==0||l.coincidentFactor!==1)throw new RangeError('zero placeholder and unity coincidence required');
   const powerFactor=finite(l.powerFactor,'running power factor',.001,1);text(l.source,'running PF source');
   const motorInputW=base.shaftPowerW/motorEfficiency,inputPowerW=motorInputW/driveEfficiency;
   l.installedRealPowerW=inputPowerW;
   const electrical=runMepSystemDesignTool('electrical.distribution-tree',input),factor=input.source.phase==='single-phase'?1:Math.sqrt(3);
   const fanCurrentAtNominalVoltageA=inputPowerW/(factor*input.source.voltageV*powerFactor);
   ledger.push({...base,motorEfficiency,driveEfficiency,motorLossW:motorInputW-base.shaftPowerW,driveLossW:inputPowerW-motorInputW,inputPowerW,fanCurrentAtNominalVoltageA,circuitId,loadId,source,electrical,status:electrical.status==='calculated'?'candidate-running-duty':'requires-electrical-correction',reason:null});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;ledger.push({...base,reason:e.message});}
 }
 const association={...y.association,connectorReceiptSHA256,powerEvidenceSHA256:await hashJSON(evidence)},keys=['conditionId','requestSHA256','expectedRooms','servicePassedRooms','unservedRooms','loadCalculatedRooms','actualSupplyM3S','roomServiceStatus','objectId','objectSHA256','shaftPowerW','motorEfficiency','driveEfficiency','motorLossW','driveLossW','inputPowerW','fanCurrentAtNominalVoltageA','circuitId','loadId','source','status','reason'];
 return {schema:'tensorarchitect.fan-connector-power-handoff/1',association,rows:ledger,coverage:{expectedConditions:y.conditions.length,calculatedConditions:ledger.filter(v=>v.electrical!==null).length},table:{rowCount:ledger.length,csv:csv([[ 'projectSHA256','connectorReceiptSHA256','powerEvidenceSHA256',...keys],...ledger.map(v=>[projectSHA256,connectorReceiptSHA256,association.powerEvidenceSHA256,...keys.map(k=>safe(v[k]))])])},engineeringApproved:false,readyForConstruction:false,limitations:['Each condition is independent, never sum alternatives. Steady running shaft duty only, supplied efficiencies and power factor. Logical circuit slot is not physical electrical BIM connection. Distribution tree uses nominal voltage and supplied protection values; no starting, harmonics, fault calculation, actual installation or full-building certification. Unmet room service still consumes power. Electrical status is independent of roomServiceStatus; neither constitutes installation or whole-building approval.']};
}
export async function verifyFanConnectorPowerHandoff(raw,receipt,evidence,report){
 checkJSON(report);report=structuredClone(report);const current=await buildFanConnectorPowerHandoff(raw,receipt,evidence);if(await hashJSON(current)!==await hashJSON(report))throw new RangeError('stale or altered fan power handoff');return current;
}

import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
/** Bind explicit interval use to replayed power for one BIM fan; never annualize missing hours. */
export async function buildFanConnectorEnergyHandoff(raw,receipt,evidence,powerReport,energyInput,schedule){
 for(const v of [raw,receipt,evidence,powerReport,energyInput,schedule])checkJSON(v);
 [raw,receipt,evidence,powerReport,energyInput,schedule]=[raw,receipt,evidence,powerReport,energyInput,schedule].map(v=>structuredClone(v));
 const power=await verifyFanConnectorPowerHandoff(raw,receipt,evidence,powerReport),powerReceiptSHA256=await hashJSON(power),projectSHA256=power.association.projectSHA256;
 exact(schedule,['projectSHA256','powerReceiptSHA256','fanObjectId','fanObjectSHA256','energyInputSHA256','steps'],'fan interval schedule');
 if(schedule.projectSHA256!==projectSHA256||schedule.powerReceiptSHA256!==powerReceiptSHA256||schedule.energyInputSHA256!==await hashJSON(energyInput))throw new RangeError('stale fan interval binding');
 const fanObjectId=id(schedule.fanObjectId),fanObjectSHA256=schedule.fanObjectSHA256;
 if(!power.rows.some(v=>v.objectId===fanObjectId&&v.objectSHA256===fanObjectSHA256))throw new RangeError('fan object not bound to current duty');
 const template=normalizeOperationalEnergyInput(energyInput),byCondition=new Map(power.rows.map(v=>[v.conditionId,v])),byStep=new Map(),stepIds=new Set(template.steps.map(v=>v.id));
 if(template.steps.some(v=>v.electricLoadsKW.fans!==0))throw new RangeError('fan load requires zero placeholder to prevent double counting');
 for(const v of rows(schedule.steps,'fan interval schedule steps',20000)){
  exact(v,['stepId','conditionId','offPowerW','source'],'fan interval evidence');const k=id(v.stepId);
  if(!stepIds.has(k)||byStep.has(k))throw new RangeError('unknown or duplicate fan interval');
  text(v.source,'interval source');
  if(v.conditionId===null)finite(v.offPowerW,'explicit off or standby power W',0,1e9);
  else if(!byCondition.has(id(v.conditionId))||v.offPowerW!==null)throw new RangeError('unknown running condition or conflicting off power');
  byStep.set(k,v);
 }
 const ledger=[],included=[];
 for(const s of template.steps){
  const v=byStep.get(s.id),hours=(Date.parse(s.end)-Date.parse(s.start))/3600000;
  const base={stepId:s.id,start:s.start,end:s.end,hours,conditionId:v?.conditionId??null,source:v?.source??null,inputPowerW:null,fanEnergyKWh:null,roomServiceStatus:'not-calculated',electricalStatus:null,status:'blocked',reason:null};
  let item;
  if(!v)item={...base,reason:'Missing explicit interval duty'};
  else if(v.conditionId===null)item={...base,inputPowerW:v.offPowerW,status:'declared-off',reason:'Explicit off/standby power; room service not evaluated'};
  else{
   const d=byCondition.get(v.conditionId),audit={...base,roomServiceStatus:d.roomServiceStatus,electricalStatus:d.status};
   item=d.objectId!==fanObjectId||d.objectSHA256!==fanObjectSHA256||!Number.isFinite(d.inputPowerW)||d.inputPowerW<0?{...audit,reason:'No matching numeric duty for this fan'}:{...audit,inputPowerW:d.inputPowerW,status:'replayed-running-duty'};
  }
  if(item.inputPowerW!==null){item.fanEnergyKWh=item.inputPowerW/1000*hours;included.push({...s,electricLoadsKW:{...s.electricLoadsKW,fans:item.inputPowerW/1000}});}
  // Independent declared direct uses remain known even when fan duty is blocked.
  item.energySource=s.source;
  for(const use of ['pumps','lighting','equipment','other'])item[use+'ElectricityKWh']=finite(s.electricLoadsKW[use]*hours,use+' interval kWh',0);
  ledger.push(item);
 }
 const accounting=included.length?calculateOperationalEnergy({...template,steps:included}):null;
 const durationMs=v=>Date.parse(v.end)-Date.parse(v.start),declaredMs=durationMs(template.period),suppliedMs=template.steps.reduce((sum,v)=>sum+durationMs(v),0),accountedMs=included.reduce((sum,v)=>sum+durationMs(v),0);
 const nonFanUses=['pumps','lighting','equipment','other'],total=k=>finite(ledger.reduce((sum,v)=>sum+(v[k]??0),0),k+' known subtotal',0);
 const declaredNonFanKWh=Object.fromEntries(nonFanUses.map(use=>[use,total(use+'ElectricityKWh')])),knownFanKWh=total('fanEnergyKWh');
 const knownDirectKWh=finite(knownFanKWh+Object.values(declaredNonFanKWh).reduce((sum,v)=>sum+v,0),'known direct electricity subtotal',0);
 const directElectricity={scope:'declared-direct-end-uses-only',suppliedHours:suppliedMs/3600000,missingTemplateHours:(declaredMs-suppliedMs)/3600000,missingFanHoursWithinTemplate:(suppliedMs-accountedMs)/3600000,declaredNonFanKWh,knownFanKWh,knownDirectKWh,completeDirectKWh:accountedMs===declaredMs?knownDirectKWh:null};
 const association={...power.association,powerReceiptSHA256,energyInputSHA256:schedule.energyInputSHA256,scheduleSHA256:await hashJSON(schedule),fanObjectId,fanObjectSHA256};
 const keys=['stepId','start','end','hours','conditionId','source','inputPowerW','fanEnergyKWh','roomServiceStatus','electricalStatus','status','reason','energySource','pumpsElectricityKWh','lightingElectricityKWh','equipmentElectricityKWh','otherElectricityKWh'];
 return {schema:'tensorarchitect.fan-connector-energy-handoff/2',association,rows:ledger,coverage:{expectedSteps:template.steps.length,accountedSteps:included.length,blockedSteps:template.steps.length-included.length,declaredHours:(Date.parse(template.period.end)-Date.parse(template.period.start))/3600000,accountedHours:ledger.filter(v=>v.inputPowerW!==null).reduce((s,v)=>s+v.hours,0)},directElectricity,accounting,table:{rowCount:ledger.length,csv:csv([['projectSHA256','powerReceiptSHA256','energyInputSHA256','scheduleSHA256','fanObjectId',...keys],...ledger.map(v=>[projectSHA256,powerReceiptSHA256,association.energyInputSHA256,association.scheduleSHA256,fanObjectId,...keys.map(k=>safe(v[k]))])])},wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['One fan only; template fan slot must be zero. Other energy inputs are declared, not derived or independently verified. Running duty is steady and explicit off/standby power is supplied, not inferred. Blocked intervals remain gaps in coupled grid/PV/carbon accounting; independently declared nonfan direct electric uses are retained separately, not treated as whole-building demand. Missing template intervals remain unknown. Never infer room service from power or off state. No transient control, whole-building simulation or approval.']};
}
export async function verifyFanConnectorEnergyHandoff(raw,receipt,evidence,powerReport,energyInput,schedule,report){
 checkJSON(report);report=structuredClone(report);const current=await buildFanConnectorEnergyHandoff(raw,receipt,evidence,powerReport,energyInput,schedule);
 if(await hashJSON(current)!==await hashJSON(report))throw new RangeError('stale or altered fan interval handoff');return current;
}

/** Replay one fan into the hourly shared-device input used by object-bound partitions. */
export async function buildFanHourlySharedDevice(raw,receipt,evidence,powerReport,energyInput,schedule,report,target){
 checkJSON(target);target=structuredClone(target);energyInput=structuredClone(energyInput);
 exact(target,['projectSHA256','accounting'],'fan hourly target');
 const verified=await verifyFanConnectorEnergyHandoff(raw,receipt,evidence,powerReport,energyInput,schedule,report);
 if(target.projectSHA256!==verified.association.projectSHA256)throw new RangeError('different fan target project');
 const a=normalizeOperationalEnergyInput(target.accounting),source=normalizeOperationalEnergyInput(energyInput);
 if(Date.parse(a.period.start)!==Date.parse(source.period.start)||Date.parse(a.period.end)!==Date.parse(source.period.end))throw new RangeError('different fan target period');
 const start=Date.parse(a.period.start),end=Date.parse(a.period.end),hour=3600000,n=(end-start)/hour;
 if(start%hour!==0||!Number.isInteger(n)||n<1||n>8784)throw new RangeError('bounded UTC hourly period required');
 const at=t=>new Date(t).toISOString(),byHour=new Map();
 for(const row of verified.rows){const s=Date.parse(row.start),e=Date.parse(row.end);
  if(s%hour!==0||e%hour!==0||s<start||e>end||e<=s)throw new RangeError('fan source interval not aligned to UTC hours');
  for(let t=s;t<e;t+=hour){if(byHour.has(t))throw new RangeError('overlapping source fan hours');byHour.set(t,row.inputPowerW);}
 }
 const known=[],missing=[],supplied=new Set(),steps=[];
 for(const s of a.steps){const t=Date.parse(s.start);
  if(t<start||t>=end||Date.parse(s.end)!==t+hour||t%hour!==0||supplied.has(t))throw new RangeError('exact unique hourly fan target steps required');
  if(s.electricLoadsKW.fans!==0)throw new RangeError('target fan slot must be zero before posting');supplied.add(t);
  const w=byHour.get(t);if(!Number.isFinite(w)||w<0){missing.push(at(t));continue;}
  const powerKW=w/1000;known.push({hourUTC:at(t),powerKW});steps.push({...s,start:at(t),end:at(t+hour),electricLoadsKW:{...s.electricLoadsKW,fans:powerKW}});
 }
 const missingBaseHours=Array.from({length:n},(_,i)=>start+i*hour).filter(t=>!supplied.has(t)).map(at);
 const receiptSHA256=await hashJSON(verified),complete=missing.length===0;
 return {schema:'tensorarchitect.fan-hourly-shared-device/1',association:{projectSHA256:target.projectSHA256,fanEnergyReceiptSHA256:receiptSHA256,targetSHA256:await hashJSON(target)},knownHourly:known,missingDutyHours:missing,missingBaseHours,knownFanKWh:known.reduce((s,r)=>s+r.powerKW,0),completePeriod:complete&&missingBaseHours.length===0,sharedDevice:complete?{objectId:verified.association.fanObjectId,use:'fans',source:'replayed fan energy receipt '+receiptSHA256,hourly:known}:null,accounting:complete?{...a,period:{start:at(start),end:at(end)},steps}:null,engineeringApproved:false,limitations:['One fan, exclusive target fan slot, whole-hour steady duties only. A missing duty blocks posting; missing base hours stay missing. Other target loads and PV are retained, not copied from the fan source. Not a whole-building or installed-system verification.']};
}
export async function verifyFanHourlySharedDevice(raw,receipt,evidence,powerReport,energyInput,schedule,report,target,bridge){
 checkJSON(bridge);const saved=structuredClone(bridge),current=await buildFanHourlySharedDevice(raw,receipt,evidence,powerReport,energyInput,schedule,report,target);
 if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered fan hourly shared device');return current;
}

/** Join replayed fan duties to existing object-bound thermal partitions, without treating unknown power as zero. */
export async function accountFanBoundDynamicPartitions(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['partitionInput','fanSources','sharedDevices'],'fan-bound partition input');
 const p=x.partitionInput,project=p.partitions[0].coilInput.moistureInput.jointInput.dynamicInput.project;
 if(await hashJSON(project)!==p.expectedProjectSHA256)throw new RangeError('different partition project');
 const target={projectSHA256:p.expectedProjectSHA256,accounting:p.accounting};
 const a=normalizeOperationalEnergyInput(p.accounting),seen=new Set(),devices=[],reports=[];
 const objects=new Map(project.bim.elements.map(e=>[e.id,e]));
 const dedicated=new Set(p.partitions.flatMap(part=>{const m=part.coilInput.moistureInput,j=m.jointInput;return [...j.heatingTerminals.map(v=>v.objectId),...j.coolingTerminals.map(v=>v.equipment.id),...m.rooms.map(v=>v.objectId)];}));
 const claim=objectId=>{const o=objects.get(objectId);if(!o||o.category!=='equipment'||o.phase==='demolished'||dedicated.has(objectId)||seen.has(objectId))throw new RangeError('unknown, inactive, dedicated or duplicate shared device');seen.add(objectId);};
 const canonical=t=>new Date(Date.parse(t)).toISOString(),base=new Map(a.steps.map(s=>[canonical(s.start),s]));
 if(!x.fanSources.length)throw new RangeError('at least one explicit fan source required');
 for(const s of rows(x.fanSources,'fan sources',32)){
  exact(s,['raw','receipt','evidence','powerReport','energyInput','schedule','report'],'fan source');
  const b=await buildFanHourlySharedDevice(s.raw,s.receipt,s.evidence,s.powerReport,s.energyInput,s.schedule,s.report,target),objectId=s.schedule.fanObjectId;claim(objectId);
  reports.push({objectId,...b});devices.push({objectId,use:'fans',source:'replayed fan energy receipt '+b.association.fanEnergyReceiptSHA256,hourly:b.knownHourly});
 }
 const uses=['pumps','lighting','equipment'];
 for(const d of rows(x.sharedDevices,'nonfan shared devices',10000)){
  exact(d,['objectId','use','source','hourly'],'nonfan device');claim(d.objectId);text(d.source,'device source');if(!uses.includes(d.use))throw new RangeError('only nonfan shared devices allowed');
  const hours=new Set();for(const h of rows(d.hourly,'device hours',8784)){exact(h,['hourUTC','powerKW'],'device hour');if(!base.has(h.hourUTC)||hours.has(h.hourUTC))throw new RangeError('invalid or duplicate nonfan device hour');hours.add(h.hourUTC);finite(h.powerKW,'device kW',0);}devices.push(d);
 }
 const maps=devices.map(d=>new Map(d.hourly.map(h=>[h.hourUTC,h.powerKW]))),hourly=[],steps=[];
 for(const [hour,s] of base){const sums=Object.fromEntries(['fans',...uses].map(k=>[k,0])),missing=[],missingUses=new Set();
  devices.forEach((d,i)=>{const w=maps[i].get(hour);if(w===undefined){missing.push(d.objectId);missingUses.add(d.use);}else sums[d.use]+=w;});
  // A missing object duty is not zero. Only complete uses must equal the declared aggregate; even a partial nonnegative subtotal may not exceed it.
  for(const k of uses){const delta=sums[k]-s.electricLoadsKW[k],tol=1e-9*Math.max(1,sums[k],s.electricLoadsKW[k]);if(delta>tol||(!missingUses.has(k)&&Math.abs(delta)>tol))throw new RangeError('nonfan shared electricity does not reconcile');}
  for(const k of Object.keys(sums))finite(sums[k],'known hourly kWh',0);
  hourly.push({hourUTC:hour,knownSharedByUseKWh:sums,missingDeviceIds:missing,complete:missing.length===0});
  if(!missing.length)steps.push({...s,start:hour,end:canonical(s.end),electricLoadsKW:{...s.electricLoadsKW,fans:sums.fans}});
 }
 const included=new Set(steps.map(s=>s.start));
 const joinedInput=steps.length?{partitionInput:{...p,accounting:{...a,period:{start:canonical(a.period.start),end:canonical(a.period.end)},steps}},sharedDevices:devices.map(d=>({...d,hourly:d.hourly.filter(h=>included.has(h.hourUTC))}))}:null;
 const {accountObjectBoundDynamicPartitions,accountDedicatedDynamicPartitions}=await import('../energy/room-dynamic-coil-energy-account.js');
 const partition=joinedInput?await accountObjectBoundDynamicPartitions(joinedInput):null;
 const dedicatedOnly=partition?null:await accountDedicatedDynamicPartitions(p);
 const knownSharedKWh=finite(hourly.reduce((t,h)=>t+Object.values(h.knownSharedByUseKWh).reduce((a,b)=>a+b,0),0),'known shared kWh',0);
 const knownDedicatedKWh=partition?partition.partition.directElectricity.knownDeviceKWh:dedicatedOnly.summary.knownDeviceKWh;
 const knownDirectKWh=finite(knownSharedKWh+(knownDedicatedKWh??0),'known direct kWh',0);
 const completePeriod=!!partition&&partition.partition.summary.completePeriod;
 return {schema:'tensorarchitect.fan-bound-dynamic-partitions/2',association:{projectSHA256:p.expectedProjectSHA256,inputSHA256:await hashJSON(x)},fanReports:reports,hourly,joinedInput,partition,dedicatedOnly,knownSharedKWh,knownDedicatedKWh,knownDirectKWh,completeDirectKWh:completePeriod?knownDirectKWh:null,completePeriod,engineeringApproved:false,limitations:['Explicit supplied fan inventory only; no proof of concurrent hydraulic operation, pump duty, shared thermal plant, installed equipment or annual validation. Unknown fan hours excluded from coupled totals; known shared subtotal includes independent known contributions at supplied base hours. If no common hours, retain independently computed dedicated room electricity without a combined grid or carbon ledger.',...(devices.some(d=>d.use!=='fans'&&d.hourly.length<base.size)?['Missing nonfan device hours also block coupled accounting. Partial nonnegative known subtotals may not exceed the declared use aggregate; unknown device power is not inferred from that aggregate.']:[])]};
}
export async function verifyFanBoundDynamicPartitions(raw,receipt){
 checkJSON(receipt,{maxBytes:64*1024*1024,maxItems:3000000});const saved=structuredClone(receipt),current=await accountFanBoundDynamicPartitions(raw);if(await hashJSON(saved)!==await hashJSON(current))throw new RangeError('stale or altered fan-bound partition receipt');return current;
}
