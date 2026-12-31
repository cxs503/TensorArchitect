import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
const S='public synthetic assumptions',rng=(min,max=min)=>({min,max}),loop=(r,R=r,x=0,X=x)=>({resistanceMOhm:rng(r,R),reactanceMOhm:rng(x,X),source:S});
const dev=(id,t)=>({id,basis:'non-current-limiting-monotone-time-bounds',source:S,breakingCapacityMA:10000000,points:[{currentMA:100000,minimumOperationUS:t,maximumClearingUS:t+10000},{currentMA:10000000,minimumOperationUS:t-10000,maximumClearingUS:t}]});
const edge=(id,from,to,r,t)=>({id,from,to,phaseLoop:loop(r,r+5,2,3),peLoop:loop(r,r+5,1,2),device:dev('d'+id,t)});
const fault=nodeId=>({nodeId,faultLoop:loop(0,10),maximumClearingUS:500000,source:S});
const equipment=(id,levelId,x,y,z)=>({id,name:id,category:'equipment',systemId:'EL',levelId,geometry:{kind:'box',x,y,z,width:1,depth:1,height:1,rotation:0}});
const tray=(id,levelId,start,end)=>({id,name:id,category:'cabletray',systemId:'EL',levelId,geometry:{kind:'segment',section:'rectangle',width:.2,height:.1,start,end,wallThickness:.002}});
async function sample(){
 const p=createBuildingProject({floorCount:2});p.schemaVersion=2;p.bim=emptyBimData();p.bim.systems.push({id:'EL',name:'Synthetic radial',discipline:'electrical',description:S});
 // Building origin (12,12), L02 elevation 3.6. First carrier horizontal 4 m; second branch riser 3.6 m and horizontal 2 m.
 p.bim.elements.push(equipment('panel','L01',0,0,1),equipment('eq-a','L01',5,0,1),equipment('eq-b','L02',8,0,1),tray('tray-a','L01',[1,.5,1.5],[5,.5,1.5]),tray('tray-b1','L01',[6,.5,1.5],[6,.5,5.1]),tray('tray-b2','L02',[8,.5,1.5],[6,.5,1.5]));
 const network={basis:'radial-tns-a-pe-unloaded',sending:{id:'s',voltageMV:rng(220000,240000),loop:loop(20,30,10,15),source:S},branches:[edge('1','s','a',20,300000),edge('2','a','b',40,180000)],scenarios:['a','b'].map(fault),marginUS:30000,marginSource:S};
 const conductor={sectionMilliMM2:25000,kMilli:100000,maximumAdiabaticUS:1000000,source:S};
 return {project:p,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(p)),systemId:'EL',geometrySource:S,topologySource:S,protectionInput:{basis:'single-primary-stuck-closed-independent-upstream',network,sourceDevice:dev('main',600000),backupScenarios:['a','b'].map(nodeId=>({nodeId,maximumClearingUS:700000,source:S}))},thermalInput:{conductors:network.branches.map(b=>({branchId:b.id,phase:{...conductor},pe:{...conductor}})),rmsFactorPermille:1000,rmsFactorSource:S},nodes:[{nodeId:'s',objectId:'panel',deviceId:'main',source:S},{nodeId:'a',objectId:'eq-a',deviceId:'d1',source:S},{nodeId:'b',objectId:'eq-b',deviceId:'d2',source:S}],routes:[{branchId:'1',fromPortM:[13,12.5,1.5],toPortM:[17,12.5,1.5],portSource:S,segments:[{objectId:'tray-a',direction:'start-to-end'}],phaseLengthM:4.5,peLengthM:4.5,lengthSource:S,impedanceBindingSource:S},{branchId:'2',fromPortM:[18,12.5,1.5],toPortM:[20,12.5,5.1],portSource:S,segments:[{objectId:'tray-b1',direction:'start-to-end'},{objectId:'tray-b2',direction:'end-to-start'}],phaseLengthM:6,peLengthM:6,lengthSource:S,impedanceBindingSource:S}]};
}

