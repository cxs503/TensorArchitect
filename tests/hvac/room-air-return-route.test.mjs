import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './room-fan-service-delivery.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
import {buildRoomAirReturnRoute as solve} from '../../dist/core/hvac/room-air-return-route.js';
const S='Public synthetic return design; not statutory or manufacturer data';
export async function returnFixture(){
 const roomServiceInput=await fixture(),f=roomServiceInput.fanInput,p=f.project,l=p.levels[0],top=p.levels[1],b=p.buildings[0],systemId='SYS-RETURN';
 p.bim.systems.push({id:systemId,name:'Synthetic return',discipline:'mechanical',description:S});
 const add=(id,category,geometry,levelId=l.id)=>p.bim.elements.push({id,name:id,category,levelId,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:S,classification:null,properties:[],geometry});
 const box=(x,y,z=2)=>({kind:'box',x,y,z,width:.4,depth:.4,height:.4,rotation:0});
 const seg=(id,start,end)=>add(id,'duct',{kind:'segment',start,end,section:'rectangle',width:.6,height:.4,wallThickness:.01});
 const world=(a,level=l)=>[a[0]+b.x,a[1]+b.y,a[2]+level.elevation];
 const q=[.105,.11],common=5*(q[0]+q[1])**2;f.fan.curve=[{flowM3S:0,totalPressurePa:1,totalEfficiency:.5},{flowM3S:1,totalPressurePa:1,totalEfficiency:.5}];for(let i=0;i<2;i++)f.terminals[i].lossK=(1-common)/q[i]**2-f.ducts[i+1].lossK;
 const j=[1.5,.7,2.2],end=[.9,.7,top.elevation-l.elevation+2.2];add('return-box','equipment',box(.5,.5),top.id);seg('r-trunk',j,end);
 const ducts=[{id:'r-trunk',downstreamId:'return-box',direction:'start-to-end',maximumVelocityMS:10,source:S}],returns=[];
 for(let i=0;i<2;i++){const r=roomServiceInput.rooms[i],space=p.spaces.find(s=>s.id===r.spaceId),x=space.x+space.width/2-.2,y=space.y+space.depth/2-.2-.5,port=[x,y+.2,2.2];add('r-t'+i,'equipment',box(x,y));seg('r-d'+i,port,j);ducts.push({id:'r-d'+i,downstreamId:'r-trunk',direction:'start-to-end',maximumVelocityMS:10,source:S});returns.push({spaceId:r.spaceId,objectId:'r-t'+i,ductId:'r-d'+i,portM:world(port),portSource:S,mappingSource:S});}
 const refresh=async()=>{f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);};await refresh();return {raw:{roomServiceInput,returnSystemId:systemId,collector:{objectId:'return-box',portM:world([.9,.7,2.2],top),portSource:S},ducts,returns,outdoorFraction:.35,fractionSource:S,geometrySource:S},p,refresh};
}
const air=(t,rh)=>{const p=101325,pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(p-pv);return {w,v:287.055*(t+273.15)/(p-pv)};};
let error=0;function near(a,b){const e=Math.abs(a-b)/Math.max(1e-9,Math.abs(b));error=Math.max(error,e);assert.ok(e<1e-9,a+' != '+b);}
test('independent dry mass, mixed volume, dimensions and cross-floor world endpoint',async()=>{
 for(let i=0;i<16;i++){const {raw,p}=await returnFixture();raw.roomServiceInput.rooms[1].temperatureC=26+i*.1;raw.outdoorFraction=i/15;const y=await solve(raw);assert.equal(y.status,'calculated');const a=air(26,.55),b=air(26+i*.1,.55),s=air(14,.65),ma=.105/s.v,mb=.11/s.v,m=ma+mb,w=(ma*a.w+mb*b.w)/m,t=(ma*(1006+1860*a.w)*26+mb*(1006+1860*b.w)*(26+i*.1))/(m*(1006+1860*w)),v=287.055*(t+273.15)*(1+w/.621945)/101325,tr=y.results.segments.find(d=>d.id==='r-trunk');near(y.results.boundary.returnDryAirKgS,m);near(y.results.boundary.outdoorDryAirKgS,m*i/15);near(y.results.boundary.exhaustDryAirKgS,m*i/15);near(y.results.boundary.recirculatedDryAirKgS,m*(1-i/15));near(tr.flowM3S,m*v);near(tr.velocityMS,m*v/(.58*.38));near(tr.lengthM,Math.hypot(.6,p.levels[1].elevation-p.levels[0].elevation));near(y.results.roomRows[0].returnFlowM3S,ma*a.v);assert.equal(y.results.allProjectRoomObjectsMapped,false);assert.equal(y.readyForConstruction,false);}
 console.log('independent return',JSON.stringify({cases:16,maxRelativeError:error}));
});
test('geometry, coverage, provenance and stale binding failures',async()=>{
 const bad=[x=>x.raw.returnSystemId='SYS-AIR',x=>x.raw.returns.pop(),x=>x.raw.returns[1].spaceId=x.raw.returns[0].spaceId,x=>x.raw.returns[0].portM[0]+=1,x=>x.raw.collector.portM[2]+=.1,x=>x.raw.ducts[0].direction='end-to-start',x=>x.raw.ducts[1].downstreamId='unknown',x=>x.raw.ducts[1].downstreamId='r-d0',x=>x.raw.ducts[0].source='',x=>x.raw.fractionSource='',x=>x.raw.outdoorFraction=1.01,x=>x.raw.roomServiceInput.fanInput.expectedProjectSHA256='0'.repeat(64),x=>x.raw.returns[0].mappingSource='',x=>x.raw.ducts[1].id='r-trunk'];for(const change of bad){const x=await returnFixture();change(x);await assert.rejects(()=>solve(x.raw));}
 const x=await returnFixture();x.p.bim.elements.push({...structuredClone(x.p.bim.elements.find(e=>e.id==='return-box')),id:'unused'});await x.refresh();await assert.rejects(()=>solve(x.raw),/unmapped return system/);
 const z=await returnFixture();z.raw.returns[0].spaceId=z.raw.returns[1].spaceId;z.raw.returns[1].spaceId=z.raw.roomServiceInput.rooms[0].spaceId;await assert.rejects(()=>solve(z.raw),/outside room/);console.log('invalid return',bad.length+2);
});
test('velocity failure preserved and same-model reference drawing/table output',async()=>{
 const {raw}=await returnFixture(),y=await solve(raw);assert.equal(y.status,'calculated');assert.equal(y.results.association.inputSHA256,await hashJSON(raw));assert.equal(y.results.association.returnObjectHashes.length,6);const sheets=createProductionSheets(y,{projectName:'Synthetic return route',discipline:'hvac',taskId:'room-return',revision:1,inputSHA256:y.results.association.inputSHA256}),files=productionSheetFiles(sheets);assert.ok(files.some(f=>f.name.endsWith('.dxf')&&f.content.includes('LINE')));assert.ok(y.diagrams.some(d=>d.id==='return-route-xz'));assert.ok(csv(y.tables.at(-2).rows.map(r=>[r.id,r.lengthM])).includes('r-trunk'));console.log('return nominal',JSON.stringify({segments:y.results.segments,boundary:y.results.boundary,sheets:sheets.length,files:files.length}));raw.ducts[0].maximumVelocityMS=.01;const z=await solve(raw);assert.equal(z.status,'requires-correction');assert.equal(z.results.segments[0].status,'not-demonstrated');assert.notEqual(z.results.association.inputSHA256,y.results.association.inputSHA256);
});
