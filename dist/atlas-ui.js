import {BUILDING_FAMILIES,TYPOLOGY_AXES,getBuildingType,resolveBuildingProfile,createProjectForType,evaluateTypeRequirements,buildTypeBrief,searchBuildingTypes} from './core/building-types.js';
import {ARCHITECTURE_CASES,getArchitectureCase,searchArchitectureCases} from './core/architecture-cases.js';
import {createMassingStudy,normalizeMassingStudy,analyzeMassingStudy,serializeMassingStudy,parseMassingStudy,exportMassingOBJ,exportMassingPlanSVG,createBuildingFromStudy,massingTransferCapabilities} from './core/architecture-massing.js';
import {normalizeBuildingProject} from './core/building-project.js';
import {AtlasViewer,drawMassingPreview} from './atlas-viewer.js';

export const ATLAS_LAUNCH_KEY='tensorarchitect-launch-project-v1';
export const ATLAS_STUDY_KEY='tensorarchitect-atlas-study-v1';
export const MASSING_STRATEGIES=Object.freeze({courtyard:'庭院与围合',pilotis:'架空与自由平面',terraces:'退台与层叠',cluster:'组团与聚落',stack:'错叠与悬挑',tower:'塔楼与竖向秩序',bridge:'连桥与空中公共空间',shells:'壳体与曲面屋盖',atrium:'中庭与公共核心',shed:'大跨与重复单元',ring:'环形与连续空间',bar:'条形与线性组织'});
const PARAMETER_FIELDS=[
  {key:'width',label:'构成宽度',unit:'m',min:12,max:300,step:1},
  {key:'depth',label:'构成深度',unit:'m',min:12,max:300,step:1},
  {key:'height',label:'构成高度',unit:'m',min:4,max:200,step:.5},
  {key:'levels',label:'层 / 单元数',min:1,max:40,step:1},
  {key:'voidRatio',label:'孔隙比例',min:.1,max:.65,step:.01},
  {key:'spacing',label:'间距',unit:'m',min:0,max:40,step:.5},
  {key:'rotation',label:'整体旋转',unit:'°',min:-180,max:180,step:1}
];
const STRATEGY_NOTES={courtyard:'孔隙比例控制庭院尺度；层数用于继续设计时的空间草案。',pilotis:'间距影响支撑柱数量；层数用于空间草案，不改变架空体量。',terraces:'层 / 单元数影响退台节奏，最多表达16个退台单元；孔隙比例影响退让。',cluster:'间距控制组团疏密；层数用于空间草案。',stack:'层 / 单元数与孔隙比例控制错叠节奏，最多表达24个叠层单元。',tower:'孔隙比例控制塔身收分；层数用于空间草案。',bridge:'孔隙比例影响塔体与连桥之间的构成关系；层数用于空间草案。',shells:'间距控制壳体之间的空隙。曲面未进行结构求解；层数用于空间草案。',atrium:'孔隙比例控制中庭尺度；层数用于空间草案。',shed:'层 / 单元数影响重复跨数，最多表达 8 跨。',ring:'孔隙比例控制环形内外空间关系；层数用于空间草案。',bar:'间距控制平行条体的疏密，孔隙比例影响错位。层数用于空间草案。'};
const PARAMETER_USE={courtyard:['voidRatio'],pilotis:['spacing'],terraces:['voidRatio'],cluster:['spacing'],stack:['voidRatio'],tower:['voidRatio'],bridge:['voidRatio'],shells:['spacing'],atrium:['voidRatio'],shed:[],ring:['voidRatio'],bar:['voidRatio','spacing']};
const STATUS_LABELS={pass:'通过',fail:'需调整',pending:'待核验','not-applicable':'不适用'};
const DISCIPLINES={architecture:'建筑',structure:'结构',structural:'结构',fire:'消防',accessibility:'无障碍',mep:'机电',landscape:'景观',planning:'规划',operations:'运营',operation:'运营',sustainability:'环境与可持续',acoustics:'声学',medical:'医疗工艺',process:'工艺',security:'安全',cost:'成本',interior:'室内',specialist:'专项'};
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const number=value=>Number(value||0).toLocaleString('zh-CN',{maximumFractionDigits:1});
const allTypes=()=>BUILDING_FAMILIES.flatMap(family=>family.types.map(type=>({...type,familyId:family.id,familyName:family.name})));

/** Browser strings become typed inputs without treating blank numbers as zero. */
export function readTypeInputs(type,rawValues){
  const result={};
  for(const field of type.inputs){
    const raw=rawValues[field.key];
    if(field.type==='boolean'){
      if(raw===true||raw==='true'||raw==='on')result[field.key]=true;
      else if(raw===false||raw==='false'||raw===''||raw===undefined)result[field.key]=false;
      else throw new RangeError(field.label+'必须为是或否');
      continue;
    }
    if(raw===undefined||raw===null||String(raw).trim()===''){
      if(field.required&&field.type!=='text')throw new RangeError('请填写'+field.label);
      if(field.type==='text')result[field.key]='';
      continue;
    }
    if(field.type==='number'){
      const value=Number(raw);
      if(!Number.isFinite(value)||(field.integer&&!Number.isInteger(value)))throw new RangeError(field.label+'必须为有效'+(field.integer?'整数':'数字'));
      if(field.min!==undefined&&value<field.min)throw new RangeError(field.label+'不能小于 '+field.min+(field.unit||''));
      if(field.max!==undefined&&value>field.max)throw new RangeError(field.label+'不能大于 '+field.max+(field.unit||''));
      result[field.key]=value;
    }else if(field.type==='select'){
      if(!field.options.some(option=>String(option.value)===String(raw)))throw new RangeError(field.label+'选项无效');
      result[field.key]=field.options.find(option=>String(option.value)===String(raw)).value;
    }else result[field.key]=String(raw).trim();
  }
  return result;
}

