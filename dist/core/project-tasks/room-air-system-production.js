/** One explicit design condition, one supply input and one outdoor mass fraction.
 * Reuse specialist kernels; this does not establish a complete air-system design. */
import {listRoomFanProductionTools,roomFanRefs} from './room-fan-production.js';
import {buildRoomAirReturnRoute} from '../hvac/room-air-return-route.js';
import {buildRoomFanCoilDelivery} from '../hvac/room-fan-coil-delivery.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
export const ROOM_AIR_SYSTEM_TOOL='hvac.room-air-system.bim';
const base=listRoomFanProductionTools()[0];
const example={...base.inputExample,returnRoute:{returnSystemId:null,collector:{objectId:null,portM:[null,null,null],portSource:null},ducts:[{id:null,downstreamId:null,direction:null,maximumVelocityMS:null,source:null}],returns:[{spaceId:null,objectId:null,ductId:null,portM:[null,null,null],portSource:null,mappingSource:null}],geometrySource:null},outdoor:{temperatureC:null,relativeHumidity:null,source:null},outdoorFraction:null,outdoorFractionSource:null,roomOutdoorLimits:[{spaceId:null,minimumOutdoorDryAirKgS:null,source:null}],minimumCoilTemperatureC:null,minimumCoilTemperatureSource:null,capacityCandidates:[{id:null,fanObjectId:null,maximumCoolingW:null,maximumReheatW:null,maximumCondensateKgS:null,source:null}]};
const limitations=['单一设计工况；共用一个送风输入及新风干空气质量比例；回风等干质量为显式模型假设。','回风仅核验实际中心线连接、净面积和给定速度限值；无回风压差求解、新排风实体、集风箱与送风设备物理接驳、漏风或实际房间热湿平衡。','盘管为理想全接触冷却/再热及给定容量包络，不推断厂家性能、选型、全年能耗、规范合规或施工批准。'];
export function listRoomAirSystemProductionTools(){return [{id:ROOM_AIR_SYSTEM_TOOL,name:'当前 BIM 送回风与空气处理工况',discipline:'hvac',description:'统一送风、回风路径、新风量和理想盘管负荷，绑定当前模型、全部选择设备与房间并生成同任务表图。',inputExample:example,inputUnits:base.inputUnits,inputPathUnits:{...base.inputPathUnits,'returnRoute.ducts.*.maximumVelocityMS':'m/s','returnRoute.collector.portM.*':'m','returnRoute.returns.*.portM.*':'m','outdoor.temperatureC':'°C','outdoor.relativeHumidity':'1','outdoorFraction':'1','roomOutdoorLimits.*.minimumOutdoorDryAirKgS':'kg/s','minimumCoilTemperatureC':'°C','capacityCandidates.*.maximumCoolingW':'W','capacityCandidates.*.maximumReheatW':'W','capacityCandidates.*.maximumCondensateKgS':'kg/s'},outputUnits:{'results.returnBoundary.returnDryAirKgS':'kg/s','results.returnBoundary.returnFlowM3S':'m³/s','results.returnBoundary.outdoorDryAirKgS':'kg/s','results.returnBoundary.exhaustDryAirKgS':'kg/s','results.returnBoundary.recirculatedDryAirKgS':'kg/s','results.returnSegments.*.velocityMS':'m/s','results.coilDuty.coil.coolingW':'W','results.coilDuty.coil.reheatW':'W','results.coilDuty.coil.condensateKgS':'kg/s','results.outdoorRooms.*.outdoorDryAirKgS':'kg/s'},limitations,sources:[]}];}
export function roomAirSystemRefs(raw){const r=raw.returnRoute??{},refs=roomFanRefs(raw);return {objectIds:[...refs.objectIds,r.collector?.objectId,...(Array.isArray(r.ducts)?r.ducts.map(d=>d?.id):[]),...(Array.isArray(r.returns)?r.returns.map(t=>t?.objectId):[])],spaceIds:refs.spaceIds};}
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' 缺少字段');};
/** A fixed mixed absolute/relative criterion, stricter than independent reference gates.
 * Missing/nonfinite boundary witnesses never pass. */
