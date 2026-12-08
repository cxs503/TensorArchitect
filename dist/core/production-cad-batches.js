// SPDX-License-Identifier: MIT
/** Stored, hash-bound CAD transport batches. No native/GPL conversion runtime. */
import {createDesignArchive} from './bim-exchange.js';
import {checkJSON,clone,canonicalJSON,utf8,json,sha256,portablePath,validateFileNames,validTime,text} from './production-data.js';

// These are transport limits, not an alternate converter policy. The native
// importer still performs its own format/entity/unit and execution validation.
export const PRODUCTION_CAD_BATCH_LIMITS=Object.freeze({drawingCount:100,dxfBytes:16*1024*1024,dxfFileBytes:2*1024*1024,zipBytes:64*1024*1024,indexBytes:4*1024*1024,manifestBytes:4*1024*1024,sourceDrawings:600,sourceFiles:8192,sourceBytes:128*1024*1024});
const LIMIT=PRODUCTION_CAD_BATCH_LIMITS;
const INDEX_FIELDS=['format','schemaVersion','id','title','projectName','kind','discipline','taskId','sourceInputSHA256','paper','modelSpaceUnit','scaleLabel','sourceReferences','engineeringApproved','fullTextLocation','dxf','svg','primitiveCount'];
const SHA=/^[a-fA-F0-9]{64}$/;
function fail(message,code='invalid_cad_batch_input'){throw Object.assign(new TypeError(message),{code});}
function safeObject(v,label){if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail(label+' 须为普通对象');for(const key of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,key);if(typeof key!=='string'||!Object.hasOwn(d,'value')||!d.enumerable||['__proto__','prototype','constructor'].includes(key))fail(label+' 含不安全字段或访问器');}return v;}
function byteLength(content){if(typeof content==='string')return utf8.encode(content).length;if(content instanceof Uint8Array)return content.byteLength;if(content instanceof ArrayBuffer)return content.byteLength;fail('源文件内容须为文本或字节');}
function snapshot(content){if(typeof content==='string')return utf8.encode(content);if(content instanceof Uint8Array)return content.slice();if(content instanceof ArrayBuffer)return new Uint8Array(content.slice(0));fail('源文件内容须为文本或字节');}
function archivePath(name){
  portablePath(name);
  // createDesignArchive deliberately supports a narrow, workstation-portable
  // ASCII path contract. Refuse rather than silently renaming source drawings.
  if(name.length>240||name.split('/').some(p=>!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(p)))fail('CAD 分包路径超出既有 ZIP 路径契约：'+name);
  return name;
}
function drawingPath(value,extension){const p=archivePath(value);if(!p.startsWith('drawings/')||!p.endsWith(extension))fail('图纸目录须明确引用 drawings/ 下的 '+extension+'：'+p);return p;}
function portableConversionName(path){
  // The importer prefixes a four-character ordinal. Keep the final native
  // conversion input within its documented 180-character filename limit.
  const basename=path.split('/').at(-1);return basename.length+4<=180;
}
function storedSize(files){return 22+files.reduce((sum,file)=>sum+file.content.byteLength+76+2*utf8.encode(file.name).length,0);}
function issueFor(sheet,code,message){return {id:'cad-batch-'+sheet.id,code,severity:'error',drawingId:sheet.id,dxf:sheet.dxf,svg:sheet.svg,message,sourceFilesPreserved:true};}

function normalizedIndex(input){
  checkJSON(input,{maxBytes:16*1024*1024,maxItems:1200000});
  if(!Array.isArray(input)||input.length>LIMIT.sourceDrawings)fail('生产图纸目录须为最多 600 张的数组');
  const ids=new Set(),paths=new Set();
  return input.map((row,i)=>{
    safeObject(row,'图纸目录 '+i);
    for(const key of Object.keys(row))if(!INDEX_FIELDS.includes(key))fail('图纸目录含非图纸元数据字段：'+key);
    const identifier=text(row.id,'图纸 ID',240);if(identifier!==row.id||ids.has(identifier.toLowerCase()))fail('图纸 ID 无效或重复：'+identifier);ids.add(identifier.toLowerCase());
    const dxf=drawingPath(row.dxf,'.dxf'),svg=drawingPath(row.svg,'.svg');
    if(dxf.slice(0,-4)!==svg.slice(0,-4))fail('同张图纸 DXF/SVG 的路径主名不一致：'+identifier);
    for(const path of [dxf,svg]){const key=path.toLowerCase();if(paths.has(key))fail('图纸目录重复引用：'+path);paths.add(key);}
    // Preserve the original production drawing metadata, never append model
    // files, resolved calculation input or calculation result documents.
    return clone(row);
  });
}

