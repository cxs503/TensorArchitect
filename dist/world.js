import {WorldViewer} from './world-viewer.js';
const $=id=>document.getElementById(id);
const text=(tag,value,className)=>{const e=document.createElement(tag);e.textContent=String(value);if(className)e.className=className;return e;};
let catalogue,selected,viewer,mode='render',view='exterior',selectionGeneration=0;
const asset=(model,key)=>'/world-assets/'+model.id+'/'+model.files[key].filename+'?v='+model.files[key].sha256.slice(0,12);
function sourcesFrom(item){return item.sources.filter(s=>{try{return new URL(s.url).protocol==='https:';}catch{return false;}});}
function cards(){
  const query=$('world-search').value.trim().toLowerCase();
  const models=catalogue.models.filter(m=>[m.name,m.englishName,m.architect,m.location].join(' ').toLowerCase().includes(query));
  $('catalogue-status').textContent='显示 '+models.length+' / '+catalogue.models.length+' 个已建模案例';
  $('world-grid').replaceChildren(...models.map(m=>{
    const card=document.createElement('button');card.className='world-card';card.dataset.caseId=m.id;card.setAttribute('aria-pressed',String(selected?.id===m.id));card.setAttribute('aria-label','查看'+m.name+'实体模型');
    const img=document.createElement('img');img.src=asset(m,'exterior');img.alt=m.name+' Blender 实际渲染';img.loading='lazy';img.decoding='async';
    const body=text('span','', 'card-body');body.append(text('strong',m.name),text('small',m.englishName),text('small',m.location));card.append(img,body);
    card.addEventListener('click',()=>select(m.id,true));return card;
  }));
}
function renderImage(){const key=view==='exterior'?'exterior':'opposite';$('detail-render').src=asset(selected,key);$('detail-render').alt=selected.name+' · '+(view==='exterior'?'主要视角':'另一视角')+' · Blender Cycles 渲染';$('full-render').href=asset(selected,key+'Png');const r=selected.renders.find(r=>r.view===view);$('render-caption').textContent='Blender '+selected.blenderVersion+' · Cycles 实际渲染 · '+r.width+' × '+r.height+' · '+r.samples+' 次采样上限';$('exterior-view').setAttribute('aria-pressed',String(view==='exterior'));$('opposite-view').setAttribute('aria-pressed',String(view==='opposite'));}
async function showMode(next){
  mode=next;$('show-render').setAttribute('aria-pressed',String(mode==='render'));$('show-model').setAttribute('aria-pressed',String(mode==='model'));$('render-panel').hidden=mode!=='render';$('render-controls').hidden=mode!=='render';$('model-panel').hidden=mode!=='model';
  if(mode!=='model')return;
  const generation=selectionGeneration;
  try{if(!viewer)viewer=new WorldViewer($('model-canvas'),message=>{$('model-status').textContent=message;});if(viewer.caseId!==selected.id)await viewer.load(asset(selected,'mesh'),selected.id,selected.files.mesh.sha256);else viewer.draw();}
  catch(error){if(error.name!=='AbortError'&&generation===selectionGeneration)$('model-status').textContent=error.message;}
}
function select(id,scroll=false){
  const item=catalogue.models.find(m=>m.id===id);if(!item)return;selected=item;selectionGeneration++;view='exterior';$('world-detail').hidden=false;
  $('detail-kicker').textContent=item.region+' / '+item.location;$('detail-title').textContent=item.name;$('detail-english').textContent=item.englishName+' · '+item.architect;
  $('download-model').href=asset(item,'blend');$('download-model').download=item.files.blend.filename;
  $('feature-list').replaceChildren(...item.features.map(v=>text('li',v)));
  $('model-scope').replaceChildren(...item.scope.map(v=>text('p',v)));
  const parameterTable=document.createElement('table');parameterTable.className='parameter-table';
  for(const row of item.dimensionRows||[]){const tr=document.createElement('tr'),label=text('th',row.label),value=text('td',row.value);label.scope='row';if(row.note)value.append(text('small',row.note));tr.append(label,value);parameterTable.append(tr);}
  $('public-parameters').replaceChildren(item.dimensionRows?.length?parameterTable:text('p','未取得可用于逐尺寸复原的完整测绘资料；本模型的尺度和细部采用研究估计。'));
  $('source-list').replaceChildren(...sourcesFrom(item).map(s=>{const li=document.createElement('li'),a=text('a',s.title||s.url);a.href=s.url;a.target='_blank';a.rel='noopener noreferrer';li.append(a);return li;}));
  $('model-record').href=asset(item,'manifest');$('model-record').target='_blank';$('model-record').rel='noopener';
  $('model-metrics').replaceChildren(...[[item.meshObjects.toLocaleString(),'网格对象'],[(item.files.blend.bytes/1024/1024).toFixed(1)+' MB','Blender 文件'],['2','实际渲染视角']].map(([n,label])=>{const e=document.createElement('div');e.append(text('strong',n),text('span',label));return e;}));
  $('clip-height').value='100';$('clip-label').textContent='完整模型';
  if(viewer?.caseId===item.id)viewer.setClip(100);
  for(const card of document.querySelectorAll('.world-card'))card.setAttribute('aria-pressed',String(card.dataset.caseId===id));
  const url=new URL(location.href);url.searchParams.set('case',id);history.replaceState(null,'',url);
  renderImage();showMode(mode);if(scroll)$('world-detail').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
}
$('world-search').addEventListener('input',()=>catalogue&&cards());
$('show-render').addEventListener('click',()=>showMode('render'));$('show-model').addEventListener('click',()=>showMode('model'));
$('exterior-view').addEventListener('click',()=>{view='exterior';renderImage();});$('opposite-view').addEventListener('click',()=>{view='opposite';renderImage();});
$('zoom-in').addEventListener('click',()=>viewer?.zoom(.8));$('zoom-out').addEventListener('click',()=>viewer?.zoom(1.25));
$('reset-view').addEventListener('click',()=>{viewer?.reset();$('clip-height').value='100';$('clip-label').textContent='完整模型';});
$('clip-height').addEventListener('input',e=>{viewer?.setClip(e.target.value);$('clip-label').textContent=e.target.value==='100'?'完整模型':'高度 '+e.target.value+'%';});
try{const response=await fetch('./world-models.json');if(!response.ok)throw new Error('无法读取模型清单');catalogue=await response.json();if(catalogue.format!=='tensorarchitect-world-catalogue'||catalogue.models.length!==24||catalogue.models.some(m=>m.status!=='verified-rendered'))throw new Error('模型清单尚未完整发布');$('model-count').textContent=String(catalogue.models.length);cards();const requested=new URL(location.href).searchParams.get('case');if(requested)select(requested,true);else select(catalogue.models[0].id,false);}
catch(error){$('catalogue-status').textContent='模型清单加载失败：'+error.message;}
