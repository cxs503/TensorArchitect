/** Read-only navigation ticket, not an engineering or live-workspace receipt. */
import {sha256,hashJSON} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
const keys=['projectId','documentId','revision','sha256','modelId','modelRevision','modelHash','levelId','objectId'];
const id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const rev=v=>Number.isSafeInteger(v)&&v>0;
function require(condition){if(!condition)throw new Error('校审定位与当前已保存模型不一致，请重新核查交付包并明确选择同版模型。');}
export function maintenanceLocator(review,taskId,objectId){
 const t=review.tasks.find(t=>t.id===taskId),f=t?.mixedMaintenanceFindings,r=t?.mixedMaintenanceReceipt;
 require(review.modelIncluded&&r?.nativeReplayVerified===true&&f?.findings.some(x=>x.objectId===objectId&&x.scope!=='unselected'));
 return {projectId:review.projectId,documentId:review.modelDocumentId,revision:review.modelRevision,sha256:review.modelSHA256,modelId:r.projectId,modelRevision:r.projectRevision,modelHash:r.projectSHA256,levelId:f.levelId,objectId};
}
export async function verifyMaintenanceLocator(pin,context,record){
 require(pin&&keys.every(k=>Object.hasOwn(pin,k))&&Object.keys(pin).length===keys.length);
 require(['projectId','documentId','modelId','levelId','objectId'].every(k=>id(pin[k]))&&rev(pin.revision)&&rev(pin.modelRevision)&&digest(pin.sha256)&&digest(pin.modelHash));
 require(context.projectId===pin.projectId&&(!context.buildingDocumentId||context.buildingDocumentId===pin.documentId)&&record?.id===pin.documentId&&record.revision===pin.revision&&record.sha256===pin.sha256);
 const p=normalizeBuildingProject(record.project);
 require(p.id===pin.modelId&&p.revision===pin.modelRevision&&await sha256(JSON.stringify(p))===pin.sha256&&await hashJSON(p)===pin.modelHash);
 const matches=listBimObjects(p).filter(e=>e.id===pin.objectId&&e.levelId===pin.levelId&&e.phase!=='demolished');
 require(matches.length===1);return matches[0].id;
}
export function locatorFragment(pin){return '#maintenance-object?'+new URLSearchParams(keys.map(k=>[k,String(pin[k])])).toString();}
export function readLocatorFragment(hash){
 const prefix='#maintenance-object?';if(!hash.startsWith(prefix))return null;
 const p=new URLSearchParams(hash.slice(prefix.length));require([...p].length===keys.length&&keys.every(k=>p.getAll(k).length===1));
 return Object.fromEntries(keys.map(k=>[k,k==='revision'||k==='modelRevision'?Number(p.get(k)):p.get(k)]));
}
