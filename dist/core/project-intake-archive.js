import {browserSHA256} from './browser-ids.js';
import {normalizeProjectDossier,analyzeProjectDossier,planProjectDisciplines} from './project-dossier.js';
import {validateIntakeFiles,INTAKE_STORAGE_LIMITS} from './project-intake-storage.js';
import {runDesignCalculation} from './design-calculations.js';
import {normalizeCadContract,analyzeCadContract} from './cad-delivery.js';
import {normalizeSketchUpExchange} from './sketchup-exchange.js';
const MiB=1024*1024;
export const INTAKE_ARCHIVE_LIMITS=Object.freeze({archiveBytes:196*MiB,expandedBytes:192*MiB,memberBytes:64*MiB,members:1000,calculations:200,jsonBytes:32*MiB,calculationBytes:16*MiB,dossierBytes:2*MiB,inflateMs:15000});
const fail=(code,message,cause)=>Object.assign(new Error(message,cause?{cause}:undefined),{code:'archive_'+code});
const encoder=new TextEncoder(),json=x=>JSON.stringify(x,null,2)+'\n';
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
function safePath(name,maxLength=200){
  if(typeof name!=='string'||!name||name.length>maxLength||name.normalize('NFC')!==name||/[\\:\u0000-\u001f\u007f]/.test(name)||name.split('/').some(x=>!x||x==='.'||x==='..'||x!==x.trim()||/[. ]$/.test(x)))throw fail('path','档案文件路径无效。');
  return name;
}
const pathKey=name=>name.normalize('NFC').toLowerCase();
const sourcePath=(doc,index)=>`sources/${String(index+1).padStart(3,'0')}-${doc.sha256.slice(0,16)}${doc.originalName.match(/\.([a-zA-Z0-9]{1,12})$/)?.[0]?.toLowerCase()??'.bin'}`;
export function intakeZip(files){
  if(!Array.isArray(files)||files.length>INTAKE_ARCHIVE_LIMITS.members)throw fail('members','档案文件数量无效。');
  const seen=new Set(),local=[],central=[];let offset=0,total=0;
  for(const file of files){
    safePath(file.name);if(seen.has(pathKey(file.name)))throw fail('path','档案文件路径重复或大小写冲突。');
    seen.add(pathKey(file.name));const name=encoder.encode(file.name),body=typeof file.content==='string'?encoder.encode(file.content):file.content;
    if(!(body instanceof Uint8Array))throw new TypeError('档案内容必须为实际字节或文字。');
    total+=body.length;if(body.length>INTAKE_ARCHIVE_LIMITS.memberBytes||total>INTAKE_ARCHIVE_LIMITS.expandedBytes)throw fail('size','档案单成员或展开总大小超过上限。');
    const crc=crc32(body),a=new Uint8Array(30+name.length),av=new DataView(a.buffer);
    av.setUint32(0,0x04034b50,true);av.setUint16(4,20,true);av.setUint16(6,0x800,true);av.setUint16(12,33,true);av.setUint32(14,crc,true);av.setUint32(18,body.length,true);av.setUint32(22,body.length,true);av.setUint16(26,name.length,true);a.set(name,30);local.push(a,body);
    const b=new Uint8Array(46+name.length),bv=new DataView(b.buffer);bv.setUint32(0,0x02014b50,true);bv.setUint16(4,20,true);bv.setUint16(6,20,true);bv.setUint16(8,0x800,true);bv.setUint16(14,33,true);bv.setUint32(16,crc,true);bv.setUint32(20,body.length,true);bv.setUint32(24,body.length,true);bv.setUint16(28,name.length,true);bv.setUint32(42,offset,true);b.set(name,46);central.push(b);offset+=a.length+body.length;
  }
  const size=central.reduce((n,b)=>n+b.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,size,true);ev.setUint32(16,offset,true);
  if(offset+size+22>INTAKE_ARCHIVE_LIMITS.archiveBytes)throw fail('size','资料包 ZIP 超过大小上限。');
  const output=new Uint8Array(offset+size+22);let cursor=0;for(const part of [...local,...central,end]){output.set(part,cursor);cursor+=part.length;}return output;
}
export async function createProjectIntakeArchive(input){
  const state=await validateArchiveState(input),{dossier}=state;
  const files=[{name:'project-dossier.json',content:json(dossier)},{name:'input-review.json',content:json(analyzeProjectDossier(dossier))},{name:'discipline-plan.json',content:json(planProjectDisciplines(dossier))},{name:'calculation-records.json',content:json(state.calculations)},{name:'cad-delivery-contract.json',content:json(state.cad)}];
  const records=[];
  for(const [index,doc] of dossier.documents.entries()){
    const name=sourcePath(doc,index),bytes=state.files.find(f=>f.documentId===doc.id).bytes;files.push({name,content:bytes});records.push({documentId:doc.id,originalName:doc.originalName,path:name,sha256:doc.sha256,bytes:bytes.length});
  }
  // Preserve the exchange's 32 MiB budget instead of expanding dense mesh arrays with indentation.
  if(state.exchange)files.push({name:'sketchup-exchange.json',content:JSON.stringify(state.exchange)+'\n'});
  files.push({name:'source-files.json',content:json(records)},{name:'README.txt',content:'TensorArchitect 项目接收档案\n\n包含当前项目条件、需求、资料、专业任务、计算记录及原始文件。\n本包用于资料交接和设计深化，未取得工程批准，不代表可施工。\n原始文件名见 source-files.json，文件字节按 SHA-256 校验。\n计算记录绑定生成时的项目源版本，来源变化后的旧结果不能作为当前结果。\n'});
  const manifest={format:'tensorarchitect-project-intake-archive',version:1,projectId:dossier.id,sourceRevision:dossier.sourceRevision,createdAt:new Date().toISOString(),engineeringApproved:false,files:[]};
  for(const f of files){const bytes=typeof f.content==='string'?encoder.encode(f.content):f.content;if(f.name.endsWith('.json')&&!f.name.startsWith('sources/')&&bytes.length>jsonLimit(f.name))throw fail('size',f.name+' 超过 JSON 大小上限。');manifest.files.push({name:f.name,bytes:bytes.length,sha256:await browserSHA256(bytes)});}
  files.push({name:'manifest.json',content:json(manifest)});const zip=intakeZip(files);
  return {zip,manifest,sha256:await browserSHA256(zip),fileCount:files.length};
}

