import {browserUUID,browserSHA256} from './core/browser-ids.js';
import {getPlatformLibrary,currentProjectId,ensureProjectContext,projectHref,registerProjectNavigationGuard,announceProjectSave} from './core/project/browser-context.js';
/** Agent workbench. The UI reads persisted tasks; polling never starts work. */
import {normalizeAgentScene, agentSceneMesh} from './core/agent-scene.js';
import {rasterizeBuildingFaces} from './building-viewer.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value : value?.message || value?.description || value?.title || value?.name || '';
const num = (value, digits=1) => Number.isFinite(value) ? new Intl.NumberFormat('zh-CN',{maximumFractionDigits:digits}).format(value) : '—';
const date = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Shanghai'}).format(new Date(value)) : '时间待同步';
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const DRAFT_KEY = 'tensorarchitect-agent-commission-v1';
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,119}$/;
const TABS = ['results','requirements','execution','modules','versions'];
const FORMATS = ['json','svg','obj','module','module-bundle','report','blender'];
const STATUS = {
  queued:['等待执行','muted'],running:['正在推进','active'],planning:['正在规划','active'],
  'needs-input':['等待补充条件','review'],'needs-review':['成果待审阅','review'],
  completed:['本轮已交付','complete'],failed:['执行中断','error'],paused:['已暂停','muted'],cancelled:['已取消','muted']
};
const STAGE = {
  queued:'任务已保存，等待执行',planning:'正在理解目标并检索可复用能力',developing:'正在开发本次需要的模块',
  executing:'正在运行模块并生成实际模型',checking:'正在检查本次成果',delivering:'正在整理成果与可复用资产',
  completed:'本轮成果已保存','needs-review':'成果与检查已保留，等待你的取舍','needs-input':'需要补充条件后继续',failed:'执行中断，已有记录保留'
};
export const AGENT_PROMPTS = Object.freeze({
  park:'设计一个 100 × 80 米的社区公园。设置环形步道、儿童活动区、安静休憩区和遮阴树木，保留西侧入口。请生成可编辑场景和总平面，检查对象是否位于场地内以及步道是否连通，明确未验证的要求。',
  pavilion:'在 40 × 30 米的场地上设计一座小型展亭，包含展览空间、开放休憩区和连接入口的步道。希望形态轻盈、层次清楚，产出可编辑场景、模型和总平面，并列出尚需深化的专业事项。',
  plaza:'设计一处 60 × 45 米的社区广场，包含遮阴设施、座椅、绿化和一片开放活动区域。让南北入口连通，形成真实可编辑模型，检查空间和路径，并保留设计假设。'
});

export function agentTaskPresentation(status) {
  const [label,tone] = STATUS[status] || ['状态待确认','muted'];
  return {label,tone};
}
export function agentTaskIsActive(task) { return ['queued','running','planning'].includes(task?.status); }
export function agentCanContinue(task) {
  return !!task?.id && ['needs-input','needs-review','completed','failed','paused'].includes(task.status)
    && task.readOnly !== true && task.canContinue !== false && task.budget?.exhausted !== true
    && !(Number.isFinite(task.budget?.maxRounds) && task.iteration >= task.budget.maxRounds)
    && !(Number.isFinite(task.budget?.maxModelCalls) && task.budget.modelCalls >= task.budget.maxModelCalls);
}
export function agentTaskPayload({brief,title='',conditions='',idempotencyKey}={}) {
  if (typeof brief !== 'string' || !brief.trim()) throw new Error('请描述这次想完成的设计目标。');
  if (typeof conditions !== 'string' || conditions.length > 2000) throw new Error('补充条件应在 2000 字以内。');
  const combined = brief.trim() + (conditions.trim() ? '\n\n补充条件：\n' + conditions.trim() : '');
  if (combined.length > 6000) throw new Error('设计目标与补充条件合计应在 6000 字以内。');
  if (typeof title !== 'string' || title.length > 120) throw new Error('任务名称应在 120 字以内。');
  const payload = {brief:combined};
  if (title.trim()) payload.title = title.trim();
  if (idempotencyKey) payload.idempotencyKey = idempotencyKey;
  return payload;
}
export function agentFeedbackPayload(task,feedback,idempotencyKey) {
  if (!agentCanContinue(task)) throw new Error('当前任务尚不能继续修改，请先刷新实际状态。');
  if (typeof feedback !== 'string' || !feedback.trim() || feedback.trim().length > 6000) throw new Error('请填写 1–6000 字的修改要求。');
  if (!Number.isSafeInteger(task.revision) || task.revision < 0) throw new Error('尚未取得有效任务版本，请刷新后再试。');
  return {feedback:feedback.trim(),expectedRevision:task.revision,...(idempotencyKey?{idempotencyKey}:{})};
}
export function agentSubmissionIdentity(payload, previous, newKey) {
  const copy = {...payload}; delete copy.idempotencyKey;
  const signature = JSON.stringify(copy);
  if (previous?.signature === signature && typeof previous.key === 'string') return previous;
  return {signature,key:newKey()};
}
export function agentCheckCounts(analysis) {
  const result = {pass:0,fail:0,unknown:0};
  for (const check of list(analysis?.checks)) result[check.status === 'pass' ? 'pass' : check.status === 'fail' ? 'fail' : 'unknown']++;
  return result;
}
function matchesProject(task,projectId,hasLocalReference) {
  return !projectId||(task.projectBasis?task.projectBasis.projectId===projectId:hasLocalReference);
}
export function agentTaskURL(id,iteration) {
  if (!TASK_ID.test(id||'')) return null;
  if (iteration !== undefined && (!Number.isSafeInteger(iteration) || iteration < 1)) return null;
  return './agent.html?id='+encodeURIComponent(id)+(iteration===undefined?'':'&iteration='+iteration);
}
export function agentArtifactURL(task,format,{iteration}={}) {
  if (!TASK_ID.test(task?.id || '') || !FORMATS.includes(format)) return null;
  if (['json','svg','obj','blender'].includes(format) && !task.scene) return null;
  if (['module','module-bundle'].includes(format) && !task.module?.id && !task.module?.codeHash) return null;
  if (iteration !== undefined && (!Number.isSafeInteger(iteration) || iteration < 1)) return null;
  const query=[];
  if (iteration !== undefined) query.push('iteration='+iteration);
  if (Number.isSafeInteger(task.revision)) query.push('revision='+task.revision);
  const suffix=query.length?'?'+query.join('&'):'';
  return '/api/agent/tasks/' + encodeURIComponent(task.id) + '/artifacts/' + format + suffix;
}
export function agentModulePresentation(module) {
  if (!module) return {label:'模块待确定',tone:'muted'};
  if (module.reused === true) return {label:'复用已有模块',tone:'complete'};
  if (module.reused === false) return {label:'本次开发模块',tone:'active'};
  return {label:'已记录使用模块',tone:'muted'};
}
export async function agentRequest(path,{method='GET',body,fetcher=globalThis.fetch,signal,timeoutMs=35000}={}) {
  if (!/^\/api\/agent(?:\/|$)/.test(path) || path.includes('..') || path.includes('\\')) throw new Error('任务请求地址无效。');
  const controller = signal ? null : new AbortController(), activeSignal = signal || controller.signal;
  const timer = controller ? setTimeout(()=>controller.abort(),timeoutMs) : null;
  try {
    const response = await fetcher(path,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:activeSignal});
    let result;
    try { result = await response.json(); } catch { throw Object.assign(new Error('任务服务未返回可读取的结果，请稍后刷新。'),{status:response.status}); }
    if (!response.ok) throw Object.assign(new Error(result?.error?.message || result?.message || '本次请求未完成。'),{status:response.status,code:result?.error?.code,task:result?.task,details:result});
    return result;
  } catch (error) {
    if (controller?.signal.aborted) throw new Error('请求等待时间较长。请刷新查看实际状态；已经保存的任务仍可能在后台执行。');
    throw error;
  } finally { if (timer) clearTimeout(timer); }
}

