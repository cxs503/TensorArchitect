import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
import {buildRoomFanServiceDelivery as solve} from '../../dist/core/hvac/room-fan-service-delivery.js';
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
 return {conditionId:'summer-01',conditionSource:S,supply:structuredClone(supply),rooms,fanInput:{project,expectedProjectSHA256:await hashJSON(project),systemId:'SYS-AIR',geometrySource:S,topologySource:S,fan:{objectId:'fan',portM:world(start),portSource:S,basis:'fixed-speed-common-total-pressure',densityKgM3:(1+air.w)/air.v,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:100,totalEfficiency:0},{flowM3S:6,totalPressurePa:0,totalEfficiency:.6}]},ducts,terminals}};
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
