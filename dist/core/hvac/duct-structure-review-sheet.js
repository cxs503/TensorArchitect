/** WP-012: editable paper-space XY/XZ review of a selected duct/structure envelope pair.
 * Not a true cut section, exact clash, model-space 1:1 drawing or construction approval. */
import {checkJSON,hashJSON} from '../production-data.js';
import {productionSheetFiles} from '../production-drawings.js';
import {buildSharedTreeDuctStructureCoordination} from './duct-structure-coordination.js';

export function projectDuctStructureReviewSheet(receipt,ductId,structureId){
  const matches=receipt.rows.filter(r=>r.ductObjectId===ductId&&r.structureObjectId===structureId);
  if(matches.length!==1)throw new RangeError('selected pair must occur exactly once');
  const r=matches[0],valid=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===3&&b.length===3&&a.every((v,i)=>Number.isFinite(v)&&Number.isFinite(b[i])&&b[i]>v);
  const objects=[{id:ductId,level:r.ductLevelId,lo:r.boundMinM,hi:r.boundMaxM,layer:'SYSTEM'},{id:structureId,level:r.structureLevelId,lo:r.structureBoundMinM,hi:r.structureBoundMaxM,layer:'GEOMETRY'}];
  const known=objects.filter(o=>valid(o.lo,o.hi));
  const point=r.candidatePointM;
  if(point!==null&&(!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite)||known.length!==2))throw new RangeError('invalid candidate point');
  const min=[0,1,2].map(i=>known.length?Math.min(...known.map(o=>o.lo[i])):0),max=[0,1,2].map(i=>known.length?Math.max(...known.map(o=>o.hi[i])):0);
  const span=max.map((v,i)=>v-min[i]);
  const denominator=Math.max(1,Math.ceil(1000*Math.max(span[0]/160,span[1]/120,span[2]/120)));
  if(!Number.isFinite(denominator))throw new RangeError('invalid drawing scale');
  const k=1000/denominator;
  const sheet={format:'tensorarchitect-production-sheet',schemaVersion:1,id:'duct-structure-review',title:'Duct / structure envelope review',projectName:'Coordination review',kind:'coordination-envelope-projection',discipline:'hvac',taskId:'duct-structure-coordination',sourceInputSHA256:receipt.association.ductStructureInputSHA256,paper:{name:'A3',widthMm:420,heightMm:297},modelSpaceUnit:'mm',scaleLabel:'Paper space 1:'+denominator,primitives:[],sourceReferences:[],engineeringApproved:false,readyForConstruction:false};
  const line=(a,b,layer)=>sheet.primitives.push({type:'line',a,b,layer});
  const label=(value,x,y,size=2.7,layer='TEXT')=>sheet.primitives.push({type:'text',value:String(value),at:[x,y],size,layer});
  const rect=(a,b,layer)=>{line(a,[b[0],a[1]],layer);line([b[0],a[1]],b,layer);line(b,[a[0],b[1]],layer);line([a[0],b[1]],a,layer);};
  const short=s=>String(s??'').length>78?String(s).slice(0,75)+'...':String(s??'');
  const fmt=n=>Number(n.toFixed(6)).toString();
  rect([10,10],[410,287],'FRAME');
  label('HVAC / structure - envelope review only',15,277,4);
  label('Duct: '+short(ductId)+' / level '+short(r.ductLevelId),15,266,2.2);
  label('Structure: '+short(structureId)+' / level '+short(r.structureLevelId),15,258,2.2);
  label('Status: '+r.status+'; insulation: '+r.insulationStatus,15,249,2.5,'NOTE');
  label('Signed minimum axis overlap (m): '+(r.axisOverlapM===null?'not calculated':fmt(r.axisOverlapM)),15,240,2.7);
  label('Common paper scale 1:'+denominator+'; coordinates in project metres',15,231,2.7);
  label('SYSTEM = duct; GEOMETRY = structure; NOTE = candidate',15,222,2.7);
  for(const [name,axis,left] of [['XY plan projection',1,20],['XZ elevation projection',2,220]]){
    const origin=[left+10,85],project=v=>[origin[0]+(v[0]-min[0])*k,origin[1]+(v[axis]-min[axis])*k];
    label(name,left,210,3.4);
    rect([left,77],[left+180,207],'FRAME');
    for(const o of known){const a=project(o.lo),b=project(o.hi);rect(a,b,o.layer);sheet.sourceReferences.push({view:name,objectId:o.id,levelId:o.level,layer:o.layer,worldMinM:o.lo,worldMaxM:o.hi,paperMinMM:a,paperMaxMM:b});}
    if(point!==null){const p=project(point);sheet.primitives.push({type:'circle',center:p,radius:2,layer:'NOTE'});sheet.sourceReferences.push({view:name,candidatePointM:point,paperPointMM:p});}
    label('Origin: X '+fmt(min[0])+'; '+(axis===1?'Y ':'Z ')+fmt(min[axis]),left,71,2.5);
    label('Span: X '+fmt(span[0])+'; '+(axis===1?'Y ':'Z ')+fmt(span[axis]),left,65,2.5);
  }
  label('Candidate XYZ (m): '+(point===null?'none / not calculated':point.map(fmt).join(', ')),15,55,2.7,'NOTE');
  label('Unplotted geometry: '+(known.length===2?'none':objects.filter(o=>!known.includes(o)).map(o=>o.layer).join(', ')),15,47,2.7,'NOTE');
  label('Input SHA256: '+receipt.association.ductStructureInputSHA256,15,37,2.2);
  label('Project SHA256: '+receipt.association.projectSHA256,15,30,2.2);
  label('Outer bounds only; not an exact section or installation approval.',15,21,2.8,'NOTE');
  sheet.sourceReferences.push({pair:r,coverage:receipt.coverage,association:receipt.association});
  return sheet;
}
export async function buildSharedTreeDuctStructureReviewFiles(raw,receipt,ductId,structureId){
  checkJSON(receipt);
  const current=await buildSharedTreeDuctStructureCoordination(raw);
  if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered duct structure receipt');
  const sheet=projectDuctStructureReviewSheet(current,ductId,structureId);
  return {sheet,files:productionSheetFiles([sheet]),engineeringApproved:false,readyForConstruction:false};
}