/** Orthographic projection keeps real scene scale and Z-up coordinates. */
export function projectAgentMesh(mesh,{width=800,height=500,yaw=-.62,pitch=.68,zoom=1,pan={x:0,y:0},mode='3d',pixelScale=1}={}) {
  if (!mesh?.vertices?.length || !mesh?.faces?.length) return {faces:[],scale:1,projectPoint:()=>null};
  const min=mesh.bounds.min,max=mesh.bounds.max,centre=[(min[0]+max[0])/2,(min[1]+max[1])/2,(min[2]+max[2])/2];
  const angle=mode==='plan'?0:yaw,elevation=mode==='plan'?Math.PI/2:pitch;
  const c=Math.cos(angle),s=Math.sin(angle),ce=Math.cos(elevation),se=Math.sin(elevation);
  const camera=p=>{const x=p[0]-centre[0],y=p[1]-centre[1],z=p[2]-centre[2],d=y*c-x*s;return {x:x*c+y*s,y:-z*ce-d*se,depth:d*ce+z*se};};
  const projected=mesh.vertices.map(camera);
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const p of projected){minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y);}
  const scale=Math.max(.0001,Math.min(Math.max(1,width-72*pixelScale)/(maxX-minX||1),Math.max(1,height-72*pixelScale)/(maxY-minY||1))*zoom);
  const ox=width/2-(minX+maxX)/2*scale+(pan.x||0)*pixelScale,oy=height/2-(minY+maxY)/2*scale+(pan.y||0)*pixelScale;
  const screen=p=>({x:ox+p.x*scale,y:oy+p.y*scale,depth:p.depth});
  const faces=mesh.faces.map(face=>{
    const a=mesh.vertices[face.indices[0]],b=mesh.vertices[face.indices[1]],d=mesh.vertices[face.indices[2]],u=b.map((v,i)=>v-a[i]),v=d.map((n,i)=>n-a[i]);
    const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...normal)||1;
    const light=Math.abs((normal[0]*-.35+normal[1]*-.45+normal[2]*.82)/length),tone=mode==='plan'?1:.72+.27*light;
    return {points:face.indices.map(index=>screen(projected[index])),fill:face.color||'#8ca59a',tone,id:face.objectId,kind:'scene-object',objectKind:face.kind};
  });
  return {faces,scale,projectPoint:p=>screen(camera(p))};
}

