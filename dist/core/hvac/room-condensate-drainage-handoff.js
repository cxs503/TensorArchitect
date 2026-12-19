/** WP-012: same-model hourly condensate to explicit gravity drainage demands. */
import {buildDynamicRoomMoistureService} from './room-dynamic-moisture-service.js';
import {normalizeBuildingProject} from '../building-project.js';
import {assessDrainageContinuity,drainageContinuityCSV} from '../plumbing/drainage-flow-continuity.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv} from '../production-data.js';
const exact=(v,k,l)=>{plain(v,k,l);if(k.some(s=>!Object.hasOwn(v,s)))throw new TypeError(l+' missing fields');};
const basis='hour-mean-condensate-direct-gravity-demand-no-storage';
export async function buildRoomCondensateDrainageHandoff(raw){
 checkJSON(raw);const x=structuredClone(raw);exact(x,['moistureInput','basis','densityKgM3','densitySource','topology','bindings','conditions'],'condensate drainage input');
 if(x.basis!==basis)throw new RangeError('explicit hourly mean direct gravity boundary required');
 const density=finite(x.densityKgM3,'condensate water density',900,1100);text(x.densitySource,'density source');
 const m=await buildDynamicRoomMoistureService(x.moistureInput),project=normalizeBuildingProject(x.moistureInput.jointInput.dynamicInput.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==m.association.projectSHA256)throw new RangeError('stale moisture project');
 const rooms=new Map(x.moistureInput.rooms.map(r=>[r.objectId,r])),nodes=new Map(x.topology.nodes.map(n=>[n.nodeId,n])),levels=new Map(project.levels.map(l=>[l.id,l])),objects=new Map(project.bim.elements.map(e=>[e.id,e])),mapped=new Map();
 for(const b of rows(x.bindings,'condensate bindings',32)){
  exact(b,['objectId','nodeId','source'],'condensate binding');const e=id(b.objectId),n=id(b.nodeId),node=nodes.get(n),obj=objects.get(e),level=levels.get(obj?.levelId);
  if(!rooms.has(e)||mapped.has(e)||!node||node.kind!=='junction'||!level||node.buildingId!==level.buildingId||node.positionM?.[2]<level.elevation||node.positionM?.[2]>level.elevation+level.height)throw new RangeError('unique same-level condensate junction required');
  text(b.source,'declared connection source',1000);mapped.set(e,b);
 }
 if(mapped.size!==rooms.size)throw new RangeError('every moisture device needs an explicit drain binding');
 const known=new Map(m.hourly.map(h=>[h.hourUTC+'|'+h.objectId,h])),hours=new Set(x.moistureInput.weather.map(w=>w.hourUTC)),selected=new Set(),conditions=[],sources=[];
 for(const c of rows(x.conditions,'selected drain hours',12)){
  exact(c,['conditionId','hourUTC','conditionSource','backgroundInflows','hydraulics'],'condensate condition');id(c.conditionId);text(c.conditionSource,'condition source',1000);
  if(!hours.has(c.hourUTC)||selected.has(c.hourUTC))throw new RangeError('unique source hour required');selected.add(c.hourUTC);
  const local=new Map();for(const v of rows(c.backgroundInflows,'background inflows',1800)){
   exact(v,['nodeId','flowM3s','source'],'background inflow');const n=id(v.nodeId);if(!nodes.has(n)||local.has(n))throw new RangeError('unknown or duplicate background node');text(v.source,'background source',1000);if(v.flowM3s!==null)finite(v.flowM3s,'background flow',0,1e6);local.set(n,v.flowM3s);
  }
  for(const [e,b] of mapped){const h=known.get(c.hourUTC+'|'+e),kg=h?.condensateKg??null,q=kg===null?null:kg/density/3600,prev=local.get(b.nodeId);local.set(b.nodeId,prev==null||q===null?null:prev+q);sources.push({conditionId:c.conditionId,hourUTC:c.hourUTC,spaceId:rooms.get(e).spaceId,objectId:e,nodeId:b.nodeId,condensateKg:kg,meanFlowM3s:q});}
  conditions.push({conditionId:c.conditionId,conditionSource:c.conditionSource,inflows:[...local].map(([nodeId,flowM3s])=>({nodeId,flowM3s,source:'Explicit background plus source-hour condensate; see bound input and source ledger'})),hydraulics:c.hydraulics});
 }
 const drainage=assessDrainageContinuity(project,x.topology,conditions),valid=sources.filter(s=>s.condensateKg!==null),complete=valid.length===sources.length;
 return {schema:'tensorarchitect.room-condensate-drainage/1',association:{projectSHA256,inputSHA256:await hashJSON(x),moistureSHA256:await hashJSON(m)},coverage:{sourceHours:hours.size,selectedHours:selected.size,boundDevices:mapped.size,knownDeviceHours:valid.length,unknownDeviceHours:sources.length-valid.length},sources,summary:{knownCondensateKg:valid.length?valid.reduce((s,v)=>s+v.condensateKg,0):null,completeSelectedCondensateKg:complete?valid.reduce((s,v)=>s+v.condensateKg,0):null},drainage,engineeringApproved:false,readyForConstruction:false,limitations:['Selected coincident hourly mean demands only; not peak sizing, connection geometry approval, storage, traps, vertical stacks, backwater, pumping or code compliance.','Declared background inflows must include explicit zero where applicable; unknown flow propagates through dependent routes. Actual device latent boundary is isolated, not an integrated cooling coil.']};
}
export async function buildRoomCondensateDrainageSchedule(raw,receipt){
 checkJSON(receipt);const saved=structuredClone(receipt),r=await buildRoomCondensateDrainageHandoff(raw);if(await hashJSON(saved)!==await hashJSON(r))throw new RangeError('stale or altered condensate drainage receipt');
 const fields=['conditionId','hourUTC','spaceId','objectId','nodeId','condensateKg','meanFlowM3s'];
 return {association:r.association,coverage:r.coverage,summary:r.summary,sourceCSV:csv([['projectSHA256','inputSHA256','moistureSHA256',...fields],...r.sources.map(s=>[r.association.projectSHA256,r.association.inputSHA256,r.association.moistureSHA256,...fields.map(k=>s[k])])]),nodeCSV:drainageContinuityCSV({association:r.association,...r.drainage}),engineeringApproved:false,readyForConstruction:false};
}
