import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {executeAgentTool,getAgentTool} from '../dist/core/agent-tool-catalog.js';

test('agent reuses source-preserving DXF intake and cannot bypass the geometry confirmation boundary',async()=>{
  const text=fs.readFileSync(new URL('../examples/sketch-intake/l-plan.dxf',import.meta.url),'utf8');
  const candidate=await executeAgentTool('sketch.import.dxf',{text,name:'l-plan.dxf'});
  assert.equal(candidate.walls.length,6);assert.ok(candidate.walls.every(w=>!w.selected));
  for(const wall of candidate.walls){wall.selected=true;wall.kind='external';}
  const options={calibration:{unit:'m',confirmed:true},levelHeight:3.6,wallThickness:.2,slabThickness:.2,geometryConfirmed:false};
  await assert.rejects(executeAgentTool('sketch.building',{candidate,options}),/确认几何/);
  const project=await executeAgentTool('sketch.building',{candidate,options:{...options,geometryConfirmed:true}});
  assert.equal(project.bim.authoring.walls.length,6);
  const report=await executeAgentTool('construction.review',{project});
  assert.equal(report.engineeringApproved,false);assert.equal(report.summary.readyForConstruction,false);
  assert.equal(report.budget.totalCost,null);assert.ok(report.pendingItems.length>0);
  assert.ok(report.drawings.sheetCount>0);assert.equal(report.drawings.files,undefined);
});

test('the discoverable vision adapter does not fabricate inference when called as a local tool',async()=>{
  const tool=getAgentTool('sketch.recognize');assert.equal(tool.availability,'external-adapter');
  const result=await executeAgentTool('sketch.recognize',{});assert.equal(result.executed,false);assert.equal(result.status,'requires-executor');
});
