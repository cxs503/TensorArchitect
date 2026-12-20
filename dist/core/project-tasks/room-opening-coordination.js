/** Optional production-delivery supplement. Existing task results and the
 * normalized BIM are the only sources of schedule and model identity. */
import {hashJSON,plain,json,checkJSON} from '../production-data.js';
import {listBimObjects} from '../bim-model.js';
import {isQuantityReviewOnly} from '../bim-schema.js';
import {isSolverExcludedSourceCandidate} from '../structural-design.js';
import {buildRoomOpeningDelivery} from '../hvac/room-opening-delivery.js';
import {buildBuildingReview} from '../structural/building-review.js';

function requireMatch(ok,reason){
  if(!ok)throw new RangeError('Room coordination: '+reason);
}
const near=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=1e-8;
const index=(rows,key='id')=>new Map(rows.map(x=>[x[key],x]));

/** Export only from createProductionDelivery, after executing current tasks.
 * Review geometry stays separate from the estimate and from engineering signoff.
 * A structural packet is optional. Without it, include an inventory only. */
export async function addRoomCoordination(w,report,request,add,rawApertures){
  plain(request,['expectedWorkspaceSHA256','scheduleTaskId','mechanical','structuralPacket'],'room coordination');
  requireMatch(w.project&&report.workspaceSHA256===request.expectedWorkspaceSHA256,'missing project or stale workspace');
  const task=report.tasks.find(t=>t.id===request.scheduleTaskId);
  const source=w.tasks.find(t=>t.id===request.scheduleTaskId);
  requireMatch(task?.toolId==='architecture.schedules'&&task.status==='calculated'&&
    source.bindings.some(b=>b.source.kind==='project'&&b.targetPath.length===1&&b.targetPath[0]==='project'),
    'current project-bound architecture.schedules required');
  const p=w.project,schedule=task.result.results,modelSHA256=await hashJSON(p);
  requireMatch(schedule.projectId===p.id&&schedule.projectRevision===p.revision&&
    schedule.projectKey===report.projectKey&&await hashJSON(task.input.project)===modelSHA256,'foreign schedule');
  const fields=request.mechanical;
  plain(fields,['expectedProjectSHA256','sourceRevision','condition','rooms'],'mechanical');
  const mep=await buildRoomOpeningDelivery({...fields,project:p});
  const structure=await buildBuildingReview(w,request.structuralPacket===undefined?{}:request.structuralPacket);
  requireMatch(structure.project.sha256===modelSHA256&&mep.association.projectSHA256===modelSHA256,
    'different model digests');
  const original=index(rawApertures);
  const assigned=index(p.bim.assignments,'objectId'),types=index(p.bim.types);
  const spaces=index(schedule.rooms),openings=index(schedule.openings);
  const structuralSpaces=index(structure.rooms,'roomId'),structuralOpenings=index(structure.openings,'objectId');
  const models=index(listBimObjects(p)),hosts=index(structure.structuralObjects,'objectId');
  const provisional=id=>{
    const o=models.get(id);
    requireMatch(o,'missing model object '+id);
    return isQuantityReviewOnly(o)||isSolverExcludedSourceCandidate(o);
  };
  const rooms=mep.rooms.map(room=>{
    const {spaceId,levelId,areaM2}=room,arch=spaces.get(spaceId),physical=structuralSpaces.get(spaceId);
    requireMatch(arch?.levelId===levelId&&physical?.levelId===levelId&&near(arch.areaM2,areaM2),'room geometry '+spaceId);
    const ids=[spaceId,...room.walls.map(w=>w.wallId)];
    const apertures=[...room.windows,...room.doors].map(a=>{
      const {openingId,wallId,kind,widthM,heightM,offsetM}=a;
      // Normalization may fill editor defaults. Do not treat them as measured input.
      const raw=original.get(openingId),type=types.get(assigned.get(openingId)?.typeId??raw?.typeId);
      requireMatch(raw&&((raw.width!=null&&raw.height!=null)||
        (type?.parameters?.width!=null&&type?.parameters?.height!=null)),'missing source dimensions '+openingId);
      const entry=openings.get(openingId),cut=structuralOpenings.get(openingId),host=hosts.get(wallId);
      requireMatch(entry?.levelId===levelId&&entry.kind===kind&&cut?.hostId===wallId&&
        cut.levelId===levelId&&host?.levelId===levelId&&host.openingIds.includes(openingId)&&
        cut.category===kind&&near(entry.widthM,widthM)&&near(cut.widthM,widthM)&&
        near(entry.heightM,heightM)&&near(cut.heightM,heightM)&&near(cut.offsetM,offsetM),
        'schedule, HVAC or structural opening mismatch '+openingId);
      ids.push(openingId);
      return {openingId,wallId,kind,widthM,heightM,offsetM,segmentM:a.segmentM,
        hostDependencySHA256:host.dependencySHA256,meshMatched:cut.meshMatched,
        lintelVerified:cut.lintelVerified,reviewOnChange:cut.reviewOnChange};
    });
    const reviewOnlyIds=ids.filter(provisional);
    requireMatch(!reviewOnlyIds.length||room.geometryStatus==='provisional','review-only geometry cannot be confirmed');
    return {spaceId,levelId,areaM2,apertures,reviewOnlyIds,geometryStatus:room.geometryStatus,
      wallBinding:room.wallBinding,loadTransferVerified:physical.loadTransferVerified,
      mechanicalDependencySHA256:room.dependencySHA256,mechanicalIssueCount:room.issues.length,
      sensibleW:room.sensibleW,requiredFlowM3S:room.requiredFlowM3S};
  });
  const binding={format:'tensorarchitect-room-opening-coordination/1',stage:'review-only',
    projectId:p.id,projectRevision:p.revision,projectSHA256:modelSHA256,
    workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),
    scheduleTaskId:task.id,scheduleInputSHA256:task.inputSHA256,scheduleResultSHA256:task.resultSHA256,
    mechanicalInputSHA256:mep.association.inputSHA256,structuralReviewSHA256:structure.reviewSHA256,
    structuralStage:structure.stage,coverage:structure.coverage,rooms,
    wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false};
  checkJSON(binding);
  const prefix='room-coordination/';
  add(prefix+'request.json',json(request));
  add(prefix+'index.json',json(binding));
  add(prefix+'structure.json',json(structure));
  add(prefix+'mechanical.json',mep.calculationJSON);
  add(prefix+'equipment.csv',mep.equipmentCSV,'text/csv');
  mep.sheets.forEach((s,i)=>{
    requireMatch(s.spaceId===rooms[i].spaceId&&s.levelId===rooms[i].levelId,'sheet association');
    const folder=prefix+'room-'+(i+1)+'/';
    add(folder+'plan.svg',s.planSVG,'image/svg+xml');
    add(folder+'system.svg',s.systemSVG,'image/svg+xml');
  });
  return binding;
}
