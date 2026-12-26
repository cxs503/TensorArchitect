import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createDesignProduction,createProductionTask,createProductionDelivery} from '../../dist/core/design-production.js';
import {createProductionController,createProductionProjectStore,attachProductionProjectModel,exportCurrentProjectProduction} from '../../dist/design-production-ui.js';
import {openBuildingLibrary} from '../../dist/core/building-library.js';
import {openPlatformProjectLibrary} from '../../dist/core/platform-project.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {readStageDeliveryMembers} from '../../dist/core/project-intake-archive.js';
import {reviewedCagePacket} from './rc-delivery-fixture.mjs';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {sha256,utf8} from '../../dist/core/production-data.js';
import {runWholeBuildingStatic} from '../../dist/core/structural/whole-building-static.js';

// Rebuild both file inventories. A corrupt schedule must still fail semantic replay.
async function replaceSchedule(bytes,path='whole-building/balance.csv') {
  const members=await readStageDeliveryMembers(bytes);
  const read=name=>JSON.parse(new TextDecoder().decode(members.get(name)));
  const index=read('delivery-index.json'), manifest=read('manifest.json');
  const before=new TextDecoder().decode(members.get(path));
  const changed=path.endsWith('.dxf')?before.replace('BINDING SHA256','ALTERED SHA256'):'wrong-reaction\n';
  assert.notEqual(changed,before);
  members.set(path,utf8.encode(changed));
  async function update(rows,name) {
    const row=rows.find(f=>f.name===name);
    row.bytes=members.get(name).length;
    row.sha256=await sha256(members.get(name));
  }
  await update(index.files,path);
  members.set('delivery-index.json',utf8.encode(JSON.stringify(index)));
  await update(manifest.files,path);
  await update(manifest.files,'delivery-index.json');
  members.set('manifest.json',utf8.encode(JSON.stringify(manifest)));
  return createDesignArchive([...members].map(([name,content])=>({name,content})));
}

// Called by the independent four-storey physical benchmark. Use real project
// stores, production export and ZIP receiver with no precomputed solver output.
export async function checkFourFloorDelivery(project,packet) {
  const indexedDB=new IDBFactory(), building=await openBuildingLibrary({indexedDB}), platform=await openPlatformProjectLibrary({indexedDB});
  try {
    const model=await building.create(project);
    const record=await platform.ensureProjectForAlias({kind:'building',id:model.id,scope:'local'},{name:'Four storeys'});
    const workspace=attachProductionProjectModel(createDesignProduction({name:record.name}),model,{projectId:record.id});
    workspace.tasks=['architecture.schedules','plumbing.pump-input-power'].map((id,i)=>
      createProductionTask(id,{taskId:'task-'+i,project:model.project,example:true}));
    const controller=createProductionController();
    controller.load(workspace);
    await controller.run();
    const store=createProductionProjectStore(platform,record.id);
    await store.load();
    const readCurrent=async()=>({platformProject:await platform.get(record.id),selectedBuildingId:model.id,
      buildingRecord:await building.get(model.id),productionRecord:await platform.getWorkspace(record.id,'production')});
    const preview=await runWholeBuildingStatic(workspace,packet);
    const options={wholeBuildingPacket:packet,expectedWholeBuildingReportSHA256:preview.reportSHA256};
    const result=await exportCurrentProjectProduction(controller,{saveCurrent:()=>store.save(controller.session()),readCurrent,options});
    const {wholeBuilding,drawingRegister}=result.deliveryIndex;
    assert.equal(wholeBuilding.status ?? wholeBuilding.summary.status,'whole-static-candidate');
    assert.equal(wholeBuilding.summary.coverage.analysisObjects,41);
    assert.equal(wholeBuilding.modelSHA256,model.sha256);
    assert.equal(wholeBuilding.modelSHA256,drawingRegister.modelSHA256);
    assert.equal(wholeBuilding.workspaceSHA256,drawingRegister.workspaceSHA256);
    assert.equal(drawingRegister.summary.disciplineCount,10);
    assert.equal(drawingRegister.summary.deliverableCount,33);
    assert.equal(drawingRegister.summary.dwgCount,0);
    assert.ok(result.sheets.length && drawingRegister.summary.taskDrawingCount===result.sheets.length);
    const receipt=await receiveStageDelivery(result.bytes,{expectedSHA256:result.zipSHA256});
    assert.equal(receipt.wholeBuilding.recomputed,true);
    assert.equal(receipt.wholeBuilding.reportSHA256,preview.reportSHA256);
    assert.equal(receipt.wholeBuilding.caseCount,2);
    assert.equal(receipt.drawingRegister.reconstructed,true);
    assert.equal(receipt.readyForConstruction,false);
    assert.equal(receipt.wholeBuilding.wholeBuildingVerified,false);
    const text=name=>result.files.find(f=>f.name===name).content;
    assert.match(text('delivery-index.html'),/whole-building\/calculation-book\.html/);
    assert.match(text('whole-building/calculation-book.html'),/楼层截面传力/);
    assert.match(text('whole-building/balance.csv'),/-16000/);
    assert.equal(wholeBuilding.schemaVersion,2);
    assert.equal(wholeBuilding.summary.memberReview.members,32);
    assert.equal(receipt.wholeBuilding.memberReview.endRows,128);
    assert.equal(receipt.wholeBuilding.memberReview.controlRows,768);
    assert.equal(receipt.wholeBuilding.memberReview.rcStations,null);
    assert.equal(text('whole-building/member-end-actions.csv').trim().split('\r\n').length,129);
    assert.equal(text('whole-building/member-controls.csv').trim().split('\r\n').length,769);
    await assert.rejects(receiveStageDelivery(await replaceSchedule(result.bytes,'whole-building/member-end-actions.csv')),/复算文件不一致/);
    await assert.rejects(receiveStageDelivery(await replaceSchedule(result.bytes)),/复算文件不一致/);
    await assert.rejects(createProductionDelivery(controller.state().workspace,options),/项目基线/);
    await assert.rejects(createProductionDelivery(controller.state().workspace,{...options,projectBaseline:result.projectBaseline,
      expectedWholeBuildingReportSHA256:'0'.repeat(64)}),/冻结模型或预览/);
  } finally {
    building.close();
    platform.close();
  }
}