class AgentSceneViewer {
  constructor(canvas,{onSelect=()=>{},onError=()=>{}}={}) {
    this.canvas=canvas; this.ctx=canvas.getContext('2d',{alpha:false});
    if (!this.ctx) throw new Error('浏览器暂不支持模型画布。');
    this.onSelect=onSelect;this.onError=onError;this.scene=null;this.mesh=null;this.mode='3d';this.yaw=-.62;this.pitch=.68;this.zoom=1;this.pan={x:0,y:0};this.selection=null;this.frame=0;this.drag=null;this.handlers=[];
    const on=(name,fn,options)=>{canvas.addEventListener(name,fn,options);this.handlers.push([name,fn,options]);};
    on('pointerdown',e=>{if(e.button!==0)return;this.drag={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);});
    on('pointermove',e=>{const d=this.drag;if(!d||d.id!==e.pointerId)return;const dx=e.clientX-d.lastX,dy=e.clientY-d.lastY;d.lastX=e.clientX;d.lastY=e.clientY;d.moved ||=Math.hypot(e.clientX-d.x,e.clientY-d.y)>4;if(this.mode==='3d'&&!e.shiftKey){this.yaw+=dx*.008;this.pitch=clamp(this.pitch+dy*.006,.15,1.45);}else{this.pan.x+=dx;this.pan.y+=dy;}this.draw();});
    on('pointerup',e=>{const d=this.drag;if(!d||d.id!==e.pointerId)return;this.drag=null;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(!d.moved){const rect=canvas.getBoundingClientRect(),r=this.raster,x=Math.floor((e.clientX-rect.left)*(r?.width||1)/this.width),y=Math.floor((e.clientY-rect.top)*(r?.height||1)/this.height);if(r&&x>=0&&y>=0&&x<r.width&&y<r.height){const face=r.faces[r.owners[y*r.width+x]];if(face?.id&&face.id!=='site')this.select(face.id);}}this.draw();});
    on('pointercancel',()=>{this.drag=null;this.draw();});
    on('wheel',e=>{e.preventDefault();this.zoom=clamp(this.zoom*Math.exp(-e.deltaY*.0013),.3,6);this.draw();},{passive:false});
    on('keydown',e=>{let used=true;switch(e.key){case '0':this.reset();break;case '+':case '=':this.zoom=clamp(this.zoom*1.15,.3,6);break;case '-':this.zoom=clamp(this.zoom/1.15,.3,6);break;case 'ArrowLeft':this.mode==='3d'?this.yaw-=.12:this.pan.x-=20;break;case 'ArrowRight':this.mode==='3d'?this.yaw+=.12:this.pan.x+=20;break;case 'ArrowUp':this.mode==='3d'?this.pitch=clamp(this.pitch+.09,.15,1.45):this.pan.y-=20;break;case 'ArrowDown':this.mode==='3d'?this.pitch=clamp(this.pitch-.09,.15,1.45):this.pan.y+=20;break;default:used=false;}if(used){e.preventDefault();this.draw();}});
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(canvas);this.resize();
  }
  resize() { const r=this.canvas.getBoundingClientRect();this.width=Math.max(200,r.width);this.height=Math.max(250,r.height);const dpr=Math.min(globalThis.devicePixelRatio||1,1.5);this.canvas.width=Math.ceil(this.width*dpr);this.canvas.height=Math.ceil(this.height*dpr);this.ctx.setTransform(dpr,0,0,dpr,0,0);this.draw(); }
  setScene(scene) { this.scene=normalizeAgentScene(scene);this.mesh=agentSceneMesh(this.scene);if(!this.scene.objects.some(o=>o.id===this.selection))this.selection=null;this.draw(); }
  select(id) { this.selection=id;this.onSelect(this.scene?.objects.find(o=>o.id===id)||null);this.draw(); }
  setMode(mode) { this.mode=mode==='plan'?'plan':'3d';this.reset(); }
  reset() { this.zoom=1;this.pan={x:0,y:0};this.yaw=-.62;this.pitch=.68;this.draw(); }
  draw() { cancelAnimationFrame(this.frame);this.frame=requestAnimationFrame(()=>this.paint()); }
  paint() {
    if(!this.mesh||!this.canvas.isConnected)return;
    try {
      const pixelScale=this.drag?.moved ? .75 : Math.min(globalThis.devicePixelRatio||1,1.15),width=Math.max(1,Math.ceil(this.width*pixelScale)),height=Math.max(1,Math.ceil(this.height*pixelScale));
      const projected=projectAgentMesh(this.mesh,{width,height,pixelScale,yaw:this.yaw,pitch:this.pitch,zoom:this.zoom,pan:this.pan,mode:this.mode});
      const raster=rasterizeBuildingFaces(projected.faces,width,height,{background:'#edf3ef',outlines:!!this.selection,selection:this.selection?{kind:'scene-object',id:this.selection}:null,pixelScale});
      this.offscreen ||= document.createElement('canvas');this.offscreen.width=width;this.offscreen.height=height;
      this.offscreen.getContext('2d').putImageData(new ImageData(raster.data,width,height),0,0);this.ctx.drawImage(this.offscreen,0,0,this.width,this.height);
      this.raster={width,height,owners:raster.owners,faces:projected.faces};
      const metres=Math.max(.1,Math.pow(10,Math.floor(Math.log10(Math.max(this.mesh.bounds.width,this.mesh.bounds.depth)/5||1)))),pixels=projected.scale*metres/pixelScale;
      this.ctx.strokeStyle='#4b6d58';this.ctx.lineWidth=2;this.ctx.beginPath();this.ctx.moveTo(20,this.height-23);this.ctx.lineTo(20+pixels,this.height-23);this.ctx.stroke();this.ctx.fillStyle='#5d7967';this.ctx.font='14px system-ui,sans-serif';this.ctx.fillText(num(metres)+' m',20,this.height-33);
      if(this.mode==='plan'){this.ctx.textAlign='right';this.ctx.fillText('N ↑',this.width-20,27);this.ctx.textAlign='left';}
    } catch(error) { this.onError(error); }
  }
  destroy() { this.observer.disconnect();for(const handler of this.handlers)this.canvas.removeEventListener(...handler);cancelAnimationFrame(this.frame); }
}

function saved(key) { try { return JSON.parse(localStorage.getItem(key)||'null'); } catch { return null; } }
function save(key,value) { try { localStorage.setItem(key,JSON.stringify(value)); } catch {} }
function badge(label,tone='muted') { return '<span class="status-badge" data-tone="'+esc(tone)+'">'+esc(label)+'</span>'; }
function empty(title,message) { return '<div class="empty-state"><h3>'+esc(title)+'</h3><p>'+esc(message)+'</p></div>'; }
function errorInto(element,error) { element.textContent=error?.message||String(error);element.hidden=false; }
function clearError(element) { element.textContent='';element.hidden=true; }
function rawDetails(value,label='查看完整记录') { let json;try{json=JSON.stringify(value,null,2);}catch{return '';}if(!json)return '';return '<details class="raw-detail"><summary>'+esc(label)+'</summary><pre>'+esc(json.slice(0,40000))+(json.length>40000?'\n…完整记录请下载。':'')+'</pre></details>'; }
function bulletList(values) { const items=list(values);return items.length?'<ul class="detail-list">'+items.map(item=>'<li>'+esc(text(item)||JSON.stringify(item))+'</li>').join('')+'</ul>':''; }

/** A goal can move to another workbench before any remote task is submitted. */
export function createAgentHomeNavigationGuard({isBusy,readPayload,hasProject,ensureProject,persist,flush,readSavedFingerprint}) {
  let operation=null;
  return ()=>{
    if(operation)return operation;
    operation=(async()=>{
      if(isBusy())throw new Error('设计任务正在提交，请确认任务创建结果后再切换项目。');
      const value=readPayload(),draft=value.draft??{},hasInput=[draft.brief,draft.title,draft.conditions].some(value=>typeof value==='string'&&value.trim())||draft.pending!=null||value.taskRefs?.length>0;
      if(!hasProject()&&hasInput)await ensureProject();
      if(isBusy())throw new Error('设计任务正在提交，请确认任务创建结果后再切换项目。');
      await persist();await flush();
      if(isBusy())throw new Error('设计任务正在提交，请确认任务创建结果后再切换项目。');
      if(JSON.stringify(readPayload())!==readSavedFingerprint())throw new Error('保存期间设计目标又有修改，请完成输入后再切换。');
    })().finally(()=>{operation=null;});
    return operation;
  };
}

