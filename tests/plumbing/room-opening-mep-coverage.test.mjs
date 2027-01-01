import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildRoomMepCoverage as run,verifyRoomMepCoverage as verify} from '../../dist/core/plumbing/room-mep-coverage.js';
const S='Independent synthetic design conditions, no project approval';
const confirmed=o=>({confirmed:true,source:S,...o});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
// Independently specified floor plans: residential rectangles, office concave and rectangular zones.
const fixtures=[{kind:'residential',floors:1,width:16,depth:14,wallHeight:2.7,occupants:2,winWidth:1.2,winHeight:1.0,delta:.4,profiles:[[[1,1],[6,1],[6,5],[1,5]],[[8,1],[14,1],[14,6],[8,6]]]},
 {kind:'office',floors:2,width:28,depth:20,wallHeight:3.1,occupants:8,winWidth:2,winHeight:1.4,delta:.5,profiles:[[[1,1],[10,1],[10,4],[6,4],[6,9],[1,9]],[[13,2],[24,2],[24,8],[13,8]]]}];
async function fixture(f){
 const p=createBuildingProject({name:'Synthetic '+f.kind,floorCount:f.floors});
 p.buildings[0].width=f.width;p.buildings[0].depth=f.depth;p.id='synthetic-'+f.kind;p.brief.use=f.kind;p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.schemaVersion=2;p.bim=emptyBimData();p.bim.authoring=emptyAuthoringData();
 const a=p.bim.authoring,b=p.buildings[0],rooms=[];
 p.bim.systems.push({id:'HVAC',name:'Mechanical',discipline:'mechanical',description:S});
 for(const [li,l] of p.levels.entries())for(const [i,profile] of f.profiles.entries()){
  const k='R'+li+'-'+i,nodes=profile.map(([x,y],j)=>({id:k+'N'+j,buildingId:b.id,x,y}));a.nodes.push(...nodes);
  const walls=nodes.map((n,j)=>({id:k+'W'+j,levelId:l.id,startNodeId:n.id,endNodeId:nodes[(j+1)%nodes.length].id,kind:'external',heightMode:'fixed',height:f.wallHeight,thickness:.2}));a.walls.push(...walls);
  const win={id:k+'O',wallId:walls[0].id,kind:'window',offset:.5,width:f.winWidth,height:f.winHeight,sill:.8};a.openings.push(win);
  a.rooms.push({id:k,kind:f.kind,levelId:l.id,boundary:walls.map(w=>({wallId:w.id,reverse:false}))});
  const [x,y]=profile[0];p.bim.elements.push({id:k+'T',name:k+'T',category:'equipment',levelId:l.id,systemId:'HVAC',geometry:{kind:'box',x:x+1,y:y+1,z:2,width:.5,depth:.5,height:.3}});
  rooms.push({spaceId:k,geometry:confirmed({}),envelope:confirmed({components:[...walls.map(w=>({objectId:w.id,uWM2K:.5})),{objectId:win.id,uWM2K:2,azimuthDeg:180,shgc:.4,irradianceWM2:300}]}),design:confirmed({temperatureC:26,relativeHumidity:.55,minimumSupplyM3S:.04,outdoorM3SPerPerson:.01,outdoorM3SPerM2:.001}),use:confirmed({purpose:f.kind,occupants:f.occupants,sensibleWPerPerson:80,moistureKgSPerPerson:.00002,otherSensibleW:100,otherMoistureKgS:0}),terminal:confirmed({objectId:k+'T',maximumFlowM3S:1,coordination:confirmed({mountingLoadN:120,serviceClearanceM:.2,penetration:{wallId:walls[0].id,offsetM:.5+f.winWidth+.1,bottomM:1,widthM:.15,heightM:.15}})})});
 }
 // A separate native room exercises supplementary explicit UA input without replacing authored rooms.
 const l=p.levels[0];p.spaces.push({id:'extra',name:'Independent service room',kind:'service',levelId:l.id,programId:null,x:1,y:f.depth-3,width:2,depth:2,locked:false});
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),openingConditions:[{condition:confirmed({conditionId:'design',period:'summer',outdoorC:34,supply}),rooms}],hvacConditions:[{conditionId:'design',conditionSource:S,supply,rooms:[{spaceId:'extra',terminalId:'extra-terminal',temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'extra-ua',conductanceWK:20,temperatureC:34,source:S}],internalSensibleW:100,moistureKgS:.00002,loadSource:S,minimumSupplyM3S:.04,minimumSupplySource:S,mappingSource:S}]}]};
}
for(const f of fixtures)test(f.kind+' native window to MEP matrix, actual replay and isolated change',async()=>{
 const x=await fixture(f),a=await run(x),c=a.conditions[0],r=c.roomRows.find(v=>v.spaceId==='R0-0'),area=f.winWidth*f.winHeight;
 const perimeter=f.profiles[0].reduce((n,p,i)=>{const q=f.profiles[0][(i+1)%f.profiles[0].length];return n+Math.hypot(q[0]-p[0],q[1]-p[1]);},0);
 const expected=(perimeter*f.wallHeight-area)*.5*8+area*2*8+area*.4*300+f.occupants*80+100;
 near(r.sensibleW,expected);near(r.openingKnownWindowAreaM2,area);near(r.openingSolarW,area*.4*300);assert.equal(r.openingTerminalId,'R0-0T');assert.equal(r.hvacStatus,'demand-candidate');assert.equal(r.openingStatus,'candidate');assert.equal(r.openingCoordinationStatus,'declared-candidate');assert.equal(r.openingMountingLoadN,120);assert.equal(r.openingReservationWallId,'R0-0W0');
 assert.equal(c.coverage.expectedRooms,f.floors*f.profiles.length+1);assert.equal(c.coverage.openingSelectedRooms,c.coverage.expectedRooms-1);assert.equal(c.coverage.hvacCandidates,c.coverage.expectedRooms);assert.equal(c.roomRows.find(v=>v.spaceId==='extra').sensibleW,260);
 const checkIndex=y=>{
  const file=y.files.find(f=>f.name==='room-mep-service-index.json');assert.ok(file,'missing unified service index');
  const index=JSON.parse(file.content),expected=y.files.filter(f=>f.name.startsWith('opening-'));
  assert.deepEqual(index.association,y.association);assert.equal(index.engineeringApproved,false);assert.equal(index.files.length,expected.length);
  assert.equal(new Set(index.files.map(v=>v.name)).size,expected.length);
  for(const item of index.files){const f=expected.find(f=>f.name===item.name),child=y.opening.find(v=>v.conditionId===item.conditionIds[0]);assert.ok(f&&child);assert.equal(item.scope,'hvac-opening');assert.deepEqual(item.conditionIds,[child.conditionId]);assert.equal(item.projectSHA256,y.association.projectSHA256);assert.equal(item.sourceInputSHA256,child.receipt.association.inputSHA256);assert.equal(item.mime,f.mime);assert.equal(item.sha256,createHash('sha256').update(f.content).digest('hex'));}
  return index;
 };
 const ai=checkIndex(a);
 assert.equal(a.files.length,4+2*c.coverage.openingSelectedRooms);assert.ok(a.files[0].content.includes('openingKnownWindowAreaM2'));assert.ok(a.files[1].content.includes('R0-0T'));assert.ok(a.files[3].content.includes('data-id="R0-0O"'));assert.equal(a.engineeringApproved,false);await verify(x,a);
 const next=structuredClone(x);next.project.bim.authoring.openings[0].width+=f.delta;next.project.revision++;next.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(next.project));const b=await run(next),d=b.conditions[0],s=d.roomRows.find(v=>v.spaceId===r.spaceId),deltaArea=f.delta*f.winHeight;
 near(s.sensibleW-r.sensibleW,deltaArea*((2-.5)*8+.4*300));near(s.openingKnownWindowAreaM2-r.openingKnownWindowAreaM2,deltaArea);assert.notEqual(s.openingDependencySHA256,r.openingDependencySHA256);assert.equal(s.openingReservationWallId,null);assert.equal(s.openingCoordinationStatus,'unresolved');assert.ok(s.openingCoordinationIssues.includes('overlapping-opening'));assert.deepEqual(d.roomRows.filter(v=>v.spaceId!==r.spaceId),c.roomRows.filter(v=>v.spaceId!==r.spaceId));await assert.rejects(verify(next,a),/stale/);assert.notEqual(a.files[3].content,b.files[3].content);
 const bi=checkIndex(b);assert.notEqual(ai.files[0].sourceInputSHA256,bi.files[0].sourceInputSHA256);assert.notEqual(ai.files[0].sha256,bi.files[0].sha256);
 const missing=structuredClone(x);delete missing.openingConditions[0].rooms[0].envelope.components.at(-1).uWM2K;const mr=await run(missing);checkIndex(mr);const m=mr.conditions[0];assert.equal(m.roomRows.find(v=>v.spaceId===r.spaceId).sensibleW,null);assert.equal(m.roomRows.find(v=>v.spaceId===r.spaceId).openingStatus,'incomplete');assert.deepEqual(m.roomRows.filter(v=>v.spaceId!==r.spaceId),c.roomRows.filter(v=>v.spaceId!==r.spaceId));
 const insufficient=structuredClone(x);insufficient.openingConditions[0].rooms[0].terminal.maximumFlowM3S=r.requiredFlowM3S/2;const q=(await run(insufficient)).conditions[0].roomRows.find(v=>v.spaceId===r.spaceId);assert.equal(q.hvacStatus,'blocked');assert.ok(q.openingIssues.some(v=>v.code==='insufficient-capacity'));
 const duplicate=structuredClone(x);duplicate.hvacConditions[0].rooms.push({...duplicate.hvacConditions[0].rooms[0],spaceId:r.spaceId,terminalId:'duplicate'});await assert.rejects(run(duplicate),/duplicate HVAC room ownership/);
 const wrong=structuredClone(x);wrong.hvacConditions[0].supply={...wrong.hvacConditions[0].supply,temperatureC:15};await assert.rejects(run(wrong),/different HVAC supply/);
 const forged=structuredClone(a);forged.files[3].content='altered';await assert.rejects(verify(x,forged),/altered/);
 const wrongIndex=structuredClone(b);wrongIndex.files.find(v=>v.name==='room-mep-service-index.json').content=JSON.stringify(ai);await assert.rejects(verify(next,wrongIndex),/altered/);
 const multi=structuredClone(x),second=structuredClone(multi.openingConditions[0]);second.condition.conditionId='alternative';multi.openingConditions.push(second);const multiResult=await run(multi),mi=checkIndex(multiResult);assert.equal(mi.files.length,2*ai.files.length);assert.ok(mi.files.filter(v=>v.name.startsWith('opening-2-')).every(v=>v.conditionIds[0]==='alternative'));await verify(multi,multiResult);
 console.log(JSON.stringify({kind:f.kind,indexed:ai.files.length,multiIndexed:mi.files.length,oldIndexRejected:true,missingIndexVerified:true}));
 console.log(JSON.stringify({kind:f.kind,active:c.coverage.expectedRooms,selected:c.coverage.openingSelectedRooms,baseW:r.sensibleW,afterW:s.sensibleW,deltaW:s.sensibleW-r.sensibleW,referenceDeltaW:deltaArea*((2-.5)*8+.4*300),windowAreaM2:area,changedAreaM2:s.openingKnownWindowAreaM2,unrelated:c.coverage.expectedRooms-1,files:a.files.length,missing:m.roomRows.find(v=>v.spaceId===r.spaceId).openingStatus}));
});