export async function checkCageDelivery(project,packet) {
  const input=await reviewedCagePacket(project,packet,2);
  const indexedDB=new IDBFactory(),building=await openBuildingLibrary({indexedDB}),platform=await openPlatformProjectLibrary({indexedDB});
  try{
    const model=await building.create(project);
    const record=await platform.ensureProjectForAlias({kind:'building',id:model.id,scope:'local'},{name:'RC references'});
    const workspace=attachProductionProjectModel(createDesignProduction({name:record.name}),model,{projectId:record.id});
    workspace.tasks=[createProductionTask('architecture.schedules',{taskId:'arch',project:model.project,example:true})];
    const controller=createProductionController();
    controller.load(workspace);
    await controller.run();
    const store=createProductionProjectStore(platform,record.id);
    await store.load();
    const readCurrent=async()=>({platformProject:await platform.get(record.id),selectedBuildingId:model.id,
      buildingRecord:await building.get(model.id),productionRecord:await platform.getWorkspace(record.id,'production')});
    const result=await exportCurrentProjectProduction(controller,{saveCurrent:()=>store.save(controller.session()),readCurrent,
      options:{wholeBuildingPacket:input}});
    const {wholeBuilding,drawingRegister}=result.deliveryIndex;
    const {rc,hoops,cages}=wholeBuilding.summary.memberReview;
    assert.equal(rc.stations,128);
    assert.equal(rc.unproven,0);
    assert.equal(hoops.rings,432);
    assert.equal(cages.received,2);
    assert.equal(cages.unreceived,30);
    assert.equal(cages.referenceDXF,4);
    assert.equal(cages.bars,8);
    assert.equal(cages.coverage.filter(v=>v.nominalMassKg===null).length,30);
    assert.equal(result.sheets.length,drawingRegister.summary.taskDrawingCount);
    const receipt=await receiveStageDelivery(result.bytes,{expectedSHA256:result.zipSHA256});
    assert.equal(wholeBuilding.schemaVersion,3);
    assert.equal(receipt.wholeBuilding.memberReview.referenceDXF,4);
    const joints=receipt.wholeBuilding.jointReview;
    assert.ok(joints.missingJoints>0 && joints.referenceDXF>0);
    assert.equal(joints.anchorageVerified,false);
    const drawing=result.files.find(f=>f.name.startsWith('whole-building/joints/')&&f.name.endsWith('.dxf'));
    assert.ok(drawing.content.includes('BINDING SHA256 '+joints.reviewSHA256));
    const actionPath='whole-building/joints/end-actions.csv';
    const actions=result.files.find(f=>f.name===actionPath);
    assert.equal(actions.mime,'text/csv');
    const [actionHeader,...actionLines]=actions.content.trim().split(/\r?\n/);
    assert.equal(actionHeader,'"sourceRevision","combinationResultSHA256","nodeId","memberId","objectId","end","status","caseId","caseModelSHA256","station","xM","N_N","Vy_N","Vz_N","T_Nm","My_Nm","Mz_Nm","equilibriumWitness","bindingSHA256","actionSHA256"');
    assert.equal(actionLines.length,64);
    const actionRows=JSON.parse(result.files.find(f=>f.name==='whole-building/joints/review.json').content).endActions;
    assert.equal(actionRows.filter(r=>r.status==='signed-end-action-reference').length,8);
    assert.ok(actionRows.some(r=>r.status==='missing-geometry'));
    assert.match(result.files.find(f=>f.name==='whole-building/calculation-book.html').content,/href="joints\/end-actions\.csv"/);
    for (const name of ['whole-building/joints/pairs.csv',actionPath,drawing.name])
      await assert.rejects(receiveStageDelivery(await replaceSchedule(result.bytes,name)),/复算文件不一致/);
    assert.equal(receipt.wholeBuilding.memberReview.quantityRelease,false);
    const dxf='whole-building/cages/members/member-0001/section.dxf';
    assert.ok(result.files.some(f=>f.name===dxf&&f.mime==='application/dxf'));
    assert.match(result.files.find(f=>f.name==='whole-building/calculation-book.html').content,/member-0001\/section\.dxf/);
    await assert.rejects(receiveStageDelivery(await replaceSchedule(result.bytes,dxf)),/复算文件不一致/);
    const bad=structuredClone(input);
    bad.cageReview.expectedReceiptSHA256='0'.repeat(64);
    await assert.rejects(runWholeBuildingStatic(project,bad),/Stale reviewed hoop receipt/);
    await assert.rejects(runWholeBuildingStatic(project,{...packet,cageReview:input.cageReview}),/requires a current reviewed hoop/);
    await assert.rejects(runWholeBuildingStatic(project,input,{legacyV1:true}),/requires a current reviewed hoop/);
  }finally{building.close();platform.close();}
}

