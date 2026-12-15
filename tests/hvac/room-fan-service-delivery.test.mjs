import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
import {buildRoomFanServiceDelivery as solve} from '../../dist/core/hvac/room-fan-service-delivery.js';
import {draftFanDuctLossEvidence} from '../../dist/core/project-tasks/fan-tree-production.js';
// Explicit synthetic test review only. Never use this to refresh real project evidence automatically.
export async function recordSyntheticDuctLossEvidence(input,ids=input.ducts.map(d=>d.id)){
 const drafts=await draftFanDuctLossEvidence(input);for(const d of input.ducts.filter(d=>ids.includes(d.id)))d.lossEvidence={kind:'geometry-dependent',basisSHA256:drafts.find(x=>x.id===d.id).basisSHA256,reviewRecord:'Synthetic explicit evidence review; not project approval'};
}
const S='Public synthetic design condition; not manufacturer or statutory data';
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
const independent=(t,rh)=>{const p=supply.pressurePa,pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(p-pv);return {w,v:287.055*(t+273.15)/(p-pv)};};
const air=independent(14,.65);
export async function fixture(){
 const p=createBuildingProject({floorCount:2});p.schemaVersion=2;p.bim=emptyBimData();
 const level=p.levels[0],b=p.buildings[0],spaces=p.spaces.filter(s=>s.levelId===level.id&&s.kind==='office').slice(0,2);
 assert.equal(spaces.length,2);
 p.bim.systems=[{id:'SYS-AIR',name:'Synthetic supply',discipline:'mechanical',description:S}];
 const add=(id,category,geometry)=>p.bim.elements.push({id,name:id,category,levelId:level.id,typeId:null,materialId:null,systemId:'SYS-AIR',phase:'new',locked:false,description:S,classification:null,properties:[],geometry});
 const box=(x,y)=>({kind:'box',x,y,z:2,width:.4,depth:.4,height:.4,rotation:0});
 const segment=(id,start,end)=>add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:.6,height:.4,wallThickness:.01});
 add('fan','equipment',box(.5,.5));const start=[.9,.7,2.2],junction=[1.5,.7,2.2];segment('trunk',start,junction);
 const world=q=>[q[0]+b.x,q[1]+b.y,q[2]+level.elevation];
 const ducts=[{id:'trunk',parentId:'fan',direction:'start-to-end',lossK:5,minFlowM3S:0,maxFlowM3S:10,source:S}],terminals=[],rooms=[];
 for(let i=0;i<2;i++){const s=spaces[i],x=s.x+s.width/2-.2,y=s.y+s.depth/2-.2,port=[x,y+.2,2.2];add('t'+i,'equipment',box(x,y));segment('d'+i,junction,port);ducts.push({id:'d'+i,parentId:'trunk',direction:'start-to-end',lossK:i?2.5:10,minFlowM3S:0,maxFlowM3S:10,source:S});terminals.push({id:'t'+i,ductId:'d'+i,portM:world(port),portSource:S,lossK:i?7.5:30,minFlowM3S:0,maxFlowM3S:10,requiredFlowM3S:.1,source:S,limitSource:S});rooms.push({spaceId:s.id,terminalId:'t'+i,temperatureC:26,relativeHumidity:.55,sensibleW:1000+500*i,moistureKgS:.0003+.0002*i,minimumSupplyM3S:.08,stateSource:S,loadSource:S,minimumSupplySource:S,mappingSource:S});}
 const project=normalizeBuildingProject(p);
 const value={conditionId:'summer-01',conditionSource:S,supply:structuredClone(supply),rooms,fanInput:{project,expectedProjectSHA256:await hashJSON(project),systemId:'SYS-AIR',geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:(1+air.w)/air.v,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:6,totalPressurePa:0,totalEfficiency:.6}]},ducts,terminals}};
 await recordSyntheticDuctLossEvidence(value.fanInput);return value;
}
let maxError=0;function near(a,b){const e=Math.abs(a-b)/Math.max(1e-10,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-10,a+' != '+b);}
test('room loads and fan operating point against independent analytic references',async()=>{
 for(let j=0;j<16;j++){const x=await fixture();x.rooms[0].sensibleW=1000+j*30;x.rooms[1].moistureKgS=.0005+j*.00002;const y=await solve(x);assert.equal(y.status,'calculated');const k=85/9,m=100/6,q=200/(m+Math.sqrt(m*m+400*k));near(y.results.fan.analysis.fan.operatingPoint.flowM3S,q);
 for(let i=0;i<2;i++){const r=x.rooms[i],z=y.results.roomRows[i],state=independent(r.temperatureC,r.relativeHumidity),sensible=(1006+1860*air.w)*(r.temperatureC-14),wet=state.w-air.w;near(z.requiredFlowM3S,Math.max(r.minimumSupplyM3S,r.sensibleW*air.v/sensible,r.moistureKgS*air.v/wet));near(z.actualFlowM3S,q*(i+1)/3);near(z.availableSensibleW,z.actualFlowM3S*sensible/air.v);near(z.availableMoistureRemovalKgS,z.actualFlowM3S*wet/air.v);}
 assert.equal(y.results.allProjectRectangularSpacesMapped,false);assert.equal(y.readyForConstruction,false);}
 console.log('independent',JSON.stringify({networks:16,roomCases:32,maxRelativeError:maxError}));
});
test('old flow floor, insufficient load service, and geometry/density/source gates',async()=>{
 let x=await fixture();x.fanInput.terminals[0].requiredFlowM3S=.3;let y=await solve(x);assert.equal(y.results.roomRows[0].effectiveRequiredFlowM3S,.3);
 x=await fixture();x.rooms[0].sensibleW=30000;y=await solve(x);assert.equal(y.status,'requires-correction');assert.equal(y.results.roomRows[0].status,'not-demonstrated');
 const bad=[x=>x.fanInput.expectedProjectSHA256='0'.repeat(64),x=>x.rooms[0].spaceId=x.rooms[1].spaceId,x=>x.rooms[0].terminalId=x.rooms[1].terminalId,x=>x.rooms.pop(),x=>x.rooms[0].spaceId='unknown',x=>{const r=x.rooms[0];r.spaceId=x.fanInput.project.spaces.find(s=>s.levelId!==x.fanInput.project.levels[0].id).id;},x=>{const s=x.rooms[0].spaceId;x.rooms[0].spaceId=x.rooms[1].spaceId;x.rooms[1].spaceId=s;},x=>x.rooms[0].loadSource='',x=>x.rooms[0].temperatureC=14,x=>x.rooms[0].relativeHumidity=0,x=>x.fanInput.fan.densityKgM3=1.2,x=>x.fanInput.terminals[0].limitSource=''];
 for(const m of bad){x=await fixture();m(x);await assert.rejects(()=>solve(x));}console.log('invalid',bad.length);
});
test('same input hash, room table, reference sheet exports and changed load',async()=>{
 const x=await fixture(),y=await solve(x);assert.equal(y.results.association.inputSHA256,await hashJSON(x));const sheets=createProductionSheets(y,{projectName:'Synthetic room fan',discipline:'hvac',taskId:'room-fan',revision:1,inputSHA256:y.results.association.inputSHA256});const files=productionSheetFiles(sheets);assert.ok(files.some(f=>f.name.endsWith('.dxf')&&f.content.includes('LINE')));assert.ok(y.tables.some(t=>t.id==='room-fan-service'));assert.ok(y.diagrams.length>0);
 const table=y.tables.at(-1),tableCSV=csv([table.columns.map(c=>c.key),...table.rows.map(r=>table.columns.map(c=>r[c.key]))]);assert.ok(tableCSV.includes('availableSensibleW'));x.rooms[0].sensibleW+=100;const z=await solve(x);assert.notEqual(z.results.association.inputSHA256,y.results.association.inputSHA256);console.log('nominal',JSON.stringify({rows:y.results.roomRows,sheets:sheets.length,files:files.length,uncovered:y.results.uncoveredSpaceIds.length,flow:y.results.fan.analysis.fan.operatingPoint.flowM3S,pressure:y.results.fan.analysis.fan.operatingPoint.fanTotalPressurePa}));
});

