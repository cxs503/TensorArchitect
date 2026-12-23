import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {make} from './combined-air-loop.test.mjs';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,csv} from '../../dist/core/production-data.js';
import {buildRoomAirReturnRoute} from '../../dist/core/hvac/room-air-return-route.js';
import {buildOutdoorExhaustRoute} from '../../dist/core/hvac/outdoor-exhaust-route.js';
import {buildAirLoopConnectorPressure as solve} from '../../dist/core/hvac/air-loop-connector-pressure.js';
import {buildAirLoopEquipmentInterface as ideal} from '../../dist/core/hvac/air-loop-equipment-interface.js';
import {createProductionSheets,productionSheetFiles} from '../../dist/core/production-drawings.js';
const S='Public synthetic geometry, not manufacturer or statutory data';
async function fixture(){
 const c=await make(0,true),ri=c.returnPressureInput.returnInput,f=ri.roomServiceInput.fanInput,p=structuredClone(f.project),l=p.levels.find(x=>x.id==='L01'),b=p.buildings.find(x=>x.id===l.buildingId),origin=[b.x,b.y,l.elevation];
 const get=k=>p.bim.elements.find(e=>e.id===k),coil=get('coil'),recirc=get('recirc');coil.geometry.x=3;coil.geometry.y=1;recirc.geometry.x=2;recirc.geometry.y=2;recirc.geometry.rotation=90;
 p.bim.elements.push({...structuredClone(coil),id:'mixer',name:'mixer',geometry:{...coil.geometry,x:3,y:2}});
 const pt=(k,x,y,z)=>{const e=get(k),g=e.geometry,ll=p.levels.find(v=>v.id===e.levelId),bb=p.buildings.find(v=>v.id===ll.buildingId),t=g.rotation*Math.PI/180;return [bb.x+g.x+Math.cos(t)*x-Math.sin(t)*y,bb.y+g.y+Math.sin(t)*x+Math.cos(t)*y,ll.elevation+g.z+z];};
 const cases=[['collector-exhaust',pt('return-box',.2,0,.2),pt('EA-device',.4,.2,.2)],['collector-recirc',pt('return-box',0,.2,.2),pt('recirc',0,.2,.2)],['recirc-mixer',pt('recirc',.4,.2,.2),pt('mixer',0,.2,.2)],['outdoor-mixer',pt('OA-device',.4,.2,.2),pt('mixer',.4,.2,.2)],['mixer-coil',pt('mixer',.2,0,.2),pt('coil',.2,.4,.2)],['coil-fan',pt('coil',0,.2,.2),pt('fan',0,.2,.2)]];
 const connections=cases.map(([id,from,to],i)=>{const objectId='interface-duct-'+i,start=from.map((v,j)=>v-origin[j]),end=to.map((v,j)=>v-origin[j]);p.bim.elements.push({...structuredClone(coil),id:objectId,name:objectId,category:'duct',geometry:{kind:'segment',start,end,section:'rectangle',width:.3,height:.2,wallThickness:.01}});return {id,from:{pointM:from,source:S},to:{pointM:to,source:S},ducts:[{objectId,objectContextSHA256:'pending',direction:'start-to-end',source:S}]};});
 f.project=normalizeBuildingProject(p);f.expectedProjectSHA256=await hashJSON(f.project);c.loopInput.expectedProjectSHA256=f.expectedProjectSHA256;
 for(const o of [...c.loopInput.internal,...c.loopInput.recirculation])o.objectSHA256=await hashJSON(f.project.bim.elements.find(e=>e.id===o.objectId));
 const r=await buildRoomAirReturnRoute(ri);c.returnPressureInput.returnInputSHA256=r.results.association.inputSHA256;
 const er=await buildOutdoorExhaustRoute(c.externalPressureInput.routeInput);for(const condition of c.externalPressureInput.pathConditions)condition.routeInputSHA256=er.results.association.inputSHA256;
 for(const conn of connections){const d=conn.ducts[0],object=f.project.bim.elements.find(e=>e.id===d.objectId),level=f.project.levels.find(e=>e.id===object.levelId),building=f.project.buildings.find(e=>e.id===level.buildingId),system=f.project.bim.systems.find(e=>e.id===object.systemId);d.objectContextSHA256=await hashJSON({object,level,building,system});}
 return {combinedInput:c,mixerObjectId:'mixer',connections};
}
async function input(i=0){const interfaceInput=await fixture();return {interfaceInput,interfaceInputSHA256:await hashJSON(interfaceInput),ductConditions:interfaceInput.connections.flatMap(x=>x.ducts).map((d,j)=>({objectId:d.objectId,objectContextSHA256:d.objectContextSHA256,darcyFactor:.02+.002*i,localK:.15+.1*j,minimumFlowM3S:0,maximumFlowM3S:2,maximumVelocityMS:10,source:S}))};}
const parallel=a=>1/a.reduce((s,k)=>s+1/Math.sqrt(k),0)**2;
const air=(t,rh)=>{const pv=rh*610.94*Math.exp(17.625*t/(243.04+t)),w=.621945*pv/(101325-pv),v=287.055*(t+273.15)/(101325-pv);return {t,w,v,rho:(1+w)/v};};
test('six connectors counted once with independent quadratic pressure and mixing references',async()=>{
 let max=0;const near=(a,b)=>{let err=Math.abs(a-b)/Math.max(1,Math.abs(b));max=Math.max(max,err);assert.ok(err<=1e-9,a+' != '+b);};
 for(let i=0;i<6;i++){
 const x=await input(i),y=await solve(x),r=y.results,prior=(await ideal(x.interfaceInput)).results,rows=r.connectorPressure.rows,ret=air(26,.55),oa=air(32,.65),sup=air(14,.65);
 const base=k=>prior.components.filter(c=>c.path===k).reduce((s,c)=>s+c.lossK*c.specificVolumeM3PerKgDryAir**2,0),A=.28*.18,D=2*.28*.18/(.28+.18),L=[Math.sqrt(3.7**2+3.7**2+3.6**2),Math.sqrt(1.3**2+1.3**2+3.6**2),Math.sqrt(1.2**2+.2**2),Math.sqrt(2),.6,Math.sqrt(6.5)];
 const K=(j,a)=>(x.ductConditions[j].darcyFactor*L[j]/D+x.ductConditions[j].localK)*a.rho/(2*A*A),mk=(j,a)=>K(j,a)*a.v*a.v;
 const ke=base('outdoor')+base('exhaust')+mk(0,ret)+mk(3,oa),kr=base('recirculation')+mk(1,ret)+mk(2,ret),fraction=Math.sqrt(kr)/(Math.sqrt(kr)+Math.sqrt(ke));
 const w=fraction*oa.w+(1-fraction)*ret.w,t=(fraction*(1006+1860*oa.w)*oa.t+(1-fraction)*(1006+1860*ret.w)*ret.t)/(1006+1860*w),v=287.055*(t+273.15)*(1+w/.621945)/101325,mix={v,rho:(1+w)/v};
 const rooms=prior.roomRows.map(q=>base('supply:'+q.spaceId)+base('return:'+q.spaceId)),total=base('commonSupply')+base('commonReturn')+parallel(rooms)+parallel([ke,kr])+4*v*v+mk(4,mix)+mk(5,sup),m=Math.sqrt(1/total);
 near(r.totalDryAirKgS,m);near(r.outdoorFraction,fraction);near(r.connectorPressure.mixedSpecificVolumeM3PerKgDryAir,v);near(r.massResidualKgS,0);near(r.maxPressureResidualPa,0);
 const states=[ret,ret,ret,oa,mix,sup],masses=[m*fraction,m*(1-fraction),m*(1-fraction),m*fraction,m,m];
 for(let j=0;j<6;j++){const q=rows.find(z=>z.objectId==='interface-duct-'+j);near(q.lossK,K(j,states[j]));near(q.lossPa,K(j,states[j])*(masses[j]*states[j].v)**2);assert.equal(r.components.filter(z=>z.objectId===q.objectId).length,1);}
 assert.equal(r.connectorPressure.pressureBudgetCalculated,true);assert.equal(y.readyForConstruction,false);assert.equal(y.status,'requires-correction');assert.equal(r.association.inputSHA256,await hashJSON(x));
 if(i===0){console.log('connector reference',JSON.stringify({flow:r.fan.operatingPoint.flowM3S,priorFlow:r.connectorPressure.idealReferenceFlowM3S,fraction:r.outdoorFraction,losses:rows.map(q=>[q.interfaceId,q.lossPa]),residual:r.maxPressureResidualPa}));if(process.env.TA_CONNECTOR_OUTPUT){const dir=process.env.TA_CONNECTOR_OUTPUT;mkdirSync(dir,{recursive:true});writeFileSync(dir+'/input.json',JSON.stringify(x,null,2)+'\n');writeFileSync(dir+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(dir+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));}}
 }
 console.log('independent connector cases',JSON.stringify({cases:6,checks:102,maxScaledError:max}));
});
test('missing, stale, duplicate, unconnected and impossible ranges fail closed; low velocity retained',async()=>{
 const bad=[x=>x.ductConditions.pop(),x=>x.ductConditions[0].objectContextSHA256='stale',x=>x.ductConditions.push(x.ductConditions[0]),x=>x.ductConditions[0].darcyFactor=0,x=>x.ductConditions[0].minimumFlowM3S=1,x=>x.interfaceInput.connections.pop(),x=>x.interfaceInput.connections[0].ducts[0].direction='end-to-start'];
 for(const mutate of bad){const x=await input();mutate(x);x.interfaceInputSHA256=await hashJSON(x.interfaceInput);await assert.rejects(()=>solve(x));}
 const x=await input();x.ductConditions[0].maximumVelocityMS=.001;const y=await solve(x);assert.equal(y.results.connectorPressure.allRangesCovered,false);assert.equal(y.status,'requires-correction');assert.ok(y.issues.some(q=>q.id==='range-interface-duct-0'));
});

