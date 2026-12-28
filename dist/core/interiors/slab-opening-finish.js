/** Reuse current slab opening candidate and room finish production for one
 * explicitly mapped rectangular surface exclusion. Geometric candidate only. */
import {checkJSON,clone,plain,id,text,hashJSON,sha256,validateFileNames} from '../production-data.js';
import {prepareSlabOpeningCandidate} from '../mep-layout/slab-opening-candidate.js';
import {runHorizontalFinishProduction} from './horizontal-finish-production.js';
import {createProductionSheets,productionSheetFiles} from '../production-drawings.js';
const EPS=1e-8;
const need=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
const near=(a,b)=>Math.abs(a-b)<=EPS;
const bounds=(ring,origin=[0,0])=>({min:origin.map((v,i)=>v+Math.min(...ring.map(p=>p[i]))),max:origin.map((v,i)=>v+Math.max(...ring.map(p=>p[i])))});
const equal=(a,b)=>['min','max'].every(k=>a[k].every((v,i)=>near(v,b[k][i])));
const area=r=>(r.max[0]-r.min[0])*(r.max[1]-r.min[1]);

export async function reviseSlabOpeningFinish(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['opening','finish','expectedFinishSHA256','mapping'],'slab opening finish');
  const {opening,finish,mapping}=input;plain(finish,['horizontalFinish','materialLayers'],'finish basis');
  need(await hashJSON(finish)===input.expectedFinishSHA256,'Current finish basis pin required');
  plain(mapping,['spaceId','surface','exclusionId','taskId','source'],'explicit finish mapping');
  const spaceId=id(mapping.spaceId),taskId=id(mapping.taskId),exclusionId=id(mapping.exclusionId),source=text(mapping.source,'explicit finish mapping source',500),side=mapping.surface;
  need(['floor','ceiling'].includes(side),'Explicit floor or ceiling required');
  const options=finish.horizontalFinish;
  need(options?.selections?.length===1&&options.selections[0].spaceId===spaceId,'One explicitly mapped finish room required');
  need(options.geometryMode===undefined,'Only rectangular room finish supported');
  const project=opening.project;
  need(options.expectedProjectSHA256===opening.expectedProjectSHA256&&options.expectedRevision===project.revision,'Current finish and opening revision required');
  const candidate=await prepareSlabOpeningCandidate(opening);
  const oldSlab=project.bim.elements.find(e=>e.id===opening.edit.slabId),level=project.levels.find(l=>l.id===oldSlab.levelId),building=project.buildings.find(b=>b.id===level.buildingId),origin=[building.x,building.y];
  const oldHole=bounds(oldSlab.geometry.holes[opening.edit.holeIndex],origin),newSlab=candidate.candidate.bim.elements.find(e=>e.id===oldSlab.id),newHole=bounds(newSlab.geometry.holes[opening.edit.holeIndex],origin);
  const before=await runHorizontalFinishProduction({project,...finish}),room=before.results.rooms[0],face=room[side];
  const faceZ=level.elevation+oldSlab.geometry.z+(side==='floor'?oldSlab.geometry.height:0);
  need(room.buildingId===building.id&&near(face.elevationM,faceZ),'Selected finish does not coincide with declared slab face');
  const oldEx=face.exclusions.find(e=>e.id===exclusionId);
  need(oldEx&&equal(bounds(oldEx.vertices),oldHole),'Explicit old exclusion must match actual hole bounds');
  const roomBounds=bounds(face.outerVertices);
  need(newHole.min.every((v,i)=>v>roomBounds.min[i]+EPS&&newHole.max[i]<roomBounds.max[i]-EPS),'New hole crosses selected finish boundary');
  const updated=clone(finish),target=updated.horizontalFinish.selections[0][side].exclusions.find(e=>e.id===exclusionId);
  Object.assign(target,{x:newHole.min[0]-roomBounds.min[0],y:newHole.min[1]-roomBounds.min[1],width:newHole.max[0]-newHole.min[0],depth:newHole.max[1]-newHole.min[1],source});
  updated.horizontalFinish.expectedProjectSHA256=candidate.candidateSHA256;updated.horizontalFinish.expectedRevision=candidate.candidate.revision;
  const after=await runHorizontalFinishProduction({project:candidate.candidate,...updated}),newRoom=after.results.rooms[0],other=side==='floor'?'ceiling':'floor';
  const expectedDelta=area(oldHole)-area(newHole),actualDelta=newRoom[side].netAreaM2-face.netAreaM2;
  need(near(expectedDelta,actualDelta),'Independent finish area delta mismatch');
  need(await hashJSON(room[other])===await hashJSON(newRoom[other]),'Unmapped opposite face drift');
  const beforeFaceAmount=face.amount,afterFaceAmount=newRoom[side].amount;
  const materialDelta=[];
  if(before.results.materialTakeoff){
    const previous=before.results.materialTakeoff.lines,current=after.results.materialTakeoff.lines;
    need(previous.length===current.length,'Material scope changed');
    for(const row of previous){
      const next=current.find(r=>r.surface===row.surface&&r.id===row.id);need(next,'Missing material layer');
      if(row.surface!==side){need(await hashJSON(row)===await hashJSON(next),'Unmapped material drift');continue;}
      const delta=next.installedVolumeM3-row.installedVolumeM3;
      need(near(delta,expectedDelta*row.thicknessM),'Independent material volume delta mismatch');
      const procurementDelta=next.procurementVolumeM3===null?null:next.procurementVolumeM3-row.procurementVolumeM3;
      if(procurementDelta!==null)need(near(procurementDelta,delta*(1+row.wasteFraction)),'Procurement delta mismatch');
      materialDelta.push({layerId:row.id,materialId:row.materialId,unit:'m3',installedVolumeDelta:delta,procurementVolumeDelta:procurementDelta,amountDelta:next.amount===null?null:next.amount-row.amount});
    }
  }
  const files=[];
  for(const [label,p,basis,result] of [['before',project,finish,before],['after',candidate.candidate,updated,after]]){
    const inputSHA256=await hashJSON({project:p,...basis}),sheets=createProductionSheets(result,{projectName:p.name,discipline:'interiors',taskId,revision:p.revision,inputSHA256});
    for(const file of productionSheetFiles(sheets,label))files.push({...file,sha256:await sha256(file.content),projectSHA256:await hashJSON(p),inputSHA256});
  }
  validateFileNames(files);
  return {candidate:candidate.candidate,baseSHA256:candidate.baseSHA256,candidateSHA256:candidate.candidateSHA256,openingEdit:candidate.edit,mapping:{...mapping,source},beforeBasis:finish,afterBasis:updated,before,after,delta:{spaceId,surface:side,unit:'m2',beforeNetArea:face.netAreaM2,afterNetArea:newRoom[side].netAreaM2,netAreaDelta:actualDelta,independentAreaDelta:expectedDelta,faceAmountDelta:afterFaceAmount===null?null:afterFaceAmount-beforeFaceAmount,materialDelta},files,requiresReview:true,engineeringApproved:false,readyForConstruction:false,scope:'One declared coplanar rectangular finish exclusion; no inferred opposite room, slab support, firestop, installed assembly or construction approval. Face and material price alternatives must not be added.'};
}
