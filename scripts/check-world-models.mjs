/** Fast CI check of retained model/render evidence. Does not pretend to run Blender. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {ARCHITECTURE_CASES} from '../dist/core/architecture-cases.js';
import {parseWorldMesh} from '../dist/world-viewer.js';
const root=path.resolve(import.meta.dirname,'..');
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const catalogue=read('dist/world-models.json'),summary=read('docs/world-model-validation.json'),visual=read('docs/world-visual-review.json');
assert.equal(catalogue.format,'tensorarchitect-world-catalogue');
assert.equal(catalogue.schemaVersion,1);
assert.match(catalogue.assetRevision,/^[a-f0-9]{40}$/);
assert.equal(catalogue.engineeringApproved,false);
const ids=ARCHITECTURE_CASES.map(m=>m.id).sort();
assert.deepEqual(catalogue.models.map(m=>m.id).sort(),ids);
assert.deepEqual(summary.cases.map(m=>m.caseId).sort(),ids);
assert.equal(summary.status,'passed');assert.equal(summary.caseCount,24);assert.equal(summary.renderCount,48);
assert.equal(summary.execution,'independent-reopen-of-saved-blend-scenes');
assert.equal(summary.engineeringApproved,false);assert.equal(summary.asBuilt,false);
assert.equal(visual.format,'tensorarchitect-world-visual-review');
assert.equal(visual.overallStatus,'reviewed');assert.equal(visual.expectedCases,24);
assert.deepEqual(Object.keys(visual.cases).sort(),ids);
assert.equal(visual.coverage.reviewedCases,24);assert.equal(visual.coverage.reviewedImages,48);
const meshHashes=new Set(),blendHashes=new Set(),renderHashes=new Set();let totalTriangles=0,totalBytes=0,checks=0;
function dimensions(bytes){
  assert.equal(bytes.readUInt16BE(0),0xffd8,'JPEG signature');let offset=2;
  while(offset+4<bytes.length){
    assert.equal(bytes[offset++],0xff);while(bytes[offset]===0xff)offset++;
    const marker=bytes[offset++];if(marker===0xd9||marker===0xda)break;
    const length=bytes.readUInt16BE(offset);assert.ok(length>=2&&offset+length<=bytes.length);
    if([0xc0,0xc1,0xc2].includes(marker))return [bytes.readUInt16BE(offset+5),bytes.readUInt16BE(offset+3)];
    offset+=length;
  }
  throw new Error('Missing JPEG dimensions');
}
for(const model of catalogue.models){
  const prefix=`examples/world-buildings/${model.id}/`,manifest=read(prefix+'manifest.json'),validation=read(prefix+'validation.json');
  assert.equal(model.status,'verified-rendered');assert.equal(model.engineeringApproved,false);assert.equal(model.asBuilt,false);
  assert.ok(model.features.length>=3&&model.scope.length>=2&&model.sources.length>=1,model.id+' usable record');
  for(const source of model.sources)assert.equal(new URL(source.url).protocol,'https:');
  assert.deepEqual(Object.keys(model.files).sort(),['blend','exterior','exteriorPng','manifest','mesh','opposite','oppositePng','validation']);
  for(const [kind,file] of Object.entries(model.files)){
    assert.match(file.filename,/^[a-z0-9.-]+$/);const bytes=fs.readFileSync(path.join(root,prefix,file.filename));
    assert.equal(bytes.length,file.bytes,model.id+' '+kind+' bytes');assert.equal(sha(bytes),file.sha256,model.id+' '+kind+' hash');
    assert.ok(bytes.length>0&&bytes.length<=64*1024*1024);totalBytes+=bytes.length;
  }
  assert.equal(manifest.format,'tensorarchitect-world-building');assert.equal(manifest.caseId,model.id);assert.equal(manifest.status,'rendered');
  assert.equal(manifest.engineeringApproved,false);assert.equal(manifest.asBuilt,false);
  assert.equal(manifest.sceneDefinitionSHA256,model.sceneDefinitionSHA256);assert.equal(manifest.blend.sha256,model.files.blend.sha256);
  assert.equal(manifest.webMesh.sha256,model.files.mesh.sha256);assert.equal(manifest.renderSettings.engine,'CYCLES');
  assert.equal(validation.format,'tensorarchitect-world-validation');assert.equal(validation.caseId,model.id);assert.equal(validation.status,'passed');
  assert.equal(validation.blendSHA256,model.files.blend.sha256);assert.equal(validation.sceneDefinitionSHA256,model.sceneDefinitionSHA256);
  assert.equal(validation.validatorSHA256,sha(fs.readFileSync(path.join(root,'scripts/blender/validate_world_scene.py'))));
  assert.equal(validation.engineeringApproved,false);assert.equal(validation.asBuilt,false);
  assert.ok(validation.checks.length>=8);for(const check of validation.checks)assert.equal(check.passed,true,model.id+' '+check.id);
  checks+=validation.checks.length;
  const sourceFiles=Object.entries(manifest.sourceFiles);
  assert.equal(sourceFiles.length,4);assert.equal(sourceFiles[0][0],'scripts/blender/world_common.py');assert.equal(sourceFiles[1][0],'scripts/blender/build_world_cases.py');
  const sourceBytes=sourceFiles.map(([filename,hash])=>{assert.match(filename,/^(scripts\/blender\/|docs\/world-case-sources-)/);const bytes=fs.readFileSync(path.join(root,filename));assert.equal(sha(bytes),hash,model.id+' current builder');return bytes;});
  assert.equal(sha(Buffer.concat(sourceBytes)),model.sceneDefinitionSHA256,model.id+' current definition');
  const raw=gunzipSync(fs.readFileSync(path.join(root,prefix,model.files.mesh.filename)),{maxOutputLength:180*1024*1024});
  const web=parseWorldMesh(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),model.id);
  assert.equal(web.header.geometry,'evaluated-blender-scene-triangles');assert.equal(web.header.simplified,false);assert.equal(web.header.engineeringApproved,false);
  assert.equal(web.header.triangles,manifest.webMesh.triangles);assert.equal(web.header.triangles,model.triangles);assert.ok(web.header.triangles>1000);
  assert.deepEqual(web.header.bounds,model.bounds);totalTriangles+=web.header.triangles;
  assert.deepEqual(manifest.renders.map(r=>r.view).sort(),['exterior','opposite']);
  const review=visual.cases[model.id];
  assert.equal(review.caseId,model.id);assert.equal(review.status,'reviewed');
  assert.deepEqual(review.blockingIssues,[],model.id+' unresolved visual defects');
  assert.ok(review.observations?.length&&Number.isFinite(Date.parse(review.checkedAt)),model.id+' visual review record');
  assert.deepEqual(Object.keys(review.imageSHA256s).sort(),['exterior.jpg','opposite.jpg']);
  for(const render of manifest.renders){
    assert.ok(render.width>=1280&&render.height>=896&&render.samples>=64);
    assert.equal(model.files[render.view].sha256,render.jpeg.sha256);
    assert.equal(review.imageSHA256s[render.jpeg.filename],render.jpeg.sha256,model.id+' visual review must match the delivered image');
    const bytes=fs.readFileSync(path.join(root,prefix,render.jpeg.filename));assert.deepEqual(dimensions(bytes),[render.width,render.height]);renderHashes.add(render.jpeg.sha256);
    assert.equal(model.files[render.view+'Png'].sha256,render.png.sha256);
    const png=fs.readFileSync(path.join(root,prefix,render.png.filename));assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),render.width);assert.equal(png.readUInt32BE(20),render.height);
  }
  const report=summary.cases.find(r=>r.caseId===model.id);assert.equal(report.validationSHA256,model.files.validation.sha256);assert.equal(report.blendSHA256,model.files.blend.sha256);assert.equal(report.triangles,model.triangles);
  meshHashes.add(model.files.mesh.sha256);blendHashes.add(model.files.blend.sha256);
}
assert.equal(meshHashes.size,24,'Each case has its own scene mesh');assert.equal(blendHashes.size,24);assert.equal(renderHashes.size,48);
console.log(JSON.stringify({status:'passed',execution:'saved-evidence-integrity-check-no-render',cases:24,renders:48,visuallyReviewedImages:48,independentSceneChecks:checks,totalTriangles,totalBytes,engineeringApproved:false}));
