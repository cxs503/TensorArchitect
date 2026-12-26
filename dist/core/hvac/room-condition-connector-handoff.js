/** WP-012: actual six-connector operating point to current room demand. */
import {checkJSON,plain,id,rows,hashJSON,csv,finite,text} from '../production-data.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {bindRoomPressureCondition,evaluateRoomPressureService} from './room-condition-pressure-handoff.js';
import {buildSharedTreeConnectorThermal} from './air-loop-connector-pressure.js';
import {measureScheduleDuct} from './room-condition-system-schedules.js';
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {readAdditionalNodalMass} from '../structural/additional-nodal-mass.js';
import {buildSharedTreeEquipmentClearance} from './equipment-clearance.js';
import {assessEquipmentStructure} from './equipment-structure-coordination.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export async function buildRoomConditionConnectorHandoff(raw){
 checkJSON(raw);raw=structuredClone(raw);exact(raw,['batchInput','batchReceipt','connectorConditions'],'connector room handoff');
 const batch=await verifyRoomConditionBatch(raw.batchInput,raw.batchReceipt),byId=new Map();
 for(const e of rows(raw.connectorConditions,'connector conditions',50)){
  exact(e,['conditionId','request'],'connector condition');const k=id(e.conditionId);
  if(byId.has(k)||!batch.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown connector condition');byId.set(k,e.request);
 }
 const association={...batch.association,connectorHandoffInputSHA256:await hashJSON(raw)},conditions=[];
 for(const c of batch.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,requestSHA256:null,delivery:null,actualFlowM3S:null,servicePassedRooms:null};
  if(!c.completeRoomServiceFields){conditions.push({...base,status:'blocked-room-coverage',reason:'Incomplete room demand or terminal mapping'});continue;}
  const q=byId.get(c.conditionId);
  if(q==null){conditions.push({...base,status:'blocked-connector-input',reason:'Explicit connector thermal input missing'});continue;}
  try{
   const loop=q.interfaceInput?.loopInput,s=c.supply;
   if(!loop)throw new RangeError('connector loop missing');
   bindRoomPressureCondition(c,loop,association.projectSHA256);
   if(!close(q.pressurePa,s.pressurePa)||!close(q.supply?.temperatureC,s.temperatureC)||!close(q.supply?.relativeHumidity,s.relativeHumidity)||c.candidateRows.some(v=>!close(v.temperatureC,q.returnAir?.temperatureC)||!close(v.relativeHumidity,q.returnAir?.relativeHumidity)))throw new RangeError('connector air states differ from room demand');
   const requestSHA256=await hashJSON(q),delivery=await buildSharedTreeConnectorThermal(q),r=delivery.results;
   if(r.association.projectSHA256!==association.projectSHA256||r.association.inputSHA256!==requestSHA256||r.association.interfaceInputSHA256!==q.interfaceInputSHA256)throw new RangeError('connector result version mismatch');
   if(!r.conserved||!r.roomRows||!r.connectorPressure?.pressureBudgetCalculated){conditions.push({...base,requestSHA256,delivery,status:'requires-correction',reason:'No conserved complete connector duty'});continue;}
   const roomRows=evaluateRoomPressureService(c,r),servicePassedRooms=roomRows.filter(v=>v.servicePassed).length,actualFlowM3S=roomRows.reduce((a,v)=>a+v.actualFlowM3S,0);
   if(!close(actualFlowM3S,r.fan.operatingPoint.flowM3S))throw new RangeError('room airflow sum differs from connector fan duty');
   conditions.push({...base,requestSHA256,delivery,roomRows,actualFlowM3S,servicePassedRooms,status:'requires-correction',reason:'Physical installation unverified; check room service, connector range and coil capacity separately'});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-connector-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-connector-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['Prescribed room/air states and ideal coil at six-connector operating point; no physical port, installation, control or manufacturer approval.']};
}
export async function verifyRoomConditionConnectorHandoff(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildRoomConditionConnectorHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered connector room handoff');return current;
}
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
const serialize=rs=>csv(rs.map(r=>r.map(safe)));
export async function buildRoomConditionConnectorSchedules(raw,receipt){
 checkJSON(raw);checkJSON(receipt);raw=structuredClone(raw);receipt=structuredClone(receipt);
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),a=y.association;
 const project=normalizeBuildingProject(raw.batchInput.project),elements=new Map(project.bim.elements.map(e=>[e.id,e]));
 if(await hashJSON(project)!==a.projectSHA256)throw new RangeError('schedule model mismatch');
 const prefix=['projectSHA256','connectorHandoffInputSHA256','requestSHA256','conditionId','status'];
 const summary=[[...prefix,'expectedRooms','loadCalculated','servicePassedRooms','actualFlowM3S','totalDryAirKgS','outdoorDryAirKgS','fanPressurePa','shaftPowerW','coolingW','reheatW','condensateKgS','capacityPassed','connectorRangesCovered','reason']];
 const roomKeys=['spaceId','levelId','terminalId','sensibleW','moistureKgS','requiredFlowM3S','actualFlowM3S','actualDryAirKgS','outdoorDryAirKgS','sensibleCapacityW','moistureCapacityKgS','servicePassed'];
 const rooms=[[...prefix,...roomKeys,'issues']],connectorKeys=['interfaceId','objectId','objectSHA256','contextSHA256','conditionSHA256','lengthM','innerAreaM2','dryAirKgS','flowM3S','lossK','lossPa','withinRange','source'],connectors=[[...prefix,...connectorKeys]];
 const componentKeys=['objectId','objectSHA256','path','flowM3S','dryAirKgS','lossPa','withinRange','source'];
 const ductKeys=['objectId','objectSHA256','path','levelId','buildingId','systemId','geometryStatus','section','startXM','startYM','startZM','endXM','endYM','endZM','lengthM','outerWidthM','outerHeightM','outerDiameterM','wallThicknessM','innerAreaM2','grossOuterLateralAreaM2','reason'];
 const deviceKeys=['objectId','objectSHA256','role','levelId','systemId','flowM3S','dryAirKgS','pressureLossPa','fanPressureRisePa','shaftPowerW','coolingW','reheatW','condensateKgS','capacityPassed','selectionStatus','source'];
 const components=[[...prefix,...componentKeys]],ductGeometry=[[...prefix,...ductKeys]],devices=[[...prefix,...deviceKeys]];
 for(const c of y.conditions){
  const p=[a.projectSHA256,a.connectorHandoffInputSHA256,c.requestSHA256,c.conditionId,c.status],r=c.actualFlowM3S!==null?c.delivery.results:null,d=r?.thermalDuty,op=r?.fan?.operatingPoint;
  summary.push([...p,c.coverage.expectedRooms,c.coverage.loadCalculated,c.servicePassedRooms,c.actualFlowM3S,r?.totalDryAirKgS,r?.outdoorDryAirKgS,op?.fanTotalPressurePa,op?.shaftPowerW,d?.thermal?.coolingW,d?.thermal?.reheatW,d?.thermal?.condensateKgS,d?.capacityPassed,r?.connectorPressure?.allRangesCovered,c.reason]);
  for(const v of c.roomRows)rooms.push([...p,...roomKeys.map(k=>v[k]),v.issues.join('; ')]);
  for(const v of r?.connectorPressure?.rows??[])connectors.push([...p,...connectorKeys.map(k=>v[k])]);
  if(!r)continue;
  const roles=new Map(r.equipmentInterfaces.equipment.map(e=>[e.objectId,e.role])),seen=new Set();
  const element=async(objectId,digest)=>{const e=elements.get(objectId);if(!e||seen.has(objectId)||await hashJSON(e)!==digest)throw new RangeError('duplicate or stale schedule object '+objectId);seen.add(objectId);return e;};
  const device=(e,digest,fields)=>devices.push([...p,...deviceKeys.map(k=>({objectId:e.id,objectSHA256:digest,levelId:e.levelId,systemId:e.systemId,selectionStatus:'unselected',...fields})[k])]);
  for(const v of r.components){
   const e=await element(v.objectId,v.objectSHA256);
   components.push([...p,...componentKeys.map(k=>v[k])]);
   if(e.category==='duct'){const q=measureScheduleDuct(project,e,v);ductGeometry.push([...p,...ductKeys.map(k=>q[k])]);}
   if(e.category==='equipment')device(e,v.objectSHA256,{role:roles.get(e.id)??'pressure-equipment',flowM3S:v.flowM3S,dryAirKgS:v.dryAirKgS,pressureLossPa:v.lossPa,source:v.source,...(d?.coilObjectId===e.id?{coolingW:d.thermal.coolingW,reheatW:d.thermal.reheatW,condensateKgS:d.thermal.condensateKgS,capacityPassed:d.capacityPassed}: {})});
  }
  const request=raw.connectorConditions.find(v=>v.conditionId===c.conditionId).request,fan=request.interfaceInput.loopInput.fan;
  const f=await element(fan.objectId,fan.objectSHA256);
  device(f,fan.objectSHA256,{role:'fan',flowM3S:op.flowM3S,dryAirKgS:r.totalDryAirKgS,fanPressureRisePa:op.fanTotalPressurePa,shaftPowerW:op.shaftPowerW,source:fan.curveSource});
  const mixerId=request.interfaceInput.mixerObjectId,mixer=elements.get(mixerId),mixerHash=await hashJSON(mixer);
  const m=await element(mixerId,mixerHash);
  device(m,mixerHash,{role:'mixer',flowM3S:r.totalDryAirKgS*r.connectorPressure.mixedSpecificVolumeM3PerKgDryAir,dryAirKgS:r.totalDryAirKgS,source:'computed mixed-air flow; mixer loss not separately qualified'});
 }
 return {schema:'tensorarchitect.room-condition-connector-schedules/1',association:a,tables:Object.fromEntries(Object.entries({summary,rooms,connectors,components,ductGeometry,devices}).map(([k,v])=>[k,{rowCount:v.length-1,csv:serialize(v)}])),engineeringApproved:false,readyForConstruction:false,limitations:['Per-condition unique objects; do not sum across conditions. Connector rows are references, not additional quantities. Straight duct outer lateral area excludes fittings, joints, insulation, supports and waste. Equipment duty is not manufacturer selection or installation approval; unavailable values remain blank.']};
}

