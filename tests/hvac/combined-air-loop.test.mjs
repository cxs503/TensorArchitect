import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './outdoor-exhaust-route.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {buildOutdoorExhaustRoute} from '../../dist/core/hvac/outdoor-exhaust-route.js';
import {buildRoomAirReturnRoute} from '../../dist/core/hvac/room-air-return-route.js';
import {buildCombinedAirLoop as solve} from '../../dist/core/hvac/combined-air-loop.js';
const S='Public synthetic conditions, not manufacturer or statutory data';
const air=(t,rh)=>{const pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(101325-pv),v=287.055*(t+273.15)/(101325-pv);return {v,rho:(1+w)/v};};
export async function make(i=0,lowDemand=false){
 const routeInput=await fixture(),ri=routeInput.returnInput,f=ri.roomServiceInput.fanInput,p=structuredClone(f.project),fan=p.bim.elements.find(e=>e.id==='fan');
 p.bim.systems.push({id:'SYS-AHU',name:'Synthetic AHU',discipline:'mechanical',description:S});for(const id of ['coil','recirc'])p.bim.elements.push({...structuredClone(fan),id,name:id,systemId:'SYS-AHU'});
 if(lowDemand){for(const room of ri.roomServiceInput.rooms){room.sensibleW=100;room.moistureKgS=.00001;room.minimumSupplyM3S=.01;}for(const t of f.terminals)t.requiredFlowM3S=.01;for(const c of routeInput.coilInput.roomOutdoorLimits)c.minimumOutdoorDryAirKgS=.005;}
 f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);
 const r=(await buildOutdoorExhaustRoute(routeInput)).results,h=new Map(r.association.routeObjectHashes.map(x=>[x.objectId,x.sha256])),rr=(await buildRoomAirReturnRoute(ri)).results,rh=new Map(rr.association.returnObjectHashes.map(x=>[x.objectId,x.sha256])),objects=new Map(f.project.bim.elements.map(e=>[e.id,e]));
 const vr=air(26,.55),vo=air(32,.65),comp=async(objectId,lossK,v)=>({objectId,objectSHA256:await hashJSON(objects.get(objectId)),lossK,specificVolumeM3PerKgDryAir:v,minFlowM3S:0,maxFlowM3S:2,source:S});
 const pathConditions=r.ports.map(port=>({kind:port.kind,routeInputSHA256:r.association.inputSHA256,deviceObjectId:port.device.objectId,deviceSHA256:h.get(port.device.objectId),boundaryOffsetPa:0,boundarySource:S,componentResistance:{lossK:100+i*10,minFlowM3S:0,maxFlowM3S:2,source:S},ductConditions:r.segments.filter(s=>s.kind===port.kind).map(s=>({id:s.id,objectSHA256:h.get(s.id),darcyFactor:.02+i*.001,localK:.3,minFlowM3S:0,maxFlowM3S:2,source:S})),fan:{densityKgM3:port.kind==='outdoor'?vo.rho:vr.rho,densitySource:S,curveSource:S,curve:[{flowM3S:0,totalPressurePa:15,totalEfficiency:.6},{flowM3S:2,totalPressurePa:0,totalEfficiency:.6}]}}));
 const ductConditions=rr.segments.map((s,j)=>({id:s.id,objectSHA256:rh.get(s.id),minFlowM3S:0,maxFlowM3S:2,darcyFactor:.02+i*.001,localK:.5+j*.1,source:S})),terminalConditions=rr.roomRows.map((s,j)=>({id:s.objectId,objectSHA256:rh.get(s.objectId),minFlowM3S:0,maxFlowM3S:2,resistancePaPerM6S2:100+j*50,source:S}));
 const loopInput={expectedProjectSHA256:f.expectedProjectSHA256,topologySource:S,internal:[await comp('coil',4,.85)],recirculation:[await comp('recirc',1000,vr.v)],rooms:ri.returns.map(t=>({spaceId:t.spaceId,minimumSupplyM3S:0,maximumSupplyM3S:2,minimumOutdoorDryAirKgS:0,source:S}))};
 return {returnPressureInput:{returnInput:ri,returnInputSHA256:rr.association.inputSHA256,ductConditions,terminalConditions,availablePressurePa:20,pressureSource:S},externalPressureInput:{routeInput,pathConditions},loopInput,passivePathSource:S};
}
const parallel=ks=>1/ks.reduce((s,k)=>s+1/Math.sqrt(k),0)**2;
test('one source, all duct sides and independent operating point',async()=>{
 let max=0;const near=(a,b)=>{const d=Math.abs(a-b)/Math.max(1,Math.abs(b));max=Math.max(max,d);assert.ok(d<=1e-9,a+" != "+b);};
 for(let i=0;i<12;i++){
  const x=await make(i),y=await solve(x),r=y.results,f=x.returnPressureInput.returnInput.roomServiceInput.fanInput,vs=air(14,.65).v,vr=air(26,.55),vo=air(32,.65),p=f.project;
  const rk=new Map(x.returnPressureInput.ductConditions.map(c=>{const g=p.bim.elements.find(e=>e.id===c.id).geometry,a=g.width-2*g.wallThickness,b=g.height-2*g.wallThickness,L=Math.hypot(...g.end.map((v,j)=>v-g.start[j]));return [c.id,(c.darcyFactor*L/(2*a*b/(a+b))+c.localK)*vr.rho/(2*(a*b)**2)];}));
  for(const t of x.returnPressureInput.terminalConditions)rk.set(t.id,t.resistancePaPerM6S2);
  const ek=a=>{const A=[.38*.28,Math.PI*.28**2/4],D=[2*.38*.28/(.38+.28),.28],L=[.6,2];return (100+i*10+L.reduce((s,l,j)=>s+((.02+i*.001)*l/D[j]+.3)*a.rho/(2*A[j]**2),0))*a.v**2;};
  const krooms=f.terminals.map((t,j)=>(f.ducts.find(d=>d.id===t.ductId).lossK+t.lossK)*vs**2+(rk.get('r-t'+j)+rk.get('r-d'+j))*vr.v**2),kr=parallel(krooms),ke=ek(vo)+ek(vr),km=parallel([ke,1000*vr.v**2]),total=f.ducts[0].lossK*vs**2+rk.get('r-trunk')*vr.v**2+4*.85**2+kr+km,m=Math.sqrt(1/total);
  near(r.totalDryAirKgS,m);near(r.outdoorFraction,Math.sqrt(km/ke));near(r.fan.operatingPoint.fanTotalPressurePa,1);near(r.massResidualKgS,0);near(r.maxPressureResidualPa,0);r.roomRows.forEach((v,j)=>near(v.dryAirKgS,m*Math.sqrt(kr/krooms[j])));
  assert.equal(r.supplyAdapter.coefficientReceipt.length,5);assert.equal(r.returnAdapter.coefficientReceipt.length,5);assert.equal(r.externalAdapter.coefficientReceipt.length,6);assert.equal(y.tables.length,5);assert.equal(y.readyForConstruction,false);assert.equal(r.association.inputSHA256,await hashJSON(x));assert.equal(y.status,'requires-correction');assert.ok(y.issues.some(v=>v.id.startsWith('service-')));
 }
 console.log('combined independent',JSON.stringify({cases:12,maxScaledError:max}));
});
test('source drift and manual override rejected, reference pressure not reused',async()=>{
 const bad=[x=>x.externalPressureInput.routeInput.returnInput=structuredClone(x.externalPressureInput.routeInput.returnInput),x=>x.loopInput.fan={},x=>x.loopInput.rooms[0].supply=[],x=>x.returnPressureInput.ductConditions[0].objectSHA256='stale',x=>x.externalPressureInput.pathConditions[0].boundaryOffsetPa=1,x=>x.loopInput.expectedProjectSHA256='stale'];
 // Make first mutation a valid distinct object but mismatched source value.
 const a=await make();bad[0](a);a.externalPressureInput.routeInput.returnInput.fractionSource+=' changed';await assert.rejects(()=>solve(a),/identical source/);
 for(const change of bad.slice(1)){const x=await make();change(x);await assert.rejects(()=>solve(x));}
 const small=await make(0,true),ok=await solve(small);assert.equal(ok.status,'calculated');assert.ok(ok.results.roomRows.every(r=>r.servicePassed));assert.equal(ok.readyForConstruction,false);
 const x=await make(),y=await solve(x);x.returnPressureInput.availablePressurePa=40;const z=await solve(x);assert.equal(y.results.totalDryAirKgS,z.results.totalDryAirKgS);assert.equal(z.results.returnAdapter.referencePressureUsedAsFanOffset,false);console.log('combined nominal',JSON.stringify({status:y.status,fan:y.results.fan.operatingPoint,outdoorFraction:y.results.outdoorFraction,massResidual:y.results.massResidualKgS,pressureResidual:y.results.maxPressureResidualPa,issues:y.issues,uncovered:y.results.uncoveredSpaceIds.length}));
});
