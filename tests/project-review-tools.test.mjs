import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createProjectDossier,addProjectRequirement} from '../dist/core/project-dossier.js';
import {getAgentTool,executeAgentTool} from '../dist/core/agent-tool-catalog.js';
import {handleAgentRequest} from '../server/agent-service.js';

const root=path.resolve(import.meta.dirname,'..');
const sample=()=>({dossier:addProjectRequirement(createProjectDossier({id:'review-tools-fixture',name:'合成报告 <项目>'}),{text:'保留东侧入口与原方案外观。',source:'明确的合成委托',disciplineIds:['architecture']})});
test('report tools are discoverable and execute through authenticated HTTP without model, database or dynamic runtime bindings',async()=>{
  for(const id of ['project.review.report','project.review.export.html']){
    const tool=getAgentTool(id);assert.equal(tool.availability,'builtin');assert.ok(tool.verification.scope);
    const response=await handleAgentRequest(new Request('https://example.test/api/agent/tools/'+id,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input:sample()})}),{}, {},{authorize:async()=>'site:'+'a'.repeat(64)});
    assert.equal(response.status,200);const value=(await response.json()).result;
    const html=id.endsWith('.html')?value:value.html;
    assert.match(html,/合成报告 &lt;项目&gt;/);assert.match(html,/保留东侧入口/);
    assert.doesNotMatch(html,/<script\b|<iframe\b|<form\b/i);
    if(!id.endsWith('.html')){assert.equal(value.summary.engineeringApproved,false);assert.equal(value.summary.readyForConstruction,false);}
  }
});

test('CLI produces a real printable HTML artifact with the actual byte count and SHA-256',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'project-review-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const output=path.join(dir,'review.html'),run=spawnSync(process.execPath,['scripts/agent-tools.mjs','run','project.review.export.html','--output',output],{cwd:root,input:JSON.stringify(sample()),encoding:'utf8',timeout:15000});
  assert.equal(run.status,0,run.stderr||run.stdout);const result=JSON.parse(run.stdout),bytes=await readFile(output);
  assert.equal(result.executed,true);assert.equal(result.engineeringApproved,false);
  assert.equal(result.artifact.sha256,createHash('sha256').update(bytes).digest('hex'));assert.equal(result.artifact.bytes,bytes.length);
  assert.match(bytes.toString('utf8'),/<!doctype html>/i);assert.match(bytes.toString('utf8'),/@page/);
});

test('invalid report input does not yield a fabricated empty engineering review',async()=>{
  await assert.rejects(executeAgentTool('project.review.report',{dossier:{name:'not a valid dossier'}}));
  const response=await handleAgentRequest(new Request('https://example.test/api/agent/tools/project.review.report',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input:{dossier:{name:'bad'}}})}),{}, {},{authorize:async()=>'site:'+'a'.repeat(64)});
  assert.equal(response.status,400);assert.equal((await response.json()).result,undefined);
});
