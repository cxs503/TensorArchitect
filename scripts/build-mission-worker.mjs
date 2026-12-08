import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {checkWorkerStartup} from './worker-startup-check.mjs';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'build/mission');
const bundle=await build({entryPoints:[path.join(root,'server/mission-worker.js')],bundle:true,format:'esm',platform:'browser',target:'es2022',external:['cloudflare:workers'],write:false,legalComments:'none'});
fs.mkdirSync(out,{recursive:true});const code=bundle.outputFiles[0].contents;
fs.writeFileSync(path.join(out,'index.js'),code);
const manifest={format:'tensorarchitect-mission-worker',schemaVersion:2,applicationVersion:JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,worker:{file:'index.js',bytes:code.length,sha256:createHash('sha256').update(code).digest('hex')},scriptName:'tensorarchitect-missions',workflow:{name:'tensorarchitect-design-mission',className:'DesignMissionWorkflow'},coordinator:{className:'DesignMissionCoordinator',binding:'MISSION_COORDINATOR',migration:'mission-v1',storage:'sqlite'},agentCoordinator:{className:'AgentTaskCoordinator',binding:'AGENT_COORDINATOR',migration:'agent-v1',storage:'sqlite'},moduleRuntime:{binding:'AGENT_MODULE_LOADER',type:'worker_loader',network:'denied',environment:'empty'},upgradeMigration:{old_tag:'mission-v1',new_tag:'agent-v1',new_sqlite_classes:['AgentTaskCoordinator']},freshMigrations:{new_tag:'agent-v1',steps:[{new_sqlite_classes:['DesignMissionCoordinator']},{new_sqlite_classes:['AgentTaskCoordinator']}]},d1:{name:'tensorarchitect-missions',binding:'MISSION_DB'},optionalR2:{binding:'MISSION_BUCKET'},requiredSecret:'MISSION_SERVICE_TOKEN',publicSecret:'MISSION_PUBLIC_SERVICE_TOKEN',compatibilityDate:'2026-12-07',model:{provider:'cloudflare',name:'@cf/meta/llama-3.3-70b-instruct-fp8-fast'},sourceMigration:'server/mission-migrations.sql',sourceMigrations:['server/mission-migrations.sql','server/agent-migrations.sql']};
// A successful esbuild/Node import does not prove that Workers permits module
// initialization. Clear old evidence before loading these exact bytes in workerd.
fs.rmSync(path.join(out,'manifest.json'),{force:true});
manifest.startup=await checkWorkerStartup({workerBytes:code,expectedSHA256:manifest.worker.sha256,compatibilityDate:manifest.compatibilityDate,expectedStatus:401,expectedErrorCode:'unauthorized'});
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify(manifest));
