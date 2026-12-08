import {createProjectIntakeArchive,readProjectIntakeArchive} from './project-intake-archive.js';

const failure=(code,message)=>Object.assign(new Error(message),{code});
const counts=state=>({
  name:state.dossier.name,sourceRevision:state.dossier.sourceRevision,
  dossierRevision:state.dossier.revision,documents:state.dossier.documents.length,
  requirements:state.dossier.requirements.length,calculations:state.calculations?.length??0,
  attachedFiles:state.files.length,attachedBytes:state.files.reduce((n,file)=>n+file.bytes.length,0),
});
// Only these dossier fields are unordered selections/references. Record lists,
// history, geometry positions and triangle indices retain their existing order.
const referenceSets=new Set(['requiredDisciplines','disciplineIds','documentIds']);
function sameContent(a,b,key='',dossier=false){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a)){
    if(a.length!==b.length)return false;
    const left=dossier&&referenceSets.has(key)?[...a].sort():a,right=dossier&&referenceSets.has(key)?[...b].sort():b;
    return left.every((item,index)=>sameContent(item,right[index],'',dossier));
  }
  const left=Object.keys(a).sort(),right=Object.keys(b).sort();
  return left.length===right.length&&left.every((key,index)=>key===right[index]&&sameContent(a[key],b[key],key,dossier));
}
const sections=[
  ['name','项目名称','name'],['brief','任务书正文','brief'],['location','项目地区','location'],
  ['disciplines','专业范围','requiredDisciplines'],['conditions','项目条件','conditions'],
  ['requirements','需求与验收口径','requirements'],['standards','设计依据','standards'],
  ['decisions','假设与设计决策','decisions'],['reviews','复核记录','reviews'],
  ['references','对标项目','references'],['documents','原件记录与摘要','documents'],
  ['activeModel','活动模型来源','activeModelDocumentId'],
];
function changedSections(existing,incoming){
  // [] for a new project means there is no local counterpart, not an equality assertion.
  // requiresReplacement distinguishes that case from an unchanged existing project.
  if(!existing)return [];
  const changed=[];
  for(const [key,label,field] of sections)if(!sameContent(existing.dossier[field],incoming.dossier[field],field,true))changed.push({key,label,status:'changed'});
  for(const [key,label,fallback] of [['calculations','计算输入与历史结果',[]],['exchange','交换模型几何与来源',null],['cad','CAD 交付约定',null]])if(!sameContent(existing[key]??fallback,incoming[key]??fallback))changed.push({key,label,status:'changed'});
  return changed;
}
function compareDocuments(existing,incoming){
  const before=new Map(existing?.dossier.documents.map(d=>[d.id,d])??[]);
  const after=new Map(incoming.dossier.documents.map(d=>[d.id,d]));
  return {
    added:[...after].filter(([id])=>!before.has(id)).map(([,d])=>d.originalName),
    removed:[...before].filter(([id])=>!after.has(id)).map(([,d])=>d.originalName),
    changed:[...after].filter(([id,d])=>before.has(id)&&!sameContent(before.get(id),d)).map(([,d])=>d.originalName),
  };
}

/** Import is previewed before any write. A replace uses the revision that was
 * actually shown to the user; a concurrent browser edit is never overwritten.
 * The parsed incoming state stays private so the preview cannot mutate it. */
export function createProjectIntakeRestoreController({storage}={}){
  if(typeof storage?.load!=='function'||typeof storage?.save!=='function')throw new TypeError('恢复项目需要实际项目存储。');
  let pending=null,inspection=0,committing=false;
  const requirePending=()=>{
    if(committing)throw failure('restore_busy','项目正在保存，请等待本次恢复完成。');
    if(!pending)throw failure('restore_not_prepared','请先选择完整资料包并核对恢复预览。');
    return pending;
  };
  return {
    async inspect(bytes){
      if(committing)throw failure('restore_busy','项目正在保存，不能更换导入资料。');
      const token=++inspection;pending=null;
      const incoming=await readProjectIntakeArchive(bytes);
      const existing=await storage.load(incoming.dossier.id);
      if(token!==inspection)throw failure('restore_superseded','本次资料包预览已取消或被后续选择替代。');
      const expectedRevision=existing?.storageRevision??0;
      if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw failure('invalid_revision','本机项目存储版本无效，未进行恢复。');
      pending={incoming,existing,expectedRevision};
      return structuredClone({
        projectId:incoming.dossier.id,requiresReplacement:!!existing,
        incoming:counts(incoming),existing:existing?counts(existing):null,
        expectedStorageRevision:expectedRevision,
        documents:compareDocuments(existing,incoming),changedSections:changedSections(existing,incoming),verification:incoming.verification,
      });
    },
    async backup(){
      const item=requirePending();
      if(!item.existing)throw failure('restore_no_existing','本机没有需要备份的同一项目。');
      return createProjectIntakeArchive(item.existing);
    },
    async commit({replaceExisting=false}={}){
      const item=requirePending();
      if(typeof replaceExisting!=='boolean')throw new TypeError('替换选择必须为明确布尔值。');
      if(item.existing&&!replaceExisting)throw failure('restore_confirmation_required','本机已有同一项目，请先备份并明确确认替换。');
      committing=true;
      try{
        const saved=await storage.save(item.incoming,{expectedRevision:item.expectedRevision});
        pending=null;inspection++;return saved;
      }finally{committing=false;}
    },
    cancel(){
      if(committing)throw failure('restore_busy','恢复已经开始保存，不能中途取消。');
      inspection++;pending=null;
    },
  };
}
