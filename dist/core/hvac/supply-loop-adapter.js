/** Transfer current BIM supply paths and declared coefficients, not inferred duct friction. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,finite} from '../production-data.js';
import {buildRoomFanServiceDelivery} from './room-fan-service-delivery.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
export async function prepareSupplyLoopAdapter(raw){
 checkJSON(raw);plain(raw,['roomServiceInput','loopInput'],'supply adapter');
 const reference=await buildRoomFanServiceDelivery(raw.roomServiceInput),r=reference.results;
 const f=raw.roomServiceInput.fanInput,p=normalizeBuildingProject(f.project),digest=await hashJSON(p),x=structuredClone(raw.loopInput);
 if(x.expectedProjectSHA256!==digest||['project','fan','commonSupply'].some(k=>Object.hasOwn(x,k)))throw new RangeError('current source project and no manual supply/fan required');
 const ducts=new Map(f.ducts.map(d=>[d.id,d])),terminals=new Map(f.terminals.map(t=>[t.id,t])),objects=new Map(p.bim.elements.map(e=>[e.id,e]));
 const paths=r.roomRows.map(row=>{const t=terminals.get(row.terminalId),a=[t.id];let k=t.ductId;while(k!==f.fan.objectId){if(a.includes(k)||!ducts.has(k))throw new RangeError('invalid source supply path');a.unshift(k);k=ducts.get(k).parentId;}return a;});
 let n=0;while(paths.every(a=>a.length>n+1&&a[n]===paths[0][n]))n++;
 if(!n)throw new RangeError('common supply trunk required');
 const common=paths[0].slice(0,n),branches=paths.map(a=>a.slice(n)),ids=[...common,...branches.flat()];
 if(new Set(ids).size!==ids.length||ids.length!==ducts.size+terminals.size)throw new RangeError('partially shared supply subtrees unsupported');
 if(!Array.isArray(x.rooms)||x.rooms.length!==paths.length||new Set(x.rooms.map(a=>a.spaceId)).size!==paths.length)throw new RangeError('all source rooms required');
 const v=r.supply.specificVolumeM3PerKgDryAir,receipt=[],sourceHashes=new Map(r.fan.association.objectHashes.map(a=>[a.objectId,a.sha256]));
 const component=async k=>{const c=ducts.get(k)??terminals.get(k),objectSHA256=await hashJSON(objects.get(k));const result={objectId:k,objectSHA256,lossK:c.lossK,specificVolumeM3PerKgDryAir:v,minFlowM3S:c.minFlowM3S,maxFlowM3S:c.maxFlowM3S,source:c.source};receipt.push({...result,sourceContextSHA256:sourceHashes.get(k),conditionSHA256:await hashJSON(c)});return result;};
 x.project=p;x.fan={objectId:f.fan.objectId,objectSHA256:await hashJSON(objects.get(f.fan.objectId)),specificVolumeM3PerKgDryAir:v,humidityRatio:r.supply.humidityRatio,densityKgM3:f.fan.densityKgM3,densitySource:f.fan.densitySource,curveSource:f.fan.curveSource,curve:f.fan.curve};
 x.commonSupply=await Promise.all(common.map(component));
 for(const room of x.rooms){const i=r.roomRows.findIndex(a=>a.spaceId===room.spaceId);if(i<0||Object.hasOwn(room,'supply'))throw new RangeError('unknown room or manual supply branch');room.supply=await Promise.all(branches[i].map(component));room.minimumSupplyM3S=Math.max(finite(room.minimumSupplyM3S,'minimum supply',0,1000),r.roomRows[i].effectiveRequiredFlowM3S);}
 const inputSHA256=await hashJSON(raw),coefficientReceipt=receipt.sort((a,b)=>a.objectId.localeCompare(b.objectId));
 return {loopInput:x,attach:solved=>({...solved,toolId:'hvac.supply-loop-adapter.bim',results:{...solved.results,association:{...solved.results.association,loopInputSHA256:solved.results.association.inputSHA256,inputSHA256},supplyAdapter:{projectSHA256:digest,sourceInputSHA256:r.association.inputSHA256,referenceStatus:reference.status,referenceIssues:reference.issues,commonSupplyIds:common,roomSupplyPaths:r.roomRows.map((a,i)=>({spaceId:a.spaceId,ids:paths[i]})),coefficientReceipt}},tables:[...solved.tables,{id:'supply-loop-source-coefficients',title:'Declared supply resistance transferred from current BIM service input',columns:[{key:'objectId',label:'Object'},{key:'lossK',label:'Resistance',unit:'Pa/(m3/s)^2'},{key:'minFlowM3S',label:'Minimum',unit:'m3/s'},{key:'maxFlowM3S',label:'Maximum',unit:'m3/s'},{key:'sourceContextSHA256',label:'Source context'},{key:'conditionSHA256',label:'Condition hash'}],rows:coefficientReceipt}],limitations:[...solved.limitations,'Source service verifies directed centerline/declared port geometry; supplied K and flow ranges are transferred, not derived or independently qualified. Standalone reference status is retained; only the coupled operating point determines loop service. Other path coefficients remain explicit.']})};
}
export async function buildSupplyLoopAdapter(raw){
 const prepared=await prepareSupplyLoopAdapter(raw);return prepared.attach(await buildSingleFanAirLoop(prepared.loopInput));
}
