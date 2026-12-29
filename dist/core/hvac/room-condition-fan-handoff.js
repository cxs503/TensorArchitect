/** WP-012: same-revision room demand to existing BIM fan network. No inferred inputs. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,clone,plain,id,rows,hashJSON,text,finite,csv} from '../production-data.js';
import {buildRoomOpeningDelivery} from './room-opening-delivery.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {buildRoomFanServiceDelivery} from './room-fan-service-delivery.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');};
/** Derive one explicitly declared fixed-speed curve from the supplied same-fan baseline.
 * Fan affinity laws: Q scales with N, total pressure with N²; efficiency ordinate is retained.
 * This is not a controller or a substitute for a manufacturer's speed-specific test curve. */
export function prepareConditionFan(record){
 const fanInput=clone(record.fanInput);
 if(record.fanSpeedRatio==null&&record.fanSpeedSource==null)return {fanInput,fanSpeed:{mode:'provided-curve',speedRatio:null,source:null,basis:null}};
 const ratio=record.fanSpeedRatio;
 if(typeof ratio!=='number'||!Number.isFinite(ratio)||ratio<0.5||ratio>1.5)throw new RangeError('fan speed ratio must be explicitly bounded to 0.5..1.5');
 if(typeof record.fanSpeedSource!=='string'||!record.fanSpeedSource.trim())throw new TypeError('fan speed ratio source is required');
 const source=record.fanSpeedSource.trim();
 const curve=rows(fanInput.fan?.curve,'baseline fan curve',100);
 if(curve.length<2)throw new RangeError('at least two baseline fan curve points are required');
 fanInput.fan.curve=curve.map((p,i)=>{
  exact(p,['flowM3S','totalPressurePa','totalEfficiency'],'baseline fan curve point '+i);
  if(!Number.isFinite(p.flowM3S)||p.flowM3S<0||!Number.isFinite(p.totalPressurePa)||p.totalPressurePa<0||!Number.isFinite(p.totalEfficiency)||p.totalEfficiency<0||p.totalEfficiency>1)throw new RangeError('invalid baseline fan curve point '+i);
  return {...p,flowM3S:p.flowM3S*ratio,totalPressurePa:p.totalPressurePa*ratio*ratio};
 });
 return {fanInput,fanSpeed:{mode:'affinity-scaled-fixed-speed',speedRatio:ratio,source,basis:'same impeller and declared air density; flow proportional to speed, total pressure proportional to speed squared; efficiency ordinate retained'}};
}
/** The fan input is an explicitly sourced, complete single-system model for each condition.
 * Missing room data blocks that condition, not an independent condition. */
