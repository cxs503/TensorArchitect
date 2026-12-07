import {browserUUID} from './browser-ids.js';
/** An explicit, reviewable handoff. Reading a transfer must never mutate current storage. */
import {normalizeBuildingProject} from './building-project.js';
export const BUILDING_LAUNCH_KEY='tensorarchitect-launch-project-v1';
export const BUILDING_STORAGE_KEY='tensorarchitect-building-project-v1';
export const BUILDING_BACKUP_LATEST_KEY='tensorarchitect-building-backup-latest-v1';
export function parseBuildingLaunch(text){
  if(typeof text!=='string'||text.length>3000000)throw new TypeError('待导入项目过大或格式无效');
  const v=JSON.parse(text);if(!v||v.schemaVersion!==1||typeof v.createdAt!=='string'||!Number.isFinite(Date.parse(v.createdAt)))throw new TypeError('待导入项目版本或时间无效');
  const s=v.source;if(!s||!['type-template','case-study'].includes(s.kind)||typeof s.label!=='string'||!s.label.trim()||s.label.length>300||typeof s.id!=='string'||s.id.length>100)throw new TypeError('待导入项目来源无效');
  return {schemaVersion:1,createdAt:v.createdAt,source:{kind:s.kind,label:s.label.trim(),id:s.id},project:normalizeBuildingProject(v.project)};
}

/** localStorage.setItem is atomic. Never consume the transfer until the new project is durable.
 * The previous raw value is preserved verbatim, including an unreadable project. */
export function commitBuildingLaunch({activeStorage,transferStorage,currentProject,rawTransfer}){
  const transfer=parseBuildingLaunch(rawTransfer);
  if(transferStorage.getItem(BUILDING_LAUNCH_KEY)!==rawTransfer)throw new Error('待导入项目已被更新，请刷新后重新审阅。');
  const previous=activeStorage.getItem(BUILDING_STORAGE_KEY),raw=previous??JSON.stringify(normalizeBuildingProject(currentProject),null,2)+'\n';
  const createdAt=new Date().toISOString(),key='tensorarchitect-building-backup-'+browserUUID();
  activeStorage.setItem(key,raw);
  activeStorage.setItem(BUILDING_BACKUP_LATEST_KEY,JSON.stringify({key,createdAt}));
  activeStorage.setItem(BUILDING_STORAGE_KEY,JSON.stringify(transfer.project,null,2)+'\n');
  let pendingConsumed=false;try{if(transferStorage.getItem(BUILDING_LAUNCH_KEY)===rawTransfer){transferStorage.removeItem(BUILDING_LAUNCH_KEY);pendingConsumed=true;}}catch{/* The durable project and backup remain available. */}
  return {project:transfer.project,backup:{key,raw,createdAt},pendingConsumed};
}
export function readBuildingLaunchBackup(storage){
  const text=storage.getItem(BUILDING_BACKUP_LATEST_KEY);if(!text)return null;
  const pointer=JSON.parse(text);if(typeof pointer.key!=='string'||!/^tensorarchitect-building-backup-[A-Za-z0-9-]+$/.test(pointer.key)||typeof pointer.createdAt!=='string')throw new TypeError('载入前备份索引无效');
  const raw=storage.getItem(pointer.key);if(raw===null)throw new Error('载入前备份不存在');return {key:pointer.key,createdAt:pointer.createdAt,raw};
}