/** Join actual duty and existing installation diagnostics without inventing port or clearance data. */
export async function buildRoomConditionConnectorInstallation(raw,receipt,installationConditions){
 checkJSON(raw);checkJSON(receipt);checkJSON(installationConditions);
 raw=structuredClone(raw);receipt=structuredClone(receipt);installationConditions=structuredClone(installationConditions);
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),a=y.association,by=new Map();
 for(const q of rows(installationConditions,'installation conditions',50)){
  exact(q,['conditionId','interfaceInputSHA256','ports','clearances'],'installation condition');
  const k=id(q.conditionId);if(by.has(k)||!y.conditions.some(c=>c.conditionId===k))throw new RangeError('unknown or duplicate installation condition');by.set(k,q);
 }
 const project=normalizeBuildingProject(raw.batchInput.project),conditions=[];
 for(const c of y.conditions){
  const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,actualFlowM3S:c.actualFlowM3S,servicePassedRooms:c.servicePassedRooms,clearance:null,structure:null};
  if(c.actualFlowM3S===null){conditions.push({...base,status:c.status,reason:c.reason});continue;}
  const q=by.get(c.conditionId),request=raw.connectorConditions.find(v=>v.conditionId===c.conditionId).request;
  if(!q){conditions.push({...base,status:'blocked-installation-input',reason:'Explicit port and clearance evidence missing'});continue;}
  if(q.interfaceInputSHA256!==request.interfaceInputSHA256){conditions.push({...base,status:'blocked-stale-installation',reason:'Installation interface version differs from calculated duty'});continue;}
  try{
   const portFitInput={interfaceInput:request.interfaceInput,interfaceInputSHA256:request.interfaceInputSHA256,ports:q.ports};
   const clearance=await buildSharedTreeEquipmentClearance({portFitInput,portFitInputSHA256:await hashJSON(portFitInput),clearances:q.clearances});
   if(clearance.association.projectSHA256!==a.projectSHA256)throw new RangeError('installation project mismatch');
   const structure=assessEquipmentStructure(project,clearance.rows);
   conditions.push({...base,clearance,structure,status:'requires-correction',reason:'Review actual duty, port, maintenance and structural coverage separately; no installation approval'});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-installation-input',reason:e.message});}
 }
 const association={...a,installationInputSHA256:await hashJSON(installationConditions)};
 const keys=['conditionId','requestSHA256','status','actualFlowM3S','servicePassedRooms','expectedPorts','fitCount','clearanceChecked','bodyConflictEquipment','maintenanceConflictEquipment','structuralPairs','bodyPotentialPairs','maintenancePotentialPairs','reason'];
 const table=[['projectSHA256','connectorHandoffInputSHA256','installationInputSHA256',...keys],...conditions.map(c=>{const v={...c,...c.clearance?.portCoverage,...c.clearance?.coverage,structuralPairs:c.structure?.coverage.expectedPairs,...c.structure?.coverage};return [a.projectSHA256,a.connectorHandoffInputSHA256,association.installationInputSHA256,...keys.map(k=>v[k])];})];
 return {schema:'tensorarchitect.room-condition-connector-installation/1',association,conditions,summary:{rowCount:conditions.length,csv:serialize(table)},engineeringApproved:false,readyForConstruction:false,limitations:['Declared port and equipment clearance evidence and authored structural outer bounds only; no manufacturer selection, complete clash, penetrations, supports or installation approval.']};
}
export async function verifyRoomConditionConnectorInstallation(raw,receipt,installationConditions,installationReceipt){
 checkJSON(installationReceipt);installationReceipt=structuredClone(installationReceipt);
 const current=await buildRoomConditionConnectorInstallation(raw,receipt,installationConditions);
 if(await hashJSON(current)!==await hashJSON(installationReceipt))throw new RangeError('stale or altered installation receipt');return current;
}

