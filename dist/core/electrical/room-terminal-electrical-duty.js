/** WP-014: bind sourced equipment electrical duty to the current room and radial system.
 * Electrical connection objects are distinct from mechanical equipment; the mapping
 * is a declared engineering witness, not proof of an installed connection. */
import {buildRoomOpeningDelivery} from '../hvac/room-opening-delivery.js';
import {buildRadialLoadRouteDelivery} from './radial-load-route-delivery.js';
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
/** Scoped v3 connection witness: project identity, both endpoints and every incident carrier must
 * resolve against current BIM. Not a load-flow or a protection-rating digest. */
export async function terminalElectricalConnectionSHA256(project,routeInput,nodeId){
 const p=normalizeBuildingProject(project),system=p.bim.systems.find(s=>s.id===routeInput.systemId&&s.discipline==='electrical');
 const missing=()=>{throw new RangeError('missing live electrical connection context');};
 if(!system)missing();
 const objectContext=(objectId,category)=>{
  const object=p.bim.elements.find(v=>v.id===objectId),level=p.levels.find(v=>v.id===object?.levelId),building=p.buildings.find(v=>v.id===level?.buildingId),assignment=p.bim.assignments.find(v=>v.objectId===objectId)??null;
  if(!object||!level||!building||object.category!==category||object.systemId!==system.id||(assignment?.phase??object.phase)==='demolished')missing();
  return {object,level,building,assignment};
 };
 const endpoint=id=>{
  const matches=routeInput.nodes.filter(v=>v.nodeId===id);
  if(matches.length!==1)missing();const node=matches[0];
  return {node,...objectContext(node.objectId,'equipment')};
 };
 const own=endpoint(nodeId),incident=routeInput.protectionInput.network.branches.filter(b=>b.from===nodeId||b.to===nodeId);
 if(!incident.length||new Set(incident.map(b=>b.id)).size!==incident.length)missing();
 const connections=incident.map(b=>{
  const matches=routeInput.routes.filter(r=>r.branchId===b.id);
  if(matches.length!==1||!matches[0].segments.length)missing();const route=matches[0];
  return {branch:{id:b.id,from:b.from,to:b.to,deviceId:b.device.id},from:endpoint(b.from),to:endpoint(b.to),route,carriers:route.segments.map(s=>objectContext(s.objectId,'cabletray'))};
 });
 return hashJSON({schema:'tensorarchitect.terminal-electrical-connection/3',projectId:p.id,system,own,connections});
}
/** Reconcile the optional room operating point with an independently declared constant-PQ load.
 * True PF alone does not determine reactive power under distortion; never infer Q or its sign.
 * Explicit source and supported balanced sinusoidal basis are required; this is not a nameplate or installation check. */
export function reconcileRoomPointPQ(point,binding){
 if(point===undefined){
  if(Object.hasOwn(binding,'pointPQBasis')||Object.hasOwn(binding,'pointPQSource'))throw new RangeError('PQ basis supplied without a room electrical point');
  return null;
 }
 if(!point||point.status!=='candidate-terminal-electrical-point')throw new RangeError('room electrical point is blocked or stale');
 if(point.phase!=='balanced-three-phase')throw new RangeError('room electrical point is not balanced three phase');
 if(binding.pointPQBasis!=='balanced-sinusoidal-constant-pq'||typeof binding.pointPQSource!=='string'||!binding.pointPQSource.trim()||binding.pointPQSource.length>500||/[\x00-\x1f\x7f]/.test(binding.pointPQSource))throw new RangeError('missing confirmed sinusoidal constant-PQ source');
 const P=binding.realPowerW,Q=binding.reactivePowerVar,S=point.apparentVA,W=point.activeW;
 if(![P,Q,S,W].every(Number.isFinite)||Math.min(P,Q,S,W)<0)throw new RangeError('invalid nonnegative declared P/Q or room electrical point');
 const near=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
 if(!near(P,W)||!near(Math.hypot(P,Q),S))throw new RangeError('declared P/Q inconsistent with room electrical point');
 return {basis:binding.pointPQBasis,source:binding.pointPQSource,pointSource:point.source,apparentVA:S,activeW:W,declaredReactiveVar:Q};
}

