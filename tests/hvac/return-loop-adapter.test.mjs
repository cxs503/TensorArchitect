import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {pressureFixture} from './room-return-pressure.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {buildRoomAirReturnRoute} from '../../dist/core/hvac/room-air-return-route.js';
import {buildReturnLoopAdapter as solve} from '../../dist/core/hvac/return-loop-adapter.js';
const S='Public synthetic explicit non-return coefficients; not manufacturer data';
async function fixture(){
 const returnPressureInput=await pressureFixture(),raw=returnPressureInput.returnInput,f=raw.roomServiceInput.fanInput,p=structuredClone(f.project),fan=p.bim.elements.find(e=>e.id==='fan');
 p.bim.systems.push({id:'SYS-AHU',name:'Synthetic AHU',discipline:'mechanical',description:S});
 for(const id of ['coil','recirc','outside','exhaust'])p.bim.elements.push({...structuredClone(fan),id,name:id,systemId:'SYS-AHU'});
 f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);
 const r=(await buildRoomAirReturnRoute(raw)).results;returnPressureInput.returnInputSHA256=r.association.inputSHA256;
 const vs=r.service.supply.specificVolumeM3PerKgDryAir,vr=r.boundary.returnAir.specificVolumeM3PerKgDryAir,w=r.service.supply.humidityRatio,objects=new Map(f.project.bim.elements.map(e=>[e.id,e]));
 const comp=async(objectId,lossK,v)=>({objectId,objectSHA256:await hashJSON(objects.get(objectId)),lossK,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:2,source:S});
 const rooms=[];for(let i=0;i<2;i++)rooms.push({spaceId:raw.returns[i].spaceId,supply:[await comp('d'+i,5,vs),await comp('t'+i,8,vs)],minimumSupplyM3S:0,maximumSupplyM3S:2,minimumOutdoorDryAirKgS:.01,source:S});
 const loopInput={expectedProjectSHA256:f.expectedProjectSHA256,topologySource:S,fan:{objectId:'fan',objectSHA256:await hashJSON(objects.get('fan')),specificVolumeM3PerKgDryAir:vs,humidityRatio:w,densityKgM3:(1+w)/vs,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:30,totalEfficiency:.5},{flowM3S:10,totalPressurePa:0,totalEfficiency:.5}]},commonSupply:[await comp('trunk',5,vs)],internal:[await comp('coil',4,.85)],recirculation:[await comp('recirc',16,vr)],outdoor:[await comp('outside',15,.9)],exhaust:[await comp('exhaust',21,vr)],rooms};
 return {returnPressureInput,loopInput};
}
const air=(t,rh)=>{const pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(101325-pv),v=287.055*(t+273.15)/(101325-pv);return {v,rho:(1+w)/v};};
test('independent source-geometry coefficients and whole-loop closed form over 12 cases',async()=>{
 let error=0;const near=(a,b)=>{error=Math.max(error,Math.abs(a-b)/Math.max(1,Math.abs(b)));assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)));};
 for(let i=0;i<12;i++){
  const x=await fixture(),q=x.returnPressureInput,l=x.loopInput;for(const c of q.ductConditions)c.darcyFactor+=i*.002;l.fan.curve[0].totalPressurePa=30+i*2;
  const y=await solve(x),r=y.results,vr=air(26,.55).v,vs=air(14,.65).v,rho=air(26,.55).rho,project=q.returnInput.roomServiceInput.fanInput.project;
  const K=new Map(q.ductConditions.map(c=>{const g=project.bim.elements.find(e=>e.id===c.id).geometry,a=g.width-2*g.wallThickness,b=g.height-2*g.wallThickness,L=Math.hypot(...g.end.map((v,j)=>v-g.start[j]));return [c.id,(c.darcyFactor*L/(2*a*b/(a+b))+c.localK)*rho/(2*(a*b)**2)];}));
  for(const t of q.terminalConditions)K.set(t.id,t.resistancePaPerM6S2);
  for(const c of r.returnAdapter.coefficientReceipt)near(c.lossK,K.get(c.objectId));
  const group=xs=>xs.reduce((s,c)=>s+c.lossK*c.specificVolumeM3PerKgDryAir**2,0),parallel=ks=>1/ks.reduce((s,k)=>s+1/Math.sqrt(k),0)**2;
  const krooms=l.rooms.map((room,j)=>group(room.supply)+(K.get('r-t'+j)+K.get('r-d'+j))*vr**2),kr=parallel(krooms),ke=group(l.outdoor)+group(l.exhaust),km=parallel([ke,group(l.recirculation)]),total=group(l.commonSupply)+group(l.internal)+K.get('r-trunk')*vr**2+kr+km,P=30+i*2,slope=P*vs/10,m=2*P/(slope+Math.sqrt(slope*slope+4*total*P));
  assert.equal(y.status,'calculated');near(r.totalDryAirKgS,m);near(r.fan.operatingPoint.fanTotalPressurePa,total*m*m);near(r.outdoorFraction,Math.sqrt(km/ke));r.roomRows.forEach((v,j)=>near(v.dryAirKgS,m*Math.sqrt(kr/krooms[j])));near(r.maxPressureResidualPa,0);near(r.massResidualKgS,0);assert.deepEqual(r.returnAdapter.commonReturnIds,['r-trunk']);assert.equal(r.returnAdapter.coefficientReceipt.length,5);assert.equal(r.association.inputSHA256,await hashJSON(x));assert.equal(y.readyForConstruction,false);
 }
 console.log('adapter independent',JSON.stringify({cases:12,coefficients:60,maxScaledError:error}));
});
test('stale sources, manual override, mismatched topology and nonuniform state rejected',async()=>{
 const bad=[x=>x.loopInput.expectedProjectSHA256='0'.repeat(64),x=>x.returnPressureInput.ductConditions[0].objectSHA256='0'.repeat(64),x=>x.loopInput.commonReturn=[],x=>x.loopInput.rooms[0].return=[],x=>x.loopInput.rooms.pop(),x=>x.loopInput.rooms[0].supply.reverse(),x=>x.loopInput.fan.specificVolumeM3PerKgDryAir=.9,x=>x.returnPressureInput.availablePressurePa=.01];
 for(const f of bad){const x=await fixture();f(x);await assert.rejects(()=>solve(x));}
 const x=await fixture();x.returnPressureInput.returnInput.roomServiceInput.rooms[1].temperatureC+=1;x.returnPressureInput.returnInputSHA256=await hashJSON(x.returnPressureInput.returnInput);await assert.rejects(()=>solve(x),/nonuniform return air/);console.log('adapter rejected',bad.length+1);
});
test('reference suction not double counted, actual velocity and service floor preserved; export tables',async()=>{
 const x=await fixture(),y=await solve(x);x.returnPressureInput.availablePressurePa=40;const z=await solve(x);assert.equal(y.results.fan.operatingPoint.flowM3S,z.results.fan.operatingPoint.flowM3S);assert.equal(z.results.returnAdapter.referencePressureUsedAsFanOffset,false);
 const low=await fixture();low.returnPressureInput.returnInput.ducts[0].maximumVelocityMS=1.1;low.returnPressureInput.returnInputSHA256=await hashJSON(low.returnPressureInput.returnInput);const blocked=await solve(low);assert.equal(blocked.status,'requires-correction');assert.ok(blocked.issues.some(v=>v.id==='range-r-trunk'));
 const under=await fixture();under.loopInput.fan.curve[0].totalPressurePa=.05;const u=await solve(under);assert.equal(u.status,'requires-correction');assert.ok(u.issues.some(v=>v.id.startsWith('service-')));
 assert.equal(y.tables.length,3);assert.equal(y.results.uncoveredSpaceIds.length,20);
 if(process.env.TA_RETURN_ADAPTER_OUTPUT){const d=process.env.TA_RETURN_ADAPTER_OUTPUT;mkdirSync(d,{recursive:true});writeFileSync(d+'/input.json',JSON.stringify(await fixture(),null,2)+'\n');writeFileSync(d+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(d+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));}
 console.log('adapter nominal',JSON.stringify({fan:y.results.fan.operatingPoint,rooms:y.results.roomRows,coefficients:y.results.returnAdapter.coefficientReceipt,uncovered:y.results.uncoveredSpaceIds.length}));
});