/** Replay before exporting detailed installation candidates for coordinated drawing review. */
export async function buildRoomConditionConnectorInstallationSchedules(raw,receipt,installationConditions,installationReceipt){
 const verified=await verifyRoomConditionConnectorInstallation(raw,receipt,installationConditions,installationReceipt),a=verified.association;
 const prefix=['projectSHA256','connectorHandoffInputSHA256','installationInputSHA256','conditionId','requestSHA256'];
 const fields={equipment:['objectId','role','levelId','objectContextSHA256','status','marginsM','source','bodyConflicts','maintenanceConflicts','structuralObstacleScope'],ports:['objectId','interfaceId','side','ductObjectId','status','issues','openingAreaM2','ductAreaM2','minFaceEdgeClearanceM','normalDot','source'],structure:['equipmentObjectId','equipmentLevelId','structureObjectId','structureLevelId','category','boundMinM','boundMaxM','geometryReason','bodyStatus','bodyAxisOverlapM','bodyCandidatePointM','maintenanceStatus','maintenanceAxisOverlapM','maintenanceCandidatePointM']};
 const data=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,[[...prefix,...v]]]));
 for(const c of verified.conditions){
  const p=[a.projectSHA256,a.connectorHandoffInputSHA256,a.installationInputSHA256,c.conditionId,c.requestSHA256];
  const append=(k,v)=>data[k].push([...p,...fields[k].map(key=>Array.isArray(v[key])?JSON.stringify(v[key]):v[key])]);
  for(const e of c.clearance?.rows??[]){
   append('equipment',{...e,structuralObstacleScope:c.structure.coverage.equipmentWithoutObstacles.includes(e.objectId)?'not-authored':'authored-candidates-only'});
   for(const port of e.portChecks)append('ports',{objectId:e.objectId,...port});
  }
  for(const s of c.structure?.rows??[])append('structure',s);
 }
 return {schema:'tensorarchitect.room-condition-connector-installation-schedules/1',association:a,summary:verified.summary,tables:Object.fromEntries(Object.entries(data).map(([k,v])=>[k,{rowCount:v.length-1,csv:serialize(v)}])),engineeringApproved:false,readyForConstruction:false,limitations:['Review candidates only. Empty structure table or missing port/clearance evidence is not approval. Summary retains blocked conditions. Coordinates and dimensions in m; no support, penetration or manufacturer selection.']};
}