async function installHome(doc) {
  const loadingControls=[...doc.querySelectorAll('#agent-commission input,#agent-commission textarea,#agent-commission button')].map(element=>({element,disabled:element.disabled}));
  for(const {element} of loadingControls)element.disabled=true;
  const $=id=>doc.getElementById(id);let projectId=currentProjectId(),workspaceRevision=0,taskRefs=[],project=null,saveQueue=Promise.resolve(),lastSaved=null,projectCreation=null;
  if(projectId){project=await(await getPlatformLibrary()).get(projectId);if(!project)throw new Error('所选工程项目不存在，未读取其他项目的设计目标。');}
  const snapshot=projectId?await(await getPlatformLibrary()).getWorkspace(projectId,'agent'):null;
  let draft=projectId?(snapshot?.payload?.draft??{}):(saved(DRAFT_KEY)||{});
  if (projectId && !snapshot?.payload?.draft) {
    const intake=await (await getPlatformLibrary()).getWorkspace(projectId,'intake');
    const dossier=intake?.payload?.dossier;
    if (dossier?.id && dossier.id===intake.payload.intakeId && typeof dossier.brief==='string' && dossier.brief.trim()) {
      const note=doc.createElement('p');
      note.id='agent-intake-brief-source';
      if (dossier.brief.length<=6000) {
        draft={brief:dossier.brief,title:typeof dossier.name==='string'&&dossier.name.length<=120?dossier.name:'',
          projectBasis:{projectId,dossierId:dossier.id,sourceRevision:dossier.sourceRevision,briefSHA256:await browserSHA256(dossier.brief)}};
        note.textContent='已从本项目资料 r'+dossier.sourceRevision+' 填入任务书，可在提交前编辑。';
      } else {
        note.textContent='项目任务书超过 6000 字，请从资料中选择此次任务的范围。';
      }
      const link=doc.createElement('a');link.href=projectHref('/project-intake.html',project);
      link.textContent='查看项目资料';note.append(' ',link);$('agent-brief').after(note);
    }
  }
  workspaceRevision=snapshot?.revision??0;taskRefs=snapshot?.payload?.taskRefs??[];
  let configured=false,busy=false,modules=[],filter='all',pending=draft.pending||null;
  for(const [id,key] of [['agent-brief','brief'],['agent-title','title'],['agent-conditions','conditions']])if(typeof draft[key]==='string')$(id).value=draft[key];
  for(const {element,disabled} of loadingControls)element.disabled=disabled;
  const payload=()=>({draft:{brief:$('agent-brief').value,title:$('agent-title').value,conditions:$('agent-conditions').value,pending,...(draft.projectBasis?{projectBasis:draft.projectBasis}:{})},taskRefs:[...taskRefs]});
  lastSaved=JSON.stringify(payload());
  const ensureHomeProject=()=>{
    if(projectId)return Promise.resolve(project);
    return projectCreation??=(ensureProjectContext({name:$('agent-title').value.trim()||$('agent-brief').value.trim().slice(0,60)||'设计项目',stage:'S1'}).then(value=>{project=value;projectId=value.id;lastSaved=null;return value;}).finally(()=>{projectCreation=null;}));
  };
  const store=()=>{
    const captured=payload(),fingerprint=JSON.stringify(captured);
    if(!projectId){try{localStorage.setItem(DRAFT_KEY,JSON.stringify(captured.draft));lastSaved=fingerprint;return Promise.resolve();}catch(error){return Promise.reject(new Error('设计目标尚未保存，请保留当前页面。'+error.message));}}
    const operation=saveQueue.catch(()=>{}).then(async()=>{if(fingerprint===lastSaved)return;const record=await(await getPlatformLibrary()).saveWorkspace(projectId,'agent',captured,{expectedRevision:workspaceRevision,source:{kind:'agent-home-local-references'}});workspaceRevision=record.revision;lastSaved=fingerprint;announceProjectSave('agent',record.revision);});
    saveQueue=operation;return operation;
  };
  const keepDraft=()=>store().catch(error=>errorInto($('agent-form-error'),error));
  $('agent-commission').addEventListener('input',keepDraft);
  for(const button of doc.querySelectorAll('[data-prompt]'))button.addEventListener('click',()=>{$('agent-brief').value=AGENT_PROMPTS[button.dataset.prompt];pending=null;delete draft.projectBasis;$('agent-intake-brief-source')?.remove();keepDraft();$('agent-brief').focus();});
  registerProjectNavigationGuard(createAgentHomeNavigationGuard({isBusy:()=>busy,readPayload:payload,hasProject:()=>!!projectId,ensureProject:ensureHomeProject,persist:store,flush:()=>saveQueue,readSavedFingerprint:()=>lastSaved}));
  async function service() {
    try {
      const result=await agentRequest('/api/agent/status');configured=result.configured===true;
      $('agent-service').textContent=configured?'Agent 服务已连接':'Agent 服务待连接';$('agent-service').dataset.ready=String(configured);
      $('agent-public-note').hidden=result.publicAccess!==true;
      const reason=list(result.reasons).map(text).filter(Boolean).join(' ');
      $('agent-service-message').hidden=configured&&!reason;$('agent-service-message').textContent=reason||result.message||'暂时不能启动任务，输入会保留在当前浏览器。';
    } catch(error) { configured=false;$('agent-service').textContent='暂时无法连接';$('agent-service').dataset.ready='false';$('agent-service-message').hidden=false;$('agent-service-message').textContent=error.message+' 你的输入会保留。'; }
    $('agent-submit').disabled=busy||!configured;
  }
  async function tasks() {
    $('refresh-agent-tasks').disabled=true;
    try {
      const result=await agentRequest('/api/agent/tasks'),items=list(result.tasks).filter(task=>TASK_ID.test(task.id||'')&&matchesProject(task,projectId,taskRefs.some(ref=>ref.id===task.id)));
      $('tasks-title').textContent=projectId?'本项目的设计任务与成果':'当前访客会话的设计任务';
      $('agent-tasks').innerHTML=items.length?items.slice(0,18).map(task=>{const status=agentTaskPresentation(task.status),module=agentModulePresentation(task.module),href=project?projectHref(agentTaskURL(task.id),project):agentTaskURL(task.id);return '<a class="task-card" data-project-explicit href="'+esc(href)+'"><div class="task-card-head">'+badge(status.label,status.tone)+'<time>'+esc(date(task.updatedAt||task.createdAt))+'</time></div><h3>'+esc(task.title||'设计任务')+'</h3><p>'+esc(task.brief||task.summary||STAGE[task.stage]||'打开任务查看实际记录。')+'</p><div class="task-card-bottom"><span>'+esc(task.scene||task.hasScene||task.objectCount>0?'已保存模型'+(task.objectCount?' · '+num(task.objectCount,0)+' 个对象':''):STAGE[task.stage]||status.label)+'</span><span>'+esc(task.module?module.label:'查看任务')+'</span></div></a>';}).join(''):empty(projectId?'本项目尚无可读取的设计任务':'从一个新目标开始','任务访问以当前访客会话实际权限为准。创建后的任务会关联当前项目；旧任务不会按名称自动并入。');
    } catch(error) { $('agent-tasks').innerHTML=empty('暂时无法读取任务',error.message); }
    finally { $('refresh-agent-tasks').disabled=false; }
  }
  function renderModules() {
    const items=modules.filter(item=>filter==='all'||item.group===filter);
    $('agent-modules').innerHTML=items.length?items.map(module=>{
      const scope=module.verification?.scope||module.validation?.scope||module.scope,validation=module.validation;
      const note=module.group==='built-in'?(module.availability==='external-adapter'?'外部工具适配 · 连接以实际任务为准':'平台已有工具'):'任务中沉淀 · '+num(module.reuseCount??0,0)+' 次复用';
      return '<article class="module-card"><div class="module-card-top"><span>'+esc(module.group==='built-in'?'已有工具':'任务模块')+'</span><span>v'+esc(module.version||'版本待记录')+'</span></div><h3>'+esc(module.name||module.id)+'</h3><p>'+esc(module.description||'查看适用范围与验证记录后使用。')+'</p><p class="module-foot">'+esc(note)+'</p><details><summary>适用范围与验证</summary><p>'+esc(typeof scope==='string'?scope:scope?JSON.stringify(scope):'适用范围以模块记录和实际输入为准。')+'</p>'+rawDetails(module.verification||validation||{},'验证记录')+(module.codeHash?'<p>源码指纹 '+esc(module.codeHash)+'</p>':'')+'</details></article>';
    }).join(''):empty('尚无'+(filter==='developed'?'任务中沉淀的模块':'匹配模块'),'任务执行后，有复用价值的能力会保留在这里。');
  }
  async function loadModules() {
    $('refresh-agent-modules').disabled=true;
    try { const result=await agentRequest('/api/agent/modules');modules=[...list(result.tools).map(item=>({...item,group:'built-in'})),...list(result.modules).map(item=>({...item,group:'developed'}))];renderModules(); }
    catch(error){$('agent-modules').innerHTML=empty('暂时无法读取模块',error.message);}
    finally{$('refresh-agent-modules').disabled=false;}
  }
  for(const button of doc.querySelectorAll('[data-module-filter]'))button.addEventListener('click',()=>{filter=button.dataset.moduleFilter;for(const other of doc.querySelectorAll('[data-module-filter]')){other.classList.toggle('is-active',other===button);other.setAttribute('aria-pressed',String(other===button));}renderModules();});
  $('refresh-agent-tasks').addEventListener('click',()=>Promise.allSettled([service(),tasks()]));
  $('refresh-agent-modules').addEventListener('click',loadModules);
  const runtimeButton=$('agent-runtime-check'),runtimeMessage=$('agent-runtime-check-message');
  if(runtimeButton&&runtimeMessage)runtimeButton.addEventListener('click',async()=>{
    runtimeButton.disabled=true;runtimeMessage.hidden=false;runtimeMessage.textContent='正在核验任务执行服务，不会创建项目或设计任务。';
    try{
      let result;
      try{result=await agentRequest('/api/agent/runtime-check');}
      catch(error){if(error.details?.format==='tensorarchitect-agent-runtime-check')result=error.details;else throw error;}
      if(result.status==='passed'&&result.executed===true)runtimeMessage.textContent='固定样例运行核验通过。任务是否可以启动，以当前服务状态为准。';
      else if(result.status==='unconfigured')runtimeMessage.textContent='自主模块执行暂未接通。现有专业计算与出图可以继续使用，你填写的需求会保留。';
      else runtimeMessage.textContent='任务执行核验未通过，尚不能确认自主模块可用。现有专业工具仍可单独使用。';
      await service();
    }catch(error){runtimeMessage.textContent='暂时无法完成执行核验。'+error.message+' 你的输入会保留。';}
    finally{runtimeButton.disabled=false;}
  });
  $('agent-commission').addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!configured)return;busy=true;$('agent-submit').disabled=true;$('agent-submit').textContent='正在创建任务…';clearError($('agent-form-error'));
    try {
      await ensureHomeProject();
      const payload=agentTaskPayload({brief:$('agent-brief').value,title:$('agent-title').value,conditions:$('agent-conditions').value});
      if(draft.projectBasis?.projectId===projectId)payload.projectBasis=draft.projectBasis;
      pending=agentSubmissionIdentity(payload,pending,()=>'create-'+browserUUID());payload.idempotencyKey=pending.key;await store();
      const result=await agentRequest('/api/agent/tasks',{method:'POST',body:payload});
      if(!TASK_ID.test(result.task?.id||''))throw new Error('服务未返回任务编号，请刷新任务列表确认实际状态。');
      if(!taskRefs.some(ref=>ref.id===result.task.id))taskRefs.push({id:result.task.id,createdAt:result.task.createdAt??new Date().toISOString()});
      const submitted=pending;pending=null;try{await store();}catch(error){pending=submitted;throw new Error('任务 '+result.task.id+' 已创建，但项目关联未保存：'+error.message+' 请保留页面并重试同一任务。');}
      location.assign(projectHref('./agent.html?id='+encodeURIComponent(result.task.id),project));
    } catch(error){errorInto($('agent-form-error'),error);}
    finally{busy=false;$('agent-submit').disabled=!configured;$('agent-submit').textContent='开始设计';}
  });
  await Promise.allSettled([service(),tasks(),loadModules()]);
}

