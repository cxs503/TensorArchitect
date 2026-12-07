import {browserSHA256} from './browser-ids.js';
import {normalizeProjectDossier} from './project-dossier.js';

export const INTAKE_STORAGE_LIMITS=Object.freeze({fileBytes:64*1024*1024,totalBytes:128*1024*1024,files:300});
const fail=(code,message)=>Object.assign(new Error(message),{code});
export async function prepareIntakeFile(file,{role,source='建筑师提交'}={}) {
  if(!file||typeof file.arrayBuffer!=='function'||typeof file.name!=='string'||!file.name.trim())throw fail('invalid_file','请选择实际文件。');
  if(!Number.isSafeInteger(file.size)||file.size<=0||file.size>INTAKE_STORAGE_LIMITS.fileBytes)throw fail('file_size','单份文件须为 1 字节至 64 MiB。');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes.byteLength!==file.size)throw fail('file_size_changed','读取文件大小发生变化。');
  const sha256=await browserSHA256(bytes);
  return {metadata:{role,originalName:file.name,mime:file.type||'application/octet-stream',bytes:bytes.byteLength,sha256,source},bytes};
}
export async function validateIntakeFiles(dossier,files){
  if(!Array.isArray(files)||files.length>INTAKE_STORAGE_LIMITS.files)throw fail('file_limit','资料数量超过当前范围。');
  const documents=new Map(dossier.documents.map(d=>[d.id,d])),seen=new Set();let total=0;
  for(const row of files){
    if(!row||typeof row.documentId!=='string'||seen.has(row.documentId))throw fail('file_identity','资料文件关联重复或无效。');
    seen.add(row.documentId);const doc=documents.get(row.documentId);
    if(!doc)throw fail('file_identity','资料没有对应档案记录。');
    if(!(row.bytes instanceof Uint8Array))throw fail('file_bytes','资料必须保存实际文件字节。');
    total+=row.bytes.byteLength;
    if(row.bytes.byteLength>INTAKE_STORAGE_LIMITS.fileBytes||row.bytes.byteLength!==doc.bytes||await browserSHA256(row.bytes)!==doc.sha256)throw fail('file_integrity','资料内容或摘要不一致：'+doc.originalName);
  }
  if(total>INTAKE_STORAGE_LIMITS.totalBytes)throw fail('total_size','当前项目原始资料超过 128 MiB，请拆分项目资料包。');
  return {bytes:total,present:files.length,missing:dossier.documents.filter(d=>!seen.has(d.id)).map(d=>d.id)};
}
export async function openProjectIntakeStorage({indexedDB=globalThis.indexedDB,name='tensorarchitect-project-intake-v1'}={}){
  if(!indexedDB)throw fail('storage_unavailable','当前浏览器无法持久保存项目。请启用站点存储后重试。');
  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open(name,1);request.onupgradeneeded=()=>request.result.createObjectStore('projects',{keyPath:'id'});request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(fail('storage_blocked','请关闭此站点其他旧版标签页后重试。'));});
  const get=id=>new Promise((resolve,reject)=>{const tx=db.transaction('projects','readonly'),r=tx.objectStore('projects').get(id);r.onsuccess=()=>resolve(r.result??null);r.onerror=()=>reject(r.error);});
  return {
    async list(){return new Promise((resolve,reject)=>{const tx=db.transaction('projects','readonly'),r=tx.objectStore('projects').getAll();r.onsuccess=()=>resolve(r.result.map(x=>({id:x.id,name:x.dossier.name,revision:x.storageRevision,updatedAt:x.savedAt})).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)));r.onerror=()=>reject(r.error);});},
    async load(id){const row=await get(id);if(!row)return null;row.dossier=normalizeProjectDossier(row.dossier);await validateIntakeFiles(row.dossier,row.files);return row;},
    async save(input,{expectedRevision=0}={}){
      const dossier=normalizeProjectDossier(input.dossier),files=structuredClone(input.files??[]);await validateIntakeFiles(dossier,files);
      if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw fail('invalid_revision','保存版本无效。');
      const row={id:dossier.id,dossier,files,calculations:structuredClone(input.calculations??[]),exchange:structuredClone(input.exchange??null),cad:structuredClone(input.cad??null),savedAt:new Date().toISOString(),storageRevision:expectedRevision+1};
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('projects','readwrite'),store=tx.objectStore('projects'),r=store.get(row.id);let failure;
        r.onsuccess=()=>{if((r.result?.storageRevision??0)!==expectedRevision){failure=fail('revision_conflict','此项目已在另一个页面修改。请先下载当前档案备份，再重新打开最新项目。');tx.abort();return;}store.put(row);};
        tx.oncomplete=()=>resolve(row);tx.onerror=()=>reject(failure??tx.error??fail('storage_failed','项目保存失败。'));tx.onabort=()=>reject(failure??tx.error??fail('storage_failed','项目保存失败。'));
      });
    },
    close(){db.close();}
  };
}
