// SPDX-License-Identifier: GPL-3.0-or-later
// A bounded UTF-8, uncompressed ZIP writer for the standalone native DWG tool.
import {nativeDwgName,nativeDwgSHA256} from './native-dwg.js';
const utf8=new TextEncoder(),MAX=128*1024*1024;
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=bytes=>{let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
export async function createNativeDwgArchive(results,{failures=[],cancelled=false,sourceArchive=null,createdAt=new Date().toISOString()}={}){
 if(!Array.isArray(results)||!Array.isArray(failures)||results.length+failures.length===0||results.length+failures.length>100)throw new Error('没有可下载的转换记录，或记录超过 100 张');
 const inputNames=new Set();for(const item of [...results,...failures]){nativeDwgName(item.name);const key=item.name.toLowerCase();if(inputNames.has(key))throw new Error('转换记录文件名重复');inputNames.add(key);}
 if(sourceArchive&&sourceArchive.selectedProductionDrawings!==inputNames.size)throw new Error('生产图纸缺少转换结果或失败记录');
 const date=new Date(createdAt);if(!Number.isFinite(date.getTime())||date.getUTCFullYear()<1980||date.getUTCFullYear()>2107)throw new Error('成果时间无效');
 const dosDate=((date.getUTCFullYear()-1980)<<9)|((date.getUTCMonth()+1)<<5)|date.getUTCDate(),dosTime=(date.getUTCHours()<<11)|(date.getUTCMinutes()<<5)|Math.floor(date.getUTCSeconds()/2);
 const files=[],seen=new Set(),manifest={format:'tensorarchitect-browser-native-dwg-delivery',schemaVersion:1,createdAt,sourceArchive,cancelled:Boolean(cancelled),converted:results.length,failed:failures,engineeringApproved:false,cadApplicationVisualReview:'not-run',files:[]};
 let total=0;
 const add=async(name,bytes)=>{if(typeof bytes==='string')bytes=utf8.encode(bytes);if(!(bytes instanceof Uint8Array)||seen.has(name.toLowerCase()))throw new Error('成果文件名重复或内容无效');seen.add(name.toLowerCase());total+=bytes.length;if(total>MAX)throw new Error('DWG 包超过 128 MiB，请分批转换');files.push({name,bytes});manifest.files.push({name,bytes:bytes.length,sha256:await nativeDwgSHA256(bytes)});};
 for(const [i,result]of results.entries()){
  const stem=String(i+1).padStart(3,'0')+'-'+nativeDwgName(result.name);
  if(result.report?.comparison?.passed!==true||result.report?.normalization?.passed!==true||!result.report?.viewChecks?.every(c=>c.passed)||result.report?.conversionExecuted!==true||new TextDecoder('ascii').decode(result.dwg?.subarray(0,6))!=='AC1032')throw new Error('成果中包含未验证的 DWG');
  if(await nativeDwgSHA256(result.prepared)!==result.report.prepared?.sha256||await nativeDwgSHA256(result.dwg)!==result.report.output?.sha256||await nativeDwgSHA256(result.source)!==result.report.source?.sha256||await nativeDwgSHA256(result.readback)!==result.report.readback?.sha256)throw new Error('成果字节与执行报告摘要不一致');
  await add('dwg/'+stem+'.dwg',result.dwg);await add('source/'+stem+'.dxf',result.source);await add('prepared/'+stem+'.dxf',result.prepared);await add('readback/'+stem+'.dxf',result.readback);await add('reports/'+stem+'.json',JSON.stringify(result.report,null,2)+'\n');
 }
 const info=utf8.encode(JSON.stringify(manifest,null,2)+'\n');files.push({name:'manifest.json',bytes:info});total+=info.length;
 const local=[],central=[];let offset=0,centralSize=0;
 for(const file of files){
  const name=utf8.encode(file.name);if(name.length>65535)throw new Error('成果文件名过长');const checksum=crc(file.bytes);
  const head=new Uint8Array(30+name.length),h=new DataView(head.buffer);
  h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);h.setUint16(10,dosTime,true);h.setUint16(12,dosDate,true);h.setUint32(14,checksum,true);h.setUint32(18,file.bytes.length,true);h.setUint32(22,file.bytes.length,true);h.setUint16(26,name.length,true);head.set(name,30);local.push(head,file.bytes);
  const dir=new Uint8Array(46+name.length),d=new DataView(dir.buffer);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint16(12,dosTime,true);d.setUint16(14,dosDate,true);d.setUint32(16,checksum,true);d.setUint32(20,file.bytes.length,true);d.setUint32(24,file.bytes.length,true);d.setUint16(28,name.length,true);d.setUint32(42,offset,true);dir.set(name,46);central.push(dir);centralSize+=dir.length;offset+=head.length+file.bytes.length;
 }
 if(offset+centralSize+22>MAX)throw new Error('DWG ZIP 超过 128 MiB，请分批转换');
 const tail=new Uint8Array(22),t=new DataView(tail.buffer);t.setUint32(0,0x06054b50,true);t.setUint16(8,files.length,true);t.setUint16(10,files.length,true);t.setUint32(12,centralSize,true);t.setUint32(16,offset,true);
 const bytes=new Uint8Array(offset+centralSize+22);let at=0;for(const part of [...local,...central,tail]){bytes.set(part,at);at+=part.length;}
 return {bytes,manifest};
}