// Same fixture and independently checked pressure point, with a separate moist-air energy balance.
test('connector-inclusive thermal delivery uses the same operating point and source receipts',async()=>{
 const {buildAirLoopConnectorThermal}=await import('../../dist/core/hvac/air-loop-connector-pressure.js');
 const coil={objectId:'coil',minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S};
 const h=(t,w)=>1006*t+w*(2501000+1860*t);let max=0;
 const near=(a,b)=>{const e=Math.abs(a-b)/Math.max(1,Math.abs(b));max=Math.max(max,e);assert.ok(e<=1e-9,`${a} != ${b}`);};
 for(let i=0;i<6;i++){
  const connectorPressureInput=await input(i),x={connectorPressureInput,coil},base=await solve(connectorPressureInput),y=await buildAirLoopConnectorThermal(x),r=y.results,d=r.thermalDuty;
  assert.ok(d,JSON.stringify(y.issues));assert.equal(d.capacityPassed,true);assert.equal(y.status,'requires-correction');assert.equal(y.readyForConstruction,false);
  assert.deepEqual(r.components,base.results.components);assert.deepEqual(r.roomRows,base.results.roomRows);assert.equal(r.association.loopInputSHA256,base.results.association.loopInputSHA256);assert.equal(r.association.connectorPressureInputSHA256,await hashJSON(connectorPressureInput));assert.equal(r.association.inputSHA256,await hashJSON(x));
  const m=base.results.totalDryAirKgS,f=base.results.outdoorFraction,ret=air(26,.55),oa=air(32,.65),sup=air(14,.65),wm=f*oa.w+(1-f)*ret.w,hm=f*h(oa.t,oa.w)+(1-f)*h(ret.t,ret.w),pv=101325*sup.w/(.621945+sup.w),l=Math.log(pv/610.94),tc=243.04*l/(17.625-l);
  near(d.totalDryAirKgS,m);near(d.outdoorFraction,f);near(d.mixed.outlet.humidityRatio,wm);near(d.thermal.coilTemperatureC,tc);near(d.thermal.coolingW,m*(hm-h(tc,sup.w)-(wm-sup.w)*4180*tc));near(d.thermal.reheatW,m*(1006+1860*sup.w)*(14-tc));near(d.thermal.condensateKgS,m*(wm-sup.w));
  assert.equal(r.connectorPressure.pressureBudgetCalculated,true);assert.equal(r.connectorPressure.rows.length,6);assert.ok(y.issues.some(a=>a.id==='connector-installation-unverified'));
  if(i===0&&process.env.TA_CONNECTOR_THERMAL_OUTPUT){const dir=process.env.TA_CONNECTOR_THERMAL_OUTPUT;mkdirSync(dir,{recursive:true});writeFileSync(dir+'/input.json',JSON.stringify(x,null,2)+'\n');writeFileSync(dir+'/calculation.json',JSON.stringify(y,null,2)+'\n');for(const t of y.tables)writeFileSync(dir+'/'+t.id+'.csv',csv([t.columns.map(c=>c.key),...t.rows.map(r=>t.columns.map(c=>r[c.key]))]));const sheets=createProductionSheets(y,{projectName:'Synthetic connector thermal reference',discipline:'hvac',taskId:'connector-thermal-reference',revision:1,inputSHA256:r.association.inputSHA256});for(const f of productionSheetFiles(sheets))writeFileSync(dir+'/'+f.name.split('/').at(-1),f.content);console.log('connector thermal reference',JSON.stringify({flow:r.fan.operatingPoint.flowM3S,fraction:f,cooling:d.thermal.coolingW,reheat:d.thermal.reheatW,condensate:d.thermal.condensateKgS,uncovered:r.uncoveredSpaceIds.length,sheets:sheets.length,inputSHA256:r.association.inputSHA256}));}
 }
 console.log('independent connector thermal cases',JSON.stringify({cases:6,checks:42,maxScaledError:max}));
 const connectorPressureInput=await input(),x={connectorPressureInput,coil:{...coil,maximumCoolingW:0}},y=await buildAirLoopConnectorThermal(x);assert.equal(y.results.thermalDuty.capacityPassed,false);assert.ok(y.issues.some(a=>a.id==='thermal-duty'));
 await assert.rejects(()=>buildAirLoopConnectorThermal({...x,coil:{...coil,objectId:'fan'}}));await assert.rejects(()=>buildAirLoopConnectorThermal({...x,coil:null}));await assert.rejects(()=>buildAirLoopConnectorThermal({...x,connectorPressureInput:{...connectorPressureInput,interfaceInputSHA256:'stale'}}));
});