async function installTask(doc) {
  const $=id=>doc.getElementById(id),query=new URLSearchParams(location.search),id=query.get('id'),iteration=query.has('iteration')?Number(query.get('iteration')):undefined,historical=iteration!==undefined;
  if(!TASK_ID.test(id||'')){ $('task-loading').innerHTML=empty('还没有选择任务','从首页打开一个已保存任务，或提出新的设计目标。')+'<p><a class="button primary" href="./">返回任务工作台</a></p>';return; }
  const projectId=currentProjectId();let project=null,hasLocalReference=false;
  function showProjectMismatch() {
    $('task-loading').innerHTML=empty('任务与当前项目不匹配','请从所属项目的任务列表打开此任务。')+
      '<p><a class="button primary" href="./index.html">返回项目总览</a></p>';
  }
  if(projectId){
    const library=await getPlatformLibrary();project=await library.get(projectId);
    if(!project)return showProjectMismatch();
    const workspace=await library.getWorkspace(projectId,'agent');
    hasLocalReference=workspace?.payload?.taskRefs?.some(ref=>ref.id===id)??false;
  }
  const isCurrentTask=task=>task?.id===id&&matchesProject(task,projectId,hasLocalReference);
  const taskLink=round=>{const href=agentTaskURL(id,round);return href&&project?projectHref(href,project):href;};
  if(!taskLink(iteration)){ $('task-loading').innerHTML=empty('版本编号无效','请从任务的版本列表重新打开已保存成果。')+'<p><a class="button primary" data-project-explicit href="'+esc(taskLink())+'">打开当前任务</a></p>';return; }
  if(historical){$('task-latest').hidden=false;$('task-latest').href=taskLink();$('task-latest').setAttribute('data-project-explicit','');}
  const stateKey='tensorarchitect-agent-task-'+id,local=saved(stateKey)||{};
  const state={task:null,tab:TABS.includes(location.hash.slice(1))?location.hash.slice(1):TABS.includes(local.tab)?local.tab:'results',busy:false,fetching:false,poll:null,disposed:false,viewer:null,sceneSignature:null,readAt:null,pending:local.pending||null};
  $('agent-feedback').value=typeof local.feedback==='string'?local.feedback:'';
  const store=()=>save(stateKey,{tab:state.tab,feedback:$('agent-feedback').value,pending:state.pending});
  $('agent-feedback').addEventListener('input',store);
  function tab(next,write=true) { state.tab=TABS.includes(next)?next:'results';for(const button of doc.querySelectorAll('[data-tab]')){const active=button.dataset.tab===state.tab;button.classList.toggle('is-active',active);button.setAttribute('aria-selected',String(active));}for(const panel of doc.querySelectorAll('[data-panel]'))panel.hidden=panel.dataset.panel!==state.tab;if(write)history.replaceState(null,'',location.pathname+location.search+'#'+state.tab);store();if(state.tab==='results')state.viewer?.resize(); }
  for(const button of doc.querySelectorAll('[data-tab]'))button.addEventListener('click',()=>tab(button.dataset.tab));
  window.addEventListener('hashchange',()=>tab(location.hash.slice(1),false));
  function chooseObject(object) { $('scene-selected').textContent=object?object.name+' · '+object.kind:'点选对象查看名称';for(const button of doc.querySelectorAll('[data-object]'))button.classList.toggle('is-selected',button.dataset.object===object?.id); }
  function renderScene(task) {
    if(!task.scene){$('agent-scene').hidden=true;$('scene-empty').hidden=false;$('scene-caption').textContent='模型生成后将在这里显示。';$('scene-metrics').innerHTML='';$('scene-objects').innerHTML='<p class="muted">尚无模型对象。</p>';$('scene-object-count').textContent='';return;}
    const signature=JSON.stringify(task.scene);
    if(signature!==state.sceneSignature){
      try {
        $('agent-scene').hidden=false;$('scene-empty').hidden=true;
        state.viewer ||= new AgentSceneViewer($('agent-scene'),{onSelect:chooseObject,onError:error=>{$('scene-caption').textContent='视图暂不可用：'+error.message;}});
        state.viewer.setScene(task.scene);state.viewer.resize();state.sceneSignature=signature;
        $('scene-caption').textContent=(agentTaskIsActive(task)?'已保存成果的':'本版本的')+'参数化几何预览 · '+task.scene.objects.length+' 个对象';
        $('scene-objects').innerHTML=task.scene.objects.map(object=>'<button type="button" class="object-row" data-object="'+esc(object.id)+'"><span class="object-name"><i style="background:'+esc(/^#[0-9a-f]{6}$/i.test(object.material?.color||'')?object.material.color:'#8ca59a')+'" aria-hidden="true"></i>'+esc(object.name)+'</span><small>'+esc(object.kind)+'</small></button>').join('');
        for(const button of doc.querySelectorAll('[data-object]'))button.addEventListener('click',()=>state.viewer?.select(button.dataset.object));
        $('scene-object-count').textContent=task.scene.objects.length+' 个对象';
      } catch(error) { $('agent-scene').hidden=true;$('scene-empty').hidden=false;$('scene-empty').innerHTML='<h3>当前模型无法显示</h3><p>'+esc(error.message)+'</p>';$('scene-caption').textContent='模型格式需要修复，原始成果仍保留。'; }
    }
    const metrics=task.analysis?.metrics;
    $('scene-metrics').innerHTML=metrics?[['场地面积',metrics.siteAreaM2,'m²'],['模型对象',metrics.objectCount,'个'],['路径总长度',metrics.pathLengthM,'m']].map(([label,value,unit])=>'<div><strong>'+num(value)+(Number.isFinite(value)?'<small>'+unit+'</small>':'')+'</strong><span>'+label+'</span></div>').join(''):'';
  }
  function renderChecks(task) {
    const checks=list(task.analysis?.checks),counts=agentCheckCounts(task.analysis);
    $('task-check-counts').innerHTML=checks.length?badge(num(counts.pass,0)+' 项通过','complete')+badge(num(counts.fail,0)+' 项待修改',counts.fail?'error':'muted')+badge(num(counts.unknown,0)+' 项待验证','review'):'';
    $('task-checks').innerHTML=checks.length?checks.map(check=>'<article class="check-row">'+badge(check.status==='pass'?'通过':check.status==='fail'?'未通过':'尚未验证',check.status==='pass'?'complete':check.status==='fail'?'error':'review')+'<div><h3>'+esc(check.title||check.code||'检查项')+'</h3><p>'+esc(check.message||'详细记录请查看任务报告。')+'</p>'+(list(check.objectIds).length?'<small>关联对象：'+esc(check.objectIds.join('、'))+'</small>':'')+(check.evidence?rawDetails(check.evidence,'查看检查依据'):'')+'</div></article>').join(''):empty('尚无本次成果的检查结果','模块已有的验证记录不会替代本次模型的检查。');
  }
  function renderRequirements(task) {
    $('task-brief').textContent=(task.brief||'')+(task.projectBasis?
      '\n\n任务书来源：'+task.projectBasis.dossierId+' · r'+task.projectBasis.sourceRevision+' · SHA-256 '+task.projectBasis.briefSHA256:'');
    const requirement=task.requirements,plan=task.plan;
    $('task-requirements').innerHTML=requirement?'<p class="preserve-lines">'+esc(requirement.intent||'已保存结构化任务要求。')+'</p>'+bulletList(requirement.criteria)+((requirement.manualChecks||[]).length?'<h3>需继续确认</h3>'+bulletList(requirement.manualChecks):'')+rawDetails(requirement,'查看结构化要求'):'<p class="muted">等待 Agent 理解委托。</p>';
    $('task-plan').innerHTML=plan?'<p class="preserve-lines">'+esc(plan.summary||plan.intent||'执行计划已保留。')+'</p>'+((plan.capabilities||[]).length?'<h3>需要的能力</h3>'+bulletList(plan.capabilities):'')+((plan.gaps||[]).length?'<h3>待补齐的能力</h3>'+bulletList(plan.gaps):'')+rawDetails(plan,'查看实际计划'):'<p class="muted">尚未形成执行计划。</p>';
  }
  function renderModule(task) {
    const module=task.module,source=typeof module?.source==='string'?module.source:typeof module?.code==='string'?module.code:'';
    const moduleStatus=agentModulePresentation(module);
    $('task-module').innerHTML=module?badge(moduleStatus.label,moduleStatus.tone)+'<h3 style="margin-top:18px">'+esc(module.name||module.id||'任务模块')+'</h3><p class="muted">'+esc(module.description||'本次任务使用的可追溯实现。')+'</p><dl class="provenance-list"><dt>版本</dt><dd>'+esc(module.version||'待记录')+'</dd><dt>模块编号</dt><dd>'+esc(module.id||'待记录')+'</dd><dt>累计复用</dt><dd>'+num(module.reuseCount??0,0)+' 次</dd><dt>源码指纹</dt><dd>'+esc(module.codeHash||'待记录')+'</dd></dl>':'<p class="muted">任务还未选定或生成模块。</p>';
    $('task-module-evidence').innerHTML=module?.validation?'<p class="muted">以下记录对应此模块版本。本次成果的检查见“成果与检查”。</p>'+rawDetails(module.validation,'查看模块验证记录')+(module.dependencies?rawDetails(module.dependencies,'查看模块依赖'):'<p class="field-help">完整源码与依赖保存在可下载的模块包中。</p>'):'<p class="muted">尚无此模块的验证记录。</p>';
    $('task-module-code').textContent=source||'模块源码可以在形成后下载查看。';
    const href=agentArtifactURL(task,'module-bundle',{iteration});$('module-source-download').hidden=!href;if(href){$('module-source-download').href=href;$('module-source-download').setAttribute('download','');}
  }
  function renderEvents(task) {
    const events=list(task.events);
    $('task-events').innerHTML=events.length?[...events].reverse().map(event=>'<li class="event-row"><time>'+esc(date(event.createdAt||event.at||event.timestamp))+'</time><div><h3>'+esc(event.message||event.title||event.type||'执行记录')+'</h3>'+(event.description?'<p>'+esc(event.description)+'</p>':'')+(event.data?rawDetails(event.data,'查看执行依据'):'')+'</div></li>').join(''):empty('尚无执行记录','任务开始后，实际步骤会在此保留。');
  }
  function renderVersions(task) {
    const iterations=list(task.iterations);
    const rows=[...iterations,{iteration:task.iteration,revision:task.revision,brief:task.brief,createdAt:task.createdAt,updatedAt:task.updatedAt,status:task.status,current:!historical,viewed:true}];
    $('task-versions').innerHTML=rows.slice().reverse().map((version,index)=>{const status=agentTaskPresentation(version.status),round=version.iteration??rows.length-index,href=taskLink(version.current?undefined:round);return '<article class="version-card"><div class="version-top"><h3>第 '+esc(round)+' 轮'+(version.current?' · 当前':version.viewed?' · 正在查看':'')+'</h3>'+(version.updatedAt||version.createdAt?'<time>'+esc(date(version.updatedAt||version.createdAt))+'</time>':'')+'</div><p class="preserve-lines">'+esc(version.feedback||version.brief||version.summary||'此轮任务记录已保留。')+'</p>'+badge(status.label,status.tone)+(version.moduleId?'<p class="field-help">模块 '+esc(version.moduleId)+'</p>':'')+rawDetails(version,'查看版本记录')+(href&&!version.viewed?'<p><a class="button secondary small" data-project-explicit href="'+esc(href)+'">打开本轮成果</a></p>':'')+'</article>';}).join('');
  }
  function render(task) {
    state.task=task;$('task-loading').hidden=true;$('task-workspace').hidden=false;
    $('task-title').textContent=task.title||'设计任务';doc.title=(task.title||'设计任务')+' · TensorArchitect';$('agent-breadcrumb').textContent=task.title||'设计任务';
    $('task-version').textContent=(Number.isSafeInteger(task.iteration)?'第 '+task.iteration+' 轮 · ':'')+(Number.isSafeInteger(task.revision)?'修订 '+task.revision:'');
    const status=agentTaskPresentation(task.status);$('task-status').textContent=status.label;$('task-status').dataset.tone=status.tone;
    $('task-updated').textContent='更新于 '+date(task.updatedAt||task.createdAt);$('task-provenance').textContent=task.module?agentModulePresentation(task.module).label:'';
    $('task-stage').textContent=STAGE[task.stage]||STAGE[task.status]||status.label;
    $('task-stage-detail').textContent=task.error?.message||task.message||list(task.events).at(-1)?.message||'任务状态以实际执行记录为准。';
    $('task-live-note').textContent=historical?'正在查看已保存历史版本。':agentTaskIsActive(task)?'后台执行中，页面会自动更新。':'已读取最新保存状态。';
    $('agent-continue').disabled=state.busy||!agentCanContinue(task);
    $('feedback-help').textContent=historical?'历史版本保留供查看。打开当前任务可继续设计。':agentTaskIsActive(task)?'本轮执行中，完成后可追加要求。':agentCanContinue(task)?'追加要求会形成新的执行记录，已有版本会保留。':'本任务的继续执行条件尚未满足或额度已用完，可查看记录并下载已有成果。';
    renderScene(task);renderChecks(task);renderRequirements(task);renderEvents(task);renderModule(task);renderVersions(task);
    $('task-summary').textContent=task.plan?.summary||task.summary||'等待任务形成方案。';
    const assumptions=[...new Set([...list(task.requirements?.assumptions).map(text),...list(task.scene?.assumptions).map(text)].filter(Boolean))];
    $('task-assumptions').innerHTML=assumptions.length?'<div class="assumptions"><h3>本次设计假设</h3>'+bulletList(assumptions)+'</div>':'';
    const labels={json:['可编辑场景','JSON'],svg:['总平面','SVG'],obj:['三维模型','OBJ'],blender:['Blender 场景脚本','PY'],'module-bundle':['模块与依赖','JSON'],module:['模块源码','JS'],report:['完整任务记录','JSON']};
    $('task-downloads').innerHTML=Object.entries(labels).flatMap(([format,[name,extension]])=>{const href=agentArtifactURL(task,format,{iteration});return href?['<a class="download-item" href="'+esc(href)+'" download><span>'+name+'</span><span>'+extension+'</span></a>']:[];}).join('')||'<p class="muted">成果生成后可下载。</p>';
    $('blender-download-note').hidden=!task.scene;
    tab(state.tab,false);
  }
  function poll(delay=4500) { clearTimeout(state.poll);if(!state.disposed&&!historical&&agentTaskIsActive(state.task))state.poll=setTimeout(()=>refresh(false),delay); }
  async function refresh(manual=true) {
    if(state.fetching||state.disposed)return;state.fetching=true;$('refresh-agent-task').disabled=true;
    try {
      const params=new URLSearchParams();
      if(historical)params.set('iteration',String(iteration));
      if(projectId&&!hasLocalReference)params.set('projectId',projectId);
      const result=await agentRequest('/api/agent/tasks/'+encodeURIComponent(id)+(params.size?'?'+params:''));
      if(!isCurrentTask(result.task)){
        if(projectId&&!state.task)return showProjectMismatch();
        throw new Error('未读取到当前任务，请从任务列表重新打开。');
      }
      clearError($('task-error'));state.readAt=Date.now();render({...result.task,readOnly:historical});poll(); }
    catch(error){
      if(projectId&&!state.task&&error.status===404)return showProjectMismatch();
      errorInto($('task-error'),error);
      if(!state.task){
        $('task-loading').innerHTML=empty('暂时无法打开任务',error.message)+'<p><a class="button secondary" href="./">返回任务列表</a></p>';
      }else $('task-live-note').textContent='连接暂时中断，当前显示上次保存的结果。';
      poll(10000);
    }
    finally{state.fetching=false;$('refresh-agent-task').disabled=false;}
  }
  $('refresh-agent-task').addEventListener('click',()=>refresh());
  for(const mode of ['3d','plan'])$('scene-'+mode).addEventListener('click',()=>{state.viewer?.setMode(mode);for(const other of ['3d','plan']){$('scene-'+other).classList.toggle('is-active',other===mode);$('scene-'+other).setAttribute('aria-pressed',String(other===mode));}$('scene-interaction').textContent=mode==='3d'?'拖动旋转 · 滚轮缩放 · Shift 拖动平移':'拖动平移 · 滚轮缩放 · 北向朝上';});
  $('scene-reset').addEventListener('click',()=>state.viewer?.reset());
  $('agent-feedback-form').addEventListener('submit',async event=>{
    event.preventDefault();if(state.busy||!agentCanContinue(state.task))return;state.busy=true;$('agent-continue').disabled=true;$('agent-continue').textContent='正在保存修改…';clearError($('feedback-error'));
    try {
      const payload=agentFeedbackPayload(state.task,$('agent-feedback').value);state.pending=agentSubmissionIdentity(payload,state.pending,()=>'continue-'+browserUUID());payload.idempotencyKey=state.pending.key;store();
      const result=await agentRequest('/api/agent/tasks/'+encodeURIComponent(id)+'/continue',{method:'POST',body:payload});
      if(!isCurrentTask(result.task))throw new Error('服务未返回本轮任务，请刷新确认。');
      state.pending=null;$('agent-feedback').value='';store();render(result.task);poll();
    } catch(error){errorInto($('feedback-error'),error);if(isCurrentTask(error.task))render(error.task);}
    finally{state.busy=false;$('agent-continue').disabled=!agentCanContinue(state.task);$('agent-continue').textContent='继续设计';}
  });
  window.addEventListener('pagehide',()=>{state.disposed=true;clearTimeout(state.poll);state.viewer?.destroy();store();});
  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden&&!historical&&agentTaskIsActive(state.task))refresh(false);});
  tab(state.tab,false);await refresh();
}

if (typeof document !== 'undefined') {
  const page=document.body?.dataset.agentPage;
  const install=page==='home'?installHome:page==='task'?installTask:null;
  install?.(document).catch(error=>{const target=document.getElementById(page==='home'?'agent-form-error':'task-error');if(target)errorInto(target,error);});
}