/** The only cross-page write is a separate, explicit, pending import request. */
export function stageAtlasProject(project,source,storage,{replace=false,createdAt=new Date().toISOString()}={}){
  const normalized=normalizeBuildingProject(project);
  if(!source||!['type-template','case-study'].includes(source.kind)||typeof source.label!=='string'||typeof source.id!=='string')throw new TypeError('项目来源信息不完整');
  const previous=storage.getItem(ATLAS_LAUNCH_KEY);
  if(previous&&!replace)return {requiresConfirmation:true,staged:false};
  const payload={schemaVersion:1,createdAt,source:{kind:source.kind,label:source.label.slice(0,240),id:source.id.slice(0,120)},project:normalized};
  const serialized=JSON.stringify(payload);
  storage.setItem(ATLAS_LAUNCH_KEY,serialized);
  if(storage.getItem(ATLAS_LAUNCH_KEY)!==serialized)throw new Error('浏览器没有成功保存待导入项目，请先下载研究文件');
  return {requiresConfirmation:false,staged:true,payload};
}

/** Imported studies keep the same validated geometry and their type brief. */
export function parseAtlasStudyFile(text){
  if(typeof text!=='string'||text.length>120_000)throw new RangeError('研究文件必须小于 120 KB');
  const study=parseMassingStudy(text);
  getBuildingType(study.typeId);
  if(study.designProfile){
    const profile=resolveBuildingProfile(study.designProfile);
    if(profile.typeId!==study.typeId)throw new RangeError('研究模型的建筑类型与保存的任务书不一致');
    return normalizeMassingStudy({...study,designProfile:profile});
  }
  return study;
}

export function updateStudyFromValues(study,values){
  const parameters={};
  for(const field of PARAMETER_FIELDS){
    const raw=values[field.key];
    if(raw===undefined||raw===null||String(raw).trim()==='')throw new RangeError('请填写'+field.label);
    const value=Number(raw);
    if(!Number.isFinite(value)||value<field.min||value>field.max||(field.key==='levels'&&!Number.isInteger(value)))throw new RangeError(field.label+'须在 '+field.min+'–'+field.max+' 之间'+(field.key==='levels'?'，并使用整数':''));
    parameters[field.key]=value;
  }
  return normalizeMassingStudy({...study,name:String(values.name??study.name).trim(),strategy:values.strategy??study.strategy,parameters,appearance:{wall:values.wall??study.appearance.wall,roof:values.roof??study.appearance.roof,glazing:values.glazing??study.appearance.glazing,accent:values.accent??study.appearance.accent}});
}

export function sourceURL(url){try{const parsed=new URL(url);return ['https:','http:'].includes(parsed.protocol)?parsed.href:null;}catch{return null;}}

function familyIcon(index){
  const shapes=['<path d="m3 10 7-6 7 6v7H3zM7 17v-6h6v6"/>','<path d="M5 3h10v14H5zM8 6h1m2 0h1M8 9h1m2 0h1M8 12h1m2 0h1M8 17v-2h4v2"/>','<path d="M3 8h14v9H3zM3 8l2-5h10l2 5M5 8v3m4-3v3m4-3v3M7 17v-4h6v4"/>','<path d="M3 17V6h14v11M6 6V3h8v3M6 10h2m4 0h2M6 13h2m4 0h2M9 17v-3h2v3"/>','<path d="M3 15h14M5 15v-3a5 5 0 0 1 10 0v3M9 5h2M10 5v2M4 18h12"/>','<path d="m2 7 8-4 8 4-8 4zM5 9v5c2 2 8 2 10 0V9M18 7v7"/>','<path d="M4 3h12v14H4zM8 6h4m-2-2v4M7 12h6M7 15h6"/>','<path d="M3 17V7l7-4 7 4v10M7 11c0-3 3-2 3-1 0-1 3-2 3 1 0 2-3 4-3 4s-3-2-3-4z"/>','<path d="m2 7 8-4 8 4H2zM4 8v8m4-8v8m4-8v8m4-8v8M2 17h16"/>','<ellipse cx="10" cy="10" rx="8" ry="6"/><ellipse cx="10" cy="10" rx="5" ry="3"/>','<path d="M7 3h6M8 3v6l-4 7c-.4 1 0 2 1 2h10c1 0 1.4-1 1-2l-4-7V3M6 13h8"/>','<path d="M2 17V8l6-3v4l5-4v4h5v8H2zM16 9V3h2v6M5 13h1m3 0h1m3 0h1"/>','<path d="m2 8 8-5 8 5v9H2V8zM6 17v-6h8v6M8 13h4M8 15h4"/>','<path d="M5 3h10v12H5zM5 9h10M7 15l-2 3m8-3 2 3M8 12h.1m4 0h.1"/>','<path d="M3 17V8h14v9M2 8l8-5 8 5M6 11v4m4-4v4m4-4v4M2 18h16"/>','<path d="M3 17V9h14v8M4 9a6 6 0 0 1 12 0M10 1v3M7 17v-5h6v5"/>','<path d="M3 18V9l7-6 7 6v9M2 9h16M10 8v10M5 12h3m4 0h3M5 15h3m4 0h3"/>','<path d="M3 17h14M5 17V8h10v9M7 8V3h6v5M8 11h4M8 14h4"/>','<rect x="4" y="3" width="12" height="14" rx="1"/><path d="M4 8h12M4 12h12M7 5h2m-2 5h2m-2 4h2"/>','<path d="m10 2 8 8-8 8-8-8zM5 10h10M10 5v10"/>'];
  return '<svg viewBox="0 0 20 20" aria-hidden="true">'+shapes[index%shapes.length]+'</svg>';
}