export async function buildRoomConditionFanHandoff(raw){
 checkJSON(raw);
 // Capture every branch before the first await; callers may reuse/mutate their request.
 const input=clone(raw);
 exact(input,['batchInput','batchReceipt','fanConditions'],'room fan handoff');
 const batch=await verifyRoomConditionBatch(input.batchInput,input.batchReceipt),byId=new Map();
 for(const f of rows(input.fanConditions,'fan conditions',50)){
  plain(f,['conditionId','fanInput','fanSpeedRatio','fanSpeedSource'],'fan condition');if(!Object.hasOwn(f,'conditionId')||!Object.hasOwn(f,'fanInput'))throw new TypeError('fan condition missing fields');const k=id(f.conditionId);
  if(byId.has(k)||!batch.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown fan condition');byId.set(k,{fanInput:f.fanInput,fanSpeedRatio:f.fanSpeedRatio??null,fanSpeedSource:f.fanSpeedSource??null});
 }
 const association={...batch.association,handoffInputSHA256:await hashJSON(input)};
 const conditions=[];
 for(const c of batch.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,serviceInputSHA256:null,fanSpeed:null,delivery:null};
  if(!c.completeRoomServiceFields){conditions.push({...base,status:'blocked-room-coverage',reason:'Incomplete room demand or terminal mapping; network not executed'});continue;}
  if(!byId.has(c.conditionId)||byId.get(c.conditionId)===null){conditions.push({...base,status:'blocked-fan-input',reason:'Explicit fan network input missing'});continue;}
  const fanRecord=byId.get(c.conditionId);
  try{
   const prepared=prepareConditionFan(fanRecord),fanInput=prepared.fanInput;
   if(fanInput.expectedProjectSHA256!==association.projectSHA256||await hashJSON(normalizeBuildingProject(fanInput.project))!==association.projectSHA256)throw new RangeError('fan project differs from current room model');
   const serviceInput={fanInput,...c.completeRoomServiceFields};
   const serviceInputSHA256=await hashJSON(serviceInput),delivery=await buildRoomFanServiceDelivery(serviceInput);
   if(delivery.results.association.projectSHA256!==association.projectSHA256||delivery.results.association.inputSHA256!==serviceInputSHA256||!delivery.results.allProjectRoomObjectsMapped)throw new RangeError('network result lacks full current-room binding');
   const candidates=new Map(c.roomRows.map(r=>[r.spaceId,r.requiredFlowM3S]));
   if(delivery.results.roomRows.length!==candidates.size||delivery.results.roomRows.some(r=>!candidates.has(r.spaceId)||Math.abs(r.requiredFlowM3S-candidates.get(r.spaceId))>1e-10*Math.max(1,r.requiredFlowM3S)))throw new RangeError('room and network airflow calculation disagree');
   conditions.push({...base,status:delivery.status,reason:null,serviceInputSHA256,fanSpeed:prepared.fanSpeed,delivery});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-network-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-fan-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['One declared complete single-fan supply system per condition, all current active rooms mapped; no inferred equipment, supply data or resistance review. Existing service, port and duct evidence gates apply.','Optional condition-specific fixed-speed curves use affinity scaling only from an explicitly sourced baseline curve and bounded ratio; they are not automatic controls or manufacturer speed-specific performance data.','Tables and diagrams are supplied by existing network adapter, reference only. No return, water, electrical, thermal equilibrium, installation, regulatory or engineering acceptance.']};
}
export async function verifyRoomConditionFanHandoff(raw,receipt){
 checkJSON(receipt);receipt=clone(receipt);const current=await buildRoomConditionFanHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room fan handoff');return current;
}

/** A declared UTC annual schedule of already supported steady room/fan conditions.
 * One current BIM fan/system only. Reuse the room-load and geometry-bound fan
 * calculation, never substitute a supplied flow or assume a missing hour is off.
 * A service failure with a valid operating point still consumes electricity. */
export async function buildRoomConditionAnnualFanAccount(raw){
 checkJSON(raw);const input=clone(raw);
 exact(input,['handoffInput','yearUTC','systemId','fanObjectId','scheduleSource','conditionIdsByHour','driveConditions'],'annual room fan account');
 const yearUTC=finite(input.yearUTC,'UTC year',1900,9998);
 if(!Number.isInteger(yearUTC))throw new RangeError('integer UTC year required');
 const start=Date.UTC(yearUTC,0,1),hours=(Date.UTC(yearUTC+1,0,1)-start)/3600000;
 const systemId=id(input.systemId),fanObjectId=id(input.fanObjectId),scheduleSource=text(input.scheduleSource,'hourly schedule source');
 if(!Array.isArray(input.conditionIdsByHour)||input.conditionIdsByHour.length!==hours)throw new RangeError('complete UTC calendar slots required; use null for unknown condition');
 const handoff=await buildRoomConditionFanHandoff(input.handoffInput);
 const conditions=new Map(handoff.conditions.map(c=>[c.conditionId,c])),drives=new Map();
 for(const d of rows(input.driveConditions,'drive conditions',50)){
  exact(d,['conditionId','efficiency','source'],'drive condition');
  const key=id(d.conditionId);
  if(!conditions.has(key)||drives.has(key))throw new RangeError('unknown or duplicate drive condition');
  drives.set(key,{efficiency:finite(d.efficiency,'drive efficiency',.001,1),source:text(d.source,'drive efficiency source')});
 }
 const profiles=new Map();
 for(const c of handoff.conditions){
  const f=c.delivery?.results?.fan,a=f?.analysis,p=a?.fan?.operatingPoint,drive=drives.get(c.conditionId);
  // Do not allow a condition to substitute another physical fan or system.
  if(f&&(f.association.systemId!==systemId||f.association.fan.objectId!==fanObjectId))throw new RangeError('annual condition belongs to a different BIM fan/system');
  const validOperatingPoint=!!p&&['pass-given-inputs','service-failure'].includes(a.status)&&Number.isFinite(p.shaftPowerW)&&p.shaftPowerW>=0;
  const reason=!f?c.status:!validOperatingPoint?a.status:!drive?'missing-drive-efficiency':null;
  const electricPowerW=reason===null?p.shaftPowerW/drive.efficiency:null;
  const status=reason!==null?'unknown':c.delivery.status==='calculated'&&a.serviceComplete?'met':'unmet';
  profiles.set(c.conditionId,{conditionId:c.conditionId,coverage:c.coverage,handoffStatus:c.status,networkStatus:a?.status??null,
   status,reason,serviceInputSHA256:c.serviceInputSHA256,shaftPowerW:validOperatingPoint?p.shaftPowerW:null,
   flowM3S:validOperatingPoint?p.flowM3S:null,drive:drive??null,electricPowerW,assignedHours:0});
 }
 const hourly=input.conditionIdsByHour.map((key,i)=>{
  if(key!==null&&(!profiles.has(key)||typeof key!=='string'))throw new RangeError('unknown scheduled condition at UTC hour '+i);
  const p=key===null?null:profiles.get(key);if(p)p.assignedHours++;
  return {hourIndex:i,startUTC:new Date(start+i*3600000).toISOString(),conditionId:key,status:p?.status??'unknown',
   reason:p?.reason??(p?null:'missing-hour-condition'),fanKWh:p?.electricPowerW==null?null:p.electricPowerW/1000};
 });
 const known=hourly.filter(h=>h.fanKWh!==null),knownKWh=known.length?known.reduce((s,h)=>s+h.fanKWh,0):null;
 const unmetHours=hourly.filter(h=>h.status==='unmet').length,unknownHours=hours-known.length;
 return {schema:'tensorarchitect.room-condition-annual-fan-account/1',
  association:{...handoff.association,annualInputSHA256:await hashJSON(input),systemId,fanObjectId},
  yearUTC,scheduleSource,conditions:[...profiles.values()],hourly,
  coverage:{expectedHours:hours,knownHours:known.length,unknownHours,unmetHours,metHours:known.length-unmetHours},
  knownKWh,annualKWh:unknownHours===0?knownKWh:null,serviceQualifiedAnnualKWh:unknownHours===0&&unmetHours===0?knownKWh:null,
  engineeringApproved:false,readyForConstruction:false,
  limitations:['Explicit hourly assignments of steady cooling/drying states, no weather interpolation, dynamic thermal equilibrium, unmodeled off duty, or inferred efficiency.','One current BIM fan and system; validated centerline and coefficient receipts are not physical installation certification. Valid unmet service still consumes energy; unsupported, missing and out-of-range hours are unknown, never zero.','Fan electricity only; not whole-building energy, carbon or verified savings.']};
}
export async function verifyRoomConditionAnnualFanAccount(raw,receipt){
 checkJSON(receipt);const expected=clone(receipt),current=await buildRoomConditionAnnualFanAccount(raw);
 if(await hashJSON(current)!==await hashJSON(expected))throw new RangeError('stale or altered annual room fan account');
 return current;
}
export async function buildRoomConditionAnnualFanSchedules(raw,receipt){
 const a=await verifyRoomConditionAnnualFanAccount(raw,receipt),v=a.association;
 return {schema:'tensorarchitect.room-condition-annual-fan-schedules/1',association:v,
  hourlyCSV:csv([['projectSHA256','annualInputSHA256','fanObjectId','hourUTC','conditionId','status','reason','fanKWh'],...a.hourly.map(h=>[v.projectSHA256,v.annualInputSHA256,v.fanObjectId,h.startUTC,h.conditionId,h.status,h.reason,h.fanKWh])]),
  conditionCSV:csv([['projectSHA256','annualInputSHA256','conditionId','serviceInputSHA256','assignedHours','expectedRooms','readyRooms','status','reason','flowM3S','shaftPowerW','driveEfficiency','driveSource','electricPowerW'],...a.conditions.map(c=>[v.projectSHA256,v.annualInputSHA256,c.conditionId,c.serviceInputSHA256,c.assignedHours,c.coverage.expectedRooms,c.coverage.handoffReady,c.status,c.reason,c.flowM3S,c.shaftPowerW,c.drive?.efficiency,c.drive?.source,c.electricPowerW])]),
  engineeringApproved:false,readyForConstruction:false};
}

export function summarizeSolvedOutdoorAir(demandRows, flowRows, fraction, fanTotalM3S) {
 const valid=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
 if(fraction!==null&&(!valid(fraction)||fraction>1))throw new RangeError('invalid outdoor air fraction');
 const ids=new Map(),flows=new Map();
 for(const d of demandRows){
  if(typeof d.spaceId!=='string'||!d.spaceId||typeof d.levelId!=='string'||!d.levelId||ids.has(d.spaceId)||d.minimumOutdoorM3S!==null&&!valid(d.minimumOutdoorM3S))throw new RangeError('invalid outdoor air demand identity or value');
  ids.set(d.spaceId,d.levelId);
 }
 for(const f of flowRows){
  if(!ids.has(f.spaceId)||ids.get(f.spaceId)!==f.levelId||flows.has(f.spaceId)||f.actualFlowM3S!==null&&!valid(f.actualFlowM3S))throw new RangeError('foreign, duplicate, wrong-level or invalid solved flow');
  flows.set(f.spaceId,f.actualFlowM3S);
 }
 const rows=demandRows.map(d=>{
  const actualFlowM3S=flows.get(d.spaceId)??null;
  const calculatedOutdoorM3S=actualFlowM3S===null||fraction===null?null:actualFlowM3S*fraction;
  const demand=d.minimumOutdoorM3S;
  const shortfallM3S=demand===null||calculatedOutdoorM3S===null?null:Math.max(0,demand-calculatedOutdoorM3S);
  return {spaceId:d.spaceId,levelId:d.levelId,minimumOutdoorM3S:demand,actualFlowM3S,calculatedOutdoorM3S,shortfallM3S,status:shortfallM3S===null?'unknown':shortfallM3S>1e-10*Math.max(1,demand)?'shortfall':'candidate-met'};
 });
 const sum=(rs,key)=>{const known=rs.filter(x=>x[key]!==null);const value=known.length?known.reduce((a,x)=>a+x[key],0):null;if(value!==null&&!Number.isFinite(value))throw new RangeError('outdoor air subtotal overflow');return value;};
 const summarize=rs=>({expectedRooms:rs.length,knownDemandRooms:rs.filter(x=>x.minimumOutdoorM3S!==null).length,knownSupplyRooms:rs.filter(x=>x.calculatedOutdoorM3S!==null).length,metRooms:rs.filter(x=>x.status==='candidate-met').length,shortfallRooms:rs.filter(x=>x.status==='shortfall').length,unknownRooms:rs.filter(x=>x.status==='unknown').length,knownDemandSubtotalM3S:sum(rs,'minimumOutdoorM3S'),knownOutdoorSupplySubtotalM3S:sum(rs,'calculatedOutdoorM3S'),totalDemandM3S:rs.length&&rs.every(x=>x.minimumOutdoorM3S!==null)?sum(rs,'minimumOutdoorM3S'):null,totalOutdoorSupplyM3S:rs.length&&rs.every(x=>x.calculatedOutdoorM3S!==null)?sum(rs,'calculatedOutdoorM3S'):null,allRoomDemandMet:rs.length>0&&rs.every(x=>x.status==='candidate-met')});
 const complete=rows.length>0&&rows.every(x=>x.actualFlowM3S!==null)&&valid(fanTotalM3S);
 const totalTerminalFlowM3S=complete?sum(rows,'actualFlowM3S'):null;
 const residual=complete?totalTerminalFlowM3S-fanTotalM3S:null;
 if(residual!==null&&Math.abs(residual)>1e-8*Math.max(1,fanTotalM3S))throw new RangeError('fan and terminal volume balance mismatch');
 const summary=summarize(rows);
 return {...summary,allRoomDemandMet:complete&&summary.allRoomDemandMet,roomRows:rows,levels:[...new Set(rows.map(x=>x.levelId))].map(levelId=>({levelId,...summarize(rows.filter(x=>x.levelId===levelId))})),fanBalance:{fanTotalM3S:valid(fanTotalM3S)?fanTotalM3S:null,totalTerminalFlowM3S,residualM3S:residual},outdoorAirDeliveryVerified:false,engineeringApproved:false,readyForConstruction:false};
}

/** WP-012: join current opening demand to a freshly replayed single supply fan.
 * The source must explicitly assert homogeneous outdoor-air fraction and that
 * both demand and outdoor volume use the supply-state volume convention.
 * This is a calculated candidate only, not measurement or intake/coil proof. */
export async function buildRoomOpeningOutdoorAirHandoff(raw){
 checkJSON(raw);const input=clone(raw);
 exact(input,['openingInput','fanInput','mixing'],'opening outdoor air handoff');
 const opening=await buildRoomOpeningDelivery(input.openingInput),a=opening.association;
 const fanInputSHA256=await hashJSON(input.fanInput);
 const m=input.mixing;
 let fraction=null,mixingStatus='missing';
 if(m!==null){
  exact(m,['confirmed','source','basis','openingInputSHA256','fanInputSHA256','outdoorFraction'],'outdoor air mixing');
  if(m.openingInputSHA256!==a.inputSHA256||m.fanInputSHA256!==fanInputSHA256)throw new RangeError('stale outdoor air mixing evidence');
  if(m.confirmed!==true)mixingStatus='unconfirmed';
  else{
   text(m.source,'mixing and volume convention source');
   if(m.basis!=='homogeneous-outdoor-fraction-at-supply-volume-demand-basis')throw new RangeError('unsupported outdoor air volume convention');
   fraction=finite(m.outdoorFraction,'outdoor fraction',0,1);mixingStatus='declared';
  }
 }
 let handoff=null;
 if(opening.batchFields&&opening.batchReceipt&&input.fanInput!==null){
  handoff=await buildRoomConditionFanHandoff({batchInput:{project:input.openingInput.project,...opening.batchFields},batchReceipt:opening.batchReceipt,fanConditions:[{conditionId:a.conditionId,fanInput:input.fanInput}]});
 }
 const c=handoff?.conditions[0],d=c?.delivery?.results,analysis=d?.fan?.analysis;
 const solved=['pass-given-inputs','service-failure'].includes(analysis?.status);
 const flowRows=solved?(d.roomRows.map(r=>{
  const t=analysis.network?.terminals.find(t=>t.id===r.terminalId);
  return {spaceId:r.spaceId,levelId:r.levelId,actualFlowM3S:t?.withinCoefficientRange===true?r.actualFlowM3S:null};
 })):[],fanTotalM3S=solved?analysis.fan?.operatingPoint?.flowM3S??null:null;
 const coverage=summarizeSolvedOutdoorAir(opening.outdoorAirDemandCoverage.roomRows,flowRows,fraction,fanTotalM3S);
 const association={...a,fanInputSHA256,serviceInputSHA256:c?.serviceInputSHA256??null,outdoorHandoffInputSHA256:await hashJSON(input)};
 const roomCSV=csv([['projectSHA256','openingInputSHA256','outdoorHandoffInputSHA256','spaceId','levelId','minimumOutdoorM3S','solvedSupplyM3S','calculatedOutdoorM3S','shortfallM3S','status'],...coverage.roomRows.map(r=>[a.projectSHA256,a.inputSHA256,association.outdoorHandoffInputSHA256,r.spaceId,r.levelId,r.minimumOutdoorM3S,r.actualFlowM3S,r.calculatedOutdoorM3S,r.shortfallM3S,r.status])]);
 return {schema:'tensorarchitect.room-opening-outdoor-air-handoff/1',association,mixingStatus,mixing:m,networkStatus:c?.status??'not-executed',coverage,roomCSV,opening,handoff,limitations:['Uniform declared fraction at explicitly matched supply-volume basis only; no natural ventilation credit, no inferred outdoor air, intake, leakage, mixing measurement, return or coil balance.','Calculated candidate room ventilation coverage is not code compliance, whole-building MEP or installed service.'],engineeringApproved:false,readyForConstruction:false};
}
export async function verifyRoomOpeningOutdoorAirHandoff(raw,receipt){
 checkJSON(receipt);const expected=clone(receipt),current=await buildRoomOpeningOutdoorAirHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(expected))throw new RangeError('stale or altered opening outdoor air handoff');
 return current;
}
