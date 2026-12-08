/** No network and no deployed-success claim. Checks the live harness and public fixture contract. */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizeDesignProduction,listProductionTools,runDesignProduction} from '../../dist/core/design-production.js';
const path='tests/manual/production-live-target.json',target=JSON.parse(fs.readFileSync(path,'utf8'));
assert.equal(typeof target.enabled,'boolean');
assert.equal(target.origin,'https://tensorarchitect.cxs503.workers.dev');
assert.match(target.releaseTag,/^[A-Za-z0-9._-]{1,100}$/);
assert.equal(target.manifestAsset,'deployment-manifest.json');
assert.match(target.applicationVersion,/^\d+\.\d+\.\d+$/);
for(const key of ['expectedManifestSHA256','expectedMissionWorkerSHA256']){
 if(target.enabled)assert.match(target[key],/^[a-f0-9]{64}$/);
 else assert.ok(target[key]===null||/^[a-f0-9]{64}$/.test(target[key]));
}
const bytes=fs.readFileSync('examples/design-production-workspace.json'),workspace=normalizeDesignProduction(JSON.parse(bytes));
assert.equal(listProductionTools().length,29);assert.equal(workspace.tasks.length,26);
const run=await runDesignProduction(workspace,{createdAt:'2026-12-08T00:00:00.000Z'});
assert.equal(run.summary.taskCount,26);assert.equal(run.summary.executedCount,26);assert.equal(run.summary.readyForConstruction,false);
const value=id=>run.tasks.find(t=>t.toolId===id).result.results;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)));
near(value('hvac.room-load-series').systems[0].peakCoolingW,6220);
near(value('electrical.distribution-tree').source.currentA,12000/(Math.sqrt(3)*400));
near(value('intelligent.network-capacity').ups.runtimeHours,160/130);
near(value('plumbing.pressure-tree').sourceFlowM3S,.0005);
near(value('energy.operational.calculate').results.totals.operationalKgCO2e,1.75);
assert.equal(value('fire.cause-effect').scenarios[0].status,'pass');
const report={format:'tensorarchitect-live-qa-preflight',status:'passed',liveBrowserExecuted:false,liveJobEnabled:target.enabled,toolCount:29,fixtureTaskCount:26,independentAssertions:6,fixtureSHA256:createHash('sha256').update(bytes).digest('hex'),target};
fs.mkdirSync('build/live-qa-preflight',{recursive:true});fs.writeFileSync('build/live-qa-preflight/checks.json',JSON.stringify(report,null,2)+'\n');
if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,Object.entries({enabled:String(target.enabled),origin:target.origin,release_tag:target.releaseTag,manifest_asset:target.manifestAsset,manifest_sha:target.expectedManifestSHA256??'',mission_worker_sha:target.expectedMissionWorkerSHA256??'',application_version:target.applicationVersion}).map(([k,v])=>k+'='+v+'\n').join(''));
console.log(JSON.stringify({status:report.status,liveBrowserExecuted:false,liveJobEnabled:target.enabled,fixtureTaskCount:26,independentAssertions:6}));