function jsonLimit(name){
  if(name==='project-dossier.json')return INTAKE_ARCHIVE_LIMITS.dossierBytes;
  if(name==='calculation-records.json')return INTAKE_ARCHIVE_LIMITS.calculationBytes;
  if(name==='manifest.json'||name==='source-files.json')return 2*MiB;
  return INTAKE_ARCHIVE_LIMITS.jsonBytes;
}
const dangerous=new Set(['__proto__','prototype','constructor']);
function object(value,allowed,label){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw fail('schema',label+' 必须为 JSON 对象。');
  for(const key of Object.keys(value))if(dangerous.has(key)||!allowed.includes(key))throw fail('schema',label+' 含未知字段 '+key+'，未丢弃该记录。');
  return value;
}
function timestamp(value,label){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,19)!==value.slice(0,19))throw fail('schema',label+' 须为有效 UTC ISO 时间。');
}
function id(value,label){if(typeof value!=='string'||value.length>160||!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value)||dangerous.has(value))throw fail('schema',label+' 无效。');}
function sameJSON(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a)){if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(!sameJSON(a[i],b[i]))return false;return true;}
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameJSON(a[key],b[key]));
}

/** JSON.parse accepts duplicate keys. Reject them, escaped aliases and dangerous keys first. */
function readJSON(bytes,name,maximum=jsonLimit(name),maxDepth=32){
  if(bytes.length>maximum)throw fail('size',name+' 超过 JSON 大小上限。');
  let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch(error){throw fail('json',name+' 不是有效 UTF-8。',error);}
  const stack=[];
  try{
    for(let i=0;i<source.length;i++){
      const c=source[i];
      if(c==='"'){
        const start=i;for(i++;i<source.length;i++){if(source[i]==='\\'){i++;continue;}if(source[i]==='"')break;}
        const top=stack.at(-1);
        if(top?.keys&&top.expectKey){
          const key=JSON.parse(source.slice(start,i+1));
          if(typeof key!=='string'||key.length>1000||dangerous.has(key)||top.keys.has(key))throw fail('json',name+' 含重复、危险或超长 JSON 字段。');
          top.keys.add(key);top.expectKey=false;
        }
      }else if(c==='{'||c==='['){stack.push(c==='{'?{keys:new Set(),expectKey:true}:{});if(stack.length>maxDepth)throw fail('json',name+' 的 JSON 嵌套超过上限。');}
      else if(c==='}'||c===']')stack.pop();
      else if(c===','&&stack.at(-1)?.keys)stack.at(-1).expectKey=true;
    }
    const value=JSON.parse(source);
    const finite=item=>{if(typeof item==='number'&&!Number.isFinite(item))throw fail('json',name+' 含非有限数值。');if(Array.isArray(item)){for(const value of item)finite(value);}else if(item&&typeof item==='object')for(const value of Object.values(item))finite(value);};
    finite(value);return value;
  }catch(error){if(typeof error.code==='string'&&error.code.startsWith('archive_'))throw error;throw fail('json',name+' 不是有效且无歧义的 JSON。',error);}
}

