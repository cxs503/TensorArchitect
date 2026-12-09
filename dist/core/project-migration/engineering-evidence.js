/** Retained engineering input is historical evidence, never a current result. */
import {checkJSON,plain,text,id,choice,rows,unique,clone,sha256,validTime,utf8} from '../production-data.js';

export const ENGINEERING_IMPORT_FORMAT='tensorarchitect-engineering-import';
export const LEGACY_ENGINEERING_FORMAT='tensorarchitect-engineering-workspace';
const hash=value=>{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw new TypeError('迁移摘要须为 SHA-256');return value;};

export function readEngineeringSource(sourceText){
 if(typeof sourceText!=='string')throw new TypeError('原始工程文件须为 JSON 文本');
 if(utf8.encode(sourceText).length>16*1024*1024)throw new RangeError('原始工程文件超过16 MiB');
 const snapshot=JSON.parse(sourceText);checkJSON(snapshot);
 const payload=snapshot?.format==='tensorarchitect-platform-workspace'&&snapshot.schemaVersion===1&&snapshot.kind==='engineering'?snapshot.payload:snapshot;
 const source=payload?.format==='tensorarchitect-engineering-ui-session'&&payload.schemaVersion===1?payload.workspace:payload;
 if(source?.format!==LEGACY_ENGINEERING_FORMAT||source.schemaVersion!==1)throw new TypeError('工程文件格式或版本不支持迁移');
 return source;
}

export function normalizeEngineeringImports(input){
 const records=rows(input,'工程迁移记录',32).map(value=>{
  plain(value,['format','schemaVersion','id','sourceName','sourceText','sourceSHA256','sourceReference','importedAt','status','report','rollback'],'工程迁移记录');
  if(value.format!==ENGINEERING_IMPORT_FORMAT||value.schemaVersion!==1)throw new TypeError('工程迁移记录版本不支持');
  const snapshot=readEngineeringSource(value.sourceText),report=value.report;
  plain(report,['sourceDesignId','sourceDesignRevision','sourceProjectKey','projectAction','mappedJobs','retainedOnly','numericChecksCount','dossierDocumentCount','dossierPresent','numericChecksStatus','currentResultsImported','notes'],'迁移报告');
  if(report.currentResultsImported!==false||report.numericChecksStatus!=='retained-not-executed')throw new TypeError('旧检查和旧结果不能成为当前生产成果');
  if(report.numericChecksCount!==(Array.isArray(snapshot.design?.numericChecks)?snapshot.design.numericChecks.length:0)
     ||report.dossierDocumentCount!==(Array.isArray(snapshot.dossier?.documents)?snapshot.dossier.documents.length:0)
     ||report.dossierPresent!==(snapshot.dossier!=null))throw new TypeError('迁移报告与原始档案/检查数量不一致');
  const mappedJobs=rows(report.mappedJobs,'迁移任务映射',64).map(row=>{
   plain(row,['sourceIndex','jobId','taskId','status'],'迁移任务映射');
   if(!Number.isSafeInteger(row.sourceIndex)||row.sourceIndex<0||row.sourceIndex>100000)throw new TypeError('原任务索引无效');
   return {sourceIndex:row.sourceIndex,jobId:text(row.jobId,'原任务编号',500,true),taskId:id(row.taskId),status:choice(row.status,['created','created-disabled'],'任务迁移状态')};
  });unique(mappedJobs.map(row=>row.taskId),'迁移任务ID');
  const retainedOnly=rows(report.retainedOnly,'保留但未映射字段',5000).map(row=>{plain(row,['path','reason'],'未映射字段');return {path:text(row.path,'原字段路径',1000),reason:text(row.reason,'保留原因',2000)};});
  plain(value.rollback,['beforeText','afterSHA256'],'迁移回退记录');
  if(typeof value.rollback.beforeText!=='string')throw new TypeError('迁移前工作区快照缺失');
  const before=JSON.parse(value.rollback.beforeText);checkJSON(before);
  if(before?.format!=='tensorarchitect-design-production'||Object.hasOwn(before,'engineeringImports'))throw new TypeError('迁移前工作区快照格式无效');
  let sourceReference=null;
  if(value.sourceReference!=null){
   plain(value.sourceReference,['kind','projectId','revision','sha256'],'工程快照来源');
   if(value.sourceReference.kind!=='project-snapshot'||!Number.isSafeInteger(value.sourceReference.revision)||value.sourceReference.revision<1)throw new TypeError('工程快照来源版本无效');
   sourceReference={kind:'project-snapshot',projectId:id(value.sourceReference.projectId),revision:value.sourceReference.revision,sha256:hash(value.sourceReference.sha256)};
   const envelope=JSON.parse(value.sourceText);
   if(envelope.format!=='tensorarchitect-platform-workspace'||envelope.kind!=='engineering'||envelope.projectId!==sourceReference.projectId||envelope.revision!==sourceReference.revision)throw new TypeError('工程快照来源身份或修订与原始快照不一致');
  }
  return {format:ENGINEERING_IMPORT_FORMAT,schemaVersion:1,id:id(value.id),sourceName:text(value.sourceName,'原文件名称',500),
   sourceText:value.sourceText,sourceSHA256:hash(value.sourceSHA256),sourceReference,importedAt:validTime(value.importedAt),status:choice(value.status,['active','rolled-back'],'迁移状态'),
   report:{sourceDesignId:text(report.sourceDesignId,'旧设计编号',500,true),sourceDesignRevision:report.sourceDesignRevision===null?null:text(String(report.sourceDesignRevision),'旧设计版次',100),sourceProjectKey:report.sourceProjectKey===null?null:text(report.sourceProjectKey,'旧模型绑定',500),
    projectAction:choice(report.projectAction,['adopted','same-model','retained-target','no-model','unsupported-model'],'模型接入方式'),mappedJobs,retainedOnly,
    numericChecksCount:report.numericChecksCount,dossierDocumentCount:report.dossierDocumentCount,dossierPresent:report.dossierPresent,numericChecksStatus:'retained-not-executed',currentResultsImported:false,
    notes:rows(report.notes,'迁移说明',100).map(note=>text(note,'迁移说明',2000))},
   rollback:{beforeText:value.rollback.beforeText,afterSHA256:hash(value.rollback.afterSHA256)}};
 });unique(records.map(record=>record.id),'迁移记录ID');return records;
}

export async function verifyEngineeringImports(records=[]){
 const normalized=normalizeEngineeringImports(records);
 for(const record of normalized){if(await sha256(record.sourceText)!==record.sourceSHA256)throw new TypeError('原始工程文件摘要不匹配：'+record.sourceName);if(record.sourceReference&&record.sourceReference.sha256!==record.sourceSHA256)throw new TypeError('工程快照来源摘要不匹配：'+record.sourceName);}
 return clone(normalized);
}