/** Candidate operating-equipment inertia handoff, never an inferred gravity load or support approval. */
export async function buildRoomConditionConnectorMassHandoff(raw,receipt,massInput){
 checkJSON(raw);checkJSON(receipt);checkJSON(massInput);
 raw=structuredClone(raw);receipt=structuredClone(receipt);massInput=structuredClone(massInput);
 exact(massInput,['projectSHA256','sourceRevision','equipment'],'equipment mass input');
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),project=normalizeBuildingProject(raw.batchInput.project);
 const projectSHA256=await hashJSON(project),sourceRevision=project.revision;
 if(projectSHA256!==y.association.projectSHA256||massInput.projectSHA256!==projectSHA256||massInput.sourceRevision!==sourceRevision)throw new RangeError('stale equipment mass project binding');
 const elements=new Map(project.bim.elements.map(e=>[e.id,e])),objects=new Map(listBimObjects(project).map(e=>[e.id,e])),scope=new Set();
 const conditions=y.conditions.map(c=>{
  if(c.actualFlowM3S===null)return {conditionId:c.conditionId,status:c.status,requestSHA256:c.requestSHA256,equipmentObjectIds:[],reason:c.reason};
  const r=c.delivery.results,ids=[...new Set([...r.components,...r.equipmentInterfaces.equipment].map(v=>v.objectId))].filter(k=>elements.get(k)?.category==='equipment').sort();
  for(const k of ids)scope.add(k);
  return {conditionId:c.conditionId,status:'calculated-duty-only',requestSHA256:c.requestSHA256,equipmentObjectIds:ids,reason:null};
 });
 const evidence=new Map();
 for(const v of rows(massInput.equipment,'equipment mass records',500)){
  plain(v,['objectId','objectSHA256','massKg','source'],'equipment mass record');const k=id(v.objectId);
  if(!scope.has(k)||evidence.has(k))throw new RangeError('unknown or duplicate operating equipment mass '+k);evidence.set(k,v);
 }
 const ledger=[],entries=[];
 for(const k of [...scope].sort()){
  const e=elements.get(k),objectSHA256=await hashJSON(e),v=evidence.get(k),level=project.levels.find(l=>l.id===e.levelId);
  const base={objectId:k,objectSHA256,levelId:e.levelId,buildingId:level.buildingId,massKg:null,source:null,supportObjectId:null,frameNodeId:null,status:'blocked-missing-mass',reason:'Explicit equipment operating mass and source required'};
  if(e.phase==='demolished'){ledger.push({...base,status:'blocked-inactive-equipment',reason:'Equipment is demolished'});continue;}
  if(!v){ledger.push(base);continue;}
  if(v.objectSHA256!==objectSHA256){ledger.push({...base,status:'blocked-stale-mass',reason:'Mass evidence object version differs'});continue;}
  let massKg,source;
  try{massKg=finite(v.massKg,'equipment operating mass kg',1e-9,1e9);source=text(v.source,'equipment mass source',4000);}catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;ledger.push({...base,status:'blocked-mass-evidence',reason:err.message});continue;}
  const row={...base,massKg,source,status:'blocked-missing-mount',reason:'Current BIM must explicitly author support object and frame node'};
  const props=e.properties.filter(p=>p.set==='TensorArchitectMassMount');
  if(!props.length){ledger.push(row);continue;}
  try{
   const get=name=>{const p=props.find(v=>v.name===name);if(!p||p.type!=='text'||p.unit)throw new RangeError('Incomplete modeled mass mount '+name);return id(p.value);};
   row.supportObjectId=get('SupportObjectId');row.frameNodeId=get('FrameNodeId');const support=objects.get(row.supportObjectId);
   if(!support||support.id===k||support.phase==='demolished'||support.buildingId!==level.buildingId)throw new RangeError('Invalid current modeled support');
   row.status='candidate-structural-review';row.reason='Explicit model mount; structural incidence, geometry and physical support still require review';
   entries.push({objectId:k,nodeId:row.frameNodeId,massKg,source});
  }catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;row.status='blocked-invalid-mount';row.reason=err.message;}
  ledger.push(row);
 }
 const candidateAdditionalNodalMass=entries.length?{sourceModelSHA256:projectSHA256,sourceRevision,entries}:null;
 if(candidateAdditionalNodalMass)readAdditionalNodalMass(candidateAdditionalNodalMass,projectSHA256,sourceRevision);
 const coverage={expectedEquipment:scope.size,knownMassEquipment:ledger.filter(v=>v.massKg!==null).length,candidateEquipment:entries.length,knownMassKg:ledger.reduce((s,v)=>s+(v.massKg??0),0),candidateMassKg:entries.reduce((s,v)=>s+v.massKg,0),blockedConditions:conditions.filter(v=>v.status!=='calculated-duty-only').length};
 const association={...y.association,sourceRevision,massInputSHA256:await hashJSON(massInput)},keys=['objectId','objectSHA256','levelId','buildingId','massKg','source','supportObjectId','frameNodeId','status','reason'];
 const prefix=['projectSHA256','sourceRevision','connectorHandoffInputSHA256','massInputSHA256'];
 const table=serialize([[...prefix,...keys],...ledger.map(v=>[...prefix.map(k=>association[k]),...keys.map(k=>v[k])])]);
 return {schema:'tensorarchitect.room-condition-connector-mass-handoff/1',association,conditions,coverage,rows:ledger,candidateAdditionalNodalMass,table:{rowCount:ledger.length,csv:table},wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Only equipment in replayed calculated duty conditions is scoped; blocked conditions and unscoped building equipment are not counted. Candidate mass is a partial explicit inertia input, not whole-building mass, gravity load, physical mounting or manufacturer approval. Structural receiver must independently review modeled support and frame-node incidence.']};
}
export async function verifyRoomConditionConnectorMassHandoff(raw,receipt,massInput,massReceipt){
 checkJSON(massReceipt);massReceipt=structuredClone(massReceipt);const current=await buildRoomConditionConnectorMassHandoff(raw,receipt,massInput);
 if(await hashJSON(current)!==await hashJSON(massReceipt))throw new RangeError('stale or altered equipment mass receipt');return current;
}

