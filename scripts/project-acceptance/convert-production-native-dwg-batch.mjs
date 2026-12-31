// WP-016: local execution of existing native DWG production transport, not CAD client approval.
import {readFile,writeFile} from 'node:fs/promises';
import {basename,resolve} from 'node:path';
import {isMainThread,parentPort,workerData,Worker} from 'node:worker_threads';
import {pathToFileURL} from 'node:url';
import {NATIVE_DWG_LIMITS,nativeDwgSHA256} from '../../dist/core/native-dwg.js';
import {importNativeDwgProductionZip} from '../../dist/core/native-dwg-import.js';
import {createNativeDwgArchive} from '../../dist/core/native-dwg-archive.js';

if(!isMainThread){
 const vendor=new URL('../../dist/vendor/native-dwg/',import.meta.url);
 const allowed=new Set(['PROVENANCE.json','native-dwg-engine.wasm'].map(n=>new URL(n,vendor).href));
 globalThis.fetch=async url=>{const u=new URL(url);if(!allowed.has(u.href))throw Error('unexpected native engine resource');return new Response(await readFile(u));};
 globalThis.self={postMessage:(value,transfer)=>parentPort.postMessage(value,transfer),close(){}};
 await import('../../dist/native-dwg-worker.js');
 await self.onmessage({data:{id:'convert',method:'convert',name:workerData.name,bytes:workerData.bytes}});
}else{
 const [input,expectedSHA,output,concurrencyText='2',firstText,countText,...extra]=process.argv.slice(2);
 const concurrency=Number(concurrencyText);
 if(!input||!output||!/^[0-9a-f]{64}$/.test(expectedSHA??'')||!Number.isInteger(concurrency)||concurrency<1||concurrency>4||resolve(input)===resolve(output)||extra.length||(firstText===undefined)!==(countText===undefined))throw Error('usage: node convert-production-native-dwg-batch.mjs SOURCE.zip EXPECTED_SHA256 NEW_OUTPUT.zip [1-4] [FIRST_1_BASED COUNT]');
 const source=new Uint8Array(await readFile(input));
 if(await nativeDwgSHA256(source)!==expectedSHA)throw Error('stale source archive SHA256');
 const imported=await importNativeDwgProductionZip(source,{name:basename(input)}),all=imported.files;
 const first=firstText===undefined?1:Number(firstText),count=countText===undefined?all.length:Number(countText);
 if(!Number.isInteger(first)||!Number.isInteger(count)||first<1||count<1||first+count-1>all.length)throw Error('invalid explicit conversion slice');
 const files=all.slice(first-1,first-1+count),partial=count!==all.length;
 const sourceArchive={...imported.sourceArchive,selectedProductionDrawings:files.length,completeProductionDelivery:partial?false:imported.sourceArchive.completeProductionDelivery,conversionSlice:{first,count,total:all.length,partial,drawings:files.map(f=>({name:f.name,originalPath:f.originalPath,sha256:f.sourceSHA256}))}};
 if(sourceArchive.sha256!==expectedSHA)throw Error('imported archive SHA256 mismatch');
 const rows=new Array(files.length);let next=0;
 function convert(file){return new Promise(resolveResult=>{
  const worker=new Worker(pathToFileURL(process.argv[1]),{workerData:{name:file.name,bytes:file.bytes}});
  let done=false;const finish=value=>{if(done)return;done=true;clearTimeout(timer);void worker.terminate();resolveResult(value);};
  const timer=setTimeout(()=>finish({ok:false,error:'native conversion timed out'}),NATIVE_DWG_LIMITS.timeoutMs);
  worker.once('message',finish);worker.once('error',e=>finish({ok:false,error:String(e.message??e).slice(0,1200)}));worker.once('exit',code=>finish({ok:false,error:'worker exited before receipt: '+code}));
 });}
 async function lane(){for(;;){const i=next++;if(i>=files.length)return;const file=files[i],r=await convert(file);if(r.ok){r.report.runtime='node-webassembly-worker';rows[i]={name:file.name,source:file.bytes,dwg:r.dwg,prepared:r.prepared,readback:r.readback,report:r.report};}else rows[i]={name:file.name,sourceSHA256:file.sourceSHA256,error:r.error??'missing conversion receipt'};console.log(JSON.stringify({drawing:file.originalPath,sourceSHA256:file.sourceSHA256,ok:r.ok===true,error:r.error}));}}
 await Promise.all(Array.from({length:Math.min(concurrency,files.length)},lane));
 const results=rows.filter(r=>r.report),failures=rows.filter(r=>!r.report);
 const archive=await createNativeDwgArchive(results,{failures,sourceArchive});
 if(await nativeDwgSHA256(new Uint8Array(await readFile(input)))!==expectedSHA)throw Error('source archive changed during conversion');
 await writeFile(output,archive.bytes,{flag:'wx'});
 console.log(JSON.stringify({sourceSHA256:expectedSHA,outputSHA256:await nativeDwgSHA256(archive.bytes),selected:files.length,totalSourceDrawings:all.length,partial,converted:results.length,failed:failures.length,fontCoverageVerified:false,targetClientVerified:false,physicalPrintVerified:false,engineeringApproved:false}));
 if(failures.length)process.exitCode=1;
}
