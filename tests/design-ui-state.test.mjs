import test from 'node:test';
import assert from 'node:assert/strict';
import {upsertDesignRecord,designRequestIdentity} from '../dist/design-ui.js';
import {sceneKey} from '../dist/core/facade-scene.js';
import {DEFAULT_APPEARANCE} from '../dist/core/design-agent.js';
import {createFacadeProject,serializeFacadeProject,parseFacadeProject} from '../dist/core/facade-io.js';

// Protocol fixtures for state transitions only; these are never delivered as AI output.
const run=(role,id)=>({id,role,provider:'cloudflare',model:'test-fixture',startedAt:'2026-12-06T01:00:00.000Z',completedAt:'2026-12-06T01:00:01.000Z',latencyMs:1000,requestIds:['test-request'],usage:{inputTokens:10,outputTokens:20,totalTokens:30},attempts:1,repairs:0,inputHash:'a'.repeat(64),outputHash:'b'.repeat(64)});
const record=(id='designer-1')=>({brief:'任务书。\n\n本轮反馈：保留水平层次。',scope:'retrofit',proposal:{schemaVersion:1,briefSummary:'测试三种表达。',alternatives:['a','b','c'].map((id,i)=>({id,name:'测试方案'+i,intent:'测试可编辑方案与来源保存。',composition:{rhythm:'重复',hierarchy:'主次',proportion:'既有比例'},appearance:{...structuredClone(DEFAULT_APPEARANCE),pattern:['none','horizontal','vertical'][i]},operations:[],tradeoffs:['测试取舍'],unverified:['测试记录']}))},critique:null,runs:[run('designer',id)]});
const reviewed=entry=>({...structuredClone(entry),critique:{summary:'测试评议。',recommendedId:'b',reviews:['a','b','c'].map(alternativeId=>({alternativeId,strengths:['测试优点'],concerns:['测试问题'],nextStep:'继续设计'}))},runs:[entry.runs[0],run('critic','critic-'+entry.runs[0].id)]});

test('completed designer-only record survives project save before a critic result exists',()=>{
  const project=createFacadeProject(),entry=record();
  project.designRuns=upsertDesignRecord(project.designRuns,entry);
  // Cancelling the pending critic performs no further history mutation.
  const restored=parseFacadeProject(serializeFacadeProject(project));
  assert.equal(restored.designRuns.length,1);
  assert.equal(restored.designRuns[0].critique,null);
  assert.deepEqual(restored.designRuns[0].proposal,entry.proposal);
  assert.match(restored.designRuns[0].brief,/本轮反馈/);
  assert.equal(restored.designRuns[0].runs[0].id,'designer-1');
});

test('later critique upgrades the same designer record without duplicate proposals or mutating its input',()=>{
  const original=[record()],before=structuredClone(original),finished=reviewed(original[0]);
  const upgraded=upsertDesignRecord(original,finished);
  assert.deepEqual(original,before);
  assert.equal(upgraded.length,1);
  assert.equal(upgraded[0].critique.recommendedId,'b');
  assert.deepEqual(upgraded[0].runs.map(run=>run.role),['designer','critic']);
  assert.deepEqual(upsertDesignRecord(upgraded,finished),upgraded);
});

test('history cap evicts only older runs and invalid review cannot replace the saved designer result',()=>{
  let history=[];for(let i=0;i<11;i++)history=upsertDesignRecord(history,record('designer-'+i));
  assert.equal(history.length,10);assert.equal(history[0].runs[0].id,'designer-1');
  const before=structuredClone(history),bad=reviewed(history.at(-1));bad.critique.recommendedId='missing';
  assert.throws(()=>upsertDesignRecord(history,bad));assert.deepEqual(history,before);
  const upgraded=upsertDesignRecord(history,reviewed(history.at(-1)));
  assert.equal(upgraded.length,10);assert.equal(upgraded[0].runs[0].id,'designer-1');
});

test('concept proposal identity expires on retrofit selection while physical geometry is unchanged',()=>{
  const project=createFacadeProject();project.currentDesign.scope='concept';project.currentDesign.brief='允许调整窗洞比例。';
  const physical=sceneKey(project.current),request=designRequestIdentity(project);
  project.currentDesign.scope='retrofit';
  assert.equal(sceneKey(project.current),physical);
  assert.notEqual(designRequestIdentity(project),request);
  project.currentDesign.scope='concept';assert.equal(designRequestIdentity(project),request);
  project.currentDesign.brief='保留窗洞，降低色彩对比。';assert.notEqual(designRequestIdentity(project),request);
});

test('request identity includes project and locked objects but permits harmless metadata updates',()=>{
  const project=createFacadeProject(),request=designRequestIdentity(project);
  project.name='重命名项目';project.current.name='重命名模型';project.current.revision++;
  assert.equal(designRequestIdentity(project),request);
  const locked=structuredClone(project);locked.current.windows[0].locked=true;
  assert.notEqual(designRequestIdentity(locked),request);
  const otherProject=structuredClone(project);otherProject.id='other-project';
  assert.notEqual(designRequestIdentity(otherProject),request);
});
