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
async function make(i,gap,extra=false,revision=1,variant=0,slope=0){
 const input=getFixture(),p=input.project,e=p.bim.elements.find(e=>e.id==='TERMINAL-'+i);
 input.terminals=input.terminals.filter(t=>t.equipmentId!==e.id);p.revision+=revision;
 const l=p.levels.find(l=>l.id===e.levelId),b=p.buildings.find(b=>b.id===l.buildingId);
 const w=Math.min(b.width/4,.6),d=Math.min(b.depth/4,.6),z=Math.min(l.height/3,.7),size=.2+.1*variant,diameter=.1+.06*variant;
 const zone={id:'MAINT',minLocalM:[w,d,z],maxLocalM:[2*w,2*d,z+size],requiredClearanceM:.05,source:src};
 const cx=(zone.minLocalM[0]+zone.maxLocalM[0])/2,cy=(zone.minLocalM[1]+zone.maxLocalM[1])/2,pz=z+size+diameter/2+gap;
 p.bim.systems.push({id:'MAINT-PIPE-SYS',name:src,discipline:'plumbing',description:src});
 p.bim.elements.push({...structuredClone(e),id:'MAINT-PIPE',name:src,category:'pipe',systemId:'MAINT-PIPE-SYS',geometry:{kind:'segment',section:'circle',start:[cx-w*.75,cy,pz],end:[cx+w*.75,cy,pz],diameter,wallThickness:.005}});
 if(slope!==0){
  const g=p.bim.elements.find(x=>x.id==='MAINT-PIPE').geometry;
  g.start[0]=cx-w*.25;g.end[0]=cx+w*.25;g.end[2]+=slope;
 }
 const specs=[{objectId:'MAINT-PIPE',geometrySource:src,insulationM:.02,insulationSource:src}];
 if(extra){const g=p.bim.elements.find(x=>x.id==='DUCT-'+i);specs.push({objectId:g.id,geometrySource:src,insulationM:0,insulationSource:src});}
 input.project=normalizeBuildingProject(p);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;
 for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}
 const out=await coordinateAuthoredCeilingTerminals(input),m=out.manifest;
 const expected={projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,locatorSHA256:m.reviewLocator.sha256};
 return {raw:{expected,locator:out.files.find(f=>f.name===m.reviewLocator.name),project:input.project,selection:{levelId:e.levelId,issueId:'unbound-level-equipment',objectId:e.id},zone,pipes:specs},manifest:m,productionInput:input};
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

import {receiveAuthoredCeilingMixedMaintenance as receive} from '../../dist/core/mep-layout/authored-ceiling-mixed-maintenance.js';
test('mixed maintenance receipt replays trusted current model and rejects rehashed or mixed-revision files',async()=>{
 const asMixed=({pipes,...shared})=>({...shared,obstacles:pipes.map(p=>({objectId:p.objectId,geometrySource:p.geometrySource,wrappingM:p.insulationM,wrappingSource:p.insulationSource}))});
 for(const i of [0,1]){
  const trustedInput=asMixed((await make(i,.12,true,1,i)).raw),out=await mixed(trustedInput);
  const input={trustedInput,files:out.files},saved=JSON.stringify(input);
  const accepted=await receive(input);
  assert.deepEqual(accepted.report,out.report);
  assert.equal(accepted.receipt.nativeReplayVerified,true);
  assert.equal(accepted.receipt.completeAccessVerified,false);
  assert.equal(accepted.receipt.engineeringApproved,false);
  assert.equal(accepted.receipt.readyForConstruction,false);
  assert.equal(accepted.receiptSHA256,await hashJSON(accepted.receipt));
  assert.equal(JSON.stringify(input),saved);
  assert.deepEqual(await receive({...input,files:[...out.files].reverse()}),accepted);
  await assert.rejects(receive({...input,files:out.files.slice(1)}),/coverage mismatch/);
  await assert.rejects(receive({...input,files:[out.files[0],out.files[0],out.files[2]]}));
  const extra=structuredClone(input);extra.files[0].name='not-the-issued-file.json';
  await assert.rejects(receive(extra),/native replay mismatch/);
  const altered=structuredClone(input);altered.files[0].content+=' ';
  await assert.rejects(receive(altered),/digest mismatch/);
  altered.files[0].sha256=await sha256(altered.files[0].content);
  await assert.rejects(receive(altered),/native replay mismatch/);
  const forged=structuredClone(input),last=forged.files.at(-1),report=JSON.parse(last.content);
  report.engineeringApproved=true;report.completeAccessVerified=true;
  last.content=JSON.stringify(report,null,2)+'\n';last.sha256=await sha256(last.content);
  await assert.rejects(receive(forged),/native replay mismatch/);
  const next=asMixed((await make(i,-.02,true,2,i)).raw),revised=await mixed(next);
  await assert.rejects(receive({trustedInput:next,files:out.files}),/native replay mismatch/);
  await assert.rejects(receive({trustedInput:next,files:[revised.files[0],out.files[1],revised.files[2]]}),/native replay mismatch/);
  const updated=await receive({trustedInput:next,files:revised.files});
  assert.equal(updated.receipt.selectedScopeClear,false);
  assert.equal(updated.report.checks.find(c=>c.kernel==='circular').status,'bare-envelope-conflict');
  assert.deepEqual(updated.report.checks.find(c=>c.kernel==='rectangular').evidence,accepted.report.checks.find(c=>c.kernel==='rectangular').evidence);
  const missing=structuredClone(trustedInput);delete missing.obstacles[1].wrappingSource;
  const partial=await mixed(missing);
  const reopened=await receive({trustedInput:missing,files:partial.files});
  assert.equal(reopened.receipt.nativeReplayVerified,true);
  assert.equal(reopened.receipt.selectedScopeClear,false);
  assert.equal(reopened.report.unreviewed[0].reason,'missing-explicit-obstacle-basis');
  await assert.rejects(receive({trustedInput:missing,files:out.files}));
 }
});

