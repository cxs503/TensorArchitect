/** Production boundary for the existing room cooling/drying service kernel. */
import {listFanTreeProductionTools} from './fan-tree-production.js';
import {buildRoomFanServiceDelivery} from '../hvac/room-fan-service-delivery.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
export const ROOM_FAN_TOOL='hvac.room-fan-service.bim';
const fan=listFanTreeProductionTools()[0];
const example={...fan.inputExample,conditionId:null,conditionSource:null,supply:{temperatureC:null,relativeHumidity:null,pressurePa:null,sources:{temperatureC:null,relativeHumidity:null,pressurePa:null}},rooms:[{spaceId:null,terminalId:null,temperatureC:null,relativeHumidity:null,sensibleW:null,moistureKgS:null,minimumSupplyM3S:null,stateSource:null,loadSource:null,minimumSupplySource:null,mappingSource:null}]};
const limits=[...fan.limitations,'仅已声明的单一供冷除湿工况及已选矩形或原生轮廓房间；不推断新风、盘管、热湿平衡、能耗或整栋覆盖。','保留未覆盖矩形与原生房间清单；末端中心关联不代表安装净空或整个房间服务验收。'];
export function listRoomFanProductionTools(){return [{id:ROOM_FAN_TOOL,name:'当前 BIM 房间冷热湿需求与送风服务',discipline:'hvac',description:'绑定当前房间和完整选定送风网络，按有来源显热、产湿及最小送风需求校核实际风量；同任务出表出图。',inputExample:example,inputUnits:fan.inputUnits,inputPathUnits:{...fan.inputPathUnits,'supply.temperatureC':'°C','supply.relativeHumidity':'1','supply.pressurePa':'Pa','rooms.*.temperatureC':'°C','rooms.*.relativeHumidity':'1','rooms.*.sensibleW':'W','rooms.*.moistureKgS':'kg/s','rooms.*.minimumSupplyM3S':'m³/s'},outputUnits:{...Object.fromEntries(Object.entries(fan.outputUnits).map(([k,v])=>[k.replace(/^results\./,'results.fan.'),v])),'results.totalRequiredFlowM3S':'m³/s','results.roomRows.*.actualFlowM3S':'m³/s','results.roomRows.*.effectiveRequiredFlowM3S':'m³/s','results.roomRows.*.availableSensibleW':'W','results.roomRows.*.availableMoistureRemovalKgS':'kg/s'},limitations:limits,sources:[]}];}
export function roomFanRefs(raw){return {objectIds:[raw.fan?.objectId,...(Array.isArray(raw.ducts)?raw.ducts.map(d=>d?.id):[]),...(Array.isArray(raw.terminals)?raw.terminals.map(t=>t?.id):[])],spaceIds:Array.isArray(raw.rooms)?raw.rooms.map(r=>r?.spaceId):[]};}
export async function runRoomFanProductionTool(toolId,raw){
 if(toolId!==ROOM_FAN_TOOL)throw new RangeError('未知房间送风工具');checkJSON(raw);plain(raw,Object.keys(example),'房间送风输入');if(Object.keys(example).some(k=>!Object.hasOwn(raw,k)))throw new TypeError('房间送风输入缺字段');
 const {conditionId,conditionSource,supply,rooms,...fanInput}=raw;
 const result=await buildRoomFanServiceDelivery({fanInput,conditionId,conditionSource,supply,rooms});
 return {...result,results:{...result.results,association:{...result.results.association,productionInputSHA256:await hashJSON(raw)},scope:result.results.association.bindings.some(b=>b.roomGeometryKind==='authored-profile')?'selected-rectangular-or-authored-profile-rooms-only':'selected-rectangular-rooms-only'},limitations:[...result.limitations,...limits.slice(-2)]};
}
