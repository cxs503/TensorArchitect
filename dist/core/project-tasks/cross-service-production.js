/** Integrate the existing conservative cross-service envelope into current BIM production. */
import {buildCrossServiceCoordination,buildCrossServiceReviewFiles} from '../hvac/cross-service-envelope.js';
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {hashJSON,sha256} from '../production-data.js';
export const CROSS_SERVICE_TOOL='hvac.cross-service-envelope.bim';
const example={project:null,expectedProjectSHA256:null,allowances:[]};
const categories=new Set(['duct','pipe','cabletray']);
const limits=['仅当前 BIM 的非拆除直线风管、水管、桥架，按同楼栋不同类别的保守外包络筛查；不代表精确碰撞或安装净距。','径向增量与来源必须显式确认；缺失、失效、非法或几何未支持均不作为通过。','未配对对象、潜在接触、构件与支吊架等未覆盖范围须另行复核。'];
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export function crossServiceObjectIds(project){return (project?.bim?.elements??[]).filter(e=>categories.has(e.category)&&e.phase!=='demolished').map(e=>e.id);}
export function listCrossServiceProductionTools(){return [{id:CROSS_SERVICE_TOOL,name:'当前 BIM 风水电管线外包络协调',discipline:'hvac',description:'复用当前工程全部在用直线风管、水管、桥架；显示逐对象当前条件摘要、缺项及保守冲突，形成同任务校审表和参考图。',inputExample:example,inputUnits:{length:'m'},inputPathUnits:{'allowances.*.radialAllowanceM':'m'},limitations:limits,sources:[]}];}
export async function runCrossServiceProductionTool(toolId,raw){
 if(toolId!==CROSS_SERVICE_TOOL)throw new RangeError('未知管线协调工具');
 const project=normalizeBuildingProject(raw.project);
 if(project.schemaVersion!==2||!crossServiceObjectIds(project).length)throw new RangeError('缺少当前实体 BIM 管线');
 const analysis=await buildCrossServiceCoordination(raw);
 const issues=[];
 for(const o of analysis.objects)if(o.allowanceStatus!=='explicit'||o.boundKind!=='outer-conservative')issues.push({id:'service-condition-'+issues.length,severity:'error',message:o.objectId+'：'+o.allowanceStatus+' / '+o.boundKind+'；请按当前对象摘要核对条件来源。'});
 for(const [id,count] of [['potential',analysis.coverage.potentialPairs],['geometry',analysis.coverage.blockedGeometry],['allowance',analysis.coverage.unconfirmedAllowancePairs],['unpaired',analysis.coverage.unpairedObjectIds.length]])if(count)issues.push({id:'service-'+id,severity:'error',message:'管线协调 '+id+' '+count+' 项待复核。'});
 const exportPlan=await buildCrossServiceReviewFiles(raw,analysis);
 const plan={index:exportPlan.index,files:await Promise.all(exportPlan.files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
 const table=(id,title,columns,rows)=>({id,title,columns,rows:rows.map(r=>Object.fromEntries(columns.map(c=>[c.key,safe(r[c.key])]))),drawingPolicy:'report-only',drawingReason:'完整明细与原生毫米制参考图同任务交付，不将全量对象表伪装成施工图。'});
 const tables=[table('cross-service-objects','逐对象当前条件及补录凭据',[col('objectId','对象'),col('levelId','楼层'),col('buildingId','楼栋'),col('systemId','系统'),col('category','类别'),col('allowanceStatus','条件状态'),col('currentObjectContextSHA256','当前摘要'),col('objectContextSHA256','提交摘要'),col('radialAllowanceM','外包络增量','m'),col('source','来源'),col('boundKind','包络'),col('geometryReason','几何缺项')],analysis.objects),table('cross-service-pairs','保守外包络对照',[col('aId','对象 A'),col('bId','对象 B'),col('aLevelId','楼层 A'),col('bLevelId','楼层 B'),col('status','状态'),col('overlapM','最小轴有符号重叠','m'),col('allowancesConfirmed','条件明确')],analysis.pairs)];
 // One bounded summary sheet enters the existing production CAD index.
 tables.push({id:'cross-service-summary',title:'风水电管线协调覆盖与待复核',columns:[col('metric','项目'),col('value','数量')],rows:Object.entries(analysis.coverage).filter(([,v])=>typeof v==='number').map(([metric,value])=>({metric,value}))});
 return {toolId,discipline:'hvac',version:'1.0.0',status:issues.length?'requires-correction':'calculated',results:{analysis,association:{projectSHA256:analysis.association.projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,objectIds:crossServiceObjectIds(project),engineeringConditionsVerified:false},plan},tables,diagrams:[],issues,limitations:[...limits,...analysis.limitations],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
export async function crossServiceModelspaceDelivery(task){
 if(task.toolId!==CROSS_SERVICE_TOOL||!task.input||!task.result)throw new RangeError('缺少本次管线协调结果');
 const {analysis,plan}=task.result.results,receipt=await buildCrossServiceReviewFiles(task.input,analysis);
 const current={index:receipt.index,files:await Promise.all(receipt.files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
 if(await hashJSON(plan)!==await hashJSON(current))throw new RangeError('管线参考图与当前结果不符');
 return {files:receipt.files,manifest:{...current,association:analysis.association,engineeringApproved:false,readyForConstruction:false}};
}
