import {buildingProjectKey} from '../building-project.js';
import {hashJSON,clone,checkJSON} from '../production-data.js';
import {captureProductionBaseline,assertProductionBaselineCurrent} from './production-baseline.js';
import {verifyCurrentIntakeSources} from '../project-tasks/dxf-footprint-review.js';
import {archiveCoordinatedPolygonFinishes,receiveCoordinatedPolygonFinishArchive} from '../interiors/polygon-finish-batch-delivery.js';

// Reuse exactly the explicit room conditions in the existing production tasks.
export async function currentFinishBatch(workspace,taskIds){
 const project=workspace.project;
 if(!project||!Array.isArray(taskIds)||!taskIds.length||new Set(taskIds).size!==taskIds.length)throw new Error('请选择当前模型的唯一装修任务。');
 const expectedRevision=project.revision,expectedProjectSHA256=await hashJSON(project),rooms=[];
 let currency;
 for(const id of [...taskIds].sort()){
  const t=workspace.tasks.find(x=>x.id===id),h=t?.input?.horizontalFinish,w=t?.input?.wallFinish;
  if(!t?.enabled||t.toolId!=='interiors.finishes'||Object.keys(t.input).some(k=>!['project','horizontalFinish','wallFinish','materialLayers'].includes(k))||t.projectKey!==buildingProjectKey(project)||t.dependsOn.length||t.bindings.length!==1||t.bindings[0].source.kind!=='project'||t.bindings[0].targetPath.join('.')!=='project'||t.objectIds.length||t.spaceIds.length!==1||h?.geometryMode!=='authored-polygon'||h.selections?.length!==1||h.selections[0].spaceId!==t.spaceIds[0]||w?.spaceId!==t.spaceIds[0])throw new Error('任务缺少独立同版墙地顶条件或存在其他输入绑定：'+id);
  if([h,w].some(x=>x.expectedRevision!==expectedRevision||x.expectedProjectSHA256!==expectedProjectSHA256))throw new Error('装修任务模型已变化：'+id);
  if(typeof h.currency!=='string'||!h.currency||w.currency!==h.currency||currency!==undefined&&currency!==h.currency)throw new Error('所选任务币种不一致或缺失：'+id);
  currency=h.currency;rooms.push({horizontalFinish:h,wallFinish:w,...(t.input.materialLayers!=null?{materialLayers:t.input.materialLayers}:{})});
 }
 if(new Set(rooms.map(r=>r.wallFinish.spaceId)).size!==rooms.length)throw new Error('重复房间任务。');
 return clone({project,expectedRevision,expectedProjectSHA256,currency,rooms});
}

// Issuance and receiving use the same saved project/model/input baseline and never write it.
export async function operateCurrentFinishArchive(controller,{taskIds,readCurrent,guard=()=>{},receive}){
 const start=controller.state(),ids=[...taskIds];
 if(start.invalidCount||start.busy||start.exporting)throw new Error('请先完成当前编辑或运行。');
 const unchanged=()=>{guard();const now=controller.state();if(now.generation!==start.generation||now.invalidCount||now.busy||now.exporting)throw new Error('工程或输入已变化，请重新核对。');};
 const read=async()=>{const records=await readCurrent();unchanged();await verifyCurrentIntakeSources(start.workspace.sources,records.platformProject.id,records.intake);unchanged();return {...records,workspace:start.workspace};};
 const baseline=await captureProductionBaseline(await read());unchanged();
 const input=await currentFinishBatch(start.workspace,ids);unchanged();
 const association={projectId:input.project.id,projectRevision:input.expectedRevision,projectSHA256:input.expectedProjectSHA256,inputSHA256:await hashJSON(input),currency:input.currency};
 if(receive){const issued=checkJSON(receive.issue);if(issued.archiveSHA256!==receive.sha256||await hashJSON(issued.baseline)!==await hashJSON(baseline)||await hashJSON(issued.taskIds)!==await hashJSON([...ids].sort())||await hashJSON(issued.association)!==await hashJSON(association))throw new Error('发布记录与当前工程、模型、任务或摘要不符。');unchanged();}
 const result=receive?await receiveCoordinatedPolygonFinishArchive(receive.bytes,{expectedArchiveSHA256:receive.sha256,expectedAssociation:association}):await archiveCoordinatedPolygonFinishes(input);
 // The independently issued digest identifies the selected issued bytes,
 // but cannot demonstrate their agreement with the current reviewed task inputs.
 // This producer uses deterministic stored ZIPs; replay must match the original archive.
 if(receive){
  unchanged();const replay=await archiveCoordinatedPolygonFinishes(input);unchanged();
  if(replay.archiveSHA256!==result.archiveSHA256)throw new Error('当前装修重算成果不一致，请重新生成并送审。');
 }
 unchanged();await assertProductionBaselineCurrent(baseline,await read());unchanged();
 return {...result,...(receive?{replayedCurrentInput:true}:{}),association,baseline,taskIds:ids.sort()};
}

