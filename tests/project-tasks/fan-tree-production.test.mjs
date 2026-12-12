import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBimDemoProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {getAgentTool,executeAgentTool} from '../../dist/core/agent-tool-catalog.js';
const TOOL='hvac.fan-supply-tree.bim',SYS='SYS-AIR';
async function fixture(){
 const project=createBimDemoProject({id:'SYNTHETIC-FAN-TREE'}),level=project.levels[0],building=project.buildings.find(b=>b.id===level.buildingId),world=p=>[p[0]+building.x,p[1]+building.y,p[2]+level.elevation];
 project.bim.elements=project.bim.elements.filter(e=>e.systemId!==SYS);
 const add=(id,category,geometry)=>project.bim.elements.push({id,name:id,category,levelId:level.id,typeId:'TYPE-'+category.toUpperCase(),materialId:null,systemId:SYS,phase:'new',locked:false,description:'Synthetic bounded test',classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:1,depth:1,height:1,rotation:0});
 const duct=(id,a,b,section='rectangle')=>add(id,'duct',{kind:'segment',start:a,end:b,section,...(section==='circle'?{diameter:.5}:{width:.6,height:.4}),wallThickness:.01});
 add('fan','equipment',box(0,0));duct('trunk',[1,.5,2.5],[4,.5,2.5]);duct('a',[4,.5,2.5],[4,3,2.5]);duct('b',[8,.5,2.5],[4,.5,2.5],'circle');add('ta','equipment',box(3.5,3));add('tb','equipment',box(8,0));
 const w=createDesignProduction({project:normalizeBuildingProject(project)}),t=createProductionTask(TOOL,{taskId:'fan-tree',project:w.project});
 const d=(id,parentId,lossK,direction='start-to-end')=>({id,parentId,lossK,direction,minFlowM3S:0,maxFlowM3S:10,source:'Synthetic K and flow range'});
 const end=(id,ductId,lossK,portM)=>({id,ductId,lossK,portM,portSource:'Synthetic box face port',minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.1,source:'Synthetic terminal K',limitSource:'Synthetic terminal service'});
 Object.assign(t.input,{systemId:SYS,expectedProjectSHA256:await hashJSON(w.project),geometrySource:'Synthetic geometry',topologySource:'Synthetic supply direction and topology',fan:{objectId:'fan',portM:world([1,.5,2.5]),portSource:'Synthetic fan outlet',basis:'fixed-speed-common-total-pressure',densityKgM3:1.2,densitySource:'Synthetic air',curveSource:'Synthetic fixed speed curve',curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:6,totalPressurePa:0,totalEfficiency:.6}]},ducts:[d('trunk','fan',5),d('a','trunk',10),d('b','trunk',2.5,'end-to-start')],terminals:[end('ta','a',30,world([4,3,2.5])),end('tb','b',7.5,world([8,.5,2.5]))]});
 t.objectIds=['fan','trunk','a','b','ta','tb'];w.tasks=[t];return w;
}
const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
const run=async w=>(await runDesignProduction(w)).tasks[0];
test('current BIM fan and asymmetric branches, exact independent operating point and geometry',async()=>{
 const w=await fixture(),r=await run(w);assert.equal(r.status,'calculated',JSON.stringify(r.error));const {analysis:a,association:b,segments:s}=r.result.results,k=85/9,m=100/6,q=200/(m+Math.sqrt(m*m+400*k)),p=k*q*q;
 near(a.equivalentLossK,k);near(a.fan.operatingPoint.flowM3S,q);near(a.fan.operatingPoint.fanTotalPressurePa,p);near(a.fan.operatingPoint.shaftPowerW,p/.1);near(a.network.terminals[0].flowM3S,q/3);near(a.network.terminals[1].flowM3S,2*q/3);near(a.interfaceResiduals.maxNormalized,0);near(s[0].lengthM,3);near(s[0].innerAreaM2,.58*.38);near(s[2].innerAreaM2,Math.PI*.48**2/4);near(s[2].velocityMS,2*q/3/(Math.PI*.48**2/4));assert.equal(b.objectHashes.length,6);assert.equal(b.projectSHA256,w.tasks[0].input.expectedProjectSHA256);assert.equal(b.connections.length,5);assert.ok(b.connections.every(c=>c.gapM===0));assert.equal(r.result.readyForConstruction,false);assert.ok(getAgentTool(TOOL));assert.deepEqual((await executeAgentTool(TOOL,{...w.tasks[0].input,project:w.project})).results,r.result.results);
});
test('source and current object binding, geometric gaps, wrong direction, system omissions and invalid inputs block',async()=>{
 const bad=[w=>w.tasks[0].objectIds.pop(),w=>w.tasks[0].bindings=[],w=>w.tasks[0].input.expectedProjectSHA256='0'.repeat(64),w=>w.tasks[0].input.fan.portM[1]+=.01,w=>w.tasks[0].input.ducts[2].direction='start-to-end',w=>w.tasks[0].input.ducts[1].parentId='b',w=>w.tasks[0].input.terminals[0].portM[2]+=.01,w=>w.tasks[0].input.terminals[0].portSource='',w=>w.tasks[0].input.ducts[0].source='',w=>w.tasks[0].input.topologySource=null,w=>{w.tasks[0].input.ducts.pop();w.tasks[0].input.terminals.pop();w.tasks[0].objectIds=['fan','trunk','a','ta'];},w=>w.tasks[0].input.ducts[0].lossK=-1];
 for(const mutate of bad){const w=await fixture();mutate(w);const r=await run(w);assert.equal(r.status,'blocked',JSON.stringify({mutate:String(mutate),error:r.error,status:r.status}));}
});
test('geometry edit invalidates full digest and explicit rebind recomputes, endpoint shift stays blocked',async()=>{
 const w=await fixture(),a=await run(w),t=w.tasks[0];w.project.bim.elements.find(e=>e.id==='trunk').geometry.width=.7;assert.equal((await run(w)).status,'stale');t.projectKey=buildingProjectKey(w.project);assert.equal((await run(w)).status,'blocked');t.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));const b=await run(w);assert.equal(b.status,'calculated');assert.notEqual(b.resultSHA256,a.resultSHA256);near(b.result.results.segments[0].innerAreaM2,.68*.38);w.project.bim.elements.find(e=>e.id==='a').geometry.start[0]+=.01;t.projectKey=buildingProjectKey(w.project);t.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));assert.equal((await run(w)).status,'blocked');
});
test('failed service/curve preserves actual diagnostic and blocks downstream',async()=>{
 for(const patch of [t=>t.input.terminals[0].requiredFlowM3S=9,t=>t.input.fan.curve=[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:.1,totalPressurePa:99,totalEfficiency:.4}],t=>t.input.ducts[0].maxFlowM3S=.1]){const w=await fixture(),t=w.tasks[0];patch(t);const downstream=structuredClone(t);downstream.id='downstream';downstream.dependsOn=[t.id];w.tasks.push(downstream);const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'requires-correction');assert.ok(r.tasks[0].resultSHA256);assert.equal(r.tasks[0].result.results.analysis.serviceComplete,false);assert.equal(r.tasks[1].status,'blocked');}
});
test('actual same-task CAD, full geometry and terminal tables and calculation book with manifest',async()=>{
 const w=await fixture(),d=await createProductionDelivery(w,{createdAt:'2026-12-11T00:00:00Z'}),f=new Map(d.files.map(x=>[x.name,x.content])),idx=JSON.parse(f.get('drawing-index.json'));assert.equal(d.report.summary.calculatedCount,1);assert.equal(d.report.readyForConstruction,false);assert.ok(f.get('tasks/fan-tree/calculation-book.html').includes('Synthetic fan outlet'));assert.ok(f.get('tasks/fan-tree/tables/fan-tree-ducts.csv').includes('trunk'));assert.ok(f.get('tasks/fan-tree/tables/fan-tree-terminals.csv').includes('Synthetic terminal service'));const sheet=idx.find(s=>s.taskId==='fan-tree'&&s.sourceReferences.some(r=>r.diagramId==='fan-tree-plan'&&r.sourceLineCount===3));assert.ok(sheet);assert.match(f.get(sheet.dxf),/LINE/);for(const m of d.manifest.files)assert.equal(createHash('sha256').update(f.get(m.name)).digest('hex'),m.sha256);
});

