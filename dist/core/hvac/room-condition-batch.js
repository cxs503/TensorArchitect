/** WP-012: versioned room-condition coverage and steady cooling demand preflight.
 * Explicit supplied UA and gains only; no envelope inference or approved design. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
import {psychrometricState} from './psychrometrics.js';
const fields=['spaceId','terminalId','temperatureC','relativeHumidity','stateSource','boundaries','internalSensibleW','moistureKgS','loadSource','minimumSupplyM3S','minimumSupplySource','mappingSource'];
const exact=(v,keys,label)=>{plain(v,keys,label);if(keys.some(k=>!Object.hasOwn(v,k)))throw new TypeError(label+' missing fields');return v;};
const sum=(xs,k)=>xs.reduce((s,x)=>s+x[k],0);
export async function buildRoomConditionBatch(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['project','expectedProjectSHA256','conditions'],'room batch');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project digest');
 const active=r=>(project.bim?.assignments?.find(a=>a.objectId===r.id)?.phase??r.phase??'new')!=='demolished';
 const inventory=[...project.spaces,...(project.bim?.authoring?.rooms??[])].filter(active).map(r=>({spaceId:id(r.id),levelId:id(r.levelId)}));
 const known=new Map(inventory.map(r=>[r.spaceId,r]));
 if(!known.size||known.size!==inventory.length||known.size>300)throw new RangeError('invalid room inventory');
 const conditions=[],seen=new Set();
 for(const c of rows(raw.conditions,'conditions',50)){
  plain(c,['conditionId','conditionSource','supply','rooms'],'condition');
  exact(Object.fromEntries(Object.entries(c).filter(([k])=>k!=='supply')),['conditionId','conditionSource','rooms'],'condition');
  const conditionId=id(c.conditionId),conditionSource=text(c.conditionSource,'condition source');
  if(seen.has(conditionId))throw new RangeError('duplicate condition');seen.add(conditionId);
  let supply=null;const conditionIssues=[];
  if(c.supply===undefined||c.supply===null)conditionIssues.push('missing:supply');
  else try{supply=psychrometricState(c.supply);}catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditionIssues.push('invalid:supply:'+e.message);}
  const provided=new Map(),terminals=new Set();
  for(const r of rows(c.rooms,'room records',300)){
   plain(r,fields,'room record');const k=id(r.spaceId);
   if(!known.has(k)||provided.has(k))throw new RangeError('unknown or duplicate room '+k);
   provided.set(k,r);
  }
  const roomRows=[],candidateRows=[];
  for(const item of inventory){
   const r=provided.get(item.spaceId)??{},issues=[...conditionIssues];
   const read=(k,fn)=>{if(r[k]===undefined||r[k]===null){issues.push('missing:'+k);return null;}try{return fn(r[k]);}catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;issues.push('invalid:'+k);return null;}};
   const t=read('temperatureC',v=>finite(v,'room temperature',0,60)),rh=read('relativeHumidity',v=>finite(v,'room RH',0,1)),ss=read('stateSource',v=>text(v,'state source'));
   const ls=read('loadSource',v=>text(v,'load source')),internal=read('internalSensibleW',v=>finite(v,'internal sensible',0,1e9)),wet=read('moistureKgS',v=>finite(v,'moisture',0,100));
   const boundaries=read('boundaries',v=>{const ids=new Set();return rows(v,'boundaries',300).map(b=>{exact(b,['id','conductanceWK','temperatureC','source'],'boundary');const k=id(b.id);if(ids.has(k))throw new RangeError('duplicate boundary');ids.add(k);return {id:k,conductanceWK:finite(b.conductanceWK,'UA',0,1e9),temperatureC:finite(b.temperatureC,'boundary temperature',-80,80),source:text(b.source,'boundary source')};});});
   const min=read('minimumSupplyM3S',v=>finite(v,'minimum supply',0,1000)),ms=read('minimumSupplySource',v=>text(v,'minimum supply source'));
   const terminal=read('terminalId',v=>id(v)),mapping=read('mappingSource',v=>text(v,'mapping source'));
   if(terminal!==null){if(terminals.has(terminal))throw new RangeError('duplicate terminal '+terminal);terminals.add(terminal);}
   const loadReady=[t,ss,ls,internal,wet,boundaries].every(v=>v!==null);
   const conductionW=loadReady?boundaries.reduce((s,b)=>s+b.conductanceWK*(b.temperatureC-t),0):null;
   const sensibleW=loadReady?internal+conductionW:null;
   let requiredFlowM3S=null;
   if(supply!==null&&loadReady&&rh!==null&&min!==null&&ms!==null){
    const air=psychrometricState({temperatureC:t,relativeHumidity:rh,pressurePa:supply.pressurePa,sources:{temperatureC:ss,relativeHumidity:ss,pressurePa:supply.sources.pressurePa}});
    const sensiblePerKg=(1006+1860*supply.humidityRatio)*(t-supply.temperatureC),wetPerKg=air.humidityRatio-supply.humidityRatio;
    if(sensibleW<0||sensibleW>1e9||sensiblePerKg<=0||wetPerKg<=0)issues.push('unsupported:cooling-drying-boundary');
    else {const q=Math.max(min,sensibleW*supply.specificVolumeM3PerKgDryAir/sensiblePerKg,wet*supply.specificVolumeM3PerKgDryAir/wetPerKg);if(!Number.isFinite(q)||q>1000)issues.push('unsupported:flow-range');else requiredFlowM3S=q;}
   }
   const handoffReady=requiredFlowM3S!==null&&terminal!==null&&mapping!==null&&issues.length===0;
   if(handoffReady)candidateRows.push({spaceId:item.spaceId,terminalId:terminal,temperatureC:t,relativeHumidity:rh,sensibleW,moistureKgS:wet,minimumSupplyM3S:min,stateSource:ss,loadSource:ls,minimumSupplySource:ms,mappingSource:mapping});
   roomRows.push({...item,conditionId,conductionW,sensibleW,moistureKgS:loadReady?wet:null,requiredFlowM3S,handoffReady,issues});
  }
  const summary=rs=>{const loads=rs.filter(r=>r.sensibleW!==null),flows=rs.filter(r=>r.requiredFlowM3S!==null),missing=rs.filter(r=>!r.handoffReady).map(r=>r.spaceId);return {expectedRooms:rs.length,loadCalculated:loads.length,airflowCalculated:flows.length,handoffReady:rs.length-missing.length,unreadySpaceIds:missing,knownSensibleSubtotalW:loads.length?sum(loads,'sensibleW'):null,knownMoistureSubtotalKgS:loads.length?sum(loads,'moistureKgS'):null,knownFlowSubtotalM3S:flows.length?sum(flows,'requiredFlowM3S'):null,totalRequiredFlowM3S:flows.length===rs.length?sum(flows,'requiredFlowM3S'):null};};
  const coverage=summary(roomRows),levels=[...new Set(inventory.map(r=>r.levelId))].map(levelId=>({levelId,...summary(roomRows.filter(r=>r.levelId===levelId))}));
  conditions.push({conditionId,conditionSource,supply,...(conditionIssues.length?{conditionIssues}:{}),roomRows,coverage,levels,candidateRows,completeRoomServiceFields:coverage.handoffReady===inventory.length?{conditionId,conditionSource,supply:c.supply,rooms:candidateRows}:null});
 }
 if(!conditions.length)throw new RangeError('at least one condition required');
 return {schema:'tensorarchitect.room-condition-batch/1',association:{projectSHA256,inputSHA256:await hashJSON(raw)},conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Steady explicit UA and internal sensible gains; no inferred envelope, solar, ventilation, infiltration or dynamic storage. Include applicable gains explicitly in input; no heating or humidification airflow sizing.','Known subtotals are not whole-building totals. Candidate room rows require actual terminal geometry, network and capacity validation by existing production adapters. No equipment or construction approval.']};
}
export async function verifyRoomConditionBatch(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildRoomConditionBatch(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room batch receipt');return current;
}
/** Editable, version-bound schedules. Recompute before export, never accept a forged or stale receipt. */
export async function buildRoomConditionSchedules(raw,receipt){
 const current=await verifyRoomConditionBatch(raw,receipt),a=current.association;
 const prefix=['projectSHA256','inputSHA256','conditionId','levelId'];
 const roomRows=[[...prefix,'spaceId','candidateTerminalId','conductionW','sensibleW','moistureKgS','requiredFlowM3S','handoffReady','issues']];
 const levelRows=[[...prefix,'expectedRooms','loadCalculated','airflowCalculated','handoffReady','knownSensibleSubtotalW','knownMoistureSubtotalKgS','knownFlowSubtotalM3S','totalRequiredFlowM3S','unreadySpaceIds','conditionIssues']];
 for(const c of current.conditions){
  const terminals=new Map(c.candidateRows.map(r=>[r.spaceId,r.terminalId]));
  for(const r of c.roomRows)roomRows.push([a.projectSHA256,a.inputSHA256,c.conditionId,r.levelId,r.spaceId,terminals.get(r.spaceId)??null,r.conductionW,r.sensibleW,r.moistureKgS,r.requiredFlowM3S,r.handoffReady,r.issues.join('; ')]);
  for(const l of [...c.levels,{levelId:'',...c.coverage}])levelRows.push([a.projectSHA256,a.inputSHA256,c.conditionId,l.levelId,l.expectedRooms,l.loadCalculated,l.airflowCalculated,l.handoffReady,l.knownSensibleSubtotalW,l.knownMoistureSubtotalKgS,l.knownFlowSubtotalM3S,l.totalRequiredFlowM3S,l.unreadySpaceIds.join('; '),(c.conditionIssues??[]).join('; ')]);
 }
 return {schema:'tensorarchitect.room-condition-schedules/1',association:a,roomCSV:csv(roomRows),levelCSV:csv(levelRows),engineeringApproved:false,readyForConstruction:false};
}
