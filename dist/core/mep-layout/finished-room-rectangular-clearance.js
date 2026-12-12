/** Coordinate declared rectangular finished rooms with selected finite duct/tray envelopes. */
import {checkJSON,clone,plain,rows,unique,id,finite,hashJSON} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
import {checkRectangularZoneClearances} from './rectangular-zone-clearance.js';
export async function checkFinishedRoomRectangularClearance(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','finishOptions','pairs'],'finished-room coordination');
  const {project,finishOptions}=input;
  const finish=await measureRoomHorizontalFinishes(project,finishOptions);
  const rooms=new Map(finish.rooms.map(r=>[r.spaceId,r]));
  const pairs=rows(input.pairs,'room/segment pairs',100);if(!pairs.length)throw new RangeError('explicit room/segment pairs required');
  unique(pairs.map(p=>JSON.stringify([p?.spaceId,p?.segmentId])),'room/segment pairs');
  const covered=new Set(),checks=[];
  for(const p of pairs){
    plain(p,['spaceId','segmentId','geometrySource','wrappingM','wrappingSource','requiredClearanceM'],'pair');
    const r=rooms.get(id(p.spaceId,'space ID'));if(!r)throw new RangeError('selected finished room required');
    covered.add(r.spaceId);
    if(r.floor.exclusions.length||r.ceiling.exclusions.length)throw new RangeError('finish exclusions require explicit opening coordination');
    const s=project.spaces.find(s=>s.id===r.spaceId),l=project.levels.find(l=>l.id===r.levelId);
    const targetTop=r.floor.offsetM+r.requiredClearHeightM;
    if(targetTop>l.height)throw new RangeError('target headroom exceeds level; revise or explicitly resolve');
    const minLocalM=[s.x,s.y,r.floor.offsetM],requiredClearanceM=finite(p.requiredClearanceM,'required clearance',0,100);
    const base={segmentId:p.segmentId,geometrySource:p.geometrySource,wrappingM:p.wrappingM,wrappingSource:p.wrappingSource};
    for(const [kind,top,source] of [['finished',r.ceiling.offsetM,r.floor.elevationSource+'; '+r.ceiling.elevationSource],['target',targetTop,r.floor.elevationSource+'; '+r.clearHeightSource]]){
      checks.push({...base,zone:{id:'finish-'+checks.length,kind:'headroom',hostId:r.spaceId,levelId:r.levelId,minLocalM,maxLocalM:[s.x+s.width,s.y+s.depth,top],requiredClearanceM,source:kind+': '+source}});
    }
  }
  if(covered.size!==rooms.size)throw new RangeError('each selected finished room needs explicit segment coverage');
  const result=await checkRectangularZoneClearances({project,expectedProjectSHA256:finish.projectSHA256,checks});
  const coordination=pairs.map((p,i)=>{const room=rooms.get(p.spaceId);return {spaceId:p.spaceId,segmentId:p.segmentId,clearHeightM:room.clearHeightM,requiredClearHeightM:room.requiredClearHeightM,heightStatus:room.heightStatus,finishedVolume:result.checks[2*i],targetVolume:result.checks[2*i+1]};});
  return {projectId:finish.projectId,projectRevision:finish.projectRevision,projectSHA256:finish.projectSHA256,inputsSHA256:await hashJSON(input),units:'m',coordination,unselectedBaseSpaces:finish.unselectedBaseSpaces,scopeClear:coordination.every(c=>c.heightStatus==='above-target'&&c.finishedVolume.status==='clear-for-declared-envelope'&&c.targetVolume.status==='clear-for-declared-envelope'),engineeringApproved:false,readyForConstruction:false,scope:'Selected full rectangular finished-room and target headroom volumes versus selected finite rectangular duct/tray sections. Conservative box expansion; no ceiling opening, installed finish thickness, terminal, fitting, complete model coverage or regulatory approval.'};
}
