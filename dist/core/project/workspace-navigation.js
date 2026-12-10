/** Single visible platform chrome. Legacy routes are views, not sub-platforms. */
export const WORKSPACE_VIEWS=Object.freeze({
  overview:[['index.html','项目概览']],
  sources:[['project-intake.html','资料接收'],['photo-reconstruction.html','照片重建']],
  model:[['bim.html','BIM 模型'],['building.html','建筑方案'],['construction.html','草图与出图'],['facade.html','立面与性能']],
  tasks:[['design-production.html','专业设计与计算'],['engineering.html','工程计算（兼容）'],['index.html#agent-commission','发起 Agent 任务'],['index.html#tasks','任务记录'],['building-mission.html','建筑方案任务（兼容）']],
  review:[['design-production.html#production-review','专业校审']],
  delivery:[['design-production.html#production-delivery','同版成果交付'],['native-dwg.html','DWG 转换']],
  assets:[['index.html#modules','工具目录'],['atlas.html','建筑知识与案例'],['world.html','世界建筑模型'],['legacy.html','历史研究工具']],
  operations:[['index.html#agent-runtime-check','运行诊断']]
});
const AREAS_BY_PAGE={
 'index.html':'overview','project-intake.html':'sources','photo-reconstruction.html':'sources','bim.html':'model','building.html':'model','construction.html':'model','facade.html':'model','design-production.html':'tasks','engineering.html':'tasks','agent.html':'tasks','mission.html':'tasks','building-mission.html':'tasks','native-dwg.html':'delivery','atlas.html':'assets','world.html':'assets','legacy.html':'assets'
};
export function workspaceArea(value){
 const url=new URL(value,'https://tensorarchitect.invalid/'),page=url.pathname.split('/').pop()||'index.html';
 if(page==='design-production.html'){
  if(url.hash==='#production-review')return 'review';
  if(url.hash==='#production-delivery')return 'delivery';
 }
 if(page==='index.html'){
  if(url.hash==='#modules')return 'assets';
  if(url.hash==='#agent-runtime-check')return 'operations';
  if(['#agent-commission','#tasks','#agent-brief','#hero-title'].includes(url.hash))return 'tasks';
 }
 return AREAS_BY_PAGE[page]??'overview';
}
export function homePane(value){
 const url=new URL(value,'https://tensorarchitect.invalid/');
 if(!['','index.html'].includes(url.pathname.split('/').pop()))return null;
 if(url.hash==='#tasks')return 'tasks';
 if(url.hash==='#modules')return 'assets';
 return ['tasks','operations'].includes(workspaceArea(url))?'goal':'overview';
}
export function workspaceViewLabel(value){
 const url=new URL(value,'https://tensorarchitect.invalid/'),page=url.pathname.split('/').pop()||'index.html',area=workspaceArea(url);
 const match=WORKSPACE_VIEWS[area].find(([href])=>href===page+url.hash)||WORKSPACE_VIEWS[area].find(([href])=>href===page);
 return match?.[1]??({'agent.html':'Agent 任务详情','mission.html':'建筑任务详情'}[page]||'当前工作');
}
/** Preserve legacy DOM and local tabs for the existing editing engines. Only remove redundant platform chrome. */
export function unifyLegacyHeaders(doc,shell){
 for(const header of Array.from(doc.body.children).filter(el=>el.tagName==='HEADER'&&el!==shell)){
  const local=header.querySelector('button[data-page],button[data-nav]');
  if(!local){header.hidden=true;header.dataset.projectLegacyChrome='obsolete';continue;}
  header.dataset.projectLegacyChrome='local';header.setAttribute('role','group');header.setAttribute('aria-label','当前编辑视图');
  for(const el of header.querySelectorAll('a,.brand,.header-links,.header-meta'))el.hidden=true;
  for(const nav of header.querySelectorAll('nav'))nav.setAttribute('aria-label','当前编辑工具的视图');
 }
}
