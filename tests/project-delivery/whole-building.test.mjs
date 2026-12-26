import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createDesignProduction,createProductionTask,createProductionDelivery} from '../../dist/core/design-production.js';
import {createProductionController,createProductionProjectStore,attachProductionProjectModel,exportCurrentProjectProduction} from '../../dist/design-production-ui.js';
import {openBuildingLibrary} from '../../dist/core/building-library.js';
import {openPlatformProjectLibrary} from '../../dist/core/platform-project.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {createDesignArchive,readBCFArchive} from '../../dist/core/bim-exchange.js';
import {sha256,utf8} from '../../dist/core/production-data.js';
import {runWholeBuildingStatic} from '../../dist/core/structural/whole-building-static.js';

// Rebuild both file inventories. A corrupt schedule must still fail semantic replay.
async function replaceSchedule(bytes) {
  const members=await readBCFArchive(bytes);
  const read=name=>JSON.parse(new TextDecoder().decode(members.get(name)));
  const path='whole-building/balance.csv', index=read('delivery-index.json'), manifest=read('manifest.json');
  members.set(path,utf8.encode('wrong-reaction\n'));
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
    await assert.rejects(receiveStageDelivery(await replaceSchedule(result.bytes)),/复算文件不一致/);
    await assert.rejects(createProductionDelivery(controller.state().workspace,options),/项目基线/);
    await assert.rejects(createProductionDelivery(controller.state().workspace,{...options,projectBaseline:result.projectBaseline,
      expectedWholeBuildingReportSHA256:'0'.repeat(64)}),/冻结模型或预览/);
  } finally {
    building.close();
    platform.close();
  }
}
