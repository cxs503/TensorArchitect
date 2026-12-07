import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {agentSceneMesh} from '../dist/core/agent-scene.js';
import {
  agentTaskPayload, agentFeedbackPayload, agentSubmissionIdentity, agentTaskPresentation,
  agentTaskIsActive, agentCanContinue, agentCheckCounts, agentArtifactURL, agentTaskURL,
  agentModulePresentation, agentRequest, projectAgentMesh,
} from '../dist/agent-ui.js';

const taskId='a_12345678-1234-1234-1234-123456789abc';
const scene={format:'tensorarchitect-agent-scene',version:1,name:'独立视图验证',units:'m',site:{boundary:[[-20,-10],[80,-10],[80,50],[-20,50]]},objects:[
  {id:'pavilion',name:'可移动展亭',kind:'pavilion',geometry:{type:'box',x:10,y:15,z:0,width:10,depth:7,height:4},material:{color:'#699586'}},
  {id:'walk',name:'南北步道',kind:'path',geometry:{type:'path',points:[[35,0],[35,40]],width:3,z:0,height:.1},material:{color:'#b4bba4'}},
],assumptions:[]};

test('new commissions preserve arbitrary user goals without an implicit building or courtyard baseline',()=>{
  const park=agentTaskPayload({brief:'  设计一个公园，保留西侧入口。  ',conditions:'场地 100 × 80 米，环路宽 3 米。',title:'公园',project:{id:'courtyard'},idempotencyKey:'create-a'});
  assert.deepEqual(park,{brief:'设计一个公园，保留西侧入口。\n\n补充条件：\n场地 100 × 80 米，环路宽 3 米。',title:'公园',idempotencyKey:'create-a'});
  assert.equal(Object.hasOwn(park,'project'),false);
  assert.equal(agentTaskPayload({brief:'设计一个雕塑展台'}).brief,'设计一个雕塑展台');
  assert.throws(()=>agentTaskPayload({brief:' '}),/目标/);
  assert.throws(()=>agentTaskPayload({brief:'字'.repeat(5999),conditions:'额外要求'}),/6000/);
  assert.throws(()=>agentTaskPayload({brief:'设计',title:'字'.repeat(121)}),/120/);
});

test('network uncertainty retries the same submission identity until its content changes',()=>{
  let next=0;const newKey=()=>`create-${++next}`;
  const payload={brief:'设计公园',title:'A'};
  const first=agentSubmissionIdentity(payload,null,newKey);
  assert.equal(first.key,'create-1');
  assert.equal(agentSubmissionIdentity({...payload,idempotencyKey:'ignored'},first,newKey),first);
  assert.equal(next,1);
  const changed=agentSubmissionIdentity({...payload,brief:'设计校园'},first,newKey);
  assert.equal(changed.key,'create-2');
  assert.notEqual(changed.signature,first.signature);
});

test('feedback uses the observed revision and remains unavailable during active work',()=>{
  const task={id:taskId,status:'needs-review',revision:8};
  assert.deepEqual(agentFeedbackPayload(task,'  将活动区移到东侧  ','continue-1'),{feedback:'将活动区移到东侧',expectedRevision:8,idempotencyKey:'continue-1'});
  for(const status of ['queued','running','planning']){
    assert.equal(agentTaskIsActive({...task,status}),true);
    assert.equal(agentCanContinue({...task,status}),false);
    assert.throws(()=>agentFeedbackPayload({...task,status},'继续'),/尚不能/);
  }
  for(const status of ['failed','needs-input','completed'])assert.equal(agentCanContinue({...task,status}),true);
  assert.equal(agentCanContinue({...task,canContinue:false}),false);
  assert.equal(agentCanContinue({...task,budget:{exhausted:true}}),false);
  assert.equal(agentCanContinue({...task,readOnly:true}),false);
  assert.equal(agentCanContinue({...task,iteration:3,budget:{maxRounds:3}}),false);
  assert.equal(agentCanContinue({...task,budget:{modelCalls:6,maxModelCalls:6}}),false);
  assert.equal(agentCanContinue({...task,iteration:2,budget:{maxRounds:3,modelCalls:4,maxModelCalls:6}}),true);
  assert.throws(()=>agentFeedbackPayload({...task,revision:undefined},'继续'),/版本/);
  assert.throws(()=>agentFeedbackPayload(task,' '),/修改要求/);
});

test('display distinguishes missing checks and unknown states from successful execution',()=>{
  assert.deepEqual(agentCheckCounts({counts:{pass:999},checks:[{status:'pass'},{status:'fail'},{status:'unknown'},{status:'invented-pass'}]}),{pass:1,fail:1,unknown:2});
  assert.deepEqual(agentCheckCounts(null),{pass:0,fail:0,unknown:0});
  assert.equal(agentTaskPresentation('unknown-future-state').tone,'muted');
  assert.equal(agentTaskPresentation('needs-review').tone,'review');
  assert.equal(agentModulePresentation({reused:true}).label,'复用已有模块');
  assert.equal(agentModulePresentation({reused:false}).label,'本次开发模块');
  assert.equal(agentModulePresentation({}).tone,'muted');
});

