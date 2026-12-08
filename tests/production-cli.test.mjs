import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createDesignProduction,createProductionTask} from '../dist/core/design-production.js';
import {runProductionDeliveryCLI} from '../scripts/export-production-delivery.mjs';
const w=()=>{const data=createDesignProduction();data.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];return data;};
async function temporary(fn){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ta-production-cli-'));try{return await fn(dir);}finally{await fs.rm(dir,{recursive:true,force:true});}}
test('production CLI writes real ZIP and refuses existing directories without changing prior bytes',async()=>temporary(async dir=>{const input=path.join(dir,'input.json'),output=path.join(dir,'delivery');await fs.writeFile(input,JSON.stringify(w()));const r=await runProductionDeliveryCLI(['--workspace',input,'--output',output,'--created-at','2026-12-08T12:00:00Z']);assert.equal(r.exitCode,0);assert.equal(r.value.readyForConstruction,false);const bytes=await fs.readFile(path.join(output,'production-delivery.zip'));assert.equal(createHash('sha256').update(bytes).digest('hex'),r.value.zip.sha256);await assert.rejects(runProductionDeliveryCLI(['--workspace',input,'--output',output]),/已经存在/);assert.deepEqual(await fs.readFile(path.join(output,'production-delivery.zip')),bytes);}));
test('missing design input exports a diagnostic stage package with exit 2',async()=>temporary(async dir=>{const input=path.join(dir,'input.json'),data=w();data.tasks[0].input.totalHeadM=null;await fs.writeFile(input,JSON.stringify(data));const r=await runProductionDeliveryCLI(['--workspace',input,'--output',path.join(dir,'delivery')]);assert.equal(r.exitCode,2);assert.equal(r.value.summary.blockedCount,1);assert.equal(r.value.exported,true);}));
test('production CLI requires explicit local input and rejects duplicate/unknown arguments',async()=>{await assert.rejects(runProductionDeliveryCLI([]),/必须明确/);await assert.rejects(runProductionDeliveryCLI(['--help','--help']),/重复/);await assert.rejects(runProductionDeliveryCLI(['--workspace','https://example.test/input','--output','x']),/本地路径/);});
