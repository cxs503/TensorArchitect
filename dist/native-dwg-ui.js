// SPDX-License-Identifier: GPL-3.0-or-later
import {NATIVE_DWG_LIMITS,nativeDwgName,inspectNativeDwgDXF,createNativeDwgExample,nativeDwgSHA256} from './core/native-dwg.js';
import {convertNativeDwgFile} from './native-dwg-client.js';
import {importNativeDwgProductionZip,NATIVE_DWG_ZIP_MAX_BYTES} from './core/native-dwg-import.js';
import {createNativeDwgArchive} from './core/native-dwg-archive.js';
const $=id=>document.getElementById(id);
let inputs=[],results=[],failures=[],sourceArchive=null,controller=null,generation=0,ready=false,cancelled=false,busy=false;
const status=text=>$('run-status').textContent=text;
function buttons(){ $('convert').disabled=!ready||!inputs.length||busy;$('cancel').disabled=!busy;$('download').disabled=(!results.length&&!failures.length)||busy;$('download').textContent=results.length?'下载已通过的 '+results.length+' 张 DWG':failures.length?'下载未交付报告':'下载 DWG 包';}
function invalidate(){generation++;controller?.abort();controller=null;busy=false;results=[];failures=[];cancelled=false;$('results').replaceChildren();buttons();}
function addRow(name,state,message){
 const row=document.createElement('tr');for(const value of [name,state,message]){const td=document.createElement('td');td.textContent=value;row.append(td);}
 row.children[1].className=state==='已通过'?'success':state==='失败'?'failed':'';
 $('results').append(row);return row;
}
async function accept(items){
 invalidate();inputs=[];sourceArchive=null;buttons();const token=generation;
 try{
  if(items.length===1&&items[0].name?.toLowerCase().endsWith('.zip')){
   const item=items[0];if(!Number.isSafeInteger(item.size)||item.size>NATIVE_DWG_ZIP_MAX_BYTES)throw new Error('生产 ZIP 最多 64 MiB');
   $('input-summary').textContent='正在校验生产 ZIP 的目录、CRC 和逐文件摘要…';
   const imported=await importNativeDwgProductionZip(new Uint8Array(await item.arrayBuffer()),{name:item.name});
   if(token!==generation)return;inputs=imported.files;sourceArchive=imported.sourceArchive;
   const batch=sourceArchive.format==='tensorarchitect-cad-conversion-batch';
   $('input-summary').textContent=batch?'CAD 分包 '+sourceArchive.batchNumber+' / '+sourceArchive.batchTotal+'：已核验本包 '+sourceArchive.verifiedManifestFiles+' 个文件，选中 '+inputs.length+' 张生产 DXF。来源完整目录声明 '+sourceArchive.sourceDrawingCount+' 张；来源摘要仅随包记录，本次未核验原工作区或其他分包。':'完整核验 '+sourceArchive.verifiedManifestFiles+' 个来源文件；选中 '+inputs.length+' 张生产 DXF。BIM 参考 DXF '+sourceArchive.excludedBimReferenceDxf+' 张未列入此生产目录。';
   status((batch?'CAD 分包':'生产 ZIP')+'校验通过，可以逐张转换。');buttons();return;
  }
  if(items.some(item=>item.name?.toLowerCase().endsWith('.zip')))throw new Error('请单独选择一个平台生产 ZIP，或选择多张 DXF');
  if(!items.length||items.length>NATIVE_DWG_LIMITS.batchFiles)throw new Error('每批请选择 1–100 张 DXF');
  let total=0;const names=new Set(),next=[];
  for(const item of items){
   nativeDwgName(item.name);const name=item.name.toLowerCase();if(names.has(name))throw new Error('同批图纸文件名重复：'+item.name);names.add(name);
   const inlineBytes=item.bytes instanceof Uint8Array?item.bytes:null;
   const size=inlineBytes?.byteLength??item.size;if(!Number.isSafeInteger(size)||size<=0||size>NATIVE_DWG_LIMITS.fileBytes)throw new Error(item.name+'：每张最多 2 MiB');
   total+=size;if(total>NATIVE_DWG_LIMITS.batchBytes)throw new Error('同批图纸合计超过 16 MiB');
   const bytes=inlineBytes??new Uint8Array(await item.arrayBuffer());if(token!==generation)return;if(bytes.byteLength!==size)throw new Error(item.name+'：实际字节数与文件大小不符');const inspection=inspectNativeDwgDXF(bytes);const sourceSHA256=await nativeDwgSHA256(bytes);if(token!==generation)return;next.push({name:item.name,bytes,sourceSHA256,inspection});
  }
  if(token!==generation)return;inputs=next;$('input-summary').textContent='已选择 '+inputs.length+' 张图纸，共 '+total.toLocaleString()+' 字节。';status('已检查 DXF 输入；可以开始真实转换。');
 }catch(error){if(token===generation){$('input-summary').textContent=String(error.message);status('输入尚未通过检查。');}}
 buttons();
}
$('dwg-input').addEventListener('change',event=>accept([...event.target.files]));
$('load-example').addEventListener('click',()=>accept([createNativeDwgExample()]));
$('cancel').addEventListener('click',()=>{cancelled=true;controller?.abort();});
$('convert').addEventListener('click',async()=>{
 invalidate();busy=true;controller=new AbortController();const token=generation;buttons();
 for(const [index,file]of inputs.entries()){
  if(token!==generation||controller.signal.aborted)break;
  status('正在转换 '+(index+1)+' / '+inputs.length+'：'+file.name);const row=addRow(file.originalPath??file.name,'处理中','正在生成 DWG 并回读');
  try{
   const value=await convertNativeDwgFile(file,{signal:controller.signal});
   if(token!==generation)return;
   if(file.originalPath)value.report.source.originalArchivePath=file.originalPath;
   results.push({name:file.name,source:file.bytes,...value});row.children[1].textContent='已通过';row.children[1].className='success';row.children[2].textContent='R2018 · '+value.report.entityCount+' 个图元 · '+value.report.comparison.checks.length+' 项校验通过';
  }catch(error){
   if(token!==generation)return;
   if(error.name==='AbortError'){failures.push({name:file.name,originalPath:file.originalPath??null,status:'cancelled',sourceBytes:file.bytes.length,sourceSHA256:file.sourceSHA256,message:'已取消，未交付'});row.children[1].textContent='已取消';row.children[2].textContent='此文件未交付';cancelled=true;break;}
   failures.push({name:file.name,originalPath:file.originalPath??null,status:'failed',sourceBytes:file.bytes.length,sourceSHA256:file.sourceSHA256,message:String(error.message)});row.children[1].textContent='失败';row.children[1].className='failed';row.children[2].textContent=String(error.message);
  }
 }
 if(token!==generation)return;
 const completed=new Set([...results.map(r=>r.name),...failures.map(r=>r.name)]);for(const file of inputs)if(!completed.has(file.name)){failures.push({name:file.name,originalPath:file.originalPath??null,status:'not-executed',sourceBytes:file.bytes.length,sourceSHA256:file.sourceSHA256,message:'已取消，未执行'});addRow(file.originalPath??file.name,'已取消','未执行');}
 busy=false;controller=null;status((cancelled?'已停止。':'处理完成。')+' '+results.length+' 张通过，'+failures.length+' 张未交付。');buttons();
});
$('download').addEventListener('click',async()=>{
 const token=generation;$('download').disabled=true;
 try{
  const archive=await createNativeDwgArchive(results,{failures,cancelled,sourceArchive});
  if(token!==generation)return;
  const url=URL.createObjectURL(new Blob([archive.bytes],{type:'application/zip'})),a=document.createElement('a');a.href=url;a.download='TensorArchitect-native-DWG.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  status(results.length?'已生成 '+results.length+' 张已验证 DWG 的成果包，包含来源、回读和报告。':'已生成未交付报告包，包含全部失败或取消记录；没有 DWG 成果。');
 }catch(error){if(token===generation)status(String(error.message));}
 finally{if(token===generation)buttons();}
});
try{
 const response=await fetch('./vendor/native-dwg/PROVENANCE.json',{credentials:'same-origin'});if(!response.ok)throw new Error('尚未部署');
 const manifest=await response.json();if(manifest.engineVersion!=='0.15'||!manifest.files?.some(f=>f.name==='native-dwg-engine.wasm'))throw new Error('资源清单无效');
 ready=true;$('engine-status').textContent='浏览器引擎已就绪';
}catch(error){$('engine-status').textContent='原生引擎暂不可用';status('当前部署缺少原生引擎资源。输入仍可检查，转换暂不可用。');}
buttons();