test('download paths bind to the actual task and visible revision without accepting arbitrary URLs',()=>{
  const task={id:taskId,revision:9,scene,module:{id:'path-generator'}};
  assert.equal(agentArtifactURL(task,'obj'),`/api/agent/tasks/${taskId}/artifacts/obj?revision=9`);
  assert.equal(agentArtifactURL(task,'obj',{iteration:2}),`/api/agent/tasks/${taskId}/artifacts/obj?iteration=2&revision=9`);
  assert.equal(agentArtifactURL(task,'blender'),`/api/agent/tasks/${taskId}/artifacts/blender?revision=9`);
  assert.ok(agentArtifactURL(task,'module-bundle'));
  assert.equal(agentArtifactURL(task,'obj',{iteration:-1}),null);
  assert.equal(agentArtifactURL({...task,scene:null},'obj'),null);
  assert.equal(agentArtifactURL({...task,module:null},'module'),null);
  assert.ok(agentArtifactURL({...task,scene:null,module:null},'report'));
  for(const id of ['../private','../a/artifacts/report','https://foreign.example','a/b',''])assert.equal(agentArtifactURL({...task,id},'json'),null);
  for(const format of ['javascript:alert(1)','../../private','https://foreign.example'])assert.equal(agentArtifactURL(task,format),null);
});

test('historical task links identify saved rounds and reject unsafe or ambiguous versions',()=>{
  assert.equal(agentTaskURL(taskId),`./agent.html?id=${taskId}`);
  assert.equal(agentTaskURL(taskId,1),`./agent.html?id=${taskId}&iteration=1`);
  for(const iteration of [0,-1,1.5,NaN,Infinity,'1','../../'])assert.equal(agentTaskURL(taskId,iteration),null);
  assert.equal(agentTaskURL('../other',1),null);
});

test('read-only polling does not post, and failed writes retain current task conflict evidence',async()=>{
  const calls=[],task={id:taskId,revision:12,status:'running'};
  const fetcher=async(path,options)=>{calls.push({path,options});return new Response(JSON.stringify({task}),{headers:{'content-type':'application/json'}});};
  assert.deepEqual(await agentRequest('/api/agent/tasks/'+taskId,{fetcher}),{task});
  assert.equal(calls[0].options.method,'GET');assert.equal(calls[0].options.body,undefined);
  assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.cache,'no-store');
  await assert.rejects(agentRequest('/api/agent/tasks/'+taskId+'/continue',{method:'POST',body:{feedback:'继续',expectedRevision:10},fetcher:async(_path,options)=>{
    assert.equal(JSON.parse(options.body).expectedRevision,10);
    return new Response(JSON.stringify({error:{code:'revision_conflict',message:'任务已改变'},task}),{status:409});
  }}),error=>error.code==='revision_conflict'&&error.task.revision===12&&error.status===409);
  await assert.rejects(agentRequest('https://foreign.example/api/agent/tasks',{fetcher}),/地址无效/);
  await assert.rejects(agentRequest('/api/agent/../private',{fetcher}),/地址无效/);
  await assert.rejects(agentRequest('/api/agent/tasks',{fetcher:async()=>new Response('<html>Unavailable</html>',{status:502})}),/未返回可读取/);
});

test('real scene geometry projects north up in plan, retains object identity and changes when edited',()=>{
  const mesh=agentSceneMesh(scene),projection=projectAgentMesh(mesh,{mode:'plan',width:800,height:500});
  assert.ok(projection.faces.length>0);
  assert.ok(projection.faces.some(face=>face.id==='pavilion'));
  assert.ok(projection.faces.some(face=>face.id==='walk'));
  assert.ok(projection.projectPoint([35,40,0]).y<projection.projectPoint([35,0,0]).y);
  assert.ok(projection.projectPoint([40,0,0]).x>projection.projectPoint([0,0,0]).x);
  const moved=structuredClone(scene);moved.objects[0].geometry.x=50;
  const next=projectAgentMesh(agentSceneMesh(moved),{mode:'plan',width:800,height:500});
  const originalFace=projection.faces.find(face=>face.id==='pavilion'),movedFace=next.faces.find(face=>face.id==='pavilion');
  assert.ok(movedFace.points[0].x>originalFace.points[0].x);
  for(const face of projection.faces)for(const point of face.points)for(const key of ['x','y','depth'])assert.ok(Number.isFinite(point[key]));
  const side=projectAgentMesh(mesh,{mode:'3d',yaw:0,pitch:.5});
  assert.notDeepEqual(side.faces.find(face=>face.id==='pavilion').points,originalFace.points);
});

test('homepage and specialist entry separate new goals from an explicitly selected existing project',async()=>{
  const [home,specialist,workspace]=await Promise.all(['index.html','building-mission.html','agent.html'].map(path=>readFile(new URL('../dist/'+path,import.meta.url),'utf8')));
  assert.match(home,/data-agent-page="home"/);
  assert.match(home,/<textarea id="agent-brief"[^>]*><\/textarea>/);
  assert.doesNotMatch(home,/id="commission-source"|name="source"|data-mission-page="home"/);
  assert.match(home,/href="\.\/building-mission\.html"/);
  assert.match(specialist,/data-mission-page="home"/);
  assert.match(specialist,/id="commission-source"/);
  assert.match(workspace,/data-agent-page="task"/);
  assert.match(workspace,/<canvas id="agent-scene"[^>]* hidden/);
  assert.doesNotMatch(workspace,/courtyard-blender-hero/);
});
