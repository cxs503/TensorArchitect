import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {reviewAuthoredCeilingRoundMaintenance as review} from '../../dist/core/mep-layout/authored-ceiling-round-maintenance.js';
import {coordinateAuthoredCeilingTerminals} from '../../dist/core/mep-layout/authored-ceiling-terminal.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
const src='independent synthetic maintenance envelope';
let fixture;
function getFixture(){
 if(!fixture){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'round-maintenance-'));const env={...process.env,AUTHORED_TERMINAL_OUT:dir};delete env.NODE_TEST_CONTEXT;
  const run=spawnSync(process.execPath,['--test','tests/mep-layout/authored-ceiling-terminal.test.mjs'],{encoding:'utf8',env,maxBuffer:16*1024*1024});
  assert.equal(run.status,0,run.stdout+'\n'+run.stderr);fixture=path.join(dir,'clear','input.json');
 }
 return JSON.parse(fs.readFileSync(fixture,'utf8'));
}
async function make(i,gap,extra=false,revision=1,variant=0){
 const input=getFixture(),p=input.project,e=p.bim.elements.find(e=>e.id==='TERMINAL-'+i);
 input.terminals=input.terminals.filter(t=>t.equipmentId!==e.id);p.revision+=revision;
 const l=p.levels.find(l=>l.id===e.levelId),b=p.buildings.find(b=>b.id===l.buildingId);
 const w=Math.min(b.width/4,.6),d=Math.min(b.depth/4,.6),z=Math.min(l.height/3,.7),size=.2+.1*variant,diameter=.1+.06*variant;
 const zone={id:'MAINT',minLocalM:[w,d,z],maxLocalM:[2*w,2*d,z+size],requiredClearanceM:.05,source:src};
 const cx=(zone.minLocalM[0]+zone.maxLocalM[0])/2,cy=(zone.minLocalM[1]+zone.maxLocalM[1])/2,pz=z+size+diameter/2+gap;
 p.bim.systems.push({id:'MAINT-PIPE-SYS',name:src,discipline:'plumbing',description:src});
 p.bim.elements.push({...structuredClone(e),id:'MAINT-PIPE',name:src,category:'pipe',systemId:'MAINT-PIPE-SYS',geometry:{kind:'segment',section:'circle',start:[cx-w*.75,cy,pz],end:[cx+w*.75,cy,pz],diameter,wallThickness:.005}});
 const specs=[{objectId:'MAINT-PIPE',geometrySource:src,insulationM:.02,insulationSource:src}];
 if(extra){const g=p.bim.elements.find(x=>x.id==='DUCT-'+i);specs.push({objectId:g.id,geometrySource:src,insulationM:0,insulationSource:src});}
 input.project=normalizeBuildingProject(p);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;
 for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}
 const out=await coordinateAuthoredCeilingTerminals(input),m=out.manifest;
 const expected={projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,locatorSHA256:m.reviewLocator.sha256};
 return {raw:{expected,locator:out.files.find(f=>f.name===m.reviewLocator.name),project:input.project,selection:{levelId:e.levelId,issueId:'unbound-level-equipment',objectId:e.id},zone,pipes:specs},manifest:m};
}
test('actual selected horizontal pipe review distinguishes outer envelope and conservative clearance at two levels',async()=>{
 for(const i of [0,1]){
  let previous;
  for(const [n,gap,status] of [[1,-.02,'bare-envelope-conflict'],[2,0,'bare-boundary-review'],[3,.01,'insulation-envelope-conflict'],[4,.04,'conservative-clearance-review'],[5,.12,'clear-for-declared-envelope']]){
   const {raw,manifest}=await make(i,gap,false,n),saved=JSON.stringify(raw),{report,files}=await review(raw),c=report.checks[0];
   assert.equal(c.status,status);assert.ok(Math.abs(c.bareRelation.radialGapM-gap)<1e-8);assert.ok(Math.abs(c.capsule.marginM-(gap-.02-.05))<1e-8);
   assert.equal(report.selectedScopeClear,n===5);assert.equal(report.completeAccessVerified,false);assert.equal(report.coverageDenominator,null);assert.equal(report.engineeringApproved,false);
   assert.equal(await sha256(files[0].content),files[0].sha256);assert.equal(JSON.stringify(raw),saved);assert.equal(manifest.knownSubtotal,7379.2);
   if(previous)await assert.rejects(review({...previous,project:raw.project}),/native model/);previous=raw;
  }
  const {raw}=await make(i,.12,true),r=(await review(raw)).report;
  assert.equal(r.reviewedCount,1);assert.equal(r.selectedCount,2);assert.equal(r.unreviewed[0].reason,'unsupported-circular-straight-pipe-geometry');assert.equal(r.selectedScopeClear,false);
  for(const mutate of [x=>delete x.pipes[0].insulationSource,x=>x.locator.content+=' ',x=>x.pipes[0].objectId='DUCT-'+(1-i),x=>x.pipes.push(x.pipes[0]),x=>x.zone.maxLocalM[0]=x.zone.minLocalM[0],x=>x.project.revision++]){
   const bad=structuredClone(raw);mutate(bad);await assert.rejects(review(bad));
  }
 }
});

