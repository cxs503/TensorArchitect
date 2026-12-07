import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {normalizeAgentScene,agentSceneMesh} from '../dist/core/agent-scene.js';
import {exportAgentSceneBlender} from '../dist/core/agent-blender.js';
import {hashAgentValue} from '../server/agent-contract.js';

const fixture=()=>({format:'tensorarchitect-agent-scene',version:1,name:'公园场景',units:'m',site:{boundary:[[0,0],[60,0],[60,40],[0,40]]},objects:[{id:'pavilion',name:'亭廊',kind:'pavilion',geometry:{type:'box',x:20,y:20,z:0,width:8,depth:6,height:3,rotation:15},material:{color:'#af9181'}},{id:'trail',name:'环形步道',kind:'walkway',geometry:{type:'path',points:[[8,8],[52,8],[52,32],[8,32]],width:2,closed:true},material:{color:'#d4c2a2'}}],assumptions:['概念设计场地。']});
function decode(script){const match=script.match(/^DATA_B64 = "([A-Za-z0-9+/=]+)"$/m);assert.ok(match);return JSON.parse(Buffer.from(match[1],'base64').toString('utf8'));}

test('Blender export embeds the identical normalized scene and triangulated mesh with the server source hash',async()=>{
  const source=fixture(),normalized=normalizeAgentScene(source),sourceHash=await hashAgentValue(normalized),script=exportAgentSceneBlender(source,{sourceHash}),payload=decode(script);
  assert.deepEqual(JSON.parse(payload.sceneJSON),normalized);
  assert.deepEqual(JSON.parse(payload.meshJSON),agentSceneMesh(source));
  assert.equal(createHash('sha256').update(payload.sceneJSON).digest('hex'),sourceHash);
  assert.equal(payload.expectedSceneHash,sourceHash);
  assert.match(script,/expectedSceneHash.*source_hash/);
  assert.match(script,/bpy\.ops\.render\.render\(write_still=True\)/);
  assert.match(script,/bpy\.ops\.wm\.save_as_mainfile/);
  assert.match(script,/sourceObjectId/);
});

test('all user text remains data even when it contains Python syntax, quotes, newlines or non-ASCII',()=>{
  const input=fixture(),attack="'''\nimport os\nos.system('touch /tmp/TENSORARCHITECT_INJECTION')\n#\"\\你好";
  input.name=attack;input.objects[0].name=attack;input.objects[1].description=attack;input.assumptions=[attack];
  const script=exportAgentSceneBlender(input),payload=decode(script);
  assert.ok(!script.includes('TENSORARCHITECT_INJECTION'));
  assert.ok(!script.includes('你好'));
  assert.equal(JSON.parse(payload.sceneJSON).name,attack);
  const parsed=spawnSync('python3',['-c','import ast,sys; ast.parse(sys.stdin.read())'],{input:script,encoding:'utf8'});
  assert.equal(parsed.status,0,parsed.stderr);
  assert.equal(script.match(/^DATA_B64 = /gm).length,1);
});

test('invalid source hashes and invalid scene geometry fail before Python export',()=>{
  assert.throws(()=>exportAgentSceneBlender(fixture(),{sourceHash:"'; import os; #"}),/SHA-256/);
  const invalid=fixture();invalid.objects[0].geometry.width=-8;
  assert.throws(()=>exportAgentSceneBlender(invalid),/宽度/);
});

test('export instructions retain actual execution and evidence boundaries',()=>{
  const script=exportAgentSceneBlender(fixture());
  assert.match(script,/--output/);assert.match(script,/TENSORARCHITECT_BLENDER_OUTPUT/);
  assert.match(script,/--width/);assert.match(script,/--height/);
  assert.match(script,/scene\.cycles\.device = 'CPU'/);
  assert.match(script,/sourceSceneSHA256/);assert.match(script,/meshObjectCount/);
  assert.match(script,/Does not establish a persistent cloud renderer/);
  assert.match(script,/'engineeringApproved': False/);
});
