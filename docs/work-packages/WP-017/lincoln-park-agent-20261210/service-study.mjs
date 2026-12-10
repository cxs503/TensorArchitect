import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {openCdeD1} from '../../../../tests/helpers/cde-storage.mjs';
import {createAgentStore} from '../../../../server/agent-store.js';
import {runAgentTaskStep} from '../../../../server/agent-runner.js';
import {handleAgentRequest} from '../../../../server/agent-service.js';
import {executeAgentModule} from '../../../../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from '../../../../scripts/agent-module-local-worker.mjs';
import {chooseModule} from './choose-module.mjs';
const [original,folder]=process.argv.slice(2).map(arg=>path.resolve(arg));
const load=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const save=(name,data)=>fs.writeFile(path.join(folder,name+'.json'),JSON.stringify(data,null,2));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const basis=await load(path.join(folder,'project-basis.json'));
const dossier=await load(path.join(original,'received/final-dossier.json'));
assert.equal(basis.briefSHA256,hash(dossier.brief));assert.equal(basis.dossierId,dossier.id);assert.equal(basis.sourceRevision,dossier.sourceRevision);
const originalInput=await load(path.join(original,'study/A-input.json'));
const rules=await load(path.join(original,'study/requirements.json'));
const generator=await fs.readFile(new URL('../lincoln-park-20261210/trail-design.mjs',import.meta.url),'utf8');
const source=generator.replace('export default function designTrailWidths','function designTrailWidths')+
  '\nexport default function(input){return designTrailWidths({sceneJSON:'+JSON.stringify(originalInput.sceneJSON)+
  ',selected:'+JSON.stringify(originalInput.selected)+',widthM:input.widthM,option:String(input.widthM)+" m"});}';