import {createBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {productionInputUnit,productionOutputUnit} from '../../dist/core/production-tools.js';
const ROOM='hvac.room-fan-service.bim',S='Public synthetic room-service input';
async function roomFixture(){
 const p=createBuildingProject({floorCount:2});p.schemaVersion=2;p.bim=emptyBimData();
 const level=p.levels[0],b=p.buildings[0],spaces=p.spaces.filter(s=>s.levelId===level.id&&s.kind==='office').slice(0,2);
 assert.equal(spaces.length,2);p.bim.systems=[{id:SYS,name:'Synthetic supply',discipline:'mechanical',description:S}];
 const add=(id,category,geometry)=>p.bim.elements.push({id,name:id,category,levelId:level.id,typeId:null,materialId:null,systemId:SYS,phase:'new',locked:false,description:S,classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:.4,depth:.4,height:.4,rotation:0}),segment=(id,start,end)=>add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:.6,height:.4,wallThickness:.01});
 add('fan','equipment',box(.5,.5));const start=[.9,.7,2.2],junction=[1.5,.7,2.2];segment('trunk',start,junction);
 const world=q=>[q[0]+b.x,q[1]+b.y,q[2]+level.elevation],ducts=[{id:'trunk',parentId:'fan',direction:'start-to-end',lossK:5,minFlowM3S:0,maxFlowM3S:10,source:S}],terminals=[],rooms=[];
 for(let i=0;i<2;i++){const s=spaces[i],x=s.x+s.width/2-.2,y=s.y+s.depth/2-.2,port=[x,y+.2,2.2];add('t'+i,'equipment',box(x,y));segment('d'+i,junction,port);ducts.push({id:'d'+i,parentId:'trunk',direction:'start-to-end',lossK:i?2.5:10,minFlowM3S:0,maxFlowM3S:10,source:S});terminals.push({id:'t'+i,ductId:'d'+i,portM:world(port),portSource:S,lossK:i?7.5:30,minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.1,source:S,limitSource:S});rooms.push({spaceId:s.id,terminalId:'t'+i,temperatureC:26,relativeHumidity:.55,sensibleW:1000+500*i,moistureKgS:.0003+.0002*i,minimumSupplyM3S:.08,stateSource:S,loadSource:S,minimumSupplySource:S,mappingSource:S});}
 const project=normalizeBuildingProject(p),w=createDesignProduction({project}),t=createProductionTask(ROOM,{taskId:'room-service',project:w.project}),pv=.65*610.94*Math.exp(17.625*14/(243.04+14)),humidity=.621945*pv/(101325-pv),volume=287.055*(273.15+14)/(101325-pv);
 t.input={project:null,expectedProjectSHA256:await hashJSON(w.project),systemId:SYS,geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:(1+humidity)/volume,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:6,totalPressurePa:0,totalEfficiency:.6}]},ducts,terminals,conditionId:'summer-01',conditionSource:S,supply:{temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}},rooms};
 t.objectIds=['fan','trunk','d0','d1','t0','t1'];t.spaceIds=rooms.map(r=>r.spaceId);w.tasks=[t];return w;
}
test('room fan production current BIM, independent flow, typed inputs and exact Agent result',async()=>{
 const w=await roomFixture(),r=await run(w);assert.equal(r.status,'calculated',JSON.stringify(r.error));const a=r.result.results,k=85/9,m=100/6,q=200/(m+Math.sqrt(m*m+400*k));near(a.fan.analysis.fan.operatingPoint.flowM3S,q);near(a.roomRows[0].actualFlowM3S,q/3);near(a.roomRows[1].actualFlowM3S,2*q/3);assert.equal(a.association.objectHashes.length,6);assert.equal(a.association.bindings.length,2);assert.equal(a.association.productionInputSHA256,await hashJSON({...w.tasks[0].input,project:w.project}));assert.ok(a.uncoveredSpaceIds.length>0);assert.equal(a.allProjectRectangularSpacesMapped,false);assert.equal(a.scope,'selected-rectangular-rooms-only');assert.equal(r.result.readyForConstruction,false);assert.equal(productionInputUnit(ROOM,['rooms','0','sensibleW']),'W');assert.equal(productionOutputUnit(ROOM,['results','fan','analysis','fan','operatingPoint','flowM3S']),'m³/s');assert.equal(productionOutputUnit(ROOM,['results','roomRows','0','availableMoistureRemovalKgS']),'kg/s');assert.deepEqual((await executeAgentTool(ROOM,{...w.tasks[0].input,project:w.project})).results,a);console.log('room service actual',JSON.stringify({flow:q,required:a.totalRequiredFlowM3S,rooms:a.roomRows.map(x=>({required:x.effectiveRequiredFlowM3S,flow:x.actualFlowM3S,sensible:x.availableSensibleW,moisture:x.availableMoistureRemovalKgS})),uncovered:a.uncoveredSpaceIds.length}));
});
test('room fan requires current model and complete object and space references; failed service blocks downstream',async()=>{
 for(const change of [w=>w.tasks[0].spaceIds.pop(),w=>w.tasks[0].objectIds.pop(),w=>w.tasks[0].bindings=[],w=>w.tasks[0].input.expectedProjectSHA256='0'.repeat(64),w=>w.tasks[0].input.rooms[0].spaceId=w.tasks[0].input.rooms[1].spaceId,w=>w.tasks[0].input.rooms[0].loadSource='']){const w=await roomFixture();change(w);assert.equal((await run(w)).status,'blocked');}
 const w=await roomFixture(),t=w.tasks[0],a=await run(w);t.input.rooms[0].sensibleW+=100;const b=await run(w);assert.equal(b.status,'calculated');assert.notEqual(b.resultSHA256,a.resultSHA256);t.input.rooms[0].sensibleW=30000;const dep=structuredClone(t);dep.id='downstream';dep.dependsOn=[t.id];w.tasks.push(dep);const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'requires-correction');assert.equal(r.tasks[0].result.results.declaredRoomCapacityPassed,false);assert.equal(r.tasks[1].status,'blocked');
 const z=await roomFixture();z.project.revision++;assert.equal((await run(z)).status,'stale');
});
test('room fan actual same-task room and duct schedules, CAD and complete package digests',async()=>{
 const w=await roomFixture(),d=await createProductionDelivery(w,{createdAt:'2026-12-12T00:00:00Z'}),f=new Map(d.files.map(x=>[x.name,x.content])),stem='tasks/room-service/';assert.equal(d.report.tasks[0].status,'calculated');assert.match(f.get(stem+'tables/room-fan-service.csv'),/Sensible capacity/);assert.ok(f.get(stem+'tables/fan-tree-ducts.csv'));assert.match(f.get(stem+'calculation-book.html'),/Public synthetic room-service input/);const sheet=d.sheets.find(s=>s.taskId==='room-service'&&s.sourceReferences.some(r=>r.diagramId==='fan-tree-plan'));assert.ok(sheet);assert.equal(d.report.readyForConstruction,false);for(const m of d.manifest.files)assert.equal(createHash('sha256').update(f.get(m.name)).digest('hex'),m.sha256);console.log('room service package',JSON.stringify({files:d.files.length,drawings:d.sheets.length,hashes:d.manifest.files.length,bytes:d.bytes.length}));
});

