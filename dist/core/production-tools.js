import {ROOM_MEP_TOOL,listRoomMepProductionTools,runRoomMepProductionTool} from './project-tasks/room-mep-production.js';
import {listMappedPipeProductionTools,runMappedPipeProductionTool,MAPPED_PIPE_TOOL} from './project-delivery/mapped-pipe-stage.js';
import {listMixedMaintenanceTools,runMixedMaintenanceTool,MIXED_MAINTENANCE_TOOL} from './project-tasks/mixed-maintenance-production.js';
import {listCrossServiceProductionTools,runCrossServiceProductionTool} from './project-tasks/cross-service-production.js';
import {listMultiSurfaceBimTools,runMultiSurfaceBimTool,MULTI_SURFACE_BIM_TOOL} from './project-tasks/multi-surface-bim-production.js';
import {listRoomAirSystemProductionTools,runRoomAirSystemProductionTool} from './project-tasks/room-air-system-production.js';
import {listFootingRcProductionTools,runFootingRcProductionTool} from './project-tasks/footing-rc-production.js';
import {listFinishBudgetProductionTools,runFinishBudgetProductionTool} from './project-tasks/finish-budget-production.js';
/** Actual professional calculators, with one discoverable production interface. */
import {listStructuralDesignTools,runStructuralDesignTool} from './structural-design.js';
import {listMepSystemDesignTools,runMepSystemDesignTool} from './mep-system-design.js';
import {runHorizontalFinishProduction} from './interiors/horizontal-finish-production.js';
import {listArchitecturalDesignTools,runArchitecturalDesignTool} from './architectural-design.js';
import {listReinforcementDesignTools,runReinforcementDesignTool} from './reinforcement-design.js';
import {listStructuralAdvancedTools,runStructuralAdvancedTool} from './structural-advanced-tools.js';
import {listPlateProductionTools,runPlateProductionTool} from './structural/plate-production-tools.js';
import {listCoupledProductionTools,runCoupledProductionTool} from './structural/coupled-production-tools.js';
import {listFinishVariationProductionTools,runFinishVariationProductionTool} from './project-tasks/finish-variation-production.js';
import {listCeilingOpeningProductionTools,runCeilingOpeningProductionTool} from './project-tasks/ceiling-opening-production.js';
import {listParallelPumpProductionTools,runParallelPumpProductionTool} from './project-tasks/parallel-pump-production.js';
import {listTankPumpProductionTools,runTankPumpProductionTool} from './project-tasks/tank-pump-production.js';
import {listFanTreeProductionTools,runFanTreeProductionTool} from './project-tasks/fan-tree-production.js';
import {listRoomFanProductionTools,runRoomFanProductionTool} from './project-tasks/room-fan-production.js';
import {listRadialLoadProductionTools,runRadialLoadProductionTool} from './project-tasks/radial-load-production.js';
import {listGravityDrainageProductionTools,runGravityDrainageProductionTool} from './project-tasks/gravity-drainage-production.js';
import {listPlaneStressTools,runPlaneStressTool} from './structural-plane-stress-tools.js';
import {listMepAdvancedTools,runMepAdvancedTool} from './mep-advanced-tools.js';
import {listBuildingThermalTools,runBuildingThermalTool} from './building-thermal-tools.js';
import {listDesignCalculators,runDesignCalculation} from './design-calculations.js';
import {runFrame3DLoadCombinations,exportFrame3DCalculationHTML} from './structural-frame3d.js';
import {calculateOperationalEnergy,compareOperationalEnergy,exportOperationalEnergyHTML} from './operational-energy.js';
import {checkJSON,clone,escapeHTML,plain} from './production-data.js';
const frameExample={"format":"tensorarchitect-frame3d","schemaVersion":1,"id":"synthetic-frame3d-cantilever","name":"三维悬臂独立解析验证算例（合成输入）","units":{"length":"m","force":"N","stress":"Pa","mass":"kg","rotation":"rad"},"basis":{"source":"合成解析基准；不是实际工程输入或规范组合。E=200 GPa、G=80 GPa、L=4 m。"},"nodes":[{"id":"A","position":[0,0,0],"restraints":[true,true,true,true,true,true]},{"id":"B","position":[4,0,0],"restraints":[false,false,false,false,false,false]}],"materials":[{"id":"MAT","E":200000000000,"G":80000000000,"density":7850,"source":"合成线弹性材料参数；未按工程材料牌号选取。"}],"sections":[{"id":"SEC","A":0.02,"Iy":2e-05,"Iz":5e-05,"J":1e-05,"source":"独立指定主轴截面特性，仅供解析核对；未用于实际构件选型。"}],"members":[{"id":"M1","from":"A","to":"B","materialId":"MAT","sectionId":"SEC","localY":[0,1,0],"objectId":null}],"loadCases":[{"id":"P","name":"三向端力与端矩","source":"合成验算载荷；六个分量显式给出。","nodalLoads":[{"nodeId":"B","forces":[1000,-2000,3000],"moments":[400,500,-600]}],"memberLoads":[]},{"id":"G","name":"显式自重","source":"density × A × 显式重力加速度；无其他构造恒载。","nodalLoads":[],"memberLoads":[],"gravity":{"acceleration":[0,0,-9.81],"source":"本合成验算取 g=9.81 m/s²；方向为全局 -Z。"}}],"combinations":[{"id":"C1","name":"显式系数测试组合","source":"仅为线性组合数值测试，1.2/1.5不是本程序确定的规范系数。","limitState":"other","factors":[{"caseId":"G","factor":1.2},{"caseId":"P","factor":1.5}]},{"id":"C2","name":"反向端载组合","source":"仅为负系数和控制组合包络验证。","limitState":"other","factors":[{"caseId":"G","factor":1},{"caseId":"P","factor":-1}]}],"assumptions":["理想刚接悬臂，根部六自由度固定。","小变形线弹性；不含剪切变形、二阶效应、屈服或材料规范验算。"]};
const energyExample={"format":"tensorarchitect-operational-energy","schemaVersion":1,"id":"synthetic-system-design","name":"合成三小时设备与光伏方案（非项目预测）","basis":{"source":"独立手算用的合成三小时时序；功率、COP及碳因子均为测试输入，不是规范推荐值或真实项目数据","date":"2026-12-08"},"boundary":{"floorAreaM2":100,"areaSource":"合成面积100平方米","weatherKey":"synthetic-common-weather","weatherSource":"合成测试标识，不含已验证气象文件","useProfileKey":"synthetic-common-use","useProfileSource":"两种方案完全相同的合成使用时段与辅助电需求","thermalServiceKey":"synthetic-common-service","thermalServiceSource":"固定服务边界：前1小时供暖8kW、后2小时供冷12kW；不计算动态建筑负荷"},"period":{"start":"2026-01-01T00:00:00+08:00","end":"2026-01-01T03:00:00+08:00"},"systems":{"heating":{"carrier":"electricity","source":"明示供热COP，不含辅助电需求"},"cooling":{"carrier":"electricity","source":"明示供冷COP，不含辅助电需求"},"photovoltaic":{"maximumExportKW":1,"source":"合成交流侧可用光伏曲线，自用优先，最多外送1kW，剩余弃用"}},"steps":[{"id":"hour-1","start":"2026-01-01T00:00:00+08:00","end":"2026-01-01T01:00:00+08:00","source":"合成均值功率，独立于冷热机的其他电负荷合计1.5kW","heatingDemandKW":8,"coolingDemandKW":0,"heatingPerformanceRatio":4,"coolingPerformanceRatio":3,"performanceSource":"合成COP4/3，非设备性能证明","electricLoadsKW":{"fans":0.2,"pumps":0.1,"lighting":0.5,"equipment":0.4,"other":0.3},"pvGenerationKW":0,"gridCarbonKgCO2ePerKWh":0.5,"districtHeatCarbonKgCO2ePerKWh":0.2,"carbonFactorSource":"合成电/热因子0.5/0.2；购热因子在本电供热工况未使用，保留同一情景边界"},{"id":"hours-2-3","start":"2026-01-01T01:00:00+08:00","end":"2026-01-01T03:00:00+08:00","source":"合成均值功率；时长2小时，非1小时","heatingDemandKW":0,"coolingDemandKW":12,"heatingPerformanceRatio":4,"coolingPerformanceRatio":3,"performanceSource":"合成COP4/3，非设备性能证明","electricLoadsKW":{"fans":0.2,"pumps":0.1,"lighting":0.5,"equipment":0.4,"other":0.3},"pvGenerationKW":8,"gridCarbonKgCO2ePerKWh":0.5,"districtHeatCarbonKgCO2ePerKWh":0.2,"carbonFactorSource":"与基准一致的合成因子，不是项目默认值"}]};
const baselineExample={"format":"tensorarchitect-operational-energy","schemaVersion":1,"id":"synthetic-system-baseline","name":"合成三小时基准设备（非项目预测）","basis":{"source":"独立手算用的合成三小时时序；功率、COP及碳因子均为测试输入，不是规范推荐值或真实项目数据","date":"2026-12-08"},"boundary":{"floorAreaM2":100,"areaSource":"合成面积100平方米","weatherKey":"synthetic-common-weather","weatherSource":"合成测试标识，不含已验证气象文件","useProfileKey":"synthetic-common-use","useProfileSource":"两种方案完全相同的合成使用时段与辅助电需求","thermalServiceKey":"synthetic-common-service","thermalServiceSource":"固定服务边界：前1小时供暖8kW、后2小时供冷12kW；不计算动态建筑负荷"},"period":{"start":"2026-01-01T00:00:00+08:00","end":"2026-01-01T03:00:00+08:00"},"systems":{"heating":{"carrier":"electricity","source":"明示供热COP，不含辅助电需求"},"cooling":{"carrier":"electricity","source":"明示供冷COP，不含辅助电需求"},"photovoltaic":{"maximumExportKW":1,"source":"基准无光伏发电，外送限额仅保留同一接入条件"}},"steps":[{"id":"hour-1","start":"2026-01-01T00:00:00+08:00","end":"2026-01-01T01:00:00+08:00","source":"合成均值功率，独立于冷热机的其他电负荷合计1.5kW","heatingDemandKW":8,"coolingDemandKW":0,"heatingPerformanceRatio":2,"coolingPerformanceRatio":2,"performanceSource":"合成基准COP2/2；冷热服务需求与方案相同","electricLoadsKW":{"fans":0.2,"pumps":0.1,"lighting":0.5,"equipment":0.4,"other":0.3},"pvGenerationKW":0,"gridCarbonKgCO2ePerKWh":0.5,"districtHeatCarbonKgCO2ePerKWh":0.2,"carbonFactorSource":"合成电/热因子0.5/0.2；购热因子在本电供热工况未使用，保留同一情景边界"},{"id":"hours-2-3","start":"2026-01-01T01:00:00+08:00","end":"2026-01-01T03:00:00+08:00","source":"合成均值功率；时长2小时，非1小时","heatingDemandKW":0,"coolingDemandKW":12,"heatingPerformanceRatio":2,"coolingPerformanceRatio":2,"performanceSource":"合成基准COP2/2；冷热服务需求与方案相同","electricLoadsKW":{"fans":0.2,"pumps":0.1,"lighting":0.5,"equipment":0.4,"other":0.3},"pvGenerationKW":0,"gridCarbonKgCO2ePerKWh":0.5,"districtHeatCarbonKgCO2ePerKWh":0.2,"carbonFactorSource":"与基准一致的合成因子，不是项目默认值"}]};
const extras=[
 {id:'structure.frame3d.combinations',name:'三维杆系工况、组合与包络',discipline:'structure',description:'对显式节点、材料、截面、荷载和支承实际求解六自由度线弹性杆系。',inputExample:frameExample,inputUnits:frameExample.units,limitations:['仅覆盖线弹性直杆静力分析；板壳、抗震、稳定与完整构件设计需专项计算。'],sources:[]},
 {id:'energy.operational.calculate',name:'分时能源与运营碳',discipline:'energy',description:'按显式时序需求和设备效率计算分项购能、光伏自用及运营碳。',inputExample:energyExample,inputUnits:{energy:'kWh',power:'kW',carbon:'kgCO2e'},limitations:['负荷时序须有来源；局部时间段不自动年化。'],sources:[]},
 {id:'energy.operational.compare',name:'同服务边界能源方案比较',discipline:'energy',description:'核对同服务边界后比较供能、光伏和碳排差异。',inputExample:{baseline:baselineExample,design:energyExample},inputUnits:{energy:'kWh',carbon:'kgCO2e',reduction:'1'},limitations:['仅允许相同热服务、辅助用电需求、时段及碳因子；不替代全年建筑能耗模拟。'],sources:[]},
 ...listDesignCalculators().map(t=>({...t,discipline:t.id.startsWith('hvac.')?'hvac':t.id.startsWith('electrical.')?'electrical':'plumbing'})),
];
export function listNewProfessionalTools(){return clone([...listArchitecturalDesignTools(),...listStructuralDesignTools(),...listMepSystemDesignTools(),...listReinforcementDesignTools(),...listStructuralAdvancedTools(),...listPlaneStressTools(),...listPlateProductionTools(),...listCoupledProductionTools(),...listMultiSurfaceBimTools(),...listFootingRcProductionTools(),...listMepAdvancedTools(),...listGravityDrainageProductionTools(),...listFanTreeProductionTools(),...listRoomFanProductionTools(),...listRoomAirSystemProductionTools(),...listRoomMepProductionTools(),...listCrossServiceProductionTools(),...listRadialLoadProductionTools(),...listTankPumpProductionTools(),...listParallelPumpProductionTools(),...listCeilingOpeningProductionTools(),...listMixedMaintenanceTools(),...listFinishVariationProductionTools(),...listFinishBudgetProductionTools(),...listBuildingThermalTools(),...listMappedPipeProductionTools()]);}
export function listProductionTools(){return clone([...listNewProfessionalTools(),...extras]);}
const extraOutputUnits={
 'hvac.ventilation-demand':{'results.results.outdoorAirLS':'L/s','results.results.outdoorAirM3S':'m³/s','results.results.outdoorAirM3H':'m³/h'},
 'hvac.sensible-room-balance':Object.fromEntries(['netSensibleW','sensibleRemovalRequiredW','sensibleAdditionRequiredW','envelopeSensibleW','solarSensibleW','internalSensibleW'].map(k=>['results.results.'+k,'W'])),
 'plumbing.rational-rainwater':{'results.results.dischargeM3S':'m³/s','results.results.dischargeLS':'L/s','results.results.dischargeM3H':'m³/h','results.results.areaM2':'m²'},
 'plumbing.pump-input-power':{'results.results.electricalInputPowerW':'W','results.results.electricalInputPowerKW':'kW','results.results.hydraulicPowerW':'W','results.results.combinedEfficiency':'1'},
 'electrical.load-and-drop':{'results.results.currentA':'A','results.results.approximateVoltageDropV':'V','results.results.approximateVoltageDropPercent':'%','results.results.realPowerW':'W','results.results.apparentPowerVA':'VA','results.results.reactivePowerVar':'var'},
};
export function productionOutputUnit(toolId,path){
 const descriptor=listProductionTools().find(t=>t.id===toolId),mapping={...(extraOutputUnits[toolId]??{}),...(descriptor?.outputUnits??{})};
 if(toolId==='structure.frame3d.combinations'){
  const p=path.join('.');if(/^results\.(loadCases|combinations)\.\d+\.(maxNodalDisplacement|maxSampledDisplacement)$/.test(p))return 'm';
  if(/^results\.(loadCases|combinations)\.\d+\.nodes\.\d+\.displacement\.[012]$/.test(p))return 'm';
  if(/^results\.(loadCases|combinations)\.\d+\.members\.\d+\.sectionForceExtrema\.(N|Vy|Vz)\.(min|max)\.value$/.test(p))return 'N';
  if(/^results\.(loadCases|combinations)\.\d+\.members\.\d+\.sectionForceExtrema\.(T|My|Mz)\.(min|max)\.value$/.test(p))return 'N·m';
 }
 if(toolId==='energy.operational.calculate'&&path.length===4&&path[0]==='results'&&path[1]==='results'&&path[2]==='totals'){
  const key=path[3];if(['gridImportKWh','electricDemandKWh','pvAvailableKWh','pvSelfUseKWh','pvExportKWh','pvCurtailedKWh','districtHeatImportKWh','deliveredHeatingKWh','deliveredCoolingKWh','grossPurchasedFinalEnergyKWh'].includes(key))return 'kWh';if(['operationalKgCO2e','gridElectricityKgCO2e','districtHeatKgCO2e'].includes(key))return 'kgCO2e';
 }
 for(const [pattern,unit] of Object.entries(mapping)){const p=pattern.split('.');if(p.length===path.length&&p.every((v,i)=>v===path[i]||v==='*'&&/^(0|[1-9]\d*)$/.test(path[i])))return unit;}return null;
}
const extraInputUnits={
 'interiors.finishes':{
  'horizontalFinish.selections.0.floor.offsetM':'m',
  'horizontalFinish.selections.0.floor.elevationSource':'text',
  'horizontalFinish.selections.0.floor.measurementSource':'text',
  'horizontalFinish.selections.0.floor.finishSource':'text',
  'horizontalFinish.selections.0.floor.exclusions':'json',
  'horizontalFinish.selections.0.ceiling.offsetM':'m',
  'horizontalFinish.selections.0.ceiling.elevationSource':'text',
  'horizontalFinish.selections.0.ceiling.measurementSource':'text',
  'horizontalFinish.selections.0.ceiling.finishSource':'text',
  'horizontalFinish.selections.0.ceiling.exclusions':'json',
  'horizontalFinish.selections.0.requiredClearHeightM':'m',
  'horizontalFinish.selections.0.clearHeightSource':'text',
 },
 'structure.frame3d.combinations':{'model':'frame3d-model','nodes.*.position.*':'m','materials.*.E':'Pa','materials.*.G':'Pa','materials.*.density':'kg/m³','sections.*.A':'m²','sections.*.Iy':'m⁴','sections.*.Iz':'m⁴','sections.*.J':'m⁴','loadCases.*.nodalLoads.*.forces.*':'N','loadCases.*.nodalLoads.*.moments.*':'N·m'},
 'hvac.ventilation-demand':{occupants:'人',areaM2:'m²',personRateLSPerPerson:'L/(s·人)',areaRateLSPerM2:'L/(s·m²)',personRateSource:'text',areaRateSource:'text',combination:'text'},
 'hvac.sensible-room-balance':{indoorTemperatureC:'°C',envelope:'json',gains:'json',outdoorAir:'json','envelope.*.areaM2':'m²','envelope.*.uValueWPerM2K':'W/(m²·K)','envelope.*.adjacentTemperatureC':'°C','gains.*.sensibleW':'W','outdoorAir.flowM3S':'m³/s','outdoorAir.temperatureC':'°C','outdoorAir.densityKgM3':'kg/m³','outdoorAir.specificHeatJPerKgK':'J/(kg·K)'},
 'plumbing.gravity-drainage.bim':{direction:'text',geometrySource:'text',serviceSource:'text',demandSource:'text',roughnessSource:'text',fillLimitSource:'text'},
 'plumbing.rational-rainwater':{intensityMmPerHour:'mm/h','catchments.*.areaM2':'m²','catchments.*.runoffCoefficient':'1'},
 'plumbing.pump-input-power':{flowM3S:'m³/s',totalHeadM:'m',densityKgM3:'kg/m³',gravityMS2:'m/s²',pumpEfficiency:'1',motorEfficiency:'1',driveEfficiency:'1'},
 'electrical.load-and-drop':{voltageV:'V','loads.*.installedRealPowerW':'W','loads.*.demandFactor':'1','loads.*.powerFactor':'1','branch.oneWayResistanceOhm':'Ω','branch.oneWayReactanceOhm':'Ω'},
};
export function productionInputUnit(toolId,path){
 const descriptor=listProductionTools().find(t=>t.id===toolId),mapping={...(extraInputUnits[toolId]??{}),...(descriptor?.inputPathUnits??{})};
 if(toolId==='energy.operational.calculate'){
  if(path.join('.')==='boundary.floorAreaM2')return 'm²';
  if(path.length===3&&path[0]==='steps'&&/^(0|[1-9]\d*)$/.test(path[1])){if(['heatingDemandKW','coolingDemandKW','pvGenerationKW'].includes(path[2]))return 'kW';if(['heatingPerformanceRatio','coolingPerformanceRatio'].includes(path[2]))return '1';if(['gridCarbonKgCO2ePerKWh','districtHeatCarbonKgCO2ePerKWh'].includes(path[2]))return 'kgCO2e/kWh';}
 }
 for(const [pattern,unit] of Object.entries(mapping)){const p=pattern.split('.');if(p.length===path.length&&p.every((v,i)=>v===path[i]||v==='*'&&/^(0|[1-9]\d*)$/.test(path[i])))return unit;}return null;
}
function scalarRows(value,prefix='',out=[]){for(const [key,item] of Object.entries(value??{})){const p=prefix?prefix+'.'+key:key;if(typeof item==='number'||typeof item==='boolean'||item===null)out.push({metric:p,value:item,unit:'见计算定义'});else if(item&&typeof item==='object'&&!Array.isArray(item)&&p.split('.').length<5)scalarRows(item,p,out);}return out;}
export async function runProductionTool(toolId,input){
 checkJSON(input);let result;
 if(listStructuralDesignTools().some(t=>t.id===toolId))result=await runStructuralDesignTool(toolId,input);
 else if(listReinforcementDesignTools().some(t=>t.id===toolId))result=await runReinforcementDesignTool(toolId,input);
 else if(listStructuralAdvancedTools().some(t=>t.id===toolId))result=await runStructuralAdvancedTool(toolId,input);
 else if(listPlaneStressTools().some(t=>t.id===toolId))result=await runPlaneStressTool(toolId,input);
 else if(listPlateProductionTools().some(t=>t.id===toolId))result=await runPlateProductionTool(toolId,input);
 else if(listFootingRcProductionTools().some(t=>t.id===toolId))result=await runFootingRcProductionTool(toolId,input);
 else if(toolId===MULTI_SURFACE_BIM_TOOL)result=await runMultiSurfaceBimTool(toolId,input);
 else if(listCoupledProductionTools().some(t=>t.id===toolId))result=await runCoupledProductionTool(toolId,input);
 else if(listFinishBudgetProductionTools().some(t=>t.id===toolId))result=await runFinishBudgetProductionTool(toolId,input);
 else if(listFinishVariationProductionTools().some(t=>t.id===toolId))result=await runFinishVariationProductionTool(toolId,input);
 else if(toolId===MIXED_MAINTENANCE_TOOL)result=await runMixedMaintenanceTool(toolId,input);
 else if(listCeilingOpeningProductionTools().some(t=>t.id===toolId))result=await runCeilingOpeningProductionTool(toolId,input);
 else if(listParallelPumpProductionTools().some(t=>t.id===toolId))result=await runParallelPumpProductionTool(toolId,input);
 else if(listTankPumpProductionTools().some(t=>t.id===toolId))result=await runTankPumpProductionTool(toolId,input);
 else if(listFanTreeProductionTools().some(t=>t.id===toolId))result=await runFanTreeProductionTool(toolId,input);
 else if(listRoomFanProductionTools().some(t=>t.id===toolId))result=await runRoomFanProductionTool(toolId,input);
 else if(listCrossServiceProductionTools().some(t=>t.id===toolId))result=await runCrossServiceProductionTool(toolId,input);
 else if(toolId===ROOM_MEP_TOOL)result=await runRoomMepProductionTool(toolId,input);
 else if(listRoomAirSystemProductionTools().some(t=>t.id===toolId))result=await runRoomAirSystemProductionTool(toolId,input);
 else if(listRadialLoadProductionTools().some(t=>t.id===toolId))result=await runRadialLoadProductionTool(toolId,input);
 else if(toolId===MAPPED_PIPE_TOOL)result=await runMappedPipeProductionTool(toolId,input);
 else if(listGravityDrainageProductionTools().some(t=>t.id===toolId))result=await runGravityDrainageProductionTool(toolId,input);
 else if(listMepAdvancedTools().some(t=>t.id===toolId))result=await runMepAdvancedTool(toolId,input);
 else if(listBuildingThermalTools().some(t=>t.id===toolId))result=await runBuildingThermalTool(toolId,input);
 else if(listMepSystemDesignTools().some(t=>t.id===toolId))result=await runMepSystemDesignTool(toolId,input);
 else if(toolId==='interiors.finishes'&&Object.hasOwn(input,'horizontalFinish'))result=await runHorizontalFinishProduction(input);
 else if(listArchitecturalDesignTools().some(t=>t.id===toolId))result=await runArchitecturalDesignTool(toolId,input);
 else if(toolId==='structure.frame3d.combinations'){
  if(Object.hasOwn(input,'model'))plain(input,['model','options'],'杆系模型包装');
  const r=runFrame3DLoadCombinations(input.model??input,input.model?input.options??{}:{}),cases=[...r.loadCases,...r.combinations];
  result={toolId,status:r.converged?'calculated':'failed',results:r,tables:[
   {id:'frame-displacement',title:'三维杆系节点位移',columns:[{key:'caseId',label:'工况 / 组合'},{key:'nodeId',label:'节点'},{key:'ux',label:'X位移',unit:'m'},{key:'uy',label:'Y位移',unit:'m'},{key:'uz',label:'Z位移',unit:'m'}],rows:cases.flatMap(c=>c.nodes.map(n=>({caseId:c.selection.id,nodeId:n.id,ux:n.displacement[0],uy:n.displacement[1],uz:n.displacement[2]})))},
   {id:'frame-extrema',title:'杆件截面内力极值',columns:[{key:'caseId',label:'工况 / 组合'},{key:'memberId',label:'杆件'},{key:'component',label:'分量'},{key:'min',label:'最小值'},{key:'max',label:'最大值'},{key:'unit',label:'单位'}],rows:cases.flatMap(c=>c.members.flatMap(m=>Object.entries(m.sectionForceExtrema).map(([key,v])=>({caseId:c.selection.id,memberId:m.id,component:key,min:v.min.value,max:v.max.value,unit:['N','Vy','Vz'].includes(key)?'N':'N·m'}))))}
  ],diagrams:[],issues:cases.flatMap(c=>(c.diagnostics??[]).map((message,i)=>({id:c.selection.id+'-diagnostic-'+i,severity:'warning',message,caseId:c.selection.id}))),limitations:r.limitations};
 }else if(toolId==='energy.operational.calculate'||toolId==='energy.operational.compare'){
  const r=toolId.endsWith('compare')?compareOperationalEnergy(input.baseline,input.design):calculateOperationalEnergy(input);
  const values=toolId.endsWith('compare')?r.metrics:r.results;
  result={toolId,status:'calculated',results:r,tables:[{id:'energy-results',title:'分时能源与运营碳计算结果',columns:[{key:'metric',label:'计算字段'},{key:'value',label:'结果'},{key:'unit',label:'单位说明'}],rows:scalarRows(values)}],diagrams:[],issues:[],limitations:r.limitations??[]};
 }else if(extras.some(t=>t.id===toolId)){
  const r=runDesignCalculation(toolId,input);result={toolId,status:'calculated',results:r,tables:[{id:'calculation-results',title:listProductionTools().find(t=>t.id===toolId).name,columns:[{key:'metric',label:'计算字段'},{key:'value',label:'结果'},{key:'unit',label:'单位说明'}],rows:scalarRows(r.results)}],diagrams:[],issues:[],limitations:r.limitations??[]};
 }else throw new RangeError('未实现的专业工具 '+toolId);
 checkJSON(result,{maxBytes:64*1024*1024});return {...result,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
export function productionCalculationBook(toolId,input,result,{taskId,inputSHA256,resultSHA256,createdAt,dataFiles=null}){
 if(toolId==='structure.frame3d.combinations'||toolId.startsWith('energy.operational.')){
  const book=toolId==='structure.frame3d.combinations'?exportFrame3DCalculationHTML(input.model??input,input.model?input.options??{}:{}):exportOperationalEnergyHTML(input);
  const identity='<p>任务 '+escapeHTML(taskId)+' · '+escapeHTML(createdAt)+'</p><p>输入 SHA-256：'+escapeHTML(inputSHA256)+'</p><p>成果 SHA-256：'+escapeHTML(resultSHA256)+'</p>';
  if(!book.includes('<body>'))throw new Error('专用计算书缺少正文，不能绑定输入摘要');
  return book.replace('<body>',()=>'<body>'+identity);
 }
 const descriptor=listProductionTools().find(t=>t.id===toolId),esc=escapeHTML;
 const largeData=dataFiles&&new TextEncoder().encode(JSON.stringify(input)+JSON.stringify(result.results)).length>1024*1024;
 if(dataFiles&&Object.values(dataFiles).some(p=>!['resolved-input.json','execution.json','tables-index.json'].includes(p)))throw new TypeError('计算书数据链接必须指向同任务的完整交付数据');
 const dataSection=largeData?'<h2>完整数据与来源摘要</h2><p>本次完整输入、输出和逐行表格随计算书同包交付。下列相对链接需要解压整个交付包后打开；数据没有截断或抽样。</p><ul><li><a href="'+esc(dataFiles.input)+'">完整计算输入</a></li><li><a href="'+esc(dataFiles.execution)+'">完整执行、输出、诊断和成果摘要</a></li><li><a href="'+esc(dataFiles.tables)+'">全部 CSV 明细及表索引</a></li></ul><p>本次成果 SHA-256：'+esc(resultSHA256??'见完整执行记录')+'</p>':'<h2>完整计算输入</h2><pre>'+esc(JSON.stringify(input,null,2))+'</pre><h2>完整计算输出</h2><pre>'+esc(JSON.stringify(result.results,null,2))+'</pre>';

 const tables=(result.tables??[]).map(t=>'<h2>'+esc(t.title)+'</h2><table><thead><tr>'+t.columns.map(c=>'<th>'+esc(c.label)+(c.unit?' / '+esc(c.unit):'')+'</th>').join('')+'</tr></thead><tbody>'+t.rows.map(r=>'<tr>'+t.columns.map(c=>'<td>'+esc(typeof r[c.key]==='object'?JSON.stringify(r[c.key]):r[c.key])+'</td>').join('')+'</tr>').join('')+'</tbody></table>').join('');
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+esc(descriptor?.name??toolId)+'</title><style>body{font:14px/1.65 system-ui,sans-serif;max-width:1100px;margin:32px auto;padding:20px;color:#203a30}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #bccdc5;padding:6px;overflow-wrap:anywhere;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f2f6f3;padding:12px}a{color:#176b53}@media print{body{font-size:9pt;margin:0}tr{break-inside:avoid}h2{break-after:avoid}}</style><h1>'+esc(descriptor?.name??toolId)+'</h1><p>任务 '+esc(taskId)+' · '+esc(createdAt)+'</p><p>输入 SHA-256：'+esc(inputSHA256)+'</p><p>成果 SHA-256：'+esc(resultSHA256)+'</p><p>本书覆盖下列输入、公式范围与本次实际执行结果，工程签审仍独立记录。</p>'+tables+'<h2>问题与适用范围</h2><pre>'+esc(JSON.stringify({issues:result.issues??[],limitations:result.limitations??descriptor?.limitations??[]},null,2))+'</pre><h2>方法来源</h2><ul>'+(descriptor?.sources??[]).map(s=>'<li>'+esc(s.title??s.name??'方法资料')+' '+esc(s.url??s)+'</li>').join('')+'</ul>'+dataSection+'</html>';
}
