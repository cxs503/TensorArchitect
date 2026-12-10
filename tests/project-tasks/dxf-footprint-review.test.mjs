import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import {createBuildingProject} from '../../dist/core/building-project.js';
import {openBuildingLibrary} from '../../dist/core/building-library.js';
import {openPlatformProjectLibrary} from '../../dist/core/platform-project.js';
import {createDesignProduction} from '../../dist/core/design-production.js';
import {createProductionController, createProductionProjectStore, attachProductionProjectModel, exportCurrentProjectProduction} from '../../dist/design-production-ui.js';
import {readDxfFootprintReview, stageFootprintReview, verifyCurrentIntakeSources} from '../../dist/core/project-tasks/dxf-footprint-review.js';

const directory = new URL('../../docs/work-packages/WP-007/footprint-review-20261210/', import.meta.url);
const original = fs.readFileSync(new URL('synthetic-floor.dxf', directory));
const packetBytes = fs.readFileSync(new URL('packet.json', directory));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceId = 'DOC-ORIGINAL', packetId = 'DOC-REPORT';
const projectId = 'PROJECT-FOOTPRINT', intakeId = 'INTAKE-FOOTPRINT';
const time = {createdAt: '2026-12-10T06:00:00Z'};

function appendFile(intake, id, name, bytes) {
  intake.dossier.documents.push({id, originalName: name, bytes: bytes.length, sha256: sha(bytes)});
  intake.files.push({documentId: id, bytes: Uint8Array.from(bytes)});
}
function fixture(editPacket) {
  const record = {id: intakeId, storageRevision: 1, dossier: {documents: []}, files: []};
  let bytes = packetBytes;
  if (editPacket) {
    const data = JSON.parse(packetBytes);
    editPacket(data);
    bytes = Buffer.from(JSON.stringify(data));
  }
  appendFile(record, sourceId, 'synthetic-floor.dxf', original);
  appendFile(record, packetId, 'packet.json', bytes);
  return record;
}
function stage(controller, record, readCurrent = async () => ({projectId, intake: record})) {
  return stageFootprintReview(controller, {projectId, intakeId: record.id, revision: record.storageRevision, sourceId, packetId, readCurrent});
}
const read = record => readDxfFootprintReview(record, sourceId, packetId);

test('receives the original and CLI-produced packet under the two actual intake identities', async () => {
  const record = fixture(), review = await read(record);
  assert.equal(review.input.sourceFootprint.reviewStatus, 'pending');
  assert.equal(review.netAreaM2, 6 * 3 - 1.5 * 2);
  assert.equal(review.source.sha256, sha(original));
  assert.equal(review.report.sha256, sha(packetBytes));
  assert.equal(review.name, '合成研究室');
  assert.equal(review.levelId, 'L02');
  assert.ok(review.unselected.length && review.omissions.length);
  assert.notEqual(review.input.sourceFootprint.sourceId, sourceId, 'Packet-side ID differs from the actual logged document ID');
  const controller = createProductionController();
  const added = await stage(controller, record), work = controller.state().workspace;
  assert.ok(added.added);
  const dxf = work.sources.find(s => s.intakeRef.documentId === sourceId);
  const report = work.sources.find(s => s.intakeRef.documentId === packetId);
  for (const doc of [dxf, report]) {
    assert.equal(doc.intakeRef.projectId, projectId);
    assert.equal(doc.intakeRef.intakeId, intakeId);
  }
  assert.equal(work.tasks[0].input.sourceFootprint.sourceId, dxf.id);
  assert.deepEqual(work.tasks[0].intakeSourceIds, [dxf.id, report.id]);
  assert.ok(work.tasks[0].basis.source.includes(report.id));
  assert.ok(work.tasks[0].basis.source.includes(report.sha256));
  assert.deepEqual(await stage(controller, record), {taskId: added.taskId, added: false});
  assert.deepEqual(controller.state().workspace, work);
});

