import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createDesignProduction,createProductionTask,createProductionDelivery} from '../../../../dist/core/design-production.js';
import {readBCFArchive} from '../../../../dist/core/bim-exchange.js';
import {hashJSON} from '../../../../dist/core/production-data.js';
import {listHorizontalFinishRooms} from '../../../../dist/core/interiors/room-horizontal-finishes.js';
import {emptyHorizontalFinishInput} from '../../../../dist/core/interiors/horizontal-finish-production.js';
const [early,late,input,destination]=process.argv.slice(2);
const basis=JSON.parse(await fs.readFile(input));
await fs.mkdir(destination,{recursive:true});
const outputs=[];
for(const model of [early,late]){
  const project=JSON.parse(await fs.readFile(model)),digest=await hashJSON(project);
  const w=createDesignProduction({project});
  const task=createProductionTask('interiors.finishes',{taskId:'clinic-ceiling',project});
  const available=listHorizontalFinishRooms(project).map(r=>r.id);
  assert.ok(available.includes(basis.nativeRoomId));if(outputs.length)assert.deepEqual(available,[basis.nativeRoomId]);
  task.spaceIds=[basis.nativeRoomId];task.input=emptyHorizontalFinishInput(project,digest,basis.nativeRoomId);
  const settings=task.input.horizontalFinish;settings.currency='USD';
  const source='建筑原件 IFC '+basis.sources['architectural.ifc'];
  const ceilingOffset=basis.ceilingZRangeM[0]-basis.floorBaseM;
  const [selection]=settings.selections;
  Object.assign(selection,{requiredClearHeightM:basis.handoverUsableHeightMM/1000,clearHeightSource:'交付 COBie 的 UsableHeight，仅作与模型的比较基准',
    floor:{offsetM:0,elevationSource:'IfcSpace 基底基准，成品楼地面标高待测',measurementSource:source,finishSource:'楼地面材料和做法待查',exclusions:[],rate:null},
    ceiling:{offsetM:ceilingOffset,elevationSource:'IfcCovering 下表面相对本房间基底',measurementSource:source,finishSource:basis.ceilingGuid,exclusions:[],rate:null}});
  task.input.materialLayers={floor:null,ceiling:basis.layersFromLowerFace.map((layer,i)=>({id:'ceiling-'+i,materialId:i?'DEFAULT':'ACT-600',thicknessM:layer.thicknessM,wasteFraction:null,
    source:basis.ceilingGuid+' / '+layer.material,rate:null}))};
  w.tasks.push(task);
  const packet=await createProductionDelivery(w),execution=packet.report.tasks[0];
  assert.equal(execution.status,'calculated');assert.equal(execution.association,'current-reference');
  const result=execution.result,mat=result.results.materialTakeoff;
  assert.equal(mat.selectedMaterialTotal,null);assert.equal(mat.projectSHA256,digest);
  assert.deepEqual(mat.missingAssemblies,[{spaceId:basis.nativeRoomId,levelId:'L01',surface:'floor'}]);
  for(const [i,row] of mat.lines.entries()){
    assert.ok(Math.abs(row.installedVolumeM3-basis.layersFromLowerFace[i].netVolumeM3)<1e-8);
    assert.equal(row.procurementVolumeM3,null);assert.equal(row.amount,null);
  }
  assert.ok(Math.abs(mat.lines.reduce((sum,v)=>sum+v.installedVolumeM3,0)-basis.geometryVolumeM3)<1e-8);
  const zip=await readBCFArchive(packet.bytes);assert.ok(zip.has('tasks/clinic-ceiling/tables/horizontal-finish-materials.csv'));
  const name='r'+project.revision;
  await fs.writeFile(path.join(destination,name+'.zip'),packet.bytes);
  await fs.writeFile(path.join(destination,name+'-input.json'),JSON.stringify(task.input,null,2)+'\n');
  await fs.writeFile(path.join(destination,name+'-materials.json'),JSON.stringify(mat,null,2)+'\n');
  outputs.push({revision:project.revision,projectId:project.id,projectSHA256:digest,materials:mat.lines.map(v=>v.installedVolumeM3),selectedMaterialTotal:null,deliveredSheets:packet.sheets.length});
}
assert.equal(outputs[0].projectId,outputs[1].projectId);assert.notEqual(outputs[0].projectSHA256,outputs[1].projectSHA256);
assert.deepEqual(outputs[0].materials,outputs[1].materials);
await fs.writeFile(path.join(destination,'production-receipt.json'),JSON.stringify(outputs,null,2)+'\n');
