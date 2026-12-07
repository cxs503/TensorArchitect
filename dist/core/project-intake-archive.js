import {browserSHA256} from './browser-ids.js';
import {normalizeProjectDossier,analyzeProjectDossier,planProjectDisciplines} from './project-dossier.js';
import {validateIntakeFiles} from './project-intake-storage.js';
const encoder=new TextEncoder(),json=x=>JSON.stringify(x,null,2)+'\n';
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
export function intakeZip(files){
  if(!Array.isArray(files)||files.length>1000)throw new RangeError('档案文件数量无效。');
  const seen=new Set(),local=[],central=[];let offset=0;
  for(const file of files){
    if(typeof file.name!=='string'||!file.name||file.name.length>200||/[\\:\u0000-\u001f]/.test(file.name)||file.name.split('/').some(x=>!x||x==='.'||x==='..')||seen.has(file.name))throw new RangeError('档案文件路径无效或重复。');
    seen.add(file.name);const name=encoder.encode(file.name),body=typeof file.content==='string'?encoder.encode(file.content):file.content;
    if(!(body instanceof Uint8Array))throw new TypeError('档案内容必须为实际字节或文字。');
    const crc=crc32(body),a=new Uint8Array(30+name.length),av=new DataView(a.buffer);
    av.setUint32(0,0x04034b50,true);av.setUint16(4,20,true);av.setUint16(6,0x800,true);av.setUint16(12,33,true);av.setUint32(14,crc,true);av.setUint32(18,body.length,true);av.setUint32(22,body.length,true);av.setUint16(26,name.length,true);a.set(name,30);local.push(a,body);
    const b=new Uint8Array(46+name.length),bv=new DataView(b.buffer);bv.setUint32(0,0x02014b50,true);bv.setUint16(4,20,true);bv.setUint16(6,20,true);bv.setUint16(8,0x800,true);bv.setUint16(14,33,true);bv.setUint32(16,crc,true);bv.setUint32(20,body.length,true);bv.setUint32(24,body.length,true);bv.setUint16(28,name.length,true);bv.setUint32(42,offset,true);b.set(name,46);central.push(b);offset+=a.length+body.length;
  }
  const size=central.reduce((n,b)=>n+b.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,size,true);ev.setUint32(16,offset,true);
  const output=new Uint8Array(offset+size+22);let cursor=0;for(const part of [...local,...central,end]){output.set(part,cursor);cursor+=part.length;}return output;
}
export async function createProjectIntakeArchive(input){
  const dossier=normalizeProjectDossier(input.dossier),check=await validateIntakeFiles(dossier,input.files??[]);
  if(check.missing.length)throw new Error('缺少 '+check.missing.length+' 份原始资料文件，请重新附加后导出完整资料包；仍可单独下载档案 JSON。');
  const files=[{name:'project-dossier.json',content:json(dossier)},{name:'input-review.json',content:json(analyzeProjectDossier(dossier))},{name:'discipline-plan.json',content:json(planProjectDisciplines(dossier))},{name:'calculation-records.json',content:json(input.calculations??[])},{name:'cad-delivery-contract.json',content:json(input.cad??{status:'not-configured'})}];
  const records=[];
  for(const [index,doc] of dossier.documents.entries()){
    const suffix=doc.originalName.match(/\.([a-zA-Z0-9]{1,12})$/)?.[0]?.toLowerCase()??'.bin',name=`sources/${String(index+1).padStart(3,'0')}-${doc.sha256.slice(0,16)}${suffix}`;
    const bytes=input.files.find(f=>f.documentId===doc.id).bytes;files.push({name,content:bytes});records.push({documentId:doc.id,originalName:doc.originalName,path:name,sha256:doc.sha256,bytes:bytes.length});
  }
  if(input.exchange)files.push({name:'sketchup-exchange.json',content:json(input.exchange)});
  files.push({name:'source-files.json',content:json(records)},{name:'README.txt',content:'TensorArchitect 项目接收档案\n\n包含当前项目条件、需求、资料、专业任务、计算记录及原始文件。\n本包用于资料交接和设计深化，未取得工程批准，不代表可施工。\n原始文件名见 source-files.json，文件字节按 SHA-256 校验。\n计算记录绑定生成时的项目源版本，来源变化后的旧结果不能作为当前结果。\n'});
  const manifest={format:'tensorarchitect-project-intake-archive',version:1,projectId:dossier.id,sourceRevision:dossier.sourceRevision,createdAt:new Date().toISOString(),engineeringApproved:false,files:[]};
  for(const f of files){const bytes=typeof f.content==='string'?encoder.encode(f.content):f.content;manifest.files.push({name:f.name,bytes:bytes.length,sha256:await browserSHA256(bytes)});}
  files.push({name:'manifest.json',content:json(manifest)});const zip=intakeZip(files);
  return {zip,manifest,sha256:await browserSHA256(zip),fileCount:files.length};
}
