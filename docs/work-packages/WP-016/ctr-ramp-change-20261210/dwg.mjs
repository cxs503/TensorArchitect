import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [dist,original,output,log] = process.argv.slice(2);
const dir=path.resolve(dist,'vendor/native-dwg');
const hash=b=>createHash('sha256').update(b).digest('hex');
const meta=JSON.parse(await readFile(path.join(dir,'PROVENANCE.json')));
const wasm=await readFile(path.join(dir,'native-dwg-engine.wasm'));
const record=meta.files.find(r=>r.name==='native-dwg-engine.wasm');
assert.equal(hash(wasm),record.sha256);
const src=await readFile(original); const messages=[];
const create=(await import(pathToFileURL(path.join(dir,'native-dwg-engine.js')))).default;
const engine=await create({wasmBinary:wasm,print:s=>messages.push(String(s)),printErr:s=>messages.push(String(s))});
engine.FS.writeFile('/output.dwg',src);
const err=engine._ta_readback();
assert.ok(err<engine._ta_critical_error(),String(err));
const dxf=engine.FS.readFile('/readback.dxf');
await writeFile(output,dxf);
await writeFile(log,JSON.stringify({software:'TensorArchitect LibreDWG WASM readback',version:meta.engineVersion,
 originalSHA256:hash(src),engineSHA256:record.sha256,header:src.subarray(0,6).toString('ascii'),sourceBytes:src.length,
 dxfSHA256:hash(dxf),dxfBytes:dxf.length,errorCode:err,messageCount:messages.length,diagnostics:messages.slice(0,35)},null,2));
