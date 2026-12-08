#!/usr/bin/env node
/** Actual WASM execution against current public production drawings. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createProductionDelivery} from '../dist/core/design-production.js';
import {normalizeNativeDwgDXF,checkNativeDwgPreparedView} from '../dist/core/native-dwg-normalize.js';
import {inspectNativeDwgDXF,compareNativeDwgDXF} from '../dist/core/native-dwg.js';
import {importNativeDwgProductionZip} from '../dist/core/native-dwg-import.js';
import {createNativeDwgArchive} from '../dist/core/native-dwg-archive.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'artifacts/native-dwg-wasm');
fs.mkdirSync(out,{recursive:true});
fs.rmSync(path.join(out,'wasm-execution.json'),{force:true});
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
const digest=b=>createHash('sha256').update(b).digest('hex');
const indexFile=delivery.files.find(f=>f.name==='cad-batches/index.json'),batchIndex=JSON.parse(indexFile.content),drawingIndex=JSON.parse(delivery.files.find(f=>f.name==='drawing-index.json').content);
if(batchIndex.format!=='tensorarchitect-cad-conversion-batch-index'||batchIndex.sourceDrawingCount!==drawingIndex.length||batchIndex.packagedDrawingCount!==drawingIndex.length||batchIndex.unconvertibleDrawingCount!==0||batchIndex.batchCount!==batchIndex.batches.length||batchIndex.batches.length<2)throw new Error('Current public fixture must have complete multi-batch CAD coverage');
fs.mkdirSync(path.join(out,'cad-batches'),{recursive:true});fs.writeFileSync(path.join(out,'cad-batches/index.json'),indexFile.content);fs.writeFileSync(path.join(out,'production-drawing-index.json'),JSON.stringify(drawingIndex,null,2)+'\n');
const records=[],batchRecords=[],observed=[];
for(const batch of batchIndex.batches){
 if(!/^cad-batches\/cad-batch-\d{3}\.zip$/.test(batch.name))throw new Error('Unsafe public CAD batch path');
 const input=delivery.files.find(f=>f.name===batch.name);if(!input||input.content.length!==batch.bytes||digest(input.content)!==batch.sha256)throw new Error('CAD input batch digest mismatch');
 fs.writeFileSync(path.join(out,batch.name),input.content);
 const imported=await importNativeDwgProductionZip(input.content,{name:batch.name});
 if(imported.files.length!==batch.drawingCount||imported.files.map(f=>f.originalPath).join('\n')!==batch.dxfPaths.join('\n'))throw new Error('Actual importer batch selection mismatch');
 const results=[];
 for(const file of imported.files){
 for(const name of ['/input.dxf','/output.dwg','/readback.dxf'])try{module.FS.unlink(name);}catch{}
 const source=Buffer.from(file.bytes),stem=String(records.length+1).padStart(3,'0');observed.push(file.originalPath);
 const normalized=normalizeNativeDwgDXF(source),prepared=normalized.bytes;
 const preparedViewChecks=checkNativeDwgPreparedView(prepared,normalized.preparation);if(!preparedViewChecks.every(c=>c.passed))throw new Error(file.name+': preparation view validation failed');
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
 const sourceInspection=inspectNativeDwgDXF(source),report={format:'tensorarchitect-browser-native-dwg',schemaVersion:1,executedAt:new Date().toISOString(),runtime:'node-webassembly',engine:'LibreDWG',engineVersion:'0.15',targetVersion:'R2018',wasmSHA256:digest(wasm),conversionExecuted:true,readbackExecuted:true,comparison,normalization:normalized.comparison,conversionPreparation:normalized.preparation,preparedViewChecks,viewChecks,prepared:{bytes:prepared.length,sha256:digest(prepared)},source:{name:file.name,originalArchivePath:file.originalPath,bytes:source.length,sha256:digest(source)},output:{bytes:dwg.length,sha256:digest(dwg),signature:'AC1032'},readback:{bytes:readback.length,sha256:digest(readback)},entityCount:sourceInspection.entityCount,entityCounts:sourceInspection.entityCounts,units:'mm',conversionError,readbackError,engineeringApproved:false,cadApplicationVisualReview:'not-run'};
 results.push({name:file.name,source,prepared,dwg,readback,report});
 records.push({name:file.originalPath,stem,batchNumber:batch.batchNumber,batchSourceSHA256:batch.sha256,sourceBytes:source.length,sourceSHA256:digest(source),preparedBytes:prepared.length,preparedSHA256:digest(prepared),normalization:normalized.comparison,preparation:normalized.preparation,comparison,viewChecks,dwgBytes:dwg.length,dwgSHA256:digest(dwg),readbackBytes:readback.length,readbackSHA256:digest(readback),conversionError,readbackError});
 }
 const archive=await createNativeDwgArchive(results,{sourceArchive:imported.sourceArchive,createdAt:'2026-12-08T00:00:00Z'}),archiveName='wasm-native-dwg-batch-'+String(batch.batchNumber).padStart(3,'0')+'.zip';
 fs.writeFileSync(path.join(out,archiveName),archive.bytes);batchRecords.push({batchNumber:batch.batchNumber,inputName:batch.name,inputSHA256:batch.sha256,drawingCount:results.length,outputArchive:archiveName,outputBytes:archive.bytes.length,outputSHA256:digest(archive.bytes)});
}
if(new Set(observed).size!==drawingIndex.length||observed.join('\n')!==drawingIndex.map(s=>s.dxf).join('\n'))throw new Error('Not every original production drawing was converted exactly once');
fs.writeFileSync(path.join(out,'wasm-execution.json'),JSON.stringify({format:'tensorarchitect-native-dwg-wasm-execution',schemaVersion:1,executedAt:new Date().toISOString(),engineVersion:'0.15',actualWasmExecution:true,target:'R2018',productionInputSHA256:digest(delivery.bytes),expectedDrawingCount:drawingIndex.length,drawingCount:records.length,batchCount:batchRecords.length,batches:batchRecords,allIndexedDrawingsConvertedExactlyOnce:true,records,engineeringApproved:false,cadApplicationVisualReview:'not-run'},null,2)+'\n');
console.log(JSON.stringify({actualWasmExecution:true,drawingCount:records.length,batches:batchRecords.map(b=>b.drawingCount),output:out}));
