import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createPhotoStairProject} from '../dist/core/photo-reconstruction.js';
import {exportPhotoDrawingSet} from '../scripts/export-photo-drawing-set.mjs';
import {executeAgentTool,getAgentTool} from '../dist/core/agent-tool-catalog.js';

test('drawing export binds each file to one project and keeps saved revisions independent',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'photo-drawing-export-'));
  try{
    const project=createPhotoStairProject();
    const first=exportPhotoDrawingSet({input:project,settings:{revision:'R01',issueDate:'2026-12-08'},outputDirectory:path.join(directory,'r01')});
    assert.equal(first.sheetCount,6);assert.equal(first.constructionReady,false);
    for(const [name,record] of Object.entries(first.files)){
      const bytes=fs.readFileSync(path.join(directory,'r01',name));
      assert.equal(bytes.length,record.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256);
    }
    const changed=structuredClone(project);
    changed.parameters.totalRise.value=4480;changed.parameters.flightWidth.value=1600;
    const second=exportPhotoDrawingSet({input:{format:'tensorarchitect-photo-drawing-workspace',version:1,project:changed,drawingSettings:{revision:'R02',issueDate:'2026-12-08'}},outputDirectory:path.join(directory,'r02')});
    assert.equal(second.revision,'R02');assert.notEqual(first.parameterSHA256,second.parameterSHA256);
    assert.notEqual(first.modelFingerprint,second.modelFingerprint);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'r01','stair-project.json'))).parameters.totalRise.value,4200);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'r02','stair-project.json'))).parameters.totalRise.value,4480);
    const dxf=fs.readFileSync(path.join(directory,'r02','stair-drawing-set.dxf'),'utf8');
    assert.ok(dxf.includes('4480'));assert.ok(dxf.includes('R02'));assert.ok(dxf.includes('$INSUNITS'));
    assert.ok(fs.readFileSync(path.join(directory,'r02','drawing-book.html'),'utf8').includes('width:420mm'));
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

test('the builtin drawing tools execute deterministically without a vision service',async()=>{
  const project=createPhotoStairProject(),settings={revision:'R04',issueDate:'2026-12-08'};
  assert.equal(getAgentTool('photo.stair.drawing-set').availability,'builtin');
  const set=await executeAgentTool('photo.stair.drawing-set',{project,settings});
  assert.equal(set.settings.revision,'R04');assert.equal(set.sheets.length,6);
  const a=await executeAgentTool('photo.stair.export.drawing-dxf',{project,settings});
  const b=await executeAgentTool('photo.stair.export.drawing-dxf',{project,settings});
  assert.equal(a,b);assert.ok(a.includes('R04'));
});
