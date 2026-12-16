/** WP-013: join current drainage continuity with explicit cross-service envelope gaps. */
import {buildDrainageContinuity} from './drainage-flow-continuity.js';
import {buildCrossServiceCoordination} from '../hvac/cross-service-envelope.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
export function assessDrainageCoordination(drain,space,requirements){
 const da=drain?.association,sa=space?.association;
 if(!da?.projectSHA256||da.projectSHA256!==sa?.projectSHA256||!da.inputSHA256||!sa.inputSHA256)throw new RangeError('incompatible project associations');
 if(!Array.isArray(drain.ledgers)||!Array.isArray(drain.batch?.conditions)||!Array.isArray(space.objects)||!Array.isArray(space.pairs)||!Array.isArray(requirements)||requirements.length>20000)throw new RangeError('invalid coordination inputs');
 const byId=new Map(space.objects.map(o=>[o.objectId,o]));
 if(byId.size!==space.objects.length)throw new RangeError('duplicate space object');
 const pairKey=(p,o)=>JSON.stringify([p,o]);
 const pairs=new Map(),byPipe=new Map();
 for(const p of space.pairs){
  const a=byId.get(p.aId),b=byId.get(p.bId);
  if(!a||!b||a===b||a.category===b.category||a.buildingId!==b.buildingId)throw new RangeError('invalid space pair');
  const pipe=a.category==='pipe'?a:b.category==='pipe'?b:null;
  if(!pipe)continue;
  const other=pipe===a?b:a,k=pairKey(pipe.objectId,other.objectId);
  if(pairs.has(k))throw new RangeError('duplicate pipe coordination pair');
  const v={pipe,other,p};pairs.set(k,v);
  if(!byPipe.has(pipe.objectId))byPipe.set(pipe.objectId,[]);
  byPipe.get(pipe.objectId).push(v);
 }
 const gravity=new Set(drain.batch.conditions.flatMap(c=>c.rows.filter(r=>r.service==='gravity').map(r=>r.objectId)));
 const given=new Map();
 for(const v of requirements){
  if(!v||Object.keys(v).sort().join(',')!=='minimumGapM,otherId,pipeId,source')throw new RangeError('invalid clearance requirement fields');
  const k=pairKey(v.pipeId,v.otherId);
  if(!gravity.has(v.pipeId)||!pairs.has(k)||given.has(k)||!Number.isFinite(v.minimumGapM)||v.minimumGapM<0||typeof v.source!=='string'||!v.source.trim()||v.source.length>1400||/[\x00-\x1f\x7f]/.test(v.source))throw new RangeError('invalid or duplicate clearance requirement');
  given.set(k,v);
 }
 const validBox=o=>[o.minM,o.maxM].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))&&o.minM.every((x,i)=>x<=o.maxM[i]);
 const geom=(pipe,other,p,req)=>{
  const a=validBox(pipe),b=validBox(other),complete=pipe.boundKind==='outer-conservative'&&other.boundKind==='outer-conservative'&&p.allowancesConfirmed===true;
  const gap=a&&b?Math.hypot(...pipe.minM.map((v,i)=>Math.max(0,v-other.maxM[i],other.minM[i]-pipe.maxM[i]))):null;
  let status='blocked-geometry';
  if(gap!==null){
   if(gap<=1e-9)status=complete?'potential-contact-or-overlap':'potential-bare-contact-or-overlap';
   else if(!complete)status='blocked-allowance';
   else if(!req)status='blocked-clearance-requirement';
   else status=gap+1e-9>=req.minimumGapM?'separated-by-declared-bound-gap':'potential-insufficient-gap';
  }
  return {status,conservativeGapM:gap,minimumGapM:req?.minimumGapM??null,clearanceSource:req?.source??null};
 };
 const results=[],rows=[],conditionIds=new Set();
 for(const c of drain.ledgers){
  const bc=drain.batch.conditions.find(x=>x.conditionId===c.conditionId);
  if(!bc||conditionIds.has(c.conditionId))throw new RangeError('invalid drainage condition coverage');
  conditionIds.add(c.conditionId);
  const topo=new Map(c.pipes.map(p=>[p.objectId,p]));
  const seen=new Set(),local=[];
  for(const row of bc.rows){
   if(seen.has(row.objectId))throw new RangeError('duplicate drainage row');seen.add(row.objectId);
   const object=byId.get(row.objectId),pipe=topo.get(row.objectId);
   const common={conditionId:c.conditionId,pipeId:row.objectId,levelId:row.levelId,service:row.service,hydraulicStatus:row.status,topologyStatus:!pipe?'unmapped':pipe.geometryIssue?'blocked-topology':'mapped',demandM3s:row.demandM3s??null,capacityM3s:row.capacityM3s??null,hydraulicIssues:row.issues??[]};
   const candidates=byPipe.get(row.objectId)??[];
   const output=(otherId,g)=>local.push({...common,otherId,...g});
   if(row.service!=='gravity'||!pipe||pipe.geometryIssue||!object||object.category!=='pipe'||!candidates.length){
    const status=row.service==='other'?'excluded-other':row.service!=='gravity'?'blocked-service':!pipe||pipe.geometryIssue?'blocked-topology':!object||object.category!=='pipe'?'blocked-space-object':'unpaired';
    output(null,{status,conservativeGapM:null,minimumGapM:null,clearanceSource:null});
    continue;
   }
   for(const {pipe:sp,other,p} of candidates)output(other.objectId,geom(sp,other,p,given.get(pairKey(sp.objectId,other.objectId))));
  }
  if(local.length+rows.length>240000)throw new RangeError('coordination ledger limit exceeded');
  rows.push(...local);
  results.push({conditionId:c.conditionId,expectedDrainageRows:bc.rows.length,representedPipeCount:new Set(local.map(r=>r.pipeId)).size,comparedPairs:local.filter(r=>r.conservativeGapM!==null).length,declaredGapSatisfiedPairs:local.filter(r=>r.status==='separated-by-declared-bound-gap').length,potentialPairs:local.filter(r=>r.status.startsWith('potential')).length,unresolvedRows:local.filter(r=>r.status.startsWith('blocked')||r.status==='unpaired').length,hydraulicCapacityExceededPipeIds:bc.rows.filter(r=>r.status==='capacity-exceeded').map(r=>r.objectId)});
 }
 if(conditionIds.size!==drain.batch.conditions.length)throw new RangeError('unrepresented batch condition');
 return {association:{projectSHA256:da.projectSHA256,drainageInputSHA256:da.inputSHA256,spaceInputSHA256:sa.inputSHA256},rows,conditions:results,engineeringApproved:false,readyForConstruction:false,limitations:['Only explicitly mapped gravity pipes and existing same-building unlike-category straight-segment conservative envelopes. Same-category pipes, structures, fittings, support, access and code requirements are outside scope. AABB distance is a lower bound on actual separation when both outer bounds are confirmed. Potential insufficient gap or overlap is a review candidate, not proof of clash. A satisfied declared gap does not establish installation or hydraulic approval.']};
}
export async function buildDrainageCoordinationHandoff(raw){
 checkJSON(raw);plain(raw,['drainageInput','spaceInput','clearanceRequirements'],'drainage coordination input');
 const drain=await buildDrainageContinuity(raw.drainageInput),space=await buildCrossServiceCoordination(raw.spaceInput);
 const result=assessDrainageCoordination(drain,space,raw.clearanceRequirements);
 return {schema:'tensorarchitect.drainage-coordination-handoff/1',...result,association:{...result.association,inputSHA256:await hashJSON(raw)}};
}
export function drainageCoordinationCSV(receipt){
 const cols=['conditionId','pipeId','levelId','service','hydraulicStatus','topologyStatus','demandM3s','capacityM3s','hydraulicIssues','otherId','status','conservativeGapM','minimumGapM','clearanceSource'];
 const assoc=['projectSHA256','drainageInputSHA256','spaceInputSHA256','inputSHA256'];
 const safe=v=>typeof v==='string'&&/^[\\s]*[=+@-]|^[\\t\\r\\n]/.test(v)?"'"+v:v;
 return csv([[...assoc,...cols],...receipt.rows.map(r=>[...assoc.map(k=>receipt.association[k]??null),...cols.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k]))])]);
}
export async function buildDrainageCoordinationSchedule(raw,receipt){
 checkJSON(receipt);const current=await buildDrainageCoordinationHandoff(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered drainage coordination receipt');
 return {association:current.association,CSV:drainageCoordinationCSV(current),engineeringApproved:false,readyForConstruction:false};
}
