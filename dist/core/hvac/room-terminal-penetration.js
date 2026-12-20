/** WP-012: source-bound candidate slab coordination for current terminal routes. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,rows,text,hashJSON,csv} from '../production-data.js';
import {buildRoomTerminalPipeRoute} from './room-terminal-pipe-route.js';
import {checkSlabPenetrations} from '../mep-layout/slab-penetration.js';
const key=(spaceId,role)=>JSON.stringify([spaceId,role]);
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function slabContextSHA256(project,slabId){
 const p=normalizeBuildingProject(project),e=p.bim.elements.find(v=>v.id===id(slabId)),l=p.levels.find(v=>v.id===e?.levelId),b=p.buildings.find(v=>v.id===l?.buildingId),a=p.bim.assignments.find(v=>v.objectId===e?.id)??null;
 if(!e||e.category!=='slab'||e.geometry.kind!=='extrusion'||!l||!b||(a?.phase??e.phase)==='demolished')throw new RangeError('missing live explicit slab');
 return hashJSON({object:e,level:l,building:b,assignment:a});
}
export async function buildRoomTerminalPenetration(raw){
 checkJSON(raw);plain(raw,['routeInput','inventories'],'terminal penetration input');
 const input=structuredClone(raw),p=normalizeBuildingProject(input.routeInput.openingInput.project),route=await buildRoomTerminalPipeRoute(input.routeInput),projectSHA256=await hashJSON(p),given=new Map();
 for(const v of rows(input.inventories,'crossing inventories',600)){
  plain(v,['spaceId','role','routeRowSHA256','confirmed','source','crossings'],'crossing inventory');
  const k=key(id(v.spaceId),text(v.role,'role'));
  if(given.has(k)||!route.rows.some(r=>key(r.spaceId,r.role)===k))throw new RangeError('unknown or duplicate route inventory');given.set(k,v);
 }
 const result=[];
 for(const r of route.rows){
  const v=given.get(key(r.spaceId,r.role)),base={spaceId:r.spaceId,role:r.role,routeRowSHA256:await hashJSON(r),status:'blocked',issues:[],crossings:[]};
  const fail=issue=>result.push({...base,issues:[issue]});
  if(r.status!=='candidate-centerline-port-fit'){fail('route-not-current-candidate');continue;}
  if(!v||v.confirmed!==true){fail('missing-confirmed-crossing-inventory');continue;}
  if(v.routeRowSHA256!==base.routeRowSHA256){fail('stale-route-inventory');continue;}
  let source;try{source=text(v.source,'inventory source');}catch{fail('missing-inventory-source');continue;}
  const seen=new Set(),checks=[];
  for(const c of rows(v.crossings,'declared crossings',200)){
   plain(c,['pipeId','slabId','slabContextSHA256','geometrySource','insulationM','insulationSource','radialAllowanceM','allowanceSource'],'crossing');
   const pipeId=id(c.pipeId),slabId=id(c.slabId),pair=key(pipeId,slabId);
   if(seen.has(pair))throw new RangeError('duplicate declared crossing');seen.add(pair);
   const blocked=issue=>({pipeId,slabId,status:'blocked',issue});
   if(!r.segments.some(s=>s.objectId===pipeId)){checks.push(blocked('pipe-not-in-current-route'));continue;}
   try{
    if(c.slabContextSHA256!==await slabContextSHA256(p,slabId)){checks.push(blocked('stale-slab-context'));continue;}
    const {slabContextSHA256:context,...spec}=c;
    const checked=await checkSlabPenetrations({project:p,expectedProjectSHA256:projectSHA256,crossings:[spec]});
    checks.push({...checked.checks[0],slabContextSHA256:context});
   }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;checks.push(blocked(e.message));}
  }
  const status=!checks.length?'no-declared-crossing':checks.some(c=>c.status==='blocked')?'incomplete':checks.every(c=>c.status==='clear-for-declared-crossing')?'declared-crossings-clear':'requires-correction';
  result.push({...base,source,status,crossings:checks});
 }
 const association={...route.association,penetrationInputSHA256:await hashJSON(input)};
 const coverage={expectedRoutes:result.length,declaredClearRoutes:result.filter(r=>r.status==='declared-crossings-clear').length,noDeclaredCrossingRoutes:result.filter(r=>r.status==='no-declared-crossing').length,declaredCrossings:result.reduce((s,r)=>s+r.crossings.length,0),calculatedCrossings:result.reduce((s,r)=>s+r.crossings.filter(c=>c.status!=='blocked').length,0)};
 const report={schema:'tensorarchitect.room-terminal-penetration/1',association,coverage,rows:result,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit reviewed inventory only; no discovery or proof of absence, no derived slab geometry, no opening creation, reinforcement, firestop or structural approval.']};
 const header=['projectSHA256','penetrationInputSHA256','spaceId','role','routeStatus','pipeId','slabId','crossingStatus','widthM','depthM','marginM','issue'];
 const table=result.flatMap(r=>(r.crossings.length?r.crossings:[null]).map(c=>[projectSHA256,association.penetrationInputSHA256,r.spaceId,r.role,r.status,c?.pipeId,c?.slabId,c?.status,c?.candidateOpening?.widthM,c?.candidateOpening?.depthM,c?.bestInstallationMarginM,c?.issue??r.issues.join(';')].map(safe)));
 return {...report,calculationJSON:JSON.stringify(report,null,2)+'\n',penetrationCSV:csv([header,...table])};
}
export async function verifyRoomTerminalPenetration(raw,receipt){const current=await buildRoomTerminalPenetration(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered penetration receipt');return current;}
