/** WP-012: explicitly sourced steady cooling terminal condensate design demand. */
import {buildRoomOpeningDelivery} from './room-opening-delivery.js';
import {normalizeBuildingProject} from '../building-project.js';
import {assessDrainageContinuity,drainageContinuityCSV} from '../plumbing/drainage-flow-continuity.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
/** V2: scoped project identity and complete declared receiving path, not installation approval. */
export async function terminalCondensateConnectionSHA256(project,topology,nodeId){
 const p=normalizeBuildingProject(project),missing=()=>{throw new RangeError('missing live drain connection context');};
 const nodes=new Map(),out=new Map(),objects=new Set();
 for(const n of topology.nodes){if(nodes.has(n.nodeId))missing();nodes.set(n.nodeId,n);}
 for(const e of topology.pipes){if(out.has(e.from)||objects.has(e.objectId))missing();out.set(e.from,e);objects.add(e.objectId);}
 const start=nodes.get(nodeId);if(!start||start.kind!=='junction')missing();
 const path=[],seen=new Set();let n=start;
 while(n.kind==='junction'){
  if(seen.has(n.nodeId))missing();seen.add(n.nodeId);
  const edge=out.get(n.nodeId),next=nodes.get(edge?.to),pipe=p.bim.elements.find(v=>v.id===edge?.objectId),level=p.levels.find(v=>v.id===pipe?.levelId),building=p.buildings.find(v=>v.id===level?.buildingId),assignment=p.bim.assignments.find(v=>v.objectId===pipe?.id)??null,system=p.bim.systems.find(v=>v.id===pipe?.systemId);
  if(!edge||!next||!pipe||pipe.category!=='pipe'||!level||!building||!system||(assignment?.phase??pipe.phase)==='demolished')missing();
  path.push({node:n,edge,next,pipe,level,building,assignment,system});n=next;
 }
 if(n.kind!=='outlet'||out.has(n.nodeId)||!path.length)missing();
 return hashJSON({schema:'tensorarchitect.terminal-condensate-connection/2',projectId:p.id,endpointToleranceM:topology.endpointToleranceM,topologySource:topology.source,path});
}
export async function buildRoomTerminalCondensateDuty(raw){
 checkJSON(raw);const x=structuredClone(raw);
 plain(x,['openingInput','densityKgM3','densitySource','topology','bindings','backgroundInflows','hydraulics'],'terminal condensate duty');
 const p=normalizeBuildingProject(x.openingInput.project),opening=await buildRoomOpeningDelivery(x.openingInput);
 const density=finite(x.densityKgM3,'water density kg/m3',900,1100);text(x.densitySource,'density source');
 const selected=opening.rooms.filter(r=>r.thermalTerminal?.kind==='vrf-cooling'),roomMap=new Map(selected.map(r=>[r.spaceId,r]));
 const nodes=new Map(rows(x.topology.nodes,'nodes',1800).map(n=>[n.nodeId,n])),given=new Map(),used=new Set(),local=new Map();
 for(const b of rows(x.bindings,'drain bindings',300)){
  plain(b,['spaceId','objectId','roomDependencySHA256','nodeId','confirmed','connectionSource','connectionSHA256','designCondensateKgS','rateSource'],'drain binding');
  const room=roomMap.get(id(b.spaceId)),node=nodes.get(id(b.nodeId));
  const level=p.levels.find(l=>l.id===room?.levelId);
  if(!room||given.has(b.spaceId)||used.has(id(b.objectId))||!node||node.kind!=='junction'||!level||node.buildingId!==level.buildingId||node.positionM?.[2]<level.elevation||node.positionM?.[2]>level.elevation+level.height)throw new RangeError('invalid or duplicate same-level drain binding');
  given.set(b.spaceId,b);used.add(b.objectId);
 }
 for(const v of rows(x.backgroundInflows,'background inflows',1800)){
  plain(v,['nodeId','flowM3s','source'],'background inflow');if(!nodes.has(id(v.nodeId))||local.has(v.nodeId))throw new RangeError('unknown or duplicate background node');
  text(v.source,'background source');local.set(v.nodeId,v.flowM3s===null?null:finite(v.flowM3s,'background flow',0,1e6));
 }
 const out=[];
 for(const r of selected){
  const t=r.thermalTerminal,b=given.get(r.spaceId),required=t.moistureDemandKgS,base={spaceId:r.spaceId,levelId:r.levelId,objectId:t.placement?.objectId??null,nodeId:b?.nodeId??null,requiredRemovalKgS:required,designCondensateKgS:null,designFlowM3s:null,status:'blocked',issue:null};
  let result=base;
  try{
   if(!b||b.confirmed!==true||!t.placement||!t.source||b.objectId!==t.placement.objectId||b.roomDependencySHA256!==r.dependencySHA256)throw new RangeError('missing or stale terminal drain evidence');
   text(b.connectionSource,'connection source');text(b.rateSource,'design condensate source');
   if(b.connectionSHA256!==await terminalCondensateConnectionSHA256(p,x.topology,b.nodeId))throw new RangeError('stale drain connection context');
   const rate=finite(b.designCondensateKgS,'design condensate kg/s',0,100);
   if(required==null||required<0)throw new RangeError('unknown room removal duty');
   result={...base,designCondensateKgS:rate,designFlowM3s:rate/density,status:rate<required?'insufficient-design-rate':'candidate-design-demand',issue:rate<required?'design-rate-below-room-removal-demand':null};
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;result={...base,issue:e.message};}
  if(b){const prev=local.get(b.nodeId);local.set(b.nodeId,prev==null||result.status!=='candidate-design-demand'?null:prev+result.designFlowM3s);}
  out.push(result);
 }
 // With an unmapped selected device the receiving branch cannot be isolated.
 // Do not claim a complete demand ledger; retain sourced rows but withhold network.
 const completeMapping=selected.every(r=>given.has(r.spaceId));
 const association={...opening.association,condensateInputSHA256:await hashJSON(x)};
 const drainage=completeMapping&&selected.length&&opening.association.conditionId?assessDrainageContinuity(p,x.topology,[{conditionId:opening.association.conditionId,conditionSource:'Explicit background and terminal design condensate; bound input',inflows:[...local].map(([nodeId,flowM3s])=>({nodeId,flowM3s,source:'Explicit background plus bound terminal design demand'})),hydraulics:x.hydraulics}]):null;
 const coverage={selectedCoolingRooms:selected.length,boundRooms:given.size,calculatedRooms:out.filter(r=>r.designFlowM3s!==null).length,unselectedSpaceIds:opening.coverage.unselectedSpaceIds,otherSelectedSpaceIds:opening.rooms.filter(r=>!roomMap.has(r.spaceId)).map(r=>r.spaceId)};
 const report={schema:'tensorarchitect.room-terminal-condensate-duty/1',association,coverage,rows:out,drainage,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit steady design rate only, not actual coil condensate or installed port fit. No inferred peak, trap, pump, backwater, vent or whole-building acceptance. Unmapped cooling terminal withholds network; unknown or undersized mapped source blocks dependent demand.']};
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const cols=['spaceId','levelId','objectId','nodeId','requiredRemovalKgS','designCondensateKgS','designFlowM3s','status','issue'];
 return {...report,calculationJSON:JSON.stringify(report,null,2)+'\n',terminalCSV:csv([['projectSHA256','condensateInputSHA256',...cols],...out.map(r=>[association.projectSHA256,association.condensateInputSHA256,...cols.map(k=>safe(r[k]))])]),nodeCSV:drainage?drainageContinuityCSV({association:{projectSHA256:association.projectSHA256,inputSHA256:association.condensateInputSHA256},...drainage}):null};
}
export async function verifyRoomTerminalCondensateDuty(raw,receipt){checkJSON(receipt);const current=await buildRoomTerminalCondensateDuty(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered condensate duty');return current;}