export function mountCurrentFinishArchive({document,controller,readCurrent,download,runExclusive}){
 const host=document.createElement('details');host.id='current-finish-archive';
 host.innerHTML='<summary>所选房间装修图册与预算 · 生成及接收</summary><p>先在本项目任务中补齐同版多边形墙地顶条件及来源，并保存生产输入。仅选择所需房间，不是全楼预算或施工批准。</p><div data-finish-choices></div><button type="button" class="button secondary" data-finish-issue>生成所选房间 ZIP</button><label>原始装修 ZIP <input type="file" accept=".zip,application/zip" data-finish-file></label><label>发布方另行提供的生成记录 JSON <input type="file" accept=".json,application/json" data-finish-record></label><label>发布方另行提供的 SHA-256 <input type="text" maxlength="64" autocomplete="off" data-finish-hash></label><button type="button" class="button secondary" data-finish-receive>核对当前同版装修 ZIP</button><p role="status" data-finish-status></p>';
 document.getElementById('stage-receiving').before(host);
 const q=s=>host.querySelector('[data-finish-'+s+']'),choices=q('choices'),status=q('status'),file=q('file'),hash=q('hash'),recordFile=q('record');
 let generation=-1,epoch=0,busy=false;
 const invalidate=()=>{epoch++;status.textContent='';};
 host.addEventListener('input',invalidate);host.addEventListener('change',invalidate);
 function render(s){
  if(generation!==s.generation){generation=s.generation;invalidate();choices.replaceChildren();
   for(const t of s.workspace.tasks.filter(t=>t.enabled&&t.toolId==='interiors.finishes'&&t.input.horizontalFinish?.geometryMode==='authored-polygon')){
    const label=document.createElement('label'),box=document.createElement('input');box.type='checkbox';box.value=t.id;label.append(box,document.createTextNode(' '+t.title+' · '+t.id));choices.append(label,document.createElement('div'));
   }
  }
  q('issue').disabled=q('receive').disabled=busy||s.busy||s.exporting||!!s.invalidCount;
 }
 document.addEventListener('tensorarchitect:project-context',()=>{generation=-1;file.value='';hash.value='';recordFile.value='';render(controller.state());});
 async function perform(receiving){
  if(busy)return;const turn=++epoch,taskIds=[...choices.querySelectorAll('input:checked')].map(x=>x.value),selected=file.files[0],issued=recordFile.files[0],digest=hash.value.trim().toLowerCase();
  const guard=()=>{if(epoch!==turn)throw new Error('选择或文件已变化，请重新核对。');};
  busy=true;render(controller.state());status.textContent='正在核对当前保存版本…';
  try{await runExclusive(async()=>{
   if(receiving&&(!selected||!issued||issued.size>16*1024*1024||selected.size>128*1024*1024||!(/^[a-f0-9]{64}$/).test(digest)))throw new Error('请提供原始 ZIP（不超过128 MiB）、独立发布记录 JSON 和 SHA-256。');
   const receive=receiving?{bytes:new Uint8Array(await selected.arrayBuffer()),sha256:digest,issue:JSON.parse(await issued.text())}:undefined;guard();
   const r=await operateCurrentFinishArchive(controller,{taskIds,readCurrent,guard,receive});guard();
   const {bytes,...record}=r;
   if(!receiving){download('selected-room-finishes.zip',bytes,'application/zip');hash.value=r.archiveSHA256;}
   download(receiving?'selected-room-finish-receipt.json':'selected-room-finish-issue.json',JSON.stringify(record));
   status.textContent=(receiving?'已按当前输入重算核对 '+r.verifiedFileCount+' 个文件':'已生成 '+r.manifest.sheets.length+' 张图')+'；所选范围总价 '+(r.manifest.selectedTotal??'待补价')+'；已知小计 '+r.manifest.knownSubtotal+' '+r.manifest.association.currency+'。非正式签审。';
  });}catch(e){if(epoch===turn)status.textContent=e.message;}finally{busy=false;render(controller.state());}
 }
 q('issue').onclick=()=>perform(false);q('receive').onclick=()=>perform(true);render(controller.state());return {render};
}
