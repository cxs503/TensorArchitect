import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {openBuildingLibrary} from '../../dist/core/building-library.js';
import {openPlatformProjectLibrary} from '../../dist/core/platform-project.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {createDesignProduction, createProductionExample, createProductionTask, createProductionDelivery, normalizeDesignProduction} from '../../dist/core/design-production.js';
import {CROSS_SERVICE_TOOL, crossServiceObjectIds} from '../../dist/core/project-tasks/cross-service-production.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {buildDrawingRegister, drawingRegisterHTML} from '../../dist/core/project-delivery/drawing-register.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {hashJSON, sha256, utf8, json} from '../../dist/core/production-data.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';

async function stage(t, withModel = true, example = null) {
  const indexedDB = new IDBFactory();
  const building = await openBuildingLibrary({indexedDB}), library = await openPlatformProjectLibrary({indexedDB});
  t.after(() => { building.close(); library.close(); });
  let source = example?.project ?? null;
  if (withModel && !source) {
    const p = createBimDemoProject();
    source = applyAuthoringCommands(p, p.levels.map((level,i) => ({op:'add', collection:'rooms', value:{
      id:'ROOM-'+i, name:'会议室', levelId:level.id, profile:[[0,0],[6,0],[6,4],[0,4]],
    }})));
  }
  const buildingRecord = withModel ? await building.create(source) : null;
  const platformProject = withModel
    ? await library.ensureProjectForAlias({kind:'building', id:buildingRecord.id, scope:'local'}, {name:'双层办公楼阶段出图回归'})
    : await library.create({name:'单专业设备计算'});
  const project = buildingRecord?.project ?? null;
  const input = createDesignProduction({project, name:platformProject.name});
  input.tasks = [createProductionTask('plumbing.pump-input-power', {taskId:'pump', example:true})];
  if (project) {
    const architecture = createProductionTask('architecture.schedules', {taskId:'levels', project, example:true});
    const services = createProductionTask(CROSS_SERVICE_TOOL, {taskId:'service', project, example:true});
    services.objectIds = crossServiceObjectIds(project);
    services.input.expectedProjectSHA256 = await hashJSON(project);
    input.tasks.push(architecture, services, createProductionTask('plumbing.pump-input-power', {taskId:'key', project, example:true}));
  } else input.requiredDisciplines = ['plumbing'];
  const workspace = normalizeDesignProduction(example ?? input);
  const payload = {format:'tensorarchitect-production-session', schemaVersion:1, workspace, editTexts:{}, synthetic:true};
  const productionRecord = await library.saveWorkspace(platformProject.id, 'production', payload, {expectedRevision:0, source:{page:'design-production',format:payload.format}});
  const baseline = await captureProductionBaseline({workspace, platformProject, buildingRecord, selectedBuildingId:buildingRecord?.id ?? null, productionRecord});
  const packet = await createProductionDelivery(workspace, {projectBaseline:baseline, createdAt:'2026-12-26T00:00:00Z'});
  const contents = new Map(packet.files.map(f => [f.name, f.content]));
  return {packet, args:{workspace, baseline, report:packet.report, sheets:packet.sheets, contents}};
}

