/** Recompute source-bound BIM return pressure data and feed the existing single-fan loop.
 * Restricted to uniform return air and disjoint room branches merging into one common trunk. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,finite} from '../production-data.js';
import {buildRoomReturnPressure} from './room-return-pressure.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
export async function prepareReturnLoopAdapter(raw){
 checkJSON(raw);plain(raw,['returnPressureInput','loopInput'],'return loop adapter');
 const prior=await buildRoomReturnPressure(raw.returnPressureInput),r=prior.results;
 if(prior.status!=='calculated')throw new RangeError('upstream return reference is not demonstrated');
 const template=structuredClone(raw.loopInput),source=raw.returnPressureInput.returnInput.roomServiceInput;
 const project=normalizeBuildingProject(source.fanInput.project),digest=await hashJSON(project);
 if(Object.hasOwn(template,'project')||Object.hasOwn(template,'commonReturn')||template.expectedProjectSHA256!==digest)throw new RangeError('use current source project and omit manual return groups');
 const air=r.boundary.returnAir,vs=r.service.supply.specificVolumeM3PerKgDryAir,vr=air.specificVolumeM3PerKgDryAir,w=air.humidityRatio;
 if(r.association.bindings.some(b=>!close(b.roomAir.specificVolumeM3PerKgDryAir,vr)||!close(b.roomAir.humidityRatio,w)))throw new RangeError('nonuniform return air unsupported');
 if(template.fan.objectId!==source.fanInput.fan.objectId||!close(template.fan.specificVolumeM3PerKgDryAir,vs)||!close(template.fan.humidityRatio,r.service.supply.humidityRatio))throw new RangeError('supply fan or state mismatch');
 // Find common suffix of the verified room-to-collector paths. No partial sharing is supported.
 const paths=r.pressurePaths.map(t=>t.pathIds),first=paths[0];
 let count=0;while(count<first.length&&paths.every(p=>p.length>count&&p[p.length-1-count]===first[first.length-1-count]))count++;
 if(!count)throw new RangeError('common return trunk required');
 const common=first.slice(-count),branches=paths.map(p=>p.slice(0,-count)),ids=[...common,...branches.flat()];
 if(new Set(ids).size!==ids.length||ids.length!==r.pressureSegments.length)throw new RangeError('partial shared return paths unsupported');
 const supplyDucts=new Map(source.fanInput.ducts.map(d=>[d.id,d]));
 const supplyPath=terminalId=>{const t=source.fanInput.terminals.find(t=>t.id===terminalId),path=[terminalId];let id=t.ductId;while(id!==source.fanInput.fan.objectId){path.unshift(id);id=supplyDucts.get(id).parentId;}return path;};
 const objects=new Map(project.bim.elements.map(e=>[e.id,e])),receipt=[];
 const conditions=new Map(raw.returnPressureInput.ductConditions.map(c=>[c.id,c])),terminals=new Map(raw.returnPressureInput.terminalConditions.map(c=>[c.id,c]));
 const component=async(objectId,K,c,maxFlowM3S,contextSHA256)=>{
  const result={objectId,objectSHA256:await hashJSON(objects.get(objectId)),lossK:K,specificVolumeM3PerKgDryAir:vr,minFlowM3S:c.minFlowM3S,maxFlowM3S,source:c.source};
  receipt.push({objectId,contextSHA256,objectSHA256:result.objectSHA256,conditionSHA256:await hashJSON(c),lossK:K,minFlowM3S:c.minFlowM3S,maxFlowM3S});return result;
 };
 const duct=async id=>{const d=r.pressureSegments.find(x=>x.id===id),c=conditions.get(id),K=(d.darcyFactor*d.lengthM/d.hydraulicDiameterM+d.localK)*d.moistDensityKgM3/(2*d.innerAreaM2**2);
  return component(id,K,c,Math.min(c.maxFlowM3S,d.maximumVelocityMS*d.innerAreaM2),d.objectSHA256);};
 template.project=project;template.commonReturn=await Promise.all(common.map(duct));
 if(template.rooms.length!==paths.length||new Set(template.rooms.map(t=>t.spaceId)).size!==paths.length)throw new RangeError('complete unique source rooms required');
 for(const room of template.rooms){
  if(Object.hasOwn(room,'return'))throw new RangeError('manual return branch not allowed');
  const i=r.pressurePaths.findIndex(t=>t.spaceId===room.spaceId),t=r.pressurePaths[i],s=r.service.roomRows.find(v=>v.spaceId===room.spaceId);
  if(!t||!equal([...template.commonSupply,...room.supply].map(c=>c.objectId),supplyPath(s.terminalId)))throw new RangeError('source room or supply terminal mismatch');
  room.minimumSupplyM3S=Math.max(finite(room.minimumSupplyM3S,'minimum supply',0,1000),s.effectiveRequiredFlowM3S);
  room.return=[await component(t.objectId,t.terminalResistancePaPerM6S2,terminals.get(t.objectId),terminals.get(t.objectId).maxFlowM3S,t.objectSHA256),...await Promise.all(branches[i].map(duct))];
 }
 const inputSHA256=await hashJSON(raw);
 const coefficientReceipt=receipt.sort((a,b)=>a.objectId.localeCompare(b.objectId));
 const table={id:'return-loop-source-coefficients',title:'Source-bound return coefficients used in coupled loop',columns:[{key:'objectId',label:'Object'},{key:'lossK',label:'Quadratic resistance',unit:'Pa/(m3/s)^2'},{key:'minFlowM3S',label:'Minimum',unit:'m3/s'},{key:'maxFlowM3S',label:'Maximum',unit:'m3/s'},{key:'contextSHA256',label:'Source object context SHA256'},{key:'conditionSHA256',label:'Source condition SHA256'}],rows:coefficientReceipt};
 return {loopInput:template,attach:solved=>({...solved,toolId:'hvac.return-loop-adapter.bim',tables:[...solved.tables,table],results:{...solved.results,association:{...solved.results.association,loopInputSHA256:solved.results.association.inputSHA256,inputSHA256},returnAdapter:{adapterInputSHA256:inputSHA256,returnPressureInputSHA256:r.association.inputSHA256,projectSHA256:digest,collectorObjectId:raw.returnPressureInput.returnInput.collector.objectId,commonReturnIds:common,roomReturnPaths:r.pressurePaths.map(t=>({spaceId:t.spaceId,ids:[t.objectId,...t.pathIds]})),coefficientReceipt,referenceAvailablePressurePa:r.pressureBudget.availablePressurePa,referencePressureUsedAsFanOffset:false}},limitations:[...solved.limitations,'Return route, source-bound net duct losses and terminal losses are recomputed. Reference collector suction and balancing pressure are not applied to the new loop. Supply, outdoor/exhaust, recirculation and internal coefficients still explicit; no equipment internal port connection proven.']})};
}
export async function buildReturnLoopAdapter(raw){
 const prepared=await prepareReturnLoopAdapter(raw);return prepared.attach(await buildSingleFanAirLoop(prepared.loopInput));
}
