/** Preview, merge and reverse engineering input without discarding its source. */
import {createDesignProduction,createProductionTask,normalizeDesignProduction,listProductionTools} from '../design-production.js';
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {ENGINEERING_DISCIPLINES} from '../engineering-delivery.js';
import {checkJSON,clone,text,id,hashJSON,sha256,validTime} from '../production-data.js';
import {ENGINEERING_IMPORT_FORMAT,readEngineeringSource,verifyEngineeringImports} from './engineering-evidence.js';

const withoutHistory=workspace=>{const value=clone(workspace);delete value.engineeringImports;return value;};
const content=workspace=>{const value=withoutHistory(workspace);delete value.revision;return value;};
function unknownFields(object,allowed,path,retained){
 if(!object||typeof object!=='object'||Array.isArray(object))return 0;
 let count=0;for(const key of Object.keys(object))if(!allowed.includes(key)){retained.push({path:path+'/'+key.replace(/~/g,'~0').replace(/\//g,'~1'),reason:'此字段未映射，原值完整保留在原始工程文件中。'});count++;}return count;
}
function unusedId(preferred,existing){let result=preferred,n=2;while(existing.has(result))result=preferred+'-'+n++;existing.add(result);return result;}

/** Preserve the exact hash-bound platform envelope, not merely its UI payload. */
export async function engineeringProjectSnapshotSource(record){
 checkJSON(record);
 if(record?.format!=='tensorarchitect-platform-workspace'||record.schemaVersion!==1||record.kind!=='engineering')throw new TypeError('当前项目工程快照格式不支持');
 const {sha256:expected,bytes,replayed,...snapshot}=record,sourceText=JSON.stringify(snapshot);
 if(await sha256(sourceText)!==expected)throw new TypeError('已保存工程快照摘要不匹配');
 readEngineeringSource(sourceText);
 return {sourceText,sourceName:'本项目工程保存快照 第 '+record.revision+' 版',sourceReference:{kind:'project-snapshot',projectId:record.projectId,revision:record.revision,sha256:expected}};
}

export async function previewEngineeringMigration(sourceText,{target=createDesignProduction(),sourceName='engineering-workspace.json',sourceReference=null,createdAt=new Date().toISOString()}={}){
 const source=readEngineeringSource(sourceText),before=normalizeDesignProduction(target),sourceSHA256=await sha256(sourceText),targetSHA256=await hashJSON(before);
 await verifyEngineeringImports(before.engineeringImports??[]);
 const previous=(before.engineeringImports??[]).find(record=>record.sourceSHA256===sourceSHA256&&record.status==='active');
 if(previous)return {format:'tensorarchitect-engineering-migration-preview',schemaVersion:1,status:'already-imported',targetSHA256,sourceSHA256,record:clone(previous),workspace:clone(before),errors:[]};
 sourceName=text(sourceName,'原文件名称',500);createdAt=validTime(createdAt);
 const retained=[],notes=['完整来源文本、资料档案、数值检查与未知字段保留；旧计算、旧确认和旧校审不转为当前成果。','原档案内的附件引用不代表附件字节已接收，需在项目资料中继续核对。'],errors=[],next=clone(before),design=source.design,envelope=JSON.parse(sourceText),session=envelope.format==='tensorarchitect-platform-workspace'?envelope.payload:envelope;
 if(sourceReference){if(sourceReference.sha256!==sourceSHA256)throw new TypeError('已保存工程快照摘要不匹配');notes.push('来源为统一项目 '+sourceReference.projectId+' 已保存的工程快照第 '+sourceReference.revision+' 版，不是原始上传文件。');}
 if(session.format==='tensorarchitect-engineering-ui-session'){
  const prefix=envelope===session?'':'/payload';
  unknownFields(session,['format','schemaVersion','workspace','draft','synthetic'],prefix,retained);
  if(session.draft!==undefined)retained.push({path:prefix+'/draft',reason:'完整编辑草稿保留在来源快照中；未应用或无效的草稿不作为可执行输入。报告中 /design 和 /dossier 路径相对于快照的 workspace。'});
 }
 unknownFields(source,['format','schemaVersion','name','project','dossier','design'],'',retained);
 if(!design||typeof design!=='object'||Array.isArray(design)||!Array.isArray(design.jobs))errors.push('旧工作区缺少可读取的 design.jobs；未改变当前工作区。');
 const unknownDesign=unknownFields(design,['id','revision','projectKey','basis','requiredDisciplines','jobs','numericChecks'],'/design',retained);
 unknownFields(design?.basis,['status','source','confirmedBy'],'/design/basis',retained);
 if(source.dossier!=null)retained.push({path:'/dossier',reason:'完整资料档案及其中全部扩展字段保留，供当前项目查看与下载；附件原件未因此自动接收。'});
 if(design?.numericChecks!==undefined)retained.push({path:'/design/numericChecks',reason:'完整数值检查及其标准来源保留，尚未映射并执行于当前生产结果。'});
 if(design?.basis?.confirmedBy)retained.push({path:'/design/basis/confirmedBy',reason:'旧确认人及确认状态保留为历史依据，新任务依据恢复为暂定。'});
 let projectAction='no-model';
 if(source.project!=null){
  try{const project=normalizeBuildingProject(source.project);if(next.project===null){next.project=project;projectAction='adopted';}
   else if(buildingProjectKey(next.project)===buildingProjectKey(project))projectAction='same-model';
   else {projectAction='retained-target';retained.push({path:'/project',reason:'目标项目已有其他模型，保留目标模型；旧任务继续绑定其原模型版本并显示待重绑。'});}}
  catch(error){projectAction='unsupported-model';retained.push({path:'/project',reason:'模型不能直接映射，原模型完整保留；'+error.message});}
 }
 const validDisciplines=new Set(ENGINEERING_DISCIPLINES.map(row=>row.id));
 if(Array.isArray(design?.requiredDisciplines))for(const discipline of design.requiredDisciplines){if(validDisciplines.has(discipline)){if(!next.requiredDisciplines.includes(discipline))next.requiredDisciplines.push(discipline);}else retained.push({path:'/design/requiredDisciplines',reason:'未知专业 '+String(discipline)+' 仅保留原值。'});}
 const mappedJobs=[],knownTools=new Set(listProductionTools().map(tool=>tool.id)),taskIds=new Set(next.tasks.map(task=>task.id));
 if(Array.isArray(design?.jobs))for(const [index,job] of design.jobs.entries()){
  const path='/design/jobs/'+index;
  try{
   if(!job||typeof job!=='object'||Array.isArray(job))throw new TypeError('原任务不是对象');
   const unknown=unknownFields(job,['id','toolId','input','objectIds','spaceIds'],path,retained);
   if(!knownTools.has(job.toolId))throw new TypeError('当前生产工具不支持 '+String(job.toolId));
   const sourceId=id(job.id),taskId=unusedId(taskIds.has(sourceId)?'legacy-'+sourceSHA256.slice(0,12)+'-'+(index+1):sourceId,taskIds);
   const task={...createProductionTask(job.toolId,{taskId}),input:clone(job.input),projectKey:design.projectKey??null,objectIds:clone(job.objectIds??[]),spaceIds:clone(job.spaceIds??[]),
    enabled:unknown===0&&unknownDesign===0,basis:{status:'provisional',source:typeof design.basis?.source==='string'?design.basis.source:''}};
   // Validate only mapped inputs. Unknown values remain in the immutable source,
   // and an unknown job/design extension disables that task pending review.
   const probe=normalizeDesignProduction({...withoutHistory(next),tasks:[...next.tasks,task]});
   next.tasks=probe.tasks;mappedJobs.push({sourceIndex:index,jobId:sourceId,taskId,status:task.enabled?'created':'created-disabled'});
  }catch(error){retained.push({path,reason:'此任务未建立可执行映射，原任务完整保留；'+error.message});}
 }
 const sourceId=unusedId('engineering-source-'+sourceSHA256.slice(0,24),new Set(next.sources.map(row=>row.id)));
 next.sources.push({id:sourceId,name:sourceName,format:envelope.format,version:design?.revision==null?'':String(design.revision),sha256:sourceSHA256,status:'received',note:(sourceReference?'已保存工程快照全文':'原始文件全文')+'保存在工程迁移记录；档案和数值检查仅作为历史来源，未执行当前数值核对。'});
 next.revision++;
 const record={format:ENGINEERING_IMPORT_FORMAT,schemaVersion:1,id:unusedId('engineering-'+sourceSHA256.slice(0,24),new Set((before.engineeringImports??[]).map(row=>row.id))),sourceName,sourceText,sourceSHA256,sourceReference:clone(sourceReference),importedAt:createdAt,status:'active',
  report:{sourceDesignId:typeof design?.id==='string'?design.id:'',sourceDesignRevision:design?.revision==null?null:String(design.revision),sourceProjectKey:typeof design?.projectKey==='string'?design.projectKey:null,projectAction,mappedJobs,retainedOnly:retained,
   numericChecksCount:Array.isArray(design?.numericChecks)?design.numericChecks.length:0,dossierDocumentCount:Array.isArray(source.dossier?.documents)?source.dossier.documents.length:0,dossierPresent:source.dossier!=null,numericChecksStatus:'retained-not-executed',currentResultsImported:false,notes},
  rollback:{beforeText:JSON.stringify(withoutHistory(before)),afterSHA256:await hashJSON(content(next))}};
 next.engineeringImports=[...(before.engineeringImports??[]),record];
 let workspace=null;try{workspace=normalizeDesignProduction(next);}catch(error){errors.push('迁移结果不能完整存入当前工作区：'+error.message+'；未删减原始文件或历史证据。');}
 return {format:'tensorarchitect-engineering-migration-preview',schemaVersion:1,status:errors.length?'blocked':'ready',targetSHA256,sourceSHA256,record,workspace:errors.length?null:workspace,errors};
}

export async function applyEngineeringMigration(target,preview){
 const before=normalizeDesignProduction(target);checkJSON(preview,{maxBytes:64*1024*1024,maxItems:2400000});
 if(preview?.format!=='tensorarchitect-engineering-migration-preview'||preview.schemaVersion!==1)throw new TypeError('迁移预览格式不支持');
 if(await hashJSON(before)!==preview.targetSHA256)throw new Error('预览之后目标工作区已改变，请重新预览；当前工作保留。');
 if(preview.status==='already-imported')return {status:'already-imported',workspace:before,record:clone(preview.record)};
 if(preview.status!=='ready')throw new Error('迁移预览未通过：'+(preview.errors??[]).join('；'));
 // Recompute from the retained original so modified preview claims cannot apply
 // different tasks, hashes or rollback data after the user reviewed the source.
 const verified=await previewEngineeringMigration(preview.record.sourceText,{target:before,sourceName:preview.record.sourceName,sourceReference:preview.record.sourceReference,createdAt:preview.record.importedAt});
 if(verified.status!=='ready'||await hashJSON(verified)!==await hashJSON(preview))throw new Error('迁移预览内容已改变，请重新预览。');
 return {status:'imported',workspace:verified.workspace,record:verified.record};
}

export async function rollbackEngineeringMigration(target,recordId){
 const current=normalizeDesignProduction(target),records=await verifyEngineeringImports(current.engineeringImports??[]),record=records.find(row=>row.id===recordId);
 if(!record)throw new Error('找不到工程迁移记录');
 if(record.status==='rolled-back')return {status:'already-rolled-back',workspace:current};
 if(await hashJSON(content(current))!==record.rollback.afterSHA256)throw new Error('迁移后已有新的输入或后续迁移，不能直接撤销；请先保存当前工作，原始文件仍可下载。');
 const previous=normalizeDesignProduction(JSON.parse(record.rollback.beforeText));previous.revision=current.revision+1;
 previous.engineeringImports=records.map(row=>row.id===record.id?{...row,status:'rolled-back'}:row);
 return {status:'rolled-back',workspace:normalizeDesignProduction(previous)};
}