function packageMembers(group,metadata,batchNumber,batchTotal){
  const members=group.flatMap(row=>[row.dxfFile,row.svgFile]);
  const drawingIndex=group.map(row=>row.sheet),indexContent=utf8.encode(json(drawingIndex));
  const indexFile={name:'drawing-index.json',mime:'application/json',content:indexContent};
  const records=members.map(file=>({name:file.name,mime:file.mime,bytes:file.content.byteLength,sha256:file.sha256}));
  // A fixed-width placeholder keeps size estimation exact before this hash is
  // calculated. It is replaced before any archive is constructed or returned.
  records.push({name:indexFile.name,mime:indexFile.mime,bytes:indexContent.length,sha256:'0'.repeat(64)});
  const manifest={format:'tensorarchitect-cad-conversion-batch',schemaVersion:1,createdAt:metadata.createdAt,sourceWorkspaceSHA256:metadata.workspaceSHA256,sourceDrawingIndexSHA256:metadata.sourceDrawingIndexSHA256,projectKey:metadata.projectKey,batchNumber,batchTotal,sourceDrawingCount:metadata.sourceDrawingCount,drawingCount:group.length,dxfBytes:group.reduce((s,r)=>s+r.dxfFile.content.length,0),completeProductionDelivery:false,nativeInspectionPerformed:false,conversionPerformed:false,engineeringApproved:false,readyForConstruction:false,files:records};
  const manifestFile={name:'manifest.json',mime:'application/json',content:utf8.encode(json(manifest))};
  const files=[...members,indexFile,manifestFile];
  return {files,manifest,drawingIndex,indexFile,manifestFile,size:storedSize(files),indexBytes:indexContent.length,manifestBytes:manifestFile.content.length};
}
function exceeded(group,pkg){
  if(group.length>LIMIT.drawingCount)return 'drawing-count';
  if(pkg.manifest.dxfBytes>LIMIT.dxfBytes)return 'dxf-total-bytes';
  if(pkg.indexBytes>LIMIT.indexBytes)return 'drawing-index-bytes';
  if(pkg.manifestBytes>LIMIT.manifestBytes)return 'manifest-bytes';
  if(pkg.size>LIMIT.zipBytes)return 'archive-bytes';
  return null;
}

/**
 * Build deterministic batches from the complete production file inventory.
 * Individual oversize drawings are explicitly indexed as unconvertible; their
 * original DXF/SVG bytes and the caller's complete delivery are never changed.
 * Duplicate, missing or unindexed drawing paths are hard consistency errors.
 */