function fieldHTML(field,value,prefix){
  const id=prefix+field.key,required=field.required&&field.type!=='text'?' required':'',wide=field.type==='text'||field.type==='boolean'?' field-wide':'',label=escapeHTML(field.label)+(field.unit?' / '+escapeHTML(field.unit):'');
  const help=field.help&&field.help!=='示例设计输入，可修改；不代表规范阈值。'?'<small>'+escapeHTML(field.help)+'</small>':'';
  if(field.type==='boolean')return `<label class="field checkbox-field${wide}"><input id="${escapeHTML(id)}" data-input-key="${escapeHTML(field.key)}" type="checkbox"${value?' checked':''}><span>${label}${help}</span></label>`;
  let control;
  if(field.type==='select')control=`<select id="${escapeHTML(id)}" data-input-key="${escapeHTML(field.key)}"${required}>${field.options.map(option=>`<option value="${escapeHTML(option.value)}"${String(option.value)===String(value)?' selected':''}>${escapeHTML(option.label)}</option>`).join('')}</select>`;
  else control=`<input id="${escapeHTML(id)}" data-input-key="${escapeHTML(field.key)}" type="${field.type==='number'?'number':'text'}" value="${escapeHTML(value??'')}"${required}${field.min!==undefined?' min="'+field.min+'"':''}${field.max!==undefined?' max="'+field.max+'"':''}${field.type==='number'?' step="'+(field.integer?1:'any')+'"':' maxlength="500"'}>`;
  return `<label class="field${wide}" for="${escapeHTML(id)}"><span>${label}${field.required?'<span class="required-dot"'+(field.type==='text'?'':' aria-hidden="true"')+'>'+(field.type==='text'?' · 待确认':'*')+'</span>':''}</span>${control}${help}</label>`;
}

