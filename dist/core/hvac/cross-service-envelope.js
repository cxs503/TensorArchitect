/** WP-012: cross-service conservative straight-segment coordination, not exact clash or design approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,csv} from '../production-data.js';
import {ductOuterBound} from './duct-equipment-clearance.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
const categories=['duct','pipe','cabletray'];
const validSource=v=>typeof v==='string'&&v.trim().length>0&&v.length<=2000&&!/[\x00-\x1f]/.test(v);
const validAllowance=v=>Number.isFinite(v)&&v>=0;
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export function assessCrossService(project,allowances,currentContexts=new Map()){
 const levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
 const elements=project.bim.elements.filter(e=>categories.includes(e.category)&&e.phase!=='demolished');
 const by=new Map(elements.map(e=>[e.id,e])),given=new Map();
 for(const a of allowances){
  if(!by.has(a.objectId)||given.has(a.objectId))throw new RangeError('unknown or duplicate service allowance');
  given.set(a.objectId,a);
 }
 const objects=elements.map(e=>{
  const l=levels.get(e.levelId),b=buildings.get(l?.buildingId);
  if(!b)throw new RangeError('unknown service level/building');
  const a=given.get(e.id),confirmed=a?.contextCurrent===true&&validAllowance(a.radialAllowanceM)&&validSource(a.source);
  let bare=null,outer=null,geometryReason=null;
  try{bare=ductOuterBound(e.geometry,[b.x,b.y,l.elevation],0);if(confirmed)outer=ductOuterBound(e.geometry,[b.x,b.y,l.elevation],a.radialAllowanceM);}
  catch(err){if(!(err instanceof RangeError||err instanceof TypeError))throw err;geometryReason='unsupported or invalid straight-segment envelope';}
  const q=outer??bare;
  return {objectId:e.id,levelId:l.id,buildingId:b.id,category:e.category,systemId:e.systemId??null,
   allowanceStatus:!a?'missing':a.contextCurrent!==true?'stale':confirmed?'explicit':'invalid',
   radialAllowanceM:confirmed?a.radialAllowanceM:null,source:confirmed?a.source:null,
   objectContextSHA256:a?.objectContextSHA256??null,currentObjectContextSHA256:currentContexts.get(e.id)??null,
   boundKind:outer?'outer-conservative':bare?'bare-conservative':'unavailable',
   minM:q?.lo??null,maxM:q?.hi??null,geometryReason};
 });
 const pairs=[];
 for(let i=0;i<objects.length;i++)for(let j=i+1;j<objects.length;j++){
  const a=objects[i],b=objects[j];
  if(a.category===b.category||a.buildingId!==b.buildingId)continue;
  if(pairs.length>=20000)throw new RangeError('cross-service pair limit exceeded; partition by building');
  let status='blocked-geometry',overlapM=null,candidatePointM=null;
  const complete=a.boundKind==='outer-conservative'&&b.boundKind==='outer-conservative';
  if(a.minM&&b.minM){
   const lo=a.minM.map((v,k)=>Math.max(v,b.minM[k])),hi=a.maxM.map((v,k)=>Math.min(v,b.maxM[k]));
   overlapM=Math.min(...hi.map((v,k)=>v-lo[k]));
   if(overlapM>=-1e-9){status=complete?'potential-contact-or-overlap':'potential-bare-contact-or-overlap';candidatePointM=lo.map((v,k)=>(v+hi[k])/2);}
   else status=complete?'separated-outer-bound':'blocked-allowance';
  }
  pairs.push({aId:a.objectId,bId:b.objectId,aLevelId:a.levelId,bLevelId:b.levelId,aCategory:a.category,bCategory:b.category,status,overlapM,candidatePointM,allowancesConfirmed:complete});
 }
 const paired=new Set(pairs.flatMap(p=>[p.aId,p.bId]));
 return {objects,pairs,coverage:{objects:objects.length,expectedPairs:pairs.length,geometryCompared:pairs.filter(p=>p.overlapM!==null).length,potentialPairs:pairs.filter(p=>p.status.startsWith('potential')).length,blockedGeometry:pairs.filter(p=>p.status==='blocked-geometry').length,unconfirmedAllowancePairs:pairs.filter(p=>!p.allowancesConfirmed).length,unpairedObjectIds:objects.filter(o=>!paired.has(o.objectId)).map(o=>o.objectId)},engineeringApproved:false,readyForConstruction:false,
 limitations:['Authored straight duct, pipe and cabletray only; radial allowances are explicit outer-envelope increments, not installation clearances. Rectangular roll conservatively enclosed. Same-building unlike categories only; fire service identity is not inferred from pipe category. Not exact collision, fittings, supports, access, code clearance or formal approval.']};
}
export async function buildCrossServiceCoordination(raw){
 checkJSON(raw);raw=structuredClone(raw);plain(raw,['project','expectedProjectSHA256','allowances'],'cross-service input');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('stale project');
 if(!Array.isArray(raw.allowances)||raw.allowances.length>1800)throw new RangeError('invalid allowance records');
 const by=new Map(project.bim.elements.map(e=>[e.id,e])),records=[],currentContexts=new Map();
 for(const e of by.values()){
  if(!categories.includes(e.category)||e.phase==='demolished')continue;
  const l=project.levels.find(x=>x.id===e.levelId),b=project.buildings.find(x=>x.id===l.buildingId),s=project.bim.systems.find(x=>x.id===e.systemId)??null;
  currentContexts.set(e.id,await hashJSON({object:e,level:l,building:b,system:s}));
 }
 for(const a of raw.allowances){
  plain(a,['objectId','objectContextSHA256','radialAllowanceM','source'],'allowance');
  const e=by.get(a.objectId);
  if(!e||!categories.includes(e.category)||e.phase==='demolished')throw new RangeError('unknown service allowance');
  records.push({...a,contextCurrent:currentContexts.get(e.id)===a.objectContextSHA256});
 }
 return {schema:'tensorarchitect.cross-service-envelope/1',association:{projectSHA256,inputSHA256:await hashJSON(raw)},levelIds:project.levels.map(l=>l.id),...assessCrossService(project,records,currentContexts)};
}
export function crossServiceReviewFiles(receipt){
 const {objects,pairs,association,levelIds,coverage}=receipt;
 if(!association||!Array.isArray(levelIds)||new Set(levelIds).size!==levelIds.length||coverage.expectedPairs!==pairs.length)throw new RangeError('invalid coverage');
 const files=[],index=[];
 const cols=['aId','bId','aLevelId','bLevelId','aCategory','bCategory','status','overlapM','candidatePointM','allowancesConfirmed'];
 files.push({name:'cross-service-pairs.csv',mime:'text/csv',content:csv([['projectSHA256','inputSHA256',...cols],...pairs.map(p=>[association.projectSHA256,association.inputSHA256,...cols.map(k=>Array.isArray(p[k])?p[k].join(';'):safe(p[k]))])])});
 for(const [i,l] of levelIds.entries()){
  const local=objects.filter(o=>o.levelId===l),related=pairs.filter(p=>p.aLevelId===l||p.bLevelId===l),candidates=related.filter(p=>p.candidatePointM!==null);
  const ids=new Set([...local.map(o=>o.objectId),...candidates.flatMap(p=>[p.aId,p.bId])]);
  const scope=objects.filter(o=>ids.has(o.objectId)),primitives=[];
  const name='cross-service-level-'+(i+1)+'.dxf';
  const layer={duct:'SYSTEM',pipe:'GEOMETRY',cabletray:'TABLE'};
  const line=(a,b,layer)=>primitives.push({type:'line',a,b,layer});
  const label=(value,at,layer='TEXT')=>primitives.push({type:'text',value,at,size:100,layer});
  for(const o of scope){
   if(!o.minM)continue;
   const a=o.minM.slice(0,2).map(v=>v*1000),b=o.maxM.slice(0,2).map(v=>v*1000),k=layer[o.category];
   line(a,[b[0],a[1]],k);line([b[0],a[1]],b,k);line(b,[a[0],b[1]],k);line([a[0],b[1]],a,k);
   label(o.objectId+' / '+o.levelId+' / '+o.boundKind,a,k);
  }
  for(const p of candidates){const at=p.candidatePointM.slice(0,2).map(v=>v*1000);primitives.push({type:'circle',center:at,radius:50,layer:'NOTE'});label(p.aId+' / '+p.bId+' Z='+p.candidatePointM[2].toFixed(6)+'m',at,'NOTE');}
  const known=scope.filter(o=>o.minM),anchor=known.length?[Math.min(...known.map(o=>o.minM[0]))*1000,Math.min(...known.map(o=>o.minM[1]))*1000-400]:[0,0];
  label('XY 1:1 mm; outer envelope review only; level '+l,anchor);
  label('Candidates '+candidates.length+'; unplotted '+scope.filter(o=>!o.minM).length+'; see CSV/index',[anchor[0],anchor[1]-150],'NOTE');
  label('Project '+association.projectSHA256,[anchor[0],anchor[1]-300],'NOTE');
  label('Input '+association.inputSHA256,[anchor[0],anchor[1]-450],'NOTE');
  files.push({name,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
  index.push({name,levelId:l,localObjectIds:local.map(o=>o.objectId),plottedObjectIds:known.map(o=>o.objectId),unplottedObjectIds:scope.filter(o=>!o.minM).map(o=>o.objectId),pairCount:related.length,candidateCount:candidates.length,unconfirmedAllowancePairs:related.filter(p=>!p.allowancesConfirmed).length});
 }
 const objectCols=['objectId','levelId','buildingId','category','systemId','allowanceStatus','currentObjectContextSHA256','objectContextSHA256','radialAllowanceM','source','boundKind','geometryReason'];
 files.push({name:'cross-service-objects.csv',mime:'text/csv',content:csv([['projectSHA256','inputSHA256',...objectCols],...objects.map(o=>[association.projectSHA256,association.inputSHA256,...objectCols.map(k=>safe(o[k]))])])});
 return {files,index,engineeringApproved:false,readyForConstruction:false};
}
export async function buildCrossServiceReviewFiles(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildCrossServiceCoordination(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered service receipt');
 return crossServiceReviewFiles(current);
}
