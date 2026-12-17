/** WP-012: same-revision room demand to existing BIM fan network. No inferred inputs. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,clone,plain,id,rows,hashJSON} from '../production-data.js';
import {verifyRoomConditionBatch} from './room-condition-batch.js';
import {buildRoomFanServiceDelivery} from './room-fan-service-delivery.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');};
/** Derive one explicitly declared fixed-speed curve from the supplied same-fan baseline.
 * Fan affinity laws: Q scales with N, total pressure with N²; efficiency ordinate is retained.
 * This is not a controller or a substitute for a manufacturer's speed-specific test curve. */
function prepareConditionFan(record){
 const fanInput=clone(record.fanInput);
 if(record.fanSpeedRatio===null&&record.fanSpeedSource===null)return {fanInput,fanSpeed:{mode:'provided-curve',speedRatio:null,source:null,basis:null}};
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
 checkJSON(receipt);const current=await buildRoomConditionFanHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room fan handoff');return current;
}
