/** Same-receipt DWG export/readback; candidate evidence only. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {NATIVE_DWG_LIMITS,inspectNativeDwgDXF,compareNativeDwgDXF,nativeDwgName} from '../../dist/core/native-dwg.js';
import {normalizeNativeDwgDXF,checkNativeDwgPreparedView} from '../../dist/core/native-dwg-normalize.js';

const ROOT=fileURLToPath(new URL('../../',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const require=(ok,message)=>{if(!ok)throw new Error(message);};
function read(p,limit=Infinity){
 const st=fs.lstatSync(p);
 require(st.isFile()&&!st.isSymbolicLink()&&st.size<=limit,'Invalid or oversized regular file: '+p);
 const b=fs.readFileSync(p);
 require(b.length<=limit,'File exceeded bound: '+p);
 return b;
}
function name(s){
 require(typeof s==='string'&&s.length>0&&s!=='.'&&s!=='..'&&path.basename(s)===s&&!/[\\/\x00-\x1f]/.test(s),'Unsafe receipt filename');
 return s;
}
export async function verifyDwg(directory,mapSHA256,output){
 directory=fs.realpathSync(directory);
 output=path.join(fs.realpathSync(path.dirname(path.resolve(output))),path.basename(path.resolve(output)));
 const relative=path.relative(directory,output);
 require(relative&&relative!=='..'&&(relative.startsWith('..'+path.sep)||path.isAbsolute(relative)),'DWG output must be outside source receipt');
 require(!fs.existsSync(output),'DWG output already exists');
 const mapPath=path.join(directory,'source-map.json');
 const mapBytes=read(mapPath);
 require(sha(mapBytes)===mapSHA256,'Source-map SHA256 mismatch');
 const manifest=JSON.parse(mapBytes),files=new Map();
 for(const f of manifest.files){
  const n=name(f.name);
  require(!files.has(n)&&/^[a-f0-9]{64}$/.test(f.sha256),'Duplicate/invalid receipt file');
  files.set(n,f.sha256);
 }
 const pinned=(n,limit=Infinity)=>{
  require(files.has(name(n)),'Missing receipt file: '+n);
  const b=read(path.join(directory,n),limit);
  require(sha(b)===files.get(n),'Receipt SHA256 mismatch: '+n);
  return b;
 };
 require(sha(pinned('model.json'))===manifest.modelSHA256,'Model binding mismatch');
 const index=JSON.parse(pinned('BIM-drawings-index.json'));
 require(index.projectId===manifest.projectId&&index.projectRevision===manifest.projectRevision&&index.units==='mm','Drawing revision/unit mismatch');
 const sheets=index.sheets;
 require(Array.isArray(sheets)&&sheets.length&&sheets.length<=NATIVE_DWG_LIMITS.batchFiles&&new Set(sheets.map(s=>s.id)).size===sheets.length,'Invalid sheet scope');
 const seen=new Set(),inputs=[];
 let total=0;
 for(const s of sheets){
  const stem=nativeDwgName(name(s.dxf));
  require(!seen.has(stem.toLowerCase()),'Duplicate DWG output stem');
  seen.add(stem.toLowerCase());
  const bytes=pinned(s.dxf,NATIVE_DWG_LIMITS.fileBytes);
  total+=bytes.length;
  require(total<=NATIVE_DWG_LIMITS.batchBytes,'Native DWG batch exceeds limit');
  inputs.push({sheet:s,stem,bytes});
 }
 // Validate all receipt bytes before and after native conversion.
 const checkReceipt=()=>{
  require(sha(read(mapPath))===mapSHA256,'Source-map changed during DWG conversion');
  for(const n of files.keys())pinned(n);
 };
 checkReceipt();
 const pin=JSON.parse(read(path.join(ROOT,'native/native-dwg-runtime.json')));
 require(pin.status==='validated'&&pin.schemaVersion===1,'Native runtime pin is not validated');
 const vendor=path.join(ROOT,'dist/vendor/native-dwg');
 const runtime={};
 for(const n of ['native-dwg-engine.js','native-dwg-engine.wasm']){
  const item=pin.files.find(f=>f.name===n);
  require(item&&Number.isSafeInteger(item.bytes)&&item.bytes>0,'Missing native runtime member pin');
  const bytes=read(path.join(vendor,n),item.bytes);
  require(bytes.length===item.bytes&&sha(bytes)===item.sha256,'Native runtime SHA256 mismatch: '+n);
  runtime[n]=bytes;
 }
 const create=(await import(pathToFileURL(path.join(vendor,'native-dwg-engine.js')).href)).default;
 const engine=await create({wasmBinary:runtime['native-dwg-engine.wasm'],print:()=>{},printErr:()=>{}});
 require(engine._ta_engine_version()===15&&engine._ta_critical_error()===128,'Unexpected native engine version');
 const generated=[],receipts=[];
 for(const {sheet,stem,bytes} of inputs){
  const source=inspectNativeDwgDXF(bytes);
  const normalized=normalizeNativeDwgDXF(bytes);
  require(normalized.comparison.passed&&checkNativeDwgPreparedView(normalized.bytes,normalized.preparation).every(c=>c.passed),'DXF normalization mismatch: '+sheet.id);
  for(const n of ['/input.dxf','/output.dwg','/readback.dxf'])try{engine.FS.unlink(n);}catch{}
  engine.FS.writeFile('/input.dxf',normalized.bytes);
  require(engine._ta_convert()===0,'Native DWG conversion failed: '+sheet.id);
  const dwg=Buffer.from(engine.FS.readFile('/output.dwg'));
  require(dwg.subarray(0,6).toString()==='AC1032','Unexpected DWG header: '+sheet.id);
  require(engine._ta_readback()===0,'Native DWG readback failed: '+sheet.id);
  const back=Buffer.from(engine.FS.readFile('/readback.dxf'));
  const comparison=compareNativeDwgDXF(source,inspectNativeDwgDXF(back,{readback:true}));
  require(comparison.passed,'DWG roundtrip mismatch: '+sheet.id+' '+comparison.checks.filter(c=>!c.passed).map(c=>c.name).join(','));
  require(checkNativeDwgPreparedView(back,normalized.preparation).every(c=>c.passed),'DWG view readback mismatch: '+sheet.id);
  const dwgName=stem+'.dwg',backName=stem+'.readback.dxf';
  generated.push([dwgName,dwg],[backName,back]);
  receipts.push({sheetId:sheet.id,sourceDXF:sheet.dxf,sourceSHA256:sha(bytes),dwg:dwgName,dwgSHA256:sha(dwg),readbackDXF:backName,readbackSHA256:sha(back),entityCount:source.entityCount,comparison});
 }
 checkReceipt();
 const report={projectId:manifest.projectId,projectRevision:manifest.projectRevision,sourceMapSHA256:mapSHA256,modelSHA256:manifest.modelSHA256,runtimePackageSHA256:pin.sha256,runtimeSourceCommit:pin.sourceCommit,nativeDWGVersion:'AC1032',dwgReadbackVerified:true,engineeringApproved:false,readyForConstruction:false,scope:'Pinned receipt sheets; native LibreDWG export/readback, supported modelspace geometry and metadata; not external receiving application or professional acceptance.',sheets:receipts};
 fs.mkdirSync(output);
 try{
  for(const [n,b] of generated){const p=path.join(output,n);fs.writeFileSync(p,b,{flag:'wx'});require(sha(read(p))===sha(b),'Saved DWG/readback byte mismatch: '+n);}
  fs.writeFileSync(path.join(output,'dwg-receipt.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  checkReceipt();
 }catch(error){fs.rmSync(output,{recursive:true,force:true});throw error;}
 return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  require(process.argv.length===5,'Usage: node verify-native-dwg-delivery.mjs RECEIPT_DIR MAP_SHA256 NEW_OUTPUT_DIR');
  console.log(JSON.stringify(await verifyDwg(...process.argv.slice(2))));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