export async function createProductionCadBatches(input){
  safeObject(input,'CAD 分包输入');
  for(const key of Object.keys(input))if(!['files','drawingIndex','workspaceSHA256','projectKey','createdAt'].includes(key))fail('CAD 分包输入含未知字段：'+key);
  if(!SHA.test(input.workspaceSHA256??''))fail('workspaceSHA256 须为 SHA-256 十六进制摘要');
  const metadata={workspaceSHA256:input.workspaceSHA256.toLowerCase(),projectKey:input.projectKey===null?null:text(input.projectKey,'项目关联键',500),createdAt:validTime(input.createdAt)};
  const drawingIndex=normalizedIndex(input.drawingIndex);metadata.sourceDrawingCount=drawingIndex.length;
  if(!Array.isArray(input.files)||input.files.length>LIMIT.sourceFiles)fail('完整生产文件列表无效或超过 8192 项');
  for(const key of Reflect.ownKeys(input.files))if(key!=='length'){
    const d=Object.getOwnPropertyDescriptor(input.files,key);
    if(typeof key!=='string'||!/^(0|[1-9]\d*)$/.test(key)||Number(key)>=input.files.length||!Object.hasOwn(d,'value'))fail('源文件列表含额外字段或访问器');
  }
  let sourceBytes=0;const inventory=[];
  for(let i=0;i<input.files.length;i++){
    if(!Object.hasOwn(input.files,i))fail('源文件列表不得含稀疏项');
    const file=safeObject(Object.getOwnPropertyDescriptor(input.files,String(i)).value,'源文件 '+i);portablePath(file.name);sourceBytes+=byteLength(file.content);
    if(sourceBytes>LIMIT.sourceBytes)fail('源生产文件总量超过 128 MiB');
    inventory.push({name:file.name,content:file.content});
  }
  validateFileNames(inventory);
  const lookup=new Map(inventory.map(f=>[f.name,f])),selectedPaths=new Set(drawingIndex.flatMap(s=>[s.dxf,s.svg]));
  const sourceDrawingFiles=inventory.filter(f=>f.name.startsWith('drawings/')&&/\.(dxf|svg)$/i.test(f.name));
  if(sourceDrawingFiles.some(f=>!selectedPaths.has(f.name))||sourceDrawingFiles.length!==selectedPaths.size)fail('生产 DXF/SVG 与完整图纸目录没有逐文件对应；存在缺失或未列图纸');
  const declaredIndex=lookup.get('drawing-index.json');
  if(declaredIndex){
    let decoded;try{decoded=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(snapshot(declaredIndex.content)));}catch{fail('原生产 drawing-index.json 无法解析');}
    checkJSON(decoded,{maxBytes:16*1024*1024});
    if(canonicalJSON(decoded)!==canonicalJSON(drawingIndex))fail('传入图纸目录与原生产 drawing-index.json 不一致');
  }
  // Snapshot all selected bytes before the first await so a caller cannot mutate
  // a Uint8Array between digest calculation and ZIP construction.
  const candidates=drawingIndex.map(sheet=>{
    const dxf=lookup.get(sheet.dxf),svg=lookup.get(sheet.svg);if(!dxf||!svg)fail('图纸引用文件缺失：'+sheet.id);
    return {sheet,dxfFile:{name:sheet.dxf,mime:'application/dxf',content:snapshot(dxf.content)},svgFile:{name:sheet.svg,mime:'image/svg+xml',content:snapshot(svg.content)}};
  });
  metadata.sourceDrawingIndexSHA256=await sha256(canonicalJSON(drawingIndex));
  for(const row of candidates){row.dxfFile.sha256=await sha256(row.dxfFile.content);row.svgFile.sha256=await sha256(row.svgFile.content);}
  const groups=[],issues=[],unconvertible=[];let current=[];
  function omit(row,code,message){const issue=issueFor(row.sheet,code,message);issues.push(issue);unconvertible.push({drawingId:row.sheet.id,dxf:row.sheet.dxf,svg:row.sheet.svg,dxfBytes:row.dxfFile.content.length,svgBytes:row.svgFile.content.length,dxfSHA256:row.dxfFile.sha256,svgSHA256:row.svgFile.sha256,code,message,sourceFilesPreserved:true});}
  for(const row of candidates){
    if(row.dxfFile.content.length===0||row.dxfFile.content.length>LIMIT.dxfFileBytes){omit(row,'dxf-file-size','该图 DXF 为空或超过原生转换器单张 2 MiB 上限；原交付保留，需拆图后转换。');continue;}
    if(row.svgFile.content.length===0){omit(row,'empty-svg','该图 SVG 为空；原交付保留，需重新生成完整图纸。');continue;}
    if(!portableConversionName(row.sheet.dxf)){omit(row,'conversion-filename-length','该图加转换批次序号后的文件名超过 180 字符；原交付保留，需修正图纸标识。');continue;}
    const proposed=[...current,row],candidate=packageMembers(proposed,metadata,LIMIT.sourceDrawings,LIMIT.sourceDrawings);
    if(exceeded(proposed,candidate)&&current.length){groups.push(current);current=[];}
    const singleOrNext=[...current,row],pkg=packageMembers(singleOrNext,metadata,LIMIT.sourceDrawings,LIMIT.sourceDrawings),limit=exceeded(singleOrNext,pkg);
    if(limit){omit(row,limit,'该图及其预览/目录单独成包仍超出原生 ZIP/元数据上限；原交付保留，需拆分或缩减图纸元数据。');continue;}
    current=singleOrNext;
  }
  if(current.length)groups.push(current);
  const files=[],batches=[];
  for(let i=0;i<groups.length;i++){
    const group=groups[i],pkg=packageMembers(group,metadata,i+1,groups.length);
    pkg.manifest.files.at(-1).sha256=await sha256(pkg.indexFile.content);
    pkg.manifestFile.content=utf8.encode(json(pkg.manifest));
    if(exceeded(group,{...pkg,size:storedSize(pkg.files),manifestBytes:pkg.manifestFile.content.length}))fail('最终 CAD 分包大小与估计不一致','cad_batch_size_invariant');
    const content=createDesignArchive(pkg.files);if(content.length>LIMIT.zipBytes||content.length!==storedSize(pkg.files))fail('CAD 分包 ZIP 超出大小契约','cad_batch_size_invariant');
    const name='cad-batches/cad-batch-'+String(i+1).padStart(3,'0')+'.zip',digest=await sha256(content);
    files.push({name,mime:'application/zip',content});
    batches.push({name,batchNumber:i+1,batchTotal:groups.length,drawingCount:group.length,drawingIds:group.map(row=>row.sheet.id),dxfPaths:group.map(row=>row.sheet.dxf),dxfBytes:pkg.manifest.dxfBytes,bytes:content.length,sha256:digest,manifestSHA256:await sha256(pkg.manifestFile.content),drawingIndexSHA256:pkg.manifest.files.at(-1).sha256,completeProductionDelivery:false,conversionPerformed:false});
  }
  const packagedDrawingCount=batches.reduce((sum,b)=>sum+b.drawingCount,0);
  if(packagedDrawingCount+unconvertible.length!==drawingIndex.length)fail('CAD 分包图纸计数不守恒','cad_batch_count_invariant');
  const index={format:'tensorarchitect-cad-conversion-batch-index',schemaVersion:1,createdAt:metadata.createdAt,sourceWorkspaceSHA256:metadata.workspaceSHA256,sourceDrawingIndexSHA256:metadata.sourceDrawingIndexSHA256,projectKey:metadata.projectKey,sourceDrawingCount:drawingIndex.length,packagedDrawingCount,unconvertibleDrawingCount:unconvertible.length,batchCount:batches.length,allSourceDrawingsAccountedFor:true,allSourceDrawingsPackaged:unconvertible.length===0,completeProductionDelivery:false,nativeInspectionPerformed:false,conversionPerformed:false,engineeringApproved:false,readyForConstruction:false,limits:{...LIMIT},batches,unconvertible};
  return {files,index,issues};
}
