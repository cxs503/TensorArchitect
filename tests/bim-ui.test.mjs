import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createBimHistory, defaultBimElement, parseBimGeometryForm, bimPropertyValue} from '../dist/bim-ui.js';
import {createBimProject, createBimDemoProject, applyBimCommands, bimQuantities} from '../dist/core/bim-model.js';
import {createBuildingProject, normalizeBuildingProject, saveBuildingVersion, restoreBuildingVersion} from '../dist/core/building-project.js';
import {openBuildingLibrary} from '../dist/core/building-library.js';
import {BuildingSession} from '../dist/core/building-session.js';

test('BIM whole-document undo and redo preserve geometry, assignments and prices with monotonic revisions', () => {
  const project = createBimDemoProject(), history = createBimHistory(project);
  const element = project.bim.elements[0], material = project.bim.materials[0];
  const next = applyBimCommands(project, [
    {op:'update',collection:'elements',id:element.id,changes:{name:'修改后的结构构件'}},
    {op:'update',collection:'materials',id:material.id,changes:{unitCost:1234}},
  ]);
  const applied = history.replace(next);
  assert.equal(history.canUndo, true);
  assert.equal(applied.bim.materials[0].unitCost, 1234);
  const undone = history.undo();
  assert.ok(undone.revision > applied.revision);
  assert.deepEqual(undone.bim, project.bim);
  assert.equal(history.canRedo, true);
  const redone = history.redo();
  assert.ok(redone.revision > undone.revision);
  assert.deepEqual(redone.bim, next.bim);
  assert.equal(history.canRedo, false);
  assert.notEqual(redone.bim.elements, history.project.bim.elements, 'callers cannot mutate history internals');
});

test('invalid atomic edits do not alter current BIM or consume undo; new edits invalidate redo', () => {
  const project = createBimDemoProject(), history = createBimHistory(project);
  const invalid = structuredClone(project);invalid.bim.elements[0].geometry.width = -2;
  assert.throws(() => history.replace(invalid));
  assert.equal(history.canUndo, false);
  assert.deepEqual(history.project, project);
  history.replace({...project,name:'第一轮'});history.undo();
  history.replace({...history.project,name:'第二轮'});
  assert.equal(history.canRedo, false);
  assert.equal(history.project.name, '第二轮');
});

test('all user-visible new-element categories produce canonical geometry and stable IDs', () => {
  const project = createBimProject();
  for (const category of ['column','beam','foundation','pipe','duct','cabletray','equipment','railing','furniture','slab','roof']) {
    const element = defaultBimElement(project,category,{id:'test-'+category});
    const next = applyBimCommands(project,[{op:'add',collection:'elements',value:element}]);
    assert.equal(next.bim.elements[0].id,'test-'+category);
    assert.ok(bimQuantities(next).rows.find(value=>value.id===element.id).netVolume > 0, category+' has a physical quantity');
  }
  assert.throws(()=>defaultBimElement(project,'wall'),/建筑工作台/);
});

test('geometry form supports decimal rotation, tilted hollow members and concave profiles with holes', () => {
  const box = parseBimGeometryForm({geometryKind:'box',x:'1.25',y:'2',z:'-.2',width:'.4',depth:'.6',height:'3.2',rotation:'37.5'});
  assert.deepEqual(box,{kind:'box',x:1.25,y:2,z:-.2,width:.4,depth:.6,height:3.2,rotation:37.5});
  const segment = parseBimGeometryForm({geometryKind:'segment',sx:'1',sy:'2',sz:'3',ex:'4',ey:'6',ez:'7',section:'circle',diameter:'.5',wallThickness:'.02'});
  assert.deepEqual(segment.start,[1,2,3]);assert.deepEqual(segment.end,[4,6,7]);assert.equal(segment.wallThickness,.02);
  const extrusion = parseBimGeometryForm({geometryKind:'extrusion',profile:'0,0\n6,0\n6,3\n3,3\n3,6\n0,6',holes:'1,1\n2,1\n2,2\n1,2',extrusionZ:'1',extrusionHeight:'.3'});
  assert.equal(extrusion.profile.length,6);assert.equal(extrusion.holes.length,1);
  assert.throws(()=>parseBimGeometryForm({geometryKind:'box',x:''}),/不能为空/);
  assert.throws(()=>parseBimGeometryForm({geometryKind:'extrusion',profile:'1,2,3',extrusionZ:'0',extrusionHeight:'1'}),/两个坐标/);
});

test('typed property form distinguishes zero, false and unknown text rather than coercing them', () => {
  assert.equal(bimPropertyValue('number','0'),0);
  assert.equal(bimPropertyValue('boolean','false'),false);
  assert.equal(bimPropertyValue('boolean','是'),true);
  assert.equal(bimPropertyValue('text','0'), '0');
  assert.throws(()=>bimPropertyValue('number',''),/不能为空/);
  assert.throws(()=>bimPropertyValue('boolean','maybe'),/布尔/);
});

test('BIM undo/redo commits survive the real shared project library and retain prior immutable revisions', async t => {
  const library = await openBuildingLibrary({indexedDB:new IDBFactory(),name:'bim-ui-session'});t.after(()=>library.close());
  const project=createBimDemoProject(),record=await library.create(project),session=new BuildingSession(library),history=createBimHistory(project);
  session.attach(record);
  const element=project.bim.elements[0];
  session.enqueue(history.replace(applyBimCommands(project,[{op:'update',collection:'elements',id:element.id,changes:{description:'结构协调确认'}}])));
  await session.flush();
  session.enqueue(history.undo());await session.flush();
  session.enqueue(history.redo());await session.flush();
  const reopened=await library.get(record.id);
  assert.equal(reopened.project.bim.elements[0].description,'结构协调确认');
  assert.equal(reopened.revision,4);
  assert.deepEqual((await library.getRevision(record.id,1)).project,project);
  assert.deepEqual((await library.getRevision(record.id,3)).project.bim,project.bim);
});

test('cross-tab BIM edits keep the second input dirty and can be forked without overwriting the winner', async t => {
  const library=await openBuildingLibrary({indexedDB:new IDBFactory(),name:'bim-ui-conflict'});t.after(()=>library.close());
  const project=createBimDemoProject(),record=await library.create(project),a=new BuildingSession(library),b=new BuildingSession(library);
  a.attach(record);b.attach(record);
  a.enqueue({...project,name:'第一标签确认版'});await a.flush();
  b.enqueue({...project,name:'第二标签保留输入'});await assert.rejects(b.flush(),error=>error.code==='REVISION_CONFLICT');
  assert.equal(b.status.dirty,true);assert.equal(b.pending.project.name,'第二标签保留输入');
  const copy=await b.fork(b.pending.project);
  assert.notEqual(copy.id,record.id);
  assert.equal((await library.get(record.id)).project.name,'第一标签确认版');
  assert.equal((await library.get(copy.id)).project.name,'第二标签保留输入');
});

test('a legacy project remains schema 1 until BIM activation and can be held by the same history', () => {
  const original=createBuildingProject(),history=createBimHistory(original);
  assert.equal(history.project.schemaVersion,1);assert.equal('bim' in history.project,false);
  const saved=saveBuildingVersion(original,'建筑阶段');
  assert.equal(normalizeBuildingProject(saved).versions[0].snapshot.schemaVersion,1);
  assert.equal(restoreBuildingVersion(saved,saved.versions[0].id).schemaVersion,1);
});
