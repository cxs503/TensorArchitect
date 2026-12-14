import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {openCdeD1} from '../../../../tests/helpers/cde-storage.mjs';
import {createAgentStore} from '../../../../server/agent-store.js';
import {handleAgentRequest} from '../../../../server/agent-service.js';
import {executeAgentModule} from '../../../../server/agent-module-runtime.js';
import {createLocalAgentModuleExecutor} from '../../../../scripts/agent-module-local-worker.mjs';
export const read=async f=>JSON.parse(await fs.readFile(f,'utf8'));
export const save=(f,v)=>fs.writeFile(f,JSON.stringify(v,null,2));
export async function openHost(original,folder){
  const proof=await read(path.join(original,'service-receipt.json'));
  const asset=await read(path.join(original,'verified-module.json'));
  const basis=proof.basis,owner='site:'+createHash('sha256').update(basis.projectId).digest('hex');
  const token=randomBytes(32).toString('hex');
  const db=openCdeD1(path.join(folder,'tasks.sqlite'),{migrate:false}),env={MISSION_DB:db,MISSION_SERVICE_TOKEN:token},store=createAgentStore(env);
  const registration=await store.get(owner,proof.registeredTask),requirements=registration.requirements;
  assert.equal(registration.module.id,asset.id);assert.equal(registration.sceneHash,proof.submits[1].sceneHash);
  const localExecutor=createLocalAgentModuleExecutor({allowTrustedFixtures:true});
  const composed="import withWidth from 'deps/"+asset.id+".js';\nexport default function evaluate(input){return withWidth({widthM:input.evaluationWidthM});}";
  const executeModule=(module,options)=>{
    assert.ok(module.source===asset.source||module.source===composed);
    if(module.source===composed){assert.equal(module.dependencies.length,1);assert.equal(module.dependencies[0].source,asset.source);}
    return executeAgentModule(module,{...options,localExecutor});
  };
  // The study uses the persisted queue from the verified open-goal service.
  const dispatch=async ref=>{db.sqlite.prepare('INSERT OR IGNORE INTO study_queue VALUES(?,?)').run(ref.id,ref.ownerScope);};
  async function request(route,body){
    return handleAgentRequest(new Request('http://localhost/api/agent'+route,{method:body?'POST':'GET',headers:{
      Authorization:'Bearer '+token,'X-Mission-Owner-Scope':owner,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),env,{}, {store,executeModule,dispatch});
  }
  async function json(route,body){const r=await request(route,body);const v=await r.json();assert.ok(r.ok,route+' '+JSON.stringify(v.error));return v;}
  return {db,env,store,owner,asset,proof,basis,requirements,composed,executeModule,request,json};
}
