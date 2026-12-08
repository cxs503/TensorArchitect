import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhotoStairProject,buildPhotoStairModel} from '../dist/core/photo-reconstruction.js';
import {normalizePhotoDrawingSettings} from '../dist/core/photo-drawing-set.js';
import {
  PHOTO_DRAWING_WORKSPACE_FORMAT,PHOTO_DRAWING_REVISION_LIMIT,
  normalizePhotoDrawingWorkspace,parsePhotoDrawingWorkspaceFile,
  capturePhotoDrawingRevision,nextPhotoDrawingSettings,editPhotoParameters,
} from '../dist/photo-reconstruction-ui.js';

const saved=(project,settings,history=[],n=1)=>capturePhotoDrawingRevision(project,settings,history,{id:'REV-'+n,createdAt:new Date(Date.UTC(2026,11,8,3,n)).toISOString()});
const workspace=(project,drawingSettings,revisions)=>({format:PHOTO_DRAWING_WORKSPACE_FORMAT,version:1,project,drawingSettings,revisions});

test('old project files open with isolated drawing settings and no inherited history',()=>{
  const p=createPhotoStairProject();p.review.constructionReady=true;
  const imported=parsePhotoDrawingWorkspaceFile(JSON.stringify(p));
  assert.equal(imported.project.id,p.id);
  assert.equal(imported.project.review.constructionReady,false);
  assert.deepEqual(imported.revisions,[]);
  assert.equal(imported.drawingSettings.revision,'R01');
  assert.deepEqual(imported.project.parameters,p.parameters);
});

test('changed dimensions create a new version and saved geometry can be restored exactly',()=>{
  const p=createPhotoStairProject(),settings=normalizePhotoDrawingSettings({revision:'R01'}),first=saved(p,settings);
  const next=editPhotoParameters(p,{totalRise:{value:4480},flightWidth:{value:1600}});
  const second=saved(next,settings,first.revisions,2);
  assert.equal(second.drawingSettings.revision,'R02');
  assert.deepEqual(second.record.changedParameters.map(p=>p.key),['totalRise','flightWidth']);
  assert.equal(second.revisions[0].project.parameters.totalRise.value,4200);
  assert.equal(second.revisions[1].project.parameters.totalRise.value,4480);
  const imported=parsePhotoDrawingWorkspaceFile(JSON.stringify(workspace(next,second.drawingSettings,second.revisions)));
  assert.equal(imported.revisions.length,2);
  const restored=imported.revisions[0];
  assert.deepEqual(buildPhotoStairModel(restored.project).bounds,buildPhotoStairModel(p).bounds);
  assert.equal(nextPhotoDrawingSettings(restored.project,restored.drawingSettings,imported.revisions).revision,'R01');
  assert.equal(imported.project.parameters.flightWidth.value,1600);
});

test('repeat exports of an unchanged snapshot do not duplicate or overwrite a saved version',()=>{
  const p=createPhotoStairProject(),first=saved(p,{}),original=JSON.stringify(first.revisions);
  const repeated=saved(p,first.drawingSettings,first.revisions,2);
  assert.equal(repeated.created,false);
  assert.equal(repeated.record.id,first.record.id);
  assert.equal(JSON.stringify(first.revisions),original);
  assert.equal(repeated.revisions.length,1);
  const changed=saved(p,{...first.drawingSettings,revisionNote:'材料说明更新'},first.revisions,3);
  assert.equal(changed.created,true);
  assert.equal(changed.drawingSettings.revision,'R02');
  assert.equal(changed.revisions[0].drawingSettings.revisionNote,first.drawingSettings.revisionNote);
});

test('version retention keeps the latest twenty immutable snapshots',()=>{
  const p=createPhotoStairProject();let history=[];
  for(let i=1;i<=25;i++)history=saved(editPhotoParameters(p,{totalRise:{value:4200+i*10}}),{},history,i).revisions;
  assert.equal(history.length,PHOTO_DRAWING_REVISION_LIMIT);
  assert.equal(history[0].id,'REV-6');
  assert.equal(history.at(-1).id,'REV-25');
  assert.equal(history[0].project.parameters.totalRise.value,4260);
  assert.equal(history.at(-1).project.parameters.totalRise.value,4450);
  assert.equal(new Set(history.map(r=>r.drawingSettings.revision)).size,20);
});

test('workspace import rejects foreign histories and duplicate revisions while recomputing differences',()=>{
  const p=createPhotoStairProject(),first=saved(p,{}),next=editPhotoParameters(p,{flightWidth:{value:1600}}),second=saved(next,{},first.revisions,2);
  const file=workspace(next,second.drawingSettings,second.revisions);
  const foreign=structuredClone(file);foreign.revisions[0].project.id='different-case';
  assert.throws(()=>normalizePhotoDrawingWorkspace(foreign),/其他案例/);
  const duplicate=structuredClone(file);duplicate.revisions[1].drawingSettings.revision='R01';
  assert.throws(()=>normalizePhotoDrawingWorkspace(duplicate),/版次重复/);
  const forged=structuredClone(file);forged.revisions[1].changedParameters=[{key:'totalRise',from:1,to:999}];forged.revisions[1].project.review.constructionReady=true;
  const checked=normalizePhotoDrawingWorkspace(forged);
  assert.deepEqual(checked.revisions[1].changedParameters.map(p=>p.key),['flightWidth']);
  assert.equal(checked.revisions[1].project.review.constructionReady,false);
});

test('workspace files bound their size and history count before restoring anything',()=>{
  assert.throws(()=>parsePhotoDrawingWorkspaceFile(' '.repeat(4*1024*1024+1)),/4 MB/);
  const p=createPhotoStairProject(),first=saved(p,{});
  assert.throws(()=>normalizePhotoDrawingWorkspace(workspace(p,{},Array.from({length:21},()=>first.record))),/20/);
});