// WP-012: capture the same four-path pressure/coil inputs before asynchronous hashing.
test('connector pressure and thermal deliveries isolate edits made while calculations are pending',async()=>{
 const {buildAirLoopConnectorThermal:thermal}=await import('../../dist/core/hvac/air-loop-connector-pressure.js');
 const coil={objectId:'coil',minimumTemperatureC:0,maximumCoolingW:1e6,maximumReheatW:1e6,maximumCondensateKgS:1,source:S};
 for(const i of [0,5]){
  const x=await input(i),original=structuredClone(x),base=await solve(original);
  const pending=solve(x);x.ductConditions[0].localK+=2;
  const old=await pending,revised=await solve(x);
  assert.deepEqual(old,base);assert.equal(old.results.association.inputSHA256,await hashJSON(original));
  assert.notEqual(revised.results.totalDryAirKgS,base.results.totalDryAirKgS);
  const t={connectorPressureInput:original,coil:structuredClone(coil)},saved=structuredClone(t),before=await thermal(saved);
  const inflight=thermal(t);t.coil.maximumCoolingW=0;t.connectorPressureInput.ductConditions[0].localK+=2;
  const first=await inflight,after=await thermal(t);
  assert.deepEqual(first,before);assert.equal(first.results.association.inputSHA256,await hashJSON(saved));
  assert.equal(before.results.thermalDuty.capacityPassed,true);assert.equal(after.results.thermalDuty.capacityPassed,false);
  assert.deepEqual(after.results.components,revised.results.components);
  assert.ok(Math.abs(after.results.massResidualKgS)<1e-9);assert.ok(Math.abs(after.results.maxPressureResidualPa)<1e-9);
  assert.equal(after.readyForConstruction,false);
  console.log('connector snapshot',JSON.stringify({i,beforeFlow:before.results.totalDryAirKgS,afterFlow:after.results.totalDryAirKgS,beforeCoolingW:before.results.thermalDuty.thermal.coolingW,afterCoolingW:after.results.thermalDuty.thermal.coolingW,massResidual:after.results.massResidualKgS,pressureResidual:after.results.maxPressureResidualPa}));
 }
});
