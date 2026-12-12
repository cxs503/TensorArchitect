/** Current-project production boundary for the existing radial load/route witness. */
import {buildRadialLoadRouteDelivery} from '../electrical/radial-load-route-delivery.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
export const RADIAL_LOAD_TOOL='electrical.radial-load-route-delivery.bim';
const range={min:null,max:null},loop={resistanceMOhm:range,reactanceMOhm:range,source:null};
const device={id:null,basis:null,source:null,breakingCapacityMA:null,points:[{currentMA:null,minimumOperationUS:null,maximumClearingUS:null}]};
const conductor={sectionMilliMM2:null,kMilli:null,maximumAdiabaticUS:null,source:null};
const example={project:null,expectedProjectSHA256:null,systemId:null,geometrySource:null,topologySource:null,
 protectionInput:{basis:null,network:{basis:null,sending:{id:null,voltageMV:range,loop,source:null},branches:[{id:null,from:null,to:null,phaseLoop:loop,peLoop:loop,device}],scenarios:[{nodeId:null,faultLoop:loop,maximumClearingUS:null,source:null}],marginUS:null,marginSource:null},sourceDevice:device,backupScenarios:[{nodeId:null,maximumClearingUS:null,source:null}]},
 thermalInput:{conductors:[{branchId:null,phase:conductor,pe:conductor}],rmsFactorPermille:null,rmsFactorSource:null},
 nodes:[{nodeId:null,objectId:null,deviceId:null,source:null}],routes:[{branchId:null,fromPortM:[null,null,null],toPortM:[null,null,null],portSource:null,segments:[{objectId:null,direction:null}],phaseLengthM:null,peLengthM:null,lengthSource:null,impedanceBindingSource:null}],
 normalInput:{basis:null,sending:{id:null,lineVoltageV:null,maximumApparentVA:null,source:null},nodes:[{id:null,realPowerW:null,reactivePowerVar:null,minimumLineVoltageV:null,maximumLineVoltageV:null,source:null}],branches:[{id:null,from:null,to:null,resistanceOhmPerPhase:null,reactanceOhmPerPhase:null,maximumLineCurrentA:null,source:null}]},
 ratings:{source:{deviceId:null,maximumContinuousA:null,source:null},branches:[{branchId:null,deviceId:null,phaseSectionMM2:null,ampacityA:null,ampacitySource:null,deviceContinuousA:null,deviceSource:null}]}};
const limitations=['选定完整BIM径向线路，三相平衡正常负荷与独立A-PE故障工况；桥架中心线不是实体线缆。','所有负荷、阻抗、保护曲线、载流量及绝热参数须有显式来源；不自动选型或推定工程条件。','即使给定数值检查全部通过，实体线路、消防、设备材料资格及专业审批仍未完成；仅诊断交付，不开放下游。'];
export function listRadialLoadProductionTools(){return [{id:RADIAL_LOAD_TOOL,name:'当前 BIM 电气线路负荷、保护及热稳定',discipline:'electrical',description:'关联当前模型全部设备、桥架和端口，复用正常负荷及主/后备保护热稳定核，保留诊断图册与量表。',inputExample:example,inputUnits:{length:'m',voltage:'V',current:'A'},inputPathUnits:{
 'routes.*.fromPortM.*':'m','routes.*.toPortM.*':'m','routes.*.phaseLengthM':'m','routes.*.peLengthM':'m',
 'normalInput.sending.lineVoltageV':'V','normalInput.sending.maximumApparentVA':'VA','normalInput.nodes.*.realPowerW':'W','normalInput.nodes.*.reactivePowerVar':'var','normalInput.nodes.*.minimumLineVoltageV':'V','normalInput.nodes.*.maximumLineVoltageV':'V','normalInput.branches.*.resistanceOhmPerPhase':'Ω','normalInput.branches.*.reactanceOhmPerPhase':'Ω','normalInput.branches.*.maximumLineCurrentA':'A','ratings.source.maximumContinuousA':'A','ratings.branches.*.phaseSectionMM2':'mm²','ratings.branches.*.ampacityA':'A','ratings.branches.*.deviceContinuousA':'A'},outputUnits:{'results.sourceRow.lineCurrentA':'A','results.sourceRow.realPowerW':'W','results.sourceRow.realLossW':'W','results.sourceRow.apparentVA':'VA','results.loadRows.*.lineVoltageV':'V','results.branchRows.*.lineCurrentA':'A','results.branchRows.*.voltageDropV':'V','results.branchRows.*.realLossW':'W','results.routes.*.lengthM':'m','results.duty.rows.*.upperI2tA2S':'A²·s','results.duty.rows.*.allowableI2tA2S':'A²·s','results.duty.rows.*.utilization':'1'},limitations,sources:[]}];}
export function radialLoadObjectIds(raw){return [...(Array.isArray(raw.nodes)?raw.nodes.map(n=>n?.objectId):[]),...(Array.isArray(raw.routes)?raw.routes.flatMap(r=>Array.isArray(r?.segments)?r.segments.map(s=>s?.objectId):[]):[])];}
export async function runRadialLoadProductionTool(toolId,raw){
 if(toolId!==RADIAL_LOAD_TOOL)throw new RangeError('未知径向电气工具');checkJSON(raw);plain(raw,Object.keys(example),'径向电气输入');if(Object.keys(example).some(k=>!Object.hasOwn(raw,k)))throw new TypeError('径向电气输入缺字段');
 const {normalInput,ratings,...routeInput}=raw;
 const result=await buildRadialLoadRouteDelivery({routeInput,normalInput,ratings});
 // Preserve specialist correction status, including numerically passing supplied inputs.
 if(result.status!=='requires-correction'||result.readyForConstruction!==false)throw new RangeError('电气诊断状态不符合当前受限交付契约');
 return {...result,results:{...result.results,association:{...result.results.association,productionInputSHA256:await hashJSON(raw)},scope:'source-bound-radial-diagnostic-only'},limitations:[...result.limitations,...limitations]};
}
