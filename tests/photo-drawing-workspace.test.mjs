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

import {createPhotoEvidenceArchive,readPhotoEvidenceArchive} from '../dist/core/project-migration/photo-evidence-archive.js';
import {intakeZip,readIntakeMembers} from '../dist/core/project-intake-archive.js';
import {sha256} from '../dist/core/production-data.js';

async function original(value) {
  const bytes=Uint8Array.of(137,80,78,71,13,10,26,10,value);
  return {sha256:await sha256(bytes),mime:'image/png',blob:new Blob([bytes],{type:'image/png'})};
}
async function evidenceFixture() {
  const [a,b,missing]=await Promise.all([1,2,3].map(original));
  const project=createPhotoStairProject();
  const ref=(id,digest)=>({id,kind:'photo',fileName:'same.png',description:'Synthetic fixture',locationVerified:false,...(digest?{sha256:digest}:{})});
  project.evidence=[ref('historical',a.sha256),ref('index-only'),ref('unavailable',missing.sha256)];
  const first=saved(project,{});
  const next=structuredClone(project);
  next.evidence=[ref('current',b.sha256),ref('same-content',b.sha256)];
  const second=saved(next,{},first.revisions,2);
  const records=new Map([a,b].map(item=>[item.sha256,item]));
  const value=workspace(next,second.drawingSettings,second.revisions);
  return {a,b,missing,records,value};
}
test('photo transfer binds current and historical references and only reads referenced originals once',async()=>{
  const {a,b,missing,records,value}=await evidenceFixture(),loads=[];
  const packet=await createPhotoEvidenceArchive(value,key=>{loads.push(key);return records.get(key);});
  assert.deepEqual(loads,[b.sha256,a.sha256,missing.sha256]);
  const {workspace:received,photos,manifest}=await readPhotoEvidenceArchive(packet.bytes);
  assert.deepEqual(received,normalizePhotoDrawingWorkspace(value));
  assert.deepEqual(photos.map(p=>p.sha256),[b.sha256,a.sha256]);
  assert.equal(manifest.references.filter(r=>r.status==='included').length,5);
  assert.deepEqual(manifest.references.filter(r=>r.status!=='included').map(r=>[r.revisionId,r.evidenceId,r.status]),
    [['REV-1','index-only','registered-only'],['REV-1','unavailable','original-unavailable']]);
  assert.equal(manifest.engineeringApproved,false);
});
test('photo transfer rejects mixed original bytes, misleading approvals, altered history and extra files',async()=>{
  const {a,b,records,value}=await evidenceFixture();
  await assert.rejects(createPhotoEvidenceArchive(value,key=>key===a.sha256?{...a,blob:b.blob}:records.get(key)),/摘要/);
  const packet=await createPhotoEvidenceArchive(value,key=>records.get(key));
  const members=await readIntakeMembers(packet.bytes);
  const encode=v=>new TextEncoder().encode(JSON.stringify(v));
  async function forged(change){
    const files=new Map(members),manifest=structuredClone(packet.manifest);
    await change(files,manifest);files.set('manifest.json',encode(manifest));
    return readPhotoEvidenceArchive(intakeZip([...files].map(([name,content])=>({name,content}))));
  }
  await assert.rejects(forged((files,m)=>{files.set(m.originals[0].path,new Uint8Array([137,80,78,71,13,10,26,10,0]));}),/摘要/);
  await assert.rejects(forged((files,m)=>{m.engineeringApproved=true;}),/清单/);
  await assert.rejects(forged((files,m)=>{m.references[0].revisionId='wrong';}),/清单/);
  await assert.rejects(forged((files,m)=>{files.set('unrelated.png',files.get(m.originals[0].path));}),/覆盖/);
  await assert.rejects(forged(async(files,m)=>{
    const source=JSON.parse(new TextDecoder().decode(files.get(m.workspace.path)));
    source.revisions[0].project.review.constructionReady=true;
    const changed=encode(source);
    files.set(m.workspace.path,changed);m.workspace.bytes=changed.length;m.workspace.sha256=await sha256(changed);
  }),/审阅状态/);
});

import {buildPhotoDrawingSet,exportPhotoDrawingDXF} from '../dist/core/photo-drawing-set.js';
test('issued stair finish areas follow actual treads and the middle landing across drawing revisions',()=>{
  const p=createPhotoStairProject(), first=buildPhotoDrawingSet(p);
  const base=first.stoneTakeoff;
  assert.deepEqual(base.groups.map(g=>[g.objects.length,g.areaM2]),[[13,5.85],[13,5.85],[1,4.8]]);
  assert.equal(base.totalAreaM2,16.5);assert.equal(base.groups[0].basis.flightWidth.status,'assumed');
  const next=editPhotoParameters(p,{flightWidth:{value:1600},riserCount1:{value:15},riserCount2:{value:16}});
  const revised=buildPhotoDrawingSet(next,{revision:'R02'});
  assert.deepEqual(revised.stoneTakeoff.groups.map(g=>[g.objects.length,g.areaM2]),[[14,6.72],[15,7.2],[1,5.1]]);
  assert.equal(revised.stoneTakeoff.totalAreaM2,19.02);
  const ids=revised.stoneTakeoff.groups.flatMap(g=>g.objects.map(o=>o.id));
  assert.equal(new Set(ids).size,30);assert.ok(!ids.some(id=>id.includes('upper')||id.includes('lower')));
  assert.ok(revised.sheets[0].svg.includes('合计 19.02 m²'));
  assert.ok(exportPhotoDrawingDXF(next,{revision:'R02'}).includes('19.02 m'));
  assert.equal(revised.stoneTakeoff.drawingFingerprint,revised.drawingFingerprint);
  assert.equal(buildPhotoDrawingSet(editPhotoParameters(p,{totalRise:{value:4480}})).stoneTakeoff.totalAreaM2,base.totalAreaM2);
  assert.deepEqual(buildPhotoDrawingSet(p).stoneTakeoff,base);
});
test('same geometry keeps its area when the measurement basis changes and carries only relevant records',()=>{
  const p=createPhotoStairProject();
  p.evidence.push({id:'M01',kind:'measurement',fileName:'测试输入',description:'合成的宽度测量记录',locationVerified:true});
  const initial=buildPhotoDrawingSet(p);
  const next=editPhotoParameters(p,{flightWidth:{status:'measured',source:'M01',evidenceIds:['M01']}});
  const revised=buildPhotoDrawingSet(next,{revision:'R02'}).stoneTakeoff;
  assert.equal(revised.modelFingerprint,initial.modelFingerprint);
  assert.notEqual(revised.drawingFingerprint,initial.drawingFingerprint);
  assert.equal(revised.totalAreaM2,initial.stoneTakeoff.totalAreaM2);
  assert.ok(revised.groups.every(g=>g.basis.flightWidth.status==='measured'));
  assert.deepEqual(revised.evidence.map(e=>e.id),['M01']);
  assert.equal(revised.engineeringApproved,false);
});