async function input(){
 const routeInput=await sample();
 const normalInput={basis:'balanced-three-phase-radial-constant-pq',sending:{id:'s',lineVoltageV:400,maximumApparentVA:30000,source:S},nodes:[{id:'a',realPowerW:5000,reactivePowerVar:0,minimumLineVoltageV:380,maximumLineVoltageV:420,source:S},{id:'b',realPowerW:7000,reactivePowerVar:0,minimumLineVoltageV:380,maximumLineVoltageV:420,source:S}],branches:routeInput.protectionInput.network.branches.map(b=>({id:b.id,from:b.from,to:b.to,resistanceOhmPerPhase:b.phaseLoop.resistanceMOhm.min/1000,reactanceOhmPerPhase:b.phaseLoop.reactanceMOhm.min/1000,maximumLineCurrentA:40,source:S}))};
 const ratings={source:{deviceId:'main',maximumContinuousA:50,source:S},branches:routeInput.routes.map(r=>({branchId:r.branchId,deviceId:'d'+r.branchId,phaseSectionMM2:25,ampacityA:45,ampacitySource:S,deviceContinuousA:40,deviceSource:S}))};
 return {routeInput,normalInput,ratings};
}

import {createHash} from 'node:crypto';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery,createProductionExample,listProductionTools} from '../../dist/core/design-production.js';
import {executeAgentTool,getAgentTool} from '../../dist/core/agent-tool-catalog.js';
import {productionInputUnit,productionOutputUnit} from '../../dist/core/production-tools.js';
const TOOL='electrical.radial-load-route-delivery.bim',near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),`${a} != ${b}`);
async function workspace(){const {routeInput,normalInput,ratings}=await input(),w=createDesignProduction({project:normalizeBuildingProject(routeInput.project)}),t=createProductionTask(TOOL,{taskId:'radial-load',project:w.project});t.input={...routeInput,project:null,normalInput,ratings};t.objectIds=['panel','eq-a','eq-b','tray-a','tray-b1','tray-b2'];w.tasks=[t];return w;}
const run=async w=>(await runDesignProduction(w)).tasks[0];
test('current BIM radial normal and backup diagnostic share exact object identities, units and Agent result',async()=>{
 const w=await workspace(),t=w.tasks[0],r=await run(w);assert.equal(r.status,'requires-correction',JSON.stringify(r.error));const y=r.result.results;
 assert.equal(y.association.projectSHA256,await hashJSON(w.project));assert.equal(y.association.objectHashes.length,6);assert.equal(y.association.productionInputSHA256,await hashJSON({...t.input,project:w.project}));assert.equal(y.scope,'source-bound-radial-diagnostic-only');assert.equal(y.normal.status,'pass-given-inputs');assert.equal(y.duty.allDeclaredChecksPassed,false);assert.equal(y.allDeclaredChecksPassed,false);assert.equal(r.result.readyForConstruction,false);
 near(y.routes[0].lengthM,4);near(y.routes[1].lengthM,5.6);near(y.sourceRow.realPowerW,12000+y.sourceRow.realLossW);const duty=y.duty.rows.find(x=>x.nodeId==='a'&&x.role==='phase');near(duty.upperI2tA2S,(duty.maximumCurrentMA/1000)**2*duty.maximumClearingUS/1e6);near(duty.allowableI2tA2S,6250000);assert.ok(duty.utilization>1);
 assert.equal(productionInputUnit(TOOL,['normalInput','nodes','0','realPowerW']),'W');assert.equal(productionOutputUnit(TOOL,['results','branchRows','0','voltageDropV']),'V');assert.ok(getAgentTool(TOOL));assert.deepEqual((await executeAgentTool(TOOL,{...t.input,project:w.project})).results,y);
 const single=await workspace(),s=single.tasks[0].input;s.normalInput.nodes[1].realPowerW=0;s.normalInput.branches[0].reactanceOhmPerPhase=0;s.protectionInput.network.branches[0].phaseLoop.reactanceMOhm=rng(0,3);const z=(await run(single)).result.results,V=(400+Math.sqrt(400**2-4*.02*5000))/2;near(z.loadRows[0].lineVoltageV,V);near(z.branchRows[0].lineCurrentA,5000/(Math.sqrt(3)*V));
 console.log('radial production',JSON.stringify({source:y.sourceRow,voltage:y.loadRows.map(x=>x.lineVoltageV),backup:duty.utilization,backupDuty:duty.upperI2tA2S,independentVoltage:V}));
});
test('missing model binding, objects, stale digest, source, disconnected path and inconsistent rating fail closed',async()=>{
 for(const m of [w=>w.tasks[0].objectIds.pop(),w=>w.tasks[0].bindings=[],w=>w.tasks[0].input.expectedProjectSHA256='0'.repeat(64),w=>w.tasks[0].input.nodes[1].objectId='panel',w=>w.tasks[0].input.routes[1].segments[1].objectId='tray-a',w=>w.tasks[0].input.routes[0].portSource='',w=>w.tasks[0].input.routes[0].fromPortM[0]+=.01,w=>w.tasks[0].input.ratings.branches[0].phaseSectionMM2=35,w=>w.tasks[0].input.normalInput.nodes[0].source='']){const w=await workspace();m(w);const r=await run(w);assert.equal(r.status,'blocked',JSON.stringify({mutation:String(m),status:r.status,error:r.error}));assert.equal(r.result,null);}
 const w=await workspace();w.project.revision++;assert.equal((await run(w)).status,'stale');
});
test('even passing numeric evidence is diagnostic; no downstream task or approval is enabled',async()=>{
 const w=await workspace(),t=w.tasks[0],initial=await run(w);for(const d of t.input.thermalInput.conductors)for(const role of ['phase','pe'])d[role].sectionMilliMM2=35000;for(const d of t.input.ratings.branches)d.phaseSectionMM2=35;const next=await run(w);assert.equal(next.result.results.allDeclaredChecksPassed,true);assert.equal(next.status,'requires-correction');assert.notEqual(next.resultSHA256,initial.resultSHA256);const dep=structuredClone(t);dep.id='dependent';dep.dependsOn=[t.id];w.tasks.push(dep);const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'requires-correction');assert.equal(r.tasks[1].status,'blocked');assert.equal(r.readyForConstruction,false);
});
test('same-task diagnostic calculation book, seven schedules, geometry reference DXF and package digests',async()=>{
 const w=await workspace(),d=await createProductionDelivery(w,{createdAt:'2026-12-12T00:00:00Z'}),f=new Map(d.files.map(x=>[x.name,x.content])),stem='tasks/radial-load/';assert.equal(d.report.tasks[0].status,'requires-correction');assert.equal(d.report.readyForConstruction,false);assert.match(f.get(stem+'tables/radial-backup-duty.csv'),/not-demonstrated-by-rectangle/);assert.match(f.get(stem+'tables/radial-load-branches.csv'),/eq-b/);assert.match(f.get(stem+'calculation-book.html'),/public synthetic assumptions/);assert.equal(d.report.tasks[0].result.tables.length,7);const sheet=d.sheets.find(s=>s.taskId==='radial-load'&&s.sourceReferences.some(r=>r.diagramId==='radial-route-xz'));assert.ok(sheet);for(const m of d.manifest.files)assert.equal(createHash('sha256').update(f.get(m.name)).digest('hex'),m.sha256);assert.equal(listProductionTools().filter(t=>t.id===TOOL).length,1);assert.equal(listProductionTools().length,60);assert.equal(listProductionTools().filter(t=>t.id==='plumbing.room-mep-coverage.bim').length,1);assert.equal(listProductionTools().filter(t=>t.id==='hvac.cross-service-envelope.bim').length,1);assert.equal(listProductionTools().filter(t=>t.id==='hvac.room-air-system.bim').length,1);assert.equal(createProductionExample().tasks.length,28);console.log('radial package',JSON.stringify({files:d.files.length,sheets:d.sheets.length,tables:d.report.tasks[0].result.tables.length,hashes:d.manifest.files.length,bytes:d.bytes.length}));
});