const token=randomBytes(32).toString('hex'), owner='site:'+hash(basis.projectId);
const dbFile=path.join(folder,'tasks.sqlite');
const db=openCdeD1(dbFile,{migrate:false});
db.sqlite.exec(await fs.readFile(new URL('../../../../server/agent-migrations.sql',import.meta.url),'utf8'));
db.sqlite.exec('CREATE TABLE IF NOT EXISTS study_queue(task_id TEXT PRIMARY KEY,owner TEXT NOT NULL)');
const env={MISSION_DB:db,MISSION_SERVICE_TOKEN:token},store=createAgentStore(env);
const localExecutor=createLocalAgentModuleExecutor({allowTrustedFixtures:true});
const executeModule=(module,options)=>{assert.equal(module.source,source);return executeAgentModule(module,{...options,localExecutor});};
const dispatch=async ref=>{db.sqlite.prepare('INSERT OR IGNORE INTO study_queue VALUES(?,?)').run(ref.id,ref.ownerScope);};
async function request(route,body){
 const response=await handleAgentRequest(new Request('http://localhost/api/agent'+route,{method:body?'POST':'GET',
   headers:{Authorization:'Bearer '+token,'X-Mission-Owner-Scope':owner,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),env,{}, {store,executeModule,dispatch});
 if(!response.ok)throw Error(route+' '+response.status+' '+await response.text());return response;
}
async function run(label,route,body){
 const initial=(await (await request(route,{...body,projectBasis:basis,idempotencyKey:'lincoln-'+label})).json()).task;
 const ref=db.sqlite.prepare('SELECT task_id AS id, owner AS ownerScope FROM study_queue WHERE task_id=?').get(initial.id);
 assert.ok(ref);let task=await store.get(owner,ref.id);
 for(let i=0;i<8&&['queued','running'].includes(task.status);i++)task=await runAgentTaskStep(ref,env,{store,executeModule,
   callModel:async()=>{throw Error('A fixed asset execution should not request a model');}});
 assert.equal(task.execution.step,'done');db.sqlite.prepare('DELETE FROM study_queue WHERE task_id=?').run(ref.id);
 assert.deepEqual((await (await request('/tasks/'+task.id)).json()).task.projectBasis,basis);
 for(const format of (task.scene?['report','json','svg','obj']:['report'])){
    const route='/tasks/'+ref.id+'/artifacts/'+format+'?iteration=1&revision='+task.revision;
    const bytes=Buffer.from(await (await request(route)).arrayBuffer());
    await fs.writeFile(path.join(folder,label+(format==='report'?'-report.json':'.'+format)),bytes);
 }
 return task;
}
const assignment=dossier.brief+' 本轮执行方案 B，将这两段步道同时设为 2.40 米。';
try{
 const before=(await (await request('/modules')).json()).modules;
 assert.equal(before.length,0,'Use a fresh project database');
 const missing=await chooseModule(folder,'empty-library',assignment,before);
 assert.equal(missing.selectedModule,'none');
 const inputSchema={type:'object',properties:{widthM:{type:'number',minimum:0.5,maximum:6}},required:['widthM'],additionalProperties:false};
 const registered=await run('module-registration','/modules',{name:'Lincoln Park surveyed-trail design width',
   description:'西雅图林肯公园地块 209484，基于原始市政步道 60、1456 的中心线修改方案宽度。widthM 为米。保留全部平面坐标。',
   source,inputSchema,input:{widthM:2.4},testCases:[{name:'3.0 m',input:{widthM:3}},{name:'2.6 m',input:{widthM:2.6}}],requirements:rules});
 assert.ok(registered.module?.id,JSON.stringify(registered.error));
 const library=(await (await request('/modules')).json()).modules;
 const decision=await chooseModule(folder,'verified-library',assignment,library);
 const submits=[];
 for(const [label,width] of [['A',1.5],['B',2.4]]){
   const t=await run(label,'/modules/'+registered.module.id+'/run',{title:'林肯公园步道方案 '+label,input:{widthM:width},requirements:rules});
   const old=await load(path.join(original,'study/'+label+'-result.json'));
   assert.deepEqual(t.scene.site,old.scene.site);assert.deepEqual(t.scene.objects,old.scene.objects);
   assert.equal(t.analysis.checks.find(c=>c.id==='required-width').status,label==='A'?'fail':'pass');
   assert.equal(t.budget.modelCalls,0);assert.deepEqual(t.plan.input,{widthM:width});
   submits.push({label,id:t.id,status:t.status,revision:t.revision,counts:t.analysis.counts,sceneHash:t.sceneHash});
 }
 let routed=null;
 if(decision.selectedModule===registered.module.id&&decision.widthM===2.4){
   const t=await run('model-selected-B','/modules/'+decision.selectedModule+'/run',{title:'林肯公园，模型选定步道参数',input:{widthM:decision.widthM},requirements:rules});
   assert.equal(t.sceneHash,submits[1].sceneHash);
   routed={id:t.id,sceneHash:t.sceneHash,counts:t.analysis.counts};
 }
 const history=(await (await request('/tasks')).json()).tasks;
 assert.ok(history.every(t=>t.projectBasis.dossierId===dossier.id));await save('service-task-history',history);
 const asset=(await (await request('/modules/'+registered.module.id)).json()).module;
 await save('verified-module',asset);
 const disk=openCdeD1(dbFile,{migrate:false});
 try{const saved=await createAgentStore({MISSION_DB:disk}).list(owner);assert.deepEqual(saved.map(x=>x.id).sort(),history.map(x=>x.id).sort());}finally{disk.close();}
 const receipt={basis,moduleId:asset.id,codeHash:asset.codeHash,registeredTask:registered.id,validation:asset.validation,verifiedModuleUseCount:asset.reuseCount,
   missing,decision,routed,submits,storedTasks:history.length,sqliteReadBack:true,engineeringApproved:false};
 await save('service-receipt',receipt);console.log(JSON.stringify({stored:history.length,modelSelected:!!routed,ids:submits.map(t=>t.id)}));
}finally{db.close();}
