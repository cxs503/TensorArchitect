/** No network and no deployed-success claim. Checks the live harness and public fixture contract. */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizeDesignProduction,listProductionTools,runDesignProduction,createProductionExample} from '../../dist/core/design-production.js';
const EXPECTED_TOOL_COUNT=31,EXPECTED_DYNAMIC_TASK_COUNT=28,EXPECTED_RETAINED_TASK_COUNT=26;
const sha=data=>createHash('sha256').update(data).digest('hex');
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
const finite=(value,label)=>{assert.equal(typeof value,'number',label);assert.ok(Number.isFinite(value),label);return value;};
const finiteVector=(value,size,label)=>{assert.ok(Array.isArray(value),label);assert.equal(value.length,size,label);value.forEach((n,i)=>finite(n,label+'['+i+']'));};
const noApproval=record=>{for(const flag of ['engineeringApproved','regulatoryComplianceChecked','readyForConstruction'])assert.equal(record[flag],false,flag);};
const sourceHashes=Object.fromEntries(['dist/core/structural-plane-stress.js','dist/core/structural-plane-stress-tools.js'].map(name=>[name,sha(fs.readFileSync(name))]));
// Independent analytical patch, equilibrium and source-association checks; no solver imports.
function verifyPlaneStress(wrapper,input=null){
 const {analysis:a,model,modelSHA256,association}=wrapper.results,isWall=wrapper.toolId==='structure.plane-stress.wall';
 assert.equal(wrapper.status,'calculated');noApproval(wrapper);noApproval(a);assert.equal(a.scope,'2d-small-strain-isotropic-plane-stress-membrane');assert.equal(a.status,'calculated');assert.equal(a.converged,true);assert.equal(a.checks.passed,true);assert.equal(a.checks.tolerance,1e-8);assert.equal(a.execution.meshConvergenceVerified,false);assert.equal(a.sourceEvidenceVerified,false);
 assert.deepEqual(a.input,model,'CST result retains the exact normalized model');assert.equal(sha(canonical(model)),modelSHA256,'CST model SHA binds actual model');assert.equal(a.modelId,model.id);assert.match(model.source,/synthetic/i);
 const methodSources=['https://solidmechanics.org/text/Chapter7_2/Chapter7_2.htm','https://engcourses-uofa.ca/books/introduction-to-solid-mechanics/finite-element-analysis/two-dimensional-solid-elements/triangular-elements/','https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.solve.html'];
 for(const record of [wrapper,a]){assert.ok(record.limitations.length>0);for(const url of methodSources)assert.ok(record.sources.some(s=>s.url===url),'CST primary method source '+url);}
 assert.deepEqual(a.units,{length:'m',force:'N',stress:'Pa',moment:'N·m',energy:'J',strain:'1'});assert.deepEqual(a.stressOrder,['sigmaX','sigmaY','tauXY']);assert.deepEqual(a.strainOrder,['epsilonX','epsilonY','engineeringGammaXY']);
 assert.equal(a.nodes.length,isWall?25:9);assert.equal(a.elements.length,isWall?32:8);assert.deepEqual(a.nodes.map(n=>n.id),model.nodes.map(n=>n.id));assert.deepEqual(a.elements.map(e=>e.id),model.elements.map(e=>e.id));
 for(const key of ['relativeFreeResidual','relativeForceBalance','relativeMomentBalance','relativeEnergyResidual'])assert.ok(finite(a.checks[key],'CST '+key)>=0&&a.checks[key]<=1e-8,'CST fixed residual tolerance '+key);
 let work=0,moment=0;const applied=[0,0],reactions=[0,0];
 for(const node of a.nodes){
  const source=model.nodes.find(n=>n.id===node.id);assert.deepEqual(node.xy,source.xy);finiteVector(node.displacement,2,'CST displacement');
  for(let k=0;k<2;k++){if(source.fixed[k]){finite(node.reaction[k],'CST restrained reaction');assert.ok(Math.abs(node.displacement[k])<=1e-12);}else assert.equal(node.reaction[k],null,'CST free node does not invent a support reaction');applied[k]+=source.force[k];reactions[k]+=node.reaction[k]??0;work+=source.force[k]*node.displacement[k];}
  moment+=(node.xy[0]-a.checks.momentOrigin[0])*(source.force[1]+(node.reaction[1]??0))-(node.xy[1]-a.checks.momentOrigin[1])*(source.force[0]+(node.reaction[0]??0));
 }
 for(let k=0;k<2;k++){near(reactions[k],-applied[k]);assert.ok(Math.abs(applied[k]+reactions[k])<=1e-7);}
 assert.ok(Math.abs(moment)<=1e-7,'CST independently recomputed moment balance');near(work,a.checks.externalWork);near(work,2*a.checks.strainEnergy);near(a.elements.reduce((s,e)=>s+e.strainEnergy,0),a.checks.strainEnergy);
 for(const element of a.elements){finiteVector(element.strain,3,'CST element strain');finiteVector(element.stress,3,'CST element stress');finiteVector(element.principalStress,2,'CST principal stress');assert.ok(finite(element.area,'CST area')>0);assert.ok(finite(element.volume,'CST volume')>0);assert.ok(finite(element.vonMisesStress,'CST von Mises')>=0);assert.ok(finite(element.strainEnergy,'CST element energy')>=0);}
 if(!isWall){
  assert.equal(wrapper.toolId,'structure.plane-stress.cst');assert.equal(association,null);assert.equal(model.id,'SYNTHETIC-CST-2');near(applied[0],100000);near(applied[1],0);near(a.checks.strainEnergy,.5);
  for(const element of model.elements){assert.equal(element.E,200e9);assert.equal(element.nu,.25);assert.equal(element.thickness,.1);}
  for(const node of a.nodes){assert.ok(Math.abs(node.displacement[0]-5e-6*node.xy[0])<=1e-12,'uniaxial analytical ux');assert.ok(Math.abs(node.displacement[1]+1.25e-6*node.xy[1])<=1e-12,'uniaxial analytical uy');}
  for(const element of a.elements){assert.ok(Math.abs(element.strain[0]-5e-6)<=1e-12);assert.ok(Math.abs(element.strain[1]+1.25e-6)<=1e-12);assert.ok(Math.abs(element.strain[2])<=1e-12);near(element.stress[0],1e6);assert.ok(Math.abs(element.stress[1])<=1e-5);assert.ok(Math.abs(element.stress[2])<=1e-5);near(element.vonMisesStress,1e6);}
 }else{
  assert.equal(association.kind,'opening-free-native-wall-mid-surface');assert.equal(association.wallId,'L01-W-CORE-A');assert.equal(model.id,'CST-L01-W-CORE-A');near(association.lengthM,7.2549382716);near(association.heightM,3.35);near(association.thicknessM,.2);
  for(const [key,expected] of Object.entries({origin:[15,12.3,0],u:[0,1,0],v:[0,0,1],normal:[1,0,0]})){finiteVector(association.worldFrame[key],3,'CST world '+key);expected.forEach((n,k)=>near(association.worldFrame[key][k],n));}assert.equal(association.nodes.length,25);assert.equal(association.elements.length,32);assert.ok(association.elements.every(e=>e.objectId===association.wallId));assert.match(association.projectSHA256,/^[a-f0-9]{64}$/);
  near(association.areaM2,association.lengthM*association.heightM);near(association.volumeM3,association.areaM2*association.thicknessM);near(a.elements.reduce((s,e)=>s+e.volume,0),association.volumeM3);
  assert.equal(association.appliedLoads.length,1);const load=association.appliedLoads[0];assert.equal(load.edge,'top');assert.deepEqual(load.tractionPa,[10000,-20000]);near(load.edgeLengthM,association.lengthM);assert.match(load.source,/synthetic/i);
  for(let k=0;k<2;k++){near(load.resultantN[k],load.tractionPa[k]*association.thicknessM*association.lengthM);near(applied[k],load.resultantN[k]);}
  for(const node of association.nodes){const source=model.nodes.find(n=>n.id===node.id);assert.ok(source);finiteVector(node.position,3,'CST world position');for(let k=0;k<3;k++)near(node.position[k],association.worldFrame.origin[k]+association.worldFrame.u[k]*source.xy[0]+association.worldFrame.v[k]*source.xy[1]);}
  assert.deepEqual(association.verification,{nativeGeometryAndThicknessUsed:true,openingsAbsent:true,materialAssignmentVerified:false,supportsAndLoadsProfessionallyVerified:false,adjacentStructureInteractionModelled:false,completeWallDesign:false});
  if(input){
   const project=input.project,wall=project.walls.find(w=>w.id===input.wallId),level=project.levels.find(l=>l.id===wall.levelId),building=project.buildings.find(b=>b.id===level.buildingId);assert.equal(sha(canonical(project)),association.projectSHA256,'CST wall source project SHA');assert.equal(association.sourceRevision,project.revision);assert.equal(input.wallId,association.wallId);assert.equal(project.openings.some(o=>o.wallId===input.wallId),false);
   near(Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1),association.lengthM);near(wall.height,association.heightM);near(wall.thickness,association.thicknessM);assert.deepEqual(association.worldFrame.origin,[building.x+wall.x1,building.y+wall.y1,level.elevation]);assert.deepEqual(load.tractionPa,input.tractions[0].tractionPa);
  }
 }
 return{toolId:wrapper.toolId,modelSHA256,nodeCount:a.nodes.length,elementCount:a.elements.length,appliedForceN:applied,strainEnergyJ:a.checks.strainEnergy,externalWorkJ:a.checks.externalWork,relativeFreeResidual:a.checks.relativeFreeResidual,sourceProjectSHA256:association?.projectSHA256??null,sourceProjectChecked:!!input&&isWall,meshConvergenceVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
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
assert.equal(listProductionTools().length,EXPECTED_TOOL_COUNT);assert.equal(workspace.tasks.length,EXPECTED_RETAINED_TASK_COUNT);
const run=await runDesignProduction(workspace,{createdAt:'2026-12-08T00:00:00.000Z'});
assert.equal(run.summary.taskCount,EXPECTED_RETAINED_TASK_COUNT);assert.equal(run.summary.executedCount,EXPECTED_RETAINED_TASK_COUNT);assert.equal(run.summary.readyForConstruction,false);
const value=id=>run.tasks.find(t=>t.toolId===id).result.results;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)));
near(value('hvac.room-load-series').systems[0].peakCoolingW,6220);
near(value('electrical.distribution-tree').source.currentA,12000/(Math.sqrt(3)*400));
near(value('intelligent.network-capacity').ups.runtimeHours,160/130);
near(value('plumbing.pressure-tree').sourceFlowM3S,.0005);
near(value('energy.operational.calculate').results.totals.operationalKgCO2e,1.75);
assert.equal(value('fire.cause-effect').scenarios[0].status,'pass');
// The retained JSON is a historical 26-task regression fixture. The live button
// builds the current example from the registry and must exercise all 28 tasks.
const dynamicWorkspace=createProductionExample();
assert.equal(dynamicWorkspace.tasks.length,EXPECTED_DYNAMIC_TASK_COUNT);
const dynamicRun=await runDesignProduction(dynamicWorkspace,{createdAt:'2026-12-09T00:00:00.000Z'});
assert.equal(dynamicRun.summary.taskCount,EXPECTED_DYNAMIC_TASK_COUNT);assert.equal(dynamicRun.summary.executedCount,EXPECTED_DYNAMIC_TASK_COUNT);assert.equal(dynamicRun.summary.calculatedCount,EXPECTED_DYNAMIC_TASK_COUNT);assert.equal(dynamicRun.summary.blockedCount,0);assert.equal(dynamicRun.summary.correctionCount,0);assert.equal(dynamicRun.summary.readyForConstruction,false);
assert.ok(dynamicRun.tasks.every(task=>task.status==='calculated'));
const planeStress=['structure.plane-stress.cst','structure.plane-stress.wall'].map(id=>{
 const tasks=dynamicRun.tasks.filter(t=>t.toolId===id);assert.equal(tasks.length,1);const task=tasks[0];
 assert.equal(sha(canonical({inputSHA256:task.inputSHA256,result:task.result})),task.resultSHA256,'CST result SHA');
 if(id==='structure.plane-stress.wall')assert.deepEqual(task.input.project,dynamicWorkspace.project,'CST uses the current dynamic workspace BIM');
 return verifyPlaneStress(task.result,task.input);
});
for(const [name,digest] of Object.entries(sourceHashes))assert.equal(sha(fs.readFileSync(name)),digest,'CST local source remained unchanged '+name);
const report={format:'tensorarchitect-live-qa-preflight',status:'passed',liveBrowserExecuted:false,liveJobEnabled:target.enabled,toolCount:EXPECTED_TOOL_COUNT,fixtureTaskCount:EXPECTED_RETAINED_TASK_COUNT,dynamicTaskCount:EXPECTED_DYNAMIC_TASK_COUNT,independentAssertions:8,planeStress,sourceHashes,sourceHashScope:'Local imported CST source bytes; this preflight does not attest a live deployment.',fixtureSHA256:createHash('sha256').update(bytes).digest('hex'),target};
fs.mkdirSync('build/live-qa-preflight',{recursive:true});fs.writeFileSync('build/live-qa-preflight/checks.json',JSON.stringify(report,null,2)+'\n');
if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,Object.entries({enabled:String(target.enabled),origin:target.origin,release_tag:target.releaseTag,manifest_asset:target.manifestAsset,manifest_sha:target.expectedManifestSHA256??'',mission_worker_sha:target.expectedMissionWorkerSHA256??'',application_version:target.applicationVersion}).map(([k,v])=>k+'='+v+'\n').join(''));
console.log(JSON.stringify({status:report.status,liveBrowserExecuted:false,liveJobEnabled:target.enabled,fixtureTaskCount:report.fixtureTaskCount,dynamicTaskCount:report.dynamicTaskCount,independentAssertions:report.independentAssertions}));