test('sloped straight pipes use one-sided capsule clearance proof without inferring collision',async()=>{
 const asMixed=({pipes,...shared})=>({...shared,obstacles:pipes.map(p=>({objectId:p.objectId,geometrySource:p.geometrySource,wrappingM:p.insulationM,wrappingSource:p.insulationSource}))});
 for(const i of [0,1]){
  const slope=.08+.08*i;
  const trustedInput=asMixed((await make(i,.12,true,1,i,slope)).raw);
  const saved=JSON.stringify(trustedInput);
  const issued=await mixed(trustedInput),accepted=await receive({trustedInput,files:issued.files});
  const circle=accepted.report.checks.find(c=>c.kernel==='circular').evidence,rect=accepted.report.checks.find(c=>c.kernel==='rectangular').evidence;
  assert.equal(circle.classificationMethod,'capsule-containment-clearance-proof');
  assert.equal(circle.bareRelation,null);assert.equal(circle.wrappedRelation,null);
  assert.ok(Math.abs(circle.capsule.marginM-.05)<1e-8);
  assert.equal(accepted.receipt.selectedScopeClear,true);
  assert.equal(accepted.receipt.completeAccessVerified,false);
  assert.equal(accepted.receipt.engineeringApproved,false);
  assert.equal(JSON.stringify(trustedInput),saved);
  for(const [revision,gap,margin] of [[2,.07,0],[3,-.02,-.09]]){
   const current=asMixed((await make(i,gap,true,revision,i,slope)).raw),out=await mixed(current);
   await assert.rejects(receive({trustedInput:current,files:issued.files}));
   const reopened=await receive({trustedInput:current,files:out.files});
   const unknown=reopened.report.unreviewed.find(c=>c.objectId==='MAINT-PIPE');
   assert.equal(unknown.reason,'nonhorizontal-finite-envelope-unsupported');
   assert.ok(Math.abs(unknown.capsule.marginM-margin)<1e-8);
   assert.equal(reopened.report.checks.some(c=>c.objectId==='MAINT-PIPE'),false);
   assert.equal(reopened.receipt.selectedScopeClear,false);
   assert.deepEqual(reopened.report.checks.find(c=>c.kernel==='rectangular').evidence,rect);
  }
 }
});

import {createBimProject} from '../../dist/core/bim-model.js';
import {checkPipeClearances} from '../../dist/core/mep-layout/pipe-clearance.js';

