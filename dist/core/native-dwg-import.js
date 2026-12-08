// SPDX-License-Identifier: GPL-3.0-or-later
/** Strict intake of the platform's original stored production ZIP. */
import {NATIVE_DWG_LIMITS,inspectNativeDwgDXF,nativeDwgName,nativeDwgSHA256} from './native-dwg.js';
export const NATIVE_DWG_ZIP_MAX_BYTES=64*1024*1024;
const text=new TextDecoder('utf-8',{fatal:true}),MAX_FILES=10000;
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=bytes=>{let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
function safePath(name){
 if(typeof name!=='string'||!name||name.length>500||name.startsWith('/')||/[\\\u0000-\u001f\u007f:*?"<>|]/.test(name))throw new Error('生产 ZIP 含不安全路径');
 const parts=name.split('/');if(parts.some(p=>!p||p==='.'||p==='..'||p.trim()!==p||/[. ]$/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw new Error('生产 ZIP 含不安全路径');return name;
}
export function readNativeDwgStoredZip(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>NATIVE_DWG_ZIP_MAX_BYTES)throw new Error('生产 ZIP 为空或超过 64 MiB');
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),records=new Map(),seen=new Set();let at=0,total=0;
 while(at+4<=bytes.length&&d.getUint32(at,true)===0x04034b50){
  if(records.size>=MAX_FILES||at+30>bytes.length)throw new Error('生产 ZIP 成员过多或头部损坏');
  const flags=d.getUint16(at+6,true),method=d.getUint16(at+8,true),checksum=d.getUint32(at+14,true),size=d.getUint32(at+18,true),plain=d.getUint32(at+22,true),nl=d.getUint16(at+26,true),el=d.getUint16(at+28,true),start=at+30+nl+el,end=start+size;
  if(flags&~0x800||method!==0||plain!==size)throw new Error('仅支持平台直接导出的原始 ZIP，请勿重新压缩或加密');
  if(end>bytes.length||nl===0)throw new Error('生产 ZIP 成员边界损坏');
  const name=safePath(text.decode(bytes.subarray(at+30,at+30+nl))),key=name.toLowerCase();
  if(seen.has(key))throw new Error('生产 ZIP 文件名重复：'+name);seen.add(key);
  const content=bytes.subarray(start,end);if(crc(content)!==checksum)throw new Error('生产 ZIP CRC 不匹配：'+name);
  total+=plain;if(total>NATIVE_DWG_ZIP_MAX_BYTES)throw new Error('生产 ZIP 成员总量超限');
  records.set(name,{name,bytes:content,offset:at,checksum,size,flags});at=end;
 }
 const centralStart=at,centralNames=new Set();let centralCount=0;
 while(at+4<=bytes.length&&d.getUint32(at,true)===0x02014b50){
  if(at+46>bytes.length)throw new Error('生产 ZIP 中央目录损坏');
  const nl=d.getUint16(at+28,true),el=d.getUint16(at+30,true),cl=d.getUint16(at+32,true),end=at+46+nl+el+cl;if(end>bytes.length)throw new Error('生产 ZIP 目录边界损坏');
  const name=text.decode(bytes.subarray(at+46,at+46+nl)),record=records.get(name);
  if(!record||centralNames.has(name)||d.getUint32(at+42,true)!==record.offset||d.getUint16(at+8,true)!==record.flags||d.getUint16(at+34,true)!==0||d.getUint16(at+10,true)!==0||d.getUint32(at+16,true)!==record.checksum||d.getUint32(at+20,true)!==record.size||d.getUint32(at+24,true)!==record.size)throw new Error('生产 ZIP 中央目录与内容不一致');
  centralNames.add(name);centralCount++;at=end;
 }
 if(at+22!==bytes.length||d.getUint32(at,true)!==0x06054b50||d.getUint16(at+4,true)!==0||d.getUint16(at+6,true)!==0||d.getUint16(at+8,true)!==records.size||d.getUint16(at+10,true)!==records.size||d.getUint32(at+12,true)!==at-centralStart||d.getUint32(at+16,true)!==centralStart||d.getUint16(at+20,true)!==0||centralCount!==records.size)throw new Error('生产 ZIP 结束记录不一致');
 for(const name of records.keys()){const parts=name.split('/');for(let i=1;i<parts.length;i++)if(seen.has(parts.slice(0,i).join('/').toLowerCase()))throw new Error('生产 ZIP 文件与目录冲突');}
 return records;
}
function parseJson(record,label,maxBytes){if(!record||record.bytes.length>maxBytes)throw new Error(label+' 缺失或超限');try{return JSON.parse(text.decode(record.bytes));}catch{throw new Error(label+' 不是有效 JSON');}}
export async function importNativeDwgProductionZip(bytes,{name='production-delivery.zip'}={}){
 const members=readNativeDwgStoredZip(bytes),manifest=parseJson(members.get('manifest.json'),'manifest.json',4*1024*1024);
 if(manifest.format!=='tensorarchitect-production-delivery'||manifest.schemaVersion!==1||!Array.isArray(manifest.files)||manifest.files.length!==members.size-1)throw new Error('ZIP 不是完整的平台生产交付包');
 const manifestNames=new Set();
 for(const record of manifest.files){
  const filename=safePath(record?.name);if(filename==='manifest.json'||manifestNames.has(filename.toLowerCase())||!Number.isSafeInteger(record.bytes)||record.bytes<0||!/^[a-f0-9]{64}$/.test(record.sha256??''))throw new Error('生产 manifest 条目无效或重复');
  manifestNames.add(filename.toLowerCase());const file=members.get(filename);
  if(!file||file.bytes.length!==record.bytes||await nativeDwgSHA256(file.bytes)!==record.sha256)throw new Error('生产 manifest 文件缺失或摘要不符：'+filename);
 }
 const index=parseJson(members.get('drawing-index.json'),'drawing-index.json',4*1024*1024);
 if(!Array.isArray(index)||!index.length||index.length>NATIVE_DWG_LIMITS.batchFiles||index.length!==manifest.drawingCount)throw new Error('图纸目录缺失、数量不符或超过每批 100 张限制');
 const selected=new Set(),files=[];let total=0;
 for(const [i,sheet]of index.entries()){
  const filename=safePath(sheet?.dxf);
  if(!filename.startsWith('drawings/')||!filename.toLowerCase().endsWith('.dxf')||selected.has(filename.toLowerCase()))throw new Error('图纸目录含无效或重复的生产 DXF');
  selected.add(filename.toLowerCase());const member=members.get(filename);if(!member)throw new Error('图纸目录引用的 DXF 缺失：'+filename);
  const base=filename.split('/').at(-1),outputName=String(i+1).padStart(3,'0')+'-'+base;nativeDwgName(outputName);
  total+=member.bytes.length;if(total>NATIVE_DWG_LIMITS.batchBytes)throw new Error('图纸目录中的 DXF 总量超过 16 MiB');
  const inspection=inspectNativeDwgDXF(member.bytes);
  files.push({name:outputName,originalPath:filename,bytes:member.bytes.slice(),sourceSHA256:await nativeDwgSHA256(member.bytes),inspection});
 }
 const declared=[...members.keys()].filter(n=>n.startsWith('drawings/')&&n.toLowerCase().endsWith('.dxf'));
 if(declared.length!==selected.size||declared.some(n=>!selected.has(n.toLowerCase())))throw new Error('生产 DXF 与图纸目录没有完整对应');
 return {files,sourceArchive:{name,bytes:bytes.length,sha256:await nativeDwgSHA256(bytes),workspaceSHA256:manifest.workspaceSHA256??null,verifiedManifestFiles:manifest.files.length,selectedProductionDrawings:files.length,excludedBimReferenceDxf:[...members.keys()].filter(n=>n.startsWith('bim-and-coordination/')&&n.toLowerCase().endsWith('.dxf')).length}};
}