// Native room IDs are actual model spaces, never substitute rectangle proxies.
async function nativeRoomFixture(){
 const w=await roomFixture(),t=w.tasks[0],p=w.project,old=p.spaces.find(s=>s.id===t.input.rooms[0].spaceId),g=p.bim.elements.find(e=>e.id==='t0').geometry;
 const cx=g.x+g.width/2,cy=g.y+g.depth/2,a=old.width/2,b=old.depth/2,pt=(u,v)=>[cx+u*a,cy+v*b];
 const room={id:'native-room',name:'Synthetic L room',levelId:old.levelId,kind:'office',profile:[pt(-1,-1),pt(1,-1),pt(1,.3),pt(.3,.3),pt(.3,1),pt(-1,1)],holes:[[pt(-.8,-.8),pt(-.8,-.4),pt(-.4,-.4),pt(-.4,-.8)]],typeId:null,materialId:null,locked:false,phase:'new'};
 p.spaces=p.spaces.filter(s=>s.id!==old.id);p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[room,{...structuredClone(room),id:'unserved-native',levelId:p.levels[1].id}],slabs:[],constraints:[]};
 t.input.rooms[0].spaceId=room.id;t.spaceIds[0]=room.id;
 w.project=normalizeBuildingProject(p);t.projectKey=buildingProjectKey(w.project);t.input.expectedProjectSHA256=await hashJSON(w.project);return w;
}
test('native room profile through production DAG and same-task delivery without rectangle proxy',async()=>{
 const w=await nativeRoomFixture(),t=w.tasks[0],r=await run(w),legacy=await run(await roomFixture());assert.equal(r.status,'calculated',JSON.stringify(r.error));const a=r.result.results;
 assert.equal(a.scope,'selected-rectangular-or-authored-profile-rooms-only');assert.equal(a.association.bindings[0].roomGeometryKind,'authored-profile');assert.equal(a.roomRows[0].spaceId,'native-room');assert.deepEqual(a.uncoveredAuthoredRoomIds,['unserved-native']);assert.equal(a.allProjectRoomObjectsMapped,false);assert.ok(!w.project.spaces.some(s=>s.id==='native-room'));near(a.roomRows[0].actualFlowM3S,legacy.result.results.roomRows[0].actualFlowM3S);near(a.roomRows[0].requiredFlowM3S,legacy.result.results.roomRows[0].requiredFlowM3S);
 assert.deepEqual((await executeAgentTool(ROOM,{...t.input,project:w.project})).results,a);
 const d=await createProductionDelivery(w,{createdAt:'2026-12-12T00:00:00Z'}),f=new Map(d.files.map(x=>[x.name,x.content]));assert.match(f.get('tasks/room-service/tables/room-fan-service.csv'),/native-room/);assert.ok(d.sheets.some(s=>s.taskId==='room-service'&&s.sourceReferences.some(r=>r.diagramId==='fan-tree-plan')));assert.equal(d.report.readyForConstruction,false);for(const m of d.manifest.files)assert.equal(createHash('sha256').update(f.get(m.name)).digest('hex'),m.sha256);console.log('native production package',JSON.stringify({files:d.files.length,sheets:d.sheets.length,hashes:d.manifest.files.length,flow:a.roomRows[0].actualFlowM3S,uncovered:a.uncoveredAuthoredRoomIds}));
});
test('native room task rejects missing refs and stale geometry; overload blocks dependent task',async()=>{
 for(const mutate of [w=>w.tasks[0].spaceIds[0]='unserved-native',w=>w.tasks[0].spaceIds.pop(),w=>w.tasks[0].input.rooms[0].spaceId='unserved-native']){const w=await nativeRoomFixture();mutate(w);assert.equal((await run(w)).status,'blocked');}
 const w=await nativeRoomFixture(),t=w.tasks[0],a=await run(w);w.project.bim.authoring.rooms[0].profile[0][0]+=.01;assert.equal((await run(w)).status,'stale');t.projectKey=buildingProjectKey(w.project);assert.equal((await run(w)).status,'blocked');t.input.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(w.project));const b=await run(w);assert.equal(b.status,'calculated',JSON.stringify(b.error));assert.notEqual(b.result.results.association.bindings[0].roomSHA256,a.result.results.association.bindings[0].roomSHA256);
 t.input.rooms[0].sensibleW=30000;const downstream=structuredClone(t);downstream.id='native-dependent';downstream.dependsOn=[t.id];w.tasks.push(downstream);const result=await runDesignProduction(w);assert.equal(result.tasks[0].status,'requires-correction');assert.equal(result.tasks[1].status,'blocked');
});
