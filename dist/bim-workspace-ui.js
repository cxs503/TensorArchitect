import {FEDERATION_LIMITS} from './core/bim-federation-schema.js';
import {wallStripInputTemplate,measureWallStripResistance} from './core/structural-detailing/wall-strip-resistance.js';
import {serializeBuildingProject} from './core/building-io.js';
import {normalizeBuildingProject} from './core/building-project.js';
import {createIntegratedBimProject} from './core/bim-integrated-example.js';
import {installBimCdeUI} from './bim-cde-ui.js';
import {createBimBlenderScene,applyBimBlenderReturn} from './core/bim-federation-blender.js';
import {buildSpatialRoutes} from './core/bim-rules-spatial.js';
import {renderEngineeringResults} from './bim-engineering-results.js';
import {BimViewer} from './bim-viewer.js';
import {analyzeConstructionSchedule,exportLifecycleCSV} from './core/bim-lifecycle.js';
import {applyBimCommands,listBimObjects} from './core/bim-model.js';
import {applyAuthoringCommands,createAuthoringDemoProject,defaultAuthoringWall,defaultAuthoringOpening} from './core/bim-authoring-commands.js';
import {applyFederationCommands,importFederationReference,prepareFederationRevision,federationRevisionReceipt,federationSummary,federationObjects,referenceToBimElement} from './core/bim-federation.js';
import {applyEngineeringCommands,createEngineeringDemo,engineeringReport} from './core/bim-engineering.js';
import {buildMepNetworkFromElements} from './core/bim-mep.js';
import {createStructuralAnalysisFromElements,createTensorSolverJob} from './core/bim-structural.js';
import {exportInformationIDS,importInformationIDS} from './core/bim-rules.js';
import {previewBimAgentActions,adoptBimAgentProposal} from './core/bim-agent.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=prefix=>prefix+'-'+crypto.randomUUID().slice(0,12);
const num=(v,label='数值')=>{if(typeof v==='string'&&!v.trim())throw new TypeError(label+'不能为空');const x=Number(v);if(!Number.isFinite(x))throw new TypeError(label+'需要有限数字');return x;};
const n=(x,d=4)=>Number.isFinite(x)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:d}).format(x):'—';
const field=(name,label,value='',type='text')=>`<label class="field"><span>${esc(label)}</span><input name="${esc(name)}" type="${type}" value="${esc(value)}" ${type==='number'?'step="any"':''}></label>`;
const select=(name,label,body)=>`<label class="field"><span>${esc(label)}</span><select name="${esc(name)}">${body}</select></label>`;
const opt=(id,name,selected)=>`<option value="${esc(id)}"${id===selected?' selected':''}>${esc(name??id)}</option>`;
const textarea=(name,label,value='',rows=4)=>`<label class="field"><span>${esc(label)}</span><textarea name="${esc(name)}" rows="${rows}">${esc(value)}</textarea></label>`;
const submit=label=>`<button class="button primary" type="submit">${label}</button>`;
const list=v=>String(v||'').split(/[,，\s]+/).filter(Boolean);
const ring=v=>String(v||'').trim().split(/\n+/).map(line=>{const parts=line.split(/[,，\s]+/).filter(Boolean);if(parts.length!==2)throw new TypeError('轮廓每行应为 X, Y');return parts.map(x=>num(x));});
const table=(head,rows)=>`<div class="table-scroll"><table><thead><tr>${head.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const jsonPanel=(title,value)=>`<details><summary>${esc(title)}</summary><pre>${esc(JSON.stringify(value,null,2))}</pre></details>`;

export function installBimWorkspace(ctx){
  const {documentRoot:doc,state,updateProject,openExample,page,download,toast,attempt,selectObject,clearFormDraft,captureForm,restoreForm,getDocumentId}=ctx,$=id=>doc.getElementById(id);
  let analysisWorker=null,analysisReject=null,lifecycleViewer=null,atDay=0,scheduleMode='plannedState',importEpoch=0;
  let lastDocumentKey=null,lastProject=null,lastReport=null,proposal=null,ifcWorker=null,importBusy=false,activeEngineering='structure',selectedModelId='',measurement=null;
  let pendingRevision=null,revisionSelection=null;
  const clean=form=>{if(form)clearFormDraft(form);};
  const commit=(next,message,form)=>{clean(form);updateProject(next,message);};
  const author=(commands,message,form)=>commit(applyAuthoringCommands(state.project,commands,{expectedRevision:state.project.revision,allowUnlock:true}),message,form);
  const engineering=(commands,message,form)=>commit(applyEngineeringCommands(state.project,commands,{expectedRevision:state.project.revision}),message,form);
  const replaceSection=(section,value,message,form)=>engineering([{op:'replace',section,value}],message,form);
  const workspacePages=['authoring','federation','engineering','agent','cloud'];
  function formsIn(scope=doc){if(!scope)return [];if(scope.tagName==='FORM')return [scope];return [...scope.querySelectorAll('form')].filter(form=>workspacePages.some(id=>form.closest('#page-'+id)));}
  function captureDrafts(scope){for(const form of formsIn(scope))captureForm(form);}
  function targetSelection(form){return form.getAttribute('id')==='author-object'?{collection:form.elements.collection.value,id:form.elements.id.value}:form.getAttribute('id')==='author-construction'?{typeId:form.elements.typeId.value}:null;}
  function captureBeforeTargetChange(form){const current=targetSelection(form),previous=JSON.parse(form.dataset.workspaceSelection||'null');if(current&&previous){for(const [key,value]of Object.entries(previous))form.elements[key].value=value;captureForm(form);for(const [key,value]of Object.entries(current))form.elements[key].value=value;}else captureForm(form);}
  function restoreDrafts(scope){for(const form of formsIn(scope)){if(!form.getAttribute('id'))continue;const selection=targetSelection(form),suffix=selection?Object.values(selection).join(':'):form.dataset.workspaceDraft;form.dataset.restoreMarkup=String(['author-construction','author-object'].includes(form.getAttribute('id')));restoreForm(form,'workspace:'+getDocumentId()+':'+form.getAttribute('id')+(suffix?':'+suffix:''));if(selection){for(const [key,value]of Object.entries(selection))form.elements[key].value=value;form.dataset.workspaceSelection=JSON.stringify(selection);}}}
  const levels=()=>state.project.levels.map(l=>opt(l.id,l.name)).join('');
  const addPage=(id,label,kicker,title,intro,body)=>{
    const b=doc.createElement('button');b.dataset.page=id;b.textContent=label;doc.querySelector('.main-nav').append(b);
    const section=doc.createElement('section');section.id='page-'+id;section.className='workspace-page';section.hidden=true;section.setAttribute('aria-label',label);
    section.innerHTML=`<div class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${intro}</p></div></div>${body}`;doc.querySelector('main').append(section);
  };

  addPage('authoring','建筑创作','ARCHITECTURAL AUTHORING','让墙、门窗与空间一起变化。','按轴网与标高组织自由平面。修改节点或做法后，关联构件、图纸和数量按同一版本更新。',`
    <div class="workspace-actions-bar"><button class="button primary" id="integrated-example">新建综合工程验收项目</button><button class="button" id="authoring-example">新建斜墙庭院验收项目</button><button class="button" id="authoring-view-model">查看三维模型</button><span class="workspace-note">验收样例用于软件验证，实际项目需填写自己的构造与专业输入。</span></div>
    <div class="engineering-grid"><div class="engineering-stack">
    <section class="panel"><h2>墙与宿主门窗</h2><form id="author-wall"><div class="workspace-fields">${field('name','墙名称','自由墙')}${select('levelId','所属楼层','')}${field('x1','起点 X / m',2,'number')}${field('y1','起点 Y / m',2,'number')}${field('x2','终点 X / m',10,'number')}${field('y2','终点 Y / m',5,'number')}${field('thickness','墙厚 / m',.2,'number')}${select('typeId','构造类型','')}</div>${submit('创建关联墙')}</form>
    <details><summary>添加门窗</summary><form id="author-opening">${select('wallId','宿主墙','')}<div class="workspace-fields">${select('kind','类别',opt('window','窗')+opt('door','门'))}${field('name','名称','新窗')}${select('anchor','定位方式',opt('ratio','沿墙比例')+opt('start','距起点')+opt('end','距终点'))}${field('offset','比例 / 距离 m',.5,'number')}${field('width','宽 / m',1.5,'number')}${field('height','高 / m',1.2,'number')}${field('sill','窗台高 / m',.9,'number')}${select('typeId','门窗类型','')}</div>${submit('创建宿主门窗')}</form></details></section>
    <section class="panel"><h2>轴网与层高</h2><form id="author-grid">${select('id','编辑轴网 / 新建','')}<div class="workspace-fields">${field('name','轴号','新轴')}${select('axis','方向',opt('x','X')+opt('y','Y'))}${field('position','位置 / m',5,'number')}</div>${submit('保存轴网')}</form><details><summary>楼层联动</summary><form id="author-level">${select('id','楼层','')}<div class="workspace-fields">${field('height','层高 / m',3.6,'number')}${field('elevation','楼面标高 / m',0,'number')}${field('slabThickness','原生板厚 / m',.2,'number')}</div><label class="check-field"><input name="cascade" type="checkbox" checked> 连续调整上部楼层标高</label>${submit('更新标高与关联构件')}</form></details></section>
    <section class="panel"><h2>空间与楼板</h2><form id="author-polygon">${select('kind','对象',opt('room','多边形空间')+opt('slab','楼板')+opt('roof','屋面'))}${field('name','名称','多边形空间')}${select('levelId','楼层','')}${textarea('profile','外轮廓 / m（每行 X, Y）','3, 3\n8, 3\n10, 6\n3, 6')}${textarea('holes','孔洞（各孔以空行分开）','',3)}${field('boundary','空间关联墙 ID（按边界顺序，逗号分隔）','')}${field('thickness','楼板厚 / m',.2,'number')}${submit('创建空间 / 楼板')}</form></section>
    </div><div class="engineering-stack"><section class="panel"><div class="panel-heading"><h2>关联平面</h2><span class="workspace-note">拖动节点编辑 · 0.1 m 捕捉</span></div><svg id="authoring-plan" class="authoring-plan" role="img" aria-label="自由墙与节点关联平面"></svg><p class="workspace-note">绑定轴网的节点通过轴网位置移动；其余节点可以拖动。门窗和房间跟随宿主重新生成。</p><div id="authoring-summary"></div></section>
    <section class="panel"><h2>编辑关联对象</h2><form id="author-object">${select('collection','对象类别',opt('walls','墙')+opt('openings','门窗')+opt('nodes','节点')+opt('rooms','空间')+opt('slabs','楼板 / 屋面'))}${select('id','选择对象','')}<div id="author-object-fields"></div><div class="workspace-button-row">${submit('保存对象修改')}<button class="button danger" id="author-object-remove" type="button">删除</button></div></form></section>
    <section class="panel"><h2>复合构造做法</h2><form id="author-construction">${select('typeId','墙 / 板 / 屋面类型','')}<div id="construction-layers"></div><button class="button" id="construction-add" type="button">＋ 增加材料层</button><div class="workspace-actions-bar">${submit('更新类型及所有实例')}</div></form><p class="workspace-note">厚度使用米；材料必须来自当前项目。锁定实例受影响时，整次修改会被拒绝。</p></section>
    <section class="panel"><h2>分层材料量</h2><div id="construction-quantities"></div></section></div></div>`);

  addPage('federation','外部模型','OPENBIM FEDERATION','把各专业模型放到同一坐标下。','读取第三方 IFC 的真实几何、原始 GUID、层级与属性。参考模型保留来源，支持叠加、定位、问题引用及已验证类别的转换。',`
    <label><input type="checkbox" id="reference-index-only"> 仅建立对象与属性索引，跳过几何加载</label>
    <label>加载几何的 IFC GUID（首次留空加载整模，换版留空沿用原范围）<textarea id="reference-geometry-guids" rows="2" placeholder="多个 GUID 可用空格、逗号或换行分隔"></textarea></label>
    <div class="workspace-actions-bar"><button id="reference-import" class="button primary">导入外部 IFC</button><button id="reference-cancel" class="button" hidden>取消导入</button><button id="reference-model-view" class="button">查看合并模型</button><input id="reference-file" type="file" accept=".ifc" hidden><span id="reference-progress" role="status"></span></div><progress id="reference-progress-bar" class="workspace-progress" max="100" value="0" hidden></progress>
    <input id="reference-revision-file" type="file" accept=".ifc" hidden><div id="reference-revision-preview" class="panel" hidden><h2>参考模型换版核对</h2><p id="reference-revision-summary"></p><div class="workspace-button-row"><button class="button primary" id="reference-revision-apply">应用此修订</button><button class="button" id="reference-revision-dismiss">取消换版</button></div></div>
    <div id="federation-summary" class="status-strip"></div><div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>参考模型</h2><div id="reference-models"></div></section><section class="panel"><h2>定位与显示</h2><form id="reference-placement">${select('id','参考模型','')}<div class="workspace-fields">${field('x','偏移 X / m',0,'number')}${field('y','偏移 Y / m',0,'number')}${field('z','偏移 Z / m',0,'number')}${field('rotationZ','绕 Z 旋转 / °',0,'number')}</div>${submit('应用坐标变换')}<button type="button" class="button" id="reference-centre">移动到项目中心</button></form><p class="workspace-note">显示变换保留源文件坐标和 SHA-256。多个专业应使用经过核对的共同坐标。</p></section></div><div class="engineering-stack"><section class="panel"><h2>源构件</h2>${field('search','搜索构件名称 / IFC GUID','')}<div id="reference-elements"></div></section><section class="panel"><h2>导入诊断</h2><div id="reference-diagnostics"></div></section><section class="panel"><h2>Blender 场景往返</h2><p class="workspace-note">导出包含真实几何、GUID、材质和版本摘要的场景。使用交付包中的 Blender 脚本生成 .blend 并导出回传文件。</p><div class="workspace-actions-bar"><button class="button" id="blender-export">导出 Blender 场景</button><button class="button" id="blender-return">导入回传变换</button><input id="blender-return-file" type="file" accept=".json" hidden></div><p id="blender-status" class="workspace-note">可回传未改网格的可编辑箱体变换及材质颜色；其它编辑保留在 Blender 场景。</p></section></div></div>`);

  addPage('engineering','专业与实施','ENGINEERING & DELIVERY','让计算输入与模型构件对应。','设置分析模型、荷载或边界条件后运行实际计算。信息检查、施工任务、清单和设备记录保留构件引用。',`
    <div class="workspace-actions-bar"><button id="engineering-example" class="button">添加可复核专业算例</button><button id="engineering-run" class="button primary">计算与检查当前版本</button><button id="engineering-export" class="button">导出计算记录</button><button id="engineering-cancel" class="button" hidden>取消计算</button><span id="engineering-progress" class="workspace-note" role="status"></span></div>
    <div class="workspace-tabs">${[['structure','结构'],['mep','机电'],['rules','信息要求'],['spatial','空间与疏散'],['measurement','节点计量'],['lifecycle','进度与费用'],['assets','设备台账']].map(([id,label])=>`<button class="button" data-engineering-tab="${id}" aria-pressed="${id==='structure'}">${label}</button>`).join('')}</div>
    <div id="engineering-content"></div>`);

  addPage('agent','AI 设计','VERIFIABLE DESIGN AGENT','描述修改，核对结果，再应用到模型。','设计代理使用与手动编辑相同的工具。每项操作都要通过引用、锁定和几何检查；方案绑定生成时的项目版本。',`
    <div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>设计任务</h2><form id="bim-agent-form">${textarea('brief','希望怎样调整当前项目？','在保留现有功能和锁定对象的前提下，提出一项可以核对的设计改进。',7)}${submit('生成并验证修改')}<button class="button" id="bim-agent-cancel" type="button" hidden>取消</button></form><p id="bim-agent-status" class="workspace-note" role="status"></p><details><summary>导入工具操作方案</summary><form id="bim-actions-form">${textarea('actions','操作 JSON','[]',9)}${submit('本地执行预览')}</form></details></section></div><div class="engineering-stack"><section class="panel"><h2>方案与执行证据</h2><div id="bim-agent-result" class="engine-result"><p class="workspace-empty">生成方案后，这里显示实际变更、数量变化和检查结果。</p></div><button class="button primary" id="bim-agent-adopt" disabled>应用通过验证的方案</button></section><section class="panel"><h2>设计记录</h2><div id="bim-agent-history"></div></section></div></div>`);

  addPage('cloud','团队项目','COMMON DATA ENVIRONMENT','保存版本，协调问题，追踪任务。','团队项目使用独立权限与不可变文件版本。保存前会检查云端修订号，冲突时保留本地内容。',`
    <div class="workspace-actions-bar"><button id="cde-refresh" class="button">检查云端连接</button><span id="cde-status" class="workspace-note" role="status">尚未连接</span></div><div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>工作空间</h2><form id="cde-workspace-create">${field('name','新工作空间名称','建筑设计项目组')}${submit('创建工作空间')}</form><div id="cde-workspaces"></div></section><section class="panel"><h2>保存当前模型</h2><form id="cde-model-save">${field('name','模型名称','')}${submit('保存为云端版本')}</form><p id="cde-current" class="workspace-note">先选择工作空间。</p></section><section class="panel"><h2>成员权限</h2><form id="cde-member">${field('userId','成员身份 ID','')}${select('role','角色',opt('viewer','查看')+opt('reviewer','协调')+opt('editor','编辑'))}${submit('设置成员角色')}</form><div id="cde-members"></div></section></div><div class="engineering-stack"><section class="panel"><h2>模型与版本</h2><div id="cde-models"></div></section><section class="panel"><h2>问题与任务</h2><div id="cde-issues"></div><div class="workspace-actions-bar"><button id="cde-sync-issues" class="button">同步当前模型问题</button><button id="cde-job" class="button">提交当前模型检查任务</button></div><div id="cde-jobs"></div></section><section class="panel"><h2>审计与备份</h2><button id="cde-backup" class="button">下载当前云端模型备份</button><div id="cde-audit"></div></section></div></div>`);

  function on(id,event,fn){$(id).addEventListener(event,e=>{if(event==='submit')e.preventDefault();attempt(()=>fn(e));});}
  const values=form=>Object.fromEntries(new FormData(form));
  const populate=(formName,name,items,{empty=null}={})=>{const el=$(formName)?.elements?.namedItem(name);if(!el)return;const current=el.value;el.innerHTML=(empty===null?'':opt('',empty))+items.map(i=>opt(i.id,i.name||i.id,current)).join('');if(items.some(i=>i.id===current))el.value=current;};

  on('integrated-example','click',()=>openExample(createIntegratedBimProject({id:uid('INTEGRATED')})));
  on('authoring-example','click',()=>openExample(createAuthoringDemoProject({id:uid('AUTHORING')})));
  on('authoring-view-model','click',()=>page('model'));
  on('author-wall','submit',e=>{
    const f=values(e.target),p=state.project,l=p.levels.find(l=>l.id===f.levelId),a=p.bim?.authoring,commands=[];
    const node=(x,y)=>{const match=a?.nodes.find(n=>n.buildingId===l.buildingId&&Math.hypot(n.x-x,n.y-y)<1e-6);if(match)return match.id;const id=uid('NODE');commands.push({op:'add',collection:'nodes',value:{id,name:id,buildingId:l.buildingId,x,y,gridXId:null,gridYId:null,locked:false}});return id;};
    const startNodeId=node(num(f.x1),num(f.y1)),endNodeId=node(num(f.x2),num(f.y2));
    commands.push({op:'add',collection:'walls',value:{...defaultAuthoringWall(p,{id:uid('WALL'),name:f.name,levelId:l.id,startNodeId,endNodeId}),thickness:num(f.thickness),typeId:f.typeId||null}});
    author(commands,'已创建自由墙与关联节点',e.target);
  });
  on('author-opening','change',e=>{if(e.target.name==='kind')populate('author-opening','typeId',state.project.bim?.types.filter(t=>t.category===e.target.value)??[],{empty:'自定义尺寸'});});
  on('author-opening','submit',e=>{const f=values(e.target),v=defaultAuthoringOpening(state.project,{id:uid('OPENING'),wallId:f.wallId,kind:f.kind});Object.assign(v,{name:f.name,anchor:f.anchor,offset:num(f.offset),width:num(f.width),height:num(f.height),sill:f.kind==='door'?0:num(f.sill),typeId:f.typeId||null});author([{op:'add',collection:'openings',value:v}],'已创建宿主门窗',e.target);});
  on('author-grid','submit',e=>{const f=values(e.target),v={name:f.name,axis:f.axis,position:num(f.position)};author([f.id?{op:'update',collection:'grids',id:f.id,changes:v}:{op:'add',collection:'grids',value:{id:uid('GRID'),buildingId:state.project.buildings[0].id,...v}}],'轴网与关联构件已更新',e.target);});
  on('author-grid','change',e=>{if(e.target.name!=='id')return;const g=state.project.bim?.authoring?.grids.find(g=>g.id===e.target.value);if(g)for(const k of ['name','axis','position'])$('author-grid').elements[k].value=g[k];});
  on('author-level','change',e=>{if(e.target.name==='id')fillLevel();});
  function fillLevel(){const f=$('author-level'),l=state.project.levels.find(l=>l.id===f.elements.id.value);if(l)for(const k of ['height','elevation','slabThickness'])f.elements[k].value=l[k];}
  on('author-level','submit',e=>{const f=values(e.target);author([{op:'setLevel',id:f.id,changes:{height:num(f.height),elevation:num(f.elevation),slabThickness:num(f.slabThickness)},cascade:f.cascade==='on'}],'层高与关联构件已更新',e.target);});
  on('author-polygon','submit',e=>{const f=values(e.target),profile=ring(f.profile),holes=f.holes.trim()?f.holes.trim().split(/\n\s*\n/).map(ring):[],base={id:uid(f.kind.toUpperCase()),name:f.name,levelId:f.levelId,profile,holes,typeId:null,materialId:null,locked:false,phase:'new'};
    const value=f.kind==='room'?{...base,kind:'other',boundary:list(f.boundary).map(wallId=>({wallId,reverse:false})),holeBoundaries:[]}:{...base,category:f.kind,nodeIds:[],holeNodeIds:[],z:0,attachment:'level-top',thickness:num(f.thickness)};
    author([{op:'add',collection:f.kind==='room'?'rooms':'slabs',value}],'多边形对象已创建',e.target);});

  const authorFields={walls:[['name','名称','text'],['thickness','墙厚 / m','number'],['height','固定高度 / m','number']],openings:[['name','名称','text'],['offset','沿墙偏移 / 比例','number'],['width','宽 / m','number'],['height','高 / m','number'],['sill','窗台高 / m','number']],nodes:[['name','名称','text'],['x','X / m','number'],['y','Y / m','number']],rooms:[['name','名称','text']],slabs:[['name','名称','text'],['thickness','厚 / m','number'],['z','局部标高 / m','number']]};
  function fillAuthorEditor(){
    const form=$('author-object'),collection=form.elements.collection.value,id=form.elements.id.value,value=state.project.bim?.authoring?.[collection]?.find(x=>x.id===id);
    if(!value){$('author-object-fields').innerHTML='<p class="workspace-note">当前没有可编辑对象。</p>';return;}
    let content=authorFields[collection].map(([key,label,type])=>field(key,label,value[key],type)).join('');
    if(collection==='walls')content+=select('heightMode','墙高关联',opt('level','跟随楼层净高',value.heightMode)+opt('fixed','固定高度',value.heightMode))+select('kind','墙类别',opt('external','外墙',value.kind)+opt('internal','内墙',value.kind));
    if(collection==='openings')content+=select('anchor','宿主定位',opt('start','距墙起点 / m',value.anchor)+opt('end','距墙终点 / m',value.anchor)+opt('ratio','沿墙比例',value.anchor));
    if(collection==='nodes')for(const axis of ['x','y'])content+=select('grid'+axis.toUpperCase()+'Id','绑定 '+axis.toUpperCase()+' 轴网',opt('','自由坐标',value['grid'+axis.toUpperCase()+'Id'])+(state.project.bim.authoring.grids.filter(g=>g.axis===axis).map(g=>opt(g.id,g.name,value['grid'+axis.toUpperCase()+'Id'])).join('')));
    if(['rooms','slabs'].includes(collection))content+=textarea('profile','外轮廓（每行 X, Y）',value.profile.map(p=>p.join(', ')).join('\n'))+textarea('holes','内洞轮廓（各孔以空行分开）',value.holes.map(r=>r.map(p=>p.join(', ')).join('\n')).join('\n\n'))+(collection==='rooms'?'<p class="workspace-note">具有边界墙关联时，房间随墙线生成；解除关联后才使用上述独立轮廓。</p><label class="check-field"><input name="detachBoundary" type="checkbox">解除当前边界墙关联，采用独立轮廓</label>':'');
    if(collection!=='nodes'){
      const category=collection==='walls'?'wall':collection==='openings'?value.kind:collection==='rooms'?'space':value.category;
      content+=select('typeId','构件类型',opt('','不关联类型',value.typeId)+state.project.bim.types.filter(t=>t.category===category).map(t=>opt(t.id,t.name,value.typeId)).join(''))+select('materialId','实例材料',opt('','使用类型材料',value.materialId)+state.project.bim.materials.map(m=>opt(m.id,m.name,value.materialId)).join(''));
      if(['walls','slabs'].includes(collection))content+='<p class="workspace-note">有复合构造时，实例厚度由材料层总厚决定；调整做法可同时更新关联实例。</p>';
    }
    $('author-object-fields').innerHTML=content+'<label class="check-field"><input name="locked" type="checkbox"'+(value.locked?' checked':'')+'>锁定对象</label>';
  }
  function fillAuthorSelection(){const f=$('author-object'),items=state.project.bim?.authoring?.[f.elements.collection.value]??[];populate('author-object','id',items);fillAuthorEditor();}
  on('author-object','change',e=>{if(['collection','id'].includes(e.target.name)){captureBeforeTargetChange(e.target.closest('form'));if(e.target.name==='collection')fillAuthorSelection();else fillAuthorEditor();restoreDrafts(e.target.closest('form'));}});
  on('author-object','submit',e=>{const f=values(e.target),changes={};for(const [k,,type] of authorFields[f.collection])changes[k]=type==='number'?num(f[k]):f[k];changes.locked=f.locked==='on';
    if(f.collection==='walls')Object.assign(changes,{heightMode:f.heightMode,kind:f.kind});
    if(f.collection==='openings')changes.anchor=f.anchor;
    if(f.collection==='nodes')Object.assign(changes,{gridXId:f.gridXId||null,gridYId:f.gridYId||null});
    else Object.assign(changes,{typeId:f.typeId||null,materialId:f.materialId||null});
    if(['rooms','slabs'].includes(f.collection)){changes.profile=ring(f.profile);changes.holes=f.holes.trim()?f.holes.trim().split(/\n\s*\n/).map(ring):[];if(f.collection==='rooms'&&f.detachBoundary==='on')Object.assign(changes,{boundary:[],holeBoundaries:[]});}
    author([{op:'update',collection:f.collection,id:f.id,changes}],'关联对象已更新',e.target);});
  on('author-object','click',e=>{if(!e.target.closest('#author-object-remove'))return;const f=values($('author-object'));author([{op:'remove',collection:f.collection,id:f.id}],'对象已删除；引用关系已检查',$('author-object'));});

  function layerRow(layer={name:'新材料层',materialId:state.project.bim?.materials[0]?.id,thickness:.02,function:'finish'}){const rowId=uid('layer');return `<div class="construction-row"><input name="${rowId}-name" data-layer="name" aria-label="材料层名称" value="${esc(layer.name)}"><select name="${rowId}-materialId" data-layer="materialId" aria-label="材料">${state.project.bim.materials.map(m=>opt(m.id,m.name,layer.materialId)).join('')}</select><input type="number" step="0.001" name="${rowId}-thickness" data-layer="thickness" aria-label="层厚 / m" value="${layer.thickness}"><select name="${rowId}-function" data-layer="function" aria-label="材料层功能">${['structure','insulation','finish','membrane','other'].map(v=>opt(v,{structure:'结构',insulation:'保温',finish:'饰面',membrane:'膜层',other:'其他'}[v],layer.function)).join('')}</select><button class="button" type="button" data-layer-remove>移除此层</button></div>`;}
  function fillConstruction(){const type=state.project.bim?.types.find(t=>t.id===$('author-construction').elements.typeId.value);$('construction-layers').innerHTML=(type?.construction?.layers??[]).map(layerRow).join('');}
  on('author-construction','change',e=>{if(e.target.name==='typeId'){captureBeforeTargetChange(e.target.closest('form'));fillConstruction();restoreDrafts(e.target.closest('form'));}});
  on('author-construction','click',e=>{if(e.target.closest('#construction-add'))$('construction-layers').insertAdjacentHTML('beforeend',layerRow());else if(e.target.closest('[data-layer-remove]'))e.target.closest('.construction-row').remove();else return;$('author-construction').dataset.dirty='true';captureForm($('author-construction'));});
  on('author-construction','submit',e=>{const typeId=e.target.elements.typeId.value,layers=[...e.target.querySelectorAll('.construction-row')].map(row=>Object.fromEntries([...row.querySelectorAll('[data-layer]')].map(x=>[x.dataset.layer,x.dataset.layer==='thickness'?num(x.value):x.value])));commit(applyBimCommands(state.project,[{op:'update',collection:'types',id:typeId,changes:{construction:{layers}}}]),'构造类型及实例已更新',e.target);});

  let nodeDrag=null;
  on('authoring-plan','pointerdown',e=>{const id=e.target.closest('[data-node]')?.dataset.node;if(!id)return;nodeDrag={id,pointerId:e.pointerId};$('authoring-plan').setPointerCapture(e.pointerId);});
  on('authoring-plan','pointerup',e=>{if(!nodeDrag||e.pointerId!==nodeDrag.pointerId)return;const id=nodeDrag.id;nodeDrag=null;$('authoring-plan').releasePointerCapture(e.pointerId);const node=state.project.bim.authoring.nodes.find(n=>n.id===id);if(node.gridXId||node.gridYId)throw new Error('此节点已绑定轴网，请修改相应轴网位置。');const svg=$('authoring-plan'),point=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());author([{op:'update',collection:'nodes',id,changes:{x:Math.round(point.x*10)/10,y:Math.round(point.y*10)/10}}],'节点与宿主对象已更新');});

  function renderAuthoring(){
    const p=state.project,a=p.bim?.authoring;
    for(const f of ['author-wall','author-polygon'])populate(f,'levelId',p.levels);populate('author-level','id',p.levels);
    populate('author-wall','typeId',p.bim?.types.filter(t=>t.category==='wall')??[],{empty:'自定义厚度'});
    populate('author-opening','wallId',a?.walls??[]);populate('author-opening','typeId',p.bim?.types.filter(t=>t.category===$('author-opening').elements.kind.value)??[],{empty:'自定义尺寸'});
    populate('author-grid','id',a?.grids??[],{empty:'新建轴网'});populate('author-construction','typeId',p.bim?.types.filter(t=>['wall','slab','roof'].includes(t.category))??[]);fillLevel();fillAuthorSelection();fillConstruction();
    const svg=$('authoring-plan'),b=p.buildings[0],nodes=new Map((a?.nodes??[]).map(v=>[v.id,v]));svg.setAttribute('viewBox',`-1 -1 ${b.width+2} ${b.depth+2}`);
    const walls=(a?.walls??[]).filter(w=>w.levelId===p.levels[0].id);
    svg.innerHTML=`<rect width="${b.width}" height="${b.depth}" fill="#edf1e7" stroke="#c5cfbe" stroke-width=".04"/>`+(a?.grids??[]).map(g=>`<line x1="${g.axis==='x'?g.position:0}" y1="${g.axis==='y'?g.position:0}" x2="${g.axis==='x'?g.position:b.width}" y2="${g.axis==='y'?g.position:b.depth}" stroke="#9aa892" stroke-dasharray=".3 .2" stroke-width=".035"/>`).join('')+walls.map(w=>{const s=nodes.get(w.startNodeId),t=nodes.get(w.endNodeId);return `<line x1="${s.x}" y1="${s.y}" x2="${t.x}" y2="${t.y}" stroke="#647b60" stroke-width="${w.thickness}"/><text x="${(s.x+t.x)/2}" y="${(s.y+t.y)/2-.25}" font-size=".32" text-anchor="middle" fill="#395441">${esc(w.name)}</text>`;}).join('')+[...nodes.values()].map(v=>`<circle data-node="${esc(v.id)}" cx="${v.x}" cy="${v.y}" r=".16" fill="${v.gridXId||v.gridYId?'#a77b37':'#287958'}"><title>${esc(v.name)} (${v.x}, ${v.y})</title></circle>`).join('');
    $('authoring-summary').innerHTML=`<div class="status-strip"><span><strong>${a?.walls.length??0}</strong> 自由墙</span><span><strong>${a?.openings.length??0}</strong> 宿主门窗</span><span><strong>${a?.rooms.length??0}</strong> 关联空间</span><span><strong>${a?.slabs.length??0}</strong> 楼板 / 屋面</span></div>`;
    const layers=state.quantities?.materialLayers??[];$('construction-quantities').innerHTML=layers.length?table(['构件 / 材料层','厚 m','净体积 m³','质量 kg'],layers.map(l=>[esc(l.objectName)+'<small>'+esc(l.layerName)+'</small>',n(l.thickness),n(l.netVolume),n(l.mass)])):'<p class="workspace-note">为墙或楼板分配复合构造类型后显示分层数量。</p>';
  }

  on('reference-model-view','click',()=>page('model'));
  on('reference-import','click',()=>$('reference-file').click());
  on('reference-index-only','change',()=>{$('reference-geometry-guids').disabled=$('reference-index-only').checked;});
  function finishIFC(worker){worker?.terminate();if(ifcWorker===worker)ifcWorker=null;importBusy=false;$('reference-index-only').disabled=false;$('reference-geometry-guids').disabled=$('reference-index-only').checked;$('reference-cancel').hidden=true;$('reference-progress-bar').hidden=true;$('reference-import').disabled=false;}
  on('reference-cancel','click',()=>{importEpoch++;finishIFC(ifcWorker);$('reference-progress').textContent='导入已取消，项目未改变。';});
  function dismissRevision(){pendingRevision=null;$('reference-revision-preview').hidden=true;}
  on('reference-revision-dismiss','click',dismissRevision);
  on('reference-revision-apply','click',async()=>{
    const pending=pendingRevision;
    if(!pending)return;
    await ctx.flushSavedDocument();
    if(pendingRevision!==pending||state.project!==pending.source||getDocumentId()!==pending.documentId)
      throw new Error('预览后的项目已变化，请重新核对两版 IFC。');
    dismissRevision();selectedModelId=pending.modelId;
    commit(pending.project,'已按原始 GUID 换入 IFC 修订');
    await ctx.flushSavedDocument();
    if(getDocumentId()===pending.documentId)$('reference-progress').textContent='已换入 '+pending.name;
  });
  async function readReference(e,revisionId=null){
    const file=e.target.files[0];e.target.value='';if(!file)return;if(importBusy)throw new Error('已有导入任务');if(file.size>128*1024*1024)throw new RangeError('单个 IFC 最大 128 MiB，请拆分工作集');
    dismissRevision();
    const source=state.project;
    const previous=revisionId?source.bim?.federation?.models.find(m=>m.id===revisionId):null;
    if(revisionId&&!previous)throw new Error('待换版的参考模型已变化。');
    const guidText=$('reference-geometry-guids').value.trim();
    const options={sourceName:file.name};
    if($('reference-index-only').checked)options.indexOnly=true;
    else if(guidText)options.geometryGuids=guidText.split(/[\s,，]+/u);
    else if(previous?.geometryGuids)options.inheritedGeometryGuids=previous.geometryGuids;
    const epoch=++importEpoch,originalId=getDocumentId(),started=performance.now();importBusy=true;$('reference-index-only').disabled=true;$('reference-geometry-guids').disabled=true;$('reference-import').disabled=true;$('reference-cancel').hidden=false;$('reference-progress-bar').hidden=false;$('reference-progress').textContent='正在读取 '+file.name;
    let worker;
    try{
      const bytes=await file.arrayBuffer();if(epoch!==importEpoch)return;if(getDocumentId()!==originalId)throw new Error('读取文件期间已切换项目，源模型未加入。');
      worker=new Worker(new URL('./ifc-import-worker.js',import.meta.url),{type:'module'});ifcWorker=worker;
      worker.onmessage=event=>attempt(()=>{if(epoch!==importEpoch||ifcWorker!==worker)return;const data=event.data;if(data.progress){$('reference-progress').textContent=typeof data.progress==='string'?data.progress:JSON.stringify(data.progress);$('reference-progress-bar').value=data.progress.percent??0;return;}
        finishIFC(worker);if(data.error)throw new Error(typeof data.error==='string'?data.error:data.error.message);if(!data.model)throw new Error('IFC 导入未返回模型');if(getDocumentId()!==originalId)throw new Error('导入期间已切换项目，请重新导入到目标项目。');
        if(previous){
          if(state.project!==source)throw new Error('解析期间项目已变化，请重新核对 IFC 修订。');
          const plan=prepareFederationRevision(source,previous.id,data.model);
          if(plan.unchanged){$('reference-progress').textContent='两份 IFC 摘要相同，当前项目修订已保留。';return;}
          serializeBuildingProject(plan.project);
          const r=federationRevisionReceipt(plan.project,plan.modelId),c=r.counts;
          const lost=r.links.filter(link=>link.previousGeometry==='mesh'&&link.geometry!=='mesh').length;
          pendingRevision={...plan,source,documentId:originalId,name:data.model.sourceName};
          $('reference-revision-summary').textContent=previous.sourceName+' → '+data.model.sourceName+'。共同 GUID '+c.commonGuids+' 个，新增 '+c.addedGuids+' 个，移除 '+c.removedGuids+' 个，类别变化 '+c.classChanges+' 个。'+r.issueIds.length+' 个议题、'+r.rebarIds.length+' 个钢筋宿主共关联 '+r.links.length+' 个源构件。其中 '+lost+' 个原有网格在新版无法出图。原版与新版分别有 '+c.previousWithoutGuid+'、'+c.incomingWithoutGuid+' 个对象缺少 GUID。';
          $('reference-revision-preview').hidden=false;$('reference-progress').textContent='已读取修订，等待核对。';return;
        }
        commit(importFederationReference(state.project,data.model),'外部 IFC 模型已加入项目');selectedModelId=data.model.id;$('reference-geometry-guids').value='';renderFederation();$('reference-progress').textContent='已导入 '+data.model.name+' · '+n((performance.now()-started)/1000,2)+' 秒';
      });
      worker.onerror=event=>{if(epoch!==importEpoch||ifcWorker!==worker)return;finishIFC(worker);attempt(()=>{throw new Error(event.message||'IFC 解析失败');});};
      worker.postMessage({requestId:uid('IFC'),bytes,options},[bytes]);
    }catch(error){if(epoch===importEpoch){finishIFC(worker??ifcWorker);throw error;}}
  }
  on('reference-file','change',e=>readReference(e));
  on('reference-revision-file','change',e=>{
    const selection=revisionSelection;revisionSelection=null;
    if(!e.target.files.length)return;
    if(!selection||selection.project!==state.project||selection.documentId!==getDocumentId()){
      e.target.value='';throw new Error('选择文件期间项目已变化，请重新选择要换版的模型。');
    }
    return readReference(e,selection.id);
  });
  on('reference-placement','submit',e=>{const f=values(e.target);commit(applyFederationCommands(state.project,[{op:'transform',id:f.id,transform:{translation:[num(f.x),num(f.y),num(f.z)],rotationZ:num(f.rotationZ)}}]),'参考模型坐标已更新',e.target);});
  function fillPlacement(){const f=$('reference-placement'),m=state.project.bim?.federation?.models.find(m=>m.id===f.elements.id.value);if(m){selectedModelId=m.id;for(const [i,k]of ['x','y','z'].entries())f.elements[k].value=m.transform.translation[i];f.elements.rotationZ.value=m.transform.rotationZ;}}
  on('reference-placement','change',e=>{if(e.target.name==='id'){fillPlacement();renderReferenceElements();}});
  on('reference-centre','click',()=>{const id=$('reference-placement').elements.id.value,objects=federationObjects(state.project,{includeHidden:true}).filter(o=>o.sourceModelId===id&&o.bounds);if(!objects.length)throw new Error('此模型没有可定位几何');const min=[0,1,2].map(i=>Math.min(...objects.map(o=>o.bounds.min[i]))),max=[0,1,2].map(i=>Math.max(...objects.map(o=>o.bounds.max[i]))),m=state.project.bim.federation.models.find(m=>m.id===id);const target=[state.project.site.width/2,state.project.site.depth/2,0],translation=m.transform.translation.map((v,i)=>v+target[i]-(i===2?min[i]:(min[i]+max[i])/2));commit(applyFederationCommands(state.project,[{op:'transform',id,transform:{translation,rotationZ:m.transform.rotationZ}}]),'参考模型已移动至项目中心');});
  on('reference-models','click',async e=>{const b=e.target.closest('[data-reference-action]');if(!b)return;const id=b.dataset.modelId,m=state.project.bim.federation.models.find(m=>m.id===id);if(b.dataset.referenceAction==='revise'){
      if(importBusy)throw new Error('已有 IFC 正在读取。');
      revisionSelection={id,project:state.project,documentId:getDocumentId()};$('reference-revision-file').click();return;
    }
    if(b.dataset.referenceAction==='receipt'){
      const source=state.project,documentId=getDocumentId(),receipt=federationRevisionReceipt(source,id);
      const storage=await ctx.revisionStorage(receipt);
      if(source!==state.project||getDocumentId()!==documentId)throw new Error('项目已变化，请重新下载换版记录。');
      download('IFC-revision-'+m.sourceSHA256.slice(0,12)+'.json',JSON.stringify({...receipt,storage},null,2),'application/json');return;
    }
    if(b.dataset.referenceAction==='select'){selectedModelId=id;$('reference-placement').elements.id.value=id;fillPlacement();renderReferenceElements();return;}commit(applyFederationCommands(state.project,[b.dataset.referenceAction==='visibility'?{op:'visibility',id,visible:!m.visible}:{op:'remove',id}]),'参考模型已更新');});
  on('reference-elements','click',e=>{const b=e.target.closest('[data-reference-object]');if(!b)return;if(b.dataset.convert){const value=referenceToBimElement(state.project,b.dataset.modelId,Number(b.dataset.expressId),{levelId:state.project.levels[0].id,id:uid('CONVERTED')});commit(applyBimCommands(state.project,[{op:'add',collection:'elements',value}]),'已转换支持的实体，并保留源模型');}else selectObject(b.dataset.referenceObject,true);});
  $('page-federation').querySelector('[name="search"]').addEventListener('input',renderReferenceElements);
  function renderReferenceElements(){const models=state.project.bim?.federation?.models??[],m=models.find(m=>m.id===selectedModelId)||models[0],query=$('page-federation').querySelector('[name="search"]').value.toLowerCase();if(!m){$('reference-elements').innerHTML='<p class="workspace-empty">导入 IFC 后查看源构件。</p>';$('reference-diagnostics').innerHTML='';return;}
    const rows=m.elements.filter(e=>(e.name+' '+e.guid+' '+e.ifcClass).toLowerCase().includes(query));$('reference-elements').innerHTML=table(['名称 / 原始 GUID','类别 / 几何','操作'],rows.slice(0,300).map(e=>{const id='IFCREF:'+m.id+':'+e.expressId;return [esc(e.name)+'<small class="mono">'+esc(e.guid)+'</small>',esc(e.ifcClass)+'<small>'+esc(e.geometryStatus==='outside-selection'?'几何未选入':e.geometryStatus)+'</small>',`<button class="button" data-reference-object="${esc(id)}">定位</button> <button class="button" data-reference-object="${esc(id)}" data-convert="true" data-model-id="${esc(m.id)}" data-express-id="${e.expressId}">尝试受控转换</button>`];}))+`<p class="workspace-note">显示 ${Math.min(rows.length,300)} / ${rows.length} 项；搜索可缩小列表。转换目前仅接受已经核验的轴对齐箱体类别。</p>`;
    $('reference-diagnostics').innerHTML=(m.diagnostics??[]).map(d=>`<p class="workspace-note"><strong>${esc(d.severity)}</strong> ${esc(d.message??d.code)}</p>`).join('')||'<p class="workspace-note">本次导入无附加诊断。</p>';
  }
  function referenceUsage(model){
    let vertices=0,triangles=0;
    for(const element of model.elements){
      if(!element.mesh)continue;
      vertices+=element.mesh.positions.length/3;
      triangles+=element.mesh.indices.length/3;
    }
    return '<p>导入资源用量 · 顶点 '+n(vertices,0)+' / '+n(FEDERATION_LIMITS.vertices,0)+' · 三角面 '+n(triangles,0)+' / '+n(FEDERATION_LIMITS.triangles,0)+'</p>';
  }
  function renderFederation(){const s=federationSummary(state.project),models=state.project.bim?.federation?.models??[];$('federation-summary').innerHTML=`<span><strong>${s.models}</strong> 个源模型</span><span><strong>${s.elements}</strong> 个源构件</span><span><strong>${n(s.triangles,0)}</strong> 个实际三角面</span>`;$('reference-models').innerHTML=models.map(m=>`<article class="reference-card"><h3>${esc(m.name)}</h3><p>${esc(m.ifcSchema)} · ${m.elements.length} 个对象</p>${referenceUsage(m)}${m.geometryGuids?.length===0?'<p>仅索引 · 未加载几何</p>':m.geometryGuids?'<p>按 GUID 加载几何 · 已选 '+m.geometryGuids.length+' 项 · '+m.elements.filter(e=>e.geometryStatus==='outside-selection').length+' 项几何未选入</p>':''}<p class="mono">${esc(m.sourceSHA256)}</p><div class="workspace-button-row">${[['select','查看'],['revise','换入新版 IFC'],...(m.revisionChange?[['receipt','下载换版记录']]:[]),['visibility',m.visible?'隐藏':'显示'],['remove','移除参考']].map(([action,label])=>`<button class="button" data-reference-action="${action}" data-model-id="${esc(m.id)}">${label}</button>`).join('')}</div></article>`).join('')||'<p class="workspace-note">当前未关联外部 IFC。</p>';populate('reference-placement','id',models);if(models.some(m=>m.id===selectedModelId))$('reference-placement').elements.id.value=selectedModelId;fillPlacement();renderReferenceElements();}

  on('blender-export','click',async()=>{const source=state.project,scene=await createBimBlenderScene(source);download('TensorArchitect-blender-scene.json',JSON.stringify(scene),'application/json');$('blender-status').textContent='已导出 '+scene.objects.length+' 个真实构件；场景绑定模型修订 '+scene.revision+'。';});
  on('blender-return','click',()=>$('blender-return-file').click());
  on('blender-return-file','change',async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;if(file.size>64*1024*1024)throw new Error('Blender 回传文件超过 64 MiB');const returned=JSON.parse(await file.text()),source=state.project,result=await applyBimBlenderReturn(source,returned,{expectedRevision:source.revision});if(state.project!==source)throw new Error('处理回传期间模型已变化，请重新核对。');if(result.changes)commit(result.project,'Blender 回传变换与材料已通过来源核验');$('blender-status').textContent='已核对全部源 GUID 与网格摘要，应用 '+result.changes+' 项变更。';});

  function runAnalysis(kind,options={}){
    if(analysisWorker)throw new Error('已有分析任务正在执行。');
    const source=state.project,documentId=getDocumentId(),requestId=uid('ANALYSIS');
    $('engineering-cancel').hidden=false;$('engineering-progress').textContent='正在计算模型修订 '+source.revision+'…';
    return new Promise((resolve,reject)=>{
      analysisReject=reject;analysisWorker=new Worker(new URL('./bim-analysis-worker.js',import.meta.url),{type:'module'});
      const finish=()=>{analysisWorker?.terminate();analysisWorker=null;analysisReject=null;$('engineering-cancel').hidden=true;};
      analysisWorker.onmessage=e=>{if(e.data.requestId!==requestId)return;finish();if(e.data.error){$('engineering-progress').textContent='未生成有效结果';reject(new Error(e.data.error.message));return;}if(source!==state.project||documentId!==getDocumentId()){$('engineering-progress').textContent='模型已变化，结果未套用';reject(new Error('分析期间模型版本已变化，请对当前版本重新计算。'));return;}$('engineering-progress').textContent='模型修订 '+source.revision+' 的计算已完成';resolve(e.data.result);};
      analysisWorker.onerror=e=>{finish();$('engineering-progress').textContent='计算未完成';reject(new Error(e.message||'分析线程异常'));};
      analysisWorker.postMessage({requestId,kind,project:source,options});
    });
  }
  on('engineering-cancel','click',()=>{const reject=analysisReject;analysisWorker?.terminate();analysisWorker=null;analysisReject=null;$('engineering-cancel').hidden=true;$('engineering-progress').textContent='计算已取消；项目未改变';reject?.(new Error('计算已取消。'));});

  // Professional panels are built below from the same strictly validated data.
  function getReport(){if(!state.project.bim?.engineering)return null;return engineeringReport(state.project,listBimObjects(state.project),{date:new Date().toISOString().slice(0,10),atDay});}
  on('engineering-example','click',()=>{const sample=createEngineeringDemo(state.project),current=state.project.bim?.engineering;if(!current){engineering([{op:'replace-all',value:sample}],'可复核专业算例已加入项目');return;}const commands=[];if(!current.structure.nodes.length&&!current.structure.members.length&&!current.structure.loads.length)commands.push({op:'replace',section:'structure',value:sample.structure});if(!current.mep.nodes.length&&!current.mep.edges.length)commands.push({op:'replace',section:'mep',value:sample.mep});if(!current.rules.length)commands.push({op:'replace',section:'rules',value:sample.rules});const lifecycle={...current.lifecycle};let filled=false;for(const key of ['tasks','costItems','assets'])if(!lifecycle[key].length&&sample.lifecycle[key].length){lifecycle[key]=sample.lifecycle[key];filled=true;}if(filled)commands.push({op:'replace',section:'lifecycle',value:lifecycle});if(commands.length)engineering(commands,'已补充空白专业算例，已有输入保持原记录');else toast('当前专业输入已有内容，可使用综合验收项目查看独立算例。');});
  on('engineering-run','click',async()=>{lastReport=await runAnalysis('engineering',{date:new Date().toISOString().slice(0,10),atDay});renderEngineering();toast('当前版本的计算与检查已完成，请查看各项状态');});
  on('engineering-export','click',async()=>{if(!lastReport)lastReport=await runAnalysis('engineering',{date:new Date().toISOString().slice(0,10),atDay});if(!lastReport)throw new Error('请先建立专业分析输入');download('TensorArchitect-engineering-report.json',JSON.stringify({projectId:state.project.id,revision:state.project.revision,report:lastReport},null,2),'application/json');});
  for(const b of doc.querySelectorAll('[data-engineering-tab]'))b.onclick=()=>{activeEngineering=b.dataset.engineeringTab;renderEngineering();};

  function renderEngineering(){captureDrafts($('engineering-content'));if(state.project.bim?.engineering)atDay=Math.min(atDay,analyzeConstructionSchedule(state.project.bim.engineering.lifecycle).durationDays);lifecycleViewer?.destroy();lifecycleViewer=null;buildEngineeringContent();renderWallStripPanel();for(const id of ['eng-support','eng-material','eng-mep-node']){const select=$(id)?.querySelector('select');if(select)fillEngineeringFields({target:select});}restoreDrafts($('engineering-content'));if($('lifecycle-canvas')){lifecycleViewer=new BimViewer($('lifecycle-canvas'));lifecycleViewer.setOptions({colourByDiscipline:false,showSpaces:false});update4D();}}
  function renderWallStripPanel(){
    if(activeEngineering!=='structure')return;
    const walls=state.project.bim?.authoring?.walls.filter(w=>w.phase!=='demolished')??[];
    if(!walls.length)return;
    $('engineering-content').insertAdjacentHTML('beforeend',`<section class="panel"><h2>墙带截面抗弯复核</h2>
      <label class="field">模型墙体<select id="eng-strip-wall">${walls.map(w=>opt(w.id,w.name)).join('')}</select></label>
      <button class="button" data-eng-action="strip-template">下载本版输入模板</button>
      <p class="workspace-note">填写材料、钢筋层和依据原件的 SHA-256。结果给出所选轴力下的正、负向弯矩边界。设计内力与规范校核另行提供。</p>
      <label class="field">截面条件 JSON<input id="eng-strip-input" type="file" accept=".json,application/json"></label>
      <label class="field">依据原件<input id="eng-strip-source" type="file"></label>
      <button class="button" data-eng-action="strip-run">计算并下载截面记录</button></section>`);
  }
  async function exportWallStrip(){
    const project=state.project,documentId=getDocumentId(),selector=$('eng-strip-wall'),wallId=selector.value;
    const input=$('eng-strip-input').files[0],source=$('eng-strip-source').files[0];
    if(!input || input.size>256*1024 || !source || source.size>64*1024*1024)
      throw new Error('请选择 256 KiB 以内的截面条件和 64 MiB 以内的依据原件。');
    const [spec,bytes]=await Promise.all([input.text(),source.arrayBuffer()]);
    const result=await measureWallStripResistance(project,wallId,JSON.parse(spec),new Uint8Array(bytes));
    if(project!==state.project || documentId!==getDocumentId() || selector!==$('eng-strip-wall') ||
      selector.value!==wallId || $('eng-strip-input').files[0]!==input || $('eng-strip-source').files[0]!==source)
      throw new Error('计算期间模型、墙体或输入已变化，请重算。');
    download(wallId+'-r'+project.revision+'-截面复核.json',JSON.stringify(result,null,2),'application/json');
    toast('已导出当前模型墙带的截面复核记录。');
  }
  function buildEngineeringContent(){
    for(const b of doc.querySelectorAll('[data-engineering-tab]'))b.setAttribute('aria-pressed',String(b.dataset.engineeringTab===activeEngineering));
    const root=$('engineering-content'),eng=state.project.bim?.engineering;if(!eng){root.innerHTML='<section class="panel workspace-empty">先添加专业算例，或从当前模型提取结构与机电分析输入。<div class="workspace-actions-bar"><button class="button" data-eng-action="extract-structure">从梁柱提取结构</button><button class="button" data-eng-action="extract-mep">从管线提取网络</button></div></section>';return;}
    const r=lastReport;
    if(activeEngineering==='structure'){
      const s=eng.structure;root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>分析模型</h2><div class="workspace-actions-bar"><button class="button" data-eng-action="extract-structure">从当前梁柱提取</button><button class="button" data-eng-action="tensor-job">导出 TensorFEM 任务</button></div><p class="workspace-note">平面 ${s.plane} · ${s.nodes.length} 节点 · ${s.members.length} 杆件。当前计算为线弹性二维框架，需显式设置支承与荷载。</p><form id="eng-support">${select('nodeId','支承节点',s.nodes.map(x=>opt(x.id,x.name)).join(''))}<label class="check-field"><input type="checkbox" name="ux" checked>约束 Ux</label><label class="check-field"><input type="checkbox" name="uy" checked>约束 Uy</label><label class="check-field"><input type="checkbox" name="rz" checked>约束转角</label>${submit('保存支承')}</form></section><section class="panel"><h2>节点荷载</h2><form id="eng-load">${select('nodeId','施加节点',s.nodes.map(x=>opt(x.id,x.name)).join(''))}${field('fx','Fx / N',0,'number')}${field('fy','Fy / N',-1000,'number')}${field('moment','M / N·m',0,'number')}${submit('添加荷载')}</form></section><section class="panel"><h2>分析材料</h2><form id="eng-material">${select('id','材料',s.materials.map(x=>opt(x.id,x.name)).join(''))}${field('E','弹性模量 / GPa',s.materials[0]?.E/1e9||30,'number')}${submit('更新刚度')}</form></section></div><div class="engineering-stack"><section class="panel"><h2>节点与杆件</h2>${table(['节点','X / m','Y / m','约束'],s.nodes.map(x=>[esc(x.name),n(x.x),n(x.y),x.restraints.map(v=>v?'固定':'自由').join(' / ')]))}${table(['杆件','连接','来源构件'],s.members.map(x=>[esc(x.name),esc(x.from+' → '+x.to),esc(x.objectId||'独立算例')]))}</section><section class="panel"><h2>计算结果</h2>${renderResult(r?.structure,'structure')}</section></div></div>`;
    }else if(activeEngineering==='mep'){
      const m=eng.mep;root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>连接网络</h2><button class="button" data-eng-action="extract-mep">从当前管线提取端口与支路</button><p class="workspace-note">节点表示端口或接头；连接关系须复核。计算采用稳态不可压缩流体，流量 m³/s、压力 Pa。</p><form id="eng-mep-node">${select('id','网络节点',m.nodes.map(x=>opt(x.id,x.name)).join(''))}${field('pressure','规定压力 / Pa（留空为未知）',m.nodes[0]?.pressure??'','number')}${field('demand','取用流量 / m³/s',0,'number')}${submit('更新边界条件')}</form></section><section class="panel"><h2>流体参数</h2><form id="eng-fluid">${field('density','密度 / kg/m³',m.fluid.density,'number')}${field('dynamicViscosity','动力黏度 / Pa·s',m.fluid.dynamicViscosity,'number')}${submit('保存流体')}</form></section></div><div class="engineering-stack"><section class="panel"><h2>节点与支路</h2>${table(['节点','连接类别','规定压力 Pa','取用 m³/s'],m.nodes.map(x=>[esc(x.name),esc(x.kind),n(x.pressure),n(x.demand,8)]))}${table(['支路','端口连接','长度 m','截面'],m.edges.map(x=>[esc(x.name),esc(x.from+' → '+x.to),n(x.length),esc(x.shape==='circle'?'D '+x.diameter:x.width+' × '+x.height)]))}</section><section class="panel"><h2>求解与守恒</h2>${renderResult(r?.mep,'mep')}</section></div></div>`;
    }else if(activeEngineering==='rules'){
      root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>信息要求</h2><form id="eng-rule">${field('name','规则名称','墙体耐火属性完整性')}${select('category','对象类别',opt('wall','墙')+opt('door','门')+opt('window','窗')+opt('beam','梁')+opt('pipe','管道'))}${field('propertySet','属性集','Pset_WallCommon')}${field('propertyName','属性名称','FireRating')}${field('source','要求来源','项目交付信息要求')}${submit('添加必填属性检查')}</form><div class="workspace-actions-bar"><button class="button" data-eng-action="ids-export">导出 IDS</button><button class="button" data-eng-action="ids-import">导入 IDS</button><input type="file" id="eng-ids-file" accept=".ids,.xml" hidden></div><p class="workspace-note">IDS 检查信息要求。几何、疏散与专业计算的适用范围单独记录。</p></section></div><div class="engineering-stack"><section class="panel"><h2>当前规则</h2>${table(['名称','适用类别','来源'],eng.rules.map(x=>[esc(x.name),esc(x.applicability.categories.join(' / ')),esc(x.source)]))}</section><section class="panel"><h2>逐构件证据</h2>${renderResult(r?.information,'rules')}</section></div></div>`;
    }else if(activeEngineering==='spatial'){
      const spatial=eng.spatial,requirements=spatial?.requirements??[],threshold=kind=>requirements.find(x=>x.kind===kind)?.threshold??'',source=requirements[0],exits=(spatial?.edges??[]).filter(x=>x.kind==='door'&&spatial.nodes.some(n=>n.kind==='exit'&&(n.id===x.from||n.id===x.to))).map(x=>x.doorId);
      root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>项目空间要求</h2><form id="eng-spatial">${field('exitDoorIds','指定安全出口门 ID（逗号分隔）',exits.join(', '))}${field('source','规则来源 / 条款',source?.source??'')}${field('region','适用地区 / 项目范围',source?.region??'')}${field('effectiveDate','依据生效日期',source?.effectiveDate??new Date().toISOString().slice(0,10),'date')}${field('minDoorWidth','最小门净宽 / m',threshold('door-width'),'number')}${field('minCorridorWidth','最小路线净宽 / m',threshold('corridor-width'),'number')}${field('maxTravelDistance','最大路径距离 / m',threshold('travel-distance'),'number')}<details><summary>楼梯项目要求（可选）</summary>${field('minStairWidth','最小梯段 / 平台净宽 / m',threshold('stair-width'),'number')}${field('minStairHeadroom','最小楼梯净高 / m',threshold('stair-headroom'),'number')}${field('maxRiserHeight','最大踏步高度 / m',threshold('riser-height'),'number')}${field('minTreadDepth','最小踏面深度 / m',threshold('tread-depth'),'number')}</details>${submit('生成关联路线并保存')}</form><p class="workspace-note">填写明确的项目依据与阈值。路线绕开空间内洞，并核对门框后的净宽。此处不预填法定规范值。</p></section><section class="panel"><h2>可选择的门</h2>${table(['构件 / ID','楼层'],listBimObjects(state.project).filter(o=>o.category==='door').map(o=>[esc(o.name)+'<small class="mono">'+esc(o.id)+'</small>',esc(state.project.levels.find(l=>l.id===o.levelId)?.name)]))}</section></div><div class="engineering-stack"><section class="panel"><h2>空间连接与检查</h2>${renderResult(r?.spatial,'spatial')}</section></div></div>`;
    }else if(activeEngineering==='measurement'){
      const measured=measurement?.measurement,priced=measurement?.cost;
      root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>构件交接计量</h2><form id="eng-measurement">${field('priority','类别优先保留顺序','foundation, column, beam, slab, wall')}${field('objectPriority','优先构件 ID（可空）','')}${field('name','计量规则名称','项目节点交接扣减')}${field('source','规则来源 / 计量文件','')}${textarea('basis','使用依据与适用范围','',4)}<label class="check-field"><input name="confirmed" type="checkbox"> 已核对本项目规则及单价的计量口径</label>${submit('执行真实交叠扣减')}</form><p class="workspace-note">按明确顺序保留实体，后续构件扣除已占体积。原始几何工程量保持独立记录；圆形解析截面、无法验证的实体与分层计价会明确列为未知。</p></section></div><div class="engineering-stack"><section class="panel"><h2>扣减证据与规则净量</h2>${measured?`<div class="analysis-result-metrics"><div>原始物理体积<strong class="report-metric">${n(measured.totals.rawVolume)} m³</strong></div><div>已核验规则净量<strong class="report-metric">${n(measured.totals.knownMeasuredNetVolume)} m³</strong></div><div>未知项<strong class="report-metric">${measured.totals.unknownCount}</strong></div></div>`+table(['构件','原始体积','扣减体积','规则净量 / m³','状态'],measured.rows.filter(x=>x.physical).map(x=>[esc(x.name),n(x.rawVolume),n(x.deductedVolume),n(x.measuredNetVolume),esc(x.status)]))+jsonPanel('交接扣减来源与完整证据',measured)+`<button class="button" data-eng-action="measurement-export">导出计量与计价记录</button>`:'<p class="workspace-note">执行后列出每个构件的原始量、交叠扣减及保留对象，超出计算边界时不返回部分成功结果。</p>'}</section><section class="panel"><h2>按规则量复核费用</h2>${priced?table(['币种','已知费用','待定清单'],priced.totals.map(x=>[esc(x.currency),n(x.knownCost),x.unpricedCount]))+jsonPanel('清单套价与不适用原因',priced):'<p class="workspace-note">使用“进度与费用”中关联的体积清单。缺少单价依据或未确认口径时保留未知。</p>'}</section></div></div>`;
    }else if(activeEngineering==='lifecycle'){
      const l=eng.lifecycle;root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>施工任务</h2><form id="eng-task">${select('id','新建 / 编辑任务',opt('','新建任务')+l.tasks.map(t=>opt(t.id,t.name)).join(''))}${field('name','任务名称','构件安装')}${field('durationDays','持续天数',5,'number')}${field('dependencies','前置任务 ID（逗号分隔）','')}${textarea('dependencyLags','等待天数（每行 任务ID=天数；新依赖默认0）','',3)}${field('objectIds','关联构件 ID（逗号分隔）',state.selection||'')}${field('percentComplete','实际完成率 / %',0,'number')}${submit('保存施工任务')}</form></section><section class="panel"><h2>计价项目</h2><form id="eng-cost">${select('id','新建 / 编辑清单',opt('','新建清单')+l.costItems.map(t=>opt(t.id,t.name)).join(''))}${field('name','清单项目名称','材料安装')}${select('kind','费用类型',opt('material','材料')+opt('labor','人工')+opt('plant','机械')+opt('other','其他'))}${field('objectIds','关联构件 ID',state.selection||'')}${select('quantitySource','数量来源',opt('netVolume','模型净体积')+opt('area','模型类别面积')+opt('length','模型长度')+opt('count','构件数量')+opt('manual','手动数量'))}${field('unit','计量单位','m³')}${field('quantity','手动数量',1,'number')}${field('unitRate','综合单价（空白表示未知）','','number')}${field('currency','币种','CNY')}${field('factor','数量乘数',1,'number')}${submit('保存费用项')}</form></section></div><div class="engineering-stack"><section class="panel"><h2>任务依赖与进度</h2>${table(['任务 / ID','持续 / 天','前置任务','完成'],l.tasks.map(x=>[esc(x.name)+'<small>'+esc(x.id)+'</small>',n(x.durationDays),esc(x.dependencies.map(d=>d.taskId).join(', ')),n(x.percentComplete)+'%']))}</section><section class="panel"><h2>四维进度预览</h2><div class="workspace-fields"><label class="field"><span>计划观察日</span><input id="lifecycle-day" type="range" min="0" max="${Math.max(1,analyzeConstructionSchedule(l).durationDays)}" step="0.5" value="${atDay}"></label><label class="field"><span>显示依据</span><select id="lifecycle-mode"><option value="plannedState" ${scheduleMode==='plannedState'?'selected':''}>计划时间</option><option value="actualState" ${scheduleMode==='actualState'?'selected':''}>记录的实际完成率</option></select></label></div><p id="lifecycle-caption" class="workspace-note"></p><canvas id="lifecycle-canvas" class="analysis-diagram" aria-label="关联 BIM 构件四维施工进度"></canvas><p class="workspace-note">绿色：完成 · 金色：进行中 · 浅灰：未开始 · 灰蓝：未分配施工任务。</p></section><section class="panel"><h2>关键路径与费用</h2><div id="lifecycle-results">${renderResult(r?.lifecycle,'lifecycle')}</div><button class="button" data-eng-action="cost-csv">导出清单 CSV</button></section></div></div>`;
    }else{
      const assets=eng.lifecycle.assets;root.innerHTML=`<div class="engineering-grid"><div class="engineering-stack"><section class="panel"><h2>设备登记</h2><form id="eng-asset">${field('name','设备名称','新设备')}${select('objectId','模型构件',listBimObjects(state.project).filter(o=>o.category==='equipment').map(o=>opt(o.id,o.name)).join(''))}${field('equipmentTag','设备编号','EQ-001')}${field('manufacturer','生产厂家','')}${field('model','设备型号','')}${field('serial','序列号','')}${field('maintenanceIntervalDays','维保周期 / 天',180,'number')}${submit('登记设备')}</form></section><section class="panel"><h2>维护记录</h2><form id="eng-maintenance">${select('id','设备',assets.map(a=>opt(a.id,a.name)).join(''))}${field('date','维护日期',new Date().toISOString().slice(0,10),'date')}${textarea('note','维护内容','',3)}${submit('保存维护记录')}</form></section></div><div class="engineering-stack"><section class="panel"><h2>设备台账</h2>${table(['设备 / 编号','厂家 / 型号','上次维护','周期 / 天'],assets.map(a=>[esc(a.name)+'<small>'+esc(a.equipmentTag)+'</small>',esc(a.manufacturer)+'<small>'+esc(a.model)+'</small>',esc(a.lastServiceDate||'未记录'),n(a.maintenanceIntervalDays)]))}${jsonPanel('维护记录',assets.map(a=>({name:a.name,records:a.records})))}</section></div></div>`;
    }
  }
  function renderResult(result,kind){if(!result)return '<p class="workspace-note">点击“计算与检查当前版本”生成实际结果。</p>';return renderEngineeringResults(lastReport??{projectId:state.project.id,projectRevision:state.project.revision,[kind==='rules'?'information':kind]:result},{section:kind==='rules'?'information':kind})+jsonPanel('完整计算记录与诊断',result);}
  $('engineering-content').addEventListener('click',e=>{const action=e.target.closest('[data-eng-action]')?.dataset.engAction;if(action)attempt(()=>engineeringAction(action));});
  $('engineering-content').addEventListener('submit',e=>{e.preventDefault();attempt(()=>engineeringForm(e.target));});
  $('engineering-content').addEventListener('change',e=>{fillEngineeringFields(e);if(e.target.id==='lifecycle-mode'){scheduleMode=e.target.value;update4D();}if(e.target.id==='eng-ids-file')attempt(async()=>{const file=e.target.files[0];if(!file)return;const source=state.project,documentId=getDocumentId(),text=await file.text();if(source!==state.project||documentId!==getDocumentId())throw new Error('读取 IDS 期间模型已变化，规则未替换。');const result=importInformationIDS(text);replaceSection('rules',result.rules??result,'IDS 信息要求已导入');});});
  $('engineering-content').addEventListener('input',e=>{if(e.target.id==='lifecycle-day'){atDay=num(e.target.value);update4D();}});
  function update4D(){
    if(!lifecycleViewer)return;const schedule=analyzeConstructionSchedule(state.project.bim.engineering.lifecycle,{atDay}),states=new Map(schedule.objectStates.map(s=>[s.objectId,s[scheduleMode]]));
    const colors={'not-started':['#cdd4c8',.12],'in-progress':['#c49b4b',1],complete:['#4c916b',1]};
    const objects=listBimObjects(state.project).map(o=>{const [fill,alpha]=colors[states.get(o.id)]??['#8293a0',.55];return {...o,faces:o.faces.map(f=>({...f,fill,alpha}))};});
    lifecycleViewer.setProject(state.project,{objects});if(lastReport?.lifecycle?.schedule){lastReport={...lastReport,lifecycle:{...lastReport.lifecycle,schedule}};if($('lifecycle-results'))$('lifecycle-results').innerHTML=renderResult(lastReport.lifecycle,'lifecycle');}$('lifecycle-caption').textContent=`计划第 ${n(atDay,1)} 天 · ${schedule.atDate.slice(0,10)} · 总工期 ${n(schedule.durationDays)} 个日历日 · ${scheduleMode==='actualState'?'显示已录入实际进度':'显示计划状态'}`;
  }
  function fillEngineeringFields(event){
    const form=event.target.closest('form'),name=event.target.name,eng=state.project.bim?.engineering;if(!form||!eng)return;let value=null;
    if(form.getAttribute('id')==='eng-mep-node'&&name==='id')value=eng.mep.nodes.find(n=>n.id===event.target.value);
    if(form.getAttribute('id')==='eng-material'&&name==='id'){const material=eng.structure.materials.find(n=>n.id===event.target.value);if(material)form.elements.E.value=material.E/1e9;return;}
    if(form.getAttribute('id')==='eng-support'&&name==='nodeId'){const node=eng.structure.nodes.find(n=>n.id===event.target.value);if(node)['ux','uy','rz'].forEach((key,i)=>form.elements[key].checked=node.restraints[i]);return;}
    if(form.getAttribute('id')==='eng-task'&&name==='id'){const task=eng.lifecycle.tasks.find(n=>n.id===event.target.value);if(task)value={...task,objectIds:task.objectIds.join(', '),dependencies:task.dependencies.map(d=>d.taskId).join(', '),dependencyLags:task.dependencies.map(d=>d.taskId+'='+d.lagDays).join('\n')};}
    if(form.getAttribute('id')==='eng-cost'&&name==='id'){const item=eng.lifecycle.costItems.find(n=>n.id===event.target.value);if(item)value={...item,objectIds:item.objectIds.join(', ')};}
    if(value)for(const [key,v]of Object.entries(value)){const field=form.elements.namedItem(key);if(field&&'value'in field&&key!=='id')field.value=v??'';}
  }
  function engineeringAction(action){
    if(action==='strip-run')return exportWallStrip();
    if(action==='strip-template'){
      const template=wallStripInputTemplate(state.project,$('eng-strip-wall').value);
      download(template.wallId+'-r'+template.revision+'-截面条件.json',JSON.stringify(template,null,2),'application/json');
      return;
    }
    if(action==='cost-csv'){const r=lastReport??getReport();if(!r)throw new Error('请先建立清单');download('TensorArchitect-cost-items.csv',exportLifecycleCSV(r.lifecycle),'text/csv;charset=utf-8');}
    if(action==='measurement-export'){if(!measurement)throw new Error('请先执行当前版本计量');download('TensorArchitect-measurement.json',JSON.stringify(measurement,null,2),'application/json');}
    if(action==='extract-mep'){const r=buildMepNetworkFromElements(state.project);replaceSection('mep',r.network??r,'已提取机电连接网络；请设置边界条件');}
    if(action==='extract-structure'){const r=createStructuralAnalysisFromElements(state.project);replaceSection('structure',r.model??r.structure??r,'已提取结构分析模型；请设置支承与荷载');}
    if(action==='tensor-job'){download('TensorArchitect-TensorFEM-job.json',JSON.stringify(createTensorSolverJob(state.project),null,2),'application/json');}
    if(action==='ids-export')download('TensorArchitect-information.ids',exportInformationIDS(state.project.bim.engineering.rules),'application/xml');
    if(action==='ids-import')$('eng-ids-file').click();
  }
  async function engineeringForm(form){const f=values(form),eng=state.project.bim.engineering,command=(collection,value)=>engineering([{op:'upsert',collection,value}],'专业输入已更新',form);
    if(form.getAttribute('id')==='eng-spatial'){const thresholds={source:f.source,region:f.region,effectiveDate:f.effectiveDate,minDoorWidth:num(f.minDoorWidth),minCorridorWidth:num(f.minCorridorWidth),maxTravelDistance:num(f.maxTravelDistance)};for(const key of ['minStairWidth','minStairHeadroom','maxRiserHeight','minTreadDepth'])if(f[key]?.trim())thresholds[key]=num(f[key]);const spatial=await runAnalysis('spatial',{exitDoorIds:list(f.exitDoorIds),thresholds});replaceSection('spatial',spatial,'空间路线与项目依据已关联到当前版本',form);lastReport=await runAnalysis('engineering');renderEngineering();}
    else if(form.getAttribute('id')==='eng-measurement'){measurement=await runAnalysis('measurement',{priority:list(f.priority),objectPriority:list(f.objectPriority),rule:{id:'PROJECT-MEASUREMENT',name:f.name,source:f.source,basis:f.basis,confirmed:f.confirmed==='on'}});renderEngineering();}
    else if(form.getAttribute('id')==='eng-support'){const node=eng.structure.nodes.find(n=>n.id===f.nodeId);command('structure.nodes',{...node,restraints:[f.ux==='on',f.uy==='on',f.rz==='on'],prescribed:[0,0,0]});}
    else if(form.getAttribute('id')==='eng-load')command('structure.loads',{id:uid('LOAD'),nodeId:f.nodeId,fx:num(f.fx),fy:num(f.fy),moment:num(f.moment)});
    else if(form.getAttribute('id')==='eng-material')command('structure.materials',{...eng.structure.materials.find(m=>m.id===f.id),E:num(f.E)*1e9});
    else if(form.getAttribute('id')==='eng-mep-node')command('mep.nodes',{...eng.mep.nodes.find(n=>n.id===f.id),pressure:f.pressure.trim()===''?null:num(f.pressure),demand:num(f.demand)});
    else if(form.getAttribute('id')==='eng-fluid')replaceSection('mep',{...eng.mep,fluid:{...eng.mep.fluid,density:num(f.density),dynamicViscosity:num(f.dynamicViscosity)}},'流体参数已更新',form);
    else if(form.getAttribute('id')==='eng-rule')command('rules',{id:uid('RULE'),name:f.name,description:'项目定义的必填信息要求',applicability:{categories:[f.category],ifcClasses:[],objectIds:[]},requirements:[{facet:'property',name:f.propertyName,propertySet:f.propertySet,operator:'exists',value:null,cardinality:'required'}],minOccurs:1,source:f.source});
    else if(form.getAttribute('id')==='eng-task'){const ids=list(f.dependencies),previous=eng.lifecycle.tasks.find(t=>t.id===f.id),lags=new Map((previous?.dependencies??[]).map(d=>[d.taskId,d.lagDays]));for(const line of f.dependencyLags.trim().split(/\n/).filter(Boolean)){const pair=line.split('=');if(pair.length!==2||!ids.includes(pair[0].trim()))throw new TypeError('等待天数须对应已列出的前置任务，格式为 任务ID=天数');lags.set(pair[0].trim(),num(pair[1]));}command('lifecycle.tasks',{id:f.id||uid('TASK'),name:f.name,durationDays:num(f.durationDays),dependencies:ids.map(taskId=>({taskId,lagDays:lags.get(taskId)??0})),objectIds:list(f.objectIds),percentComplete:num(f.percentComplete)});}
    else if(form.getAttribute('id')==='eng-cost')command('lifecycle.costItems',{id:f.id||uid('COST'),name:f.name,objectIds:list(f.objectIds),kind:f.kind,unit:f.unit,quantitySource:f.quantitySource,quantity:f.quantity.trim()===''?null:num(f.quantity),unitRate:f.unitRate.trim()===''?null:num(f.unitRate),currency:f.currency,factor:num(f.factor)});
    else if(form.getAttribute('id')==='eng-asset')command('lifecycle.assets',{id:uid('ASSET'),name:f.name,objectId:f.objectId,equipmentTag:f.equipmentTag,manufacturer:f.manufacturer,model:f.model,serial:f.serial,commissionDate:null,maintenanceIntervalDays:num(f.maintenanceIntervalDays),lastServiceDate:null,records:[]});
    else if(form.getAttribute('id')==='eng-maintenance'){const a=eng.lifecycle.assets.find(a=>a.id===f.id);command('lifecycle.assets',{...a,lastServiceDate:f.date,records:[...a.records,{id:uid('SERVICE'),date:f.date,note:f.note,status:'completed'}]});}
  }

  let modelAbort=null;
  on('bim-agent-form','submit',async e=>{if(modelAbort)throw new Error('已有设计任务正在执行');const f=values(e.target),source=state.project,documentId=getDocumentId();modelAbort=new AbortController();$('bim-agent-cancel').hidden=false;$('bim-agent-status').textContent='正在生成工具操作，并执行几何与引用检查…';try{const r=await fetch('/api/bim/agent',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({project:source,brief:f.brief}),signal:modelAbort.signal});const data=await r.json();if(!r.ok)throw new Error(data.error?.message||'设计服务不可用');if(source!==state.project||documentId!==getDocumentId())throw new Error('模型已变化，本次较早版本的 AI 方案未套用。');proposal=data.proposal;showProposal(data.summary,data.unverified);$('bim-agent-status').textContent='设计操作已执行验证；原项目尚未改变。';}finally{modelAbort=null;$('bim-agent-cancel').hidden=true;}});
  on('bim-agent-cancel','click',()=>modelAbort?.abort());
  on('bim-actions-form','submit',e=>{proposal=previewBimAgentActions(state.project,JSON.parse(values(e.target).actions));showProposal('本地工具事务预览',[]);});
  function showProposal(summary,unverified){$('bim-agent-result').innerHTML=`<h3>${esc(summary)}</h3><p>${proposal.applicable?'当前修改通过自动采纳门槛。':esc(proposal.blockers.join('；'))}</p>`+table(['工具','修改理由'],proposal.actions.map(a=>[esc(a.tool),esc(a.reason)]))+jsonPanel('模型变更',proposal.diff)+jsonPanel('实际检查与数量变化',proposal.evidence)+(unverified?.length?'<h3>尚需核验</h3><ul>'+unverified.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'');$('bim-agent-adopt').disabled=!proposal.applicable;}
  on('bim-agent-adopt','click',()=>{if(!proposal)throw new Error('没有待应用的设计方案');commit(adoptBimAgentProposal(state.project,proposal),'已应用经过重新验证的设计操作');proposal=null;$('bim-agent-adopt').disabled=true;$('bim-agent-status').textContent='方案已应用并保存到设计记录。';});

  const cde=installBimCdeUI({...ctx,clean,restoreDrafts,captureDrafts});

  function render(){if(lastProject===state.project)return;
    if(pendingRevision&&state.project!==pendingRevision.source){dismissRevision();$('reference-progress').textContent='项目已变化，请重新预览换版。';}const documentChanged=lastDocumentKey!==getDocumentId();if(documentChanged){atDay=0;for(const form of formsIn()){form.reset();form.dataset.dirty='false';}lastDocumentKey=getDocumentId();$('cde-model-save').elements.name.value=state.project.name;proposal=null;$('bim-agent-adopt').disabled=true;$('bim-agent-result').innerHTML='<p class="workspace-note">生成方案后显示当前模型的真实修改。</p>';}else{captureDrafts();if(proposal){proposal=null;$('bim-agent-adopt').disabled=true;$('bim-agent-status').textContent='模型版本已变化，请重新生成或预览设计方案。';}}lastProject=state.project;lastReport=null;measurement=null;renderAuthoring();renderFederation();renderEngineering();cde.render();restoreDrafts();$('bim-agent-history').innerHTML=state.project.designRuns.filter(r=>r.role==='bim-agent').map(r=>`<article class="reference-card"><h3>${esc(r.completedAt)}</h3><p>${r.actions?.length??0} 项已执行操作 · ${esc(r.execution)}</p></article>`).join('')||'<p class="workspace-note">当前项目尚无已应用的 BIM AI 操作记录。</p>';if(!$('cde-model-save').elements.name.value)$('cde-model-save').elements.name.value=state.project.name;}
  function editAuthoringObject(objectId){captureDrafts($('author-object'));const a=state.project.bim?.authoring;for(const c of ['walls','openings','nodes','rooms','slabs'])if(a?.[c].some(v=>v.id===objectId)){$('author-object').elements.collection.value=c;fillAuthorSelection();$('author-object').elements.id.value=objectId;fillAuthorEditor();restoreDrafts($('author-object'));page('authoring');return;}}
  return {render,editAuthoringObject,destroy(){ifcWorker?.terminate();analysisWorker?.terminate();lifecycleViewer?.destroy();modelAbort?.abort();}};
}