// Replace a legacy room rather than adding a second physical room representation.
async function authoredFixture(){
 const x=await fixture(),p=x.fanInput.project,r=p.spaces.find(s=>s.id===x.rooms[0].spaceId),g=p.bim.elements.find(e=>e.id===x.rooms[0].terminalId).geometry;
 const cx=g.x+g.width/2,cy=g.y+g.depth/2,a=r.width/2,b=r.depth/2;
 const pt=(u,v)=>[cx+u*a,cy+v*b];
 const room={id:'native-room',name:'Synthetic L room',levelId:r.levelId,kind:'office',profile:[pt(-1,-1),pt(1,-1),pt(1,.3),pt(.3,.3),pt(.3,1),pt(-1,1)],holes:[[pt(-.8,-.8),pt(-.8,-.4),pt(-.4,-.4),pt(-.4,-.8)]],typeId:null,materialId:null,locked:false,phase:'new'};
 p.spaces=p.spaces.filter(s=>s.id!==r.id);p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[room],slabs:[],constraints:[]};x.rooms[0].spaceId=room.id;
 const refresh=async()=>{x.fanInput.project=normalizeBuildingProject(p);x.fanInput.expectedProjectSHA256=await hashJSON(x.fanInput.project);};
 const move=async(u,v)=>{const [X,Y]=pt(u,v);g.x=X-g.width/2;g.y=Y-g.depth/2;const d=p.bim.elements.find(e=>e.id==='d0').geometry;d.end=[g.x,Y,g.z+g.height/2];const l=p.levels.find(l=>l.id===r.levelId),building=p.buildings.find(b=>b.id===l.buildingId);x.fanInput.terminals[0].portM=[g.x+building.x,Y+building.y,g.z+g.height/2+l.elevation];await refresh();await recordSyntheticDuctLossEvidence(x.fanInput,['d0']);};
 await refresh();return {x,p,room,g,refresh,move};
}
test('native L profile with hole: exact object binding, no bounding-box substitute',async()=>{
 let n=await authoredFixture(),y=await solve(n.x),legacy=await solve(await fixture());assert.equal(y.status,'calculated');assert.equal(y.results.association.bindings[0].roomGeometryKind,'authored-profile');assert.equal(y.results.roomRows[0].spaceId,'native-room');near(y.results.roomRows[0].actualFlowM3S,legacy.results.roomRows[0].actualFlowM3S);near(y.results.roomRows[0].requiredFlowM3S,legacy.results.roomRows[0].requiredFlowM3S);assert.deepEqual(y.results.uncoveredAuthoredRoomIds,[]);assert.equal(y.results.allProjectRoomObjectsMapped,false);
 // Independent orthogonal inequalities, deliberately away from the edges.
 let cases=0;for(const u of [-.9,-.6,-.2,0,.5,.9])for(const v of [-.9,-.6,-.2,0,.5,.9]){n=await authoredFixture();await n.move(u,v);const expected=!(u>.3&&v>.3)&&!(u>-.8&&u<-.4&&v>-.8&&v<-.4);if(expected)assert.equal((await solve(n.x)).status,'calculated');else await assert.rejects(()=>solve(n.x),/outside declared room/);cases++;}
 console.log('native profile independent points',cases);
});
test('native room boundary, hole, height, level, ambiguity and stale identity gates',async()=>{
 for(const [u,v] of [[1,0],[.3,.7],[-.8,-.6],[-.6,-.4]]){const n=await authoredFixture();await n.move(u,v);await assert.rejects(()=>solve(n.x),/outside declared room/);}
 let n=await authoredFixture();n.room.levelId=n.p.levels[1].id;await n.refresh();await assert.rejects(()=>solve(n.x),/level\/geometry mismatch/);
 n=await authoredFixture();n.room.phase='demolished';await n.refresh();await assert.rejects(()=>solve(n.x),/level\/geometry mismatch/);
 n=await authoredFixture();n.p.bim.authoring.rooms.push({...structuredClone(n.room),id:'duplicate-room'});await n.refresh();await assert.rejects(()=>solve(n.x),/ambiguous room identity/);
 n=await authoredFixture();n.g.z=n.p.levels[0].height-n.g.height/2;await n.refresh();await assert.rejects(()=>solve(n.x),/outside room level/);
 n=await authoredFixture();n.x.fanInput.expectedProjectSHA256='0'.repeat(64);await assert.rejects(()=>solve(n.x),/stale project digest/);
});
test('wall-derived native profile, additional uncovered room and geometry changes',async()=>{
 const n=await authoredFixture(),{p,room,x}=n,b=p.buildings[0],a=p.bim.authoring,g=n.g;
 const cx=g.x+g.width/2,cy=g.y+g.depth/2;const corners=[[cx-1,cy-1],[cx+1,cy-1],[cx+1,cy+1],[cx-1,cy+1]];
 a.nodes=corners.map(([x,y],i)=>({id:'node'+i,name:'Node '+i,buildingId:b.id,x,y,gridXId:null,gridYId:null,locked:false}));
 a.walls=corners.map((_,i)=>({id:'wall'+i,name:'Wall '+i,levelId:room.levelId,startNodeId:'node'+i,endNodeId:'node'+((i+1)%4),thickness:.2,heightMode:'level',height:3,kind:'internal',typeId:null,materialId:null,locked:false,phase:'new'}));
 room.boundary=a.walls.map(w=>({wallId:w.id,reverse:false}));room.holes=[];room.profile=[];
 a.rooms.push({id:'unserved-native',name:'Unserved upper room',levelId:p.levels[1].id,kind:'office',profile:[[1,1],[2,1],[2,2],[1,2]],holes:[],typeId:null,materialId:null,locked:false,phase:'new'});
 await n.refresh();const y=await solve(x);assert.deepEqual(y.results.uncoveredAuthoredRoomIds,['unserved-native']);assert.equal(y.results.association.bindings[0].roomGeometryKind,'authored-profile');const prof=x.fanInput.project.bim.authoring.rooms[0].profile;near(Math.min(...prof.map(q=>q[0])),cx-.9);near(Math.max(...prof.map(q=>q[1])),cy+.9);
 a.walls[0].thickness=.4;await n.refresh();const z=await solve(x);assert.notEqual(z.results.association.bindings[0].roomSHA256,y.results.association.bindings[0].roomSHA256);assert.notEqual(z.results.association.inputSHA256,y.results.association.inputSHA256);
});