/** Unfactored vertical weight review, not a support reaction or structural load case. */
export async function buildRoomConditionConnectorGravityReview(raw,receipt,massInput,massReceipt,gravityInput){
 for(const v of [raw,receipt,massInput,massReceipt,gravityInput])checkJSON(v);
 [raw,receipt,massInput,massReceipt,gravityInput]=[raw,receipt,massInput,massReceipt,gravityInput].map(v=>structuredClone(v));
 exact(gravityInput,['projectSHA256','sourceRevision','massReceiptSHA256','accelerationMS2','source'],'gravity review input');
 const mass=await verifyRoomConditionConnectorMassHandoff(raw,receipt,massInput,massReceipt),a=mass.association;
 const massReceiptSHA256=await hashJSON(mass);
 if(gravityInput.projectSHA256!==a.projectSHA256||gravityInput.sourceRevision!==a.sourceRevision||gravityInput.massReceiptSHA256!==massReceiptSHA256)throw new RangeError('stale gravity review binding');
 const g=finite(gravityInput.accelerationMS2,'gravity acceleration m/s2',1e-9,100),source=text(gravityInput.source,'gravity source',4000);
 const rows=mass.rows.map(v=>({...v,verticalWeightN:v.massKg===null?null:-v.massKg*g,gravitySource:source,structuralReviewEligible:v.status==='candidate-structural-review'}));
 const sum=rs=>rs.reduce((s,v)=>s+(v.verticalWeightN??0),0),eligible=rows.filter(v=>v.structuralReviewEligible);
 const association={...a,massReceiptSHA256,gravityInputSHA256:await hashJSON(gravityInput)};
 const coverage={...mass.coverage,knownVerticalWeightN:sum(rows),candidateVerticalWeightN:sum(eligible)};
 const keys=['objectId','objectSHA256','levelId','buildingId','massKg','source','supportObjectId','frameNodeId','status','verticalWeightN','gravitySource','structuralReviewEligible','reason'];
 const prefix=['projectSHA256','sourceRevision','massReceiptSHA256','gravityInputSHA256'];
 return {schema:'tensorarchitect.room-condition-connector-gravity-review/1',association,gravity:{accelerationMS2:g,source,axis:'global-negative-z'},coverage,rows,table:{rowCount:rows.length,csv:serialize([[...prefix,...keys],...rows.map(v=>[...prefix.map(k=>association[k]),...keys.map(k=>v[k])])])},wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Unfactored equipment weight in N, global negative Z only. No inferred support reactions, nodal loads, load combinations, operating fluid additions or whole-building completeness. Explicit mount only identifies review candidates.']};
}
export async function verifyRoomConditionConnectorGravityReview(raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt){
 checkJSON(gravityReceipt);gravityReceipt=structuredClone(gravityReceipt);
 const current=await buildRoomConditionConnectorGravityReview(raw,receipt,massInput,massReceipt,gravityInput);
 if(await hashJSON(current)!==await hashJSON(gravityReceipt))throw new RangeError('stale or altered gravity review receipt');return current;
}


/** Explicit vertical point load on an ideal horizontal simply supported member. Reactions on member are +Z; transferred candidate actions are -Z. */
export function computeDeclaredTwoSupportVerticalReactions(verticalWeightN,spanM,stationM){
 if(![verticalWeightN,spanM,stationM].every(v=>typeof v==='number'&&Number.isFinite(v))||verticalWeightN>=0||spanM<=0||stationM<0||stationM>spanM)throw new RangeError('invalid downward weight or two-support load station');
 const weightN=-verticalWeightN,rightReactionN=weightN*(stationM/spanM),leftReactionN=weightN-rightReactionN;
 const forceResidualN=leftReactionN+rightReactionN-weightN,momentResidualNM=rightReactionN*spanM-weightN*stationM;
 if(![leftReactionN,rightReactionN,forceResidualN,momentResidualNM].every(Number.isFinite)||Math.abs(forceResidualN)>1e-10*Math.max(1,weightN)||Math.abs(momentResidualNM)>1e-10*Math.max(1,weightN*spanM))throw new RangeError('two-support equilibrium residual');
 return {leftReactionN,rightReactionN,forceResidualN,momentResidualNM};
}

export async function buildRoomConditionConnectorSupportReview(raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt,supportInput){
 for(const v of [raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt,supportInput])checkJSON(v);
 [raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt,supportInput]=[raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt,supportInput].map(v=>structuredClone(v));
 exact(supportInput,['projectSHA256','sourceRevision','gravityReceiptSHA256','equipment'],'two-support review input');
 const gravity=await verifyRoomConditionConnectorGravityReview(raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt),a=gravity.association,gravityReceiptSHA256=await hashJSON(gravity);
 if(supportInput.projectSHA256!==a.projectSHA256||supportInput.sourceRevision!==a.sourceRevision||supportInput.gravityReceiptSHA256!==gravityReceiptSHA256)throw new RangeError('stale support review binding');
 const byId=new Map(),scope=new Set(gravity.rows.map(v=>v.objectId));
 for(const v of rows(supportInput.equipment,'two-support records',500)){
  plain(v,['objectId','objectSHA256','supportObjectId','leftNodeId','rightNodeId','spanM','stationM','idealization','source'],'two-support record');
  const k=id(v.objectId);if(!scope.has(k)||byId.has(k))throw new RangeError('unknown or duplicate support review equipment');byId.set(k,v);
 }
 const ledger=gravity.rows.map(v=>{
  const base={objectId:v.objectId,objectSHA256:v.objectSHA256,levelId:v.levelId,buildingId:v.buildingId,supportObjectId:v.supportObjectId,verticalWeightN:v.verticalWeightN,leftNodeId:null,rightNodeId:null,spanM:null,stationM:null,leftReactionN:null,rightReactionN:null,leftActionN:null,rightActionN:null,forceResidualN:null,momentResidualNM:null,source:null};
  if(!v.structuralReviewEligible)return {...base,status:'blocked-weight-or-mount',reason:v.reason};
  const q=byId.get(v.objectId);
  if(!q)return {...base,status:'blocked-missing-support-evidence',reason:'Explicit support geometry, station and source required'};
  if(q.objectSHA256!==v.objectSHA256||q.supportObjectId!==v.supportObjectId)return {...base,status:'blocked-stale-support-evidence',reason:'Evidence differs from current equipment or modeled support'};
  try{
   if(q.idealization!=='horizontal-simple-two-support-point-load')throw new RangeError('unsupported support idealization');
   const leftNodeId=id(q.leftNodeId),rightNodeId=id(q.rightNodeId);
   if(leftNodeId===rightNodeId)throw new RangeError('distinct support nodes required');
   const source=text(q.source,'support idealization and geometry source',4000),spanM=finite(q.spanM,'span m',1e-6,1e5),stationM=finite(q.stationM,'station from left m',0,spanM);
   const r=computeDeclaredTwoSupportVerticalReactions(v.verticalWeightN,spanM,stationM);
   return {...base,leftNodeId,rightNodeId,spanM,stationM,...r,leftActionN:-r.leftReactionN,rightActionN:-r.rightReactionN,source,status:'candidate-two-support-review',reason:'Independent structural geometry, support incidence and load case review required'};
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;return {...base,status:'blocked-invalid-support-evidence',reason:e.message};}
 });
 const candidates=ledger.filter(v=>v.status==='candidate-two-support-review'),sum=k=>candidates.reduce((s,v)=>s+v[k],0);
 const association={...a,gravityReceiptSHA256,supportInputSHA256:await hashJSON(supportInput)};
 const prefix=['projectSHA256','sourceRevision','gravityReceiptSHA256','supportInputSHA256'],keys=['objectId','objectSHA256','levelId','buildingId','supportObjectId','verticalWeightN','leftNodeId','rightNodeId','spanM','stationM','leftReactionN','rightReactionN','leftActionN','rightActionN','forceResidualN','momentResidualNM','source','status','reason'];
 return {schema:'tensorarchitect.room-condition-connector-support-review/1',association,coverage:{...gravity.coverage,candidateSupportEquipment:candidates.length,blockedSupportEquipment:ledger.length-candidates.length,candidateSupportedWeightN:sum('verticalWeightN'),candidateTransferredActionN:sum('leftActionN')+sum('rightActionN')},rows:ledger,table:{rowCount:ledger.length,csv:serialize([[...prefix,...keys],...ledger.map(v=>[...prefix.map(k=>association[k]),...keys.map(k=>v[k])])])},wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Only explicit horizontal simply supported point-load idealization, vertical equipment self-weight; no member self-weight, eccentricity, torsion, dynamic loads, load combinations, uplift or actual support incidence validation. Reaction is upward on member; action downward on supports. Candidate rows are not approved structural loads. Missing values stay null.']};
}
export async function verifyRoomConditionConnectorSupportReview(raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt,supportInput,supportReceipt){
 checkJSON(supportReceipt);supportReceipt=structuredClone(supportReceipt);
 const current=await buildRoomConditionConnectorSupportReview(raw,receipt,massInput,massReceipt,gravityInput,gravityReceipt,supportInput);
 if(await hashJSON(current)!==await hashJSON(supportReceipt))throw new RangeError('stale or altered support review receipt');return current;
}

/** Review explicitly sourced coil/reheat performance at the replayed operating point only. */
export async function buildRoomConditionConnectorCoilReview(raw,receipt,evidence){
 checkJSON(raw);checkJSON(receipt);checkJSON(evidence);raw=structuredClone(raw);receipt=structuredClone(receipt);evidence=structuredClone(evidence);
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),project=normalizeBuildingProject(raw.batchInput.project);
 exact(evidence,['projectSHA256','sourceRevision','connectorReceiptSHA256','candidates'],'coil candidate evidence');
 const projectSHA256=await hashJSON(project),connectorReceiptSHA256=await hashJSON(y);
 if(evidence.projectSHA256!==projectSHA256||evidence.sourceRevision!==project.revision||evidence.connectorReceiptSHA256!==connectorReceiptSHA256)throw new RangeError('stale coil candidate binding');
 const byCondition=new Map(y.conditions.map(c=>[c.conditionId,[]])),seen=new Set();
 for(const v of rows(evidence.candidates,'coil candidates',500)){
  const conditionId=id(v.conditionId),candidateId=id(v.candidateId),key=JSON.stringify([conditionId,candidateId]);
  if(!byCondition.has(conditionId)||seen.has(key))throw new RangeError('unknown condition or duplicate coil candidate');seen.add(key);byCondition.get(conditionId).push(v);
 }
 const pointKeys=['dryAirKgS','pressurePa','inletTemperatureC','inletHumidityRatio','supplyTemperatureC','supplyHumidityRatio','pressureLossPa'];
 const capacityKeys=['maximumCoolingW','maximumReheatW','maximumCondensateKgS','minimumCoilTemperatureC'];
 const ledger=[];
 for(const c of y.conditions){
  const r=c.actualFlowM3S===null?null:c.delivery.results,d=r?.thermalDuty,t=d?.thermal,component=r?.components?.find(v=>v.objectId===d?.coilObjectId);
  const resolved=!!(r?.conserved&&r.connectorPressure?.allRangesCovered&&r.components?.every(v=>v.withinRange)&&d?.matches&&d.balanced&&t?.balanced&&component?.withinRange);
  const point=resolved?{dryAirKgS:d.totalDryAirKgS,pressurePa:d.mixed.outlet.pressurePa,inletTemperatureC:d.mixed.outlet.temperatureC,inletHumidityRatio:d.mixed.outlet.humidityRatio,supplyTemperatureC:t.supply.temperatureC,supplyHumidityRatio:t.supply.humidityRatio,pressureLossPa:component.lossPa}:null;
  const duty=resolved?{coolingW:t.coolingW,reheatW:t.reheatW,condensateKgS:t.condensateKgS,coilTemperatureC:t.coilTemperatureC}:null;
  for(const v of byCondition.get(c.conditionId).length?byCondition.get(c.conditionId):[null]){
   const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,objectId:d?.coilObjectId??null,objectSHA256:d?.coilObjectSHA256??null,candidateId:v?.candidateId??null,model:null,catalogRevision:null,source:null,point,duty,declaredPoint:null,capacities:null,margins:null,status:'blocked-unsolved-duty',reason:'Conserved in-range thermal duty required'};
   if(!resolved){ledger.push(base);continue;}
   if(!v){ledger.push({...base,status:'blocked-missing-candidate',reason:'Explicit performance evidence required'});continue;}
   if(v.requestSHA256!==c.requestSHA256||v.objectId!==base.objectId||v.objectSHA256!==base.objectSHA256){ledger.push({...base,status:'blocked-stale-candidate',reason:'Candidate not bound to this duty and coil object'});continue;}
   try{
    exact(v,['conditionId','candidateId','requestSHA256','objectId','objectSHA256','model','catalogRevision','source','point','capacities'],'coil candidate');
    const model=text(v.model,'coil model'),catalogRevision=text(v.catalogRevision,'catalog revision'),source=text(v.source,'performance source',4000);
    exact(v.point,pointKeys,'rated point');exact(v.capacities,capacityKeys,'rated capacities');
    const declaredPoint=Object.fromEntries(pointKeys.map(k=>[k,finite(v.point[k],k,0,1e12)])),capacities=Object.fromEntries(capacityKeys.map(k=>[k,finite(v.capacities[k],k,0,k==='minimumCoilTemperatureC'?60:k==='maximumCondensateKgS'?1e4:1e12)]));
    const row={...base,model,catalogRevision,source,declaredPoint,capacities};
    if(!pointKeys.every(k=>close(point[k],declaredPoint[k]))){ledger.push({...row,status:'requires-point-requalification',reason:'Rated air states, flow or pressure loss differ; no interpolation or pressure substitution'});continue;}
    const margins={coolingW:capacities.maximumCoolingW-duty.coolingW,reheatW:capacities.maximumReheatW-duty.reheatW,condensateKgS:capacities.maximumCondensateKgS-duty.condensateKgS,coilTemperatureC:duty.coilTemperatureC-capacities.minimumCoilTemperatureC};
    const passed=Object.values(margins).every(v=>v>=0);
    ledger.push({...row,margins,status:passed?'candidate-duty-match':'requires-capacity-correction',reason:passed?'Declared performance covers this point only':'Declared capacity or minimum coil temperature does not cover this duty'});
   }catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;ledger.push({...base,status:'blocked-invalid-candidate',reason:err.message});}
  }
 }
 const association={...y.association,sourceRevision:project.revision,connectorReceiptSHA256,coilEvidenceSHA256:await hashJSON(evidence)};
 const prefix=['projectSHA256','sourceRevision','connectorReceiptSHA256','coilEvidenceSHA256'],keys=['conditionId','requestSHA256','objectId','objectSHA256','candidateId','model','catalogRevision','source','status','reason'];
 const table=serialize([[...prefix,...keys,...pointKeys,...pointKeys.map(k=>'rated_'+k),...capacityKeys,'coolingW','reheatW','condensateKgS','coilTemperatureC','coolingMarginW','reheatMarginW','condensateMarginKgS','temperatureMarginC'],...ledger.map(v=>[...prefix.map(k=>association[k]),...keys.map(k=>v[k]),...pointKeys.map(k=>v.point?.[k]),...pointKeys.map(k=>v.declaredPoint?.[k]),...capacityKeys.map(k=>v.capacities?.[k]),...['coolingW','reheatW','condensateKgS','coilTemperatureC'].map(k=>v.duty?.[k]),...['coolingW','reheatW','condensateKgS','coilTemperatureC'].map(k=>v.margins?.[k])])]);
 return {schema:'tensorarchitect.room-condition-connector-coil-review/1',association,rows:ledger,coverage:{expectedConditions:y.conditions.length,conditionsWithCandidate:y.conditions.filter(c=>ledger.some(v=>v.conditionId===c.conditionId&&v.status==='candidate-duty-match')).length,submittedCandidates:evidence.candidates.length,matchingCandidates:ledger.filter(v=>v.status==='candidate-duty-match').length},table:{rowCount:ledger.length,csv:table},sourceEvidenceVerified:false,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit sourced rating at one replayed fixed-state point only. Numerical equality is not a manufacturer tolerance; no interpolation, substitution, automatic selection, change of pressure curve, refrigerant/water-side validation, electrical, geometry, installation or approval. Candidate evidence must be independently verified.']};
}
export async function verifyRoomConditionConnectorCoilReview(raw,receipt,evidence,review){
 checkJSON(review);review=structuredClone(review);const current=await buildRoomConditionConnectorCoilReview(raw,receipt,evidence);
 if(await hashJSON(current)!==await hashJSON(review))throw new RangeError('stale or altered coil candidate review');return current;
}