function validateCalculations(value,dossier){
  if(!Array.isArray(value)||value.length>INTAKE_ARCHIVE_LIMITS.calculations)throw fail('calculation','计算记录必须为不超过 200 项的完整数组。');
  if(encoder.encode(json(value)).length>INTAKE_ARCHIVE_LIMITS.calculationBytes)throw fail('size','计算记录超过 16 MiB，请按阶段保存资料。');
  const seen=new Set(),hashes=new Set(dossier.documents.map(doc=>doc.sha256));
  return value.map(record=>{
    object(record,['id','projectId','sourceRevision','createdAt','example','report'],'计算记录');id(record.id,'计算记录 ID');
    if(seen.has(record.id))throw fail('calculation','计算记录 ID 重复。');seen.add(record.id);
    if(record.projectId!==undefined&&record.projectId!==dossier.id)throw fail('calculation','计算记录绑定了不同项目。');
    if(!Number.isSafeInteger(record.sourceRevision)||record.sourceRevision<1||record.sourceRevision>dossier.sourceRevision)throw fail('calculation','计算记录的来源修订不存在。');
    timestamp(record.createdAt,'计算时间');if(typeof record.example!=='boolean')throw fail('calculation','计算记录缺少明确的教学样例标记。');
    let recomputed;try{recomputed=runDesignCalculation(record.report?.calculatorId,record.report?.input);}catch(error){throw fail('calculation','计算记录的工具或输入不能重新核验：'+record.id,error);}
    if(!sameJSON(record.report,recomputed))throw fail('calculation','计算报告与实际重算不一致或版本不受支持：'+record.id+'；未丢弃或改写历史记录。');
    const hash=recomputed.inputEvidence.basis.sourceDocumentHash;
    if(hash&&!hashes.has(hash))throw fail('calculation','计算输入声明的来源文件摘要未登记在此资料包：'+record.id);
    return structuredClone(record);
  });
}
function validateCad(value){
  // The original v1 exporter wrote this exact sentinel instead of JSON null.
  if(value==null||sameJSON(value,{status:'not-configured'}))return null;
  try{return normalizeCadContract(value);}catch(error){throw fail('cad','CAD 记录不是受支持的交付合同；不会将转换/批准声明当作合同接收。',error);}
}
async function validateArchiveState(input){
  if(!input||typeof input!=='object')throw fail('schema','需要完整的项目状态。');
  let dossier;try{dossier=normalizeProjectDossier(input.dossier);}catch(error){throw fail('dossier','项目档案无效：'+error.message,error);}
  const rows=input.files??[];
  if(!Array.isArray(rows)||rows.length>INTAKE_STORAGE_LIMITS.files)throw fail('sources','资料原件数量超限。');
  let total=0;
  const files=rows.map(row=>{
    object(row,['documentId','bytes'],'资料原件');
    if(!(row.bytes instanceof Uint8Array)||row.bytes.length>INTAKE_STORAGE_LIMITS.fileBytes)throw fail('sources','资料必须为不超过 64 MiB 的实际原件字节。');
    total+=row.bytes.length;if(total>INTAKE_STORAGE_LIMITS.totalBytes)throw fail('sources','项目原件超过 128 MiB 总量上限。');
    return {documentId:row.documentId,bytes:new Uint8Array(row.bytes)};
  });
  let check;try{check=await validateIntakeFiles(dossier,files);}catch(error){throw fail('sources','原始资料绑定或摘要无效：'+error.message,error);}
  if(check.missing.length)throw fail('sources','缺少 '+check.missing.length+' 份原始资料文件，请重新附加后导出完整资料包；仍可单独下载档案 JSON。');
  const calculations=validateCalculations(input.calculations??[],dossier),cad=validateCad(input.cad),warnings=[];
  let exchange=null,model={status:dossier.activeModelDocumentId?'source-only':'none',documentId:dossier.activeModelDocumentId};
  if(input.exchange!=null){
    try{exchange=normalizeSketchUpExchange(input.exchange);}catch(error){throw fail('model','SketchUp 交换模型无效。',error);}
    const doc=dossier.documents.find(row=>row.id===dossier.activeModelDocumentId);
    if(!doc||!/\.json$/i.test(doc.originalName))throw fail('model','活动交换模型缺少明确的 JSON 原件绑定；请在原工作区重新选择来源模型。');
    let original;try{original=normalizeSketchUpExchange(readJSON(files.find(row=>row.documentId===doc.id).bytes,doc.originalName,32*MiB));}catch(error){throw fail('model','活动模型来源文件不是有效的 SketchUp 交换 JSON。',error);}
    if(!sameJSON(original,exchange))throw fail('model','活动交换模型与其绑定的实际 JSON 原件不一致。');
    model={status:'source-matched',documentId:doc.id,sha256:doc.sha256,savedSKP:'not-declared',savedSKPDocumentIds:[]};
    if(exchange.source.savedFileSHA256){
      const candidates=dossier.documents.filter(row=>/\.skp$/i.test(row.originalName));
      const matched=candidates.filter(row=>row.sha256===exchange.source.savedFileSHA256);
      if(!matched.length&&candidates.some(row=>pathKey(row.originalName)===pathKey(exchange.source.fileName)))throw fail('model','交换模型声明的已保存 SKP 摘要与包内同名原件不一致。');
      model.savedSKP=matched.length?'hash-matched':'not-in-package';model.savedSKPDocumentIds=matched.map(row=>row.id);
      if(!matched.length)warnings.push('交换模型声明的已保存 SKP 未包含在此包中；没有据此核验原生 SKP。');
    }
    if(exchange.source.modifiedSinceSave)warnings.push('SketchUp 导出时存在未保存修改；已保存 SKP 的摘要不证明当前交换几何与磁盘文件完全相同。');
  }
  return {dossier,files,calculations,exchange,cad,checks:{sourceBytes:check.bytes,model,warnings}};
}