const wrongEvidence = [
  ['pending status', p => {p.reviewStatus = 'approved';}],
  ['label text', p => {p.annotations.roomLabel.text = 'Different source room';}],
  ['display of the selected label', p => {p.annotations.roomLabel.hiddenOrUnresolvedDisplay = true;}],
  ['source elevation', p => {p.reviewEvidence.levelElevationM = 33;}],
  ['floor ID', p => {p.taskInput.sourceFootprint.levelId = 'OTHER-LEVEL';}],
  ['area label', p => {p.annotations.areaLabel.text = 'Area=999 m²';}],
  ['net area', p => {p.boundary.netAreaM2 = 18;}],
  ['source-unit scale', p => {p.boundary.metresPerUnit = 30;}],
  ['projection source digest', p => {p.boundary.projectionEvidence.sourceSHA256 = 'b'.repeat(64);}],
  ['annotation instance', p => {p.annotations.roomLabel.handlePath = ['36', '38'];}],
  ['boundary instance', p => {p.taskInput.sourceFootprint.boundaryHandles = ['36/FA'];}],
];
for (const [change, edit] of wrongEvidence) {
  test('candidate conflicts with its own ' + change + ' evidence even with a valid archive-file digest', async () => {
    const record = fixture(edit), controller = createProductionController(), before = controller.state().workspace;
    await assert.rejects(stage(controller, record));
    assert.deepEqual(controller.state().workspace, before);
  });
}

test('a pending report without a preparable task preserves its omissions and performs no workspace mutation', async () => {
  const record = fixture(p => {
    p.taskInput = null;
    p.issues.push({code: 'roomLabel-missing', message: 'Room label requires source review.'});
    p.annotations.roomLabel = null;
  });
  const review = await read(record);
  assert.equal(review.input, null);
  assert.equal(review.issues[0].code, 'roomLabel-missing');
  const controller = createProductionController();
  await assert.rejects(stage(controller, record));
  assert.deepEqual(controller.state().workspace.tasks, []);
  assert.deepEqual(controller.state().workspace.sources, []);
});

for (const selected of [sourceId, packetId]) {
  test('actual bytes for ' + selected + ' must exist and match the intake hash even when the length matches', async () => {
    const record = fixture(), index = record.files.findIndex(f => f.documentId === selected);
    const stored = record.files.splice(index, 1)[0];
    await assert.rejects(read(record));
    stored.bytes[3] ^= 1;
    record.files.push(stored);
    await assert.rejects(read(record));
  });
}

test('project switch, intervening edits and replacement of a packet during the second read are atomic', async () => {
  const record = fixture();
  for (const change of ['project', 'archiveRevision', 'packetBytes', 'newEditorInput']) {
    const controller = createProductionController(); let reads = 0;
    const changingRead = async () => {
      if (++reads === 1) return {projectId, intake: record};
      if (change === 'project') return {projectId: 'OTHER-PROJECT', intake: record};
      if (change === 'archiveRevision') return {projectId, intake: {...record, storageRevision: 2}};
      if (change === 'packetBytes') return {projectId, intake: fixture(p => {p.boundary.sourceOmissions.push({reason: 'new observation'});})};
      controller.edit(w => {w.name = 'Newer manual input';});
      return {projectId, intake: record};
    };
    await assert.rejects(stage(controller, record, changingRead), undefined, change);
    assert.equal(reads, 2);
    assert.deepEqual(controller.state().workspace.tasks, []);
    assert.deepEqual(controller.state().workspace.sources, []);
    if (change === 'newEditorInput') assert.equal(controller.state().workspace.name, 'Newer manual input');
  }
});

test('an existing entry using the generated source ID must retain the same project dossier and document ID', async () => {
  for (const edit of [s => {s.intakeRef.projectId = 'OTHER-PROJECT';}, s => {s.intakeRef.documentId = 'OTHER-DOCUMENT';}, s => {delete s.intakeRef;}]) {
    const record = fixture(), controller = createProductionController();
    await stage(controller, record);
    try {
      controller.edit(w => edit(w.sources[0]));
    } catch {
      // It is also valid to reject removal/retargeting when normalizing the edit.
      assert.equal(controller.state().workspace.sources[0].intakeRef.documentId, sourceId);
      continue;
    }
    const before = controller.state().workspace;
    await assert.rejects(stage(controller, record));
    assert.deepEqual(controller.state().workspace, before);
  }
});

test('verification follows referenced documents only and rejects a missing original, changed bytes or another dossier', async () => {
  const intake = fixture(), controller = createProductionController();
  await stage(controller, intake);
  const sources = controller.state().workspace.sources;
  appendFile(intake, 'OTHER', 'minutes.txt', Buffer.from('unrelated working note'));
  intake.storageRevision++;
  await verifyCurrentIntakeSources(sources, projectId, intake);
  await assert.rejects(verifyCurrentIntakeSources(sources, 'OTHER-PROJECT', intake));
  await assert.rejects(verifyCurrentIntakeSources(sources, projectId, {...intake, id: 'OTHER-DOSSIER'}));
  await assert.rejects(verifyCurrentIntakeSources(sources, projectId, null));
  const missing = structuredClone(intake);
  missing.files = missing.files.filter(f => f.documentId !== sourceId);
  await assert.rejects(verifyCurrentIntakeSources(sources, projectId, missing));
  const changed = structuredClone(intake);
  changed.files.find(f => f.documentId === packetId).bytes[3] ^= 1;
  await assert.rejects(verifyCurrentIntakeSources(sources, projectId, changed));
});