/** Recompute each proposed fan curve on the unchanged model and room conditions. */
export async function buildRoomConditionConnectorFanReview(raw,receipt,evidence){
 checkJSON(raw);checkJSON(receipt);checkJSON(evidence);raw=structuredClone(raw);receipt=structuredClone(receipt);evidence=structuredClone(evidence);
 const y=await verifyRoomConditionConnectorHandoff(raw,receipt),project=normalizeBuildingProject(raw.batchInput.project);
 exact(evidence,['projectSHA256','sourceRevision','connectorReceiptSHA256','candidates'],'fan candidate evidence');
 const projectSHA256=await hashJSON(project),connectorReceiptSHA256=await hashJSON(y);
 if(evidence.projectSHA256!==projectSHA256||evidence.sourceRevision!==project.revision||evidence.connectorReceiptSHA256!==connectorReceiptSHA256)throw new RangeError('stale fan candidate binding');
 const byCondition=new Map(y.conditions.map(c=>[c.conditionId,[]])),seen=new Set();
 for(const v of rows(evidence.candidates,'fan candidates',50)){
  const conditionId=id(v.conditionId),candidateId=id(v.candidateId),key=JSON.stringify([conditionId,candidateId]);
  if(!byCondition.has(conditionId)||seen.has(key))throw new RangeError('unknown condition or duplicate fan candidate');seen.add(key);byCondition.get(conditionId).push(v);
 }
 const ledger=[];
 for(const c of y.conditions){
  const q=raw.connectorConditions.find(x=>x.conditionId===c.conditionId)?.request,f=q?.interfaceInput?.loopInput?.fan;
  for(const v of byCondition.get(c.conditionId).length?byCondition.get(c.conditionId):[null]){
   const base={conditionId:c.conditionId,requestSHA256:c.requestSHA256,objectId:f?.objectId??null,objectSHA256:f?.objectSHA256??null,candidateId:v?.candidateId??null,model:null,catalogRevision:null,source:null,revisedFan:null,revisedInterfaceInputSHA256:null,revisedRequestSHA256:null,revisedHandoffSHA256:null,operatingPoint:null,roomRows:[],servicePassedRooms:null,expectedRooms:c.coverage.expectedRooms,connectorRangesCovered:null,componentRangesCovered:null,coilCapacityPassed:null,coolingW:null,reheatW:null,condensateKgS:null,massResidualKgS:null,maxPressureResidualPa:null,status:'blocked-unsolved-baseline',reason:'Conserved baseline duty required'};
   if(c.actualFlowM3S===null||!c.delivery?.results?.conserved||!f){ledger.push(base);continue;}
   if(!v){ledger.push({...base,status:'blocked-missing-candidate',reason:'Explicit fan curve required'});continue;}
   if(v.requestSHA256!==c.requestSHA256||v.objectId!==f.objectId||v.objectSHA256!==f.objectSHA256){ledger.push({...base,status:'blocked-stale-candidate',reason:'Candidate does not bind current fan and request'});continue;}
   try{
    exact(v,['conditionId','candidateId','requestSHA256','objectId','objectSHA256','model','catalogRevision','source','densityKgM3','curve'],'fan candidate');
    const row={...base,model:text(v.model,'fan model'),catalogRevision:text(v.catalogRevision,'catalog revision'),source:text(v.source,'fan curve source')};
    const density=finite(v.densityKgM3,'fan curve density',.5,2);
    if(!close(density,f.densityKgM3)){ledger.push({...row,status:'requires-density-requalification',reason:'Curve density differs from supplied air state; no automatic scaling'});continue;}
    const revised=structuredClone(raw),request=revised.connectorConditions.find(x=>x.conditionId===c.conditionId).request;
    request.interfaceInput.loopInput.fan={...f,curveSource:row.source,curve:structuredClone(v.curve)};
    request.interfaceInputSHA256=await hashJSON(request.interfaceInput);
    const revisedRequestSHA256=await hashJSON(request),replay=await buildRoomConditionConnectorHandoff(revised),next=replay.conditions.find(x=>x.conditionId===c.conditionId);
    if(replay.association.projectSHA256!==projectSHA256)throw new RangeError('replayed project mismatch');
    const audit={...row,revisedFan:request.interfaceInput.loopInput.fan,revisedInterfaceInputSHA256:request.interfaceInputSHA256,revisedRequestSHA256,revisedHandoffSHA256:await hashJSON(replay)};
    if(next.actualFlowM3S===null){ledger.push({...audit,status:'requires-replay-correction',reason:next.reason});continue;}
    const r=next.delivery.results,d=r.thermalDuty,t=d?.thermal,op=r.fan.operatingPoint;
    if(next.requestSHA256!==revisedRequestSHA256||!r.conserved||!op)throw new RangeError('replayed fan duty mismatch');
    const connectorRangesCovered=r.connectorPressure.allRangesCovered===true,componentRangesCovered=r.components.every(x=>x.withinRange),coilCapacityPassed=d?.matches===true&&d.balanced===true&&t?.balanced===true&&d.capacityPassed===true;
    const passed=connectorRangesCovered&&componentRangesCovered&&coilCapacityPassed&&next.servicePassedRooms===base.expectedRooms;
    ledger.push({...audit,operatingPoint:op,roomRows:next.roomRows,servicePassedRooms:next.servicePassedRooms,connectorRangesCovered,componentRangesCovered,coilCapacityPassed,coolingW:t?.coolingW??null,reheatW:t?.reheatW??null,condensateKgS:t?.condensateKgS??null,massResidualKgS:r.massResidualKgS,maxPressureResidualPa:r.maxPressureResidualPa,status:passed?'candidate-service-match':'requires-service-correction',reason:passed?'Declared curve covers replayed service only':'Review room service, pressure ranges and coil capacity separately'});
   }catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;ledger.push({...base,status:'blocked-invalid-candidate',reason:err.message});}
  }
 }
 const association={...y.association,sourceRevision:project.revision,connectorReceiptSHA256,fanEvidenceSHA256:await hashJSON(evidence)};
 const prefix=['projectSHA256','sourceRevision','connectorReceiptSHA256','fanEvidenceSHA256'],keys=['conditionId','requestSHA256','objectId','objectSHA256','candidateId','model','catalogRevision','source','revisedInterfaceInputSHA256','revisedRequestSHA256','revisedHandoffSHA256','expectedRooms','servicePassedRooms','connectorRangesCovered','componentRangesCovered','coilCapacityPassed','coolingW','reheatW','condensateKgS','massResidualKgS','maxPressureResidualPa','status','reason'],opKeys=['flowM3S','fanTotalPressurePa','systemTotalPressurePa','totalEfficiency','airPowerW','shaftPowerW'];
 const table=serialize([[...prefix,...keys,...opKeys],...ledger.map(v=>[...prefix.map(k=>association[k]),...keys.map(k=>v[k]),...opKeys.map(k=>v.operatingPoint?.[k])])]);
 return {schema:'tensorarchitect.room-condition-connector-fan-review/1',association,rows:ledger,coverage:{expectedConditions:y.conditions.length,submittedCandidates:evidence.candidates.length,matchingCandidates:ledger.filter(v=>v.status==='candidate-service-match').length,conditionsWithCandidate:y.conditions.filter(c=>ledger.some(v=>v.conditionId===c.conditionId&&v.status==='candidate-service-match')).length},table:{rowCount:ledger.length,csv:table},sourceEvidenceVerified:false,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Fixed speed, same density and pressure basis, unchanged BIM, room states and duct loss inputs. Each alternate curve replays the actual pressure and ideal coil solver; no manufacturer qualification, fan geometry or electrical selection, automatic replacement, control or construction approval. Revised fan and interface hash reconstruct a candidate request for independent replay, not a model write.']};
}
export async function verifyRoomConditionConnectorFanReview(raw,receipt,evidence,review){
 checkJSON(review);review=structuredClone(review);const current=await buildRoomConditionConnectorFanReview(raw,receipt,evidence);
 if(await hashJSON(current)!==await hashJSON(review))throw new RangeError('stale or altered fan candidate review');return current;
}