async function inflateMember(data,expected){
  if(typeof DecompressionStream!=='function')throw fail('compression','当前浏览器不支持 DEFLATE，请使用本应用直接导出的 STORE ZIP 或更新浏览器。');
  let reader,timer,done=false;
  try{
    reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const expired=new Promise((_,reject)=>{timer=setTimeout(()=>{void reader.cancel(new Error('解压超时')).catch(()=>{});reject(fail('compression','ZIP 成员解压超时。'));},INTAKE_ARCHIVE_LIMITS.inflateMs);});
    const output=new Uint8Array(expected);let length=0;
    for(;;){const part=await Promise.race([reader.read(),expired]);if(part.done){done=true;break;}length+=part.value.length;if(length>expected||length>INTAKE_ARCHIVE_LIMITS.memberBytes)throw fail('size','ZIP 实际解压大小超过声明或上限。');output.set(part.value,length-part.value.length);}
    if(length!==expected)throw fail('size','ZIP 实际解压长度与目录不一致。');return output;
  }catch(error){if(typeof error.code==='string'&&error.code.startsWith('archive_'))throw error;throw fail('compression','ZIP DEFLATE 内容损坏或不受支持。',error);}
  finally{clearTimeout(timer);if(reader){if(!done)void reader.cancel(new Error('停止档案解压')).catch(()=>{});reader.releaseLock();}}
}