/** Candidate constant-PQ terminal current at the solved node; never a feeder rating or protection proof. */
export function assessRoomPointOperatingEnvelope(point,envelope,nodeVoltageV,expectedEquipmentContext){
 const result={status:'blocked',issue:null,source:null,equipmentContext:null,minimumLineVoltageV:null,maximumLineVoltageV:null,maximumContinuousOperatingCurrentA:null,referenceVoltageV:null,referenceCurrentA:null,nodeVoltageV:null,terminalOperatingCurrentA:null,protectionVerified:false};
 const block=issue=>({...result,issue});
 if(!point||point.status!=='candidate-terminal-electrical-point'||point.phase!=='balanced-three-phase')return block('missing-or-invalid-balanced-room-point');
 if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Object.keys(envelope).some(k=>!['confirmed','source','minimumLineVoltageV','maximumLineVoltageV','maximumContinuousOperatingCurrentA','equipmentContext'].includes(k))||envelope.confirmed!==true||typeof envelope.source!=='string'||!envelope.source.trim()||envelope.source.length>500||/[\x00-\x1f\x7f]/.test(envelope.source))return block('missing-or-unconfirmed-equipment-envelope');
 // A catalogue/source can describe several models; the selected candidate is an independent identity pin.
 const candidateBound=Object.hasOwn(expectedEquipmentContext??{},'candidateId')||Object.hasOwn(point,'candidateId');
 const keys=['projectId','spaceId','objectId','systemId','equipmentSource',...(candidateBound?['candidateId']:[])];
 if(Object.hasOwn(point,'candidateId')&&point.candidateId!==expectedEquipmentContext?.candidateId)return block('missing-or-stale-equipment-envelope-context');
 const validContext=c=>c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).length===keys.length&&keys.every(k=>Object.hasOwn(c,k)&&typeof c[k]==='string'&&c[k].trim()&&c[k].length<=500&&!/[\x00-\x1f\x7f]/.test(c[k]));
 if(!validContext(expectedEquipmentContext)||!validContext(envelope.equipmentContext)||keys.some(k=>envelope.equipmentContext[k]!==expectedEquipmentContext[k]))return block('missing-or-stale-equipment-envelope-context');
 const lo=envelope.minimumLineVoltageV,hi=envelope.maximumLineVoltageV,imax=envelope.maximumContinuousOperatingCurrentA;
 if(![lo,hi,imax].every(Number.isFinite)||lo<=0||hi<=lo||imax<=0)return block('invalid-equipment-envelope');
 const v=point.voltageV,i=point.currentA,s=point.apparentVA;
 if(![v,i,s].every(Number.isFinite)||v<=0||i<0||s<0||Math.abs(s-Math.sqrt(3)*v*i)>1e-9*Math.max(1,s))return block('invalid-reference-operating-point');
 const common={...result,source:envelope.source,equipmentContext:{...expectedEquipmentContext},minimumLineVoltageV:lo,maximumLineVoltageV:hi,maximumContinuousOperatingCurrentA:imax,referenceVoltageV:v,referenceCurrentA:i};
 if(!Number.isFinite(nodeVoltageV)||nodeVoltageV<=0)return {...common,issue:'unresolved-radial-node-voltage'};
 const actualI=s/(Math.sqrt(3)*nodeVoltageV);
 if(!Number.isFinite(actualI))return {...common,issue:'nonfinite-terminal-current'};
 const margins=[v-lo,hi-v,imax-i,nodeVoltageV-lo,hi-nodeVoltageV,imax-actualI],scales=[lo,hi,imax,lo,hi,imax];
 const failed=margins.some((m,j)=>m< -1e-10*Math.max(1,scales[j]));
 const edge=margins.some((m,j)=>m<=1e-10*Math.max(1,scales[j]));
 return {...common,nodeVoltageV,terminalOperatingCurrentA:actualI,status:failed?'fail':edge?'requires-review':'pass',issue:failed?'outside-declared-equipment-envelope':edge?'at-declared-equipment-envelope-boundary':null};
}

