/** WP-013: explicit directed drainage design-demand ledger, not hydraulic network solution. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,hashJSON,csv,sha256,validateFileNames} from '../production-data.js';
import {inspectDrainageSegment} from '../project-tasks/gravity-drainage-production.js';
import {assessDrainageBatch} from './drainage-batch-schedule.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
const sourceOK=v=>typeof v==='string'&&v.trim().length>0&&v.length<=1000&&!/[\x00-\x1f\x7f]/.test(v);
const list=(v,label)=>{if(!Array.isArray(v)||v.length>1800)throw new RangeError(label);return v;};
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export function assessDrainageContinuity(project,topology,conditions){
 plain(topology,['source','nodes','pipes','endpointToleranceM','otherServices'],'topology');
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
 // Explicit non-gravity declarations are independent of the drainage topology.
 // Never classify an absent declaration, or silently override a gravity edge.
 if(topology.otherServices!==undefined){
  const seenOther=new Set();
  for(const d of list(topology.otherServices,'other services')){
   plain(d,['objectId','source'],'other service');id(d.objectId);
   if(edges.has(d.objectId)||seenOther.has(d.objectId)||!sourceOK(d.source))throw new RangeError('conflicting, duplicate or unsourced other service '+d.objectId);
   seenOther.add(d.objectId);
   services.push({objectId:d.objectId,kind:'other',source:d.source});
  }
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
 return {topologySource:topology.source,endpointToleranceM:tol,ledgers,batch,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit acyclic single-outgoing topology only; design demand, not actual discharge. Node residual is bookkeeping, not a solved hydraulic junction equation. No vertical stack hydraulics, junction losses, surcharge/backwater, vent, outlet capacity or statutory checks. Unmapped plumbing pipes remain visible in batch coverage; only explicitly sourced non-gravity declarations are excluded.']};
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

/** Per-outlet centreline profiles, horizontal distance upstream from outlet.
 * This is not an invert, hydraulic-grade-line, or installation-clearance drawing.
 * Use the async replay entry for version-bound delivery. */
