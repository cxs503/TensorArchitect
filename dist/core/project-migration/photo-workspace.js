import {normalizePhotoStairProject} from '../photo-reconstruction.js';
import {normalizePhotoDrawingSettings} from '../photo-drawing-set.js';

export const LABELS={totalRise:'上下楼面总高',riserCount1:'第一跑级数',riserCount2:'第二跑级数',treadDepth:'踏步深度',flightWidth:'梯段几何宽（非净宽）',landingDepth:'中间平台深度',centralWallThickness:'中央墙厚',wallHeight:'中央墙顶标高',waistThickness:'梯板斜底竖向偏置',landingThickness:'平台总厚（含面层）',guardHeight:'栏杆顶扁条中心高',handrailHeight:'独立扶手中心高',railTopWidth:'栏杆顶扁钢宽',railThickness:'栏杆顶扁钢厚',barThickness:'竖杆可见窄边',barDepth:'竖杆另一边',barSpacing:'竖杆轴距上限',stoneThickness:'石材面层厚度'};
export function parsePhotoProjectFile(raw){if(typeof raw!=='string'||new TextEncoder().encode(raw).length>1024*1024)throw new RangeError('项目 JSON 超过 1 MB 限制');return normalizePhotoStairProject(JSON.parse(raw));}
export const PHOTO_DRAWING_WORKSPACE_FORMAT='tensorarchitect-photo-drawing-workspace';
export const PHOTO_DRAWING_REVISION_LIMIT=20;
export const WORKSPACE_BYTES=4*1024*1024;
export const snapshot=(project,drawingSettings)=>JSON.stringify({project:normalizePhotoStairProject(project),drawingSettings:normalizePhotoDrawingSettings(drawingSettings)});
export function photoDrawingParameterChanges(previous,current){
  const next=normalizePhotoStairProject(current),before=previous?normalizePhotoStairProject(previous):null;
  if(!before)return [];
  return Object.entries(next.parameters).filter(([key,p])=>JSON.stringify(p)!==JSON.stringify(before.parameters[key])).map(([key,p])=>({key,label:LABELS[key]??key,from:before.parameters[key].value,to:p.value,fromStatus:before.parameters[key].status,toStatus:p.status,sourceChanged:p.source!==before.parameters[key].source||JSON.stringify(p.evidenceIds)!==JSON.stringify(before.parameters[key].evidenceIds)}));
}
export function normalizedRevisions(revisions,projectId){
  if(!Array.isArray(revisions)||revisions.length>PHOTO_DRAWING_REVISION_LIMIT)throw new RangeError('图册最多保留20个版本');
  const ids=new Set(),labels=new Set();let previous=null;
  return revisions.map(record=>{
    if(!record||typeof record!=='object'||Array.isArray(record))throw new TypeError('图册版本记录无效');
    const project=normalizePhotoStairProject(record.project),drawingSettings=normalizePhotoDrawingSettings(record.drawingSettings);
    if(project.id!==projectId)throw new TypeError('图册历史包含其他案例，不能混合恢复');
    if(typeof record.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/.test(record.id)||ids.has(record.id))throw new TypeError('图册版本ID无效或重复');
    if(typeof record.createdAt!=='string'||record.createdAt.length>40||!/^\d{4}-\d{2}-\d{2}T/.test(record.createdAt)||!Number.isFinite(Date.parse(record.createdAt)))throw new TypeError('图册版本时间无效');
    if(labels.has(drawingSettings.revision))throw new TypeError('图册版次重复，不能覆盖已有版本');
    ids.add(record.id);labels.add(drawingSettings.revision);
    const result={id:record.id,createdAt:record.createdAt,project,drawingSettings,changedParameters:photoDrawingParameterChanges(previous,project)};previous=project;return result;
  });
}
export function normalizePhotoDrawingWorkspace(input){
  if(!input||input.format!==PHOTO_DRAWING_WORKSPACE_FORMAT||input.version!==1)throw new TypeError('图册项目格式无效');
  const project=normalizePhotoStairProject(input.project),drawingSettings=normalizePhotoDrawingSettings(input.drawingSettings);
  return {format:PHOTO_DRAWING_WORKSPACE_FORMAT,version:1,project,drawingSettings,revisions:normalizedRevisions(input.revisions??[],project.id)};
}
export function parsePhotoDrawingWorkspaceFile(raw){
  if(typeof raw!=='string'||new TextEncoder().encode(raw).length>WORKSPACE_BYTES)throw new RangeError('图册项目 JSON 超过4 MB限制');
  const value=JSON.parse(raw);
  if(value?.format===PHOTO_DRAWING_WORKSPACE_FORMAT)return normalizePhotoDrawingWorkspace(value);
  return normalizePhotoDrawingWorkspace({format:PHOTO_DRAWING_WORKSPACE_FORMAT,version:1,project:parsePhotoProjectFile(raw),drawingSettings:{},revisions:[]});
}
export function nextPhotoDrawingSettings(project,settings,revisions){
  const normalized=normalizePhotoDrawingSettings(settings),existing=revisions.find(r=>r.drawingSettings.revision===normalized.revision);
  if(!existing||snapshot(project,normalized)===snapshot(existing.project,existing.drawingSettings))return normalized;
  const used=new Set(revisions.map(r=>r.drawingSettings.revision)),match=/^(.*?)(\d+)$/.exec(normalized.revision),prefix=match?.[1]??'R',width=Math.max(2,match?.[2].length??2);let number=match?Number(match[2])+1:1,label;
  do{label=prefix+String(number++).padStart(width,'0');}while(used.has(label));
  return normalizePhotoDrawingSettings({...normalized,revision:label});
}
export function capturePhotoDrawingRevision(project,settings,revisions=[],options={}){
  const p=normalizePhotoStairProject(project),history=normalizedRevisions(revisions,p.id),drawingSettings=nextPhotoDrawingSettings(p,settings,history);
  const existing=history.find(r=>snapshot(r.project,r.drawingSettings)===snapshot(p,drawingSettings));
  if(existing)return {project:p,drawingSettings,revisions:history,record:existing,created:false};
  const record={id:options.id??'DRAWING-'+crypto.randomUUID(),createdAt:options.createdAt??new Date().toISOString(),project:p,drawingSettings};
  const next=normalizedRevisions([...history,record].slice(-PHOTO_DRAWING_REVISION_LIMIT),p.id);
  return {project:p,drawingSettings,revisions:next,record:next.at(-1),created:true};
}
