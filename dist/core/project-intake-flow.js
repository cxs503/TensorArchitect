/** Input-flow helpers shared by the UI and its restoration/version regression tests. */
import {normalizeProjectDossier,addProjectDocument,updateProjectDossierInfo,setActiveProjectModel,setProjectCondition,updateProjectRequirement,PROJECT_CONDITION_DEFINITIONS} from './project-dossier.js';
import {prepareIntakeFile} from './project-intake-storage.js';
import {extractProjectDocumentText} from './project-documents.js';
import {parseSketchUpExchange} from './sketchup-exchange.js';

export function projectSourceBinding(dossier){return dossier?{projectId:dossier.id,sourceRevision:dossier.sourceRevision}:null;}
export function sameProjectSource(binding,dossier){return binding===null&&!dossier||!!binding&&!!dossier&&binding.projectId===dossier.id&&binding.sourceRevision===dossier.sourceRevision;}
export function assertProjectSourceBinding(binding,dossier){if(!sameProjectSource(binding,dossier)||!dossier)throw new Error('项目来源版本已变化，请保留当前输入并重新核对后保存。');}
export function emptyDesignCalculationInputs(value,key=''){
  if(Array.isArray(value))return value.map(row=>emptyDesignCalculationInputs(row));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([name,item])=>[name,emptyDesignCalculationInputs(item,name)]));
  if(typeof value==='number')return null;return key==='id'?value:'';
}
export function updateProjectConditionInput(dossier,conditionId,fields){
  const definition=PROJECT_CONDITION_DEFINITIONS.find(row=>row.id===conditionId);if(!definition)throw new RangeError('未知项目条件');
  const existing=dossier.conditions.find(row=>row.id===conditionId);let value=fields.value;
  if(value==='')value=null;
  else if(definition.type==='number'){if(typeof value!=='string'||!value.trim()||!Number.isFinite(Number(value)))throw new TypeError('请输入有效有限数值');value=Number(value);}
  else if(definition.type==='boolean'){if(value!=='true'&&value!=='false')throw new TypeError('请明确选择是、否或待补');value=value==='true';}
  return setProjectCondition(dossier,conditionId,{value,unit:fields.unit,source:fields.source,documentIds:existing?.documentIds??[],confirmedBy:fields.confirmedBy,status:fields.confirmed?'confirmed':'unconfirmed'});
}
export function updateProjectRequirementInput(dossier,requirementId,fields){
  if(fields.status==='confirmed'&&fields.acceptance.trim()==='待结合项目确认验收口径')throw new TypeError('请填写实际验收口径，不能确认待补说明。');
  return updateProjectRequirement(dossier,requirementId,{text:fields.text,source:fields.source,disciplineIds:fields.disciplineIds,acceptance:fields.acceptance,confirmedBy:fields.confirmedBy,status:fields.status});
}

/** Read actual files before returning one complete next state; callers persist it atomically. */
export async function receiveProjectFiles(input,files,{role,source='建筑师提交',documentTextReader=extractProjectDocumentText}={}){
  if(!input?.dossier)throw new Error('请先建立项目档案。');
  if(typeof documentTextReader!=='function')throw new TypeError('文档文字读取器必须为函数');
  const next=structuredClone(input);next.dossier=normalizeProjectDossier(next.dossier);const messages=[];let modelChanged=false;
  for(const file of files){
    const prepared=await prepareIntakeFile(file,{role,source}),matches=next.dossier.documents.filter(row=>row.sha256===prepared.metadata.sha256&&row.role===role);
    let existing=matches.find(row=>row.originalName===file.name);
    if(!existing&&matches.length>1)throw new Error('相同内容对应多条原始记录，请使用原始文件名明确恢复哪一份资料。');
    if(!existing&&matches.length===1)existing=matches[0];
    let document=existing;
    if(existing){if(!next.files.some(row=>row.documentId===existing.id))next.files.push({documentId:existing.id,bytes:prepared.bytes});}
    else {next.dossier=addProjectDocument(next.dossier,prepared.metadata);document=next.dossier.documents.at(-1);next.files.push({documentId:document.id,bytes:prepared.bytes});}
    // Reattaching metadata-only imports must rebuild the reference even when the document already exists.
    if(/\.json$/i.test(document.originalName)){
      let sourceText,parsed;try{sourceText=new TextDecoder('utf-8',{fatal:true}).decode(prepared.bytes);parsed=JSON.parse(sourceText);}catch{}
      if(parsed?.format==='tensorarchitect-sketchup-exchange'){
        const exchange=parseSketchUpExchange(sourceText);
        next.dossier=setActiveProjectModel(next.dossier,document.id);next.exchange=exchange;modelChanged=true;messages.push('交换模型已校验并绑定来源文件');
      }
    }
    if(role==='design-brief'&&!existing){
      try{const extracted=await documentTextReader({name:document.originalName,bytes:prepared.bytes});if(extracted.text){const merged=[next.dossier.brief,extracted.text].filter(Boolean).join('\n\n');if(merged.length<=30000){next.dossier=updateProjectDossierInfo(next.dossier,{brief:merged});messages.push('已提取任务书正文');}else messages.push('正文超过工作区上限，原件已保存，请按章节粘贴');}else messages.push('原件已保存；请补充可复制的任务书文字');}
      catch(error){messages.push('原件已保存；文字提取未完成：'+error.message);}
    }
    if(/\.skp$/i.test(document.originalName))messages.push('SKP 原件已保存，待添加 SketchUp 导出的交换 JSON');
  }
  return {state:next,messages:[...new Set(messages)],modelChanged};
}
