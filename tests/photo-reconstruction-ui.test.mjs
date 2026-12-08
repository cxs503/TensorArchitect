import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createPhotoStairProject,buildPhotoStairModel} from '../dist/core/photo-reconstruction.js';
import {parsePhotoProjectFile,editPhotoParameters,removePhotoEvidence,classifyPhotoDescription,encodePhotoDescription,photoSHA256,photoVisionIsStale,PHOTO_UPLOAD_LIMITS} from '../dist/photo-reconstruction-ui.js';
import {projectPhotoPoint,photoMeshBounds,visiblePhotoObjects} from '../dist/photo-reconstruction-viewer.js';

test('photo project import retains parameters and evidence without accepting fabricated approvals',()=>{
  const p=createPhotoStairProject();p.review={constructionReady:true,engineeringApproved:true};const restored=parsePhotoProjectFile(JSON.stringify(p));assert.equal(restored.review.constructionReady,false);assert.equal(restored.review.engineeringApproved,false);assert.deepEqual(restored.parameters,p.parameters);assert.deepEqual(restored.evidence,p.evidence);
  assert.throws(()=>parsePhotoProjectFile('{bad'),SyntaxError);assert.throws(()=>parsePhotoProjectFile(' '.repeat(PHOTO_UPLOAD_LIMITS.projectBytes+1)),/1 MB/);assert.throws(()=>parsePhotoProjectFile(JSON.stringify({format:'other'})),/格式|字段|项目/);
});
test('parameter edits are atomic, validate evidence and never silently overwrite the source',()=>{
  const p=createPhotoStairProject(),original=JSON.stringify(p),updated=editPhotoParameters(p,{totalRise:{value:4480}});assert.equal(updated.parameters.totalRise.value,4480);assert.equal(JSON.stringify(p),original);assert.equal(updated.review.constructionReady,false);
  assert.throws(()=>editPhotoParameters(p,{flightWidth:{status:'measured',value:1600}}),/实测/);assert.throws(()=>editPhotoParameters(p,{flightWidth:{value:NaN}}),/有限/);assert.throws(()=>editPhotoParameters(p,{imaginaryParameter:{value:2}}),/未知/);
  const measured=structuredClone(p);measured.evidence.push({id:'M01',kind:'measurement',fileName:'现场净宽记录',locationVerified:true,description:'激光实测；待独立复核'});const accepted=editPhotoParameters(measured,{flightWidth:{value:1560,status:'measured',source:'M01实测',evidenceIds:['M01']}});assert.equal(accepted.parameters.flightWidth.status,'measured');assert.equal(accepted.review.engineeringApproved,false);
});
test('removing evidence demotes dependent parameters and retains all unrelated values',()=>{
  const p=createPhotoStairProject();p.parameters.railTopWidth={value:40,status:'photo-estimated',source:'局部尺照估读',evidenceIds:['P07']};const q=removePhotoEvidence(p,'P07');assert.ok(!q.evidence.some(e=>e.id==='P07'));assert.equal(q.parameters.railTopWidth.status,'assumed');assert.deepEqual(q.parameters.railTopWidth.evidenceIds,[]);assert.equal(q.parameters.railTopWidth.value,40);assert.deepEqual(q.parameters.totalRise,p.parameters.totalRise);assert.ok(p.evidence.some(e=>e.id==='P07'));
});
test('photo categories and multi-line notes stay inside the bounded evidence text contract',()=>{
  const text=encodePhotoDescription('梯段与平台','平台侧面\n需要复测');assert.deepEqual(classifyPhotoDescription(text),{category:'梯段与平台',note:'平台侧面 / 需要复测'});assert.deepEqual(classifyPhotoDescription('未分类观察'),{category:'未分类',note:'未分类观察'});assert.throws(()=>encodePhotoDescription('bad','note'),/类别/);
});
test('photo hashes represent original bytes and candidate snapshots become stale after editing',async()=>{
  assert.equal(await photoSHA256(new TextEncoder().encode('abc')),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');const p=createPhotoStairProject(),snapshot=JSON.stringify(p);assert.equal(photoVisionIsStale(p,snapshot),false);assert.equal(photoVisionIsStale(editPhotoParameters(p,{flightWidth:{value:1600}}),snapshot),true);
});
test('software viewer uses actual mesh bounds and hides only the named central wall',()=>{
  const model=buildPhotoStairModel(createPhotoStairProject()),bounds=photoMeshBounds(model.objects);assert.deepEqual(bounds.min,model.bounds.min);assert.deepEqual(bounds.max,model.bounds.max);const visible=visiblePhotoObjects(model.objects,{hideWall:true});assert.equal(model.objects.length-visible.length,1);assert.ok(!visible.some(o=>o.id==='central-wall'));assert.ok(visible.some(o=>o.kind==='flight'));assert.throws(()=>photoMeshBounds([{vertices:[[NaN,0,0]]}]),/坐标/);
});
test('orthographic camera responds coherently to rotation, height and zoom',()=>{
  const base={yaw:0,elevation:0,center:[0,0,0],scale:1,width:100,height:100,pan:[0,0]};assert.deepEqual(projectPhotoPoint([10,20,30],base),[60,20,20]);assert.deepEqual(projectPhotoPoint([10,20,30],{...base,scale:2}),[70,-10,20]);const rotated=projectPhotoPoint([10,0,0],{...base,yaw:Math.PI/2});assert.ok(Math.abs(rotated[0]-50)<1e-10);assert.ok(Math.abs(rotated[2]-10)<1e-10);
});
test('workspace has explicit source handling and no public photo asset dependency',()=>{
  const html=fs.readFileSync(new URL('../dist/photo-reconstruction.html',import.meta.url),'utf8'),js=fs.readFileSync(new URL('../dist/photo-reconstruction-ui.js',import.meta.url),'utf8');const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);for(const id of ['photo-model-canvas','photo-files','photo-parameters-form','photo-restore-preview','photo-vision-run','photo-print-pages'])assert.ok(ids.includes(id));assert.match(html,/第二个案例，等待资料/);assert.match(html,/尚未执行在线照片识别/);assert.match(html,/原始照片不在项目 JSON/);assert.doesNotMatch(html,/mmexport[0-9]+\.jpg/);assert.match(js,/originalSHA256:record.sha256/);assert.match(js,/没有覆盖现有参数/);
});