function startAtlas(){
  const $=id=>document.getElementById(id);
  const defaultType=getBuildingType('housing.apartment')? 'housing.apartment':allTypes()[0].id;
  const defaultProfile=resolveBuildingProfile({typeId:defaultType});
  const featured=ARCHITECTURE_CASES.find(item=>item.demo.strategy==='terraces')||ARCHITECTURE_CASES[0];
  const app={page:'atlas',familyId:defaultProfile.familyId||getBuildingType(defaultType).familyId,profile:defaultProfile,project:null,briefDirty:false,caseId:null,study:null,originalStudy:null,studyDirty:false,studyFormDirty:false,viewer:null,storageBlocked:false,recoveryRaw:null,previewGeneration:0};
  let toastTimer=0,resizeTimer=0;

  function toast(message){clearTimeout(toastTimer);$('atlas-toast').textContent=message;$('atlas-toast').hidden=false;toastTimer=setTimeout(()=>{$('atlas-toast').hidden=true;},4500);}
  function error(error){$('atlas-error').textContent=error instanceof Error?error.message:String(error);$('atlas-error').hidden=false;$('atlas-error').scrollIntoView({block:'nearest',behavior:'smooth'});}
  function clearError(){$('atlas-error').hidden=true;$('atlas-error').textContent='';}
  const safely=fn=>(...args)=>{try{clearError();return fn(...args);}catch(problem){error(problem);return false;}};
  function download(content,filename,mime='application/json'){const url=URL.createObjectURL(new Blob([content],{type:mime})),link=document.createElement('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const filename=label=>String(label||'architectural-study').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').slice(0,80);

  function showPage(page,{scroll=true}={}){
    page=({taxonomy:'atlas',needs:'brief'})[page]||page;
    if(!['atlas','brief','cases','study'].includes(page))page='atlas';
    app.page=page;
    for(const section of document.querySelectorAll('.platform-page'))section.hidden=section.id!=='page-'+page;
    for(const button of document.querySelectorAll('.platform-nav [data-page]')){if(button.dataset.page===page)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');}
    try{history.replaceState(null,'','#'+page);}catch{}
    if(page==='study')requestAnimationFrame(()=>app.viewer?.draw());
    if(page==='cases')queueCasePreviews();
    if(page==='atlas')requestAnimationFrame(drawHero);
    if(scroll)window.scrollTo({top:0,behavior:'instant'});
  }

  function typeOptions(selected='',emptyLabel=''){
    return (emptyLabel?`<option value="">${escapeHTML(emptyLabel)}</option>`:'')+BUILDING_FAMILIES.map(family=>`<optgroup label="${escapeHTML(family.name)}">${family.types.map(type=>`<option value="${escapeHTML(type.id)}"${type.id===selected?' selected':''}>${escapeHTML(type.name)}</option>`).join('')}</optgroup>`).join('');
  }

  function renderFamilies(){
    $('family-list').innerHTML=BUILDING_FAMILIES.map((family,index)=>`<button class="family-item" data-family="${escapeHTML(family.id)}" aria-pressed="${family.id===app.familyId}"><span class="family-symbol">${familyIcon(index)}</span><span>${escapeHTML(family.name)}</span><span class="family-total">${family.types.length.toString().padStart(2,'0')}</span></button>`).join('');
    renderTypes();
  }

  function renderTypes(){
    const family=BUILDING_FAMILIES.find(item=>item.id===app.familyId)||BUILDING_FAMILIES[0],query=$('type-search').value.trim();
    const types=query?searchBuildingTypes(query):family.types;
    $('family-intro').innerHTML=`<div><h3>${query?'建筑类型搜索':escapeHTML(family.name)}</h3><p>${query?'从全部功能族中找到与需求相关的建筑类型。':escapeHTML(family.description)}</p></div><span class="status-tag">${query?types.length+' 项结果':'类型化任务书'}</span>`;
    $('type-results').innerHTML=types.length?types.map((type,index)=>`<article class="type-row"><div class="type-row-copy"><h4>${escapeHTML(type.name)}${query?`<span class="type-family-label">${escapeHTML(type.familyName||getBuildingType(type.id).familyName)}</span>`:''}</h4><p>${escapeHTML(type.summary||getBuildingType(type.id).summary||'围绕使用方式、容量和专业要求建立项目。')}</p><button class="text-button" data-brief-type="${escapeHTML(type.id)}">以此类型开启项目</button></div></article>`).join(''):'<div class="empty-state">未找到匹配类型。试试“学校”“办公”或“交通”。</div>';
    const tasks=family.tasks||[];
    $('family-specialisms').innerHTML=query?'':`<div class="specialism-heading">专业板块 · ${escapeHTML(family.name)}</div><div class="specialism-pills">${tasks.slice(0,8).map(task=>`<span>${escapeHTML(task.title)}</span>`).join('')}</div>`;
  }

  function renderAxesOverview(){
    $('axis-overview').innerHTML=Object.entries(TYPOLOGY_AXES).map(([,axis])=>`<div><strong>${escapeHTML(axis.label)}</strong><span>${axis.options.slice(0,3).map(option=>escapeHTML(option.label)).join(' / ')}${axis.options.length>3?' …':''}</span></div>`).join('');
  }

  function renderBriefFields(){
    const type=getBuildingType(app.profile.typeId);
    $('brief-type').innerHTML=typeOptions(app.profile.typeId);
    $('brief-type-description').textContent=type.summary||'';
    $('type-inputs').innerHTML=type.inputs.map(field=>fieldHTML(field,app.profile.inputs[field.key]??field.defaultValue,'type-input-')).join('');
    const secondary=(app.profile.mixedUses||[]).find(use=>use.typeId!==app.profile.typeId);
    $('mixed-type').innerHTML=typeOptions(secondary?.typeId||'','纯单一用途');
    $('mixed-share').value=secondary?Math.round(secondary.share*100):25;
    renderMixedFields(secondary);
    $('brief-axes').innerHTML=Object.entries(TYPOLOGY_AXES).map(([key,axis])=>`<label class="field"><span>${escapeHTML(axis.label)}</span><select data-axis="${escapeHTML(key)}"><option value="">尚未指定</option>${axis.options.map(option=>`<option value="${escapeHTML(option.value)}"${app.profile.axes?.[key]===option.value?' selected':''}>${escapeHTML(option.label)}</option>`).join('')}</select></label>`).join('');
    $('brief-edit-status').textContent='';app.briefDirty=false;
  }

  function renderMixedFields(secondary){
    const typeId=$('mixed-type').value;$('mixed-use-controls').hidden=!typeId;
    if(!typeId){$('mixed-inputs').innerHTML='';return;}
    const type=getBuildingType(typeId),common=new Set(['floorCount','width','depth','floorHeight','jurisdiction','location']);
    $('mixed-inputs').innerHTML=type.inputs.filter(field=>!common.has(field.key)).map(field=>fieldHTML(field,secondary?.inputs?.[field.key]??field.defaultValue,'mixed-input-')).join('');
  }

  function valuesWithin(container){return Object.fromEntries([...container.querySelectorAll('[data-input-key]')].map(input=>[input.dataset.inputKey,input.type==='checkbox'?input.checked:input.value]));}

  function collectBrief(){
    if(!$('brief-form').reportValidity())throw new RangeError('请完善标出的项目条件后再继续');
    const type=getBuildingType($('brief-type').value),inputs=readTypeInputs(type,valuesWithin($('type-inputs'))),axes={};
    for(const input of $('brief-axes').querySelectorAll('[data-axis]'))if(input.value)axes[input.dataset.axis]=input.value;
    const secondaryType=$('mixed-type').value;
    let mixedUses=[];
    if(secondaryType){
      if(secondaryType===type.id)throw new RangeError('次要用途请选择与主要类型不同的建筑类型');
      const share=Number($('mixed-share').value)/100;
      if(!Number.isFinite(share)||share<.05||share>.8)throw new RangeError('次要用途占比须在 5%–80% 之间');
      const secondary=getBuildingType(secondaryType),defaults=Object.fromEntries(secondary.inputs.map(field=>[field.key,field.defaultValue]));
      const secondaryInputs=readTypeInputs(secondary,{...defaults,...inputs,...valuesWithin($('mixed-inputs'))});
      mixedUses=[{typeId:type.id,share:1-share},{typeId:secondaryType,share,inputs:secondaryInputs}];
    }
    return resolveBuildingProfile({typeId:type.id,inputs,mixedUses,axes,sourceCaseId:app.profile.typeId===type.id?app.profile.sourceCaseId:null});
  }

  function refreshBrief(){
    const profile=collectBrief(),project=createProjectForType(profile);
    app.profile=profile;app.project=project;app.briefDirty=false;
    renderBriefOutput();$('brief-edit-status').textContent='任务书与检查已按当前输入更新。';
    return {profile,project};
  }

  function renderBriefOutput(){
    const type=getBuildingType(app.profile.typeId),project=app.project||createProjectForType(app.profile),evaluation=evaluateTypeRequirements(app.profile,project);
    app.project=project;
    $('brief-title').textContent=type.name+' · 项目任务书';
    const targetArea=project.program.reduce((total,item)=>total+item.count*item.targetArea,0);
    $('brief-stats').innerHTML=`<div><strong>${project.levels.length}<small>层</small></strong><span>概念建筑楼层</span></div><div><strong>${number(targetArea)}<small>m²</small></strong><span>目标净空间面积</span></div><div><strong>${project.program.length}</strong><span>功能空间需求项</span></div>`;
    $('brief-summary-text').textContent=buildTypeBrief(app.profile);
    $('brief-check-count').textContent=`${evaluation.summary.pass} 通过 · ${evaluation.summary.pending} 待核验${evaluation.summary.fail?' · '+evaluation.summary.fail+' 需调整':''}`;
    $('brief-checks').innerHTML=evaluation.checks.map(check=>`<div class="check-row ${escapeHTML(check.status)}"><span class="check-dot" aria-hidden="true"></span><div><strong>${escapeHTML(check.title)}</strong><p>${escapeHTML(check.message)}</p></div><small>${escapeHTML(STATUS_LABELS[check.status]||check.status)}</small></div>`).join('');
    $('brief-program').innerHTML=project.program.map(item=>`<tr><td>${escapeHTML(item.name)}</td><td>${number(item.count)}</td><td>${number(item.targetArea)} m²</td><td>${number(item.count*item.targetArea)} m²</td></tr>`).join('');
    const typeTasks=(app.profile.mixedUses?.length>1?app.profile.mixedUses.map(use=>({type:getBuildingType(use.typeId),inputs:use.typeId===app.profile.typeId?app.profile.inputs:use.inputs||{}})):[{type,inputs:app.profile.inputs}]);
    const grouped=new Map(),seen=new Set();
    for(const entry of typeTasks)for(const task of entry.type.tasks||[]){if(task.appliesWhen&&entry.inputs[task.appliesWhen.key]!==task.appliesWhen.equals)continue;const key=task.discipline+':'+task.title;if(seen.has(key))continue;seen.add(key);if(!grouped.has(task.discipline))grouped.set(task.discipline,[]);grouped.get(task.discipline).push(task);}
    $('brief-tasks').innerHTML=[...grouped.entries()].map(([discipline,tasks])=>`<div class="discipline-group"><strong>${escapeHTML(DISCIPLINES[discipline]||discipline)}</strong><ul>${tasks.map(task=>`<li>${escapeHTML(task.title)}<span>${task.status==='partial'?'部分支持':'待专项深化'}</span></li>`).join('')}</ul></div>`).join('');
    const limitations=type.capability?.limitations||[];
    $('brief-limitations').textContent=limitations.length?limitations.join('；'):'当前提供类型化任务书与概念空间草案。专业系统、法规适用性和工程施工深度需继续深化。';
  }

  function selectType(typeId,{sourceCaseId=null}={}){
    if(app.briefDirty&&!window.confirm('项目条件有尚未更新的输入。切换类型会载入该类型的默认任务书，是否继续？'))return;
    const profile=resolveBuildingProfile({typeId,sourceCaseId});
    const project=createProjectForType(profile);
    app.profile=profile;app.project=project;renderBriefFields();renderBriefOutput();showPage('brief');
  }

  function caseSourceRefs(caseItem,ids){
    if(!ids)return '';
    return (Array.isArray(ids)?ids:[ids]).map(id=>{const source=caseItem.sources.find(item=>item.id===id),url=source&&sourceURL(source.url);return source&&url?`<a class="fact-source" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer" aria-label="来源：${escapeHTML(source.title)}">来源</a>`:'';}).join('');
  }

  function renderCases(){
    const items=searchArchitectureCases($('case-search').value.trim(),{familyId:$('case-family').value||undefined,region:$('case-region').value||undefined});
    $('case-visible-total').textContent=items.length;
    $('case-grid').innerHTML=items.length?items.map(item=>`<article class="case-card" aria-current="${item.id===app.caseId}"><button data-case-detail="${escapeHTML(item.id)}" aria-label="查看${escapeHTML(item.name)}案例"><div class="case-preview"><img src="/world-assets/${escapeHTML(item.id)}/exterior.jpg" alt="${escapeHTML(item.name)} Blender实体模型渲染" loading="lazy" decoding="async"><span class="case-region-tag">${escapeHTML(item.region)}</span></div><div class="case-card-body"><span class="case-category">${escapeHTML(getBuildingType(item.typeId).familyName)}</span><h2>${escapeHTML(item.name)}</h2><span class="case-english">${escapeHTML(item.englishName)}</span><div class="case-card-meta"><span>${escapeHTML(item.location)}</span><span>${escapeHTML(item.completed)}</span></div></div></button></article>`).join(''):'<div class="empty-state">没有匹配的案例。调整功能或地区筛选，再试一次。</div>';
    if(app.page==='cases')queueCasePreviews();
  }

  function queueCasePreviews(){
    const generation=++app.previewGeneration,canvases=[...document.querySelectorAll('[data-case-preview]')].filter(canvas=>!canvas.dataset.drawn);
    function drawNext(){if(generation!==app.previewGeneration||app.page!=='cases')return;const canvas=canvases.shift();if(!canvas)return;if(canvas.clientWidth){try{drawMassingPreview(canvas,createMassingStudy(getArchitectureCase(canvas.dataset.casePreview)));canvas.dataset.drawn='true';}catch{canvas.setAttribute('aria-label','研究图面暂时无法载入');}}if(canvases.length)requestAnimationFrame(drawNext);}
    requestAnimationFrame(drawNext);
  }

  function showCase(caseId,{scroll=true}={}){
    const item=getArchitectureCase(caseId);if(!item)throw new RangeError('未找到建筑案例');app.caseId=caseId;
    showPage('cases',{scroll:false});
    for(const card of document.querySelectorAll('.case-card'))card.setAttribute('aria-current',String(card.querySelector('[data-case-detail]')?.dataset.caseDetail===caseId));
    const rows=[['地点',item.location,'location'],['建筑师 / 设计',item.architect,'architect'],['完成 / 开放',item.completed,'completed'],['建筑类型',getBuildingType(item.typeId).name,null]];
    $('case-detail').innerHTML=`<div class="case-detail-heading"><div><p class="eyebrow">CASE STUDY / ${escapeHTML(item.region)}</p><h2 id="case-detail-name">${escapeHTML(item.name)}</h2><p>${escapeHTML(item.englishName)}</p></div><a href="./world.html?case=${encodeURIComponent(item.id)}" class="button primary">查看实体模型与渲染</a></div><div class="case-detail-body"><div><p class="case-prose">${escapeHTML(item.summary)}</p><dl class="case-facts">${rows.map(([label,value,key])=>`<dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}${key?caseSourceRefs(item,item.fieldSources?.[key]):''}</dd>`).join('')}</dl><h3>有来源的案例事实</h3><ul class="fact-list">${item.facts.map(fact=>`<li>${escapeHTML(fact.text)}${caseSourceRefs(item,fact.sourceIds)}</li>`).join('')}</ul><h3>原始来源</h3><ul class="source-list">${item.sources.map(source=>`<li><a href="${escapeHTML(sourceURL(source.url)||'#')}" target="_blank" rel="noopener noreferrer">${escapeHTML(source.title)}</a><small>资料核对日期 ${escapeHTML(source.checkedAt)}</small></li>`).join('')}</ul></div><div><h3>可以学习的设计原则</h3><ol class="numbered-insights">${item.lessons.map(lesson=>`<li>${escapeHTML(lesson)}</li>`).join('')}</ol><h3>把案例变成新的设计问题</h3><ol class="numbered-insights">${item.designPrompts.map(prompt=>`<li>${escapeHTML(prompt)}</li>`).join('')}</ol><div class="scope-note"><strong>Blender 建筑研究复原已提供</strong><p>查看可旋转的实体模型、两个实际渲染视角，并下载可编辑场景。模型页逐项说明公开资料、已建特征和估计部分。下方构成练习仍用于发展自己的设计。</p></div><div class="case-detail-actions"><button class="button" data-case-study="${escapeHTML(item.id)}">打开构成练习</button><button class="button" data-case-brief="${escapeHTML(item.id)}">用此类型建立任务书</button></div></div></div>`;
    $('case-detail').hidden=false;if(scroll)$('case-detail').scrollIntoView({block:'start',behavior:'smooth'});
  }

  function profileForStudy(study){return study.designProfile?resolveBuildingProfile(study.designProfile):resolveBuildingProfile({typeId:study.typeId,sourceCaseId:study.caseId||null});}

  function persistStudy(){
    if(app.storageBlocked)return;
    try{localStorage.setItem(ATLAS_STUDY_KEY,serializeMassingStudy(app.study));$('study-storage-notice').hidden=true;}catch{$('study-storage-notice').textContent='浏览器暂时无法保存研究进度。当前模型仍可编辑，请使用“保存研究”下载文件。';$('study-storage-notice').hidden=false;}
  }

  function replaceStudy(study,{ask=true,persist=true}={}){
    if(ask&&(app.studyDirty||app.studyFormDirty)&&!window.confirm('当前研究已有修改。打开新的研究会替换当前研究，建议先保存研究文件。是否继续？'))return false;
    const normalized=normalizeMassingStudy(study);
    app.study=normalized;app.originalStudy=structuredClone(normalized);app.studyDirty=false;app.studyFormDirty=false;
    renderStudy();if(persist)persistStudy();return true;
  }

  function startCaseStudy(caseId){
    const item=getArchitectureCase(caseId);if(!item)throw new RangeError('未找到建筑案例');
    const profile=resolveBuildingProfile({typeId:item.typeId,sourceCaseId:item.id});
    const study=createMassingStudy(item,{overrides:{designProfile:profile}});
    if(replaceStudy(study)){app.caseId=caseId;showPage('study');toast('已建立原创构成研究，尺寸为可编辑假设。');}
  }

  function renderStudy(){
    const study=app.study,analysis=analyzeMassingStudy(study),caseItem=study.caseId?getArchitectureCase(study.caseId):null;
    $('study-title').textContent=study.name;
    const transfer=massingTransferCapabilities(study);$('study-preserve-launch').disabled=!transfer.preserveBlocks;$('study-transfer-scope').textContent=transfer.reason;
    $('study-source-label').textContent=caseItem?'设计启发：'+caseItem.name+' · 原创研究，不是原建筑 BIM':getBuildingType(study.typeId).name+' · 类型驱动的原创构成研究';
    $('study-name').value=study.name;
    $('study-strategy').innerHTML=Object.entries(MASSING_STRATEGIES).map(([key,label])=>`<option value="${key}"${key===study.strategy?' selected':''}>${escapeHTML(label)}</option>`).join('');
    $('study-parameters').innerHTML=PARAMETER_FIELDS.map(field=>{const inactive=['voidRatio','spacing'].includes(field.key)&&!PARAMETER_USE[study.strategy].includes(field.key);return `<label class="field${field.key==='rotation'?' field-wide':''}"><span>${escapeHTML(field.label)}${field.unit?' / '+field.unit:''}</span><input name="${field.key}" type="number" value="${study.parameters[field.key]}" min="${field.min}" max="${field.max}" step="${field.step}" required${inactive?' disabled':''}>${inactive?'<small data-inactive-note>此构成不使用此参数</small>':''}</label>`;}).join('');
    $('study-appearance').innerHTML=Object.entries({wall:'主体',roof:'屋盖',glazing:'玻璃',accent:'强调色'}).map(([key,label])=>`<label class="colour-field"><input name="${key}" type="color" value="${escapeHTML(study.appearance[key])}" aria-label="${label}颜色"><span>${label}</span></label>`).join('');
    $('study-edit-status').textContent=STRATEGY_NOTES[study.strategy]||'更改参数后应用到当前研究。';
    $('study-stats').innerHTML=`<div><strong>${number(analysis.footprintEnvelopeArea)}<small>m²</small></strong><span>平面包络面积</span></div><div><strong>${number(analysis.maxHeight)}<small>m</small></strong><span>模型最高点</span></div><div><strong>${number(analysis.objectCount)}</strong><span>构成单元</span></div><div><strong>${number(analysis.faceCount)}</strong><span>实际模型面片</span></div>`;
    $('study-model-caption').textContent=(MASSING_STRATEGIES[study.strategy]||study.strategy)+' · 单位 m';
    if(!app.viewer)app.viewer=new AtlasViewer($('study-canvas'),{onError:problem=>{$('study-canvas-error').hidden=!problem;$('study-canvas-error').textContent=problem?'视图无法绘制：'+problem.message:'';}});
    app.viewer.setStudy(study);
    $('study-source-open').hidden=!caseItem;
    $('study-context').innerHTML=caseItem?`<p>${escapeHTML(caseItem.name)} · ${escapeHTML(caseItem.location)}</p><ol class="numbered-insights">${caseItem.lessons.map(lesson=>`<li>${escapeHTML(lesson)}</li>`).join('')}</ol><h3>继续设计的问题</h3><p>${caseItem.designPrompts.map(prompt=>escapeHTML(prompt)).join(' ')}</p><ul class="source-list">${caseItem.sources.slice(0,2).map(source=>`<li><a href="${escapeHTML(sourceURL(source.url)||'#')}" target="_blank" rel="noopener noreferrer">${escapeHTML(source.title)}</a></li>`).join('')}</ul>`:`<p>${escapeHTML(buildTypeBrief(profileForStudy(study)))}</p><p>按类型输入建立的任务书保存在研究文件中，可继续生成可编辑空间草案。</p>`;
    const assumptions=[...(analysis.assumptions||[]),...(caseItem?.demo.assumptions||[]),'研究参数使用米，未采用原建筑测绘尺寸。','构成单元与面片不是施工构件，当前模型未完成结构、消防、机电或法规审查。',STRATEGY_NOTES[study.strategy]||''];
    $('study-assumptions').innerHTML=`<ul class="assumption-list">${[...new Set(assumptions.filter(Boolean))].map(assumption=>`<li>${escapeHTML(assumption)}</li>`).join('')}</ul>`;
    app.studyFormDirty=false;
  }

  function flushStudyForm(){
    if(!app.studyFormDirty)return app.study;
    if(!$('study-form').reportValidity())throw new RangeError('请完善标出的研究参数后再继续');
    const values={...app.study.parameters,...Object.fromEntries(new FormData($('study-form')).entries())};
    app.study=updateStudyFromValues(app.study,values);app.studyDirty=true;
    renderStudy();persistStudy();$('study-edit-status').textContent='参数已应用到当前模型。'+(STRATEGY_NOTES[app.study.strategy]||'');return app.study;
  }

  function launch(project,source){
    let result;
    try{result=stageAtlasProject(project,source,sessionStorage);if(result.requiresConfirmation){if(!window.confirm('已有一个等待建筑工作台接受的项目。是否用本次草案替换这个待导入请求？当前建筑项目仍会保留。'))return;result=stageAtlasProject(project,source,sessionStorage,{replace:true});}}catch(problem){throw new Error('无法转入建筑工作台：'+problem.message+'。可以先保存研究文件。');}
    if(result.staged){app.briefDirty=false;app.studyFormDirty=false;window.location.assign('./building.html?launch=1');}
  }

  function drawHero(){if(app.page!=='atlas'||!featured||!$('hero-canvas').clientWidth)return;try{drawMassingPreview($('hero-canvas'),createMassingStudy(featured));}catch{$('hero-study-subtitle').textContent='打开设计研究，查看可编辑的建筑构成。';}}

  function restoreSavedStudy(){
    let raw;
    try{raw=localStorage.getItem(ATLAS_STUDY_KEY);}catch{$('study-storage-notice').textContent='浏览器本地保存不可用，请使用“保存研究”下载文件保留进度。';$('study-storage-notice').hidden=false;return;}
    if(!raw)return;
    try{replaceStudy(parseAtlasStudyFile(raw),{ask:false,persist:false});}
    catch{app.storageBlocked=true;app.recoveryRaw=raw;$('study-storage-notice').innerHTML='上次保存的研究暂时无法读取，原始数据已保留。 <button id="recover-study" class="text-button">下载原始数据</button> <button id="replace-damaged-study" class="text-button">使用当前研究重新保存</button>';$('study-storage-notice').hidden=false;}
  }

  document.addEventListener('click',safely(event=>{
    const button=event.target.closest('button,a');if(!button)return;
    if(button.dataset.page){event.preventDefault();showPage(button.dataset.page);}
    else if(button.dataset.family){app.familyId=button.dataset.family;$('type-search').value='';renderFamilies();}
    else if(button.dataset.briefType)selectType(button.dataset.briefType);
    else if(button.dataset.caseDetail)showCase(button.dataset.caseDetail);
    else if(button.dataset.caseStudy)startCaseStudy(button.dataset.caseStudy);
    else if(button.dataset.caseBrief){const item=getArchitectureCase(button.dataset.caseBrief);selectType(item.typeId,{sourceCaseId:item.id});}
    else if(button.dataset.studyView){app.viewer?.setMode(button.dataset.studyView);for(const item of document.querySelectorAll('[data-study-view]'))item.setAttribute('aria-pressed',String(item===button));}
    else if(button.id==='recover-study')download(app.recoveryRaw,'TensorArchitect-recovery.json');
    else if(button.id==='replace-damaged-study'){if(window.confirm('已保留的原始研究数据将被当前研究替换。建议先下载原始数据。是否继续？')){app.storageBlocked=false;persistStudy();}}
  }));
  $('type-search').addEventListener('input',renderTypes);
  $('brief-type').addEventListener('change',safely(event=>{const next=event.target.value,previous=app.profile.typeId;event.target.value=previous;selectType(next);}));
  $('mixed-type').addEventListener('change',safely(()=>{renderMixedFields();app.briefDirty=true;$('brief-edit-status').textContent='输入已修改。更新任务书后查看空间需求与检查。';}));
  $('brief-form').addEventListener('input',()=>{app.briefDirty=true;$('brief-edit-status').textContent='输入已修改。更新任务书后查看空间需求与检查。';});
  $('brief-form').addEventListener('submit',event=>{event.preventDefault();safely(()=>{refreshBrief();toast('任务书、空间需求与类型检查已更新。');})();});
  $('brief-create-study').addEventListener('click',safely(()=>{const {profile}=refreshBrief(),study=createMassingStudy(profile,{overrides:{designProfile:profile}});if(replaceStudy(study))showPage('study');}));
  $('brief-launch').addEventListener('click',safely(()=>{const {profile,project}=refreshBrief();launch(project,{kind:'type-template',id:profile.typeId,label:getBuildingType(profile.typeId).name+' · 类型任务书'});}));
  $('brief-download').addEventListener('click',safely(()=>{refreshBrief();download(buildTypeBrief(app.profile),filename(getBuildingType(app.profile.typeId).name)+'-任务书.txt','text/plain;charset=utf-8');toast('任务书文件已准备下载。');}));
  $('case-search').addEventListener('input',safely(renderCases));$('case-family').addEventListener('change',safely(renderCases));$('case-region').addEventListener('change',safely(renderCases));
  $('hero-study-open').addEventListener('click',safely(()=>startCaseStudy(featured.id)));
  $('study-source-open').addEventListener('click',safely(()=>{if(app.study.caseId)showCase(app.study.caseId);}));
  $('study-form').addEventListener('input',()=>{app.studyFormDirty=true;$('study-edit-status').textContent='更改尚未应用。点击“应用参数”更新模型。';});
  $('study-form').addEventListener('change',()=>{app.studyFormDirty=true;const strategy=$('study-strategy').value;for(const key of ['voidRatio','spacing']){const input=$('study-form').elements.namedItem(key),inactive=!PARAMETER_USE[strategy].includes(key);input.disabled=inactive;const note=input.closest('label').querySelector('[data-inactive-note]');if(note)note.remove();if(inactive)input.insertAdjacentHTML('afterend','<small data-inactive-note>此构成不使用此参数</small>');}$('study-edit-status').textContent='更改尚未应用。点击“应用参数”更新模型。';});
  $('study-form').addEventListener('submit',event=>{event.preventDefault();safely(()=>{flushStudyForm();toast('研究模型已更新。');})();});
  $('study-reset-view').addEventListener('click',()=>app.viewer?.reset());$('study-zoom-in').addEventListener('click',()=>app.viewer?.scale(1.2));$('study-zoom-out').addEventListener('click',()=>app.viewer?.scale(1/1.2));
  $('study-restore').addEventListener('click',safely(()=>{if(!window.confirm('恢复打开此研究时的参数、颜色与名称？'))return;app.study=structuredClone(app.originalStudy);app.studyDirty=true;renderStudy();persistStudy();toast('已恢复此研究的起始参数。');}));
  $('study-save').addEventListener('click',safely(()=>{const study=flushStudyForm();download(serializeMassingStudy(study),filename(study.name)+'.json');app.studyDirty=false;toast('研究文件已准备下载，包含模型参数与类型任务书。');}));
  $('study-open').addEventListener('click',()=>$('study-file').click());
  $('study-file').addEventListener('change',async event=>{const file=event.target.files?.[0];event.target.value='';if(!file)return;try{clearError();if(file.size>120_000)throw new RangeError('研究文件必须小于 120 KB');const study=parseAtlasStudyFile(await file.text());if(replaceStudy(study)){showPage('study');toast('研究文件已打开，参数和类型任务书已恢复。');}}catch(problem){error(problem);}});
  $('study-export-obj').addEventListener('click',safely(()=>{const study=flushStudyForm();download(exportMassingOBJ(study),filename(study.name)+'.obj','text/plain');toast('已从当前几何生成 OBJ 文件。');}));
  $('study-export-plan').addEventListener('click',safely(()=>{const study=flushStudyForm();download(exportMassingPlanSVG(study),filename(study.name)+'-俯视.svg','image/svg+xml');toast('已从当前几何生成俯视 SVG。');}));
  $('study-preserve-launch').addEventListener('click',safely(()=>{const study=flushStudyForm(),project=createBuildingFromStudy(study,profileForStudy(study),{mode:'preserve-blocks'});launch(project,{kind:study.caseId?'case-study':'type-template',id:study.caseId||study.typeId,label:study.name+' · 保形分栋草案'});}));
  $('study-launch').addEventListener('click',safely(()=>{const study=flushStudyForm(),profile=profileForStudy(study),project=createBuildingFromStudy(study,profile);launch(project,{kind:study.caseId?'case-study':'type-template',id:study.caseId||study.typeId,label:study.name+' · 矩形包络空间草案'});}));
  window.addEventListener('hashchange',()=>showPage(location.hash.slice(1),{scroll:false}));
  window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{drawHero();if(app.page==='cases'){for(const canvas of document.querySelectorAll('[data-case-preview]'))delete canvas.dataset.drawn;queueCasePreviews();}},150);});
  window.addEventListener('beforeunload',event=>{if(app.studyFormDirty||app.briefDirty){event.preventDefault();event.returnValue='';}});

  $('family-total').textContent=BUILDING_FAMILIES.length;$('family-count-label').textContent=BUILDING_FAMILIES.length;$('type-total').textContent=allTypes().length;$('case-total').textContent=ARCHITECTURE_CASES.length;
  $('case-family').innerHTML='<option value="">全部功能</option>'+BUILDING_FAMILIES.filter(family=>ARCHITECTURE_CASES.some(item=>item.familyId===family.id)).map(family=>`<option value="${family.id}">${escapeHTML(family.name)}</option>`).join('');
  renderFamilies();renderAxesOverview();renderBriefFields();renderBriefOutput();renderCases();
  if(featured){$('hero-study-title').textContent='从 '+featured.name+' 获得启发';$('hero-study-subtitle').textContent=featured.lessons[0];const profile=resolveBuildingProfile({typeId:featured.typeId,sourceCaseId:featured.id});replaceStudy(createMassingStudy(featured,{overrides:{designProfile:profile}}),{ask:false,persist:false});}
  else replaceStudy(createMassingStudy(defaultProfile,{overrides:{designProfile:defaultProfile}}),{ask:false,persist:false});
  restoreSavedStudy();showPage(location.hash.slice(1)||'atlas',{scroll:false});
}

if(typeof document!=='undefined'&&document.getElementById('atlas-main')){
  try{startAtlas();}catch(error){const banner=document.getElementById('atlas-error');banner.textContent='设计平台暂时无法初始化：'+error.message;banner.hidden=false;}
}