/** Deliberately strict ZIP subset: STORE/DEFLATE, no descriptors, extras or directories.
 * Inspect every entry before inflating. Local records must exactly cover the data area.
 */
async function readZip(bytes, limits=INTAKE_ARCHIVE_LIMITS){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=n=>view.getUint16(n,true),u32=n=>view.getUint32(n,true);
  const end=bytes.length-22;
  if(u32(end)!==0x06054b50||u16(end+20)!==0)throw fail('zip','ZIP 结束目录缺失；不支持附加评论或尾随数据。');
  const count=u16(end+10),centralBytes=u32(end+12),start=u32(end+16);
  if(u16(end+4)||u16(end+6)||u16(end+8)!==count||!count||count>limits.members||start+centralBytes!==end)throw fail('zip','ZIP 分卷、ZIP64、成员数量或中央目录范围无效。');
  const entries=[],names=new Set(),ranges=[];let cursor=start,total=0;
  const decodeName=(start,length)=>{try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(start,start+length));}catch(error){throw fail('path','ZIP 路径不是有效 UTF-8。',error);}};
  for(let i=0;i<count;i++){
    if(cursor+46>end||u32(cursor)!==0x02014b50)throw fail('zip','ZIP 中央目录记录损坏。');
    const required=u16(cursor+6),flags=u16(cursor+8),method=u16(cursor+10),time=u16(cursor+12),date=u16(cursor+14),crc=u32(cursor+16),compressed=u32(cursor+20),expanded=u32(cursor+24),nl=u16(cursor+28),el=u16(cursor+30),cl=u16(cursor+32),external=u32(cursor+38),offset=u32(cursor+42),type=(external>>>16)&0xf000;
    if(cursor+46+nl+el+cl>end||el||cl||u16(cursor+34)||![10,20].includes(required)||method===8&&required!==20||![0,8].includes(method)||(flags&~(0x800|(method===8?6:0)))||type!==0&&type!==0x8000||(external&0x10))throw fail('zip','ZIP 含不支持的加密、描述符、扩展、目录、链接或压缩方式。');
    if(limits.storedOnly&&method!==0)throw fail('compression','请选择平台直接导出的阶段交付 ZIP。');
    const name=safePath(decodeName(cursor+46,nl),limits.pathLength);
    if(!(flags&0x800)&&/[^\x00-\x7f]/.test(name))throw fail('path','非 ASCII ZIP 路径必须明确声明 UTF-8。');
    if(names.has(pathKey(name)))throw fail('path','ZIP 含重复或大小写冲突路径。');names.add(pathKey(name));
    total+=expanded;if(compressed>limits.memberBytes||expanded>limits.memberBytes||total>limits.expandedBytes||method===0&&compressed!==expanded)throw fail('size','ZIP 压缩或展开大小超过上限，或 STORE 大小不一致。');
    if(offset+30>start||u32(offset)!==0x04034b50||u16(offset+4)!==required||u16(offset+6)!==flags||u16(offset+8)!==method||u16(offset+10)!==time||u16(offset+12)!==date||u32(offset+14)!==crc||u32(offset+18)!==compressed||u32(offset+22)!==expanded)throw fail('zip','ZIP 本地文件头与中央目录不一致。');
    const localName=u16(offset+26),localExtra=u16(offset+28),body=offset+30+localName+localExtra;
    if(localExtra||localName!==nl||body+compressed>start||decodeName(offset+30,localName)!==name)throw fail('zip','ZIP 本地路径、扩展或文件范围不一致。');
    ranges.push([offset,body+compressed]);entries.push({name,method,crc,expanded,data:bytes.subarray(body,body+compressed)});
    cursor+=46+nl+el+cl;
  }
  if(cursor!==end)throw fail('zip','ZIP 中央目录长度不一致。');
  ranges.sort((a,b)=>a[0]-b[0]);let covered=0;
  for(const [start,end] of ranges){if(start!==covered)throw fail('zip','ZIP 存在重叠、未登记的成员或前置内容。');covered=end;}
  if(covered!==start)throw fail('zip','ZIP 数据区域未被目录完整覆盖。');
  const members=new Map();
  for(const entry of entries){
    const data=entry.method===0?entry.data:await inflateMember(entry.data,entry.expanded);
    if(data.length!==entry.expanded||crc32(data)!==entry.crc)throw fail('crc','ZIP 成员 CRC 或实际字节长度不一致：'+entry.name);
    members.set(entry.name,data);
  }
  return {members,expandedBytes:total,compressionMethods:[...new Set(entries.map(entry=>entry.method===0?'store':'deflate'))]};
}

