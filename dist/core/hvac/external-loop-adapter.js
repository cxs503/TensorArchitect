/** Transfer current BIM outdoor/exhaust resistance into the existing passive single-fan loop. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,text,finite} from '../production-data.js';
import {buildOutdoorExhaustRoute} from './outdoor-exhaust-route.js';
import {buildOutdoorExhaustPressure} from './outdoor-exhaust-pressure.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export async function prepareExternalLoopAdapter(raw){
 checkJSON(raw);plain(raw,['externalPressureInput','loopInput','passivePathSource'],'external loop adapter');
 const passivePathSource=text(raw.passivePathSource,'equal exterior pressure and passive device declaration');
 const pi=raw.externalPressureInput,ri=pi.routeInput,source=ri.returnInput.roomServiceInput;
 const project=normalizeBuildingProject(source.fanInput.project),digest=await hashJSON(project),loop=structuredClone(raw.loopInput);
 if(loop.expectedProjectSHA256!==digest||['project','outdoor','exhaust'].some(k=>Object.hasOwn(loop,k)))throw new RangeError('current project and automatic external groups required');
 const route=await buildOutdoorExhaustRoute(ri);
 if(route.status!=='calculated')throw new RangeError('reference route or room duty not demonstrated');
 const prior=await buildOutdoorExhaustPressure(pi),r=prior.results,vr=r.returnBoundary.returnAir.specificVolumeM3PerKgDryAir,wr=r.returnBoundary.returnAir.humidityRatio,vs=r.coilDuty.coil.supply.specificVolumeM3PerKgDryAir,ws=r.coilDuty.coil.supply.humidityRatio;
 if(!r.agrees||r.association.bindings.some(b=>!close(b.roomAir.specificVolumeM3PerKgDryAir,vr)||!close(b.roomAir.humidityRatio,wr)))throw new RangeError('uniform source return state required');
 if(loop.fan.objectId!==source.fanInput.fan.objectId||!close(loop.fan.specificVolumeM3PerKgDryAir,vs)||!close(loop.fan.humidityRatio,ws)||loop.commonReturn.some(c=>!close(c.specificVolumeM3PerKgDryAir,vr)))throw new RangeError('source supply or return state mismatch');
 const rooms=new Map(ri.coilInput.roomOutdoorLimits.map(c=>[c.spaceId,c]));
 if(loop.rooms.length!==rooms.size||new Set(loop.rooms.map(c=>c.spaceId)).size!==rooms.size)throw new RangeError('source room coverage mismatch');
 const service=route.tables.find(t=>t.id==='room-fan-service').rows,ducts=new Map(source.fanInput.ducts.map(d=>[d.id,d]));
 for(const room of loop.rooms){
  const c=rooms.get(room.spaceId),s=service.find(x=>x.spaceId===room.spaceId);if(!c||!s)throw new RangeError('unknown source room');
  const terminal=source.fanInput.terminals.find(t=>t.id===s.terminalId),path=[terminal.id];let k=terminal.ductId;
  while(k!==source.fanInput.fan.objectId){path.unshift(k);k=ducts.get(k).parentId;}
  const actual=[...loop.commonSupply,...room.supply].map(x=>x.objectId);if(path.length!==actual.length||path.some((v,i)=>v!==actual[i]))throw new RangeError('source supply path mismatch');
  room.minimumSupplyM3S=Math.max(finite(room.minimumSupplyM3S,'minimum supply',0,1000),s.effectiveRequiredFlowM3S);
  room.minimumOutdoorDryAirKgS=Math.max(finite(room.minimumOutdoorDryAirKgS,'minimum outdoor mass',0,1000),c.minimumOutdoorDryAirKgS);
 }
 const objects=new Map(project.bim.elements.map(e=>[e.id,e])),receipt=[];
 for(const kind of ['outdoor','exhaust']){
  const p=r.pressurePaths.find(x=>x.kind===kind),c=pi.pathConditions.find(x=>x.kind===kind),port=r.ports.find(x=>x.kind===kind),air=kind==='outdoor'?r.coilDuty.outside:r.returnBoundary.returnAir,v=air.specificVolumeM3PerKgDryAir;
  if(p.boundaryOffsetPa!==0)throw new RangeError('nonzero exterior or component pressure offset unsupported by passive loop');
  const component=async(objectId,contextSHA256,condition,K,maxFlowM3S)=>{const q={objectId,objectSHA256:await hashJSON(objects.get(objectId)),lossK:finite(K,'quadratic resistance',0,1e6),specificVolumeM3PerKgDryAir:v,minFlowM3S:condition.minFlowM3S,maxFlowM3S,source:condition.source};receipt.push({kind,...q,contextSHA256,conditionSHA256:await hashJSON(condition)});return q;};
  const ds=[];for(const s of r.segments.filter(x=>x.kind===kind)){const d=r.pressureDucts.find(x=>x.id===s.id),condition=c.ductConditions.find(x=>x.id===s.id);ds.push(await component(s.id,d.objectSHA256,condition,d.resistancePaPerM6S2,Math.min(condition.maxFlowM3S,s.maximumVelocityMS*s.innerAreaM2)));}
  const device=await component(port.device.objectId,p.deviceSHA256,c.componentResistance,p.componentK,c.componentResistance.maxFlowM3S);
  loop[kind]=kind==='outdoor'?[...ds,device]:[device,...ds];
 }
 loop.project=project;
 const inputSHA256=await hashJSON(raw);
 const table={id:'external-loop-source-coefficients',title:'BIM external path coefficients (passive loop)',columns:[{key:'kind',label:'Path'},{key:'objectId',label:'Object'},{key:'lossK',label:'Resistance',unit:'Pa/(m3/s)^2'},{key:'maxFlowM3S',label:'Maximum',unit:'m3/s'},{key:'contextSHA256',label:'Object context SHA256'},{key:'conditionSHA256',label:'Condition SHA256'}],rows:receipt};
 return {loopInput:loop,attach:solved=>({...solved,toolId:'hvac.external-loop-adapter.bim',tables:[...solved.tables,table],results:{...solved.results,association:{...solved.results.association,loopInputSHA256:solved.results.association.inputSHA256,inputSHA256},externalAdapter:{externalPressureInputSHA256:r.association.inputSHA256,projectSHA256:digest,passivePathSource,coefficientReceipt:receipt,referenceOutdoorFraction:ri.coilInput.outdoorFraction,referenceFanTrialsUsed:false,referenceOutdoorFractionUsedAsOperatingConstraint:false,referencePressureTrialStatus:prior.status}},limitations:[...solved.limitations,'Outdoor/exhaust directed duct routes and sourced quadratic losses recomputed; passive device resistance only. Independent fan trials and prescribed fraction are reference conditions, not coupled constraints. Equal external pressure declared, not verified; other path coefficients and physical AHU connections remain explicit. Thermal duty not recalculated.']})};
}
export async function buildExternalLoopAdapter(raw){
 const prepared=await prepareExternalLoopAdapter(raw);return prepared.attach(await buildSingleFanAirLoop(prepared.loopInput));
}
