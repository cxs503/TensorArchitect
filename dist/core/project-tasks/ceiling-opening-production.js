/** Current-project adapter for the independently verified ceiling/equipment review. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {checkJSON,plain,hashJSON} from '../production-data.js';
import {checkCeilingOpeningEquipment} from '../mep-layout/ceiling-opening-equipment.js';
import {createCeilingPlanDXF} from '../mep-layout/ceiling-plan-dxf.js';
export const CEILING_OPENING_TOOL='interiors.ceiling-opening-equipment.bim';
const example={project:null,finishOptions:{expectedProjectSHA256:null,expectedRevision:null,currency:null,selections:[]},pairs:[]};
const limitations=['仅当前已选矩形基础房间、显式矩形吊顶开孔与同层机电设备外包盒的零厚度平面协调。','不推定开孔、设备安装厚度、检修净空、防火封堵、支吊架、材料或规范要求；未选空间和设备不属于本次验收。','计算书、表格和投影为待审协调证据，非施工节点或施工批准。'];
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export function listCeilingOpeningProductionTools(){return [{id:CEILING_OPENING_TOOL,name:'当前 BIM 吊顶开孔与机电设备协调',discipline:'interiors',description:'绑定明确房间、开孔、设备及当前模型摘要，复用已验证的几何校核，输出同任务计算书、问题表、真实投影及1:1毫米制模型空间DXF。',inputExample:example,inputUnits:{length:'m'},inputPathUnits:{'pairs.*.requiredEdgeGapM':'m'},limitations,sources:[]}];}
export function ceilingOpeningRefs(raw){return {spaceIds:Array.isArray(raw.finishOptions?.selections)?raw.finishOptions.selections.map(s=>s?.spaceId):[],objectIds:Array.isArray(raw.pairs)?raw.pairs.map(p=>p?.equipmentId):[]};}
const outline=vertices=>vertices.map((p,i)=>({a:p.slice(0,2),b:vertices[(i+1)%vertices.length].slice(0,2)}));
export async function runCeilingOpeningProductionTool(toolId,raw){
 if(toolId!==CEILING_OPENING_TOOL)throw new RangeError('未知吊顶协调工具');
 checkJSON(raw);plain(raw,Object.keys(example),'吊顶协调输入');if(Object.keys(example).some(k=>!Object.hasOwn(raw,k)))throw new TypeError('缺少吊顶协调输入字段');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(project.schemaVersion!==2||projectSHA256!==raw.finishOptions?.expectedProjectSHA256||project.revision!==raw.finishOptions?.expectedRevision)throw new RangeError('当前BIM摘要或修订不符');
 const coordinationInput={project,finishOptions:raw.finishOptions,pairs:raw.pairs};
 const analysis=await checkCeilingOpeningEquipment(coordinationInput);
 const {manifest:ceilingPlan}=await createCeilingPlanDXF({coordinationInput,expectedCoordinationSHA256:await hashJSON(analysis)});
 const refs=ceilingOpeningRefs(raw),levelContext=levelId=>{const level=project.levels.find(l=>l.id===levelId);return {level,building:project.buildings.find(b=>b.id===level.buildingId)};};
 const spaceHashes=await Promise.all(refs.spaceIds.map(async objectId=>{const space=project.spaces.find(s=>s.id===objectId);return {objectId,sha256:await hashJSON({space,...levelContext(space.levelId),assignment:project.bim.assignments.find(a=>a.objectId===objectId)??null})};}));
 const objectHashes=await Promise.all(refs.objectIds.map(async objectId=>{const object=project.bim.elements.find(e=>e.id===objectId);return {objectId,sha256:await hashJSON({object,...levelContext(object.levelId),system:project.bim.systems.find(s=>s.id===object.systemId)})};}));
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,...refs,spaceHashes,objectHashes,geometrySourceVerified:false,engineeringConditionsVerified:false};
 const columns=[col('spaceId','房间'),col('openingId','开孔'),col('equipmentId','设备'),col('status','判定'),col('minimumEdgeGapM','最小净距','m'),col('requiredEdgeGapM','给定净距','m'),col('ceilingElevationM','吊顶标高','m')];
 const tables=[{id:'ceiling-opening-review',title:'吊顶开孔设备协调记录',columns,rows:analysis.checks},{id:'ceiling-unmatched-openings',title:'未匹配开孔',columns:[col('spaceId','房间'),col('openingId','开孔')],rows:analysis.unmatchedOpenings}];
 const diagrams=analysis.checks.map((c,i)=>({id:'ceiling-opening-'+(i+1),title:'吊顶开孔与设备平面 '+(i+1),kind:'geometry',units:'m',lines:[...outline(c.openingWorldVertices),...outline(c.equipmentWorldFootprint)],notes:['开孔 '+c.openingId,'设备 '+c.equipmentId,'房间 '+c.spaceId+'；零厚度吊顶平面，非施工节点。判定 '+c.status+'；最小净距 '+c.minimumEdgeGapM.toFixed(6)+' m。']}));
 const issues=[...analysis.checks.filter(c=>c.status!=='fits-declared-opening').map((c,i)=>({id:'ceiling-conflict-'+(i+1),severity:'error',message:'开孔 '+c.openingId+' 与设备 '+c.equipmentId+' 需要修正或复核：'+c.status})),...analysis.unmatchedOpenings.map((c,i)=>({id:'ceiling-unmatched-'+(i+1),severity:'error',message:'已选房间 '+c.spaceId+' 开孔 '+c.openingId+' 未匹配设备。'}))];
 if(analysis.unselectedBaseSpaces.length)issues.push({id:'ceiling-unselected-spaces',severity:'review',message:'未选房间不在本次协调范围。'});
 return {toolId,discipline:'interiors',version:'1.1.0',status:analysis.scopeClear?'calculated':'requires-correction',results:{analysis,association,ceilingPlan},tables,diagrams,issues,limitations,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}

/** Re-create the specialist DXF from the exact resolved input and the retained task report.
 * The report digest binds every drawing, not just the current model identity. */
export async function ceilingModelspaceDelivery(task){
 if(task.toolId!==CEILING_OPENING_TOOL||!task.result||!task.input)throw new RangeError('缺少吊顶协调执行结果');
 const {analysis,ceilingPlan}=task.result.results;
 const coordinationInput={project:normalizeBuildingProject(task.input.project),finishOptions:task.input.finishOptions,pairs:task.input.pairs};
 const plan=await createCeilingPlanDXF({coordinationInput,expectedCoordinationSHA256:await hashJSON(analysis)});
 if(await hashJSON(plan.manifest)!==await hashJSON(ceilingPlan))throw new RangeError('吊顶模型空间图与本次任务结果不符');
 return plan;
}