export function drainageContinuityReviewFiles(receipt){
 const {association,ledgers,batch}=receipt;
 if(!association||!Array.isArray(ledgers)||!Array.isArray(batch?.conditions))throw new RangeError('invalid continuity receipt');
 const files=[],index=[],register=[];
 const cols=['conditionId','outletId','objectId','levelId','from','to','profileStatus','geometryIssue','calculationStatus','issues','upstreamStationM','downstreamStationM','upstreamCenterM','downstreamCenterM','innerDiameterM','slope','demandM3s','capacityM3s'];
 const finiteOrNull=v=>Number.isFinite(v)?v:null;
 const fmt=v=>Number.isFinite(v)?Number(v.toFixed(6)).toString():'UNKNOWN';
 for(const [ci,c] of ledgers.entries()){
  const bc=batch.conditions.find(x=>x.conditionId===c.conditionId);
  if(!bc)throw new RangeError('missing condition batch');
  const rows=new Map(bc.rows.map(r=>[r.objectId,r])),nodes=new Map(c.nodes.map(n=>[n.nodeId,n])),out=new Map(c.pipes.map(p=>[p.from,p])),route=new Map();
  // Ledger is in topological order; traverse downstream to upstream.
  for(const n of [...c.nodes].reverse()){
   if(n.kind==='outlet'){route.set(n.nodeId,{outletId:n.nodeId,stationM:0});continue;}
   const p=out.get(n.nodeId),d=p&&route.get(p.to),r=p&&rows.get(p.objectId);
   if(!d||!r)throw new RangeError('missing profile topology or batch row');
   const valid=!p.geometryIssue&&Number.isFinite(d.stationM)&&Number.isFinite(r.runM)&&r.runM>0&&r.upstreamCenterM?.every(Number.isFinite)&&r.downstreamCenterM?.every(Number.isFinite);
   route.set(n.nodeId,{outletId:d.outletId,stationM:valid?d.stationM+r.runM:null});
  }
  const local=[];
  for(const p of c.pipes){
   const r=rows.get(p.objectId),u=route.get(p.from),d=route.get(p.to);
   if(!u||!d||!r||u.outletId!==d.outletId)throw new RangeError('invalid profile route');
   local.push({conditionId:c.conditionId,outletId:u.outletId,objectId:p.objectId,levelId:r.levelId,from:p.from,to:p.to,profileStatus:u.stationM===null?'blocked-route':'plotted',geometryIssue:p.geometryIssue,calculationStatus:r.status,issues:r.issues,upstreamStationM:u.stationM,downstreamStationM:d.stationM,upstreamCenterM:r.upstreamCenterM,downstreamCenterM:r.downstreamCenterM,innerDiameterM:finiteOrNull(r.innerDiameterM),slope:finiteOrNull(r.slope),demandM3s:finiteOrNull(p.designDemandM3s),capacityM3s:finiteOrNull(r.capacityM3s)});
  }
  const mapped=new Set(c.pipes.map(p=>p.objectId));
  for(const r of bc.rows)if(!mapped.has(r.objectId))local.push({conditionId:c.conditionId,outletId:null,objectId:r.objectId,levelId:r.levelId,from:null,to:null,profileStatus:'topology-unmapped',geometryIssue:null,calculationStatus:r.status,issues:r.issues,upstreamStationM:null,downstreamStationM:null,upstreamCenterM:null,downstreamCenterM:null,innerDiameterM:null,slope:null,demandM3s:null,capacityM3s:null});
  register.push(...local);
  for(const [oi,o] of c.outlets.entries()){
   if(files.length>=500)throw new RangeError('profile drawing limit exceeded; partition explicit networks');
   const name='condition-'+(ci+1)+'-outlet-'+(oi+1)+'.dxf',scope=local.filter(r=>r.outletId===o.nodeId),primitives=[];
   const label=(value,at,layer='TEXT')=>primitives.push({type:'text',value,at,size:100,layer});
   const node=nodes.get(o.nodeId);if(!node)throw new RangeError('missing outlet node');
   const origin=[0,node.positionM[2]*1000];
   primitives.push({type:'circle',center:origin,radius:50,layer:'GEOMETRY'});
   label('OUTLET '+o.nodeId+' CL Z='+fmt(node.positionM[2])+'m',origin);
   for(const r of scope.filter(r=>r.profileStatus==='plotted')){
    const a=[r.upstreamStationM*1000,r.upstreamCenterM[2]*1000],b=[r.downstreamStationM*1000,r.downstreamCenterM[2]*1000];
    const layer=['solved','dry'].includes(r.calculationStatus)?'SYSTEM':'NOTE';
    primitives.push({type:'line',a,b,layer});
    label(r.objectId+' '+r.from+' -> '+r.to+' ID='+fmt(r.innerDiameterM)+'m Q='+fmt(r.demandM3s)+'m3/s '+r.calculationStatus,a,layer);
   }
   const plotted=scope.filter(r=>r.profileStatus==='plotted');
   const base=Math.min(origin[1],...plotted.flatMap(r=>[r.upstreamCenterM[2]*1000,r.downstreamCenterM[2]*1000]))-400;
   label('1:1 mm centreline; X=horizontal distance upstream from outlet, flow toward X=0',[0,base]);
   label('Condition '+c.conditionId+'; unplotted '+(scope.length-plotted.length)+'; see pipe CSV; review only',[0,base-150],'NOTE');
   label('Project '+association.projectSHA256,[0,base-300],'NOTE');
   label('Input '+association.inputSHA256,[0,base-450],'NOTE');
   files.push({name,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
   index.push({name,conditionId:c.conditionId,outletId:o.nodeId,objectIds:scope.map(r=>r.objectId),plottedObjectIds:plotted.map(r=>r.objectId),unplottedObjectIds:scope.filter(r=>r.profileStatus!=='plotted').map(r=>r.objectId)});
  }
 }
 const value=v=>safe(Array.isArray(v)?v.join(';'):v);
 files.push({name:'pipe-profile-register.csv',mime:'text/csv',content:csv([['projectSHA256','inputSHA256',...cols],...register.map(r=>[association.projectSHA256,association.inputSHA256,...cols.map(k=>value(r[k]))])])});
 return {association,files,index,register,engineeringApproved:false,readyForConstruction:false,limitations:['Branch profiles share distance-to-outlet axis; overlapping branches are possible, not a physical section cut. No invert, hydraulic grade line, actual outlet boundary, fittings, vent or installation approval. Geometry-invalid routes are not plotted; missing demand may retain geometrically valid centreline with UNKNOWN label.']};
}
export async function buildDrainageContinuityReviewFiles(raw,receipt){
 checkJSON(receipt);const current=await buildDrainageContinuity(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered continuity receipt');
 return drainageContinuityReviewFiles(current);
}

/** Explicit BIM-system partitions of the existing continuity workflow. Local node
 * IDs and condition IDs are only meaningful inside their declared system. */
export async function buildScopedDrainageContinuity(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','scopes'],'scoped drainage input');raw=structuredClone(raw);
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project');
 if(!Array.isArray(raw.scopes)||!raw.scopes.length||raw.scopes.length>20)throw new RangeError('one to twenty explicit drainage scopes required');
 const systems=new Map(project.bim.systems.map(s=>[s.id,s])),active=project.bim.elements.filter(e=>e.category==='pipe'&&e.phase!=='demolished'&&(!systems.has(e.systemId)||systems.get(e.systemId).discipline==='plumbing'));
 const seen=new Set(),scopes=[],localNames=new Map(),coverage=[];
 for(const scope of raw.scopes){
  plain(scope,['systemId','topology','conditions'],'drainage scope');const systemId=id(scope.systemId,'systemId');
  if(seen.has(systemId)||systems.get(systemId)?.discipline!=='plumbing')throw new RangeError('duplicate or invalid drainage scope');seen.add(systemId);
  const members=active.filter(e=>e.systemId===systemId),ids=new Set(members.map(e=>e.id));
  if(!ids.size)throw new RangeError('empty BIM pipe scope');
  plain(scope.topology,['source','nodes','pipes','endpointToleranceM','otherServices'],'topology');
  const pipes=list(scope.topology.pipes,'pipes'),others=scope.topology.otherServices===undefined?[]:list(scope.topology.otherServices,'other services');
  for(const p of [...pipes,...others])if(!ids.has(p?.objectId))throw new RangeError('foreign pipe in drainage scope '+systemId);
  // Restrict only the internal computational view. The output binds the original
  // full model, not a synthetic project digest for the restricted view.
  const view={...project,bim:{...project.bim,elements:members}};
  const result=assessDrainageContinuity(view,scope.topology,scope.conditions);
  const mapped=new Set(pipes.map(p=>p.objectId)),excluded=new Set(others.map(p=>p.objectId));
  const unmappedPipeIds=members.filter(e=>!mapped.has(e.id)&&!excluded.has(e.id)).map(e=>e.id);
  for(const e of members)coverage.push({systemId,objectId:e.id,levelId:e.levelId,status:mapped.has(e.id)?'declared-gravity':excluded.has(e.id)?'declared-other':'unmapped-service'});
  for(const node of scope.topology.nodes){if(!localNames.has(node.nodeId))localNames.set(node.nodeId,[]);localNames.get(node.nodeId).push({systemId,nodeId:node.nodeId});}
  scopes.push({systemId,unmappedPipeIds,declaredTopologyOnly:true,...result});
 }
 const unassignedPipeIds=[],unsubmittedPipeIds=[];
 for(const e of active.filter(e=>!seen.has(e.systemId))){
  const assigned=systems.has(e.systemId);(assigned?unsubmittedPipeIds:unassignedPipeIds).push(e.id);
  coverage.push({systemId:e.systemId??null,objectId:e.id,levelId:e.levelId,status:assigned?'unsubmitted-system':'unassigned-system'});
 }
 return {schema:'tensorarchitect.scoped-drainage-continuity/1',association:{projectSHA256,inputSHA256:await hashJSON(raw)},scopes,coverage,expectedPipeCount:active.length,scopedPipeCount:active.length-unassignedPipeIds.length-unsubmittedPipeIds.length,unassignedPipeIds,unsubmittedPipeIds,unsubmittedSystemIds:[...systems.values()].filter(s=>s.discipline==='plumbing'&&!seen.has(s.id)).map(s=>s.id),localNodeIdCollisions:[...localNames].filter(([,bindings])=>bindings.length>1).map(([nodeId,bindings])=>({nodeId,bindings})),engineeringApproved:false,readyForConstruction:false,limitations:['Each declared system is independent; repeated local IDs do not connect systems. Ledger totals cover declared topology only, not unmapped pipes or whole-building discharge. No cross-system hydraulic junction, vertical stack, vent, backwater, outlet capacity, actual installation or code verification.']};
}
/** Recompute against current input before exporting existing native profile files.
 * The prefixed paths keep identical local condition/outlet names independent. */
export async function buildScopedDrainageReviewFiles(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildScopedDrainageContinuity(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered scoped drainage receipt');
 const files=[],scopeIndex=[];
 for(const [i,scope] of current.scopes.entries()){
  const prefix='scope-'+(i+1)+'/',review=drainageContinuityReviewFiles({...scope,association:current.association});
  files.push(...review.files.map(f=>({...f,name:prefix+f.name})));
  if(files.length>500)throw new RangeError('scoped review file limit exceeded');
  scopeIndex.push({systemId:scope.systemId,prefix,profiles:review.index.map(p=>({...p,name:prefix+p.name})),registerFile:prefix+'pipe-profile-register.csv'});
 }
 const {projectSHA256,inputSHA256}=current.association,cols=['systemId','objectId','levelId','status'];
 files.push({name:'scope-coverage.csv',mime:'text/csv',content:csv([['projectSHA256','inputSHA256',...cols],...current.coverage.map(r=>[projectSHA256,inputSHA256,...cols.map(k=>safe(r[k]))])])});
 validateFileNames(files);
 return {schema:'tensorarchitect.scoped-drainage-review/1',association:current.association,scopeIndex,files,fileIndex:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sha256:await sha256(f.content)}))),engineeringApproved:false,readyForConstruction:false,limitations:current.limitations};
}
