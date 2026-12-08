/** Requires the root production catalog integration of the advanced tools. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesignProduction,createProductionTask,runDesignProduction} from '../dist/core/design-production.js';
import {productionInputUnit,productionOutputUnit} from '../dist/core/production-tools.js';
import {createStructuralDesignExample} from '../dist/core/structural-design.js';

const taskBy=(r,id)=>r.tasks.find(t=>t.id===id);
const binding=(targetPath,id,path,unit)=>({targetPath,source:{kind:'task',id,path,unit},targetUnit:unit});
const time={createdAt:'2026-12-08T16:00:00.000Z'};

test('advanced production unit metadata resolves full-envelope paths and force/moment indices',()=>{
  assert.equal(productionInputUnit('structure.frame3d.modal',['model']),'frame3d-model');
  assert.equal(productionOutputUnit('structure.frame3d.modal',['results','modes','0','frequency']),'Hz');
  assert.equal(productionOutputUnit('structure.frame3d.modal',['results','massSummary','Y','physicalMass']),'kg');
  assert.equal(productionOutputUnit('structure.frame3d.modal',['results','modes','0','participation','Y','effectiveMass']),'kg');
  assert.equal(productionOutputUnit('structure.frame3d.buckling',['results','criticalLoadFactor']),'1');
  for(let i=0;i<12;i++)assert.equal(productionOutputUnit('structure.frame3d.response-spectrum',['results','members','0','localEndForcePeak',String(i)]),i%6<3?'N':'N·m');
  assert.equal(productionOutputUnit('structure.frame3d.response-spectrum',['results','members','0','localEndForcePeak','12']),null);
});
test('BIM model task feeds wrapped advanced model and modal mass feeds an explicit attached mass with traceable units',async()=>{
  const e=createStructuralDesignExample(),w=createDesignProduction({project:e.project,name:'Synthetic advanced analysis binding verification'});w.requiredDisciplines=['structure'];
  const build=createProductionTask('structure.model.from-bim',{taskId:'build',project:e.project});build.input={...e.builderInput,project:null};build.objectIds=['SYNTH-COLUMN','SYNTH-BEAM'];
  const first=createProductionTask('structure.frame3d.modal',{taskId:'modal',project:e.project,example:true});first.input.model=null;first.input.options.modeCount=12;first.bindings=[binding(['model'],'build',['results','model'],'frame3d-model')];first.objectIds=[...build.objectIds];
  const second=createProductionTask('structure.frame3d.modal',{taskId:'added-mass',project:e.project,example:true});second.input.model=null;second.input.options.modeCount=12;
  second.input.mass.nodalMasses=[{nodeId:'N3',translation:[0,0,0],rotation:[0,0,0],source:'Synthetic pipeline test: explicitly reuse source physical Y mass as added X mass; not a project assumption.'}];
  second.bindings=[binding(['model'],'build',['results','model'],'frame3d-model'),binding(['mass','nodalMasses','0','translation','0'],'modal',['results','massSummary','Y','physicalMass'],'kg')];second.objectIds=[...build.objectIds];
  w.tasks=[second,first,build];const r=await runDesignProduction(w,time),a=taskBy(r,'modal'),b=taskBy(r,'added-mass');
  assert.equal(taskBy(r,'build').status,'prepared');assert.equal(a.status,'calculated',JSON.stringify(a.error));assert.equal(b.status,'calculated',JSON.stringify(b.error));
  assert.deepEqual(a.input.model,taskBy(r,'build').result.results.model);
  const mass=a.result.results.massSummary.Y.physicalMass;assert.equal(b.input.mass.nodalMasses[0].translation[0],mass);
  assert.ok(Math.abs(b.result.results.massSummary.X.physicalMass-2*mass)<1e-7);
  assert.equal(b.upstream.find(u=>u.taskId==='modal'||u.id==='modal')?.unit??b.upstream.at(-1).unit,'kg');
  assert.ok(b.upstream.some(u=>u.resultSHA256===a.resultSHA256));assert.equal(r.readyForConstruction,false);
});
test('failed spectrum mass threshold blocks dependent tasks while retaining calculated evidence',async()=>{
  const w=createDesignProduction(),a=createProductionTask('structure.frame3d.response-spectrum',{taskId:'spectrum',example:true}),b=createProductionTask('structure.frame3d.modal',{taskId:'dependent',example:true});
  a.input.options.modeCount=2;b.dependsOn=['spectrum'];w.tasks=[b,a];const r=await runDesignProduction(w,time),failed=taskBy(r,'spectrum');
  assert.equal(failed.status,'requires-correction');assert.equal(failed.result.results.massCheck.passed,false);assert.ok(failed.resultSHA256);assert.equal(taskBy(r,'dependent').status,'blocked');
});