/** Selected terminal service is distinct from whole-building MEP applicability.
 * Keep declared electrical diagnostics when thermal service is insufficient. */
export function summarizeTerminalServiceCoverage(rows,unselectedSpaceIds,otherSelectedSpaceIds,expectedActiveRooms){
 const coverageRows=[
  ...rows.map(r=>({spaceId:r.spaceId,scopeStatus:r.thermalStatus==='candidate-room-duty'&&r.status==='candidate-declared-duty'&&(!r.operatingEnvelopeCheck||r.operatingEnvelopeCheck.status==='pass')?'candidate-terminal-duty':'incomplete-terminal-duty',thermalStatus:r.thermalStatus,electricalStatus:r.status,operatingEnvelopeStatus:r.operatingEnvelopeCheck?.status??null})),
  ...unselectedSpaceIds.map(spaceId=>({spaceId,scopeStatus:'unselected',thermalStatus:null,electricalStatus:null,operatingEnvelopeStatus:null})),
  ...otherSelectedSpaceIds.map(spaceId=>({spaceId,scopeStatus:'terminal-applicability-unconfirmed',thermalStatus:null,electricalStatus:null,operatingEnvelopeStatus:null}))
 ];
 const ids=coverageRows.map(r=>r.spaceId);
 if(ids.some(id=>typeof id!=='string'||!id.trim())||new Set(ids).size!==ids.length)throw new RangeError('invalid or duplicate active room coverage identity');
 if(expectedActiveRooms!==undefined&&(!Number.isSafeInteger(expectedActiveRooms)||expectedActiveRooms!==ids.length))throw new RangeError('active room coverage inventory mismatch');
 const incomplete=coverageRows.filter(r=>r.scopeStatus==='incomplete-terminal-duty').map(r=>r.spaceId);
 const selected=rows.length,active=coverageRows.length;
 return {scope:'room-terminal-duty-only',activeRooms:active,selectedTerminalRooms:selected,candidateTerminalRooms:selected-incomplete.length,incompleteTerminalSpaceIds:incomplete,unselectedSpaceIds:[...unselectedSpaceIds],selectedWithoutTerminalSpaceIds:[...otherSelectedSpaceIds],coverageRows,allSelectedTerminalDutiesCandidate:selected>0&&incomplete.length===0,allActiveRoomsHaveCandidateTerminalDuty:active>0&&selected===active&&incomplete.length===0,wholeBuildingMEPVerified:false};
}