/** Read bounded project ZIP members for format-specific validators. */
export async function readIntakeMembers(input){
  if(!(input instanceof Uint8Array)||input.byteLength<22||input.byteLength>INTAKE_ARCHIVE_LIMITS.archiveBytes)throw fail('size','请选择不超过 196 MiB 的项目 ZIP。');
  return (await readZip(new Uint8Array(input))).members;
}
export {readJSON as readArchiveJSON};

/** Original stage deliveries use STORE and the design exporter's size and member limits. */
export const STAGE_ARCHIVE_MAX_BYTES=128*MiB;
export function readStageDeliveryJSON(bytes,name){
  return readJSON(bytes,name,STAGE_ARCHIVE_MAX_BYTES,128);
}
export async function readStageDeliveryMembers(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>STAGE_ARCHIVE_MAX_BYTES)throw fail('size','原始阶段交付 ZIP 必须在 128 MiB 以内。');
  const zip=await readZip(bytes,{members:8192,memberBytes:STAGE_ARCHIVE_MAX_BYTES,expandedBytes:STAGE_ARCHIVE_MAX_BYTES,pathLength:240,storedOnly:true});
  return zip.members;
}

/** Fully inspect before returning a state. No IDs/revisions are reassigned and no storage is touched.
 * SHA-256 detects byte changes against this manifest; an attacker can replace both. It is not authentication.
 */
