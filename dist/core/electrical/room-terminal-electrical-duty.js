/** WP-014: bind sourced equipment electrical duty to the current room and radial system.
 * Electrical connection objects are distinct from mechanical equipment; the mapping
 * is a declared engineering witness, not proof of an installed connection. */
import {buildRoomOpeningDelivery} from '../hvac/room-opening-delivery.js';
import {buildRadialLoadRouteDelivery} from './radial-load-route-delivery.js';
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export async function terminalElectricalConnectionSHA256(project,routeInput,nodeId){
 const p=normalizeBuildingProject(project),node=routeInput.nodes.find(v=>v.nodeId===nodeId),e=p.bim.elements.find(v=>v.id===node?.objectId),level=p.levels.find(v=>v.id===e?.levelId),building=p.buildings.find(v=>v.id===level?.buildingId);
 if(!node||!e||!level||!building)throw new RangeError('missing live electrical connection context');
 const incident=routeInput.protectionInput.network.branches.filter(b=>b.from===nodeId||b.to===nodeId).map(b=>b.id);
 const routes=routeInput.routes.filter(r=>incident.includes(r.branchId));
 const carriers=routes.flatMap(r=>r.segments.map(s=>{const o=p.bim.elements.find(e=>e.id===s.objectId),l=p.levels.find(v=>v.id===o?.levelId);if(!o||!l)throw new RangeError('missing live carrier context');return {object:o,level:l};}));
 return hashJSON({node,e,level,building,assignment:p.bim.assignments.find(v=>v.objectId===e.id)??null,routes,carriers});
}
export async function buildRoomTerminalElectricalDuty(raw){
 checkJSON(raw);const x=structuredClone(raw);
 plain(x,['openingInput','radialInput','bindings','backgroundLoads'],'terminal electrical duty');
 const opening=await buildRoomOpeningDelivery(x.openingInput),p=normalizeBuildingProject(x.radialInput.routeInput.project);
 if(await hashJSON(p)!==opening.association.projectSHA256||x.radialInput.routeInput.expectedProjectSHA256!==opening.association.projectSHA256)throw new RangeError('mixed project versions');
 const selected=opening.rooms.filter(r=>r.thermalTerminal),rm=new Map(selected.map(r=>[r.spaceId,r]));
 const nodes=new Map(rows(x.radialInput.routeInput.nodes,'route nodes',101).map(n=>[n.nodeId,n]));
 const loads=new Map(rows(x.radialInput.normalInput.nodes,'normal loads',100).map(n=>[n.id,n]));
 if(nodes.size!==x.radialInput.routeInput.nodes.length||loads.size!==x.radialInput.normalInput.nodes.length)throw new RangeError('duplicate electrical nodes');
 const map=new Map(),used=new Set(),background=new Map();
 for(const b of rows(x.bindings,'terminal electrical bindings',100)){
  plain(b,['spaceId','objectId','roomDependencySHA256','nodeId','electricalObjectId','confirmed','connectionSource','electricalConnectionSHA256','powerSource','realPowerW','reactivePowerVar'],'terminal electrical binding');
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
   text(b.connectionSource,'connection source');text(b.powerSource,'electrical operating duty source');
   if(b.electricalConnectionSHA256!==await terminalElectricalConnectionSHA256(p,x.radialInput.routeInput,b.nodeId))throw new RangeError('stale electrical connection context');
   return {...base,realPowerW:finite(b.realPowerW,'terminal real power W',0,1e9),reactivePowerVar:finite(b.reactivePowerVar,'terminal reactive power var',0,1e9),connectionSource:b.connectionSource,powerSource:b.powerSource,status:'candidate-declared-duty'};
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;return {...base,issue:e.message};}
 }));
 const mapped=new Map(out.filter(r=>r.nodeId).map(r=>[r.nodeId,r]));
 const ledger=[...loads].map(([nodeId,n])=>{
  const b=background.get(nodeId),r=mapped.get(nodeId),known=b&&b.excludesTerminal&&b.realPowerW!==null&&b.reactivePowerVar!==null&&(!r||r.status==='candidate-declared-duty');
  const P=known?b.realPowerW+(r?.realPowerW??0):null,Q=known?b.reactivePowerVar+(r?.reactivePowerVar??0):null;
  return {nodeId,realPowerW:P,reactivePowerVar:Q,backgroundSource:b?.source??null,status:!known?'blocked':close(P,n.realPowerW)&&close(Q,n.reactivePowerVar)?'matched':'load-mismatch'};
 });
 const complete=selected.length>0&&out.every(r=>r.status==='candidate-declared-duty')&&ledger.every(r=>r.status==='matched')&&opening.association.conditionId!==null;
 const radial=complete?await buildRadialLoadRouteDelivery(x.radialInput):null;
 const association={...opening.association,electricalInputSHA256:await hashJSON(x)};
 const report={schema:'tensorarchitect.room-terminal-electrical-duty/1',association,coverage:{selectedRooms:selected.length,boundRooms:map.size,calculatedRooms:out.filter(r=>r.realPowerW!==null).length,unselectedSpaceIds:opening.coverage.unselectedSpaceIds,otherSelectedSpaceIds:opening.rooms.filter(r=>!rm.has(r.spaceId)).map(r=>r.spaceId)},rows:out,ledger,radial,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit coincident balanced three-phase constant-P/Q duties only. Electrical connection objects are declared associations, not installed port verification. No inferred COP, actual consumption, single-phase, starting, harmonics or whole-building acceptance. An incomplete or mismatched demand ledger withholds the network.']};
 const cols=['spaceId','levelId','objectId','electricalObjectId','nodeId','thermalStatus','sensibleDemandW','realPowerW','reactivePowerVar','connectionSource','powerSource','status','issue'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return {...report,terminalCSV:csv([['projectSHA256','electricalInputSHA256',...cols],...out.map(r=>[association.projectSHA256,association.electricalInputSHA256,...cols.map(k=>safe(r[k]))])]),calculationJSON:JSON.stringify(report,null,2)+'\n'};
}
export async function verifyRoomTerminalElectricalDuty(raw,receipt){checkJSON(receipt);const current=await buildRoomTerminalElectricalDuty(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered electrical duty');return current;}
