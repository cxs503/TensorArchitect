/** WP-013: explicit obstacle inventory and candidate clash evidence; no opening approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
import {elementGeometry,geometryClashes} from '../bim-geometry.js';
import {verifyRoomDrainageInstallationHandoff} from './drainage-installation-envelope.js';

const structural=new Set(['wall','beam','column','slab','foundation','roof']);
const key=v=>typeof v==='string'&&v.length>0&&v.length<=160&&/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(v);
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
/** Every declared pair has a row, including missing geometry and budget-exhausted pairs.
 * Native geometry is faceted; absence of a candidate is NOT certified physical clearance.
 */
export function scanDrainageObstacles(project,installationRows,scope){
 if(!Array.isArray(scope.obstacleIds)||scope.obstacleIds.length>2000||scope.obstacleIds.some(x=>!key(x))||new Set(scope.obstacleIds).size!==scope.obstacleIds.length)throw new RangeError('invalid or duplicate obstacle inventory');
 if(!Number.isFinite(scope.clearanceM)||scope.clearanceM<0||scope.clearanceM>100||!Number.isInteger(scope.maxPairs)||scope.maxPairs<0||scope.maxPairs>20000)throw new RangeError('invalid obstacle scan limits');
 if(installationRows.length*scope.obstacleIds.length>20000)throw new RangeError('declared obstacle pair inventory exceeds supported scope');
 const objects=new Map(project.bim.elements.map(o=>[o.id,o]));
 const pipes=new Set(installationRows.map(r=>r.objectId)),declared=new Set(scope.obstacleIds);
 if(scope.obstacleIds.some(x=>pipes.has(x)))throw new RangeError('mapped pipe cannot be its own obstacle inventory');
 const omittedStructuralIds=project.bim.elements.filter(o=>structural.has(o.category)&&o.phase!=='demolished'&&!declared.has(o.id)).map(o=>o.id).sort();
 const geometry=(objectId)=>{
  const o=objects.get(objectId);
  if(!o||!o.geometry||o.phase==='demolished')return null;
  try{const g=elementGeometry(o,project);return g.parts?.length?{id:objectId,...g}:null;}catch{return null;}
 };
 const obstacles=new Map(scope.obstacleIds.map(id=>[id,geometry(id)]));
 const missingObstacleIds=[...obstacles].filter(([,g])=>!g).map(([id])=>id);
 const pairs=[];let scannedPairCount=0;
 for(const p of installationRows){
  const pipe=p.status==='blocked-pipe-geometry'?null:geometry(p.objectId);
  for(const [obstacleId,obstacle] of obstacles){
   const row={pipeId:p.objectId,obstacleId,status:null,findings:[]};
   if(!pipe)row.status='blocked-pipe-geometry';
   else if(!obstacle)row.status='blocked-obstacle-geometry';
   else if(scannedPairCount>=scope.maxPairs)row.status='not-scanned-budget';
   else{
    scannedPairCount++;
    try{
     const result=geometryClashes([pipe,obstacle],{tolerance:0,clearance:scope.clearanceM});
     row.findings=result.clashes;
     row.status=result.truncated?'engine-truncated':result.clashes.some(c=>c.kind==='hard')?'faceted-hard-clash':result.clashes.length?'clearance-candidate':'no-engine-candidate';
    }catch{row.status='engine-error';}
   }
   pairs.push(row);
  }
 }
 const known=['faceted-hard-clash','clearance-candidate','no-engine-candidate'];
 const inventoryConfirmed=scope.confirmed===true&&typeof scope.source==='string'&&!!scope.source.trim();
 return {pairs,expectedPairCount:pairs.length,scannedPairCount,missingObstacleIds,omittedStructuralIds,inventoryConfirmed,
  declaredScanComplete:inventoryConfirmed&&pairs.length>0&&missingObstacleIds.length===0&&omittedStructuralIds.length===0&&pairs.every(p=>known.includes(p.status)),
  hardClashCount:pairs.filter(p=>p.status==='faceted-hard-clash').length,clearanceCandidateCount:pairs.filter(p=>p.status==='clearance-candidate').length,
  wholeBuildingCoordinationVerified:false,engineeringApproved:false,readyForConstruction:false};
}
export async function buildRoomDrainageObstacleHandoff(raw,drainageReceipt,quantityReceipt,installation,installationReceipt,scope){
 checkJSON(scope);plain(scope,['expectedProjectSHA256','sourceRevision','obstacleIds','source','confirmed','clearanceM','maxPairs'],'obstacle inventory');
 const verified=await verifyRoomDrainageInstallationHandoff(raw,drainageReceipt,quantityReceipt,installation,installationReceipt);
 if(scope.expectedProjectSHA256!==verified.association.projectSHA256||scope.sourceRevision!==verified.association.sourceRevision)throw new RangeError('stale obstacle inventory');
 const result=scanDrainageObstacles(normalizeBuildingProject(raw.project),verified.rows,scope);
 const association={...verified.association,installationReceiptSHA256:await hashJSON(verified),obstacleScopeSHA256:await hashJSON(scope)};
 const obstacleCSV=csv([['projectSHA256','obstacleScopeSHA256','pipeId','obstacleId','status','method','distanceLowerBoundM'],...result.pairs.map(p=>[association.projectSHA256,association.obstacleScopeSHA256,safe(p.pipeId),safe(p.obstacleId),p.status,p.findings[0]?.method??null,p.findings[0]?.kind==='clearance'?p.findings[0].distance:null])]);
 return {schema:'tensorarchitect.room-drainage-obstacle-handoff/1',association,...result,obstacleCSV,limitations:['Declared inventory only; missing/omitted modeled structural objects and incomplete pair scans block completeness. Native 32-facet SAT and AABB lower-bound candidates; no exact clearance, opening design, fittings/supports, code compliance or approval.']};
}
export async function verifyRoomDrainageObstacleHandoff(raw,drainageReceipt,quantityReceipt,installation,installationReceipt,scope,receipt){
 checkJSON(receipt);const current=await buildRoomDrainageObstacleHandoff(raw,drainageReceipt,quantityReceipt,installation,installationReceipt,scope);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered obstacle receipt');
 return current;
}