test('ten disciplines retain actual A3, per-level references and diagnostic modelspace drawings separately', async t => {
  const {args, packet} = await stage(t);
  const register = await buildDrawingRegister(args), summary = register.summary;
  assert.deepEqual(packet.deliveryIndex.drawingRegister, register);
  const receipt = await receiveStageDelivery(packet.bytes, {expectedSHA256:packet.zipSHA256});
  assert.deepEqual(receipt.drawingRegister, {reconstructed:true, ...summary});
  assert.equal(register.modelSHA256, args.baseline.model.sha256);
  assert.equal(summary.disciplineCount, 10);
  assert.equal(summary.deliverableCount, 33);
  assert.equal(summary.taskDrawingCount, packet.sheets.length);
  assert.equal(summary.referenceDrawingCount, JSON.parse(args.contents.get('bim-and-coordination/discipline-drawing-index.json')).sheets.length);
  assert.ok(summary.referenceDrawingCount > 0);
  assert.equal(summary.modelspaceDrawingCount, 2);
  assert.equal(summary.coordinationDrawingCount, 8);
  assert.equal(summary.coordinationRoomDrawingCount, 2);
  assert.equal(summary.omittedCoordinationViewCount, 0);
  assert.equal(summary.sourceIFCCount, 1);
  assert.equal(register.coordination.thirdPartyReadback, false);
  assert.equal(register.coordination.scope, 'coordination-only');
  const room = register.coordination.sheets.find(p => p.kind === 'room-plan');
  for (const path of [register.coordination.sourceIFC, room.dxf, room.svg]) {
    const changed = await repack(packet, files => files.set(path, files.get(path) + ' '));
    await assert.rejects(receiveStageDelivery(changed), /实物内容/);
  }
  assert.equal(summary.modelspaceDrawingCount, packet.manifest.modelspacePlanCount);
  for (const key of ['currentDrawingCount','independentDrawingCount','diagnosticDrawingCount','keyOnlyDrawingCount']) assert.ok(summary[key] > 0, key);
  assert.equal(summary.currentDrawingCount + summary.independentDrawingCount + summary.diagnosticDrawingCount + summary.keyOnlyDrawingCount, packet.sheets.length);
  const family = id => register.disciplines.flatMap(d => d.deliverables).find(f => f.id === id);
  assert.deepEqual(family('architecture-geometry').taskIds, ['levels']);
  assert.equal(family('architecture-geometry').status, 'partial');
  assert.equal(family('plumbing-network').status, 'missing');
  assert.equal(family('structure-drawings').status, 'reference-only');
  assert.equal(family('structure-static').status, 'missing');
  assert.equal(summary.dwgCount, 0);
  assert.equal(register.readyForConstruction, false);
  assert.match(drawingRegisterHTML(register), /模型空间图 2 张/);
  assert.doesNotMatch(drawingRegisterHTML(register, {links:false}), /<a\b/);

  const reference = register.disciplines.flatMap(d => d.references)[0];
  const modelspace = register.disciplines.flatMap(d => d.tasks).flatMap(job => job.modelspace)[0];
  for (const file of [reference.dxf, modelspace.dxf]) {
    const contents = new Map(args.contents);
    contents.delete(file);
    await assert.rejects(buildDrawingRegister({...args, contents}), /缺少文件/);
  }
  const withoutSheet = new Map(args.contents), [first, ...remaining] = args.sheets;
  withoutSheet.delete(first.dxf);
  withoutSheet.delete(first.svg);
  await assert.rejects(buildDrawingRegister({...args, contents:withoutSheet, sheets:remaining}), /图纸缺失/);
  const stale = structuredClone(args.baseline);
  stale.model.sha256 = '0'.repeat(64);
  await assert.rejects(buildDrawingRegister({...args, baseline:stale}), /模型摘要/);
});

// Replace a drawing and regenerate both public inventories as an internally
// consistent but wrong delivery. Version marks in the replaced sheet survive.
async function repack(packet, modify) {
  const files = new Map(packet.files.map(f => [f.name, f.content]));
  const manifest = JSON.parse(files.get('manifest.json'));
  const index = JSON.parse(files.get('delivery-index.json'));
  modify(files, index, manifest);
  async function refresh(rows) {
    const kept = rows.filter(row => files.has(row.name));
    for (const row of kept) {
      const content = files.get(row.name);
      const bytes = typeof content === 'string' ? utf8.encode(content) : content;
      Object.assign(row, {bytes:bytes.length, sha256:await sha256(bytes)});
    }
    return kept;
  }
  index.models = await refresh(index.models);
  index.files = await refresh(index.files);
  files.set('delivery-index.json', json(index));
  manifest.files = await refresh(manifest.files);
  files.set('manifest.json', json(manifest));
  return createDesignArchive([...files].map(([name,content]) => ({name,content})));
}