export function compareAirSystemBoundaries(route,coil){
 const checks=[],add=(id,a,b,unit)=>{const valid=typeof a==='number'&&Number.isFinite(a)&&typeof b==='number'&&Number.isFinite(b),difference=valid?Math.abs(a-b):null,limit=valid?1e-10*Math.max(1,Math.abs(a),Math.abs(b)):null;checks.push({id,returnValue:typeof a==='number'&&Number.isFinite(a)?a:null,coilValue:typeof b==='number'&&Number.isFinite(b)?b:null,unit,difference,limit,status:valid&&difference<=limit?'pass-given-inputs':'not-demonstrated'});};
 const rb=route.boundary,cd=coil.duty;
 add('dry-air-total',rb?.returnDryAirKgS,cd?.m,'kg/s');
 for(const key of ['outdoorDryAirKgS','exhaustDryAirKgS','recirculatedDryAirKgS'])add(key,rb?.[key],cd?.[key],'kg/s');
 for(const [key,unit] of [['temperatureC','°C'],['humidityRatio','1'],['enthalpyJPerKgDryAir','J/kg'],['specificVolumeM3PerKgDryAir','m³/kg']])add('return-'+key,rb?.returnAir?.[key],cd?.returnAir?.[key],unit);
 const ids=new Set([...route.roomRows.map(v=>v.spaceId),...coil.roomRows.map(v=>v.spaceId)]);
 for(const id of ids){const rr=route.roomRows.filter(v=>v.spaceId===id),cr=coil.roomRows.filter(v=>v.spaceId===id);add('room-'+id,rr.length===1?rr[0].returnDryAirKgS:null,cr.length===1?cr[0].supplyDryAirKgS:null,'kg/s');}
 return checks;
}
export async function runRoomAirSystemProductionTool(toolId,raw){
 if(toolId!==ROOM_AIR_SYSTEM_TOOL)throw new RangeError('未知空气系统工具');checkJSON(raw);exact(raw,Object.keys(example),'空气系统输入');
 const {conditionId,conditionSource,supply,rooms,returnRoute,outdoor,outdoorFraction,outdoorFractionSource,roomOutdoorLimits,minimumCoilTemperatureC,minimumCoilTemperatureSource,capacityCandidates,...fanInput}=raw;
 exact(returnRoute,['returnSystemId','collector','ducts','returns','geometrySource'],'回风路径');
 const roomServiceInput={fanInput,conditionId,conditionSource,supply,rooms},serviceSHA=await hashJSON(roomServiceInput);
 const returnInput={roomServiceInput,...returnRoute,outdoorFraction,fractionSource:outdoorFractionSource},coilInput={roomServiceInput,outdoor,outdoorFraction,outdoorFractionSource,roomOutdoorLimits,minimumCoilTemperatureC,minimumCoilTemperatureSource,capacityCandidates};
 const route=await buildRoomAirReturnRoute(returnInput),coil=await buildRoomFanCoilDelivery(coilInput),r=route.results,c=coil.results;
 if(r.association.roomServiceInputSHA256!==serviceSHA||c.association.roomServiceInputSHA256!==serviceSHA||r.association.inputSHA256!==await hashJSON(returnInput)||c.association.inputSHA256!==await hashJSON(coilInput)||await hashJSON(r.service)!==await hashJSON(c.service))throw new RangeError('送回风与盘管未使用一致的实际房间送风结果');
 const checks=compareAirSystemBoundaries(r,c),issues=[...route.issues,...coil.issues.map(v=>({...v,id:'coil-'+v.id}))];
 for(const row of checks)if(row.status!=='pass-given-inputs')issues.push({id:'air-boundary-'+row.id,severity:'error',message:'送回风和盘管的共同边界未得到一致见证。'});
 const table={id:'air-system-boundary',title:'送回风与盘管共同干空气/热湿边界',columns:[{key:'id',label:'Check'},{key:'returnValue',label:'Return value'},{key:'coilValue',label:'Coil value'},{key:'unit',label:'Unit'},{key:'difference',label:'Absolute difference'},{key:'limit',label:'Limit'},{key:'status',label:'Status'}],rows:checks};
 const ids=new Set(route.tables.map(t=>t.id)),tables=[...route.tables,...coil.tables.filter(t=>!ids.has(t.id)),table];
 return {toolId,discipline:'hvac',version:'1.0.0',status:route.status==='calculated'&&coil.status==='calculated'&&issues.length===0?'calculated':'requires-correction',results:{association:{...r.association,productionInputSHA256:await hashJSON(raw),roomServiceInputSHA256:serviceSHA,returnInputSHA256:r.association.inputSHA256,coilInputSHA256:c.association.inputSHA256},service:r.service,returnBoundary:r.boundary,returnRooms:r.roomRows,returnSegments:r.segments,outdoorRooms:c.roomRows,coilDuty:c.duty,capacityTrials:c.trials,boundaryChecks:checks,uncoveredSpaceIds:r.uncoveredSpaceIds,uncoveredAuthoredRoomIds:r.uncoveredAuthoredRoomIds,allProjectRoomObjectsMapped:r.allProjectRoomObjectsMapped},tables,diagrams:route.diagrams,issues,limitations:[...new Set([...route.limitations,...coil.limitations,...limitations])],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