export async function buildRoomTerminalElectricalDuty(raw){
 checkJSON(raw);const x=structuredClone(raw);
 plain(x,['openingInput','radialInput','bindings','backgroundLoads','recomputeMappedNormalLoads'],'terminal electrical duty');
 if(Object.hasOwn(x,'recomputeMappedNormalLoads')&&typeof x.recomputeMappedNormalLoads!=='boolean')throw new TypeError('explicit boolean recomputeMappedNormalLoads required');
 const recompute=x.recomputeMappedNormalLoads===true;
 const opening=await buildRoomOpeningDelivery(x.openingInput),p=normalizeBuildingProject(x.radialInput.routeInput.project);
 if(await hashJSON(p)!==opening.association.projectSHA256||x.radialInput.routeInput.expectedProjectSHA256!==opening.association.projectSHA256)throw new RangeError('mixed project versions');
 const selected=opening.rooms.filter(r=>r.thermalTerminal),rm=new Map(selected.map(r=>[r.spaceId,r]));
 const nodes=new Map(rows(x.radialInput.routeInput.nodes,'route nodes',101).map(n=>[n.nodeId,n]));
 const loads=new Map(rows(x.radialInput.normalInput.nodes,'normal loads',100).map(n=>[n.id,n]));
 if(nodes.size!==x.radialInput.routeInput.nodes.length||loads.size!==x.radialInput.normalInput.nodes.length)throw new RangeError('duplicate electrical nodes');
 const map=new Map(),used=new Set(),background=new Map();
 for(const b of rows(x.bindings,'terminal electrical bindings',100)){
  plain(b,['spaceId','objectId','roomDependencySHA256','nodeId','electricalObjectId','confirmed','connectionSource','electricalConnectionSHA256','powerSource','realPowerW','reactivePowerVar','pointPQBasis','pointPQSource','operatingEnvelope'],'terminal electrical binding');
  const r=rm.get(id(b.spaceId)),n=nodes.get(id(b.nodeId)),e=p.bim.elements.find(v=>v.id===b.electricalObjectId);
  if(!r||map.has(b.spaceId)||used.has(b.nodeId)||!loads.has(b.nodeId)||!n||n.objectId!==id(b.electricalObjectId)||!e||e.levelId!==r.levelId||e.category!=='equipment')throw new RangeError('invalid or duplicate room-to-electrical-node mapping');
  id(b.objectId);map.set(b.spaceId,b);used.add(b.nodeId);
 }
 for(const b of rows(x.backgroundLoads,'background electrical loads',100)){
  plain(b,['nodeId','realPowerW','reactivePowerVar','source','excludesTerminal'],'background load');
  if(!loads.has(id(b.nodeId))||background.has(b.nodeId))throw new RangeError('unknown or duplicate background load');
  text(b.source,'background load source');background.set(b.nodeId,{source:b.source,excludesTerminal:b.excludesTerminal===true,realPowerW:b.realPowerW===null?null:finite(b.realPowerW,'background W',0,1e9),reactivePowerVar:b.reactivePowerVar===null?null:finite(b.reactivePowerVar,'background var',0,1e9)});
 }
 const out=await Promise.all(selected.map(async r=>{
  const t=r.thermalTerminal,b=map.get(r.spaceId),base={spaceId:r.spaceId,levelId:r.levelId,objectId:t.placement?.objectId??null,electricalObjectId:b?.electricalObjectId??null,nodeId:b?.nodeId??null,thermalStatus:t.status,sensibleDemandW:t.sensibleDemandW,realPowerW:null,reactivePowerVar:null,connectionSource:null,powerSource:null,status:'blocked',issue:null};
  try{
   if(!b||b.confirmed!==true||!t.placement||!t.source||b.objectId!==t.placement.objectId||b.roomDependencySHA256!==r.dependencySHA256)throw new RangeError('missing or stale terminal power evidence');
   if(t.sensibleDemandW==null||(t.kind==='vrf-cooling'&&t.moistureDemandKgS==null))throw new RangeError('unknown room thermal demand');
   text(b.connectionSource,'connection source');text(b.powerSource,'electrical operating duty source');
   if(b.electricalConnectionSHA256!==await terminalElectricalConnectionSHA256(p,x.radialInput.routeInput,b.nodeId))throw new RangeError('stale electrical connection context');
   const pointReconciliation=reconcileRoomPointPQ(t.electricalPoint,b);
   return {...base,realPowerW:finite(b.realPowerW,'terminal real power W',0,1e9),reactivePowerVar:finite(b.reactivePowerVar,'terminal reactive power var',0,1e9),connectionSource:b.connectionSource,powerSource:b.powerSource,status:'candidate-declared-duty',...(pointReconciliation?{pointReconciliation}:{})};
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;return {...base,issue:e.message};}
 }));
 const mapped=new Map(out.filter(r=>r.nodeId).map(r=>[r.nodeId,r]));
 const ledger=[...loads].map(([nodeId,n])=>{
  const b=background.get(nodeId),r=mapped.get(nodeId),known=b&&b.excludesTerminal&&b.realPowerW!==null&&b.reactivePowerVar!==null&&(!r||r.status==='candidate-declared-duty');
  const P=known?b.realPowerW+(r?.realPowerW??0):null,Q=known?b.reactivePowerVar+(r?.reactivePowerVar??0):null;
  return {nodeId,realPowerW:P,reactivePowerVar:Q,backgroundSource:b?.source??null,status:!known?'blocked':close(P,n.realPowerW)&&close(Q,n.reactivePowerVar)?'matched':'load-mismatch'};
 });
 // Opt in only to replacement of duplicate normal loads at explicitly mapped, current terminal nodes.
 // Never replace background-only mismatches, missing declarations or unsupported original load values.
 const validLoad=v=>typeof v==='number'&&Number.isFinite(v)&&(v===0||v>=1e-9)&&v<=1e9;
 const candidates=recompute?ledger.filter(l=>l.status==='load-mismatch'&&mapped.has(l.nodeId)&&[l.realPowerW,l.reactivePowerVar,loads.get(l.nodeId).realPowerW,loads.get(l.nodeId).reactivePowerVar].every(validLoad)):[];
 const requestedIds=new Set(candidates.map(l=>l.nodeId));
 const complete=selected.length>0&&out.every(r=>r.status==='candidate-declared-duty')&&ledger.every(r=>r.status==='matched'||requestedIds.has(r.nodeId))&&opening.association.conditionId!==null;
 const radialInput=complete&&recompute?structuredClone(x.radialInput):x.radialInput;
 const changes=[];
 if(complete&&recompute)for(const l of candidates){
  const n=radialInput.normalInput.nodes.find(v=>v.id===l.nodeId),r=mapped.get(l.nodeId);
  changes.push({nodeId:l.nodeId,previousRealPowerW:n.realPowerW,previousReactivePowerVar:n.reactivePowerVar,previousSource:n.source,realPowerW:l.realPowerW,reactivePowerVar:l.reactivePowerVar,backgroundSource:l.backgroundSource,terminalPowerSource:r.powerSource});
  // Preserve and validate the original source rather than silently repairing an invalid declaration.
  if(typeof n.source!=='string'||!n.source.trim()||n.source.length>2000||/[\x00-\x1f]/.test(n.source))throw new RangeError('invalid original normal load source');
  Object.assign(n,{realPowerW:l.realPowerW,reactivePowerVar:l.reactivePowerVar,source:'Recomputed from confirmed terminal and background load ledger'});l.status='recomputed';
 }
 const radial=complete?await buildRadialLoadRouteDelivery(radialInput):null;
 const normalLoadReplay=recompute?{status:radial?'replayed':'blocked',declaredInputSHA256:await hashJSON(x.radialInput),resolvedInputSHA256:radial?await hashJSON(radialInput):null,recomputedNodeIds:changes.map(c=>c.nodeId),changes}:null;
 if(normalLoadReplay&&radial&&normalLoadReplay.resolvedInputSHA256!==radial.results.association.inputSHA256)throw new RangeError('resolved radial load input mismatch');
 const solvedNodes=new Map((radial?.results.loadRows??[]).map(v=>[v.nodeId,v]));
 for(const row of out){
  const terminal=rm.get(row.spaceId)?.thermalTerminal,point=terminal?.electricalPoint,b=map.get(row.spaceId);
  const context={projectId:p.id,spaceId:row.spaceId,objectId:terminal?.placement?.objectId,systemId:terminal?.placement?.systemId,equipmentSource:terminal?.source,...(terminal?.capacitySelection?{candidateId:terminal.capacitySelection.selectedId}:{})};
  if(point!==undefined||Object.hasOwn(b??{},'operatingEnvelope'))row.operatingEnvelopeCheck=assessRoomPointOperatingEnvelope(row.pointReconciliation?point:null,b?.operatingEnvelope,solvedNodes.get(row.nodeId)?.lineVoltageV,context);
 }
 const envelopeRows=out.filter(r=>r.operatingEnvelopeCheck),envelopeSummary=envelopeRows.length?{scope:'selected-room-operating-points-only',required:envelopeRows.length,passed:envelopeRows.filter(r=>r.operatingEnvelopeCheck.status==='pass').length,blockedSpaceIds:envelopeRows.filter(r=>r.operatingEnvelopeCheck.status!=='pass').map(r=>r.spaceId),allPassed:envelopeRows.every(r=>r.operatingEnvelopeCheck.status==='pass')}:null;
 const roomServiceCoverage=summarizeTerminalServiceCoverage(out,opening.coverage.unselectedSpaceIds,opening.rooms.filter(r=>!rm.has(r.spaceId)).map(r=>r.spaceId),opening.coverage.activeRooms);
 const association={...opening.association,electricalInputSHA256:await hashJSON(x)};
 const report={schema:'tensorarchitect.room-terminal-electrical-duty/1',association,coverage:{selectedRooms:selected.length,boundRooms:map.size,calculatedRooms:out.filter(r=>r.realPowerW!==null).length,unselectedSpaceIds:opening.coverage.unselectedSpaceIds,otherSelectedSpaceIds:opening.rooms.filter(r=>!rm.has(r.spaceId)).map(r=>r.spaceId)},roomServiceCoverage,rows:out,ledger,radial,...(normalLoadReplay?{normalLoadReplay}:{}),...(envelopeSummary?{operatingEnvelope:envelopeSummary}:{}),engineeringApproved:false,readyForConstruction:false,limitations:['Explicit coincident balanced three-phase constant-P/Q duties only. Electrical connection objects are declared associations, not installed port verification. No inferred COP, actual consumption, single-phase, starting, harmonics or whole-building acceptance. An incomplete or mismatched demand ledger withholds the network.']};
 const cols=['spaceId','levelId','objectId','electricalObjectId','nodeId','thermalStatus','sensibleDemandW','realPowerW','reactivePowerVar','connectionSource','powerSource','status','issue'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const pointCols=['basis','source','pointSource','apparentVA','activeW','declaredReactiveVar'],hasPoint=selected.some(r=>Object.hasOwn(r.thermalTerminal,'electricalPoint'));
 const envelopeCols=['status','issue','source','equipmentContext','minimumLineVoltageV','maximumLineVoltageV','maximumContinuousOperatingCurrentA','referenceVoltageV','referenceCurrentA','nodeVoltageV','terminalOperatingCurrentA'];
 return {...report,terminalCSV:csv([['projectSHA256','electricalInputSHA256',...cols,...(hasPoint?pointCols.map(k=>'pointPQ_'+k):[]),...(envelopeSummary?envelopeCols.map(k=>'operatingEnvelope_'+k):[])],...out.map(r=>[association.projectSHA256,association.electricalInputSHA256,...cols.map(k=>safe(r[k])),...(hasPoint?pointCols.map(k=>safe(r.pointReconciliation?.[k])):[]),...(envelopeSummary?envelopeCols.map(k=>safe(k==='equipmentContext'&&r.operatingEnvelopeCheck?.[k]?JSON.stringify(r.operatingEnvelopeCheck[k]):r.operatingEnvelopeCheck?.[k])):[])])]),calculationJSON:JSON.stringify(report,null,2)+'\n'};
}
export async function verifyRoomTerminalElectricalDuty(raw,receipt){checkJSON(receipt);const current=await buildRoomTerminalElectricalDuty(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered electrical duty');return current;}

// Portable specialist archive for the integration owner's existing roomCoordination.
// A solved load-flow is not evidence of a passing fault/thermal screen.
import {json,sha256,utf8,validateFileNames} from '../production-data.js';
import {createProductionSheets,exportProductionSheetDXF} from '../production-drawings.js';
const electricalArchivePrefix='room-coordination/terminal-electrical/';
export async function buildRoomTerminalElectricalDelivery(raw){
 checkJSON(raw);const input=structuredClone(raw),r=await buildRoomTerminalElectricalDuty(input),radial=r.radial,rr=radial?.results??null;
 const files=[],tables=[];
 const add=(name,content,mime='application/json')=>files.push({name:electricalArchivePrefix+name,content,mime});
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const table=(name,columns,records)=>add(name,csv([columns,...records.map(row=>columns.map(k=>safe(row[k])))]),'text/csv');
 add('input.json',json(input));add('electrical-duty.json',r.calculationJSON);add('terminal.csv',r.terminalCSV,'text/csv');
 table('room-service-coverage.csv',['projectSHA256','electricalInputSHA256','spaceId','scopeStatus','thermalStatus','electricalStatus','operatingEnvelopeStatus'],r.roomServiceCoverage.coverageRows.map(row=>({...row,projectSHA256:r.association.projectSHA256,electricalInputSHA256:r.association.electricalInputSHA256})));
 table('load-ledger.csv',['nodeId','realPowerW','reactivePowerVar','backgroundSource','status'],r.ledger);
 if(radial){
  if(rr.association.projectSHA256!==r.association.projectSHA256||rr.association.inputSHA256!==(r.normalLoadReplay?.resolvedInputSHA256??await hashJSON(input.radialInput)))throw new RangeError('mixed electrical delivery dependency');
  for(const t of radial.tables){const name='tables/'+t.id+'.csv';table(name,t.columns.map(c=>c.key),t.rows);tables.push({file:electricalArchivePrefix+name,id:t.id,title:t.title,columns:t.columns});}
  const sheets=createProductionSheets(radial,{projectName:input.openingInput.project.name,discipline:'electrical',taskId:'room-terminal-electrical',revision:1,inputSHA256:rr.association.inputSHA256});
  for(const [i,s] of sheets.entries())if(s.sourceReferences.some(v=>v.diagramId?.startsWith('radial-route-')))add('route-'+(i+1)+'.dxf',exportProductionSheetDXF(s),'application/dxf');
 }
 add('tables-index.json',json(tables));
 const allChecks=rr?rr.allDeclaredChecksPassed&&r.roomServiceCoverage.allSelectedTerminalDutiesCandidate&&(r.operatingEnvelope?.allPassed??true):null;
 const manifest={schema:'tensorarchitect.room-terminal-electrical-delivery/1',association:r.association,coverage:r.coverage,roomServiceCoverage:r.roomServiceCoverage,status:!rr?'blocked-network':allChecks?'replayed-checks-passed-not-approved':'replayed-checks-not-demonstrated',blockedSpaceIds:r.rows.filter(v=>v.status==='blocked').map(v=>v.spaceId),unmatchedNodeIds:r.ledger.filter(v=>!['matched','recomputed'].includes(v.status)).map(v=>v.nodeId),...(r.normalLoadReplay?{normalLoadReplay:r.normalLoadReplay}:{}),normalStatus:rr?.normal.status??null,backupDutyStatus:rr?.duty.status??null,allDeclaredChecksPassed:allChecks,...(r.operatingEnvelope?{operatingEnvelope:r.operatingEnvelope}:{}),files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false,readyForConstruction:false,limitations:['Replayed candidate results, not approved equipment or construction drawings. No network tables or route sheets when the load ledger is blocked; unknown is not zero. Normal load, fault/backup and thermal duty statuses remain distinct. DXF is a carrier reference view, not installed cable geometry. No single-phase, startup, harmonics or whole-building acceptance.']};
 add('index.json',json(manifest));validateFileNames(files);return {manifest,files};
}
export async function verifyRoomTerminalElectricalDelivery(raw,receipt){
 checkJSON(receipt);const current=await buildRoomTerminalElectricalDelivery(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered electrical delivery');return current;
}
