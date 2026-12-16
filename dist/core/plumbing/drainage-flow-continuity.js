/** WP-013: explicit directed drainage design-demand ledger, not hydraulic network solution. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,hashJSON,csv} from '../production-data.js';
import {inspectDrainageSegment} from '../project-tasks/gravity-drainage-production.js';
import {assessDrainageBatch} from './drainage-batch-schedule.js';
const sourceOK=v=>typeof v==='string'&&v.trim().length>0&&v.length<=1000&&!/[\x00-\x1f\x7f]/.test(v);
const list=(v,label)=>{if(!Array.isArray(v)||v.length>1800)throw new RangeError(label);return v;};
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export function assessDrainageContinuity(project,topology,conditions){
 plain(topology,['source','nodes','pipes','endpointToleranceM'],'topology');
 const tol=topology.endpointToleranceM;
 if(!sourceOK(topology.source)||!Number.isFinite(tol)||tol<0||tol>0.01)throw new RangeError('explicit topology source and tolerance required');
 const nodes=new Map(),edges=new Map(),out=new Map(),incoming=new Map(),objects=new Map(project.bim.elements.map(e=>[e.id,e]));
 for(const n of list(topology.nodes,'nodes')){
  plain(n,['nodeId','buildingId','positionM','kind','source'],'node');id(n.nodeId);id(n.buildingId);
  if(nodes.has(n.nodeId)||!Array.isArray(n.positionM)||n.positionM.length!==3||!n.positionM.every(Number.isFinite)||!sourceOK(n.source)||!['junction','outlet'].includes(n.kind)||!project.buildings.some(b=>b.id===n.buildingId))throw new RangeError('invalid node '+n.nodeId);
  nodes.set(n.nodeId,n);incoming.set(n.nodeId,[]);
 }
 if(!nodes.size)throw new RangeError('empty topology');
 const services=[];
 for(const e of list(topology.pipes,'pipes')){
  plain(e,['objectId','from','to','direction','geometrySource','serviceSource'],'pipe');id(e.objectId);id(e.from);id(e.to);
  const a=nodes.get(e.from),b=nodes.get(e.to),obj=objects.get(e.objectId);
  if(!a||!b||a===b||a.kind==='outlet'||out.has(e.from)||edges.has(e.objectId)||!obj||obj.category!=='pipe'||obj.phase==='demolished'||project.bim.systems.find(s=>s.id===obj.systemId)?.discipline!=='plumbing'||!['start-to-end','end-to-start'].includes(e.direction)||!sourceOK(e.geometrySource)||!sourceOK(e.serviceSource))throw new RangeError('invalid/duplicate/split edge '+e.objectId);
  let geometryIssue=null;
  try{
   const g=inspectDrainageSegment(project,obj),forward=e.direction==='start-to-end',u=forward?g.start:g.end,d=forward?g.end:g.start;
   if(a.buildingId!==g.building.id||b.buildingId!==g.building.id)geometryIssue='building-mismatch';
   else if(Math.hypot(...u.map((x,i)=>x-a.positionM[i]))>tol||Math.hypot(...d.map((x,i)=>x-b.positionM[i]))>tol)geometryIssue='endpoint-mismatch';
   else if(!(u[2]>d[2]))geometryIssue='not-downhill';
  }catch(err){if(!(err instanceof TypeError||err instanceof RangeError))throw err;geometryIssue='unsupported-geometry';}
  const edge={...e,geometryIssue};edges.set(e.objectId,edge);out.set(e.from,edge);incoming.get(e.to).push(edge);
  services.push({objectId:e.objectId,kind:'gravity',source:e.serviceSource});
 }
 for(const n of nodes.values())if(n.kind==='junction'&&!out.has(n.nodeId)||n.kind==='outlet'&&!incoming.get(n.nodeId).length)throw new RangeError('unconnected node '+n.nodeId);
 const degree=new Map([...incoming].map(([k,v])=>[k,v.length])),queue=[...nodes.keys()].filter(k=>degree.get(k)===0),order=[];
 for(let i=0;i<queue.length;i++){const k=queue[i];order.push(k);const e=out.get(k);if(e){const d=degree.get(e.to)-1;degree.set(e.to,d);if(!d)queue.push(e.to);}}
 if(order.length!==nodes.size)throw new RangeError('cyclic topology');
 if(!Array.isArray(conditions)||!conditions.length||conditions.length>12)throw new RangeError('explicit conditions required');
 const ledgers=[],batchConditions=[],seen=new Set();
 for(const c of conditions){
  plain(c,['conditionId','conditionSource','inflows','hydraulics'],'condition');id(c.conditionId);
  if(seen.has(c.conditionId)||!sourceOK(c.conditionSource))throw new RangeError('invalid condition');seen.add(c.conditionId);
  const local=new Map(),hyd=new Map();
  for(const v of list(c.inflows,'inflows')){
   plain(v,['nodeId','flowM3s','source'],'inflow');if(!nodes.has(v.nodeId)||local.has(v.nodeId))throw new RangeError('unknown or duplicate inflow');local.set(v.nodeId,v);
  }
  for(const v of list(c.hydraulics,'hydraulics')){
   plain(v,['objectId','manningN','roughnessSource','maxFillRatio','fillLimitSource'],'hydraulic');if(!edges.has(v.objectId)||hyd.has(v.objectId))throw new RangeError('unknown or duplicate hydraulic input');hyd.set(v.objectId,v);
  }
  const totals=new Map(),nodeRows=[],pipeRows=[],records=[];
  for(const k of order){
   const v=local.get(k),n=nodes.get(k),ins=incoming.get(k);
   const known=!!v&&Number.isFinite(v.flowM3s)&&v.flowM3s>=0&&v.flowM3s<=1e6&&sourceOK(v.source);
   const blocked=ins.filter(e=>e.geometryIssue||totals.get(e.from)===null).map(e=>e.objectId);
   const upstream=blocked.length?null:ins.reduce((sum,e)=>sum+totals.get(e.from),0);
   const total=known&&upstream!==null&&Number.isFinite(upstream+v.flowM3s)&&upstream+v.flowM3s<=1e6?upstream+v.flowM3s:null;
   totals.set(k,total);
   nodeRows.push({nodeId:k,buildingId:n.buildingId,positionM:n.positionM,kind:n.kind,localM3s:known?v.flowM3s:null,localSource:known?v.source:null,upstreamM3s:upstream,designThroughM3s:total,blockedUpstream:blocked,issues:[...(!known?['missing-or-invalid-local-inflow']:[]),...(total===null&&known&&!blocked.length?['unsupported-total']:[])],demandBalanceResidualM3s:total===null?null:total-(upstream+v.flowM3s)});
   const e=out.get(k);
   if(e){
    const demand=e.geometryIssue?null:total,h=hyd.get(e.objectId);
    pipeRows.push({objectId:e.objectId,from:e.from,to:e.to,geometryIssue:e.geometryIssue,designDemandM3s:demand});
    records.push({objectId:e.objectId,direction:e.direction,geometrySource:e.geometrySource,demandM3s:demand,demandSource:'Declared topology '+c.conditionId+' node '+k+'; see node ledger',manningN:h?.manningN??null,roughnessSource:h?.roughnessSource??null,maxFillRatio:h?.maxFillRatio??null,fillLimitSource:h?.fillLimitSource??null});
   }
  }
  const outlets=nodeRows.filter(n=>n.kind==='outlet'),allKnown=nodeRows.every(n=>n.localM3s!==null&&n.designThroughM3s!==null)&&pipeRows.every(p=>p.geometryIssue===null);
  const totalLocalM3s=allKnown?nodeRows.reduce((s,n)=>s+n.localM3s,0):null,totalOutletM3s=allKnown?outlets.reduce((s,n)=>s+n.designThroughM3s,0):null;
  ledgers.push({conditionId:c.conditionId,conditionSource:c.conditionSource,nodes:nodeRows,pipes:pipeRows,outlets:outlets.map(n=>({nodeId:n.nodeId,designDischargeM3s:n.designThroughM3s})),totalLocalM3s,totalOutletM3s,globalDemandResidualM3s:allKnown?totalLocalM3s-totalOutletM3s:null});
  batchConditions.push({conditionId:c.conditionId,conditionSource:c.conditionSource,records});
 }
 const batch=assessDrainageBatch(project,services,batchConditions);
 return {topologySource:topology.source,endpointToleranceM:tol,ledgers,batch,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit acyclic single-outgoing topology only; design demand, not actual discharge. Node residual is bookkeeping, not a solved hydraulic junction equation. No vertical stack hydraulics, junction losses, surcharge/backwater, vent, outlet capacity or statutory checks. Unmapped plumbing pipes remain visible in batch coverage.']};
}
export async function buildDrainageContinuity(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','topology','conditions'],'continuity input');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project');
 return {schema:'tensorarchitect.drainage-continuity/1',association:{projectSHA256,inputSHA256:await hashJSON(raw)},...assessDrainageContinuity(project,raw.topology,raw.conditions)};
}
export function drainageContinuityCSV(receipt){
 const keys=['nodeId','buildingId','kind','positionM','localM3s','localSource','upstreamM3s','designThroughM3s','blockedUpstream','issues','demandBalanceResidualM3s'];
 return csv([['projectSHA256','inputSHA256','conditionId',...keys],...receipt.ledgers.flatMap(c=>c.nodes.map(n=>[receipt.association.projectSHA256,receipt.association.inputSHA256,c.conditionId,...keys.map(k=>Array.isArray(n[k])?n[k].join(';'):n[k])].map(safe)))]);
}
export async function buildDrainageContinuitySchedule(raw,receipt){
 checkJSON(receipt);const current=await buildDrainageContinuity(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered continuity receipt');
 return {association:current.association,nodeCSV:drainageContinuityCSV(current),engineeringApproved:false,readyForConstruction:false};
}