test('stage receiver catches changed DXF and SVG bodies despite intact labels, hashes recomputed and matching sheet counts', async t => {
  const {packet, args} = await stage(t, false);
  const register = await buildDrawingRegister(args);
  assert.equal(register.modelSHA256, null);
  assert.equal(register.coordination, null);
  assert.equal(register.summary.coordinationDrawingCount, 0);
  assert.equal(register.summary.sourceIFCCount, 0);
  assert.equal(register.summary.disciplineCount, 1);
  assert.equal(register.summary.deliverableCount, 3);
  assert.equal(register.summary.missingDeliverableCount, 3);
  assert.equal(register.summary.currentDrawingCount, 0);
  assert.equal(register.summary.independentDrawingCount, packet.sheets.length);
  const bad = new Map(args.contents);
  bad.set('drawings/plumbing/renamed.dwg', bad.get(packet.sheets[0].dxf));
  await assert.rejects(buildDrawingRegister({...args, contents:bad}), /未登记文件|DWG/);
  assert.deepEqual(packet.deliveryIndex.drawingRegister, register);
  assert.equal(packet.manifest.drawingRegisterVersion, 1);
  await receiveStageDelivery(packet.bytes, {expectedSHA256:packet.zipSHA256});
  const sheet = packet.sheets[0];
  const dxf = await repack(packet, files => files.set(sheet.dxf, files.get(sheet.dxf).replace('\nLINE\n', '\nPOINT\n')));
  const svg = await repack(packet, files => files.set(sheet.svg, files.get(sheet.svg).replace('<line x1="10"', '<line x1="80"')));
  for (const swapped of [dxf, svg]) await assert.rejects(receiveStageDelivery(swapped), /实物内容/);
});

test('removing the entire sheet pair and reconciling both inventories cannot erase a required output', async t => {
  const {packet} = await stage(t, false);
  const removed = await repack(packet, (files,index,manifest) => {
    const sheets = JSON.parse(files.get('drawing-index.json'));
    const missing = sheets.pop();
    files.delete(missing.svg);
    files.delete(missing.dxf);
    files.set('drawing-index.json', json(sheets));
    index.tasks[0].drawings.pop();
    index.cad.drawingCount--;
    manifest.drawingCount--;
    index.drawingRegister.disciplines[0].tasks[0].drawings.pop();
    index.drawingRegister.summary.taskDrawingCount--;
    index.drawingRegister.summary.independentDrawingCount--;
  });
  await assert.rejects(receiveStageDelivery(removed), /图纸缺失/);
  const forged = await repack(packet, (files,index) => { index.drawingRegister.readyForConstruction = true; });
  await assert.rejects(receiveStageDelivery(forged), /全专业图纸清单/);
  const missing = await repack(packet, (files,index) => { delete index.drawingRegister; });
  await assert.rejects(receiveStageDelivery(missing), /全专业图纸核对目录/);
  const old = await repack(packet, (files,index,manifest) => {
    delete index.drawingRegister;
    delete manifest.drawingRegisterVersion;
  });
  const receipt = await receiveStageDelivery(old);
  assert.equal(receipt.drawingRegister, null);
  assert.equal(receipt.readyForConstruction, false);
});

test('all ten disciplines generate, archive and reconstruct their actual sheets in one frozen project', async t => {
  const {packet} = await stage(t, true, createProductionExample());
  const received = await receiveStageDelivery(packet.bytes, {expectedSHA256:packet.zipSHA256});
  const register = packet.deliveryIndex.drawingRegister;
  assert.equal(received.drawingRegister.disciplineCount, 10);
  assert.equal(received.drawingRegister.deliverableCount, 33);
  assert.equal(received.drawingRegister.taskDrawingCount, packet.sheets.length);
  assert.equal(received.drawingRegister.reconstructed, true);
  assert.ok(received.drawingRegister.independentDrawingCount > 0);
  assert.ok(received.drawingRegister.currentDrawingCount > 0);
  assert.ok(received.drawingRegister.missingDeliverableCount > 0);
  for (const discipline of register.disciplines) {
    assert.ok(discipline.tasks.some(job => job.drawings.length), discipline.id);
    for (const item of discipline.deliverables) {
      assert.ok(item.taskIds.every(id => discipline.tasks.some(task => task.id === id && task.use === 'current')));
      assert.ok(['missing', 'reference-only', 'partial'].includes(item.status));
    }
  }
  assert.equal(received.professionalReceipt, false);
  assert.equal(received.readyForConstruction, false);
  // Optional exact, synthetic export for independent receiving. No customer input.
  const capture = process.env.TA_REGISTER_CAPTURE;
  if (capture) {
    await writeFile(join(capture,'ten.zip'), packet.bytes, {flag:'wx'});
    await writeFile(join(capture,'ten-receipt.json'), JSON.stringify(received,null,2)+'\n', {flag:'wx'});
  }
});
