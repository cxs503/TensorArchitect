import {browserUUID} from './browser-ids.js';
/** Browser-independent state for source-bound sketch work and recoverable engineering inputs. */
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {normalizeSketchCandidate,sketchSHA256} from './sketch-intake.js';
import {createConstructionContext} from './construction-workflow.js';

export const CONSTRUCTION_WORKSPACE_FORMAT='tensorarchitect-construction-workspace';
export const CONSTRUCTION_WORKSPACE_MAX_BYTES=48*1024*1024;
export const CONSTRUCTION_WORKSPACE_DB='tensorarchitect-construction-workspaces-v1';
const clone=value=>structuredClone(value);
const plain=(value,label)=>{if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError(label+'格式无效');return value;};
const text=(value,max,label)=>{if(typeof value!=='string'||value.length>max)throw new TypeError(label+'文本无效');return value;};
const identifier=value=>{const id=text(value,160,'工作编号');if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(id))throw new TypeError('工作编号无效');return id;};
export function constructionNumber(value,label,{nullable=false,min=0,max=1e15}={}){
  if(value===''||value===null||value===undefined){if(nullable)return null;throw new RangeError('请填写'+label);}
  const result=typeof value==='number'?value:Number(String(value).trim());
  if(typeof value==='boolean'||typeof value==='string'&&!value.trim()||!Number.isFinite(result)||result<min||result>max)throw new RangeError(label+'须为 '+min+' 至 '+max+' 范围内的数值');
  return result;
}
export function createConstructionWorkspace({id='workspace-'+browserUUID(),now=new Date().toISOString()}={}){
  return {format:CONSTRUCTION_WORKSPACE_FORMAT,version:1,id:identifier(id),updatedAt:now,inputRevision:0,projectInputRevision:null,source:null,candidate:null,project:null,modelOrigin:null,context:null,libraryDocumentId:null,brief:'',drafts:{},geometry:{name:'',scaleMode:'points',calibrationPoints:[],unit:'',metres:'',scaleConfirmed:false,levelHeight:'',wallThickness:'',slabThickness:'',geometryConfirmed:false,openingHeights:{}},report:null};
}
export function isConstructionModelCurrent(state){return !!state.project&&(state.modelOrigin==='project'||state.projectInputRevision===state.inputRevision);}
export function constructionReviewKey(state){return isConstructionModelCurrent(state)?buildingProjectKey(state.project)+'|'+JSON.stringify(state.context??{})+'|'+JSON.stringify(state.drafts??{}):null;}
export function replaceConstructionCandidate(state,candidate){
  const normalized=normalizeSketchCandidate(candidate);
  if(state.candidate&&normalized.source.sha256!==state.candidate.source.sha256)throw new RangeError('新候选与当前原图不一致，请作为新草图导入');
  return {...state,candidate:normalized,inputRevision:state.inputRevision+1,modelOrigin:'sketch',geometry:{...state.geometry,geometryConfirmed:false},report:null};
}
export function acceptConstructionRecognition(state,candidate,{sourceSHA256,inputRevision,brief}){
  if(!state.candidate||state.candidate.source.sha256!==sourceSHA256||state.inputRevision!==inputRevision||brief!==undefined&&brief!==state.brief)throw new RangeError('识别期间草图已变化，已保留当前编辑。请在需要时重新识别');
  if(candidate?.source?.sha256!==sourceSHA256||candidate?.source?.width!==state.candidate.source.width||candidate?.source?.height!==state.candidate.source.height)throw new RangeError('识别结果与提交图片不匹配');
  return replaceConstructionCandidate(state,candidate);
}
export function attachConstructionProject(state,project,{origin='sketch',libraryDocumentId=state.libraryDocumentId}={}){
  const p=normalizeBuildingProject(project);
  const contextInput=state.context?clone(state.context):{};
  if(contextInput.projectId&&contextInput.projectId!==p.id)throw new RangeError('工程条件属于另一项目，请作为新工作恢复');
  return {...state,project:p,projectInputRevision:state.inputRevision,modelOrigin:origin,context:createConstructionContext(p,contextInput),libraryDocumentId,report:null};
}
function normalizeSource(source){
  if(source==null)return null;plain(source,'原始资料');
  if(!['image','pdf','dxf','project','manual'].includes(source.kind))throw new TypeError('原始资料类型无效');
  const out={kind:source.kind,name:text(source.name,240,'来源文件名')};
  for(const key of ['originalDataURL','imageDataURL'])if(source[key]!=null){
    const url=text(source[key],32*1024*1024,'资料内容');
    const allowed=key==='imageDataURL'?/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]*={0,2}$/:/^data:(?:image\/(?:png|jpeg)|application\/pdf);base64,[A-Za-z0-9+/]*={0,2}$/;
    if(!allowed.test(url))throw new TypeError('原始资料只支持 PNG、JPEG 或 PDF 内容');out[key]=url;
  }
  for(const key of ['originalSHA256','imageSHA256'])if(source[key]!=null){if(!/^[a-f0-9]{64}$/.test(source[key]))throw new TypeError('原始资料摘要无效');out[key]=source[key];}
  for(const key of ['width','height','pageNumber','pageCount'])if(source[key]!=null)out[key]=constructionNumber(source[key],key,{min:1,max:key==='pageCount'||key==='pageNumber'?100000:4096});
  if(source.text!=null)out.text=text(source.text,32*1024*1024,'源文件');
  if(source.mime!=null)out.mime=text(source.mime,100,'来源格式');
  return out;
}
function normalizeGeometry(value={}){
  plain(value,'尺寸');const out={name:text(value.name??'',160,'项目名称'),scaleMode:value.scaleMode==='unit'?'unit':'points',unit:text(value.unit??'',10,'单位'),calibrationPoints:[],scaleConfirmed:value.scaleConfirmed===true,geometryConfirmed:value.geometryConfirmed===true,openingHeights:{}};
  if(!Array.isArray(value.calibrationPoints??[])||(value.calibrationPoints??[]).length>2)throw new TypeError('定标点无效');
  out.calibrationPoints=(value.calibrationPoints??[]).map(p=>{if(!Array.isArray(p)||p.length!==2||p.some(x=>!Number.isFinite(x)))throw new TypeError('定标点无效');return [...p];});
  for(const key of ['metres','levelHeight','wallThickness','slabThickness']){const raw=value[key]??'';if(!['string','number'].includes(typeof raw)||String(raw).length>60)throw new TypeError('尺寸字段无效');out[key]=raw;}
  for(const [key,dimensions]of Object.entries(value.openingHeights??{})){identifier(key);plain(dimensions,'门窗高度');out.openingHeights[key]={};for(const field of ['height','sill']){const raw=dimensions[field]??'';if(!['string','number'].includes(typeof raw)||String(raw).length>60)throw new TypeError('门窗高度无效');out.openingHeights[key][field]=raw;}}
  return out;
}
/** Reports are derived and intentionally excluded; source bytes and all user inputs are retained. */
export function normalizeConstructionWorkspace(input){
  plain(input,'工作档案');if(input.format!==CONSTRUCTION_WORKSPACE_FORMAT||input.version!==1)throw new TypeError('这不是支持的草图深化工作档案');
  const result=createConstructionWorkspace({id:identifier(input.id),now:input.updatedAt});
  if(typeof input.updatedAt!=='string'||!Number.isFinite(Date.parse(input.updatedAt)))throw new TypeError('档案时间无效');
  result.inputRevision=constructionNumber(input.inputRevision??0,'草图版本',{min:0,max:Number.MAX_SAFE_INTEGER});
  result.projectInputRevision=input.projectInputRevision==null?null:constructionNumber(input.projectInputRevision,'模型来源版本',{min:0,max:Number.MAX_SAFE_INTEGER});
  if(!Number.isInteger(result.inputRevision)||result.projectInputRevision!==null&&!Number.isInteger(result.projectInputRevision))throw new TypeError('草图版本须为整数');
  result.source=normalizeSource(input.source);result.candidate=input.candidate?normalizeSketchCandidate(input.candidate):null;
  result.project=input.project?normalizeBuildingProject(input.project):null;
  result.modelOrigin=['sketch','project'].includes(input.modelOrigin)?input.modelOrigin:null;
  if(result.project&&!result.modelOrigin)throw new TypeError('模型缺少来源');
  result.context=input.context&&result.project?createConstructionContext(result.project,input.context):null;
  result.libraryDocumentId=input.libraryDocumentId==null?null:identifier(input.libraryDocumentId);
  result.brief=text(input.brief??'',2000,'图纸说明');result.geometry=normalizeGeometry(input.geometry);
  if(input.drafts!=null){plain(input.drafts,'表单草稿');const raw=JSON.stringify(input.drafts);if(raw.length>1024*1024)throw new RangeError('表单草稿过大');result.drafts=JSON.parse(raw);}
  if(result.candidate&&result.source?.imageSHA256&&result.candidate.source.sha256!==result.source.imageSHA256)throw new TypeError('候选来源与图像摘要不一致');
  return result;
}
export function serializeConstructionWorkspace(state){
  const value=normalizeConstructionWorkspace({...state,updatedAt:new Date().toISOString()});
  const result=JSON.stringify(value,null,2);if(new TextEncoder().encode(result).byteLength>CONSTRUCTION_WORKSPACE_MAX_BYTES)throw new RangeError('工作档案超过 48 MiB，请拆分原始资料');return result+'\n';
}
export function parseConstructionWorkspace(text){if(typeof text!=='string'||new TextEncoder().encode(text).byteLength>CONSTRUCTION_WORKSPACE_MAX_BYTES)throw new RangeError('工作档案须不超过 48 MiB');return normalizeConstructionWorkspace(JSON.parse(text));}
export function constructionDataURLBytes(url){const raw=atob(url.slice(url.indexOf(',')+1));return Uint8Array.from(raw,char=>char.charCodeAt(0));}
export async function verifyConstructionSources(state){
  const source=state.source;if(!source)return state;
  for(const [urlKey,hashKey]of [['originalDataURL','originalSHA256'],['imageDataURL','imageSHA256']])if(source[urlKey]){
    if(!source[hashKey]||await sketchSHA256(constructionDataURLBytes(source[urlKey]))!==source[hashKey])throw new RangeError('工作档案中的原始文件摘要不匹配，未恢复此档案');
  }
  if(source.kind==='dxf'&&state.candidate&&await sketchSHA256(source.text??'')!==state.candidate.source.sha256)throw new RangeError('DXF 原文与候选摘要不匹配');
  return state;
}
export async function openConstructionWorkspaceStore({indexedDB=globalThis.indexedDB,name=CONSTRUCTION_WORKSPACE_DB}={}){
  if(!indexedDB)throw new Error('当前浏览器无法保存工作，请使用「保存工作档案」下载');
  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open(name,1);request.onupgradeneeded=()=>{request.result.createObjectStore('workspaces',{keyPath:'id'});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('工作存储升级被其他标签页阻塞，请关闭旧标签页后重试'));});
  const transaction=(mode,run)=>new Promise((resolve,reject)=>{const tx=db.transaction('workspaces',mode);let result;const request=run(tx.objectStore('workspaces'));request.onsuccess=()=>{result=request.result;};request.onerror=()=>reject(request.error);tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error??new Error('工作保存未完成'));tx.onerror=()=>reject(tx.error);});
  return {
    async save(state){const value=normalizeConstructionWorkspace({...state,updatedAt:new Date().toISOString()});await transaction('readwrite',store=>store.put(value));return value;},
    async get(id){const value=await transaction('readonly',store=>store.get(identifier(id)));return value?normalizeConstructionWorkspace(value):null;},
    async list(){const rows=await transaction('readonly',store=>store.getAll());return rows.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(row=>({id:row.id,name:row.project?.name??row.geometry?.name??row.source?.name??'未命名工作',updatedAt:row.updatedAt,libraryDocumentId:row.libraryDocumentId,sourceName:row.source?.name??''}));},
    close(){db.close();}
  };
}
