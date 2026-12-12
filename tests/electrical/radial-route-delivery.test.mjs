import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createProductionSheets,exportProductionSheetDXF} from '../../dist/core/production-drawings.js';
import {buildRadialRouteDelivery as solve} from '../../dist/core/electrical/radial-route-delivery.js';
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
test('current normalized two-floor model, same-object route, protection, quantities and reference drawings',async()=>{
 const x=await sample(),y=await solve(x),r=y.results.routes;
 assert.equal(y.results.association.objectHashes.length,6);assert.equal(y.results.association.projectSHA256,x.expectedProjectSHA256);assert.equal(y.status,'requires-correction');
 assert.ok(Math.abs(r[0].lengthM-4)<1e-9);assert.ok(Math.abs(r[1].lengthM-5.6)<1e-9);assert.equal(r[1].segments[1].levelId,'L02');assert.equal(r[1].phaseLengthM,6);
 assert.deepEqual(r[1].segments[1].startM,[18,12.5,5.1]);assert.equal(y.results.checksPassed,true);assert.equal(y.results.backupThermalDutyChecked,false);
 const f=y.tables[1].rows;assert.equal(f[0].minA,2386.235);assert.equal(f[0].maxA,3909.293);assert.equal(f[1].primaryMS,190);assert.equal(f[1].backupMS,310);
 const sheets=createProductionSheets(y,{projectName:x.project.name,discipline:'electrical',taskId:'synthetic-route',revision:1,inputSHA256:y.results.association.inputSHA256});
 const geometry=sheets.find(s=>s.sourceReferences.some(v=>v.diagramId==='radial-route-xz'));assert.ok(geometry);const dxf=exportProductionSheetDXF(geometry);
 const pairs=dxf.trimEnd().split('\n');const entities=[];let e=null;for(let i=0;i<pairs.length;i+=2){const k=Number(pairs[i]),v=pairs[i+1];if(k===0){if(e)entities.push(e);e={type:v};}else if(e)e[k]=v;}if(e)entities.push(e);
 const lines=entities.filter(e=>e.type==='LINE'&&e[8]==='TA_GEOMETRY');assert.equal(lines.length,3);const lengths=lines.map(e=>Math.hypot(+e[11]-+e[10],+e[21]-+e[20])*geometry.sourceReferences[0].scale/1000);
 assert.ok(lengths.every((v,i)=>Math.abs(v-[4,3.6,2][i])<1e-8));assert.ok(sheets.some(s=>s.kind==='system-schematic'));assert.equal(y.readyForConstruction,false);
 console.log('nominal',JSON.stringify({lengths:r.map(v=>v.lengthM),faults:f,objects:y.results.association.objectHashes.length,projectSHA256:y.results.association.projectSHA256,inputSHA256:y.results.association.inputSHA256,sheets:sheets.length,geometryLengths:lengths,scale:geometry.sourceReferences[0].scale}));
});
test('source geometry and electrical binding mutation rejections',async()=>{
 const bad=[x=>x.project.revision++,x=>x.nodes[1].deviceId='d2',x=>x.nodes.pop(),x=>x.routes[1].segments[1].direction='start-to-end',x=>x.routes[0].fromPortM[0]=12.5,x=>x.routes[0].phaseLengthM=3.99,x=>x.routes[0].lengthSource='',x=>x.routes[0].impedanceBindingSource='',x=>x.routes[0].portSource='',x=>x.routes.pop(),x=>x.routes[1].segments[0].objectId='tray-a',x=>x.routes[1].segments=[],x=>x.geometrySource='',x=>x.topologySource=''];
 for(const m of bad){const x=await sample();m(x);await assert.rejects(()=>solve(x));}
 const x=await sample();x.project.bim.elements.find(e=>e.id==='tray-b1').geometry.end[0]+=.01;x.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(x.project));await assert.rejects(()=>solve(x),/disconnected/);
 const y=await sample();y.project.bim.elements.push(tray('unused','L01',[0,0,0],[1,0,0]));y.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(y.project));await assert.rejects(()=>solve(y),/incomplete/);console.log('invalid',bad.length+2);
});
test('failed protective or thermal inputs retained without construction pass',async()=>{
 const x=await sample();x.protectionInput.backupScenarios[1].maximumClearingUS=1000;const y=await solve(x);assert.equal(y.results.checksPassed,false);assert.equal(y.tables[1].rows[1].backupStatus,'not-demonstrated');assert.equal(y.status,'requires-correction');
 const z=await sample();z.thermalInput.conductors[0].phase.sectionMilliMM2=1000;const q=await solve(z);assert.equal(q.results.thermal.allDeclaredChecksPassed,false);assert.equal(q.results.checksPassed,false);
});
