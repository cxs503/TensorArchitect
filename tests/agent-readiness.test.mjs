import test from 'node:test';
import assert from 'node:assert/strict';
import {agentServiceStatus} from '../server/agent-service.js';

function configuredEnvironment() {
  const mustNotExecute=()=>{throw new Error('Status reads must not execute a model, module, database query or coordinator');};
  return {AI:{run:mustNotExecute},AGENT_MODULE_LOADER:{load:mustNotExecute},MISSION_DB:{prepare:mustNotExecute,batch:mustNotExecute},AGENT_COORDINATOR:{getByName:mustNotExecute}};
}
const allOperations=['createGoal','submitModule','runModule','continueTask'];

test('operation readiness separates model-backed goals from model-free submission and reuse',()=>{
  const cases=[
    {missing:[],blocked:[],reason:null},
    {missing:['AI'],blocked:['createGoal','continueTask'],reason:'任务规划模型尚未连接。'},
    {missing:['AGENT_MODULE_LOADER'],blocked:allOperations,reason:'模块隔离执行尚未连接。'},
    {missing:['MISSION_DB'],blocked:allOperations,reason:'任务与工具库尚未连接。'},
    {missing:['AGENT_COORDINATOR'],blocked:allOperations,reason:'持久任务执行尚未连接。'},
  ];
  for(const row of cases){
    const env=configuredEnvironment();for(const field of row.missing)delete env[field];
    const status=agentServiceStatus(env);
    for(const operation of allOperations){
      const blocked=row.blocked.includes(operation);
      assert.deepEqual(status.operations[operation],{configured:!blocked,reasons:blocked?[row.reason]:[]},row.missing+' / '+operation);
    }
    assert.deepEqual(status.operations.executeBuiltinTool,{configured:true,reasons:[]});
    assert.equal(status.configured,row.missing.length===0);
  }
  const status=agentServiceStatus({});
  assert.equal(status.operations.createGoal.reasons.length,4);assert.equal(status.operations.submitModule.reasons.length,3);
  assert.deepEqual(status.operations.executeBuiltinTool,{configured:true,reasons:[]});
});

test('operation readiness requires callable storage/coordinator bindings and valid model configuration',()=>{
  const cases=[
    {patch:{MISSION_DB:{prepare(){}}},operation:'submitModule',reason:'任务与工具库尚未连接。'},
    {patch:{MISSION_DB:{prepare:true,batch(){}}},operation:'runModule',reason:'任务与工具库尚未连接。'},
    {patch:{AGENT_COORDINATOR:{getByName:true}},operation:'submitModule',reason:'持久任务执行尚未连接。'},
    {patch:{AGENT_MODULE_LOADER:{load:true}},operation:'runModule',reason:'模块隔离执行尚未连接。'},
    {patch:{DESIGN_PROVIDER:'unknown-provider'},operation:'createGoal',reason:'任务规划模型尚未连接。'},
  ];
  for(const {patch,operation,reason} of cases){
    const status=agentServiceStatus({...configuredEnvironment(),...patch});
    assert.deepEqual(status.operations[operation],{configured:false,reasons:[reason]});
    assert.deepEqual(status.operations.executeBuiltinTool,{configured:true,reasons:[]});
  }
});

test('additive operation readiness keeps legacy capability support flags and both native loader interfaces',()=>{
  const unavailable=agentServiceStatus({});
  assert.equal(unavailable.apiVersion,1);assert.equal(unavailable.capabilities.goalTasks,true);assert.equal(unavailable.capabilities.moduleReuse,true);
  assert.equal(unavailable.operations.createGoal.configured,false);assert.equal(unavailable.operations.runModule.configured,false);
  assert.equal(unavailable.capabilities.engineeringApproved,false);assert.equal(unavailable.capabilities.blenderRendering,false);
  const env=configuredEnvironment();env.AGENT_MODULE_LOADER={get(){throw new Error('Status must not invoke a loader');}};
  assert.ok(allOperations.every(operation=>agentServiceStatus(env).operations[operation].configured));
  delete env.AI;const modelFree=agentServiceStatus(env);
  assert.equal(modelFree.configured,false);assert.equal(modelFree.capabilities.externalModuleSubmission,true);
  assert.equal(modelFree.operations.submitModule.configured,true);assert.equal(modelFree.operations.runModule.configured,true);
});
