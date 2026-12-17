/** WP-012: same-revision room demand to existing BIM fan network. No inferred inputs. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,clone,plain,id,rows,hashJSON} from '../production-data.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {buildRoomFanServiceDelivery} from './room-fan-service-delivery.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');};
/** The fan input is an explicitly sourced, complete single-system model for each condition.
 * Missing room data blocks that condition, not an independent condition. */
export async function buildRoomConditionFanHandoff(raw){
 checkJSON(raw);
 // Capture every branch before the first await; callers may reuse/mutate their request.
 const input=clone(raw);
 exact(input,['batchInput','batchReceipt','fanConditions'],'room fan handoff');
 const batch=await verifyRoomConditionBatch(input.batchInput,input.batchReceipt),byId=new Map();
 for(const f of rows(input.fanConditions,'fan conditions',50)){
  exact(f,['conditionId','fanInput'],'fan condition');const k=id(f.conditionId);
  if(byId.has(k)||!batch.conditions.some(c=>c.conditionId===k))throw new RangeError('duplicate or unknown fan condition');byId.set(k,f.fanInput);
 }
 const association={...batch.association,handoffInputSHA256:await hashJSON(input)};
 const conditions=[];
 for(const c of batch.conditions){
  const base={conditionId:c.conditionId,coverage:c.coverage,roomRows:c.roomRows,serviceInputSHA256:null,delivery:null};
  if(!c.completeRoomServiceFields){conditions.push({...base,status:'blocked-room-coverage',reason:'Incomplete room demand or terminal mapping; network not executed'});continue;}
  if(!byId.has(c.conditionId)||byId.get(c.conditionId)===null){conditions.push({...base,status:'blocked-fan-input',reason:'Explicit fan network input missing'});continue;}
  const fanInput=byId.get(c.conditionId);
  try{
   if(fanInput.expectedProjectSHA256!==association.projectSHA256||await hashJSON(normalizeBuildingProject(fanInput.project))!==association.projectSHA256)throw new RangeError('fan project differs from current room model');
   const serviceInput={fanInput,...c.completeRoomServiceFields};
   const serviceInputSHA256=await hashJSON(serviceInput),delivery=await buildRoomFanServiceDelivery(serviceInput);
   if(delivery.results.association.projectSHA256!==association.projectSHA256||delivery.results.association.inputSHA256!==serviceInputSHA256||!delivery.results.allProjectRoomObjectsMapped)throw new RangeError('network result lacks full current-room binding');
   const candidates=new Map(c.roomRows.map(r=>[r.spaceId,r.requiredFlowM3S]));
   if(delivery.results.roomRows.length!==candidates.size||delivery.results.roomRows.some(r=>!candidates.has(r.spaceId)||Math.abs(r.requiredFlowM3S-candidates.get(r.spaceId))>1e-10*Math.max(1,r.requiredFlowM3S)))throw new RangeError('room and network airflow calculation disagree');
   conditions.push({...base,status:delivery.status,reason:null,serviceInputSHA256,delivery});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;conditions.push({...base,status:'blocked-network-input',reason:e.message});}
 }
 return {schema:'tensorarchitect.room-condition-fan-handoff/1',association,conditions,engineeringApproved:false,readyForConstruction:false,limitations:['One declared complete single-fan supply system per condition, all current active rooms mapped; no inferred equipment, supply data or resistance review. Existing service, port and duct evidence gates apply.','Tables and diagrams are supplied by existing network adapter, reference only. No return, water, electrical, thermal equilibrium, installation, regulatory or engineering acceptance.']};
}
export async function verifyRoomConditionFanHandoff(raw,receipt){
 checkJSON(receipt);const current=await buildRoomConditionFanHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room fan handoff');return current;
}
