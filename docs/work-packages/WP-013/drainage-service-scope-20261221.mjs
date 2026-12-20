import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {emptyBimData} from '../../../dist/core/bim-schema.js';
import {buildDrainageContinuity,buildDrainageContinuitySchedule} from '../../../dist/core/plumbing/drainage-flow-continuity.js';
import {hashJSON} from '../../../dist/core/production-data.js';
const S='Independent synthetic service specification';
let project=createBuildingProject({floorCount:2});project.schemaVersion=2;project.bim=emptyBimData();project.bim.systems=[{id:'PIPE',name:'Synthetic pipes',discipline:'plumbing'}];
const topology={source:S,endpointToleranceM:1e-6,nodes:[],pipes:[]},inflows=[],hydraulics=[],others=[];
for(const l of project.levels){const b=project.buildings.find(b=>b.id===l.buildingId);let L=l.id;
 const start=[2,2,2.5],end=[4,2,2.46];const xyz=a=>[b.x+a[0],b.y+a[1],l.elevation+a[2]];
 const add=(id,st,en)=>project.bim.elements.push({id,name:id,category:'pipe',levelId:L,systemId:'PIPE',geometry:{kind:'segment',start:st,end:en,section:'circle',diameter:.032,wallThickness:.002}});
 add(L+'-D',start,end);for(let i=0;i<3;i++){const id=L+'-REF'+i;add(id,[2,3+i,2.5],[4,3+i,2.5]);others.push({objectId:id,source:S});}
 topology.nodes.push({nodeId:L+'-J',buildingId:b.id,positionM:xyz(start),kind:'junction',source:S},{nodeId:L+'-O',buildingId:b.id,positionM:xyz(end),kind:'outlet',source:S});
 topology.pipes.push({objectId:L+'-D',from:L+'-J',to:L+'-O',direction:'start-to-end',geometrySource:S,serviceSource:S});inflows.push({nodeId:L+'-J',flowM3s:1.2e-7,source:S},{nodeId:L+'-O',flowM3s:0,source:S});hydraulics.push({objectId:L+'-D',manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S});}
project=normalizeBuildingProject(project);
const input={project,expectedProjectSHA256:await hashJSON(project),topology,conditions:[{conditionId:'SUMMER',conditionSource:S,inflows,hydraulics}]};
const baseline=await buildDrainageContinuity(input);const changed=structuredClone(input);changed.topology.otherServices=others;const result=await buildDrainageContinuity(changed);
const row=r=>r.batch.conditions[0];assert.equal(row(baseline).coverage.unknownService,6);assert.equal(row(result).coverage.excludedOther,6);assert.equal(row(result).coverage.unknownService,0);assert.equal(row(result).coverage.calculated,2);assert.deepEqual(result.ledgers,baseline.ledgers);const cap=Math.PI*.028**2/8*(.028/4)**(2/3)*Math.sqrt(.02)/.013;for(const r of row(result).rows.filter(r=>r.service==='gravity')){assert.equal(r.status,'solved');assert.ok(Math.abs(r.capacityM3s-cap)<1e-12)}assert.ok(Math.abs(result.ledgers[0].totalOutletM3s-2.4e-7)<1e-15);assert.equal(result.ledgers[0].globalDemandResidualM3s,0);
const partial=structuredClone(changed);partial.topology.otherServices.pop();assert.equal(row(await buildDrainageContinuity(partial)).coverage.unknownService,1);
for(const invalid of [{objectId:topology.pipes[0].objectId,source:S},others[0],{objectId:'UNKNOWN',source:S},{objectId:'UNKNOWN',source:''}]){const bad=structuredClone(changed);bad.topology.otherServices.push(invalid);await assert.rejects(buildDrainageContinuity(bad),/other service|unknown or duplicate pipe/)}
await buildDrainageContinuitySchedule(changed,result);await assert.rejects(buildDrainageContinuitySchedule(changed,baseline),/stale/);
console.log(JSON.stringify({baseline:row(baseline).coverage,classified:row(result).coverage,partial:row(await buildDrainageContinuity(partial)).coverage,capacityM3s:cap,outletM3s:result.ledgers[0].totalOutletM3s,residual:result.ledgers[0].globalDemandResidualM3s,negativeCases:4,staleRejected:true,ledgerUnchanged:true},null,2));
