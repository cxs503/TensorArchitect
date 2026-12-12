/** Source-bound material-option screening, with the existing geometric clearance gate. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {checkJSON,plain,id,hashJSON} from '../production-data.js';
import {compareFinishBudgetOptions} from '../cost/finish-budget-options.js';
import {measureHorizontalFinishMaterialTakeoff} from '../cost/horizontal-finish-material-takeoff.js';
export const FINISH_BUDGET_TOOL='interiors.finish-budget-options.bim';
const example={project:null,expectedProjectSHA256:null,budget:null,referenceId:null,options:[],selectedOptionId:null};
const limitations=['仅同一当前BIM矩形房间的地面、吊顶材料费及声明的净高目标；不含全专业预算。','净高按已声明完成面标高计算，边界须复核；不代表实际净高、材料性能、消防、设备检修或规范通过。','显式选择方案，未知报价或所选方案超限、临界值、净高不满足均阻断下游；不自动推荐材料。'];
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export function listFinishBudgetProductionTools(){return [{id:FINISH_BUDGET_TOOL,name:'当前 BIM 装修材料方案预算与净高校核',discipline:'interiors',description:'同一模型、几何、层厚及报价基准下比较材料方案，显式选择并联合检查材料限额与净高目标。',inputExample:example,inputUnits:{length:'m',volume:'m³'},limitations,sources:[]}];}
export function finishBudgetSpaceIds(raw){const first=raw.options?.[0]?.options?.selections;return Array.isArray(first)?first.map(s=>s?.spaceId):[];}
export async function runFinishBudgetProductionTool(toolId,raw){
 if(toolId!==FINISH_BUDGET_TOOL)throw new RangeError('未知装修预算工具');
 checkJSON(raw);plain(raw,Object.keys(example),'装修预算输入');
 if(Object.keys(example).some(k=>!Object.hasOwn(raw,k)))throw new TypeError('缺少装修预算输入字段');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(project.schemaVersion!==2||projectSHA256!==raw.expectedProjectSHA256)throw new RangeError('当前完整BIM摘要不符');
 const selectedOptionId=id(raw.selectedOptionId,'选择方案');if(selectedOptionId!==raw.selectedOptionId)throw new RangeError('非规范方案ID');
 const {selectedOptionId:_,...input}=raw;
 const analysis=await compareFinishBudgetOptions({...input,project});
 const selected=analysis.options.find(o=>o.id===selectedOptionId);if(!selected)throw new RangeError('所选方案不存在');
 // The specialist comparator deliberately retains only cost; replay the selected
 // exact options using its existing source-bound takeoff to recover clearance.
 const declared=raw.options.find(o=>o.id===selectedOptionId);
 const replay=await measureHorizontalFinishMaterialTakeoff(project,declared.options);
 if(replay.optionsSHA256!==selected.optionsSHA256||replay.selectedMaterialTotal!==selected.selectedMaterialTotal)throw new RangeError('同方案复算不一致');
 const clearance=replay.geometry.map(({spaceId,levelId,clearHeightM,requiredClearHeightM,clearHeightSource,marginM,heightStatus})=>({spaceId,levelId,clearHeightM,requiredClearHeightM,clearHeightSource,marginM,heightStatus}));
 const spaceIds=finishBudgetSpaceIds(raw);
 const spaceHashes=await Promise.all(spaceIds.map(async objectId=>{const space=project.spaces.find(s=>s.id===objectId),level=project.levels.find(l=>l.id===space.levelId);return {objectId,sha256:await hashJSON({space,level,building:project.buildings.find(b=>b.id===level.buildingId),assignment:project.bim.assignments.find(a=>a.objectId===objectId)??null})};}));
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,spaceIds,spaceHashes,selectedOptionId,selectedOptionsSHA256:selected.optionsSHA256,sourceEvidenceVerified:false,engineeringConditionsVerified:false};
 const issues=[];if(!analysis.allOptionsPriced)issues.push({id:'unpriced-options',severity:'error',message:'存在未计价方案，完整比较待补。'});
 if(selected.status!=='within-material-cap')issues.push({id:'selected-cap',severity:'error',message:'所选方案材料限额未通过：'+selected.status});
 for(const h of clearance)if(h.heightStatus!=='above-target')issues.push({id:'clear-height-'+h.spaceId,severity:'error',message:'房间 '+h.spaceId+' 净高目标未通过：'+h.heightStatus});
 const currency=analysis.budget.currency;
 const tables=[{id:'finish-budget-options',title:'材料方案限额比较（非全项目预算）',columns:[col('id','方案'),col('selected','选中'),col('selectedMaterialTotal','材料费',currency),col('knownSubtotal','已计价',currency),col('remainingMaterialCap','剩余额度',currency),col('deltaFromReference','相对基准',currency),col('status','限额状态')],rows:analysis.options.map(o=>({...o,selected:o.id===selectedOptionId}))},{id:'finish-budget-clearance',title:'声明完成面净高联合校核',columns:[col('spaceId','房间'),col('clearHeightM','实际计算净高','m'),col('requiredClearHeightM','目标','m'),col('marginM','差值','m'),col('heightStatus','状态'),col('clearHeightSource','目标来源')],rows:clearance},{id:'finish-budget-materials',title:'各方案材料明细及报价来源',drawingPolicy:'report-only',drawingReason:'完整材料量价表，不生成虚构施工节点。',columns:[col('optionId','方案'),col('spaceId','房间'),col('surface','面'),col('id','层'),col('materialId','材料'),col('procurementVolumeM3','订货量','m³'),col('rate','报价来源'),col('amount','金额',currency)],rows:analysis.options.flatMap(o=>o.lines.map(l=>({...l,optionId:o.id})))}];
 return {toolId,discipline:'interiors',version:'1.0.0',status:issues.length?'requires-correction':'calculated',results:{analysis,association,clearance,selectedOptionId,selectedMaterialCapPassed:selected.status==='within-material-cap',clearancePassed:clearance.every(h=>h.heightStatus==='above-target')},tables,diagrams:[],issues,limitations,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