test('a saved task restores both original references and cannot use a project with the same named files', async () => {
  const record = fixture(), originalController = createProductionController();
  await stage(originalController, record);
  await originalController.run(time);
  const saved = originalController.session(), restored = createProductionController();
  restored.restore(JSON.parse(JSON.stringify(saved)));
  const work = restored.state().workspace;
  assert.deepEqual(work, originalController.state().workspace);
  assert.equal(restored.state().report, null);
  assert.deepEqual(work.tasks[0].intakeSourceIds, work.sources.map(s => s.id));
  const copiedRecord = fixture();
  await assert.rejects(verifyCurrentIntakeSources(work.sources, 'ANOTHER-PROJECT', copiedRecord));
  await assert.rejects(verifyCurrentIntakeSources(work.sources, projectId, {...copiedRecord, id: 'ANOTHER-INTAKE'}));
  const missingReport = structuredClone(saved);
  missingReport.workspace.sources.splice(1, 1);
  assert.throws(() => restored.restore(missingReport));
  assert.deepEqual(restored.state().workspace, work);
});

for (const withModel of [false, true]) {
  test('project-bound export retains pending geometry and rechecks actual files ' + (withModel ? 'with BIM' : 'without BIM'), async t => {
    const indexedDB = new IDBFactory();
    const building = await openBuildingLibrary({indexedDB}), platform = await openPlatformProjectLibrary({indexedDB});
    t.after(() => {building.close(); platform.close();});
    const model = withModel ? await building.create(createBuildingProject({name: 'Separate active BIM'})) : null;
    const project = await platform.ensureProjectForAlias({kind: 'intake', id: intakeId, scope: 'local'}, {name: 'Synthetic footprint review'});
    if (model) await platform.linkAlias(project.id, {kind: 'building', id: model.id, scope: 'local'}, {expectedRevision: project.revision});
    const intake = fixture(), controller = createProductionController();
    let w = createDesignProduction({name: project.name});
    if (model) w = attachProductionProjectModel(w, model, {projectId: project.id});
    controller.load(w);
    await stageFootprintReview(controller, {projectId: project.id, intakeId, sourceId, packetId, revision: 1,
      readCurrent: async () => ({projectId: project.id, intake})});
    const task = controller.state().workspace.tasks[0];
    assert.equal(task.projectKey, null); assert.deepEqual(task.objectIds, []); assert.deepEqual(task.spaceIds, []); assert.equal(task.input.project, null);
    if (model) assert.deepEqual(controller.state().workspace.project, model.project);
    const {report} = await controller.run(time);
    const result = report.tasks[0];
    assert.equal(result.association, 'independent');
    assert.equal(result.status, 'requires-correction');
    assert.equal(result.result.results.rooms[0].measuredAreaM2, 15);
    assert.equal(result.result.results.rooms[0].areaM2, null);
    const store = createProductionProjectStore(platform, project.id); await store.load();
    const exportWith = getIntake => exportCurrentProjectProduction(controller, {
      saveCurrent: () => store.save(controller.session()), options: time,
      readCurrent: async () => ({platformProject: await platform.get(project.id), buildingRecord: model, selectedBuildingId: model?.id ?? null,
        productionRecord: await platform.getWorkspace(project.id, 'production'), intake: getIntake()})});
    const newer = structuredClone(intake); newer.storageRevision++;
    appendFile(newer, 'UNRELATED', 'minutes.txt', Buffer.from('Unrelated file added by another tab'));
    let reads = 0;
    const delivery = await exportWith(() => ++reads === 1 ? intake : newer);
    assert.equal(reads, 2);
    assert.equal(delivery.deliveryIndex.project.id, project.id);
    assert.equal(delivery.deliveryIndex.model?.documentId ?? null, model?.id ?? null);
    assert.equal(delivery.deliveryIndex.tasks[0].status, 'requires-correction');
    for (const id of [sourceId, packetId]) {
      reads = 0;
      const gone = {...newer, files: newer.files.filter(f => f.documentId !== id)};
      await assert.rejects(exportWith(() => ++reads === 1 ? intake : gone));
      assert.equal(reads, 2);
      assert.equal(controller.state().workspace.tasks[0].id, task.id);
    }
  });
}
