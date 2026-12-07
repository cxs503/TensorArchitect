/** Execute Blender and verify a real GUID-preserving edit return, without UI mocks. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createBimDemoProject} from '../dist/core/bim-model.js';
import {createBimBlenderScene,applyBimBlenderReturn} from '../dist/core/bim-federation-blender.js';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/bim-interop/blender');await fs.mkdir(out,{recursive:true});
const project=createBimDemoProject({id:'BIM-BLENDER-ACCEPTANCE',name:'BIM Blender 互通验收'}),scene=await createBimBlenderScene(project),target=project.bim.elements.find(e=>e.category==='column'&&e.geometry.kind==='box');
const input=path.join(out,'scene.json'),blend=path.join(out,'BIM_Interop_Acceptance.blend'),returned=path.join(out,'return.json'),render=path.join(out,'BIM_Interop_Acceptance.png');
await fs.writeFile(input,JSON.stringify(scene));await fs.writeFile(path.join(out,'source-project.json'),JSON.stringify(project,null,2)+'\n');
const output=execFileSync(process.env.BLENDER_EXECUTABLE||'blender',['-b','-t','2','--python-exit-code','1','--python','scripts/blender-bim-bridge.py','--','--input',input,'--output',blend,'--return-file',returned,'--render',render,'--move-object',target.id,'--translate','.5','.25','0'],{cwd:root,maxBuffer:10*1024*1024,encoding:'utf8'});
const result=JSON.parse(await fs.readFile(returned,'utf8')),applied=await applyBimBlenderReturn(project,result),changed=applied.project.bim.elements.find(e=>e.id===target.id);assert.equal(applied.changes,1);assert.ok(Math.abs(changed.geometry.x-target.geometry.x-.5)<1e-5);assert.ok(Math.abs(changed.geometry.y-target.geometry.y-.25)<1e-5);assert.equal(result.objects.length,scene.objects.length);
assert.deepEqual(result.objects.map(o=>o.ifcGuid).sort(),scene.objects.map(o=>o.ifcGuid).sort());
const tampered=structuredClone(result);tampered.objects[0].meshFingerprint='0'.repeat(64);await assert.rejects(applyBimBlenderReturn(project,tampered),/网格已改动/);
const stale=structuredClone(project);stale.revision++;await assert.rejects(applyBimBlenderReturn(stale,result),/当前模型版本/);
await fs.writeFile(path.join(out,'edited-project.json'),JSON.stringify(applied.project,null,2)+'\n');
const sha=b=>createHash('sha256').update(b).digest('hex'),files=[];for(const name of ['scene.json','return.json','source-project.json','edited-project.json','BIM_Interop_Acceptance.blend','BIM_Interop_Acceptance.png']){const bytes=await fs.readFile(path.join(out,name));files.push({name,sizeBytes:bytes.length,sha256:sha(bytes)});}
const report={format:'tensorarchitect-blender-bridge-validation',schemaVersion:1,status:'passed',executedAt:new Date().toISOString(),blenderVersion:result.blenderVersion,sourceProjectId:project.id,sourceProjectKey:scene.projectKey,sourceSHA256:scene.sourceSHA256,objects:scene.objects.length,guidsPreserved:result.objects.length,editedObject:target.id,expectedTranslation:[.5,.25,0],actualTranslation:[changed.geometry.x-target.geometry.x,changed.geometry.y-target.geometry.y,changed.geometry.z-target.geometry.z],checks:['actual Blender mesh import and saved .blend','actual Cycles render','source GUID preservation','mesh fingerprint unchanged','one supported BIM transform returned atomically','edited topology rejected','stale revision rejected'],files,scriptSHA256:sha(await fs.readFile(path.join(root,'scripts/blender-bim-bridge.py'))),limitations:['Verified unlocked authored rectangular prism transform only.','Professional CAD/BIM receiving application acceptance is not executed.']};
await fs.writeFile(path.join(root,'docs/bim-blender-interop-validation.json'),JSON.stringify(report,null,2)+'\n');await fs.writeFile(path.join(out,'blender.log'),output);console.log(JSON.stringify(report));
