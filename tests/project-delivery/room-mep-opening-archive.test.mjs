import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery,normalizeDesignProduction} from '../../dist/core/design-production.js';
import {buildingProjectKey} from '../../dist/core/building-project.js';
import {sha256,utf8,json} from '../../dist/core/production-data.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {readStageDeliveryMembers} from '../../dist/core/project-intake-archive.js';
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

const time={createdAt:'2026-12-31T00:00:00Z'};
const taskId='room-mep-window';
function workspace(x){
 const w=createDesignProduction({project:x.project}),t=createProductionTask('plumbing.room-mep-coverage.bim',{taskId,project:w.project});
 t.input={...x,project:null};w.tasks=[t];return w;
}
async function deliver(w){
 const normalized=normalizeDesignProduction(w),model=normalized.project;
 const baseline={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:'SYNTHETIC-PLATFORM',name:'Synthetic native opening archive',revision:model.revision,sha256:await hashJSON({synthetic:true,revision:model.revision})},model:{documentId:'SYNTHETIC-DOCUMENT',revision:model.revision,sha256:await sha256(JSON.stringify(model)),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision:model.revision,sha256:await hashJSON({synthetic:true,normalized}),workspaceSHA256:await hashJSON(normalized)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 const archive=await createProductionDelivery(w,{...time,projectBaseline:baseline});
 const members=await readStageDeliveryMembers(archive.bytes),receipt=await receiveStageDelivery(archive.bytes,{expectedSHA256:archive.zipSHA256});
 assert.equal(receipt.engineeringApproved,false);
 return {archive,members};
}
for(const f of fixtures)test(f.kind+' native opening shared production archive and change',async()=>{
 const x=await fixture(f),w=workspace(x),a=await runDesignProduction(w,time),t=a.tasks[0];assert.equal(t.status,'requires-correction',t.error?.message);
 const c=t.result.results.conditions[0],r=c.roomRows.find(v=>v.spaceId==='R0-0');
 assert.equal(c.coverage.expectedRooms,f.floors*f.profiles.length+1);
 w.reviews=[{id:'mep-review',taskId,role:'checker',reviewer:'Synthetic record',date:time.createdAt,decision:'accepted',resultSHA256:t.resultSHA256,note:'Not formal approval'}];
 const next=structuredClone(x);next.project.bim.authoring.openings[0].width+=f.delta;next.project.revision++;next.project=normalizeBuildingProject(next.project);next.expectedProjectSHA256=await hashJSON(next.project);
 const nw=workspace(next);nw.reviews=structuredClone(w.reviews);
 const b=await runDesignProduction(nw,time),u=b.tasks[0];assert.equal(u.status,'requires-correction',u.error?.message);assert.equal(b.reviews[0].status,'stale-record');
 const d=u.result.results.conditions[0],q=d.roomRows.find(v=>v.spaceId==='R0-0');near(q.sensibleW-r.sensibleW,f.delta*f.winHeight*((2-.5)*8+.4*300));assert.deepEqual(d.roomRows.filter(v=>v.spaceId!==r.spaceId),c.roomRows.filter(v=>v.spaceId!==r.spaceId));
 const stale=workspace({...next,expectedProjectSHA256:x.expectedProjectSHA256});assert.equal((await runDesignProduction(stale,time)).tasks[0].status,'blocked');
 const missing=structuredClone(next);delete missing.openingConditions[0].rooms[0].envelope.components.at(-1).uWM2K;const m=(await runDesignProduction(workspace(missing),time)).tasks[0].result.results.conditions[0];assert.equal(m.roomRows.find(v=>v.spaceId===r.spaceId).sensibleW,null);assert.deepEqual(m.roomRows.filter(v=>v.spaceId!==r.spaceId),d.roomRows.filter(v=>v.spaceId!==r.spaceId));
 const before=await deliver(w),after=await deliver(nw),prefix='tasks/'+taskId+'/room-mep-service/';
 for(const [packet,result] of [[before,t],[after,u]])for(const f of result.result.results.serviceFiles)assert.deepEqual(packet.members.get(prefix+f.name),utf8.encode(f.content));
 const path=prefix+'opening-1-room-1-plan.svg';assert.notDeepEqual(before.members.get(path),after.members.get(path));
 await assert.rejects(()=>receiveStageDelivery(before.archive.bytes,{expectedSHA256:after.archive.zipSHA256}));
 const members=new Map(after.members),decode=new TextDecoder(),manifest=JSON.parse(decode.decode(members.get('manifest.json'))),index=JSON.parse(decode.decode(members.get('delivery-index.json')));
 const replace=async(name,value)=>{const bytes=utf8.encode(value);members.set(name,bytes);for(const rows of [manifest.files,index.files]){const row=rows.find(f=>f.name===name);if(row){row.bytes=bytes.length;row.sha256=await sha256(bytes);}}};
 await replace(path,decode.decode(before.members.get(path)));await replace('delivery-index.json',json(index));members.set('manifest.json',utf8.encode(json(manifest)));
 await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...members].map(([name,content])=>({name,content})))),/房间机电专业文件复算不符/);
 console.log(JSON.stringify({kind:f.kind,rooms:c.coverage.expectedRooms,beforeW:r.sensibleW,afterW:q.sensibleW,unaffected:c.coverage.expectedRooms-1,beforeFiles:before.archive.files.length,afterFiles:after.archive.files.length}));
});
