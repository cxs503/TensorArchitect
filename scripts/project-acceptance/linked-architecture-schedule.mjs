/** Prepare an existing production task from an explicitly pinned current BIM.
 * Geometry only; absent design conditions remain absent. No model or review write. */
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {listBimObjects} from '../../dist/core/bim-model.js';
import {createProductionTask} from '../../dist/core/design-production.js';
import {sha256} from '../../dist/core/production-data.js';
export async function createLinkedArchitectureSchedule(project,{expectedModelSHA256,taskId,basis,roomData=[],openingData=[]}={}){
  const p=normalizeBuildingProject(project);
  if(!/^[a-f0-9]{64}$/.test(expectedModelSHA256??'')||await sha256(JSON.stringify(p))!==expectedModelSHA256)throw new Error('Current model SHA256 mismatch');
  if(!p.bim)throw new Error('Editable BIM required');
  if(typeof taskId!=='string'||!taskId.trim()||typeof basis?.source!=='string'||!basis.source.trim()||!['provisional','confirmed'].includes(basis.status))throw new Error('Explicit task identity and basis required');
  const objects=listBimObjects(p).filter(o=>o.phase!=='demolished'),spaces=objects.filter(o=>o.category==='space'),openings=objects.filter(o=>['door','window'].includes(o.category));
  if(!spaces.length&&!openings.length)throw new Error('No active architectural schedule objects');
  for(const [data,scope] of [[roomData,spaces],[openingData,openings]]){
    if(!Array.isArray(data)||new Set(data.map(r=>r?.objectId)).size!==data.length||data.some(r=>!scope.some(o=>o.id===r?.objectId)))throw new Error('Duplicate or foreign condition object');
  }
  const task=createProductionTask('architecture.schedules',{taskId,project:p});
  task.basis=structuredClone(basis);
  task.input={basis:{source:basis.source},units:'m',project:null,roomData:structuredClone(roomData),openingData:structuredClone(openingData)};
  task.objectIds=openings.map(o=>o.id);task.spaceIds=spaces.map(o=>o.id);
  return task;
}
