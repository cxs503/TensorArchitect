/** WP-012: explicit reserved-space and inter-route pipe clearance handoff. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,rows,text,unique,hashJSON,csv} from '../production-data.js';
import {buildRoomTerminalPipeRoute} from './room-terminal-pipe-route.js';
import {checkPipeClearances} from '../mep-layout/pipe-clearance.js';
const key=(spaceId,role)=>JSON.stringify([spaceId,role]);
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function terminalClearanceHostSHA256(project,kind,hostId){
 const p=normalizeBuildingProject(project),h=(kind==='maintenance'?p.bim.elements:kind==='headroom'?p.spaces:[]).find(v=>v.id===id(hostId)),l=p.levels.find(v=>v.id===h?.levelId),b=p.buildings.find(v=>v.id===l?.buildingId),a=p.bim.assignments.find(v=>v.objectId===h?.id)??null;
 if(!h||!l||!b||(a?.phase??h.phase)==='demolished'||(kind==='maintenance'&&h.category!=='equipment'))throw new RangeError('missing live clearance host');
 return hashJSON({host:h,level:l,building:b,assignment:a});
}
export async function buildRoomTerminalClearance(raw){
 checkJSON(raw);plain(raw,['routeInput','checks'],'terminal clearance input');
 const x=structuredClone(raw),p=normalizeBuildingProject(x.routeInput.openingInput.project),route=await buildRoomTerminalPipeRoute(x.routeInput),projectSHA256=await hashJSON(p),checks=rows(x.checks,'explicit clearance checks',300),known=new Map(),current=new Map();
 for(const r of x.routeInput.routes)for(const s of r.segments)known.set(s.objectId,key(r.spaceId,r.role));
 for(const r of route.rows)for(const s of r.segments)if(r.status==='candidate-centerline-port-fit')current.set(s.objectId,{s,r,digest:await hashJSON(r)});
 unique(checks.map(c=>id(c.checkId)),'clearance check IDs');
 const identities=new Set(),out=[],pipeWitness=new Map(),zoneWitness=new Map(),conflictPipes=new Set(),conflictZones=new Set();
 // A physical pipe or reserved zone must have one basis within a delivery.
 for(const c of checks){
  for(const v of rows(c.pipes,'pipe basis',2)){const k=id(v.objectId),digest=await hashJSON(v);if(pipeWitness.has(k)&&pipeWitness.get(k)!==digest)conflictPipes.add(k);pipeWitness.set(k,digest);}
  if(c.zone){const k=id(c.zone.id),digest=await hashJSON(c.zone);if(zoneWitness.has(k)&&zoneWitness.get(k)!==digest)conflictZones.add(k);zoneWitness.set(k,digest);}
 }
 for(const c of checks){
  plain(c,['checkId','kind','confirmed','source','pipes','zone','requiredClearanceM'],'clearance check');
  const basis=rows(c.pipes,'pipe basis',2),ids=basis.map(v=>id(v.objectId));
  if(!['pipe-zone','pipe-pipe'].includes(c.kind)||ids.length!==(c.kind==='pipe-zone'?1:2)||new Set(ids).size!==ids.length||ids.some(v=>!known.has(v)))throw new RangeError('invalid clearance check pipe membership');
  if(c.kind==='pipe-zone'&&(!c.zone||Object.hasOwn(c,'requiredClearanceM'))||c.kind==='pipe-pipe'&&Object.hasOwn(c,'zone'))throw new RangeError('invalid clearance check type fields');
  const identity=JSON.stringify([c.kind,...ids.slice().sort(),c.kind==='pipe-zone'?id(c.zone.id):null]);if(identities.has(identity))throw new RangeError('duplicate clearance check');identities.add(identity);
  const base={checkId:c.checkId,kind:c.kind,pipeIds:ids,routeKeys:ids.map(v=>known.get(v)),zoneId:c.zone?.id??null,status:'blocked',issue:null,calculation:null};
  try{
   if(ids.some(v=>conflictPipes.has(v)))throw new RangeError('inconsistent-shared-pipe-basis');
   if(c.zone&&conflictZones.has(c.zone.id))throw new RangeError('inconsistent-shared-zone-basis');
   if(c.confirmed!==true)throw new RangeError('unconfirmed-clearance-basis');text(c.source,'check source');
   const pipes=[];
   for(const v of basis){
    plain(v,['objectId','routeRowSHA256','contextSHA256','geometrySource','insulationM','insulationSource'],'pipe clearance basis');
    const cur=current.get(v.objectId);if(!cur)throw new RangeError('pipe-route-not-current-candidate');
    if(v.routeRowSHA256!==cur.digest||v.contextSHA256!==cur.s.contextSHA256)throw new RangeError('stale-pipe-clearance-basis');
    const {routeRowSHA256,contextSHA256,...spec}=v;pipes.push(spec);
   }
   let zones=[],pipePairs=[];
   if(c.kind==='pipe-zone'){
    plain(c.zone,['id','kind','hostId','levelId','minLocalM','maxLocalM','requiredClearanceM','source','hostContextSHA256'],'reserved zone');
    const {hostContextSHA256,...zone}=c.zone;
    if(hostContextSHA256!==await terminalClearanceHostSHA256(p,zone.kind,zone.hostId))throw new RangeError('stale-clearance-host');
    zones=[zone];
   }else pipePairs=[{aId:ids[0],bId:ids[1],requiredClearanceM:c.requiredClearanceM,source:c.source}];
   const result=await checkPipeClearances({project:p,expectedProjectSHA256:projectSHA256,pipes,zones,pipePairs});
   const calc=result.checks[0];out.push({...base,status:calc.status,calculation:calc});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;out.push({...base,issue:e.message});}
 }
 const routeRows=route.rows.map(r=>{const k=key(r.spaceId,r.role),related=out.filter(c=>c.routeKeys.includes(k));return {spaceId:r.spaceId,role:r.role,routeStatus:r.status,declaredChecks:related.length,expectedSegments:r.status==='candidate-centerline-port-fit'?r.segments.length:null,segmentsWithoutDeclaredChecks:r.status==='candidate-centerline-port-fit'?r.segments.filter(s=>!related.some(c=>c.pipeIds.includes(s.objectId))).map(s=>s.objectId):null,calculatedChecks:related.filter(c=>c.calculation!==null).length,status:r.status!=='candidate-centerline-port-fit'?'route-blocked':!related.length?'no-declared-check':related.some(c=>c.status==='blocked')?'incomplete':related.every(c=>c.status==='clear-for-declared-envelope')?'declared-checks-clear':'requires-correction'};});
 const association={...route.association,clearanceInputSHA256:await hashJSON(x)};
 const report={schema:'tensorarchitect.room-terminal-clearance/1',association,coverage:{expectedRoutes:routeRows.length,declaredChecks:out.length,calculatedChecks:out.filter(c=>c.calculation!==null).length,clearChecks:out.filter(c=>c.status==='clear-for-declared-envelope').length,routesWithoutDeclaredChecks:routeRows.filter(r=>r.declaredChecks===0).length},rows:out,routeRows,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit selected circular pipe capsule envelopes and declared reserved boxes/pairs only. No discovery, complete clash/clear-height or equipment installation approval. Headroom host is the existing base space contract; unsupported authored-only spaces remain blocked.']};
 const columns=['checkId','kind','pipeIds','zoneId','status','distanceM','envelopeGapM','requiredClearanceM','marginM','issue'];
 const table=out.map(r=>[projectSHA256,association.clearanceInputSHA256,...columns.map(k=>safe(k==='pipeIds'?r.pipeIds.join(';'):r[k]??r.calculation?.[k]??null))]);
 return {...report,calculationJSON:JSON.stringify(report,null,2)+'\n',clearanceCSV:csv([['projectSHA256','clearanceInputSHA256',...columns],...table])};
}
export async function verifyRoomTerminalClearance(raw,receipt){const current=await buildRoomTerminalClearance(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered clearance receipt');return current;}