test('native pipe clearance across independently generated building scales and axis directions',async()=>{
 const source='independent synthetic geometry and clearance conditions';
 for(const [name,floorCount,width,depth,diameter,wrapping,axis] of [['small-office',1,28,18,.10,.02,'diagonal'],['large-office',3,40,28,.20,.03,'vertical']]){
  const base=createBimProject({id:name,name,floorCount,width,depth}),levelId=base.levels.at(-1).id;
  const zone={id:'ZONE',kind:'maintenance',hostId:'EQUIPMENT',levelId,minLocalM:[2,2,1],maxLocalM:[4,4,2],requiredClearanceM:.05,source};
  const common={typeId:null,materialId:null,phase:'new',locked:false,description:source,classification:null,properties:[],levelId};
  base.bim.systems.push({id:'PIPE-SYSTEM',name:source,discipline:'plumbing',description:source});
  base.bim.elements.push({...common,id:'EQUIPMENT',name:'Equipment',category:'equipment',systemId:null,geometry:{kind:'box',x:2,y:2,z:.4,width:2,depth:2,height:.4,rotation:0}});
  const makePipe=(id,gap,other=false)=>{
   const radius=diameter/2+wrapping,offset=radius+.05+gap;
   const points=other?[[2.5,2.5,2+offset],[3.5,3.5,2+offset]]:axis==='vertical'?[[4+offset,3,1.25],[4+offset,3,1.75]]:[[2.5,2.5,2+offset+.12],[3.5,3.5,2+offset]];
   return {...common,id,name:id,category:'pipe',systemId:'PIPE-SYSTEM',geometry:{kind:'segment',section:'circle',start:points[0],end:points[1],diameter,wallThickness:.005}};
  };
  const make=async(gap,revision,reverse=false)=>{
   const p=structuredClone(base);p.revision=revision;p.bim.elements.push(makePipe('TARGET',gap),makePipe('CONTROL',.20,true));
   if(reverse){const g=p.bim.elements.find(e=>e.id==='TARGET').geometry;[g.start,g.end]=[g.end,g.start];}
   const project=normalizeBuildingProject(p);
   return {project,expectedProjectSHA256:await hashJSON(project),pipes:['TARGET','CONTROL'].map(objectId=>({objectId,geometrySource:source,insulationM:wrapping,insulationSource:source})),zones:[zone],pipePairs:[]};
  };
  const check=(r,id)=>r.checks.find(c=>c.objectIds[0]===id);
  let original,control;
  for(const [i,gap,expected] of [[0,.05,'clear-for-declared-envelope'],[1,0,'boundary-review'],[2,-.04,'insufficient-clearance'],[3,-.08,'envelope-conflict']]){
   const raw=await make(gap,base.revision+i),snapshot=JSON.stringify(raw),out=await checkPipeClearances(raw),target=check(out,'TARGET');
   assert.equal(target.status,expected);assert.ok(Math.abs(target.marginM-gap)<1e-8);assert.equal(out.scopeClear,i===0);assert.equal(out.engineeringApproved,false);assert.equal(out.readyForConstruction,false);assert.equal(JSON.stringify(raw),snapshot);
   const reversed=await checkPipeClearances(await make(gap,base.revision+i,true));assert.ok(Math.abs(check(reversed,'TARGET').marginM-gap)<1e-8);assert.equal(check(reversed,'TARGET').status,expected);
   if(i===0){original=raw;control=check(out,'CONTROL');}else{assert.deepEqual(check(out,'CONTROL'),control);await assert.rejects(checkPipeClearances({...original,project:raw.project}),/stale or mismatched/);}
   const missing=structuredClone(raw);delete missing.pipes[0].insulationSource;await assert.rejects(checkPipeClearances(missing));
   console.log(JSON.stringify({name,floorCount,width,depth,axis,gap,targetMarginM:target.marginM,status:target.status,reverseStatus:check(reversed,'TARGET').status,unchangedControl:true}));
  }
 }
});