export async function readProjectIntakeArchive(input){
  if(!(input instanceof Uint8Array)||input.byteLength<22||input.byteLength>INTAKE_ARCHIVE_LIMITS.archiveBytes)throw fail('size','请选择不超过 196 MiB 的完整资料包 ZIP 字节。');
  const bytes=new Uint8Array(input),zip=await readZip(bytes),members=zip.members;
  const get=name=>{const data=members.get(name);if(!data)throw fail('members','资料包缺少成员 '+name);return data;};
  const manifest=object(readJSON(get('manifest.json'),'manifest.json'),['format','version','projectId','sourceRevision','createdAt','engineeringApproved','files'],'清单');
  if(manifest.format!=='tensorarchitect-project-intake-archive'||manifest.version!==1||manifest.engineeringApproved!==false)throw fail('manifest','不是受支持的 v1 项目资料包，或包含不受支持的工程批准声明。');
  id(manifest.projectId,'清单项目 ID');timestamp(manifest.createdAt,'资料包建立时间');
  if(!Array.isArray(manifest.files)||manifest.files.length!==members.size-1)throw fail('manifest','清单没有逐一覆盖全部 ZIP 成员。');
  const listed=new Set(),digests=new Map();
  for(const row of manifest.files){
    object(row,['name','bytes','sha256'],'清单成员');safePath(row.name);
    if(row.name==='manifest.json'||listed.has(row.name)||!members.has(row.name)||!Number.isSafeInteger(row.bytes)||row.bytes<0||typeof row.sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.sha256))throw fail('manifest','清单存在重复、缺失或无效成员。');
    listed.add(row.name);const data=get(row.name),hash=await browserSHA256(data);
    if(data.length!==row.bytes||hash!==row.sha256)throw fail('manifest','清单摘要或大小与实际文件不一致：'+row.name);
    digests.set(row.name,hash);
  }
  const dossierInput=readJSON(get('project-dossier.json'),'project-dossier.json');
  let dossier;try{dossier=normalizeProjectDossier(dossierInput);}catch(error){throw fail('dossier','项目档案无效：'+error.message,error);}
  if(manifest.projectId!==dossier.id||manifest.sourceRevision!==dossier.sourceRevision)throw fail('manifest','清单与项目 ID 或来源修订不一致。');
  const sourceRows=readJSON(get('source-files.json'),'source-files.json');
  if(!Array.isArray(sourceRows)||sourceRows.length!==dossier.documents.length)throw fail('sources','原件清单与档案资料数量不一致。');
  const byId=new Map(),sourceNames=new Set();
  for(const row of sourceRows){
    object(row,['documentId','originalName','path','sha256','bytes'],'原件清单记录');
    if(byId.has(row.documentId)||sourceNames.has(row.path))throw fail('sources','原件清单的文档 ID 或路径重复。');
    byId.set(row.documentId,row);sourceNames.add(row.path);
  }
  const files=dossier.documents.map((doc,index)=>{
    const row=byId.get(doc.id),name=sourcePath(doc,index);
    if(!row||row.originalName!==doc.originalName||row.path!==name||row.bytes!==doc.bytes||row.sha256!==doc.sha256||digests.get(name)!==doc.sha256)throw fail('sources','原件路径、名称、摘要、大小或文档 ID 绑定不一致：'+doc.originalName);
    return {documentId:doc.id,bytes:get(name)};
  });
  const required=['manifest.json','project-dossier.json','input-review.json','discipline-plan.json','calculation-records.json','cad-delivery-contract.json','source-files.json','README.txt'];
  const allowed=new Set([...required,...sourceNames,...(members.has('sketchup-exchange.json')?['sketchup-exchange.json']:[])]);
  for(const name of required)get(name);
  if(members.size!==allowed.size||[...members.keys()].some(name=>!allowed.has(name)))throw fail('members','资料包含未支持的额外记录；未忽略或丢弃该成员。');
  const calculations=readJSON(get('calculation-records.json'),'calculation-records.json');
  if(!Array.isArray(calculations))throw fail('calculation','计算记录文件必须为完整数组，不能用其他值替代。');
  const exchange=members.has('sketchup-exchange.json')?readJSON(get('sketchup-exchange.json'),'sketchup-exchange.json'):null;
  if(members.has('sketchup-exchange.json')&&exchange===null)throw fail('model','已登记的交换模型成员不能为 null。');
  const state=await validateArchiveState({dossier,files,calculations,cad:readJSON(get('cad-delivery-contract.json'),'cad-delivery-contract.json'),exchange});
  for(const [name,current] of [['input-review.json',analyzeProjectDossier(dossier)],['discipline-plan.json',planProjectDisciplines(dossier)]])if(!sameJSON(readJSON(get(name),name),current))throw fail('report',name+' 与当前档案重新分析不一致；请使用对应版本重新导出资料包。');
  const verification={format:'tensorarchitect-project-intake-archive-verification',schemaVersion:1,status:'verified',verifiedAt:new Date().toISOString(),archiveSHA256:await browserSHA256(bytes),archiveBytes:bytes.length,expandedBytes:zip.expandedBytes,memberCount:members.size,compressionMethods:zip.compressionMethods,
    manifest,integrityVerified:true,authenticityVerified:false,engineeringApproved:false,
    checks:{zipStructure:true,crc32:true,manifestSHA256:true,sourceBindings:true,calculationReportsRecomputed:true,derivedReportsRecomputed:true},
    sourceFiles:{count:files.length,bytes:state.checks.sourceBytes},activeModel:state.checks.model,
    calculations:{count:state.calculations.length,recomputed:state.calculations.length,staleIds:state.calculations.filter(row=>row.sourceRevision<dossier.sourceRevision).map(row=>row.id),legacyProjectBindingCount:state.calculations.filter(row=>row.projectId===undefined).length},
    cad:{status:state.cad?analyzeCadContract(state.cad).status:'not-configured',nativeConversion:'not-verified',engineeringApproved:false},
    limitations:['包摘要和内部清单只能核对字节及关联一致性；修改文件和清单的人也能生成一致的摘要，不能据此证明来源、真实性或签署身份。','计算重算只验证现有算法与所存输入/输出一致，不验证输入来源真实或工程设计已经审查。','v1 历史计算可仅记录来源修订而没有项目 ID；保留原记录，不把导入时的项目关联冒充原始身份认证。',...state.checks.warnings]};
  return {dossier:state.dossier,files:state.files,calculations:state.calculations,exchange:state.exchange,cad:state.cad,verification};
}
