/** Current-project room MEP coverage, not a complete professional design. */
import {normalizeBuildingProject} from '../building-project.js';
import {buildRoomMepCoverage} from '../plumbing/room-mep-coverage.js';
export const ROOM_MEP_TOOL='plumbing.room-mep-coverage.bim';
export function roomMepRefs(raw){
 const p=normalizeBuildingProject(raw.project);
 if(p.schemaVersion!==2)throw new RangeError('Requires current BIM model');
 const active=r=>(p.bim.assignments.find(a=>a.objectId===r.id)?.phase??r.phase)!=='demolished';
 return {spaceIds:[...p.spaces,...(p.bim.authoring?.rooms??[])].filter(active).map(r=>r.id),objectIds:p.bim.elements.filter(active).map(e=>e.id)};
}
const limitations=['只评估明确提交的房间暖通需求、重力排水、消防供水及弱电工况；工况标识不代表同时运行。','普通供配电、全年能碳及未提交服务均不作为已验收。无正式签审。'];
export function listRoomMepProductionTools(){return [{id:ROOM_MEP_TOOL,name:'当前 BIM 全楼房间机电服务覆盖',discipline:'plumbing',description:'复用房间机电实际计算矩阵，输出按工况及楼层的覆盖、缺项和结果。',inputExample:{project:null,expectedProjectSHA256:null,hvacConditions:null,drainage:null,fireConditions:null,networkConditions:null},inputUnits:{length:'m'},limitations,sources:[]}];}
export async function runRoomMepProductionTool(toolId,input){
 if(toolId!==ROOM_MEP_TOOL)throw new RangeError('Unknown room MEP tool');
 const refs=roomMepRefs(input),receipt=await buildRoomMepCoverage(input);
 const cols=[['conditionId','工况'],['spaceId','房间'],['levelId','楼层'],['buildingId','楼栋'],['hvacStatus','暖通状态'],['sensibleW','显热','W'],['requiredFlowM3S','送风量','m³/s'],['drainageStatus','排水状态'],['drainageFlowM3s','排水量','m³/s'],['fireStatus','消防状态'],['powerStatus','普通供配电状态'],['networkStatus','弱电状态'],['energyStatus','能碳状态']].map(([key,label,unit])=>({key,label,...(unit?{unit}:{})}));
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const rows=receipt.conditions.flatMap(c=>c.roomRows.map(r=>Object.fromEntries(cols.map(({key})=>[key,safe(key==='conditionId'?c.conditionId:r[key]??null)]))));
 const issues=receipt.conditions.flatMap((c,i)=>c.coverage.unresolvedSpaceIds.length?[{id:'room-mep-unresolved-'+i,severity:'error',message:c.conditionId+': '+c.coverage.unresolvedSpaceIds.length+' rooms need conditions or correction'}]:[]);
 issues.push({id:'room-mep-incomplete-scope',severity:'error',message:'未完成全部机电专业条件及实际工程校审，不能作为整栋机电通过。'});
 return {toolId,discipline:'plumbing',version:'1.0.0',status:'requires-correction',results:{association:receipt.association,refs,conditions:receipt.conditions,wholeBuildingMEPVerified:false},tables:[{id:'room-mep-coverage',title:'同版全楼房间机电覆盖',columns:cols,rows,drawingPolicy:'report-only',drawingReason:'房间覆盖表不是施工图'}],diagrams:[],issues,limitations:[...limitations,...receipt.limitations],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