// Exercise the issued ZIP, the technical receiver and the project review on
// the same bytes. Neither receiver is handed the precomputed static report.
export async function checkSkylineDelivery(project,packet) {
  const {reviewProductionDelivery}=await import('../../dist/core/project/delivery-review.js');
  const indexedDB=new IDBFactory(),building=await openBuildingLibrary({indexedDB}),platform=await openPlatformProjectLibrary({indexedDB});
  try{
    const model=await building.create(project);
    const record=await platform.ensureProjectForAlias({kind:'building',id:model.id,scope:'local'},{name:'Skyline 256'});
    const workspace=attachProductionProjectModel(createDesignProduction({name:record.name}),model,{projectId:record.id});
    workspace.tasks=[createProductionTask('architecture.schedules',{taskId:'arch',project:model.project,example:true})];
    const controller=createProductionController();
    controller.load(workspace);
    await controller.run();
    const store=createProductionProjectStore(platform,record.id);
    await store.load();
    const readCurrent=async()=>({platformProject:await platform.get(record.id),selectedBuildingId:model.id,
      buildingRecord:await building.get(model.id),productionRecord:await platform.getWorkspace(record.id,'production')});
    const result=await exportCurrentProjectProduction(controller,{saveCurrent:()=>store.save(controller.session()),readCurrent,
      options:{wholeBuildingPacket:packet}});
    const {wholeBuilding,drawingRegister}=result.deliveryIndex;
    assert.equal(wholeBuilding.schemaVersion,3);
    assert.equal(wholeBuilding.modelSHA256,model.sha256);
    assert.equal(wholeBuilding.workspaceSHA256,drawingRegister.workspaceSHA256);
    assert.match(result.files.find(f=>f.name==='whole-building/calculation-book.html').content,/Skyline 稀疏静力求解/);
    const {bytes,zipSHA256:expectedSHA256}=result;
    const receipt=await receiveStageDelivery(bytes,{expectedSHA256});
    assert.equal(receipt.verification,'matched-issued-archive');
    assert.equal(receipt.wholeBuilding.recomputed,true);
    assert.equal(receipt.wholeBuilding.reportSHA256,wholeBuilding.reportSHA256);
    assert.deepEqual(receipt.wholeBuilding.staticSolver,wholeBuilding.summary.staticSolver);
    assert.deepEqual(receipt.wholeBuilding.staticSolver.map(r=>r.id),['Base','Eccentric']);
    for(const row of receipt.wholeBuilding.staticSolver){
      assert.equal(row.method,'skyline-v1');
      assert.equal(row.frameNodes,256);
      assert.equal(row.freeDofs,1344);
    }
    assert.equal(receipt.wholeBuilding.memberReview.endRows,1524);
    assert.equal(receipt.wholeBuilding.memberReview.controlRows,9144);
    assert.equal(receipt.wholeBuilding.wholeBuildingVerified,false);
    assert.equal(receipt.drawingRegister.reconstructed,true);
    const review=await reviewProductionDelivery(bytes,{expectedSHA256,expectedProjectId:record.id});
    assert.equal(review.archiveSHA256,expectedSHA256);
    assert.equal(review.modelSHA256,model.sha256);
    assert.deepEqual(review.wholeBuilding,receipt.wholeBuilding);
    assert.deepEqual(review.drawingRegister,receipt.drawingRegister);
    for(const record of [receipt,receipt.wholeBuilding,review]){
      assert.equal(record.engineeringApproved,false);
      assert.equal(record.readyForConstruction,false);
    }
    return {bytes,receipt,review};
  }finally{building.close();platform.close();}
}
