/** WP-013: exact straight circular pipe vertical envelope; explicit installation bands only. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,rows,hashJSON,csv} from '../production-data.js';
import {inspectDrainageSegment} from '../project-tasks/gravity-drainage-production.js';
import {verifyRoomDrainageQuantityHandoff} from './room-drainage-quantity-handoff.js';

export function pipeVerticalEnvelope(start,end,outerDiameterM){
 if(!Array.isArray(start)||!Array.isArray(end)||start.length!==3||end.length!==3||![...start,...end,outerDiameterM].every(Number.isFinite)||outerDiameterM<=0)throw new RangeError('invalid pipe envelope geometry');
 const [dx,dy,dz]=end.map((v,i)=>v-start[i]),run=Math.hypot(dx,dy),length=Math.hypot(run,dz);
 if(!Number.isFinite(length)||length<=0)throw new RangeError('invalid pipe length');
 const offset=outerDiameterM/2*(run/length);
 const bottomZ=Math.min(start[2],end[2])-offset,topZ=Math.max(start[2],end[2])+offset;
 if(!Number.isFinite(bottomZ)||!Number.isFinite(topZ))throw new RangeError('invalid pipe elevations');
 return {bottomZ,topZ,verticalRadiusM:offset};
}

export function evaluateVerticalBand(envelope,limit){
 const fields=['lowerZ','upperZ','clearanceBelowM','clearanceAboveM'];
 if(!limit||limit.confirmed!==true||typeof limit.source!=='string'||!limit.source.trim()||fields.some(k=>limit[k]==null))return {status:'missing-installation-condition',requiredBottomZ:null,requiredTopZ:null,lowerMarginM:null,upperMarginM:null};
 if(!fields.every(k=>Number.isFinite(limit[k]))||limit.lowerZ>=limit.upperZ||limit.clearanceBelowM<0||limit.clearanceAboveM<0)throw new RangeError('invalid installation band');
 const requiredBottomZ=envelope.bottomZ-limit.clearanceBelowM,requiredTopZ=envelope.topZ+limit.clearanceAboveM,lowerMarginM=requiredBottomZ-limit.lowerZ,upperMarginM=limit.upperZ-requiredTopZ;
 if(![requiredBottomZ,requiredTopZ,lowerMarginM,upperMarginM].every(Number.isFinite))throw new RangeError('invalid clearance margin');
 return {status:lowerMarginM>=0&&upperMarginM>=0?'within-declared-band':'outside-declared-band',requiredBottomZ,requiredTopZ,lowerMarginM,upperMarginM};
}

const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
/** Replay current quantity and demand receipts before deriving a coordination candidate. */
export async function buildRoomDrainageInstallationHandoff(raw,drainageReceipt,quantityReceipt,installation){
 checkJSON(installation);plain(installation,['expectedProjectSHA256','sourceRevision','limits'],'installation input');
 const q=await verifyRoomDrainageQuantityHandoff(raw,drainageReceipt,quantityReceipt);
 if(installation.expectedProjectSHA256!==q.association.projectSHA256||installation.sourceRevision!==q.association.sourceRevision)throw new RangeError('stale installation input');
 const project=normalizeBuildingProject(raw.project),mapped=q.rows.filter(r=>r.mapped),ids=new Set(mapped.map(r=>r.objectId)),by=new Map();
 for(const l of rows(installation.limits,'installation limits',1800)){
  plain(l,['objectId','lowerZ','upperZ','clearanceBelowM','clearanceAboveM','confirmed','source'],'installation limit');
  if(!ids.has(l.objectId)||by.has(l.objectId))throw new RangeError('foreign or duplicate installation limit');
  for(const k of ['lowerZ','upperZ','clearanceBelowM','clearanceAboveM'])if(l[k]!=null&&!Number.isFinite(l[k]))throw new RangeError('invalid installation limit');
  if(l.clearanceBelowM<0||l.clearanceAboveM<0||(l.lowerZ!=null&&l.upperZ!=null&&l.lowerZ>=l.upperZ))throw new RangeError('invalid installation band');
  by.set(l.objectId,l);
 }
 const objects=new Map(project.bim.elements.map(o=>[o.id,o]));
 const result=mapped.map(r=>{
  const limit=by.get(r.objectId),identity={objectId:r.objectId,levelId:r.levelId,buildingId:r.buildingId,systemId:r.systemId,limit:limit??null};
  if(r.quantityStatus!=='candidate')return {...identity,status:'blocked-pipe-geometry',geometryIssues:r.issues,upstreamOrStartM:null,endM:null,outerDiameterM:null,bottomZ:null,topZ:null,verticalRadiusM:null,requiredBottomZ:null,requiredTopZ:null,lowerMarginM:null,upperMarginM:null};
  const g=inspectDrainageSegment(project,objects.get(r.objectId)),envelope=pipeVerticalEnvelope(g.start,g.end,r.outerDiameterM);
  return {...identity,geometryIssues:[],upstreamOrStartM:g.start,endM:g.end,outerDiameterM:r.outerDiameterM,...envelope,...evaluateVerticalBand(envelope,limit)};
 });
 const association={...q.association,quantityReceiptSHA256:await hashJSON(q),installationInputSHA256:await hashJSON(installation)};
 const keys=['objectId','levelId','buildingId','systemId','status','outerDiameterM','bottomZ','topZ','requiredBottomZ','requiredTopZ','lowerMarginM','upperMarginM'];
 const installationCSV=csv([['projectSHA256','quantityReceiptSHA256','installationInputSHA256',...keys,'conditionSource'],...result.map(r=>[association.projectSHA256,association.quantityReceiptSHA256,association.installationInputSHA256,...keys.map(k=>safe(r[k])),safe(r.limit?.source??null)])]);
 return {schema:'tensorarchitect.room-drainage-installation-handoff/1',association,rows:result,installationCSV,withinBandCount:result.filter(r=>r.status==='within-declared-band').length,unmappedPipeIds:q.unmappedPipeIds,allMappedBandsSatisfied:result.length>0&&result.every(r=>r.status==='within-declared-band'),wholeBuildingInstallationVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Exact z extent of mapped straight finite circular cylinders, no insulation unless explicitly included as a vertical clearance margin. Declared constant vertical band only; not obstacle collision, fitting/support clearance, actual slab opening, vertical stack hydraulics, code review or structural approval.']};
}
export async function verifyRoomDrainageInstallationHandoff(raw,drainageReceipt,quantityReceipt,installation,receipt){
 checkJSON(receipt);const current=await buildRoomDrainageInstallationHandoff(raw,drainageReceipt,quantityReceipt,installation);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered installation receipt');
 return current;
}
