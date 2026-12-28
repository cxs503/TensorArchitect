/** WP-012: exact radial envelope of a mapped straight pipe against a declared
 * rectangular world-coordinate corridor. Not automatic clash detection. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,finite,rows,hashJSON,csv} from '../production-data.js';
import {verifyZonedSharedHydronics} from './zoned-shared-hydronics.js';
import {mappedHydronicContextSHA256} from './mapped-hydronic-penetration.js';

const EPS=1e-8,LIMIT=1e4;
const vec=(v,label)=>{if(!Array.isArray(v)||v.length!==3)throw new TypeError(label+' requires three coordinates');return v.map(x=>finite(x,label,-LIMIT,LIMIT));};
const safe=v=>typeof v==='string'&&(/^[\s]*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
/** Flat-ended finite cylinder coordinate extrema use r*sqrt(1-u_i^2).
 * Insulation and allowance enlarge the radius only; SI metres. */
export function evaluateMappedPipeCorridor(geometry,origin,box,insulationM,radialAllowanceM){
 checkJSON({geometry,origin,box,insulationM,radialAllowanceM});
 if(geometry?.kind!=='segment'||geometry.section!=='circle'||geometry.transverseBores?.length)throw new RangeError('unsupported straight pipe geometry');
 const o=vec(origin,'world origin'),a=vec(geometry.start,'pipe start').map((v,i)=>v+o[i]),b=vec(geometry.end,'pipe end').map((v,i)=>v+o[i]);
 const diameter=finite(geometry.diameter,'outer diameter',1e-6,100),wall=finite(geometry.wallThickness,'wall thickness',1e-9,diameter/2);
 if(wall>=diameter/2)throw new RangeError('invalid pipe bore');
 const delta=b.map((x,i)=>x-a[i]),length=Math.hypot(...delta);
 if(length<=EPS)throw new RangeError('degenerate pipe');
 const r=diameter/2+finite(insulationM,'insulation',0,10)+finite(radialAllowanceM,'radial allowance',0,10);
 plain(box,['minM','maxM'],'corridor box');
 const lo=vec(box.minM,'corridor min'),hi=vec(box.maxM,'corridor max');
 if(hi.some((v,i)=>v-lo[i]<=EPS))throw new RangeError('degenerate corridor');
 const half=delta.map((_,i)=>r*Math.hypot(...delta.filter((_,j)=>i!==j))/length);
 const minM=a.map((x,i)=>Math.min(x,b[i])-half[i]),maxM=a.map((x,i)=>Math.max(x,b[i])+half[i]);
 const faceMarginsM=[...minM.map((x,i)=>x-lo[i]),...maxM.map((x,i)=>hi[i]-x)];
 const minimumMarginM=Math.min(...faceMarginsM);
 return {lengthM:length,outsideDiameterM:diameter,requiredRadiusM:r,requiredEnvelope:{minM,maxM},faceMarginsM,minimumMarginM,status:minimumMarginM< -EPS?'requires-correction':minimumMarginM<=EPS?'boundary-review':'fits-declared-corridor'};
}
/** Precondition: replayed hydronics. Public build below replays it. */
export async function assessMappedHydronicClearance(project,hydronics,inventories){
 checkJSON(inventories);
 const projectSHA256=await hashJSON(project),q=hydronics.pipeQuantity;
 if(hydronics.association?.projectSHA256!==projectSHA256||hydronics.association?.sourceRevision!==project.revision||q?.scope!=='explicitly-mapped-straight-pipe-bodies-only')throw new RangeError('mixed hydronic project or quantity scope');
 const mapped=new Map(q.objects.map(v=>[v.objectId,v])),given=new Map(),objects=new Map(project.bim.elements.map(e=>[e.id,e]));
 if(mapped.size!==q.objects.length)throw new RangeError('duplicate mapped pipe');
 for(const inv of rows(inventories,'corridor inventories',600)){
  plain(inv,['pipeId','pipeContextSHA256','confirmed','corridor','corridorSource','insulationM','insulationSource','radialAllowanceM','allowanceSource'],'corridor inventory');
  const k=id(inv.pipeId);if(!mapped.has(k)||given.has(k))throw new RangeError('unknown or duplicate mapped pipe corridor');given.set(k,inv);
 }
 const result=[];
 for(const v of q.objects){
  const pipe=objects.get(v.objectId),base={pipeId:v.objectId,objectSHA256:v.objectSHA256,systemId:v.systemId,pipeSystemId:v.pipeSystemId,coilObjectId:v.coilObjectId,pipeContextSHA256:null};
  const blocked=issue=>result.push({...base,status:'blocked',issue,geometry:null});
  try{
   base.pipeContextSHA256=await mappedHydronicContextSHA256(project,v.objectId,'pipe');
   if(pipe.systemId!==v.pipeSystemId||await hashJSON(pipe)!==v.objectSHA256){blocked('stale-mapped-pipe');continue;}
   const inv=given.get(v.objectId);
   if(!inv||inv.confirmed!==true){blocked('missing-confirmed-corridor');continue;}
   if(inv.pipeContextSHA256!==base.pipeContextSHA256){blocked('stale-pipe-context');continue;}
   const level=project.levels.find(l=>l.id===pipe.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
   const sources={corridor:text(inv.corridorSource,'corridor source'),insulation:text(inv.insulationSource,'insulation source'),allowance:text(inv.allowanceSource,'allowance source')};
   const geometry=evaluateMappedPipeCorridor(pipe.geometry,[building.x,building.y,level.elevation],inv.corridor,inv.insulationM,inv.radialAllowanceM);
   result.push({...base,status:geometry.status,issue:null,sources,corridor:inv.corridor,insulationM:inv.insulationM,radialAllowanceM:inv.radialAllowanceM,geometry});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;blocked(e.message);}
 }
 return {rows:result,coverage:{mappedPipes:q.objects.length,conflictingObjectIds:q.conflictingObjectIds,hydronicCoverage:q.coverage,calculatedPipes:result.filter(r=>r.geometry!==null).length,blockedPipes:result.filter(r=>r.status==='blocked').length,correctionPipes:result.filter(r=>r.status==='requires-correction').length,wholeNetworkClearanceComplete:false},engineeringApproved:false,readyForConstruction:false,limitations:['Declared rectangular world-coordinate corridor only; no proof the declared volume is free of other objects. Reconfirm corridor source when geometry or obstructions change. No automatic clash discovery, fitting/end access, supports, equipment maintenance space, or construction approval. Unmapped/conflicting pipes not covered.']};
}
export async function buildMappedHydronicClearance(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,inventories){
 const hydronics=await verifyZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt),project=normalizeBuildingProject(raw.pressureInput.batchInput.project);
 const report=await assessMappedHydronicClearance(project,hydronics,inventories);
 const association={...hydronics.association,hydronicReceiptSHA256:await hashJSON(hydronics),corridorInventorySHA256:await hashJSON(inventories)};
 const keys=['pipeId','pipeContextSHA256','systemId','pipeSystemId','coilObjectId','status','minimumMarginM','requiredRadiusM','issue'];
 const table=report.rows.map(r=>[association.projectSHA256,association.sourceRevision,association.hydronicReceiptSHA256,association.corridorInventorySHA256,...[r.pipeId,r.pipeContextSHA256,r.systemId,r.pipeSystemId,r.coilObjectId,r.status,r.geometry?.minimumMarginM??null,r.geometry?.requiredRadiusM??null,r.issue].map(safe)]);
 return {schema:'tensorarchitect.mapped-hydronic-clearance/1',association,...report,clearanceCSV:csv([['projectSHA256','sourceRevision','hydronicReceiptSHA256','corridorInventorySHA256',...keys],...table])};
}
export async function verifyMappedHydronicClearance(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,inventories,result){
 checkJSON(result);
 const current=await buildMappedHydronicClearance(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,inventories);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered mapped hydronic clearance receipt');
 return current;
}
