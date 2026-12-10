/** Bounded document extraction. Text remains source material, never instructions. */
/** Percent coordinates on the displayed PDF page, starting at its upper-left corner. */
export function normalizeProjectPDFRegion(value){
  if(!Array.isArray(value)||value.length!==4||Array.from(value).some(n=>!Number.isFinite(n)||n<0||n>100)
      ||value[0]>=value[2]||value[1]>=value[3]){
    throw new TypeError('PDF 页内区域须按左、上、右、下填写四个 0 至 100 的百分数，右和下须大于左和上。');
  }
  return [...value];
}

export const PROJECT_TEXT_LIMIT=120000;
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const crc32=bytes=>{let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc&1)?(crc>>>1)^0xedb88320:crc>>>1;}return (crc^0xffffffff)>>>0;};
const limit=text=>{if(text.length>PROJECT_TEXT_LIMIT)throw new RangeError('文档文字超过 12 万字符，请按专业拆分。');return text;};
export function extractBriefRequirements(text,{source='粘贴的设计任务书',max=100}={}){
  if(typeof text!=='string'||!text.trim())throw new TypeError('请提供实际任务书文字。');
  limit(text);const lines=text.split(/\r?\n/).map((text,i)=>({text:text.trim(),line:i+1})).filter(x=>x.text);
  const units=lines.flatMap(row=>row.text.length>1200?row.text.split(/(?<=[。；;])/u).filter(x=>x.trim()).map(text=>({...row,text:text.trim()})):[row]);
  if(units.some(row=>row.text.length>2000)||units.length>max)throw new RangeError('需求段落过长或超过 '+max+' 条，请先按章节拆分。');
  return units.map(row=>({text:row.text,source:source+' · 第 '+row.line+' 行',status:'captured',acceptance:'',disciplineIds:[]}));
}
export async function readDocxText(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>64*1024*1024)throw new RangeError('DOCX 文件大小无效。');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50&&i+22+view.getUint16(i+20,true)===bytes.length){end=i;break;}
  if(end<0||view.getUint16(end+4,true)!==0||view.getUint16(end+6,true)!==0)throw new Error('DOCX ZIP 目录损坏或使用了不支持的分卷格式。');
  const count=view.getUint16(end+10,true),size=view.getUint32(end+12,true),start=view.getUint32(end+16,true);
  if(count>5000||start+size>end)throw new RangeError('DOCX 目录超出支持范围。');
  let cursor=start,found=null;
  for(let n=0;n<count;n++){
    if(cursor+46>start+size||view.getUint32(cursor,true)!==0x02014b50)throw new Error('DOCX 目录记录损坏。');
    const nameLength=view.getUint16(cursor+28,true),extra=view.getUint16(cursor+30,true),comment=view.getUint16(cursor+32,true),next=cursor+46+nameLength+extra+comment;
    if(next>start+size)throw new Error('DOCX 目录记录越界。');
    const name=decode(bytes.subarray(cursor+46,cursor+46+nameLength));
    if(name==='word/document.xml'){
      if(found)throw new Error('DOCX 主文档记录重复。');
      found={flags:view.getUint16(cursor+8,true),method:view.getUint16(cursor+10,true),crc:view.getUint32(cursor+16,true),compressed:view.getUint32(cursor+20,true),length:view.getUint32(cursor+24,true),offset:view.getUint32(cursor+42,true)};
    }
    cursor=next;
  }
  if(!found)throw new Error('此文件没有 DOCX 主文档。');
  if(found.flags&1||found.length>4*1024*1024||found.compressed>16*1024*1024||found.offset+30>start)throw new Error('DOCX 主文档加密、过大或损坏。');
  const o=found.offset;if(view.getUint32(o,true)!==0x04034b50)throw new Error('DOCX 内容记录损坏。');
  const body=o+30+view.getUint16(o+26,true)+view.getUint16(o+28,true);
  if(body+found.compressed>start)throw new Error('DOCX 内容越界。');
  if(view.getUint16(o+6,true)!==found.flags||view.getUint16(o+8,true)!==found.method||decode(bytes.subarray(o+30,o+30+view.getUint16(o+26,true)))!=='word/document.xml')throw new Error('DOCX 内容记录与目录不一致。');
  if(!(found.flags&8)&&(view.getUint32(o+14,true)!==found.crc||view.getUint32(o+18,true)!==found.compressed||view.getUint32(o+22,true)!==found.length))throw new Error('DOCX 内容长度或校验值与目录不一致。');
  const compressed=bytes.slice(body,body+found.compressed);let plain;
  if(found.method===0)plain=compressed;
  else if(found.method===8){
    let stream;try{stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));}catch{throw new Error('当前浏览器不支持 DOCX 解压，请导出为 TXT 后添加任务书文字。');}
    const reader=stream.getReader(),parts=[];let length=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>found.length||length>4*1024*1024){await reader.cancel();throw new RangeError('DOCX 解压内容超过声明上限。');}parts.push(value);}}finally{reader.releaseLock();}
    plain=new Uint8Array(length);let pos=0;for(const part of parts){plain.set(part,pos);pos+=part.length;}
  }else throw new Error('DOCX 压缩格式不受支持。');
  if(plain.length!==found.length)throw new Error('DOCX 解压长度不一致。');
  if(crc32(plain)!==found.crc)throw new Error('DOCX 正文 CRC 校验失败，未采纳损坏文字。');
  const xml=decode(plain);if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw new Error('DOCX 包含不支持的外部实体定义。');
  const unescape=s=>s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_m,key)=>{const map={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};if(map[key])return map[key];const code=key[1]?.toLowerCase()==='x'?parseInt(key.slice(2),16):parseInt(key.slice(1),10);return Number.isInteger(code)&&code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):'�';});
  const pieces=[];for(const match of xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br)\b[^>]*\/?>|<\/w:p>/g)){pieces.push(match[1]!==undefined?unescape(match[1]):match[2]==='tab'?'\t':'\n');}
  return limit(pieces.join('').trim());
}
export async function extractProjectDocumentText({name,bytes}){
  if(!(bytes instanceof Uint8Array))throw new TypeError('需要文件的实际字节。');
  if(/\.(txt|md|csv)$/i.test(name))return {text:limit(decode(bytes)),method:'utf8-text',sourceName:name};
  if(/\.docx$/i.test(name))return {text:await readDocxText(bytes),method:'docx-main-document-text',sourceName:name,limitations:['仅提取正文文字；批注、页眉、脚注、嵌入图及公式需要单独复核。']};
  return {text:null,method:'not-extracted',sourceName:name,limitations:['文件原件可保存；请同时提供可复制的任务书文字。图片、扫描件和原生 SKP 不冒充已提取文字。']};
}
