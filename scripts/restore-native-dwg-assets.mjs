#!/usr/bin/env node
/** Restore immutable, actually validated native DWG assets. No SDK is needed. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ALLOWED=new Set(['native-dwg-engine.js','native-dwg-engine.wasm','GPL-3.0.txt','PROVENANCE.json','corresponding-source.zip']);
const sha=b=>createHash('sha256').update(b).digest('hex');
const table=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=b=>{let c=0xffffffff;for(const v of b)c=table[(c^v)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
function checkDirectory(p){for(let at=path.resolve(p);;at=path.dirname(at)){if(fs.existsSync(at)){const s=fs.lstatSync(at);if(!s.isDirectory()||s.isSymbolicLink())throw new Error('Native DWG assets need real directories');}if(path.dirname(at)===at)break;}}
function parseStoredZip(buffer,pin){
 const files=new Map(),metadata=new Map();let at=0,centralBytes=0;const expected=new Map(pin.files.map(f=>[f.name,f]));
 while(at+4<=buffer.length&&buffer.readUInt32LE(at)===0x04034b50){
  if(at+30>buffer.length)throw new Error('Truncated native DWG archive header');
  const flags=buffer.readUInt16LE(at+6),method=buffer.readUInt16LE(at+8),checksum=buffer.readUInt32LE(at+14),size=buffer.readUInt32LE(at+18),plain=buffer.readUInt32LE(at+22),n=buffer.readUInt16LE(at+26),extra=buffer.readUInt16LE(at+28),start=at+30+n+extra,end=start+size;
  if(method!==0||flags&~0x800||size!==plain||end>buffer.length)throw new Error('Native DWG archive must use stored complete entries');
  const name=buffer.subarray(at+30,at+30+n).toString('utf8'),record=expected.get(name),bytes=buffer.subarray(start,end);
  if(!record||!ALLOWED.has(name)||files.has(name)||bytes.length!==record.bytes||crc(bytes)!==checksum||sha(bytes)!==record.sha256)throw new Error('Native DWG archive file failed verification: '+name);
  files.set(name,bytes);metadata.set(name,{offset:at,flags,method,checksum,size});at=end;
 }
 const centralOffset=at,centralNames=new Set();let count=0;
 while(at+4<=buffer.length&&buffer.readUInt32LE(at)===0x02014b50){
  if(at+46>buffer.length)throw new Error('Truncated ZIP directory');
  const n=buffer.readUInt16LE(at+28),extra=buffer.readUInt16LE(at+30),comment=buffer.readUInt16LE(at+32),length=46+n+extra+comment;
  if(at+length>buffer.length)throw new Error('Truncated ZIP directory entry');
  const name=buffer.subarray(at+46,at+46+n).toString('utf8'),record=metadata.get(name);
  if(!record||centralNames.has(name)||buffer.readUInt16LE(at+8)!==record.flags||buffer.readUInt16LE(at+10)!==record.method||buffer.readUInt16LE(at+34)!==0||buffer.readUInt32LE(at+16)!==record.checksum||buffer.readUInt32LE(at+20)!==record.size||buffer.readUInt32LE(at+24)!==record.size||buffer.readUInt32LE(at+42)!==record.offset)throw new Error('Native DWG archive central directory mismatch');
  centralNames.add(name);at+=length;centralBytes+=length;count++;
 }
 if(at+22!==buffer.length||buffer.readUInt32LE(at)!==0x06054b50||buffer.readUInt16LE(at+4)!==0||buffer.readUInt16LE(at+6)!==0||buffer.readUInt16LE(at+20)!==0||buffer.readUInt16LE(at+8)!==files.size||buffer.readUInt16LE(at+10)!==files.size||buffer.readUInt32LE(at+12)!==centralBytes||buffer.readUInt32LE(at+16)!==centralOffset||count!==files.size||files.size!==expected.size)throw new Error('Native DWG archive directory mismatch');
 return files;
}
export async function restoreNativeDwgAssets({projectRoot=ROOT,fetchImpl=fetch}={}){
 const pin=JSON.parse(fs.readFileSync(path.join(projectRoot,'native/native-dwg-runtime.json'),'utf8'));
 if(pin.format!=='tensorarchitect-native-dwg-runtime-pin'||pin.schemaVersion!==1||pin.status!=='validated'||!/^https:\/\/github\.com\/cxs503\/TensorArchitect\/releases\/download\/native-dwg-wasm-[a-f0-9]{40}\/TensorArchitect-native-dwg-runtime\.zip$/.test(pin.url??'')||!/^[a-f0-9]{64}$/.test(pin.sha256??'')||!Number.isSafeInteger(pin.bytes)||pin.bytes<1000||pin.bytes>32*1024*1024||!Array.isArray(pin.files)||pin.files.length!==ALLOWED.size)throw new Error('Validated native DWG runtime pin is missing or invalid');
 if(!/^[a-f0-9]{40}$/.test(pin.sourceCommit??'')||!pin.url.includes('/native-dwg-wasm-'+pin.sourceCommit+'/'))throw new Error('Native DWG source commit does not match the immutable release URL');
 for(const f of pin.files)if(!ALLOWED.has(f.name)||!/^[a-f0-9]{64}$/.test(f.sha256??'')||!Number.isSafeInteger(f.bytes)||f.bytes<1||f.bytes>25*1024*1024)throw new Error('Invalid native DWG asset pin');
 if(new Set(pin.files.map(f=>f.name)).size!==ALLOWED.size)throw new Error('Duplicate native DWG asset pin');
 const output=path.join(projectRoot,'dist/vendor/native-dwg');checkDirectory(output);
 const matches=pin.files.every(f=>{const p=path.join(output,f.name);if(!fs.existsSync(p))return false;const s=fs.lstatSync(p);return s.isFile()&&!s.isSymbolicLink()&&s.size===f.bytes&&sha(fs.readFileSync(p))===f.sha256;});
 if(matches)return {status:'native-dwg-assets-verified',downloaded:false,files:pin.files.length,sha256:pin.sha256};
 const response=await fetchImpl(pin.url,{signal:AbortSignal.timeout(120000)});
 if(!response.ok||!response.body)throw new Error('Native DWG runtime download failed: '+response.status);
 const chunks=[];let length=0;for await(const chunk of response.body){length+=chunk.length;if(length>pin.bytes)throw new Error('Native DWG runtime download exceeds pinned size');chunks.push(Buffer.from(chunk));}
 const bytes=Buffer.concat(chunks);if(bytes.length!==pin.bytes||sha(bytes)!==pin.sha256)throw new Error('Native DWG runtime archive checksum mismatch');
 const files=parseStoredZip(bytes,pin);fs.mkdirSync(output,{recursive:true});
 for(const [name,data]of files){const p=path.join(output,name);if(fs.existsSync(p)){const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink())throw new Error('Unsafe existing native DWG asset path');}const temporary=path.join(output,'.restore-'+crypto.randomUUID());fs.writeFileSync(temporary,data,{flag:'wx'});fs.renameSync(temporary,p);}
 return {status:'native-dwg-assets-restored',downloaded:true,files:files.size,sha256:pin.sha256};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(await restoreNativeDwgAssets()));
