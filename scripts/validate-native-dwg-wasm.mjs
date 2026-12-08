#!/usr/bin/env node
/** Actual WASM execution against current public production drawings. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createProductionDelivery} from '../dist/core/design-production.js';
import {normalizeNativeDwgDXF,checkNativeDwgPreparedView} from '../dist/core/native-dwg-normalize.js';
import {inspectNativeDwgDXF,compareNativeDwgDXF} from '../dist/core/native-dwg.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'artifacts/native-dwg-wasm');
fs.mkdirSync(out,{recursive:true});
const engineDir=path.join(root,'dist/vendor/native-dwg');
const createModule=(await import(pathToFileURL(path.join(engineDir,'native-dwg-engine.js')).href)).default;
const wasm=fs.readFileSync(path.join(engineDir,'native-dwg-engine.wasm'));
let diagnosticCount=0;
const module=await createModule({wasmBinary:wasm,print:()=>{},printErr:message=>{if(diagnosticCount++<10)process.stderr.write(String(message).slice(0,400)+'\n');}});
if(module._ta_critical_error()!==128)throw new Error('Unexpected native critical error threshold');
if(module._ta_engine_version()!==15)throw new Error('Wrong native DWG engine version');
const workspace=JSON.parse(fs.readFileSync(path.join(root,'examples/design-production-workspace.json'),'utf8'));
const delivery=await createProductionDelivery(workspace,{createdAt:'2026-12-08T00:00:00Z'});
fs.writeFileSync(path.join(out,'production-input.zip'),delivery.bytes);
const drawings=delivery.files.filter(f=>f.name.startsWith('drawings/')&&f.name.endsWith('.dxf'));
if(drawings.length!==58)throw new Error('Expected 58 actual production drawing sheets');
const records=[];
const digest=b=>createHash('sha256').update(b).digest('hex');
for(const [index,file] of drawings.entries()){
 for(const name of ['/input.dxf','/output.dwg','/readback.dxf'])try{module.FS.unlink(name);}catch{}
 const source=Buffer.from(file.content),stem=String(index+1).padStart(3,'0');
 const normalized=normalizeNativeDwgDXF(source),prepared=normalized.bytes;
 module.FS.writeFile('/input.dxf',prepared);
 const conversionError=module._ta_convert();
 if(conversionError>=128)throw new Error(file.name+': native conversion error '+conversionError);
 const dwg=module.FS.readFile('/output.dwg');
 if(Buffer.from(dwg.subarray(0,6)).toString('ascii')!=='AC1032')throw new Error(file.name+': output is not R2018 DWG');
 const readbackError=module._ta_readback();
 if(readbackError>=128)throw new Error(file.name+': native readback error '+readbackError);
 const readback=module.FS.readFile('/readback.dxf');
 const comparison=compareNativeDwgDXF(inspectNativeDwgDXF(source),inspectNativeDwgDXF(readback,{readback:true})),viewChecks=checkNativeDwgPreparedView(readback,normalized.preparation);
 if(!comparison.passed||!viewChecks.every(c=>c.passed))throw new Error(file.name+': normalized WASM semantic/view comparison failed');
 fs.writeFileSync(path.join(out,stem+'.source.dxf'),source);
 fs.writeFileSync(path.join(out,stem+'.prepared.dxf'),prepared);
 fs.writeFileSync(path.join(out,stem+'.dwg'),dwg);
 fs.writeFileSync(path.join(out,stem+'.readback.dxf'),readback);
 records.push({name:file.name,stem,sourceBytes:source.length,sourceSHA256:digest(source),preparedBytes:prepared.length,preparedSHA256:digest(prepared),normalization:normalized.comparison,preparation:normalized.preparation,comparison,viewChecks,dwgBytes:dwg.length,dwgSHA256:digest(dwg),readbackBytes:readback.length,readbackSHA256:digest(readback),conversionError,readbackError});
}
fs.writeFileSync(path.join(out,'wasm-execution.json'),JSON.stringify({format:'tensorarchitect-native-dwg-wasm-execution',schemaVersion:1,executedAt:new Date().toISOString(),engineVersion:'0.15',actualWasmExecution:true,target:'R2018',drawingCount:records.length,records,engineeringApproved:false,cadApplicationVisualReview:'not-run'},null,2)+'\n');
console.log(JSON.stringify({actualWasmExecution:true,drawingCount:records.length,output:out}));