import {runMixedMaintenanceTool,receiveMixedMaintenanceProductionEvidence,MIXED_MAINTENANCE_TOOL} from '../../dist/core/project-tasks/mixed-maintenance-production.js';
test('explicit cross-level maintenance uses the same building elevation datum in production and receipt replay',async()=>{
 for(const i of [0,1]){
  const build=async(gap,revision)=>{
   const {raw,productionInput}=await make(i,gap,true,revision,i),p=productionInput.project;
   const host=p.levels.find(l=>l.id===raw.selection.levelId),other=p.levels.find(l=>l.id!==host.id&&l.buildingId===host.buildingId),dz=other.elevation-host.elevation;
   assert.notEqual(dz,0);
   const pipe=p.bim.elements.find(e=>e.id==='MAINT-PIPE');pipe.levelId=other.id;
   for(const k of ['start','end'])pipe.geometry[k][2]-=dz;
   const duct=structuredClone(p.bim.elements.find(e=>e.id==='DUCT-'+i));duct.id='CROSS-DUCT';duct.name='Explicit cross-level duct';duct.levelId=other.id;
   const {minLocalM:lo,maxLocalM:hi}=raw.zone,h=.2+.04*i,z=hi[2]+h/2+gap-dz,y=(lo[1]+hi[1])/2;
   duct.geometry={...duct.geometry,start:[lo[0]-.2,y,z],end:[hi[0]+.2,y,z],height:h,width:.2};p.bim.elements.push(duct);
   productionInput.project=normalizeBuildingProject(p);const digest=await hashJSON(productionInput.project);
   productionInput.finishOptions.expectedProjectSHA256=digest;productionInput.finishOptions.expectedRevision=p.revision;
   for(const pair of productionInput.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=p.revision;}
   const obstacles=raw.pipes.map(q=>({objectId:q.objectId,geometrySource:q.geometrySource,wrappingM:q.insulationM,wrappingSource:q.insulationSource,...(q.objectId==='MAINT-PIPE'?{crossLevel:true}:{})}));
   obstacles.push({objectId:duct.id,geometrySource:src,wrappingM:.02,wrappingSource:src,crossLevel:true});
   return {...productionInput,selection:raw.selection,zone:raw.zone,obstacles};
  };
  let prior,control;
  for(const [revision,gap,status] of [[1,.12,'clear-for-declared-envelope'],[2,0,'bare-boundary-review'],[3,-.02,'bare-envelope-conflict']]){
   const input=await build(gap,revision),snapshot=JSON.stringify(input),out=await runMixedMaintenanceTool(MIXED_MAINTENANCE_TOOL,input),{report,reviewFiles}=out.results;
   const circular=report.checks.find(c=>c.objectId==='MAINT-PIPE'),rectangular=report.checks.find(c=>c.objectId==='CROSS-DUCT'),same=report.checks.find(c=>c.objectId==='DUCT-'+i);
   assert.equal(report.crossLevelSelections.length,2);assert.ok(report.crossLevelSelections.every(c=>Math.sign(c.elevationOffsetM)===(i===0?1:-1)));
   assert.equal(circular.status,status);assert.equal(rectangular.status,status);
   assert.ok(Math.abs(circular.evidence.bareRelation.radialGapM-gap)<1e-8);assert.ok(Math.abs(circular.evidence.capsule.marginM-(gap-.07))<1e-8);
   assert.ok(Math.abs(rectangular.evidence.bareRelation.maxSignedProjectionGapM-gap)<1e-8);
   assert.equal(report.selectedScopeClear,revision===1);assert.equal(report.completeAccessVerified,false);assert.equal(report.engineeringApproved,false);assert.equal(out.results.upstream.knownSubtotal,7379.2);
   const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cross-level-maintenance-'));
   try{for(const f of reviewFiles)fs.writeFileSync(path.join(dir,f.name),f.content);const readback=reviewFiles.map(f=>({...f,content:fs.readFileSync(path.join(dir,f.name),'utf8')}));const received=await receiveMixedMaintenanceProductionEvidence(input,readback);assert.equal(received.receipt.nativeReplayVerified,true);assert.deepEqual(received.productionResult,out);}finally{fs.rmSync(dir,{recursive:true,force:true});}
   if(prior){await assert.rejects(receiveMixedMaintenanceProductionEvidence(input,prior));assert.deepEqual(same,control);}else control=same;
   prior=reviewFiles;
   const unmarked=structuredClone(input);delete unmarked.obstacles[0].crossLevel;await assert.rejects(runMixedMaintenanceTool(MIXED_MAINTENANCE_TOOL,unmarked),/cross-level selection required/);
   const missing=structuredClone(input);delete missing.obstacles[0].wrappingSource;const partial=(await runMixedMaintenanceTool(MIXED_MAINTENANCE_TOOL,missing)).results.report;assert.equal(partial.selectedScopeClear,false);assert.ok(partial.unreviewed.some(c=>c.objectId==='MAINT-PIPE'&&c.reason==='missing-explicit-obstacle-basis'));assert.deepEqual(partial.checks.find(c=>c.objectId==='DUCT-'+i),same);
   assert.equal(JSON.stringify(input),snapshot);
   console.log(JSON.stringify({hostLevel:report.location.levelId,offsetM:report.crossLevelSelections[0].elevationOffsetM,gap,circular:circular.status,rectangular:rectangular.status,knownSubtotal:out.results.upstream.knownSubtotal,receivedFiles:reviewFiles.length}));
  }
 }
});
