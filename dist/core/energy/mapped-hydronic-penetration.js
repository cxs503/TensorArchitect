/** WP-012: explicit slab-crossing review for current mapped chilled-water pipe bodies. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,hashJSON,csv} from '../production-data.js';
import {verifyZonedSharedHydronics} from './zoned-shared-hydronics.js';
import {checkSlabPenetrations} from '../mep-layout/slab-penetration.js';

const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
// Same context shape as the existing terminal penetration slab binding.
// Caller passes the normalized current project; world origin and phase matter.
export async function mappedHydronicContextSHA256(project,objectId,category){
 const object=project.bim.elements.find(e=>e.id===id(objectId)),level=project.levels.find(l=>l.id===object?.levelId),building=project.buildings.find(b=>b.id===level?.buildingId),assignment=project.bim.assignments.find(a=>a.objectId===object?.id)??null;
 if(!object||object.category!==category||!level||!building||!['new','existing'].includes(object.phase)||!['new','existing'].includes(assignment?.phase??object.phase))throw new RangeError('missing live mapped object context');
 // A copied project can retain every local object ID and its geometry. A confirmed
 // witness is valid only inside its original project; legacy witnesses must be reconfirmed.
 return hashJSON({projectId:id(project.id,'project ID'),object,level,building,assignment});
}

// Receipts passed to this reducer must already have been independently replayed;
// the public build entry below performs that replay, never trusts caller summaries.
export async function assessMappedHydronicPenetration(project,hydronics,inventories){
 checkJSON(inventories);
 const projectSHA256=await hashJSON(project),a=hydronics.association,q=hydronics.pipeQuantity;
 if(a?.projectSHA256!==projectSHA256||a.sourceRevision!==project.revision||!q||q.scope!=='explicitly-mapped-straight-pipe-bodies-only')throw new RangeError('mixed hydronic project or quantity scope');
 const mapped=new Map(q.objects.map(v=>[v.objectId,v])),given=new Map(),objects=new Map(project.bim.elements.map(e=>[e.id,e]));
 if(mapped.size!==q.objects.length)throw new RangeError('duplicate mapped pipe');
 for(const inv of rows(inventories,'mapped crossing inventories',600)){
  plain(inv,['pipeId','pipeContextSHA256','confirmed','source','crossings'],'mapped crossing inventory');
  const k=id(inv.pipeId);if(!mapped.has(k)||given.has(k))throw new RangeError('unknown or duplicate mapped pipe inventory');given.set(k,inv);
 }
 const result=[];
 for(const v of q.objects){
  const pipe=objects.get(v.objectId),base={pipeId:v.objectId,objectSHA256:v.objectSHA256,systemId:v.systemId,pipeSystemId:v.pipeSystemId,coilObjectId:v.coilObjectId,conditionIds:v.conditionIds,pipeContextSHA256:null,source:null,crossings:[]};
  const blocked=issue=>result.push({...base,status:'blocked',issue});
  try{
   base.pipeContextSHA256=await mappedHydronicContextSHA256(project,v.objectId,'pipe');
   if(pipe.systemId!==v.pipeSystemId||await hashJSON(pipe)!==v.objectSHA256){blocked('stale-mapped-pipe');continue;}
   const inv=given.get(v.objectId);
   if(!inv||inv.confirmed!==true){blocked('missing-confirmed-crossing-inventory');continue;}
   if(inv.pipeContextSHA256!==base.pipeContextSHA256){blocked('stale-pipe-context');continue;}
   base.source=text(inv.source,'crossing inventory source');
   const seen=new Set(),checks=[];
   for(const c of rows(inv.crossings,'declared slab crossings',200)){
    plain(c,['slabId','slabContextSHA256','geometrySource','insulationM','insulationSource','radialAllowanceM','allowanceSource'],'slab crossing');
    const slabId=id(c.slabId);if(seen.has(slabId))throw new RangeError('duplicate slab crossing');seen.add(slabId);
    try{
     if(await mappedHydronicContextSHA256(project,slabId,'slab')!==c.slabContextSHA256)throw new RangeError('stale-slab-context');
     const {slabContextSHA256,...spec}=c;
     const checked=await checkSlabPenetrations({project,expectedProjectSHA256:projectSHA256,crossings:[{pipeId:v.objectId,...spec}]});
     checks.push({...checked.checks[0],slabContextSHA256});
    }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;checks.push({pipeId:v.objectId,slabId,status:'blocked',issue:e.message});}
   }
   const status=!checks.length?'no-declared-crossing':checks.some(c=>c.status==='blocked')?'incomplete':checks.every(c=>c.status==='clear-for-declared-crossing')?'declared-crossings-clear':'requires-correction';
   result.push({...base,status,issue:null,crossings:checks});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;blocked(e.message);}
 }
 const coverage={mappedPipes:q.objects.length,conflictingObjectIds:q.conflictingObjectIds,hydronicCoverage:q.coverage,wholeNetworkQuantityComplete:false,declaredCrossings:result.reduce((n,r)=>n+r.crossings.length,0),calculatedCrossings:result.reduce((n,r)=>n+r.crossings.filter(c=>c.status!=='blocked').length,0),blockedPipes:result.filter(r=>r.status==='blocked'||r.status==='incomplete').length,correctionPipes:result.filter(r=>r.status==='requires-correction').length};
 return {rows:result,coverage,engineeringApproved:false,readyForConstruction:false,limitations:['Explicit declared straight circular mapped pipe crossings of rectangular horizontal slabs only. No discovery of undeclared crossings or proof of absence; no structural design, opening creation, firestop, fittings, access clearance or approval. Unmapped/conflicting hydronic pipes are not covered.']};
}
export async function buildMappedHydronicPenetration(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,inventories){
 const hydronics=await verifyZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt),project=normalizeBuildingProject(raw.pressureInput.batchInput.project);
 const report=await assessMappedHydronicPenetration(project,hydronics,inventories);
 const association={...hydronics.association,hydronicReceiptSHA256:await hashJSON(hydronics),crossingInventorySHA256:await hashJSON(inventories)};
 const keys=['pipeId','pipeContextSHA256','systemId','pipeSystemId','coilObjectId','status','slabId','slabContextSHA256','crossingStatus','openingWidthM','openingDepthM','marginM','issue'];
 const table=report.rows.flatMap(r=>(r.crossings.length?r.crossings:[null]).map(c=>[association.projectSHA256,association.sourceRevision,association.hydronicReceiptSHA256,association.crossingInventorySHA256,...[r.pipeId,r.pipeContextSHA256,r.systemId,r.pipeSystemId,r.coilObjectId,r.status,c?.slabId??null,c?.slabContextSHA256??null,c?.status??null,c?.candidateOpening?.widthM??null,c?.candidateOpening?.depthM??null,c?.bestInstallationMarginM??null,c?.issue??r.issue].map(safe)]));
 return {schema:'tensorarchitect.mapped-hydronic-penetration/1',association,...report,penetrationCSV:csv([['projectSHA256','sourceRevision','hydronicReceiptSHA256','crossingInventorySHA256',...keys],...table])};
}
export async function verifyMappedHydronicPenetration(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,inventories,result){
 checkJSON(result);
 const current=await buildMappedHydronicPenetration(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,inventories);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered mapped hydronic penetration receipt');
 return current;
}