import {reviewAuthoredCeilingMixedMaintenance as mixed} from '../../dist/core/mep-layout/authored-ceiling-mixed-maintenance.js';
import {reviewAuthoredCeilingMaintenance as rectangularReview} from '../../dist/core/mep-layout/authored-ceiling-terminal.js';
test('mixed maintenance review preserves native evidence and missing/unselected coverage across revisions',async()=>{
 for(const i of [0,1]){
  const {raw,manifest}=await make(i,.12,true,1,i);
  const {pipes,...shared}=raw;
  const obstacles=pipes.map(p=>({objectId:p.objectId,geometrySource:p.geometrySource,wrappingM:p.insulationM,wrappingSource:p.insulationSource}));
  const input={...shared,obstacles},saved=JSON.stringify(input);
  const out=await mixed(input),report=out.report;
  const circle=(await review({...shared,pipes:[pipes[0]]})).report.checks[0];
  const rect=(await rectangularReview({...shared,segments:[{segmentId:obstacles[1].objectId,geometrySource:src,wrappingM:0,wrappingSource:src}]})).report.checks[0];
  assert.equal(report.selectedCount,2);assert.equal(report.reviewedCount,2);
  assert.ok(Math.abs(circle.capsule.marginM-.05)<1e-8);assert.equal(circle.status,'clear-for-declared-envelope');
  assert.equal(rect.status,'clear-for-declared-envelope');assert.ok(rect.clearanceRelation.maxSignedProjectionGapM>=2-.1*i-1e-8);
  assert.deepEqual(report.checks.find(c=>c.kernel==='circular').evidence,circle);
  assert.deepEqual(report.checks.find(c=>c.kernel==='rectangular').evidence,rect);
  assert.equal(report.selectedScopeClear,[circle,rect].every(c=>c.status==='clear-for-declared-envelope'));
  const expectedInventory=raw.project.bim.elements.filter(e=>e.levelId===raw.selection.levelId&&e.id!==raw.selection.objectId&&['new','existing'].includes(e.phase));
  assert.equal(report.modeledSameLevelCount,expectedInventory.length);
  assert.deepEqual(report.unselectedModeledObjects.map(e=>e.objectId).sort(),expectedInventory.filter(e=>!obstacles.some(s=>s.objectId===e.id)).map(e=>e.id).sort());
  assert.equal(report.completeAccessVerified,false);assert.equal(report.coverageDenominator,null);assert.equal(report.engineeringApproved,false);
  assert.equal(out.files.length,3);for(const f of out.files)assert.equal(await sha256(f.content),f.sha256);
  assert.deepEqual(report.components,out.files.slice(0,-1).map(f=>({name:f.name,sha256:f.sha256})));
  assert.equal(JSON.stringify(input),saved);assert.equal(manifest.knownSubtotal,7379.2);
  const missing=structuredClone(input);delete missing.obstacles[1].wrappingSource;
  const partial=(await mixed(missing)).report;
  assert.equal(partial.reviewedCount,1);assert.equal(partial.unreviewed[0].reason,'missing-explicit-obstacle-basis');
  assert.deepEqual(partial.unreviewed[0].missing,['wrappingSource']);assert.equal(partial.selectedScopeClear,false);
  assert.deepEqual(partial.checks[0].evidence,circle);
  const next=(await make(i,-.02,true,2,i)).raw;
  await assert.rejects(mixed({...input,project:next.project}),/native model/);
  const {pipes:nextPipes,...nextShared}=next;
  const revised=(await mixed({...nextShared,obstacles:nextPipes.map(p=>({objectId:p.objectId,geometrySource:p.geometrySource,wrappingM:p.insulationM,wrappingSource:p.insulationSource}))})).report;
  assert.equal(revised.checks.find(c=>c.kernel==='circular').status,'bare-envelope-conflict');assert.ok(Math.abs(revised.checks.find(c=>c.kernel==='circular').evidence.capsule.marginM+.09)<1e-8);assert.equal(revised.selectedScopeClear,false);
  assert.deepEqual(revised.checks.find(c=>c.kernel==='rectangular').evidence,rect);
  for(const mutate of [x=>x.obstacles.push(x.obstacles[0]),x=>x.obstacles[0].objectId=x.selection.objectId,x=>x.obstacles[1].objectId='DUCT-'+(1-i),x=>x.locator.content+=' ',x=>x.zone.maxLocalM[0]=x.zone.minLocalM[0]]){
   const bad=structuredClone(input);mutate(bad);await assert.rejects(mixed(bad));
  }
 }
});
