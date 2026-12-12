import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {fixture} from './outdoor-exhaust-route.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {buildOutdoorExhaustRoute} from '../../dist/core/hvac/outdoor-exhaust-route.js';
import {buildExternalLoopAdapter as solve} from '../../dist/core/hvac/external-loop-adapter.js';
const S='Public synthetic passive devices, equal exterior pressure and explicit other paths; not manufacturer data';
const air=(t,rh)=>{const pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(101325-pv),v=287.055*(t+273.15)/(101325-pv);return {v,w,rho:(1+w)/v};};
async function make(i=0){
 const routeInput=await fixture(),f=routeInput.returnInput.roomServiceInput.fanInput,p=structuredClone(f.project),fan=p.bim.elements.find(e=>e.id==='fan');
 p.bim.systems.push({id:'SYS-AHU',name:'Synthetic AHU',discipline:'mechanical',description:S});for(const id of ['coil','recirc'])p.bim.elements.push({...structuredClone(fan),id,name:id,systemId:'SYS-AHU'});
 f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);
 const r=(await buildOutdoorExhaustRoute(routeInput)).results,hashes=new Map(r.association.routeObjectHashes.map(x=>[x.objectId,x.sha256])),objects=new Map(f.project.bim.elements.map(e=>[e.id,e]));
 const vs=air(14,.65),vr=air(26,.55),vo=air(32,.65),comp=async(objectId,lossK,v)=>({objectId,objectSHA256:await hashJSON(objects.get(objectId)),lossK,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:2,source:S});
 const pathConditions=r.ports.map(port=>({kind:port.kind,routeInputSHA256:r.association.inputSHA256,deviceObjectId:port.device.objectId,deviceSHA256:hashes.get(port.device.objectId),boundaryOffsetPa:0,boundarySource:S,componentResistance:{lossK:100+i*10,minFlowM3S:0,maxFlowM3S:2,source:S},ductConditions:r.segments.filter(s=>s.kind===port.kind).map(s=>({id:s.id,objectSHA256:hashes.get(s.id),darcyFactor:.02+i*.001,localK:.3,minFlowM3S:0,maxFlowM3S:2,source:S})),fan:{densityKgM3:port.kind==='outdoor'?vo.rho:vr.rho,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:15,totalEfficiency:.6},{flowM3S:2,totalPressurePa:0,totalEfficiency:.6}]}}));
 const rooms=[];for(let j=0;j<2;j++)rooms.push({spaceId:routeInput.returnInput.returns[j].spaceId,supply:[await comp('d'+j,5,vs.v),await comp('t'+j,8,vs.v)],return:[await comp('r-t'+j,100+j*50,vr.v),await comp('r-d'+j,10,vr.v)],minimumSupplyM3S:0,maximumSupplyM3S:2,minimumOutdoorDryAirKgS:0,source:S});
 const loopInput={expectedProjectSHA256:f.expectedProjectSHA256,topologySource:S,fan:{objectId:'fan',objectSHA256:await hashJSON(objects.get('fan')),specificVolumeM3PerKgDryAir:vs.v,humidityRatio:vs.w,densityKgM3:vs.rho,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:30+i*2,totalEfficiency:.5},{flowM3S:10,totalPressurePa:0,totalEfficiency:.5}]},commonSupply:[await comp('trunk',5,vs.v)],commonReturn:[await comp('r-trunk',8,vr.v)],internal:[await comp('coil',4,.85)],recirculation:[await comp('recirc',1000,vr.v)],rooms};
 return {externalPressureInput:{routeInput,pathConditions},loopInput,passivePathSource:S};
}
const group=xs=>xs.reduce((s,c)=>s+c.lossK*c.specificVolumeM3PerKgDryAir**2,0),parallel=ks=>1/ks.reduce((s,k)=>s+1/Math.sqrt(k),0)**2;
test('external coefficient and closed-form operating point across 12 independent cases',async()=>{
 let max=0;const near=(a,b)=>{max=Math.max(max,Math.abs(a-b)/Math.max(1,Math.abs(b)));assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b)),`${a} != ${b}`);};
 for(let i=0;i<12;i++){const x=await make(i),y=await solve(x),r=y.results,l=x.loopInput,vs=air(14,.65),vr=air(26,.55),vo=air(32,.65),A=[.38*.28,Math.PI*.28**2/4],D=[2*.38*.28/(.38+.28),.28],L=[.6,2];
  const K=(a,j)=>( (.02+i*.001)*L[j]/D[j]+.3)*a.rho/(2*A[j]**2),ke=[vo,vr].reduce((s,a)=>s+(100+i*10+K(a,0)+K(a,1))*a.v**2,0),kr=parallel(l.rooms.map(v=>group(v.supply)+group(v.return))),km=parallel([ke,group(l.recirculation)]),total=group(l.commonSupply)+group(l.commonReturn)+group(l.internal)+kr+km,P=30+i*2,slope=P*vs.v/10,m=2*P/(slope+Math.sqrt(slope*slope+4*total*P));
  for(const c of r.externalAdapter.coefficientReceipt){const a=c.kind==='outdoor'?vo:vr,j=c.objectId.endsWith('-1')?0:1;near(c.lossK,c.objectId.endsWith('device')?100+i*10:K(a,j));}
  near(r.totalDryAirKgS,m);near(r.outdoorFraction,Math.sqrt(km/ke));near(r.fan.operatingPoint.fanTotalPressurePa,total*m*m);near(r.massResidualKgS,0);near(r.maxPressureResidualPa,0);assert.equal(y.status,'calculated');assert.equal(y.readyForConstruction,false);assert.equal(r.association.inputSHA256,await hashJSON(x));assert.deepEqual(r.components.filter(c=>c.path==='exhaust').map(c=>c.objectId),['EA-device','EA-2','EA-1']);
 }console.log('external adapter independent',JSON.stringify({cases:12,coefficients:72,maxScaledError:max}));
});
test('source binding, incompatible pressure boundaries and manual override reject',async()=>{
 const bad=[x=>x.loopInput.expectedProjectSHA256='stale',x=>x.loopInput.outdoor=[],x=>x.externalPressureInput.pathConditions[0].boundaryOffsetPa=1,x=>x.externalPressureInput.pathConditions[0].ductConditions[0].objectSHA256='stale',x=>x.externalPressureInput.pathConditions[0].deviceSHA256='stale',x=>x.loopInput.fan.specificVolumeM3PerKgDryAir=.9,x=>x.loopInput.rooms.pop(),x=>x.loopInput.rooms[0].supply.reverse(),x=>x.passivePathSource=''];for(const change of bad){const x=await make();change(x);await assert.rejects(()=>solve(x));}console.log('external adapter rejected',bad.length);
});
test('reference trial fans do not drive passive loop, actual limits and source service retained',async()=>{
 const x=await make(),y=await solve(x);x.externalPressureInput.pathConditions.forEach(p=>p.fan.curve[0].totalPressurePa*=2);const z=await solve(x);assert.equal(y.results.fan.operatingPoint.flowM3S,z.results.fan.operatingPoint.flowM3S);assert.equal(z.results.externalAdapter.referenceFanTrialsUsed,false);
 const a=await make();a.externalPressureInput.pathConditions[0].ductConditions[0].maxFlowM3S=.001;const q=await solve(a);assert.equal(q.status,'requires-correction');assert.ok(q.issues.some(v=>v.id==='range-OA-1'));
 const b=await make();b.loopInput.fan.curve[0].totalPressurePa=.01;const u=await solve(b);assert.equal(u.status,'requires-correction');assert.ok(u.issues.some(v=>v.id.startsWith('service-')));
 if(process.env.TA_EXTERNAL_LOOP_OUTPUT){const d=process.env.TA_EXTERNAL_LOOP_OUTPUT;mkdirSync(d,{recursive:true});writeFileSync(d+'/input.json',JSON.stringify(await make(),null,2)+'\n');writeFileSync(d+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(d+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));}console.log('external adapter nominal',JSON.stringify({fan:y.results.fan.operatingPoint,outdoorFraction:y.results.outdoorFraction,external:y.results.externalAdapter.coefficientReceipt,uncovered:y.results.uncoveredSpaceIds.length}));
});
